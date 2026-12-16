/**
 * Provinces and cities inside a country (China for now), tracked like countries:
 * each is a travel record with its own id, so saving, backup, restore and sync
 * work unchanged.
 *
 * Ids: a province is its ISO 3166-2 code (CN-GD); a city is the province code
 * plus its official division code (CN-GD-440300 for Shenzhen). Municipalities
 * and special administrative regions (Beijing, Hong Kong…) are one city each,
 * with the province's own id.
 */

export type ProvinceKind = 'province' | 'region' | 'municipality' | 'sar';
/** c city · p prefecture · a autonomous prefecture · l league · d governed directly by the province (county level). */
export type CityKind = 'c' | 'p' | 'a' | 'l' | 'd';

/** [id, English, Chinese, kind, capital city id or ''] */
export type ProvinceRow = [string, string, string, ProvinceKind, string];
/** [id, English, Chinese, kind] */
export type CityRow = [string, string, string, CityKind];

export interface PlacesFile {
  version: string;
  sources: { name: string; url: string; license: string }[];
  countries: Record<string, { provinces: ProvinceRow[]; cities: CityRow[] }>;
}

export interface Province {
  id: string;
  country: string;
  name: string;
  zh: string;
  kind: ProvinceKind;
  /** Its cities, the capital first, then by name. Empty for single-city provinces. */
  cities: PlaceCity[];
  capital: string | null;
}

export interface PlaceCity {
  id: string;
  province: string;
  /** Full English name ("Xishuangbanna Dai Autonomous Prefecture"). */
  name: string;
  /** The place name alone ("Xishuangbanna") and what kind of place it is ("Dai Autonomous Prefecture"), for display. */
  short: string;
  type: string;
  zh: string;
  kind: CityKind;
  capital: boolean;
}

/** "Xishuangbanna Dai Autonomous Prefecture" → ["Xishuangbanna", "Dai Autonomous Prefecture"]; "Guilin" → ["Guilin", ""]. */
export function splitPlaceName(name: string): [string, string] {
  const m = /^(\S+)\s+(.*\b(?:Prefecture|League|County))$/.exec(name);
  return m ? [m[1], m[2]] : [name, ''];
}

export interface CountryPlaces {
  country: string;
  /** Alphabetical by English name. */
  provinces: Province[];
  provinceById: Map<string, Province>;
  cityById: Map<string, PlaceCity>;
  cityTotal: number;
}

/** Countries with provinces to tick off, by destination id, and their ISO 3166-1 code. */
export const PLACE_COUNTRIES: Record<string, string> = { chn: 'CN' };
const COUNTRY_BY_ISO2: Record<string, string> = Object.fromEntries(Object.entries(PLACE_COUNTRIES).map(([id, iso]) => [iso, id]));

/** A province or city id (CN-GD, CN-GD-440300). Country ids are lowercase, so they never match. */
export const isPlaceId = (id: unknown): id is string => typeof id === 'string' && /^[A-Z]{2}-[A-Z]{2}(-[0-9A-Z]{1,12})?$/.test(id);

/** The destination id a place belongs to (chn), or null. */
export function placeCountry(id: string): string | null {
  return isPlaceId(id) ? COUNTRY_BY_ISO2[id.slice(0, 2)] ?? null : null;
}
export const provinceOf = (id: string) => id.slice(0, 5);

export const singleCity = (p: Pick<Province, 'kind'>) => p.kind === 'municipality' || p.kind === 'sar';

/** The ids that count as cities in a province (a municipality is its own one city). */
export const cityIdsOf = (p: Province) => (singleCity(p) ? [p.id] : p.cities.map((c) => c.id));

export const PROVINCE_KIND_LABEL: Record<ProvinceKind, string> = {
  province: 'Province',
  region: 'Autonomous region',
  municipality: 'Municipality',
  sar: 'Special administrative region',
};

export function decodePlaces(file: PlacesFile, country: string): CountryPlaces | null {
  const raw = file.countries[country];
  if (!raw) return null;
  const cityById = new Map<string, PlaceCity>();
  const byProvince = new Map<string, PlaceCity[]>();
  const capitals = new Set(raw.provinces.map((p) => p[4]).filter(Boolean));
  for (const [id, name, zh, kind] of raw.cities) {
    const [short, type] = splitPlaceName(name);
    const c: PlaceCity = { id, province: provinceOf(id), name, short, type, zh, kind, capital: capitals.has(id) };
    cityById.set(id, c);
    const list = byProvince.get(c.province) ?? [];
    list.push(c);
    byProvince.set(c.province, list);
  }
  const provinces: Province[] = raw.provinces.map(([id, name, zh, kind, capital]) => ({
    id, country, name, zh, kind, capital: capital || null,
    cities: (byProvince.get(id) ?? []).sort((a, b) => Number(b.capital) - Number(a.capital) || a.name.localeCompare(b.name)),
  }));
  provinces.sort((a, b) => a.name.localeCompare(b.name));
  const cityTotal = provinces.reduce((n, p) => n + cityIdsOf(p).length, 0);
  return { country, provinces, provinceById: new Map(provinces.map((p) => [p.id, p])), cityById, cityTotal };
}

type Visited = (id: string) => boolean;

/** A province counts as visited when it is ticked or any of its cities is. */
export function provinceVisited(p: Province, visited: Visited): boolean {
  return visited(p.id) || p.cities.some((c) => visited(c.id));
}

export interface PlaceProgress { provinces: number; provinceTotal: number; cities: number; cityTotal: number }
export function placeProgress(data: CountryPlaces, visited: Visited): PlaceProgress {
  let provinces = 0;
  let cities = 0;
  for (const p of data.provinces) {
    if (provinceVisited(p, visited)) provinces++;
    for (const id of cityIdsOf(p)) if (visited(id)) cities++;
  }
  return { provinces, provinceTotal: data.provinces.length, cities, cityTotal: data.cityTotal };
}

export interface FlagChange { id: string; visited: boolean }

/**
 * What ticking or unticking a place changes:
 * - ticking a city also ticks its province, and the country if it isn't visited yet;
 * - ticking a province also ticks the country;
 * - unticking a province unticks its cities too (a city can't be visited without its province).
 */
export function placeChanges(data: CountryPlaces, id: string, value: boolean, visited: Visited): FlagChange[] {
  const out: FlagChange[] = [];
  const set = (pid: string, v: boolean) => { if (visited(pid) !== v) out.push({ id: pid, visited: v }); };
  const city = data.cityById.get(id);
  const province = data.provinceById.get(city ? city.province : id);
  if (!province) return out;
  if (value) {
    set(id, true);
    if (city) set(province.id, true);
    set(data.country, true);
  } else if (city) {
    set(id, false);
  } else {
    set(province.id, false);
    for (const c of province.cities) set(c.id, false);
  }
  return out;
}

/** Lowercase, without accents, apostrophes or spaces, so "Xi'an", "xian" and "Ürümqi" / "urumqi" match. */
export function foldPlaceName(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s'’‘`-]/g, '');
}
