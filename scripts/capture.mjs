#!/usr/bin/env node
// Render a film from the command line, frame for frame what the Film workspace exports.
// Needs ffmpeg and a running server (npm run dev, or npm run preview after a build).
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { launch } from './browser.mjs';

const USAGE = `Usage: npm run capture -- [what] [how] --out film.mp4

What   --pattern <id>      a library pattern, for example gosperglidergun
       --rle <file>        any .rle, .cells or .lif file
       --seed <n>          a 48 × 48 random soup
       --rule <B3/S23>     run it under another rule

How    By default the film directs itself. Anything given here is kept as given.
       --from <gen> --to <gen> --gps <generations per second> --fps <30>
       --size <1920x1080>  --title <text>  --caption <text>
       --framing <fit|action>  --no-text  --hold <seconds>
       --sound             births and deaths as notes
       --transparent       only the light of the cells; needs --out film.webm or film.mov
       --crf <16>          x264 quality, lower is better
       --url <http://127.0.0.1:5199/>`;

const text = { type: 'string' };
let o;
try {
  o = parseArgs({
    options: {
      pattern: text, rle: text, seed: text, rule: text, from: text, to: text, gps: text, fps: text, size: text, title: text, caption: text,
      framing: text, hold: text, crf: text, url: text, out: text, 'no-text': { type: 'boolean' }, sound: { type: 'boolean' }, transparent: { type: 'boolean' }, help: { type: 'boolean' },
    },
  }).values;
} catch (e) {
  console.error(`${e.message}\n\n${USAGE}`);
  process.exit(2);
}
const fail = (message) => { console.error(message); process.exit(2); };
if (o.help) { console.log(USAGE); process.exit(0); }
if (!o.pattern && !o.rle && !o.seed) fail(USAGE);

const patch = {};
for (const key of ['from', 'to', 'gps', 'fps', 'hold']) {
  if (o[key] === undefined) continue;
  patch[key] = Number(o[key]);
  if (!(patch[key] >= 0)) fail(`--${key} needs a number, got "${o[key]}"`);
}
if (o.size) {
  const m = o.size.match(/^(\d+)x(\d+)$/);
  if (!m || m[1] % 2 || m[2] % 2) fail('--size needs even numbers, like 1920x1080');
  Object.assign(patch, { width: +m[1], height: +m[2] });
}
if (o.framing && !['fit', 'action'].includes(o.framing)) fail('--framing is fit or action');
if (o.framing) patch.framing = o.framing;
if (o.title !== undefined) patch.title = o.title;
if (o['no-text']) patch.showText = false;
if (o.sound) patch.sound = true;

const out = path.resolve(o.out ?? (o.transparent ? 'game-of-life.webm' : 'game-of-life.mp4'));
const kind = path.extname(out);
if (o.transparent && !['.webm', '.mov'].includes(kind)) fail('--transparent needs --out film.webm or film.mov: MP4 has no transparency');

const bt709 = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709'];
const video = o.transparent
  ? kind === '.mov'
    ? ['-c:v', 'prores_ks', '-profile:v', '4444', '-pix_fmt', 'yuva444p10le', ...bt709]
    : ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-crf', o.crf ?? '18', '-b:v', '0', '-row-mt', '1', ...bt709]
  : ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', o.crf ?? '16', ...bt709, '-movflags', '+faststart'];
const soundtrack = path.join(os.tmpdir(), `game-of-life-${process.pid}.wav`);
const browser = await launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(e.message));
  const url = new URL(o.url ?? 'http://127.0.0.1:5199/');
  // naming a pattern also keeps the page from starting to play on its own
  url.searchParams.set('pattern', o.pattern ?? 'block');
  await page.goto(url.href);
  await page.waitForFunction(() => window.__studio?.state.patternId);
  if (o.pattern && await page.evaluate(() => window.__studio.state.patternId) !== o.pattern) throw new Error(`No library pattern called "${o.pattern}"`);
  if (o.rle) {
    const ok = await page.evaluate(([t, name]) => window.__studio.loadRLE(t, name), [fs.readFileSync(o.rle, 'utf8'), path.parse(o.rle).name]);
    if (!ok) throw new Error(`Could not read ${o.rle}`);
  }
  if (o.seed) await page.evaluate((seed) => window.__studio.soup({ size: 48, seed }), Number(o.seed));
  if (o.rule && !await page.evaluate((r) => window.__studio.setRuleText(r), o.rule)) throw new Error(`Cannot run rule "${o.rule}"`);

  const auto = patch.to === undefined;
  if (patch.from !== undefined || patch.to !== undefined) patch.loop = false;
  const spec = await page.evaluate(async ([p, a, caption]) => {
    if (caption !== undefined) p.captions = caption ? [{ id: 'cli', from: p.from ?? 0, to: Number.MAX_SAFE_INTEGER, text: caption }] : [];
    return window.__film.prepare(p, a);
  }, [patch, auto, o.caption]);

  const data = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (spec.sound) fs.writeFileSync(soundtrack, data(await page.evaluate(() => window.__film.sound())));
  const audio = kind === '.webm' ? ['-c:a', 'libopus', '-b:a', '160k'] : kind === '.mov' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '192k'];
  const ffmpeg = spawn('ffmpeg', [
    '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(spec.fps), '-c:v', 'png', '-i', '-',
    ...(spec.sound ? ['-i', soundtrack, ...audio] : []), ...video, out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = once(ffmpeg, 'close');
  for (let f = 0; f < spec.frames; f++) {
    const png = data(await page.evaluate(([i, clear]) => window.__film.frame(i, clear), [f, !!o.transparent]));
    if (!ffmpeg.stdin.write(png)) await once(ffmpeg.stdin, 'drain');
    if (process.stdout.isTTY) process.stdout.write(`\rframe ${f + 1} of ${spec.frames}`);
  }
  ffmpeg.stdin.end();
  const [code] = await done;
  if (code) throw new Error(`ffmpeg exited with ${code}`);
  console.log(`${process.stdout.isTTY ? '\n' : ''}${out}: generations ${spec.from} to ${spec.to}, ${(spec.frames / spec.fps).toFixed(1)} s`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  fs.rmSync(soundtrack, { force: true });
  await browser.close();
}
