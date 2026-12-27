import { useMemo } from 'react';

/** A pattern as a small drawing. `rows` are 'o' and '.' separated by '/'. */
export function Thumb({ rows }: { rows: string }) {
  const { w, h, d } = useMemo(() => {
    const lines = rows.split('/');
    let path = '';
    lines.forEach((line, y) => { for (const m of line.matchAll(/o+/g)) path += `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`; });
    return { w: lines[0].length, h: lines.length, d: path };
  }, [rows]);
  // small patterns share one cell size, so a glider looks small beside a gun
  const cell = Math.min(3, 28 / w, 20 / h);
  return <svg className="thumb" width="28" height="20" viewBox={`${w / 2 - 14 / cell} ${h / 2 - 10 / cell} ${28 / cell} ${20 / cell}`} aria-hidden="true"><path d={d} /></svg>;
}
