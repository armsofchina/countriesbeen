/**
 * Places inside a country, tracked like countries: China's provinces and cities,
 * and the US states. Each is a travel record with its own id, so saving, backup,
 * restore and sync work unchanged.
 *
 * Ids: a province or state is its ISO 3166-2 code (CN-GD, US-CA); a city is the
 * province code plus its official division code (CN-GD-440300 for Shenzhen).
 * Municipalities and special administrative regions (Beijing, Hong Kong…) are one
 * city each, with the province's own id. US states have no cities.
 */

export type ProvinceKind = 'province' | 'region' | 'municipality' | 'sar' | 'state' | 'district' | 'territory';
/** c city · p prefecture · a autonomous prefecture · l league · d governed directly by the province (county level). */
export type CityKind = 'c' | 'p' | 'a' | 'l' | 'd';

export interface ProvinceRow {
  id: string;
  name: string;
  /** Chinese name (China only). */
  zh?: string;
  kind: ProvinceKind;
  /** Id of its capital city, where the country has a city list (China). */
  capital?: string;
  capitalName?: string;
  /** Where its name goes on the globe: [lon, lat]. */
  label: [number, number];
  /** Land area in km²: bigger places get names first. */
  area: number;
  /** The city on the globe that stands for this place (Beijing, Washington), so only one of the names shows. */
  sameAs?: string;
}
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
  /** Its cities, the capital first, then by name. Empty for single-city provinces and US states. */
  cities: PlaceCity[];
  capital: string | null;
  capitalName: string | null;
  label: [number, number];
  area: number;
  sameAs: string | null;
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

export interface PlaceCountry {
  iso2: string;
  /** Tab label. */
  tab: string;
  /** What its main divisions are called, one and many. */
  unit: string;
  units: string;
  /** Kinds counted as main divisions (all when absent); the others are listed apart. */
  main?: ProvinceKind[];
  /** Heading for the places that aren't main divisions. */
  others?: string;
  /** Whether its places have cities to tick off. */
  cities: boolean;
  /** Where its places are ticked off, for hints elsewhere in the app. */
  where: string;
  /** Show Chinese names under the English ones on the globe at the closest zoom. */
  zhLabels?: boolean;
}

/** Countries with places to tick off, by destination id. */
export const PLACE_COUNTRIES: Record<string, PlaceCountry> = {
  chn: { iso2: 'CN', tab: 'Provinces', unit: 'province', units: 'provinces', cities: true, where: 'China’s Provinces tab', zhLabels: true },
  usa: {
    iso2: 'US', tab: 'States', unit: 'state', units: 'states', main: ['state'], others: 'D.C. and territories', cities: false,
    where: 'the States tab of the United States',
  },
};
const COUNTRY_BY_ISO2: Record<string, string> = Object.fromEntries(Object.entries(PLACE_COUNTRIES).map(([id, c]) => [c.iso2, id]));
/** Places the globe draws as territories (Hong Kong, Puerto Rico…), by territory id. */
export const TERRITORY_PLACE: Record<string, string> = {
  't:HKG': 'CN-HK', 't:MAC': 'CN-MO',
  't:PRI': 'US-PR', 't:GUM': 'US-GU', 't:VIR': 'US-VI', 't:ASM': 'US-AS', 't:MNP': 'US-MP',
};
/** A main division (a state), or one listed apart (D.C., a territory). */
export const isMainPlace = (p: Pick<Province, 'country' | 'kind'>) => PLACE_COUNTRIES[p.country]?.main?.includes(p.kind) ?? true;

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
  state: 'State',
  district: 'Federal district',
  territory: 'Territory',
};

export function decodePlaces(file: PlacesFile, country: string): CountryPlaces | null {
  const raw = file.countries[country];
  if (!raw) return null;
  const cityById = new Map<string, PlaceCity>();
  const byProvince = new Map<string, PlaceCity[]>();
  const capitals = new Set(raw.provinces.map((p) => p.capital).filter(Boolean));
  for (const [id, name, zh, kind] of raw.cities) {
    const [short, type] = splitPlaceName(name);
    const c: PlaceCity = { id, province: provinceOf(id), name, short, type, zh, kind, capital: capitals.has(id) };
    cityById.set(id, c);
    const list = byProvince.get(c.province) ?? [];
    list.push(c);
    byProvince.set(c.province, list);
  }
  const provinces: Province[] = raw.provinces.map((r) => ({
    id: r.id, country, name: r.name, zh: r.zh ?? '', kind: r.kind, capital: r.capital ?? null, capitalName: r.capitalName ?? null,
    label: r.label, area: r.area, sameAs: r.sameAs ?? null,
    cities: (byProvince.get(r.id) ?? []).sort((a, b) => Number(b.capital) - Number(a.capital) || a.name.localeCompare(b.name)),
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

/** Main divisions (provinces, states), the places listed apart (D.C., territories) and cities. */
export interface PlaceProgress { provinces: number; provinceTotal: number; others: number; otherTotal: number; cities: number; cityTotal: number }
export function placeProgress(data: CountryPlaces, visited: Visited): PlaceProgress {
  const out: PlaceProgress = { provinces: 0, provinceTotal: 0, others: 0, otherTotal: 0, cities: 0, cityTotal: data.cityTotal };
  for (const p of data.provinces) {
    const on = provinceVisited(p, visited);
    if (isMainPlace(p)) { out.provinceTotal++; if (on) out.provinces++; }
    else { out.otherTotal++; if (on) out.others++; }
    for (const id of cityIdsOf(p)) if (visited(id)) out.cities++;
  }
  return out;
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

/** Lowercase, without accents, apostrophes, dots or spaces, so "Xi'an" / "xian", "Ürümqi" / "urumqi" and "D.C." / "dc" match. */
export function foldPlaceName(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[\s'’‘`.,-]/g, '');
}
