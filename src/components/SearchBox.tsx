/** Country search combobox: offline, accent/case-insensitive, aliases, all destinations. */
import { useId, useMemo, useState } from 'react';
import { DESTINATIONS, DEST_BY_ID } from '../data/reference';
import { IconClose, IconSearch, flagEmoji } from './Icons';
import { buildSearchIndex, searchDestinations } from '../lib/search';

const INDEX = buildSearchIndex(DESTINATIONS);

export function SearchBox({ onPick, placeholder = 'Search 197 countries', inputId }: { onPick: (id: string) => void; placeholder?: string; inputId?: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const fieldId = inputId ?? `${listId}-input`;
  const hits = useMemo(() => searchDestinations(INDEX, q, 8), [q]);

  const pick = (id: string) => {
    onPick(id);
    setQ('');
    setOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  return (
    <div className="searchbox">
      <label className="sr-only" htmlFor={fieldId}>Search countries</label>
      <IconSearch className="search-ic" size={18} />
      {q && (
        <button type="button" className="search-clear" aria-label="Clear search" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(''); setOpen(false); }}>
          <IconClose size={16} />
        </button>
      )}
      <input
        id={fieldId}
        type="search"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && hits[active] ? `${listId}-${hits[active].id}` : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, hits.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); pick(hits[active].id); }
          else if (e.key === 'Escape') { setOpen(false); }
        }}
      />
      {open && q && (
        <ul id={listId} role="listbox" className="search-results">
          {hits.length === 0 && <li className="empty" role="option" aria-selected={false} aria-disabled="true">No matching country</li>}
          {hits.map((h, i) => (
            <li
              key={h.id}
              id={`${listId}-${h.id}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(h.id); }}
            >
              <span className="sr-flag" aria-hidden="true">{flagEmoji(DEST_BY_ID.get(h.id)?.iso2 ?? '')}</span>
              <span className="sr-text">
                <span>{h.name}</span>
                <small>{h.matched ? `matches “${h.matched}”` : DEST_BY_ID.get(h.id)?.subregion ?? ''}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
