// Reads a run generation by generation and works out what became of it.

import type { GenStats } from './bitlife.ts';

export type EventKind = 'extinct' | 'still' | 'oscillator' | 'spaceship' | 'settled' | 'growth' | 'peak';

export interface RunEvent {
  gen: number;
  kind: EventKind;
  title: string;
  detail: string;
  period?: number;
  /** displacement per period, y down */
  dx?: number;
  dy?: number;
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

/**
 * Speed as Life people write it: cells per generation as a fraction of c, taken along the longer
 * axis. A glider moves (1, 1) in 4 generations: "c/4 diagonal". A weekender moves 2 in 7: "2c/7".
 */
export function speedLabel(period: number, dx: number, dy: number): string {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  const d = Math.max(ax, ay);
  const g = gcd(d, period);
  const n = d / g, p = period / g;
  const speed = `${n === 1 ? '' : n}c${p === 1 ? '' : `/${p}`}`;
  return `${speed} ${ax === 0 || ay === 0 ? 'orthogonal' : ax === ay ? 'diagonal' : 'oblique'}`;
}

interface Trend { period: number; gain: number; since: number }

/** long enough for switch engines, which lay their blocks every 288 generations or fire every 384 */
const MAX_TREND_PERIOD = 400;
/** a trend must hold at least this long before it is reported */
const TREND_WINDOW = 150;
/** a high counts as the peak once it has stood this long, or the run is over */
const PEAK_STANDS = 120;

/**
 * Look for a population that repeats with a constant gain: pop(g) = pop(g - p) + k throughout a
 * window. k = 0 is a settled board with ships leaving it; k > 0 is a gun or a puffer.
 */
export function findTrend(pops: ArrayLike<number>, count: number): Trend | null {
  const end = count - 1;
  for (let p = 1; p <= MAX_TREND_PERIOD; p++) {
    const window = Math.max(TREND_WINDOW, 3 * p);
    if (end - window - p < 0) break;
    const gain = pops[end] - pops[end - p];
    if (gain < 0) continue;
    let i = end - 1;
    while (i - p >= 0 && pops[i] - pops[i - p] === gain) i--;
    if (end - i >= window) return { period: p, gain, since: i + 1 - p };
  }
  return null;
}

const n = (v: number) => v.toLocaleString('en-US');

/**
 * The board is deterministic, so the first exact repeat settles its fate for good and is reported
 * once. Runs that never repeat as a whole (a gun, or ash with gliders flying off) are read from
 * their population instead; that reading is withdrawn if a later collision breaks it.
 */
export class RunTracker {
  /** nothing new can happen: the board died or repeats */
  ended = false;
  trend: Trend | null = null;
  private seen = new Map<number, { gen: number; pop: number; minX: number; minY: number; w: number; h: number }>();
  private outcome: RunEvent | null = null;
  private peak = { gen: 0, pop: 0 };
  private startPop = 0;
  private at = 0;
  private list: RunEvent[] | null = null;

  private readonly firstGen: number;

  constructor(firstGen: number) {
    this.firstGen = firstGen;
  }

  /** `pops` holds the population of every generation from the first, including this one. */
  observe(gen: number, s: GenStats, pops: ArrayLike<number>): void {
    const count = gen - this.firstGen + 1;
    if (count === 1) this.startPop = s.pop;
    this.at = gen;
    if (gen - this.peak.gen === PEAK_STANDS) this.list = null;
    if (this.ended) return;
    if (s.pop > this.peak.pop) { this.peak = { gen, pop: s.pop }; this.list = null; }

    if (s.pop === 0) {
      this.ended = true;
      this.trend = null;
      if (this.startPop) this.outcome = { gen, kind: 'extinct', title: 'Extinct', detail: `The last cells die at generation ${n(gen)}` };
      this.list = null;
      return;
    }

    if (s.hash) {
      const w = s.maxX - s.minX, h = s.maxY - s.minY;
      const was = this.seen.get(s.hash);
      if (was && was.pop === s.pop && was.w === w && was.h === h) {
        this.finish(was.gen, gen - was.gen, s.minX - was.minX, s.minY - was.minY, s.pop);
        return;
      }
      if (!was) this.seen.set(s.hash, { gen, pop: s.pop, minX: s.minX, minY: s.minY, w, h });
    }

    if (this.trend) {
      const { period, gain } = this.trend;
      if (pops[count - 1] - pops[count - 1 - period] !== gain) { this.trend = null; this.list = null; }
    } else if (count % 30 === 0) {
      this.trend = findTrend(pops, count);
      if (this.trend) this.list = null;
    }
  }

  private finish(gen: number, period: number, dx: number, dy: number, pop: number): void {
    this.ended = true;
    this.trend = null;
    this.seen.clear();
    this.list = null;
    const cells = `${n(pop)} cells`;
    if (dx || dy) this.outcome = { gen, kind: 'spaceship', title: 'Spaceship', detail: `${speedLabel(period, dx, dy)}, period ${period}`, period, dx, dy };
    else if (period === 1) this.outcome = { gen, kind: 'still', title: 'Still life', detail: `${cells}, never changes again`, period };
    else this.outcome = { gen, kind: 'oscillator', title: 'Oscillator', detail: `Repeats every ${period} generations`, period };
  }

  /** What is known so far, in order of generation. */
  get events(): RunEvent[] {
    if (this.list) return this.list;
    const out: RunEvent[] = [];
    if (this.outcome) out.push(this.outcome);
    if (this.trend) {
      const { period, gain, since } = this.trend;
      out.push(gain
        ? { gen: since, kind: 'growth', title: 'Linear growth', detail: `+${n(gain)} cells every ${period === 1 ? 'generation' : `${period} generations`}`, period }
        : { gen: since, kind: 'settled', title: 'Settled', detail: 'Population steady, with ships still escaping', period });
    }
    const endless = this.trend !== null && this.trend.gain > 0;
    const stands = this.ended || this.at - this.peak.gen >= PEAK_STANDS;
    if (!endless && stands && this.peak.gen - this.firstGen >= 30 && this.peak.pop >= this.startPop * 1.5) {
      out.push({ gen: this.peak.gen, kind: 'peak', title: 'Peak', detail: `${n(this.peak.pop)} cells, the most so far` });
    }
    this.list = out.sort((a, b) => a.gen - b.gen);
    return this.list;
  }
}
