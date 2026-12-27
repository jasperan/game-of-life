// Object census: what is on the board right now?
//
// Shape alone is not enough: a glider has two shapes and a pulsar three, and a pair of blocks
// may touch nothing yet sit close enough to look like one object. So each group of cells is lifted
// out and evolved on its own. If it comes back to its starting shape it is an object, with a
// measured period and speed. The name, if it has one, comes from a table of common objects in
// every phase and orientation.

import { BitLife } from './bitlife.ts';
import { speedLabel } from './analysis.ts';
import { SPAN, bounds, fromCoords, step, ruleEquals, LIFE, unpackX, unpackY, type Bounds, type CellSet, type Rule } from './life.ts';

export type ObjectKind = 'still' | 'oscillator' | 'spaceship' | 'active';

export interface CensusObject {
  kind: ObjectKind;
  /** a common name, or a plain description when it has none */
  label: string;
  detail: string;
  named: boolean;
  cells: number[];
  bbox: Bounds;
  pop: number;
  period?: number;
  /** displacement per period, y down */
  dx?: number;
  dy?: number;
}

/** Common objects, one phase each, as rows of cells. The table below derives the rest. */
const COMMON: [name: string, rows: string][] = [
  ['Block', 'oo/oo'],
  ['Beehive', '.oo./o..o/.oo.'],
  ['Loaf', '.oo./o..o/.o.o/..o.'],
  ['Boat', 'oo./o.o/.o.'],
  ['Tub', '.o./o.o/.o.'],
  ['Ship', 'oo./o.o/.oo'],
  ['Pond', '.oo./o..o/o..o/.oo.'],
  ['Barge', '.o../o.o./.o.o/..o.'],
  ['Long boat', 'oo../o.o./.o.o/..o.'],
  ['Long ship', 'oo../o.o./.o.o/..oo'],
  ['Mango', '.oo../o..o./.o..o/..oo.'],
  ['Snake', 'oo.o/o.oo'],
  ['Long snake', '...oo/o.o.o/oo...'],
  ['Boat-tie', '.o..../o.o.../.oo.../...oo./...o.o/....o.'],
  ['Ship-tie', 'oo..../o.o.../.oo.../...oo./...o.o/....oo'],
  ['Aircraft carrier', 'oo../o..o/..oo'],
  ['Eater', 'oo../o.o./..o./..oo'],
  ['Blinker', 'ooo'],
  ['Toad', '.ooo/ooo.'],
  ['Beacon', 'oo../oo../..oo/..oo'],
  ['Clock', '..o./o.o./.o.o/.o..'],
  ['Pulsar', '..ooo...ooo../............./o....o.o....o/o....o.o....o/o....o.o....o/..ooo...ooo../............./..ooo...ooo../o....o.o....o/o....o.o....o/o....o.o....o/............./..ooo...ooo..'],
  ['Pentadecathlon', '..o....o../oo.oooo.oo/..o....o..'],
  ['Figure eight', 'ooo.../ooo.../ooo.../...ooo/...ooo/...ooo'],
  ['Glider', '.o./..o/ooo'],
  ['Lightweight spaceship', '.o..o/o..../o...o/oooo.'],
  ['Middleweight spaceship', '...o../.o...o/o...../o....o/ooooo.'],
  ['Heavyweight spaceship', '...oo../.o....o/o....../o.....o/oooooo.'],
];

const cellsOf = (rows: string): CellSet => fromCoords(rows.split('/').flatMap((row, y) => [...row].flatMap((c, x) => (c === 'o' ? [[x, y] as const] : []))));

/** Position-independent description of a shape. */
const shapeKey = (cells: Iterable<number>, b: Bounds): string => {
  const at: number[] = [];
  for (const k of cells) at.push((unpackY(k) - b.minY) * b.w + unpackX(k) - b.minX);
  return `${b.w}:${at.sort((p, q) => p - q).join()}`;
};

const NAMES = new Map<string, string>();
for (const [name, rows] of COMMON) {
  let cells = cellsOf(rows);
  for (let phase = 0; phase < 30; phase++) {
    let turned = [...cells].map((k) => [unpackX(k), unpackY(k)] as const);
    for (let r = 0; r < 4; r++) {
      turned = turned.map(([x, y]) => [-y, x] as const);
      for (const pts of [turned, turned.map(([x, y]) => [-x, y] as const)]) {
        const set = fromCoords(pts);
        NAMES.set(shapeKey(set, bounds(set)!), name);
      }
    }
    cells = step(cells);
  }
}

/** Longest period looked for. Reaches every object common enough to turn up in a soup. */
const MAX_PERIOD = 60;
/** Bigger groups are still churning; following each one would cost more than it tells. */
const MAX_GROUP = 160;

interface Identity { kind: ObjectKind; label: string; detail: string; named: boolean; period?: number; dx?: number; dy?: number }

/** Evolve a shape alone and see whether it comes back. */
function measure(cells: Iterable<number>, rule: Rule): { period: number; dx: number; dy: number } | null {
  const engine = new BitLife(cells, rule);
  const a = engine.stats();
  for (let period = 1; period <= MAX_PERIOD; period++) {
    engine.step();
    const s = engine.stats();
    if (s.pop === 0 || s.pop > a.pop * 6 + 40) return null;
    if (s.hash === a.hash && s.pop === a.pop) return { period, dx: s.minX - a.minX, dy: s.minY - a.minY };
  }
  return null;
}

const IDENTITIES = new Map<string, Identity | null>();

function identify(cells: number[], b: Bounds, rule: Rule): Identity | null {
  const shape = shapeKey(cells, b);
  const key = `${rule.born}/${rule.survive}/${shape}`;
  const known = IDENTITIES.get(key);
  if (known !== undefined) return known;
  const m = measure(cells, rule);
  let id: Identity | null = null;
  if (m) {
    const name = ruleEquals(rule, LIFE) ? NAMES.get(shape) : undefined;
    const { period, dx, dy } = m;
    if (dx || dy) id = { kind: 'spaceship', label: name ?? 'Spaceship', detail: speedLabel(period, dx, dy), named: !!name, ...m };
    else if (period === 1) id = { kind: 'still', label: name ?? 'Still life', detail: name ? 'still life' : `${cells.length} cells`, named: !!name, ...m };
    else id = { kind: 'oscillator', label: name ?? 'Oscillator', detail: `period ${period}`, named: !!name, ...m };
  }
  if (IDENTITIES.size > 20_000) IDENTITIES.clear();
  IDENTITIES.set(key, id);
  return id;
}

/** Group cells whose centres are within `reach` of each other, horizontally and vertically. */
function groups(cells: Iterable<number>, reach: number): number[][] {
  const left = new Set(cells);
  const offsets: number[] = [];
  for (let dx = -reach; dx <= reach; dx++) for (let dy = -reach; dy <= reach; dy++) if (dx || dy) offsets.push(dx * SPAN + dy);
  const out: number[][] = [];
  for (const start of left) {
    left.delete(start);
    const group = [start];
    for (let i = 0; i < group.length; i++) {
      for (const o of offsets) if (left.delete(group[i] + o)) group.push(group[i] + o);
    }
    out.push(group);
  }
  return out;
}

/** True when the parts, each evolved alone, together do exactly what the whole does. */
function independent(whole: number[], parts: number[][], gens: number, rule: Rule): boolean {
  const all = new BitLife(whole, rule);
  const each = parts.map((p) => new BitLife(p, rule));
  for (let g = 0; g < gens; g++) {
    all.step();
    const union = new Set<number>();
    for (const e of each) { e.step(); for (const k of e.keys()) union.add(k); }
    const keys = all.keys();
    if (keys.length !== union.size) return false;
    for (const k of keys) if (!union.has(k)) return false;
  }
  return true;
}

/**
 * A pulsar with a blinker beside it repeats every 6 generations, but is no new oscillator. Its own
 * pieces mean nothing alone, so take off one piece at a time and see whether two objects are left.
 */
function peel(group: number[], id: Identity, parts: number[][], rule: Rule): { cells: number[]; id: Identity }[] {
  if (parts.length < 3) return [{ cells: group, id }];
  for (const part of parts) {
    const alone = identify(part, bounds(part)!, rule);
    if (!alone) continue;
    const others = parts.filter((p) => p !== part), rest = others.flat();
    const left = identify(rest, bounds(rest)!, rule);
    if (left && independent(group, [part, rest], id.period ?? 12, rule)) return [{ cells: part, id: alone }, ...left.named ? [{ cells: rest, id: left }] : peel(rest, left, others, rule)];
  }
  return [{ cells: group, id }];
}

/**
 * Give an object a name the table does not have. Used for library patterns, so a copperhead is
 * called a copperhead once it has been loaded.
 */
export function nameObject(name: string, cells: Iterable<number>): void {
  const start = new Set(cells);
  if (start.size > MAX_GROUP) return;
  const m = measure(start, LIFE);
  if (!m) return;
  const engine = new BitLife(start, LIFE);
  for (let phase = 0; phase < m.period; phase++) {
    const keys = engine.keys();
    const shape = shapeKey(keys, bounds(keys)!);
    if (NAMES.has(shape)) return;
    NAMES.set(shape, name);
    IDENTITIES.delete(`${LIFE.born}/${LIFE.survive}/${shape}`);
    engine.step();
  }
}

/** Cells of `all` reachable from `start` in hops of `reach`, or null once there are more than `limit`. */
function region(all: Set<number>, start: number[], reach: number, limit: number): number[] | null {
  const found = new Set(start);
  for (const k of found) {
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        const o = k + dx * SPAN + dy;
        if (all.has(o)) found.add(o);
      }
    }
    if (found.size > limit) return null;
  }
  return [...found];
}

export function census(cells: Iterable<number>, rule: Rule = LIFE): CensusObject[] {
  let found: { cells: number[]; id: Identity }[] = [];
  const unknown: number[][] = [];

  // two cells can only affect a common neighbour when they are at most two apart
  for (const group of groups(cells, 2)) {
    const id = group.length <= MAX_GROUP ? identify(group, bounds(group)!, rule) : null;
    if (group.length <= MAX_GROUP && !id?.named) {
      // neighbours that happen to stand close without disturbing each other are separate objects
      const parts = groups(group, 1);
      const ids = parts.length > 1 ? parts.map((p) => identify(p, bounds(p)!, rule)) : [];
      if (ids.length && ids.every((x) => x !== null) && independent(group, parts, id?.period ?? 12, rule)) {
        parts.forEach((p, i) => found.push({ cells: p, id: ids[i]! }));
        continue;
      }
      if (id) { found.push(...peel(group, id, parts, rule)); continue; }
    }
    if (id) found.push({ cells: group, id }); else unknown.push(group);
  }

  // some objects pull further apart than that in one phase, so a part looks unknown on its own
  const active: Identity = { kind: 'active', label: 'Still changing', detail: 'not settled into an object yet', named: false };
  const all = unknown.length ? new Set(cells) : null;
  const claimed = new Set<number>();
  for (const group of unknown) {
    if (claimed.has(group[0])) continue;
    const wide = group.length <= MAX_GROUP ? region(all!, group, 8, MAX_GROUP) : null;
    const id = wide && wide.length > group.length ? identify(wide, bounds(wide)!, rule) : null;
    if (id) {
      for (const k of wide!) claimed.add(k);
      found = found.filter((f) => !claimed.has(f.cells[0]));
      found.push({ cells: wide!, id });
    } else {
      found.push({ cells: group, id: active });
    }
  }
  // a part listed as changing before its other half claimed it
  if (claimed.size) found = found.filter((f) => f.id !== active || !claimed.has(f.cells[0]));
  return found.map((f) => ({ ...f.id, cells: f.cells, bbox: bounds(f.cells)!, pop: f.cells.length }));
}

export interface CensusRow { label: string; kind: ObjectKind; detail: string; named: boolean; count: number; cells: number; boxes: Bounds[] }

const ORDER: Record<ObjectKind, number> = { spaceship: 0, oscillator: 1, still: 2, active: 3 };

/** Rows for display: movers first, then oscillators, still lifes, and whatever is still churning. */
export function censusRows(objects: CensusObject[]): CensusRow[] {
  const rows = new Map<string, CensusRow>();
  for (const o of objects) {
    const key = `${o.label}|${o.detail}`;
    let row = rows.get(key);
    if (!row) { row = { label: o.label, kind: o.kind, detail: o.detail, named: o.named, count: 0, cells: 0, boxes: [] }; rows.set(key, row); }
    row.count++;
    row.cells += o.pop;
    row.boxes.push(o.bbox);
  }
  return [...rows.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || Number(b.named) - Number(a.named) || b.count - a.count);
}
