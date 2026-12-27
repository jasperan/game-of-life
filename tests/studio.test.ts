import { beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import { makeStamp, Studio } from '../src/state/studio.ts';
import { bodyBounds, fromCoords, parseRule, ruleToString, unpackX, unpackY } from '../src/core/life.ts';

const rle = (id: string) => fs.readFileSync(new URL(`../public/patterns/${id}.rle`, import.meta.url), 'utf8');
const at = (s: Studio) => [...s.state.cells].map((k) => [unpackX(k), unpackY(k)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const BLINKER: [number, number][] = [[0, 0], [1, 0], [2, 0]];

let frame: FrameRequestCallback | null = null;
beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frame = fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', () => { frame = null; });
});

describe('time', () => {
  it('plays on from a rewound position instead of jumping to the end', () => {
    const s = new Studio();
    s.loadRLE(rle('diehard'));
    s.stepBy(140);
    s.seek(126);
    s.setSpeed(10);
    s.play();
    const t = performance.now();
    const seen: number[] = [];
    for (let i = 1; i <= 8 && frame; i++) { frame(t + i * 101); seen.push(s.state.gen); }
    expect(seen).toEqual([127, 128, 129, 130]);
    expect(s.state.playing, 'stops once nothing is alive').toBe(false);
    expect(s.state.events.find((e) => e.kind === 'extinct')?.gen).toBe(130);
  });

  it('steps back and across the end of the recording', () => {
    const s = new Studio();
    s.loadRLE(rle('glider'));
    s.stepBy(4);
    const four = at(s);
    s.stepBy(-3);
    s.stepBy(7);
    expect(s.state.gen).toBe(8);
    s.seek(4);
    expect(at(s)).toEqual(four);
    s.stepBy(-100);
    expect(s.state.gen).toBe(0);
  });
});

describe('editing', () => {
  it('starts a new run on edit, and undo brings back the board, generation and rule', () => {
    const s = new Studio();
    s.paint(BLINKER, true, true);
    s.stepBy(3);
    const before = at(s);
    s.paint([[9, 9]], true, true);
    expect([s.state.gen, s.state.cells.length, s.state.events.length]).toEqual([0, 4, 0]);
    s.setRule(parseRule('B36/S23')!);
    s.undo();
    s.undo();
    expect([s.state.gen, ruleToString(s.state.run.rule), at(s)]).toEqual([3, 'B3/S23', before]);
    s.redo();
    expect(s.state.cells.length).toBe(4);
  });

  it('makes a whole stroke one undo step, and can take back a stroke that became a pinch', () => {
    const s = new Studio();
    s.paint([[0, 0]], true, true);
    s.paint([[1, 0], [2, 0]], true, false);
    s.paint([[5, 5]], true, true);
    s.cancelStroke();
    expect(at(s)).toEqual(BLINKER);
    s.undo();
    expect(s.state.cells.length).toBe(0);
  });

  it('turns and places a stamp under the pointer', () => {
    const s = new Studio();
    s.setStamp(makeStamp('Line', fromCoords(BLINKER)));
    s.turnStamp('rotate');
    s.placeStamp(10, 10);
    expect(at(s)).toEqual([[10, 9], [10, 10], [10, 11]]);
  });

  it('refuses B0 rules and leaves the board alone', () => {
    const s = new Studio();
    s.paint(BLINKER, true, true);
    s.setRule(parseRule('B03/S23')!);
    expect(ruleToString(s.state.run.rule)).toBe('B3/S23');
    expect(s.state.notice?.text).toMatch(/B0/);
    expect(s.loadRLE('x = 3, y = 1, rule = B03/S23\n3o!')).toBe(false);
  });
});

describe('view', () => {
  it('keeps the point under the pointer fixed while zooming', () => {
    const s = new Studio();
    const before = s.worldAt(900, 150);
    s.zoomAt(900, 150, 3.7);
    const after = s.worldAt(900, 150);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });

  it('counts rows downward, like the files it reads', () => {
    const s = new Studio();
    s.loadRLE('x = 1, y = 5\no3$o!');
    const [top, bottom] = [s.state.bbox!.minY, s.state.bbox!.maxY];
    expect(s.worldAt(0, 0)[1]).toBeLessThan(top);
    expect(s.worldAt(0, s.viewport.h)[1]).toBeGreaterThan(bottom);
  });

  it('fits the largest bundled pattern on screen', () => {
    const s = new Studio();
    s.load(fromCoords([[0, 0], [12_698, 12_651]]), 'corners');
    const [x0, y0] = s.worldAt(0, 0), [x1, y1] = s.worldAt(s.viewport.w, s.viewport.h);
    const b = s.state.bbox!;
    expect([x0 < b.minX, y0 < b.minY, x1 > b.maxX, y1 > b.maxY]).toEqual([true, true, true, true]);
  });

  it('frames the ash and leaves out ships long gone, until asked again', () => {
    const s = new Studio();
    s.loadRLE(rle('acorn'));
    s.stepBy(8000);
    s.fit();
    const near = s.state.view.scale;
    s.fit();
    expect(near).toBeGreaterThan(s.state.view.scale * 4);
    const b = s.state.bbox!, [x0, y0] = s.worldAt(0, 0);
    expect([x0 < b.minX, y0 < b.minY]).toEqual([true, true]);
  });

  it('follows a growing pattern while playing, but not once the view was moved by hand', () => {
    const grow = (hands: boolean) => {
      const s = new Studio();
      s.loadRLE(rle('rpentomino'));
      if (hands) s.zoomAt(10, 10, 1);
      s.setSpeed(200);
      s.play();
      const t = performance.now();
      for (let i = 1; i <= 60; i++) frame!(t + i * 60);
      s.pause();
      return s;
    };
    const s = grow(false), b = bodyBounds(s.state.cells)!, [x0, y0] = s.worldAt(0, 0), [x1, y1] = s.worldAt(s.viewport.w, s.viewport.h);
    expect(s.state.gen).toBeGreaterThan(300);
    expect([x0 < b.minX, y0 < b.minY, x1 > b.maxX, y1 > b.maxY]).toEqual([true, true, true, true]);
    expect(s.state.view.scale).toBeLessThan(28);
    expect(grow(true).state.view.scale).toBe(28);
  });
});
