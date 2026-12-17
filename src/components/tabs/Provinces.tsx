/**
 * Provinces tab (China) and States tab (US): tick off the provinces, cities and
 * states you have been to. Ticking a city ticks its province and the country too;
 * unticking a province unticks its cities. Every change can be undone from the toast.
 */
import { useId, useMemo, useState } from 'react';
import { DEST_BY_ID, loadPlaces } from '../../data/reference';
import { useAsync } from '../../lib/hooks';
import { getState, setVisitedTogether, undoLast, useStore } from '../../state/store';
import { showToast } from '../../state/toast';
import {
  PLACE_COUNTRIES, PROVINCE_KIND_LABEL, cityIdsOf, foldPlaceName, isMainPlace, placeChanges, placeProgress, provinceVisited, singleCity,
  type CountryPlaces, type PlaceCity, type Province,
} from '../../shared/places';
import { IconChevron, IconCircleCheck } from '../Icons';

const MAX_RESULTS = 40;

function useVisited(): (id: string) => boolean {
  const travel = useStore((s) => s.travel);
  return (id: string) => !!travel[id]?.visited;
}

function toggle(data: CountryPlaces, id: string, value: boolean) {
  const visited = (x: string) => !!getState().travel[x]?.visited;
  const city = data.cityById.get(id);
  const province = data.provinceById.get(city ? city.province : id)!;
  const name = city ? city.short : province.name;
  const changes = placeChanges(data, id, value, visited);
  if (!changes.length) return;
  const country = DEST_BY_ID.get(data.country)?.name ?? data.country;
  setVisitedTogether(changes, value ? `Marked ${name} as visited` : `Removed ${name} from visited`);
  const now = (x: string) => !!getState().travel[x]?.visited;
  let msg: string;
  if (value) {
    if (city) {
      const ids = cityIdsOf(province);
      msg = `${name} visited · ${ids.filter(now).length} of ${ids.length} in ${province.name}`;
    } else if (isMainPlace(province)) {
      const p = placeProgress(data, now);
      msg = `${name} visited · ${p.provinces} of ${p.provinceTotal} ${PLACE_COUNTRIES[data.country].units}`;
    } else {
      msg = `${name} visited`;
    }
    if (changes.some((c) => c.id === data.country)) msg += ` · ${country} marked as visited`;
  } else {
    const cleared = changes.filter((c) => c.id !== province.id).length;
    msg = cleared ? `${name} and its ${cleared} ${cleared === 1 ? 'city' : 'cities'} removed` : `${name} removed from visited`;
  }
  showToast(msg, { label: 'Undo', run: () => { const u = undoLast(); if (u) showToast(`Undid: ${u.label}`); } }, 6000);
}

function Check({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={on} aria-label={label} className={`pv-check${on ? ' on' : ''}`} onClick={onClick}>
      <IconCircleCheck filled={on} size={22} />
    </button>
  );
}

function CityRow({ data, c, visited, province }: { data: CountryPlaces; c: PlaceCity; visited: (id: string) => boolean; province?: Province }) {
  const on = visited(c.id);
  return (
    <li className={`pv-city${on ? ' on' : ''}`}>
      <Check on={on} label={`Visited ${c.short}`} onClick={() => toggle(data, c.id, !on)} />
      <span className="pv-text" onClick={() => toggle(data, c.id, !on)}>
        <span className="pv-name"><b>{c.short}</b>{c.type && <span className="pv-type">{c.type}</span>}{c.zh && <span className="pv-zh" lang="zh-Hans">{c.zh}</span>}</span>
        {(c.capital || province) && (
          <span className="pv-meta">{[c.capital ? 'capital' : '', province ? province.name : ''].filter(Boolean).join(' · ')}</span>
        )}
      </span>
    </li>
  );
}

function ProvinceItem({ data, p, visited, open, onOpen }: {
  data: CountryPlaces; p: Province; visited: (id: string) => boolean; open: boolean; onOpen: (v: boolean) => void;
}) {
  const listId = useId();
  const on = provinceVisited(p, visited);
  const ids = cityIdsOf(p);
  const seen = ids.filter(visited).length;
  const hasCities = PLACE_COUNTRIES[data.country].cities;
  // A municipality is one city; a US state has no city list.
  const single = singleCity(p) || !hasCities;
  const prefecture = p.cities.filter((c) => c.kind !== 'd');
  const direct = p.cities.filter((c) => c.kind === 'd');
  const meta = hasCities
    ? <>{PROVINCE_KIND_LABEL[p.kind]} · {single ? 'one city' : <><span className={seen ? 'pv-count on' : 'pv-count'}>{seen}</span> of {ids.length} cities</>}</>
    : [p.kind === 'state' ? '' : PROVINCE_KIND_LABEL[p.kind], p.capitalName ? `capital ${p.capitalName}` : ''].filter(Boolean).join(' · ');
  const text = (
    <>
      <span className="pv-name"><b>{p.name}</b>{p.zh && <span className="pv-zh" lang="zh-Hans">{p.zh}</span>}</span>
      {meta && <span className="pv-meta">{meta}</span>}
    </>
  );
  return (
    <li className={`pv-item${on ? ' on' : ''}`}>
      <div className="pv-row">
        <Check on={on} label={`Visited ${p.name}`} onClick={() => toggle(data, p.id, !on)} />
        {single ? (
          <span className="pv-text" onClick={() => toggle(data, p.id, !on)}>{text}</span>
        ) : (
          <button type="button" className="pv-open" aria-expanded={open} aria-controls={listId} onClick={() => onOpen(!open)}>
            <span className="pv-text">{text}</span>
            <IconChevron size={16} className="pv-chev" />
          </button>
        )}
      </div>
      {!single && open && (
        <div id={listId} className="pv-cities-wrap">
          <ul className="pv-cities" aria-label={`Cities in ${p.name}`}>
            {prefecture.map((c) => <CityRow key={c.id} data={data} c={c} visited={visited} />)}
          </ul>
          {direct.length > 0 && (
            <>
              <p className="pv-sub">Governed directly by {p.name}</p>
              <ul className="pv-cities" aria-label={`Places governed directly by ${p.name}`}>
                {direct.map((c) => <CityRow key={c.id} data={data} c={c} visited={visited} />)}
              </ul>
            </>
          )}
        </div>
      )}
    </li>
  );
}

function Bar({ n, total, label }: { n: number; total: number; label: string }) {
  return (
    <div className="pv-stat">
      <p><b>{n}</b> <span>of {total} {label}</span></p>
      <div className="sp-bar" role="presentation"><i style={{ width: `${total ? (n / total) * 100 : 0}%` }} /></div>
    </div>
  );
}

export function ProvincesTab({ id }: { id: string }) {
  const config = PLACE_COUNTRIES[id];
  const { data, error } = useAsync(() => loadPlaces(id), [id]);
  const visited = useVisited();
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState('');
  const q = foldPlaceName(query.trim());

  const results = useMemo(() => {
    if (!data || !q) return null;
    const provinces = data.provinces.filter((p) => foldPlaceName(p.name).includes(q) || p.zh.includes(query.trim()));
    const cities: PlaceCity[] = [];
    if (config.cities) for (const p of data.provinces) for (const c of p.cities) {
      if (foldPlaceName(c.name).includes(q) || c.zh.includes(query.trim())) cities.push(c);
    }
    // Exact names first ("xian" → Xi'an), then names that start with the search, then the rest.
    const rank = (c: PlaceCity) => { const f = foldPlaceName(c.short); return f === q ? 0 : f.startsWith(q) ? 1 : 2; };
    cities.sort((a, b) => rank(a) - rank(b) || a.short.localeCompare(b.short));
    return { provinces, cities: cities.slice(0, MAX_RESULTS), more: Math.max(0, cities.length - MAX_RESULTS) };
  }, [data, q, query, config]);

  if (error) return <p className="gap">{config.tab} could not be loaded. Try again when you’re back online.</p>;
  if (!data) return <p className="muted">Loading…</p>;
  const progress = placeProgress(data, visited);
  const prefectureLevel = data.provinces.reduce((n, p) => n + p.cities.filter((c) => c.kind !== 'd').length, 0);
  const singles = data.provinces.filter(singleCity).map((p) => p.name);
  const setOpenOne = (pid: string, v: boolean) => setOpen((s) => { const n = new Set(s); if (v) n.add(pid); else n.delete(pid); return n; });
  const find = config.cities ? `a ${config.unit} or city` : `a ${config.unit}`;
  const item = (p: Province) => <ProvinceItem key={p.id} data={data} p={p} visited={visited} open={open.has(p.id)} onOpen={(v) => setOpenOne(p.id, v)} />;
  const main = data.provinces.filter(isMainPlace);
  // D.C. first, then the territories.
  const others = data.provinces.filter((p) => !isMainPlace(p)).sort((a, b) => Number(b.kind === 'district') - Number(a.kind === 'district'));

  return (
    <div className="provinces">
      <div className="pv-progress" aria-label="Your progress">
        <Bar n={progress.provinces} total={progress.provinceTotal} label={config.units} />
        {config.cities
          ? <Bar n={progress.cities} total={progress.cityTotal} label="cities" />
          : <Bar n={progress.others} total={progress.otherTotal} label={config.others ?? ''} />}
      </div>
      <input
        type="search"
        className="pv-search"
        placeholder={`Find ${find}`}
        aria-label={`Find ${find}`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {results ? (
        <div className="pv-results" aria-live="polite">
          {results.provinces.length + results.cities.length === 0 && <p className="muted">No {config.cities ? `${config.unit} or city` : 'place'} matches “{query.trim()}”.</p>}
          {results.provinces.length > 0 && (
            <ul className="pv-list" aria-label={`Matching ${config.units}`}>
              {results.provinces.map((p) => (
                <ProvinceItem key={p.id} data={data} p={p} visited={visited} open={open.has(p.id)} onOpen={(v) => setOpenOne(p.id, v)} />
              ))}
            </ul>
          )}
          {results.cities.length > 0 && (
            <ul className="pv-cities flat" aria-label="Matching cities">
              {results.cities.map((c) => <CityRow key={c.id} data={data} c={c} visited={visited} province={data.provinceById.get(c.province)} />)}
            </ul>
          )}
          {results.more > 0 && <p className="muted small">{results.more} more — keep typing to narrow it down.</p>}
        </div>
      ) : (
        <>
          <ul className="pv-list" aria-label={config.tab}>{main.map(item)}</ul>
          {others.length > 0 && (
            <>
              <h3 className="pv-heading">{config.others}</h3>
              <ul className="pv-list" aria-label={config.others}>{others.map(item)}</ul>
            </>
          )}
        </>
      )}
      {config.cities ? (
      <p className="muted small pv-note">
        Cities are China’s {prefectureLevel} prefecture-level divisions (cities, prefectures, autonomous prefectures and
        leagues), plus the cities and counties governed directly by a province. {singles.slice(0, -1).join(', ')} and {singles.at(-1)} count
        as one city each. Taiwan is listed as its own destination. From <a href="https://www.wikidata.org/" target="_blank" rel="noopener noreferrer">Wikidata</a> (CC0);
        province shapes from <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Natural Earth</a>.
      </p>
      ) : (
        <p className="muted small pv-note">
          The 50 states, plus Washington, D.C. and the five inhabited territories, which the globe shows as territories
          of the United States. Shapes from <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Natural Earth</a>.
        </p>
      )}
    </div>
  );
}
