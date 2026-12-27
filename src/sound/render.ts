import type { FilmScene } from '../film/scene.ts';
import { score } from './score.ts';
import { RATE, type Stereo } from './synth.ts';

/** The sound of a whole film, exactly as long as its picture. */
export async function filmSound(scene: FilmScene, signal?: AbortSignal): Promise<Stereo> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./synth.worker.ts', import.meta.url), { type: 'module' });
  const { promise, resolve, reject } = Promise.withResolvers<Stereo>();
  const abort = () => reject(signal!.reason);
  signal?.addEventListener('abort', abort);
  worker.onerror = (e) => reject(new Error(e.message || 'The sound could not be made'));
  worker.onmessage = (ev: MessageEvent<Stereo>) => resolve(ev.data);
  worker.postMessage({ notes: score(scene), seconds: scene.frames / scene.spec.fps, loop: scene.spec.loop });
  try {
    return await promise;
  } finally {
    worker.terminate();
    signal?.removeEventListener('abort', abort);
  }
}

export function toBuffer(sound: Stereo): AudioBuffer {
  const buffer = new AudioBuffer({ length: sound[0].length, numberOfChannels: 2, sampleRate: RATE });
  sound.forEach((side, i) => buffer.copyToChannel(side, i));
  return buffer;
}
