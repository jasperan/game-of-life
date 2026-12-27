import type { Run, RunBatch } from './run.ts';
import type { ExtendRequest } from './run.worker.ts';

export interface ExtendOptions {
  signal?: AbortSignal;
  /** called after each batch; return true to stop early */
  onBatch?: (run: Run) => boolean | void;
}

/** Short spans finish faster on the spot than a worker takes to start. */
const INLINE_MS = 40;

/** Record a run up to `to` without blocking the page. */
export async function extendRun(run: Run, to: number, { signal, onBatch }: ExtendOptions = {}): Promise<void> {
  signal?.throwIfAborted();
  run.extendTo(to, INLINE_MS);
  if (onBatch?.(run) || run.lastGen >= to) return;

  const worker = new Worker(new URL('./run.worker.ts', import.meta.url), { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const abort = () => reject(signal!.reason);
  signal?.addEventListener('abort', abort);
  worker.onerror = (e) => reject(new Error(e.message || 'The simulation worker failed'));
  worker.onmessage = (ev: MessageEvent<RunBatch>) => {
    try {
      run.append(run.lastGen + 1, ev.data);
      if (onBatch?.(run) || run.lastGen >= to) resolve();
    } catch (e) {
      reject(e);
    }
  };
  const request: ExtendRequest = {
    keys: run.cellsAt(run.lastGen).slice(), rule: run.rule,
    from: run.lastGen, to, firstGen: run.firstGen, stride: run.stride,
  };
  worker.postMessage(request, [request.keys.buffer]);
  try {
    await promise;
  } finally {
    worker.terminate();
    signal?.removeEventListener('abort', abort);
  }
}
