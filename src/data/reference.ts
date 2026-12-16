/**
 * Bundled reference data. Small datasets are imported into the JS bundle; large
 * ones are emitted as hashed JSON assets (precached by the service worker) and
 * fetched on demand. Nothing here depends on the network after installation.
 */
import destinationsFile from './generated/destinations.json';
import statsFile from './generated/stats.json';
import geoMetaFile from './generated/geo-meta.json';
import geometryUrl from './generated/geometry.topo.json?url';
import airportsUrl from './generated/airports.json?url';
import attractionsUrl from './generated/attractions.json?url';
import sourcesUrl from './generated/sources.json?url';
import visasUrl from './generated/visas.json?url';
import citiesUrl from './generated/cities.json?url';
import provincesUrl from './generated/provinces.json?url';
import provinceShapesUrl from './generated/provinces.topo.json?url';
import type { Airport, AirportsFile, AttractionsFile, Destination, GeoMeta, SourcesFile, StatsFile } from './types';
import type { VisaFile } from '../shared/visa';
import { decodeCities, type CitiesFile, type City } from '../shared/cities';
import { decodePlaces, type CountryPlaces, type PlacesFile } from '../shared/places';

export const DESTINATIONS = (destinationsFile as { destinations: Destination[] }).destinations;
export const CORE_COUNT = (destinationsFile as { coreCount: number }).coreCount;
export const REGISTRY_VERSION = (destinationsFile as { version: string }).version;
export const STATS = statsFile as unknown as StatsFile;
export const GEO_META = geoMetaFile as unknown as GeoMeta;
export const DEST_BY_ID = new Map(DESTINATIONS.map((d) => [d.id, d]));
export const CORE_IDS = DESTINATIONS.filter((d) => d.core).map((d) => d.id);

/** URLs that must be in the offline cache before the app reports "Ready for offline use". */
export const CRITICAL_DATA_URLS = [geometryUrl, airportsUrl, attractionsUrl, sourcesUrl, visasUrl, citiesUrl, provincesUrl, provinceShapesUrl];

const cache = new Map<string, Promise<unknown>>();
function loadJson<T>(url: string): Promise<T> {
  let p = cache.get(url) as Promise<T> | undefined;
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Failed to load ${url}: ${r.status}`);
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

export const loadGeometry = () => loadJson<import('topojson-specification').Topology>(geometryUrl);
export const loadAttractions = () => loadJson<AttractionsFile>(attractionsUrl);
export const loadSources = () => loadJson<SourcesFile>(sourcesUrl);
export const loadVisas = () => loadJson<VisaFile>(visasUrl);

export interface CityDirectory { file: CitiesFile; byCountry: Map<string, City[]> }
let cityIndex: Promise<CityDirectory> | null = null;
export function loadCities(): Promise<CityDirectory> {
  if (!cityIndex) {
    cityIndex = loadJson<CitiesFile>(citiesUrl).then((file) => ({ file, byCountry: decodeCities(file) }));
    cityIndex.catch(() => { cityIndex = null; });
  }
  return cityIndex;
}

/** Provinces and cities to tick off in a country (China), or null for countries without them. */
const placesIndex = new Map<string, Promise<CountryPlaces | null>>();
export function loadPlaces(country: string): Promise<CountryPlaces | null> {
  let p = placesIndex.get(country);
  if (!p) {
    p = loadJson<PlacesFile>(provincesUrl).then((file) => decodePlaces(file, country));
    p.catch(() => placesIndex.delete(country));
    placesIndex.set(country, p);
  }
  return p;
}
/** Province shapes for the globe (TopoJSON object "provinces", each with an id property). */
export const loadProvinceShapes = () => loadJson<import('topojson-specification').Topology>(provinceShapesUrl);

let airportIndex: Promise<AirportDirectory> | null = null;
export interface AirportDirectory {
  file: AirportsFile;
  list: Airport[];
  byIata: Map<string, Airport>;
}
export function loadAirports(): Promise<AirportDirectory> {
  if (!airportIndex) {
    airportIndex = loadJson<AirportsFile>(airportsUrl).then((file) => {
      const list: Airport[] = file.airports.map((r) => ({
        ident: r[0], iata: r[1], name: r[2], city: r[3], country: r[4],
        countryName: file.countries[r[4]] ?? r[4], lat: r[5], lon: r[6], tz: r[7], type: r[8], dest: r[9], metro: r[10],
      }));
      return { file, list, byIata: new Map(list.map((a) => [a.iata, a])) };
    });
    airportIndex.catch(() => { airportIndex = null; });
  }
  return airportIndex;
}
