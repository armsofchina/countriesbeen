/**
 * A minimal NIP-46 remote signer for end-to-end tests. It holds the user's key
 * and answers connect, get_public_key, sign_event, nip44_encrypt/decrypt, ping
 * and switch_relays over the mock relay. It can also answer a nostrconnect://
 * pairing the way a signer app does after scanning the QR code.
 */
import { SimplePool } from 'nostr-tools/pool';
import { finalizeEvent, getPublicKey, type Event, type EventTemplate } from 'nostr-tools/pure';
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';

export interface MockBunker {
  pubkey: string;
  bunkerUrl: string;
  pair: (nostrconnectUri: string) => Promise<void>;
  requests: string[];
  close: () => void;
}

export function startMockBunker(userSecretKey: Uint8Array, relay: string): MockBunker {
  const pool = new SimplePool();
  const pubkey = getPublicKey(userSecretKey);
  const requests: string[] = [];

  const reply = (to: string, payload: Record<string, unknown>) => {
    const ev = finalizeEvent({
      kind: 24133, created_at: Math.floor(Date.now() / 1000), tags: [['p', to]],
      content: encrypt(JSON.stringify(payload), getConversationKey(userSecretKey, to)),
    }, userSecretKey);
    return Promise.any(pool.publish([relay], ev));
  };

  const sub = pool.subscribe([relay], { kinds: [24133], '#p': [pubkey], since: Math.floor(Date.now() / 1000) - 5 }, {
    onevent: async (e: Event) => {
      let req: { id: string; method: string; params: string[] };
      try { req = JSON.parse(decrypt(e.content, getConversationKey(userSecretKey, e.pubkey))); } catch { return; }
      requests.push(req.method);
      let result: string;
      switch (req.method) {
        case 'connect': result = 'ack'; break;
        case 'ping': result = 'pong'; break;
        case 'get_public_key': result = pubkey; break;
        case 'switch_relays': result = 'null'; break;
        case 'sign_event': result = JSON.stringify(finalizeEvent(JSON.parse(req.params[0]) as EventTemplate, userSecretKey)); break;
        case 'nip44_encrypt': result = encrypt(req.params[1], getConversationKey(userSecretKey, req.params[0])); break;
        case 'nip44_decrypt': result = decrypt(req.params[1], getConversationKey(userSecretKey, req.params[0])); break;
        default: await reply(e.pubkey, { id: req.id, error: `unsupported: ${req.method}` }); return;
      }
      await reply(e.pubkey, { id: req.id, result });
    },
  });

  return {
    pubkey,
    bunkerUrl: `bunker://${pubkey}?relay=${encodeURIComponent(relay)}&secret=test-secret`,
    requests,
    pair: async (uri: string) => {
      const u = new URL(uri);
      const client = u.hostname || u.pathname.replace(/^\/\//, '');
      await reply(client, { id: 'pair', result: u.searchParams.get('secret') });
    },
    close: () => { sub.close(); pool.close([relay]); },
  };
}
