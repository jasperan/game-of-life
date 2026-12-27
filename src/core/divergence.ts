// Two runs that start one change apart, stepped together, and how far apart they have grown.

import { BitLife } from './bitlife.ts';
import { SPAN, type Bounds, type Rule } from './life.ts';
import { Run, type Keys } from './run.ts';

export interface Difference { a: Keys; b: Keys; onlyA: Keys; onlyB: Keys; /** share of all live positions that are live on one board only */ share: number }

export class Divergence {
  /** first generation at which the boards differ after the start is accounted for, or null */
  first: number | null = null;
  private readonly runA: Run;
  private readonly runB: Run;
  private readonly shares: number[] = [];

  /** `flips` are cells whose state is inverted in the second start. */
  constructor(cells: Keys, ruleA: Rule, flips: number[], ruleB: Rule) {
    const start = new Set(cells);
    for (const k of flips) if (!start.delete(k)) start.add(k);
    this.runA = new Run(cells, ruleA);
    this.runB = new Run(start, ruleB);
    this.measure(0);
  }

  get lastGen(): number { return this.shares.length - 1; }

  share(gen: number): number { return this.shares[gen]; }

  private measure(gen: number): void {
    const { share } = this.compute(gen);
    this.shares.push(share);
    if (share > 0 && this.first === null) this.first = gen;
  }

  extendTo(gen: number): void {
    while (this.lastGen < gen) {
      const g = this.lastGen + 1;
      this.runA.extendTo(g);
      this.runB.extendTo(g);
      this.measure(g);
    }
  }

  private compute(gen: number): Difference {
    const a = this.runA.cellsAt(gen), b = this.runB.cellsAt(gen);
    const inA = new Set(a), inB = new Set(b);
    const onlyA = a.filter((k) => !inB.has(k)), onlyB = b.filter((k) => !inA.has(k));
    const all = a.length + onlyB.length;
    return { a, b, onlyA, onlyB, share: all ? (onlyA.length + onlyB.length) / all : 0 };
  }

  at(gen: number): Difference { return this.compute(Math.min(gen, this.lastGen)); }

  /** One frame for both boards. It covers everything up to this generation, so it only zooms out. */
  view(gen: number): { cx: number; cy: number; w: number; h: number } {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const take = (b: Bounds | null) => {
      if (!b) return;
      x0 = Math.min(x0, b.minX); y0 = Math.min(y0, b.minY); x1 = Math.max(x1, b.maxX + 1); y1 = Math.max(y1, b.maxY + 1);
    };
    // looking a little ahead keeps the edge from being hit and the zoom from ticking every step
    const until = Math.min(this.lastGen, Math.ceil((gen + 1) / 30) * 30);
    for (let g = 0; g <= until; g++) { take(this.runA.boundsAt(g)); take(this.runB.boundsAt(g)); }
    if (x1 < x0) return { cx: 0, cy: 0, w: 20, h: 20 };
    return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: Math.max(16, (x1 - x0) * 1.15 + 4), h: Math.max(16, (y1 - y0) * 1.15 + 4) };
  }
}

const PROBE_GENS = 240;
const PROBE_EVERY = 20;
const PROBE_CELLS = 1500;
const PROBE_MS = 80;

/**
 * The single cell whose change tells the best story: removing one, or adding one that touches the
 * pattern, so that both boards live on and grow as different as possible.
 */
export function tellingCell(cells: Keys, rule: Rule): number {
  const alive = new Set(cells);
  const choices = new Set(cells);
  for (const k of cells) for (const d of [-SPAN, -1, 1, SPAN, -SPAN - 1, -SPAN + 1, SPAN - 1, SPAN + 1]) choices.add(k + d);
  if (cells.length > PROBE_CELLS) return cells[cells.length >> 1];

  const plain: Set<number>[] = [];
  const life = new BitLife(cells, rule);
  for (let g = PROBE_EVERY; g <= PROBE_GENS; g += PROBE_EVERY) {
    for (let i = 0; i < PROBE_EVERY; i++) life.step();
    plain.push(new Set(life.keys()));
  }
  // look all over the pattern even when there is no time for every cell
  const list = [...choices].sort((a, b) => a - b);
  const stride = Math.max(1, Math.round(list.length * 0.382));
  const until = performance.now() + PROBE_MS;
  let best = list[0], most = -1;
  const tried = new Set<number>();
  for (let i = 0, at = 0; i < list.length; i++, at = (at + stride) % list.length) {
    while (tried.has(at)) at = (at + 1) % list.length;
    tried.add(at);
    const k = list[at];
    const start = new Set(alive);
    if (!start.delete(k)) start.add(k);
    const other = new BitLife(start, rule);
    let score = 0;
    for (const was of plain) {
      for (let g = 0; g < PROBE_EVERY; g++) other.step();
      const now = other.keys();
      if (!now.length) { score *= 0.1; break; }
      let shared = 0;
      for (const c of now) if (was.has(c)) shared++;
      score += now.length + was.size - 2 * shared;
    }
    if (score > most) { most = score; best = k; }
    if (performance.now() > until) break;
  }
  return best;
}
