import { LIFE, type CellSet, type Rule, fromCoords, pack, RULE_PRESETS, ruleFromPreset, ruleToString, parseRule, bounds, unpackX, unpackY, translate } from './life.ts';

export interface Pattern {
  cells: CellSet;
  rule: Rule;
  /** the rule as written, when it is one this board cannot run; `rule` is then only a placeholder */
  unknownRule?: string;
  /** the file asks for a finite or wrapped grid, which is ignored */
  bounded?: boolean;
  name?: string;
  author?: string;
  comments: string[];
  /** declared header size, may be larger than the occupied bounds */
  width: number;
  height: number;
}

/** Read a header's rule: B/S notation, a name we know, and Golly's `:T100,100` for a finite grid. */
function headerRule(text: string): Pick<Pattern, 'rule' | 'unknownRule' | 'bounded'> {
  const [written, grid] = text.trim().split(':');
  const plain = written.toLowerCase().replace(/[^a-z0-9/]/g, '').replace(/^conways|gameof/g, '');
  const named = RULE_PRESETS.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, '') === plain);
  const rule = parseRule(written) ?? (named ? ruleFromPreset(named) : null);
  return { rule: rule ?? LIFE, ...(rule ? {} : { unknownRule: written.trim() }), ...(grid ? { bounded: true } : {}) };
}

/**
 * Parse RLE (and plaintext .cells/.lif) pattern text.
 * RLE: comment lines (#N name, #O author, #C comment), header `x = W, y = H, rule = B3/S23`,
 * then runs of `<count><tag>` where tag is b/o/$/!.
 */
export function parseRLE(text: string): Pattern {
  const lines = text.replace(/\r/g, '').split('\n');
  let name: string | undefined;
  let author: string | undefined;
  const comments: string[] = [];
  let rule: Rule = LIFE;
  let header: Partial<Pattern> = {};
  let width = 0;
  let height = 0;
  let bodyStart = -1;

  // Life 1.06: lines of `x y` pairs after a `#P` line.
  if (/^#Life 1\.06/m.test(text)) {
    const cells: [number, number][] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith('#P')) {
        const m = line.match(/^#P\s+(-?\d+)\s+(-?\d+)/);
        if (m) { minX = Math.min(minX, +m[1]); minY = Math.min(minY, +m[2]); }
        continue;
      }
      if (line.startsWith('#N')) { name = line.slice(2).trim() || name; continue; }
      if (line.startsWith('#O')) { author = line.slice(2).trim() || author; continue; }
      if (line.startsWith('#D')) { comments.push(line.slice(2).trim()); continue; }
      if (line.startsWith('#')) continue;
      const m = line.match(/^(-?\d+)\s+(-?\d+)/);
      if (m) { const x = +m[1], y = +m[2]; cells.push([x, y]); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); }
    }
    const ox = Number.isFinite(minX) ? minX : 0, oy = Number.isFinite(minY) ? minY : 0;
    const shifted = cells.map(([x, y]) => [x - ox, y - oy] as [number, number]);
    return {
      cells: fromCoords(shifted), rule, name, author, comments,
      width: Number.isFinite(maxX) ? maxX - ox + 1 : 0,
      height: Number.isFinite(maxY) ? maxY - oy + 1 : 0,
    };
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#N')) { name = line.slice(2).trim() || name; continue; }
    if (line.startsWith('#O')) { author = line.slice(2).trim() || author; continue; }
    if (line.startsWith('#C') || line.startsWith('#c')) { comments.push(line.slice(2).trim()); continue; }
    if (line.startsWith('#') || line.startsWith('!')) continue;
    if (!line) continue;
    // plaintext (.cells) fallback: rows of . and O
    if (/^[.Oo]+$/.test(line)) {
      const cells: [number, number][] = [];
      for (let y = i; y < lines.length; y++) {
        const row = lines[y].trim();
        if (!row) continue;
        if (!/^[.Oo]+$/.test(row)) break;
        for (let x = 0; x < row.length; x++) if (row[x] === 'O' || row[x] === 'o') cells.push([x, y - i]);
        height = Math.max(height, y - i + 1);
        width = Math.max(width, row.length);
      }
      return { cells: fromCoords(cells), rule, name, author, comments, width, height };
    }
    const head = line.match(/^x\s*=\s*(\d+)\s*,\s*y\s*=\s*(\d+)(?:\s*,\s*rule\s*=\s*(.+))?/i);
    if (head) {
      width = Number(head[1]);
      height = Number(head[2]);
      if (head[3]) {
        header = headerRule(head[3]);
        rule = header.rule!;
      }
      bodyStart = i + 1;
      break;
    }
    // No header: treat the rest as body (bare RLE)
    bodyStart = i;
    break;
  }
  if (bodyStart < 0) return { cells: new Set(), rule, name, author, comments, width, height };

  const body = lines.slice(bodyStart).filter((l) => !l.startsWith('#')).join('');
  const cells: [number, number][] = [];
  let x = 0, y = 0, run = 0;
  let maxX = 0, maxY = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch >= '0' && ch <= '9') { run = run * 10 + (ch.charCodeAt(0) - 48); continue; }
    const n = run || 1;
    run = 0;
    if (ch === 'b' || ch === '.') { x += n; }
    else if (ch === 'o' || ch === 'O' || ch === 'A') {
      for (let k = 0; k < n; k++) cells.push([x + k, y]);
      x += n;
      if (x > maxX) maxX = x;
    } else if (ch === '$') {
      y += n;
      x = 0;
      if (y > maxY) maxY = y;
    } else if (ch === '!') {
      break;
    }
    // unknown tag characters are ignored (multi-state RLE letters, whitespace)
  }
  return {
    ...header,
    cells: fromCoords(cells),
    rule,
    name,
    author,
    comments,
    width: width || maxX,
    height: height || maxY + 1,
  };
}

/** Serialise a cell set as RLE, optionally shifted so the bounding box starts at 0,0. */
export function writeRLE(cells: CellSet, opts: { rule?: Rule; name?: string; author?: string; comments?: string[]; origin?: boolean } = {}): string {
  const b = bounds(cells);
  if (!b) return '#N Empty\nx = 0, y = 0, rule = B3/S23\n!';
  const shifted = opts.origin === false ? cells : translate(cells, -b.minX, -b.minY);
  const w = b.w, h = b.h;
  const rows = new Map<number, number[]>();
  for (const k of shifted) {
    const x = unpackX(k), y = unpackY(k);
    let row = rows.get(y);
    if (!row) { row = []; rows.set(y, row); }
    row.push(x);
  }
  const run = (n: number, tag: string) => (n > 1 ? String(n) : '') + tag;
  const parts: string[] = [];
  for (let y = 0; y < h; y++) {
    const row = (rows.get(y) ?? []).sort((a, c) => a - c);
    let cur = 0;
    for (let i = 0; i < row.length;) {
      const x = row[i];
      if (x > cur) parts.push(run(x - cur, 'b'));
      let n = 1;
      while (i + n < row.length && row[i + n] === x + n) n++;
      parts.push(run(n, 'o'));
      cur = x + n;
      i += n;
    }
    if (cur < w) parts.push(run(w - cur, 'b'));
    if (y < h - 1) parts.push('$');
  }
  parts.push('!');
  const out: string[] = [];
  if (opts.name) out.push(`#N ${opts.name}`);
  if (opts.author) out.push(`#O ${opts.author}`);
  for (const c of opts.comments ?? []) out.push(`#C ${c}`);
  out.push(`x = ${w}, y = ${h}, rule = ${ruleToString(opts.rule ?? LIFE)}`);
  // 70-column wrap on run boundaries
  let buf = '';
  for (const seg of parts) {
    if (buf.length + seg.length > 70 && buf) { out.push(buf); buf = ''; }
    buf += seg;
  }
  if (buf) out.push(buf);
  return out.join('\n');
}

export { pack };
