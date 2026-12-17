import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { feature } from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import { DEST_BY_ID, GEO_META, loadGeometry } from './data/reference';
import { summarize, updatePref, useStore } from './state/store';
import { useIsDesktop, useReducedMotion } from './lib/hooks';
import { CountryPanel, LEGACY_TABS, TAB_VALUES, type Tab } from './components/CountryPanel';
import { FirstRun } from './components/FirstRun';
import { SearchBox } from './components/SearchBox';
import { Legend, SummaryBar } from './components/Summary';
import { LabelToggle } from './components/LabelToggle';
import { CitiesToggle } from './components/CitiesToggle';
import type { CityMode } from './shared/cities';
import { PLACE_COUNTRIES, TERRITORY_PLACE } from './shared/places';
import { OfflineBadge } from './components/OfflineBadge';
import { Toasts } from './components/Toasts';
import { CountriesScreen } from './screens/CountriesScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { AboutScreen } from './screens/AboutScreen';
import FlatMap from './components/FlatMap';
import type { CountryFeature, FocusRequest } from './components/GlobeView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { IconGlobe, IconList, IconSliders } from './components/Icons';
import { ShareDialog } from './components/ShareDialog';
import { SharedScreen } from './screens/SharedScreen';

const GlobeView = lazy(() => import('./components/GlobeView'));
/** Share of the globe's height covered by the minimised country bar on phones. */
const MINI_BAR_FRACTION = 0.12;

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

export default function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const desktop = useIsDesktop();
  const reducedMotion = useReducedMotion();
  const travel = useStore((s) => s.travel);
  const showDisputed = useStore((s) => s.prefs.ui.showDisputed);
  const showLabels = useStore((s) => s.prefs.ui.showLabels);
  const toggleLabels = useCallback(() => updatePref('ui', (ui) => ({ ...ui, showLabels: !ui.showLabels })), []);
  const cityMode = useStore((s) => s.prefs.ui.cities);
  const setCityMode = useCallback((cities: CityMode) => updatePref('ui', (ui) => ({ ...ui, cities })), []);
  const ready = useStore((s) => s.ready);
  const introDone = useStore((s) => !!s.prefs.flags.introDone);
  const [features, setFeatures] = useState<CountryFeature[] | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(() => (webglAvailable() ? null : 'WebGL is not available on this device or browser.'));
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  // Phones: a chosen country opens as a full-screen page; "Show on globe" minimises it to a small bar.
  const [expanded, setExpanded] = useState(true);
  const [territory, setTerritory] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [webgl] = useState(webglAvailable);

  const selectedRaw = params.get('country');
  const selectedId = selectedRaw && DEST_BY_ID.has(selectedRaw) ? selectedRaw : null;
  const tabRaw = params.get('tab');
  const tab: Tab = tabRaw ? (TAB_VALUES as string[]).includes(tabRaw) ? tabRaw as Tab : LEGACY_TABS[tabRaw] ?? 'overview' : 'overview';
  const onGlobe = location.pathname === '/';

  // A deep link such as /?country=jpn is an explicit selection: frame it once.
  const deepLinkDone = useRef(false);
  useEffect(() => {
    if (deepLinkDone.current || !features || !selectedId || !onGlobe) return;
    deepLinkDone.current = true;
    const t = window.setTimeout(() => setFocus((f) => ({ id: selectedId, seq: (f?.seq ?? 0) + 1, sheetFraction: 0 })), 300);
    return () => window.clearTimeout(t);
  }, [features, selectedId, onGlobe, desktop]);

  useEffect(() => {
    loadGeometry().then((topo) => {
      const t = topo as Topology<{ countries: GeometryCollection<{ gid: string }> }>;
      const fc = feature(t, t.objects.countries) as unknown as { features: CountryFeature[] };
      setFeatures(fc.features);
    }, (e: Error) => setGeoError(e.message));
  }, []);

  const select = useCallback((id: string, opts: { focus?: boolean; tab?: Tab; toGlobe?: boolean } = {}) => {
    const next = new URLSearchParams(params);
    next.set('country', id);
    if (opts.tab) next.set('tab', opts.tab);
    else if (next.get('country') !== selectedId) next.delete('tab');
    setTerritory(null);
    // A full-screen page on phones, except "Show on globe", which keeps the globe in view.
    setExpanded(!opts.toGlobe);
    if (opts.toGlobe && location.pathname !== '/') navigate({ pathname: '/', search: `?${next}` });
    else setParams(next);
    // Centre the country; with the small bar showing, centre it in the space above the bar.
    if (opts.focus) setFocus((f) => ({ id, seq: (f?.seq ?? 0) + 1, sheetFraction: desktop || !opts.toGlobe ? 0 : MINI_BAR_FRACTION }));
  }, [params, selectedId, setParams, navigate, location.pathname, desktop]);

  const close = useCallback(() => {
    const next = new URLSearchParams(params);
    next.delete('country');
    next.delete('tab');
    setParams(next);
    setExpanded(true);
  }, [params, setParams]);

  const setTab = (t: Tab) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };

  // First run: nothing marked yet. Once anything is marked the intro is retired for good,
  // so un-marking a single country later never brings it back.
  const sum = summarize(travel);
  const anyMarked = sum.visited + sum.want > 0;
  useEffect(() => {
    if (ready && anyMarked && !introDone) updatePref('flags', (f) => ({ ...f, introDone: true }));
  }, [ready, anyMarked, introDone]);
  const showIntro = ready && !anyMarked && !introDone;
  const dismissIntro = useCallback(() => updatePref('flags', (f) => ({ ...f, introDone: true })), []);
  const findCountry = useCallback(() => document.getElementById('globe-search')?.focus(), []);

  const territoryInfo = territory ? GEO_META.territories[territory] : null;
  /** Hong Kong, Puerto Rico…: territories that are ticked off in their country's Provinces or States tab. */
  const territoryPlace = territory && territoryInfo?.sovereign && territoryInfo.sovereign in PLACE_COUNTRIES ? TERRITORY_PLACE[territory] : undefined;
  const panelOpen = !!selectedId;

  const stage = useMemo(() => {
    if (geoError) return <p className="gap stage-msg">Map data could not be loaded ({geoError}). Use the Countries list.</p>;
    if (!features) return <p className="muted stage-msg">Preparing globe…</p>;
    if (fallback) return <FlatMap features={features} travel={travel} selectedId={selectedId} reason={fallback} onSelect={(id) => select(id)} onTerritory={setTerritory} />;
    return (
      <ErrorBoundary onError={(e) => setFallback(`The 3D globe failed to start (${e.message}).`)}>
        <Suspense fallback={<p className="muted stage-msg">Loading 3D globe…</p>}>
          <GlobeView
            features={features}
            travel={travel}
            selectedId={selectedId}
            focus={focus}
            visible={onGlobe}
            covered={panelOpen && expanded && !desktop}
            reducedMotion={reducedMotion}
            showDisputed={showDisputed}
            onSelect={(id) => select(id)}
            onTerritory={setTerritory}
            onFailure={(r) => setFallback(r)}
            showLabels={showLabels}
            cityMode={cityMode}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }, [geoError, features, fallback, travel, selectedId, focus, onGlobe, panelOpen, expanded, desktop, reducedMotion, showDisputed, showLabels, cityMode, select]);

  return (
    <div className={`app ${panelOpen ? 'panel-open' : ''}${panelOpen && !expanded && !desktop ? ' panel-mini' : ''} ${desktop ? 'desktop' : 'mobile'}${showIntro ? ' first-run-on' : ''}`}>
      <a href="#main" className="skip-link">Skip to content</a>
      <div className="layout">
        <main id="main" className="main">
          <div className="globe-stage" hidden={!onGlobe} aria-hidden={!onGlobe}>
            <div className="globe-top">
              <header className="brand-row">
                <div className="brand">
                  <img src="/favicon.svg" alt="" width={30} height={30} />
                  <span className="brand-name">Country Tracker</span>
                </div>
                <OfflineBadge />
              </header>
              <SearchBox inputId="globe-search" onPick={(id) => select(id, { focus: true })} />
              <div className="summary-row">
                {!showIntro && <SummaryBar />}
                {features && !fallback && !geoError && (
                  <div className="layer-toggles">
                    <CitiesToggle mode={cityMode} onChange={setCityMode} />
                    <LabelToggle on={showLabels} onToggle={toggleLabels} />
                  </div>
                )}
              </div>
            </div>
            {stage}
            {showIntro ? (
              <FirstRun onFind={findCountry} onPaste={() => navigate('/countries', { state: { paste: true } })} onDismiss={dismissIntro} />
            ) : (
              <div className="globe-bottom">
                <Legend showDisputed={showDisputed} />
              </div>
            )}
            {territoryInfo && (
              <div className="territory-card" role="dialog" aria-label={territoryInfo.name}>
                <b>{territoryInfo.name}</b>
                <p className="small">
                  {territoryInfo.note ?? `Territory associated with ${territoryInfo.sovereign ? DEST_BY_ID.get(territoryInfo.sovereign)?.name : 'another state'}. Not counted separately among the 197 destinations.`}
                  {territoryPlace && ` You can tick it off in ${PLACE_COUNTRIES[territoryInfo.sovereign!].where}.`}
                </p>
                <div className="row">
                  {territoryInfo.sovereign && (territoryPlace
                    ? <button type="button" className="secondary" onClick={() => select(territoryInfo.sovereign!, { tab: 'provinces' })}>Open {PLACE_COUNTRIES[territoryInfo.sovereign].tab}</button>
                    : <button type="button" className="secondary" onClick={() => select(territoryInfo.sovereign!)}>Open {DEST_BY_ID.get(territoryInfo.sovereign)?.name}</button>)}
                  <button type="button" className="link" onClick={() => setTerritory(null)}>Close</button>
                </div>
              </div>
            )}
            {!ready && <p className="muted small loading-records">Loading your records…</p>}
          </div>
          {!onGlobe && (
            <div className="screen-wrap">
              <Routes>
                <Route path="/countries" element={<CountriesScreen onOpen={(id) => select(id)} />} />
                <Route path="/settings" element={<SettingsScreen onShare={() => setShareOpen(true)} />} />
                <Route path="/shared" element={<SharedScreen features={features} reducedMotion={reducedMotion} showDisputed={showDisputed} webgl={webgl} />} />
                <Route path="/about" element={<AboutScreen />} />
                <Route path="*" element={<div className="screen"><h1>Page not found</h1><p><NavLink to="/">Back to the globe</NavLink></p></div>} />
              </Routes>
            </div>
          )}
        </main>
        {selectedId && (
          <CountryPanel
            id={selectedId}
            tab={tab}
            desktop={desktop}
            expanded={expanded}
            onExpanded={setExpanded}
            onTab={setTab}
            onClose={close}
            onShowOnGlobe={() => select(selectedId, { focus: true, toGlobe: true, tab })}
          />
        )}
      </div>
      <nav className="bottom-nav" aria-label="Main">
        <NavLink to={{ pathname: '/', search: selectedId ? `?country=${selectedId}` : '' }} end className={({ isActive }) => (isActive ? 'on' : '')}><IconGlobe size={22} />Globe</NavLink>
        <NavLink to="/countries" className={({ isActive }) => (isActive ? 'on' : '')}><IconList size={22} />Countries</NavLink>
        <NavLink to="/settings" className={({ isActive }) => (isActive || location.pathname === '/about' ? 'on' : '')}><IconSliders size={22} />Settings</NavLink>
      </nav>
      {shareOpen && <ShareDialog onClose={() => setShareOpen(false)} />}
      <Toasts />
    </div>
  );
}
