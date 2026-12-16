/**
 * The synced document and its merge rules. Pure functions only (no Nostr, no
 * storage) so they can be unit-tested.
 *
 * Travel is a last-writer-wins map: one entry per country with its flags and the
 * time they last changed. Removing a country leaves a tombstone (both flags off)
 * so the removal reaches other devices instead of being undone by them.
 * Each synced preference is a single last-writer-wins field.
 */
import type { TravelRecord } from '../lib/db';
import { isCityMode, isSheetTheme, type FlightPrefs, type HomeAirport, type Prefs, type SheetTheme, type UiPrefs } from '../state/store';
import type { CityMode } from '../shared/cities';
import { isPassportId } from '../shared/visa';
import { isPlaceId } from '../shared/places';

export const SYNC_DOC_VERSION = 1;

export interface TravelEntry { v: boolean; w: boolean; t: string }
export interface Field<T> { v: T; t: string }
export type Display = Pick<UiPrefs, 'motion' | 'showDisputed' | 'showLabels'>;

export interface SyncDoc {
  app: 'country-tracker';
  v: typeof SYNC_DOC_VERSION;
  travel: Record<string, TravelEntry>;
  prefs: {
    passport?: Field<string | null>;
    homeAirport?: Field<HomeAirport | null>;
    flight?: Field<FlightPrefs>;
    display?: Field<Display>;
    /** Its own field (not part of display) so app versions that don't know it ignore it instead of re-publishing. */
    sheetTheme?: Field<SheetTheme>;
    /** Cities on the globe; its own field for the same reason. */
    cities?: Field<CityMode>;
  };
}
export type PrefKey = keyof SyncDoc['prefs'];
export const PREF_KEYS: PrefKey[] = ['passport', 'homeAirport', 'flight', 'display', 'sheetTheme', 'cities'];

export function emptyDoc(): SyncDoc {
  return { app: 'country-tracker', v: SYNC_DOC_VERSION, travel: {}, prefs: {} };
}

/** The values the local store holds for each synced preference. */
export function localPrefValues(prefs: Prefs): { [K in PrefKey]: NonNullable<SyncDoc['prefs'][K]>['v'] } {
  return {
    passport: prefs.passport,
    homeAirport: prefs.homeAirport,
    flight: prefs.flight,
    display: { motion: prefs.ui.motion, showDisputed: prefs.ui.showDisputed, showLabels: prefs.ui.showLabels },
    sheetTheme: prefs.ui.sheetTheme,
    cities: prefs.ui.cities,
  };
}

/** JSON with sorted object keys, so equal documents compare equal. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_k, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    }
    return v;
  });
}

const sameValue = (a: unknown, b: unknown) => canonical(a ?? null) === canonical(b ?? null);

/**
 * Describe the local store as a document, using `base` (the last synced
 * document) to tell what changed here since then:
 * - a country flagged in `base` but no longer stored locally was removed here → tombstone at `now`;
 * - a preference that differs from `base` changed here → stamped `now`;
 * - with no `base` yet (first sync on this device) preferences are stamped ''
 *   so values already in the account win over this device's defaults. The same
 *   goes for a preference the base doesn't have yet (one added in a later version).
 */
export function buildLocalDoc(travel: Record<string, TravelRecord>, prefs: Prefs, base: SyncDoc | null, now: string): SyncDoc {
  const doc = emptyDoc();
  for (const r of Object.values(travel)) {
    if (r.visited || r.wantToVisit) doc.travel[r.id] = { v: r.visited, w: r.wantToVisit, t: r.updatedAt || now };
  }
  if (base) {
    for (const [id, e] of Object.entries(base.travel)) {
      if (doc.travel[id]) continue;
      doc.travel[id] = e.v || e.w ? { v: false, w: false, t: now } : e;
    }
  }
  const values = localPrefValues(prefs);
  for (const k of PREF_KEYS) {
    const b = base?.prefs[k];
    const v = values[k];
    if (!base || !b) (doc.prefs as Record<string, Field<unknown>>)[k] = { v, t: '' };
    else if (b && sameValue(b.v, v)) (doc.prefs as Record<string, Field<unknown>>)[k] = b;
    else (doc.prefs as Record<string, Field<unknown>>)[k] = { v, t: now };
  }
  return doc;
}

/** Newer timestamp wins; on a tie the remote copy wins so every device settles on the same value. */
export function mergeDocs(local: SyncDoc, remote: SyncDoc | null): SyncDoc {
  if (!remote) return local;
  const out = emptyDoc();
  for (const id of new Set([...Object.keys(local.travel), ...Object.keys(remote.travel)])) {
    const l = local.travel[id];
    const r = remote.travel[id];
    out.travel[id] = !r ? l : !l ? r : l.t > r.t ? l : r;
  }
  for (const k of PREF_KEYS) {
    const l = local.prefs[k] as Field<unknown> | undefined;
    const r = remote.prefs[k] as Field<unknown> | undefined;
    const pick = !r ? l : !l ? r : l.t > r.t ? l : r;
    if (pick) (out.prefs as Record<string, Field<unknown>>)[k] = pick;
  }
  return out;
}

/** Travel records the store must change to match `doc` (tombstones become records with both flags off). */
export function travelChanges(doc: SyncDoc, travel: Record<string, TravelRecord>): TravelRecord[] {
  const out: TravelRecord[] = [];
  for (const [id, e] of Object.entries(doc.travel)) {
    const cur = travel[id];
    const curV = !!cur?.visited;
    const curW = !!cur?.wantToVisit;
    if (curV !== e.v || curW !== e.w) out.push({ id, visited: e.v, wantToVisit: e.w, updatedAt: e.t });
  }
  return out;
}

/** Preferences the store must change to match `doc`. */
export function prefChanges(doc: SyncDoc, prefs: Prefs): Partial<Prefs> {
  const values = localPrefValues(prefs);
  const out: Partial<Prefs> = {};
  const p = doc.prefs;
  if (p.passport && !sameValue(p.passport.v, values.passport)) out.passport = p.passport.v;
  if (p.homeAirport && !sameValue(p.homeAirport.v, values.homeAirport)) out.homeAirport = p.homeAirport.v;
  if (p.flight && !sameValue(p.flight.v, values.flight)) out.flight = { ...prefs.flight, ...p.flight.v };
  if (p.display && !sameValue(p.display.v, values.display)) out.ui = { ...prefs.ui, ...p.display.v };
  if (p.sheetTheme && p.sheetTheme.v !== values.sheetTheme) out.ui = { ...(out.ui ?? prefs.ui), sheetTheme: p.sheetTheme.v };
  if (p.cities && p.cities.v !== values.cities) out.ui = { ...(out.ui ?? prefs.ui), cities: p.cities.v };
  return out;
}

/* ------------------------------------------------------------------ */
/* Validation of documents received from relays                        */
/* ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === 'string' && v.length <= 40 && (v === '' || !Number.isNaN(Date.parse(v)));

function field<T>(raw: unknown, check: (v: unknown) => v is T): Field<T> | undefined {
  if (!isObj(raw) || !isTime(raw.t) || !check(raw.v)) return undefined;
  return { v: raw.v, t: raw.t };
}

const isHomeAirport = (v: unknown): v is HomeAirport | null =>
  v === null || (isObj(v) && typeof v.iata === 'string' && /^[A-Z]{3}$/.test(v.iata)
    && ['ident', 'name', 'city', 'country', 'savedAt'].every((k) => typeof v[k] === 'string'));

const CABINS = ['economy', 'premium_economy', 'business', 'first'];
const isFlight = (v: unknown): v is FlightPrefs =>
  isObj(v) && typeof v.cabin === 'string' && CABINS.includes(v.cabin) && typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency)
  && Number.isInteger(v.adults) && (v.adults as number) >= 1 && (v.adults as number) <= 9
  && Number.isInteger(v.children) && (v.children as number) >= 0 && (v.children as number) <= 8
  && ['any', 'star_alliance', 'oneworld', 'skyteam'].includes(v.alliance as string)
  && ['any', '0', '1', '2'].includes(v.maxStops as string) && ['one_way', 'round_trip'].includes(v.tripType as string);

const isDisplay = (v: unknown): v is Display =>
  isObj(v) && ['system', 'reduce', 'full'].includes(v.motion as string) && typeof v.showDisputed === 'boolean' && typeof v.showLabels === 'boolean';

/**
 * Parse a decrypted document. Unknown countries and malformed entries are
 * dropped (provinces and cities, CN-GD, are kept by their id's shape);
 * anything that isn't a Country Tracker document returns null.
 */
export function parseDoc(json: unknown, knownIds: Set<string>): SyncDoc | null {
  if (!isObj(json) || json.app !== 'country-tracker' || json.v !== SYNC_DOC_VERSION || !isObj(json.travel)) return null;
  const doc = emptyDoc();
  for (const [id, e] of Object.entries(json.travel)) {
    if (!(knownIds.has(id) || isPlaceId(id)) || !isObj(e) || typeof e.v !== 'boolean' || typeof e.w !== 'boolean' || !isTime(e.t)) continue;
    doc.travel[id] = { v: e.v, w: e.w, t: e.t };
  }
  const p = isObj(json.prefs) ? json.prefs : {};
  const passport = field(p.passport, (v): v is string | null => v === null || isPassportId(v));
  const homeAirport = field(p.homeAirport, isHomeAirport);
  const flight = field(p.flight, isFlight);
  const display = field(p.display, isDisplay);
  const sheetTheme = field(p.sheetTheme, isSheetTheme);
  const cities = field(p.cities, isCityMode);
  if (passport) doc.prefs.passport = passport;
  if (homeAirport) doc.prefs.homeAirport = homeAirport;
  if (flight) doc.prefs.flight = flight;
  if (display) doc.prefs.display = display;
  if (sheetTheme) doc.prefs.sheetTheme = sheetTheme;
  if (cities) doc.prefs.cities = cities;
  return doc;
}
