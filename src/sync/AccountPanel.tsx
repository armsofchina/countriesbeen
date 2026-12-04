/** Settings → Sync across devices. Loaded on demand, so the Nostr code isn't in the main bundle. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderSVG } from 'uqr';
import { copyText } from '../lib/share';
import { showToast } from '../state/toast';
import { DEFAULT_RELAYS, getRelays, useSyncStatus, type SyncStatus } from './status';
import {
  currentSecretKeyHex, setRelays, signInWithBunker, signInWithExtension, signInWithSecretKey, signOut, startNostrConnect, syncNow,
  type SignInResult,
} from './engine';
import { decryptNcryptsec, hexToBytes, newSecretKey, normalizeRelay, parseKeyInput, shortNpub, toNpub, toNsec } from './keys';
import { windowNostr } from './signers';

const METHOD_TEXT = { local: 'a key on this device', nip07: 'a browser extension', nip46: 'a remote signer' } as const;

function signedInToast(r: SignInResult) {
  showToast(r.synced ? `Signed in · ${r.visited} visited, ${r.want} want to visit` : 'Signed in · your map will sync when a relay is reachable');
}

function ago(iso: string | null): string {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

async function copy(text: string, what: string) {
  showToast((await copyText(text)) ? `${what} copied` : 'Clipboard unavailable — select the text and copy it');
}

export default function AccountPanel() {
  const st = useSyncStatus();
  return (
    <div className="sync-panel">
      {st.phase === 'loading' ? <p className="small muted">Loading…</p> : st.pubkey ? <SignedIn st={st} /> : <SignedOut />}
      <RelayEditor />
      <p className="small muted sync-privacy">
        Encrypted on this device (NIP-44) before it’s sent. Relays can see your public key, your IP address, when you sync and
        the size of the encrypted data, but not your countries, passport, airport or settings. Flight searches and saved fares stay on each device.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function SyncLine({ st }: { st: SyncStatus }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const text = st.phase === 'syncing' ? 'Syncing…'
    : st.phase === 'synced' ? `Synced · ${ago(st.lastSyncedAt)}`
    : st.phase === 'offline' ? st.message ?? 'Offline'
    : st.phase === 'error' ? st.message ?? 'Sync failed'
    : '';
  return <p className={`sync-line p-${st.phase}`} role="status"><span className="sync-dot" aria-hidden="true" />{text}</p>;
}

function KeyBox({ nsec }: { nsec: string }) {
  return (
    <div className="key-box">
      <code aria-label="Secret key">{nsec}</code>
      <button type="button" className="secondary small" onClick={() => void copy(nsec, 'Secret key')}>Copy</button>
    </div>
  );
}

function SignedIn({ st }: { st: SyncStatus }) {
  const [showKey, setShowKey] = useState(false);
  const [confirmOut, setConfirmOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const skHex = currentSecretKeyHex();
  const npub = toNpub(st.pubkey!);

  const out = async (clearDevice: boolean) => {
    setBusy(true);
    await signOut({ clearDevice });
    showToast(clearDevice ? 'Signed out · this device was cleared' : 'Signed out · your map stays on this device');
  };

  return (
    <>
      <SyncLine st={st} />
      <dl className="sync-facts">
        <div><dt>Account</dt><dd><span className="mono" title={npub}>{shortNpub(st.pubkey!)}</span> <button type="button" className="link" onClick={() => void copy(npub, 'Public key')}>Copy npub</button></dd></div>
        <div><dt>Signed in with</dt><dd>{METHOD_TEXT[st.method ?? 'local']}</dd></div>
      </dl>
      <div className="row">
        <button type="button" className="secondary" disabled={st.phase === 'syncing'} onClick={() => void syncNow()}>Sync now</button>
        {skHex && <button type="button" className="secondary" aria-expanded={showKey} onClick={() => setShowKey((v) => !v)}>{showKey ? 'Hide secret key' : 'Show secret key'}</button>}
        <button type="button" className="secondary" onClick={() => setConfirmOut(true)}>Sign out</button>
      </div>
      {showKey && skHex && (
        <div className="sync-sub">
          <p className="small">Use this to sign in on another device. Anyone who has it can read and change your map. Keep it private.</p>
          <KeyBox nsec={toNsec(hexToBytes(skHex))} />
        </div>
      )}
      {confirmOut && (
        <div className="sync-sub" role="group" aria-label="Sign out">
          <p className="small">Sign out on this device? Your encrypted copy stays on the relays, so you can sign in again with your key.</p>
          <div className="row">
            <button type="button" className="secondary" disabled={busy} onClick={() => void out(false)}>Sign out, keep my map here</button>
            <button type="button" className="secondary danger" disabled={busy} onClick={() => void out(true)}>Sign out and clear this device</button>
            <button type="button" className="link" onClick={() => setConfirmOut(false)}>Cancel</button>
          </div>
        </div>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */

type Mode = null | 'create' | 'key' | 'remote';

function SignedOut() {
  const [mode, setMode] = useState<Mode>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<SignInResult>) => {
    setBusy(true);
    setError(null);
    try { signedInToast(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  const pick = (m: Mode) => { setError(null); setMode(m); };

  return (
    <>
      <p className="small">Keep your visited and want-to-visit countries, passport, home airport, flight preferences and display settings the same on all your devices. Sign in with a Nostr key: no email, no password, no account server.</p>
      <div className="sync-actions">
        <button type="button" className="primary" aria-expanded={mode === 'create'} onClick={() => pick('create')}>Create a sync key</button>
        <p className="small muted">Already have a Nostr key?</p>
        <button type="button" className="secondary" aria-expanded={mode === 'key'} onClick={() => pick('key')}>Paste your key</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => {
          pick(null);
          if (!windowNostr()) { setError('No Nostr extension found in this browser. Install one such as Alby or nos2x, or use another way to sign in.'); return; }
          void run(signInWithExtension);
        }}>Use a browser extension</button>
        <button type="button" className="secondary" aria-expanded={mode === 'remote'} onClick={() => pick('remote')}>Use a remote signer (Amber, bunker)</button>
      </div>
      {mode === 'create' && <CreateKey busy={busy} onStart={(sk) => void run(() => signInWithSecretKey(sk))} onCancel={() => pick(null)} />}
      {mode === 'key' && <EnterKey busy={busy} onKey={(sk) => void run(() => signInWithSecretKey(sk))} onError={setError} />}
      {mode === 'remote' && <RemoteSigner busy={busy} run={run} onError={setError} />}
      {error && <p className="err-text small" role="alert">{error}</p>}
    </>
  );
}

function CreateKey({ busy, onStart, onCancel }: { busy: boolean; onStart: (sk: Uint8Array) => void; onCancel: () => void }) {
  const sk = useMemo(() => newSecretKey(), []);
  const [saved, setSaved] = useState(false);
  return (
    <div className="sync-sub">
      <p className="small"><b>This is your secret key.</b> It’s the only way to sign in on another device, and there’s no reset if you lose it. Save it in a password manager.</p>
      <KeyBox nsec={toNsec(sk)} />
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I’ve saved my secret key somewhere safe</label>
      <div className="row">
        <button type="button" className="primary" disabled={!saved || busy} onClick={() => onStart(sk)}>{busy ? 'Starting…' : 'Start syncing'}</button>
        <button type="button" className="link" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

function EnterKey({ busy, onKey, onError }: { busy: boolean; onKey: (sk: Uint8Array) => void; onError: (m: string | null) => void }) {
  const [value, setValue] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const parsed = parseKeyInput(value);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    onError(null);
    if (parsed.kind === 'secret') onKey(parsed.secretKey);
    else if (parsed.kind === 'ncryptsec') {
      try { onKey(decryptNcryptsec(parsed.ncryptsec, password)); } catch (err) { onError((err as Error).message); }
    } else if (parsed.kind === 'npub') onError('That’s a public key (npub). Signing in needs the secret key, which starts with nsec1.');
    else onError(parsed.reason);
  };
  return (
    <form className="sync-sub" onSubmit={submit}>
      <label>Secret key
        <span className="key-input">
          <input type={show ? 'text' : 'password'} value={value} onChange={(e) => setValue(e.target.value)} placeholder="nsec1…" autoComplete="off" autoCapitalize="off" spellCheck={false} />
          <button type="button" className="link" onClick={() => setShow((v) => !v)}>{show ? 'Hide' : 'Show'}</button>
        </span>
      </label>
      {parsed.kind === 'ncryptsec' && (
        <label>Password for this ncryptsec<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
      )}
      <p className="small muted">Your countries on this device are merged with the account’s: nothing is lost.</p>
      <button type="submit" className="primary" disabled={busy || !value.trim()}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}

function RemoteSigner({ busy, run, onError }: { busy: boolean; run: (fn: () => Promise<SignInResult>) => Promise<void>; onError: (m: string | null) => void }) {
  const [bunker, setBunker] = useState('');
  const [pairing, setPairing] = useState<{ uri: string; cancel: () => void } | null>(null);
  const cancelled = useRef(false);
  useEffect(() => () => { pairing?.cancel(); }, [pairing]);

  const pair = async () => {
    onError(null);
    cancelled.current = false;
    const flow = await startNostrConnect();
    setPairing({ uri: flow.uri, cancel: flow.cancel });
    try {
      signedInToast(await flow.done);
    } catch (e) {
      if (!cancelled.current) onError(`Pairing didn’t finish: ${(e as Error).message}`);
    } finally {
      setPairing(null);
    }
  };

  return (
    <div className="sync-sub">
      <form onSubmit={(e) => { e.preventDefault(); void run(() => signInWithBunker(bunker)); }}>
        <label>Bunker link<input type="text" value={bunker} onChange={(e) => setBunker(e.target.value)} placeholder="bunker://…" autoComplete="off" autoCapitalize="off" spellCheck={false} /></label>
        <button type="submit" className="secondary" disabled={busy || !bunker.trim()}>{busy ? 'Connecting…' : 'Connect'}</button>
      </form>
      <p className="small muted sync-or">or pair a signer app such as Amber</p>
      {!pairing ? (
        <button type="button" className="secondary" onClick={() => void pair()}>Pair a signer app</button>
      ) : (
        <div className="pairing">
          <div className="qr" role="img" aria-label="QR code to pair a signer app" dangerouslySetInnerHTML={{ __html: renderSVG(pairing.uri, { ecc: 'L', border: 2, blackColor: '#0B1118', whiteColor: '#FFFFFF' }) }} />
          <p className="small">Scan with your signer app, or on this phone tap <b>Open signer app</b>. Waiting for approval…</p>
          <div className="row">
            <a className="button primary" href={pairing.uri}>Open signer app</a>
            <button type="button" className="secondary" onClick={() => void copy(pairing.uri, 'Pairing link')}>Copy link</button>
            <button type="button" className="link" onClick={() => { cancelled.current = true; pairing.cancel(); }}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

function RelayEditor() {
  const [list, setList] = useState<string[] | null>(null);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void getRelays().then(setList); }, []);
  if (!list) return null;

  const save = async (next: string[]) => {
    setList(next);
    await setRelays(next);
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const url = normalizeRelay(draft);
    if (!url) { setErr('Enter a relay address starting with wss://'); return; }
    if (list.includes(url)) { setErr('That relay is already in the list.'); return; }
    setErr(null);
    setDraft('');
    void save([...list, url]);
  };
  const isDefault = list.length === DEFAULT_RELAYS.length && list.every((r, i) => r === DEFAULT_RELAYS[i]);

  return (
    <details className="relays">
      <summary>Relays ({list.length})</summary>
      <p className="small muted">Your encrypted copy is kept on every relay in this list. Use the same list on all your devices.</p>
      <ul className="relay-list">
        {list.map((r) => (
          <li key={r}>
            <span className="mono">{r}</span>
            <button type="button" className="link" disabled={list.length === 1} aria-label={`Remove ${r}`} onClick={() => void save(list.filter((x) => x !== r))}>Remove</button>
          </li>
        ))}
      </ul>
      <form className="relay-add" onSubmit={add}>
        <label className="sr-only" htmlFor="relay-add">Add a relay</label>
        <input id="relay-add" type="text" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="wss://relay.example.com" autoComplete="off" autoCapitalize="off" spellCheck={false} />
        <button type="submit" className="secondary">Add</button>
      </form>
      {err && <p className="err-text small" role="alert">{err}</p>}
      {!isDefault && <button type="button" className="link" onClick={() => void save(DEFAULT_RELAYS)}>Use the default relays</button>}
    </details>
  );
}
