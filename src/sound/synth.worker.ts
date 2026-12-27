import type { Note } from './score.ts';
import { synthesize } from './synth.ts';

self.onmessage = ({ data }: MessageEvent<{ notes: Note[]; seconds: number; loop: boolean }>) => {
  const out = synthesize(data.notes, data.seconds, data.loop);
  postMessage(out, { transfer: out.map((s) => s.buffer) });
};
