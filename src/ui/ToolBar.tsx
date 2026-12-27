import { useState } from 'react';
import { Brush, Eraser, FastForward, FlipHorizontal2, Hand, RotateCw, SquareDashedMousePointer, X, type LucideIcon } from 'lucide-react';
import { fmt } from './hooks.ts';
import { MAX_SPEED, type Jump, type Studio, type StudioState, type Tool } from '../state/studio.ts';

const TOOLS: [Tool, string, string, LucideIcon][] = [
  ['draw', 'Draw', 'D', Brush], ['erase', 'Erase', 'E', Eraser], ['select', 'Select', 'S', SquareDashedMousePointer], ['pan', 'Pan', 'H', Hand],
];

export function ToolBar({ studio, state }: { studio: Studio; state: StudioState }) {
  if (state.jump) return <JumpPanel studio={studio} state={state} jump={state.jump} />;
  if (state.stamp) {
    return (
      <div className="toolbar" role="toolbar" aria-label="Stamp">
        <span className="toolbar-text">Click to place <b>{state.stamp.name}</b></span>
        <button className="btn ghost icon" onClick={() => studio.turnStamp('rotate')} title="Rotate (R)" aria-label="Rotate stamp"><RotateCw className="icon" /></button>
        <button className="btn ghost icon" onClick={() => studio.turnStamp('flip')} title="Flip (X)" aria-label="Flip stamp"><FlipHorizontal2 className="icon" /></button>
        <button className="btn ghost icon" onClick={() => studio.setStamp(null)} title="Done (Esc)" aria-label="Stop placing"><X className="icon" /></button>
      </div>
    );
  }
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      {TOOLS.map(([id, label, key, Icon]) => (
        <button key={id} className="btn ghost icon" onClick={() => studio.setTool(id)} aria-label={label} aria-pressed={state.tool === id} title={`${label} (${key})`}>
          <Icon className="icon" />
        </button>
      ))}
      <span className="rule-v" />
      <label className="speed" title="Generations per second">
        <input
          type="range" min={0} max={1} step={0.001} aria-label="Speed in generations per second" aria-valuetext={`${state.speed} per second`}
          value={Math.log(state.speed) / Math.log(MAX_SPEED)}
          onChange={(e) => studio.setSpeed(MAX_SPEED ** +e.target.value)}
        />
        <span className="mono">{state.speed}/s</span>
      </label>
      <button className="btn ghost icon" disabled={!state.cells.length} onClick={() => studio.askJump()} aria-label="Jump far ahead" title="Jump far ahead (J)"><FastForward className="icon" /></button>
    </div>
  );
}

const AHEAD: [string, number][] = [['1,000', 1e3], ['100,000', 1e5], ['1 million', 1e6], ['1 billion', 1e9]];

function JumpPanel({ studio, state, jump }: { studio: Studio; state: StudioState; jump: Jump }) {
  const [draft, setDraft] = useState('');
  if (jump.is === 'going') {
    const total = jump.target - state.gen;
    return (
      <div className="toolbar jump" role="status">
        <p className="toolbar-text">Working out generation <b>{fmt(jump.target)}</b></p>
        <p className="hint mono">{fmt(state.gen + jump.covered)} reached, {fmt(jump.squares)} squares</p>
        <div className="progress"><i style={{ width: `${(jump.covered / total) * 100}%` }} /></div>
        <button className="btn" onClick={() => studio.cancelJump()}>Cancel</button>
      </div>
    );
  }
  return (
    <form
      className="toolbar jump" aria-label="Jump far ahead" onSubmit={(e) => { e.preventDefault(); studio.jumpTo(Number(draft.replace(/[\s,.]/g, '') || NaN)); }}
      onKeyDown={(e) => { if (e.key === 'Escape') studio.cancelJump(); }}
    >
      <div className="jump-row">
        <label className="toolbar-text" htmlFor="jump-to">Jump to generation</label>
        <input id="jump-to" className="input mono" inputMode="numeric" autoFocus autoComplete="off" placeholder={fmt(state.gen + 1e6)} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn" type="submit">Go</button>
        <button className="btn ghost icon" type="button" onClick={() => studio.cancelJump()} aria-label="Close"><X className="icon" /></button>
      </div>
      <div className="jump-row">
        <span className="toolbar-text">or ahead by</span>
        {AHEAD.map(([label, by]) => <button key={by} type="button" className="btn" onClick={() => studio.jumpTo(state.gen + by)}>{label}</button>)}
      </div>
      {jump.problem && <p className="problem" role="alert">{jump.problem}</p>}
    </form>
  );
}
