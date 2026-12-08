/**
 * Read-only view of a shared map (/shared#v1.…). Everything is decoded locally
 * from the link; comparing with your own map happens on this device only.
 */
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { CORE_COUNT, DEST_BY_ID } from '../data/reference';
import { decodeShareCode, type SharedMap } from '../lib/share-code';
import { compareNames } from '../lib/text';
import type { TravelRecord } from '../lib/db';
import { restoreRecords, setFlagBatch, updatePref, useStore } from '../state/store';
import { showToast } from '../state/toast';
import { ErrorBoundary } from '../components/ErrorBoundary';
import FlatMap from '../components/FlatMap';
import type { CountryFeature } from '../components/GlobeView';
import { IconLock, flagEmoji } from '../components/Icons';

const GlobeView = lazy(() => import('../components/GlobeView'));

const byName = (a: string, b: string) => compareNames(DEST_BY_ID.get(a)?.name ?? a, DEST_BY_ID.get(b)?.name ?? b);

function Chips({ ids, tone }: { ids: string[]; tone?: 'visited' | 'want' }) {
  return (
    <ul className={`country-chips ${tone ?? ''}`}>
      {[...ids].sort(byName).map((id) => (
        <li key={id}><span aria-hidden="true">{flagEmoji(DEST_BY_ID.get(id)?.iso2 ?? '')}</span>{DEST_BY_ID.get(id)?.name ?? id}</li>
      ))}
    </ul>
  );
}

export function SharedScreen({ features, reducedMotion, showDisputed, webgl }: {
  features: CountryFeature[] | null;
  reducedMotion: boolean;
  showDisputed: boolean;
  webgl: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const myTravel = useStore((s) => s.travel);
  const showLabels = useStore((s) => s.prefs.ui.showLabels);
  const cityMode = useStore((s) => s.prefs.ui.cities);
  const [selected, setSelected] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(webgl ? null : 'WebGL is not available on this device or browser.');

  const parsed = useMemo((): { map: SharedMap | null; error: string | null } => {
    if (!location.hash || location.hash === '#') return { map: null, error: 'This link has no map in it. Ask for the full link, including everything after “#”.' };
    try {
      return { map: decodeShareCode(location.hash), error: null };
    } catch (e) {
      return { map: null, error: (e as Error).message };
    }
  }, [location.hash]);
  useEffect(() => setSelected(null), [location.hash]);

  const map = parsed.map;
  const sharedTravel = useMemo(() => {
    const t: Record<string, TravelRecord> = {};
    if (!map) return t;
    for (const id of map.visited) t[id] = { id, visited: true, wantToVisit: false, updatedAt: '' };
    for (const id of map.want ?? []) t[id] = { ...(t[id] ?? { id, visited: false, updatedAt: '' }), wantToVisit: true };
    return t;
  }, [map]);

  if (!map) {
    return (
      <div className="screen shared">
        <header className="screen-head">
          <p className="eyebrow">Shared map</p>
          <h1>Link not recognised</h1>
        </header>
        <p className="gap">{parsed.error}</p>
        <p><Link to="/" className="button secondary">Open my map</Link></p>
      </div>
    );
  }

  const visited = map.visited;
  const pct = (visited.length / CORE_COUNT) * 100;
  const mine = new Set(Object.values(myTravel).filter((r) => r.visited).map((r) => r.id));
  const both = visited.filter((id) => mine.has(id));
  const onlyThem = visited.filter((id) => !mine.has(id));
  const onlyMe = [...mine].filter((id) => !visited.includes(id) && DEST_BY_ID.get(id)?.core);
  const identical = onlyThem.length === 0 && onlyMe.length === 0 && visited.length > 0;

  const addToMine = () => {
    const before = setFlagBatch(onlyThem, 'visited', true);
    showToast(`Added ${before.length} ${before.length === 1 ? 'country' : 'countries'} to your map`, { label: 'Undo', run: () => restoreRecords(before) }, 9000);
  };

  const sel = selected ? DEST_BY_ID.get(selected) : null;
  const selShared = selected ? sharedTravel[selected] : undefined;

  return (
    <div className="screen shared">
      <header className="screen-head">
        <p className="eyebrow">Shared map</p>
        <h1>{visited.length} {visited.length === 1 ? 'country' : 'countries'} visited</h1>
        <p className="lede">{pct.toFixed(1)}% of the {CORE_COUNT} destinations{map.want ? ` · ${map.want.length} on their wish list` : ''}</p>
      </header>

      <div className="shared-globe">
        {!features ? <p className="muted stage-msg">Preparing globe…</p> : fallback ? (
          <FlatMap features={features} travel={sharedTravel} selectedId={selected} reason={fallback} onSelect={setSelected} onTerritory={() => undefined} />
        ) : (
          <ErrorBoundary onError={(e) => setFallback(`The 3D globe failed to start (${e.message}).`)}>
            <Suspense fallback={<p className="muted stage-msg">Loading 3D globe…</p>}>
              <GlobeView
                features={features}
                travel={sharedTravel}
                selectedId={selected}
                focus={null}
                visible
                reducedMotion={reducedMotion}
                showDisputed={showDisputed}
                onSelect={setSelected}
                onTerritory={() => setSelected(null)}
                onFailure={(r) => setFallback(r)}
                reservedHeight={40}
                exposeTestHook={false}
                showLabels={showLabels}
                onToggleLabels={() => updatePref('ui', (ui) => ({ ...ui, showLabels: !ui.showLabels }))}
                cityMode={cityMode}
                onCityMode={(cities) => updatePref('ui', (ui) => ({ ...ui, cities }))}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {sel && (
          <div className="shared-pick" role="status">
            <span className="sr-flag" aria-hidden="true">{flagEmoji(sel.iso2)}</span>
            <span className="shared-pick-text">
              <b>{sel.name}</b>
              <small>{selShared?.visited ? 'Visited' : selShared?.wantToVisit ? 'On their wish list' : 'Not visited'}</small>
            </span>
            <button type="button" className="secondary small" onClick={() => navigate(`/countries?country=${sel.id}`)}>Details</button>
          </div>
        )}
      </div>

      <section>
        <h2>{mine.size ? 'Compare with your map' : 'Start your own map'}</h2>
        <p className="small muted">{mine.size ? 'Worked out on this device only. Your own countries aren’t sent anywhere.' : 'You haven’t marked any countries on this device yet. Start from this list, or open the globe and build your own.'}</p>
        {!mine.size ? null : identical ? (
          <p className="ok-text">Your map matches this one exactly, so your share link is this same link.</p>
        ) : (
          <div className="compare-stats">
            <div><b>{both.length}</b><span>visited by both of you</span></div>
            <div><b>{onlyThem.length}</b><span>only on this map</span></div>
            <div><b>{onlyMe.length}</b><span>only on yours</span></div>
          </div>
        )}
        <div className="row">
          {onlyThem.length > 0 && <button type="button" className="primary" onClick={addToMine}>{mine.size ? `Add ${onlyThem.length} to my visited countries` : `Add these ${onlyThem.length} to my map`}</button>}
          <Link to="/" className="button secondary">Open my map</Link>
        </div>
      </section>

      <section>
        <h2>Visited ({visited.length})</h2>
        {visited.length ? <Chips ids={visited} tone="visited" /> : <p className="muted">No countries in this map yet.</p>}
        {map.want && (
          <>
            <h3>Want to visit ({map.want.length})</h3>
            {map.want.length ? <Chips ids={map.want} tone="want" /> : <p className="muted">Their wish list is empty.</p>}
          </>
        )}
      </section>

      <p className="privacy-inline small"><IconLock size={14} /> This shared map contains only a list of countries: no name, account or location. Anyone with exactly the same countries has this same link.</p>
    </div>
  );
}
