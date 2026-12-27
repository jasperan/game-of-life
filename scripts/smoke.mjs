#!/usr/bin/env node
// Drives the real page and checks what it shows and does, not merely that elements exist.
// Usage: npm run smoke [-- url]   against npm run dev or npm run preview
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { launch } from './browser.mjs';

const base = process.argv[2] ?? 'http://127.0.0.1:5199/';
const browser = await launch();
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

async function open(query = '', options = { viewport: { width: 1600, height: 1000 } }) {
  const page = await browser.newPage(options);
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') check(false, `console error: ${m.text()}`); });
  await page.goto(base + query);
  await page.waitForFunction(() => window.__studio?.state.patternId);
  await settle(page);
  return page;
}
const settle = (page) => page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))); }));
const state = (page) => page.evaluate(() => {
  const s = window.__studio.state;
  return { gen: s.gen, last: s.lastGen, pop: s.cells.length, playing: s.playing, mode: s.mode, view: s.view, events: s.events, name: s.name };
});
/** Mean colour of a small patch of the page, read from a screenshot. */
async function colour(page, x, y, size = 4) {
  const png = await page.screenshot({ clip: { x: x - size / 2, y: y - size / 2, width: size, height: size } });
  return page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
    c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, bmp.width, bmp.height).data;
    const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
    return sum.map((v) => (v * 4) / d.length);
  }, png.toString('base64'));
}
/** Page position of the centre of a board cell. */
const cellAt = (page, x, y) => page.evaluate(([cx, cy]) => {
  const { view } = window.__studio.state;
  const r = document.querySelector('.field canvas').getBoundingClientRect();
  return [r.x + r.width / 2 + (cx + 0.5 - view.cx) * view.scale, r.y + r.height / 2 + (cy + 0.5 - view.cy) * view.scale];
}, [x, y]);

// ---------- the board shows what the file says ----------
let page = await open('?pattern=glider');
{
  // .o. / ..o / ooo centred on the origin: its top row holds one cell, its bottom row three
  const lit = async (x, y) => (await colour(page, ...await cellAt(page, x, y)))[0] > 150;
  const rows = [];
  for (let y = -1; y <= 1; y++) rows.push((await Promise.all([[-1], [0], [1]].map(async ([x]) => x))).map((x) => [x, y]));
  let picture = '';
  for (const row of rows) { for (const [x, y] of row) picture += await lit(x, y) ? 'o' : '.'; picture += '/'; }
  check(picture === '.o./..o/ooo/', `glider is drawn the right way up (${picture})`);

  const [hx, hy] = await cellAt(page, 5, -4);
  await page.mouse.move(hx, hy);
  await settle(page);
  const edge = await page.evaluate(() => window.__studio.state.view.scale / 2);
  const [r, g] = await colour(page, hx, hy - edge, 2);
  check(g - r > 25, 'the outline follows the pointer');

  const at = await cellAt(page, 5, -4);
  await page.mouse.click(...at);
  await settle(page);
  check((await colour(page, ...at))[0] > 150 && (await state(page)).pop === 6, 'a click draws the cell under it');
  await page.keyboard.press('Control+z');
  check((await state(page)).pop === 5, 'undo removes it');

  // beside the left cell of the bottom row: only the glow reaches there
  const [gx, gy] = await cellAt(page, -1, 1);
  const beside = [gx - edge * 1.6, gy];
  const [nr, ng] = await colour(page, ...beside);
  await page.keyboard.press('n');
  await settle(page);
  const [pr, pg] = await colour(page, ...beside);
  check(ng - nr > 25 && Math.abs(pg - pr) < 8, `cells glow green until N turns neon off (${Math.round(ng - nr)}, then ${Math.round(pg - pr)})`);
  await page.keyboard.press('n');

  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('a');
  await settle(page);
  const colours = await page.evaluate(() => {
    const s = window.__studio.state;
    return [...s.run.agesAt(s.gen)].map((age, i) => ({ age, x: Math.floor(s.cells[i] / 2 ** 25) - 2 ** 24, y: (s.cells[i] % 2 ** 25) - 2 ** 24 }));
  });
  colours.sort((a, z) => a.age - z.age);
  const young = await colour(page, ...await cellAt(page, colours[0].x, colours[0].y));
  const old = await colour(page, ...await cellAt(page, colours.at(-1).x, colours.at(-1).y));
  check(young[0] - young[2] > old[0] - old[2] + 20, `newborn cells are warmer than old ones (ages ${colours[0].age} and ${colours.at(-1).age})`);
  await page.close();
}

// ---------- running, reading, going back ----------
page = await open();
check((await state(page)).playing, 'a first visit starts running');
await page.keyboard.press('Space');
await page.locator('.lib-open', { hasText: 'Die hard' }).first().click();
await page.waitForFunction(() => window.__studio.state.patternId === 'diehard');
await page.evaluate(() => window.__studio.setSpeed(200));
await page.keyboard.press('Space');
await page.waitForFunction(() => !window.__studio.state.playing && window.__studio.state.gen > 0);
check((await state(page)).gen === 130, 'Die hard runs until it dies at 130 and stops');
await page.locator('.event', { hasText: 'Extinct' }).click();
await page.keyboard.press('ArrowLeft');
await page.keyboard.press('Space');
await page.waitForFunction(() => !window.__studio.state.playing);
check((await state(page)).gen === 130, 'playing on from 129 reaches 130 again');

await page.locator('.lib-open', { hasText: 'R-pentomino' }).first().click();
await page.waitForFunction(() => window.__studio.state.patternId === 'rpentomino');
await page.evaluate(() => window.__studio.stepBy(1400));
await settle(page);
const rows = (await page.locator('.object').allInnerTexts()).map((t) => t.replace(/\s+/g, ' '));
check(rows[0] === '6 Glider c/4 diagonal' && rows.some((r) => r.startsWith('8 Block')), `the inspector names the ash (${rows.slice(0, 4).join(', ')})`);
check((await state(page)).events.some((e) => e.kind === 'settled' && e.gen === 1103), 'it notices the R-pentomino settled at 1,103');
await page.locator('.object').first().click();
await settle(page);
check(await page.locator('.marks rect').count() === 1, 'clicking an object points it out');

const rule = page.getByLabel('Rule in B/S notation');
await rule.fill('B03/S23');
await rule.press('Enter');
check(/B0/.test(await page.getByRole('alert').innerText()), 'a B0 rule is refused with a reason');
await rule.press('Escape');

// ---------- the largest pattern ----------
await page.locator('.lib-open', { hasText: 'Universal turing machine' }).click();
await page.waitForFunction(() => window.__studio.state.patternId === 'universalturingmachine', null, { timeout: 30_000 });
await settle(page);
const big = await state(page);
check(big.pop > 250_000 && big.view.scale < 0.2, `a quarter of a million cells fit on screen (1:${Math.round(1 / big.view.scale)})`);

// ---------- far ahead ----------
await page.locator('.lib-open', { hasText: 'Gosper glider gun' }).first().click();
await page.waitForFunction(() => window.__studio.state.patternId === 'gosperglidergun');
await page.keyboard.press('j');
await page.getByLabel('Jump to generation').fill('300,000');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__studio.state.gen === 300_000, null, { timeout: 30_000 });
check((await state(page)).pop === 36 + 5 * 10_000, 'the gun has fired exactly 10,000 gliders at generation 300,000');
await page.keyboard.press('Control+z');
check((await state(page)).gen === 0, 'undo comes back from a jump');
await page.keyboard.press('j');
await page.getByRole('button', { name: '1 billion' }).click();
await page.getByRole('alert').waitFor({ timeout: 30_000 });
check(/cells, too many to draw/.test(await page.getByRole('alert').innerText()), 'a landing too big to draw is explained');
await page.keyboard.press('Escape');

// ---------- files ----------
const drop = (text) => page.evaluate((t) => {
  const d = new DataTransfer();
  d.items.add(new File([t], 'mine.rle'));
  document.querySelector('.field').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }));
}, text);
await drop('x = 3, y = 1, rule = B2-a/S12\n3o!');
await page.waitForFunction(() => window.__studio.state.notice?.text.includes('B2-a/S12'));
check((await state(page)).pop === 36, 'a file under a rule that cannot run is refused, not run as Life');
await drop('x = 3, y = 1, rule = HighLife\n3o!');
await page.waitForFunction(() => window.__studio.state.cells.length === 3);
check(await page.getByLabel('Rule in B/S notation').inputValue() === 'B36/S23', 'a rule given by name is understood');

// ---------- links ----------
await page.evaluate(() => { window.__studio.stepBy(5); });
await page.getByLabel('Copy a link to this board').click();
await page.waitForFunction(() => location.hash.startsWith('#s='));
{
  const url = page.url();
  const other = await browser.newPage();
  await other.goto(url);
  await other.waitForFunction(() => window.__studio?.state.gen === 5);
  const same = (p) => p.evaluate(() => { const s = window.__studio.state; return JSON.stringify([s.name, s.gen, s.run.rule, [...s.cells].sort()]); });
  check(await same(page) === await same(other), 'a link opens the same board, rule and generation elsewhere');
  await other.goto(`${url.slice(0, -12)}`);
  await other.reload();
  await other.waitForFunction(() => window.__studio?.state.patternId === 'gosperglidergun');
  check(/damaged/.test(await other.locator('.toast').innerText()), 'a link cut short says so');
  await other.close();
}

// ---------- soups ----------
await page.getByRole('button', { name: 'Soups' }).click();
await page.getByRole('button', { name: 'Start searching' }).click();
await page.waitForFunction(() => document.querySelectorAll('.find').length > 5, null, { timeout: 60_000 });
await page.getByRole('button', { name: 'Pause' }).click();
{
  const row = page.locator('.find', { hasText: 'Beehive' });
  await row.click();
  await page.waitForSelector('.marks rect');
  const seen = await page.evaluate(() => { const { cells, marked: [b] } = window.__studio.state; return [...cells].filter((k) => { const x = Math.floor(k / 2 ** 25) - 2 ** 24, y = (k % 2 ** 25) - 2 ** 24; return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY; }).length; });
  check(seen >= 6, 'an object from the tally is shown where it was found');
  await page.getByRole('button', { name: 'Soups' }).click();
  const life = Number((await page.locator('.soup-life').first().innerText()).replace(',', ''));
  await page.locator('.soup').first().click();
  await page.evaluate((n) => { window.__studio.pause(); window.__studio.stepBy(n + 700); }, life);
  check((await state(page)).events.some((e) => e.kind !== 'peak' && e.gen === life), `the longest-lived soup really lasts ${life} generations`);
}

// ---------- compare ----------
await page.locator('.lib-open', { hasText: 'Acorn' }).first().click();
await page.waitForFunction(() => window.__studio.state.patternId === 'acorn');
await page.keyboard.press('v');
for (let i = 0; i < 10; i++) await page.keyboard.press('Shift+ArrowRight');
const share = parseInt(await page.locator('.compare .differs').innerText(), 10);
check(share > 50, `one changed cell leaves ${share}% of the board different after 100 generations`);
check((await state(page)).gen === 0, 'keys in the dialog leave the board behind it alone');
await page.keyboard.press('Escape');

// ---------- film ----------
await page.locator('.lib-open', { hasText: 'Die hard' }).first().click();
await page.waitForFunction(() => window.__studio.state.patternId === 'diehard');
await page.keyboard.press('c');
await page.waitForSelector('.film canvas[data-ready=true]');
check(await page.locator('.caption-row textarea').last().inputValue() === 'Generation 130: nothing left', 'the film directs itself');
await page.evaluate(() => window.__studio.setFilm({ from: 120, to: 132, gps: 12, hold: 0.5, slowStart: false, width: 640, height: 360, captions: [] }));
const format = await page.getByLabel('File format').inputValue();
await page.getByRole('button', { name: 'Render film' }).click();
const link = page.getByRole('link', { name: 'Download' });
await link.waitFor({ timeout: 60_000 });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gol-'));
const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
const file = path.join(tmp, download.suggestedFilename());
await download.saveAs(file);
if (format === 'mp4') {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=width,height,nb_read_frames,codec_name', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  if (probe.error) console.log('skip ffprobe is not installed, so the MP4 was not decoded');
  else check(probe.stdout.trim() === 'h264,640,360,61', `the MP4 decodes in full (${probe.stdout.trim()})`);
}
if (await page.locator('option[value=webm]').isEnabled()) {
  await page.getByRole('button', { name: 'Sound' }).click();
  await page.getByLabel('File format').selectOption('webm');
  await page.getByRole('button', { name: 'Render film' }).click();
  await link.waitFor({ timeout: 60_000 });
  const [clear] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const webm = path.join(tmp, clear.suggestedFilename());
  await clear.saveAs(webm);
  const read = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,nb_read_frames:stream_tags=alpha_mode', '-of', 'csv=p=0', webm], { encoding: 'utf8' });
  if (!read.error) check(/^vp9,61,1\nopus,\d+$/.test(read.stdout.trim()), `the transparent film has alpha and sound (${read.stdout.trim().replace('\n', ' and ')})`);
  await page.getByRole('button', { name: 'Sound' }).click();
}
await page.getByLabel('File format').selectOption('png');
await page.getByRole('button', { name: 'Render film' }).click();
await link.waitFor({ timeout: 60_000 });
const [zipped] = await Promise.all([page.waitForEvent('download'), link.click()]);
const zip = path.join(tmp, zipped.suggestedFilename());
await zipped.saveAs(zip);
const listing = spawnSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(len(z.namelist()),z.testzip())', zip], { encoding: 'utf8' });
if (listing.error) console.log('skip python3 is not installed, so the ZIP was not opened');
else check(listing.stdout.trim() === '61 None', `the PNG frames unzip intact (${listing.stdout.trim()})`);
fs.rmSync(tmp, { recursive: true });
await page.close();

// ---------- a phone ----------
page = await open('?pattern=pulsar', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
{
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const before = await state(page);
  await touch('touchStart', [[150, 400]]);
  await touch('touchStart', [[150, 400], [240, 400]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[150 - i * 9, 400], [240 + i * 9, 400]]);
  await touch('touchEnd', []);
  await settle(page);
  const after = await state(page);
  check(Math.abs(after.view.scale / before.view.scale - 2) < 0.1, `a pinch zooms (${(after.view.scale / before.view.scale).toFixed(2)}×)`);
  check(after.pop === before.pop, 'and draws nothing');
  await page.touchscreen.tap(40, 300);
  await settle(page);
  check((await state(page)).pop === before.pop + 1, 'a tap draws one cell');
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing overflows sideways');
  await page.close();
}

await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exitCode = failed ? 1 : 0;
