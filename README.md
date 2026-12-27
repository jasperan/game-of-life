# Game of Life

Draw a few cells and see what they become. **[Open it in your browser](https://jasperan.github.io/game-of-life/)**: nothing to install, no account.

[![Five cells run for 1,103 generations, and every piece that is left gets its name](screenshots/launch.gif)](https://jasperan.github.io/game-of-life/?pattern=rpentomino)

- **It names what is there.** Five cells settle after 1,103 generations into 8 blocks, 4 beehives, 4 blinkers, a boat,
  a loaf, a ship and 6 gliders. The board finds and counts them for you.
- **It remembers every generation.** Drag back through the run, or change one cell and watch both versions side by side.
- **It goes far.** Jump [a computer made of 252,192 cells](https://jasperan.github.io/game-of-life/?pattern=universalturingmachine) a million generations ahead.
- **It makes the film.** Camera, pace and captions are chosen from what the run did, then exported as MP4.

Start with the [glider gun](https://jasperan.github.io/game-of-life/?pattern=gosperglidergun), the
[R-pentomino](https://jasperan.github.io/game-of-life/?pattern=rpentomino) or [Acorn](https://jasperan.github.io/game-of-life/?pattern=acorn).

![The board, with the Gosper gun's gliders picked out](screenshots/board.png)

## Run

```bash
npm install
npm run dev        # http://127.0.0.1:5199
npm run build      # typecheck and production bundle in dist/
npm run preview    # serve dist/ on the same address
```

`?pattern=acorn` in the address opens a library pattern directly.

`.github/workflows/pages.yml` publishes every push to `master` to the [live demo](https://jasperan.github.io/game-of-life/).

## Board

- Draw, erase, select, copy and stamp; stamps rotate and flip. Undo covers edits, rules and loads.
- **Jump** (`J`) to any generation up to a trillion with HashLife. The universal Turing machine reaches
  generation one million in seconds. Boards of up to 1.5 million cells can be shown on landing.
- **Link** (`L`) copies the whole board, its rule and the current generation into an address. Nothing is
  uploaded: the board is in the part after `#`, which browsers do not send.
- Play at 1 to 1,000 generations per second, step either way, or drag through the recorded run.
  Playing on from an earlier generation continues from there. The view follows a growing pattern until you move it.
- The inspector names the objects on the board by evolving each one alone, in any phase or
  orientation, and points them out when you hover or click.
- The run log records one outcome: it died, settled, repeats, travels or grows at a steady rate.
- **Neon** (`N`) is on by default: cells glow green and fade where they die. Off, the studio is graphite and amber.
- Colour by age shows newborn cells in a warm colour and long-lived ones in blue-green.
- 56 patterns with notes. Every speed, period, lifespan and growth rate shown is simulated by the tests.
- Open or drop `.rle`, `.cells` and `.lif` files; save as RLE.
- Any Life-like rule in `B/S` notation, except those with `B0`: they light the whole infinite plane.
  A file with a rule this board cannot run is refused.

**Compare** (`V`) runs the board beside a copy with one cell changed, or under another rule, and
marks the cells that differ. It opens on the single change that makes the biggest difference.

## Soups

![The soup search](screenshots/soups.png)

Runs random starts on several workers in the background. It keeps the longest-lived, counts every kind
of object left behind with the rarest first, and replays any of them on the board.

## Film

![The film workspace](screenshots/film.png)

`C` opens the film workspace. It runs the pattern, then picks the span, pace, camera and captions;
captions state only what the run did. Everything can be changed: trim the strip, drag captions,
drag or scroll the picture to place the camera. Periodic patterns loop without a seam.

**Sound** turns births and deaths into notes: higher in the picture is higher in pitch, left is left,
and a board that settles falls silent.

Films export as H.264 MP4, as WebM with a transparent background, or as PNG frames in a ZIP, with or
without the background. A film can be shared as a link too. The preview, the export and the command line
draw the same frames:

```bash
npm run capture -- --pattern gosperglidergun --out gun.mp4
npm run capture -- --rle my.rle --size 1080x1920 --from 0 --to 300 --gps 15 --title "Mine" --out mine.mp4
npm run capture -- --pattern pulsar --transparent --sound --out pulsar.webm
```

The command line needs a running server, Chrome (`CHROME_PATH` if it is not `/usr/bin/google-chrome`)
and ffmpeg. `npm run capture -- --help` lists the options.

## Check

```bash
npm test           # engine, tracker, census, notes, film and studio
npm run smoke      # drives the page in Chrome; needs dev or preview running
```

## Code

| Path | What it holds |
| --- | --- |
| `src/core/bitlife.ts` | the engine: 32 × 32 bit tiles, skipping those that did not change |
| `src/core/hashlife.ts`, `jump.ts` | the far future: a quadtree that works out each distinct square once |
| `src/core/run.ts`, `extend.ts` | a recorded run, and extending it in a worker |
| `src/core/analysis.ts`, `census.ts` | what happened, and what is on the board |
| `src/core/annotations.ts` | pattern notes and collections |
| `src/film/` | scene (time, camera, decay), directing, text, export |
| `src/sound/` | the score read from a run, and the synthesiser that plays it |
| `src/soups/` | examining one soup, and the background search |
| `src/share.ts` | links that carry a board or a film |
| `src/render/` | WebGL2: cells, density when zoomed out, phosphor and its afterglow |
| `src/state/studio.ts`, `src/ui/` | application state and interface |
| `scripts/build-library.mjs` | rebuilds `public/patterns/index.json` from the `.rle` files |

## Licence

MIT, see `LICENSE`. The patterns and fonts keep their own, below.

## Credits

- Patterns: the LifeWiki collection as mirrored in `thomasdunn/cellular-automata-patterns` (ISC).
  Each file keeps its own `#N`, `#O` and `#C` credits.
- Fonts: Barlow, Barlow Semi Condensed and IBM Plex Mono (OFL), through `@fontsource`.
- The phosphor look started from `looks/phosphor.js` in the DeepSeek Interests stage.
