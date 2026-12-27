// A run: one starting board under one rule, recorded generation by generation.
//
// Population and bounds are kept for every generation. Whole boards are kept every `stride`
// generations and the ones between are recomputed, so any generation can be read back exactly
// while memory stays inside a fixed budget.

import { BitLife, type GenStats } from './bitlife.ts';
import { RunTracker, type RunEvent } from './analysis.ts';
import type { Bounds, Rule } from './life.ts';

/** Packed cell keys (see life.ts). Treated as immutable once handed out. */
export type Keys = Float64Array;

/** Consecutive generations produced elsewhere (the worker), ready to append. */
export interface RunBatch {
  /** STAT_SIZE numbers per generation: pop, minX, minY, maxX, maxY, hash */
  stats: Float64Array;
  snaps: { gen: number; keys: Keys }[];
  /** the board at the last generation of the batch */
  tail: Keys;
}
export const STAT_SIZE = 6;

const BUDGET = 6_000_000;
const RECENT = 32;
/** ages are followed back this many generations; older cells all read as this old */
export const MAX_AGE = 64;

class Numbers {
  data = new Float64Array(1024);
  length = 0;
  push(v: number): void {
    if (this.length === this.data.length) {
      const next = new Float64Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data[this.length++] = v;
  }
}

/** Boards this size are too slow to store every generation while playing. */
export const strideFor = (pop: number) => (pop > 100_000 ? 32 : pop > 20_000 ? 8 : 1);

export class Run {
  readonly firstGen: number;
  readonly rule: Rule;
  stride = 1;
  private pops = new Numbers();
  private boxes = new Numbers();
  private snaps: { gen: number; keys: Keys }[] = [];
  private stored = 0;
  private tracker: RunTracker;
  private head: BitLife;
  private cursor: { gen: number; engine: BitLife } | null = null;
  private recent = new Map<number, Keys>();
  private births: { gen: number; map: Map<number, number> } | null = null;

  constructor(keys: Iterable<number>, rule: Rule, firstGen = 0) {
    this.rule = rule;
    this.firstGen = firstGen;
    this.tracker = new RunTracker(firstGen);
    this.head = new BitLife(keys, rule);
    this.record(firstGen, this.head.stats());
    this.store(firstGen, this.head.keys());
  }

  get lastGen(): number { return this.firstGen + this.pops.length - 1; }
  get events(): RunEvent[] { return this.tracker.events; }
  /** the run died or repeats exactly, so its whole future is known */
  get ended(): boolean { return this.tracker.ended; }
  /** ended, or on a steady trend */
  get decided(): boolean { return this.tracker.ended || this.tracker.trend !== null; }

  private record(gen: number, s: GenStats): void {
    this.pops.push(s.pop);
    this.boxes.push(s.minX); this.boxes.push(s.minY); this.boxes.push(s.maxX); this.boxes.push(s.maxY);
    this.tracker.observe(gen, s, this.pops.data);
  }

  private wants(gen: number): boolean { return (gen - this.firstGen) % this.stride === 0; }

  private store(gen: number, keys: Keys): void {
    this.snaps.push({ gen, keys });
    this.stored += keys.length;
    while (this.stored > BUDGET && this.snaps.length > 2) this.setStride(this.stride * 2);
  }

  private setStride(stride: number): void {
    this.stride = stride;
    this.snaps = this.snaps.filter((s) => this.wants(s.gen));
    this.stored = this.snaps.reduce((sum, s) => sum + s.keys.length, 0);
  }

  /** Simulate up to `gen`, or as far as `budgetMs` allows. Returns the last generation reached. */
  extendTo(gen: number, budgetMs = Infinity): number {
    const stop = budgetMs === Infinity ? Infinity : performance.now() + budgetMs;
    while (this.lastGen < gen) {
      this.head.step();
      const g = this.lastGen + 1;
      const s = this.head.stats();
      const stride = strideFor(s.pop);
      if (stride > this.stride) this.setStride(stride);
      this.record(g, s);
      if (this.wants(g)) this.store(g, this.head.keys());
      if (performance.now() >= stop) break;
    }
    return this.lastGen;
  }

  /** Append generations computed by the worker; `from` must be this run's next generation. */
  append(from: number, batch: RunBatch): void {
    if (from !== this.lastGen + 1) throw new Error(`Run is at ${this.lastGen}, batch starts at ${from}`);
    const { stats } = batch;
    for (let i = 0; i < stats.length; i += STAT_SIZE) {
      this.record(this.lastGen + 1, { pop: stats[i], minX: stats[i + 1], minY: stats[i + 2], maxX: stats[i + 3], maxY: stats[i + 4], hash: stats[i + 5] });
    }
    for (const s of batch.snaps) if (this.wants(s.gen)) this.store(s.gen, s.keys);
    this.head = new BitLife(batch.tail, this.rule);
  }

  private clamp(gen: number): number {
    return Math.max(this.firstGen, Math.min(this.lastGen, Math.floor(gen)));
  }

  popAt(gen: number): number { return this.pops.data[this.clamp(gen) - this.firstGen]; }

  boundsAt(gen: number): Bounds | null {
    const i = (this.clamp(gen) - this.firstGen) * 4;
    const [minX, minY, maxX, maxY] = this.boxes.data.subarray(i, i + 4);
    return maxX < minX ? null : { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
  }

  /** The board at a recorded generation. */
  cellsAt(gen: number): Keys {
    const g = this.clamp(gen);
    const hit = this.recent.get(g);
    if (hit) return hit;
    const keys = this.read(g);
    this.recent.set(g, keys);
    if (this.recent.size > RECENT) this.recent.delete(this.recent.keys().next().value!);
    return keys;
  }

  private read(g: number): Keys {
    let lo = 0, hi = this.snaps.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.snaps[mid].gen <= g) lo = mid; else hi = mid - 1;
    }
    const snap = this.snaps[lo];
    if (snap.gen === g) return snap.keys;
    if (g === this.lastGen) return this.head.keys();
    // playing back between snapshots continues from where the last read stopped
    if (!this.cursor || this.cursor.gen > g || this.cursor.gen < snap.gen) {
      this.cursor = { gen: snap.gen, engine: new BitLife(snap.keys, this.rule) };
    }
    while (this.cursor.gen < g) { this.cursor.engine.step(); this.cursor.gen++; }
    return this.cursor.engine.keys();
  }

  /** How many generations each cell of `cellsAt(gen)` has been continuously alive, up to MAX_AGE. */
  agesAt(gen: number): Float32Array {
    const g = this.clamp(gen);
    let from = this.births;
    if (!from || from.gen > g || g - from.gen > MAX_AGE) {
      const start = Math.max(this.firstGen, g - MAX_AGE);
      from = { gen: start, map: new Map() };
      for (const k of this.cellsAt(start)) from.map.set(k, start);
    }
    let map = from.map;
    for (let at = from.gen + 1; at <= g; at++) {
      const next = new Map<number, number>();
      for (const k of this.cellsAt(at)) next.set(k, map.get(k) ?? at);
      map = next;
    }
    this.births = { gen: g, map };
    return Float32Array.from(this.cellsAt(g), (k) => Math.min(MAX_AGE, g - map.get(k)!));
  }
}
