/**
 * Builds the provinces, states and cities people can tick off inside a country:
 *  - src/data/generated/provinces.json
 *    - China: its 33 tracked province-level divisions (data/manual/china-provinces.json;
 *      Taiwan is its own destination) and their cities: every prefecture-level division
 *      (cities, prefectures, autonomous prefectures, leagues) plus the county-level cities
 *      and counties governed directly by a province, from Wikidata (CC0). Municipalities
 *      and SARs count as one city each.
 *    - United States: the 50 states, D.C. and the five inhabited territories
 *      (data/manual/us-states.json), without cities.
 *    Every place has a label point and land area from Natural Earth, for its name on
 *    the globe (bigger places get names first).
 *  - src/data/generated/provinces.topo.json — the shapes for the globe, from Natural
 *    Earth 1:50m Admin 1 (public domain), simplified like the country shapes and
 *    clipped to the country's outline so they never spill past it. Hong Kong, Macau
 *    and the US territories are drawn by the country geometry already.
 *
 * The build fails if the number of prefecture-level divisions per province differs
 * from the official count in the manual file (Wikidata out of date, or a reform).
 * Wikidata results are cached in data/raw; REFRESH=1 queries again.
 */
import { join } from 'node:path';
import { existsSync } from 'node:fs';
// @ts-expect-error mapshaper ships no type declarations
import mapshaper from 'mapshaper';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { geoArea } from 'd3-geo';
import { feature as topoFeature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import { GENERATED, MANUAL, RAW, download, qid, readJson, sparql, today, writeJson } from './lib.ts';
import { SOURCES } from './sources.ts';
import type { CityKind, CityRow, PlacesFile, ProvinceKind, ProvinceRow } from '../../src/shared/places.ts';

interface Manual {
  provinces: [string, string, string, ProvinceKind, string][];
  prefectureCounts: Record<string, number>;
  names: Record<string, string>;
}
interface UsManual {
  places: [string, string, ProvinceKind, string][];
  territories: Record<string, string>;
  sameAs: Record<string, string>;
}
type Shape = Feature<Polygon | MultiPolygon, Record<string, unknown>>;

/** Land area in km² (rings in either winding order). */
function areaKm2(f: Shape): number {
  const sr = geoArea(f);
  return Math.round(Math.min(sr, 4 * Math.PI - sr) * 6371.0088 ** 2);
}
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Wikidata classes, in the order they decide a division's kind. */
const KINDS: [string, CityKind][] = [
  ['Q748149', 'c'], // prefecture-level city of China
  ['Q788104', 'a'], // autonomous prefecture
  ['Q1045608', 'p'], // prefecture
  ['Q288653', 'l'], // league
  ['Q250811', 'c'], // sub-province-level division (Harbin is sometimes only this)
  ['Q18657584', 'd'], // provincial directly controlled county-level division
];
const CACHE = join(RAW, 'wikidata-china-divisions.json');

interface Division { prov: string; item: string; en: string; zh: string; codes: string[]; dissolved: boolean; classes: string[] }

async function divisions(provinceQids: string[]): Promise<{ divisions: Division[]; capitals: Record<string, string> }> {
  if (existsSync(CACHE) && !process.env.REFRESH) return readJson(CACHE);
  const values = provinceQids.map((q) => `wd:${q}`).join(' ');
  const rows = await sparql(`SELECT ?prov ?x ?en ?zhs ?zh ?code ?dissolved ?cls WHERE {
    VALUES ?prov { ${values} }
    VALUES ?cls { ${KINDS.map(([q]) => `wd:${q}`).join(' ')} }
    ?prov p:P150 ?st . ?st ps:P150 ?x .
    FILTER NOT EXISTS { ?st pq:P582 ?end }
    ?x wdt:P31 ?cls .
    OPTIONAL { ?x rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?x rdfs:label ?zhs FILTER(LANG(?zhs) = "zh-hans") }
    OPTIONAL { ?x rdfs:label ?zh FILTER(LANG(?zh) = "zh") }
    OPTIONAL { ?x wdt:P442 ?code }
    OPTIONAL { ?x wdt:P576 ?dissolved }
  }`);
  const byKey = new Map<string, Division>();
  for (const r of rows) {
    const key = `${qid(r.prov)} ${qid(r.x)}`;
    const d = byKey.get(key) ?? { prov: qid(r.prov), item: qid(r.x), en: '', zh: '', codes: [], dissolved: false, classes: [] };
    d.en ||= r.en ?? '';
    d.zh ||= r.zhs ?? r.zh ?? '';
    if (r.code && !d.codes.includes(r.code)) d.codes.push(r.code);
    if (r.dissolved) d.dissolved = true;
    const c = qid(r.cls);
    if (!d.classes.includes(c)) d.classes.push(c);
    byKey.set(key, d);
  }
  const caps = await sparql(`SELECT ?prov ?cap WHERE { VALUES ?prov { ${values} } ?prov wdt:P36 ?cap . }`);
  const capitals: Record<string, string> = {};
  for (const r of caps) capitals[qid(r.prov)] = qid(r.cap);
  const out = { divisions: [...byKey.values()].sort((a, b) => a.item.localeCompare(b.item)), capitals };
  writeJson(CACHE, out);
  return out;
}

/** "44 03" / "46 90 05" / "440300000000" → "440300" / "469005". */
function divisionCode(codes: string[]): string | null {
  const six = [...new Set(codes.map((c) => c.replace(/\s+/g, '')).filter((c) => /^\d{4,12}$/.test(c)).map((c) => c.padEnd(6, '0').slice(0, 6)))];
  return six.length === 1 ? six[0] : six.length ? six.sort()[0] : null;
}

async function main() {
  const manual = readJson<Manual>(join(MANUAL, 'china-provinces.json'));
  const byQid = new Map(manual.provinces.map((p) => [p[4], p]));
  const multi = manual.provinces.filter((p) => p[3] === 'province' || p[3] === 'region');
  const { divisions: divs, capitals } = await divisions(multi.map((p) => p[4]));

  const problems: string[] = [];
  const cities: CityRow[] = [];
  const capitalOf: Record<string, string> = {};
  const prefix = new Map<string, Set<string>>();
  for (const d of divs) {
    const prov = byQid.get(d.prov);
    if (!prov || d.dissolved) continue;
    const kind = KINDS.find(([q]) => d.classes.includes(q))?.[1];
    if (!kind) continue;
    const code = divisionCode(d.codes);
    if (!code) problems.push(`No division code for ${d.en} (${d.item}); using its Wikidata id`);
    const id = `${prov[0]}-${code ?? d.item}`;
    const name = manual.names[d.item] ?? d.en.replace(/\s+City$/, '');
    if (!name || !d.zh) problems.push(`Missing name for ${d.item} in ${prov[1]}: "${d.en}" / "${d.zh}"`);
    if (cities.some((c) => c[0] === id)) { problems.push(`Duplicate id ${id} (${name})`); continue; }
    cities.push([id, name, d.zh, kind]);
    if (code) {
      const set = prefix.get(prov[0]) ?? new Set();
      set.add(code.slice(0, 2));
      prefix.set(prov[0], set);
    }
    if (capitals[d.prov] === d.item) capitalOf[prov[0]] = id;
  }
  cities.sort((a, b) => a[0].localeCompare(b[0]));

  // Official counts of prefecture-level divisions must match exactly.
  const errors: string[] = [];
  for (const p of multi) {
    const mine = cities.filter((c) => c[0].startsWith(`${p[0]}-`));
    const pref = mine.filter((c) => c[3] !== 'd').length;
    const want = manual.prefectureCounts[p[0]];
    if (pref !== want) errors.push(`${p[1]}: ${pref} prefecture-level divisions, expected ${want}`);
    if (!capitalOf[p[0]]) errors.push(`${p[1]}: capital not found (Wikidata ${capitals[p[4]] ?? 'none'})`);
    if ((prefix.get(p[0])?.size ?? 0) > 1) problems.push(`${p[1]}: division codes start with ${[...prefix.get(p[0])!].join(', ')}`);
  }
  for (const p of problems) console.warn(`  note: ${p}`);
  if (errors.length) throw new Error(`Province data disagrees with official counts:\n  ${errors.join('\n  ')}`);

  // Label points and areas: Natural Earth Admin 1 for provinces and states, Admin 0 for
  // the places the globe draws as territories (Hong Kong, Macau, Puerto Rico…).
  const ne = readJson<FeatureCollection<Polygon | MultiPolygon, Record<string, unknown>>>(
    await download(SOURCES.ne50admin1.url, SOURCES.ne50admin1.file),
  );
  const ne0 = readJson<FeatureCollection<Polygon | MultiPolygon, Record<string, unknown>>>(
    await download(SOURCES.ne50countries.url, SOURCES.ne50countries.file),
  );
  const admin1 = new Map(ne.features.filter((f) => f.properties.adm0_a3 === 'CHN' || f.properties.adm0_a3 === 'USA').map((f) => [String(f.properties.iso_3166_2), f]));
  const admin0 = new Map(ne0.features.map((f) => [String(f.properties.ADM0_A3), f]));
  const SAR_A3: Record<string, string> = { 'CN-HK': 'HKG', 'CN-MO': 'MAC' };
  const us = readJson<UsManual>(join(MANUAL, 'us-states.json'));
  const placed = (id: string, a3?: string): { label: [number, number]; area: number } => {
    if (a3) {
      const f = admin0.get(a3);
      if (!f) throw new Error(`No Natural Earth country ${a3} for ${id}`);
      return { label: [round(Number(f.properties.LABEL_X)), round(Number(f.properties.LABEL_Y))], area: areaKm2(f) };
    }
    const f = admin1.get(id);
    if (!f) throw new Error(`No Natural Earth shape for ${id}`);
    return { label: [round(Number(f.properties.longitude)), round(Number(f.properties.latitude))], area: areaKm2(f) };
  };

  const cityName = new Map(cities.map((c) => [c[0], c[1]]));
  const provinces: ProvinceRow[] = manual.provinces.map(([id, name, zh, kind]) => ({
    id, name, zh, kind,
    ...(capitalOf[id] ? { capital: capitalOf[id], capitalName: cityName.get(capitalOf[id])! } : {}),
    ...placed(id, SAR_A3[id]),
    ...(kind === 'municipality' || kind === 'sar' ? { sameAs: name } : {}),
  }));
  const states: ProvinceRow[] = us.places.map(([id, name, kind, capital]) => ({
    id, name, kind,
    ...(capital ? { capitalName: capital } : {}),
    ...placed(id, us.territories[id]),
    ...(us.sameAs[id] ? { sameAs: us.sameAs[id] } : {}),
  }));
  const file: PlacesFile = {
    version: today(),
    sources: [
      { name: 'Wikidata', url: 'https://www.wikidata.org/', license: 'CC0' },
      { name: 'Natural Earth', url: 'https://www.naturalearthdata.com/', license: 'Public domain' },
    ],
    countries: { chn: { provinces, cities }, usa: { provinces: states, cities: [] } },
  };
  writeJson(join(GENERATED, 'provinces.json'), file, false);

  // Shapes, clipped to each country as the globe draws it.
  const drawnBy: Record<string, string> = { CHN: 'chn', USA: 'usa' };
  const tracked = new Set([...provinces, ...states].map((p) => p.id));
  const shapes: FeatureCollection = {
    type: 'FeatureCollection',
    features: ne.features
      .filter((f) => drawnBy[String(f.properties.adm0_a3)] && tracked.has(String(f.properties.iso_3166_2)))
      .map((f) => ({ type: 'Feature', properties: { id: String(f.properties.iso_3166_2) }, geometry: f.geometry })),
  };
  const drawn = new Set(shapes.features.map((f) => String(f.properties!.id)));
  const undrawn = [...provinces, ...states].filter((p) => !drawn.has(p.id) && p.kind !== 'sar' && p.kind !== 'territory').map((p) => p.name);
  if (undrawn.length) throw new Error(`No Natural Earth shape for ${undrawn.join(', ')}`);
  const world = readJson<Topology>(join(GENERATED, 'geometry.topo.json'));
  const worldFc = topoFeature(world, world.objects.countries) as unknown as FeatureCollection<Polygon | MultiPolygon, { gid: string }>;
  const outlines: FeatureCollection = { type: 'FeatureCollection', features: worldFc.features.filter((f) => Object.values(drawnBy).includes(f.properties.gid)) };
  const out = await mapshaper.applyCommands(
    [
      '-i provinces.json name=provinces',
      '-i outlines.json name=outlines',
      '-simplify 18% keep-shapes target=provinces',
      '-clip outlines target=provinces',
      '-clean target=provinces',
      '-o provinces.topo.json format=topojson quantization=100000 target=provinces',
    ].join(' '),
    { 'provinces.json': shapes, 'outlines.json': outlines },
  );
  const topo = JSON.parse(out['provinces.topo.json'].toString());
  writeJson(join(GENERATED, 'provinces.topo.json'), topo, false);

  const direct = cities.filter((c) => c[3] === 'd').length;
  const single = provinces.filter((p) => p.kind === 'municipality' || p.kind === 'sar').length;
  console.log(`China: ${provinces.length} provinces; cities: ${cities.length - direct} prefecture-level + ${direct} governed directly + ${single} single-city = ${cities.length + single}`);
  console.log(`United States: ${states.filter((p) => p.kind === 'state').length} states + ${states.filter((p) => p.kind !== 'state').length} D.C. and territories; ${drawn.size} shapes in all`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
