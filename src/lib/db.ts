/**
 * Personal records in IndexedDB (versioned schema), kept separate from the
 * reference datasets (which live in the service-worker cache). Cache cleanup
 * and app updates never touch this database.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { FlightSearchResponse } from '../shared/flights';

export const DB_NAME = 'country-tracker';
export const DB_SCHEMA_VERSION = 1;

export interface TravelRecord {
  id: string;
  visited: boolean;
  wantToVisit: boolean;
  updatedAt: string;
}

export interface FlightSnapshot {
  id?: number;
  countryId: string;
  /** Provider retrieval time of the results (not the time it was opened). */
  retrievedAt: string;
  savedAt: string;
  providerLabel: string;
  response: FlightSearchResponse;
}

interface TrackerDB extends DBSchema {
  travel: { key: string; value: TravelRecord };
  prefs: { key: string; value: { key: string; value: unknown } };
  flightSnapshots: { key: number; value: FlightSnapshot; indexes: { byCountry: string } };
  meta: { key: string; value: { key: string; value: unknown } };
}

let dbPromise: Promise<IDBPDatabase<TrackerDB>> | null = null;

export function openTrackerDb(): Promise<IDBPDatabase<TrackerDB>> {
  if (!dbPromise) {
    dbPromise = openDB<TrackerDB>(DB_NAME, DB_SCHEMA_VERSION, {
      upgrade(db, oldVersion) {
        // Migrations are additive; never delete user stores.
        if (oldVersion < 1) {
          db.createObjectStore('travel', { keyPath: 'id' });
          db.createObjectStore('prefs', { keyPath: 'key' });
          const snaps = db.createObjectStore('flightSnapshots', { keyPath: 'id', autoIncrement: true });
          snaps.createIndex('byCountry', 'countryId');
          db.createObjectStore('meta', { keyPath: 'key' });
        }
      },
      blocked() {
        console.warn('Country Tracker database upgrade blocked by another tab.');
      },
    }).then(async (db) => {
      const created = await db.get('meta', 'createdAt');
      if (!created) await db.put('meta', { key: 'createdAt', value: new Date().toISOString() });
      await db.put('meta', { key: 'schemaVersion', value: DB_SCHEMA_VERSION });
      return db;
    });
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

export async function getAllTravel(): Promise<TravelRecord[]> {
  return (await openTrackerDb()).getAll('travel');
}

export async function putTravel(rec: TravelRecord): Promise<void> {
  const db = await openTrackerDb();
  if (!rec.visited && !rec.wantToVisit) await db.delete('travel', rec.id);
  else await db.put('travel', rec);
}

export async function replaceAllTravel(records: TravelRecord[]): Promise<void> {
  const db = await openTrackerDb();
  const tx = db.transaction('travel', 'readwrite');
  await tx.store.clear();
  for (const r of records) if (r.visited || r.wantToVisit) await tx.store.put(r);
  await tx.done;
}

export async function putTravelBatch(records: TravelRecord[]): Promise<void> {
  const db = await openTrackerDb();
  const tx = db.transaction('travel', 'readwrite');
  for (const r of records) {
    if (!r.visited && !r.wantToVisit) await tx.store.delete(r.id);
    else await tx.store.put(r);
  }
  await tx.done;
}

export async function getAllPrefs(): Promise<Record<string, unknown>> {
  const rows = await (await openTrackerDb()).getAll('prefs');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function putPref(key: string, value: unknown): Promise<void> {
  await (await openTrackerDb()).put('prefs', { key, value });
}

export async function addSnapshot(s: FlightSnapshot): Promise<number> {
  return (await openTrackerDb()).add('flightSnapshots', s);
}

export async function listSnapshots(countryId?: string): Promise<FlightSnapshot[]> {
  const db = await openTrackerDb();
  const rows = countryId ? await db.getAllFromIndex('flightSnapshots', 'byCountry', countryId) : await db.getAll('flightSnapshots');
  return rows.sort((a, b) => b.retrievedAt.localeCompare(a.retrievedAt));
}

export async function deleteSnapshot(id: number): Promise<void> {
  await (await openTrackerDb()).delete('flightSnapshots', id);
}

export async function clearSnapshots(): Promise<void> {
  await (await openTrackerDb()).clear('flightSnapshots');
}

/** Removes snapshots older than the retention period and keeps at most `max`. */
export async function pruneSnapshots(retentionDays: number, max = 30): Promise<number> {
  const all = await listSnapshots();
  const cutoff = Date.now() - retentionDays * 86400000;
  const doomed = all.filter((s, i) => Date.parse(s.retrievedAt) < cutoff || i >= max);
  for (const s of doomed) if (s.id != null) await deleteSnapshot(s.id);
  return doomed.length;
}

/** Device-local values that are never exported in backups (e.g. the sync account). */
export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await (await openTrackerDb()).get('meta', key))?.value as T | undefined;
}

export async function putMeta(key: string, value: unknown): Promise<void> {
  await (await openTrackerDb()).put('meta', { key, value });
}

export async function deleteMeta(key: string): Promise<void> {
  await (await openTrackerDb()).delete('meta', key);
}
