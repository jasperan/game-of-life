#!/usr/bin/env node
// Rebuild public/patterns/index.json from the .rle files: size, population, credits, wiki link and
// a small thumbnail, so the page never has to download a pattern just to draw its icon.
// Categories, order and display names are kept from the existing index.
import fs from 'node:fs';
import { parseRLE } from '../src/core/rle.ts';
import { bounds, unpackX, unpackY } from '../src/core/life.ts';

const dir = new URL('../public/patterns/', import.meta.url);
const file = new URL('index.json', dir);
const COLS = 28, ROWS = 20;

/** Rows of 'o' and '.', at most COLS × ROWS. Large patterns are binned, brightest bins kept. */
function thumb(cells, b) {
  const scale = Math.max(1, b.w / COLS, b.h / ROWS);
  const w = Math.ceil(b.w / scale), h = Math.ceil(b.h / scale);
  const bins = new Float64Array(w * h);
  for (const k of cells) bins[Math.floor((unpackY(k) - b.minY) / scale) * w + Math.floor((unpackX(k) - b.minX) / scale)]++;
  const floor = scale > 3 ? Math.max(...bins) * 0.08 : 0;
  return Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => (bins[y * w + x] > floor ? 'o' : '.')).join('')).join('/');
}

const index = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const items of Object.values(index)) {
  for (const item of items) {
    const p = parseRLE(fs.readFileSync(new URL(`${item.id}.rle`, dir), 'utf8'));
    const b = bounds(p.cells);
    const wiki = p.comments.join(' ').match(/conwaylife\.com\/wiki\/(?:index\.php\?title=)?([^\s]+)/)?.[1];
    delete item.comment;
    Object.assign(item, {
      author: (p.author ?? '').replace(/, \d{4}$/, ''),
      w: b.w, h: b.h, pop: p.cells.size, file: `/patterns/${item.id}.rle`,
      wiki: wiki ? `https://conwaylife.com/wiki/${wiki}` : undefined,
      thumb: thumb(p.cells, b),
    });
  }
}
fs.writeFileSync(file, `${JSON.stringify(index, null, 1)}\n`);
console.log(`${Object.values(index).flat().length} patterns, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
