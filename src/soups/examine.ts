// What becomes of one random start, and what it leaves behind.

import { RunTracker } from '../core/analysis.ts';
import { BitLife } from '../core/bitlife.ts';
import { census } from '../core/census.ts';
import { makeSoup, unpackX, unpackY, type Bounds, type Rule } from '../core/life.ts';
import type { Keys } from '../core/run.ts';

export interface SoupKind { size: number; symmetric: boolean; rule: Rule }
export type Fate = 'dies' | 'settles' | 'grows' | 'open';

export interface Soup {
  seed: number;
  fate: Fate;
  /** generation at which its fate was sealed; for an open one, how far it was followed */
  lifespan: number;
  /** cells left at that point */
  left: number;
  /** highest population in each of CURVE equal stretches of its life */
  curve: number[];
}

export interface Find {
  /** equal for the same object, however it lies */
  id: string;
  label: string; detail: string; count: number; seed: number; gen: number; box: Bounds; 
  /** rows of 'o' and '.' */
  shape: string;
}

export const DENSITY = 0.36;
export const CURVE = 48;
const LIMIT = 30_000;
/** A rule that fills the plane is given up on here. */
const CROWD = 15_000;
/** A steady population is only a reading, so watch this much longer for a late collision. */
const CONFIRM = 500;

export function examine(seed: number, { size, symmetric, rule }: SoupKind): { soup: Soup; finds: Find[] } {
  const engine = new BitLife(makeSoup({ width: size, height: size, density: DENSITY, seed, style: symmetric ? 'symmetric' : 'soup' }), rule);
  const tracker = new RunTracker(0);
  const pops: number[] = [];
  let gen = 0;
  for (; ; gen++) {
    const s = engine.stats();
    pops.push(s.pop);
    tracker.observe(gen, s, pops);
    if (tracker.ended || s.pop > CROWD || gen >= LIMIT) break;
    if (tracker.trend && gen >= tracker.trend.since + tracker.trend.period * 3 + CONFIRM) break;
    engine.step();
  }
  const end = tracker.events.find((e) => e.kind !== 'peak');
  const fate: Fate = !end ? 'open' : end.kind === 'extinct' ? 'dies' : end.kind === 'growth' ? 'grows' : 'settles';
  const lifespan = end?.gen ?? gen;
  const curve = Array.from({ length: CURVE }, (_, i) => {
    let top = 0;
    for (let g = Math.floor((i * lifespan) / CURVE); g <= ((i + 1) * lifespan) / CURVE; g++) if (pops[g] > top) top = pops[g];
    return top;
  });
  return { soup: { seed, fate, lifespan, left: pops[lifespan], curve }, finds: fate === 'open' ? [] : objects(engine.keys(), rule, seed, gen) };
}

function objects(cells: Keys, rule: Rule, seed: number, gen: number): Find[] {
  const found = new Map<string, Find>();
  for (const o of census(cells, rule)) {
    if (o.kind === 'active') continue;
    // nameless still lifes are told apart by shape; others change theirs, so their kind has to do
    const shape = !o.named && o.kind === 'still' ? drawn(o.cells, o.bbox) : null;
    const id = shape ? upright(shape) : `${o.label}, ${o.detail}`;
    const seen = found.get(id);
    if (seen) seen.count++;
    else found.set(id, { id, label: o.label, detail: o.detail, count: 1, seed, gen, box: o.bbox, shape: shape ?? drawn(o.cells, o.bbox) });
  }
  return [...found.values()];
}

/** The same text for a shape in any of its eight positions. */
export function upright(shape: string): string {
  let rows = shape.split('/');
  let first = shape;
  for (let i = 0; i < 8; i++) {
    // turn a quarter, and mirror once half way
    rows = [...rows[0]].map((_, x) => rows.map((r) => r[x]).reverse().join(''));
    if (i === 3) rows = rows.map((r) => [...r].reverse().join(''));
    const text = rows.join('/');
    if (text < first) first = text;
  }
  return first;
}

function drawn(cells: number[], b: Bounds): string {
  const rows = Array.from({ length: b.h }, () => Array<string>(b.w).fill('.'));
  for (const k of cells) rows[unpackY(k) - b.minY][unpackX(k) - b.minX] = 'o';
  return rows.map((r) => r.join('')).join('/');
}
