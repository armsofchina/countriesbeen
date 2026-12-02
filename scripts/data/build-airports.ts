/**
 * Builds src/data/generated/airports.json — a versioned, compact airport directory.
 *
 * Source: OurAirports (public domain). Kept: large, medium and small airports
 * that have scheduled passenger service and an IATA code. Excluded: closed
 * airports, heliports, seaplane bases, balloon ports and airports without
 * scheduled service. Timezones are derived offline from coordinates
 * (@photostructure/tz-lookup, IANA zone names).
 *
 * Also emits per-destination arrival airport suggestions (curated list in
 * data/manual/major-airports.json, automatic fallback) and documented gateway
 * airports (data/manual/gateways.json).
 */
import { join } from 'node:path';
import tzlookup from '@photostructure/tz-lookup';
import {
  MANUAL, GENERATED, download, readJson, writeJson, readMaybeGzip, parseCsv, readRegistry, today,
} from './lib.ts';
import { SOURCES } from './sources.ts';

const TYPE_CODE: Record<string, 'L' | 'M' | 'S'> = { large_airport: 'L', medium_airport: 'M', small_airport: 'S' };

async function main() {
  const registry = readRegistry();
  const rows = parseCsv(readMaybeGzip(await download(SOURCES.ourAirports.url, SOURCES.ourAirports.file)));
  const countriesCsv = parseCsv(readMaybeGzip(await download(SOURCES.ourAirportsCountries.url, SOURCES.ourAirportsCountries.file)));
  const countryName = new Map(countriesCsv.map((c) => [c.code, c.name]));
  const iso2ToDest = new Map(registry.destinations.filter((d) => d.mappings.ourAirports).map((d) => [d.mappings.ourAirports!, d.id]));

  const metroFile = readJson<Record<string, string[] | string>>(join(MANUAL, 'metro-areas.json'));
  const metroOf = new Map<string, string>();
  for (const [metro, codes] of Object.entries(metroFile)) if (Array.isArray(codes)) for (const c of codes) metroOf.set(c, metro);
  const cleanCity = (m: string) => m.replace(/\s*\(.*?\)\s*/g, ' ').split(',')[0].trim();

  // [ident, iata, name, city, iso2, lat, lon, tz, type, destId, metro]
  type Row = [string, string, string, string, string, number, number, string, 'L' | 'M' | 'S', string | null, string];
  const airports: Row[] = [];
  const seenIata = new Map<string, Row>();
  const skipped = { noService: 0, noIata: 0, type: 0, dupIata: 0 };
  for (const r of rows) {
    const type = TYPE_CODE[r.type];
    if (!type) { skipped.type++; continue; }
    if (r.scheduled_service !== 'yes') { skipped.noService++; continue; }
    const iata = r.iata_code?.trim().toUpperCase();
    if (!iata || !/^[A-Z]{3}$/.test(iata)) { skipped.noIata++; continue; }
    const lat = Number(r.latitude_deg);
    const lon = Number(r.longitude_deg);
    const row: Row = [
      r.ident, iata, r.name.trim(), (r.municipality || '').trim(), r.iso_country,
      Number(lat.toFixed(4)), Number(lon.toFixed(4)), tzlookup(lat, lon), type, iso2ToDest.get(r.iso_country) ?? null,
      metroOf.get(iata) ?? (cleanCity(r.municipality || '') || r.name.trim()),
    ];
    const prev = seenIata.get(iata);
    if (prev) {
      // Keep the larger facility when two records share an IATA code.
      skipped.dupIata++;
      const rank = { L: 3, M: 2, S: 1 };
      if (rank[type] > rank[prev[8]]) airports[airports.indexOf(prev)] = row;
      continue;
    }
    seenIata.set(iata, row);
    airports.push(row);
  }
  airports.sort((a, b) => a[1].localeCompare(b[1]));
  const byIata = new Map(airports.map((a) => [a[1], a]));

  // Arrival suggestions per destination
  const curated = readJson<Record<string, string[]>>(join(MANUAL, 'major-airports.json'));
  const gateways = readJson<Record<string, { reason: string; gateways: { iata: string; onward: string }[] }>>(join(MANUAL, 'gateways.json'));
  const errors: string[] = [];
  const suggestions: Record<string, { major: string[]; all: number; gateways?: { iata: string; onward: string; country: string }[]; gatewayReason?: string }> = {};
  for (const d of registry.destinations) {
    const own = airports.filter((a) => a[9] === d.id);
    let major: string[] = [];
    if (curated[d.id]) {
      for (const code of curated[d.id]) {
        const a = byIata.get(code);
        if (!a) errors.push(`${d.id}: curated airport ${code} not in directory`);
        else if (a[9] !== d.id) errors.push(`${d.id}: curated airport ${code} is in ${a[4]}`);
        else major.push(code);
      }
    } else {
      const capital = (d.capital ?? '').toLowerCase();
      const score = (a: Row) => ({ L: 30, M: 20, S: 10 })[a[8]] + (capital && a[3] && capital.includes(a[3].toLowerCase()) ? 5 : 0);
      major = [...own].sort((a, b) => score(b) - score(a) || a[1].localeCompare(b[1])).slice(0, 4).map((a) => a[1]);
    }
    const entry: (typeof suggestions)[string] = { major, all: own.length };
    if (gateways[d.id]) {
      entry.gatewayReason = gateways[d.id].reason;
      entry.gateways = gateways[d.id].gateways.map((g) => {
        const a = byIata.get(g.iata);
        if (!a) errors.push(`${d.id}: gateway ${g.iata} not in directory`);
        return { ...g, country: a ? a[4] : '' };
      });
    }
    if (!own.length && !entry.gateways?.length) errors.push(`${d.id}: no scheduled airport and no documented gateway`);
    suggestions[d.id] = entry;
  }
  if (errors.length) {
    console.error('Airport validation failed:\n  ' + errors.join('\n  '));
    process.exit(1);
  }

  const usedCountries = [...new Set(airports.map((a) => a[4]))].sort();
  writeJson(join(GENERATED, 'airports.json'), {
    version: today(),
    source: {
      name: 'OurAirports',
      url: SOURCES.ourAirports.home,
      license: SOURCES.ourAirports.license,
      retrieved: today(),
      filter: 'Large, medium and small airports with scheduled passenger service and an IATA code; closed airports, heliports, seaplane bases and balloon ports excluded.',
      timezones: 'IANA zones derived from coordinates with @photostructure/tz-lookup.',
    },
    fields: ['ident', 'iata', 'name', 'city', 'country', 'lat', 'lon', 'tz', 'type', 'destination', 'metro'],
    countries: Object.fromEntries(usedCountries.map((c) => [c, countryName.get(c) ?? c])),
    airports,
    suggestions,
  }, false);
  const noAirport = registry.destinations.filter((d) => !suggestions[d.id].all).map((d) => d.id);
  console.log(`Airports: ${airports.length} (skipped ${JSON.stringify(skipped)}). Destinations relying on gateways: ${noAirport.join(' ')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
