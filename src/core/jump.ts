// Jump a board far ahead without recording what happens on the way.

import type { Rule } from './life.ts';
import type { Keys } from './run.ts';
import type { JumpReply, JumpRequest } from './jump.worker.ts';

/** More cells than this are counted but not put on the board. */
export const MAX_LANDING = 1_500_000;
/** Beyond this, generation numbers would no longer be exact. */
export const MAX_JUMP = 1e12;

/** Powers of two that add up to n, smallest first: that order lets HashLife keep what it has learnt. */
export function leapsFor(n: number): number[] {
  const out: number[] = [];
  for (let e = 0; n > 0; e++, n = Math.floor(n / 2)) if (n % 2) out.push(e);
  return out;
}

export interface JumpProgress { /** generations covered so far */ done: number; /** distinct squares worked out */ squares: number }
export interface Landing { population: number; /** null when the board cannot hold the result */ keys: Keys | null; why: string | null }

export async function jumpAhead(keys: Keys, rule: Rule, gens: number, signal: AbortSignal, onProgress: (p: JumpProgress) => void): Promise<Landing> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./jump.worker.ts', import.meta.url), { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<Landing>();
  const abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort);
  worker.onerror = (e) => reject(new Error(e.message || 'The jump failed'));
  worker.onmessage = (ev: MessageEvent<JumpReply>) => {
    const m = ev.data;
    if (m.type === 'progress') onProgress(m); else if (m.type === 'landed') resolve(m); else reject(new Error(m.message));
  };
  worker.postMessage({ keys, rule, gens } satisfies JumpRequest);
  try {
    return await promise;
  } finally {
    worker.terminate();
    signal.removeEventListener('abort', abort);
  }
}
