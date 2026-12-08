import { beforeEach, describe, expect, it, vi } from 'vitest';
import oneway from '../fixtures/searchapi-oneway.json';
import roundtrip from '../fixtures/serpapi-roundtrip.json';
import { searchApi, serpApi, selectProvider } from '../../server/flights/providers';
import { clearFlightCache, handleFlightRequest } from '../../server/flights/handler';
import {
  cacheKey, filtersToFinishOnGoogle, googleFlightsSearchUrl, googleFlightsTfs, validateFlightRequest, type FlightSearchRequest,
} from '../../src/shared/flights';
import { fillMissingDurations, normalizeGoogleFlights, sortItineraries } from '../../src/shared/normalize';
import { minutesBetween, zonedTimeToUtc } from '../../src/shared/time';

const base: FlightSearchRequest = {
  action: 'search', origin: 'JFK', destinations: [{ key: 'madrid', label: 'Madrid', airports: ['MAD'] }],
  tripType: 'one_way', departDate: '2027-03-09', adults: 1, children: 0, cabin: 'economy', currency: 'USD',
  alliance: 'any', maxStops: 'any',
};
const TODAY = '2027-01-01';

describe('request validation', () => {
  it('requires origin, destination and valid dates', () => {
    expect(validateFlightRequest({ ...base, origin: '' }, TODAY).map((i) => i.field)).toContain('origin');
    expect(validateFlightRequest({ ...base, destinations: [] }, TODAY).map((i) => i.field)).toContain('destinations');
    expect(validateFlightRequest({ ...base, departDate: '2026-12-31' }, TODAY).map((i) => i.field)).toContain('departDate');
    expect(validateFlightRequest({ ...base, departDate: '2027-02-30' }, TODAY).map((i) => i.field)).toContain('departDate');
  });
  it('validates return dates and passenger counts', () => {
    const rt = { ...base, tripType: 'round_trip' as const, returnDate: '2027-03-01' };
    expect(validateFlightRequest(rt, TODAY).map((i) => i.field)).toContain('returnDate');
    expect(validateFlightRequest({ ...base, adults: 0 }, TODAY).map((i) => i.field)).toContain('adults');
    expect(validateFlightRequest({ ...base, adults: 6, children: 4 }, TODAY).map((i) => i.field)).toContain('adults');
    expect(validateFlightRequest({ ...base, layoverMinMinutes: 300, layoverMaxMinutes: 60 }, TODAY).map((i) => i.field)).toContain('layoverMaxMinutes');
    expect(validateFlightRequest(base, TODAY)).toEqual([]);
  });
});

describe('provider adapters', () => {
  it('SearchApi: cheapest mode, price sort, cabin/stops mapping and alliance filter', () => {
    const p = searchApi.params({ ...base, cabin: 'first', maxStops: '1', alliance: 'star_alliance' }, base.destinations[0], 'us', 'en');
    expect(p.get('engine')).toBe('google_flights');
    expect(p.get('show_cheapest_flights')).toBe('true');
    expect(p.get('sort_by')).toBe('price');
    expect(p.get('travel_class')).toBe('first_class');
    expect(p.get('stops')).toBe('one_stop_or_fewer');
    expect(p.get('included_airlines')).toBe('STAR_ALLIANCE');
    expect(p.get('flight_type')).toBe('one_way');
    expect(p.has('return_date')).toBe(false);
  });

  it('alliance selection changes the actual provider request', () => {
    const any = searchApi.params(base, base.destinations[0], 'us', 'en');
    const ow = searchApi.params({ ...base, alliance: 'oneworld' }, base.destinations[0], 'us', 'en');
    const st = serpApi.params({ ...base, alliance: 'skyteam' }, base.destinations[0], 'us', 'en');
    expect(any.has('included_airlines')).toBe(false);
    expect(ow.get('included_airlines')).toBe('ONEWORLD');
    expect(st.get('include_airlines')).toBe('SKYTEAM');
    expect(cacheKey('searchapi', base, base.destinations[0])).not.toBe(cacheKey('searchapi', { ...base, alliance: 'oneworld' }, base.destinations[0]));
  });

  it('SerpApi: numeric enums, layover range and round-trip dates', () => {
    const p = serpApi.params({ ...base, tripType: 'round_trip', returnDate: '2027-03-20', maxStops: '0', cabin: 'business', layoverMinMinutes: 60, maxDurationMinutes: 900 }, { key: 'm', label: 'M', airports: ['MAD', 'TOJ'] }, 'us', 'en');
    expect(p.get('type')).toBe('1');
    expect(p.get('stops')).toBe('1');
    expect(p.get('travel_class')).toBe('3');
    expect(p.get('sort_by')).toBe('2');
    expect(p.get('layover_duration')).toBe('60,1800');
    expect(p.get('max_duration')).toBe('900');
    expect(p.get('arrival_id')).toBe('MAD,TOJ');
    expect(p.get('return_date')).toBe('2027-03-20');
  });

  it('keeps keys server-side: header auth for SearchApi, never in the response', () => {
    const url = new URL(searchApi.endpoint);
    expect(searchApi.authorize(url, 'secret')).toEqual({ Authorization: 'Bearer secret' });
    expect(url.search).toBe('');
    expect(selectProvider({}).apiKey).toBeNull();
    expect(selectProvider({ FLIGHT_PROVIDER: 'serpapi', SERPAPI_API_KEY: 'k' }).adapter.id).toBe('serpapi');
  });
});

describe('/api/flights handler', () => {
  beforeEach(() => clearFlightCache());

  it('reports missing credentials without calling any provider', async () => {
    const fetchSpy = vi.fn();
    const r = await handleFlightRequest(base, {}, fetchSpy, TODAY);
    expect(r.status).toBe(503);
    expect(r.body).toMatchObject({ ok: false, error: { code: 'CREDENTIALS_MISSING' } });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects invalid requests before contacting the provider', async () => {
    const fetchSpy = vi.fn();
    const r = await handleFlightRequest({ ...base, origin: 'X' }, { SEARCHAPI_API_KEY: 'k' }, fetchSpy, TODAY);
    expect(r.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns normalised results and the alliance in the provider URL', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify(oneway), { status: 200 }));
    const r = await handleFlightRequest({ ...base, alliance: 'oneworld' }, { SEARCHAPI_API_KEY: 'k' }, fetchSpy, TODAY);
    expect(r.status).toBe(200);
    const url = new URL((fetchSpy.mock.calls[0] as unknown[])[0] as string);
    expect(url.searchParams.get('included_airlines')).toBe('ONEWORLD');
    expect(url.searchParams.get('api_key')).toBeNull();
    const body = r.body as { groups: { cheapest: number; itineraries: unknown[] }[]; providerLabel: string; notes: string[] };
    expect(body.providerLabel).toBe('Google Flights results via SearchApi');
    expect(body.groups[0].cheapest).toBe(290);
    expect(body.groups[0].itineraries).toHaveLength(2);
    expect(body.notes.join(' ')).toMatch(/codeshare/);
  });

  it('batches destination groups with bounded concurrency and reports partial coverage', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchSpy = vi.fn(async (u: string) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      if (u.includes('arrival_id=BCN')) return new Response(JSON.stringify({ error: 'Internal failure' }), { status: 500 });
      return new Response(JSON.stringify(oneway), { status: 200 });
    });
    const req = { ...base, destinations: ['MAD', 'BCN', 'AGP', 'PMI', 'VLC'].map((a) => ({ key: a, label: a, airports: [a] })) };
    const r = await handleFlightRequest(req, { SEARCHAPI_API_KEY: 'k', FLIGHT_CONCURRENCY: '2' }, fetchSpy, TODAY);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    const body = r.body as { partial: boolean; groups: { key: string; status: string }[] };
    expect(body.partial).toBe(true);
    expect(body.groups.find((g) => g.key === 'BCN')?.status).toBe('error');
  });

  it('maps quota errors and never fabricates fares', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ error: 'Your account has run out of searches.' }), { status: 429 }));
    const r = await handleFlightRequest(base, { SEARCHAPI_API_KEY: 'k' }, fetchSpy, TODAY);
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ ok: false, error: { code: 'QUOTA' } });
  });

  it('treats provider "no results" as an empty group, not an error or invented price', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ error: "Google Flights hasn't returned any results for this query." }), { status: 200 }));
    const r = await handleFlightRequest({ ...base, destinations: [...base.destinations, { key: 'b', label: 'B', airports: ['BCN'] }] }, { SEARCHAPI_API_KEY: 'k' }, fetchSpy, TODAY);
    const body = r.body as { ok: boolean; groups: { status: string; cheapest: null; itineraries: unknown[] }[] };
    expect(body.ok).toBe(true);
    expect(body.groups.every((g) => g.status === 'empty' && g.cheapest === null && g.itineraries.length === 0)).toBe(true);
  });

  it('times out slow providers', async () => {
    const fetchSpy = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const r = await handleFlightRequest(base, { SEARCHAPI_API_KEY: 'k', FLIGHT_TIMEOUT_MS: '3000' }, fetchSpy, TODAY);
    expect(r.body).toMatchObject({ ok: false, error: { code: 'TIMEOUT' } });
  }, 10000);

  it('caches only identical searches', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify(oneway), { status: 200 }));
    const env = { SEARCHAPI_API_KEY: 'k' };
    await handleFlightRequest(base, env, fetchSpy, TODAY);
    const again = await handleFlightRequest(base, env, fetchSpy, TODAY);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((again.body as { cached: boolean }).cached).toBe(true);
    await handleFlightRequest({ ...base, cabin: 'business' }, env, fetchSpy, TODAY);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe('itinerary normalisation', () => {
  it('normalises SearchApi one-way results: segments, layovers and totals', () => {
    const r = normalizeGoogleFlights(oneway, { currency: 'USD', tripType: 'one_way', stage: 'search' });
    const [a, b] = r.itineraries;
    expect(a.price).toBe(290);
    expect(a.priceScope).toBe('one_way');
    expect(a.provisional).toBe(false);
    const leg = a.legs[0];
    expect(leg.connections).toBe(1);
    expect(leg.layovers[0]).toMatchObject({ code: 'LIS', durationMin: 115, overnight: false, airportChange: false });
    expect(leg.totalDurationMin).toBe(605);
    expect(leg.flightDurationMin).toBe(490);
    expect(leg.layoverDurationMin).toBe(115);
    expect(leg.segments[0].overnight).toBe(true);
    expect(leg.segments[1].oftenDelayed).toBe(true);
    expect(a.bookingToken).toBe('BOOK1');
    expect(a.baggage).toContain('Carry-on bag: included');
    expect(b.legs[0].connections).toBe(0);
    expect(b.legs[0].segments[0].alsoSoldBy).toEqual(['American']);
  });

  it('normalises SerpApi round trips: provisional price, overnight layover, airport change, self-transfer, operating carrier', () => {
    const r = normalizeGoogleFlights(roundtrip, { currency: 'USD', tripType: 'round_trip', stage: 'search' });
    const it = r.itineraries[0];
    expect(it.priceScope).toBe('round_trip');
    expect(it.provisional).toBe(true);
    expect(it.departureToken).toBe('DEP1');
    const leg = it.legs[0];
    expect(leg.segments[0].from).toEqual({ code: 'PEK', name: 'Beijing Capital International Airport', date: '2027-03-09', time: '18:30' });
    expect(leg.layovers[0]).toMatchObject({ code: 'ICN', durationMin: 700, overnight: true });
    expect(leg.layovers[1]).toMatchObject({ code: 'DAL', airportChange: true, arriveCode: 'DFW', durationMin: 275 });
    expect(it.airportChange).toBe(true);
    expect(it.selfTransfer).toBe(true);
    expect(it.separateTickets).toBe(true);
    expect(it.operatingCarriers).toEqual(['Envoy Air as American Eagle']);
    expect(leg.layoverDurationMin).toBe(975);
    expect(r.googleFlightsUrl).toMatch(/^https:\/\/www\.google\.com\/travel\/flights/);
  });

  it('computes missing durations from airport time zones, not raw clock times', () => {
    const raw = JSON.parse(JSON.stringify(oneway));
    for (const it of raw.best_flights) { delete it.total_duration; delete it.layovers; }
    const tz: Record<string, string> = { JFK: 'America/New_York', LIS: 'Europe/Lisbon', MAD: 'Europe/Madrid' };
    const r = normalizeGoogleFlights(raw, { currency: 'USD', tripType: 'one_way', stage: 'search' });
    expect(r.itineraries[0].legs[0].totalDurationMin).toBeNull();
    const filled = fillMissingDurations(r.itineraries[0], (c) => tz[c] ?? null);
    // 22:00 EST (03:00Z) → 14:05 CET (13:05Z) = 605 min; layover LIS 09:55 → 11:50 = 115 min
    expect(filled.legs[0].totalDurationMin).toBe(605);
    expect(filled.legs[0].totalDurationSource).toBe('calculated');
    expect(filled.legs[0].layovers[0].durationMin).toBe(115);
  });

  it('sorts by cheapest, shortest and fewest connections', () => {
    const r = normalizeGoogleFlights(oneway, { currency: 'USD', tripType: 'one_way', stage: 'search' });
    expect(sortItineraries(r.itineraries, 'cheapest').map((i) => i.price)).toEqual([290, 410]);
    expect(sortItineraries(r.itineraries, 'shortest').map((i) => i.price)).toEqual([410, 290]);
    expect(sortItineraries(r.itineraries, 'fewest').map((i) => i.price)).toEqual([410, 290]);
  });
});

describe('time zones', () => {
  it('handles daylight-saving transitions', () => {
    // US DST starts 2027-03-14 02:00 local: 01:30 EST → 03:30 EDT is one hour of elapsed time.
    expect(minutesBetween({ date: '2027-03-14', time: '01:30', tz: 'America/New_York' }, { date: '2027-03-14', time: '03:30', tz: 'America/New_York' })).toBe(60);
    expect(zonedTimeToUtc('2027-07-01', '12:00', 'Europe/London')).toBe(Date.UTC(2027, 6, 1, 11, 0));
  });
  it('handles date-line crossings and next-day arrivals', () => {
    // Auckland 2027-06-10 19:00 (UTC+12) → Honolulu 2027-06-10 05:30 (UTC−10): 8 h 30 min, "earlier" local date-time.
    expect(minutesBetween({ date: '2027-06-10', time: '19:00', tz: 'Pacific/Auckland' }, { date: '2027-06-10', time: '05:30', tz: 'Pacific/Honolulu' })).toBe(510);
    expect(minutesBetween({ date: '2027-06-10', time: '23:00', tz: 'America/Los_Angeles' }, { date: '2027-06-12', time: '05:00', tz: 'Asia/Tokyo' })).toBe(840);
  });
  it('returns null when time zone data is missing', () => {
    expect(minutesBetween({ date: '2027-01-01', time: '10:00', tz: null }, { date: '2027-01-01', time: '12:00', tz: 'UTC' })).toBeNull();
  });
});

describe('Google Flights links', () => {
  // These tfs values were opened on google.com/travel/flights (December 2026) and showed the
  // expected airports, dates, trip type, travellers, cabin, stops and alliance.
  it('fill in route, dates, trip type, travellers and cabin, with several destination airports', () => {
    const url = googleFlightsSearchUrl({
      origin: 'JFK', destinationAirports: ['CDG', 'ORY'], departDate: '2027-03-10', returnDate: '2027-03-17', tripType: 'round_trip',
      adults: 2, children: 1, cabin: 'business', currency: 'EUR',
    });
    expect(url).toBe('https://www.google.com/travel/flights/search?tfs=GicSCjIwMjctMDMtMTBqBwgBEgNKRktyBwgBEgNDREdyBwgBEgNPUlkaJxIKMjAyNy0wMy0xN2oHCAESA0NER2oHCAESA09SWXIHCAESA0pGS0ABQAFAAkgDmAEB&hl=en&curr=EUR');
  });

  it('encode one-way trips, stops and alliances', () => {
    expect(googleFlightsTfs({ origin: 'LHR', destinationAirports: ['HND'], departDate: '2027-04-02', tripType: 'one_way' }))
      .toBe('Gh4SCjIwMjctMDQtMDJqBwgBEgNMSFJyBwgBEgNITkRAAUgBmAEC');
    // A return date is ignored for one-way trips.
    expect(googleFlightsTfs({ origin: 'LHR', destinationAirports: ['HND'], departDate: '2027-04-02', returnDate: '2027-04-09', tripType: 'one_way' }))
      .toBe('Gh4SCjIwMjctMDQtMDJqBwgBEgNMSFJyBwgBEgNITkRAAUgBmAEC');
    expect(googleFlightsTfs({ origin: 'JFK', destinationAirports: ['NRT'], departDate: '2027-03-10', returnDate: '2027-03-20', tripType: 'round_trip', maxStops: '1', alliance: 'star_alliance' }))
      .toBe('Gi8SCjIwMjctMDMtMTAoATINU1RBUl9BTExJQU5DRWoHCAESA0pGS3IHCAESA05SVBovEgoyMDI3LTAzLTIwKAEyDVNUQVJfQUxMSUFOQ0VqBwgBEgNOUlRyBwgBEgNKRktAAUgBmAEB');
  });

  it('drop anything that is not an airport code or date, and list the filters Google Flights must set', () => {
    const clean = googleFlightsTfs({ origin: 'LHR', destinationAirports: ['HND'], departDate: '2027-04-02', tripType: 'one_way' });
    expect(googleFlightsTfs({ origin: 'LHR', destinationAirports: ['HND', 'hnd', '<x>', 'HND'], departDate: '2027-04-02', tripType: 'one_way' })).toBe(clean);
    expect(googleFlightsSearchUrl({ origin: 'LHR', destinationAirports: ['HND'], departDate: '2027-04-02', tripType: 'one_way', currency: 'usd&x=1' })).not.toContain('curr=');
    expect(filtersToFinishOnGoogle({})).toEqual([]);
    const todo = filtersToFinishOnGoogle({ maxDurationMinutes: 720, layoverMinMinutes: 60 });
    expect(todo).toEqual(['Max journey duration: 12 h', 'Layover: 1 h – any']);
  });
});
