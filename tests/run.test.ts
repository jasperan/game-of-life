import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { BitLife } from '../src/core/bitlife.ts';
import { speedLabel } from '../src/core/analysis.ts';
import { MAX_AGE, Run, type RunBatch } from '../src/core/run.ts';
import { advance, fromCoords, LIFE, pack } from '../src/core/life.ts';
import { parseRLE } from '../src/core/rle.ts';

const load = (id: string) => parseRLE(fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8')).cells;
const sorted = (k: Iterable<number>) => [...k].sort((a, b) => a - b);
const BLINKER = fromCoords([[0, 0], [1, 0], [2, 0]]);

describe('Run events', () => {
  it('reports a repeating board once, however long it runs', () => {
    for (const [id, kind] of [['block', 'still'], ['blinker', 'oscillator'], ['glider', 'spaceship'], ['lwss', 'spaceship']]) {
      const run = new Run(load(id), LIFE);
      run.extendTo(200);
      expect(run.events.map((e) => [e.gen, e.kind]), id).toEqual([[0, kind]]);
    }
  });

  it('dates extinction to the first empty generation', () => {
    const run = new Run(load('diehard'), LIFE);
    run.extendTo(200);
    expect(run.events.find((e) => e.kind === 'extinct')?.gen).toBe(130);
    expect(run.popAt(129)).toBeGreaterThan(0);
    expect(run.popAt(130)).toBe(0);
  });

  it('withdraws "settled" when a late collision proves it wrong', () => {
    // a glider that needs about 1,600 generations to reach a block
    const run = new Run(new Set([...load('glider'), ...fromCoords([[400, 400], [401, 400], [400, 401], [401, 401]])]), LIFE);
    run.extendTo(1000);
    expect(run.events.some((e) => e.kind === 'settled')).toBe(true);
    run.extendTo(1800);
    expect(run.events.some((e) => e.kind === 'settled' && e.gen < 1000)).toBe(false);
  });

  it('writes speeds the way Life people do', () => {
    expect(speedLabel(4, 1, 1)).toBe('c/4 diagonal');
    expect(speedLabel(4, -2, 0)).toBe('c/2 orthogonal');
    expect(speedLabel(7, 0, -2)).toBe('2c/7 orthogonal');
    expect(speedLabel(6, 2, 1)).toBe('c/3 oblique');
  });
});

describe('Run history', () => {
  it('reads back any generation exactly, in any order, after thinning', () => {
    const cells = load('rpentomino');
    const run = new Run(cells, LIFE);
    run.extendTo(400);
    // force sparse storage the way a large board would
    (run as unknown as { setStride(n: number): void }).setStride(16);
    for (const g of [0, 399, 17, 18, 19, 250, 16, 400, 33]) {
      expect(sorted(run.cellsAt(g)), `generation ${g}`).toEqual(sorted(advance(cells, g)));
    }
  });

  it('is identical whether stepped live or appended in batches', () => {
    const live = new Run(load('acorn'), LIFE);
    live.extendTo(600);
    const fed = new Run(load('acorn'), LIFE);
    fed.extendTo(37);
    const engine = new BitLife(fed.cellsAt(37), LIFE);
    while (fed.lastGen < 600) {
      const from = fed.lastGen + 1;
      const stats: number[] = [];
      const snaps: RunBatch['snaps'] = [];
      for (let g = from; g < from + 100 && g <= 600; g++) {
        engine.step();
        const s = engine.stats();
        stats.push(s.pop, s.minX, s.minY, s.maxX, s.maxY, s.hash);
        snaps.push({ gen: g, keys: engine.keys() });
      }
      fed.append(from, { stats: Float64Array.from(stats), snaps, tail: engine.keys() });
    }
    live.extendTo(700);
    fed.extendTo(700);
    expect(fed.events).toEqual(live.events);
    for (const g of [38, 137, 600, 700]) {
      expect(sorted(fed.cellsAt(g))).toEqual(sorted(live.cellsAt(g)));
      expect(fed.boundsAt(g)).toEqual(live.boundsAt(g));
    }
  });

  it('ages cells by unbroken survival', () => {
    // the middle of a blinker never dies; its arms are always newborn
    const run = new Run(BLINKER, LIFE);
    run.extendTo(100);
    const age = (gen: number) => {
      const ages = run.agesAt(gen);
      return Object.fromEntries([...run.cellsAt(gen)].map((k, i) => [k, ages[i]]));
    };
    expect(age(9)).toEqual({ [pack(1, 0)]: 9, [pack(1, -1)]: 0, [pack(1, 1)]: 0 });
    expect(age(100)[pack(1, 0)]).toBe(MAX_AGE);
    expect(age(3)[pack(1, 0)]).toBe(3);
  });
});
