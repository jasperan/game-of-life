// Reads a film as music: where cells are born, notes ring; where they die, softer ones answer.
//
// Height in the picture is pitch and left to right is left to right, so what is heard is what is
// seen. Only change makes a sound: a still life is silent, an oscillator is a rhythm, and a run
// that settles falls quiet by itself.

import { SPAN, OFF } from '../core/life.ts';
import type { FilmScene } from '../film/scene.ts';

export interface Note {
  /** seconds into the film */
  at: number;
  /** hertz */
  pitch: number;
  /** 0 to 1 */
  gain: number;
  /** -1 left to 1 right */
  pan: number;
  kind: 'born' | 'died';
}

/** D minor pentatonic over three octaves: any of these notes sound well together. */
const SCALE = [0, 12, 24].flatMap((octave) => [0, 3, 5, 7, 10].map((s) => 146.83 * 2 ** ((octave + s) / 12)));
/** Beats closer than this blur into each other. */
const BEAT = 0.12;
const VOICES = 3;
/** Boards are sampled down to about this many cells per beat. */
const SAMPLE = 20_000;

interface Beat { at: number; born: Place[]; died: Place[]; births: number; deaths: number }
interface Place { step: number; share: number; pan: number }

export function score(scene: FilmScene): Note[] {
  const { run, spec: { from, to, width, height, loop } } = scene;
  const beats: Beat[] = [];
  for (let g = from; g < to;) {
    // at speed a beat spans several generations: an even number, so that blinkers at rest stay quiet
    const span = scene.paceAt(g) * BEAT;
    const next = Math.min(to, g + (span <= 1 ? 1 : 2 * Math.ceil(span / 2)));
    const thin = Math.max(1, Math.ceil(run.popAt(next) / SAMPLE));
    const was = new Set(run.cellsAt(g)), now = new Set(run.cellsAt(next));
    const view = scene.viewAt(next, width, height);
    const places = (cells: Set<number>, without: Set<number>) => {
      const bins = SCALE.map(() => ({ n: 0, x: 0 }));
      let total = 0;
      for (const k of cells) {
        if (without.has(k) || (thin > 1 && k % thin)) continue;
        const sx = ((Math.floor(k / SPAN) - OFF + 0.5 - view.cx) * view.scale) / width + 0.5;
        const sy = ((k % SPAN) - OFF + 0.5 - view.cy) * view.scale / height + 0.5;
        if (sx < 0 || sx >= 1 || sy < 0 || sy >= 1) continue;
        const bin = bins[Math.floor((1 - sy) * SCALE.length * 0.9999)];
        bin.n++;
        bin.x += sx;
        total++;
      }
      const top = bins.map((b, step) => ({ step, share: total ? b.n / total : 0, pan: b.n ? (b.x / b.n) * 2 - 1 : 0 })).filter((p) => p.share > 0).sort((a, b) => b.share - a.share);
      return { top, total: total * thin };
    };
    const born = places(now, was), died = places(was, now);
    if (born.total || died.total) beats.push({ at: scene.timeOf(next), born: born.top.slice(0, VOICES), died: died.top.slice(0, 1), births: born.total, deaths: died.total });
    g = next;
  }
  const most = Math.max(1, ...beats.map((b) => b.births + b.deaths));
  const notes: Note[] = [];
  for (const b of beats) {
    const at = loop ? b.at % scene.duration : b.at;
    // the busiest moment is loudest, but a lone glider can still be heard
    const loud = (n: number) => 0.22 + 0.78 * Math.sqrt(n / most);
    for (const p of b.born) notes.push({ at, pitch: SCALE[p.step], gain: loud(b.births) * Math.sqrt(p.share), pan: p.pan, kind: 'born' });
    for (const p of b.died) notes.push({ at, pitch: SCALE[p.step] / 2, gain: loud(b.deaths) * 0.5 * Math.sqrt(p.share), pan: p.pan, kind: 'died' });
  }
  return notes.sort((a, b) => a.at - b.at);
}
