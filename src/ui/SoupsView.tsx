import { useSyncExternalStore } from 'react';
import { Pause, Play } from 'lucide-react';
import { extendRun } from '../core/extend.ts';
import { RULE_PRESETS, ruleEquals, ruleFromPreset, ruleToString } from '../core/life.ts';
import { CURVE, type Find, type Soup, type SoupKind } from '../soups/examine.ts';
import { BIN, type Hunt } from '../soups/hunt.ts';
import type { Studio } from '../state/studio.ts';
import { fmt } from './hooks.ts';
import { Thumb } from './Thumb.tsx';

export function SoupsView({ studio, hunt }: { studio: Studio; hunt: Hunt }) {
  const s = useSyncExternalStore(hunt.subscribe, hunt.getState);
  const { kind } = s;
  const change = (patch: Partial<SoupKind>) => hunt.setKind({ ...kind, ...patch });
  const load = (seed: number) => { studio.soup({ seed, ...kind }); studio.setMode('board'); };

  /** Play it at a pace that tells the whole story in about a minute. */
  const watch = (soup: Soup) => {
    load(soup.seed);
    studio.setSpeed(Math.max(studio.getState().speed, soup.lifespan / 60));
    studio.play();
  };
  /** Replay the soup up to the moment the object was seen, and point at it. */
  const visit = async (f: Find) => {
    load(f.seed);
    const { run } = studio.getState();
    await extendRun(run, f.gen);
    if (studio.getState().run === run) studio.showAt(f.gen, f.box);
  };
  const longest = s.best.find((b) => b.fate !== 'grows');

  return (
    <div className="soups">
      <aside className="panel soups-side" aria-label="Search settings">
        <section>
          <button className="btn primary wide" onClick={() => (s.running ? hunt.stop() : hunt.start())}>
            {s.running ? <Pause className="icon" fill="currentColor" /> : <Play className="icon" fill="currentColor" />} {s.running ? 'Pause' : s.checked ? 'Continue' : 'Start searching'}
          </button>
          <p className="hint">Fills a square at random, runs it until it settles, and writes down what is left. Then the next one. It carries on while you use the board.</p>
        </section>
        <section>
          <div className="field-row"><span>Square</span>
            <div className="seg wide" role="group" aria-label="Size of the square">
              {[16, 32].map((size) => <button key={size} aria-pressed={kind.size === size} onClick={() => { if (size !== kind.size) change({ size }); }}>{size} × {size}</button>)}
            </div>
          </div>
          <label className="field-row" title="Symmetric starts leave rarer things behind"><span>Mirrored</span>
            <input type="checkbox" checked={kind.symmetric} onChange={(e) => change({ symmetric: e.target.checked })} />
          </label>
          <label className="field-row"><span>Rule</span>
            <select className="select" value={RULE_PRESETS.find((p) => ruleEquals(ruleFromPreset(p), kind.rule))!.id} onChange={(e) => change({ rule: ruleFromPreset(RULE_PRESETS.find((p) => p.id === e.target.value)!) })}>
              {RULE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}, {ruleToString(ruleFromPreset(p))}</option>)}
            </select>
          </label>
        </section>
        {s.checked > 0 && <section className="readout">
          <div className="gen-value">{fmt(s.checked)}</div>
          <p className="hint">soups{s.running && s.rate ? `, ${fmt(Math.round(s.rate))} a second` : ''}</p>
          <dl>
            <div><dt>Longest life</dt><dd>{longest ? fmt(longest.lifespan) : '–'}</dd></div>
            <div><dt>Objects left</dt><dd>{fmt(s.objects)}</dd></div>
            <div><dt>Died out</dt><dd>{fmt(s.fates.dies)}</dd></div>
            <div><dt>Grow forever</dt><dd>{fmt(s.fates.grows)}</dd></div>
          </dl>
          {s.fates.open > 0 && <p className="hint">{fmt(s.fates.open)} were given up on, still changing.</p>}
        </section>}
        {s.checked > 0 && <section>
          <h3>How long they last</h3>
          <Spread bins={s.spread} />
        </section>}
      </aside>

      <section className="soups-list" aria-label="Longest lives">
        <h2>Longest lives</h2>
        {!s.best.length && <p className="empty">{s.running ? 'The first ones are still running.' : 'Most soups settle within a couple of thousand generations. The ones that hold out show up here.'}</p>}
        {s.best.map((b) => (
          <button key={b.seed} className="soup" onClick={() => watch(b)} title="Watch it on the board">
            <span className="soup-life">{b.fate === 'grows' ? 'forever' : fmt(b.lifespan)}</span>
            <Curve values={b.curve} />
            <span className="soup-about"><b>Soup {b.seed}</b>{b.fate === 'grows' ? 'never stops growing' : b.fate === 'dies' ? 'nothing left' : `${fmt(b.left)} cells left`}</span>
          </button>
        ))}
      </section>

      <section className="soups-list" aria-label="What they left behind">
        <h2>What they left behind</h2>
        {!s.finds.length && <p className="empty">Every kind of object that turns up is counted here, the rarest at the top.</p>}
        {s.finds.slice(0, 80).map((f) => (
          <button key={f.id} className="find" onClick={() => visit(f)} title="Show the first one on the board">
            <Thumb rows={f.shape} />
            <span className="find-name">{f.label}</span>
            <span className="dim">{f.detail}</span>
            <span className="mono">{fmt(f.count)}</span>
          </button>
        ))}
      </section>
    </div>
  );
}

function Curve({ values }: { values: number[] }) {
  const top = Math.max(1, ...values);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (CURVE - 1)) * 100).toFixed(1)} ${(27 - (v / top) * 25).toFixed(1)}`).join('');
  return <svg className="soup-curve" viewBox="0 0 100 28" preserveAspectRatio="none" aria-hidden="true"><path d={`${d}V28H0Z`} className="tl-area" /><path d={d} className="tl-line" vectorEffect="non-scaling-stroke" /></svg>;
}

/** Soups by lifespan. The scale is logarithmic, or the rare long ones would not show at all. */
function Spread({ bins }: { bins: number[] }) {
  const top = Math.log1p(Math.max(9, ...bins));
  const w = 100 / bins.length;
  const ticks = [0, 5000, 10_000];
  return (
    <figure className="spread">
      <svg viewBox="0 0 100 60" preserveAspectRatio="none" aria-hidden="true">
        {bins.map((n, i) => n > 0 && <rect key={i} x={i * w + 0.25} width={w - 0.5} y={60 - (Math.log1p(n) / top) * 58} height={(Math.log1p(n) / top) * 58}><title>{`${fmt(n)} between ${fmt(i * BIN)} and ${i === bins.length - 1 ? 'the longest' : fmt((i + 1) * BIN)}`}</title></rect>)}
      </svg>
      <figcaption>{ticks.map((t) => <span key={t}>{fmt(t)}{t === 10_000 ? '+' : ''}</span>)}</figcaption>
      <p className="hint">generations, counted on a log scale</p>
    </figure>
  );
}
