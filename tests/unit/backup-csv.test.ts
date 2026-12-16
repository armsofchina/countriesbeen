import { describe, expect, it } from 'vitest';
import destinations from '../../src/data/generated/destinations.json';
import { createBackup, previewRestore, validateBackup, BACKUP_SCHEMA_VERSION } from '../../src/lib/backup';
import { buildCsv, csvEscape, csvFilename, visitedText } from '../../src/lib/csv';
import { DEFAULT_PREFS } from '../../src/state/store';
import type { Destination } from '../../src/data/types';
import type { TravelRecord } from '../../src/lib/db';

const D = destinations.destinations as Destination[];
const known = new Set(D.map((d) => d.id));
const travel: Record<string, TravelRecord> = {
  civ: { id: 'civ', visited: true, wantToVisit: false, updatedAt: '2026-01-02T00:00:00Z' },
  bih: { id: 'bih', visited: true, wantToVisit: true, updatedAt: '2026-01-03T00:00:00Z' },
  jpn: { id: 'jpn', visited: false, wantToVisit: true, updatedAt: '2026-01-04T00:00:00Z' },
};

describe('CSV export', () => {
  it('escapes commas, quotes and newlines', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('line\nbreak')).toBe('"line\nbreak"');
  });

  it('exports the requested scope with the required columns', () => {
    const visited = buildCsv(D, travel, 'visited').trim().split('\r\n');
    expect(visited[0]).toBe('country_id,country_name,visited,want_to_visit');
    expect(visited.slice(1)).toEqual(['bih,Bosnia and Herzegovina,true,true', "civ,Côte d'Ivoire,true,false"]);
    const want = buildCsv(D, travel, 'want').trim().split('\r\n');
    expect(want).toHaveLength(3);
    const all = buildCsv(D, travel, 'all').trim().split('\r\n');
    expect(all).toHaveLength(198);
  });

  it('uses dated file names', () => {
    expect(csvFilename('visited', new Date('2026-05-04T10:00:00Z'))).toBe('country-tracker-visited-2026-05-04.csv');
  });

  it('copies visited countries alphabetically, one per line or comma-separated', () => {
    expect(visitedText(D, travel, 'lines')).toBe("Bosnia and Herzegovina\nCôte d'Ivoire");
    expect(visitedText(D, travel, 'comma')).toBe("Bosnia and Herzegovina, Côte d'Ivoire");
  });
});

describe('backup and restore', () => {
  const prefs = { ...DEFAULT_PREFS, homeAirport: { iata: 'LHR', ident: 'EGLL', name: 'Heathrow', city: 'London', country: 'GB', savedAt: '2026-01-01T00:00:00Z' } };

  it('round-trips travel flags, home airport, preferences and schema version', () => {
    const b = createBackup(travel, prefs);
    expect(b.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    const v = validateBackup(JSON.parse(JSON.stringify(b)), known);
    expect(v.travel).toHaveLength(3);
    expect(v.backup.homeAirport?.iata).toBe('LHR');
    expect(v.backup.flightPrefs.cabin).toBe('economy');
    expect(v.warnings).toEqual([]);
  });

  it('round-trips provinces and cities', () => {
    const withPlaces = { ...travel, 'CN-SC': { id: 'CN-SC', visited: true, wantToVisit: false, updatedAt: '2026-02-01T00:00:00Z' }, 'CN-SC-510100': { id: 'CN-SC-510100', visited: true, wantToVisit: false, updatedAt: '2026-02-01T00:00:00Z' } };
    const v = validateBackup(JSON.parse(JSON.stringify(createBackup(withPlaces, prefs))), known);
    expect(v.travel.map((r) => r.id)).toEqual(expect.arrayContaining(['CN-SC', 'CN-SC-510100']));
    expect(v.unknownIds).toEqual([]);
  });

  it('round-trips the passport and drops an invalid one with a warning', () => {
    const v = validateBackup(JSON.parse(JSON.stringify(createBackup(travel, { ...prefs, passport: 'gbr' }))), known);
    expect(v.backup.passport).toBe('gbr');
    const bad = validateBackup({ ...createBackup(travel, prefs), passport: '<script>' }, known);
    expect(bad.backup.passport).toBeUndefined();
    expect(bad.warnings.some((w) => /Passport/.test(w))).toBe(true);
    // Backups made before the passport setting existed restore without warnings.
    const { passport: _p, ...old } = createBackup(travel, prefs);
    expect(validateBackup(old, known).warnings).toEqual([]);
  });

  it('excludes flight snapshots unless provided', () => {
    expect(createBackup(travel, prefs).flightSnapshots).toBeUndefined();
  });

  it('rejects invalid or newer backups', () => {
    expect(() => validateBackup({ foo: 1 }, known)).toThrow(/not a Country Tracker backup/);
    expect(() => validateBackup({ app: 'country-tracker', schemaVersion: 99, travel: [] }, known)).toThrow(/newer version/);
    expect(() => validateBackup({ app: 'country-tracker', schemaVersion: 1 }, known)).toThrow(/no travel records/);
  });

  it('skips unknown destination ids and malformed records with warnings', () => {
    const v = validateBackup({ app: 'country-tracker', schemaVersion: 1, exportedAt: '2026-01-01T00:00:00Z', travel: [{ id: 'zzz', visited: true }, { id: 'fra', visited: true }, null] }, known);
    expect(v.travel.map((r) => r.id)).toEqual(['fra']);
    expect(v.unknownIds).toEqual(['zzz']);
    expect(v.warnings.length).toBeGreaterThanOrEqual(2);
  });

  it('previews merge and replace outcomes', () => {
    const incoming: TravelRecord[] = [
      { id: 'civ', visited: false, wantToVisit: false, updatedAt: '2025-01-01T00:00:00Z' },
      { id: 'fra', visited: true, wantToVisit: false, updatedAt: '2026-02-01T00:00:00Z' },
    ];
    const count = (t: Record<string, TravelRecord>) => Object.values(t).filter((r) => r.visited).length;
    const p = previewRestore(travel, incoming, count);
    expect(p).toMatchObject({ incoming: 2, added: 1, changed: 1, unchanged: 0, removedOnReplace: 2, visitedAfterMerge: 3, visitedAfterReplace: 1 });
  });
});
