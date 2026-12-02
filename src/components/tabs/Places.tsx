/** Attraction and historical/religious site lists (bundled, offline). */
import { useMemo, useState } from 'react';
import { loadAttractions } from '../../data/reference';
import { useAsync } from '../../lib/hooks';
import { fmtInt } from '../../lib/format';
import type { AttractionsFile, Place } from '../../data/types';

const CAT_LABEL: Record<string, string> = {
  museum: 'Museum', nationalPark: 'National park', nature: 'Nature', park: 'Park & garden',
  landmark: 'Landmark', neighbourhood: 'Neighbourhood & street', archaeological: 'Archaeological site',
  historical: 'Historical', religious: 'Religious',
};

function PlaceItem({ p, qid, pos, checked }: { p: Place; qid: string; pos: number; checked: string }) {
  return (
    <li className="place">
      <div className="place-pos" aria-label={`Position ${pos} in this list`}>{pos}</div>
      <div className="place-body">
        <h4>{p.n}</h4>
        {p.loc && <p className="muted">{p.loc}</p>}
        <div className="badges">
          {p.wh && (
            <a className="badge unesco" href={`https://whc.unesco.org/en/list/${encodeURIComponent(p.wh)}`} target="_blank" rel="noopener noreferrer"
              title="Verified via the place's UNESCO World Heritage ID">UNESCO World Heritage</a>
          )}
          {p.cat.map((c) => <span key={c} className={`badge cat-${c}`}>{CAT_LABEL[c] ?? c}</span>)}
        </div>
        <p>{p.d}</p>
        {(p.rel || p.per) && (
          <p className="muted small">{[p.rel ? `Tradition: ${p.rel}` : null, p.per].filter(Boolean).join(' · ')}</p>
        )}
        <details className="place-meta">
          <summary>Popularity &amp; sources</summary>
          <ul>
            <li>Popularity signal: {fmtInt(p.pv)} English Wikipedia page views in the 60 days before {checked} (app-calculated rank).</li>
            <li>Traveller rating and review count: not available (no openly licensed rating source for offline use).</li>
            <li>Popularity data checked: {checked}</li>
            {p.wh && <li>UNESCO World Heritage ID {p.wh} (verified identifier; not used for ranking).</li>}
            <li>
              Sources:{' '}
              {p.wp && <><a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(p.wp.replace(/ /g, '_'))}`} target="_blank" rel="noopener noreferrer">Wikipedia</a> · </>}
              <a href={`https://www.wikidata.org/wiki/${qid}`} target="_blank" rel="noopener noreferrer">Wikidata {qid}</a>
            </li>
          </ul>
        </details>
      </div>
    </li>
  );
}

export function MethodNote({ data }: { data: AttractionsFile }) {
  return (
    <details className="method">
      <summary>Sources and ranking method</summary>
      <p><b>{String(data.method.label)}.</b> {String(data.method.scope)}</p>
      <ul>
        <li><b>Candidates:</b> {String(data.method.candidates)}.</li>
        <li><b>Ranking signal:</b> {String(data.method.signal)}. This measures online reader interest and is used as a documented proxy for popularity.</li>
        <li><b>Ratings:</b> {String(data.method.ratings)}</li>
        <li><b>UNESCO:</b> {String(data.method.unesco)} Heritage status does not affect the order.</li>
        <li><b>Descriptions:</b> {String(data.method.descriptions)}</li>
        <li>List position is the app’s order; it is not a provider’s rank or a rating. Places below {String(data.method.minimumViews)} views are omitted, so some destinations show fewer entries.</li>
        <li>Snapshot checked {data.checked}. Data: Wikidata (CC0), Wikimedia pageviews (CC0).</li>
      </ul>
    </details>
  );
}

function usePlaces(id: string, list: 'top' | 'hr') {
  const { data, error, loading } = useAsync(loadAttractions, []);
  const items = useMemo(() => {
    if (!data) return [];
    const c = data.countries[id];
    return (c?.[list] ?? []).map((q) => ({ qid: q, p: data.places[q] })).filter((x) => x.p);
  }, [data, id, list]);
  return { data, error, loading, items };
}

export function TopAttractions({ id }: { id: string }) {
  const { data, error, loading, items } = usePlaces(id, 'top');
  const [all, setAll] = useState(false);
  if (loading) return <p className="muted">Loading attractions…</p>;
  if (error || !data) return <p className="gap">Attraction data could not be loaded. {error?.message}</p>;
  const shown = all ? items : items.slice(0, 5);
  return (
    <div>
      <p className="muted small">Up to 10 popular sights · {String(data.method.label)} · checked {data.checked}</p>
      {items.length === 0 ? (
        <p className="gap">Data gap: there is not enough openly licensed evidence to rank attractions for this destination.</p>
      ) : (
        <ol className="places">{shown.map((x, i) => <PlaceItem key={x.qid} p={x.p} qid={x.qid} pos={i + 1} checked={data.checked} />)}</ol>
      )}
      {items.length > 5 && <button type="button" className="secondary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
      {items.length > 0 && items.length < 10 && <p className="muted small">Only {items.length} place(s) met the evidence threshold.</p>}
      <MethodNote data={data} />
    </div>
  );
}

export function HistoryReligion({ id }: { id: string }) {
  const { data, error, loading, items } = usePlaces(id, 'hr');
  const [filter, setFilter] = useState<'all' | 'historical' | 'religious'>('all');
  const [all, setAll] = useState(false);
  if (loading) return <p className="muted">Loading sites…</p>;
  if (error || !data) return <p className="gap">Site data could not be loaded. {error?.message}</p>;
  const filtered = items.filter((x) => filter === 'all' || x.p.cat.includes(filter));
  const shown = all ? filtered : filtered.slice(0, 5);
  return (
    <div>
      <div className="chips" role="radiogroup" aria-label="Filter sites">
        {(['all', 'historical', 'religious'] as const).map((f) => (
          <button key={f} type="button" role="radio" aria-checked={filter === f} className={`chip${filter === f ? ' on' : ''}`} onClick={() => { setFilter(f); setAll(false); }}>
            {f === 'all' ? 'All' : f === 'historical' ? 'Historical' : 'Religious'}
          </button>
        ))}
      </div>
      <p className="muted small">Up to 10 popular historical or religious sites · a site can be both · checked {data.checked}</p>
      {filtered.length === 0 ? (
        <p className="gap">Data gap: no {filter === 'all' ? '' : `${filter} `}sites met the evidence threshold for this destination.</p>
      ) : (
        <ol className="places">{shown.map((x, i) => <PlaceItem key={x.qid} p={x.p} qid={x.qid} pos={i + 1} checked={data.checked} />)}</ol>
      )}
      {filtered.length > 5 && <button type="button" className="secondary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${filtered.length}`}</button>}
      <MethodNote data={data} />
    </div>
  );
}
