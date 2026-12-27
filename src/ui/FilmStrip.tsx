import { useMemo, useRef, useState } from 'react';
import type { FilmScene } from '../film/scene.ts';
import type { Studio, StudioState } from '../state/studio.ts';
import { populationCurve, ticks } from './chart.ts';
import { fmt, useSize } from './hooks.ts';
import { EVENT_COLOR } from './Timeline.tsx';

type Grab = { kind: 'seek' | 'from' | 'to' } | { kind: 'caption'; id: string; offset: number };

const TOP = 16, BASE = 58, WORDS = 66;

/** The run with the filmed span marked on it: handles, events, camera keys, captions and playhead. */
export function FilmStrip({ studio, state, scene, time, onSeek }: { studio: Studio; state: StudioState; scene: FilmScene; time: number; onSeek: (t: number) => void }) {
  const { run, film, lastGen } = state;
  const box = useRef<HTMLDivElement>(null);
  const { w } = useSize(box);
  const grab = useRef<Grab | null>(null);
  const first = run.firstGen;
  // some room after the end to drag into; held still during a drag so the handle stays under the pointer
  const room = Math.ceil(film.to + (film.to - film.from) * 0.12);
  const [held, setHeld] = useState<number | null>(null);
  const last = held ?? room;
  const x0 = 10, x1 = Math.max(x0 + 1, w - 10);
  const x = (g: number) => x0 + ((g - first) / (last - first)) * (x1 - x0);
  const curve = useMemo(() => populationCurve(run, first, last, x0, x1, TOP, BASE), [run, lastGen, first, last, x1]);

  const genAt = (ev: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(first, Math.min(last, Math.round(first + ((ev.clientX - r.left - x0) / (x1 - x0)) * (last - first))));
  };
  const move = (ev: React.PointerEvent, g: Grab) => {
    const gen = genAt(ev);
    if (g.kind === 'seek') onSeek(scene.timeOf(Math.max(film.from, Math.min(film.to, gen))));
    if (g.kind === 'from') studio.setFilm({ from: Math.min(gen, film.to - 1), loop: false });
    if (g.kind === 'to') studio.setFilm({ to: Math.max(gen, film.from + 1), loop: false });
    if (g.kind === 'caption') {
      studio.setFilm({
        captions: film.captions.map((c) => {
          if (c.id !== g.id) return c;
          const from = Math.max(film.from, Math.min(film.to - (c.to - c.from), gen - g.offset));
          return { ...c, from, to: from + c.to - c.from };
        }),
      });
    }
  };
  const start = (ev: React.PointerEvent, g: Grab) => {
    ev.stopPropagation();
    box.current!.setPointerCapture(ev.pointerId);
    grab.current = g;
    setHeld(last);
    move(ev, g);
  };
  const release = () => { grab.current = null; setHeld(null); };
  const nudge = (which: 'from' | 'to') => (ev: React.KeyboardEvent) => {
    const d = (ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0) * (ev.shiftKey ? 10 : 1);
    if (!d) return;
    ev.stopPropagation();
    ev.preventDefault();
    const v = film[which] + d;
    studio.setFilm({ [which]: which === 'from' ? Math.max(first, Math.min(film.to - 1, v)) : Math.max(film.from + 1, v), loop: false });
  };

  const [a, b] = [x(film.from), x(film.to)];
  const head = x(scene.genAt(time));
  return (
    <div
      className="strip" ref={box}
      onPointerDown={(e) => start(e, { kind: 'seek' })}
      onPointerMove={(e) => { if (grab.current) move(e, grab.current); }}
      onPointerUp={release} onPointerCancel={release}
    >
      {w > 0 && (
        <svg>
          <path d={curve.area} className="tl-area" />
          <path d={curve.line} className="tl-line" />
          <rect x={0} y={0} width={a} height={BASE} className="strip-out" />
          <rect x={b} y={0} width={Math.max(0, w - b)} height={BASE} className="strip-out" />
          <rect x={a} y={1} width={Math.max(1, b - a)} height={BASE - 1} className="strip-span" />
          {ticks(first, last, x1 - x0).map((g) => <text key={g} x={x(g)} y={104} textAnchor={x(g) < 20 ? 'start' : x(g) > w - 28 ? 'end' : 'middle'} className="tl-tick">{fmt(g)}</text>)}
          {run.events.filter((e) => e.gen <= last).map((e) => (
            <g key={e.kind} style={{ color: EVENT_COLOR[e.kind] }} className="tl-flag"><title>{`${e.title} at generation ${fmt(e.gen)}`}</title><circle cx={x(e.gen)} cy={8} r={3.5} /></g>
          ))}
          {film.keys.map((k) => <path key={k.gen} d={`M${x(k.gen)} ${BASE - 6}l5 5l-5 5l-5 -5z`} className="strip-key"><title>{`Camera key at generation ${fmt(k.gen)}`}</title></path>)}
          <line x1={head} x2={head} y1={0} y2={BASE + 30} className="tl-head" />
        </svg>
      )}
      {film.captions.map((c) => (
        <button
          key={c.id} className="strip-caption" title={c.text}
          style={{ left: x(c.from), width: Math.max(6, x(c.to) - x(c.from) - 2), top: WORDS }}
          onPointerDown={(e) => start(e, { kind: 'caption', id: c.id, offset: genAt(e) - c.from })}
          onClick={() => onSeek(scene.timeOf(c.from) + 0.6)}
        >{c.text}</button>
      ))}
      {(['from', 'to'] as const).map((which) => (
        <div
          key={which} className="strip-handle" style={{ left: which === 'from' ? a : b, height: BASE }} role="slider" tabIndex={0}
          aria-label={which === 'from' ? 'Film starts at generation' : 'Film ends at generation'} aria-valuenow={film[which]} aria-valuemin={first} aria-valuemax={last}
          onPointerDown={(e) => start(e, { kind: which })} onKeyDown={nudge(which)}
        />
      ))}
    </div>
  );
}
