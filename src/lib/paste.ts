/**
 * Parses a pasted list of countries (one per line, or separated by commas,
 * semicolons, tabs, slashes or pipes) into destination ids.
 *
 * Recognises names, aliases ("USA", "Burma", "Holy See"…), ISO codes written in
 * capitals ("FR", "DEU"), flag emoji (🇯🇵), bullet/numbered lists, checkmarks
 * and notes such as "(2019)" or "– visited 2018". Anything uncertain (typos,
 * ambiguous names such as "Congo", territories that are not one of the 197) is
 * returned for the user to review instead of being guessed silently.
 */
import { normalizeText } from './text';
import { searchDestinations, buildSearchIndex, type SearchEntry } from './search';
import type { Destination } from '../data/types';

export type PasteStatus = 'match' | 'suggest' | 'territory' | 'unknown';

export interface PasteEntry {
  /** Text as it appeared in the paste (after trimming list markers). */
  raw: string;
  status: PasteStatus;
  /** Matched or suggested destination id. */
  id?: string;
  /** Alternatives for ambiguous names (first is the default suggestion). */
  candidates?: string[];
  /** How a match was made when it was not the plain name. */
  via?: 'alias' | 'code' | 'flag' | 'typo' | 'prefix' | 'ambiguous';
  /** Suggestions the user is very likely to accept are pre-selected. */
  confidence?: 'high' | 'low';
  /** Extra explanation, e.g. the sovereign state of a territory. */
  note?: string;
  /** Number of times this destination appeared again later in the paste. */
  repeats?: number;
}

export interface PasteContext {
  destinations: Destination[];
  /** Territories drawn on the map but not counted (name and associated destination). */
  territories: { name: string; sovereign: string | null }[];
}

interface Index {
  exact: Map<string, { id: string; via: 'name' | 'alias' }>;
  codes: Map<string, string>;
  keys: { key: string; id: string }[];
  search: SearchEntry[];
  territories: Map<string, { name: string; sovereign: string | null }>;
  names: Map<string, string>;
}

/** Bare names that refer to more than one destination. */
const AMBIGUOUS: Record<string, string[]> = {
  congo: ['cog', 'cod'],
  korea: ['kor', 'prk'],
};

/** Clear labels for the choices offered for ambiguous names. */
export const AMBIGUOUS_LABELS: Record<string, string> = {
  cog: 'Republic of the Congo (Brazzaville)',
  cod: 'DR Congo (Kinshasa)',
  kor: 'South Korea',
  prk: 'North Korea',
};

/** Common names for places that are not separate destinations. */
const EXTRA_TERRITORIES: { name: string; sovereign: string | null }[] = [
  { name: 'Macao', sovereign: 'chn' },
  { name: 'Gibraltar', sovereign: 'gbr' },
  { name: 'Western Sahara', sovereign: null },
  { name: 'Antarctica', sovereign: null },
  { name: 'Tahiti', sovereign: 'fra' },
  { name: 'Canary Islands', sovereign: 'esp' },
  { name: 'Madeira', sovereign: 'prt' },
  { name: 'Azores', sovereign: 'prt' },
  { name: 'Hawaii', sovereign: 'usa' },
  { name: 'Alaska', sovereign: 'usa' },
  { name: 'Bermuda', sovereign: 'gbr' },
  { name: 'Aruba', sovereign: 'nld' },
  { name: 'Curacao', sovereign: 'nld' },
  { name: 'Bonaire', sovereign: 'nld' },
  { name: 'Guadeloupe', sovereign: 'fra' },
  { name: 'Martinique', sovereign: 'fra' },
  { name: 'Reunion', sovereign: 'fra' },
  { name: 'French Guiana', sovereign: 'fra' },
  { name: 'Mayotte', sovereign: 'fra' },
  { name: 'US Virgin Islands', sovereign: 'usa' },
  { name: 'Northern Cyprus', sovereign: 'cyp' },
  { name: 'Somaliland', sovereign: 'som' },
  { name: 'Tibet', sovereign: 'chn' },
];

let cached: { ctx: PasteContext; index: Index } | null = null;

function buildIndex(ctx: PasteContext): Index {
  if (cached?.ctx === ctx) return cached.index;
  const exact = new Map<string, { id: string; via: 'name' | 'alias' }>();
  const codes = new Map<string, string>();
  const keys: { key: string; id: string }[] = [];
  const names = new Map<string, string>();
  for (const d of ctx.destinations) {
    names.set(d.id, d.name);
    const n = normalizeText(d.name);
    exact.set(n, { id: d.id, via: 'name' });
    keys.push({ key: n, id: d.id });
    for (const a of d.aliases) {
      const k = normalizeText(a);
      if (!k || AMBIGUOUS[k]) continue;
      if (!exact.has(k)) exact.set(k, { id: d.id, via: 'alias' });
      keys.push({ key: k, id: d.id });
    }
    codes.set(d.iso2.toUpperCase(), d.id);
    codes.set(d.iso3.toUpperCase(), d.id);
  }
  // A bare ambiguous word must never auto-match, even if it is a listed name.
  for (const k of Object.keys(AMBIGUOUS)) exact.delete(k);
  const territories = new Map<string, { name: string; sovereign: string | null }>();
  for (const t of [...ctx.territories, ...EXTRA_TERRITORIES]) {
    const k = normalizeText(t.name);
    if (k && !exact.has(k) && !territories.has(k)) territories.set(k, t);
  }
  const index: Index = { exact, codes, keys, search: buildSearchIndex(ctx.destinations), territories, names };
  cached = { ctx, index };
  return index;
}

/** Optimal string alignment distance (Damerau–Levenshtein with adjacent swaps). */
export function editDistance(a: string, b: string, max = 3): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length][b.length];
}

const FLAG = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;

/** Strips list markers, checkmarks, quotes and trailing notes. */
export function cleanToken(t: string): string {
  return t
    .replace(/[\u{1F3F4}\u{E0020}-\u{E007F}\u{FE0F}\u{200D}]/gu, '') // subdivision flags, variation selectors
    .replace(/[✓✔✅☑✗✘❌⭐🌍🌎🌏📍✈️]/gu, '')
    .replace(/^\s*(?:[-*•·▪◦‣–—>]+|\(?\d{1,3}[.)\]:]|\[[ xX✓✔]?\])\s*/u, '')
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s*\[[^\]]*\]\s*/g, ' ')
    .replace(/\s+[-–—:]\s+.*$/u, '') // "Spain – visited 2018", "Peru: honeymoon"
    .replace(/\b(?:1[89]|20)\d{2}\b/g, '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’.!]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function flagToIso2(a: string, b: string): string {
  return String.fromCharCode(a.codePointAt(0)! - 0x1f1e6 + 65, b.codePointAt(0)! - 0x1f1e6 + 65);
}

function typoThreshold(len: number): number {
  return len <= 4 ? 0 : len <= 6 ? 1 : len <= 11 ? 2 : 3;
}

/** Matches one cleaned token; returns null for an exact miss so callers can try combinations. */
function matchExact(token: string, idx: Index): PasteEntry | null {
  const raw = token;
  const upper = token.trim();
  if (/^[A-Z]{2,3}$/.test(upper) && idx.codes.has(upper)) {
    const e = idx.exact.get(normalizeText(upper));
    return e ? { raw, status: 'match', id: e.id, via: e.via === 'name' ? undefined : 'alias' } : { raw, status: 'match', id: idx.codes.get(upper), via: 'code' };
  }
  const k = normalizeText(token);
  if (!k) return null;
  const e = idx.exact.get(k);
  if (e) return { raw, status: 'match', id: e.id, via: e.via === 'name' ? undefined : 'alias' };
  return null;
}

function matchLoose(token: string, idx: Index): PasteEntry {
  const raw = token;
  const k = normalizeText(token);
  if (AMBIGUOUS[k]) {
    const c = AMBIGUOUS[k];
    return { raw, status: 'suggest', id: c[0], candidates: c, via: 'ambiguous', confidence: 'low', note: `“${raw}” could mean ${c.map((x) => AMBIGUOUS_LABELS[x] ?? idx.names.get(x)).join(' or ')}. Choose one:` };
  }
  const t = idx.territories.get(k);
  if (t) {
    return {
      raw, status: 'territory', id: t.sovereign ?? undefined,
      note: t.sovereign ? `${t.name} is not one of the 197 destinations. It is associated with ${idx.names.get(t.sovereign)}.` : `${t.name} is not one of the 197 destinations.`,
      confidence: 'low',
    };
  }
  if (k.length >= 3) {
    // Typos: closest name or alias by edit distance.
    let best: { id: string; dist: number } | null = null;
    let tie = false;
    const max = typoThreshold(k.length);
    if (max > 0) {
      for (const { key, id } of idx.keys) {
        const dist = editDistance(k, key, max);
        if (dist > max) continue;
        if (!best || dist < best.dist) {
          best = { id, dist };
          tie = false;
        } else if (dist === best.dist && id !== best.id) tie = true;
      }
    }
    if (best && !tie) {
      return { raw, status: 'suggest', id: best.id, via: 'typo', confidence: best.dist <= 1 || k.length >= 8 ? 'high' : 'low' };
    }
    // Partial names: "Bosnia", "Dominican", "Trinidad".
    const hits = searchDestinations(idx.search, token, 3);
    if (hits.length && hits[0].score >= 60 && (hits.length === 1 || hits[1].score < hits[0].score)) {
      return { raw, status: 'suggest', id: hits[0].id, via: 'prefix', confidence: hits[0].score >= 80 ? 'high' : 'low' };
    }
  }
  return { raw, status: 'unknown' };
}

/** Splits one line into candidate tokens, keeping comma-containing names such as "Korea, South". */
function tokensOfLine(line: string, idx: Index): { tokens: string[]; flags: string[] } {
  const flags: string[] = [];
  const withoutFlags = line.replace(FLAG, (_m, a: string, b: string) => {
    flags.push(flagToIso2(a, b));
    return ' ';
  });
  const whole = cleanToken(withoutFlags);
  if (!whole) return { tokens: [], flags };
  if (matchExact(whole, idx)) return { tokens: [whole], flags };
  const parts = withoutFlags.split(/[,;|\t/]+| {3,}| & /).map(cleanToken).filter(Boolean);
  const tokens: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    // Re-join "Korea, South" / "Congo, Democratic Republic of the".
    if (i + 1 < parts.length && !matchExact(parts[i], idx) && matchExact(`${parts[i]} ${parts[i + 1]}`, idx)) {
      tokens.push(`${parts[i]}, ${parts[i + 1]}`);
      i++;
    } else if (i + 1 < parts.length && matchExact(`${parts[i + 1]} ${parts[i]}`, idx) && !matchExact(parts[i], idx)) {
      // "Congo, Democratic Republic of the" → "Democratic Republic of the Congo"
      tokens.push(`${parts[i + 1]} ${parts[i]}`);
      i++;
    } else tokens.push(parts[i]);
  }
  return { tokens, flags };
}

export interface PasteResult {
  entries: PasteEntry[];
  /** Unique destination ids matched with certainty, in paste order. */
  matchedIds: string[];
  duplicates: number;
}

export function parseCountryList(text: string, ctx: PasteContext): PasteResult {
  const idx = buildIndex(ctx);
  const entries: PasteEntry[] = [];
  const seen = new Map<string, PasteEntry>();
  let duplicates = 0;
  const push = (e: PasteEntry) => {
    const key = e.status === 'match' || e.status === 'suggest' ? e.id : undefined;
    if (key && seen.has(key) && (e.status === 'match' || seen.get(key)!.status === 'match')) {
      const prev = seen.get(key)!;
      prev.repeats = (prev.repeats ?? 0) + 1;
      duplicates++;
      return;
    }
    if (key) seen.set(key, e);
    entries.push(e);
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const { tokens, flags } = tokensOfLine(line, idx);
    for (const iso2 of flags) {
      const id = idx.codes.get(iso2);
      if (id) push({ raw: `${iso2} flag`, status: 'match', id, via: 'flag' });
    }
    for (const t of tokens) {
      if (t.replace(/[^\p{L}]/gu, '').length < 2) continue;
      const exact = matchExact(t.includes(', ') ? t.replace(', ', ' ') : t, idx);
      const e = exact ? { ...exact, raw: t } : matchLoose(t, idx);
      // Flags already matched this destination on the same line ("🇫🇷 France").
      if (exact && flags.length && flags.some((f) => idx.codes.get(f) === exact.id)) continue;
      push(e);
    }
  }
  const matchedIds = entries.filter((e) => e.status === 'match' && e.id).map((e) => e.id!);
  return { entries, matchedIds, duplicates };
}
