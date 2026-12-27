// The encyclopedia. `fact` is a claim about behaviour, and tests/annotations.test.ts runs every
// one of them through the engine. Dates and discoverers come from the pattern files, except the
// gun's 1970 and Conway's $50, which are in LifeWiki's timeline and the Life Lexicon.

import { speedLabel } from './analysis.ts';

export type Fact =
  | { is: 'still' }
  | { is: 'oscillator'; period: number }
  /** displacement per period, y down */
  | { is: 'spaceship'; period: number; dx: number; dy: number }
  /** the generation after which nothing new happens */
  | { is: 'settles'; at: number }
  | { is: 'dies'; at: number }
  | { is: 'grows'; cells: number; every: number };

export type Question = 'basics' | 'move' | 'repeat' | 'grow' | 'last' | 'compute';

export interface Annotation {
  question: Question;
  note: string;
  fact?: Fact;
}

export function factLabel(f: Fact): string {
  const n = (v: number) => v.toLocaleString('en-US');
  switch (f.is) {
    case 'still': return 'still life';
    case 'oscillator': return `period ${f.period}`;
    case 'spaceship': return speedLabel(f.period, f.dx, f.dy);
    case 'settles': return `settles at ${n(f.at)}`;
    case 'dies': return `dies at ${n(f.at)}`;
    case 'grows': return `+${n(f.cells)} cells / ${n(f.every)} gens`;
  }
}

const still: Fact = { is: 'still' };
const osc = (period: number): Fact => ({ is: 'oscillator', period });
const ship = (period: number, dx: number, dy: number): Fact => ({ is: 'spaceship', period, dx, dy });
const settles = (at: number): Fact => ({ is: 'settles', at });
const grows = (cells: number, every: number): Fact => ({ is: 'grows', cells, every });

export const ANNOTATIONS: Record<string, Annotation> = {
  // how does Life work?
  block: { question: 'basics', fact: still, note: 'Every cell has exactly three neighbours, so all four survive, and no empty cell nearby has three. Nothing can change.' },
  beehive: { question: 'basics', fact: still, note: 'Six cells around two empty ones. After the block, the still life you will see most.' },
  loaf: { question: 'basics', fact: still, note: 'A beehive with one corner pulled out. Common in the debris of random soups.' },
  boat: { question: 'basics', fact: still, note: 'The only still life with exactly five cells.' },
  tub: { question: 'basics', fact: still, note: 'Four cells around one hole. Each has two neighbours, just enough to survive.' },
  pond: { question: 'basics', fact: still, note: 'A ring of eight cells around a two by two hole.' },
  ship: { question: 'basics', fact: still, note: 'A boat with a second bow. Despite the name it does not move.' },
  snake: { question: 'basics', fact: still, note: 'Six cells in a bent line, each touching the next.' },
  aircraftcarrier: { question: 'basics', fact: still, note: 'The smallest still life made of two separate islands. Each half would fall apart without the other.' },
  barge: { question: 'basics', fact: still, note: 'A tub stretched by one step along the diagonal.' },
  longboat: { question: 'basics', fact: still, note: 'A boat stretched by one step along the diagonal. It can be stretched forever.' },
  blinker: { question: 'basics', fact: osc(2), note: 'Three in a row. The ends die of loneliness while two cells are born beside the middle, so the line turns.' },
  toad: { question: 'basics', fact: osc(2), note: 'Two rows of three, offset by one. It opens and closes every generation.' },
  beacon: { question: 'basics', fact: osc(2), note: 'Two blocks touching at a corner. The inner cells crowd each other out, then come straight back.' },
  piheptomino: { question: 'basics', fact: settles(173), note: 'Seven cells in the shape of the letter pi. Watch how much a tiny change of shape matters.' },

  // how can cells move?
  glider: { question: 'move', fact: ship(4, 1, 1), note: 'The smallest spaceship. After four generations the same five cells reappear one step down and to the right.' },
  lwss: { question: 'move', fact: ship(4, -2, 0), note: 'The smallest ship that travels along a row. It covers two cells every four generations, twice the pace of a glider.' },
  mwss: { question: 'move', fact: ship(4, -2, 0), note: 'One cell longer than the lightweight ship, with the same speed and the same rhythm.' },
  hwss: { question: 'move', fact: ship(4, -2, 0), note: 'The longest of the three classic ships. One cell longer still and it no longer flies alone.' },
  copperhead: { question: 'move', fact: ship(10, 0, -1), note: 'Found on 5 March 2016 by a user known as zdr. It takes ten generations to move a single cell.' },
  loafer: { question: 'move', fact: ship(7, -1, 0), note: 'A small, slow ship found by Josh Ball on 17 February 2013. A loaf rides along inside it.' },
  weekender: { question: 'move', fact: ship(7, 0, -2), note: 'Two cells every seven generations, an awkward speed that few known ships share.' },
  dart: { question: 'move', fact: ship(3, 0, -1), note: 'Found by David Bell in May 1992. Its shape repeats every three generations.' },
  spider: { question: 'move', fact: ship(5, 0, -1), note: 'Found by David Bell in April 1997, a wide ship that crawls one cell every five generations.' },

  // can patterns repeat?
  clock: { question: 'repeat', fact: osc(2), note: 'Four of its six cells swap places every generation, like a ticking hand.' },
  pulsar: { question: 'repeat', fact: osc(3), note: 'By far the most common oscillator with a period above two, in spite of its 48 cells.' },
  caterer: { question: 'repeat', fact: osc(3), note: 'A lopsided period 3 oscillator found by Dean Hickerson.' },
  mazing: { question: 'repeat', fact: osc(4), note: 'A twelve cell oscillator found by David Buckingham.' },
  figureeight: { question: 'repeat', fact: osc(8), note: 'Two blocks of nine meeting at a corner. Found by Simon Norton in 1970.' },
  koksgalaxy: { question: 'repeat', fact: osc(8), note: 'A pinwheel of four arms found by Jan Kok in 1971.' },
  tumbler: { question: 'repeat', fact: osc(14), note: 'The smallest known oscillator of period 14. It flips upside down halfway through.' },
  pentadecathlon: { question: 'repeat', fact: osc(15), note: 'Ten cells in a row turn into this. It breathes in and out once every fifteen generations.' },
  queenbeeshuttle: { question: 'repeat', fact: osc(30), note: 'A queen bee flies back and forth between two blocks that clean up what she leaves. Two of these make the Gosper gun.' },

  // can a pattern grow forever?
  gosperglidergun: { question: 'grow', fact: grows(5, 30), note: 'Found by Bill Gosper in 1970, and the first proof that a finite pattern can grow without limit. One glider every 30 generations.' },
  simkinglidergun: { question: 'grow', fact: grows(5, 120), note: 'Found by Michael Simkin on 28 April 2015. One glider every 120 generations from remarkably few cells.' },
  gunstar: { question: 'grow', fact: grows(20, 144), note: 'Four barrels, four gliders every 144 generations. Found by David Buckingham in 1990.' },
  gun132: { question: 'grow', fact: grows(5, 132), note: 'A gun assembled from many smaller oscillators, timed so that one glider leaves every 132 generations.' },
  '10cellinfinitegrowth': { question: 'grow', fact: grows(16, 144), note: 'Found by Paul Callahan in 1997. No pattern with fewer than ten cells can grow forever.' },
  blinkerpuffer1: { question: 'grow', fact: grows(3, 8), note: 'A ship that leaves a blinker behind every eight generations. The first of its kind to be found.' },
  pufferfish: { question: 'grow', fact: grows(8, 12), note: 'Found by Richard Schank in November 2014. It lays two blocks every twelve generations.' },
  breeder1: { question: 'grow', note: 'It builds a line of guns, each of which fires a stream of gliders. The population grows with the square of time, the first pattern found to do so.' },

  // how long can small patterns last?
  rpentomino: { question: 'last', fact: settles(1103), note: 'Five cells. Every smaller start settles almost at once; this one needs 1,103 generations and sends out six gliders.' },
  herschel: { question: 'last', fact: settles(128), note: 'Seven cells that throw off gliders on the way out. Engineers route signals through large machines with it.' },
  thunderbird: { question: 'last', fact: settles(243), note: 'A blinker over a short pole. It ends as four blinkers, four beehives and two boats.' },
  diehard: { question: 'last', fact: { is: 'dies', at: 130 }, note: 'Seven cells that look like a long story and then vanish completely, leaving nothing at all.' },
  acorn: { question: 'last', fact: settles(5206), note: 'Seven cells found by Charles Corderman. They take 5,206 generations to become 633, thirteen gliders among them.' },
  bunnies: { question: 'last', fact: settles(17332), note: 'Nine cells found by Robert Wainwright and Andrew Trevorrow, still going after seventeen thousand generations.' },

  // can Life compute?
  eater1: { question: 'compute', fact: still, note: 'Hit it with a glider and it swallows the glider, then repairs itself. Every large machine in Life uses these.' },
  eater2: { question: 'compute', fact: still, note: 'A larger eater that can take gliders along four different paths.' },
  snark: { question: 'compute', note: 'Turns a glider by 90 degrees and is ready for the next one. Found by Mike Playle in 2013, it changed how machines are built.' },
  gliderturner: { question: 'compute', note: 'A glider and passing spaceships meet, and the glider leaves in a new direction.' },
  gliderstopper: { question: 'compute', note: 'A small circuit in which one glider decides what happens to another.' },
  glidertoblock: { question: 'compute', note: 'Takes in a glider and leaves a block: a signal written down as something that stays put.' },
  gliderduplicator: { question: 'compute', note: 'One glider goes in and more than one comes out, which is how a signal is sent to two places.' },
  turingmachine: { question: 'compute', note: 'Built by Paul Rendell in 2000. A tape, a read head and a table of states, made entirely of gliders and guns.' },
  universalturingmachine: { question: 'compute', note: 'Finished by Paul Rendell on 10 February 2010. Given the right tape, it can run any program at all. A quarter of a million cells.' },
};

export interface Collection { id: Question; title: string; blurb: string }

export const COLLECTIONS: Collection[] = [
  { id: 'basics', title: 'How does Life work?', blurb: 'A live cell survives with two or three neighbours. An empty cell with exactly three comes alive.' },
  { id: 'move', title: 'How can cells move?', blurb: 'No cell ever moves. Shapes that rebuild themselves a little further along are called spaceships.' },
  { id: 'repeat', title: 'Can patterns repeat?', blurb: 'Oscillators change every generation and still come back to where they began.' },
  { id: 'grow', title: 'Can a pattern grow forever?', blurb: 'Conway offered $50 to whoever settled this first. Bill Gosper and his gun won it.' },
  { id: 'last', title: 'How long can a few cells last?', blurb: 'Small starts that take hundreds or thousands of generations to calm down.' },
  { id: 'compute', title: 'Can Life compute?', blurb: 'Gliders carry signals, eaters absorb them, and together they can run any program.' },
];
