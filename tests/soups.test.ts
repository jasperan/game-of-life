import { describe, expect, it } from 'vitest';
import { Divergence, tellingCell } from '../src/core/divergence.ts';
import { fromCoords, LIFE, makeSoup, pack, parseRule } from '../src/core/life.ts';
import { parseRLE } from '../src/core/rle.ts';
import { Run } from '../src/core/run.ts';
import { DENSITY, examine, upright } from '../src/soups/examine.ts';

describe('examining a soup', () => {
  it.each([1, 2, 3, 4, 5, 6])('agrees with playing soup %i out on the board', (seed) => {
    const kind = { size: 16, symmetric: false, rule: LIFE };
    const { soup, finds } = examine(seed, kind);
    const run = new Run(makeSoup({ width: 16, height: 16, density: DENSITY, seed }), LIFE);
    run.extendTo(soup.lifespan + 1500);
    const end = run.events.find((e) => e.kind !== 'peak')!;
    expect(soup.lifespan).toBe(end.gen);
    expect(soup.left).toBe(run.popAt(end.gen));
    expect(Math.max(...soup.curve)).toBe(Math.max(...Array.from({ length: end.gen + 1 }, (_, g) => run.popAt(g))));
    // each find really is where and when it says
    for (const f of finds) {
      const cells = new Set(run.cellsAt(f.gen));
      const live = f.shape.split('/').flatMap((row, y) => [...row].flatMap((c, x) => (c === 'o' ? [pack(f.box.minX + x, f.box.minY + y)] : [])));
      expect(live.length, f.label).toBeGreaterThan(0);
      for (const k of live) expect(cells.has(k), f.label).toBe(true);
    }
  });

  it('gives up on a rule that fills the plane', () => {
    expect(examine(1, { size: 16, symmetric: false, rule: parseRule('B2/S0123')! }).soup.fate).toBe('open');
  });
});

describe('the one cell worth changing', () => {
  it.each([['glider', 'bo$2bo$3o!'], ['R-pentomino', 'b2o$2o$bo!'], ['block', '2o$2o!']])('leaves both boards alive and apart for the %s', (_, rle) => {
    const cells = Float64Array.from(parseRLE(`x = 3, y = 3\n${rle}`).cells);
    const d = new Divergence(cells, LIFE, [tellingCell(cells, LIFE)], LIFE);
    d.extendTo(200);
    const { a, b, share } = d.at(200);
    expect(Math.min(a.length, b.length)).toBeGreaterThan(0);
    expect(share).toBeGreaterThanOrEqual(0.5);
  });
  it('copes with a single cell', () => {
    expect(() => tellingCell(Float64Array.from(fromCoords([[0, 0]])), LIFE)).not.toThrow();
  });
});

describe('rules written in files', () => {
  const read = (rule: string) => parseRLE(`x = 3, y = 1, rule = ${rule}\n3o!`);
  it.each([['HighLife', 'B36/S23'], ['Life', 'B3/S23'], ["Conway's Life", 'B3/S23'], ['Day & Night', 'B3678/S34678'], ['23/36', 'B36/S23'], ['b3/s23', 'B3/S23']])('understands %s', (text, same) => {
    expect(read(text)).toMatchObject({ rule: parseRule(same) });
    expect(read(text).unknownRule).toBeUndefined();
  });
  it('reports a rule it cannot run instead of quietly using Life', () => {
    expect(read('B2-a/S12').unknownRule).toBe('B2-a/S12');
    expect(read('LifeHistory').unknownRule).toBe('LifeHistory');
  });
  it('notices a bounded grid', () => {
    expect(read('B36/S23:T100,100')).toMatchObject({ rule: parseRule('B36/S23'), bounded: true });
  });
});

describe('telling objects apart', () => {
  it('knows a shape in all eight positions, and a different one of the same size', () => {
    const turn = (rows: string[]) => [...rows[0]].map((_, x) => rows.map((r) => r[x]).reverse().join(''));
    let eater = ['oo..', 'o.o.', '..o.', '..oo'];
    const same = new Set<string>();
    for (let i = 0; i < 8; i++) {
      eater = turn(eater);
      if (i === 3) eater = eater.map((r) => [...r].reverse().join(''));
      same.add(upright(eater.join('/')));
    }
    expect(same.size).toBe(1);
    expect(same.has(upright('.oo./o..o/.o.o/..o.'))).toBe(false);
  });

  it('draws exactly the cells of the object, not a neighbour that pokes into its box', () => {
    const { finds } = examine(7, { size: 32, symmetric: false, rule: LIFE });
    const sizes: Record<string, number> = { Block: 4, Beehive: 6, Loaf: 7, Boat: 5, Ship: 6, Tub: 4, Blinker: 3, Glider: 5, Pond: 8 };
    const known = finds.filter((f) => sizes[f.label]);
    expect(known.length).toBeGreaterThan(3);
    for (const f of known) expect([...f.shape].filter((c) => c === 'o'), f.label).toHaveLength(sizes[f.label]);
  });
});
