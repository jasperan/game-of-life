// On the phosphor board a cell that dies fades out over the next moments, as it does in a film.

import type { Keys, Run } from '../core/run.ts';
import { DECAY } from '../film/scene.ts';
import type { CellLayer } from './renderer.ts';

/** Below this brightness a fading cell is dark. */
const DARK = 0.03;
/** comparing larger boards generation by generation would stall playback */
const MAX_CELLS = 20_000;

export class Afterglow {
  /** when each fading cell died, in milliseconds */
  private died = new Map<number, number>();
  private run: Run | null = null;
  private cells: Keys = new Float64Array();

  /** Take note of what is alive at `now` and return what is still fading, or null when nothing is. */
  at(run: Run, cells: Keys, now: number): CellLayer | null {
    const { died } = this;
    if (run !== this.run || cells.length > MAX_CELLS || this.cells.length > MAX_CELLS) died.clear();
    else if (cells !== this.cells) {
      const alive = new Set(cells);
      for (const k of this.cells) if (!alive.has(k)) died.set(k, now);
      for (const k of died.keys()) if (alive.has(k)) died.delete(k);
    }
    this.run = run;
    this.cells = cells;
    const values: number[] = [];
    for (const [k, at] of died) {
      const light = Math.exp((at - now) / 1000 / DECAY);
      if (light < DARK) died.delete(k); else values.push(light);
    }
    return died.size ? { keys: Float64Array.from(died.keys()), kind: 'glow', values: Float32Array.from(values) } : null;
  }
}
