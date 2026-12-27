import { examine, type Find, type Soup, type SoupKind } from './examine.ts';

export interface SoupTask { kind: SoupKind; /** seeds first, first + step, first + 2 × step … */ first: number; step: number }
export interface SoupBatch { soups: Soup[]; finds: Find[] }

const BATCH_MS = 250;

self.onmessage = ({ data: { kind, first, step } }: MessageEvent<SoupTask>) => {
  let seed = first;
  const work = () => {
    const until = performance.now() + BATCH_MS;
    const batch: SoupBatch = { soups: [], finds: [] };
    do {
      const { soup, finds } = examine(seed, kind);
      batch.soups.push(soup);
      batch.finds.push(...finds);
      seed += step;
    } while (performance.now() < until);
    postMessage(batch);
    setTimeout(work);
  };
  work();
};
