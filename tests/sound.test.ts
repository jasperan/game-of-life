import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { parseRLE } from '../src/core/rle.ts';
import { Run } from '../src/core/run.ts';
import { DEFAULT_SPEC, FilmScene, type FilmSpec } from '../src/film/scene.ts';
import { score } from '../src/sound/score.ts';
import { RATE, synthesize, toWav } from '../src/sound/synth.ts';

const film = (id: string, patch: Partial<FilmSpec>) => {
  const p = parseRLE(fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8'));
  const run = new Run(p.cells, p.rule);
  run.extendTo(patch.to!);
  return new FilmScene(run, { ...DEFAULT_SPEC, ...patch });
};
const level = (side: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = Math.round(from * RATE); i < to * RATE; i++) sum += side[i] ** 2;
  return Math.sqrt(sum / ((to - from) * RATE));
};

describe('what makes a sound', () => {
  it('is silent for a still life', () => {
    const s = film('block', { to: 40 });
    expect(score(s)).toEqual([]);
    expect(synthesize([], 1, false)[0].every((v) => v === 0)).toBe(true);
  });

  it('strikes when a generation appears, not before', () => {
    const s = film('blinker', { to: 12, gps: 4 });
    const at = [...new Set(score(s).map((n) => n.at))];
    expect(at).toEqual(Array.from({ length: 12 }, (_, i) => s.timeOf(i + 1)));
  });

  it('falls quiet when the run has settled, and after everything has died', () => {
    const settled = film('rpentomino', { to: 1400, gps: 60, framing: 'action' });
    const last = Math.max(...score(settled).map((n) => n.at));
    expect(last).toBeGreaterThan(settled.timeOf(1000));
    // gliders still in the frame may be heard for a while longer, resting blinkers may not
    expect(last).toBeLessThan(settled.timeOf(1300));
    expect(Math.max(...score(film('diehard', { to: 200, gps: 12 })).map((n) => n.at))).toBeLessThanOrEqual(film('diehard', { to: 200, gps: 12 }).timeOf(130));
  });

  it('puts high things high and left things left', () => {
    const s = film('gosperglidergun', { to: 60, gps: 8 });
    const flipped = film('gosperglidergun', { to: 60, gps: 8 });
    const plain = flipped.viewAt.bind(flipped);
    // looking further down and right moves the pattern up and left in the picture
    flipped.viewAt = (g, w, h) => { const v = plain(g, w, h); return { ...v, cx: v.cx + 12, cy: v.cy + 10 }; };
    const mean = (pick: (n: ReturnType<typeof score>[number]) => number, f: FilmScene) => { const n = score(f).filter((x) => x.kind === 'born'); return n.reduce((a, x) => a + pick(x), 0) / n.length; };
    expect(mean((n) => n.pitch, flipped)).toBeGreaterThan(mean((n) => n.pitch, s) * 1.1);
    expect(mean((n) => n.pan, flipped)).toBeLessThan(mean((n) => n.pan, s) - 0.1);
  });
});

describe('the samples', () => {
  it('last as long as asked, never clip, and end without a click', () => {
    const s = film('acorn', { to: 600, gps: 60 });
    const [l, r] = synthesize(score(s), s.duration, false);
    expect(l.length).toBe(Math.round(s.duration * RATE));
    let peak = 0;
    for (const v of [l, r]) for (const x of v) peak = Math.max(peak, Math.abs(x));
    expect(peak).toBeLessThanOrEqual(0.701);
    expect(peak).toBeGreaterThan(0.5);
    expect(Math.abs(l[l.length - 1])).toBeLessThan(1e-3);
  });

  it('loop without a seam: the tail of the last note runs on into the start', () => {
    const s = film('pulsar', { to: 12, gps: 4, loop: true });
    const one = synthesize(score(s), s.duration, true)[0];
    const notes = score(s);
    const twice = synthesize([...notes, ...notes.map((n) => ({ ...n, at: n.at + s.duration }))], s.duration * 2, true)[0];
    let worst = 0;
    for (let i = 0; i < one.length; i++) worst = Math.max(worst, Math.abs(one[i] - twice[i]), Math.abs(one[i] - twice[i + one.length]));
    expect(worst).toBeLessThan(0.02);
    expect(level(one, 0, 0.1)).toBeGreaterThan(0.005);
  });

  it('make a WAV that says what it holds', () => {
    const v = new DataView(toWav([Float32Array.of(0, 1), Float32Array.of(-1, 0)]).buffer);
    expect([v.byteLength, v.getUint32(4, true), v.getUint32(24, true), v.getUint32(40, true)]).toEqual([52, 44, RATE, 8]);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([0, -32767, 32767]);
  });
});
