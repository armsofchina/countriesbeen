/**
 * The three ways to sign in. Each can sign events and encrypt to itself with
 * NIP-44, so data written from one device is readable from any other.
 */
import type { EventTemplate, VerifiedEvent } from 'nostr-tools/core';
import type { WindowNostr } from 'nostr-tools/nip07';
import { BunkerSigner, createNostrConnectURI, parseBunkerInput, type BunkerPointer } from 'nostr-tools/nip46';
import { encrypt as nip44Encrypt, decrypt as nip44Decrypt, getConversationKey } from 'nostr-tools/nip44';
import type { AbstractSimplePool } from 'nostr-tools/abstract-pool';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import type { SignInMethod } from './status';

export interface SyncSigner {
  method: SignInMethod;
  pubkey: string;
  signEvent(t: EventTemplate): Promise<VerifiedEvent>;
  encryptToSelf(plaintext: string): Promise<string>;
  decryptFromSelf(ciphertext: string): Promise<string>;
  close(): Promise<void>;
}

/** What is remembered on the device after signing in (never included in backups). */
export type StoredAccount =
  | { method: 'local'; pubkey: string; secretKey: string }
  | { method: 'nip07'; pubkey: string }
  | { method: 'nip46'; pubkey: string; clientSecretKey: string; bunker: BunkerPointer };

/* ------------------------------------------------------------------ */

export function localSigner(secretKey: Uint8Array): SyncSigner {
  const pubkey = getPublicKey(secretKey);
  const ck = getConversationKey(secretKey, pubkey);
  return {
    method: 'local',
    pubkey,
    signEvent: async (t) => finalizeEvent(t, secretKey),
    encryptToSelf: async (pt) => nip44Encrypt(pt, ck),
    decryptFromSelf: async (ct) => nip44Decrypt(ct, ck),
    close: async () => {},
  };
}

/* ------------------------------------------------------------------ */

export function windowNostr(): WindowNostr | null {
  return (globalThis as unknown as { nostr?: WindowNostr }).nostr ?? null;
}

export async function extensionSigner(expectedPubkey?: string): Promise<SyncSigner> {
  const ext = windowNostr();
  if (!ext) throw new Error('No Nostr extension found in this browser.');
  if (!ext.nip44) throw new Error('Your Nostr extension doesn’t support NIP-44 encryption, which sync needs. Update it or use another sign-in method.');
  const pubkey = await ext.getPublicKey();
  if (!/^[0-9a-f]{64}$/.test(pubkey)) throw new Error('The extension returned an invalid public key.');
  if (expectedPubkey && pubkey !== expectedPubkey) throw new Error('Your Nostr extension is now using a different key. Switch back, or sign out and sign in again.');
  const nip44 = ext.nip44;
  return {
    method: 'nip07',
    pubkey,
    signEvent: (t) => ext.signEvent(t),
    encryptToSelf: (pt) => nip44.encrypt(pubkey, pt),
    decryptFromSelf: (ct) => nip44.decrypt(pubkey, ct),
    close: async () => {},
  };
}

/* ------------------------------------------------------------------ */

function wrapBunker(b: BunkerSigner, pubkey: string): SyncSigner {
  return {
    method: 'nip46',
    pubkey,
    signEvent: (t) => b.signEvent(t),
    encryptToSelf: (pt) => b.nip44Encrypt(pubkey, pt),
    decryptFromSelf: (ct) => b.nip44Decrypt(pubkey, ct),
    close: () => b.close(),
  };
}

/** A remote signer may ask the person to approve in a web page. Only https pages are opened (never javascript: or data: URLs). */
const openAuth = (url: string) => {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:') window.open(u.href, '_blank', 'noopener,noreferrer');
  } catch { /* ignore malformed URLs */ }
};

/** bunker://… link (or a NIP-05 address that advertises one). */
export async function bunkerSignIn(input: string, pool: AbstractSimplePool): Promise<{ signer: SyncSigner; account: StoredAccount }> {
  const bp = await parseBunkerInput(input.trim());
  if (!bp) throw new Error('That isn’t a valid bunker:// link.');
  if (!bp.relays.length) throw new Error('The bunker link has no relay in it.');
  const clientSecretKey = generateSecretKey();
  const b = BunkerSigner.fromBunker(clientSecretKey, bp, { pool, onauth: openAuth, timeout: 60_000 });
  try {
    await b.connect({ name: 'Country Tracker', url: location.origin });
    const pubkey = await b.getPublicKey();
    return { signer: wrapBunker(b, pubkey), account: { method: 'nip46', pubkey, clientSecretKey: bytesToHex(clientSecretKey), bunker: b.bp } };
  } catch (e) {
    await b.close().catch(() => {});
    throw new Error(`The remote signer didn’t respond: ${(e as Error).message}`);
  }
}

/** A nostrconnect:// link for a signer app (e.g. Amber) to open or scan. */
export function nostrConnectStart(relays: string[], pool: AbstractSimplePool) {
  const clientSecretKey = generateSecretKey();
  const secret = bytesToHex(generateSecretKey()).slice(0, 16);
  const uri = createNostrConnectURI({
    clientPubkey: getPublicKey(clientSecretKey),
    relays,
    secret,
    name: 'Country Tracker',
    url: location.origin,
    perms: ['sign_event:30078', 'nip44_encrypt', 'nip44_decrypt'],
  });
  const abort = new AbortController();
  const done = (async () => {
    const b = await BunkerSigner.fromURI(clientSecretKey, uri, { pool, onauth: openAuth, timeout: 60_000 }, abort.signal);
    const pubkey = await b.getPublicKey();
    return { signer: wrapBunker(b, pubkey), account: { method: 'nip46', pubkey, clientSecretKey: bytesToHex(clientSecretKey), bunker: b.bp } as StoredAccount };
  })();
  return { uri, done, cancel: () => abort.abort() };
}

/* ------------------------------------------------------------------ */

/** Rebuild the signer from what was remembered on this device. */
export async function restoreSigner(a: StoredAccount, pool: AbstractSimplePool): Promise<SyncSigner> {
  if (a.method === 'local') return localSigner(hexToBytes(a.secretKey));
  if (a.method === 'nip07') return extensionSigner(a.pubkey);
  const b = BunkerSigner.fromBunker(hexToBytes(a.clientSecretKey), a.bunker, { pool, onauth: openAuth, timeout: 60_000 });
  return wrapBunker(b, a.pubkey);
}
