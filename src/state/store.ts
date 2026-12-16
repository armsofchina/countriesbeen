/**
 * App state: travel flags and preferences, persisted to IndexedDB immediately on
 * every change. Components subscribe with useSyncExternalStore so the globe,
 * country list and summary counts always stay in sync.
 */
import { useSyncExternalStore } from 'react';
import {
  getAllPrefs, getAllTravel, putPref, putTravel, putTravelBatch, replaceAllTravel, type TravelRecord,
} from '../lib/db';
import type { Alliance, Cabin, MaxStops, TripType } from '../shared/flights';
import { isPassportId } from '../shared/visa';
import { CITY_MODES, type CityMode } from '../shared/cities';
import { isPlaceId, type FlagChange } from '../shared/places';
import { CORE_IDS, DEST_BY_ID } from '../data/reference';

/** A destination, or a province or city inside one (CN-GD), stored the same way. */
export const isTrackedId = (id: string) => DEST_BY_ID.has(id) || isPlaceId(id);

export interface HomeAirport {
  iata: string;
  ident: string;
  name: string;
  city: string;
  country: string;
  savedAt: string;
}

export interface FlightPrefs {
  cabin: Cabin;
  currency: string;
  adults: number;
  children: number;
  alliance: Alliance;
  maxStops: MaxStops;
  tripType: TripType;
}

/** Colour of the country pages (details sheet / side panel). */
export type SheetTheme = 'light' | 'dark' | 'system';
export const SHEET_THEMES: SheetTheme[] = ['light', 'dark', 'system'];
export const isSheetTheme = (v: unknown): v is SheetTheme => typeof v === 'string' && (SHEET_THEMES as string[]).includes(v);
export const isCityMode = (v: unknown): v is CityMode => typeof v === 'string' && (CITY_MODES as string[]).includes(v);

export interface UiPrefs {
  motion: 'system' | 'reduce' | 'full';
  /** Country pages: ivory (light), dark, or follow the device's dark mode. */
  sheetTheme: SheetTheme;
  showDisputed: boolean;
  /** Country names on the globe (main-screen toggle). */
  showLabels: boolean;
  /** Cities on the globe: off, capitals, or each country's biggest cities. */
  cities: CityMode;
  snapshotRetentionDays: number;
  includeSnapshotsInBackup: boolean;
}

export interface SavedForm {
  departDate?: string;
  returnDate?: string;
  maxDurationHours?: number;
  layoverMinHours?: number;
  layoverMaxHours?: number;
}

export interface Prefs {
  homeAirport: HomeAirport | null;
  /** Passport nationality used for visa requirements (a destination id, or hkg / mac). */
  passport: string | null;
  flight: FlightPrefs;
  ui: UiPrefs;
  /** Selected arrival airports per destination id. */
  destSelections: Record<string, string[]>;
  /** Last flight form values per destination id. */
  savedForms: Record<string, SavedForm>;
  /** Free-form flags (e.g. install hint dismissed). */
  flags: Record<string, boolean>;
}

export const DEFAULT_PREFS: Prefs = {
  homeAirport: null,
  passport: null,
  flight: { cabin: 'economy', currency: 'USD', adults: 1, children: 0, alliance: 'any', maxStops: 'any', tripType: 'round_trip' },
  ui: { motion: 'system', sheetTheme: 'light', showDisputed: true, showLabels: false, cities: 'off', snapshotRetentionDays: 14, includeSnapshotsInBackup: false },
  destSelections: {},
  savedForms: {},
  flags: {},
};

export interface UndoEntry {
  id: string;
  before: TravelRecord;
  after: TravelRecord;
  label: string;
  at: number;
  /** Other records the same action changed (a city's province and country), as they were before. */
  more?: TravelRecord[];
}

interface State {
  ready: boolean;
  storageError: string | null;
  travel: Record<string, TravelRecord>;
  prefs: Prefs;
  undo: UndoEntry[];
  version: number;
}

let state: State = {
  ready: false,
  storageError: null,
  travel: {},
  prefs: DEFAULT_PREFS,
  undo: [],
  version: 0,
};
const listeners = new Set<() => void>();

function emit(next: Partial<State>) {
  state = { ...state, ...next, version: state.version + 1 };
  for (const l of listeners) l();
}

export function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function getState(): State {
  return state;
}

export function useStore<T>(selector: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

/** Drops values an older or hand-edited copy may hold that this version doesn't know. */
export function sanitizeUi(ui: UiPrefs): UiPrefs {
  let out = ui;
  if (!isSheetTheme(out.sheetTheme)) out = { ...out, sheetTheme: DEFAULT_PREFS.ui.sheetTheme };
  if (!isCityMode(out.cities)) out = { ...out, cities: DEFAULT_PREFS.ui.cities };
  return out;
}

function mergePrefs(stored: Record<string, unknown>): Prefs {
  return {
    homeAirport: (stored.homeAirport as HomeAirport | null) ?? null,
    passport: isPassportId(stored.passport) ? stored.passport : null,
    flight: { ...DEFAULT_PREFS.flight, ...(stored.flight as Partial<FlightPrefs> | undefined) },
    ui: sanitizeUi({ ...DEFAULT_PREFS.ui, ...(stored.ui as Partial<UiPrefs> | undefined) }),
    destSelections: { ...(stored.destSelections as Record<string, string[]> | undefined) },
    savedForms: { ...(stored.savedForms as Record<string, SavedForm> | undefined) },
    flags: { ...(stored.flags as Record<string, boolean> | undefined) },
  };
}

export async function initStore(): Promise<void> {
  try {
    const [records, prefs] = await Promise.all([getAllTravel(), getAllPrefs()]);
    const travel: Record<string, TravelRecord> = {};
    for (const r of records) if (isTrackedId(r.id)) travel[r.id] = r;
    emit({ ready: true, travel, prefs: mergePrefs(prefs) });
  } catch (e) {
    emit({
      ready: true,
      storageError: 'This browser blocked on-device storage (for example in some private-browsing modes). Changes will not be saved after you close the app.',
    });
    console.error(e);
  }
}

async function persist(fn: () => Promise<void>) {
  try {
    await fn();
  } catch (e) {
    console.error(e);
    emit({ storageError: 'Could not save to on-device storage. Your latest change may not persist.' });
  }
}

export function getRecord(id: string): TravelRecord {
  return state.travel[id] ?? { id, visited: false, wantToVisit: false, updatedAt: '' };
}

export function setFlags(id: string, patch: Partial<Pick<TravelRecord, 'visited' | 'wantToVisit'>>, opts: { recordUndo?: boolean } = {}): void {
  const before = getRecord(id);
  const after: TravelRecord = { ...before, ...patch, id, updatedAt: new Date().toISOString() };
  if (before.visited === after.visited && before.wantToVisit === after.wantToVisit) return;
  const travel = { ...state.travel };
  if (after.visited || after.wantToVisit) travel[id] = after;
  else delete travel[id];
  const name = DEST_BY_ID.get(id)?.name ?? id;
  const label = describeChange(name, before, after);
  const undo = opts.recordUndo === false ? state.undo : [{ id, before, after, label, at: Date.now() }, ...state.undo].slice(0, 10);
  emit({ travel, undo });
  void persist(() => putTravel(after));
}

function describeChange(name: string, before: TravelRecord, after: TravelRecord): string {
  if (before.visited !== after.visited) return after.visited ? `Marked ${name} as visited` : `Removed ${name} from visited`;
  return after.wantToVisit ? `Added ${name} to want to visit` : `Removed ${name} from want to visit`;
}

export function undoLast(): UndoEntry | null {
  const [last, ...rest] = state.undo;
  if (!last) return null;
  const now = new Date().toISOString();
  const restored = [last.before, ...(last.more ?? [])].map((r) => ({ ...r, updatedAt: now }));
  const travel = { ...state.travel };
  for (const r of restored) {
    if (r.visited || r.wantToVisit) travel[r.id] = r;
    else delete travel[r.id];
  }
  emit({ travel, undo: rest });
  void persist(() => (restored.length === 1 ? putTravel(restored[0]) : putTravelBatch(restored)));
  return last;
}

/**
 * Sets "visited" on several records as one action with one undo step
 * (ticking a city also ticks its province and country). Wish-list flags are kept.
 */
export function setVisitedTogether(changes: FlagChange[], label: string): void {
  const now = new Date().toISOString();
  const travel = { ...state.travel };
  const before: TravelRecord[] = [];
  const after: TravelRecord[] = [];
  for (const c of changes) {
    if (!isTrackedId(c.id)) continue;
    const prev = getRecord(c.id);
    if (prev.visited === c.visited) continue;
    const next: TravelRecord = { ...prev, id: c.id, visited: c.visited, updatedAt: now };
    if (next.visited || next.wantToVisit) travel[c.id] = next;
    else delete travel[c.id];
    before.push(prev);
    after.push(next);
  }
  if (!after.length) return;
  const entry: UndoEntry = { id: after[0].id, before: before[0], after: after[0], label, at: Date.now(), more: before.slice(1) };
  emit({ travel, undo: [entry, ...state.undo].slice(0, 10) });
  void persist(() => putTravelBatch(after));
}

/**
 * Sets one flag on many destinations at once (e.g. a pasted list).
 * Returns the previous records so the whole batch can be undone in one step.
 */
export function setFlagBatch(ids: string[], flag: 'visited' | 'wantToVisit', value: boolean): TravelRecord[] {
  const now = new Date().toISOString();
  const travel = { ...state.travel };
  const before: TravelRecord[] = [];
  const changed: TravelRecord[] = [];
  for (const id of new Set(ids)) {
    if (!DEST_BY_ID.has(id)) continue;
    const prev = getRecord(id);
    if (prev[flag] === value) continue;
    before.push(prev);
    const next: TravelRecord = { ...prev, id, [flag]: value, updatedAt: now };
    if (next.visited || next.wantToVisit) travel[id] = next;
    else delete travel[id];
    changed.push(next);
  }
  if (!changed.length) return [];
  emit({ travel });
  void persist(() => putTravelBatch(changed));
  return before;
}

/** Restores records captured by setFlagBatch (batch undo). */
export function restoreRecords(records: TravelRecord[]): void {
  if (!records.length) return;
  const now = new Date().toISOString();
  const travel = { ...state.travel };
  const restored = records.map((r) => ({ ...r, updatedAt: now }));
  for (const r of restored) {
    if (r.visited || r.wantToVisit) travel[r.id] = r;
    else delete travel[r.id];
  }
  emit({ travel });
  void persist(() => putTravelBatch(restored));
}

export function dismissUndo(): void {
  if (state.undo.length) emit({ undo: [] });
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  emit({ prefs: { ...state.prefs, [key]: value } });
  void persist(() => putPref(key, value));
}

export function updatePref<K extends keyof Prefs>(key: K, fn: (v: Prefs[K]) => Prefs[K]): void {
  setPref(key, fn(state.prefs[key]));
}

/** Applies restored travel records (merge = per-country newer timestamp wins). */
export async function applyTravelImport(records: TravelRecord[], mode: 'merge' | 'replace'): Promise<void> {
  if (mode === 'replace') {
    const travel: Record<string, TravelRecord> = {};
    for (const r of records) if (r.visited || r.wantToVisit) travel[r.id] = r;
    emit({ travel, undo: [] });
    await persist(() => replaceAllTravel(records));
  } else {
    const travel = { ...state.travel };
    const changed: TravelRecord[] = [];
    for (const r of records) {
      const cur = travel[r.id];
      if (!cur || (r.updatedAt || '') > (cur.updatedAt || '')) {
        if (r.visited || r.wantToVisit) travel[r.id] = r;
        else delete travel[r.id];
        changed.push(r);
      }
    }
    emit({ travel, undo: [] });
    await persist(() => putTravelBatch(changed));
  }
}

/**
 * Applies changes that arrived from another device (sync). Unlike a restore it
 * keeps the undo history, since these aren't actions taken on this device.
 */
export function applyRemoteTravel(records: TravelRecord[]): void {
  if (!records.length) return;
  const travel = { ...state.travel };
  for (const r of records) {
    if (!isTrackedId(r.id)) continue;
    if (r.visited || r.wantToVisit) travel[r.id] = r;
    else delete travel[r.id];
  }
  emit({ travel });
  void persist(() => putTravelBatch(records));
}

export function applyRemotePrefs(patch: Partial<Prefs>): void {
  const keys = Object.keys(patch) as (keyof Prefs)[];
  if (!keys.length) return;
  const prefs = mergePrefs({ ...state.prefs, ...patch });
  emit({ prefs });
  void persist(async () => { for (const k of keys) await putPref(k, prefs[k]); });
}

export async function applyPrefsImport(prefs: Partial<Prefs>): Promise<void> {
  const next = mergePrefs({ ...state.prefs, ...prefs });
  emit({ prefs: next });
  await persist(async () => {
    for (const k of Object.keys(next) as (keyof Prefs)[]) await putPref(k, next[k]);
  });
}

export interface Summary {
  visited: number;
  want: number;
  both: number;
  total: number;
  percent: number;
}

export function summarize(travel: Record<string, TravelRecord>): Summary {
  let visited = 0;
  let want = 0;
  let both = 0;
  for (const id of CORE_IDS) {
    const r = travel[id];
    if (!r) continue;
    if (r.visited) visited++;
    if (r.wantToVisit) want++;
    if (r.visited && r.wantToVisit) both++;
  }
  const total = CORE_IDS.length;
  return { visited, want, both, total, percent: total ? (visited / total) * 100 : 0 };
}
