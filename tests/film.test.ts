import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { autoDirect } from '../src/film/auto.ts';
import { DEFAULT_SPEC, FilmScene, type FilmSpec } from '../src/film/scene.ts';
import { Run } from '../src/core/run.ts';
import { parseRLE } from '../src/core/rle.ts';
import { SPAN } from '../src/core/life.ts';
import { buildZip } from '../src/film/zip.ts';

const load = (id: string, gens = 0) => {
  const p = parseRLE(fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8'));
  const run = new Run(p.cells, p.rule);
  run.extendTo(gens);
  return run;
};
const film = (run: Run, patch: Partial<FilmSpec>) => new FilmScene(run, { ...DEFAULT_SPEC, ...patch });

describe('time', () => {
  it.each([[false], [true]])('maps generations to moments and back (slow start %s)', (slowStart) => {
    const s = film(load('acorn', 600), { to: 600, gps: 60, slowStart });
    for (const g of [0, 1, 7, 90, 133, 134, 400, 600]) expect(s.genAt(s.timeOf(g))).toBeCloseTo(g, 6);
    let last = -1;
    for (let f = 0; f < s.frames; f++) { const g = s.genAt(f / 30); expect(g).toBeGreaterThanOrEqual(last); last = g; }
  });

  it('shows the last generation, and in a loop leaves it to the first frame', () => {
    const run = load('pulsar', 12);
    const open = film(run, { to: 12, hold: 0 });
    expect(open.frameAt((open.frames - 1) / 30).gen).toBe(12);
    const loop = film(run, { to: 12, loop: true });
    expect(loop.frames).toBe(30);
    expect(loop.frameAt((loop.frames - 1) / 30).gen).toBe(11);
  });
});

describe('camera', () => {
  const inside = (s: FilmScene, w: number, h: number) => {
    for (let f = 0; f < s.frames; f++) {
      const { gen } = s.frameAt(f / 30);
      const v = s.viewAt(s.genAt(f / 30), w, h);
      const b = s.run.boundsAt(gen);
      if (!b) continue;
      const [l, t, r, d] = [(b.minX - v.cx) * v.scale + w / 2, (b.minY - v.cy) * v.scale + h / 2, (b.maxX + 1 - v.cx) * v.scale + w / 2, (b.maxY + 1 - v.cy) * v.scale + h / 2];
      if (l < 0 || t < 0 || r > w || d > h) throw new Error(`frame ${f}, generation ${gen}: ${[l, t, r, d].map(Math.round)}`);
    }
  };
  it.each([['rpentomino', 600, 40], ['gosperglidergun', 300, 20], ['10cellinfinitegrowth', 900, 90], ['lwss', 60, 12]])('keeps every cell of %s in frame at any shape', (id, to, gps) => {
    const run = load(id, to);
    for (const [w, h] of [[1920, 1080], [1080, 1920]]) for (const slowStart of [false, true]) inside(film(run, { to, gps, slowStart, width: w, height: h }), w, h);
  });

  it('moves between generations and never jumps', () => {
    const s = film(load('rpentomino', 600), { to: 600, gps: 12 });
    const views = Array.from({ length: s.frames }, (_, f) => s.viewAt(s.genAt(f / 30), 1920, 1080));
    let still = 0;
    for (let f = 40; f < s.frames - 40; f++) {
      const a = views[f - 1], b = views[f];
      expect(Math.hypot(a.cx - b.cx, a.cy - b.cy) * b.scale, `frame ${f}`).toBeLessThan(12);
      if (a.scale === b.scale) still++;
    }
    expect(still).toBeLessThan(s.frames * 0.1);
  });

  it('frames the same picture at every size', () => {
    const s = film(load('rpentomino', 200), { to: 200, keys: [{ gen: 0, cx: 0, cy: 0, across: 30 }, { gen: 200, cx: 9, cy: -4, across: 90 }] });
    const big = s.viewAt(90.5, 1920, 1080), small = s.viewAt(90.5, 480, 270);
    expect(small).toMatchObject({ cx: big.cx, cy: big.cy });
    expect(small.scale * 4).toBeCloseTo(big.scale);
  });
});

describe('phosphor', () => {
  it('lets the glow of dead cells fade through the final hold', () => {
    const s = film(load('diehard', 130), { to: 130, hold: 1 });
    const glow = (t: number) => Math.max(0, ...s.frameAt(t).layers[0].values!);
    const end = s.timeOf(130);
    expect(s.frameAt(end).layers[1].keys.length).toBe(0);
    expect(glow(end + 0.02)).toBeGreaterThan(0.7);
    expect(glow(end + 0.9)).toBeLessThan(0.02);
  });

  it('closes a moving loop: the frame after the last looks exactly like the first', () => {
    const run = load('glider', 24);
    const loop = film(run, { to: 24, gps: 4, loop: true });
    // the same moment one lap later, taken from a film that just carries on
    const on = film(load('glider', 48), { to: 48, gps: 4, loop: true });
    // tenths of a pixel, nudged off the rounding tie
    const near = (v: number) => (v + 0.013).toFixed(1);
    const pixels = (s: FilmScene, t: number) => {
      const v = s.viewAt(s.genAt(t), 960, 540);
      return s.frameAt(t).layers.map((l) => [...l.keys].map((k, i) => {
        const x = Math.floor(k / SPAN) - 2 ** 24, y = (k % SPAN) - 2 ** 24;
        return `${near((x - v.cx) * v.scale)},${near((y - v.cy) * v.scale)}:${l.values![i].toFixed(3)}`;
      }).sort());
    };
    for (const t of [0, 0.1, 0.4]) expect(pixels(loop, t)).toEqual(pixels(on, t + 6));
  });
});

describe('directing', () => {
  const direct = async (id: string) => {
    const run = load(id);
    // no worker here: simulate ahead so directing finds the run already decided
    while (!run.decided) run.extendTo(run.lastGen + 100);
    run.extendTo(run.lastGen + 3000);
    return { run, spec: await autoDirect(run, DEFAULT_SPEC) };
  };
  it.each([
    ['rpentomino', 'Settled after 1,103 generations: eight blocks, six gliders, four blinkers and four beehives'],
    ['diehard', 'Generation 130: nothing left'],
    ['gosperglidergun', 'One more glider every 30 generations'],
    ['pufferfish', 'Two more blocks every 12 generations'],
    ['weekender', 'Two cells forward every 7 generations'],
  ])('ends %s with what actually happened', async (id, last) => {
    const { spec } = await direct(id);
    expect(spec.captions[spec.captions.length - 1].text).toBe(last);
  });

  it('gives every caption time to be read and never shows two at once', async () => {
    const { run, spec } = await direct('rpentomino');
    const s = new FilmScene(run, spec);
    spec.captions.forEach((c, i) => {
      const from = i ? s.timeOf(c.from) : 0;
      expect(s.timeOf(c.to) - from, c.text).toBeGreaterThan(1.8);
      if (i) expect(c.from).toBeGreaterThan(spec.captions[i - 1].to);
    });
  });
});

it('writes a ZIP whose directory points at each file', () => {
  const zip = buildZip([{ name: 'a.txt', data: new TextEncoder().encode('123456789') }, { name: 'b.txt', data: new Uint8Array() }]);
  const v = new DataView(zip.buffer);
  expect(v.getUint32(14, true)).toBe(0xcbf43926); // the published CRC-32 check value for "123456789"
  const dir = v.getUint32(zip.length - 22 + 16, true);
  expect(v.getUint32(dir, true)).toBe(0x02014b50);
  const second = dir + 46 + 5;
  expect(v.getUint32(v.getUint32(second + 42, true), true)).toBe(0x04034b50);
});
