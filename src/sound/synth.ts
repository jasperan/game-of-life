// Turns notes into stereo samples: small mallet strokes in a short, soft room. Plain arithmetic, so
// the preview, the exported film and the command line sound exactly alike.

import type { Note } from './score.ts';

export const RATE = 48_000;
export type Stereo = [left: Float32Array<ArrayBuffer>, right: Float32Array<ArrayBuffer>];

const PEAK = 0.7;
const WET = 0.32;
/** each partial: multiple of the pitch, level, seconds to fade to 1/e */
const BORN: [number, number, number][] = [[1, 1, 0.26], [2, 0.24, 0.14], [3.93, 0.18, 0.05]];
const DIED: [number, number, number][] = [[1, 1, 0.2], [2, 0.08, 0.08]];

function strike(out: Stereo, note: Note, loop: boolean): void {
  const size = out[0].length;
  const start = Math.round(note.at * RATE);
  const angle = ((Math.max(-1, Math.min(1, note.pan * 0.8)) + 1) * Math.PI) / 4;
  const left = Math.cos(angle) * note.gain, right = Math.sin(angle) * note.gain;
  const attack = Math.round((note.kind === 'born' ? 0.004 : 0.014) * RATE);
  for (const [multiple, level, fade] of note.kind === 'born' ? BORN : DIED) {
    const step = (2 * Math.PI * note.pitch * multiple) / RATE;
    // a rotating pair makes a sine without calling Math.sin for every sample
    const c = Math.cos(step), s = Math.sin(step), decay = Math.exp(-1 / (fade * RATE));
    const length = Math.round(fade * 6.5 * RATE);
    let x = 0, y = level;
    for (let i = 0; i < length; i++) {
      let at = start + i;
      if (at >= size) { if (!loop) break; at %= size; }
      const v = x * (i < attack ? i / attack : 1);
      out[0][at] += v * left;
      out[1][at] += v * right;
      const t = (x * c + y * s) * decay;
      y = (y * c - x * s) * decay;
      x = t;
    }
  }
}

/** Four parallel echoes and two diffusers per side, after Schroeder; a loop starts inside its own tail. */
function room(dry: Float32Array, offset: number, loop: boolean): Float32Array {
  const combs = [1557, 1617, 1491, 1422].map((n) => ({ buffer: new Float32Array(Math.round((n + offset) * 1.6)), at: 0, low: 0 }));
  const passes = [225, 556].map((n) => ({ buffer: new Float32Array(n + offset), at: 0 }));
  const wet = new Float32Array(dry.length);
  for (let lap = loop ? 0 : 1; lap < 2; lap++) {
    for (let i = 0; i < dry.length; i++) {
      let v = 0;
      for (const c of combs) {
        const echo = c.buffer[c.at];
        c.low = echo * 0.65 + c.low * 0.35;
        c.buffer[c.at] = dry[i] + c.low * 0.78;
        if (++c.at === c.buffer.length) c.at = 0;
        v += echo;
      }
      v *= 0.25;
      for (const p of passes) {
        const held = p.buffer[p.at];
        p.buffer[p.at] = v + held * 0.5;
        v = held - v * 0.5;
        if (++p.at === p.buffer.length) p.at = 0;
      }
      wet[i] = v;
    }
  }
  return wet;
}

export function synthesize(notes: Note[], seconds: number, loop: boolean): Stereo {
  const size = Math.max(1, Math.round(seconds * RATE));
  const out: Stereo = [new Float32Array(size), new Float32Array(size)];
  for (const n of notes) strike(out, n, loop);
  let peak = 0;
  out.forEach((side, i) => {
    const wet = room(side, i * 23, loop);
    for (let k = 0; k < size; k++) { side[k] += wet[k] * WET; peak = Math.max(peak, Math.abs(side[k])); }
  });
  const gain = peak ? PEAK / peak : 0;
  // a film that ends must not end in a click
  const fade = loop ? 0 : Math.min(size, Math.round(0.4 * RATE));
  for (const side of out) for (let k = 0; k < size; k++) side[k] *= gain * Math.min(1, (size - 1 - k) / Math.max(1, fade) + (loop ? 1 : 0));
  return out;
}

/** 16-bit WAV, for programs that want a file. */
export function toWav([left, right]: Stereo): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + left.length * 4);
  const v = new DataView(bytes.buffer);
  const word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) bytes[at + i] = s.charCodeAt(i); };
  word(0, 'RIFF'); v.setUint32(4, bytes.length - 8, true); word(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, left.length * 4, true);
  for (let i = 0; i < left.length; i++) {
    v.setInt16(44 + i * 4, Math.round(left[i] * 32767), true);
    v.setInt16(46 + i * 4, Math.round(right[i] * 32767), true);
  }
  return bytes;
}
