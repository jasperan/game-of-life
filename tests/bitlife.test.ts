import { describe, expect, it } from 'vitest';
import { BitLife } from '../src/core/bitlife.ts';
import { bounds, fromCoords, makeSoup, parseRule, ruleFromPreset, ruleToString, RULE_PRESETS, step, translate, LIFE } from '../src/core/life.ts';

const GLIDER = fromCoords([[1, 0], [2, 1], [0, 2], [1, 2], [2, 2]]);
const sorted = (cells: Iterable<number>) => [...cells].sort((a, b) => a - b);

describe('BitLife', () => {
  // S0 is included on purpose: an isolated survivor has no neighbours to announce it
  const rules = [...RULE_PRESETS.map(ruleFromPreset), parseRule('B3/S023')!, parseRule('B1357/S02468')!];
  it.each(rules.map((r) => [ruleToString(r), r] as const))('matches the reference engine under %s', (_name, rule) => {
    for (const seed of [1, 2, 3]) {
      // centred on the origin so the soup straddles four tiles and negative coordinates
      let ref = makeSoup({ width: 40, height: 40, density: 0.35, seed });
      const fast = new BitLife(ref, rule);
      for (let g = 1; g <= 40; g++) {
        ref = step(ref, rule);
        fast.step();
        expect(sorted(fast.keys()), `seed ${seed} generation ${g}`).toEqual(sorted(ref));
      }
    }
  });

  it('stays exact over a long chaotic run with settled regions being skipped', () => {
    let ref = makeSoup({ width: 32, height: 32, density: 0.4, seed: 11 });
    const fast = new BitLife(ref, LIFE);
    for (let g = 1; g <= 1200; g++) { ref = step(ref); fast.step(); }
    expect(sorted(fast.keys())).toEqual(sorted(ref));
  });

  it('reports the same population and bounds as a full scan, across tile edges', () => {
    let ref = translate(GLIDER, -34, 29);
    const fast = new BitLife(ref, LIFE);
    for (let g = 0; g < 300; g++) {
      const b = bounds(ref)!;
      expect(fast.stats()).toMatchObject({ pop: ref.size, minX: b.minX, minY: b.minY, maxX: b.maxX, maxY: b.maxY });
      ref = step(ref);
      fast.step();
    }
  });

  it('hashes a shape the same wherever it sits, and different phases differently', () => {
    const at = (dx: number, dy: number, gens = 0) => {
      const e = new BitLife(translate(GLIDER, dx, dy), LIFE);
      for (let i = 0; i < gens; i++) e.step();
      return e.stats().hash;
    };
    expect(at(-1000, 77)).toBe(at(0, 0));
    expect(at(0, 0, 4)).toBe(at(0, 0));
    expect(new Set([at(0, 0), at(0, 0, 1), at(0, 0, 2), at(0, 0, 3)]).size).toBe(4);
  });
});
