import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import airports from '../../src/data/generated/airports.json';
import { searchAirports } from '../../src/components/flights/AirportPicker';
import { groupAirports } from '../../src/components/flights/FlightsTab';
import type { Airport, AirportRow } from '../../src/data/types';

const list: Airport[] = (airports.airports as AirportRow[]).map((r) => ({
  ident: r[0], iata: r[1], name: r[2], city: r[3], country: r[4], countryName: (airports.countries as Record<string, string>)[r[4]] ?? r[4],
  lat: r[5], lon: r[6], tz: r[7], type: r[8], dest: r[9], metro: r[10],
}));
const dir = { file: airports as never, list, byIata: new Map(list.map((a) => [a.iata, a])) };

describe('airport directory', () => {
  it('has unique IATA codes, stable identifiers and valid IANA time zones', () => {
    expect(new Set(list.map((a) => a.iata)).size).toBe(list.length);
    for (const a of list) {
      expect(a.ident).toBeTruthy();
      expect(() => new Intl.DateTimeFormat('en', { timeZone: a.tz })).not.toThrow();
    }
  });
  it('excludes closed airports', () => {
    expect(dir.byIata.has('PNH')).toBe(false); // replaced by Techo International (KTI) in 2025
    expect(dir.byIata.has('KTI')).toBe(true);
  });
  it('maps airports to destinations by explicit country code, including Kosovo and Taiwan', () => {
    expect(dir.byIata.get('PRN')?.dest).toBe('xkx');
    expect(dir.byIata.get('TPE')?.dest).toBe('twn');
    expect(dir.byIata.get('HKG')?.dest).toBeNull();
  });
  it('documents gateways for destinations without an airport, flagging the gateway country', () => {
    const s = airports.suggestions as Record<string, { major: string[]; all: number; gateways?: { iata: string; country: string; onward: string }[] }>;
    for (const id of ['vat', 'mco', 'smr', 'lie', 'and']) {
      expect(s[id].all, id).toBe(0);
      expect(s[id].gateways!.length, id).toBeGreaterThan(0);
      for (const g of s[id].gateways!) expect(g.onward.length).toBeGreaterThan(10);
    }
    expect(s.vat.gateways!.map((g) => g.iata)).toContain('FCO');
    expect(s.vat.gateways![0].country).toBe('IT');
    expect(s.mco.gateways![0]).toMatchObject({ iata: 'NCE', country: 'FR' });
    for (const id of ['nru', 'tuv', 'plw']) expect(s[id].all, id).toBeGreaterThan(0);
  });
  it('preselects major airports that belong to the destination', () => {
    const s = airports.suggestions as Record<string, { major: string[] }>;
    expect(s.fra.major.slice(0, 2)).toEqual(['CDG', 'ORY']);
    for (const [id, v] of Object.entries(s)) for (const code of v.major) expect(dir.byIata.get(code)?.dest, `${id}:${code}`).toBe(id);
  });
  it('searches by IATA code, city and airport name', () => {
    expect(searchAirports(dir, 'jfk')[0].iata).toBe('JFK');
    expect(searchAirports(dir, 'heathrow')[0].iata).toBe('LHR');
    expect(searchAirports(dir, 'Zürich').map((a) => a.iata)).toContain('ZRH');
    expect(searchAirports(dir, 'São Paulo').map((a) => a.iata)).toContain('GRU');
  });
  it('groups and deduplicates airports by city for comparisons', () => {
    const groups = groupAirports(['CDG', 'ORY', 'NCE', 'CDG'], dir, new Set());
    expect(groups.map((g) => g.airports)).toEqual([['CDG', 'ORY'], ['NCE']]);
    const gw = groupAirports(['FCO'], dir, new Set(['FCO']));
    expect(gw[0].label).toMatch(/gateway/);
    expect(groupAirports(['IST', 'SAW'], dir, new Set())[0]).toMatchObject({ label: 'Istanbul', airports: ['IST', 'SAW'] });
  });
});

describe('deployment configuration', () => {
  const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
  it('keeps API paths and static assets out of the SPA rewrite', () => {
    const src: string = vercel.rewrites[0].source;
    const re = new RegExp(`^${src.replace('/(', '/(')}$`);
    expect(re.test('/countries')).toBe(true);
    expect(re.test('/settings')).toBe(true);
    expect(re.test('/api/flights')).toBe(false);
    expect(re.test('/assets/index-abc.js')).toBe(false);
    expect(re.test('/sw.js')).toBe(false);
    expect(re.test('/manifest.webmanifest')).toBe(false);
  });
  it('revalidates HTML and the service worker and caches hashed assets immutably', () => {
    const h = (s: string) => vercel.headers.find((x: { source: string }) => x.source === s)?.headers.find((y: { key: string }) => y.key === 'Cache-Control')?.value;
    expect(h('/sw.js')).toMatch(/no-cache/);
    expect(h('/index.html')).toMatch(/no-cache/);
    expect(h('/assets/(.*)')).toMatch(/immutable/);
    expect(h('/api/(.*)')).toBe('no-store');
  });
  it('documents server-side provider variables without exposing them to the client', () => {
    const env = readFileSync('.env.example', 'utf8');
    expect(env).toMatch(/SEARCHAPI_API_KEY=/);
    expect(env).toMatch(/SERPAPI_API_KEY=/);
    expect(env).not.toMatch(/^VITE_/m);
  });
});
