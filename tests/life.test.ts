import { describe, it, expect } from 'vitest';
import {
  parseRule, ruleProblem, ruleToString, step, advance, fromCoords, bounds, makeSoup,
  pack, unpackX, unpackY, translate,
} from '../src/core/life.ts';
import { parseRLE, writeRLE } from '../src/core/rle.ts';
import fs from 'node:fs';

const GLIDER = [[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]] as [number, number][];
const GUN = [
  [24, 0], [22, 1], [24, 1], [12, 2], [13, 2], [20, 2], [21, 2], [34, 2], [35, 2],
  [11, 3], [15, 3], [20, 3], [21, 3], [34, 3], [35, 3],
  [0, 4], [1, 4], [10, 4], [16, 4], [20, 4], [21, 4],
  [0, 5], [1, 5], [10, 5], [14, 5], [16, 5], [17, 5], [22, 5], [24, 5],
  [10, 6], [16, 6], [24, 6], [11, 7], [15, 7], [12, 8], [13, 8],
] as [number, number][];

describe('coordinates', () => {
  it('packs and unpacks negatives and extremes', () => {
    for (const [x, y] of [[0, 0], [-1, -1], [100000, -200000], [-16777216, 16777215], [16777215, -16777216]]) {
      expect(unpackX(pack(x, y))).toBe(x);
      expect(unpackY(pack(x, y))).toBe(y);
    }
  });
});

describe('rules', () => {
  it('parses and formats rule strings', () => {
    expect(ruleToString(parseRule('B3/S23')!)).toBe('B3/S23');
    expect(ruleToString(parseRule('b36/s23')!)).toBe('B36/S23');
    expect(ruleToString(parseRule('23/3')!)).toBe('B3/S23');
    expect(ruleToString(parseRule('S23/B3')!)).toBe('B3/S23');
    expect(parseRule('nonsense')).toBeNull();
  });
  it('seeds rule kills everything', () => {
    const seeds = parseRule('B2/S')!;
    const blinker = fromCoords([[0, 0], [1, 0], [2, 0]]);
    const next = step(blinker, seeds);
    // each adjacent pair of cells gives one birth; the original three die
    expect(next.size).toBe(4);
  });
});

describe('zero-neighbour rules', () => {
  it('keeps an isolated cell alive under S0', () => {
    expect(step(fromCoords([[5, 5]]), parseRule('B3/S023')!).size).toBe(1);
  });
  it('refuses B0, which would light the infinite plane, and nothing else', () => {
    expect(ruleProblem(parseRule('B03/S23')!)).toMatch(/B0/);
    expect(ruleProblem(parseRule('B3/S023')!)).toBeNull();
  });
});

describe('B3/S23', () => {
  it('block is a still life', () => {
    const b = fromCoords([[0, 0], [1, 0], [0, 1], [1, 1]]);
    expect(step(b)).toEqual(b);
  });
  it('blinker oscillates with period 2', () => {
    const b = fromCoords([[0, 0], [1, 0], [2, 0]]);
    const s1 = step(b);
    expect(s1.size).toBe(3);
    expect(step(s1)).toEqual(b);
  });
  it('glider translates (1,1) every 4 generations', () => {
    const g = fromCoords(GLIDER);
    const g4 = advance(g, 4);
    expect(g4).toEqual(translate(g, 1, 1));
  });
  it('gosper gun has period 30 and grows by 5 cells per glider', () => {
    const gun = fromCoords(GUN);
    expect(gun.size).toBe(36);
    const g30 = advance(gun, 30);
    expect(g30.size).toBe(41);
    const g60 = advance(g30, 30);
    expect(g60.size).toBe(46);
  });
  it('R-pentomino stabilises at generation 1103 with 116 cells', () => {
    const r = fromCoords([[1, 0], [2, 0], [0, 1], [1, 1], [1, 2]]);
    const g = advance(r, 1103);
    expect(g.size).toBe(116);
    // the debris field stops changing population while six gliders escape
    expect(step(g).size).toBe(116);
    expect(advance(r, 1104).size).toBe(116);
  });
});

describe('soup', () => {
  it('is deterministic for a seed and differs across seeds', () => {
    const a = makeSoup({ width: 32, height: 32, density: 0.35, seed: 42 });
    const b = makeSoup({ width: 32, height: 32, density: 0.35, seed: 42 });
    const c = makeSoup({ width: 32, height: 32, density: 0.35, seed: 43 });
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(a.size).toBeGreaterThan(250);
    expect(a.size).toBeLessThan(480);
  });
});

describe('RLE', () => {
  const dir = new URL('../public/patterns', import.meta.url).pathname;
  it('parses the bundled LifeWiki patterns and agrees with the files', () => {
    for (const f of ['gosperglidergun.rle', 'glider.rle', 'acorn.rle', 'rpentomino.rle', 'pulsar.rle', 'copperhead.rle']) {
      const p = parseRLE(fs.readFileSync(`${dir}/${f}`, 'utf8'));
      expect(p.cells.size).toBeGreaterThan(0);
      expect(bounds(p.cells)!.w).toBeLessThanOrEqual(p.width);
    }
    const gun = parseRLE(fs.readFileSync(`${dir}/gosperglidergun.rle`, 'utf8'));
    expect(gun.cells.size).toBe(36);
    expect(ruleToString(gun.rule)).toBe('B3/S23');
    const r = parseRLE(fs.readFileSync(`${dir}/rpentomino.rle`, 'utf8'));
    expect(r.cells.size).toBe(5);
  });
  it('round-trips through writeRLE', () => {
    const p = parseRLE(fs.readFileSync(`${dir}/gosperglidergun.rle`, 'utf8'));
    const text = writeRLE(p.cells, { rule: p.rule, name: p.name });
    const q = parseRLE(text);
    expect(q.cells.size).toBe(p.cells.size);
    const b = bounds(p.cells)!;
    expect(bounds(q.cells)!.w).toBe(b.w);
    expect(bounds(q.cells)!.h).toBe(b.h);
  });
  it('parses plaintext .cells', () => {
    const p = parseRLE('!Name: Glider\n.O.\n..O\nOOO');
    expect(p.cells.size).toBe(5);
  });
});
