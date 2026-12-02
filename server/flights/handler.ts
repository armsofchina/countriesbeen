/**
 * Core /api/flights logic, independent of the hosting runtime so it can be tested.
 * - Validates requests and enforces batch/concurrency limits
 * - Calls the configured provider adapter once per destination city group
 * - Normalises results; never fabricates fares
 * - Short-lived in-memory cache keyed by every search parameter
 */
import {
  LIMITS, cacheKey, validateFlightRequest, type DestinationGroup, type FlightErrorCode,
  type FlightErrorResponse, type FlightSearchRequest, type FlightSearchResponse, type GroupResult,
} from '../../src/shared/flights.js';
import { normalizeGoogleFlights } from '../../src/shared/normalize.js';
import { selectProvider, type ProviderAdapter } from './providers.js';

export type Env = Record<string, string | undefined>;
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface CacheEntry { expires: number; value: { result: GroupResult; retrievedAt: string } }
const cache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 200;

export function clearFlightCache(): void {
  cache.clear();
}

class ProviderError extends Error {
  constructor(public code: FlightErrorCode, message: string) {
    super(message);
  }
}

function intEnv(env: Env, key: string, def: number, min: number, max: number): number {
  const n = Number(env[key]);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
}

/** Coerces untrusted JSON into a request shape (validation happens afterwards). */
export function coerceRequest(body: unknown): Partial<FlightSearchRequest> {
  const b = (body ?? {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === 'string' ? v.trim() : undefined);
  const n = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));
  const groups = Array.isArray(b.destinations) ? b.destinations : [];
  return {
    action: (s(b.action) ?? 'search') as FlightSearchRequest['action'],
    origin: s(b.origin)?.toUpperCase(),
    destinations: groups.slice(0, LIMITS.maxGroups + 1).map((g) => {
      const o = (g ?? {}) as Record<string, unknown>;
      return {
        key: String(o.key ?? '').slice(0, 40),
        label: String(o.label ?? o.key ?? '').slice(0, 80),
        airports: (Array.isArray(o.airports) ? o.airports : []).map((a) => String(a).toUpperCase().trim()).slice(0, LIMITS.maxAirportsPerGroup + 1),
      };
    }),
    tripType: s(b.tripType) as FlightSearchRequest['tripType'],
    departDate: s(b.departDate),
    returnDate: s(b.returnDate),
    adults: n(b.adults) ?? 1,
    children: n(b.children) ?? 0,
    cabin: (s(b.cabin) ?? 'economy') as FlightSearchRequest['cabin'],
    currency: (s(b.currency) ?? 'USD').toUpperCase(),
    alliance: (s(b.alliance) ?? 'any') as FlightSearchRequest['alliance'],
    maxStops: (s(b.maxStops) ?? 'any') as FlightSearchRequest['maxStops'],
    maxDurationMinutes: n(b.maxDurationMinutes),
    layoverMinMinutes: n(b.layoverMinMinutes),
    layoverMaxMinutes: n(b.layoverMaxMinutes),
    token: s(b.token)?.slice(0, 4000),
  };
}

async function callProvider(
  adapter: ProviderAdapter, apiKey: string, req: FlightSearchRequest, group: DestinationGroup,
  env: Env, fetchImpl: FetchLike,
): Promise<{ raw: Record<string, unknown> }> {
  const url = new URL(adapter.endpoint);
  const params = adapter.params(req, group, env.FLIGHT_GL ?? 'us', env.FLIGHT_HL ?? 'en');
  params.forEach((v, k) => url.searchParams.set(k, v));
  const headers = { Accept: 'application/json', ...adapter.authorize(url, apiKey) };
  const timeoutMs = intEnv(env, 'FLIGHT_TIMEOUT_MS', 25000, 3000, 55000);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res: Response;
  try {
    res = await fetchImpl(url.toString(), { headers, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(timer);
    if ((e as Error).name === 'AbortError') throw new ProviderError('TIMEOUT', `The flight provider did not respond within ${Math.round(timeoutMs / 1000)} s.`);
    throw new ProviderError('PROVIDER_ERROR', 'Could not reach the flight provider.');
  }
  clearTimeout(timer);
  let raw: Record<string, unknown> = {};
  try {
    raw = (await res.json()) as Record<string, unknown>;
  } catch {
    raw = {};
  }
  const providerMessage = typeof raw.error === 'string' ? raw.error : '';
  if (res.status === 401 || res.status === 403) throw new ProviderError('CREDENTIALS_INVALID', 'The flight provider rejected the server credentials.');
  if (res.status === 429 || /run out of searches|quota|rate limit|too many requests|plan limit/i.test(providerMessage)) {
    throw new ProviderError('QUOTA', 'The flight provider quota or rate limit has been reached. Try again later.');
  }
  if (/no results|hasn.t returned any results|no flights/i.test(providerMessage)) throw new ProviderError('NO_RESULTS', 'No flights found for this search.');
  if (!res.ok || providerMessage) throw new ProviderError('PROVIDER_ERROR', providerMessage ? `Provider error: ${providerMessage.slice(0, 200)}` : `Provider returned HTTP ${res.status}.`);
  return { raw };
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }));
  return out;
}

export interface HandlerResult {
  status: number;
  body: FlightSearchResponse | FlightErrorResponse | Record<string, unknown>;
}

/** GET: reports whether live search is configured (never exposes secrets). */
export function flightStatus(env: Env): HandlerResult {
  const { adapter, apiKey } = selectProvider(env);
  return { status: 200, body: { ok: true, configured: !!apiKey, provider: adapter.id, providerLabel: adapter.label } };
}

export async function handleFlightRequest(body: unknown, env: Env, fetchImpl: FetchLike, todayIso: string): Promise<HandlerResult> {
  const req = coerceRequest(body);
  const maxBatch = intEnv(env, 'FLIGHT_MAX_BATCH', 6, 1, LIMITS.maxGroups);
  const issues = validateFlightRequest(req, todayIso);
  if ((req.destinations?.length ?? 0) > maxBatch) issues.push({ field: 'destinations', message: `At most ${maxBatch} destination cities per request.` });
  if ((req.action === 'return' || req.action === 'booking') && (req.destinations?.length ?? 0) !== 1) {
    issues.push({ field: 'destinations', message: 'Return and booking requests take exactly one destination group.' });
  }
  if (issues.length) {
    return { status: 400, body: { ok: false, error: { code: 'INVALID_REQUEST', message: issues.map((i) => i.message).join(' ') } } };
  }
  const request = req as FlightSearchRequest;
  const { adapter, apiKey } = selectProvider(env);
  if (!apiKey) {
    return {
      status: 503,
      body: { ok: false, error: { code: 'CREDENTIALS_MISSING', message: 'Live flight search is not configured on this deployment.' } },
    };
  }

  const concurrency = intEnv(env, 'FLIGHT_CONCURRENCY', 3, 1, 4);
  const ttl = intEnv(env, 'FLIGHT_CACHE_SECONDS', 300, 0, 3600) * 1000;
  const now = Date.now();
  let anyFresh = false;
  let earliest: string | null = null;

  const groups = await mapLimit(request.destinations, concurrency, async (group): Promise<GroupResult> => {
    const key = cacheKey(adapter.id, request, group);
    const hit = ttl ? cache.get(key) : undefined;
    if (hit && hit.expires > now) {
      if (!earliest || hit.value.retrievedAt < earliest) earliest = hit.value.retrievedAt;
      return hit.value.result;
    }
    try {
      const { raw } = await callProvider(adapter, apiKey, request, group, env, fetchImpl);
      const norm = normalizeGoogleFlights(raw, {
        currency: request.currency,
        tripType: request.tripType,
        stage: request.action,
      });
      const prices = norm.itineraries.map((i) => i.price).filter((p): p is number => p != null);
      const result: GroupResult = {
        key: group.key,
        label: group.label,
        airports: group.airports,
        status: norm.itineraries.length || norm.bookingOptions?.length ? 'ok' : 'empty',
        itineraries: norm.itineraries,
        bookingOptions: norm.bookingOptions,
        googleFlightsUrl: norm.googleFlightsUrl,
        cheapest: prices.length ? Math.min(...prices) : null,
      };
      anyFresh = true;
      const retrievedAt = new Date().toISOString();
      if (ttl && result.status !== 'empty') {
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(key, { expires: Date.now() + ttl, value: { result, retrievedAt } });
      }
      return result;
    } catch (e) {
      const err = e instanceof ProviderError ? e : new ProviderError('PROVIDER_ERROR', 'Unexpected provider error.');
      return {
        key: group.key,
        label: group.label,
        airports: group.airports,
        status: err.code === 'NO_RESULTS' ? 'empty' : 'error',
        error: { code: err.code, message: err.message },
        itineraries: [],
        cheapest: null,
      };
    }
  });

  const failed = groups.filter((g) => g.status === 'error');
  if (failed.length === groups.length) {
    const code = failed[0].error!.code;
    const status = code === 'QUOTA' ? 429 : code === 'TIMEOUT' ? 504 : code === 'CREDENTIALS_INVALID' ? 502 : 502;
    return { status, body: { ok: false, error: failed[0].error! } };
  }
  const notes: string[] = [];
  if (request.alliance !== 'any') {
    notes.push('Alliance filter applied by Google Flights. Itineraries can include codeshare or partner flights; check the operating carrier of each segment.');
  }
  const pax = request.adults + request.children;
  notes.push(pax === 1
    ? 'Prices are for 1 traveller, as returned by Google Flights.'
    : `Prices are as returned by Google Flights for ${pax} travellers (normally the total for all travellers). Confirm on the booking page.`);
  const response: FlightSearchResponse = {
    ok: true,
    provider: adapter.id,
    providerLabel: adapter.label,
    retrievedAt: anyFresh || !earliest ? new Date().toISOString() : earliest,
    cached: !anyFresh,
    request,
    groups,
    partial: failed.length > 0,
    notes,
  };
  return { status: 200, body: response };
}
