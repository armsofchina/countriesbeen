import { useEffect, useId, useRef, useState } from 'react';
import type { CityMode } from '../shared/cities';
import { IconCity } from './Icons';

const OPTIONS: { value: CityMode; label: string; hint: string }[] = [
  { value: 'off', label: 'Off', hint: 'No cities' },
  { value: 'capitals', label: 'Capitals', hint: 'Every country’s capital' },
  { value: 'largest', label: 'Biggest cities', hint: 'Up to 5 per country, and the capital. More appear as you zoom in.' },
];
const NAMES: Record<CityMode, string> = { off: 'off', capitals: 'capitals', largest: 'biggest cities' };

/** Globe button for the cities layer, with a small menu: Off, Capitals, Biggest cities. */
export function CitiesToggle({ mode, onChange }: { mode: CityMode; onChange: (mode: CityMode) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const choose = (m: CityMode) => { onChange(m); setOpen(false); button.current?.focus(); };
  return (
    <div className="cities-wrap" ref={ref}>
      <button ref={button} type="button" className={`label-toggle cities-toggle${mode !== 'off' ? ' on' : ''}`}
        aria-expanded={open} aria-controls={id} aria-label={`Cities on the globe: ${NAMES[mode]}`} title="Cities on the globe"
        onClick={() => setOpen(!open)}>
        <IconCity size={19} />
      </button>
      {open && (
        <div className="cities-pop" id={id} role="dialog" aria-label="Cities on the globe">
          <p className="cp-title" id={`${id}-t`}>Cities on the globe</p>
          <div role="radiogroup" aria-labelledby={`${id}-t`} className="cp-options">
            {OPTIONS.map((o) => (
              <label key={o.value} className={`cp-option${mode === o.value ? ' on' : ''}`}>
                <input type="radio" name={`${id}-mode`} value={o.value} checked={mode === o.value} onChange={() => choose(o.value)} />
                <span><b>{o.label}</b><small>{o.hint}</small></span>
              </label>
            ))}
          </div>
          <p className="cp-key" aria-hidden="true">
            <span className="ck-item"><i className="ck ck-cap" />capital</span>
            <span className="ck-item"><i className="ck ck-seat" />other seat of government</span>
            <span className="ck-item"><i className="ck ck-city" />city</span>
          </p>
        </div>
      )}
    </div>
  );
}
