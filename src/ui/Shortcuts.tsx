import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

const GROUPS: [string, [string[], string][]][] = [
  ['Run', [[['Space'], 'Play or pause'], [['→'], 'Forward one generation'], [['←'], 'Back one generation'], [['Shift', '→'], 'Ten at a time'], [['Home'], 'First generation'], [['J'], 'Jump far ahead']]],
  ['Board', [[['D'], 'Draw'], [['E'], 'Erase'], [['S'], 'Select'], [['H'], 'Pan'], [['F'], 'Fit the pattern'], [['G'], 'Grid'], [['A'], 'Colour by age'], [['N'], 'Neon']]],
  ['Edit', [[['Ctrl', 'Z'], 'Undo'], [['Ctrl', 'Shift', 'Z'], 'Redo'], [['Ctrl', 'S'], 'Save as RLE'], [['Delete'], 'Delete the selection'], [['R'], 'Rotate a stamp'], [['X'], 'Flip a stamp'], [['Esc'], 'Put it down']]],
  ['Go to', [[['C'], 'Film'], [['V'], 'Compare'], [['L'], 'Copy a link'], [['?'], 'This list']]],
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current!.showModal(); ref.current!.focus(); }, []);
  return (
    <dialog ref={ref} tabIndex={-1} className="shortcuts" aria-label="Keyboard shortcuts" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === ref.current) onClose(); }}>
      <header><h2>Keyboard</h2><button className="btn ghost icon" onClick={onClose} aria-label="Close"><X className="icon" /></button></header>
      <div className="shortcut-groups">
        {GROUPS.map(([title, rows]) => (
          <section key={title}>
            <h3>{title}</h3>
            {rows.map(([keys, action]) => <p key={action}><span>{action}</span><span>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span></p>)}
          </section>
        ))}
      </div>
      <p className="hint">Scroll to zoom. Drag with the right button, or hold Alt, to pan. Drop an .rle, .cells or .lif file anywhere on the board.</p>
    </dialog>
  );
}
