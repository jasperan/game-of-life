// Title, generation counter, rule and caption, drawn over a finished frame.

const DISPLAY = '"Barlow Semi Condensed", "Arial Narrow", sans-serif';
const BODY = '"Barlow", sans-serif';
const MONO = '"IBM Plex Mono", monospace';

/** Canvas text does not wait for web fonts, so load them before the first frame. */
export const loadFilmFonts = (): Promise<unknown> =>
  Promise.all([`600 40px ${DISPLAY}`, `500 40px ${BODY}`, `500 20px ${MONO}`].map((f) => document.fonts.load(f)));

export interface OverlayText {
  title: string;
  /** left out of loops, where a counter jumping back would give the seam away */
  gen: number | null;
  rule: string;
  caption: { text: string; alpha: number } | null;
}

/** Break into the fewest lines that fit, then even them out so no word is left alone. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const words = text.trim().split(/\s+/);
  const fill = (width: number) => {
    const lines: string[] = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && ctx.measureText(next).width > width) { lines.push(line); line = w; } else line = next;
    }
    lines.push(line);
    return lines;
  };
  const lines = fill(max);
  if (lines.length === 1) return lines;
  let width = max;
  while (width > max * 0.5) {
    const tighter = fill(width * 0.95);
    if (tighter.length > lines.length) break;
    width *= 0.95;
  }
  return fill(width);
}

export function drawOverlay(ctx: CanvasRenderingContext2D, width: number, height: number, t: OverlayText): void {
  // sized from the shorter side, so a vertical film is as readable as a wide one
  const s = Math.min(width, height) / 1080;
  const portrait = height > width;
  const margin = 56 * s;
  // phones cover the top and bottom of a vertical film with their own controls
  const top = portrait ? height * 0.07 : margin;
  const bottom = portrait ? height * 0.15 : height * 0.075;

  ctx.save();
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(226, 244, 232, 0.96)';
  ctx.font = `600 ${40 * s}px ${DISPLAY}`;
  ctx.fillText(t.title, margin, top + 30 * s);
  const small = `500 ${18 * s}px ${MONO}`, dim = 'rgba(160, 196, 172, 0.72)';
  if (t.gen !== null) {
    ctx.textAlign = 'right';
    ctx.font = `500 ${30 * s}px ${MONO}`;
    ctx.fillText(t.gen.toLocaleString('en-US'), width - margin, top + 30 * s);
    ctx.fillStyle = dim;
    ctx.font = small;
    ctx.fillText('generation', width - margin, top + 60 * s);
  }
  ctx.textAlign = 'left';
  ctx.fillStyle = dim;
  ctx.font = small;
  ctx.fillText(t.rule, margin, top + 60 * s);

  if (t.caption && t.caption.alpha > 0) {
    ctx.globalAlpha = t.caption.alpha;
    ctx.textAlign = 'center';
    ctx.font = `500 ${44 * s}px ${BODY}`;
    const lines = wrap(ctx, t.caption.text, Math.min(width - margin * 2, 1240 * s));
    const lead = 56 * s;
    const last = height - bottom;
    // a soft shadow keeps the words legible when cells pass behind them
    ctx.shadowColor = 'rgba(0, 6, 3, 0.95)';
    ctx.shadowBlur = 18 * s;
    ctx.fillStyle = 'rgb(232, 246, 236)';
    for (let pass = 0; pass < 2; pass++) lines.forEach((line, i) => ctx.fillText(line, width / 2, last - (lines.length - 1 - i) * lead));
  }
  ctx.restore();
}
