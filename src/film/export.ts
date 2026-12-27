// Renders a FilmScene to an MP4, to a WebM with a transparent ground, or to a ZIP of PNG frames.

import {
  AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, Quality, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type AudioCodec,
} from 'mediabunny';
import { filmSound, toBuffer } from '../sound/render.ts';
import { RATE, toWav } from '../sound/synth.ts';
import type { FilmScene } from './scene.ts';
import { FilmPainter } from './painter.ts';
import { loadFilmFonts } from './overlay.ts';
import { slug } from './slug.ts';
import { buildZip, type ZipEntry } from './zip.ts';

export type FilmFormat = 'mp4' | 'webm' | 'png' | 'png-clear';

export interface FilmFile {
  blob: Blob;
  filename: string;
  frames: number;
  /** wall time in ms */
  took: number;
}

export interface ExportOptions {
  signal: AbortSignal;
  onProgress: (frame: number) => void;
}

/** What can be made here; `sound` is null when the browser has no encoder for it. */
export interface Encoders { mp4: boolean; webm: boolean; sound: Record<'mp4' | 'webm', AudioCodec | null> }

// fine scanlines and glow band visibly at ordinary web bitrates
const picture = (width: number, height: number, fps: number) => new Quality({ bitrate: Math.round(width * height * fps * 0.2) });
const SOUND = { numberOfChannels: 2, sampleRate: RATE, quality: new Quality({ bitrate: 192_000 }) };

export async function encoders(width: number, height: number, frameRate: number): Promise<Encoders> {
  const video = { width, height, frameRate, quality: picture(width, height, frameRate) };
  const [mp4, webm, aac, opus] = await Promise.all([
    canEncodeVideo('avc', video), canEncodeVideo('vp9', { ...video, alpha: 'keep' }), canEncodeAudio('aac', SOUND), canEncodeAudio('opus', SOUND),
  ]);
  return { mp4, webm, sound: { mp4: aac ? 'aac' : opus ? 'opus' : null, webm: opus ? 'opus' : null } };
}

const breathe = () => new Promise<void>((r) => { setTimeout(r, 0); });

const FILE: Record<FilmFormat, string> = { mp4: '.mp4', webm: '.webm', png: '-frames.zip', 'png-clear': '-frames.zip' };
export const isClear = (format: FilmFormat) => format === 'webm' || format === 'png-clear';

export async function exportFilm(scene: FilmScene, format: FilmFormat, options: ExportOptions): Promise<FilmFile> {
  const started = performance.now();
  await loadFilmFonts();
  const painter = new FilmPainter();
  try {
    const blob = format === 'mp4' || format === 'webm' ? await toVideo(scene, painter, format, options) : await toPngs(scene, painter, format === 'png-clear', options);
    return { blob, filename: `${slug(scene.spec.title)}${FILE[format]}`, frames: scene.frames, took: performance.now() - started };
  } finally {
    painter.dispose();
  }
}

async function toVideo(scene: FilmScene, painter: FilmPainter, format: 'mp4' | 'webm', { signal, onProgress }: ExportOptions): Promise<Blob> {
  const { width, height, fps, sound } = scene.spec;
  const clear = isClear(format);
  painter.canvas.width = width;
  painter.canvas.height = height;
  const target = new BufferTarget();
  const output = new Output({ target, format: format === 'mp4' ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat() });
  const frames = new CanvasSource(painter.canvas, {
    codec: format === 'mp4' ? 'avc' : 'vp9', quality: picture(width, height, fps), alpha: clear ? 'keep' : 'discard', keyFrameInterval: 2,
  });
  output.addVideoTrack(frames, { frameRate: fps });
  const codec = sound ? (await encoders(width, height, fps)).sound[format] : null;
  if (sound && !codec) throw new Error('This browser cannot encode sound. Turn the sound off, or use the command line');
  const audio = codec ? new AudioBufferSource({ codec, quality: SOUND.quality }) : null;
  if (audio) output.addAudioTrack(audio);
  try {
    await output.start();
    if (audio) { await audio.add(toBuffer(await filmSound(scene, signal))); audio.close(); }
    for (let f = 0; f < scene.frames; f++) {
      signal.throwIfAborted();
      painter.draw(scene, f / fps, width, height, clear);
      await frames.add(f / fps, 1 / fps);
      onProgress(f + 1);
      await breathe();
    }
    await output.finalize();
  } catch (e) {
    await output.cancel().catch(() => { });
    throw e;
  }
  return new Blob([target.buffer!], { type: `video/${format}` });
}

async function toPngs(scene: FilmScene, painter: FilmPainter, clear: boolean, { signal, onProgress }: ExportOptions): Promise<Blob> {
  const { width, height, fps } = scene.spec;
  const files: ZipEntry[] = [];
  for (let f = 0; f < scene.frames; f++) {
    signal.throwIfAborted();
    painter.draw(scene, f / fps, width, height, clear);
    const png = await new Promise<Blob | null>((r) => { painter.canvas.toBlob(r, 'image/png'); });
    if (!png) throw new Error(`Frame ${f} could not be encoded`);
    files.push({ name: `frame-${String(f).padStart(5, '0')}.png`, data: new Uint8Array(await png.arrayBuffer()) });
    onProgress(f + 1);
  }
  if (scene.spec.sound) files.push({ name: 'sound.wav', data: toWav(await filmSound(scene, signal)) });
  return new Blob([buildZip(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
}
