import { DEST_BY_ID, STATS } from '../../data/reference';
import { fmtInt, fmtIntlDollars, fmtMoney } from '../../lib/format';
import type { FhRecord } from '../../data/types';

const STATUS_TEXT = { 'un-member': 'UN member state', 'un-observer': 'UN observer state', other: 'Not a UN member' } as const;

function FhCard({ r, compact = false }: { r: FhRecord; compact?: boolean }) {
  const cls = r.status === 'Free' ? 'fh-free' : r.status === 'Partly Free' ? 'fh-partly' : 'fh-not';
  return (
    <div className={`fh-card ${compact ? 'compact' : ''}`}>
      <div className="fh-head">
        <b>{r.name}{r.territory ? ' (territory)' : ''}</b>
        <span className={`fh-badge ${cls}`}>{r.status}</span>
      </div>
      <div className="fh-score"><span className="big">{r.score}</span>/100 <span className="muted">overall score</span></div>
      {!compact && (
        <div className="fh-sub">
          <span>Political Rights: <b>{r.pr ?? 'n/a'}</b>/40</span>
          <span>Civil Liberties: <b>{r.cl ?? 'n/a'}</b>/60</span>
        </div>
      )}
      <a href={r.url} target="_blank" rel="noopener noreferrer">Freedom in the World 2025 report ↗</a>
    </div>
  );
}

export function religionHeading(groups: [string, number][]): string {
  if (!groups.length) return 'Religious composition';
  return groups[0][1] > 50 ? 'Majority religion' : 'Largest religious groups · no religious majority';
}

export function Overview({ id }: { id: string }) {
  const d = DEST_BY_ID.get(id)!;
  const s = STATS.countries[id];
  const fhMeta = STATS.freedomHouse;
  const pop = STATS.population;
  return (
    <div className="overview">
      <dl className="facts">
        <div><dt>Status</dt><dd>{STATUS_TEXT[d.status]}</dd></div>
        <div><dt>Capital</dt><dd>{d.capital ?? 'Not available'}</dd></div>
        <div><dt>Region</dt><dd>{[d.subregion, d.region].filter(Boolean).join(' · ') || 'Not available'}</dd></div>
        <div><dt>Codes</dt><dd>{d.iso2} / {d.iso3}{d.isoOfficial ? '' : ' (user-assigned, not official ISO)'}</dd></div>
      </dl>

      <section aria-labelledby="pop-h">
        <h3 id="pop-h">Population</h3>
        {s?.pop != null ? (
          <>
            <p className="stat">{fmtInt(s.pop)}</p>
            <p className="muted">{pop.year} · {pop.variant} · <a href={pop.url} target="_blank" rel="noopener noreferrer">{pop.source}</a></p>
            {s.popRank != null && <p>Population rank: <b>{s.popRank}</b> of {pop.rankDenominator} destinations · {pop.year}</p>}
          </>
        ) : <p className="gap">Not available in {pop.source}.</p>}
      </section>

      <section aria-labelledby="gdp-h">
        <h3 id="gdp-h">GDP per capita <span className="muted small">(nominal, current US$)</span></h3>
        {s?.gdp ? (
          <>
            <p className="stat">{fmtMoney(s.gdp.v, 'USD')} <span className="muted small">{s.gdp.y}</span></p>
            <p className="muted">
              {s.gdp.src === 'wb'
                ? <>Latest reported value · <a href={STATS.gdp.wb.url} target="_blank" rel="noopener noreferrer">{STATS.gdp.wb.name}</a> ({STATS.gdp.indicator})</>
                : <>Fallback: <a href={STATS.gdp.imf.url} target="_blank" rel="noopener noreferrer">{STATS.gdp.imf.name}</a> · may be an IMF staff estimate · not in World Bank data</>}
            </p>
          </>
        ) : <p className="gap">Not available: not published by the World Bank or the IMF World Economic Outlook.</p>}
      </section>

      <section aria-labelledby="ppp-h">
        <h3 id="ppp-h">GDP per capita, PPP <span className="muted small">(purchasing-power parity, current international $)</span></h3>
        {s?.ppp ? (
          <>
            <p className="stat">{fmtIntlDollars(s.ppp.v)} <span className="muted small">{s.ppp.y}</span></p>
            <p className="muted">
              {s.ppp.src === 'wb'
                ? <>Latest reported value · <a href={STATS.gdpPpp.wb.url} target="_blank" rel="noopener noreferrer">{STATS.gdpPpp.wb.name}</a> ({STATS.gdpPpp.indicator})</>
                : <>Fallback: <a href={STATS.gdpPpp.imf.url} target="_blank" rel="noopener noreferrer">{STATS.gdpPpp.imf.name}</a> · may be an IMF staff estimate · not in World Bank data</>}
            </p>
            <p className="muted small">Adjusted for price differences between countries, so it is not directly comparable with the nominal US$ figure above.</p>
          </>
        ) : <p className="gap">Not available: no PPP estimate is published by the World Bank or the IMF World Economic Outlook.</p>}
      </section>

      <section aria-labelledby="fh-h">
        <h3 id="fh-h">Freedom House <span className="muted small">{fhMeta.label}</span></h3>
        {s?.fh.length ? (
          <>
            {s.fh.length > 1 && <p className="muted">Freedom House assesses these areas separately; no combined score exists.</p>}
            <div className="fh-grid">{s.fh.map((r) => <FhCard key={r.slug} r={r} />)}</div>
          </>
        ) : <p className="gap">Not assessed in Freedom in the World 2025.</p>}
        {s?.fhRelated.length ? (
          <details className="related">
            <summary>Separately assessed territories ({s.fhRelated.length})</summary>
            <div className="fh-grid">{s.fhRelated.map((r) => <FhCard key={r.slug} r={r} compact />)}</div>
          </details>
        ) : null}
        <p className="muted small">Source: <a href={fhMeta.reportUrl} target="_blank" rel="noopener noreferrer">Freedom in the World 2025</a>. Scores as published, including negative component scores.</p>
      </section>

      <section aria-labelledby="rel-h">
        <h3 id="rel-h">{s?.rel ? religionHeading(s.rel.groups) : 'Religious composition'}</h3>
        {s?.rel ? (
          <>
            <ul className="bars">
              {s.rel.groups.filter((g) => g[1] >= 1 || g[0] === 'Religiously unaffiliated').map(([name, pct]) => (
                <li key={name}>
                  <span className="bar-label">{name}</span>
                  <span className="bar" aria-hidden="true"><span style={{ width: `${Math.min(100, pct)}%` }} /></span>
                  <span className="bar-val">{pct.toFixed(1)}%</span>
                </li>
              ))}
            </ul>
            <p className="muted small">
              Estimates for {s.rel.year} ·{' '}
              {s.rel.src === 'pew'
                ? <a href={STATS.religion.url} target="_blank" rel="noopener noreferrer">Pew Research Center</a>
                : <a href={s.rel.url} target="_blank" rel="noopener noreferrer">{s.rel.src}</a>}
              {s.rel.note ? ` · ${s.rel.note}` : ''}
            </p>
          </>
        ) : (
          <p className="gap">Not available: not covered by Pew Research Center’s 2020 estimates (countries under 100,000 people), and no verified official census figure is bundled yet.</p>
        )}
      </section>
    </div>
  );
}
