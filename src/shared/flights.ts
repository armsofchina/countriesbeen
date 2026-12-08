/**
 * Flight search contract shared by the client and the /api/flights function.
 * Pure TypeScript: no DOM or Node APIs, so it can be bundled on both sides.
 */

export type TripType = 'one_way' | 'round_trip';
export type Cabin = 'economy' | 'premium_economy' | 'business' | 'first';
export type Alliance = 'any' | 'star_alliance' | 'oneworld' | 'skyteam';
export type MaxStops = 'any' | '0' | '1' | '2';
export type FlightAction = 'search' | 'return' | 'booking';

export const ALLIANCE_LABELS: Record<Alliance, string> = {
  any: 'Any airline',
  star_alliance: 'Star Alliance',
  oneworld: 'oneworld',
  skyteam: 'SkyTeam',
};
export const CABIN_LABELS: Record<Cabin, string> = {
  economy: 'Economy',
  premium_economy: 'Premium economy',
  business: 'Business',
  first: 'First',
};
export const STOPS_LABELS: Record<MaxStops, string> = {
  any: 'Any number of stops',
  '0': 'Nonstop only',
  '1': 'One stop or fewer',
  '2': 'Two stops or fewer',
};
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'SGD', 'HKD', 'INR', 'CNY', 'KRW', 'MXN', 'BRL', 'ZAR', 'AED', 'TRY', 'PLN', 'THB'] as const;

export const LIMITS = {
  maxGroups: 8,
  maxAirportsPerGroup: 7,
  maxPassengers: 9,
  maxLayoverMinutes: 1800,
  maxJourneyMinutes: 4320,
} as const;

export interface DestinationGroup {
  /** Stable key for the group (city key or airport code). */
  key: string;
  /** Display label, e.g. "Paris". */
  label: string;
  /** IATA codes searched together for this city. */
  airports: string[];
}

export interface FlightSearchRequest {
  action: FlightAction;
  origin: string;
  destinations: DestinationGroup[];
  tripType: TripType;
  departDate: string;
  returnDate?: string;
  adults: number;
  children: number;
  cabin: Cabin;
  currency: string;
  alliance: Alliance;
  maxStops: MaxStops;
  maxDurationMinutes?: number;
  layoverMinMinutes?: number;
  layoverMaxMinutes?: number;
  /** departure_token (action=return) or booking_token (action=booking). */
  token?: string;
}

export interface FlightPoint {
  code: string;
  name: string | null;
  /** Local calendar date at the airport (YYYY-MM-DD). */
  date: string | null;
  /** Local clock time at the airport (HH:MM). */
  time: string | null;
}

export interface FlightSegment {
  from: FlightPoint;
  to: FlightPoint;
  durationMin: number | null;
  airline: string | null;
  flightNumber: string | null;
  airplane: string | null;
  travelClass: string | null;
  /** "Operated by" text when the provider reports a different operating carrier. */
  operatedBy: string | null;
  alsoSoldBy: string[];
  overnight: boolean;
  oftenDelayed: boolean;
}

export interface FlightLayover {
  code: string;
  name: string | null;
  durationMin: number | null;
  overnight: boolean;
  /** Arrival and onward departure use different airports. */
  airportChange: boolean;
  /** Arrival airport code when different from the departure airport. */
  arriveCode?: string;
}

export interface FlightLeg {
  direction: 'outbound' | 'return';
  segments: FlightSegment[];
  layovers: FlightLayover[];
  /** Total journey time including connections, minutes (provider value or tz-aware calc). */
  totalDurationMin: number | null;
  totalDurationSource: 'provider' | 'calculated' | 'unavailable';
  /** Sum of segment flight times, minutes, when every segment reports one. */
  flightDurationMin: number | null;
  layoverDurationMin: number | null;
  connections: number;
}

export interface Itinerary {
  id: string;
  price: number | null;
  currency: string;
  /** one_way: one-way fare; round_trip: total for outbound + return. */
  priceScope: TripType;
  /** True for round-trip outbound options before a return flight is chosen ("from" price). */
  provisional: boolean;
  legs: FlightLeg[];
  airlines: string[];
  operatingCarriers: string[];
  overnight: boolean;
  airportChange: boolean;
  selfTransfer: boolean;
  separateTickets: boolean;
  extensions: string[];
  baggage: string[];
  departureToken?: string;
  bookingToken?: string;
}

export interface BookingOption {
  bookWith: string;
  price: number | null;
  currency: string;
  fareType: string | null;
  flightNumbers: string[];
  separateTickets: boolean;
  baggage: string[];
  extensions: string[];
  /** Direct link when the provider supplies one. */
  url?: string;
  /** Google booking redirect that must be POSTed (provider-supplied). */
  post?: { url: string; data: string };
}

export type FlightErrorCode =
  | 'CREDENTIALS_MISSING'
  | 'CREDENTIALS_INVALID'
  | 'QUOTA'
  | 'TIMEOUT'
  | 'PROVIDER_ERROR'
  | 'INVALID_REQUEST'
  | 'NO_RESULTS';

export interface GroupResult {
  key: string;
  label: string;
  airports: string[];
  status: 'ok' | 'empty' | 'error';
  error?: { code: FlightErrorCode; message: string };
  itineraries: Itinerary[];
  bookingOptions?: BookingOption[];
  googleFlightsUrl?: string;
  cheapest: number | null;
}

export interface FlightSearchResponse {
  ok: true;
  provider: string;
  providerLabel: string;
  retrievedAt: string;
  cached: boolean;
  request: FlightSearchRequest;
  groups: GroupResult[];
  partial: boolean;
  notes: string[];
}

export interface FlightErrorResponse {
  ok: false;
  error: { code: FlightErrorCode; message: string };
}

/* ------------------------------------------------------------------ */
/* Validation (shared so the client can validate before sending)       */
/* ------------------------------------------------------------------ */

const IATA = /^[A-Z]{3}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDate(s: string | undefined): s is string {
  if (!s || !DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

/** Validates a request. `todayIso` is the user's local date (YYYY-MM-DD). */
export function validateFlightRequest(req: Partial<FlightSearchRequest>, todayIso: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!req.origin || !IATA.test(req.origin)) issues.push({ field: 'origin', message: 'Choose an origin airport.' });
  const groups = req.destinations ?? [];
  if (!groups.length) issues.push({ field: 'destinations', message: 'Choose at least one destination airport.' });
  if (groups.length > LIMITS.maxGroups) issues.push({ field: 'destinations', message: `Compare at most ${LIMITS.maxGroups} destination cities at once.` });
  for (const g of groups) {
    if (!g.airports?.length || g.airports.length > LIMITS.maxAirportsPerGroup || !g.airports.every((a) => IATA.test(a))) {
      issues.push({ field: 'destinations', message: `Invalid airports for ${g.label || g.key}.` });
    }
    if (req.origin && g.airports?.length === 1 && g.airports[0] === req.origin) {
      issues.push({ field: 'destinations', message: `${g.label}: destination is the same as the origin.` });
    }
  }
  if (!isValidDate(req.departDate)) issues.push({ field: 'departDate', message: 'Choose a departure date.' });
  else if (req.departDate < todayIso) issues.push({ field: 'departDate', message: 'Departure date is in the past.' });
  if (req.tripType === 'round_trip') {
    if (!isValidDate(req.returnDate)) issues.push({ field: 'returnDate', message: 'Choose a return date.' });
    else if (isValidDate(req.departDate) && req.returnDate < req.departDate) {
      issues.push({ field: 'returnDate', message: 'Return date must be on or after the departure date.' });
    }
  } else if (req.tripType !== 'one_way') {
    issues.push({ field: 'tripType', message: 'Choose one-way or round-trip.' });
  }
  const adults = Number(req.adults);
  const children = Number(req.children ?? 0);
  if (!Number.isInteger(adults) || adults < 1) issues.push({ field: 'adults', message: 'At least one adult is required.' });
  if (!Number.isInteger(children) || children < 0) issues.push({ field: 'children', message: 'Children must be 0 or more.' });
  if (adults + children > LIMITS.maxPassengers) issues.push({ field: 'adults', message: `At most ${LIMITS.maxPassengers} passengers per search.` });
  if (req.cabin && !(req.cabin in CABIN_LABELS)) issues.push({ field: 'cabin', message: 'Unknown cabin.' });
  if (req.alliance && !(req.alliance in ALLIANCE_LABELS)) issues.push({ field: 'alliance', message: 'Unknown alliance.' });
  if (req.maxStops && !(req.maxStops in STOPS_LABELS)) issues.push({ field: 'maxStops', message: 'Unknown stops option.' });
  if (!req.currency || !/^[A-Z]{3}$/.test(req.currency)) issues.push({ field: 'currency', message: 'Choose a currency.' });
  const min = req.layoverMinMinutes;
  const max = req.layoverMaxMinutes;
  if (min != null && (!Number.isFinite(min) || min < 0 || min > LIMITS.maxLayoverMinutes)) issues.push({ field: 'layoverMinMinutes', message: 'Minimum layover must be between 0 and 30 hours.' });
  if (max != null && (!Number.isFinite(max) || max <= 0 || max > LIMITS.maxLayoverMinutes)) issues.push({ field: 'layoverMaxMinutes', message: 'Maximum layover must be between 1 minute and 30 hours.' });
  if (min != null && max != null && min > max) issues.push({ field: 'layoverMaxMinutes', message: 'Maximum layover must be at least the minimum.' });
  const dur = req.maxDurationMinutes;
  if (dur != null && (!Number.isFinite(dur) || dur < 30 || dur > LIMITS.maxJourneyMinutes)) issues.push({ field: 'maxDurationMinutes', message: 'Maximum journey duration must be between 30 minutes and 72 hours.' });
  if ((req.action === 'return' || req.action === 'booking') && !req.token) issues.push({ field: 'token', message: 'Missing selection token.' });
  return issues;
}

/** Cache key covering every parameter that affects provider results. */
export function cacheKey(provider: string, req: FlightSearchRequest, group: DestinationGroup): string {
  return JSON.stringify([
    provider, req.action, req.origin, [...group.airports].sort(), req.tripType, req.departDate,
    req.returnDate ?? null, req.adults, req.children, req.cabin, req.currency, req.alliance,
    req.maxStops, req.maxDurationMinutes ?? null, req.layoverMinMinutes ?? null,
    req.layoverMaxMinutes ?? null, req.token ?? null,
  ]);
}

/* ------------------------------------------------------------------ */
/* Google Flights links                                                 */
/* ------------------------------------------------------------------ */

/*
 * Google Flights keeps its search in the `tfs` URL parameter: a base64url-encoded
 * protocol buffer. Writing it directly opens Google Flights with the form filled in.
 * Fields (checked against google.com/travel/flights, December 2026):
 *   3  leg, repeated (outbound, then return):
 *        2 date (YYYY-MM-DD) · 5 max stops (0 nonstop, 1, 2) · 6 airline or alliance, repeated
 *        13 from airport, repeated · 14 to airport, repeated (airport = {1: 1, 2: IATA code})
 *   8  traveller, repeated (1 adult, 2 child) · 9 cabin (1 economy … 4 first)
 *   19 trip (1 round trip, 2 one way)
 */
const pbVarint = (n: number): number[] => {
  const out: number[] = [];
  let v = n >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
};
const pbInt = (field: number, n: number) => [...pbVarint((field << 3) | 0), ...pbVarint(n)];
const pbBytes = (field: number, bytes: number[]) => [...pbVarint((field << 3) | 2), ...pbVarint(bytes.length), ...bytes];
const pbStr = (field: number, s: string) => pbBytes(field, Array.from(new TextEncoder().encode(s)));
const base64url = (bytes: number[]) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const GF_CABIN: Record<Cabin, number> = { economy: 1, premium_economy: 2, business: 3, first: 4 };
const GF_ALLIANCE: Record<Exclude<Alliance, 'any'>, string> = { star_alliance: 'STAR_ALLIANCE', oneworld: 'ONEWORLD', skyteam: 'SKYTEAM' };
/** Google Flights accepts a handful of airports per field; more are dropped. */
export const GOOGLE_FLIGHTS_MAX_AIRPORTS = 7;

export interface GoogleFlightsSearch {
  origin: string;
  destinationAirports: string[];
  departDate: string;
  returnDate?: string;
  tripType: TripType;
  adults?: number;
  children?: number;
  cabin?: Cabin;
  maxStops?: MaxStops;
  alliance?: Alliance;
  currency?: string;
}

/** The `tfs` value for a search: airports, dates, trip type, travellers, cabin, stops and alliance. */
export function googleFlightsTfs(p: GoogleFlightsSearch): string {
  const iata = (codes: string[]) => [...new Set(codes.filter((c) => /^[A-Z]{3}$/.test(c)))].slice(0, GOOGLE_FLIGHTS_MAX_AIRPORTS);
  const from = iata([p.origin]);
  const to = iata(p.destinationAirports);
  const roundTrip = p.tripType === 'round_trip' && !!p.returnDate;
  const airport = (code: string) => [...pbInt(1, 1), ...pbStr(2, code)];
  const leg = (date: string | undefined, a: string[], b: string[]) => [
    ...(date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? pbStr(2, date) : []),
    ...(p.maxStops && p.maxStops !== 'any' ? pbInt(5, Number(p.maxStops)) : []),
    ...(p.alliance && p.alliance !== 'any' ? pbStr(6, GF_ALLIANCE[p.alliance]) : []),
    ...a.flatMap((c) => pbBytes(13, airport(c))),
    ...b.flatMap((c) => pbBytes(14, airport(c))),
  ];
  const adults = Math.min(9, Math.max(1, Math.round(p.adults ?? 1)));
  const children = Math.min(8, Math.max(0, Math.round(p.children ?? 0)));
  return base64url([
    ...pbBytes(3, leg(p.departDate, from, to)),
    ...(roundTrip ? pbBytes(3, leg(p.returnDate, to, from)) : []),
    ...Array.from({ length: adults }, () => pbInt(8, 1)).flat(),
    ...Array.from({ length: children }, () => pbInt(8, 2)).flat(),
    ...pbInt(9, GF_CABIN[p.cabin ?? 'economy']),
    ...pbInt(19, roundTrip ? 1 : 2),
  ]);
}

/** A Google Flights search link that opens with the form already filled in. */
export function googleFlightsSearchUrl(p: GoogleFlightsSearch): string {
  const curr = p.currency && /^[A-Z]{3}$/.test(p.currency) ? `&curr=${p.currency}` : '';
  return `https://www.google.com/travel/flights/search?tfs=${googleFlightsTfs(p)}&hl=en${curr}`;
}

/** Filters a Google Flights link can't carry, listed so people can set them there. */
export function filtersToFinishOnGoogle(req: Pick<FlightSearchRequest, 'maxDurationMinutes' | 'layoverMinMinutes' | 'layoverMaxMinutes'>): string[] {
  const out: string[] = [];
  if (req.maxDurationMinutes) out.push(`Max journey duration: ${formatMinutes(req.maxDurationMinutes)}`);
  if (req.layoverMinMinutes || req.layoverMaxMinutes) {
    out.push(`Layover: ${req.layoverMinMinutes ? formatMinutes(req.layoverMinMinutes) : 'any'} – ${req.layoverMaxMinutes ? formatMinutes(req.layoverMaxMinutes) : 'any'}`);
  }
  return out;
}

export function formatMinutes(min: number | null | undefined): string {
  if (min == null || !Number.isFinite(min)) return 'unavailable';
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** Plain-text search summary for copying. */
export function searchSummaryText(req: FlightSearchRequest, labels: { origin: string; destination: string }): string {
  const lines = [
    `Flights from ${labels.origin} (${req.origin}) to ${labels.destination}`,
    `Airports searched: ${req.destinations.map((g) => `${g.label} (${g.airports.join(', ')})`).join('; ')}`,
    `${req.tripType === 'round_trip' ? 'Round trip' : 'One way'}: depart ${req.departDate}${req.tripType === 'round_trip' && req.returnDate ? `, return ${req.returnDate}` : ''}`,
    `Passengers: ${req.adults} adult(s)${req.children ? `, ${req.children} child(ren)` : ''} · Cabin: ${CABIN_LABELS[req.cabin]}`,
    `Airlines: ${ALLIANCE_LABELS[req.alliance]} · Stops: ${STOPS_LABELS[req.maxStops]} · Currency: ${req.currency}`,
  ];
  if (req.maxDurationMinutes) lines.push(`Max journey duration: ${formatMinutes(req.maxDurationMinutes)}`);
  if (req.layoverMinMinutes || req.layoverMaxMinutes) {
    lines.push(`Layover: ${req.layoverMinMinutes ? formatMinutes(req.layoverMinMinutes) : 'any'} – ${req.layoverMaxMinutes ? formatMinutes(req.layoverMaxMinutes) : 'any'}`);
  }
  return lines.join('\n');
}
