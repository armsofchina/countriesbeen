/**
 * Replaceable provider adapters for Google Flights results.
 * Parameter names and values follow each provider's documentation:
 *  - SearchApi: https://www.searchapi.io/docs/google-flights-api
 *  - SerpApi:   https://serpapi.com/google-flights-api
 */
import type { DestinationGroup, FlightSearchRequest } from '../../src/shared/flights.js';

export interface ProviderAdapter {
  id: 'searchapi' | 'serpapi';
  label: string;
  envKey: string;
  endpoint: string;
  /** Builds the provider query (without credentials). */
  params(req: FlightSearchRequest, group: DestinationGroup, gl: string, hl: string): URLSearchParams;
  /** Attaches credentials to the request. */
  authorize(url: URL, apiKey: string): Record<string, string>;
}

const SEARCHAPI_CABIN = { economy: 'economy', premium_economy: 'premium_economy', business: 'business', first: 'first_class' } as const;
const SEARCHAPI_STOPS = { any: 'any', '0': 'nonstop', '1': 'one_stop_or_fewer', '2': 'two_stops_or_fewer' } as const;
const SERPAPI_CABIN = { economy: '1', premium_economy: '2', business: '3', first: '4' } as const;
const SERPAPI_STOPS = { any: '0', '0': '1', '1': '2', '2': '3' } as const;
/** Alliance codes accepted by both providers' airline filters. */
export const ALLIANCE_CODES = { star_alliance: 'STAR_ALLIANCE', oneworld: 'ONEWORLD', skyteam: 'SKYTEAM' } as const;

export const searchApi: ProviderAdapter = {
  id: 'searchapi',
  label: 'Google Flights results via SearchApi',
  envKey: 'SEARCHAPI_API_KEY',
  endpoint: 'https://www.searchapi.io/api/v1/search',
  params(req, group, gl, hl) {
    const p = new URLSearchParams({
      engine: 'google_flights',
      departure_id: req.origin,
      arrival_id: group.airports.join(','),
      flight_type: req.tripType,
      outbound_date: req.departDate,
      travel_class: SEARCHAPI_CABIN[req.cabin],
      adults: String(req.adults),
      currency: req.currency,
      gl,
      hl,
      stops: SEARCHAPI_STOPS[req.maxStops],
      // Documented cheapest-results mode plus price sorting.
      show_cheapest_flights: 'true',
      sort_by: 'price',
    });
    if (req.children) p.set('children', String(req.children));
    if (req.tripType === 'round_trip' && req.returnDate) p.set('return_date', req.returnDate);
    if (req.alliance !== 'any') p.set('included_airlines', ALLIANCE_CODES[req.alliance]);
    if (req.maxDurationMinutes) p.set('max_flight_duration', String(req.maxDurationMinutes));
    if (req.layoverMinMinutes) p.set('layover_duration_min', String(req.layoverMinMinutes));
    if (req.layoverMaxMinutes) p.set('layover_duration_max', String(req.layoverMaxMinutes));
    if (req.action === 'return' && req.token) p.set('departure_token', req.token);
    if (req.action === 'booking' && req.token) p.set('booking_token', req.token);
    return p;
  },
  authorize(_url, apiKey) {
    // Header auth keeps the key out of URLs and provider-side request logs of query strings.
    return { Authorization: `Bearer ${apiKey}` };
  },
};

export const serpApi: ProviderAdapter = {
  id: 'serpapi',
  label: 'Google Flights results via SerpApi',
  envKey: 'SERPAPI_API_KEY',
  endpoint: 'https://serpapi.com/search.json',
  params(req, group, gl, hl) {
    const p = new URLSearchParams({
      engine: 'google_flights',
      departure_id: req.origin,
      arrival_id: group.airports.join(','),
      type: req.tripType === 'round_trip' ? '1' : '2',
      outbound_date: req.departDate,
      travel_class: SERPAPI_CABIN[req.cabin],
      adults: String(req.adults),
      currency: req.currency,
      gl,
      hl,
      stops: SERPAPI_STOPS[req.maxStops],
      sort_by: '2',
    });
    if (req.children) p.set('children', String(req.children));
    if (req.tripType === 'round_trip' && req.returnDate) p.set('return_date', req.returnDate);
    if (req.alliance !== 'any') p.set('include_airlines', ALLIANCE_CODES[req.alliance]);
    if (req.maxDurationMinutes) p.set('max_duration', String(req.maxDurationMinutes));
    if (req.layoverMinMinutes || req.layoverMaxMinutes) {
      p.set('layover_duration', `${req.layoverMinMinutes ?? 0},${req.layoverMaxMinutes ?? 1800}`);
    }
    if (req.action === 'return' && req.token) p.set('departure_token', req.token);
    if (req.action === 'booking' && req.token) p.set('booking_token', req.token);
    return p;
  },
  authorize(url, apiKey) {
    // SerpApi documents the key as the api_key query parameter (server-side only).
    url.searchParams.set('api_key', apiKey);
    return {};
  },
};

export const PROVIDERS = { searchapi: searchApi, serpapi: serpApi } as const;

export function selectProvider(env: Record<string, string | undefined>): { adapter: ProviderAdapter; apiKey: string | null } {
  const id = (env.FLIGHT_PROVIDER ?? 'searchapi').toLowerCase();
  const adapter = id === 'serpapi' ? serpApi : searchApi;
  const apiKey = env[adapter.envKey]?.trim() || null;
  return { adapter, apiKey };
}
