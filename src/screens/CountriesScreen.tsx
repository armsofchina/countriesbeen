import { useMemo, useState } from 'react';
import { DESTINATIONS, STATS } from '../data/reference';
import { useStore, summarize } from '../state/store';
import { matchesFilter, sortDestinations, type ListFilter, type ListSort } from '../lib/list';
import { buildSearchIndex, searchDestinations } from '../lib/search';
import { fmtInt } from '../lib/format';
import { StatusToggles } from '../components/StatusToggles';
import { PasteVisited } from '../components/PasteVisited';
import { IconShare, flagEmoji } from '../components/Icons';

const INDEX = buildSearchIndex(DESTINATIONS);
const popOf = (id: string) => STATS.countries[id]?.pop ?? null;

export function CountriesScreen({ onOpen, onShare }: { onOpen: (id: string) => void; onShare: () => void }) {
  const travel = useStore((s) => s.travel);
  const [filter, setFilter] = useState<ListFilter>('all');
  const [sort, setSort] = useState<ListSort>('name-asc');
  const [q, setQ] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const sum = summarize(travel);
  const counts: Record<ListFilter, number> = { all: sum.total, visited: sum.visited, want: sum.want, unvisited: sum.total - sum.visited };

  const rows = useMemo(() => {
    const core = DESTINATIONS.filter((d) => d.core);
    let base = core;
    if (q.trim()) {
      // Search covers every destination regardless of the current filter.
      const ids = new Set(searchDestinations(INDEX, q, 250).map((h) => h.id));
      base = core.filter((d) => ids.has(d.id));
    } else base = core.filter((d) => matchesFilter(travel[d.id], filter));
    return sortDestinations(base, sort, popOf);
  }, [travel, filter, sort, q]);

  return (
    <div className="screen countries">
      <header className="screen-head">
        <p className="eyebrow">Your list</p>
        <h1>Countries</h1>
        <p className="lede">{sum.visited} of {sum.total} visited · {sum.want} on your wish list</p>
        <button type="button" className="secondary small head-action" onClick={onShare}><IconShare size={16} /> Share my map</button>
      </header>
      <details className="paste-panel" open={pasteOpen} onToggle={(e) => setPasteOpen((e.target as HTMLDetailsElement).open)}>
        <summary>Paste a list of visited countries</summary>
        <PasteVisited onDone={() => setPasteOpen(false)} />
      </details>
      <div className="list-controls">
        <label className="sr-only" htmlFor="list-q">Filter countries by name</label>
        <input id="list-q" type="search" placeholder="Search all 197 destinations" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
        <div className="chips" role="radiogroup" aria-label="Show">
          {(['all', 'visited', 'want', 'unvisited'] as ListFilter[]).map((f) => (
            <button key={f} type="button" role="radio" aria-checked={filter === f} className={`chip${filter === f ? ' on' : ''}`} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : f === 'visited' ? 'Visited' : f === 'want' ? 'Want to visit' : 'Unvisited'} <span className="count">{counts[f]}</span>
            </button>
          ))}
        </div>
        <label className="sort">Sort
          <select value={sort} onChange={(e) => setSort(e.target.value as ListSort)}>
            <option value="name-asc">Name A–Z</option>
            <option value="name-desc">Name Z–A</option>
            <option value="pop-desc">Population: high to low</option>
            <option value="pop-asc">Population: low to high</option>
          </select>
        </label>
      </div>
      {q.trim() && filter !== 'all' && <p className="small muted">Showing matches from all destinations (filter ignored while searching).</p>}
      <p className="small muted" aria-live="polite">{rows.length} shown</p>
      <ul className="country-list">
        {rows.map((d) => {
          const pop = popOf(d.id);
          return (
            <li key={d.id}>
              <button type="button" className="country-name" onClick={() => onOpen(d.id)}>
                <span className="row-flag" aria-hidden="true">{flagEmoji(d.iso2)}</span>
                <span className="row-text">
                  <span className="row-name">{d.name}</span>
                  <span className="row-sub">{pop != null ? `${fmtInt(pop)} people` : 'Population not available'}</span>
                </span>
              </button>
              <StatusToggles id={d.id} compact />
            </li>
          );
        })}
      </ul>
      {rows.length === 0 && <p className="muted">No countries match.</p>}
    </div>
  );
}
