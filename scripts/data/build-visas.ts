/**
 * Builds src/data/generated/visas.json — entry requirements for every passport
 * in the Passport Index dataset to every destination in the registry.
 *
 * Source: imorte/passport-index-data (MIT), scraped from passportindex.org.
 * Passports and destinations are matched on ISO 3166-1 alpha-3 codes (the
 * dataset uses XKX for Kosovo, as the registry does). Hong Kong and Macao
 * passports are kept; they are not destinations in this app.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED, download, parseCsv, readRegistry, today, writeJson } from './lib.ts';
import { SOURCES } from './sources.ts';
import { encodeRequirement, type VisaFile } from '../../src/shared/visa.ts';

const EXTRA_PASSPORTS: Record<string, [string, string]> = {
  HKG: ['hkg', 'Hong Kong'],
  MAC: ['mac', 'Macao'],
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "17 February 2026" → "2026-02-17". */
export function parseUpdated(readme: string): string | null {
  const m = readme.match(/Last updated:\s*\**\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

async function main() {
  const registry = readRegistry();
  const rows = parseCsv(readFileSync(await download(SOURCES.passportIndex.url, SOURCES.passportIndex.file), 'utf8'));
  const readme = readFileSync(await download(SOURCES.passportIndexReadme.url, SOURCES.passportIndexReadme.file), 'utf8');
  const version = parseUpdated(readme);
  if (!version) throw new Error('Could not find the "Last updated" date in the Passport Index README.');

  const byIso3 = new Map(registry.destinations.map((d) => [d.iso3, d]));
  const dest = registry.destinations.map((d) => d.id);
  const col = new Map(dest.map((id, i) => [id, i]));

  const table = new Map<string, string[]>();
  const unknown = new Set<string>();
  const unrecognised = new Map<string, number>();
  for (const r of rows) {
    const from = byIso3.get(r.Passport)?.id ?? EXTRA_PASSPORTS[r.Passport]?.[0];
    if (!from) { unknown.add(`passport ${r.Passport}`); continue; }
    const to = byIso3.get(r.Destination)?.id;
    if (!to) {
      if (!EXTRA_PASSPORTS[r.Destination]) unknown.add(`destination ${r.Destination}`);
      continue;
    }
    const token = encodeRequirement(r.Requirement);
    if (token == null) { unrecognised.set(r.Requirement, (unrecognised.get(r.Requirement) ?? 0) + 1); continue; }
    let row = table.get(from);
    if (!row) { row = new Array(dest.length).fill(''); table.set(from, row); }
    row[col.get(to)!] = token;
  }
  if (unrecognised.size) throw new Error(`Unrecognised requirement values: ${[...unrecognised].map(([k, n]) => `${k} (${n})`).join(', ')}`);

  const passports: [string, string][] = [];
  for (const [id] of table) {
    const d = registry.destinations.find((x) => x.id === id);
    const name = d?.name ?? Object.values(EXTRA_PASSPORTS).find(([pid]) => pid === id)?.[1];
    if (name) passports.push([id, name]);
  }
  passports.sort((a, b) => a[1].localeCompare(b[1], 'en'));

  // Every core destination should be both a passport and a destination with data.
  const missingPassports = registry.destinations.filter((d) => d.core && !table.has(d.id)).map((d) => d.id);
  let blanks = 0;
  for (const row of table.values()) blanks += row.filter((t) => t === '').length;

  const file: VisaFile = {
    version,
    checked: today(),
    source: {
      name: SOURCES.passportIndex.name,
      url: SOURCES.passportIndex.home,
      license: SOURCES.passportIndex.license,
      origin: 'https://www.passportindex.org/',
    },
    dest,
    passports,
    rows: Object.fromEntries([...table].sort(([a], [b]) => a.localeCompare(b)).map(([id, row]) => [id, row.join(',')])),
  };
  writeJson(join(GENERATED, 'visas.json'), file, false);
  console.log(`Visas: ${passports.length} passports × ${dest.length} destinations (dataset ${version}); ${blanks} blank pairs.`);
  if (missingPassports.length) console.warn(`  no passport data for: ${missingPassports.join(', ')}`);
  if (unknown.size) console.warn(`  skipped codes: ${[...unknown].join(', ')}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
