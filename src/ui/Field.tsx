import { useEffect, useRef, useState } from 'react';
import { Maximize } from 'lucide-react';
import { MAX_AGE } from '../core/run.ts';
import { Afterglow } from '../render/afterglow.ts';
import { FieldRenderer, type CellLayer, type View } from '../render/renderer.ts';
import type { Studio, StudioState } from '../state/studio.ts';
import { fmt, pixelRatio, useSize, useStudio } from './hooks.ts';

type Drag =
  | { kind: 'paint'; alive: boolean; last: [number, number] }
  | { kind: 'pan'; x: number; y: number; view: View }
  | { kind: 'select'; from: [number, number]; moved: boolean }
  /** a finger that has not yet shown whether it wants to draw or to pinch */
  | { kind: 'undecided'; x: number; y: number };

/** A finger must travel this far before it draws; long enough for a second finger to land. */
const TOUCH_SLOP = 8;

export function Field({ studio }: { studio: Studio }) {
  const state = useStudio(studio);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const renderer = useRef<FieldRenderer | null>(null);
  const drag = useRef<Drag | null>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; world: [number, number]; scale: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = useSize(wrapRef);

  useEffect(() => {
    try {
      renderer.current = new FieldRenderer(canvasRef.current!);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    return () => { renderer.current?.dispose(); renderer.current = null; };
  }, []);

  // the first real size decides how the opening pattern is framed
  useEffect(() => {
    if (!size.w) return;
    studio.setViewport(size.w, size.h);
    if (!studio.measured) { studio.measured = true; studio.fit(); }
  }, [studio, size]);

  // one drawing path for every change, at most once per displayed frame, and on until the glow is out
  const latest = useRef({ state, size });
  latest.current = { state, size };
  const raf = useRef(0);
  const [afterglow] = useState(() => new Afterglow());
  useEffect(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(function paint(now) {
      raf.current = 0;
      const { state: s, size: at } = latest.current;
      if (renderer.current && at.w && draw(renderer.current, studio, s, at, afterglow, now)) raf.current = requestAnimationFrame(paint);
    });
  }, [studio, state, size, afterglow]);
  useEffect(() => () => { cancelAnimationFrame(raf.current); raf.current = 0; }, []);

  const local = (ev: { clientX: number; clientY: number }): [number, number] => {
    const r = wrapRef.current!.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  };
  const cellAt = (ev: { clientX: number; clientY: number }): [number, number] => {
    const [x, y] = studio.worldAt(...local(ev));
    return [Math.floor(x), Math.floor(y)];
  };

  const press = (ev: React.PointerEvent) => {
    const s = studio.getState();
    const cell = cellAt(ev);
    if (s.stamp) { studio.placeStamp(...cell); return; }
    if (s.tool === 'select') {
      drag.current = { kind: 'select', from: cell, moved: false };
      studio.setSelection({ x0: cell[0], y0: cell[1], x1: cell[0] + 1, y1: cell[1] + 1 });
      return;
    }
    const alive = s.tool === 'draw' && !studio.hasCell(...cell);
    studio.paint([cell], alive, true);
    drag.current = { kind: 'paint', alive, last: cell };
  };

  const startPinch = () => {
    const [a, b] = [...touches.current.values()];
    const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
    pinch.current = { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), world: studio.worldAt(...mid), scale: studio.getState().view.scale };
  };

  const onPointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (ev.button > 2) return;
    ev.currentTarget.setPointerCapture(ev.pointerId);
    const [x, y] = local(ev);
    const pan = ev.button !== 0 || studio.getState().tool === 'pan' || ev.altKey;
    if (ev.pointerType === 'touch') {
      touches.current.set(ev.pointerId, { x, y });
      if (touches.current.size === 2) {
        if (drag.current?.kind === 'paint') studio.cancelStroke();
        drag.current = null;
        startPinch();
        return;
      }
      if (touches.current.size > 2) return;
      if (!pan) { drag.current = { kind: 'undecided', x, y }; return; }
    }
    if (pan) {
      drag.current = { kind: 'pan', x, y, view: studio.getState().view };
      setPanning(true);
      return;
    }
    press(ev);
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const [x, y] = local(ev);
    if (touches.current.has(ev.pointerId)) touches.current.set(ev.pointerId, { x, y });
    if (pinch.current && touches.current.size >= 2) {
      const [a, b] = [...touches.current.values()];
      const p = pinch.current;
      studio.setView(studio.viewWith(...p.world, (a.x + b.x) / 2, (a.y + b.y) / 2, p.scale * (Math.hypot(a.x - b.x, a.y - b.y) / p.dist)));
      return;
    }
    if (drag.current?.kind === 'undecided' && Math.hypot(x - drag.current.x, y - drag.current.y) > TOUCH_SLOP) press(ev);
    const d = drag.current;
    const cell = cellAt(ev);
    if (!d) { if (ev.pointerType !== 'touch') studio.setHover(cell); return; }
    if (d.kind === 'pan') {
      studio.setView({ ...d.view, cx: d.view.cx - (x - d.x) / d.view.scale, cy: d.view.cy - (y - d.y) / d.view.scale });
    } else if (d.kind === 'select') {
      d.moved = true;
      studio.setSelection({
        x0: Math.min(d.from[0], cell[0]), y0: Math.min(d.from[1], cell[1]),
        x1: Math.max(d.from[0], cell[0]) + 1, y1: Math.max(d.from[1], cell[1]) + 1,
      });
    } else if (d.kind === 'paint' && (d.last[0] !== cell[0] || d.last[1] !== cell[1])) {
      studio.paint(lineCells(...d.last, ...cell), d.alive, false);
      d.last = cell;
    }
  };

  const onPointerUp = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (touches.current.delete(ev.pointerId)) {
      if (pinch.current) {
        // the finger left behind must not start drawing where it happens to be
        if (touches.current.size === 2) startPinch();
        if (touches.current.size === 0) pinch.current = null;
        drag.current = null;
        return;
      }
      if (d?.kind === 'undecided' && ev.type === 'pointerup') press(ev);
    }
    if (d?.kind === 'select' && !d.moved) studio.setSelection(null);
    drag.current = null;
    setPanning(false);
  };

  // React's wheel listener is passive and could not stop the page from scrolling
  useEffect(() => {
    const canvas = canvasRef.current!;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = canvas.getBoundingClientRect();
      const lines = ev.deltaMode === 1 ? 16 : 1;
      studio.zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * lines * (ev.ctrlKey ? 0.01 : 0.0018)));
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [studio]);

  const { view, marked } = state;
  const toScreen = (wx: number, wy: number) => [(wx - view.cx) * view.scale + size.w / 2, (wy - view.cy) * view.scale + size.h / 2];

  return (
    <div
      className="field" ref={wrapRef} data-tool={state.stamp ? 'stamp' : state.tool} data-panning={panning} data-drop={dropping}
      onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
      onDragLeave={() => setDropping(false)}
      onDrop={async (e) => {
        e.preventDefault();
        setDropping(false);
        const file = e.dataTransfer.files[0];
        if (file) studio.loadRLE(await file.text(), file.name.replace(/\.\w+$/, ''));
      }}
    >
      <canvas
        ref={canvasRef}
        aria-label="Board. Draw with the pointer, scroll to zoom, right-drag to pan."
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onPointerLeave={() => studio.setHover(null)}
        onContextMenu={(e) => e.preventDefault()}
      />
      {marked.length > 0 && (
        <svg className="marks" aria-hidden="true">
          {marked.slice(0, 400).map((b, i) => {
            const [x, y] = toScreen(b.minX, b.minY);
            // tiny objects on a zoomed-out board still need a box one can see
            const w = Math.max(10, b.w * view.scale + 8), h = Math.max(10, b.h * view.scale + 8);
            const cx = x + (b.w * view.scale) / 2, cy = y + (b.h * view.scale) / 2;
            return <rect key={i} x={cx - w / 2} y={cy - h / 2} width={w} height={h} rx={3} />;
          })}
        </svg>
      )}
      {error && <div className="field-empty"><p>The board cannot be drawn</p><span>{error}. Try a current browser with hardware acceleration turned on.</span></div>}
      {!error && !state.cells.length && !state.stamp && (
        <div className="field-empty">
          <p>{state.lastGen > state.run.firstGen ? 'Nothing left alive' : 'Empty board'}</p>
          <span>{state.lastGen > state.run.firstGen ? 'Drag the timeline back to watch it again' : 'Draw some cells, or open a pattern from the library'}</span>
        </div>
      )}
      <div className="hud">
        <span className="hud-narrow mono">{fmt(state.gen)} · {fmt(state.cells.length)} cells</span>
        <button className="hud-fit" onClick={() => studio.fit()} title="Fit the pattern (F). Again to include ships that have flown off" aria-label="Fit pattern to board">
          <Maximize className="icon" />
          <span className="mono">{view.scale >= 1 ? `${view.scale < 10 ? view.scale.toFixed(1) : Math.round(view.scale)} px` : `1:${Math.round(1 / view.scale)}`}</span>
        </button>
        {state.byAge && (
          <span className="age-key" title={`Colour shows how long each cell has been alive, up to ${MAX_AGE} generations`}>
            new <i /> {MAX_AGE}+ generations old
          </span>
        )}
      </div>
    </div>
  );
}

/** Returns whether dead cells are still fading, so that another frame is needed. */
function draw(renderer: FieldRenderer, studio: Studio, s: StudioState, size: { w: number; h: number }, afterglow: Afterglow, now: number): boolean {
  const dpr = pixelRatio();
  renderer.resize(size.w * dpr, size.h * dpr);
  const live: CellLayer = { keys: s.cells, kind: 'live' };
  const fading = s.neon ? afterglow.at(s.run, s.cells, now) : null;
  const layers = fading ? [fading, live] : [live];
  // following every cell of a very large board back through time would stall playback
  const byAge = s.byAge && s.cells.length <= 20_000;
  if (byAge) live.values = s.run.agesAt(s.gen).map((a) => a / MAX_AGE);
  if (s.stamp && s.hover) {
    const shift = studio.stampOffset(s.stamp, ...s.hover);
    layers.push({ keys: s.stamp.keys.map((k) => k + shift), kind: 'ghost' });
  }
  renderer.drawBoard({ ...s.view, scale: s.view.scale * dpr }, layers, {
    neon: s.neon, grid: s.showGrid, byAge, selection: s.selection, hover: s.stamp || s.tool === 'pan' ? null : s.hover,
  });
  return fading !== null;
}

/** Every cell on a line, both ends included, so a fast stroke leaves no gaps. */
function lineCells(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  return Array.from({ length: n + 1 }, (_, i) => [Math.round(x0 + ((x1 - x0) * i) / n), Math.round(y0 + ((y1 - y0) * i) / n)]);
}
