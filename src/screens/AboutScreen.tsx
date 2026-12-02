import { CORE_COUNT, DEST_BY_ID, GEO_META, REGISTRY_VERSION, STATS, loadAttractions, loadSources } from '../data/reference';
import { useAsync } from '../lib/hooks';
import { MethodNote } from '../components/tabs/Places';

const FIELD_LABEL: Record<string, string> = {
  population: 'Population', gdp: 'GDP per capita', gdpPpp: 'GDP per capita, PPP', freedomHouse: 'Freedom House 2025',
  religion: 'Religious composition', attractions: 'Attractions',
};

export function AboutScreen() {
  const sources = useAsync(loadSources, []);
  const attractions = useAsync(loadAttractions, []);
  const gapsByField = new Map<string, { id: string; reason: string }[]>();
  for (const g of sources.data?.gaps ?? []) {
    const list = gapsByField.get(g.field) ?? [];
    list.push(g);
    gapsByField.set(g.field, list);
  }
  return (
    <div className="screen about">
      <header className="screen-head">
        <p className="eyebrow">Methods &amp; sources</p>
        <h1>About Country Tracker</h1>
      </header>

      <section>
        <h2>How the {CORE_COUNT} destinations are counted</h2>
        <p>The default list has <b>193 UN member states</b>, plus <b>Palestine</b> and the <b>Holy See</b> (both UN observer states; the Holy See is represented as the travel destination <b>Vatican City</b>), plus <b>Taiwan</b> and <b>Kosovo</b>. That makes {CORE_COUNT}.</p>
        <p className="small">Dependent territories (for example Greenland, Hong Kong or Puerto Rico), Western Sahara and Antarctica are drawn on the globe but are not counted. The registry uses stable internal IDs, so optional destinations can be added later without silently changing the core count. Registry version {REGISTRY_VERSION}.</p>
      </section>

      <section>
        <h2>Map and boundaries</h2>
        <p className="small">{GEO_META.source.name} ({GEO_META.source.version}, {GEO_META.source.license}). {GEO_META.source.simplification}.</p>
        <p className="small"><b>{GEO_META.source.disclaimer}</b></p>
        {sources.data && (
          <ul className="small">
            {sources.data.geometryModifications.reassignAreas.map((m) => <li key={m.name}><b>{m.name}:</b> {m.basis}</li>)}
            {sources.data.geometryModifications.mergeFeatures.map((m) => <li key={m.neAdm0A3}>{m.basis}</li>)}
            {sources.data.geometryModifications.separateDestinations.map((m) => <li key={m.id}>{m.basis}</li>)}
            <li>{sources.data.geometryModifications.disputedOverlay.rendering}</li>
          </ul>
        )}
      </section>

      <section>
        <h2>Statistics</h2>
        <ul className="small">
          <li><b>Population:</b> {STATS.population.source}, {STATS.population.year} {STATS.population.variant.toLowerCase()}. Ranks are computed from these values across the {STATS.population.rankDenominator} destinations and do not change with list filters.</li>
          <li><b>GDP per capita:</b> nominal, current US$. {STATS.gdp.wb.name} ({STATS.gdp.indicator}), latest reported year; {STATS.gdp.imf.name} where the World Bank has no value (labelled as a possible estimate). Retrieved {STATS.gdp.retrieved}.</li>
          <li><b>GDP per capita, PPP:</b> current international $, shown separately from the nominal figure. World Bank ({STATS.gdpPpp.indicator}), latest reported year; {STATS.gdpPpp.imf.name} only where the World Bank has no value.</li>
          <li><b>Freedom House:</b> Freedom in the World 2025 (assesses 2024), read from each 2025 country report’s own scorecard. Palestine shows separate West Bank and Gaza Strip assessments. {STATS.freedomHouse.terms}</li>
          <li><b>Religion:</b> {STATS.religion.name}. “Majority religion” is used only above 50%.</li>
        </ul>
      </section>

      <section>
        <h2>Attractions</h2>
        {attractions.data ? <MethodNote data={attractions.data} /> : <p className="muted small">Loading…</p>}
      </section>

      <section>
        <h2>Sources and licences</h2>
        <ul className="small sources">
          {sources.data?.sources.map((s) => (
            <li key={s.key}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.name}</a> — {s.license}</li>
          ))}
          <li>Airport directory: OurAirports (public domain); timezones derived offline from coordinates.</li>
          <li>Flight results: Google Flights via the configured third-party provider (SearchApi or SerpApi), only when online and configured.</li>
        </ul>
      </section>

      <section>
        <h2>Known data gaps</h2>
        <p className="small">These are source gaps (the source has no value), not missing imports. Values are never filled in by guesswork.</p>
        {[...gapsByField.entries()].map(([field, list]) => (
          <details key={field}>
            <summary>{FIELD_LABEL[field] ?? field} ({list.length})</summary>
            <ul className="small">{list.map((g) => <li key={g.id + g.reason}><b>{DEST_BY_ID.get(g.id)?.name ?? g.id}:</b> {g.reason}</li>)}</ul>
          </details>
        ))}
      </section>

      <section>
        <h2>Your data and this website address</h2>
        <p className="small">Travel records, your home airport and preferences are saved in this browser for this exact website address (origin). If the app moves to a new address, records do not move automatically: download a backup first and restore it at the new address.</p>
      </section>
    </div>
  );
}
