/** Comparison table, itinerary cards with expandable timelines, and booking options. */
import { useState } from 'react';
import type { BookingOption, FlightLeg, GroupResult, Itinerary } from '../../shared/flights';
import { formatMinutes } from '../../shared/flights';
import { sortItineraries, type ResultSort } from '../../shared/normalize';
import { dayDifference } from '../../shared/time';
import { fmtDate, fmtMoney } from '../../lib/format';

export function scopeLabel(it: Itinerary, selectedReturn = false): string {
  if (it.priceScope === 'one_way') return 'One-way fare';
  if (it.provisional) return 'Round-trip total, from';
  return selectedReturn ? 'Round-trip total' : 'Round-trip total';
}

function connectionsText(leg: FlightLeg): string {
  if (leg.connections === 0) return 'Nonstop';
  return `${leg.connections} connection${leg.connections > 1 ? 's' : ''} (${leg.layovers.map((l) => l.code).join(', ')})`;
}

export function ComparisonTable({ groups, onInspect, activeKey, currency, tripType }: {
  groups: GroupResult[];
  onInspect: (key: string) => void;
  activeKey: string | null;
  currency: string;
  tripType: 'one_way' | 'round_trip';
}) {
  const rows = groups
    .map((g) => {
      const best = sortItineraries(g.itineraries, 'cheapest')[0];
      return { g, best };
    })
    .sort((a, b) => (a.best?.price ?? Infinity) - (b.best?.price ?? Infinity));
  return (
    <div className="compare">
      <h4>Cheapest among searched airports</h4>
      <p className="muted small">{tripType === 'round_trip' ? 'Round-trip totals (lowest returned “from” price; the final total depends on the return flight).' : 'One-way fares.'} All prices in {currency}.</p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th scope="col">City</th><th scope="col">Airports</th><th scope="col">Lowest fare</th><th scope="col">Journey</th><th scope="col">Connections</th><th scope="col">Airlines</th><th scope="col"><span className="sr-only">Action</span></th></tr>
          </thead>
          <tbody>
            {rows.map(({ g, best }) => (
              <tr key={g.key} className={g.key === activeKey ? 'active' : ''}>
                <th scope="row">{g.label}</th>
                <td>{g.airports.join(', ')}</td>
                <td>
                  {g.status === 'error' ? <span className="err-text">Failed: {g.error?.message}</span>
                    : g.status === 'empty' || !best ? <span className="muted">No flights returned</span>
                    : <b>{fmtMoney(best.price, best.currency)}</b>}
                </td>
                <td>{best ? formatMinutes(best.legs[0].totalDurationMin) : '—'}</td>
                <td>{best ? best.legs[0].connections : '—'}</td>
                <td>{best ? best.airlines.join(', ') || 'unavailable' : '—'}</td>
                <td>{best && <button type="button" className="secondary small" onClick={() => onInspect(g.key)}>Inspect itineraries</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function LegTimeline({ leg }: { leg: FlightLeg }) {
  return (
    <ol className="timeline">
      {leg.segments.map((s, i) => (
        <li key={i}>
          <div className="seg">
            <div className="seg-times">
              <b>{s.from.time ?? '--:--'}</b> {s.from.code} <span className="muted small">{fmtDate(s.from.date)}</span>
              <span className="muted small">{s.from.name}</span>
            </div>
            <div className="seg-info">
              <span>{s.airline ?? 'Airline unavailable'} {s.flightNumber ?? ''}</span>
              {s.operatedBy && <span className="muted small">Operated by {s.operatedBy}</span>}
              {s.alsoSoldBy.length > 0 && <span className="muted small">Also sold as: {s.alsoSoldBy.join(', ')}</span>}
              <span className="muted small">{[s.airplane, s.travelClass, `flight time ${formatMinutes(s.durationMin)}`].filter(Boolean).join(' · ')}</span>
              {s.overnight && <span className="flag">Overnight flight</span>}
              {s.oftenDelayed && <span className="flag warn">Often delayed 30+ min</span>}
            </div>
            <div className="seg-times">
              <b>{s.to.time ?? '--:--'}</b> {s.to.code} <span className="muted small">{fmtDate(s.to.date)}</span>
              {dayDifference(s.from.date, s.to.date) > 0 && <span className="flag">+{dayDifference(s.from.date, s.to.date)} day</span>}
              <span className="muted small">{s.to.name}</span>
            </div>
          </div>
          {leg.layovers[i] && (
            <div className={`layover${leg.layovers[i].airportChange ? ' change' : ''}`}>
              Layover {formatMinutes(leg.layovers[i].durationMin)} at {leg.layovers[i].name ?? leg.layovers[i].code} ({leg.layovers[i].code})
              {leg.layovers[i].overnight && <span className="flag">Overnight</span>}
              {leg.layovers[i].airportChange && <span className="flag warn">Change airports: {leg.layovers[i].arriveCode} → {leg.layovers[i].code}</span>}
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function LegSummary({ leg, title }: { leg: FlightLeg; title: string }) {
  const first = leg.segments[0];
  const last = leg.segments[leg.segments.length - 1];
  const plus = dayDifference(first.from.date, last.to.date);
  return (
    <div className="leg-summary">
      <span className="muted small">{title}</span>
      <div className="leg-line">
        <b>{first.from.time ?? '--:--'}</b> {first.from.code} → <b>{last.to.time ?? '--:--'}</b> {last.to.code}
        {plus > 0 && <span className="flag">+{plus} day{plus > 1 ? 's' : ''}</span>}
      </div>
      <div className="muted small">
        {fmtDate(first.from.date)} · {formatMinutes(leg.totalDurationMin)} total{leg.totalDurationSource === 'calculated' ? ' (calculated from airport time zones)' : ''} · {connectionsText(leg)}
      </div>
    </div>
  );
}

export function ItineraryCard({ it, outbound, actions }: { it: Itinerary; outbound?: Itinerary; actions?: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const legs = outbound ? [...outbound.legs, ...it.legs] : it.legs;
  return (
    <article className="itinerary">
      <header>
        <div>
          <div className="price">{fmtMoney(it.price, it.currency)}</div>
          <div className="muted small">{scopeLabel(it, !!outbound)}</div>
        </div>
        <div className="airlines">{[...new Set([...(outbound?.airlines ?? []), ...it.airlines])].join(', ') || 'Airline unavailable'}</div>
      </header>
      {legs.map((leg, i) => <LegSummary key={i} leg={leg} title={leg.direction === 'return' ? 'Return' : 'Outbound'} />)}
      <div className="flags">
        {(it.overnight || outbound?.overnight) && <span className="flag">Overnight travel</span>}
        {(it.airportChange || outbound?.airportChange) && <span className="flag warn">Airport change</span>}
        {(it.selfTransfer || outbound?.selfTransfer) && <span className="flag warn">Self-transfer</span>}
        {(it.separateTickets || outbound?.separateTickets) && <span className="flag warn">Separate tickets</span>}
        {it.operatingCarriers.length > 0 && <span className="flag">Some flights operated by partners</span>}
      </div>
      <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Flight details, layovers and totals'}</button>
      {open && (
        <div className="details">
          {legs.map((leg, i) => (
            <section key={i}>
              <h5>{leg.direction === 'return' ? 'Return' : 'Outbound'}</h5>
              <LegTimeline leg={leg} />
              <dl className="totals">
                <div><dt>Total journey</dt><dd>{formatMinutes(leg.totalDurationMin)}</dd></div>
                <div><dt>Time on flights</dt><dd>{formatMinutes(leg.flightDurationMin)}</dd></div>
                <div><dt>Total layover</dt><dd>{formatMinutes(leg.layoverDurationMin)}</dd></div>
                <div><dt>Connections</dt><dd>{leg.connections}</dd></div>
              </dl>
            </section>
          ))}
          {it.baggage.length > 0 && <p className="small"><b>Baggage:</b> {it.baggage.join(' · ')}</p>}
          {it.extensions.filter((e) => !/bag/i.test(e)).length > 0 && <p className="small muted">{it.extensions.filter((e) => !/bag/i.test(e)).join(' · ')}</p>}
          <p className="small muted">Taxes and fees: as included in the Google Flights price. Missing details are shown as unavailable.</p>
        </div>
      )}
      {actions && <div className="card-actions">{actions}</div>}
    </article>
  );
}

export function SortControl({ value, onChange }: { value: ResultSort; onChange: (s: ResultSort) => void }) {
  return (
    <div className="chips" role="radiogroup" aria-label="Sort itineraries">
      {([['cheapest', 'Cheapest'], ['shortest', 'Shortest journey'], ['fewest', 'Fewest connections']] as const).map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={`chip${value === k ? ' on' : ''}`} onClick={() => onChange(k)}>{l}</button>
      ))}
    </div>
  );
}

export function BookingOptions({ options }: { options: BookingOption[] }) {
  if (!options.length) return <p className="muted">No booking options returned. Continue on Google Flights instead.</p>;
  return (
    <ul className="booking">
      {options.map((o, i) => (
        <li key={i}>
          <div><b>{o.bookWith}</b> {o.fareType && <span className="muted small">· {o.fareType}</span>}{o.separateTickets && <span className="flag warn">Separate tickets</span>}</div>
          <div className="price">{fmtMoney(o.price, o.currency)}</div>
          {o.baggage.length > 0 && <div className="muted small">{o.baggage.join(' · ')}</div>}
          {o.url && <a className="button" href={o.url} target="_blank" rel="noopener noreferrer">Continue to booking ↗</a>}
          {o.post && (
            <form method="post" action={o.post.url} target="_blank" rel="noopener noreferrer">
              {[...new URLSearchParams(o.post.data).entries()].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <button type="submit">Continue on Google Flights ↗</button>
            </form>
          )}
        </li>
      ))}
    </ul>
  );
}
