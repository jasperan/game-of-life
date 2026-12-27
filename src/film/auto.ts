// Auto-direct: find out what a pattern does, then choose the span, pace, framing and captions
// that show it. Every sentence is read off the run.

import { census, censusRows, type CensusRow } from '../core/census.ts';
import { extendRun } from '../core/extend.ts';
import type { Run } from '../core/run.ts';
import { FilmScene, type Caption, type FilmSpec } from './scene.ts';

const SEARCH_LIMIT = 25_000;
const n = (v: number) => v.toLocaleString('en-US');
const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (v: number) => WORDS[v] ?? n(v);
const sentence = (s: string) => s[0].toUpperCase() + s.slice(1);
const plural = (count: number, label: string) => {
  const l = label.toLowerCase();
  if (count === 1) return l;
  return l === 'loaf' ? 'loaves' : `${l}s`;
};
const list = (parts: string[]) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`);

const named = (run: Run, gen: number): CensusRow[] =>
  (run.popAt(gen) > 20_000 ? [] : censusRows(census(run.cellsAt(gen), run.rule)).filter((r) => r.named));

/** First generation with a ship clear of everything else and heading away from it. */
export function firstEscape(run: Run, to: number): { gen: number; label: string } | null {
  for (let gen = run.firstGen + 1; gen <= Math.min(to, run.firstGen + 1500); gen += 4) {
    if (run.popAt(gen) > 5000) return null;
    const objects = census(run.cellsAt(gen), run.rule);
    const rest = objects.filter((o) => o.kind !== 'spaceship');
    if (!rest.length) continue;
    const x0 = Math.min(...rest.map((o) => o.bbox.minX)), x1 = Math.max(...rest.map((o) => o.bbox.maxX));
    const y0 = Math.min(...rest.map((o) => o.bbox.minY)), y1 = Math.max(...rest.map((o) => o.bbox.maxY));
    const away = objects.find((o) => o.kind === 'spaceship' && o.named
      && ((o.dx! > 0 && o.bbox.minX > x1 + 2) || (o.dx! < 0 && o.bbox.maxX < x0 - 2) || (o.dy! > 0 && o.bbox.minY > y1 + 2) || (o.dy! < 0 && o.bbox.maxY < y0 - 2)));
    if (away) return { gen, label: away.label.toLowerCase() };
  }
  return null;
}

/** What a gun or puffer adds each period, by comparing the board one period apart. */
function growthLine(run: Run, gen: number, period: number, gain: number): string {
  const every = `every ${n(period)} generations`;
  const then = new Map(named(run, gen).map((r) => [r.label, r.count]));
  const more = named(run, gen + period).map((r) => ({ label: r.label, count: r.count - (then.get(r.label) ?? 0) })).filter((r) => r.count > 0);
  if (more.length === 1) return `${sentence(word(more[0].count))} more ${plural(more[0].count, more[0].label)} ${every}`;
  return `${n(gain)} more cells ${every}`;
}

/** "One cell along the diagonal every 4 generations" */
function travel(dx: number, dy: number, period: number): string {
  const ax = Math.abs(dx), ay = Math.abs(dy), d = Math.max(ax, ay);
  return `${sentence(word(d))} ${d === 1 ? 'cell' : 'cells'} ${ax === ay ? 'along the diagonal' : 'forward'} every ${n(period)} generations`;
}

/** Seconds needed to notice and read a line. */
const reading = (text: string) => 1.3 + 0.32 * text.split(/\s+/).length;
const GAP = 0.4;

/**
 * Lay captions out in time: each long enough to read, none overlapping, and none so late that the
 * picture has moved on. The last line always gets its place.
 */
export function placeCaptions(lines: { gen: number; text: string }[], spec: FilmSpec, run: Run): Caption[] {
  const scene = new FilmScene(run, spec);
  const out: { start: number; end: number; text: string }[] = [];
  lines.forEach(({ gen, text }, i) => {
    const final = i === lines.length - 1;
    const due = gen <= spec.from ? 0 : scene.timeOf(gen);
    const need = reading(text);
    const free = out.length ? out[out.length - 1].end + GAP : 0;
    if (final) {
      const start = Math.max(0, Math.min(due, scene.duration - need));
      while (out.length && out[out.length - 1].end + GAP > start) out.pop();
      out.push({ start, end: scene.duration, text });
    } else if (free - due < 1) {
      const start = Math.max(due, free);
      out.push({ start, end: start + need, text });
    }
  });
  return out.map((c, i) => ({
    id: `auto-${i}`, text: c.text,
    from: Math.round(scene.genAt(c.start)),
    to: c.end >= scene.duration ? spec.to : Math.round(scene.genAt(c.end)),
  }));
}

export async function autoDirect(run: Run, spec: FilmSpec, signal?: AbortSignal, onProgress?: (gen: number) => void): Promise<FilmSpec> {
  await extendRun(run, run.firstGen + SEARCH_LIMIT, {
    signal,
    onBatch: (r) => { onProgress?.(r.lastGen); return r.decided || r.popAt(r.lastGen) > 60_000; },
  });
  // a steady population is only a reading, so give a late collision the chance to disprove it
  while (run.decided && !run.ended && run.lastGen < run.firstGen + SEARCH_LIMIT) {
    const seen = run.events.find((e) => e.kind === 'settled' || e.kind === 'growth')!;
    if (run.lastGen >= seen.gen + 1000) break;
    await extendRun(run, seen.gen + 1000, { signal, onBatch: (r) => { onProgress?.(r.lastGen); } });
    if (!run.decided) await extendRun(run, run.firstGen + SEARCH_LIMIT, { signal, onBatch: (r) => { onProgress?.(r.lastGen); return r.decided; } });
  }
  const { firstGen: from } = run;
  const fate = run.events.find((e) => e.kind !== 'peak');
  const base: FilmSpec = { ...spec, from, keys: [], loop: false, showText: true, hold: 1 };

  // already repeating: a seamless loop a few seconds long
  if (fate && fate.gen === from && fate.period && fate.kind !== 'growth' && fate.kind !== 'settled') {
    const period = fate.period;
    const gps = Math.max(4, Math.min(12, period / 1.5));
    const cycles = Math.max(1, Math.ceil((6 * gps) / period));
    const to = from + (fate.kind === 'still' ? 24 : period * cycles);
    await extendRun(run, to, { signal });
    const text = fate.kind === 'still' ? 'Every cell has the neighbours it needs, so nothing changes'
      : fate.kind === 'oscillator' ? `Back where it started every ${n(period)} generations`
        : travel(fate.dx!, fate.dy!, period);
    return { ...base, to, gps, framing: 'fit', loop: true, captions: [{ id: 'auto-0', from, to, text }] };
  }

  const opening = { gen: from, text: `${sentence(word(run.popAt(from)))} cells` };

  if (fate?.kind === 'growth') {
    const period = fate.period!;
    const to = Math.max(fate.gen + period * Math.max(6, Math.ceil(240 / period)), from + 240);
    await extendRun(run, to + period, { signal });
    const gps = Math.max(12, Math.min(90, (to - from) / 22));
    const gain = run.popAt(to) - run.popAt(to - period);
    const lines = [opening, { gen: Math.max(fate.gen, from + Math.round((to - from) * 0.35)), text: growthLine(run, to - period, period, gain) }];
    const film: FilmSpec = { ...base, to, gps, framing: 'fit', slowStart: true, captions: [] };
    return { ...film, captions: placeCaptions(lines, film, run) };
  }

  // everything else is a story with a beginning and, usually, an end
  const end = fate ? fate.gen : Math.min(run.lastGen, from + 1200);
  // aim for half a minute; the very longest stories run faster rather than run on
  const gps = Math.max(12, Math.min(150, (end - from) / 24), (end - from) / 45);
  const to = end + Math.ceil(gps * 3.5);
  await extendRun(run, to, { signal });
  const lines = [opening];
  const escape = firstEscape(run, end);
  if (escape) lines.push({ gen: escape.gen, text: `The first ${escape.label} escapes` });
  const peak = run.events.find((e) => e.kind === 'peak' && e.gen < end);
  if (peak) lines.push({ gen: peak.gen, text: `${n(run.popAt(peak.gen))} cells at its largest` });
  if (fate?.kind === 'extinct') {
    lines.push({ gen: end, text: `Generation ${n(end)}: nothing left` });
  } else if (fate) {
    const top = named(run, to).sort((a, b) => b.count - a.count).slice(0, 4).map((r) => `${word(r.count)} ${plural(r.count, r.label)}`);
    lines.push({ gen: end, text: `Settled after ${n(end)} generations${top.length ? `: ${list(top)}` : ''}` });
  } else {
    lines.push({ gen: to, text: `${n(run.popAt(to))} cells after ${n(to - from)} generations, and still changing` });
  }
  const film: FilmSpec = { ...base, to, gps, framing: 'action', slowStart: true, captions: [] };
  return { ...film, captions: placeCaptions(lines.sort((a, b) => a.gen - b.gen), film, run) };
}
