/**
 * Capitals and biggest cities per destination (bundled, works offline).
 * Built by scripts/data/build-cities.ts from GeoNames.
 */

/** 0 = not a capital, 1 = capital, 2 = another official seat (seat of government, administrative centre…). */
export type CapitalKind = 0 | 1 | 2;

/**
 * One city: [name, lat, lon, population, capital, rank, role?, area?].
 * rank is the city's size order in its country (1 = biggest) after places within
 * MERGE_KM of a bigger one are merged into it, or 0 for a small capital below the
 * file's minPopulation; role only for capitals and seats ('' when absent); area
 * names the bigger city a capital sits within (New Delhi: "Delhi"), and then rank
 * is that city's.
 */
export type CityRow = [string, number, number, number, CapitalKind, number, string?, string?];

export interface CitiesFile {
  /** Date the GeoNames extract was downloaded (YYYY-MM-DD). */
  version: string;
  /** GeoNames (places, capitals) and Wikidata (populations). */
  sources: { name: string; url: string; license: string }[];
  /** Smallest population for a city that isn't a capital. */
  minPopulation: number;
  /** Rows per destination id, biggest first. */
  countries: Record<string, CityRow[]>;
}

export interface City {
  country: string;
  name: string;
  lat: number;
  lon: number;
  pop: number;
  cap: CapitalKind;
  rank: number;
  role?: string;
  /** The bigger city this one lies within, e.g. Delhi for New Delhi. */
  area?: string;
}

export type CityMode = 'off' | 'capitals' | 'largest';
export const CITY_MODES: CityMode[] = ['off', 'capitals', 'largest'];
/** Cities listed per country (capitals are added if they are not among them). */
export const TOP_CITIES = 5;
/** Places closer than this to a bigger one count as part of it (boroughs, suburbs, twin towns). */
export const MERGE_KM = 25;

export function decodeCities(file: CitiesFile): Map<string, City[]> {
  const out = new Map<string, City[]>();
  for (const [country, rows] of Object.entries(file.countries)) {
    out.set(country, rows.map(([name, lat, lon, pop, cap, rank, role, area]) => ({ country, name, lat, lon, pop, cap, rank, ...(role ? { role } : {}), ...(area ? { area } : {}) })));
  }
  return out;
}

/** The biggest cities in a country, biggest first. */
export function largestCities(list: readonly City[], n = TOP_CITIES): City[] {
  return list.filter((c) => c.rank >= 1 && c.rank <= n && !c.area).sort((a, b) => a.rank - b.rank || b.pop - a.pop);
}

/** Capitals first, then other official seats; biggest first within each. */
export function capitalsOf(list: readonly City[]): City[] {
  return list.filter((c) => c.cap > 0).sort((a, b) => a.cap - b.cap);
}

/** Capitals and seats that are not themselves among the biggest cities shown: Canberra, Washington, New Delhi. */
export function capitalsOutsideTop(list: readonly City[], n = TOP_CITIES): City[] {
  return capitalsOf(list).filter((c) => c.rank > n || c.rank === 0 || !!c.area);
}

/**
 * Cities to try to place on the globe, most important first. Capitals mode: every
 * capital and official seat. Largest mode: each country's biggest city, then its
 * second, and so on up to maxRank, with capitals right after the biggest cities.
 */
export function globeCities(byCountry: ReadonlyMap<string, readonly City[]>, mode: CityMode, maxRank: number): City[] {
  if (mode === 'off') return [];
  const all = [...byCountry.values()].flat();
  if (mode === 'capitals') {
    return all.filter((c) => c.cap > 0).sort((a, b) => a.cap - b.cap || b.pop - a.pop);
  }
  const picked = all.filter((c) => (c.rank >= 1 && c.rank <= maxRank && !c.area) || c.cap === 1);
  const order = (c: City) => (c.rank === 1 ? 0 : c.cap === 1 ? 1 : c.rank);
  return picked.sort((a, b) => order(a) - order(b) || b.pop - a.pop);
}

/** How many size ranks to show at a camera altitude (more as you zoom in). */
export function cityRanksForAltitude(altitude: number): number {
  return altitude >= 2.2 ? 1 : altitude >= 1.4 ? 2 : altitude >= 0.8 ? 3 : TOP_CITIES;
}

/** "12.7 million", "648,000", "64,900", "1,100" — figures are approximate, so rounded. */
export function formatCityPopulation(n: number): string {
  if (!(n > 0)) return 'Not available';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 1 : 2).replace(/\.?0+$/, '')} million`;
  const step = n >= 100_000 ? 1000 : n >= 10_000 ? 100 : 10;
  return (Math.round(n / step) * step).toLocaleString('en-US');
}

export function ordinal(n: number): string {
  const t = n % 100;
  const s = t >= 11 && t <= 13 ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th';
  return `${n}${s}`;
}

/** Great-circle distance in kilometres. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r;
  const dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x)));
}

export interface RankInput { id: number; lat: number; lon: number; pop: number }

/**
 * Size ranks within one country. Places are taken biggest first; one within
 * mergeKm of a place already kept is folded into it (Brooklyn into New York),
 * except places in `own` (capitals), which always count as cities of their own.
 * Returns the kept places, biggest first.
 */
export function rankPlaces<T extends RankInput>(places: readonly T[], mergeKm = MERGE_KM, own: ReadonlySet<number> = new Set()): T[] {
  const kept: T[] = [];
  for (const p of [...places].sort((a, b) => b.pop - a.pop || a.id - b.id)) {
    if (!own.has(p.id) && kept.some((k) => distanceKm(k, p) < mergeKm)) continue;
    kept.push(p);
  }
  return kept;
}
