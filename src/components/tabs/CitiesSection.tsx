import { loadCities } from '../../data/reference';
import { useAsync } from '../../lib/hooks';
import { MERGE_KM, capitalsOutsideTop, formatCityPopulation, largestCities, ordinal, type City } from '../../shared/cities';

/** "capital", "seat of government"… for a capital or seat; nothing for other cities. */
function roleOf(c: City): string | null {
  if (!c.cap) return null;
  return c.role ?? 'capital';
}

function Mark({ c }: { c: City }) {
  if (!c.cap) return null;
  return <span className={`city-mark ${c.cap === 1 ? 'cap' : 'seat'}`} aria-hidden="true" />;
}

/** Overview: the country's biggest cities, with the capital marked or added below. */
export function CitiesSection({ id }: { id: string }) {
  const { data, error } = useAsync(loadCities, []);
  const list = data?.byCountry.get(id) ?? [];
  const top = largestCities(list);
  const extra = capitalsOutsideTop(list);
  const heading = top.length > 1 ? 'Biggest cities' : top.length === 1 ? 'Biggest city' : 'Cities';
  if (error) return null;
  return (
    <section aria-labelledby="cities-h" className="cities">
      <h3 id="cities-h">{heading}</h3>
      {!data ? <p className="muted">Loading…</p> : (
        <>
          {top.length > 0 && (
            <ol className="city-list">
              {top.map((c) => (
                <li key={c.name}>
                  <span className="cl-rank">{c.rank}</span>
                  <span className="cl-name"><Mark c={c} /><b>{c.name}</b>{roleOf(c) && <span className="cl-role">{roleOf(c)}</span>}</span>
                  <span className="cl-pop">{formatCityPopulation(c.pop)}</span>
                </li>
              ))}
            </ol>
          )}
          {extra.map((c) => (
            <p key={c.name} className="city-extra">
              <Mark c={c} />
              <span><b>{c.name}</b> · {roleOf(c)}
                {c.area ? <> · part of {c.area}</> : c.rank > 0 ? <> · {ordinal(c.rank)} biggest city</> : null}
                {c.pop > 0 && <> · {formatCityPopulation(c.pop)}</>}
              </span>
            </p>
          ))}
          {list.length === 0 && <p className="gap">No city data for this destination.</p>}
          <p className="muted small">
            People within city limits, from {data.file.sources.map((src, i) => (
              <span key={src.name}>{i > 0 && ' and '}<a href={src.url} target="_blank" rel="noopener noreferrer">{src.name}</a> ({src.license})</span>
            ))}. Sources and years vary, so figures are approximate. Places within {MERGE_KM} km of a bigger city count as part of it.
          </p>
        </>
      )}
    </section>
  );
}
