// A hunt runs soups in the background on several workers and keeps what stood out.

import type { Fate, Find, Soup, SoupKind } from './examine.ts';
import type { SoupBatch, SoupTask } from './soup.worker.ts';

export interface HuntState {
  kind: SoupKind;
  running: boolean;
  checked: number;
  /** soups per second over the current stretch */
  rate: number;
  fates: Record<Fate, number>;
  /** longest lives first */
  best: Soup[];
  /** every kind of object left behind, rarest first */
  finds: Find[];
  objects: number;
  /** soups by lifespan, in steps of BIN generations; the last bin takes everything longer */
  spread: number[];
}

export const BIN = 250;
const BINS = 40;
const KEEP = 20;

export class Hunt {
  state: HuntState;
  private listeners = new Set<() => void>();
  private workers: Worker[] = [];
  private finds = new Map<string, Find>();
  private next = 0;
  private since = 0;
  private before = 0;

  constructor(kind: SoupKind) { this.state = this.fresh(kind); }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };
  getState = (): HuntState => this.state;

  private set(patch: Partial<HuntState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  private fresh(kind: SoupKind): HuntState {
    return { kind, running: false, checked: 0, rate: 0, fates: { dies: 0, settles: 0, grows: 0, open: 0 }, best: [], finds: [], objects: 0, spread: Array(BINS).fill(0) };
  }

  /** Results from different kinds of soup do not belong in one tally, so a change starts over. */
  setKind(kind: SoupKind): void {
    const again = this.state.running;
    this.stop();
    this.finds.clear();
    this.next = 0;
    this.set(this.fresh(kind));
    if (again) this.start();
  }

  start(): void {
    if (this.state.running) return;
    // leave room for the page itself
    const crew = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
    // seeds stay below 2^32, where the generator would start to repeat itself
    if (!this.next) this.next = 1 + Math.floor(Math.random() * 1e9);
    this.since = performance.now();
    this.before = this.state.checked;
    for (let i = 0; i < crew; i++) {
      const w = new Worker(new URL('./soup.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<SoupBatch>) => { if (this.workers.includes(w)) this.take(ev.data); };
      w.postMessage({ kind: this.state.kind, first: this.next + i, step: crew } satisfies SoupTask);
      this.workers.push(w);
    }
    this.set({ running: true });
  }

  stop(): void {
    for (const w of this.workers) w.terminate();
    this.workers = [];
    // a later start must not see the same soups again
    this.next += (this.state.checked - this.before) * 4 + 1000;
    if (this.state.running) this.set({ running: false });
  }

  private take({ soups, finds }: SoupBatch): void {
    const { state } = this;
    const fates = { ...state.fates }, spread = [...state.spread];
    for (const s of soups) {
      fates[s.fate]++;
      if (s.fate !== 'open') spread[Math.min(BINS - 1, Math.floor(s.lifespan / BIN))]++;
    }
    // an endless grower has no lifespan to rank, but is worth more than any that has
    const rank = (s: Soup) => (s.fate === 'grows' ? 1e9 : 0) + s.lifespan;
    const best = [...state.best, ...soups.filter((s) => s.fate !== 'open')].sort((a, b) => rank(b) - rank(a)).slice(0, KEEP);
    let { objects } = state;
    for (const f of finds) {
      objects += f.count;
      const seen = this.finds.get(f.id);
      this.finds.set(f.id, seen ? { ...seen, count: seen.count + f.count } : f);
    }
    const checked = state.checked + soups.length;
    this.set({
      checked, fates, spread, best, objects,
      finds: [...this.finds.values()].sort((a, b) => a.count - b.count || b.shape.length - a.shape.length),
      rate: ((checked - this.before) * 1000) / (performance.now() - this.since),
    });
  }
}
