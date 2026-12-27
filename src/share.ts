// Links that carry the whole board. Everything sits after the #, so it never leaves the browser.

import { bounds, parseRule, ruleProblem, ruleToString, type Rule } from './core/life.ts';
import { parseRLE, writeRLE } from './core/rle.ts';
import { DEFAULT_SPEC, type FilmSpec } from './film/scene.ts';

export interface Shared {
  /** a library pattern, or the cells themselves */
  board: { pattern: string } | { cells: Set<number>; x: number; y: number };
  rule: Rule;
  name: string;
  /** generation the board is at, and the one to show */
  firstGen: number;
  gen: number;
  film: FilmSpec | null;
}

/** Chat apps and mail clients start cutting links somewhere above this. */
export const MAX_LINK = 16_000;
const MAX_TEXT = 4_000_000;

interface Wire { v: 1; p?: string; c?: string; x?: number; y?: number; r: string; n?: string; f?: number; g?: number; film?: Partial<FilmSpec> }

const pump = async (data: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array<ArrayBuffer>> => {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = new Blob([data]).stream().pipeThrough(through).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); throw new Error('That link unpacks to more than a board can be'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** The part of a link after `#s=`. */
export async function encodeShare(s: Shared): Promise<string> {
  const wire: Wire = { v: 1, r: ruleToString(s.rule) };
  if ('pattern' in s.board) wire.p = s.board.pattern;
  else {
    // the size line and the name are already known
    wire.c = writeRLE(s.board.cells).split('\n').slice(1).join('');
    wire.x = s.board.x;
    wire.y = s.board.y;
  }
  if (s.name) wire.n = s.name;
  if (s.firstGen) wire.f = s.firstGen;
  if (s.gen !== s.firstGen) wire.g = s.gen;
  if (s.film) wire.film = Object.fromEntries(Object.entries(s.film).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULT_SPEC[k as keyof FilmSpec])));
  const bytes = await pump(new TextEncoder().encode(JSON.stringify(wire)), new CompressionStream('deflate-raw'));
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const whole = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : or);
const real = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : or);
const words = (v: unknown, most: number) => (typeof v === 'string' ? v.slice(0, most) : '');
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object').slice(0, 200) : []);
const BOARD = 2 ** 24;

/** A link is written by a stranger: take from it only what a film can really be. */
function readFilm(v: Partial<Record<keyof FilmSpec, unknown>>, firstGen: number): FilmSpec {
  const d = DEFAULT_SPEC, last = firstGen + 200_000;
  const from = whole(v.from, firstGen, last - 1, firstGen);
  const to = whole(v.to, from + 1, last, Math.max(from + 1, d.to));
  const even = (n: number) => n - (n % 2);
  return {
    from, to, gps: real(v.gps, 1, 1000, d.gps), fps: whole(v.fps, 1, 60, d.fps),
    width: even(whole(v.width, 120, 3840, d.width)), height: even(whole(v.height, 120, 3840, d.height)),
    title: words(v.title, 200), showText: v.showText !== false, hold: real(v.hold, 0, 10, d.hold), slowStart: v.slowStart === true,
    framing: v.framing === 'action' ? 'action' : 'fit', loop: v.loop === true, sound: v.sound === true,
    keys: list(v.keys).map((k) => ({ gen: whole(k.gen, from, to, from), cx: real(k.cx, -BOARD, BOARD, 0), cy: real(k.cy, -BOARD, BOARD, 0), across: real(k.across, 6, 20_000, 40) })),
    captions: list(v.captions).map((c, i) => {
      const start = whole(c.from, from, to, from);
      return { id: `shared-${i}`, from: start, to: whole(c.to, start, to, to), text: words(c.text, 400) };
    }),
  };
}

export async function decodeShare(text: string): Promise<Shared> {
  let wire: Partial<Wire>;
  try {
    const bytes = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    wire = JSON.parse(new TextDecoder().decode(await pump(bytes, new DecompressionStream('deflate-raw'), MAX_TEXT)));
  } catch {
    throw new Error('That link is damaged or was cut short');
  }
  if (!wire || wire.v !== 1) throw new Error('That link was made by a newer version');
  const rule = parseRule(words(wire.r, 40));
  if (!rule || ruleProblem(rule)) throw new Error('That link uses a rule this board cannot run');
  const firstGen = whole(wire.f, 0, Number.MAX_SAFE_INTEGER / 2, 0);
  let board: Shared['board'];
  if (typeof wire.p === 'string' && /^[a-z0-9_-]{1,60}$/i.test(wire.p)) board = { pattern: wire.p };
  else {
    const cells = parseRLE(`x = 0, y = 0\n${words(wire.c, MAX_TEXT)}`).cells;
    const b = bounds(cells);
    if (!b) throw new Error('That link holds an empty board');
    const x = whole(wire.x, -BOARD, BOARD - b.maxX - 1, 0), y = whole(wire.y, -BOARD, BOARD - b.maxY - 1, 0);
    board = { cells, x, y };
  }
  return {
    board, rule, firstGen, name: words(wire.n, 200),
    gen: whole(wire.g, firstGen, firstGen + 200_000, firstGen),
    film: wire.film && typeof wire.film === 'object' ? readFilm(wire.film, firstGen) : null,
  };
}
