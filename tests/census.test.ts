import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { census, censusRows, nameObject } from '../src/core/census.ts';
import { BitLife } from '../src/core/bitlife.ts';
import { Run } from '../src/core/run.ts';
import { fromCoords, LIFE, parseRule, translate, unpackX, unpackY } from '../src/core/life.ts';
import { parseRLE } from '../src/core/rle.ts';

const load = (id: string) => parseRLE(fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8')).cells;
const labels = (cells: Iterable<number>) => census(cells).map((o) => o.label);

describe('census', () => {
  // the previous version knew one phase of the glider and drew the ship with seven cells
  it.each([
    ['block', 'Block', 1], ['beehive', 'Beehive', 1], ['loaf', 'Loaf', 1], ['boat', 'Boat', 1], ['tub', 'Tub', 1], ['ship', 'Ship', 1],
    ['pond', 'Pond', 1], ['barge', 'Barge', 1], ['longboat', 'Long boat', 1], ['snake', 'Snake', 1], ['aircraftcarrier', 'Aircraft carrier', 1],
    ['eater1', 'Eater', 1], ['blinker', 'Blinker', 2], ['toad', 'Toad', 2], ['beacon', 'Beacon', 2], ['clock', 'Clock', 2], ['pulsar', 'Pulsar', 3],
    ['figureeight', 'Figure eight', 8], ['pentadecathlon', 'Pentadecathlon', 15], ['glider', 'Glider', 4],
    ['lwss', 'Lightweight spaceship', 4], ['mwss', 'Middleweight spaceship', 4], ['hwss', 'Heavyweight spaceship', 4],
  ])('names %s in every phase and orientation', (id, name, period) => {
    for (const turn of [(x: number, y: number) => [x, y], (x: number, y: number) => [-y, x], (x: number, y: number) => [-x, y]] as const) {
      const engine = new BitLife(fromCoords([...load(id)].map((k) => turn(unpackX(k), unpackY(k)) as [number, number])), LIFE);
      for (let g = 0; g < period; g++) {
        expect(labels(engine.keys()), `generation ${g}`).toEqual([name]);
        engine.step();
      }
    }
  });

  it('measures speed and heading', () => {
    expect(census(load('glider'))[0]).toMatchObject({ kind: 'spaceship', period: 4, dx: 1, dy: 1, detail: 'c/4 diagonal' });
    expect(census(load('lwss'))[0]).toMatchObject({ dx: -2, dy: 0, detail: 'c/2 orthogonal' });
  });

  it('separates still lifes that stand close but do not interact', () => {
    expect(labels(new Set([...load('block'), ...translate(load('block'), 3, 0)]))).toEqual(['Block', 'Block']);
  });

  it('keeps together islands that need each other', () => {
    expect(labels(load('aircraftcarrier'))).toEqual(['Aircraft carrier']);
  });

  it('reports a churning region instead of inventing a name', () => {
    expect(census(load('rpentomino'))).toMatchObject([{ kind: 'active', named: false }]);
  });

  it('uses Life names only under Life', () => {
    expect(census(load('block'), parseRule('B36/S23')!)).toMatchObject([{ label: 'Still life', named: false }]);
  });

  it('counts the ash of the R-pentomino as published', () => {
    const run = new Run(load('rpentomino'), LIFE);
    run.extendTo(1200);
    const rows = Object.fromEntries(censusRows(census(run.cellsAt(1200))).map((r) => [r.label, r.count]));
    expect(rows).toEqual({ Glider: 6, Blinker: 4, Block: 8, Beehive: 4, Boat: 1, Loaf: 1, Ship: 1 });
  });

  it('learns the name of a loaded pattern', () => {
    nameObject('Copperhead', load('copperhead'));
    const e = new BitLife(load('copperhead'), LIFE);
    for (let i = 0; i < 7; i++) e.step();
    expect(labels(e.keys())).toEqual(['Copperhead']);
  });

  it('sees a pulsar and the blinker beside it as two objects, not as one of period 6', () => {
    const pulsar = parseRLE('x = 13, y = 13\n2b3o3b3o2b2$o4bobo4bo$o4bobo4bo$o4bobo4bo$2b3o3b3o2b2$2b3o3b3o2b$o4bobo4bo$o4bobo4bo$o4bobo4bo2$2b3o3b3o!').cells;
    for (const at of [14, 15, 16]) {
      const both = new Set([...pulsar, ...fromCoords([[at, 5], [at, 6], [at, 7]])]);
      const seen = census(both).map((o) => o.label).sort();
      // too close and they do disturb each other; then they must not be named as if they did not
      expect([['Blinker', 'Pulsar'], ['Still changing']], `blinker at ${at}`).toContainEqual(seen);
      if (at === 16) expect(seen).toEqual(['Blinker', 'Pulsar']);
    }
  });
});
