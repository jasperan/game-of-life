import { useEffect, useMemo, useState } from 'react';
import { Search, Stamp, X } from 'lucide-react';
import { ANNOTATIONS, COLLECTIONS, factLabel, type Question } from '../core/annotations.ts';
import { parseRule, RULE_PRESETS, ruleEquals, ruleFromPreset, ruleProblem, ruleToString } from '../core/life.ts';
import { Thumb } from './Thumb.tsx';
import { loadLibrary, openPattern, stampPattern, type Library, type LibraryItem } from '../library.ts';
import type { Studio, StudioState } from '../state/studio.ts';

const CATEGORY: Record<string, string> = {
  'still-life': 'Still lifes', oscillator: 'Oscillators', spaceship: 'Spaceships', gun: 'Guns and circuits',
  methuselah: 'Long-lived', growth: 'Growing', machine: 'Machines',
};
const START = ['gosperglidergun', 'glider', 'rpentomino', 'pulsar', 'acorn', 'diehard', 'copperhead', 'breeder1'];

export function LeftPanel({ studio, state, onClose }: { studio: Studio; state: StudioState; onClose: () => void }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState<Question | ''>('');

  useEffect(() => { loadLibrary().then(setLibrary, () => setFailed(true)); }, []);

  const shown = useMemo((): Library => {
    if (!library) return [];
    const q = query.trim().toLowerCase();
    const every = library.flatMap(([, items]) => items);
    const match = (it: LibraryItem) => {
      const a = ANNOTATIONS[it.id];
      return `${it.name} ${it.author} ${a?.fact ? factLabel(a.fact) : ''}`.toLowerCase().includes(q);
    };
    if (topic) {
      // collections read in the order they were written, simplest first
      const order = Object.keys(ANNOTATIONS);
      const items = every.filter((it) => ANNOTATIONS[it.id]?.question === topic && match(it)).sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      return items.length ? [['', items]] : [];
    }
    const groups = library.map(([c, items]) => [CATEGORY[c] ?? c, items.filter(match)] as Library[number]).filter(([, items]) => items.length);
    return q ? groups : [['Start here', START.map((id) => every.find((it) => it.id === id)!)], ...groups];
  }, [library, query, topic]);

  const attempt = (work: Promise<void>, item: LibraryItem) => { work.catch(() => studio.notify(`Could not load ${item.name}`)); };
  const collection = COLLECTIONS.find((c) => c.id === topic);

  return (
    <aside className="panel left" aria-label="Patterns">
      <div className="panel-top">
        <div className="search">
          <Search className="icon" />
          <input className="input" type="search" placeholder="Search patterns" aria-label="Search patterns" value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="btn ghost icon drawer-close" onClick={onClose} aria-label="Close patterns"><X className="icon" /></button>
        </div>
        <select className="select" aria-label="Collection" value={topic} onChange={(e) => setTopic(e.target.value as Question | '')}>
          <option value="">All patterns</option>
          {COLLECTIONS.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select>
        {collection && <p className="blurb">{collection.blurb}</p>}
      </div>
      <div className="panel-scroll">
        {failed && <p className="empty">The pattern library could not be loaded.</p>}
        {library && !shown.length && <p className="empty">Nothing matches “{query}”.</p>}
        {shown.map(([title, items]) => (
          <section key={title} className="lib-group">
            {title && <h3>{title}</h3>}
            {items.map((item) => {
              const fact = ANNOTATIONS[item.id]?.fact;
              return (
                <div key={item.id} className="lib-item" data-current={state.patternId === item.id}>
                  <button className="lib-open" onClick={() => { attempt(openPattern(studio, item), item); onClose(); }} title={item.author ? `${item.name}, ${item.author}` : item.name}>
                    <Thumb rows={item.thumb} />
                    <span className="lib-name">{item.name}</span>
                    {fact && fact.is !== 'still' && <span className="lib-fact">{factLabel(fact)}</span>}
                  </button>
                  <button className="lib-stamp" onClick={() => { attempt(stampPattern(studio, item), item); onClose(); }} aria-label={`Place ${item.name} on the board`} title="Place on the current board">
                    <Stamp className="icon" />
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <RuleAndSoup studio={studio} state={state} />
    </aside>
  );
}

function RuleAndSoup({ studio, state }: { studio: Studio; state: StudioState }) {
  const { rule } = state.run;
  const text = ruleToString(rule);
  const [draft, setDraft] = useState(text);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setDraft(text); setError(null); }, [text]);
  const preset = RULE_PRESETS.find((p) => ruleEquals(ruleFromPreset(p), rule));

  const commit = () => {
    const parsed = parseRule(draft);
    const problem = parsed ? ruleProblem(parsed) : 'Write births and survivals like B3/S23';
    setError(problem);
    if (parsed && !problem) { studio.setRule(parsed); setDraft(ruleToString(parsed)); }
  };
  const soup = (symmetric: boolean) => studio.soup({ size: symmetric ? 64 : 48, symmetric, seed: Math.floor(Math.random() * 1e6) });

  return (
    <div className="panel-foot">
      <div className="pair">
        <select className="select" aria-label="Rule" value={preset?.id ?? ''} onChange={(e) => studio.setRule(ruleFromPreset(RULE_PRESETS.find((p) => p.id === e.target.value)!))}>
          {!preset && <option value="">Custom rule</option>}
          {RULE_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <input
          className="input mono" aria-label="Rule in B/S notation" aria-invalid={!!error} spellCheck={false} value={draft}
          onChange={(e) => { setDraft(e.target.value); setError(null); }}
          onBlur={() => { if (draft !== text) commit(); }}
          onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { setDraft(text); setError(null); } }}
        />
      </div>
      {error && <p className="problem" role="alert">{error}</p>}
      <div className="pair">
        <button className="btn" onClick={() => soup(false)}>Random soup</button>
        <button className="btn" onClick={() => soup(true)}>Mirrored soup</button>
      </div>
    </div>
  );
}
