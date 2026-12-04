/** Key input parsing, relay URL rules and the opaque event label. */
import { decode, nsecEncode, npubEncode } from 'nostr-tools/nip19';
import { decrypt as ncryptsecDecrypt } from 'nostr-tools/nip49';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';

/** Kind 30078: addressable "arbitrary app data" (NIP-78). Used by many apps, so it says little about this one. */
export const SYNC_KIND = 30078;

export type KeyInput =
  | { kind: 'secret'; secretKey: Uint8Array }
  | { kind: 'ncryptsec'; ncryptsec: string }
  | { kind: 'npub' }
  | { kind: 'invalid'; reason: string };

/** Accepts nsec1…, a 64-character hex secret key, or ncryptsec1… (password needed). */
export function parseKeyInput(raw: string): KeyInput {
  const s = raw.trim().replace(/^nostr:/i, '');
  if (!s) return { kind: 'invalid', reason: 'Paste your secret key.' };
  if (/^[0-9a-f]{64}$/i.test(s)) return { kind: 'secret', secretKey: hexToBytes(s.toLowerCase()) };
  const lower = s.toLowerCase();
  if (lower.startsWith('ncryptsec1')) return { kind: 'ncryptsec', ncryptsec: lower };
  if (lower.startsWith('npub1')) return { kind: 'npub' };
  if (lower.startsWith('nsec1')) {
    try {
      const d = decode(lower);
      if (d.type === 'nsec') return { kind: 'secret', secretKey: d.data };
    } catch { /* fall through */ }
    return { kind: 'invalid', reason: 'That nsec is incomplete or mistyped.' };
  }
  return { kind: 'invalid', reason: 'That isn’t a Nostr secret key. It should start with nsec1.' };
}

export function decryptNcryptsec(ncryptsec: string, password: string): Uint8Array {
  try {
    return ncryptsecDecrypt(ncryptsec, password);
  } catch {
    throw new Error('Wrong password, or the ncryptsec is damaged.');
  }
}

export function newSecretKey(): Uint8Array {
  return generateSecretKey();
}

export const toNsec = (sk: Uint8Array) => nsecEncode(sk);
export const toNpub = (pubkey: string) => npubEncode(pubkey);
export const pubkeyOf = (sk: Uint8Array) => getPublicKey(sk);
export { bytesToHex, hexToBytes };

/** "npub1abcd…wxyz" */
export function shortNpub(pubkey: string): string {
  const n = toNpub(pubkey);
  return `${n.slice(0, 10)}…${n.slice(-6)}`;
}

/**
 * Relay URLs: wss:// only, except ws:// to this machine (for local relays and tests).
 * Returns the normalised URL or null.
 */
export function normalizeRelay(raw: string): string | null {
  let s = raw.trim();
  if (!s) return null;
  if (!/^wss?:\/\//i.test(s)) s = `wss://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol === 'ws:' && !local) return null;
  if (u.protocol !== 'wss:' && u.protocol !== 'ws:') return null;
  if (u.username || u.password || u.hash) return null;
  if (!local && !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
  const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`;
}

/**
 * The event's d tag: a hash of the public key, so relays see a meaningless
 * value instead of an app name. Every sign-in method can compute it.
 */
export async function syncTag(pubkey: string): Promise<string> {
  const data = new TextEncoder().encode(`country-tracker/sync/v1/${pubkey}`);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(hash));
}
