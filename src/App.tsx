import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { installHooks } from './film/hooks.ts';
import { loadLibrary, openPattern, openShared, shareLink } from './library.ts';
import { LIFE } from './core/life.ts';
import { decodeShare } from './share.ts';
import { Hunt } from './soups/hunt.ts';
import { Studio, type Tool } from './state/studio.ts';
import { CompareView } from './ui/CompareView.tsx';
import { Field } from './ui/Field.tsx';
import { isShortcut, useStudio } from './ui/hooks.ts';
import { LeftPanel } from './ui/LeftPanel.tsx';
import { RightPanel } from './ui/RightPanel.tsx';
import { Shortcuts } from './ui/Shortcuts.tsx';
import { SoupsView } from './ui/SoupsView.tsx';
import { Timeline } from './ui/Timeline.tsx';
import { ToolBar } from './ui/ToolBar.tsx';
import { saveRLE, TopBar } from './ui/TopBar.tsx';

// the film workspace brings the video encoder with it, which most visits never need
const FilmView = lazy(() => import('./ui/FilmView.tsx').then((m) => ({ default: m.FilmView })));

type Overlay = 'compare' | 'shortcuts' | null;
const TOOL_KEYS: Record<string, Tool> = { d: 'draw', e: 'erase', s: 'select', h: 'pan' };

export function App() {
  const studio = useMemo(() => new Studio(), []);
  const hunt = useMemo(() => new Hunt({ size: 16, symmetric: false, rule: LIFE }), []);
  const state = useStudio(studio);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [drawer, setDrawer] = useState<'left' | 'right' | null>(null);

  useEffect(() => {
    installHooks(studio);
    const wanted = new URLSearchParams(location.search).get('pattern');
    /** False when the address holds no link, or one that cannot be used. */
    const openLink = async (): Promise<boolean> => {
      const text = location.hash.match(/^#s=(.+)/)?.[1];
      if (!text) return false;
      try {
        await openShared(studio, await decodeShare(text));
        return true;
      } catch (e) {
        studio.notify(e instanceof Error ? e.message : 'That link could not be opened');
        return false;
      }
    };
    const onHash = () => { openLink(); };
    window.addEventListener('hashchange', onHash);
    const open = async () => {
      if (await openLink()) return;
      const items = (await loadLibrary()).flatMap(([, list]) => list);
      await openPattern(studio, items.find((i) => i.id === wanted) ?? items.find((i) => i.id === 'gosperglidergun')!);
      // a first visit should show Life living; a link to a pattern, or a wish for less motion, waits
      if (!wanted && !location.hash && !matchMedia('(prefers-reduced-motion: reduce)').matches) studio.play();
    };
    open().catch(() => studio.soup({ size: 48, seed: 7 }));
    return () => window.removeEventListener('hashchange', onHash);
  }, [studio]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const s = studio.getState();
      if (s.mode !== 'board' || !isShortcut(ev)) return;
      const key = ev.key.toLowerCase();
      if (ev.ctrlKey || ev.metaKey) {
        if (key === 'z') { ev.preventDefault(); if (ev.shiftKey) studio.redo(); else studio.undo(); }
        if (key === 's') { ev.preventDefault(); if (s.cells.length) saveRLE(studio); }
        return;
      }
      const jump = ev.shiftKey ? 10 : 1;
      if (key === ' ') { ev.preventDefault(); studio.togglePlay(); }
      else if (key === 'arrowright') { ev.preventDefault(); studio.pause(); studio.stepBy(jump); }
      else if (key === 'arrowleft') { ev.preventDefault(); studio.pause(); studio.stepBy(-jump); }
      else if (key === 'home') { studio.pause(); studio.seek(s.run.firstGen); }
      else if (key === 'escape') { studio.setStamp(null); studio.cancelJump(); setDrawer(null); }
      else if (key === 'j') { ev.preventDefault(); studio.askJump(); }
      else if (key === 'l' && s.cells.length) shareLink(studio);
      else if (key === 'delete' || key === 'backspace') studio.deleteSelection();
      else if (s.stamp && key === 'r') studio.turnStamp('rotate');
      else if (s.stamp && key === 'x') studio.turnStamp('flip');
      else if (key === 'f') studio.fit();
      else if (key === 'g') studio.setShowGrid(!s.showGrid);
      else if (key === 'a') studio.setByAge(!s.byAge);
      else if (key === 'n') studio.setNeon(!s.neon);
      else if (key === 'c' && s.cells.length) studio.setMode('film');
      else if (key === 'v' && s.cells.length) { studio.pause(); setOverlay('compare'); }
      else if (key === '?') setOverlay('shortcuts');
      else if (TOOL_KEYS[key]) studio.setTool(TOOL_KEYS[key]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [studio]);

  // After a mouse click on a button, Space should play the board, not press that button again.
  // Keyboard users keep their focus: a click made with the keyboard has detail 0.
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      const button = (ev.target as Element).closest<HTMLElement>('button');
      if (ev.detail > 0 && button && !button.closest('dialog')) button.blur();
    };
    window.addEventListener('click', onClick);
    return () => window.removeEventListener('click', onClick);
  }, []);

  const toggle = (side: 'left' | 'right') => setDrawer((d) => (d === side ? null : side));
  const close = () => setDrawer(null);

  return (
    <div className="app" data-mode={state.mode} data-neon={state.neon} data-drawer={drawer ?? undefined}>
      <TopBar
        studio={studio} state={state} hunt={hunt} onLeft={() => toggle('left')} onRight={() => toggle('right')}
        onCompare={() => { studio.pause(); setOverlay('compare'); }} onHelp={() => setOverlay('shortcuts')}
      />
      {state.mode === 'film' ? <Suspense><FilmView studio={studio} state={state} /></Suspense> : state.mode === 'soups' ? <SoupsView studio={studio} hunt={hunt} /> : (
        <>
          <LeftPanel studio={studio} state={state} onClose={close} />
          <main>
            <Field studio={studio} />
            <ToolBar studio={studio} state={state} />
            <Timeline studio={studio} state={state} />
          </main>
          <RightPanel studio={studio} state={state} onClose={close} />
          {drawer && <button className="scrim" onClick={close} aria-label="Close panel" />}
        </>
      )}
      {state.notice && <div className="toast" role="status">{state.notice.text}</div>}
      {overlay === 'shortcuts' && <Shortcuts onClose={() => setOverlay(null)} />}
      {overlay === 'compare' && <CompareView cells={state.run.cellsAt(state.run.firstGen)} rule={state.run.rule} name={state.name} neon={state.neon} onClose={() => setOverlay(null)} />}
    </div>
  );
}
