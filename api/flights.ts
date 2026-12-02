/**
 * Vercel serverless function: /api/flights
 *   GET  -> { configured, provider } (no secrets)
 *   POST -> live Google Flights search via the configured provider adapter
 * Credentials come only from server-side environment variables.
 */
import { flightStatus, handleFlightRequest } from '../server/flights/handler.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
};

function todayUtcMinusOne(): string {
  // Accept the user's "today" in any timezone: allow dates from yesterday (UTC).
  return new Date(Date.now() - 86400000).toISOString().slice(0, 10);
}

export async function GET(): Promise<Response> {
  const r = flightStatus(process.env);
  return new Response(JSON.stringify(r.body), { status: r.status, headers: JSON_HEADERS });
}

export async function POST(request: Request): Promise<Response> {
  const len = Number(request.headers.get('content-length') ?? 0);
  if (len > 20000) {
    return new Response(JSON.stringify({ ok: false, error: { code: 'INVALID_REQUEST', message: 'Request too large.' } }), { status: 413, headers: JSON_HEADERS });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: { code: 'INVALID_REQUEST', message: 'Invalid JSON body.' } }), { status: 400, headers: JSON_HEADERS });
  }
  const r = await handleFlightRequest(body, process.env, fetch, todayUtcMinusOne());
  return new Response(JSON.stringify(r.body), { status: r.status, headers: JSON_HEADERS });
}
