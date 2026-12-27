import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { BitLife } from '../src/core/bitlife.ts';
import { HashLife } from '../src/core/hashlife.ts';
import { leapsFor } from '../src/core/jump.ts';
import { LIFE, makeSoup, parseRule } from '../src/core/life.ts';
import { parseRLE } from '../src/core/rle.ts';

const load = (id: string) => parseRLE(fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8')).cells;
const sorted = (keys: Iterable<number>) => [...keys].sort((a, b) => a - b);
const jump = (life: HashLife, gens: number) => { for (const e of leapsFor(gens)) life.advance(e); };

describe('HashLife agrees with BitLife cell for cell', () => {
  it.each(['B3/S23', 'B36/S23', 'B2/S', 'B3678/S34678', 'B3/S12345', 'B1/S012345678', 'B3/S'])('under %s', (text) => {
    const rule = parseRule(text)!;
    for (const [seed, gens] of [[1, 1], [2, 2], [3, 7], [4, 31], [5, 77]]) {
      const cells = makeSoup({ width: 21, height: 17, density: 0.4, seed, cx: seed * 13 - 40, cy: -seed * 7 });
      const near = new BitLife(cells, rule), far = new HashLife(cells, rule);
      for (let g = 0; g < gens; g++) near.step();
      jump(far, gens);
      expect(sorted(far.keys()!), `seed ${seed}, ${gens} generations`).toEqual(sorted(near.keys()));
      expect(far.population).toBe(near.keys().length);
    }
  });

  it('through the whole life of the acorn', () => {
    const near = new BitLife(load('acorn'), LIFE), far = new HashLife(load('acorn'), LIFE);
    for (let g = 0; g < 5300; g++) near.step();
    jump(far, 5300);
    expect(sorted(far.keys()!)).toEqual(sorted(near.keys()));
  });

  it('when memory runs out on the way and steps have to be split', () => {
    const cells = makeSoup({ width: 110, height: 110, density: 0.4, seed: 3 });
    const near = new BitLife(cells, LIFE), far = new HashLife(cells, LIFE, 1 << 17);
    for (let g = 0; g < 1024; g++) near.step();
    far.advance(10);
    expect(far.made).toBeGreaterThan(1 << 17);
    expect(sorted(far.keys()!)).toEqual(sorted(near.keys()));
  });
});

describe('the far future', () => {
  it('knows the gun a billion generations on', () => {
    const gun = new HashLife(load('gosperglidergun'), LIFE);
    const start = gun.population;
    jump(gun, 3_000_000_000);
    // five more cells every 30 generations, exactly
    expect(gun.population).toBe(start + 500_000_000);
  });

  it('says so when cells have left the board', () => {
    const ship = new HashLife(load('lwss'), LIFE);
    jump(ship, 1_000_000);
    expect(ship.keys()).toHaveLength(ship.population);
    jump(ship, 100_000_000);
    expect(ship.keys()).toBeNull();
  });

  it('handles an empty board and one that dies', () => {
    const none = new HashLife([], LIFE);
    jump(none, 1000);
    expect(none.keys()).toHaveLength(0);
    const dies = new HashLife(load('diehard'), LIFE);
    jump(dies, 129);
    expect(dies.population).toBeGreaterThan(0);
    jump(dies, 1);
    expect(dies.population).toBe(0);
  });
});
