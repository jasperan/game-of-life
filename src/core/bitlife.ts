// Bit-parallel Life engine on an unbounded board.
//
// The board is a set of 32×32 tiles, one 32-bit word per row. A generation adds the eight
// neighbour bitboards with full adders, so 32 cells are counted at once. Tiles whose own
// 3×3 tile neighbourhood did not change last generation are skipped: settled ash is free.

import { OFF, SPAN, type CellSet, type Rule } from './life.ts';

const T = 32;

/** What the run log needs to know about one generation; small enough to stream from a worker. */
export interface GenStats {
  pop: number;
  minX: number; minY: number; maxX: number; maxY: number;
  /** translation-invariant shape hash, or 0 when the board is empty or above HASH_LIMIT */
  hash: number;
}

/** Above this population a whole-board repeat is not worth hashing for every generation. */
export const HASH_LIMIT = 20_000;

interface Tile {
  tx: number; ty: number;
  cur: Int32Array;
  prev: Int32Array;
  pop: number;
  /** cur differs from prev */
  changed: boolean;
  /** neighbours in DIRS order; the opposite of direction d is 7 - d */
  near: (Tile | null)[];
}

const DIRS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
const TSPAN = 1 << 21;
const TOFF = 1 << 20;
const tileKey = (tx: number, ty: number) => (tx + TOFF) * TSPAN + (ty + TOFF);

function popcount(v: number): number {
  v -= (v >>> 1) & 0x55555555;
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return Math.imul((v + (v >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

const EMPTY = new Int32Array(T);

export class BitLife {
  private tiles = new Map<number, Tile>();
  private readonly born: number[] = [];
  private readonly survive: number[] = [];

  constructor(cells: Iterable<number>, rule: Rule) {
    for (let n = 0; n <= 8; n++) {
      if (rule.born & (1 << n)) this.born.push(n);
      if (rule.survive & (1 << n)) this.survive.push(n);
    }
    for (const k of cells) {
      const x = Math.floor(k / SPAN) - OFF;
      const y = (k % SPAN) - OFF;
      this.tile(x >> 5, y >> 5).cur[y & 31] |= 1 << (x & 31);
    }
    for (const t of this.tiles.values()) {
      for (let y = 0; y < T; y++) t.pop += popcount(t.cur[y]);
    }
  }

  private tile(tx: number, ty: number): Tile {
    const key = tileKey(tx, ty);
    const found = this.tiles.get(key);
    if (found) return found;
    const t: Tile = {
      tx, ty, cur: new Int32Array(T), prev: new Int32Array(T), pop: 0, changed: true,
      near: [null, null, null, null, null, null, null, null],
    };
    for (let d = 0; d < 8; d++) {
      const o = this.tiles.get(tileKey(tx + DIRS[d][0], ty + DIRS[d][1]));
      if (o) { t.near[d] = o; o.near[7 - d] = t; }
    }
    this.tiles.set(key, t);
    return t;
  }

  private drop(t: Tile): void {
    for (let d = 0; d < 8; d++) {
      const o = t.near[d];
      if (o) o.near[7 - d] = null;
    }
    this.tiles.delete(tileKey(t.tx, t.ty));
  }

  /**
   * Make sure every tile that a changed tile's edge can influence exists. The previous edge
   * counts too: losing an edge cell can cause a birth next door just as gaining one can.
   */
  private grow(t: Tile): void {
    const { cur, prev, near } = t;
    const top = cur[0] | prev[0];
    const bottom = cur[31] | prev[31];
    let any = 0;
    for (let y = 0; y < T; y++) any |= cur[y] | prev[y];
    if (top && !near[1]) this.tile(t.tx, t.ty - 1);
    if (bottom && !near[6]) this.tile(t.tx, t.ty + 1);
    if (any & 1 && !near[3]) this.tile(t.tx - 1, t.ty);
    if (any < 0 && !near[4]) this.tile(t.tx + 1, t.ty);
    if (top & 1 && !near[0]) this.tile(t.tx - 1, t.ty - 1);
    if (top < 0 && !near[2]) this.tile(t.tx + 1, t.ty - 1);
    if (bottom & 1 && !near[5]) this.tile(t.tx - 1, t.ty + 1);
    if (bottom < 0 && !near[7]) this.tile(t.tx + 1, t.ty + 1);
  }

  step(): void {
    for (const t of [...this.tiles.values()]) if (t.changed) this.grow(t);

    const active: Tile[] = [];
    for (const t of this.tiles.values()) {
      let on = t.changed;
      for (let d = 0; d < 8 && !on; d++) on = t.near[d]?.changed ?? false;
      if (on) active.push(t);
    }
    for (const t of active) this.next(t);

    // `prev` now holds the next generation of every active tile; swap them all together
    for (const t of this.tiles.values()) t.changed = false;
    for (const t of active) {
      const cur = t.prev;
      const prev = t.cur;
      t.cur = cur;
      t.prev = prev;
      let diff = 0, pop = 0;
      for (let y = 0; y < T; y++) {
        diff |= cur[y] ^ prev[y];
        if (cur[y]) pop += popcount(cur[y]);
      }
      t.pop = pop;
      t.changed = diff !== 0;
      if (pop === 0 && diff === 0) this.drop(t);
    }
  }

  private next(t: Tile): void {
    const { cur, prev: out, near } = t;
    const [nw, n, ne, w, e, sw, s, se] = near;
    const W = w ? w.cur : EMPTY, E = e ? e.cur : EMPTY;
    const { born, survive } = this;
    // the three rows around y, each with its west and east shifted copies
    let a = n ? n.cur[31] : 0;
    let aw = (a << 1) | (nw ? nw.cur[31] >>> 31 : 0);
    let ae = (a >>> 1) | (ne ? ne.cur[31] << 31 : 0);
    let c = cur[0];
    let cw = (c << 1) | (W[0] >>> 31);
    let ce = (c >>> 1) | (E[0] << 31);
    for (let y = 0; y < T; y++) {
      let b: number, bw: number, be: number;
      if (y < 31) {
        b = cur[y + 1];
        bw = (b << 1) | (W[y + 1] >>> 31);
        be = (b >>> 1) | (E[y + 1] << 31);
      } else {
        b = s ? s.cur[0] : 0;
        bw = (b << 1) | (sw ? sw.cur[0] >>> 31 : 0);
        be = (b >>> 1) | (se ? se.cur[0] << 31 : 0);
      }
      if ((a | aw | ae | c | cw | ce | b | bw | be) === 0) {
        out[y] = 0;
      } else {
        // add eight one-bit numbers into s3 s2 s1 s0
        const u1 = aw ^ a, p0 = u1 ^ ae, p1 = (aw & a) | (u1 & ae);
        const u2 = bw ^ b, q0 = u2 ^ be, q1 = (bw & b) | (u2 & be);
        const r0 = cw ^ ce, r1 = cw & ce;
        const u3 = p0 ^ q0, s0 = u3 ^ r0, k0 = (p0 & q0) | (u3 & r0);
        const u4 = p1 ^ q1, v0 = u4 ^ r1, v1 = (p1 & q1) | (u4 & r1);
        const s1 = v0 ^ k0, k1 = v0 & k0;
        const s2 = v1 ^ k1, s3 = v1 & k1;
        let bornBits = 0, liveBits = 0;
        for (let i = 0; i < born.length; i++) {
          const m = born[i];
          bornBits |= (m & 1 ? s0 : ~s0) & (m & 2 ? s1 : ~s1) & (m & 4 ? s2 : ~s2) & (m & 8 ? s3 : ~s3);
        }
        for (let i = 0; i < survive.length; i++) {
          const m = survive[i];
          liveBits |= (m & 1 ? s0 : ~s0) & (m & 2 ? s1 : ~s1) & (m & 4 ? s2 : ~s2) & (m & 8 ? s3 : ~s3);
        }
        out[y] = (~c & bornBits) | (c & liveBits);
      }
      a = c; aw = cw; ae = ce;
      c = b; cw = bw; ce = be;
    }
  }

  stats(): GenStats {
    let pop = 0;
    let minTx = Infinity, minTy = Infinity, maxTx = -Infinity, maxTy = -Infinity;
    for (const t of this.tiles.values()) {
      if (!t.pop) continue;
      pop += t.pop;
      if (t.tx < minTx) minTx = t.tx;
      if (t.tx > maxTx) maxTx = t.tx;
      if (t.ty < minTy) minTy = t.ty;
      if (t.ty > maxTy) maxTy = t.ty;
    }
    if (!pop) return { pop: 0, minX: 0, minY: 0, maxX: -1, maxY: -1, hash: 0 };
    let minX = 31, minY = 31, maxX = 0, maxY = 0;
    for (const t of this.tiles.values()) {
      if (!t.pop) continue;
      if (t.tx === minTx || t.tx === maxTx) {
        let or = 0;
        for (let y = 0; y < T; y++) or |= t.cur[y];
        if (t.tx === minTx) minX = Math.min(minX, 31 - Math.clz32(or & -or));
        if (t.tx === maxTx) maxX = Math.max(maxX, 31 - Math.clz32(or));
      }
      if (t.ty === minTy) { let y = 0; while (!t.cur[y]) y++; if (y < minY) minY = y; }
      if (t.ty === maxTy) { let y = 31; while (!t.cur[y]) y--; if (y > maxY) maxY = y; }
    }
    const s = { pop, minX: minTx * T + minX, minY: minTy * T + minY, maxX: maxTx * T + maxX, maxY: maxTy * T + maxY, hash: 0 };
    if (pop <= HASH_LIMIT) s.hash = this.hash(s.minX, s.minY);
    return s;
  }

  /** Order-independent mix of every live cell's position relative to the bounding box corner. */
  private hash(minX: number, minY: number): number {
    let h1 = 0, h2 = 0;
    for (const t of this.tiles.values()) {
      if (!t.pop) continue;
      const ox = t.tx * T - minX, oy = t.ty * T - minY;
      for (let y = 0; y < T; y++) {
        let w = t.cur[y];
        while (w) {
          const low = w & -w;
          w ^= low;
          let h = Math.imul(ox + 31 - Math.clz32(low) + 1, 0x85ebca6b) ^ Math.imul(oy + y + 1, 0xc2b2ae35);
          h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
          h ^= h >>> 12;
          h1 = (h1 + h) | 0;
          h2 = (h2 + Math.imul(h ^ (h >>> 9), 0x297a2d39)) | 0;
        }
      }
    }
    return (h1 >>> 0) * 0x200000 + (h2 >>> 11) + 1;
  }

  /** Packed keys of every live cell. */
  keys(): Float64Array {
    let pop = 0;
    for (const t of this.tiles.values()) pop += t.pop;
    const out = new Float64Array(pop);
    let i = 0;
    for (const t of this.tiles.values()) {
      if (!t.pop) continue;
      const base = (t.tx * T + OFF) * SPAN + (t.ty * T + OFF);
      for (let y = 0; y < T; y++) {
        let w = t.cur[y];
        while (w) {
          const low = w & -w;
          w ^= low;
          out[i++] = base + (31 - Math.clz32(low)) * SPAN + y;
        }
      }
    }
    return out;
  }

  cells(): CellSet {
    return new Set(this.keys());
  }
}
