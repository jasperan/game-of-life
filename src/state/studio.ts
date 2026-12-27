// The studio's single source of truth: the current run, where the playhead is, and the tools.

import {
  LIFE, OFF, SPAN, type Bounds, type CellSet, type Rule, bodyBounds, bounds, makeSoup,
  pack, parseRule, ruleEquals, ruleProblem, ruleToString, unpackX, unpackY,
} from '../core/life.ts';
import { parseRLE, writeRLE } from '../core/rle.ts';
import { nameObject } from '../core/census.ts';
import { jumpAhead, MAX_JUMP } from '../core/jump.ts';
import type { RunEvent } from '../core/analysis.ts';
import { Run, type Keys } from '../core/run.ts';
import { DEFAULT_SPEC, type FilmSpec } from '../film/scene.ts';
import type { View } from '../render/renderer.ts';

export type Tool = 'draw' | 'erase' | 'select' | 'pan';
export type Mode = 'board' | 'soups' | 'film';

/** The jump panel: asking where to, on the way, or explaining why it could not land. */
export type Jump =
  | { is: 'asking'; problem?: string }
  | { is: 'going'; target: number; covered: number; squares: number };

/** Half-open in both directions: x1 and y1 are one past the last cell. */
export interface Rect { x0: number; y0: number; x1: number; y1: number }

export interface Stamp { name: string; /** packed, top-left at 0, 0 */ keys: Keys; w: number; h: number }

export interface StudioState {
  run: Run;
  gen: number;
  lastGen: number;
  cells: Keys;
  bbox: Bounds | null;
  events: RunEvent[];
  playing: boolean;
  /** generations per second */
  speed: number;
  /** scale in CSS pixels per cell */
  view: View;
  mode: Mode;
  tool: Tool;
  selection: Rect | null;
  stamp: Stamp | null;
  hover: [number, number] | null;
  /** boxes the inspector points at */
  marked: Bounds[];
  canUndo: boolean;
  canRedo: boolean;
  notice: { id: number; text: string } | null;
  name: string;
  /** library id while the board is an untouched library pattern */
  patternId: string | null;
  showGrid: boolean;
  byAge: boolean;
  /** green phosphor, or graphite and amber */
  neon: boolean;
  jump: Jump | null;
  film: FilmSpec;
  /** the run `film` was written for */
  filmRun: Run | null;
}

interface Saved { cells: Keys; gen: number; rule: Rule; name: string; patternId: string | null }

const MAX_UNDO = 120;
export const MIN_SCALE = 1e-5;
export const MAX_SCALE = 120;
export const MAX_SPEED = 1000;
/** simulation time allowed per displayed frame */
const FRAME_BUDGET_MS = 11;

const clampScale = (s: number) => Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
const sets = new WeakMap<Keys, CellSet>();

export class Studio {
  state: StudioState;
  viewport = { w: 1200, h: 800 };
  private listeners = new Set<() => void>();
  private undoStack: Saved[] = [];
  private redoStack: Saved[] = [];
  private raf = 0;
  private lastTick = 0;
  private owed = 0;
  private jumpJob: AbortController | null = null;
  /** the board has been measured once, so a fit means something */
  measured = false;
  private following = true;
  private aim: View | null = null;
  private looked = 0;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    const run = new Run([], LIFE);
    this.state = {
      run, gen: 0, lastGen: 0, cells: run.cellsAt(0), bbox: null, events: [], playing: false, speed: 12,
      view: { cx: 0, cy: 0, scale: 14 }, mode: 'board', tool: 'draw', selection: null, stamp: null, hover: null, marked: [],
      canUndo: false, canRedo: false, notice: null, name: '', patternId: null, showGrid: true, byAge: false, neon: true, jump: null,
      film: DEFAULT_SPEC, filmRun: null,
    };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getState = (): StudioState => this.state;

  private set(patch: Partial<StudioState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  notify(text: string): void {
    const id = (this.state.notice?.id ?? 0) + 1;
    clearTimeout(this.noticeTimer);
    this.set({ notice: { id, text } });
    this.noticeTimer = setTimeout(() => this.set({ notice: null }), 2200 + text.length * 35);
  }

  // ---------- view ----------
  setViewport(w: number, h: number): void { this.viewport = { w, h }; }

  /** Moving the view by hand ends any following. */
  setView(view: View): void { this.following = false; this.set({ view: { ...view, scale: clampScale(view.scale) } }); }

  /** Board coordinate under a point of the viewport, in CSS pixels. */
  worldAt(px: number, py: number, view = this.state.view): [number, number] {
    return [view.cx + (px - this.viewport.w / 2) / view.scale, view.cy + (py - this.viewport.h / 2) / view.scale];
  }

  /** Put board coordinate (wx, wy) under a point of the viewport at a new scale. */
  viewWith(wx: number, wy: number, px: number, py: number, scale: number): View {
    const s = clampScale(scale);
    return { cx: wx - (px - this.viewport.w / 2) / s, cy: wy - (py - this.viewport.h / 2) / s, scale: s };
  }

  zoomAt(px: number, py: number, factor: number): void {
    const [wx, wy] = this.worldAt(px, py);
    this.setView(this.viewWith(wx, wy, px, py, this.state.view.scale * factor));
  }

  private viewOf(b: Bounds | null): View {
    if (!b) return { cx: 0, cy: 0, scale: 14 };
    const { w, h } = this.viewport;
    const scale = clampScale(Math.min(28, Math.min(w / (b.w + 2), h / (b.h + 2)) * 0.76));
    return { cx: (b.minX + b.maxX + 1) / 2, cy: (b.minY + b.maxY + 1) / 2, scale };
  }

  /**
   * Frame the pattern without ships long gone, and follow it as it grows until the view is moved
   * by hand. Asked again from there, take in the ships as well.
   */
  fit(): void {
    const body = this.viewOf(bodyBounds(this.state.cells)), { view } = this.state;
    const there = Math.abs(Math.log(view.scale / body.scale)) < 0.01 && Math.hypot(view.cx - body.cx, view.cy - body.cy) * body.scale < 4;
    this.setView(there ? this.viewOf(this.state.bbox) : body);
    this.following = true;
    this.aim = null;
  }

  /** While playing: once the pattern reaches the edge of the view, ease out to hold it. */
  private follow(now: number, seconds: number): void {
    if (!this.following) return;
    const { view, cells } = this.state;
    if (now - this.looked > 200) {
      this.looked = now;
      const b = bodyBounds(cells);
      if (b) {
        const [x0, y0] = this.worldAt(0, 0), [x1, y1] = this.worldAt(this.viewport.w, this.viewport.h);
        const mx = (x1 - x0) * 0.04, my = (y1 - y0) * 0.04;
        if (b.minX < x0 + mx || b.minY < y0 + my || b.maxX + 1 > x1 - mx || b.maxY + 1 > y1 - my) this.aim = this.viewOf(b);
      }
    }
    if (!this.aim) return;
    const t = 1 - Math.exp(-seconds * 3.5);
    const next = {
      cx: view.cx + (this.aim.cx - view.cx) * t, cy: view.cy + (this.aim.cy - view.cy) * t,
      scale: view.scale * (Math.min(this.aim.scale, view.scale) / view.scale) ** t,
    };
    if (Math.abs(next.cx - this.aim.cx) * view.scale < 1 && Math.abs(next.cy - this.aim.cy) * view.scale < 1 && next.scale < this.aim.scale * 1.01) this.aim = null;
    this.set({ view: next });
  }

  mark(marked: Bounds[]): void { if (marked.length || this.state.marked.length) this.set({ marked }); }

  // ---------- board contents ----------
  private saved(): Saved {
    const { cells, gen, run, name, patternId } = this.state;
    return { cells, gen, rule: run.rule, name, patternId };
  }

  private pushUndo(): void {
    this.undoStack.push(this.saved());
    if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Start a new run. Any change to the board or the rule makes the recorded one meaningless. */
  private begin(cells: Iterable<number>, rule: Rule, gen: number, patch: Partial<StudioState> = {}): void {
    this.pause();
    this.cancelJump();
    const run = new Run(cells, rule, gen);
    this.set({
      run, gen, lastGen: gen, cells: run.cellsAt(gen), bbox: run.boundsAt(gen), events: run.events, marked: [],
      canUndo: this.undoStack.length > 0, canRedo: this.redoStack.length > 0, ...patch,
    });
  }

  /** Replace everything with a named pattern. */
  load(cells: Iterable<number>, name: string, { rule = LIFE, patternId = null, gen = 0 }: { rule?: Rule; patternId?: string | null; gen?: number } = {}): void {
    const problem = ruleProblem(rule);
    if (problem) { this.notify(problem); return; }
    this.pushUndo();
    if (patternId && ruleEquals(rule, LIFE)) nameObject(name, cells);
    this.begin(cells, rule, gen, { name, patternId, selection: null, stamp: null, tool: 'draw' });
    this.fit();
  }

  loadRLE(text: string, fallbackName = 'Imported pattern', patternId: string | null = null): boolean {
    const p = parseRLE(text);
    const b = bounds(p.cells);
    if (!b) { this.notify('No live cells found in that file'); return false; }
    if (p.unknownRule) { this.notify(`That file runs under “${p.unknownRule}”, which this board cannot`); return false; }
    const shift = -(b.minX + (b.w >> 1)) * SPAN - (b.minY + (b.h >> 1));
    const before = this.state.run;
    this.load(Float64Array.from(p.cells, (k) => k + shift), patternId ? fallbackName : p.name || fallbackName, { rule: p.rule, patternId });
    if (this.state.run === before) return false;
    if (p.bounded) this.notify('That file asks for a bounded grid. Here it runs on the open plane');
    return true;
  }

  exportRLE(cells: Iterable<number> = this.state.cells, name = this.state.name || 'Pattern'): string {
    return writeRLE(new Set(cells), { rule: this.state.run.rule, name });
  }

  clear(): void {
    if (!this.state.cells.length) return;
    this.pushUndo();
    this.begin([], this.state.run.rule, 0, { name: '', patternId: null, selection: null });
  }

  soup(opts: { size: number; density?: number; seed: number; symmetric?: boolean; rule?: Rule }): void {
    const cells = makeSoup({ width: opts.size, height: opts.size, density: opts.density ?? 0.36, seed: opts.seed, style: opts.symmetric ? 'symmetric' : 'soup' });
    this.load(cells, `Soup ${opts.seed}`, { rule: opts.rule ?? this.state.run.rule });
  }

  setRule(rule: Rule): void {
    if (ruleEquals(rule, this.state.run.rule)) return;
    const problem = ruleProblem(rule);
    if (problem) { this.notify(problem); return; }
    this.pushUndo();
    this.begin(this.state.cells, rule, this.state.gen);
    this.notify(`Now running ${ruleToString(rule)}`);
  }

  setRuleText(text: string): boolean {
    const rule = parseRule(text);
    if (!rule || ruleProblem(rule)) return false;
    this.setRule(rule);
    return true;
  }

  private restore(from: Saved[], to: Saved[]): void {
    const s = from.pop();
    if (!s) return;
    to.push(this.saved());
    this.begin(s.cells, s.rule, s.gen, { name: s.name, patternId: s.patternId, selection: null });
  }

  undo(): void { this.restore(this.undoStack, this.redoStack); }
  redo(): void { this.restore(this.redoStack, this.undoStack); }

  /** Membership set for the board on screen, built only when something asks for it. */
  cellSet(): CellSet {
    const { cells } = this.state;
    let set = sets.get(cells);
    if (!set) sets.set(cells, set = new Set(cells));
    return set;
  }

  hasCell(x: number, y: number): boolean { return this.cellSet().has(pack(x, y)); }

  private edit(change: (next: CellSet) => void, patch: Partial<StudioState> = {}): void {
    const next = new Set(this.cellSet());
    change(next);
    this.begin(next, this.state.run.rule, 0, { patternId: null, ...patch });
  }

  /** `start` opens a new undo step; the rest of a stroke joins it. */
  paint(points: [number, number][], alive: boolean, start: boolean): void {
    if (start) this.pushUndo();
    this.edit((next) => { for (const [x, y] of points) if (alive) next.add(pack(x, y)); else next.delete(pack(x, y)); });
  }

  /** Take back a stroke that turned out to be the start of a pinch. */
  cancelStroke(): void {
    const s = this.undoStack.pop();
    if (s) this.begin(s.cells, s.rule, s.gen, { name: s.name, patternId: s.patternId });
  }

  // ---------- selection and stamps ----------
  setTool(tool: Tool): void { this.set({ tool, stamp: null, selection: tool === 'select' ? this.state.selection : null }); }
  setSelection(selection: Rect | null): void { this.set({ selection }); }
  setStamp(stamp: Stamp | null): void { this.set({ stamp, selection: null }); }

  selectionCells(): Keys {
    const r = this.state.selection;
    if (!r) return new Float64Array();
    return this.state.cells.filter((k) => {
      const x = unpackX(k), y = unpackY(k);
      return x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1;
    });
  }

  deleteSelection(): void {
    const cells = this.selectionCells();
    if (!cells.length) return;
    this.pushUndo();
    this.edit((next) => { for (const k of cells) next.delete(k); }, { selection: null });
  }

  /** Pick the selected cells up as a stamp, removing them from the board. */
  liftSelection(): void {
    const cells = this.selectionCells();
    if (!cells.length) return;
    this.deleteSelection();
    this.setStamp(makeStamp('Selection', cells));
  }

  /** Turn or mirror the stamp in hand. */
  turnStamp(how: 'rotate' | 'flip'): void {
    const s = this.state.stamp;
    if (!s) return;
    const keys = s.keys.map((k) => {
      const x = Math.floor(k / SPAN) - OFF, y = (k % SPAN) - OFF;
      return how === 'rotate' ? pack(s.h - 1 - y, x) : pack(s.w - 1 - x, y);
    });
    this.set({ stamp: { ...s, keys, w: how === 'rotate' ? s.h : s.w, h: how === 'rotate' ? s.w : s.h } });
  }

  /** Where a stamp lands when the pointer is over a cell, as a key offset. */
  stampOffset(stamp: Stamp, x: number, y: number): number {
    return (x - (stamp.w >> 1)) * SPAN + (y - (stamp.h >> 1));
  }

  placeStamp(x: number, y: number): void {
    const { stamp } = this.state;
    if (!stamp) return;
    this.pushUndo();
    const shift = this.stampOffset(stamp, x, y);
    this.edit((next) => { for (const k of stamp.keys) next.add(k + shift); }, { name: this.state.cells.length ? this.state.name : stamp.name });
  }

  // ---------- time ----------
  /** Show a recorded generation. */
  private show(gen: number): void {
    const { run } = this.state;
    this.set({ gen, lastGen: run.lastGen, cells: run.cellsAt(gen), bbox: run.boundsAt(gen), events: run.events, marked: [] });
  }

  seek(gen: number): void {
    const { run } = this.state;
    const g = Math.max(run.firstGen, Math.min(run.lastGen, Math.round(gen)));
    if (g !== this.state.gen || run.lastGen !== this.state.lastGen) this.show(g);
  }

  /** Move by n generations, simulating any that have not happened yet. */
  stepBy(n: number): void {
    const { run, gen } = this.state;
    run.extendTo(gen + n);
    this.seek(gen + n);
  }

  /** Pick up generations that something else recorded on the current run. */
  sync(): void { this.show(this.state.gen); }

  /** Go to a recorded generation and point at something there. */
  showAt(gen: number, box: Bounds): void {
    this.seek(gen);
    this.setView({ cx: (box.minX + box.maxX + 1) / 2, cy: (box.minY + box.maxY + 1) / 2, scale: Math.max(6, Math.min(16, 160 / Math.max(box.w, box.h))) });
    this.mark([box]);
  }

  // ---------- far ahead ----------
  askJump(): void { if (this.state.cells.length && !this.state.jump) this.set({ jump: { is: 'asking' } }); }

  cancelJump(): void {
    this.jumpJob?.abort();
    this.jumpJob = null;
    if (this.state.jump) this.set({ jump: null });
  }

  /** Work out a far generation without recording the way there, and start a new run from it. */
  async jumpTo(target: number): Promise<void> {
    const { cells, gen, run: { rule }, name, patternId } = this.state;
    if (!Number.isFinite(target) || target <= gen) { this.set({ jump: { is: 'asking', problem: `Choose a generation after ${gen.toLocaleString('en-US')}` } }); return; }
    if (target > MAX_JUMP) { this.set({ jump: { is: 'asking', problem: 'One trillion is as far as it goes' } }); return; }
    this.pause();
    this.jumpJob?.abort();
    const job = this.jumpJob = new AbortController();
    this.set({ jump: { is: 'going', target, covered: 0, squares: 0 } });
    try {
      const { keys, population, why } = await jumpAhead(cells, rule, target - gen, job.signal, ({ done, squares }) => {
        if (this.jumpJob === job) this.set({ jump: { is: 'going', target, covered: done, squares } });
      });
      if (this.jumpJob !== job) return;
      if (!keys) {
        this.set({ jump: { is: 'asking', problem: `Generation ${target.toLocaleString('en-US')} has ${population.toLocaleString('en-US')} cells, ${why}` } });
        return;
      }
      this.jumpJob = null;
      this.pushUndo();
      this.begin(keys, rule, target, { name, patternId, selection: null, jump: null });
      this.fit();
    } catch (e) {
      if (this.jumpJob === job) this.set({ jump: { is: 'asking', problem: e instanceof Error ? e.message : 'The jump failed' } });
    }
  }

  play(): void {
    if (this.state.playing || !this.state.cells.length) return;
    this.cancelJump();
    this.set({ playing: true, selection: null });
    this.lastTick = performance.now();
    this.owed = 0;
    this.raf = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    const { run, gen, speed } = this.state;
    const seconds = Math.min(0.25, (now - this.lastTick) / 1000);
    this.owed += seconds * speed;
    this.follow(now, seconds);
    this.lastTick = now;
    const n = Math.floor(this.owed);
    if (n > 0) {
      this.owed -= n;
      // recorded generations are replayed; past the end, simulate as many as this frame can afford
      const reached = run.extendTo(gen + n, FRAME_BUDGET_MS);
      // stop on the generation it died, however fast it was going
      const death = run.events.find((e) => e.kind === 'extinct')?.gen ?? Infinity;
      this.show(Math.min(gen + n, reached, death));
      if (this.state.gen >= death) { this.pause(); return; }
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  pause(): void {
    cancelAnimationFrame(this.raf);
    if (this.state.playing) this.set({ playing: false });
  }

  togglePlay(): void { if (this.state.playing) this.pause(); else this.play(); }

  setSpeed(speed: number): void { this.set({ speed: Math.max(1, Math.min(MAX_SPEED, Math.round(speed))) }); }

  // ---------- display ----------
  setMode(mode: Mode): void { this.pause(); this.cancelJump(); this.set({ mode, stamp: null, hover: null, marked: [] }); }
  setShowGrid(showGrid: boolean): void { this.set({ showGrid }); }
  setByAge(byAge: boolean): void { this.set({ byAge }); }
  setNeon(neon: boolean): void { this.set({ neon }); }
  setFilm(patch: Partial<FilmSpec>): void { this.set({ film: { ...this.state.film, ...patch }, filmRun: this.state.run }); }

  setHover(h: [number, number] | null): void {
    const cur = this.state.hover;
    if (h?.[0] === cur?.[0] && h?.[1] === cur?.[1]) return;
    this.set({ hover: h });
  }
}

export function makeStamp(name: string, cells: Iterable<number>): Stamp {
  const b = bounds(cells)!;
  const shift = b.minX * SPAN + b.minY;
  return { name, keys: Float64Array.from(cells, (k) => k - shift), w: b.w, h: b.h };
}
