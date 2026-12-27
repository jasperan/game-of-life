import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { ANNOTATIONS, type Fact } from '../src/core/annotations.ts';
import { Run } from '../src/core/run.ts';
import { parseRLE } from '../src/core/rle.ts';

const dir = new URL('../public/patterns/', import.meta.url);
const library = Object.values(JSON.parse(fs.readFileSync(new URL('index.json', dir), 'utf8'))).flat() as { id: string }[];

/** Run a pattern until its fate is known and read off what it did. */
function measure(id: string, claim: Fact): Fact {
  const p = parseRLE(fs.readFileSync(new URL(`${id}.rle`, dir), 'utf8'));
  const run = new Run(p.cells, p.rule);
  const limit = claim.is === 'settles' ? claim.at + 1000 : 1500;
  while (!run.decided && run.lastGen < limit) run.extendTo(run.lastGen + 30);
  const fate = run.events.find((e) => e.kind !== 'peak');
  switch (fate?.kind) {
    case 'extinct': return { is: 'dies', at: fate.gen };
    case 'spaceship': return { is: 'spaceship', period: fate.period!, dx: fate.dx!, dy: fate.dy! };
    case 'growth': return { is: 'grows', cells: run.popAt(fate.gen + fate.period!) - run.popAt(fate.gen), every: fate.period! };
    case 'settled': return { is: 'settles', at: fate.gen };
    case 'still': case 'oscillator':
      if (fate.gen > 0) return { is: 'settles', at: fate.gen };
      return fate.kind === 'still' ? { is: 'still' } : { is: 'oscillator', period: fate.period! };
    default: throw new Error(`${id}: nothing decided by generation ${run.lastGen}`);
  }
}

describe('encyclopedia', () => {
  it('covers every bundled pattern and nothing else', () => {
    expect(Object.keys(ANNOTATIONS).sort()).toEqual(library.map((p) => p.id).sort());
  });

  const claims = Object.entries(ANNOTATIONS).flatMap(([id, a]) => (a.fact ? [[id, a.fact] as const] : []));
  it.each(claims)('%s does what its card says', (id, fact) => {
    expect(measure(id, fact)).toEqual(fact);
  });
});
