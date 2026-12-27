// HashLife: Gosper's algorithm for the far future.
//
// The board is a quadtree in which equal squares are stored once, and the future of each distinct
// square is worked out once. Patterns that repeat themselves in space or time then cost almost
// nothing: a glider gun reaches generation one billion about as fast as generation one million.
// A chaotic board has little to reuse, so for the near future BitLife is the better engine.
//
// Nodes are numbers into flat arrays. 0 to 15 are the 2×2 squares (level 1); a node at level n
// covers 2^n × 2^n cells.

import { OFF, SPAN, type Rule } from './life.ts';

/** Thrown when a step needs more distinct squares than fit; the caller retries with a shorter one. */
class Full extends Error { }

const FIRST_CAPACITY = 1 << 17;
export const MAX_NODES = 1 << 23;

export class HashLife {
  /** squares created since the start, for progress reports */
  made = 0;
  onWork: (() => void) | null = null;

  private nw = new Int32Array(FIRST_CAPACITY);
  private ne = new Int32Array(FIRST_CAPACITY);
  private sw = new Int32Array(FIRST_CAPACITY);
  private se = new Int32Array(FIRST_CAPACITY);
  /** this square's middle half, 2^min(level - 2, exp) generations on; -1 while unknown */
  private next = new Int32Array(FIRST_CAPACITY).fill(-1);
  private chain = new Int32Array(FIRST_CAPACITY);
  private level = new Uint8Array(FIRST_CAPACITY);
  private pop = new Float64Array(FIRST_CAPACITY);
  private heads = new Int32Array(FIRST_CAPACITY).fill(-1);
  private count = 16;
  private empty: number[] = [];
  private exp = 0;
  private root: number;
  /** board coordinate of the root's top left cell */
  private x = 0;
  private y = 0;
  /** the middle 2×2 of every 4×4 square, one generation on */
  private readonly table = new Uint8Array(65536);
  private readonly limit: number;

  constructor(cells: Iterable<number>, rule: Rule, limit = MAX_NODES) {
    this.limit = limit;
    for (let i = 0; i < 16; i++) {
      this.level[i] = 1;
      this.pop[i] = (i & 1) + ((i >> 1) & 1) + ((i >> 2) & 1) + (i >> 3);
    }
    const bit = (x: number, y: number) => ((x >> 1) | ((y >> 1) << 1)) * 4 + ((x & 1) | ((y & 1) << 1));
    for (let square = 0; square < 65536; square++) {
      let out = 0;
      for (let y = 1; y <= 2; y++) {
        for (let x = 1; x <= 2; x++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) n += (square >> bit(x + dx, y + dy)) & 1;
          const alive = (square >> bit(x, y)) & 1;
          if (((alive ? rule.survive : rule.born) >> n) & 1) out |= 1 << ((x - 1) | ((y - 1) << 1));
        }
      }
      this.table[square] = out;
    }
    this.root = this.build(cells);
  }

  get population(): number { return this.pop[this.root]; }

  private build(cells: Iterable<number>): number {
    let minX = Infinity, minY = Infinity;
    const keys = [...cells];
    for (const k of keys) {
      const x = Math.floor(k / SPAN) - OFF, y = (k % SPAN) - OFF;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
    }
    if (!keys.length) return this.blank(3);
    this.x = minX;
    this.y = minY;
    // SPAN also separates the two coordinates here: neither can exceed 25 bits
    let layer = new Map<number, number>();
    for (const k of keys) {
      const x = Math.floor(k / SPAN) - OFF - minX, y = (k % SPAN) - OFF - minY;
      const at = Math.floor(x / 2) * SPAN + Math.floor(y / 2);
      layer.set(at, (layer.get(at) ?? 0) | (1 << ((x & 1) | ((y & 1) << 1))));
    }
    for (let level = 1; level < 3 || layer.size > 1 || !layer.has(0); level++) {
      const up = new Map<number, number>();
      const e = this.blank(level);
      for (const at of layer.keys()) {
        const px = Math.floor(Math.floor(at / SPAN) / 2), py = Math.floor((at % SPAN) / 2);
        const key = px * SPAN + py;
        if (up.has(key)) continue;
        const get = (dx: number, dy: number) => layer.get((px * 2 + dx) * SPAN + py * 2 + dy) ?? e;
        up.set(key, this.join(get(0, 0), get(1, 0), get(0, 1), get(1, 1)));
      }
      layer = up;
    }
    return layer.get(0)!;
  }

  private blank(level: number): number {
    while (this.empty.length < level) {
      const e = this.empty[this.empty.length - 1];
      this.empty.push(this.empty.length ? this.join(e, e, e, e) : 0);
    }
    return this.empty[level - 1];
  }

  private slot(a: number, b: number, c: number, d: number): number {
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35) ^ Math.imul(d, 0x27d4eb2f);
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    return (h ^ (h >>> 13)) & (this.heads.length - 1);
  }

  /** The one node with these four quarters. */
  private join(a: number, b: number, c: number, d: number): number {
    const slot = this.slot(a, b, c, d);
    for (let i = this.heads[slot]; i >= 0; i = this.chain[i]) {
      if (this.nw[i] === a && this.ne[i] === b && this.sw[i] === c && this.se[i] === d) return i;
    }
    if (this.count === this.nw.length) {
      if (this.count >= this.limit) throw new Full();
      this.grow();
      return this.join(a, b, c, d);
    }
    const id = this.count++;
    this.nw[id] = a; this.ne[id] = b; this.sw[id] = c; this.se[id] = d;
    this.next[id] = -1;
    this.level[id] = this.level[a] + 1;
    this.pop[id] = this.pop[a] + this.pop[b] + this.pop[c] + this.pop[d];
    this.chain[id] = this.heads[slot];
    this.heads[slot] = id;
    if ((++this.made & 0x3ffff) === 0) this.onWork?.();
    return id;
  }

  private grow(): void {
    const size = this.nw.length * 2;
    const wider = (from: Int32Array) => { const to = new Int32Array(size); to.set(from); return to; };
    this.nw = wider(this.nw); this.ne = wider(this.ne); this.sw = wider(this.sw); this.se = wider(this.se);
    this.next = wider(this.next); this.chain = wider(this.chain);
    const level = new Uint8Array(size), pop = new Float64Array(size);
    level.set(this.level); pop.set(this.pop);
    this.level = level; this.pop = pop;
    this.heads = new Int32Array(size);
    this.rehash();
  }

  private rehash(): void {
    this.heads.fill(-1);
    for (let i = 16; i < this.count; i++) {
      const slot = this.slot(this.nw[i], this.ne[i], this.sw[i], this.se[i]);
      this.chain[i] = this.heads[slot];
      this.heads[slot] = i;
    }
  }

  /** Forget every square the present board does not use. */
  private collect(): void {
    const keep = new Int32Array(this.count).fill(-1);
    for (let i = 0; i < 16; i++) keep[i] = i;
    const todo = [this.root, ...this.empty];
    while (todo.length) {
      const i = todo.pop()!;
      if (keep[i] >= 0) continue;
      keep[i] = 0;
      todo.push(this.nw[i], this.ne[i], this.sw[i], this.se[i]);
    }
    // quarters are always older than the whole, so one pass in order can close the gaps
    let to = 16;
    for (let i = 16; i < this.count; i++) {
      if (keep[i] < 0) continue;
      keep[i] = to;
      this.nw[to] = keep[this.nw[i]]; this.ne[to] = keep[this.ne[i]]; this.sw[to] = keep[this.sw[i]]; this.se[to] = keep[this.se[i]];
      this.level[to] = this.level[i];
      this.pop[to] = this.pop[i];
      this.next[to] = -1;
      to++;
    }
    this.count = to;
    this.root = keep[this.root];
    this.empty = this.empty.map((i) => keep[i]);
    this.rehash();
  }

  /** The middle half of a square, now. */
  private middle(n: number): number {
    const a = this.nw[n], b = this.ne[n], c = this.sw[n], d = this.se[n];
    if (this.level[n] === 2) return ((a >> 3) & 1) | (((b >> 2) & 1) << 1) | (((c >> 1) & 1) << 2) | ((d & 1) << 3);
    return this.join(this.se[a], this.sw[b], this.ne[c], this.nw[d]);
  }

  /** The middle half of a square, 2^min(level - 2, exp) generations on. */
  private future(n: number): number {
    const known = this.next[n];
    if (known >= 0) return known;
    const level = this.level[n];
    let out: number;
    if (this.pop[n] === 0) {
      out = this.blank(level - 1);
    } else if (level === 2) {
      out = this.table[this.nw[n] | (this.ne[n] << 4) | (this.sw[n] << 8) | (this.se[n] << 12)];
    } else {
      const a = this.nw[n], b = this.ne[n], c = this.sw[n], d = this.se[n];
      // nine overlapping squares half the size; a square bigger than the step waits in the first half
      const first = level - 2 > this.exp ? (i: number) => this.middle(i) : (i: number) => this.future(i);
      const r00 = first(a);
      const r01 = first(this.join(this.ne[a], this.nw[b], this.se[a], this.sw[b]));
      const r02 = first(b);
      const r10 = first(this.join(this.sw[a], this.se[a], this.nw[c], this.ne[c]));
      const r11 = first(this.join(this.se[a], this.sw[b], this.ne[c], this.nw[d]));
      const r12 = first(this.join(this.sw[b], this.se[b], this.nw[d], this.ne[d]));
      const r20 = first(c);
      const r21 = first(this.join(this.ne[c], this.nw[d], this.se[c], this.sw[d]));
      const r22 = first(d);
      out = this.join(
        this.future(this.join(r00, r01, r10, r11)), this.future(this.join(r01, r02, r11, r12)),
        this.future(this.join(r10, r11, r20, r21)), this.future(this.join(r11, r12, r21, r22)),
      );
    }
    this.next[n] = out;
    return out;
  }

  private expand(): void {
    const n = this.root, level = this.level[n], e = this.blank(level - 1);
    const out = this.join(
      this.join(e, e, e, this.nw[n]), this.join(e, e, this.ne[n], e),
      this.join(e, this.sw[n], e, e), this.join(this.se[n], e, e, e),
    );
    this.root = out;
    this.x -= 2 ** (level - 1);
    this.y -= 2 ** (level - 1);
  }

  private leap(exp: number): void {
    if (exp !== this.exp) {
      // squares small enough to have been at full speed under both steps keep their futures
      const same = Math.min(exp, this.exp) + 2;
      for (let i = 16; i < this.count; i++) if (this.level[i] > same) this.next[i] = -1;
      this.exp = exp;
    }
    while (this.level[this.root] < exp + 1) this.expand();
    // two rings of empty space: nothing travels further than 2^exp cells in 2^exp generations
    this.expand();
    this.expand();
    const level = this.level[this.root];
    this.root = this.future(this.root);
    this.x += 2 ** (level - 2);
    this.y += 2 ** (level - 2);
    while (this.level[this.root] > 3) {
      const m = this.middle(this.root);
      if (this.pop[m] !== this.pop[this.root]) break;
      this.x += 2 ** (this.level[this.root] - 2);
      this.y += 2 ** (this.level[this.root] - 2);
      this.root = m;
    }
  }

  /** Move 2^exp generations ahead. */
  advance(exp: number): void {
    const before = { root: this.root, x: this.x, y: this.y };
    try {
      this.leap(exp);
    } catch (e) {
      if (!(e instanceof Full)) throw e;
      if (exp === 0) throw new Error('This board has too little repetition to look that far ahead');
      Object.assign(this, before);
      this.collect();
      this.advance(exp - 1);
      this.collect();
      this.advance(exp - 1);
    }
  }

  /** Packed keys of every live cell, or null when some lie beyond the coordinates a key can hold. */
  keys(): Float64Array | null {
    const out = new Float64Array(this.population);
    let at = 0, inside = true;
    const put = (x: number, y: number) => {
      if (x < -OFF || x >= OFF || y < -OFF || y >= OFF) inside = false; else out[at++] = (x + OFF) * SPAN + y + OFF;
    };
    const walk = (n: number, x: number, y: number) => {
      if (!inside || !this.pop[n]) return;
      if (n < 16) {
        for (let i = 0; i < 4; i++) if ((n >> i) & 1) put(x + (i & 1), y + (i >> 1));
        return;
      }
      const half = 2 ** (this.level[n] - 1);
      walk(this.nw[n], x, y);
      walk(this.ne[n], x + half, y);
      walk(this.sw[n], x, y + half);
      walk(this.se[n], x + half, y + half);
    };
    walk(this.root, this.x, this.y);
    return inside ? out : null;
  }
}
