import { describe, expect, it } from 'vitest';
import destinations from '../../src/data/generated/destinations.json';
import { buildSearchIndex, searchDestinations } from '../../src/lib/search';
import { matchesFilter, sortDestinations } from '../../src/lib/list';
import { normalizeText } from '../../src/lib/text';
import type { Destination } from '../../src/data/types';

const D = destinations.destinations as Destination[];
const index = buildSearchIndex(D);
const top = (q: string) => searchDestinations(index, q)[0]?.id;

describe('country search', () => {
  it.each([
    ['USA', 'usa'], ['United States', 'usa'], ['UK', 'gbr'], ['United Kingdom', 'gbr'],
    ['Turkey', 'tur'], ['Türkiye', 'tur'], ['turkiye', 'tur'], ['Czech Republic', 'cze'], ['Czechia', 'cze'],
    ['Burma', 'mmr'], ['Myanmar', 'mmr'], ['Ivory Coast', 'civ'], ['cote d ivoire', 'civ'], ['Côte d’Ivoire', 'civ'],
    ['holy see', 'vat'], ['Vatican', 'vat'], ['sao tome', 'stp'], ['Taiwan', 'twn'], ['Kosovo', 'xkx'], ['Palestine', 'pse'],
    ['swaziland', 'swz'], ['east timor', 'tls'], ['DRC', 'cod'], ['congo brazzaville', 'cog'],
  ])('%s → %s', (q, id) => {
    expect(top(q)).toBe(id);
  });

  it('is case- and accent-insensitive', () => {
    expect(normalizeText('ÅLAND Ærø ÇAĞ')).toBe('aland aero cag');
    expect(top('MEXICO')).toBe('mex');
    expect(top('méxico')).toBe('mex');
  });

  it('matches ISO codes exactly', () => {
    expect(top('DE')).toBe('deu');
    expect(top('jpn')).toBe('jpn');
  });

  it('suggests while typing (prefixes)', () => {
    const ids = searchDestinations(index, 'ger').map((h) => h.id);
    expect(ids[0]).toBe('deu');
    expect(searchDestinations(index, 'new').map((h) => h.id)).toEqual(expect.arrayContaining(['nzl', 'png']));
  });

  it('returns nothing for empty queries', () => {
    expect(searchDestinations(index, '   ')).toEqual([]);
  });
});

describe('country list sorting and filters', () => {
  const list = [
    { id: 'a', name: 'Alpha' }, { id: 'b', name: 'Bravo' }, { id: 'c', name: 'Charlie' }, { id: 'd', name: 'Delta' },
  ] as Destination[];
  const pops: Record<string, number | null> = { a: 100, b: null, c: 100, d: 5 };
  const popOf = (id: string) => pops[id];

  it('sorts population numerically with missing values last and names as tie-breaker', () => {
    expect(sortDestinations(list, 'pop-desc', popOf).map((d) => d.id)).toEqual(['a', 'c', 'd', 'b']);
    expect(sortDestinations(list, 'pop-asc', popOf).map((d) => d.id)).toEqual(['d', 'a', 'c', 'b']);
  });

  it('sorts alphabetically both ways', () => {
    expect(sortDestinations(list, 'name-desc', popOf).map((d) => d.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(sortDestinations(list, 'name-asc', popOf).map((d) => d.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters by independent visited and want-to-visit flags', () => {
    const both = { id: 'x', visited: true, wantToVisit: true, updatedAt: '' };
    expect(matchesFilter(both, 'visited')).toBe(true);
    expect(matchesFilter(both, 'want')).toBe(true);
    expect(matchesFilter(both, 'unvisited')).toBe(false);
    expect(matchesFilter(undefined, 'unvisited')).toBe(true);
    expect(matchesFilter(undefined, 'all')).toBe(true);
  });
});
