/**
 * Builds the offline attraction dataset (src/data/generated/attractions.json).
 *
 * Method (documented in-app under "Sources and ranking method"):
 *  1. Candidates: Wikidata items located in the destination (P17) with
 *     coordinates, whose type (P31/P279*) is a tourism, nature, heritage or
 *     religious class, plus every item with a UNESCO World Heritage ID (P757).
 *     Hotels, restaurants, businesses, schools, hospitals, airports are excluded;
 *     settlements, rivers and administrative areas are excluded unless they are
 *     also heritage/religious/museum items. Demolished or dissolved items excluded.
 *  2. Popularity signal: English Wikipedia page views over the last 60 days
 *     (Wikimedia PageViewInfo, CC0). This is online reader interest, used as a
 *     documented proxy because no openly licensed traveller-rating source permits
 *     offline redistribution. No ratings or review counts are invented.
 *  3. Two lists per destination, each up to 10 entries: top tourist attractions
 *     (all candidate types) and top historical & religious sites. One canonical
 *     record per place; both lists reference it by id.
 *  4. Descriptions are generated from Wikidata facts (CC0) plus category text.
 *
 * Re-runs resume from per-country caches in data/raw/attractions/ (set REFRESH=1
 * to re-query). User records are never touched: output is reference data only.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RAW, GENERATED, MANUAL, ensureDir, readJson, writeJson, readRegistry, sparql, qid, sleep, fetchWithRetry, today,
} from './lib.ts';

const ROOTS: Record<string, string[]> = {
  museum: ['Q33506'],
  nationalPark: ['Q46169'],
  nature: ['Q473972', 'Q179049', 'Q8502', 'Q8072', 'Q34038', 'Q23397', 'Q40080', 'Q35509', 'Q150784',
    'Q35666', 'Q39816', 'Q184358', 'Q83471', 'Q177380', 'Q45776',
    'Q1065592', 'Q1286517', 'Q23790'],
  park: ['Q22698', 'Q1107656', 'Q167346', 'Q43501', 'Q2281788', 'Q194195', 'Q2416723'],
  landmark: ['Q12518', 'Q12280', 'Q174782', 'Q11303', 'Q4989906', 'Q5003624', 'Q179700', 'Q153562',
    'Q24354', 'Q39715', 'Q53060', 'Q82117', 'Q570116', 'Q2319498'],
  neighbourhood: ['Q123705', 'Q676050', 'Q15243209', 'Q79007', 'Q132510'],
  archaeological: ['Q839954', 'Q109607'],
  historic: ['Q16560', 'Q23413', 'Q57821', 'Q162875', 'Q381885', 'Q12516', 'Q16748868', 'Q1081138',
    'Q35112127', 'Q39614'],
  religious: ['Q1370598', 'Q24398318', 'Q44613', 'Q697295'],
};
/** Never included, even when also matching a positive class. */
const HARD_EXCLUDE = ['Q27686', 'Q11707', 'Q4830453', 'Q1248784', 'Q3918', 'Q3914', 'Q16917', 'Q55488'];
/** Excluded (as are items with a population figure, i.e. inhabited places) unless also a museum, national park, archaeological or religious site. */
const SOFT_EXCLUDE = ['Q4022', 'Q46831', 'Q6256', 'Q5', 'Q23442', 'Q33837'];
/** Direct settlement types (checked on P31 only, because subclass chains for towers and parks also reach settlement classes in Wikidata). */
const SETTLEMENT_DIRECT = new Set(['Q486972', 'Q515', 'Q3957', 'Q532', 'Q1549591', 'Q484170', 'Q15284', 'Q494721', 'Q5119', 'Q2202509', 'Q200250', 'Q174844', 'Q208511', 'Q1093829', 'Q1637706', 'Q747074', 'Q2039348', 'Q902814']);
const SETTLEMENT: string[] = [];
const ANCIENT_CITY = 'Q15661340';
const STRONG = new Set(['museum', 'nationalPark', 'archaeological', 'religious']);

const rootToGroup = new Map<string, string>();
for (const [g, ids] of Object.entries(ROOTS)) for (const id of ids) rootToGroup.set(id, g);

const CACHE = join(RAW, 'attractions');
const MAX_CANDIDATES_FOR_PAGEVIEWS = 80;
const LIST_SIZE = 10;
const MIN_PAGEVIEWS = 300; // 60-day floor so obscure items do not pad short lists

interface Candidate {
  qid: string;
  name: string;
  sitelinks: number;
  enTitle: string | null;
  whs: string | null;
  groups: string[];
  types: string[];
  coord: [number, number] | null;
  populated?: boolean;
  roots?: string[];
}

function parsePoint(wkt: string | undefined): [number, number] | null {
  const m = wkt?.match(/Point\(([-\d.eE]+) ([-\d.eE]+)\)/i);
  return m ? [Number(Number(m[1]).toFixed(4)), Number(Number(m[2]).toFixed(4))] : null;
}

async function querySparql(q: string): Promise<Record<string, string>[]> {
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const rows = await sparql(q);
      await sleep(1200);
      return rows;
    } catch (e) {
      console.warn(`    SPARQL retry ${attempt + 1}: ${(e as Error).message.slice(0, 120)}`);
      await sleep(4000 * (attempt + 1));
    }
  }
  throw new Error('SPARQL failed after retries');
}

/** Groups from matched root classes; direct types that are roots count too (robust to path-query quirks). */
function groupsOf(roots: string[], types: string[]): string[] {
  return [...new Set([...roots, ...types].map((x) => rootToGroup.get(x)).filter(Boolean) as string[])];
}

async function candidatesFor(destId: string, countryQid: string): Promise<Candidate[]> {
  ensureDir(CACHE);
  const file = join(CACHE, `candidates-${destId}.json`);
  if (!process.env.REFRESH && existsSync(file)) {
    const cached = JSON.parse(readFileSync(file, 'utf8')) as Candidate[];
    if (cached.every((c) => Array.isArray(c.roots))) {
      return cached.map((c) => ({ ...c, groups: groupsOf(c.roots!, c.types) }));
    }
  }
  const allRoots = [...rootToGroup.keys()].map((r) => `wd:${r}`).join(' ');
  const rows = await querySparql(`
SELECT ?item (SAMPLE(?sl) AS ?sitelinks) (SAMPLE(?label) AS ?name) (SAMPLE(?coord) AS ?c)
       (GROUP_CONCAT(DISTINCT STR(?root); separator=" ") AS ?roots)
       (GROUP_CONCAT(DISTINCT STR(?type); separator=" ") AS ?types)
       (SAMPLE(?title) AS ?enTitle) (SAMPLE(?whsId) AS ?whs) (SAMPLE(?pop) AS ?population) WHERE {
  {
    VALUES ?root { ${allRoots} }
    ?item wdt:P17 wd:${countryQid} .
    ?item wdt:P31/wdt:P279* ?root .
  } UNION {
    ?item wdt:P17 wd:${countryQid} .
    ?item wdt:P757 ?anyWhs .
  }
  ?item wikibase:sitelinks ?sl . FILTER(?sl >= 3)
  ?item wdt:P625 ?coord .
  ?item wdt:P31 ?type .
  ?item rdfs:label ?label . FILTER(LANG(?label) = "en")
  FILTER NOT EXISTS { ?item wdt:P576 ?dissolved }
  FILTER NOT EXISTS { ?item wdt:P5817 wd:Q56556915 }
  FILTER NOT EXISTS { ?item wdt:P195 ?collection }
  OPTIONAL { ?a schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?title }
  OPTIONAL { ?item wdt:P757 ?whsId }
  OPTIONAL { ?item wdt:P1082 ?pop }
  FILTER(?item != wd:${countryQid})
}
GROUP BY ?item
ORDER BY DESC(?sitelinks)
LIMIT 600`);
  const out: Candidate[] = rows.map((r) => {
    const roots = (r.roots ?? '').split(' ').filter(Boolean).map(qid);
    const types = (r.types ?? '').split(' ').filter(Boolean).map(qid);
    const groups = groupsOf(roots, types);
    return {
      qid: qid(r.item),
      name: r.name,
      sitelinks: Number(r.sitelinks),
      enTitle: r.enTitle ?? null,
      whs: r.whs ?? null,
      groups,
      types,
      roots,
      coord: parsePoint(r.c),
      populated: !!r.population,
    };
  });
  writeFileSync(file, JSON.stringify(out));
  return out;
}

/** Which of the candidate types fall under the exclusion classes. */
async function classifyExclusions(types: string[]): Promise<{ hard: Set<string>; soft: Set<string>; settlement: Set<string> }> {
  const listKey = [...HARD_EXCLUDE, '|', ...SOFT_EXCLUDE, '|', ...SETTLEMENT].join(',');
  const file = join(CACHE, 'type-exclusions.json');
  const stored = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const cached: Record<string, string[]> = stored?.listKey === listKey ? stored.types : {};
  const todo = types.filter((t) => !(t in cached));
  const neg = [...HARD_EXCLUDE, ...SOFT_EXCLUDE, ...SETTLEMENT].map((x) => `wd:${x}`).join(' ');
  for (let i = 0; i < todo.length; i += 400) {
    const batch = todo.slice(i, i + 400);
    const rows = await querySparql(`
SELECT ?t ?neg WHERE {
  VALUES ?t { ${batch.map((t) => `wd:${t}`).join(' ')} }
  VALUES ?neg { ${neg} }
  ?t wdt:P279* ?neg .
}`);
    for (const t of batch) cached[t] = [];
    for (const r of rows) {
      const t = qid(r.t);
      const n = qid(r.neg);
      const flag = HARD_EXCLUDE.includes(n) ? 'hard' : SOFT_EXCLUDE.includes(n) ? 'soft' : 'settlement';
      if (!cached[t].includes(flag)) cached[t].push(flag);
    }
    console.log(`  classified ${Math.min(i + 400, todo.length)}/${todo.length} types`);
  }
  writeFileSync(file, JSON.stringify({ listKey, types: cached }));
  const hard = new Set<string>();
  const soft = new Set<string>();
  const settlement = new Set<string>();
  for (const [t, v] of Object.entries(cached)) {
    if (v.includes('hard')) hard.add(t);
    if (v.includes('soft')) soft.add(t);
    if (v.includes('settlement')) settlement.add(t);
  }
  return { hard, soft, settlement };
}

/** 60-day English Wikipedia page views for up to 50 titles per request. */
async function pageviews(titles: string[]): Promise<Map<string, number>> {
  const file = join(CACHE, 'pageviews.json');
  const cached: Record<string, number> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = [...new Set(titles)].filter((t) => !(t in cached));
  for (let i = 0; i < todo.length; i += 50) {
    const batch = todo.slice(i, i + 50);
    const url = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', prop: 'pageviews', titles: batch.join('|'), redirects: '1',
      format: 'json', formatversion: '2', pvipdays: '60',
    });
    type PvResponse = {
      continue?: Record<string, string>;
      query?: {
        pages?: { title: string; pageviews?: Record<string, number | null> }[];
        normalized?: { from: string; to: string }[];
        redirects?: { from: string; to: string }[];
      };
    };
    const merged: { pages: Map<string, number>; normalized: { from: string; to: string }[]; redirects: { from: string; to: string }[] } =
      { pages: new Map(), normalized: [], redirects: [] };
    let cont: Record<string, string> | undefined = {};
    let guard = 0;
    while (cont && guard++ < 20) {
      let json: PvResponse | null = null;
      for (let attempt = 0; attempt < 8 && !json; attempt++) {
        const res = await fetchWithRetry(url + '&' + new URLSearchParams(cont), { retries: 6 });
        if (res.ok) json = (await res.json()) as PvResponse;
        else await sleep(3000 * (attempt + 1));
      }
      if (!json?.query) throw new Error('pageviews request failed');
      merged.normalized.push(...(json.query.normalized ?? []));
      merged.redirects.push(...(json.query.redirects ?? []));
      for (const p of json.query.pages ?? []) {
        if (!p.pageviews) continue;
        const total = Object.values(p.pageviews).reduce<number>((s, v) => s + (v ?? 0), 0);
        merged.pages.set(p.title, Math.max(merged.pages.get(p.title) ?? 0, total));
      }
      cont = json.continue;
      if (cont) await sleep(800);
    }
    const json = { query: { normalized: merged.normalized, redirects: merged.redirects } };
    const resolve = new Map<string, string>();
    for (const n of json.query.normalized ?? []) resolve.set(n.from, n.to);
    for (const r of json.query.redirects ?? []) resolve.set(r.from, r.to);
    const views = merged.pages;
    for (const t of batch) {
      let r = t;
      for (let k = 0; k < 3 && resolve.has(r); k++) r = resolve.get(r)!;
      cached[t] = views.get(r) ?? 0;
    }
    writeFileSync(file, JSON.stringify(cached));
    if ((i / 50) % 10 === 0) console.log(`  pageviews ${Math.min(i + 50, todo.length)}/${todo.length}`);
    await sleep(1100);
  }
  return new Map(Object.entries(cached));
}

interface Details {
  description: string | null;
  location: string | null;
  religion: string | null;
  style: string | null;
  period: string | null;
  inception: string | null;
}

async function detailsFor(qids: string[]): Promise<Map<string, Details>> {
  const file = join(CACHE, 'details.json');
  const cached: Record<string, Details> = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = qids.filter((q) => !(q in cached));
  for (let i = 0; i < todo.length; i += 250) {
    const batch = todo.slice(i, i + 250);
    const rows = await querySparql(`
SELECT ?item (SAMPLE(?desc) AS ?description) (SAMPLE(?locLabel) AS ?location) (SAMPLE(?loc2Label) AS ?location2)
  (GROUP_CONCAT(DISTINCT ?relLabel; separator="; ") AS ?religion)
  (GROUP_CONCAT(DISTINCT ?styleLabel; separator="; ") AS ?style)
  (GROUP_CONCAT(DISTINCT ?periodLabel; separator="; ") AS ?period)
  (MIN(?inc) AS ?inception) WHERE {
  VALUES ?item { ${batch.map((q) => `wd:${q}`).join(' ')} }
  OPTIONAL { ?item schema:description ?desc . FILTER(LANG(?desc) = "en") }
  OPTIONAL { ?item wdt:P131 ?loc . ?loc rdfs:label ?locLabel . FILTER(LANG(?locLabel) = "en")
    OPTIONAL { ?loc wdt:P131 ?loc2 . ?loc2 rdfs:label ?loc2Label . FILTER(LANG(?loc2Label) = "en") } }
  OPTIONAL { ?item wdt:P140 ?rel . ?rel rdfs:label ?relLabel . FILTER(LANG(?relLabel) = "en") }
  OPTIONAL { ?item wdt:P149 ?st . ?st rdfs:label ?styleLabel . FILTER(LANG(?styleLabel) = "en") }
  OPTIONAL { ?item wdt:P2348 ?per . ?per rdfs:label ?periodLabel . FILTER(LANG(?periodLabel) = "en") }
  OPTIONAL { ?item wdt:P571 ?inc }
}
GROUP BY ?item`);
    for (const q of batch) cached[q] = { description: null, location: null, religion: null, style: null, period: null, inception: null };
    for (const r of rows) {
      cached[qid(r.item)] = {
        description: r.description || null,
        location: r.location && r.location2 && !r.location.includes(r.location2) && !/^(Vatican City|Monaco|Singapore)$/.test(r.location)
          ? `${r.location}, ${r.location2}` : r.location || null,
        religion: r.religion || null,
        style: r.style || null,
        period: r.period || null,
        inception: r.inception || null,
      };
    }
    writeFileSync(file, JSON.stringify(cached));
    console.log(`  details ${Math.min(i + 250, todo.length)}/${todo.length}`);
  }
  return new Map(Object.entries(cached));
}

const WHY: Record<string, string> = {
  museum: 'People visit for its collections and exhibitions.',
  nationalPark: 'People visit for its landscapes, wildlife and outdoor activities.',
  nature: 'People visit for the natural scenery.',
  park: 'A popular green space and leisure destination.',
  landmark: 'A well-known landmark visited for its design and setting.',
  neighbourhood: 'People visit to explore its streets, buildings and atmosphere.',
  archaeological: 'People visit to see the remains of earlier societies.',
  historic: 'People visit for its history and architecture.',
  religious: 'A place of worship visited for its religious significance and architecture.',
  heritage: 'People visit for its outstanding cultural or natural heritage.',
};
const GROUP_PRIORITY = ['religious', 'archaeological', 'museum', 'nationalPark', 'historic', 'nature', 'park', 'neighbourhood', 'landmark'];

function primaryGroup(groups: string[], whs: boolean): string {
  return GROUP_PRIORITY.find((g) => groups.includes(g)) ?? (whs ? 'heritage' : 'landmark');
}

function sentence(s: string): string {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
}

function yearOf(iso: string | null): string | null {
  if (!iso) return null;
  const m = iso.match(/^(-?)0*(\d{1,4})-/);
  if (!m) return null;
  const y = Number(m[2]);
  return m[1] ? `${y} BCE` : String(y);
}

async function main() {
  const registry = readRegistry();
  const only = process.env.ONLY?.split(',');
  const dests = registry.destinations.filter((d) => d.mappings.wikidata && (!only || only.includes(d.id)));
  const perCountry = new Map<string, Candidate[]>();
  let n = 0;
  for (const d of dests) {
    n++;
    const list = await candidatesFor(d.id, d.mappings.wikidata!);
    perCountry.set(d.id, list);
    if (n % 10 === 0 || n === dests.length) console.log(`candidates ${n}/${dests.length} (${d.id}: ${list.length})`);
  }

  const allTypes = [...new Set([...perCountry.values()].flat().flatMap((c) => c.types))];
  const { hard, soft } = await classifyExclusions(allTypes);

  // Filter candidates
  const exclusions = readJson<{ exclude: Record<string, string> }>(join(MANUAL, 'attraction-exclusions.json')).exclude;
  const eligible = new Map<string, Candidate[]>();
  for (const [id, list] of perCountry) {
    const keep = list.filter((c) => {
      if (exclusions[c.qid]) return false;
      if (c.types.some((t) => hard.has(t))) return false;
      // Living towns (settlement types other than "ancient city") are not archaeological sites.
      const settlementType = c.types.some((t) => t !== ANCIENT_CITY && SETTLEMENT_DIRECT.has(t));
      const inhabited = settlementType || (c.populated && !c.groups.includes('archaeological'));
      const strongGroups = c.groups.filter((g) => STRONG.has(g) && !(settlementType && g === 'archaeological'));
      const strong = strongGroups.length > 0;
      if (!strong && (inhabited || c.types.some((t) => soft.has(t)))) return false;
      return c.groups.length > 0 || !!c.whs;
    });
    eligible.set(id, keep.sort((a, b) => b.sitelinks - a.sitelinks).slice(0, MAX_CANDIDATES_FOR_PAGEVIEWS));
  }

  const titles = [...eligible.values()].flat().map((c) => c.enTitle).filter(Boolean) as string[];
  console.log(`Fetching 60-day page views for ${new Set(titles).size} English Wikipedia articles…`);
  const pv = await pageviews(titles);

  const places: Record<string, unknown> = {};
  const countries: Record<string, { top: string[]; hr: string[]; candidates: number }> = {};
  const selected = new Set<string>();
  const scored = new Map<string, (Candidate & { views: number })[]>();
  for (const [id, list] of eligible) {
    const withViews = list
      .map((c) => ({ ...c, views: c.enTitle ? pv.get(c.enTitle) ?? 0 : 0 }))
      .filter((c) => c.views >= MIN_PAGEVIEWS)
      .sort((a, b) => b.views - a.views || b.sitelinks - a.sitelinks);
    scored.set(id, withViews);
    const top = withViews.slice(0, LIST_SIZE);
    const hr = withViews.filter((c) => c.groups.some((g) => g === 'historic' || g === 'archaeological' || g === 'religious' || g === 'museum')).slice(0, LIST_SIZE);
    for (const c of [...top, ...hr]) selected.add(c.qid);
    countries[id] = { top: top.map((c) => c.qid), hr: hr.map((c) => c.qid), candidates: list.length };
  }

  const details = await detailsFor([...selected]);
  for (const list of scored.values()) {
    for (const c of list) {
      if (!selected.has(c.qid) || places[c.qid]) continue;
      const det = details.get(c.qid);
      const group = primaryGroup(c.groups, !!c.whs);
      const historical = c.groups.some((g) => g === 'historic' || g === 'archaeological' || g === 'museum');
      const religious = c.groups.includes('religious');
      const categories = [...new Set([
        ...c.groups.filter((g) => g !== 'historic' && g !== 'religious'),
        ...(historical ? ['historical'] : []),
        ...(religious ? ['religious'] : []),
      ])];
      const label: Record<string, string> = { nationalPark: 'National park', archaeological: 'Archaeological site', historic: 'Historic site', heritage: 'Heritage site', neighbourhood: 'Neighbourhood', park: 'Park', nature: 'Natural site', museum: 'Museum', religious: 'Religious site', landmark: 'Landmark' };
      const what = det?.description ? sentence(det.description) : sentence(`${label[group] ?? 'Landmark'}${det?.location ? ` in ${det.location}` : ''}`);
      const desc = [what, WHY[group], c.whs ? 'Listed as (part of) a UNESCO World Heritage Site.' : '']
        .filter(Boolean).join(' ');
      const built = yearOf(det?.inception ?? null);
      places[c.qid] = {
        n: c.name,
        loc: det?.location ?? null,
        c: c.coord,
        cat: categories,
        d: desc,
        rel: religious ? det?.religion ?? null : null,
        per: [det?.period, det?.style, built ? `founded/built ${built}` : null].filter(Boolean).join(' · ') || null,
        pv: c.views,
        sl: c.sitelinks,
        wh: c.whs ? c.whs.split('-')[0] : null,
        wp: c.enTitle,
      };
    }
  }

  const checked = today();
  writeJson(join(GENERATED, 'attractions.json'), {
    version: checked,
    checked,
    method: {
      label: 'App-calculated popularity (online interest)',
      signal: 'English Wikipedia page views, last 60 days before the check date (Wikimedia PageViewInfo, CC0)',
      candidates: 'Wikidata places in the destination with coordinates and a tourism, nature, heritage or religious type, plus UNESCO World Heritage items (CC0)',
      ratings: 'Traveller ratings and review counts are not included: no openly licensed source permits offline redistribution.',
      unesco: 'UNESCO badge shown only when the place carries a World Heritage ID (Wikidata P757); links to the UNESCO World Heritage List entry.',
      descriptions: 'Generated by the app from Wikidata facts and category text; not copied from third-party guides.',
      scope: 'Ranks are computed per destination across all candidates in that destination.',
      minimumViews: MIN_PAGEVIEWS,
    },
    places,
    countries,
  }, false);
  const short = Object.entries(countries).filter(([, v]) => v.top.length < 5).map(([k, v]) => `${k}:${v.top.length}`);
  console.log(`Attractions: ${Object.keys(places).length} places. Destinations with <5 entries: ${short.join(' ') || 'none'}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
