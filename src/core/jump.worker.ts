import { HashLife } from './hashlife.ts';
import { leapsFor, MAX_LANDING, type JumpProgress, type Landing } from './jump.ts';
import type { Rule } from './life.ts';
import type { Keys } from './run.ts';

export interface JumpRequest { keys: Keys; rule: Rule; gens: number }
export type JumpReply = ({ type: 'progress' } & JumpProgress) | ({ type: 'landed' } & Landing) | { type: 'failed'; message: string };

const send = (m: JumpReply, transfer: Transferable[] = []) => postMessage(m, { transfer });

self.onmessage = ({ data: { keys, rule, gens } }: MessageEvent<JumpRequest>) => {
  try {
    const life = new HashLife(keys, rule);
    let done = 0;
    const report = () => send({ type: 'progress', done, squares: life.made });
    life.onWork = report;
    for (const e of leapsFor(gens)) { life.advance(e); done += 2 ** e; report(); }
    const { population } = life;
    const cells = population > MAX_LANDING ? null : life.keys();
    const why = population > MAX_LANDING ? 'too many to draw' : cells ? null : 'some have flown off the edge of the board';
    send({ type: 'landed', population, keys: cells, why }, cells ? [cells.buffer as ArrayBuffer] : []);
  } catch (e) {
    send({ type: 'failed', message: e instanceof Error ? e.message : String(e) });
  }
};
