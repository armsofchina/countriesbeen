/**
 * Offline preparation status.
 * "Ready for offline use" is reported only when (1) the service worker is active
 * and controlling this page and (2) every critical asset (app shell + reference
 * datasets) is present in Cache Storage, so the worker can serve it offline.
 */
import { useSyncExternalStore } from 'react';
import { Workbox } from 'workbox-window';
import { CRITICAL_DATA_URLS } from '../data/reference';

export type OfflineStatus = 'checking' | 'downloading' | 'ready' | 'error' | 'unsupported' | 'dev';

export interface OfflineState {
  status: OfflineStatus;
  done: number;
  total: number;
  error: string | null;
  updateAvailable: boolean;
  updating: boolean;
}

let state: OfflineState = { status: 'checking', done: 0, total: 0, error: null, updateAvailable: false, updating: false };
const listeners = new Set<() => void>();
function set(patch: Partial<OfflineState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function useOfflineState(): OfflineState {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state, () => state);
}

let wb: Workbox | null = null;
let registration: ServiceWorkerRegistration | null = null;
let pollTimer: number | null = null;
const CRITICAL = ['/index.html', ...CRITICAL_DATA_URLS];

async function countCached(): Promise<number> {
  if (!('caches' in window)) return 0;
  let n = 0;
  for (const url of CRITICAL) {
    try {
      if (await caches.match(url, { ignoreSearch: true })) n++;
    } catch {
      /* storage error: treat as missing */
    }
  }
  return n;
}

async function verify(): Promise<boolean> {
  const done = await countCached();
  const controlled = !!navigator.serviceWorker.controller;
  const active = !!registration?.active;
  if (done === CRITICAL.length && active && controlled) {
    set({ status: 'ready', done, total: CRITICAL.length, error: null });
    return true;
  }
  set({ status: state.status === 'error' ? 'error' : 'downloading', done, total: CRITICAL.length });
  return false;
}

function startPolling() {
  if (pollTimer) window.clearInterval(pollTimer);
  let ticks = 0;
  pollTimer = window.setInterval(async () => {
    ticks++;
    const ok = await verify();
    if (ok && pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    } else if (ticks > 120 && pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
      set({ status: 'error', error: 'Offline preparation is taking too long. Check your connection and retry.' });
    }
  }, 1000);
}

function watchInstalling(reg: ServiceWorkerRegistration) {
  const sw = reg.installing;
  if (!sw) return;
  sw.addEventListener('statechange', () => {
    if (sw.state === 'redundant' && !reg.active) {
      set({ status: 'error', error: 'The offline download was interrupted. Your records are safe. Retry when you are online.' });
    }
  });
}

export async function initOffline(): Promise<void> {
  if (import.meta.env.DEV) {
    set({ status: 'dev' });
    return;
  }
  if (!('serviceWorker' in navigator)) {
    set({ status: 'unsupported' });
    return;
  }
  wb = new Workbox('/sw.js', { scope: '/' });
  wb.addEventListener('waiting', () => set({ updateAvailable: true }));
  wb.addEventListener('controlling', (e) => {
    if (state.updating || e.isUpdate) window.location.reload();
    else void verify();
  });
  wb.addEventListener('activated', () => void verify());
  try {
    registration = (await wb.register()) ?? null;
    if (registration) {
      watchInstalling(registration);
      registration.addEventListener('updatefound', () => {
        if (registration?.active) {
          // An update is downloading; the current version keeps working.
          const sw = registration.installing;
          sw?.addEventListener('statechange', () => {
            if (sw.state === 'redundant' && !state.updating) set({ updateAvailable: false });
          });
        } else watchInstalling(registration!);
      });
      if (registration.waiting && registration.active) set({ updateAvailable: true });
    }
  } catch (e) {
    set({ status: 'error', error: `Could not set up offline support: ${(e as Error).message}` });
    return;
  }
  if (!(await verify())) startPolling();
}

export async function retryOffline(): Promise<void> {
  set({ status: 'downloading', error: null });
  try {
    if (registration) await registration.update();
    else await initOffline();
  } catch (e) {
    set({ status: 'error', error: `Retry failed: ${(e as Error).message}` });
    return;
  }
  startPolling();
}

export async function checkForUpdate(): Promise<void> {
  await registration?.update();
}

/** Activates the waiting version; the page reloads once it takes control. */
export function applyUpdate(): void {
  if (!wb) return;
  set({ updating: true });
  wb.messageSkipWaiting();
}

export interface StorageInfo {
  persisted: boolean | null;
  usage: number | null;
  quota: number | null;
}

export async function getStorageInfo(): Promise<StorageInfo> {
  const s = navigator.storage;
  if (!s) return { persisted: null, usage: null, quota: null };
  const [persisted, est] = await Promise.all([
    s.persisted ? s.persisted().catch(() => null) : Promise.resolve(null),
    s.estimate ? s.estimate().catch(() => null) : Promise.resolve(null),
  ]);
  return { persisted, usage: est?.usage ?? null, quota: est?.quota ?? null };
}

export async function requestPersistence(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null;
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
