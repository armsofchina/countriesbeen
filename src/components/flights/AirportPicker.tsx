/** Searchable airport field over the bundled directory (works offline). */
import { useEffect, useId, useMemo, useState } from 'react';
import { loadAirports, type AirportDirectory } from '../../data/reference';
import { normalizeText } from '../../lib/text';
import type { Airport } from '../../data/types';

export function airportLabel(a: Airport): string {
  return `${a.name} (${a.iata}) · ${[a.city, a.countryName].filter(Boolean).join(', ')}`;
}

export function searchAirports(dir: AirportDirectory, q: string, limit = 8): Airport[] {
  const nq = normalizeText(q);
  if (!nq) return [];
  const upper = q.trim().toUpperCase();
  const scored: { a: Airport; s: number }[] = [];
  for (const a of dir.list) {
    let s = 0;
    if (a.iata === upper) s = 100;
    else {
      const city = normalizeText(a.city);
      const name = normalizeText(a.name);
      const country = normalizeText(a.countryName);
      if (city === nq) s = 80;
      else if (city.startsWith(nq)) s = 70;
      else if (name.startsWith(nq)) s = 60;
      else if (name.split(' ').some((w) => w.startsWith(nq)) || city.split(' ').some((w) => w.startsWith(nq))) s = 50;
      else if (nq.length >= 3 && (name.includes(nq) || city.includes(nq))) s = 35;
      else if (nq.length >= 4 && country.startsWith(nq)) s = 20;
    }
    if (s) scored.push({ a, s: s + (a.type === 'L' ? 6 : a.type === 'M' ? 3 : 0) });
  }
  return scored.sort((x, y) => y.s - x.s || x.a.name.localeCompare(y.a.name)).slice(0, limit).map((x) => x.a);
}

export function AirportPicker({ label, value, onChange, describedBy }: {
  label: string;
  value: Airport | null;
  onChange: (a: Airport | null) => void;
  describedBy?: string;
}) {
  const [dir, setDir] = useState<AirportDirectory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const id = useId();
  useEffect(() => {
    loadAirports().then(setDir, (e: Error) => setError(e.message));
  }, []);
  const hits = useMemo(() => (dir ? searchAirports(dir, q) : []), [dir, q]);

  const pick = (a: Airport) => {
    onChange(a);
    setQ('');
    setOpen(false);
  };

  return (
    <div className="airport-picker">
      <label htmlFor={`${id}-in`}>{label}</label>
      {value ? (
        <div className="airport-chosen">
          <span><b>{value.iata}</b> {value.name}<br /><span className="muted small">{[value.city, value.countryName].filter(Boolean).join(', ')}</span></span>
          <button type="button" className="secondary" onClick={() => { onChange(null); setTimeout(() => document.getElementById(`${id}-in`)?.focus(), 0); }}>Change</button>
        </div>
      ) : (
        <>
          <input
            id={`${id}-in`}
            type="search"
            role="combobox"
            aria-expanded={open && hits.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-describedby={describedBy}
            aria-activedescendant={open && hits[active] ? `${id}-${hits[active].iata}` : undefined}
            placeholder={dir ? 'Airport name, city or IATA code' : 'Loading airport directory…'}
            autoComplete="off"
            value={q}
            disabled={!dir}
            onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setActive((x) => Math.min(x + 1, hits.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((x) => Math.max(x - 1, 0)); }
              else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); pick(hits[active]); }
              else if (e.key === 'Escape') setOpen(false);
            }}
          />
          {error && <p className="gap">Airport directory unavailable: {error}</p>}
          {open && q && (
            <ul id={`${id}-list`} role="listbox" className="search-results airport-results">
              {hits.length === 0 && <li className="empty" role="option" aria-selected={false} aria-disabled="true">No passenger airport found</li>}
              {hits.map((a, i) => (
                <li key={a.iata} id={`${id}-${a.iata}`} role="option" aria-selected={i === active} className={i === active ? 'active' : ''}
                  onMouseDown={(e) => { e.preventDefault(); pick(a); }}>
                  <span><b>{a.iata}</b> · {a.name}</span>
                  <small>{[a.city, a.countryName].filter(Boolean).join(', ')}</small>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
