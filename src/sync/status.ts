/**
 * Lightweight sync state shared with the UI. Nothing here loads Nostr code:
 * the engine is imported only when someone is signed in or opens the sign-in UI.
 */
import { useSyncExternalStore } from 'react';
import { getMeta } from '../lib/db';

export type SignInMethod = 'local' | 'nip07' | 'nip46';
export type SyncPhase = 'loading' | 'signed-out' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncStatus {
  phase: SyncPhase;
  pubkey: string | null;
  method: SignInMethod | null;
  lastSyncedAt: string | null;
  message: string | null;
}

export const ACCOUNT_KEY = 'syncAccount';
export const BASE_KEY = 'syncBase';
export const RELAYS_KEY = 'syncRelays';
export const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net'];

let status: SyncStatus = { phase: 'loading', pubkey: null, method: null, lastSyncedAt: null, message: null };
const listeners = new Set<() => void>();

export function setSyncStatus(patch: Partial<SyncStatus>): void {
  status = { ...status, ...patch };
  for (const l of listeners) l();
}
export const getSyncStatus = () => status;

export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => status,
    () => status,
  );
}

export const loadEngine = () => import('./engine');

export async function getRelays(): Promise<string[]> {
  const saved = await getMeta<string[]>(RELAYS_KEY).catch(() => undefined);
  return saved?.length ? saved : DEFAULT_RELAYS;
}

/** Called once the local store has loaded: resumes sync if this device is signed in. */
export async function bootSync(): Promise<void> {
  const account = await getMeta<{ pubkey: string; method: SignInMethod }>(ACCOUNT_KEY).catch(() => undefined);
  if (!account) { setSyncStatus({ phase: 'signed-out' }); return; }
  setSyncStatus({ phase: 'syncing', pubkey: account.pubkey, method: account.method });
  const engine = await loadEngine();
  await engine.resumeSync();
}
