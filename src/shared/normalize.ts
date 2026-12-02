/**
 * Normalises Google Flights results returned by SearchApi or SerpApi into the
 * app's Itinerary model. Only provider-supplied facts are used; missing values
 * stay null and are shown as "unavailable".
 */
import type { BookingOption, FlightLayover, FlightLeg, FlightPoint, FlightSegment, Itinerary, TripType } from './flights.js';
import { minutesBetween } from './time.js';

type Raw = Record<string, unknown>;
const arr = <T = unknown>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** SearchApi: {id,name,date,time}; SerpApi: {id,name,time:"YYYY-MM-DD HH:MM"}. */
export function parsePoint(a: unknown): FlightPoint {
  const o = (a ?? {}) as Raw;
  let date = str(o.date);
  let time = str(o.time);
  if (time && /^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}/.test(time)) {
    const [d, t] = time.split(/[ T]/);
    date = date ?? d;
    time = t;
  }
  if (time && /^\d:\d{2}$/.test(time)) time = `0${time}`;
  return { code: str(o.id) ?? '???', name: str(o.name), date, time: time ? time.slice(0, 5) : null };
}

function parseSegment(f: Raw): FlightSegment {
  return {
    from: parsePoint(f.departure_airport),
    to: parsePoint(f.arrival_airport),
    durationMin: num(f.duration),
    airline: str(f.airline),
    flightNumber: str(f.flight_number),
    airplane: str(f.airplane),
    travelClass: str(f.travel_class),
    operatedBy: str(f.plane_and_crew_by) ?? str(f.operated_by) ?? str(f.operating_airline),
    alsoSoldBy: arr<string>(f.ticket_also_sold_by).filter((s) => typeof s === 'string'),
    overnight: !!(f.overnight ?? f.is_overnight),
    oftenDelayed: !!(f.often_delayed_by_over_30_min ?? f.is_often_delayed),
  };
}

export type TzLookup = (iata: string) => string | null;

function buildLeg(direction: 'outbound' | 'return', item: Raw, tzOf?: TzLookup): FlightLeg {
  const segments = arr<Raw>(item.flights).map(parseSegment);
  const rawLayovers = arr<Raw>(item.layovers);
  const layovers: FlightLayover[] = [];
  for (let i = 0; i < segments.length - 1; i++) {
    const arrive = segments[i].to;
    const depart = segments[i + 1].from;
    const r = rawLayovers[i] ?? {};
    let duration = num(r.duration);
    if (duration == null && tzOf) {
      duration = minutesBetween(
        { date: arrive.date, time: arrive.time, tz: tzOf(arrive.code) },
        { date: depart.date, time: depart.time, tz: tzOf(depart.code) },
      );
    }
    const change = arrive.code !== depart.code;
    layovers.push({
      code: depart.code,
      name: str(r.name) ?? depart.name,
      durationMin: duration,
      overnight: !!(r.overnight ?? r.is_overnight) || (!!arrive.date && !!depart.date && arrive.date !== depart.date),
      airportChange: change || !!r.change_of_airport,
      arriveCode: change ? arrive.code : undefined,
    });
  }
  const segDurations = segments.map((s) => s.durationMin);
  const flightDurationMin = segDurations.length && segDurations.every((d) => d != null)
    ? segDurations.reduce<number>((s, d) => s + (d ?? 0), 0) : null;
  let totalDurationMin = num(item.total_duration);
  let totalDurationSource: FlightLeg['totalDurationSource'] = totalDurationMin != null ? 'provider' : 'unavailable';
  if (totalDurationMin == null && tzOf && segments.length) {
    const first = segments[0].from;
    const last = segments[segments.length - 1].to;
    totalDurationMin = minutesBetween(
      { date: first.date, time: first.time, tz: tzOf(first.code) },
      { date: last.date, time: last.time, tz: tzOf(last.code) },
    );
    if (totalDurationMin != null) totalDurationSource = 'calculated';
  }
  const lay = layovers.map((l) => l.durationMin);
  let layoverDurationMin = lay.length === 0 ? 0 : lay.every((d) => d != null) ? lay.reduce<number>((s, d) => s + (d ?? 0), 0) : null;
  if (layoverDurationMin == null && totalDurationMin != null && flightDurationMin != null) {
    layoverDurationMin = totalDurationMin - flightDurationMin;
  }
  return {
    direction,
    segments,
    layovers,
    totalDurationMin,
    totalDurationSource,
    flightDurationMin,
    layoverDurationMin,
    connections: Math.max(0, segments.length - 1),
  };
}

function baggageStrings(item: Raw): string[] {
  const out: string[] = [];
  const b = item.baggage as Raw | undefined;
  if (b && typeof b === 'object') {
    if (b.carry_on_bag) out.push(`Carry-on bag: ${b.carry_on_bag}`);
    if (b.checked_bag) out.push(`Checked bag: ${b.checked_bag}`);
  }
  for (const e of arr<string>(item.extensions)) {
    if (typeof e === 'string' && /bag/i.test(e) && !out.includes(e)) out.push(e);
  }
  return out;
}

function hashId(parts: string[]): string {
  let h = 2166136261;
  for (const ch of parts.join('|')) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export interface NormalizeOptions {
  currency: string;
  tripType: TripType;
  stage: 'search' | 'return' | 'booking';
  tzOf?: TzLookup;
}

export interface NormalizedResult {
  itineraries: Itinerary[];
  bookingOptions?: BookingOption[];
  googleFlightsUrl?: string;
}

export function normalizeGoogleFlights(raw: Raw, opts: NormalizeOptions): NormalizedResult {
  const items = [...arr<Raw>(raw.best_flights), ...arr<Raw>(raw.other_flights)];
  const seen = new Set<string>();
  const itineraries: Itinerary[] = [];
  for (const item of items) {
    const direction = opts.stage === 'return' ? 'return' : 'outbound';
    const leg = buildLeg(direction, item, opts.tzOf);
    if (!leg.segments.length) continue;
    const sig = leg.segments.map((s) => `${s.flightNumber}@${s.from.date}`).join('>') + `#${num(item.price)}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    const extensions = arr<string>(item.extensions).filter((e) => typeof e === 'string');
    const allText = [...extensions, ...leg.layovers.map(() => '')].join(' ');
    const selfTransfer = /self[-\s]?transfer/i.test(allText) || arr<Raw>(item.layovers).some((l) => !!l.self_transfer);
    const separateTickets = /separate tickets/i.test(allText) || !!item.is_split_booking;
    const airlines = [...new Set(leg.segments.map((s) => s.airline).filter(Boolean) as string[])];
    itineraries.push({
      id: hashId([sig, opts.stage]),
      price: num(item.price),
      currency: opts.currency,
      priceScope: opts.tripType,
      provisional: opts.tripType === 'round_trip' && opts.stage === 'search',
      legs: [leg],
      airlines,
      operatingCarriers: [...new Set(leg.segments.map((s) => s.operatedBy).filter(Boolean) as string[])],
      overnight: leg.segments.some((s) => s.overnight) || leg.layovers.some((l) => l.overnight),
      airportChange: leg.layovers.some((l) => l.airportChange),
      selfTransfer,
      separateTickets,
      extensions,
      baggage: baggageStrings(item),
      departureToken: str(item.departure_token) ?? undefined,
      bookingToken: str(item.booking_token) ?? undefined,
    });
  }

  const result: NormalizedResult = { itineraries };
  const options = arr<Raw>(raw.booking_options);
  if (options.length) result.bookingOptions = options.map((o) => normalizeBooking(o, opts.currency));
  const meta = (raw.search_metadata ?? {}) as Raw;
  const gUrl = str(meta.google_flights_url) ?? str(meta.request_url);
  if (gUrl && /^https:\/\/www\.google\.[a-z.]+\/travel\/flights/.test(gUrl) && gUrl.length > 45) result.googleFlightsUrl = gUrl;
  return result;
}

function normalizeBooking(o: Raw, currency: string): BookingOption {
  // SerpApi nests the main option under "together"; SearchApi is flat.
  const main = ((o.together as Raw) ?? o) as Raw;
  const req = (main.booking_request ?? o.booking_request) as Raw | undefined;
  const reqUrl = req ? str(req.url) : null;
  const postData = req ? str(req.post_data) : null;
  const separate = !!(o.is_split_booking ?? o.separate_tickets);
  return {
    bookWith: str(main.book_with) ?? 'Booking option',
    price: num(main.price),
    currency,
    fareType: str(main.option_title) ?? str(main.fare_type),
    flightNumbers: arr<string>(main.marketed_as ?? main.flight_numbers).filter((s) => typeof s === 'string'),
    separateTickets: separate,
    baggage: arr<string>(main.baggage_prices).filter((s) => typeof s === 'string'),
    extensions: arr<string>(main.extensions).filter((s) => typeof s === 'string'),
    url: reqUrl && !postData ? reqUrl : undefined,
    post: reqUrl && postData ? { url: reqUrl, data: postData } : undefined,
  };
}

/** Fills durations a provider omitted, using airport timezones (client-side directory). */
export function fillMissingDurations(it: Itinerary, tzOf: TzLookup): Itinerary {
  const legs = it.legs.map((leg) => {
    if (leg.totalDurationMin != null && leg.layovers.every((l) => l.durationMin != null)) return leg;
    const layovers = leg.layovers.map((l, i) => {
      if (l.durationMin != null) return l;
      const a = leg.segments[i].to;
      const d = leg.segments[i + 1].from;
      return { ...l, durationMin: minutesBetween({ ...a, tz: tzOf(a.code) }, { ...d, tz: tzOf(d.code) }) };
    });
    let total = leg.totalDurationMin;
    let source = leg.totalDurationSource;
    if (total == null && leg.segments.length) {
      const f = leg.segments[0].from;
      const l = leg.segments[leg.segments.length - 1].to;
      total = minutesBetween({ ...f, tz: tzOf(f.code) }, { ...l, tz: tzOf(l.code) });
      if (total != null) source = 'calculated';
    }
    const lay = layovers.map((l) => l.durationMin);
    const layoverDurationMin = lay.every((d) => d != null) ? lay.reduce<number>((s, d) => s + (d ?? 0), 0) : leg.layoverDurationMin;
    return { ...leg, layovers, totalDurationMin: total, totalDurationSource: source, layoverDurationMin };
  });
  return { ...it, legs };
}

/** Sorting used by the results list. Missing values sort last. */
export type ResultSort = 'cheapest' | 'shortest' | 'fewest';
export function sortItineraries(list: Itinerary[], sort: ResultSort): Itinerary[] {
  const big = Number.POSITIVE_INFINITY;
  const dur = (i: Itinerary) => i.legs.reduce((s, l) => s + (l.totalDurationMin ?? big), 0);
  const conn = (i: Itinerary) => i.legs.reduce((s, l) => s + l.connections, 0);
  const price = (i: Itinerary) => i.price ?? big;
  return [...list].sort((a, b) => {
    if (sort === 'cheapest') return price(a) - price(b) || dur(a) - dur(b);
    if (sort === 'shortest') return dur(a) - dur(b) || price(a) - price(b);
    return conn(a) - conn(b) || price(a) - price(b) || dur(a) - dur(b);
  });
}
