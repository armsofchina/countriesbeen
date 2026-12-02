/**
 * Writes the slim client registry (src/data/generated/destinations.json) and the
 * source manifest with versions, licences and known data gaps
 * (src/data/generated/sources.json). Runs after the other build steps.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED, MANUAL, readJson, writeJson, readRegistry, today } from './lib.ts';
import { SOURCES } from './sources.ts';

const registry = readRegistry();
const destinations = registry.destinations.map((d) => ({
  id: d.id,
  name: d.name,
  status: d.status,
  core: d.core,
  iso2: d.iso2,
  iso3: d.iso3,
  isoOfficial: d.isoOfficial,
  capital: d.capital,
  region: d.region,
  subregion: d.subregion,
  aliases: d.aliases,
  wikidata: d.mappings.wikidata,
}));
writeJson(join(GENERATED, 'destinations.json'), {
  version: registry.version,
  coreCount: registry.coreCount,
  destinations,
}, false);

// Known gaps, computed from the generated datasets so the in-app report is always current.
const gaps: { id: string; field: string; reason: string }[] = [];
const statsFile = join(GENERATED, 'stats.json');
const attractionsFile = join(GENERATED, 'attractions.json');
if (existsSync(statsFile)) {
  const stats = readJson<{ countries: Record<string, { pop: number | null; gdp: unknown; ppp: unknown; fh: unknown[]; rel: unknown }> }>(statsFile);
  for (const d of registry.destinations) {
    const s = stats.countries[d.id];
    if (!s) continue;
    if (s.pop == null) gaps.push({ id: d.id, field: 'population', reason: 'No UN WPP 2024 record.' });
    if (!s.gdp) gaps.push({ id: d.id, field: 'gdp', reason: 'Not published by the World Bank or the IMF World Economic Outlook.' });
    if (!s.ppp) gaps.push({ id: d.id, field: 'gdpPpp', reason: 'No PPP estimate published by the World Bank or the IMF World Economic Outlook.' });
    if (!s.fh.length) gaps.push({ id: d.id, field: 'freedomHouse', reason: 'Not assessed in Freedom in the World 2025.' });
    if (!s.rel) gaps.push({ id: d.id, field: 'religion', reason: 'Not covered by Pew 2020 estimates (population under 100,000); no verified official census fallback bundled yet.' });
  }
}
if (existsSync(attractionsFile)) {
  const a = readJson<{ countries: Record<string, { top: string[]; hr: string[] }> }>(attractionsFile);
  for (const d of registry.destinations) {
    const c = a.countries[d.id];
    if (!c || c.top.length === 0) gaps.push({ id: d.id, field: 'attractions', reason: 'Too little openly licensed evidence to rank attractions.' });
    else if (c.top.length < 5) gaps.push({ id: d.id, field: 'attractions', reason: `Only ${c.top.length} qualifying attraction(s) with sufficient evidence.` });
  }
}

writeJson(join(GENERATED, 'sources.json'), {
  version: today(),
  sources: Object.entries(SOURCES).map(([key, s]) => ({ key, name: s.name, url: s.home, license: s.license })),
  geometryModifications: readJson(join(MANUAL, 'geometry-modifications.json')),
  gaps,
}, false);
console.log(`Bundled ${destinations.length} destinations; ${gaps.length} documented gaps.`);
