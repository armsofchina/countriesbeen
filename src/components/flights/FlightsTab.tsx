/**
 * Flights tab. Live searches start ONLY from the "Find cheapest flights" button.
 * Selecting a country, typing, or saving a home airport never calls the provider.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { DEST_BY_ID, loadAirports, type AirportDirectory } from '../../data/reference';
import { setPref, updatePref, useStore, type HomeAirport } from '../../state/store';
import { showToast } from '../../state/toast';
import { useOnline } from '../../lib/hooks';
import { fmtDateTime, fmtMoney } from '../../lib/format';
import { addSnapshot, deleteSnapshot, listSnapshots, pruneSnapshots, type FlightSnapshot } from '../../lib/db';
import { copyText } from '../../lib/share';
import {
  ALLIANCE_LABELS, CABIN_LABELS, CURRENCIES, STOPS_LABELS, filtersToFinishOnGoogle, googleFlightsSearchUrl,
  searchSummaryText, validateFlightRequest,
  type Alliance, type BookingOption, type Cabin, type DestinationGroup, type FlightErrorCode,
  type FlightSearchRequest, type FlightSearchResponse, type Itinerary, type MaxStops, type TripType, type ValidationIssue,
} from '../../shared/flights';
import { fillMissingDurations, sortItineraries, type ResultSort } from '../../shared/normalize';
import { localTodayIso } from '../../shared/time';
import type { Airport } from '../../data/types';
import { AirportPicker } from './AirportPicker';
import { BookingOptions, ComparisonTable, ItineraryCard, SortControl } from './FlightResults';

/** A filled-in Google Flights search for this form and the given destination airports. */
function googleFlightsLink(req: FlightSearchRequest, airports: string[]): string {
  return googleFlightsSearchUrl({
    origin: req.origin, destinationAirports: airports, departDate: req.departDate, returnDate: req.returnDate, tripType: req.tripType,
    adults: req.adults, children: req.children, cabin: req.cabin, maxStops: req.maxStops, alliance: req.alliance, currency: req.currency,
  });
}

const MAX_GROUPS = 6;

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function groupAirports(codes: string[], dir: AirportDirectory, gatewayCodes: Set<string>): DestinationGroup[] {
  const groups = new Map<string, DestinationGroup>();
  for (const code of codes) {
    const a = dir.byIata.get(code);
    if (!a) continue;
    const city = a.metro || a.city || a.name;
    const key = `${city}|${a.country}`.toLowerCase().replace(/[^a-z0-9|]+/g, '-');
    const label = gatewayCodes.has(code) ? `${city} (${a.countryName}, gateway)` : city;
    const g = groups.get(key);
    if (g) {
      if (!g.airports.includes(code)) g.airports.push(code);
    } else groups.set(key, { key, label, airports: [code] });
  }
  return [...groups.values()];
}

interface ErrorState {
  code: FlightErrorCode | 'NETWORK' | 'OFFLINE';
  message: string;
  /** Google Flights was opened in a new tab for this search. */
  opened?: boolean;
}

const ERROR_TEXT: Record<string, string> = {
  CREDENTIALS_MISSING: 'Live flight search is not configured on this deployment (no server-side provider key).',
  CREDENTIALS_INVALID: 'The flight provider rejected this deployment’s credentials.',
  QUOTA: 'The flight provider’s search quota or rate limit has been reached.',
  TIMEOUT: 'The flight provider took too long to respond.',
  PROVIDER_ERROR: 'The flight provider is unavailable right now.',
  NETWORK: 'Could not reach the flight search service.',
  OFFLINE: 'You are offline. Internet is needed to search fares or open Google Flights.',
};

export function FlightsTab({ id }: { id: string }) {
  const dest = DEST_BY_ID.get(id)!;
  const home = useStore((s) => s.prefs.homeAirport);
  const fp = useStore((s) => s.prefs.flight);
  const saved = useStore((s) => s.prefs.savedForms[id]);
  const selections = useStore((s) => s.prefs.destSelections[id]);
  const retention = useStore((s) => s.prefs.ui.snapshotRetentionDays);
  const online = useOnline();
  const [dir, setDir] = useState<AirportDirectory | null>(null);
  const [origin, setOrigin] = useState<Airport | null>(null);
  const [originTouched, setOriginTouched] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const today = localTodayIso();
  const [departDate, setDepartDate] = useState(saved?.departDate && saved.departDate >= today ? saved.departDate : addDays(today, 30));
  const [returnDate, setReturnDate] = useState(saved?.returnDate && saved.returnDate >= today ? saved.returnDate : addDays(today, 37));
  const [maxDurH, setMaxDurH] = useState<string>(saved?.maxDurationHours ? String(saved.maxDurationHours) : '');
  const [layMinH, setLayMinH] = useState<string>(saved?.layoverMinHours != null ? String(saved.layoverMinHours) : '');
  const [layMaxH, setLayMaxH] = useState<string>(saved?.layoverMaxHours != null ? String(saved.layoverMaxHours) : '');
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [result, setResult] = useState<FlightSearchResponse | null>(null);
  const [error, setError] = useState<ErrorState | null>(null);
  const [lastReq, setLastReq] = useState<FlightSearchRequest | null>(null);
  const [activeGroup, setActiveGroup] = useState<string | null>(null);
  const [sort, setSort] = useState<ResultSort>('cheapest');
  const [snapshots, setSnapshots] = useState<FlightSnapshot[]>([]);
  const [viewSnapshot, setViewSnapshot] = useState<FlightSnapshot | null>(null);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [sel, setSel] = useState<{
    groupKey: string; outbound?: Itinerary; returns?: Itinerary[]; chosenReturn?: Itinerary;
    booking?: BookingOption[]; loading?: string; error?: string;
  } | null>(null);
  const seqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => { loadAirports().then(setDir, () => setDir(null)); }, []);
  // Prefill origin from the saved home airport (never the other way round).
  useEffect(() => {
    if (dir && !originTouched && home) setOrigin(dir.byIata.get(home.iata) ?? null);
  }, [dir, home, originTouched]);
  // Status check hits our own endpoint only (no provider request).
  useEffect(() => {
    if (!online) return;
    let alive = true;
    fetch('/api/flights', { method: 'GET', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => alive && setConfigured(j && typeof j.configured === 'boolean' ? j.configured : false))
      .catch(() => alive && setConfigured(false));
    return () => { alive = false; };
  }, [online]);
  useEffect(() => {
    void pruneSnapshots(retention).then(() => listSnapshots(id)).then(setSnapshots).catch(() => setSnapshots([]));
  }, [id, retention]);
  useEffect(() => () => abortRef.current?.abort(), []);

  const suggestions = dir?.file.suggestions[id];
  const own = useMemo(() => (dir ? dir.list.filter((a) => a.dest === id).sort((a, b) => a.type.localeCompare(b.type) || a.city.localeCompare(b.city)) : []), [dir, id]);
  const gatewayCodes = useMemo(() => new Set((suggestions?.gateways ?? []).map((g) => g.iata)), [suggestions]);
  const defaultSel = useMemo(() => {
    if (!suggestions) return [];
    if (suggestions.major.length) return suggestions.major.slice(0, 3);
    return (suggestions.gateways ?? []).slice(0, 1).map((g) => g.iata);
  }, [suggestions]);
  const selected = selections ?? defaultSel;
  const groups = useMemo(() => (dir ? groupAirports(selected, dir, gatewayCodes) : []), [dir, selected, gatewayCodes]);

  const toggleAirport = (code: string) => {
    const next = selected.includes(code) ? selected.filter((c) => c !== code) : [...selected, code];
    updatePref('destSelections', (m) => ({ ...m, [id]: next }));
  };
  const setFlightPref = <K extends keyof typeof fp>(k: K, v: (typeof fp)[K]) => setPref('flight', { ...fp, [k]: v });
  const saveForm = (patch: Partial<NonNullable<typeof saved>>) => updatePref('savedForms', (m) => ({ ...m, [id]: { ...m[id], ...patch } }));

  const saveHome = () => {
    if (!origin) return;
    const h: HomeAirport = { iata: origin.iata, ident: origin.ident, name: origin.name, city: origin.city, country: origin.country, savedAt: new Date().toISOString() };
    setPref('homeAirport', h);
    setJustSaved(true);
    showToast(`Home airport saved: ${origin.name} (${origin.iata})`);
  };
  const clearHome = () => {
    setPref('homeAirport', null);
    setJustSaved(false);
    showToast('Home airport cleared');
  };

  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const buildRequest = (): FlightSearchRequest => ({
    action: 'search',
    origin: origin?.iata ?? '',
    destinations: groups.slice(0, MAX_GROUPS),
    tripType: fp.tripType,
    departDate,
    returnDate: fp.tripType === 'round_trip' ? returnDate : undefined,
    adults: fp.adults,
    children: fp.children,
    cabin: fp.cabin,
    currency: fp.currency,
    alliance: fp.alliance,
    maxStops: fp.maxStops,
    maxDurationMinutes: num(maxDurH) != null ? Math.round(num(maxDurH)! * 60) : undefined,
    layoverMinMinutes: num(layMinH) != null ? Math.round(num(layMinH)! * 60) : undefined,
    layoverMaxMinutes: num(layMaxH) != null ? Math.round(num(layMaxH)! * 60) : undefined,
  });

  async function post(req: FlightSearchRequest, signal?: AbortSignal): Promise<FlightSearchResponse> {
    const res = await fetch('/api/flights', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(req), signal });
    const type = res.headers.get('content-type') ?? '';
    if (!type.includes('application/json')) throw Object.assign(new Error(ERROR_TEXT.NETWORK), { code: 'NETWORK' });
    const body = await res.json();
    if (!body?.ok) throw Object.assign(new Error(body?.error?.message ?? ERROR_TEXT.PROVIDER_ERROR), { code: body?.error?.code ?? 'PROVIDER_ERROR' });
    const tzOf = (code: string) => dir?.byIata.get(code)?.tz ?? null;
    for (const g of body.groups as FlightSearchResponse['groups']) g.itineraries = g.itineraries.map((it) => fillMissingDurations(it, tzOf));
    return body as FlightSearchResponse;
  }

  const submit = async () => {
    const req = buildRequest();
    const found = validateFlightRequest(req, today);
    if (groups.length > MAX_GROUPS) found.push({ field: 'destinations', message: `Select at most ${MAX_GROUPS} destination cities; the first ${MAX_GROUPS} would be searched.` });
    setIssues(found);
    if (found.length) return;
    saveForm({ departDate, returnDate, maxDurationHours: num(maxDurH), layoverMinHours: num(layMinH), layoverMaxHours: num(layMaxH) });
    setLastReq(req);
    setSel(null);
    setViewSnapshot(null);
    if (!online) {
      setPhase('error');
      setError({ code: 'OFFLINE', message: ERROR_TEXT.OFFLINE });
      return;
    }
    // No live fares on this deployment: open the search on Google Flights, filled in. This runs
    // before any await so it still counts as the tap (popup blockers allow it).
    if (configured === false) {
      window.open(googleFlightsLink(req, req.destinations.flatMap((g) => g.airports)), '_blank', 'noopener,noreferrer');
      setPhase('error');
      setError({ code: 'CREDENTIALS_MISSING', message: ERROR_TEXT.CREDENTIALS_MISSING, opened: true });
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const seq = ++seqRef.current;
    setPhase('loading');
    setError(null);
    try {
      const body = await post(req, ctrl.signal);
      if (seq !== seqRef.current) return; // obsolete response
      setResult(body);
      setPhase('done');
      setActiveGroup(null);
      const snap: FlightSnapshot = { countryId: id, retrievedAt: body.retrievedAt, savedAt: new Date().toISOString(), providerLabel: body.providerLabel, response: body };
      addSnapshot(snap).then(() => pruneSnapshots(retention)).then(() => listSnapshots(id)).then(setSnapshots).catch(() => undefined);
    } catch (e) {
      if ((e as Error).name === 'AbortError' || seq !== seqRef.current) return;
      const code = ((e as { code?: string }).code ?? 'NETWORK') as ErrorState['code'];
      if (code === 'CREDENTIALS_MISSING') setConfigured(false);
      setError({ code, message: ERROR_TEXT[code] ?? (e as Error).message });
      setPhase('error');
    }
  };

  const runSelection = async (groupKey: string, action: 'return' | 'booking', token: string | undefined, patch: Partial<NonNullable<typeof sel>>, label: string) => {
    if (!lastReq || !result || !token) return;
    const group = result.groups.find((g) => g.key === groupKey);
    if (!group) return;
    setSel((s) => ({ ...(s ?? { groupKey }), ...patch, groupKey, loading: label, error: undefined }));
    try {
      const body = await post({ ...lastReq, action, token, destinations: [{ key: group.key, label: group.label, airports: group.airports }] });
      const g = body.groups[0];
      setSel((s) => ({
        ...(s ?? { groupKey }), loading: undefined,
        ...(action === 'return' ? { returns: g.itineraries } : { booking: g.bookingOptions ?? [] }),
      }));
    } catch (e) {
      setSel((s) => ({ ...(s ?? { groupKey }), loading: undefined, error: (e as Error).message }));
    }
  };

  const shownResponse = viewSnapshot?.response ?? (phase === 'done' ? result : null);
  const shownGroup = shownResponse?.groups.find((g) => g.key === (activeGroup ?? shownResponse.groups.find((x) => x.itineraries.length)?.key));
  const homeDiffers = !!(home && origin && home.iata !== origin.iata);
  const reqForLinks = lastReq ?? buildRequest();
  const linkGroups = reqForLinks.destinations.length ? reqForLinks.destinations : groups;
  const fallbackLinks = [
    // Several cities: one search with all their airports first, then each city on its own.
    ...(linkGroups.length > 1 ? [{ label: `all ${linkGroups.length} cities`, url: googleFlightsLink(reqForLinks, linkGroups.flatMap((g) => g.airports)) }] : []),
    ...linkGroups.map((g) => ({ label: g.label, url: googleFlightsLink(reqForLinks, g.airports) })),
  ];
  const finishOnGoogle = filtersToFinishOnGoogle(reqForLinks);
  const summary = searchSummaryText({ ...reqForLinks, destinations: reqForLinks.destinations.length ? reqForLinks.destinations : groups }, { origin: origin?.name ?? reqForLinks.origin, destination: dest.name });
  const issueFor = (f: string) => issues.filter((i) => i.field === f).map((i) => <p key={i.message} className="field-error" role="alert">{i.message}</p>);

  return (
    <div className="flights">
      {!online && <p className="banner warn" role="status">{ERROR_TEXT.OFFLINE} Your home airport, airport directory, saved forms and saved results still work.</p>}
      {online && configured === false && <p className="banner" role="status">Live fares aren’t set up on this deployment, so your search opens in Google Flights with your airports, dates and travellers filled in.</p>}

      <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
        <fieldset>
          <legend>From</legend>
          <AirportPicker label="Origin airport" value={origin} onChange={(a) => { setOrigin(a); setOriginTouched(true); setJustSaved(false); }} describedBy="home-help" />
          <div className="home-controls" id="home-help">
            {home ? (
              <p className="small">Home airport: <b>{home.iata}</b> · {home.name}{homeDiffers && <> · <button type="button" className="link" onClick={() => { setOrigin(dir?.byIata.get(home.iata) ?? null); setOriginTouched(true); }}>Use home airport</button></>}</p>
            ) : <p className="small muted">No home airport saved. Saving one is optional.</p>}
            <div className="row">
              {origin && (!home || homeDiffers) && <button type="button" className="secondary" onClick={saveHome}>Save {origin.iata} as home airport</button>}
              {home && <button type="button" className="secondary" onClick={clearHome}>Clear home airport</button>}
            </div>
            {justSaved && home && origin && home.iata === origin.iata && <p className="ok-text" role="status">✓ {home.iata} is saved as your home airport on this device.</p>}
          </div>
          {issueFor('origin')}
        </fieldset>

        <fieldset>
          <legend>To {dest.name}</legend>
          {!dir && <p className="muted">Loading airports…</p>}
          {dir && suggestions && (
            <>
              {suggestions.major.length > 0 && <p className="small muted">Preselected major passenger airports. Choose several to compare cities under identical conditions.</p>}
              <ul className="airport-checks">
                {(showAll ? own : own.filter((a) => suggestions.major.includes(a.iata))).map((a) => (
                  <li key={a.iata}>
                    <label><input type="checkbox" checked={selected.includes(a.iata)} onChange={() => toggleAirport(a.iata)} /> <b>{a.iata}</b> {a.metro && a.metro !== a.name ? `${a.metro} · ` : ''}{a.name}</label>
                  </li>
                ))}
              </ul>
              {own.length > suggestions.major.length && (
                <button type="button" className="link" onClick={() => setShowAll(!showAll)}>{showAll ? 'Show major airports only' : `Show all ${own.length} airports in ${dest.name}`}</button>
              )}
              {suggestions.gateways && (
                <div className="gateways">
                  <h4>Nearby gateway airports</h4>
                  <p className="small muted">{suggestions.gatewayReason} The flight ends at the gateway; the onward trip is overland.</p>
                  <ul className="airport-checks">
                    {suggestions.gateways.map((g) => {
                      const a = dir.byIata.get(g.iata);
                      return (
                        <li key={g.iata}>
                          <label><input type="checkbox" checked={selected.includes(g.iata)} onChange={() => toggleAirport(g.iata)} /> <b>{g.iata}</b> {a?.name} · <span className="badge">{a?.countryName ?? g.country}</span></label>
                          <p className="small muted">{g.onward}</p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
              {groups.length > 0 && (
                <p className="small">Searching: {groups.map((g) => `${g.label} (${g.airports.join(', ')})`).join('; ')}</p>
              )}
            </>
          )}
          {issueFor('destinations')}
        </fieldset>

        <fieldset className="grid2">
          <legend>Trip</legend>
          <div className="segmented" role="radiogroup" aria-label="Trip type">
            {(['round_trip', 'one_way'] as TripType[]).map((t) => (
              <button key={t} type="button" role="radio" aria-checked={fp.tripType === t} className={fp.tripType === t ? 'on' : ''} onClick={() => setFlightPref('tripType', t)}>
                {t === 'round_trip' ? 'Round trip' : 'One way'}
              </button>
            ))}
          </div>
          <label>Departure date<input type="date" value={departDate} min={today} onChange={(e) => setDepartDate(e.target.value)} />{issueFor('departDate')}</label>
          {fp.tripType === 'round_trip' && (
            <label>Return date<input type="date" value={returnDate} min={departDate || today} onChange={(e) => setReturnDate(e.target.value)} />{issueFor('returnDate')}</label>
          )}
          <label>Adults<input type="number" inputMode="numeric" min={1} max={9} value={fp.adults} onChange={(e) => setFlightPref('adults', Math.max(0, Math.round(Number(e.target.value) || 0)))} />{issueFor('adults')}</label>
          <label>Children (2–11)<input type="number" inputMode="numeric" min={0} max={8} value={fp.children} onChange={(e) => setFlightPref('children', Math.max(0, Math.round(Number(e.target.value) || 0)))} />{issueFor('children')}</label>
          <label>Cabin
            <select value={fp.cabin} onChange={(e) => setFlightPref('cabin', e.target.value as Cabin)}>
              {Object.entries(CABIN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Currency
            <select value={fp.currency} onChange={(e) => setFlightPref('currency', e.target.value)}>
              {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label>Airline alliance
            <select value={fp.alliance} onChange={(e) => setFlightPref('alliance', e.target.value as Alliance)}>
              {Object.entries(ALLIANCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}{k === 'any' ? ' (includes non-alliance airlines)' : ''}</option>)}
            </select>
          </label>
          <label>Maximum stops
            <select value={fp.maxStops} onChange={(e) => setFlightPref('maxStops', e.target.value as MaxStops)}>
              {Object.entries(STOPS_LABELS).map(([k, v]) => <option key={k} value={k}>{k === 'any' ? 'Any' : v}</option>)}
            </select>
          </label>
          <details className="more-filters">
            <summary>Duration and layover filters (optional)</summary>
            <label>Max journey duration (hours)<input type="number" inputMode="decimal" min={1} max={72} step={0.5} value={maxDurH} onChange={(e) => setMaxDurH(e.target.value)} />{issueFor('maxDurationMinutes')}</label>
            <label>Min layover (hours)<input type="number" inputMode="decimal" min={0} max={30} step={0.25} value={layMinH} onChange={(e) => setLayMinH(e.target.value)} />{issueFor('layoverMinMinutes')}</label>
            <label>Max layover (hours)<input type="number" inputMode="decimal" min={0.25} max={30} step={0.25} value={layMaxH} onChange={(e) => setLayMaxH(e.target.value)} />{issueFor('layoverMaxMinutes')}</label>
          </details>
        </fieldset>

        <button type="submit" className="primary wide" disabled={phase === 'loading'}>
          {phase === 'loading' ? 'Searching…' : configured === false ? 'Search on Google Flights ↗' : 'Find cheapest flights'}
        </button>
        <p className="small muted">{configured === false
          ? 'Opens Google Flights in a new tab. Needs an internet connection.'
          : 'Live fares need an internet connection. Results: Google Flights via the server’s configured provider.'}</p>
      </form>

      {phase === 'loading' && <p role="status" className="muted">Searching {groups.length} destination {groups.length === 1 ? 'city' : 'cities'}…</p>}

      {phase === 'error' && error && (
        <div className="fallback" role={error.code === 'CREDENTIALS_MISSING' ? 'status' : 'alert'}>
          {error.code === 'CREDENTIALS_MISSING'
            ? (error.opened
              ? <p><b>Google Flights opened in a new tab with your search.</b> If nothing opened, use a link below.</p>
              : <p><b>Live fares aren’t set up on this deployment.</b> Open your search on Google Flights instead:</p>)
            : <p><b>Embedded live results are unavailable.</b> {error.message}</p>}
          {error.code !== 'OFFLINE' && (
            <>
              <ul className="links">
                {fallbackLinks.map((l) => <li key={l.label}><a href={l.url} target="_blank" rel="noopener noreferrer">Open {l.label} in Google Flights ↗</a></li>)}
              </ul>
              <p className="small">Google Flights opens with where from, where to, the dates, one way or round trip, travellers, cabin, stops, airline alliance and currency filled in.{finishOnGoogle.length ? ' Set these there:' : ''}</p>
              {finishOnGoogle.length > 0 && <ul className="small">{finishOnGoogle.map((f) => <li key={f}>{f}</li>)}</ul>}
            </>
          )}
          <label className="small">Search summary<textarea readOnly rows={6} value={summary} onFocus={(e) => e.currentTarget.select()} /></label>
          <button type="button" className="secondary" onClick={() => void copyText(summary).then((ok) => showToast(ok ? 'Search summary copied' : 'Copy failed — select the text above'))}>Copy search summary</button>
        </div>
      )}

      {shownResponse && (
        <section className="results" aria-live="polite">
          {viewSnapshot ? (
            <p className="banner warn">Saved results · checked {fmtDateTime(viewSnapshot.retrievedAt)}. These are not current fares or confirmed availability. <button type="button" className="link" onClick={() => setViewSnapshot(null)}>Close</button></p>
          ) : (
            <p className="small muted">{shownResponse.providerLabel} · retrieved {fmtDateTime(shownResponse.retrievedAt)}{shownResponse.cached ? ' (short-term cached copy)' : ''}</p>
          )}
          <p className="small">
            From <b>{shownResponse.request.origin}</b>
            {home && home.iata !== shownResponse.request.origin && <> (not your home airport {home.iata})</>}
            {' · '}{shownResponse.request.tripType === 'round_trip' ? `Round trip ${shownResponse.request.departDate} – ${shownResponse.request.returnDate}` : `One way ${shownResponse.request.departDate}`}
            {' · '}{shownResponse.request.adults + shownResponse.request.children} traveller(s) · {CABIN_LABELS[shownResponse.request.cabin]} · {ALLIANCE_LABELS[shownResponse.request.alliance]} · {STOPS_LABELS[shownResponse.request.maxStops]}
          </p>
          {shownResponse.notes.map((n) => <p key={n} className="small muted">{n}</p>)}
          {shownResponse.partial && <p className="banner warn">Partial coverage: some destination airports failed. The comparison only covers airports that returned results.</p>}
          <ComparisonTable groups={shownResponse.groups} onInspect={(k) => { setActiveGroup(k); setSel(null); }} activeKey={shownGroup?.key ?? null} currency={shownResponse.request.currency} tripType={shownResponse.request.tripType} />

          {shownGroup && shownGroup.itineraries.length > 0 && (
            <div className="itins">
              <h4>{shownGroup.label}: itineraries</h4>
              <SortControl value={sort} onChange={setSort} />
              {(shownGroup.googleFlightsUrl || !viewSnapshot) && online && (
                <p className="small">
                  <a href={shownGroup.googleFlightsUrl ?? googleFlightsSearchUrl({ origin: shownResponse.request.origin, destinationAirports: shownGroup.airports, departDate: shownResponse.request.departDate, returnDate: shownResponse.request.returnDate, tripType: shownResponse.request.tripType })} target="_blank" rel="noopener noreferrer">Continue on Google Flights ↗</a>
                  {!shownGroup.googleFlightsUrl && <span className="muted"> (route and dates only; re-apply other filters there)</span>}
                </p>
              )}
              {sortItineraries(shownGroup.itineraries, sort).map((it) => (
                <ItineraryCard key={it.id} it={it} actions={!viewSnapshot && online ? (
                  it.departureToken && shownResponse.request.tripType === 'round_trip'
                    ? <button type="button" className="secondary" onClick={() => void runSelection(shownGroup.key, 'return', it.departureToken, { outbound: it, returns: undefined, chosenReturn: undefined, booking: undefined }, 'Loading return flights…')}>Choose return flight</button>
                    : it.bookingToken
                      ? <button type="button" className="secondary" onClick={() => void runSelection(shownGroup.key, 'booking', it.bookingToken, { outbound: it, booking: undefined }, 'Loading booking options…')}>See booking options</button>
                      : null
                ) : null} />
              ))}
            </div>
          )}

          {sel && (
            <div className="selection" aria-live="polite">
              {sel.loading && <p role="status" className="muted">{sel.loading}</p>}
              {sel.error && <p className="err-text" role="alert">{sel.error}</p>}
              {sel.outbound && sel.returns && !sel.chosenReturn && (
                <>
                  <h4>Choose a return flight</h4>
                  <p className="small muted">Prices below are round-trip totals including the selected outbound flight; they are not added to the outbound price.</p>
                  {sel.returns.length === 0 && <p className="muted">No return flights returned.</p>}
                  {sortItineraries(sel.returns, sort).map((r) => (
                    <ItineraryCard key={r.id} it={r} actions={
                      <button type="button" className="secondary" onClick={() => void runSelection(sel.groupKey, 'booking', r.bookingToken, { chosenReturn: r, booking: undefined }, 'Loading booking options…')} disabled={!r.bookingToken}>Select this return</button>
                    } />
                  ))}
                </>
              )}
              {sel.chosenReturn && sel.outbound && (
                <>
                  <h4>Your round trip</h4>
                  <ItineraryCard it={sel.chosenReturn} outbound={sel.outbound} />
                </>
              )}
              {sel.booking && (
                <>
                  <h4>Booking options</h4>
                  <p className="small muted">Final prices, baggage and fare rules are confirmed by the seller. Total shown: {fmtMoney(sel.booking[0]?.price ?? null, sel.booking[0]?.currency ?? shownResponse.request.currency)}.</p>
                  <BookingOptions options={sel.booking} />
                </>
              )}
            </div>
          )}
        </section>
      )}

      {snapshots.length > 0 && (
        <section className="snapshots">
          <h4>Saved results</h4>
          <p className="small muted">Kept on this device for {retention} days. Saved fares are not current availability.</p>
          <ul>
            {snapshots.map((s) => (
              <li key={s.id}>
                <button type="button" className="link" onClick={() => { setViewSnapshot(s); setActiveGroup(null); setSel(null); }}>
                  Saved results · checked {fmtDateTime(s.retrievedAt)}
                </button>
                <span className="small muted"> {s.response.request.origin} → {s.response.groups.map((g) => g.label).join(', ')} · {s.response.request.departDate}{s.response.request.returnDate ? `–${s.response.request.returnDate}` : ''} · {CABIN_LABELS[s.response.request.cabin]} · {ALLIANCE_LABELS[s.response.request.alliance]} · {s.response.request.currency}</span>
                <button type="button" className="icon" aria-label="Delete saved results" onClick={() => { if (s.id != null) void deleteSnapshot(s.id).then(() => listSnapshots(id)).then(setSnapshots); if (viewSnapshot?.id === s.id) setViewSnapshot(null); }}>🗑</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
