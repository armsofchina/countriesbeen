/**
 * Builds data/registry/destinations.json — the destination registry with
 * explicit, validated identifiers for every source dataset.
 *
 * Inputs (hand-maintained):  data/manual/destinations-base.tsv, aliases.json, mappings.json
 * Inputs (downloaded):        UN WPP 2024, Natural Earth 5.1.2, World Bank country list,
 *                             IMF DataMapper countries, Freedom House sitemap, Pew feature data,
 *                             OurAirports countries, Wikidata (QIDs and capitals)
 *
 * The registry never joins datasets by display name at runtime: every mapping
 * produced here is written out explicitly and validated against its source.
 */
import { join } from 'node:path';
import {
  REGISTRY_DIR, MANUAL, download, readJson, writeJson, readMaybeGzip, parseCsv,
  readBaseList, today, sparql, qid, type RegistryDestination,
} from './lib.ts';
import { SOURCES } from './sources.ts';

type Overrides = {
  naturalEarth: Record<string, string[]>;
  worldBank: Record<string, string | null>;
  imf: Record<string, string | null>;
  freedomHouse: Record<string, string[]>;
  freedomHouseRelated: Record<string, string[]>;
  pew: Record<string, string | null>;
  wikidata: Record<string, string>;
  capitalOverride: Record<string, string>;
};

const slugify = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

async function loadWpp(): Promise<Map<string, { locId: number; name: string }>> {
  const path = await download(SOURCES.wpp.url, SOURCES.wpp.file);
  const out = new Map<string, { locId: number; name: string }>();
  for (const r of parseCsv(readMaybeGzip(path))) {
    if (r.Time === '2025' && r.Variant === 'Medium' && r.LocTypeName === 'Country/Area' && r.ISO3_code) {
      out.set(r.ISO3_code, { locId: Number(r.LocID), name: r.Location });
    }
  }
  return out;
}

async function loadNaturalEarth() {
  const path = await download(SOURCES.ne50countries.url, SOURCES.ne50countries.file);
  const gj = readJson<{ features: { properties: Record<string, unknown> }[] }>(path);
  const out = new Map<string, Record<string, unknown>>();
  for (const f of gj.features) out.set(String(f.properties.ADM0_A3), f.properties);
  return out;
}

async function loadWorldBankCountries(): Promise<Set<string>> {
  const path = await download(SOURCES.worldBankCountries.url, SOURCES.worldBankCountries.file);
  const [, list] = readJson<[unknown, { id: string; region: { id: string } }[]]>(path);
  return new Set(list.filter((c) => c.region.id !== 'NA').map((c) => c.id));
}

async function loadImfCountries(): Promise<Set<string>> {
  const path = await download(SOURCES.imfCountries.url, SOURCES.imfCountries.file);
  return new Set(Object.keys(readJson<{ countries: Record<string, unknown> }>(path).countries));
}

async function loadFreedomHouseSlugs(): Promise<Set<string>> {
  const slugs = new Set<string>();
  for (let page = 1; page <= 6; page++) {
    const path = await download(`${SOURCES.fhSitemap.url}?page=${page}`, `fh-sitemap-${page}.xml`);
    const xml = readMaybeGzip(path);
    for (const m of xml.matchAll(/https:\/\/freedomhouse\.org\/country\/([a-z0-9-]+)\/freedom-world\/2025</g)) {
      slugs.add(m[1]);
    }
    if (!xml.includes('<loc>')) break;
  }
  return slugs;
}

async function loadPewNames(): Promise<Set<string>> {
  const path = await download(SOURCES.pewFeature.url, SOURCES.pewFeature.file);
  const html = readMaybeGzip(path);
  const names = new Set<string>();
  for (const m of html.matchAll(/\{"Region":"[^{}]*?\}/g)) {
    const row = JSON.parse(m[0]) as { Country: string; Year: string; isRegion: string };
    if (row.Year === '2020' && row.isRegion === 'false') names.add(row.Country);
  }
  return names;
}

async function loadOurAirportsCountries(): Promise<Set<string>> {
  const path = await download(SOURCES.ourAirportsCountries.url, SOURCES.ourAirportsCountries.file);
  return new Set(parseCsv(readMaybeGzip(path)).map((r) => r.code));
}

async function loadWikidata(iso3s: string[], explicit: Record<string, string>, ids: Map<string, string>) {
  const values = iso3s.map((c) => `"${c}"`).join(' ');
  const explicitValues = Object.values(explicit).map((q) => `wd:${q}`).join(' ');
  const rows = await sparql(`
SELECT ?item ?iso3 ?sitelinks ?capitalLabel WHERE {
  { VALUES ?iso3 { ${values} } ?item wdt:P298 ?iso3 . }
  UNION
  { VALUES ?item { ${explicitValues} } }
  ?item wikibase:sitelinks ?sitelinks .
  OPTIONAL { ?item wdt:P36 ?capital . ?capital rdfs:label ?capitalLabel . FILTER(LANG(?capitalLabel) = "en") }
}`);
  // destination id -> best { qid, sitelinks, capitals[] }
  const best = new Map<string, { qid: string; sitelinks: number; capitals: Set<string> }>();
  const qidToDest = new Map(Object.entries(explicit).map(([id, q]) => [q, id]));
  for (const b of rows) {
    const q = qid(b.item);
    const destId = qidToDest.get(q) ?? (b.iso3 ? ids.get(b.iso3) : undefined);
    if (!destId) continue;
    if (explicit[destId] && explicit[destId] !== q) continue;
    const sitelinks = Number(b.sitelinks);
    const cur = best.get(destId);
    if (!cur || (cur.qid !== q && sitelinks > cur.sitelinks)) {
      best.set(destId, { qid: q, sitelinks, capitals: new Set() });
    }
    const entry = best.get(destId)!;
    if (entry.qid === q && b.capitalLabel) entry.capitals.add(b.capitalLabel);
  }
  return best;
}

async function main() {
  const base = readBaseList();
  const aliases = readJson<Record<string, string[]>>(join(MANUAL, 'aliases.json'));
  const ov = readJson<Overrides>(join(MANUAL, 'mappings.json'));
  console.log(`Registry: ${base.length} destinations (${base.filter((b) => b.core).length} core)`);

  const [wpp, ne, wb, imf, fh, pew, oa] = await Promise.all([
    loadWpp(), loadNaturalEarth(), loadWorldBankCountries(), loadImfCountries(),
    loadFreedomHouseSlugs(), loadPewNames(), loadOurAirportsCountries(),
  ]);
  const idByIso3 = new Map(base.map((b) => [b.iso3, b.id]));
  const wd = await loadWikidata(base.map((b) => b.iso3), ov.wikidata, idByIso3);

  const errors: string[] = [];
  const gaps: string[] = [];
  const has = <K extends keyof Overrides>(k: K, id: string) =>
    Object.prototype.hasOwnProperty.call(ov[k], id);

  const destinations: RegistryDestination[] = base.map((b) => {
    const neCodes = has('naturalEarth', b.id) ? ov.naturalEarth[b.id] : [b.iso3];
    for (const c of neCodes) if (!ne.has(c)) errors.push(`${b.id}: Natural Earth code ${c} not found`);
    const neProps = ne.get(neCodes[0]);

    const wppRec = wpp.get(b.iso3);
    if (!wppRec) errors.push(`${b.id}: no WPP 2024 record for ISO3 ${b.iso3}`);

    const wbCode = has('worldBank', b.id) ? ov.worldBank[b.id] : b.iso3;
    if (wbCode && !wb.has(wbCode)) errors.push(`${b.id}: World Bank code ${wbCode} not in country list`);
    if (!wbCode) gaps.push(`${b.id}: no World Bank record`);

    const imfCode = has('imf', b.id) ? ov.imf[b.id] : b.iso3;
    const imfValid = imfCode && imf.has(imfCode) ? imfCode : null;
    if (imfCode && !imfValid) gaps.push(`${b.id}: IMF DataMapper code ${imfCode} not available`);

    const fhSlugs = has('freedomHouse', b.id) ? ov.freedomHouse[b.id] : [slugify(b.name)];
    for (const s of fhSlugs) if (!fh.has(s)) errors.push(`${b.id}: Freedom House 2025 slug "${s}" not in sitemap`);
    if (!fhSlugs.length) gaps.push(`${b.id}: not assessed by Freedom in the World 2025`);
    const fhRelated = ov.freedomHouseRelated[b.id] ?? [];
    for (const s of fhRelated) if (!fh.has(s)) errors.push(`${b.id}: related FH slug "${s}" missing`);

    const pewName = has('pew', b.id) ? ov.pew[b.id] : b.name;
    if (pewName && !pew.has(pewName)) errors.push(`${b.id}: Pew name "${pewName}" not found`);
    if (!pewName) gaps.push(`${b.id}: not covered by Pew 2020 estimates (population < 100,000)`);

    const oaCode = oa.has(b.iso2) ? b.iso2 : null;
    if (!oaCode) errors.push(`${b.id}: OurAirports has no country ${b.iso2}`);

    const wdRec = wd.get(b.id);
    if (!wdRec) errors.push(`${b.id}: no Wikidata item`);
    const capital = ov.capitalOverride[b.id] ??
      (wdRec && wdRec.capitals.size ? [...wdRec.capitals].sort().join(', ') : null);

    const autoAliases = new Set<string>([...(aliases[b.id] ?? [])]);
    const out: RegistryDestination = {
      ...b,
      isoOfficial: b.id !== 'xkx',
      capital,
      region: neProps ? String(neProps.REGION_UN) : null,
      subregion: neProps ? String(neProps.SUBREGION) : null,
      aliases: [...autoAliases],
      mappings: {
        naturalEarth: neCodes,
        wpp: wppRec?.locId ?? null,
        worldBank: wbCode,
        imf: imfValid,
        freedomHouse: fhSlugs,
        freedomHouseRelated: fhRelated,
        pew: pewName,
        ourAirports: oaCode,
        wikidata: wdRec?.qid ?? null,
      },
    };
    return out;
  });

  // Uniqueness checks: no two destinations may share an identifier in any source.
  for (const key of ['wpp', 'worldBank', 'imf', 'pew', 'ourAirports', 'wikidata'] as const) {
    const seen = new Map<string, string>();
    for (const d of destinations) {
      const v = d.mappings[key];
      if (v == null) continue;
      const k = String(v);
      if (seen.has(k)) errors.push(`duplicate ${key} mapping ${k}: ${seen.get(k)} and ${d.id}`);
      seen.set(k, d.id);
    }
  }
  const neSeen = new Map<string, string>();
  for (const d of destinations) for (const c of d.mappings.naturalEarth) {
    if (neSeen.has(c)) errors.push(`duplicate NE code ${c}`);
    neSeen.set(c, d.id);
  }

  if (gaps.length) console.log('Source coverage gaps (expected, documented):\n  ' + gaps.join('\n  '));
  if (errors.length) {
    console.error('Registry validation FAILED:\n  ' + errors.join('\n  '));
    process.exit(1);
  }
  const coreCount = destinations.filter((d) => d.core).length;
  writeJson(join(REGISTRY_DIR, 'destinations.json'), {
    version: today(),
    generated: new Date().toISOString(),
    coreCount,
    destinations,
  });
  console.log(`Wrote registry with ${destinations.length} destinations (core ${coreCount}).`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
