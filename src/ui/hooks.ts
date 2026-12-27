import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { Studio, StudioState } from '../state/studio.ts';

export const useStudio = (studio: Studio): StudioState => useSyncExternalStore(studio.subscribe, studio.getState);

/** Size of an element in CSS pixels, kept current. */
export function useSize(ref: RefObject<Element | null>): { w: number; h: number } {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setSize((s) => (s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

export const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);

/** Keys typed into a field, pressed on a control, or meant for an open dialog are not shortcuts. */
export function isShortcut(ev: KeyboardEvent): boolean {
  const el = ev.target as HTMLElement | null;
  if (document.querySelector('dialog[open]')) return false;
  if (el?.closest('input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]')) return false;
  return !(el?.closest('button, a, input') && (ev.key === ' ' || ev.key === 'Enter'));
}

export const fmt = (v: number) => v.toLocaleString('en-US');
