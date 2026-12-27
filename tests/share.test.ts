import { describe, expect, it } from 'vitest';
import { bounds, fromCoords, makeSoup, parseRule } from '../src/core/life.ts';
import { DEFAULT_SPEC } from '../src/film/scene.ts';
import { decodeShare, encodeShare, type Shared } from '../src/share.ts';

const base: Shared = { board: { pattern: 'acorn' }, rule: parseRule('B3/S23')!, name: 'Acorn', firstGen: 0, gen: 0, film: null };
const deflate = async (v: unknown) => {
  const s = new Blob([typeof v === 'string' ? v : JSON.stringify(v)]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return Buffer.from(await new Response(s).arrayBuffer()).toString('base64url');
};
const packed = (s: Shared) => { if (!('cells' in s.board)) throw new Error('no cells'); const { cells, x, y } = s.board; return [...cells].map((k) => k + x * 2 ** 25 + y).sort(); };

describe('links', () => {
  it('bring back a drawn board where it was, with its rule, name and moment', async () => {
    const cells = makeSoup({ width: 48, height: 48, density: 0.36, seed: 9, cx: -300, cy: 77 });
    const b = bounds(cells)!;
    const text = await encodeShare({ ...base, board: { cells, x: b.minX, y: b.minY }, rule: parseRule('B36/S23')!, name: 'Ünïcode & <b>', firstGen: 40, gen: 173 });
    expect(text).toMatch(/^[\w-]+$/);
    expect(text.length).toBeLessThan(1500);
    const back = await decodeShare(text);
    expect(back).toMatchObject({ rule: parseRule('B36/S23'), name: 'Ünïcode & <b>', firstGen: 40, gen: 173, film: null });
    expect(packed(back)).toEqual([...cells].sort());
  });

  it('name a library pattern instead of spelling it out', async () => {
    const text = await encodeShare(base);
    expect(text.length).toBeLessThan(90);
    expect(await decodeShare(text)).toEqual(base);
  });

  it('carry a film exactly', async () => {
    const film = { ...DEFAULT_SPEC, from: 3, to: 900, gps: 33.5, width: 1080, height: 1920, title: 'Mine', framing: 'action' as const, slowStart: true, sound: true,
      keys: [{ gen: 5, cx: 1.25, cy: -8, across: 60 }], captions: [{ id: 'shared-0', from: 3, to: 40, text: 'Five cells' }] };
    expect((await decodeShare(await encodeShare({ ...base, film }))).film).toEqual(film);
  });

  it.each([
    ['cut short', async () => (await encodeShare({ ...base, board: { cells: fromCoords([[0, 0], [1, 0]]), x: 0, y: 0 } })).slice(0, -9), /damaged/],
    ['not a link at all', async () => '%%%', /damaged/],
    ['from a later version', async () => deflate({ v: 2 }), /newer/],
    ['with a rule that cannot run', async () => deflate({ v: 1, p: 'acorn', r: 'B03/S23' }), /rule/],
    ['with nothing on the board', async () => deflate({ v: 1, c: '!', r: 'B3/S23' }), /empty/],
    ['that unpacks to something enormous', async () => deflate(' '.repeat(6_000_000)), /damaged/],
  ])('%s are refused with a reason', async (_, make, why) => {
    await expect(decodeShare(await make())).rejects.toThrow(why);
  });

  it('cannot smuggle in a film that would break the page', async () => {
    const { film, board } = await decodeShare(await deflate({
      v: 1, p: '../../etc/passwd', c: 'o!', r: 'B3/S23',
      film: { to: 1e300, gps: -5, fps: 0, width: 1e9, height: 'x', captions: [{ text: 5 }, null], keys: 'no', hold: null, title: {} },
    }));
    expect('cells' in board).toBe(true);
    expect(film).toMatchObject({ from: 0, to: 200_000, gps: 1, fps: 1, width: 3840, height: 1080, hold: 0.8, title: '', keys: [] });
    expect(film!.captions).toEqual([{ id: 'shared-0', from: 0, to: 200_000, text: '' }]);
  });
});
