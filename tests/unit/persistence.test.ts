import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

async function freshStore() {
  vi.resetModules();
  const store = await import('../../src/state/store');
  await store.initStore();
  return store;
}

describe('IndexedDB persistence', () => {
  beforeEach(async () => {
    vi.resetModules();
    const { openTrackerDb } = await import('../../src/lib/db');
    const db = await openTrackerDb();
    await db.clear('travel');
    await db.clear('prefs');
    db.close();
  });

  it('saves travel flags immediately and restores them after reopening', async () => {
    const s1 = await freshStore();
    s1.setFlags('jpn', { visited: true });
    s1.setFlags('jpn', { wantToVisit: true });
    s1.setFlags('per', { wantToVisit: true });
    await new Promise((r) => setTimeout(r, 50));
    const s2 = await freshStore();
    expect(s2.getRecord('jpn')).toMatchObject({ visited: true, wantToVisit: true });
    expect(s2.getRecord('per')).toMatchObject({ visited: false, wantToVisit: true });
    expect(s2.summarize(s2.getState().travel)).toMatchObject({ visited: 1, want: 2, both: 1, total: 197 });
  });

  it('supports undo of the latest change', async () => {
    const s = await freshStore();
    s.setFlags('fra', { visited: true });
    expect(s.getRecord('fra').visited).toBe(true);
    const u = s.undoLast();
    expect(u?.label).toMatch(/France/);
    expect(s.getRecord('fra').visited).toBe(false);
  });

  it('saves provinces and cities, and undoes a city with its province and country in one step', async () => {
    const s1 = await freshStore();
    s1.setVisitedTogether([{ id: 'CN-SC-510100', visited: true }, { id: 'CN-SC', visited: true }, { id: 'chn', visited: true }], 'Marked Chengdu as visited');
    expect(s1.summarize(s1.getState().travel).visited).toBe(1);
    await new Promise((r) => setTimeout(r, 50));
    const s2 = await freshStore();
    expect(['CN-SC-510100', 'CN-SC', 'chn'].map((id) => s2.getRecord(id).visited)).toEqual([true, true, true]);
    s2.setVisitedTogether([{ id: 'CN-SC-511100', visited: true }], 'Marked Leshan as visited');
    expect(s2.undoLast()?.label).toBe('Marked Leshan as visited');
    expect(s2.getRecord('CN-SC-511100').visited).toBe(false);
    expect(s2.getRecord('CN-SC').visited).toBe(true);
    s2.setVisitedTogether([{ id: 'CN-SC', visited: false }, { id: 'CN-SC-510100', visited: false }], 'Removed Sichuan from visited');
    expect(s2.getRecord('CN-SC-510100').visited).toBe(false);
    s2.undoLast();
    expect(['CN-SC-510100', 'CN-SC', 'chn'].map((id) => s2.getRecord(id).visited)).toEqual([true, true, true]);
    await new Promise((r) => setTimeout(r, 50));
    const s3 = await freshStore();
    expect(s3.getRecord('CN-SC-510100').visited).toBe(true);
    // Unknown ids that look like nothing the app tracks are ignored.
    s3.setVisitedTogether([{ id: 'zzz', visited: true }], 'nothing');
    expect(s3.getRecord('zzz').visited).toBe(false);
  });

  it('persists the home airport separately from search origin choices', async () => {
    const s1 = await freshStore();
    s1.setPref('homeAirport', { iata: 'JFK', ident: 'KJFK', name: 'John F Kennedy International Airport', city: 'New York', country: 'US', savedAt: '2026-01-01T00:00:00Z' });
    await new Promise((r) => setTimeout(r, 50));
    const s2 = await freshStore();
    expect(s2.getState().prefs.homeAirport?.iata).toBe('JFK');
    s2.setPref('homeAirport', null);
    await new Promise((r) => setTimeout(r, 50));
    const s3 = await freshStore();
    expect(s3.getState().prefs.homeAirport).toBeNull();
  });

  it('merges imports with newer-change-wins and replaces on request', async () => {
    const s = await freshStore();
    s.setFlags('ita', { visited: true });
    const cur = s.getRecord('ita');
    await s.applyTravelImport([
      { id: 'ita', visited: false, wantToVisit: false, updatedAt: '2000-01-01T00:00:00Z' },
      { id: 'esp', visited: true, wantToVisit: false, updatedAt: '2001-01-01T00:00:00Z' },
    ], 'merge');
    expect(s.getRecord('ita')).toMatchObject({ visited: true, updatedAt: cur.updatedAt });
    expect(s.getRecord('esp').visited).toBe(true);
    await s.applyTravelImport([{ id: 'deu', visited: true, wantToVisit: false, updatedAt: '2002-01-01T00:00:00Z' }], 'replace');
    expect(Object.keys(s.getState().travel)).toEqual(['deu']);
    const s2 = await freshStore();
    expect(Object.keys(s2.getState().travel)).toEqual(['deu']);
  });

  it('marks a pasted batch as visited and undoes it in one step', async () => {
    const s = await freshStore();
    s.setFlags('jpn', { wantToVisit: true });
    s.setFlags('fra', { visited: true });
    const before = s.setFlagBatch(['jpn', 'per', 'fra', 'per', 'zzz'], 'visited', true);
    expect(before.map((r) => r.id).sort()).toEqual(['jpn', 'per']);
    expect(s.getRecord('jpn')).toMatchObject({ visited: true, wantToVisit: true });
    expect(s.getRecord('per').visited).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    const s2 = await freshStore();
    expect(s2.getRecord('per').visited).toBe(true);
    s2.restoreRecords(before);
    expect(s2.getRecord('per').visited).toBe(false);
    expect(s2.getRecord('jpn')).toMatchObject({ visited: false, wantToVisit: true });
    expect(s2.getRecord('fra').visited).toBe(true);
  });
});
