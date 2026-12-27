// The bundled patterns: the index is read once, pattern files when they are opened.

import { extendRun } from './core/extend.ts';
import { bounds, SPAN } from './core/life.ts';
import { parseRLE } from './core/rle.ts';
import { encodeShare, MAX_LINK, type Shared } from './share.ts';
import { makeStamp, type Studio } from './state/studio.ts';

export interface LibraryItem {
  id: string; name: string; author: string; w: number; h: number; pop: number; file: string;
  wiki?: string;
  /** rows of 'o' and '.' separated by '/' */
  thumb: string;
}
export type Library = [category: string, items: LibraryItem[]][];

let index: Promise<Library> | null = null;

export function loadLibrary(): Promise<Library> {
  index ??= fetch(`${import.meta.env.BASE_URL}patterns/index.json`).then(async (r) => {
    if (!r.ok) throw new Error(`Pattern index: ${r.status}`);
    return Object.entries(await r.json() as Record<string, LibraryItem[]>);
  });
  return index;
}

const files = new Map<string, Promise<string>>();
const read = (item: LibraryItem): Promise<string> => {
  let text = files.get(item.id);
  if (!text) {
    text = fetch(`${import.meta.env.BASE_URL}patterns/${item.id}.rle`).then((r) => { if (!r.ok) throw new Error(`${item.name}: ${r.status}`); return r.text(); });
    files.set(item.id, text);
    text.catch(() => files.delete(item.id));
  }
  return text;
};

export async function openPattern(studio: Studio, item: LibraryItem): Promise<void> {
  studio.loadRLE(await read(item), item.name, item.id);
}

export async function stampPattern(studio: Studio, item: LibraryItem): Promise<void> {
  studio.setStamp(makeStamp(item.name, parseRLE(await read(item)).cells));
}

// ---------- links ----------

/** Copy a link to this board, and in the film workspace to this film. */
export async function shareLink(studio: Studio): Promise<void> {
  const { run, gen, name, patternId, mode, film } = studio.getState();
  const cells = new Set(run.cellsAt(run.firstGen));
  const b = bounds(cells);
  if (!b) return;
  const text = cells.size > 200_000 ? null : await encodeShare({
    board: patternId && run.firstGen === 0 ? { pattern: patternId } : { cells, x: b.minX, y: b.minY },
    rule: run.rule, name, firstGen: run.firstGen, gen, film: mode === 'film' ? film : null,
  });
  if (!text || text.length > MAX_LINK) { studio.notify('This board is too big for a link. Save it as a file instead'); return; }
  const url = `${location.origin}${location.pathname}#s=${text}`;
  // the address bar shows it too, for browsers that refuse the clipboard
  history.replaceState(null, '', url);
  const what = mode === 'film' ? 'this film' : gen > run.firstGen ? `generation ${gen.toLocaleString('en-US')}` : 'this board';
  await navigator.clipboard.writeText(url).then(() => studio.notify(`Link copied. It opens ${what}`), () => studio.notify('The link is in the address bar'));
}

export async function openShared(studio: Studio, s: Shared): Promise<void> {
  if ('pattern' in s.board) {
    const id = s.board.pattern;
    const item = (await loadLibrary()).flatMap(([, items]) => items).find((i) => i.id === id);
    if (!item) throw new Error('That link points to a pattern this library does not have');
    await openPattern(studio, item);
    studio.setRule(s.rule);
  } else {
    const shift = s.board.x * SPAN + s.board.y;
    studio.load(Float64Array.from(s.board.cells, (k) => k + shift), s.name, { rule: s.rule, gen: s.firstGen });
  }
  const { run } = studio.getState();
  if (s.gen > run.firstGen) {
    await extendRun(run, s.gen);
    if (studio.getState().run !== run) return;
    studio.seek(s.gen);
    studio.fit();
  }
  if (s.film) { studio.setFilm(s.film); studio.setMode('film'); }
}
