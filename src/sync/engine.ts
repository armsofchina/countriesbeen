/**
 * Sync engine. The device copy is the primary one; this keeps it in step with
 * one encrypted, addressable Nostr event per account:
 *
 *   kind 30078, tag d = sha256("country-tracker/sync/v1/" + pubkey),
 *   content = NIP-44 encryption of the SyncDoc to the account's own key.
 *
 * Every sync fetches the newest copy, merges it with this device (see doc.ts),
 * applies the result locally and publishes it if anything here was newer.
 * Merges are per-country and per-setting, so devices converge even when they
 * publish at the same time.
 */
import type { Event } from 'nostr-tools/core';
import { SimplePool } from 'nostr-tools/pool';
import { DEST_BY_ID } from '../data/reference';
import { deleteMeta, getMeta, putMeta } from '../lib/db';
import { applyRemotePrefs, applyRemoteTravel, applyTravelImport, getState, setPref, subscribe, summarize } from '../state/store';
import { buildLocalDoc, canonical, mergeDocs, parseDoc, prefChanges, travelChanges, type SyncDoc } from './doc';
import { SYNC_KIND, bytesToHex, syncTag } from './keys';
import { bunkerSignIn, extensionSigner, localSigner, nostrConnectStart, restoreSigner, type StoredAccount, type SyncSigner } from './signers';
import { ACCOUNT_KEY, BASE_KEY, RELAYS_KEY, getRelays, getSyncStatus, setSyncStatus } from './status';

interface Base { pubkey: string; doc: SyncDoc; createdAt: number }

const CONNECT_TIMEOUT = 5000;
const QUERY_WAIT = 6000;
const PUBLISH_WAIT = 8000;
const PUSH_DEBOUNCE = 1500;
const PERIODIC = 5 * 60_000;
const MAX_CONTENT = 200_000;

let pool: SimplePool | null = null;
const getPool = () => (pool ??= new SimplePool({ enableReconnect: true }));

let account: StoredAccount | null = null;
let signer: SyncSigner | null = null;
let relays: string[] = [];
let dTag = '';
let base: Base | null = null;
let lastPublishedId: string | null = null;

let running: Promise<void> | null = null;
let again = false;
let applying = false;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let periodic: ReturnType<typeof setInterval> | undefined;
let liveSub: { close: () => void } | null = null;
let unsubscribeStore: (() => void) | null = null;

class OfflineError extends Error {}

/* ------------------------------------------------------------------ */
/* Relays                                                              */
/* ------------------------------------------------------------------ */

async function reachableRelays(): Promise<string[]> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new OfflineError('You’re offline.');
  const p = getPool();
  const results = await Promise.allSettled(relays.map((u) => p.ensureRelay(u, { connectionTimeout: CONNECT_TIMEOUT })));
  const ok = relays.filter((_, i) => results[i].status === 'fulfilled');
  if (!ok.length) throw new OfflineError('Couldn’t reach any relay.');
  return ok;
}

async function fetchRemote(ok: string[]): Promise<{ event: Event; doc: SyncDoc } | null> {
  const s = signer!;
  const events = await getPool().querySync(ok, { kinds: [SYNC_KIND], authors: [s.pubkey], '#d': [dTag] }, { maxWait: QUERY_WAIT });
  const mine = events
    .filter((e) => e.pubkey === s.pubkey && e.kind === SYNC_KIND && e.tags.some((t) => t[0] === 'd' && t[1] === dTag) && e.content.length <= MAX_CONTENT)
    .sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1));
  if (!mine.length) return null;
  const known = new Set(DEST_BY_ID.keys());
  for (const event of mine) {
    try {
      const doc = parseDoc(JSON.parse(await s.decryptFromSelf(event.content)), known);
      if (doc) return { event, doc };
    } catch { /* try the next copy */ }
  }
  throw new Error('The synced copy on the relays couldn’t be read with this key.');
}

async function publish(ok: string[], doc: SyncDoc, after: number): Promise<Event> {
  const s = signer!;
  const plaintext = canonical(doc);
  if (plaintext.length > 60_000) throw new Error('Too much data to sync in one event.');
  // Addressable events replace older ones by created_at, so always move forward.
  const created_at = Math.max(Math.floor(Date.now() / 1000), after + 1);
  const event = await s.signEvent({ kind: SYNC_KIND, created_at, tags: [['d', dTag]], content: await s.encryptToSelf(plaintext) });
  lastPublishedId = event.id;
  const results = await Promise.allSettled(getPool().publish(ok, event, { maxWait: PUBLISH_WAIT }));
  if (!results.some((r) => r.status === 'fulfilled')) {
    const reason = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason;
    throw new Error(`No relay accepted the update${reason ? ` (${String((reason as Error).message ?? reason)})` : ''}.`);
  }
  return event;
}

/* ------------------------------------------------------------------ */
/* Sync                                                                */
/* ------------------------------------------------------------------ */

function localDoc(now: string): SyncDoc {
  const st = getState();
  return buildLocalDoc(st.travel, st.prefs, base?.doc ?? null, now);
}

function hasLocalChanges(): boolean {
  return !base || canonical(localDoc('9999-12-31T23:59:59.999Z')) !== canonical(base.doc);
}

async function syncOnce(): Promise<void> {
  if (!signer) return;
  setSyncStatus({ phase: 'syncing', message: null });
  try {
    const ok = await reachableRelays();
    const remote = await fetchRemote(ok);
    const now = new Date().toISOString();
    const merged = mergeDocs(localDoc(now), remote?.doc ?? null);
    // Apply remote changes without them counting as edits made on this device.
    applying = true;
    try {
      const st = getState();
      applyRemoteTravel(travelChanges(merged, st.travel));
      applyRemotePrefs(prefChanges(merged, st.prefs));
    } finally {
      applying = false;
    }
    let createdAt = Math.max(base?.createdAt ?? 0, remote?.event.created_at ?? 0);
    if (!remote || canonical(merged) !== canonical(remote.doc)) createdAt = (await publish(ok, merged, createdAt)).created_at;
    // Only now is `merged` known to be on a relay; until then this device's edits still count as unsent.
    base = { pubkey: signer.pubkey, doc: merged, createdAt };
    await putMeta(BASE_KEY, base);
    setSyncStatus({ phase: 'synced', lastSyncedAt: new Date().toISOString(), message: null });
  } catch (e) {
    if (e instanceof OfflineError) setSyncStatus({ phase: 'offline', message: `${e.message} Changes will sync when a relay is reachable.` });
    else setSyncStatus({ phase: 'error', message: (e as Error).message });
    throw e;
  }
}

/** Runs one sync (or queues one more if a sync is already running). */
export function syncNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce().catch(() => undefined);
      } while (again && signer);
    } finally {
      running = null;
    }
  })();
  return running;
}

function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { if (signer && hasLocalChanges()) void syncNow(); }, PUSH_DEBOUNCE);
}

const onOnline = () => { void syncNow(); };
const onVisible = () => {
  if (document.visibilityState !== 'visible') return;
  const last = getSyncStatus().lastSyncedAt;
  if (!last || Date.now() - Date.parse(last) > 30_000) void syncNow();
};

function listenLive() {
  liveSub?.close();
  if (!signer) return;
  liveSub = getPool().subscribeMany(relays, { kinds: [SYNC_KIND], authors: [signer.pubkey], '#d': [dTag], since: Math.floor(Date.now() / 1000) - 5 }, {
    onevent: (ev) => {
      if (ev.id !== lastPublishedId && ev.created_at > (base?.createdAt ?? 0)) void syncNow();
    },
  });
}

async function start(a: StoredAccount, s: SyncSigner): Promise<void> {
  account = a;
  signer = s;
  relays = await getRelays();
  dTag = await syncTag(s.pubkey);
  const saved = await getMeta<Base>(BASE_KEY);
  base = saved && saved.pubkey === s.pubkey ? saved : null;
  setSyncStatus({ pubkey: s.pubkey, method: s.method });
  unsubscribeStore?.();
  unsubscribeStore = subscribe(() => { if (!applying) schedulePush(); });
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisible);
  clearInterval(periodic);
  periodic = setInterval(() => { if (document.visibilityState === 'visible') void syncNow(); }, PERIODIC);
  listenLive();
  await syncNow();
}

async function teardown(opts: { closePool: boolean }): Promise<void> {
  clearTimeout(pushTimer);
  clearInterval(periodic);
  liveSub?.close();
  liveSub = null;
  unsubscribeStore?.();
  unsubscribeStore = null;
  window.removeEventListener('online', onOnline);
  document.removeEventListener('visibilitychange', onVisible);
  await running?.catch(() => undefined);
  await signer?.close().catch(() => undefined);
  signer = null;
  account = null;
  base = null;
  // A new remote signer may already be using the pool, so signing in keeps it open.
  if (opts.closePool && pool) { pool.close(relays); pool = null; }
}

/* ------------------------------------------------------------------ */
/* Public API used by the Settings panel                               */
/* ------------------------------------------------------------------ */

/** Resume on app start if this device is signed in. */
export async function resumeSync(): Promise<void> {
  const a = await getMeta<StoredAccount>(ACCOUNT_KEY);
  if (!a) { setSyncStatus({ phase: 'signed-out', pubkey: null, method: null }); return; }
  try {
    await start(a, await restoreSigner(a, getPool()));
  } catch (e) {
    setSyncStatus({ phase: 'error', pubkey: a.pubkey, method: a.method, message: (e as Error).message });
  }
}

export interface SignInResult { visited: number; want: number; synced: boolean; message: string | null }

/** Remembers the account and runs the first sync. Stays signed in even if no relay is reachable yet. */
async function signIn(a: StoredAccount, s: SyncSigner): Promise<SignInResult> {
  await teardown({ closePool: false });
  await putMeta(ACCOUNT_KEY, a);
  await start(a, s);
  const st = getSyncStatus();
  const sum = summarize(getState().travel);
  return { visited: sum.visited, want: sum.want, synced: st.phase === 'synced', message: st.message };
}

export const signInWithSecretKey = (sk: Uint8Array) => {
  const s = localSigner(sk);
  return signIn({ method: 'local', pubkey: s.pubkey, secretKey: bytesToHex(sk) }, s);
};

export async function signInWithExtension() {
  const s = await extensionSigner();
  return signIn({ method: 'nip07', pubkey: s.pubkey }, s);
}

export async function signInWithBunker(input: string) {
  const { signer: s, account: a } = await bunkerSignIn(input, getPool());
  return signIn(a, s);
}

/** Starts a nostrconnect:// pairing; `done` resolves once the signer app approves. */
export async function startNostrConnect() {
  const r = await getRelays();
  const flow = nostrConnectStart(r, getPool());
  return {
    uri: flow.uri,
    cancel: flow.cancel,
    done: flow.done.then(({ signer: s, account: a }) => signIn(a, s)),
  };
}

/** Sign out on this device. The account's data stays on the relays (encrypted). */
export async function signOut(opts: { clearDevice: boolean }): Promise<void> {
  await teardown({ closePool: true });
  await deleteMeta(ACCOUNT_KEY);
  await deleteMeta(BASE_KEY);
  if (opts.clearDevice) {
    await applyTravelImport([], 'replace');
    setPref('passport', null);
    setPref('homeAirport', null);
  }
  setSyncStatus({ phase: 'signed-out', pubkey: null, method: null, lastSyncedAt: null, message: null });
}

/** The nsec, for devices that hold the key themselves. */
export function currentSecretKeyHex(): string | null {
  return account?.method === 'local' ? account.secretKey : null;
}

export async function setRelays(next: string[]): Promise<void> {
  await putMeta(RELAYS_KEY, next);
  if (!signer) return;
  if (pool) pool.close(relays.filter((r) => !next.includes(r)));
  relays = next;
  listenLive();
  await syncNow();
}
