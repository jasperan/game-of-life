// What scripts/capture.mjs and scripts/smoke.mjs drive from outside the page.

import { extendRun } from '../core/extend.ts';
import { filmSound } from '../sound/render.ts';
import { toWav } from '../sound/synth.ts';
import type { Studio } from '../state/studio.ts';
import { autoDirect } from './auto.ts';
import { loadFilmFonts } from './overlay.ts';
import { FilmPainter } from './painter.ts';
import { FilmScene, type FilmSpec } from './scene.ts';

export interface FilmHooks {
  /** Set up a film of the current run; `auto` directs it first and then applies `patch`. */
  prepare: (patch: Partial<FilmSpec>, auto: boolean) => Promise<FilmSpec & { frames: number }>;
  /** One finished frame as a PNG data URL. */
  frame: (index: number, clear?: boolean) => string;
  /** The whole soundtrack as a WAV data URL. */
  sound: () => Promise<string>;
}

declare global {
  interface Window { __studio: Studio; __film: FilmHooks }
}

export function installHooks(studio: Studio): void {
  let scene: FilmScene | null = null;
  let painter: FilmPainter | null = null;
  window.__studio = studio;
  window.__film = {
    async prepare(patch, auto) {
      await loadFilmFonts();
      const { run, film, name } = studio.getState();
      let spec: FilmSpec = { ...film, title: name, ...patch };
      if (auto) spec = { ...await autoDirect(run, spec), ...patch };
      await extendRun(run, spec.to);
      scene = new FilmScene(run, spec);
      return { ...scene.spec, frames: scene.frames };
    },
    frame(index, clear = false) {
      if (!scene) throw new Error('Call prepare first');
      painter ??= new FilmPainter();
      const { width, height, fps } = scene.spec;
      painter.draw(scene, index / fps, width, height, clear);
      return painter.canvas.toDataURL('image/png');
    },
    async sound() {
      if (!scene) throw new Error('Call prepare first');
      const reader = new FileReader();
      reader.readAsDataURL(new Blob([toWav(await filmSound(scene))]));
      await new Promise((r) => { reader.onload = r; });
      return reader.result as string;
    },
  };
}
