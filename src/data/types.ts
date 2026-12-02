export type DestinationStatus = 'un-member' | 'un-observer' | 'other';

export interface Destination {
  id: string;
  name: string;
  status: DestinationStatus;
  core: boolean;
  iso2: string;
  iso3: string;
  isoOfficial: boolean;
  capital: string | null;
  region: string | null;
  subregion: string | null;
  aliases: string[];
  wikidata: string | null;
}

export interface FhRecord {
  slug: string;
  name: string;
  status: 'Free' | 'Partly Free' | 'Not Free';
  score: number;
  pr: number | null;
  cl: number | null;
  url: string;
  territory: boolean;
}

export interface CountryStats {
  pop: number | null;
  popRank?: number;
  gdp: { v: number; y: number; src: 'wb' | 'imf'; est: boolean } | null;
  /** GDP per capita, PPP, current international $ (kept separate from nominal). */
  ppp: { v: number; y: number; src: 'wb' | 'imf'; est: boolean } | null;
  fh: FhRecord[];
  fhRelated: FhRecord[];
  rel: { year: number; src: string; url: string; groups: [string, number][]; note?: string } | null;
}

export interface StatsFile {
  version: string;
  population: { year: number; variant: string; source: string; url: string; rankDenominator: number };
  gdp: { indicator: string; wb: { name: string; url: string }; imf: { name: string; url: string }; retrieved: string };
  gdpPpp: { indicator: string; unit: string; wb: { name: string; url: string }; imf: { name: string; url: string }; retrieved: string };
  freedomHouse: { edition: number; label: string; reportUrl: string; terms: string; retrieved: string };
  religion: { name: string; url: string; retrieved: string };
  countries: Record<string, CountryStats>;
}

export interface GeoMeta {
  version: string;
  source: { name: string; version: string; url: string; license: string; modificationsFile: string; simplification: string; disclaimer: string };
  destinations: Record<string, { focus: [number, number]; radius: number; areaKm2: number; marker: boolean; parts: number }>;
  territories: Record<string, { name: string; sovereign: string | null; note: string | null }>;
  disputedPaths: { name: string; note: string; coords: [number, number][] }[];
  disputedAreas: { name: string; note: string; at: number[] }[];
}

export interface Place {
  n: string;
  loc: string | null;
  c: [number, number] | null;
  cat: string[];
  d: string;
  rel: string | null;
  per: string | null;
  pv: number;
  sl: number;
  wh: string | null;
  wp: string | null;
}

export interface AttractionsFile {
  version: string;
  checked: string;
  method: Record<string, string | number>;
  places: Record<string, Place>;
  countries: Record<string, { top: string[]; hr: string[]; candidates: number }>;
}

export type AirportRow = [string, string, string, string, string, number, number, string, 'L' | 'M' | 'S', string | null, string];

export interface AirportsFile {
  version: string;
  source: { name: string; url: string; license: string; retrieved: string; filter: string; timezones: string };
  countries: Record<string, string>;
  airports: AirportRow[];
  suggestions: Record<string, {
    major: string[];
    all: number;
    gateways?: { iata: string; onward: string; country: string }[];
    gatewayReason?: string;
  }>;
}

export interface Airport {
  ident: string;
  iata: string;
  name: string;
  city: string;
  country: string;
  countryName: string;
  lat: number;
  lon: number;
  tz: string;
  type: 'L' | 'M' | 'S';
  dest: string | null;
  /** Metropolitan area used to group airports when comparing cities. */
  metro: string;
}

export interface SourcesFile {
  version: string;
  sources: { key: string; name: string; url: string; license: string }[];
  geometryModifications: {
    reassignAreas: { name: string; to: string; basis: string }[];
    mergeFeatures: { neAdm0A3: string; into: string; basis: string }[];
    separateDestinations: { id: string; basis: string }[];
    disputedOverlay: { rendering: string };
  };
  gaps: { id: string; field: string; reason: string }[];
}
