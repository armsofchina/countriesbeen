/**
 * A minimal in-process Nostr relay for end-to-end tests (NIP-01): stores
 * events, keeps only the newest addressable/replaceable copy, relays ephemeral
 * events without storing them, and answers subscriptions. Verifies signatures.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import { verifyEvent, type Event } from 'nostr-tools/pure';
import type { Filter } from 'nostr-tools/filter';
import type { AddressInfo } from 'node:net';

export interface MockRelay {
  url: string;
  events: () => Event[];
  close: () => Promise<void>;
}

const dTag = (e: Event) => e.tags.find((t) => t[0] === 'd')?.[1] ?? '';

function matches(f: Filter, e: Event): boolean {
  if (f.ids && !f.ids.includes(e.id)) return false;
  if (f.authors && !f.authors.includes(e.pubkey)) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.since != null && e.created_at < f.since) return false;
  if (f.until != null && e.created_at > f.until) return false;
  for (const [k, vals] of Object.entries(f)) {
    if (!k.startsWith('#') || !Array.isArray(vals)) continue;
    const name = k.slice(1);
    if (!e.tags.some((t) => t[0] === name && (vals as string[]).includes(t[1]))) return false;
  }
  return true;
}

export async function startMockRelay(): Promise<MockRelay> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((r) => wss.once('listening', () => r()));
  const stored: Event[] = [];
  const subs = new Map<WebSocket, Map<string, Filter[]>>();

  wss.on('connection', (ws) => {
    subs.set(ws, new Map());
    ws.on('close', () => subs.delete(ws));
    ws.on('message', (raw) => {
      let msg: unknown[];
      try { msg = JSON.parse(String(raw)); } catch { return; }
      const [type, ...rest] = msg as [string, ...unknown[]];
      if (type === 'EVENT') {
        const e = rest[0] as Event;
        if (!verifyEvent(e)) { ws.send(JSON.stringify(['OK', e?.id, false, 'invalid: bad signature'])); return; }
        const ephemeral = e.kind >= 20000 && e.kind < 30000;
        const replaceable = e.kind === 0 || e.kind === 3 || (e.kind >= 10000 && e.kind < 20000);
        const addressable = e.kind >= 30000 && e.kind < 40000;
        if (!ephemeral) {
          const same = (x: Event) => x.pubkey === e.pubkey && x.kind === e.kind && (!addressable || dTag(x) === dTag(e));
          const prev = replaceable || addressable ? stored.find(same) : undefined;
          if (prev && prev.created_at > e.created_at) { ws.send(JSON.stringify(['OK', e.id, true, 'duplicate: newer copy kept'])); return; }
          if (prev) stored.splice(stored.indexOf(prev), 1);
          stored.push(e);
        }
        ws.send(JSON.stringify(['OK', e.id, true, '']));
        for (const [client, m] of subs) {
          for (const [id, filters] of m) if (filters.some((f) => matches(f, e))) client.send(JSON.stringify(['EVENT', id, e]));
        }
      } else if (type === 'REQ') {
        const [id, ...filters] = rest as [string, ...Filter[]];
        subs.get(ws)?.set(id, filters);
        for (const f of filters) {
          if (f.limit === 0) continue;
          const hits = stored.filter((e) => matches(f, e)).sort((a, b) => b.created_at - a.created_at);
          for (const e of f.limit ? hits.slice(0, f.limit) : hits) ws.send(JSON.stringify(['EVENT', id, e]));
        }
        ws.send(JSON.stringify(['EOSE', id]));
      } else if (type === 'CLOSE') {
        subs.get(ws)?.delete(rest[0] as string);
      }
    });
  });

  const { port } = wss.address() as AddressInfo;
  return {
    url: `ws://127.0.0.1:${port}`,
    events: () => [...stored],
    close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); wss.close(() => r()); }),
  };
}
