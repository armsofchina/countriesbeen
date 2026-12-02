/**
 * Builds src/data/generated/stats.json:
 *  - Population: UN WPP 2024, 2025 medium-variant projection (one release, one year)
 *  - Population rank among the core destinations (computed from the bundled values)
 *  - GDP per capita, current US$: World Bank NY.GDP.PCAP.CD (latest reported year),
 *    IMF WEO NGDPDPC fallback (latest year up to last calendar year) where the
 *    World Bank has no value (e.g. Taiwan)
 *  - GDP per capita, PPP (current international $): World Bank NY.GDP.PCAP.PP.CD,
 *    IMF WEO PPPPC fallback on the same rule. Kept separate from the nominal figure.
 *  - Freedom in the World 2025 (assesses 2024): parsed ONLY from each 2025 country
 *    report's own "scorecard fiw 2025" block — never from the sidebar widget that
 *    shows the current edition
 *  - Religious composition, 2020: Pew Research Center estimates
 *  - Documented official-statistics religion fallbacks from data/manual/religion-fallbacks.json
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RAW, MANUAL, GENERATED, ensureDir, download, readJson, writeJson, readMaybeGzip, parseCsv,
  fetchWithRetry, readRegistry, sleep, today,
} from './lib.ts';
import { SOURCES } from './sources.ts';
import { FH_EDITION, parseFreedomHouse, type FhRecord } from './fh-parse.ts';


async function fetchFhPage(slug: string): Promise<string> {
  const dir = join(RAW, 'freedomhouse');
  ensureDir(dir);
  const file = join(dir, `${slug}-${FH_EDITION}.html`);
  if (!process.env.REFRESH && existsSync(file)) return readFileSync(file, 'utf8');
  const url = `https://freedomhouse.org/country/${slug}/freedom-world/${FH_EDITION}`;
  const res = await fetchWithRetry(url, { headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`FH ${slug}: HTTP ${res.status}`);
  const html = await res.text();
  writeFileSync(file, html);
  await sleep(700);
  return html;
}

async function main() {
  const registry = readRegistry();
  const core = registry.destinations.filter((d) => d.core);

  // ---------- Population (WPP 2024, 2025 medium variant) ----------
  const wppText = readMaybeGzip(await download(SOURCES.wpp.url, SOURCES.wpp.file));
  const wpp = new Map<number, { pop: number; name: string }>();
  for (const line of wppText.split('\n')) {
    if (!line.includes(',Medium,2025,')) continue;
    const [r] = parseCsv('SortOrder,LocID,Notes,ISO3_code,ISO2_code,SDMX_code,LocTypeID,LocTypeName,ParentID,Location,VarID,Variant,Time,MidPeriod,PopMale,PopFemale,PopTotal,PopDensity\n' + line);
    if (r && r.Time === '2025' && r.Variant === 'Medium') {
      wpp.set(Number(r.LocID), { pop: Math.round(Number(r.PopTotal) * 1000), name: r.Location });
    }
  }

  // ---------- GDP per capita (nominal and PPP) ----------
  const latestWb = (path: string) => {
    const [, rows] = readJson<[unknown, { countryiso3code: string; date: string; value: number | null }[]]>(path);
    const out = new Map<string, { v: number; y: number }>();
    for (const r of rows ?? []) {
      if (r.value == null || !r.countryiso3code) continue;
      const y = Number(r.date);
      const cur = out.get(r.countryiso3code);
      if (!cur || y > cur.y) out.set(r.countryiso3code, { v: r.value, y });
    }
    return out;
  };
  const wbLatest = latestWb(await download(SOURCES.worldBankGdp.url, SOURCES.worldBankGdp.file));
  const wbPppLatest = latestWb(await download(SOURCES.worldBankGdpPpp.url, SOURCES.worldBankGdpPpp.file));
  const imf = readJson<{ values: { NGDPDPC: Record<string, Record<string, number>> } }>(
    await download(SOURCES.imfGdp.url, SOURCES.imfGdp.file)).values.NGDPDPC;
  const imfPpp = readJson<{ values: { PPPPC: Record<string, Record<string, number>> } }>(
    await download(SOURCES.imfGdpPpp.url, SOURCES.imfGdpPpp.file)).values.PPPPC;
  const lastFullYear = new Date().getUTCFullYear() - 1;
  type GdpValue = { v: number; y: number; src: 'wb' | 'imf'; est: boolean };
  /** World Bank latest reported year first; IMF WEO (up to last calendar year) only if absent. */
  const pickGdp = (wbCode: string | null, imfCode: string | null, wb: Map<string, { v: number; y: number }>, imfSeries: Record<string, Record<string, number>>): GdpValue | null => {
    const wbRec = wbCode ? wb.get(wbCode) : undefined;
    if (wbRec) return { v: Math.round(wbRec.v), y: wbRec.y, src: 'wb', est: false };
    const series = imfCode ? imfSeries[imfCode] : undefined;
    if (!series) return null;
    const years = Object.keys(series).map(Number).filter((y) => y <= lastFullYear && series[String(y)] != null).sort((a, b) => b - a);
    return years.length ? { v: Math.round(series[String(years[0])]), y: years[0], src: 'imf', est: true } : null;
  };

  // ---------- Pew religion 2020 ----------
  const pewHtml = readMaybeGzip(await download(SOURCES.pewFeature.url, SOURCES.pewFeature.file));
  const pew = new Map<string, Record<string, number>>();
  for (const m of pewHtml.matchAll(/\{"Region":"[^{}]*?\}/g)) {
    const row = JSON.parse(m[0]) as Record<string, string>;
    if (row.Year !== '2020' || row.isRegion !== 'false' || pew.has(row.Country)) continue;
    pew.set(row.Country, {
      Christians: Number(row.Christians), Muslims: Number(row.Muslims),
      'Religiously unaffiliated': Number(row.Unaffiliated), Buddhists: Number(row.Buddhists),
      Hindus: Number(row.Hindus), Jews: Number(row.Jews), 'Other religions': Number(row['Other religions']),
    });
  }
  const fallbacksFile = join(MANUAL, 'religion-fallbacks.json');
  const relFallbacks = existsSync(fallbacksFile)
    ? readJson<{ entries: { id: string; year: number; source: string; url: string; groups: [string, number][]; note?: string }[] }>(fallbacksFile).entries
    : [];

  // ---------- Freedom House 2025 ----------
  const fh = new Map<string, FhRecord>();
  const slugs = [...new Set(registry.destinations.flatMap((d) => [...d.mappings.freedomHouse, ...d.mappings.freedomHouseRelated]))];
  let i = 0;
  for (const slug of slugs) {
    i++;
    fh.set(slug, parseFreedomHouse(await fetchFhPage(slug), slug));
    if (i % 25 === 0) console.log(`  Freedom House ${i}/${slugs.length}`);
  }

  // ---------- Assemble ----------
  const countries: Record<string, unknown> = {};
  const gaps: string[] = [];
  for (const d of registry.destinations) {
    const popRec = d.mappings.wpp != null ? wpp.get(d.mappings.wpp) : undefined;
    if (!popRec) gaps.push(`${d.id}: population unavailable`);

    const gdp = pickGdp(d.mappings.worldBank, d.mappings.imf, wbLatest, imf);
    if (!gdp) gaps.push(`${d.id}: GDP per capita unavailable (World Bank and IMF)`);
    const ppp = pickGdp(d.mappings.worldBank, d.mappings.imf, wbPppLatest, imfPpp);
    if (!ppp) gaps.push(`${d.id}: GDP per capita PPP unavailable (World Bank and IMF)`);

    let rel: { year: number; src: string; url: string; groups: [string, number][]; note?: string } | null = null;
    if (d.mappings.pew && pew.has(d.mappings.pew)) {
      const g = Object.entries(pew.get(d.mappings.pew)!)
        .filter(([, v]) => v >= 0.1)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => [k, Number(v.toFixed(1))] as [string, number]);
      rel = { year: 2020, src: 'pew', url: SOURCES.pewFeature.url, groups: g };
    } else {
      const fb = relFallbacks.find((e) => e.id === d.id);
      if (fb) rel = { year: fb.year, src: fb.source, url: fb.url, groups: fb.groups, note: fb.note };
      else gaps.push(`${d.id}: religious composition unavailable (not in Pew 2020; no verified official fallback bundled)`);
    }

    countries[d.id] = {
      pop: popRec?.pop ?? null,
      gdp,
      ppp,
      fh: d.mappings.freedomHouse.map((s) => fh.get(s)!),
      fhRelated: d.mappings.freedomHouseRelated.map((s) => fh.get(s)!),
      rel,
    };
  }

  // Population rank among core destinations (missing values excluded; denominator stated)
  const ranked = core
    .map((d) => ({ id: d.id, pop: (countries[d.id] as { pop: number | null }).pop }))
    .filter((r): r is { id: string; pop: number } => r.pop != null)
    .sort((a, b) => b.pop - a.pop || a.id.localeCompare(b.id));
  ranked.forEach((r, idx) => {
    (countries[r.id] as Record<string, unknown>).popRank = idx + 1;
  });

  writeJson(join(GENERATED, 'stats.json'), {
    version: today(),
    population: {
      year: 2025,
      variant: 'Medium-variant projection',
      source: 'UN World Population Prospects 2024',
      url: SOURCES.wpp.home,
      rankDenominator: ranked.length,
    },
    gdp: {
      indicator: 'NY.GDP.PCAP.CD',
      wb: { name: 'World Bank, World Development Indicators', url: SOURCES.worldBankGdp.home },
      imf: { name: 'IMF World Economic Outlook (DataMapper NGDPDPC)', url: SOURCES.imfGdp.home },
      retrieved: today(),
    },
    gdpPpp: {
      indicator: 'NY.GDP.PCAP.PP.CD',
      unit: 'current international $',
      wb: { name: 'World Bank, World Development Indicators', url: SOURCES.worldBankGdpPpp.home },
      imf: { name: 'IMF World Economic Outlook (DataMapper PPPPC)', url: SOURCES.imfGdpPpp.home },
      retrieved: today(),
    },
    freedomHouse: {
      edition: FH_EDITION,
      label: '2025 edition · assesses 2024',
      reportUrl: 'https://freedomhouse.org/report/freedom-world/2025/uphill-battle-to-safeguard-rights',
      terms: SOURCES.fhSitemap.license,
      retrieved: today(),
    },
    religion: {
      name: 'Pew Research Center, global religious composition estimates (2020)',
      url: SOURCES.pewFeature.home,
      retrieved: today(),
    },
    countries,
  }, false);
  console.log(`Stats written. Rank denominator ${ranked.length}/${core.length}.`);
  console.log('Gaps:\n  ' + gaps.join('\n  '));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
