/** JSON backup / restore with validation, preview, merge or replace. */
import type { FlightSnapshot, TravelRecord } from './db';
import type { Prefs } from '../state/store';
import { isPassportId } from '../shared/visa';
import { isPlaceId } from '../shared/places';

export const BACKUP_APP = 'country-tracker';
export const BACKUP_SCHEMA_VERSION = 1;

export interface BackupFile {
  app: typeof BACKUP_APP;
  schemaVersion: number;
  exportedAt: string;
  travel: TravelRecord[];
  homeAirport: Prefs['homeAirport'];
  passport?: Prefs['passport'];
  flightPrefs: Prefs['flight'];
  uiPrefs: Prefs['ui'];
  destSelections?: Prefs['destSelections'];
  savedForms?: Prefs['savedForms'];
  flightSnapshots?: FlightSnapshot[];
}

export function createBackup(travel: Record<string, TravelRecord>, prefs: Prefs, snapshots?: FlightSnapshot[]): BackupFile {
  const b: BackupFile = {
    app: BACKUP_APP,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    travel: Object.values(travel).sort((a, b) => a.id.localeCompare(b.id)),
    homeAirport: prefs.homeAirport,
    passport: prefs.passport,
    flightPrefs: prefs.flight,
    uiPrefs: prefs.ui,
    destSelections: prefs.destSelections,
    savedForms: prefs.savedForms,
  };
  if (snapshots?.length) b.flightSnapshots = snapshots.map(({ id: _id, ...rest }) => rest);
  return b;
}

export interface ValidatedBackup {
  backup: BackupFile;
  travel: TravelRecord[];
  unknownIds: string[];
  warnings: string[];
}

export function validateBackup(json: unknown, knownIds: Set<string>): ValidatedBackup {
  if (!json || typeof json !== 'object') throw new Error('This file is not a Country Tracker backup.');
  const b = json as Partial<BackupFile>;
  if (b.app !== BACKUP_APP) throw new Error('This file is not a Country Tracker backup.');
  if (typeof b.schemaVersion !== 'number' || b.schemaVersion < 1) throw new Error('The backup has no valid schema version.');
  if (b.schemaVersion > BACKUP_SCHEMA_VERSION) throw new Error('This backup was made by a newer version of the app. Update the app and try again.');
  if (!Array.isArray(b.travel)) throw new Error('The backup has no travel records.');
  const warnings: string[] = [];
  const unknownIds: string[] = [];
  const travel: TravelRecord[] = [];
  const seen = new Set<string>();
  for (const raw of b.travel) {
    const r = raw as Partial<TravelRecord>;
    if (!r || typeof r.id !== 'string') {
      warnings.push('Skipped a malformed travel record.');
      continue;
    }
    if (!knownIds.has(r.id) && !isPlaceId(r.id)) {
      unknownIds.push(r.id);
      continue;
    }
    if (seen.has(r.id)) {
      warnings.push(`Duplicate record for ${r.id} ignored.`);
      continue;
    }
    seen.add(r.id);
    travel.push({
      id: r.id,
      visited: r.visited === true,
      wantToVisit: r.wantToVisit === true,
      updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : b.exportedAt ?? new Date(0).toISOString(),
    });
  }
  if (b.homeAirport && (typeof b.homeAirport !== 'object' || typeof b.homeAirport.iata !== 'string' || !/^[A-Z]{3}$/.test(b.homeAirport.iata))) {
    warnings.push('Home airport in the backup is invalid and will be ignored.');
    b.homeAirport = null;
  }
  if (b.passport != null && !isPassportId(b.passport)) {
    warnings.push('Passport in the backup is invalid and will be ignored.');
    delete b.passport;
  }
  if (unknownIds.length) warnings.push(`${unknownIds.length} record(s) refer to destinations this version does not know and will be skipped.`);
  return { backup: b as BackupFile, travel, unknownIds, warnings };
}

export interface RestorePreview {
  incoming: number;
  added: number;
  changed: number;
  unchanged: number;
  removedOnReplace: number;
  visitedAfterMerge: number;
  visitedAfterReplace: number;
}

export function previewRestore(current: Record<string, TravelRecord>, incoming: TravelRecord[], countVisited: (t: Record<string, TravelRecord>) => number): RestorePreview {
  let added = 0;
  let changed = 0;
  let unchanged = 0;
  const merged = { ...current };
  for (const r of incoming) {
    const cur = current[r.id];
    if (!cur) {
      if (r.visited || r.wantToVisit) added++;
    } else if (cur.visited === r.visited && cur.wantToVisit === r.wantToVisit) unchanged++;
    else changed++;
    if (!cur || (r.updatedAt || '') > (cur.updatedAt || '')) {
      if (r.visited || r.wantToVisit) merged[r.id] = r;
      else delete merged[r.id];
    }
  }
  const incomingIds = new Set(incoming.map((r) => r.id));
  const replaced: Record<string, TravelRecord> = {};
  for (const r of incoming) if (r.visited || r.wantToVisit) replaced[r.id] = r;
  return {
    incoming: incoming.length,
    added,
    changed,
    unchanged,
    removedOnReplace: Object.keys(current).filter((id) => !incomingIds.has(id)).length,
    visitedAfterMerge: countVisited(merged),
    visitedAfterReplace: countVisited(replaced),
  };
}

export function backupFilename(date = new Date()): string {
  return `country-tracker-backup-${date.toISOString().slice(0, 10)}.json`;
}
