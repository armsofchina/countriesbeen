import { describe, expect, it } from 'vitest';
import { encrypt as ncryptsecEncrypt } from 'nostr-tools/nip49';
import { generateSecretKey, getPublicKey, verifyEvent } from 'nostr-tools/pure';
import { decrypt as nip44Decrypt, getConversationKey } from 'nostr-tools/nip44';
import { DEFAULT_PREFS, sanitizeUi, type Prefs, type UiPrefs } from '../../src/state/store';
import type { TravelRecord } from '../../src/lib/db';
import {
  buildLocalDoc, canonical, mergeDocs, parseDoc, prefChanges, travelChanges, type SyncDoc,
} from '../../src/sync/doc';
import { decryptNcryptsec, normalizeRelay, parseKeyInput, syncTag, toNsec } from '../../src/sync/keys';
import { localSigner } from '../../src/sync/signers';

const T1 = '2026-01-01T00:00:00.000Z';
const T2 = '2026-02-01T00:00:00.000Z';
const T3 = '2026-03-01T00:00:00.000Z';
const NOW = '2026-12-04T12:00:00.000Z';
const known = new Set(['jpn', 'per', 'fra', 'gbr']);
const rec = (id: string, visited: boolean, wantToVisit: boolean, updatedAt: string): TravelRecord => ({ id, visited, wantToVisit, updatedAt });
const travelOf = (...rs: TravelRecord[]) => Object.fromEntries(rs.map((r) => [r.id, r]));
const prefsWith = (p: Partial<Prefs>): Prefs => ({ ...DEFAULT_PREFS, ...p });

describe('sync document merge', () => {
  it('first sync with no account data publishes this device as is, with preferences that yield to the account', () => {
    const local = buildLocalDoc(travelOf(rec('jpn', true, false, T1)), prefsWith({ passport: 'gbr' }), null, NOW);
    expect(local.travel.jpn).toEqual({ v: true, w: false, t: T1 });
    expect(local.prefs.passport).toEqual({ v: 'gbr', t: '' });
    expect(mergeDocs(local, null)).toBe(local);
  });

  it('a second device keeps its own countries but takes the account’s settings on first sign-in', () => {
    const remote = buildLocalDoc(travelOf(rec('jpn', true, false, T1)), prefsWith({ passport: 'gbr' }), null, NOW);
    const second = buildLocalDoc(travelOf(rec('per', false, true, T2)), DEFAULT_PREFS, null, NOW);
    const merged = mergeDocs(second, remote);
    expect(Object.keys(merged.travel).sort()).toEqual(['jpn', 'per']);
    expect(merged.prefs.passport?.v).toBe('gbr');
    expect(travelChanges(merged, travelOf(rec('per', false, true, T2)))).toEqual([rec('jpn', true, false, T1)]);
    expect(prefChanges(merged, DEFAULT_PREFS)).toEqual({ passport: 'gbr' });
  });

  it('removing a country leaves a tombstone that wins over the older copy elsewhere', () => {
    const base = buildLocalDoc(travelOf(rec('jpn', true, false, T1)), DEFAULT_PREFS, null, NOW);
    const afterRemoval = buildLocalDoc({}, DEFAULT_PREFS, base, T2);
    expect(afterRemoval.travel.jpn).toEqual({ v: false, w: false, t: T2 });
    const merged = mergeDocs(afterRemoval, base);
    expect(merged.travel.jpn.v).toBe(false);
    // The other device, still holding Japan, is told to remove it.
    expect(travelChanges(merged, travelOf(rec('jpn', true, false, T1)))).toEqual([rec('jpn', false, false, T2)]);
    // Re-adding later beats the tombstone.
    const readded = buildLocalDoc(travelOf(rec('jpn', true, false, T3)), DEFAULT_PREFS, merged, NOW);
    expect(mergeDocs(readded, merged).travel.jpn).toEqual({ v: true, w: false, t: T3 });
  });

  it('concurrent edits merge per country and per setting by time, ties going to the account copy', () => {
    const a: SyncDoc = { app: 'country-tracker', v: 1, travel: { jpn: { v: true, w: false, t: T2 }, fra: { v: true, w: false, t: T1 } }, prefs: { passport: { v: 'gbr', t: T3 } } };
    const b: SyncDoc = { app: 'country-tracker', v: 1, travel: { jpn: { v: false, w: true, t: T1 }, fra: { v: false, w: false, t: T3 } }, prefs: { passport: { v: 'fra', t: T2 } } };
    const m = mergeDocs(a, b);
    expect(m.travel.jpn).toEqual({ v: true, w: false, t: T2 });
    expect(m.travel.fra).toEqual({ v: false, w: false, t: T3 });
    expect(m.prefs.passport?.v).toBe('gbr');
    expect(canonical(mergeDocs(a, b))).toBe(canonical(mergeDocs(b, a)));
    const tieL: SyncDoc = { ...a, prefs: { passport: { v: 'gbr', t: T1 } } };
    const tieR: SyncDoc = { ...a, prefs: { passport: { v: 'fra', t: T1 } } };
    expect(mergeDocs(tieL, tieR).prefs.passport?.v).toBe('fra');
  });

  it('a setting changed after the last sync is stamped now; unchanged state matches the base exactly', () => {
    const base = mergeDocs(buildLocalDoc(travelOf(rec('jpn', true, false, T1)), prefsWith({ passport: 'gbr' }), null, NOW), null);
    const same = buildLocalDoc(travelOf(rec('jpn', true, false, T1)), prefsWith({ passport: 'gbr' }), base, T3);
    expect(canonical(same)).toBe(canonical(base));
    const changed = buildLocalDoc(travelOf(rec('jpn', true, false, T1)), prefsWith({ passport: 'usa' }), base, T3);
    expect(changed.prefs.passport).toEqual({ v: 'usa', t: T3 });
    const flight = { ...DEFAULT_PREFS.flight, cabin: 'business' as const };
    const display = { ...DEFAULT_PREFS.ui, showLabels: true };
    const d = buildLocalDoc({}, prefsWith({ flight, ui: display }), base, T3);
    expect(d.prefs.flight).toEqual({ v: flight, t: T3 });
    expect(d.prefs.display?.v).toEqual({ motion: 'system', showDisputed: true, showLabels: true });
    // Device-only display settings are not synced.
    expect(d.prefs.display?.v).not.toHaveProperty('snapshotRetentionDays');
  });

  it('the country page colour syncs as its own setting, and an account value wins over a device that never synced it', () => {
    const dark = { ...DEFAULT_PREFS.ui, sheetTheme: 'dark' as const };
    const fromA = buildLocalDoc({}, prefsWith({ ui: dark }), null, NOW);
    expect(fromA.prefs.sheetTheme).toEqual({ v: 'dark', t: '' });
    // Its own field, so versions that only know `display` don't see a changed display.
    expect(fromA.prefs.display?.v).not.toHaveProperty('sheetTheme');
    // A device whose last sync predates the setting: the account's value wins over its default.
    const oldBase: SyncDoc = { ...fromA, prefs: { ...fromA.prefs } };
    delete oldBase.prefs.sheetTheme;
    const deviceB = buildLocalDoc({}, DEFAULT_PREFS, oldBase, T3);
    expect(deviceB.prefs.sheetTheme).toEqual({ v: 'light', t: '' });
    const remote: SyncDoc = { ...fromA, prefs: { ...fromA.prefs, sheetTheme: { v: 'dark', t: T2 } } };
    const merged = mergeDocs(deviceB, remote);
    expect(merged.prefs.sheetTheme?.v).toBe('dark');
    expect(prefChanges(merged, DEFAULT_PREFS)).toEqual({ ui: { ...DEFAULT_PREFS.ui, sheetTheme: 'dark' } });
    // Changed together with a display setting, both land in ui.
    const both: SyncDoc = { ...merged, prefs: { ...merged.prefs, display: { v: { motion: 'reduce', showDisputed: false, showLabels: true }, t: T2 } } };
    expect(prefChanges(both, DEFAULT_PREFS).ui).toMatchObject({ sheetTheme: 'dark', motion: 'reduce', showDisputed: false, showLabels: true });
    // Unknown values from an old backup or a hand-edited copy fall back to light.
    expect(sanitizeUi({ ...DEFAULT_PREFS.ui, sheetTheme: 'sepia' } as unknown as UiPrefs).sheetTheme).toBe('light');
  });

  it('cities on the globe sync as their own setting', () => {
    const caps = { ...DEFAULT_PREFS.ui, cities: 'capitals' as const };
    const fromA = buildLocalDoc({}, prefsWith({ ui: caps }), null, NOW);
    expect(fromA.prefs.cities).toEqual({ v: 'capitals', t: '' });
    expect(fromA.prefs.display?.v).not.toHaveProperty('cities');
    // A device that last synced before the setting existed takes the account's value.
    const oldBase: SyncDoc = { ...fromA, prefs: { ...fromA.prefs } };
    delete oldBase.prefs.cities;
    const deviceB = buildLocalDoc({}, DEFAULT_PREFS, oldBase, T3);
    expect(deviceB.prefs.cities).toEqual({ v: 'off', t: '' });
    const merged = mergeDocs(deviceB, { ...fromA, prefs: { ...fromA.prefs, cities: { v: 'largest', t: T2 } } });
    expect(prefChanges(merged, DEFAULT_PREFS)).toEqual({ ui: { ...DEFAULT_PREFS.ui, cities: 'largest' } });
    // Changing it later on this device stamps it now.
    const later = buildLocalDoc({}, prefsWith({ ui: { ...DEFAULT_PREFS.ui, cities: 'off' } }), merged, NOW);
    expect(later.prefs.cities).toEqual({ v: 'off', t: NOW });
    expect(sanitizeUi({ ...DEFAULT_PREFS.ui, cities: 'villages' } as unknown as UiPrefs).cities).toBe('off');
  });

  it('canonical JSON ignores key order', () => {
    expect(canonical({ b: 1, a: { d: 2, c: 3 } })).toBe(canonical({ a: { c: 3, d: 2 }, b: 1 }));
  });
});

describe('parsing documents from relays', () => {
  const good = {
    app: 'country-tracker', v: 1,
    travel: { jpn: { v: true, w: false, t: T1 }, zzz: { v: true, w: false, t: T1 }, per: { v: 'yes', w: false, t: T1 } },
    prefs: {
      passport: { v: 'gbr', t: T1 },
      homeAirport: { v: { iata: 'LHR', ident: 'EGLL', name: 'Heathrow', city: 'London', country: 'GB', savedAt: T1 }, t: T1 },
      flight: { v: { ...DEFAULT_PREFS.flight, cabin: 'first' }, t: T1 },
      display: { v: { motion: 'reduce', showDisputed: false, showLabels: true }, t: T1 },
      sheetTheme: { v: 'system', t: T1 },
      cities: { v: 'largest', t: T1 },
    },
  };

  it('keeps valid entries and drops unknown countries and malformed values', () => {
    const d = parseDoc(good, known)!;
    expect(Object.keys(d.travel)).toEqual(['jpn']);
    expect(d.prefs.passport?.v).toBe('gbr');
    expect(d.prefs.homeAirport?.v?.iata).toBe('LHR');
    expect(d.prefs.flight?.v.cabin).toBe('first');
    expect(d.prefs.display?.v.motion).toBe('reduce');
    expect(d.prefs.sheetTheme?.v).toBe('system');
    expect(d.prefs.cities?.v).toBe('largest');
  });

  it('keeps provinces and cities (they are tracked by id shape, not the country list)', () => {
    const d = parseDoc({ ...good, travel: { ...good.travel, 'CN-GD': { v: true, w: false, t: T1 }, 'CN-GD-440300': { v: true, w: false, t: T1 }, 'cn-gd': { v: true, w: false, t: T1 } } }, known)!;
    expect(Object.keys(d.travel).sort()).toEqual(['CN-GD', 'CN-GD-440300', 'jpn']);
  });

  it('rejects other apps’ data and bad settings', () => {
    expect(parseDoc({ ...good, app: 'other' }, known)).toBeNull();
    expect(parseDoc({ ...good, v: 2 }, known)).toBeNull();
    expect(parseDoc('nope', known)).toBeNull();
    const bad = parseDoc({ ...good, prefs: { passport: { v: '<b>', t: T1 }, homeAirport: { v: { iata: 'lhr' }, t: T1 }, flight: { v: { cabin: 'yacht' }, t: T1 }, display: { v: { motion: 'wild' }, t: 'x' }, sheetTheme: { v: 'neon', t: T1 }, cities: { v: 'towns', t: T1 } } }, known)!;
    expect(bad.prefs).toEqual({});
  });
});

describe('keys and relays', () => {
  it('accepts nsec, hex and ncryptsec, and explains npub and typos', () => {
    const sk = generateSecretKey();
    const nsec = toNsec(sk);
    const p = parseKeyInput(`  ${nsec}  `);
    expect(p.kind === 'secret' && getPublicKey(p.secretKey)).toBe(getPublicKey(sk));
    const hex = Buffer.from(sk).toString('hex');
    expect(parseKeyInput(hex).kind).toBe('secret');
    expect(parseKeyInput(`nostr:${nsec}`).kind).toBe('secret');
    expect(parseKeyInput('npub1qqqq').kind).toBe('npub');
    expect(parseKeyInput(nsec.slice(0, -3)).kind).toBe('invalid');
    expect(parseKeyInput('hello').kind).toBe('invalid');
    const enc = ncryptsecEncrypt(sk, 'correct horse', 8);
    const q = parseKeyInput(enc);
    expect(q.kind).toBe('ncryptsec');
    expect(getPublicKey(decryptNcryptsec(enc, 'correct horse'))).toBe(getPublicKey(sk));
    expect(() => decryptNcryptsec(enc, 'wrong')).toThrow(/Wrong password/);
  });

  it('allows wss relays anywhere and ws only on this machine', () => {
    expect(normalizeRelay('relay.damus.io')).toBe('wss://relay.damus.io');
    expect(normalizeRelay('wss://Nos.Lol/')).toBe('wss://nos.lol');
    expect(normalizeRelay('ws://127.0.0.1:7777')).toBe('ws://127.0.0.1:7777');
    expect(normalizeRelay('ws://relay.example.com')).toBeNull();
    expect(normalizeRelay('https://relay.example.com')).toBeNull();
    expect(normalizeRelay('wss://user:pw@relay.example.com')).toBeNull();
    expect(normalizeRelay('not a url')).toBeNull();
  });

  it('labels the event with a hash, not the app name or public key', async () => {
    const pk = getPublicKey(generateSecretKey());
    const tag = await syncTag(pk);
    expect(tag).toMatch(/^[0-9a-f]{64}$/);
    expect(tag).toBe(await syncTag(pk));
    expect(tag).not.toBe(await syncTag(getPublicKey(generateSecretKey())));
    expect(tag).not.toContain(pk.slice(0, 16));
  });

  it('a key on the device signs events and encrypts to itself with NIP-44', async () => {
    const sk = generateSecretKey();
    const s = localSigner(sk);
    const ct = await s.encryptToSelf('{"hello":"world"}');
    expect(ct).not.toContain('hello');
    expect(await s.decryptFromSelf(ct)).toBe('{"hello":"world"}');
    // Any NIP-44 implementation holding the key can read it (e.g. an extension or remote signer).
    expect(nip44Decrypt(ct, getConversationKey(sk, s.pubkey))).toBe('{"hello":"world"}');
    const ev = await s.signEvent({ kind: 30078, created_at: 1, tags: [['d', 'x']], content: ct });
    expect(verifyEvent(ev)).toBe(true);
  });
});
