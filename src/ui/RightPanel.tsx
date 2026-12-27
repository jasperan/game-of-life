import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Move, Trash2, X } from 'lucide-react';
import { ANNOTATIONS, factLabel } from '../core/annotations.ts';
import { census, censusRows, type CensusRow } from '../core/census.ts';
import { ruleToString } from '../core/life.ts';
import { loadLibrary, type LibraryItem } from '../library.ts';
import type { Studio, StudioState } from '../state/studio.ts';
import { fmt } from './hooks.ts';
import { EVENT_COLOR } from './Timeline.tsx';

/** Populations the census keeps up with while playing, and in one go while paused. */
const LIVE_LIMIT = 4_000;
const PAUSED_LIMIT = 40_000;
const LIVE_EVERY_MS = 250;

/** Objects on the board. Null when there are too many cells to count without being asked. */
function useCensus(state: StudioState): { rows: CensusRow[] | null; count: () => void } {
  const [rows, setRows] = useState<CensusRow[] | null>([]);
  const last = useRef(0);
  const { cells, playing, run } = state;
  const count = () => { setRows(censusRows(census(cells, run.rule))); last.current = performance.now(); };
  useEffect(() => {
    if (cells.length > (playing ? LIVE_LIMIT : PAUSED_LIMIT)) { setRows(null); return; }
    if (playing && performance.now() - last.current < LIVE_EVERY_MS) return;
    count();
  }, [cells, playing, run]);
  return { rows, count };
}

export function RightPanel({ studio, state, onClose }: { studio: Studio; state: StudioState; onClose: () => void }) {
  const { bbox, selection, events } = state;
  const { rows, count } = useCensus(state);
  const [seen, setSeen] = useState<{ label: string; index: number }>({ label: '', index: 0 });

  /** Each click goes to the next object of that kind. */
  const visit = (row: CensusRow) => {
    const index = seen.label === row.label ? (seen.index + 1) % row.boxes.length : 0;
    setSeen({ label: row.label, index });
    const b = row.boxes[index];
    const { view } = studio.getState();
    studio.pause();
    studio.setView({ cx: (b.minX + b.maxX + 1) / 2, cy: (b.minY + b.maxY + 1) / 2, scale: Math.max(view.scale, 12) });
    studio.mark([b]);
  };

  const copy = () => {
    const cells = studio.selectionCells();
    navigator.clipboard.writeText(studio.exportRLE(cells, 'Selection')).then(() => studio.notify(`Copied ${cells.length} cells as RLE`), () => studio.notify('The browser refused access to the clipboard'));
  };
  const selected = selection ? studio.selectionCells().length : 0;

  return (
    <aside className="panel right" aria-label="Inspector">
      <div className="panel-top title-row">
        <h2>{state.name || 'Untitled'}</h2>
        <span className="mono dim">{ruleToString(state.run.rule)}</span>
        <button className="btn ghost icon drawer-close" onClick={onClose} aria-label="Close inspector"><X className="icon" /></button>
      </div>
      <div className="panel-scroll">
        <section className="readout">
          <div className="gen-value">{fmt(state.gen)}</div>
          <dl>
            <div><dt>Cells</dt><dd>{fmt(state.cells.length)}</dd></div>
            <div><dt>Extent</dt><dd>{bbox ? `${fmt(bbox.w)} × ${fmt(bbox.h)}` : 'none'}</dd></div>
          </dl>
        </section>

        {selection && (
          <section>
            <h3>Selection <span>{selection.x1 - selection.x0} × {selection.y1 - selection.y0}, {fmt(selected)} cells</span></h3>
            <div className="row">
              <button className="btn" disabled={!selected} onClick={() => studio.liftSelection()}><Move className="icon" /> Move</button>
              <button className="btn" disabled={!selected} onClick={copy}><Copy className="icon" /> Copy</button>
              <button className="btn" disabled={!selected} onClick={() => studio.deleteSelection()}><Trash2 className="icon" /> Delete</button>
            </div>
          </section>
        )}

        {state.patternId && <About id={state.patternId} />}

        <section onPointerLeave={() => studio.mark([])}>
          <h3>On the board {rows && rows.length > 0 && <span>{fmt(rows.reduce((s, r) => s + r.count, 0))}</span>}</h3>
          {rows === null && (state.playing
            ? <p className="empty">Pause to count the objects on a board this large.</p>
            : <button className="btn" onClick={count}>Count {fmt(state.cells.length)} cells</button>)}
          {rows?.length === 0 && <p className="empty">Nothing yet.</p>}
          {rows?.slice(0, 16).map((r) => (
            <button key={`${r.label}${r.detail}`} className="object" data-kind={r.kind} onPointerEnter={() => studio.mark(r.boxes)} onFocus={() => studio.mark(r.boxes)} onClick={() => visit(r)} title="Show on the board; click again for the next one">
              <span className="count">{fmt(r.count)}</span>
              <span className="label">{r.label}</span>
              <span className="detail">{r.kind === 'active' ? `${fmt(r.cells)} cells` : r.detail}</span>
            </button>
          ))}
        </section>

        <section>
          <h3>What happened</h3>
          {events.length === 0 && <p className="empty">{state.run.firstGen ? `This run begins at generation ${fmt(state.run.firstGen)}. ` : ''}Run it to find out whether it settles, dies, repeats or grows.</p>}
          {events.map((e) => (
            <button key={e.kind} className="event" onClick={() => { studio.pause(); studio.seek(e.gen); }} title={`Go to generation ${fmt(e.gen)}`}>
              <i style={{ background: EVENT_COLOR[e.kind] }} />
              <span><b>{e.title}</b>{e.detail}</span>
              <span className="mono">{fmt(e.gen)}</span>
            </button>
          ))}
        </section>
      </div>
    </aside>
  );
}

function About({ id }: { id: string }) {
  const [item, setItem] = useState<LibraryItem | null>(null);
  useEffect(() => {
    let current = true;
    loadLibrary().then((l) => { if (current) setItem(l.flatMap(([, items]) => items).find((x) => x.id === id) ?? null); }, () => { });
    return () => { current = false; };
  }, [id]);
  const a = ANNOTATIONS[id];
  if (!a) return null;
  return (
    <section className="about">
      <p>{a.note}</p>
      <div className="about-foot">
        {a.fact && <span className="fact">{factLabel(a.fact)}</span>}
        {item?.author && <span className="dim">{item.author}</span>}
        {item?.wiki && <a href={item.wiki} target="_blank" rel="noreferrer">LifeWiki <ExternalLink className="icon" /></a>}
      </div>
    </section>
  );
}
