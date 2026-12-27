import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, StepForward, X } from 'lucide-react';
import { Divergence, tellingCell } from '../core/divergence.ts';
import { pack, RULE_PRESETS, ruleEquals, ruleFromPreset, ruleToString, type Rule } from '../core/life.ts';
import type { Keys } from '../core/run.ts';
import { FieldRenderer } from '../render/renderer.ts';
import { fmt, pixelRatio, useSize } from './hooks.ts';
import { ticks } from './chart.ts';

const RATE = 12;

/** Two boards from one start, stepped together: one cell or one rule apart. */
export function CompareView({ cells, rule, name, neon, onClose }: { cells: Keys; rule: Rule; name: string; neon: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // open on the classic question: how much does one cell matter?
  const [flips, setFlips] = useState<number[]>(() => [tellingCell(cells, rule)]);
  const [ruleB, setRuleB] = useState(rule);
  const pair = useMemo(() => new Divergence(cells, rule, flips, ruleB), [cells, rule, flips, ruleB]);
  const [gen, setGen] = useState(0);
  const [playing, setPlaying] = useState(false);
  useEffect(() => { dialog.current!.showModal(); dialog.current!.querySelector<HTMLElement>('.btn.play')!.focus({ focusVisible: false } as FocusOptions); }, []);
  useEffect(() => { setGen(0); setPlaying(false); }, [pair]);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now(), owed = 0;
    let id = requestAnimationFrame(function tick(t) {
      owed += Math.min(0.1, (t - last) / 1000) * RATE;
      last = t;
      const n = Math.floor(owed);
      owed -= n;
      if (n) setGen((g) => { pair.extendTo(g + n); return g + n; });
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, pair]);

  const step = (d: number) => { setPlaying(false); const g = Math.max(0, gen + d); pair.extendTo(g); setGen(g); };
  const at = pair.at(gen);
  const box = useMemo(() => pair.view(gen), [pair, gen]);
  const flip = (k: number) => setFlips((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]));

  return (
    <dialog
      ref={dialog} className="compare" aria-label="Compare" onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => {
        const el = e.target as HTMLElement;
        if (el.closest('select')) return;
        if (e.key === ' ' && !el.closest('button')) { e.preventDefault(); setPlaying(!playing); }
        if (e.key === 'ArrowRight') { e.preventDefault(); step(e.shiftKey ? 10 : 1); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(e.shiftKey ? -10 : -1); }
      }}
    >
      <header>
        <h2>Compare</h2>
        <p>{pair.first === null
          ? (flips.length || !ruleEquals(rule, ruleB) ? (gen ? `Still identical after ${fmt(pair.lastGen)} generations.` : 'Not different yet.') : 'Both boards are the same. Click a cell on the right to change it.')
          : <><b className="differs">{Math.round(at.share * 100)}%</b> of live cells differ at generation {fmt(gen)}{!at.b.length ? '. The second board has died out' : !at.a.length ? '. The first board has died out' : ''}.</>}</p>
        <button className="btn ghost icon" onClick={onClose} aria-label="Close compare"><X className="icon" /></button>
      </header>
      <div className="panes">
        <figure>
          <figcaption><b>{name || 'Original'}</b><span className="mono dim">{ruleToString(rule)}</span><span className="mono">{fmt(at.a.length)}</span></figcaption>
          <Pane keys={at.a} unique={at.onlyA} box={box} neon={neon} />
        </figure>
        <figure>
          <figcaption>
            <b>{flips.length === 1 ? 'One cell changed' : flips.length ? `${flips.length} cells changed` : 'Same start'}</b>
            <select className="select" aria-label="Rule for the second board" value={ruleToString(ruleB)} onChange={(e) => setRuleB([rule, ...RULE_PRESETS.map(ruleFromPreset)].find((r) => ruleToString(r) === e.target.value)!)}>
              {!RULE_PRESETS.some((p) => ruleEquals(ruleFromPreset(p), rule)) && <option>{ruleToString(rule)}</option>}
              {RULE_PRESETS.map((p) => <option key={p.id} value={ruleToString(ruleFromPreset(p))}>{p.name}, {ruleToString(ruleFromPreset(p))}</option>)}
            </select>
            <span className="mono">{fmt(at.b.length)}</span>
          </figcaption>
          <Pane keys={at.b} unique={at.onlyB} box={box} neon={neon} onCell={gen === 0 ? flip : undefined} />
        </figure>
      </div>
      <footer>
        <button className="btn play" data-playing={playing} onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause comparison' : 'Play comparison'}>
          {playing ? <Pause className="icon" fill="currentColor" /> : <Play className="icon" fill="currentColor" />}
        </button>
        <button className="btn ghost icon" onClick={() => step(1)} aria-label="Forward one generation"><StepForward className="icon" /></button>
        <button className="btn ghost icon" onClick={() => { setPlaying(false); setGen(0); }} aria-label="Back to the start"><RotateCcw className="icon" /></button>
        <DifferenceChart pair={pair} gen={gen} onSeek={(g) => { setPlaying(false); setGen(g); }} />
      </footer>
    </dialog>
  );
}

function Pane({ keys, unique, box, neon, onCell }: { keys: Keys; unique: Keys; box: { cx: number; cy: number; w: number; h: number }; neon: boolean; onCell?: (key: number) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<FieldRenderer | null>(null);
  const size = useSize(wrap);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const scale = Math.min(36, size.w / box.w, size.h / box.h);
  useEffect(() => {
    renderer.current = new FieldRenderer(canvas.current!);
    return () => renderer.current?.dispose();
  }, []);
  useEffect(() => {
    if (!size.w || !renderer.current) return;
    const dpr = pixelRatio();
    renderer.current.resize(size.w * dpr, size.h * dpr);
    const differ = new Set(unique);
    const shared = keys.filter((k) => !differ.has(k));
    renderer.current.drawBoard({ cx: box.cx, cy: box.cy, scale: scale * dpr }, [
      // on the tube everything is green, so the cells both boards share are turned down
      { keys: shared, kind: 'live', values: neon ? new Float32Array(shared.length).fill(0.4) : undefined }, { keys: unique, kind: 'mark' },
    ], { neon, grid: true, byAge: false, selection: null, hover: onCell ? hover : null });
  }, [keys, unique, box, size, scale, neon, hover, onCell]);
  const cellAt = (e: React.PointerEvent): [number, number] => {
    const r = canvas.current!.getBoundingClientRect();
    return [Math.floor(box.cx + (e.clientX - r.left - size.w / 2) / scale), Math.floor(box.cy + (e.clientY - r.top - size.h / 2) / scale)];
  };
  return (
    <div className="pane" ref={wrap}>
      <canvas
        ref={canvas} data-editable={!!onCell} onPointerMove={(e) => setHover(cellAt(e))} onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => { if (onCell && scale > 4) onCell(pack(...cellAt(e))); }}
      />
      {onCell && <span className="pane-hint">Click cells to change the start</span>}
    </div>
  );
}

function DifferenceChart({ pair, gen, onSeek }: { pair: Divergence; gen: number; onSeek: (g: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const { w } = useSize(ref);
  const last = Math.max(120, pair.lastGen);
  const x = (g: number) => (g / last) * w;
  const top = 16, base = 40;
  const y = (v: number) => base - v * (base - top);
  let d = `M0 ${y(pair.share(0)).toFixed(1)}`;
  const every = Math.max(1, Math.floor(pair.lastGen / Math.max(1, w)));
  for (let g = every; g <= pair.lastGen; g += every) d += `L${x(g).toFixed(1)} ${y(pair.share(g)).toFixed(1)}`;
  const seek = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(pair.lastGen, Math.round(((e.clientX - r.left) / r.width) * last))));
  };
  return (
    <div className="diff" ref={ref} role="slider" tabIndex={0} aria-label="Share of cells that differ, by generation" aria-valuenow={gen} aria-valuemin={0} aria-valuemax={pair.lastGen}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seek(e); }} onPointerMove={(e) => { if (e.buttons & 1) seek(e); }}>
      <svg>
        <text x={0} y={10} className="tl-tick">share of cells that differ</text>
        <line x1={0} x2={w} y1={base + 0.5} y2={base + 0.5} className="tl-axis" />
        <path d={`${d}L${x(pair.lastGen).toFixed(1)} ${base}L0 ${base}Z`} className="diff-area" />
        <path d={d} className="diff-line" />
        {ticks(0, last, w).map((g) => <text key={g} x={x(g)} y={54} textAnchor={g ? (x(g) > w - 20 ? 'end' : 'middle') : 'start'} className="tl-tick">{fmt(g)}</text>)}
        <line x1={x(gen)} x2={x(gen)} y1={2} y2={base + 4} className="tl-head" />
      </svg>
    </div>
  );
}
