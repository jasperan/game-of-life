import { useRef, useSyncExternalStore } from 'react';
import {
  Columns2, FolderOpen, Grid3x3, Hourglass, Keyboard, Link, PanelLeft, PanelRight, Pause, Play, Redo2, Save, StepBack, StepForward, Trash2, Undo2, Zap, type LucideIcon,
} from 'lucide-react';
import { slug } from '../film/slug.ts';
import { shareLink } from '../library.ts';
import type { Hunt } from '../soups/hunt.ts';
import type { Studio, StudioState } from '../state/studio.ts';

interface Props {
  studio: Studio;
  state: StudioState;
  hunt: Hunt;
  onLeft: () => void;
  onRight: () => void;
  onCompare: () => void;
  onHelp: () => void;
}

function IconButton({ icon: Icon, label, hint, pressed, className = '', ...rest }: { icon: LucideIcon; label: string; hint?: string; pressed?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button className={`btn ghost icon ${className}`} aria-label={label} aria-pressed={pressed} title={hint ? `${label} (${hint})` : label} {...rest}>
      <Icon className="icon" />
    </button>
  );
}

export function TopBar({ studio, state, hunt, onLeft, onRight, onCompare, onHelp }: Props) {
  const file = useRef<HTMLInputElement>(null);
  const board = state.mode === 'board';
  const empty = !state.cells.length;
  const hunting = useSyncExternalStore(hunt.subscribe, () => hunt.getState().running);
  return (
    <header className="topbar">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 18 18" aria-hidden="true">
          {[[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]].map(([x, y]) => <rect key={`${x}${y}`} x={x * 6 + 0.5} y={y * 6 + 0.5} width="5" height="5" rx="0.8" />)}
        </svg>
        <span className="brand-name">Game of Life</span>
      </div>
      {board && (
        <>
          <IconButton icon={PanelLeft} label="Patterns" className="drawer-left" onClick={onLeft} />
          <div className="group">
            <IconButton icon={StepBack} label="Back one generation" hint="←" className="step-back" disabled={state.gen <= state.run.firstGen} onClick={() => { studio.pause(); studio.stepBy(-1); }} />
            <button className="btn play" data-playing={state.playing} disabled={empty} onClick={() => studio.togglePlay()} aria-label={state.playing ? 'Pause' : 'Play'} title={`${state.playing ? 'Pause' : 'Play'} (Space)`}>
              {state.playing ? <Pause className="icon" fill="currentColor" /> : <Play className="icon" fill="currentColor" />}
            </button>
            <IconButton icon={StepForward} label="Forward one generation" hint="→" disabled={empty} onClick={() => { studio.pause(); studio.stepBy(1); }} />
          </div>
          <span className="rule-v wide-only" />
          <div className="group wide-only">
            <IconButton icon={Undo2} label="Undo" hint="Ctrl+Z" disabled={!state.canUndo} onClick={() => studio.undo()} />
            <IconButton icon={Redo2} label="Redo" hint="Ctrl+Shift+Z" disabled={!state.canRedo} onClick={() => studio.redo()} />
            <IconButton icon={Trash2} label="Clear the board" disabled={empty} onClick={() => studio.clear()} />
          </div>
          <span className="rule-v wide-only" />
          <div className="group wide-only">
            <IconButton icon={FolderOpen} label="Open a pattern file" onClick={() => file.current!.click()} />
            <IconButton icon={Save} label="Save as RLE" hint="Ctrl+S" disabled={empty} onClick={() => saveRLE(studio)} />
          </div>
          <span className="rule-v wide-only" />
          <div className="group wide-only">
            <IconButton icon={Grid3x3} label="Grid" hint="G" pressed={state.showGrid} onClick={() => studio.setShowGrid(!state.showGrid)} />
            <IconButton icon={Hourglass} label="Colour by age" hint="A" pressed={state.byAge} onClick={() => studio.setByAge(!state.byAge)} />
            <IconButton icon={Zap} label="Neon" hint="N" pressed={state.neon} onClick={() => studio.setNeon(!state.neon)} />
          </div>
        </>
      )}
      <div className="spacer" />
      {board && (
        <div className="group wide-only">
          <button className="btn ghost" onClick={onCompare} disabled={empty} title="Run two versions side by side (V)"><Columns2 className="icon" /> Compare</button>
          <IconButton icon={Keyboard} label="Keyboard shortcuts" hint="?" onClick={onHelp} />
        </div>
      )}
      {state.mode !== 'soups' && <IconButton icon={Link} label={board ? 'Copy a link to this board' : 'Copy a link to this film'} hint={board ? 'L' : undefined} className={board ? 'wide-only' : ''} disabled={empty} onClick={() => shareLink(studio)} />}
      <div className="seg" role="group" aria-label="Workspace">
        <button aria-pressed={board} onClick={() => studio.setMode('board')}>Board</button>
        <button aria-pressed={state.mode === 'soups'} data-busy={hunting || undefined} onClick={() => studio.setMode('soups')} title={hunting ? 'Still searching in the background' : 'Search random starts for long lives and rare objects'}>Soups</button>
        <button aria-pressed={state.mode === 'film'} disabled={empty} onClick={() => studio.setMode('film')} title="Make a film of this run (C)">Film</button>
      </div>
      {board && <IconButton icon={PanelRight} label="Inspector" className="drawer-right" onClick={onRight} />}
      <input
        ref={file} type="file" accept=".rle,.lif,.life,.cells,.txt" hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) studio.loadRLE(await f.text(), f.name.replace(/\.\w+$/, ''));
        }}
      />
    </header>
  );
}

export function saveRLE(studio: Studio): void {
  const url = URL.createObjectURL(new Blob([studio.exportRLE()], { type: 'text/plain' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${slug(studio.getState().name || 'pattern')}.rle`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
