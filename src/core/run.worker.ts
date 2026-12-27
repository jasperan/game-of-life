// Simulates ahead off the main thread and streams back every generation's stats, so the run's
// history and events come out identical to stepping it live.

import { BitLife } from './bitlife.ts';
import type { Rule } from './life.ts';
import { strideFor, type Keys, type RunBatch } from './run.ts';

export interface ExtendRequest {
  keys: Keys;
  rule: Rule;
  /** generation of `keys` */
  from: number;
  to: number;
  firstGen: number;
  stride: number;
}

const BATCH_MS = 80;

self.onmessage = (ev: MessageEvent<ExtendRequest>) => {
  const { keys, rule, from, to, firstGen } = ev.data;
  let { stride } = ev.data;
  const engine = new BitLife(keys, rule);
  let gen = from;
  while (gen < to) {
    const stats: number[] = [];
    const snaps: RunBatch['snaps'] = [];
    const until = performance.now() + BATCH_MS;
    while (gen < to && performance.now() < until) {
      engine.step();
      gen++;
      const s = engine.stats();
      stats.push(s.pop, s.minX, s.minY, s.maxX, s.maxY, s.hash);
      stride = Math.max(stride, strideFor(s.pop));
      if ((gen - firstGen) % stride === 0) snaps.push({ gen, keys: engine.keys() });
    }
    const batch: RunBatch = { stats: Float64Array.from(stats), snaps, tail: engine.keys() };
    postMessage(batch, { transfer: [batch.stats.buffer, batch.tail.buffer, ...snaps.map((s) => s.keys.buffer)] });
  }
};
