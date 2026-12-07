import { Suspense, lazy, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CORE_IDS, DESTINATIONS, DEST_BY_ID, loadAirports } from '../data/reference';
import {
  applyPrefsImport, applyTravelImport, sanitizeUi, setPref, summarize, useStore, type HomeAirport, type SheetTheme,
} from '../state/store';
import { showToast } from '../state/toast';
import { buildCsv, csvFilename, visitedText, type CsvScope } from '../lib/csv';
import { backupFilename, createBackup, previewRestore, validateBackup, type RestorePreview, type ValidatedBackup } from '../lib/backup';
import { addSnapshot, clearSnapshots, listSnapshots, type FlightSnapshot } from '../lib/db';
import { copyText, downloadFile, shareOrDownload } from '../lib/share';
import { checkForUpdate, getStorageInfo, requestPersistence, type StorageInfo } from '../pwa/offline';
import { isStandalone, platform, promptInstall, useInstallState } from '../pwa/install';
import { OfflineBadge } from '../components/OfflineBadge';
import { PasteVisited } from '../components/PasteVisited';
import { IconFork, IconGitHub, IconShare } from '../components/Icons';
import { REPO_FORK_URL, REPO_LICENSE_URL, REPO_URL } from '../lib/project';
import { AirportPicker } from '../components/flights/AirportPicker';
import { ALLIANCE_LABELS, CABIN_LABELS, CURRENCIES, STOPS_LABELS, type Alliance, type Cabin, type MaxStops } from '../shared/flights';
import type { Airport } from '../data/types';
import { fmtDateTime, fmtDayMonthYear } from '../lib/format';
import { PassportSelect, useVisaFile } from '../components/Visa';

const knownIds = new Set(DESTINATIONS.map((d) => d.id));
const SHEET_THEME_OPTIONS: { value: SheetTheme; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'Auto' },
];
const AccountPanel = lazy(() => import('../sync/AccountPanel'));

function mb(n: number | null) {
  return n == null ? 'unknown' : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function SettingsScreen({ onShare }: { onShare: () => void }) {
  const prefs = useStore((s) => s.prefs);
  const travel = useStore((s) => s.travel);
  const storageError = useStore((s) => s.storageError);
  const [storage, setStorage] = useState<StorageInfo | null>(null);
  const [homeDraft, setHomeDraft] = useState<Airport | null>(null);
  const [copyFallback, setCopyFallback] = useState<string | null>(null);
  const [snapCount, setSnapCount] = useState(0);
  const [restore, setRestore] = useState<{ v: ValidatedBackup; preview: RestorePreview } | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const install = useInstallState();
  const sum = summarize(travel);
  const visas = useVisaFile();
  const location = useLocation();

  // "Change passport" in a country's details links here. The picker is enabled once the data has loaded.
  const passportReady = !!visas;
  useEffect(() => {
    if (location.hash !== '#passport') return;
    document.getElementById('passport')?.scrollIntoView({ block: 'start' });
    if (passportReady) document.getElementById('passport-select')?.focus({ preventScroll: true });
  }, [location.hash, passportReady]);

  useEffect(() => { void getStorageInfo().then(setStorage); }, []);
  useEffect(() => { void listSnapshots().then((s) => setSnapCount(s.length)).catch(() => setSnapCount(0)); }, []);
  useEffect(() => {
    if (prefs.homeAirport) loadAirports().then((d) => setHomeDraft(d.byIata.get(prefs.homeAirport!.iata) ?? null)).catch(() => undefined);
  }, [prefs.homeAirport]);

  const saveHome = (a: Airport) => {
    const h: HomeAirport = { iata: a.iata, ident: a.ident, name: a.name, city: a.city, country: a.country, savedAt: new Date().toISOString() };
    setPref('homeAirport', h);
    showToast(`Home airport saved: ${a.name} (${a.iata})`);
  };

  const doCopy = async (format: 'lines' | 'comma') => {
    const text = visitedText(DESTINATIONS, travel, format);
    if (!text) { showToast('No visited countries to copy yet'); return; }
    const ok = await copyText(text);
    if (ok) { showToast(`Copied ${sum.visited} visited countries`); setCopyFallback(null); }
    else { setCopyFallback(text); showToast('Clipboard unavailable — select the text below'); }
  };

  const doCsv = async (scope: CsvScope) => {
    const csv = '﻿' + buildCsv(DESTINATIONS, travel, scope);
    const how = await shareOrDownload(csvFilename(scope), csv, 'text/csv;charset=utf-8');
    showToast(how === 'shared' ? 'CSV ready to share' : 'CSV downloaded');
  };

  const doBackup = async () => {
    const snaps: FlightSnapshot[] = prefs.ui.includeSnapshotsInBackup ? await listSnapshots().catch(() => []) : [];
    const json = JSON.stringify(createBackup(travel, prefs, snaps), null, 2);
    downloadFile(backupFilename(), json, 'application/json');
    showToast('Backup downloaded');
  };

  const onRestoreFile = async (file: File | undefined) => {
    setRestore(null);
    setRestoreError(null);
    if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error('The file is too large to be a Country Tracker backup.');
      const v = validateBackup(JSON.parse(await file.text()), knownIds);
      const preview = previewRestore(travel, v.travel, (t) => summarize(t).visited);
      setRestore({ v, preview });
    } catch (e) {
      setRestoreError(e instanceof SyntaxError ? 'The file is not valid JSON.' : (e as Error).message);
    }
  };

  const applyRestore = async (mode: 'merge' | 'replace') => {
    if (!restore) return;
    if (mode === 'replace' && !window.confirm(`Replace all ${Object.keys(travel).length} travel records on this device with the ${restore.v.travel.length} from the backup? This cannot be undone.`)) return;
    await applyTravelImport(restore.v.travel, mode);
    const b = restore.v.backup;
    await applyPrefsImport({
      ...(b.homeAirport !== undefined && (mode === 'replace' || !prefs.homeAirport) ? { homeAirport: b.homeAirport } : {}),
      ...(b.passport !== undefined && (mode === 'replace' || !prefs.passport) ? { passport: b.passport } : {}),
      ...(b.flightPrefs ? { flight: b.flightPrefs } : {}),
      ...(b.uiPrefs ? { ui: sanitizeUi({ ...prefs.ui, ...b.uiPrefs }) } : {}),
      ...(b.destSelections ? { destSelections: mode === 'replace' ? b.destSelections : { ...b.destSelections, ...prefs.destSelections } } : {}),
      ...(b.savedForms ? { savedForms: mode === 'replace' ? b.savedForms : { ...b.savedForms, ...prefs.savedForms } } : {}),
    });
    if (b.flightSnapshots?.length) {
      for (const s of b.flightSnapshots) await addSnapshot(s).catch(() => undefined);
    }
    setRestore(null);
    showToast(mode === 'replace' ? 'Backup restored (replaced)' : 'Backup merged');
  };

  const os = platform();

  return (
    <div className="screen settings">
      <header className="screen-head">
        <h1>Settings</h1>
      </header>
      {storageError && <p className="banner err" role="alert">{storageError}</p>}

      <section>
        <h2>Offline use</h2>
        <OfflineBadge detailed />
        <p className="small">After the first download, the globe, country data, visa rules, attractions, airport directory, search, sorting, copying, exports and backups all work without internet. New flight searches need internet.</p>
        <div className="row">
          <button type="button" className="secondary" onClick={() => void checkForUpdate().then(() => showToast('Checked for updates'))}>Check for updates</button>
        </div>
        <p className="small muted">App {__APP_VERSION__} · built {fmtDateTime(__BUILD_TIME__)}</p>
      </section>

      <section id="sync" aria-labelledby="sync-h">
        <h2 id="sync-h">Sync across devices</h2>
        <Suspense fallback={<p className="small muted">Loading…</p>}><AccountPanel /></Suspense>
      </section>

      <section>
        <h2>Share your map</h2>
        <p className="small">Create a public link to your visited countries. It contains only the list of countries, nothing about you, and everyone with exactly the same countries gets the same link.</p>
        <button type="button" className="primary" onClick={onShare}><IconShare size={18} /> Share my map</button>
      </section>

      <section id="passport" aria-labelledby="passport-h">
        <h2 id="passport-h">Passport</h2>
        <p className="small muted">Optional. Each country’s details then show whether you can visit visa-free, get a visa on arrival, need an eTA or eVisa, or need a visa before you travel.</p>
        <PassportSelect id="passport-select" />
        <p className="small muted">
          Tourist-visit rules from the <a href={visas?.source.url ?? 'https://github.com/imorte/passport-index-data'} target="_blank" rel="noopener noreferrer">Passport Index dataset</a>
          {visas ? `, updated ${fmtDayMonthYear(visas.version)}` : ''}, bundled for offline use. Rules change: confirm with official sources before you travel. Your passport stays on this device; if you turn on sync it is encrypted before it leaves.
        </p>
      </section>

      <section>
        <h2>Home airport</h2>
        <p className="small muted">Optional. You can also choose and save it directly in any country’s Flights tab.</p>
        <AirportPicker label="Home airport" value={homeDraft} onChange={(a) => { setHomeDraft(a); }} />
        <div className="row">
          {homeDraft && homeDraft.iata !== prefs.homeAirport?.iata && <button type="button" className="primary" onClick={() => saveHome(homeDraft)}>Save {homeDraft.iata} as home airport</button>}
          {prefs.homeAirport && <button type="button" className="secondary" onClick={() => { setPref('homeAirport', null); setHomeDraft(null); showToast('Home airport cleared'); }}>Clear home airport</button>}
        </div>
        {prefs.homeAirport && <p className="ok-text small">Saved: {prefs.homeAirport.name} ({prefs.homeAirport.iata})</p>}
      </section>

      <section>
        <h2>Flight preferences</h2>
        <div className="grid2">
          <label>Cabin<select value={prefs.flight.cabin} onChange={(e) => setPref('flight', { ...prefs.flight, cabin: e.target.value as Cabin })}>{Object.entries(CABIN_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Currency<select value={prefs.flight.currency} onChange={(e) => setPref('flight', { ...prefs.flight, currency: e.target.value })}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Adults<input type="number" min={1} max={9} value={prefs.flight.adults} onChange={(e) => setPref('flight', { ...prefs.flight, adults: Math.min(9, Math.max(1, Number(e.target.value) || 1)) })} /></label>
          <label>Children<input type="number" min={0} max={8} value={prefs.flight.children} onChange={(e) => setPref('flight', { ...prefs.flight, children: Math.min(8, Math.max(0, Number(e.target.value) || 0)) })} /></label>
          <label>Airline alliance<select value={prefs.flight.alliance} onChange={(e) => setPref('flight', { ...prefs.flight, alliance: e.target.value as Alliance })}>{Object.entries(ALLIANCE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
          <label>Maximum stops<select value={prefs.flight.maxStops} onChange={(e) => setPref('flight', { ...prefs.flight, maxStops: e.target.value as MaxStops })}>{Object.entries(STOPS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>
      </section>

      <section>
        <h2>Display</h2>
        <fieldset className="theme-pick">
          <legend>Country pages</legend>
          <div className="theme-options">
            {SHEET_THEME_OPTIONS.map((o) => (
              <label key={o.value} className={`theme-option${prefs.ui.sheetTheme === o.value ? ' on' : ''}`}>
                <input
                  type="radio"
                  name="sheet-theme"
                  value={o.value}
                  checked={prefs.ui.sheetTheme === o.value}
                  onChange={() => setPref('ui', { ...prefs.ui, sheetTheme: o.value })}
                />
                <span className={`swatch sw-${o.value}`} aria-hidden="true" />
                {o.label}
              </label>
            ))}
          </div>
          <p className="small muted">The colour of a country’s details. Auto follows your device’s dark mode.</p>
        </fieldset>
        <label>Motion
          <select value={prefs.ui.motion} onChange={(e) => setPref('ui', { ...prefs.ui, motion: e.target.value as 'system' | 'reduce' | 'full' })}>
            <option value="system">Follow system setting</option>
            <option value="reduce">Reduce motion (no camera transitions)</option>
            <option value="full">Allow short transitions</option>
          </select>
        </label>
        <label className="check"><input type="checkbox" checked={prefs.ui.showDisputed} onChange={(e) => setPref('ui', { ...prefs.ui, showDisputed: e.target.checked })} /> Show disputed area boundaries on the globe</label>
      </section>

      <section>
        <h2>Your travel records</h2>
        <p className="small">Your records are stored on this device, in this browser, for this website address. Nothing is uploaded unless you turn on Sync across devices, and then only encrypted. Without sync, clearing browser data, using another browser, or opening the app at a different address will not show them, so keep a backup.</p>
        <p className="small muted">
          Storage: {storage?.persisted ? 'persistent (protected from automatic cleanup)' : storage?.persisted === false ? 'best-effort (the browser may clear it under storage pressure)' : 'status unknown'} · used {mb(storage?.usage ?? null)} of {mb(storage?.quota ?? null)}
        </p>
        {storage?.persisted === false && (
          <button type="button" className="secondary" onClick={() => void requestPersistence().then((ok) => { showToast(ok ? 'Persistent storage granted' : 'The browser declined persistent storage. Keep regular backups.'); void getStorageInfo().then(setStorage); })}>Request persistent storage</button>
        )}

        <h3>Paste a list of visited countries</h3>
        <PasteVisited />

        <h3>Copy visited countries ({sum.visited})</h3>
        <div className="row">
          <button type="button" className="secondary" onClick={() => void doCopy('lines')}>Copy (one per line)</button>
          <button type="button" className="secondary" onClick={() => void doCopy('comma')}>Copy (comma-separated)</button>
        </div>
        {copyFallback && <textarea className="copy-fallback" readOnly rows={6} value={copyFallback} onFocus={(e) => e.currentTarget.select()} aria-label="Visited countries (select and copy)" />}

        <h3>Export CSV</h3>
        <div className="row">
          <button type="button" className="secondary" onClick={() => void doCsv('visited')}>Visited</button>
          <button type="button" className="secondary" onClick={() => void doCsv('want')}>Want to visit</button>
          <button type="button" className="secondary" onClick={() => void doCsv('all')}>All {CORE_IDS.length} destinations</button>
        </div>

        <h3>Backup and restore</h3>
        <label className="check"><input type="checkbox" checked={prefs.ui.includeSnapshotsInBackup} onChange={(e) => setPref('ui', { ...prefs.ui, includeSnapshotsInBackup: e.target.checked })} /> Include saved flight results in backups</label>
        <div className="row">
          <button type="button" className="primary" onClick={() => void doBackup()}>Download backup (JSON)</button>
          <label className="button secondary file">Restore from backup…<input type="file" accept="application/json,.json" onChange={(e) => { void onRestoreFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
        </div>
        {restoreError && <p className="err-text" role="alert">{restoreError}</p>}
        {restore && (
          <div className="restore-preview" role="region" aria-label="Restore preview">
            <p><b>Backup from {fmtDateTime(restore.v.backup.exportedAt)}</b> · schema v{restore.v.backup.schemaVersion}</p>
            <ul className="small">
              <li>{restore.preview.incoming} records in backup: {restore.preview.added} new, {restore.preview.changed} different, {restore.preview.unchanged} identical</li>
              <li>Home airport in backup: {restore.v.backup.homeAirport ? `${restore.v.backup.homeAirport.name} (${restore.v.backup.homeAirport.iata})` : 'none'}</li>
              <li>Merge: newer change wins per country → {restore.preview.visitedAfterMerge} visited</li>
              <li>Replace: device records replaced → {restore.preview.visitedAfterReplace} visited ({restore.preview.removedOnReplace} current records removed)</li>
              {restore.v.backup.flightSnapshots?.length ? <li>{restore.v.backup.flightSnapshots.length} saved flight result(s) will be added</li> : null}
              {restore.v.warnings.map((w) => <li key={w} className="warn-text">{w}</li>)}
            </ul>
            <div className="row">
              <button type="button" className="primary" onClick={() => void applyRestore('merge')}>Merge</button>
              <button type="button" className="danger" onClick={() => void applyRestore('replace')}>Replace…</button>
              <button type="button" className="link" onClick={() => setRestore(null)}>Cancel</button>
            </div>
          </div>
        )}
      </section>

      <section>
        <h2>Saved flight results</h2>
        <p className="small">{snapCount} saved on this device. Saved results show when they were checked and are not current fares.</p>
        <label>Keep saved results for
          <select value={prefs.ui.snapshotRetentionDays} onChange={(e) => setPref('ui', { ...prefs.ui, snapshotRetentionDays: Number(e.target.value) })}>
            {[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
          </select>
        </label>
        <button type="button" className="secondary" disabled={!snapCount} onClick={() => { if (window.confirm('Delete all saved flight results?')) void clearSnapshots().then(() => { setSnapCount(0); showToast('Saved flight results deleted'); }); }}>Delete all saved results</button>
      </section>

      <section>
        <h2>Install the app</h2>
        {install.installed || isStandalone() ? <p className="ok-text">Installed. It opens from your home screen like an app.</p> : (
          <>
            {install.canPrompt && <button type="button" className="primary" onClick={() => void promptInstall()}>Install Country Tracker</button>}
            {os === 'ios' && <p className="small"><b>iPhone / iPad (Safari):</b> tap the Share button, then <b>Add to Home Screen</b>, then Add.</p>}
            {os === 'android' && !install.canPrompt && <p className="small"><b>Android (Chrome):</b> open the ⋮ menu and choose <b>Install app</b> or <b>Add to Home screen</b>.</p>}
            {os === 'other' && !install.canPrompt && <p className="small">In Chrome or Edge, use the install icon in the address bar. On iPhone use Safari’s Share → Add to Home Screen; on Android use Chrome’s ⋮ → Install app.</p>}
          </>
        )}
      </section>

      <section>
        <h2>About</h2>
        <p className="small">How countries are counted, boundary conventions, data sources and known data gaps.</p>
        <Link to="/about" className="button secondary">About Country Tracker</Link>
        <p className="small muted">{DEST_BY_ID.size} destinations in the registry.</p>
      </section>

      <section className="foss" aria-labelledby="foss-h">
        <h2 id="foss-h">Free and open source</h2>
        <p className="small">
          Country Tracker is free and open-source software (FOSS), released under the{' '}
          <a href={REPO_LICENSE_URL} target="_blank" rel="noopener noreferrer">MIT License</a>.
          You’re welcome to copy it, change it and share your own version. Just keep the licence notice.
        </p>
        <div className="row">
          <a className="button secondary" href={REPO_URL} target="_blank" rel="noopener noreferrer"><IconGitHub size={18} /> View the code on GitHub</a>
          <a className="button secondary" href={REPO_FORK_URL} target="_blank" rel="noopener noreferrer"><IconFork size={18} /> Fork and remix</a>
        </div>
        <p className="small muted">The MIT License covers the app’s code. The map and statistics data come from other sources with their own licences; see <Link to="/about">About</Link> for the details.</p>
      </section>
    </div>
  );
}
