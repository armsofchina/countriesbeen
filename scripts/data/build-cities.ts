/**
 * Builds src/data/generated/cities.json — each destination's capital(s) and its
 * biggest cities, for the globe's cities layer and the Overview tab.
 *
 * Sources: GeoNames cities500 (CC BY 4.0) for places, coordinates and capitals;
 * populations from Wikidata (CC0, latest dated figure, matched on GeoNames id)
 * for places of WIKIDATA_MIN_POPULATION or more when it roughly agrees with
 * GeoNames (MAX_DISAGREEMENT), otherwise GeoNames. Figures are for city limits;
 * sources and years vary by country.
 *
 * - Capitals: data/manual/capital-cities.json for countries with several seats or
 *   a disputed status; every other capital is matched by name from the registry
 *   (GeoNames national capitals preferred).
 * - Biggest cities: places of at least MIN_POPULATION, biggest first, with places
 *   within MERGE_KM of a bigger one folded into it (boroughs, wards, suburbs).
 *   Capitals always count as their own city, except one inside a city of
 *   AREA_MIN_POPULATION+ (New Delhi in Delhi), which is described as part of it.
 * - Places with clearly wrong figures, and districts of city-provinces, are
 *   listed in the manual file and left out.
 */
import { join } from 'node:path';
import { existsSync, statSync } from 'node:fs';
import { GENERATED, MANUAL, RAW, download, readJson, readRegistry, readZipEntry, sleep, sparql, writeJson } from './lib.ts';
import { SOURCES } from './sources.ts';
import { MERGE_KM, TOP_CITIES, distanceKm, rankPlaces, type CapitalKind, type CitiesFile, type CityRow } from '../../src/shared/cities.ts';

const MIN_POPULATION = 15_000;
/** A capital this close to a city at least AREA_RATIO times bigger is part of it (New Delhi in Delhi). */
const AREA_KM = 10;
const AREA_RATIO = 3;
const AREA_MIN_POPULATION = 500_000;
/** Places this big (and every capital) get their population from Wikidata when it has one. */
const WIKIDATA_MIN_POPULATION = 50_000;
/**
 * Wikidata updates a GeoNames figure only when the two roughly agree. Beyond this
 * factor one of them describes a different area (a metro region, a province, a
 * single district), and GeoNames is kept: its figures are more consistent
 * between cities of the same country.
 */
const MAX_DISAGREEMENT = 2.5;
const WIKIDATA_CACHE = join(RAW, 'wikidata-city-populations.json');

interface WdPop { pop: number; date: string }

/**
 * Latest population per GeoNames id from Wikidata (P1566 → P1082): preferred-rank
 * statements first, then the most recent point in time. Cached in data/raw;
 * REFRESH=1 queries again.
 */
async function wikidataPopulations(ids: number[]): Promise<Map<number, WdPop>> {
  const cache: Record<string, WdPop | null> = existsSync(WIKIDATA_CACHE) && !process.env.REFRESH ? readJson(WIKIDATA_CACHE) : {};
  const missing = ids.filter((id) => !(String(id) in cache));
  for (let i = 0; i < missing.length; i += 250) {
    const batch = missing.slice(i, i + 250);
    const rows = await sparql(`SELECT ?gn ?pop ?date ?rank WHERE {
      VALUES ?gn { ${batch.map((id) => `"${id}"`).join(' ')} }
      ?item wdt:P1566 ?gn; p:P1082 ?st. ?st ps:P1082 ?pop; wikibase:rank ?rank.
      OPTIONAL { ?st pq:P585 ?date }
      FILTER(?rank != wikibase:DeprecatedRank)
    }`);
    const best = new Map<string, { pop: number; date: string; preferred: boolean }>();
    for (const r of rows) {
      const cand = { pop: Math.round(Number(r.pop)), date: (r.date ?? '').slice(0, 10), preferred: r.rank.endsWith('PreferredRank') };
      if (!(cand.pop > 0)) continue;
      const cur = best.get(r.gn);
      if (!cur || (cand.preferred && !cur.preferred) || (cand.preferred === cur.preferred && cand.date > cur.date)) best.set(r.gn, cand);
    }
    for (const id of batch) {
      const b = best.get(String(id));
      cache[id] = b ? { pop: b.pop, date: b.date } : null;
    }
    console.log(`  Wikidata populations: ${Math.min(i + 250, missing.length)}/${missing.length}`);
    await sleep(1500);
  }
  if (missing.length) writeJson(WIKIDATA_CACHE, cache, false);
  const out = new Map<number, WdPop>();
  for (const id of ids) { const v = cache[id]; if (v) out.set(id, v); }
  return out;
}
/** Populated places only: no city sections, localities, farms, ruins or historical capitals. */
const FEATURE_CODES = new Set(['PPL', 'PPLA', 'PPLA2', 'PPLA3', 'PPLA4', 'PPLC', 'PPLG']);

interface Place { id: number; name: string; ascii: string; alt: string[]; lat: number; lon: number; code: string; pop: number; admin1: string }
interface Manual {
  capitals: Record<string, [number, CapitalKind, string, string?][]>;
  exclude: Record<string, string>;
  /** GeoNames id of a city that is a province of its own → why its province-mates are its districts. */
  cityProvinces: Record<string, string>;
  /** "destination id:GeoNames name" → English name. */
  names: Record<string, string>;
}

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const round3 = (n: number) => Math.round(n * 1000) / 1000;

async function main() {
  const registry = readRegistry();
  const manual = readJson<Manual>(join(MANUAL, 'capital-cities.json'));
  const zip = await download(SOURCES.geonamesCities.url, SOURCES.geonamesCities.file);
  const text = readZipEntry(zip, 'cities500.txt').toString('utf8');

  const byIso2 = new Map(registry.destinations.map((d) => [d.iso2, d.id]));
  const manualIds = new Set(Object.values(manual.capitals).flat().map(([id]) => id));
  const perCountry = new Map<string, Place[]>();
  const byId = new Map<number, Place>();
  const byIdAll = new Set<number>();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const c = line.split('\t');
    const id = Number(c[0]);
    const country = byIso2.get(c[8]);
    if (country) byIdAll.add(id);
    if (!country || manual.exclude[id]) continue;
    if (!FEATURE_CODES.has(c[7]) && !manualIds.has(id)) continue;
    const place: Place = { id, name: c[1], ascii: c[2], alt: c[3] ? c[3].split(',') : [], lat: Number(c[4]), lon: Number(c[5]), code: c[7], pop: Number(c[14]) || 0, admin1: c[10] };
    byId.set(id, place);
    if (!perCountry.has(country)) perCountry.set(country, []);
    perCountry.get(country)!.push(place);
  }

  const problems: string[] = [];
  // Districts of city-provinces (Bangkok) are dropped: they are part of the city.
  for (const cityId of Object.keys(manual.cityProvinces)) {
    const city = byId.get(Number(cityId));
    if (!city) { problems.push(`city province ${cityId} not found`); continue; }
    for (const list of perCountry.values()) {
      if (!list.includes(city)) continue;
      for (let i = list.length - 1; i >= 0; i--) if (list[i] !== city && list[i].admin1 === city.admin1) list.splice(i, 1);
    }
  }
  // Capitals and official seats.
  type Cap = { place: Place; kind: CapitalKind; role: string; name?: string };
  const capsOf = new Map<string, Cap[]>();
  for (const d of registry.destinations) {
    const places = perCountry.get(d.id) ?? [];
    const caps: Cap[] = [];
    capsOf.set(d.id, caps);
    if (manual.capitals[d.id]) {
      for (const [id, kind, role, name] of manual.capitals[d.id]) {
        const place = byId.get(id);
        if (!place) problems.push(`${d.id}: manual capital ${id} not found in GeoNames`);
        else caps.push({ place, kind, role, name });
      }
    } else if (d.capital) {
      const wanted = norm(d.capital.replace(/\s*\(.*$/, '').split(/,\s*|;\s*/)[0]);
      const rank = (p: Place) => (p.code === 'PPLC' ? 0 : p.code === 'PPLG' ? 1 : 2);
      const match = places
        .filter((p) => norm(p.name) === wanted || norm(p.ascii) === wanted || p.alt.some((a) => norm(a) === wanted))
        .sort((a, b) => rank(a) - rank(b) || b.pop - a.pop)[0];
      if (!match) problems.push(`${d.id}: capital "${d.capital}" not found`);
      else {
        if (match.code !== 'PPLC') problems.push(`${d.id}: capital "${d.capital}" matched ${match.name} (${match.code}), not a GeoNames national capital`);
        caps.push({ place: match, kind: 1, role: 'capital' });
      }
    }
  }

  // Newer populations from Wikidata for the places that can make a top-five list.
  const wdIds = new Set<number>();
  for (const list of perCountry.values()) for (const p of list) if (p.pop >= WIKIDATA_MIN_POPULATION) wdIds.add(p.id);
  for (const caps of capsOf.values()) for (const c of caps) wdIds.add(c.place.id);
  const wd = await wikidataPopulations([...wdIds].sort((a, b) => a - b));
  let fromWikidata = 0;
  let disagreements = 0;
  for (const [id, v] of wd) {
    const place = byId.get(id);
    if (!place) continue;
    if (place.pop > 0 && (v.pop > MAX_DISAGREEMENT * place.pop || place.pop > MAX_DISAGREEMENT * v.pop)) { disagreements++; continue; }
    place.pop = v.pop;
    fromWikidata++;
  }

  const countries: Record<string, CityRow[]> = {};
  for (const d of registry.destinations) {
    const places = perCountry.get(d.id) ?? [];
    const caps = capsOf.get(d.id)!;

    // A capital inside a much bigger city (New Delhi in Delhi) is described as part of it.
    const big = places.filter((p) => p.pop >= MIN_POPULATION);
    const areaOf = new Map<number, Place>();
    for (const c of caps) {
      const host = big.filter((p) => p.id !== c.place.id && p.pop >= AREA_MIN_POPULATION && p.pop >= AREA_RATIO * c.place.pop && distanceKm(p, c.place) < AREA_KM).sort((a, b) => b.pop - a.pop)[0];
      if (host) areaOf.set(c.place.id, host);
    }
    // Biggest cities, with nearby places folded into bigger ones. Other capitals and
    // seats always count as cities of their own (The Hague is not part of Rotterdam).
    const own = new Set(caps.map((c) => c.place.id).filter((id) => !areaOf.has(id)));
    const kept = rankPlaces(big.filter((p) => !areaOf.has(p.id)), MERGE_KM, own);
    const rows = new Map<number, CityRow>();
    const nameOf = (p: Place, override?: string) => override ?? manual.names[`${d.id}:${p.name}`] ?? p.name;
    kept.slice(0, TOP_CITIES).forEach((p, i) => rows.set(p.id, [nameOf(p), round3(p.lat), round3(p.lon), p.pop, 0, i + 1]));
    for (const c of caps) {
      const area = areaOf.get(c.place.id);
      const i = kept.findIndex((k) => k.id === (area ?? c.place).id);
      // Unranked (0) when the capital is smaller than MIN_POPULATION and not part of a bigger city.
      const rank = i >= 0 ? i + 1 : 0;
      const role = c.role === 'capital' && c.kind === 1 ? '' : c.role;
      const row: CityRow = [nameOf(c.place, c.name), round3(c.place.lat), round3(c.place.lon), c.place.pop, c.kind, rank];
      if (role || area) row.push(role);
      if (area) row.push(nameOf(area));
      rows.set(c.place.id, row);
    }
    countries[d.id] = [...rows.values()].sort((a, b) => b[3] - a[3] || a[5] - b[5]);
    if (!caps.length && d.core) problems.push(`${d.id}: no capital`);
  }

  const file: CitiesFile = {
    version: statSync(zip).mtime.toISOString().slice(0, 10),
    sources: [
      { name: 'GeoNames', url: SOURCES.geonamesCities.home, license: 'CC BY 4.0' },
      { name: 'Wikidata', url: SOURCES.wikidataSparql.home, license: 'CC0' },
    ],
    minPopulation: MIN_POPULATION,
    countries,
  };
  for (const id of Object.keys(manual.exclude)) if (!byIdAll.has(Number(id))) problems.push(`excluded GeoNames id ${id} not in the file`);
  writeJson(join(GENERATED, 'cities.json'), file, false);
  const total = Object.values(countries).reduce((n, r) => n + r.length, 0);
  console.log(`Cities: ${total} for ${Object.keys(countries).length} destinations (GeoNames ${file.version}; merge ${MERGE_KM} km; min ${MIN_POPULATION}).`);
  console.log(`  populations: ${fromWikidata} from Wikidata, the rest from GeoNames (including ${disagreements} where the two disagree by more than ${MAX_DISAGREEMENT}×).`);
  if (problems.length) console.warn(`  check:\n  ${problems.join('\n  ')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
