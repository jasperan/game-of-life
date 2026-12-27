// A film of a run: which generation, camera, glow and words belong to each moment.
// The preview, the exporter and the command line all draw from a FilmScene, so they cannot differ.

import { census } from '../core/census.ts';
import type { Bounds } from '../core/life.ts';
import { SPAN } from '../core/life.ts';
import type { Keys, Run } from '../core/run.ts';
import type { CellLayer, View } from '../render/renderer.ts';

/** Where the camera is at one generation. `across` is in cells, so a key fits any output size. */
export interface CameraKey {
  gen: number;
  cx: number;
  cy: number;
  /** cells visible across the frame's shorter side */
  across: number;
}

export interface Caption {
  id: string;
  from: number;
  to: number;
  text: string;
}

export type Framing = 'fit' | 'action';

export interface FilmSpec {
  from: number;
  to: number;
  /** generations per second */
  gps: number;
  fps: number;
  width: number;
  height: number;
  title: string;
  showText: boolean;
  /** still time before the first and after the last generation, in seconds */
  hold: number;
  /** begin slowly and gather speed, so the first generations can be followed */
  slowStart: boolean;
  /** 'fit' keeps every cell in view; 'action' lets departing ships go and stays with the rest */
  framing: Framing;
  /** when present these replace the automatic framing */
  keys: CameraKey[];
  captions: Caption[];
  /** the last frame leads back into the first; `to` then repeats `from` and is never shown */
  loop: boolean;
  /** births and deaths make the sound, see src/sound */
  sound: boolean;
}

export const DEFAULT_SPEC: FilmSpec = {
  from: 0, to: 240, gps: 12, fps: 30, width: 1920, height: 1080, title: '', showText: true,
  hold: 0.8, slowStart: false, framing: 'fit', keys: [], captions: [], loop: false, sound: false,
};

/** Phosphor: a cell that dies fades with this time constant, and one that is born takes RISE to light. */
export const DECAY = 0.17;
const RISE = 0.07;
const GLOW_SECONDS = 0.6;
const MAX_GLOW_GENS = 24;
/** cell reads per generation spent on the glow; big boards get a shorter tail */
const GLOW_BUDGET = 150_000;

interface Box { x0: number; y0: number; x1: number; y1: number }

/** A slow start begins at this many generations per second and takes this long to reach full pace. */
const SLOW_GPS = 6;
const RAMP_SECONDS = 4;
/** How far ahead, in seconds, the automatic camera looks before each of its two smoothing passes. */
const LEAD_SECONDS = 1.2;
const OPENING_SECONDS = 1.5;

const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface FilmFrame {
  gen: number;
  layers: CellLayer[];
  caption: { text: string; alpha: number } | null;
}

export class FilmScene {
  readonly run: Run;
  readonly spec: FilmSpec;
  readonly frames: number;
  /** seconds */
  readonly duration: number;
  private readonly hold: number;
  /** seconds of gathering speed, 0 without a slow start */
  private readonly ramp: number;
  private path: { step: number; boxes: Box[] } | null = null;
  private drift: { dx: number; dy: number; period: number } | null = null;
  private glow: { gen: number; live: Keys; born: Uint8Array; dead: Keys; diedAt: Float32Array } | null = null;

  constructor(run: Run, spec: FilmSpec) {
    const from = Math.max(run.firstGen, Math.min(spec.from, run.lastGen));
    const to = Math.max(from, Math.min(spec.to, run.lastGen));
    this.run = run;
    this.spec = { ...spec, from, to, keys: [...spec.keys].sort((a, b) => a.gen - b.gen) };
    this.hold = spec.loop ? 0 : Math.max(0, spec.hold);
    // the ramp may use up a third of the film at most
    const mean = (SLOW_GPS + spec.gps) / 2;
    this.ramp = spec.slowStart && !spec.loop && spec.gps > SLOW_GPS ? Math.min(RAMP_SECONDS, (to - from) / 3 / mean) : 0;
    this.duration = this.timeOf(to) + this.hold;
    // a film that ends must show its last generation; a loop must not, or the seam would stutter
    this.frames = Math.max(1, Math.round(this.duration * spec.fps) + (spec.loop ? 0 : 1));
    const end = run.events.find((e) => e.period && e.gen <= from);
    if (spec.loop && end?.dx !== undefined && end.dy !== undefined) this.drift = { dx: end.dx, dy: end.dy, period: end.period! };
  }

  /** Generation at a moment, with its fraction, so the camera moves between generations too. */
  genAt(time: number): number {
    const { from, to, gps, loop } = this.spec;
    if (loop) return from + ((time * gps) % Math.max(1, to - from));
    const t = Math.max(0, time - this.hold), r = this.ramp;
    const g = t < r ? SLOW_GPS * t + ((gps - SLOW_GPS) * t * t) / (2 * r) : gps * t - ((gps - SLOW_GPS) * r) / 2;
    return Math.max(from, Math.min(to, from + g));
  }

  timeOf(gen: number): number {
    const { from, gps } = this.spec;
    const g = gen - from, r = this.ramp;
    if (g <= 0 || !r) return this.hold + g / gps;
    const inRamp = ((SLOW_GPS + gps) / 2) * r;
    if (g >= inRamp) return this.hold + r + (g - inRamp) / gps;
    const a = (gps - SLOW_GPS) / (2 * r);
    return this.hold + (Math.sqrt(SLOW_GPS * SLOW_GPS + 4 * a * g) - SLOW_GPS) / (2 * a);
  }

  /** Pace at a generation, in generations per second. */
  paceAt(gen: number): number {
    const g = gen - this.spec.from, { gps } = this.spec;
    if (!this.ramp || g >= ((SLOW_GPS + gps) / 2) * this.ramp) return gps;
    return Math.sqrt(SLOW_GPS * SLOW_GPS + (2 * (gps - SLOW_GPS) * Math.max(0, g)) / this.ramp);
  }

  // ---------- camera ----------

  /**
   * Automatic framing, sampled evenly in time. Each box is widened over the coming seconds and then
   * averaged over the same span: the camera starts moving before the cells reach the edge, never
   * jumps, and what it promises to show is always inside the frame.
   */
  private cameraPath(): { step: number; boxes: Box[] } {
    if (this.path) return this.path;
    const { run, spec } = this;
    const { from, to, framing } = spec;
    const step = Math.max(0.1, this.duration / (framing === 'action' ? 300 : 1200));
    const count = Math.ceil(this.duration / step) + 1;
    const raw: Box[] = [];
    let last: Box = { x0: -4, y0: -4, x1: 4, y1: 4 };
    let g = from;
    for (let i = 0; i < count; i++) {
      const until = Math.min(to, Math.ceil(this.genAt(i * step)));
      let b = framing === 'action' ? actionBounds(run, until) : run.boundsAt(until);
      // a fast film passes many generations between samples, and all of them must fit
      if (framing === 'fit') for (; g < until; g++) b = join(b, run.boundsAt(g));
      if (b) last = { x0: b.minX, y0: b.minY, x1: b.maxX + 1, y1: b.maxY + 1 };
      raw.push(last);
    }
    const ahead = Math.max(1, Math.round(LEAD_SECONDS / step));
    const wide = raw.map((_, i) => {
      // the whole pattern only ever zooms out; the action camera may also come back in
      const a = framing === 'fit' ? 0 : Math.max(0, i - ahead * 2);
      return union(raw, a, Math.min(count - 1, i + ahead * 2));
    });
    const boxes = average(average(wide, ahead), ahead);
    // open centred on what is there, then ease into the moving frame while it still holds everything
    const opening = Math.min(count - 1, Math.round((this.hold + OPENING_SECONDS) / step));
    if (!spec.loop && opening > 0) {
      const start = union(raw, 0, opening);
      for (let i = 0; i < opening; i++) {
        const t = smooth(i / opening), b = boxes[i];
        boxes[i] = { x0: lerp(start.x0, b.x0, t), y0: lerp(start.y0, b.y0, t), x1: lerp(start.x1, b.x1, t), y1: lerp(start.y1, b.y1, t) };
      }
    }
    this.path = { step, boxes };
    return this.path;
  }

  /** The view at a (fractional) generation for a given output size. */
  viewAt(gen: number, width: number, height: number): View {
    const { keys, from } = this.spec;
    const short = Math.min(width, height);
    if (keys.length) {
      const i = keys.findIndex((k) => k.gen > gen);
      if (i === 0) return { cx: keys[0].cx, cy: keys[0].cy, scale: short / keys[0].across };
      const a = i < 0 ? keys[keys.length - 1] : keys[i - 1];
      if (i < 0) return { cx: a.cx, cy: a.cy, scale: short / a.across };
      const b = keys[i];
      const t = smooth((gen - a.gen) / (b.gen - a.gen));
      // zoom in equal ratios, which is what looks steady
      return { cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), scale: short / Math.exp(lerp(Math.log(a.across), Math.log(b.across), t)) };
    }
    let box: Box;
    if (this.drift) {
      // a ship's loop closes only if the camera travels exactly with it
      const { dx, dy, period } = this.drift;
      const all: Box[] = [];
      for (let g = 0; g < period; g++) {
        const b = this.run.boundsAt(from + g);
        if (b) all.push({ x0: b.minX - (dx * g) / period, y0: b.minY - (dy * g) / period, x1: b.maxX + 1 - (dx * g) / period, y1: b.maxY + 1 - (dy * g) / period });
      }
      const u = union(all, 0, all.length - 1);
      const mx = (dx * (gen - from)) / period, my = (dy * (gen - from)) / period;
      box = { x0: u.x0 + mx, y0: u.y0 + my, x1: u.x1 + mx, y1: u.y1 + my };
    } else {
      const { step, boxes } = this.cameraPath();
      const at = Math.max(0, Math.min(boxes.length - 1, this.timeOf(gen) / step));
      const i = Math.min(boxes.length - 1, Math.floor(at)), j = Math.min(boxes.length - 1, i + 1);
      const a = boxes[i], b = boxes[j], t = at - i;
      box = { x0: lerp(a.x0, b.x0, t), y0: lerp(a.y0, b.y0, t), x1: lerp(a.x1, b.x1, t), y1: lerp(a.y1, b.y1, t) };
    }
    // keep clear of the title above and the caption below
    const top = this.spec.showText ? 0.12 : 0.05, bottom = this.spec.showText && this.spec.captions.length ? 0.17 : 0.05;
    const w = Math.max(16, (box.x1 - box.x0) * 1.12 + 2), h = Math.max(9, (box.y1 - box.y0) * 1.06 + 2);
    const scale = Math.min(width * 0.94 / w, (height * (1 - top - bottom)) / h);
    return { cx: (box.x0 + box.x1) / 2, cy: (box.y0 + box.y1) / 2 - ((top - bottom) * height) / 2 / scale, scale };
  }

  /** The current view as a key, ready to be adjusted by hand. */
  keyAt(gen: number): CameraKey {
    const { width, height } = this.spec;
    const v = this.viewAt(gen, width, height);
    return { gen: Math.round(gen), cx: v.cx, cy: v.cy, across: Math.min(width, height) / v.scale };
  }

  // ---------- cells ----------

  /** A generation before the start of a loop is the matching one from its end, moved back into place. */
  private past(gen: number): Iterable<number> | null {
    const { from, to, loop } = this.spec;
    if (gen >= from) return this.run.cellsAt(gen);
    if (!loop) return null;
    const keys = this.run.cellsAt(gen + to - from);
    if (!this.drift) return keys;
    const n = (to - from) / this.drift.period;
    const back = this.drift.dx * n * SPAN + this.drift.dy * n;
    return keys.map((k) => k - back);
  }

  private glowAt(gen: number) {
    if (this.glow?.gen === gen) return this.glow;
    const live = this.run.cellsAt(gen);
    const now = new Set(live);
    const before = this.past(gen - 1);
    const was = before && new Set(before);
    const born = Uint8Array.from(live, (k) => (was && !was.has(k) ? 1 : 0));
    const reach = Math.min(MAX_GLOW_GENS, Math.ceil(GLOW_SECONDS * this.paceAt(gen)), Math.floor(GLOW_BUDGET / Math.max(1, live.length)));
    const died = new Map<number, number>();
    for (let g = gen - 1; g >= gen - reach; g--) {
      const cells = this.past(g);
      if (!cells) break;
      for (const k of cells) if (!now.has(k) && !died.has(k)) died.set(k, g + 1);
    }
    this.glow = { gen, live, born, dead: Float64Array.from(died.keys()), diedAt: Float32Array.from(died.values()) };
    return this.glow;
  }

  frameAt(time: number): FilmFrame {
    const exact = this.genAt(time);
    const gen = Math.floor(exact);
    const { live, born, dead, diedAt } = this.glowAt(gen);
    // the glow follows the clock, not the generation, so it keeps fading while the film holds
    const since = (g: number) => (this.spec.loop ? (exact - g) / this.spec.gps : time - this.timeOf(g));
    const rise = Math.min(1, 0.35 + 0.65 * Math.max(0, since(gen)) / RISE);
    return {
      gen,
      layers: [
        { keys: dead, kind: 'glow', values: Float32Array.from(diedAt, (g) => Math.exp(-Math.max(0, since(g)) / DECAY)) },
        { keys: live, kind: 'live', values: Float32Array.from(born, (b) => (b ? rise : 1)) },
      ],
      caption: this.captionAt(exact, time),
    };
  }

  private captionAt(gen: number, time: number): FilmFrame['caption'] {
    const c = this.spec.captions.find((x) => gen >= x.from && gen <= x.to && x.text.trim());
    if (!c) return null;
    const fade = 0.25;
    const inAt = c.from <= this.spec.from ? 0 : this.timeOf(c.from);
    const outAt = c.to >= this.spec.to ? Infinity : this.timeOf(c.to);
    const alpha = Math.min(1, (time - inAt) / fade, (outAt - time) / fade);
    return { text: c.text, alpha: this.spec.loop ? 1 : Math.max(0, alpha) };
  }
}

const join = (a: Bounds | null, b: Bounds | null): Bounds | null => {
  if (!a || !b) return a ?? b;
  const minX = Math.min(a.minX, b.minX), minY = Math.min(a.minY, b.minY), maxX = Math.max(a.maxX, b.maxX), maxY = Math.max(a.maxY, b.maxY);
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
};

function union(boxes: Box[], from: number, to: number): Box {
  const u = { ...boxes[from] };
  for (let i = from + 1; i <= to; i++) {
    const b = boxes[i];
    if (b.x0 < u.x0) u.x0 = b.x0;
    if (b.y0 < u.y0) u.y0 = b.y0;
    if (b.x1 > u.x1) u.x1 = b.x1;
    if (b.y1 > u.y1) u.y1 = b.y1;
  }
  return u;
}

/** Centred moving average, holding the end values beyond the ends. */
function average(boxes: Box[], radius: number): Box[] {
  const last = boxes.length - 1;
  return boxes.map((_, i) => {
    const s = { x0: 0, y0: 0, x1: 0, y1: 0 };
    for (let j = i - radius; j <= i + radius; j++) {
      const b = boxes[Math.max(0, Math.min(last, j))];
      s.x0 += b.x0; s.y0 += b.y0; s.x1 += b.x1; s.y1 += b.y1;
    }
    const n = radius * 2 + 1;
    return { x0: s.x0 / n, y0: s.y0 / n, x1: s.x1 / n, y1: s.y1 / n };
  });
}

const actionCache = new WeakMap<Run, Map<number, Bounds | null>>();

/** Bounds of everything that is not a ship, or of the whole board when ships are all there is. */
function actionBounds(run: Run, gen: number): Bounds | null {
  let cache = actionCache.get(run);
  if (!cache) actionCache.set(run, cache = new Map());
  const hit = cache.get(gen);
  if (hit !== undefined) return hit;
  let out = run.boundsAt(gen);
  if (run.popAt(gen) <= 5000) {
    const rest = census(run.cellsAt(gen), run.rule).filter((o) => o.kind !== 'spaceship');
    if (rest.length) {
      const u = union(rest.map(({ bbox: b }) => ({ x0: b.minX, y0: b.minY, x1: b.maxX, y1: b.maxY })), 0, rest.length - 1);
      out = { minX: u.x0, minY: u.y0, maxX: u.x1, maxY: u.y1, w: u.x1 - u.x0 + 1, h: u.y1 - u.y0 + 1 };
    }
  }
  cache.set(gen, out);
  return out;
}
