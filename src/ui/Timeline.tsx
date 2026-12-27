import { useMemo, useRef } from 'react';
import type { EventKind } from '../core/analysis.ts';
import type { Studio, StudioState } from '../state/studio.ts';
import { populationCurve, ticks } from './chart.ts';
import { fmt, useSize } from './hooks.ts';

export const EVENT_COLOR: Record<EventKind, string> = {
  extinct: 'var(--err)', still: 'var(--ok)', oscillator: 'var(--ok)', settled: 'var(--ok)',
  spaceship: 'var(--accent)', growth: 'var(--accent)', peak: 'var(--text-2)',
};

export function Timeline({ studio, state }: { studio: Studio; state: StudioState }) {
  const { run, gen, lastGen, events } = state;
  const box = useRef<HTMLDivElement>(null);
  const { w, h } = useSize(box);
  const first = run.firstGen;
  const span = Math.max(1, lastGen - first);
  const x0 = 4, x1 = Math.max(x0 + 1, w - 4), base = h - 18;
  const x = (g: number) => x0 + ((g - first) / span) * (x1 - x0);
  const curve = useMemo(() => populationCurve(run, first, lastGen, x0, x1, 18, base), [run, first, lastGen, x1, base]);

  const seek = (ev: React.PointerEvent) => {
    const r = ev.currentTarget.getBoundingClientRect();
    studio.seek(first + ((ev.clientX - r.left - x0) / (x1 - x0)) * span);
  };

  // labels are placed left to right and dropped when they would collide
  let free = -Infinity;
  const flags = events.map((e) => {
    const at = x(e.gen);
    const width = (e.title.length + fmt(e.gen).length + 1) * 6.4 + 12;
    const left = Math.max(0, Math.min(at + 7, w - width));
    const show = left > free;
    if (show) free = left + width;
    return { e, at, left, show };
  });

  return (
    <div className="timeline">
      <div className="tl-chart" ref={box}>
        {lastGen === first ? (
          <div className="tl-empty">{state.cells.length ? <>Press <kbd>Space</kbd> to run. The population over time is drawn here.</> : 'Nothing to run yet'}</div>
        ) : (
          <svg
            role="slider" aria-label="Generation" aria-valuemin={first} aria-valuemax={lastGen} aria-valuenow={gen} tabIndex={0}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); studio.pause(); seek(e); }}
            onPointerMove={(e) => { if (e.buttons & 1) seek(e); }}
            onKeyDown={(e) => {
              if (e.key === 'Home') studio.seek(first);
              if (e.key === 'End') studio.seek(lastGen);
            }}
          >
            <clipPath id="tl-past"><rect x="0" y="0" width={x(gen)} height={h} /></clipPath>
            <path d={curve.area} className="tl-area ahead" />
            <path d={curve.line} className="tl-line ahead" />
            <g clipPath="url(#tl-past)">
              <path d={curve.area} className="tl-area" />
              <path d={curve.line} className="tl-line" />
            </g>
            <line x1={x0} x2={x1} y1={base + 0.5} y2={base + 0.5} className="tl-axis" />
            {ticks(first, lastGen, x1 - x0).map((g) => (
              <text key={g} x={x(g)} y={h - 4} textAnchor={x(g) < 16 ? 'start' : x(g) > w - 24 ? 'end' : 'middle'} className="tl-tick">{fmt(g)}</text>
            ))}
            {flags.map(({ e, at, left, show }) => (
              <g key={e.kind} className="tl-flag" style={{ color: EVENT_COLOR[e.kind] }} onPointerDown={(ev) => { ev.stopPropagation(); studio.pause(); studio.seek(e.gen); }}>
                <title>{`${e.title} at generation ${fmt(e.gen)}. ${e.detail}`}</title>
                <line x1={at} x2={at} y1={8} y2={base} />
                <circle cx={at} cy={8} r={3.5} />
                {show && <text x={left + 2} y={12}>{e.title} <tspan>{fmt(e.gen)}</tspan></text>}
              </g>
            ))}
            <line x1={x(gen)} x2={x(gen)} y1={4} y2={base + 4} className="tl-head" />
            <circle cx={x(gen)} cy={base + 4} r={4} className="tl-knob" />
          </svg>
        )}
      </div>
    </div>
  );
}
