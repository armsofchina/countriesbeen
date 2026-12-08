/* Shared helpers for the reference-data pipeline. Node 20+. */
import { mkdirSync, existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, inflateRawSync } from 'node:zlib';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const RAW = join(ROOT, 'data/raw');
export const MANUAL = join(ROOT, 'data/manual');
export const REGISTRY_DIR = join(ROOT, 'data/registry');
export const BUILD = join(ROOT, 'data/build');
export const GENERATED = join(ROOT, 'src/data/generated');

export const USER_AGENT =
  'CountryTrackerDataPipeline/1.0 (offline travel app reference-data build; https://github.com/)';

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

export function readJson<T = unknown>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export function writeJson(path: string, data: unknown, pretty = true): void {
  ensureDir(dirname(path));
  writeFileSync(path, pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data));
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface FetchOptions {
  headers?: Record<string, string>;
  retries?: number;
  timeoutMs?: number;
  method?: string;
  body?: string;
}

/** fetch() with retries, backoff, timeout and an identifying User-Agent. */
export async function fetchWithRetry(url: string, opts: FetchOptions = {}): Promise<Response> {
  const retries = opts.retries ?? 4;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 90_000);
    try {
      const res = await fetch(url, {
        method: opts.method ?? 'GET',
        body: opts.body,
        headers: { 'User-Agent': USER_AGENT, ...opts.headers },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status} for ${url}`);
        const retryAfter = Number(res.headers.get('retry-after')) || 0;
        await sleep(Math.max(retryAfter * 1000, 1500 * 2 ** attempt));
        continue;
      }
      return res;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      await sleep(1000 * 2 ** attempt);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

/**
 * Download a URL into data/raw/<name> unless already present (pass force or
 * set REFRESH=1 to re-download). Returns the file path.
 */
export async function download(url: string, name: string, force = false): Promise<string> {
  ensureDir(RAW);
  const path = join(RAW, name);
  if (!force && !process.env.REFRESH && existsSync(path) && statSync(path).size > 0) return path;
  const res = await fetchWithRetry(url);
  if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(path, buf);
  console.log(`  downloaded ${name} (${(buf.length / 1024).toFixed(0)} KB)`);
  return path;
}

export function readMaybeGzip(path: string): string {
  const buf = readFileSync(path);
  return (path.endsWith('.gz') ? gunzipSync(buf) : buf).toString('utf8').replace(/^﻿/, '');
}

/** Reads one stored or deflated entry from a .zip file (no zip64, no encryption). */
export function readZipEntry(path: string, entry: string): Buffer {
  const buf = readFileSync(path);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`${path}: not a zip file`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`${path}: bad central directory`);
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    if (name === entry) {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + size);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return inflateRawSync(data);
      throw new Error(`${path}: unsupported compression method ${method}`);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error(`${path}: no entry ${entry}`);
}

/** Minimal RFC 4180 CSV parser (handles quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  const header = rows.shift() ?? [];
  return rows
    .filter((r) => r.length > 1 || (r.length === 1 && r[0] !== ''))
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

/** Run async tasks with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export interface BaseDestination {
  id: string;
  iso2: string;
  iso3: string;
  name: string;
  status: 'un-member' | 'un-observer' | 'other';
  core: boolean;
}

export function readBaseList(): BaseDestination[] {
  const parse = (file: string, core: boolean): BaseDestination[] => {
    const path = join(MANUAL, file);
    if (!existsSync(path)) return [];
    return readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !l.startsWith('#'))
      .map((l) => {
        const [id, iso2, iso3, name, status] = l.split('\t').map((s) => s.trim());
        return { id, iso2, iso3, name, status: status as BaseDestination['status'], core };
      });
  };
  return [...parse('destinations-base.tsv', true), ...parse('destinations-extra.tsv', false)];
}

export interface RegistryDestination extends BaseDestination {
  isoOfficial: boolean;
  capital: string | null;
  region: string | null;
  subregion: string | null;
  aliases: string[];
  mappings: {
    naturalEarth: string[];
    wpp: number | null;
    worldBank: string | null;
    imf: string | null;
    freedomHouse: string[];
    freedomHouseRelated: string[];
    pew: string | null;
    ourAirports: string | null;
    wikidata: string | null;
  };
}

export interface Registry {
  version: string;
  generated: string;
  coreCount: number;
  destinations: RegistryDestination[];
}

export function readRegistry(): Registry {
  return readJson<Registry>(join(REGISTRY_DIR, 'destinations.json'));
}

/* ------------------------------------------------------------------ */
/* Wikidata SPARQL. QLever (fast, full Wikidata mirror) is the default */
/* endpoint; set WIKIDATA_SPARQL_URL to use query.wikidata.org.        */
/* ------------------------------------------------------------------ */
export const SPARQL_ENDPOINT = process.env.WIKIDATA_SPARQL_URL ?? 'https://qlever.dev/api/wikidata';
const SPARQL_PREFIXES = `
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX schema: <http://schema.org/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
`;

export type SparqlRow = Record<string, string>;

export async function sparql(query: string): Promise<SparqlRow[]> {
  const res = await fetchWithRetry(SPARQL_ENDPOINT, {
    method: 'POST',
    body: new URLSearchParams({ query: SPARQL_PREFIXES + query }).toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/sparql-results+json',
    },
    timeoutMs: 180_000,
  });
  if (!res.ok) throw new Error(`SPARQL ${res.status}: ${(await res.text()).slice(0, 400)}`);
  const json = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
  return json.results.bindings.map((b) =>
    Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])),
  );
}

export const qid = (uri: string) => uri.replace('http://www.wikidata.org/entity/', '');
