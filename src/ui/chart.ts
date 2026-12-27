import type { Run } from '../core/run.ts';

export interface Curve { line: string; area: string }

/** Population over [from, to] as SVG paths, one point per pixel column so long runs stay cheap. */
export function populationCurve(run: Run, from: number, to: number, x0: number, x1: number, top: number, base: number): Curve {
  const last = Math.min(to, run.lastGen);
  const cols = Math.max(1, Math.floor(x1 - x0));
  const per = Math.max(1, (to - from) / cols);
  let max = 1;
  const pts: [number, number, number][] = [];
  for (let g = from; g <= last; g += per) {
    let hi = 0, lo = Infinity;
    for (let i = Math.floor(g); i < Math.max(g + per, Math.floor(g) + 1) && i <= last; i++) {
      const p = run.popAt(i);
      if (p > hi) hi = p;
      if (p < lo) lo = p;
    }
    if (hi > max) max = hi;
    pts.push([x0 + ((g - from) / Math.max(1, to - from)) * (x1 - x0), hi, lo]);
  }
  const y = (p: number) => (base - (p / max) * (base - top)).toFixed(1);
  if (pts.length < 2) return { line: '', area: '' };
  const line = pts.map(([x, hi, lo], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y(hi)}${per > 1 && lo !== hi ? `L${x.toFixed(1)} ${y(lo)}` : ''}`).join('');
  const crest = pts.map(([x, hi]) => `L${x.toFixed(1)} ${y(hi)}`).join('');
  return { line, area: `M${pts[0][0].toFixed(1)} ${base}${crest}L${pts[pts.length - 1][0].toFixed(1)} ${base}Z` };
}

/** Round generation numbers to label, about one every `room` pixels. */
export function ticks(from: number, to: number, width: number, room = 90): number[] {
  const rough = (to - from) / Math.max(1, width / room);
  const mag = 10 ** Math.floor(Math.log10(Math.max(1, rough)));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? mag * 10);
  const out: number[] = [];
  for (let g = Math.ceil(from / step) * step; g <= to; g += step) out.push(g);
  return out;
}
