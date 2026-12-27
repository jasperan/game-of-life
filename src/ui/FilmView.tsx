import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Download, Pause, Play, Plus, Trash2, Volume2, VolumeX, X } from 'lucide-react';
import { extendRun } from '../core/extend.ts';
import { autoDirect } from '../film/auto.ts';
import { encoders, exportFilm, isClear, type Encoders, type FilmFile, type FilmFormat } from '../film/export.ts';
import { loadFilmFonts } from '../film/overlay.ts';
import { FilmPainter } from '../film/painter.ts';
import { FilmScene, type FilmSpec } from '../film/scene.ts';
import { filmSound, toBuffer } from '../sound/render.ts';
import type { Studio, StudioState } from '../state/studio.ts';
import { FilmStrip } from './FilmStrip.tsx';
import { fmt, isShortcut, pixelRatio, useSize } from './hooks.ts';

const SHAPES = [
  { name: 'Wide', ratio: '16:9', w: 1920, h: 1080 }, { name: 'Tall', ratio: '9:16', w: 1080, h: 1920 },
  { name: 'Square', ratio: '1:1', w: 1080, h: 1080 }, { name: 'Portrait', ratio: '4:5', w: 1080, h: 1350 },
];

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';
const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

export function FilmView({ studio, state }: { studio: Studio; state: StudioState }) {
  const { run, film, lastGen, filmRun } = state;
  const ready = filmRun === run;
  const scene = useMemo(() => new FilmScene(run, film), [run, film, lastGen]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [directing, setDirecting] = useState<number | null>(null);
  const now = Math.min(time, scene.duration);
  const sound = useSound(scene, film.sound && ready && film.to <= run.lastGen);

  // ---------- directing ----------
  const direct = useCallback((signal: AbortSignal) => {
    setPlaying(false);
    setDirecting(run.lastGen);
    const { film: current, name } = studio.getState();
    autoDirect(run, { ...current, title: name }, signal, setDirecting).then((spec) => {
      studio.setFilm(spec);
      studio.sync();
      setTime(0);
      setPlaying(true);
    }).catch((e) => { if (!isAbort(e)) studio.notify(e instanceof Error ? e.message : 'Could not direct this run'); })
      .finally(() => { if (!signal.aborted) setDirecting(null); });
  }, [studio, run]);
  const directJob = useRef<AbortController | null>(null);
  const redirect = () => { directJob.current?.abort(); directJob.current = new AbortController(); direct(directJob.current.signal); };
  useEffect(() => {
    if (!ready) redirect();
    return () => directJob.current?.abort();
    // a new run is directed once, when it is first filmed
  }, [run]);

  // a span that runs past what has been recorded is simulated first
  useEffect(() => {
    if (!ready || film.to <= run.lastGen) return;
    const job = new AbortController();
    const wait = setTimeout(() => {
      extendRun(run, film.to, { signal: job.signal }).then(() => studio.sync(), (e) => { if (!isAbort(e)) studio.notify('Could not simulate that far'); });
    }, 250);
    return () => { clearTimeout(wait); job.abort(); };
  }, [studio, run, film.to, ready, lastGen]);

  // ---------- picture ----------
  const [format, setFormat] = useState<FilmFormat>('mp4');
  const clear = isClear(format);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const painter = useRef<FilmPainter | null>(null);
  const room = useSize(stage);
  const fit = Math.min(room.w / film.width, room.h / film.height);
  const [w, h] = [Math.floor(film.width * fit), Math.floor(film.height * fit)];
  const [fonts, setFonts] = useState(false);
  useEffect(() => {
    painter.current = new FilmPainter(canvas.current!);
    loadFilmFonts().finally(() => setFonts(true));
    return () => { painter.current?.dispose(); painter.current = null; };
  }, []);
  useEffect(() => {
    if (!ready || w < 2 || h < 2) return;
    const id = requestAnimationFrame(() => painter.current?.draw(scene, now, Math.round(w * pixelRatio()), Math.round(h * pixelRatio()), clear));
    return () => cancelAnimationFrame(id);
  }, [scene, now, w, h, fonts, ready, clear]);

  const head = useRef(0);
  head.current = now;
  useEffect(() => {
    if (!playing) return;
    const total = scene.frames / film.fps, from = head.current % total, started = performance.now();
    const stop = sound?.play(from);
    // the picture keeps to the clock, dropping frames if it must, so that it stays with the sound
    let id = requestAnimationFrame(function tick() {
      setTime((from + (performance.now() - started) / 1000) % total);
      id = requestAnimationFrame(tick);
    });
    return () => { cancelAnimationFrame(id); stop?.(); };
  }, [playing, scene, sound, film.fps]);

  const seek = (t: number) => { setPlaying(false); setTime(Math.max(0, Math.min(scene.duration, t))); };

  // ---------- render ----------
  const [can, setCan] = useState<Encoders | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [file, setFile] = useState<(FilmFile & { url: string }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const renderJob = useRef<AbortController | null>(null);
  const busy = progress !== null;
  useEffect(() => () => renderJob.current?.abort(), []);
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);
  useEffect(() => { setFile(null); setProblem(null); }, [film, format]);
  useEffect(() => {
    let current = true;
    encoders(film.width, film.height, film.fps).then((c) => { if (current) { setCan(c); setFormat((f) => ((f === 'mp4' || f === 'webm') && !c[f] ? 'png' : f)); } });
    return () => { current = false; };
  }, [film.width, film.height, film.fps]);

  const render = async () => {
    setPlaying(false);
    setFile(null);
    setProblem(null);
    setProgress(0);
    const job = renderJob.current = new AbortController();
    try {
      const out = await exportFilm(scene, format, { signal: job.signal, onProgress: setProgress });
      setFile({ ...out, url: URL.createObjectURL(out.blob) });
    } catch (e) {
      if (!isAbort(e)) setProblem(e instanceof Error ? e.message : 'The render failed');
    } finally {
      setProgress(null);
    }
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!isShortcut(ev) || ev.ctrlKey || ev.metaKey) return;
      if (ev.key === ' ') { ev.preventDefault(); if (ready && !busy) setPlaying((p) => !p); }
      if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') {
        ev.preventDefault();
        setPlaying(false);
        const d = (ev.key === 'ArrowLeft' ? -1 : 1) * (ev.shiftKey ? 1 : 1 / film.fps);
        setTime((t) => Math.max(0, Math.min(scene.duration, t + d)));
      }
      if (ev.key === 'Escape') studio.setMode('board');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [studio, scene, film.fps, ready, busy]);

  // ---------- camera by hand ----------
  const grab = useRef<{ x: number; y: number } | null>(null);
  /** Move or zoom the picture at the playhead by setting a camera key there. */
  const steer = (change: (k: ReturnType<FilmScene['keyAt']>, perCell: number) => void) => {
    if (film.loop) { studio.notify('Turn off looping to move the camera by hand'); return; }
    setPlaying(false);
    const gen = Math.round(scene.genAt(now));
    // the first adjustment pins both ends of the automatic camera, so only the middle moves
    const keys = film.keys.length ? film.keys : [scene.keyAt(film.from), scene.keyAt(film.to)];
    const key = { ...(keys.find((k) => k.gen === gen) ?? scene.keyAt(gen)) };
    change(key, Math.min(w, h) / key.across);
    studio.setFilm({ keys: [...keys.filter((k) => k.gen !== gen), key].sort((a, b) => a.gen - b.gen) });
  };
  const steerRef = useRef(steer);
  steerRef.current = steer;
  useEffect(() => {
    const el = canvas.current!;
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      steerRef.current((k) => { k.across = Math.max(6, Math.min(20_000, k.across * Math.exp(ev.deltaY * 0.0015))); });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const cycle = run.events.find((e) => e.period && e.gen <= film.from && e.kind !== 'growth' && e.kind !== 'settled')?.period;
  const set = (patch: Partial<FilmSpec>) => studio.setFilm(patch);
  const shape = SHAPES.find((s) => s.w === film.width && s.h === film.height);

  return (
    <div className="film">
      <div className="film-stage" ref={stage}>
        <canvas
          ref={canvas} style={{ width: w, height: h }} data-ready={ready && directing === null} data-clear={clear}
          aria-label="Film preview. Drag or scroll to place a camera key at this moment."
          onPointerDown={(e) => { if (busy) return; e.currentTarget.setPointerCapture(e.pointerId); grab.current = { x: e.clientX, y: e.clientY }; }}
          onPointerMove={(e) => {
            const g = grab.current;
            if (!g) return;
            const dx = e.clientX - g.x, dy = e.clientY - g.y;
            if (Math.hypot(dx, dy) < 2) return;
            grab.current = { x: e.clientX, y: e.clientY };
            steer((k, perCell) => { k.cx -= dx / perCell; k.cy -= dy / perCell; });
          }}
          onPointerUp={() => { grab.current = null; }} onPointerCancel={() => { grab.current = null; }}
        />
        {directing !== null && (
          <div className="film-wait" role="status">
            <p>Watching what it does</p>
            <span className="mono">generation {fmt(directing)}</span>
          </div>
        )}
      </div>

      <div className="film-transport">
        <button className="btn play" data-playing={playing} onClick={() => setPlaying(!playing)} disabled={!ready || busy} aria-label={playing ? 'Pause film' : 'Play film'} title="Space">
          {playing ? <Pause className="icon" fill="currentColor" /> : <Play className="icon" fill="currentColor" />}
        </button>
        <span className="mono">{clock(now)} <span className="dim">/ {clock(scene.duration)}</span></span>
        <span className="mono dim">gen {fmt(Math.floor(scene.genAt(now)))}</span>
        <button className="btn ghost" aria-pressed={film.sound} disabled={!ready || busy} onClick={() => set({ sound: !film.sound })} title="Births ring out, higher in the picture is higher in pitch. Part of the film when it is on">
          {film.sound ? <Volume2 className="icon" /> : <VolumeX className="icon" />} Sound
        </button>
      </div>

      <FilmStrip studio={studio} state={state} scene={scene} time={now} onSeek={seek} />

      <aside className="panel film-side" aria-label="Film settings" inert={busy || undefined}>
        <div className="panel-scroll">
          <section>
            <button className="btn wide" onClick={redirect} disabled={directing !== null}><Clapperboard className="icon" /> Direct it for me</button>
            <p className="hint">Runs the pattern to see what becomes of it, then picks the span, pace, camera and captions.</p>
          </section>

          <section>
            <label className="field-row"><span>Title</span>
              <input className="input" value={film.title} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <div className="field-row"><span>Shape</span>
              <div className="shapes" role="group" aria-label="Shape">
                {SHAPES.map((s) => (
                  <button key={s.ratio} aria-pressed={shape === s} onClick={() => set({ width: s.w, height: s.h, keys: [] })} title={`${s.name}, ${s.w} × ${s.h}`}>
                    <i style={{ aspectRatio: `${s.w} / ${s.h}` }} />{s.ratio}
                  </button>
                ))}
              </div>
            </div>
            <label className="field-row"><span>Text</span>
              <input type="checkbox" checked={film.showText} onChange={(e) => set({ showText: e.target.checked })} />
            </label>
          </section>

          <section>
            <h3>Time <span>{scene.duration.toFixed(1)} s</span></h3>
            <div className="field-row"><span>Generations</span>
              <div className="span">
                <NumberInput label="First generation" value={film.from} min={run.firstGen} max={film.to - 1} onChange={(from) => set({ from, loop: false })} />
                <span className="dim">to</span>
                <NumberInput label="Last generation" value={film.to} min={film.from + 1} max={200_000} onChange={(to) => set({ to, loop: false })} />
              </div>
            </div>
            <label className="field-row"><span>Pace</span>
              <div className="slider">
                <input type="range" min={0} max={1} step={0.002} value={Math.log(film.gps / 2) / Math.log(120)} onChange={(e) => set({ gps: Math.round(2 * 120 ** +e.target.value) })} aria-valuetext={`${Math.round(film.gps)} generations per second`} />
                <span className="mono">{Math.round(film.gps)}/s</span>
              </div>
            </label>
            <label className="field-row" title="Begin at an easy pace and gather speed"><span>Slow start</span>
              <input type="checkbox" checked={film.slowStart} disabled={film.loop} onChange={(e) => set({ slowStart: e.target.checked })} />
            </label>
            <label className="field-row" title={cycle ? 'The end leads back into the beginning without a cut' : 'Only a board that already repeats at the first generation can loop'}><span>Loop</span>
              <input
                type="checkbox" checked={film.loop} disabled={!cycle}
                onChange={(e) => {
                  if (!e.target.checked) { set({ loop: false }); return; }
                  const to = film.from + cycle! * Math.max(1, Math.round((film.to - film.from) / cycle!));
                  set({ loop: true, to, keys: [] });
                }}
              />
            </label>
          </section>

          <section>
            <h3>Camera</h3>
            {film.keys.length === 0 ? (
              <>
                <div className="seg wide" role="group" aria-label="Framing">
                  <button aria-pressed={film.framing === 'fit'} onClick={() => set({ framing: 'fit' })}>Show everything</button>
                  <button aria-pressed={film.framing === 'action'} onClick={() => set({ framing: 'action' })}>Let ships go</button>
                </div>
                <p className="hint">Drag or scroll the picture to place the camera yourself.</p>
              </>
            ) : (
              <>
                {film.keys.map((k) => (
                  <div key={k.gen} className="key-row">
                    <button className="mono" onClick={() => seek(scene.timeOf(k.gen))}>gen {fmt(k.gen)}</button>
                    <span className="dim">{fmt(Math.round(k.across))} cells across</span>
                    <button className="btn ghost icon" onClick={() => set({ keys: film.keys.filter((x) => x !== k) })} aria-label={`Remove camera key at ${k.gen}`}><X className="icon" /></button>
                  </div>
                ))}
                <button className="btn" onClick={() => set({ keys: [] })}>Back to automatic</button>
              </>
            )}
          </section>

          <section>
            <h3>Captions</h3>
            {film.captions.map((c) => {
              const edit = (patch: Partial<typeof c>) => set({ captions: film.captions.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) });
              return (
                <div key={c.id} className="caption-row">
                  <textarea className="input" rows={2} value={c.text} aria-label="Caption text" onFocus={() => seek(scene.timeOf(c.from) + 0.6)} onChange={(e) => edit({ text: e.target.value })} />
                  <div className="span">
                    <NumberInput label="Caption from" value={c.from} min={film.from} max={c.to} onChange={(from) => edit({ from })} />
                    <span className="dim">to</span>
                    <NumberInput label="Caption to" value={c.to} min={c.from} max={film.to} onChange={(to) => edit({ to })} />
                    <button className="btn ghost icon" onClick={() => set({ captions: film.captions.filter((x) => x.id !== c.id) })} aria-label="Remove caption"><Trash2 className="icon" /></button>
                  </div>
                </div>
              );
            })}
            <button className="btn" onClick={() => {
              const from = Math.min(film.to - 1, Math.floor(scene.genAt(now)));
              set({ captions: [...film.captions, { id: crypto.randomUUID(), from, to: Math.min(film.to, from + Math.ceil(film.gps * 3)), text: 'New caption' }].sort((a, b) => a.from - b.from) });
            }}><Plus className="icon" /> Caption here</button>
          </section>
        </div>
      </aside>

      <div className="film-render">
        {busy && (
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={scene.frames} aria-valuenow={progress}>
            <i style={{ width: `${(progress / scene.frames) * 100}%` }} />
          </div>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
        {busy ? (
          <>
            <button className="btn" onClick={() => renderJob.current?.abort()}>Cancel</button>
            <p className="hint mono">frame {progress} of {scene.frames}</p>
          </>
        ) : (
          <>
            {file
              ? <a className="btn primary" href={file.url} download={file.filename}><Download className="icon" /> Download</a>
              : <button className="btn primary" onClick={render} disabled={!ready || directing !== null || film.to > run.lastGen}>Render film</button>}
            <select className="select" aria-label="File format" value={format} onChange={(e) => setFormat(e.target.value as FilmFormat)}>
              <option value="mp4" disabled={can?.mp4 === false}>MP4</option>
              <option value="webm" disabled={can?.webm === false}>Transparent WebM</option>
              <option value="png">PNG frames</option>
              <option value="png-clear">Transparent PNGs</option>
            </select>
            {file && <p className="hint wide-hint">{file.filename}, {(file.blob.size / 1e6).toFixed(1)} MB, rendered in {(file.took / 1000).toFixed(0)} s{format === 'mp4' && film.sound && can?.sound.mp4 === 'opus' ? '. The sound is Opus, which QuickTime cannot play' : ''}</p>}
          </>
        )}
      </div>
    </div>
  );
}

/** One audio output for the page; browsers want it made after a click, and only a few of them. */
let speaker: AudioContext | null = null;

/** The film's sound, remade shortly after the film changes; the old one plays on until then. */
function useSound(scene: FilmScene, on: boolean): { play: (from: number) => () => void } | null {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  useEffect(() => {
    if (!on) { setBuffer(null); return; }
    const job = new AbortController();
    const wait = setTimeout(() => { filmSound(scene, job.signal).then((s) => setBuffer(toBuffer(s)), () => { }); }, 200);
    return () => { clearTimeout(wait); job.abort(); };
  }, [scene, on]);
  return useMemo(() => buffer && {
    play(from) {
      speaker ??= new AudioContext();
      speaker.resume();
      const source = speaker.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(speaker.destination);
      source.start(0, from % buffer.duration);
      return () => source.stop();
    },
  }, [buffer]);
}

/** A number that commits on Enter or blur, so half-typed values never reach the film. */
function NumberInput({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const v = Math.max(min, Math.min(max, Math.round(Number(draft))));
    if (draft.trim() === '' || !Number.isFinite(v)) { setDraft(String(value)); return; }
    setDraft(String(v));
    if (v !== value) onChange(v);
  };
  return <input className="input mono" inputMode="numeric" aria-label={label} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); }} />;
}
