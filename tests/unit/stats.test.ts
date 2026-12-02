import { describe, expect, it } from 'vitest';
import stats from '../../src/data/generated/stats.json';
import destinations from '../../src/data/generated/destinations.json';
import { parseFreedomHouse } from '../../scripts/data/fh-parse.ts';
import { religionHeading } from '../../src/components/tabs/Overview';

type S = { pop: number | null; popRank?: number; gdp: { v: number; y: number; src: string; est: boolean } | null; ppp: { v: number; y: number; src: string; est: boolean } | null; fh: { name: string; score: number; pr: number | null; cl: number | null; status: string; url: string }[]; rel: { year: number; groups: [string, number][] } | null };
const C = stats.countries as unknown as Record<string, S>;
const core = destinations.destinations.filter((d) => d.core).map((d) => d.id);

describe('population and ranking', () => {
  it('uses one WPP release and one reference year', () => {
    expect(stats.population.source).toBe('UN World Population Prospects 2024');
    expect(stats.population.year).toBe(2025);
  });

  it('ranks the 197 destinations by bundled population, 1..N without gaps', () => {
    const ranked = core.filter((id) => C[id].pop != null).sort((a, b) => C[a].popRank! - C[b].popRank!);
    expect(stats.population.rankDenominator).toBe(ranked.length);
    ranked.forEach((id, i) => expect(C[id].popRank).toBe(i + 1));
    for (let i = 1; i < ranked.length; i++) expect(C[ranked[i - 1]].pop!).toBeGreaterThanOrEqual(C[ranked[i]].pop!);
    expect(C.ind.popRank).toBe(1);
    expect(C.vat.popRank).toBe(197);
  });
});

describe('GDP per capita', () => {
  it('prefers the World Bank and uses the IMF only as a labelled fallback', () => {
    expect(C.usa.gdp?.src).toBe('wb');
    expect(C.twn.gdp?.src).toBe('imf');
    expect(C.twn.gdp?.est).toBe(true);
  });
  it('shows unavailable values honestly', () => {
    expect(C.vat.gdp).toBeNull();
    expect(C.prk.gdp).toBeNull();
  });
});

describe('GDP per capita, PPP', () => {
  it('is a separate figure in current international dollars', () => {
    expect(stats.gdpPpp.indicator).toBe('NY.GDP.PCAP.PP.CD');
    expect(stats.gdpPpp.unit).toBe('current international $');
    // The international dollar has US purchasing power, so the US values coincide.
    expect(C.usa.ppp?.v).toBe(C.usa.gdp?.v);
    expect(C.ind.ppp!.v).toBeGreaterThan(C.ind.gdp!.v * 2);
  });
  it('prefers the World Bank and uses the IMF only as a labelled fallback', () => {
    expect(C.ind.ppp?.src).toBe('wb');
    expect(C.twn.ppp).toMatchObject({ src: 'imf', est: true });
  });
  it('shows unavailable values honestly', () => {
    expect(C.vat.ppp).toBeNull();
    expect(C.prk.ppp).toBeNull();
  });
});

describe('Freedom House 2025', () => {
  it('shows separate West Bank and Gaza Strip assessments for Palestine, never a combined score', () => {
    expect(C.pse.fh.map((r) => r.name)).toEqual(['West Bank', 'Gaza Strip']);
    for (const r of C.pse.fh) expect(r.url).toMatch(/freedom-world\/2025$/);
  });
  it('marks Vatican City as not assessed', () => {
    expect(C.vat.fh).toEqual([]);
  });
  it('preserves negative component scores', () => {
    const negatives = Object.values(C).flatMap((c) => c.fh).filter((r) => (r.pr ?? 0) < 0);
    expect(negatives.length).toBeGreaterThan(0);
  });
  it('reads only the edition-specific scorecard, not the current-edition sidebar widget', () => {
    const html = `<html><head><title>Testland: Freedom in the World 2025 Country Report | Freedom House</title></head><body>
      <div class="scorecard fiw 2025"><div class="header"><div class="title-wrapper"><h2 class="scorecard-header medium-text">Testland<span class="territory">*</span></h2>
      <div class="country-status status-partly-free">Partly Free</div></div><div class="score-wrapper"><div class="country-score">44</div><div class="country-score-max">100</div></div></div>
      <table class="score-details"><tr><td class="country-status"><span class="score-code">PR</span></td><td class="country-score"><span class="country-score-actual">-1</span><span class="country-score-max">40</span></td></tr>
      <tr><td class="country-status"><span class="score-code">CL</span></td><td class="country-score"><span class="country-score-actual">45</span></td></tr></table>
      <div class="score-previous-year"><div class="country-score"><span class="country-score-actual">40</span></div></div></div>
      <aside>Global Freedom Score 71 100 free</aside></body></html>`;
    const r = parseFreedomHouse(html, 'testland');
    expect(r).toMatchObject({ name: 'Testland', status: 'Partly Free', score: 44, pr: -1, cl: 45, territory: true });
  });
  it('rejects pages that are not the 2025 edition', () => {
    expect(() => parseFreedomHouse('<title>Testland: Freedom in the World 2026</title><div class="scorecard fiw 2026"></div>', 'x')).toThrow();
  });
});

describe('religious composition', () => {
  it('uses Pew 2020 observation year', () => {
    expect(C.fra.rel?.year).toBe(2020);
  });
  it('uses "Majority religion" only above 50%', () => {
    expect(religionHeading([['Christians', 64], ['Religiously unaffiliated', 30]])).toBe('Majority religion');
    expect(religionHeading([['Christians', 46.5], ['Religiously unaffiliated', 42.6]])).toMatch(/no religious majority/);
    expect(religionHeading([['Christians', 50], ['Muslims', 50]])).toMatch(/no religious majority/);
  });
  it('leaves uncovered microstates unavailable rather than inventing values', () => {
    for (const id of ['vat', 'mco', 'smr', 'lie', 'and', 'tuv', 'nru', 'plw']) expect(C[id].rel, id).toBeNull();
  });
});
