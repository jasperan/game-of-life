// Conway's Game of Life on an unbounded square grid.
// Cells are packed into exact JS numbers: 25 bits for x and 25 bits for y, offset by OFF.
// key = (x + OFF) * SPAN + (y + OFF), so decode is one division and one modulo.
// Exact integer range: x, y in [-16,777,216, 16,777,215].

export const OFF = 1 << 24;
export const SPAN = 1 << 25;

export const pack = (x: number, y: number): number => (x + OFF) * SPAN + (y + OFF);
export const unpackX = (k: number): number => Math.floor(k / SPAN) - OFF;
export const unpackY = (k: number): number => (k % SPAN) - OFF;

export interface Rule {
  /** bitmask: bit n set if a dead cell with n neighbours is born */
  born: number;
  /** bitmask: bit n set if a live cell with n neighbours survives */
  survive: number;
}

export const LIFE: Rule = { born: 1 << 3, survive: (1 << 2) | (1 << 3) };

export interface RulePreset {
  id: string;
  name: string;
  born: number[];
  survive: number[];
  note: string;
}

const mask = (ns: number[]) => ns.reduce((m, n) => m | (1 << n), 0);
const preset = (id: string, name: string, b: number[], s: number[], note: string): RulePreset => ({
  id, name, born: b, survive: s, note,
});

export const RULE_PRESETS: RulePreset[] = [
  preset('life', 'Life', [3], [2, 3], 'B3/S23 · Conway, 1970'),
  preset('highlife', 'HighLife', [3, 6], [2, 3], 'B36/S23 · replicator'),
  preset('daynight', 'Day & Night', [3, 6, 7, 8], [3, 4, 6, 7, 8], 'B3678/S34678 · symmetric'),
  preset('seeds', 'Seeds', [2], [], 'B2/S · everything dies each step'),
  preset('diamoeba', 'Diamoeba', [3, 5, 6, 7, 8], [5, 6, 7, 8], 'B35678/S5678 · blobs'),
  preset('maze', 'Maze', [3], [1, 2, 3, 4, 5], 'B3/S12345 · fills the plane'),
  preset('mazectric', 'Mazectric', [3], [1, 2, 3, 4], 'B3/S1234 · long corridors'),
  preset('2x2', '2x2', [3, 6], [2, 5], 'B36/S25 · four-cell blocks'),
  preset('34life', '34 Life', [3, 4], [3, 4], 'B34/S34 · chaotic'),
];

export function ruleFromPreset(p: RulePreset): Rule {
  return { born: mask(p.born), survive: mask(p.survive) };
}

export function ruleToString(r: Rule): string {
  const b: number[] = [];
  const s: number[] = [];
  for (let n = 0; n <= 8; n++) {
    if (r.born & (1 << n)) b.push(n);
    if (r.survive & (1 << n)) s.push(n);
  }
  return `B${b.join('')}/S${s.join('')}`;
}

/** Parse B3/S23, b3/s23, S23/B3, or the older 23/3 (survive/born) notation. */
export function parseRule(text: string): Rule | null {
  const t = text.trim().replace(/\s+/g, '');
  if (!t) return null;
  const digits = (s: string) => {
    let m = 0;
    for (const ch of s) m |= 1 << Number(ch);
    return m;
  };
  const bs = t.match(/^b([0-8]*)\/s([0-8]*)$/i);
  if (bs) return { born: digits(bs[1]), survive: digits(bs[2]) };
  const sb = t.match(/^s([0-8]*)\/b([0-8]*)$/i) ?? t.match(/^([0-8]*)\/([0-8]*)$/);
  if (sb) return { born: digits(sb[2]), survive: digits(sb[1]) };
  return null;
}

/**
 * Why a well-formed rule cannot run here, or null when it can. With B0 every empty cell of the
 * infinite plane is born at once, which a board that stores only live cells cannot represent.
 */
export function ruleProblem(r: Rule): string | null {
  return r.born & 1 ? 'B0 rules light the whole infinite plane and are not supported' : null;
}

export const ruleEquals = (a: Rule, b: Rule) => a.born === b.born && a.survive === b.survive;

export type CellSet = Set<number>;

export function fromCoords(coords: Iterable<readonly [number, number]>): CellSet {
  const out: CellSet = new Set();
  for (const [x, y] of coords) out.add(pack(Math.round(x), Math.round(y)));
  return out;
}

export function toCoords(cells: CellSet): [number, number][] {
  const out: [number, number][] = [];
  for (const k of cells) out.push([unpackX(k), unpackY(k)]);
  return out;
}

/**
 * One generation of a Life-like rule without B0. This is the simple reference engine, right
 * for a handful of cells; runs use BitLife, and the tests hold the two equal.
 */
export function step(cells: CellSet, rule: Rule = LIFE): CellSet {
  const counts = new Map<number, number>();
  for (const k of cells) {
    // neighbours in key space: row above, same row, row below
    const up = k - SPAN;
    const dn = k + SPAN;
    counts.set(up - 1, (counts.get(up - 1) ?? 0) + 1);
    counts.set(up, (counts.get(up) ?? 0) + 1);
    counts.set(up + 1, (counts.get(up + 1) ?? 0) + 1);
    counts.set(k - 1, (counts.get(k - 1) ?? 0) + 1);
    counts.set(k + 1, (counts.get(k + 1) ?? 0) + 1);
    counts.set(dn - 1, (counts.get(dn - 1) ?? 0) + 1);
    counts.set(dn, (counts.get(dn) ?? 0) + 1);
    counts.set(dn + 1, (counts.get(dn + 1) ?? 0) + 1);
  }
  const out: CellSet = new Set();
  for (const [k, n] of counts) {
    const alive = cells.has(k);
    const bit = 1 << n;
    if (alive ? (rule.survive & bit) !== 0 : (rule.born & bit) !== 0) out.add(k);
  }
  if (rule.survive & 1) {
    // S0: an isolated live cell keeps its zero neighbours, but it is absent from
    // `counts` when nothing surrounds it. Re-check every live cell.
    for (const k of cells) if (!counts.has(k)) out.add(k);
  }
  return out;
}

/** Advance n generations in place on a working set; returns the new set. */
export function advance(cells: CellSet, n: number, rule: Rule = LIFE): CellSet {
  let cur = cells;
  for (let i = 0; i < n; i++) cur = step(cur, rule);
  return cur;
}

export interface Bounds {
  minX: number; minY: number; maxX: number; maxY: number;
  w: number; h: number;
}

export function bounds(cells: Iterable<number>): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const k of cells) {
    const x = Math.floor(k / SPAN) - OFF;
    const y = (k % SPAN) - OFF;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (maxX < minX) return null;
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Length of the shortest stretch that holds most of the values, widened by itself on both sides. */
function mostOf(values: Float64Array): [number, number] {
  values.sort();
  const n = values.length, need = Math.max(1, Math.ceil(n * 0.7));
  let at = 0;
  for (let i = 1; i + need <= n; i++) if (values[i + need - 1] - values[i] < values[at + need - 1] - values[at]) at = i;
  const lo = values[at], hi = values[at + need - 1], reach = hi - lo + 24;
  return [lo - reach, hi + reach];
}

/** Bounds of the pattern without the few ships that have left it far behind. */
export function bodyBounds(cells: ArrayLike<number> & Iterable<number>): Bounds | null {
  // a sample is enough to find where the crowd is
  const every = Math.max(1, Math.floor(cells.length / 20_000));
  const n = Math.ceil(cells.length / every);
  if (!n) return null;
  const xs = new Float64Array(n), ys = new Float64Array(n);
  for (let i = 0; i < n; i++) { xs[i] = unpackX(cells[i * every]); ys[i] = unpackY(cells[i * every]); }
  const [x0, x1] = mostOf(xs), [y0, y1] = mostOf(ys);
  const near: number[] = [];
  for (const k of cells) { const x = unpackX(k), y = unpackY(k); if (x >= x0 && x <= x1 && y >= y0 && y <= y1) near.push(k); }
  return bounds(near);
}

export function translate(cells: CellSet, dx: number, dy: number): CellSet {
  const out: CellSet = new Set();
  const dk = dx * SPAN + dy;
  for (const k of cells) out.add(k + dk);
  return out;
}

export interface SoupOptions {
  width: number;
  height: number;
  density: number;
  seed: number;
  /** centre of the soup in grid coordinates */
  cx?: number;
  cy?: number;
  /** 'soup' random fill, 'symmetric' mirrored both axes */
  style?: 'soup' | 'symmetric';
}

/** Deterministic mulberry32 generator. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeSoup(o: SoupOptions): CellSet {
  const rnd = mulberry32(o.seed);
  const out: CellSet = new Set();
  const cx = o.cx ?? 0;
  const cy = o.cy ?? 0;
  const x0 = cx - Math.floor(o.width / 2);
  const y0 = cy - Math.floor(o.height / 2);
  if (o.style === 'symmetric') {
    const hw = Math.ceil(o.width / 2);
    const hh = Math.ceil(o.height / 2);
    for (let y = 0; y < hh; y++) {
      for (let x = 0; x < hw; x++) {
        if (rnd() < o.density) {
          for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
            out.add(pack(x0 + x + (sx < 0 ? o.width - 1 - 2 * x : 0), y0 + y + (sy < 0 ? o.height - 1 - 2 * y : 0)));
          }
        }
      }
    }
    return out;
  }
  for (let y = 0; y < o.height; y++) {
    for (let x = 0; x < o.width; x++) {
      if (rnd() < o.density) out.add(pack(x0 + x, y0 + y));
    }
  }
  return out;
}
