import { describe, expect, it } from 'vitest';
import citiesFile from '../../src/data/generated/cities.json';
import { CORE_IDS } from '../../src/data/reference';
import {
  capitalsOf, capitalsOutsideTop, cityRanksForAltitude, decodeCities, distanceKm, formatCityPopulation, globeCities,
  largestCities, ordinal, rankPlaces, type CitiesFile, type City,
} from '../../src/shared/cities';

const file = citiesFile as unknown as CitiesFile;
const all = decodeCities(file);
const byName = (id: string, name: string) => all.get(id)!.find((c) => c.name === name)!;

const city = (p: Partial<City> & { name: string }): City => ({ country: 'xxx', lat: 0, lon: 0, pop: 1, cap: 0, rank: 1, ...p });

describe('city helpers', () => {
  it('formats approximate populations', () => {
    expect(formatCityPopulation(12_690_000)).toBe('12.7 million');
    expect(formatCityPopulation(11_034_555)).toBe('11 million');
    expect(formatCityPopulation(1_453_975)).toBe('1.45 million');
    expect(formatCityPopulation(2_000_400)).toBe('2 million');
    expect(formatCityPopulation(648_034)).toBe('648,000');
    expect(formatCityPopulation(64_904)).toBe('64,900');
    expect(formatCityPopulation(1_104)).toBe('1,100');
    expect(formatCityPopulation(0)).toBe('Not available');
  });

  it('writes ordinals', () => {
    expect([1, 2, 3, 4, 9, 11, 12, 13, 20, 21, 22, 23, 101, 111, 112].map(ordinal))
      .toEqual(['1st', '2nd', '3rd', '4th', '9th', '11th', '12th', '13th', '20th', '21st', '22nd', '23rd', '101st', '111th', '112th']);
  });

  it('measures great-circle distance', () => {
    expect(distanceKm({ lat: 51.5074, lon: -0.1278 }, { lat: 48.8566, lon: 2.3522 })).toBeCloseTo(344, -1);
    expect(distanceKm({ lat: 10, lon: 20 }, { lat: 10, lon: 20 })).toBe(0);
  });

  it('folds nearby places into bigger ones, but never a capital', () => {
    const places = [
      { id: 1, lat: 40.71, lon: -74.0, pop: 8_800_000 }, // New York
      { id: 2, lat: 40.65, lon: -73.95, pop: 2_700_000 }, // Brooklyn, 8 km away
      { id: 3, lat: 41.88, lon: -87.63, pop: 2_700_000 }, // Chicago
      { id: 4, lat: 40.75, lon: -74.03, pop: 60_000 }, // a protected capital next door
    ];
    expect(rankPlaces(places).map((p) => p.id)).toEqual([1, 3]);
    expect(rankPlaces(places, 25, new Set([4])).map((p) => p.id)).toEqual([1, 3, 4]);
  });

  it('lists the biggest cities and the capitals outside them', () => {
    const list = [
      city({ name: 'Sydney', rank: 1, pop: 5 }), city({ name: 'Melbourne', rank: 2, pop: 4 }),
      city({ name: 'Canberra', rank: 9, pop: 1, cap: 1 }), city({ name: 'Inside', rank: 1, pop: 1, cap: 1, area: 'Sydney' }),
      city({ name: 'Tiny', rank: 0, pop: 1, cap: 2 }),
    ];
    expect(largestCities(list).map((c) => c.name)).toEqual(['Sydney', 'Melbourne']);
    expect(capitalsOf(list).map((c) => c.name)).toEqual(['Canberra', 'Inside', 'Tiny']);
    expect(capitalsOutsideTop(list).map((c) => c.name)).toEqual(['Canberra', 'Inside', 'Tiny']);
  });

  it('orders globe cities: biggest per country first, then capitals, then the rest', () => {
    const m = new Map([
      ['aaa', [city({ country: 'aaa', name: 'A1', rank: 1, pop: 9 }), city({ country: 'aaa', name: 'A2', rank: 2, pop: 8 }), city({ country: 'aaa', name: 'Acap', rank: 7, pop: 1, cap: 1 })]],
      ['bbb', [city({ country: 'bbb', name: 'B1', rank: 1, pop: 5, cap: 1 }), city({ country: 'bbb', name: 'B3', rank: 3, pop: 2 }), city({ country: 'bbb', name: 'Bseat', rank: 4, pop: 1, cap: 2 })]],
    ]);
    expect(globeCities(m, 'off', 5)).toEqual([]);
    expect(globeCities(m, 'capitals', 5).map((c) => c.name)).toEqual(['B1', 'Acap', 'Bseat']);
    expect(globeCities(m, 'largest', 1).map((c) => c.name)).toEqual(['A1', 'B1', 'Acap']);
    expect(globeCities(m, 'largest', 5).map((c) => c.name)).toEqual(['A1', 'B1', 'Acap', 'A2', 'B3', 'Bseat']);
  });

  it('shows more ranks as the camera comes closer', () => {
    expect(cityRanksForAltitude(2.5)).toBe(1);
    expect(cityRanksForAltitude(1.6)).toBe(2);
    expect(cityRanksForAltitude(1.0)).toBe(3);
    expect(cityRanksForAltitude(0.5)).toBe(5);
  });
});

describe('bundled cities', () => {
  it('covers every destination, each with a capital (Nauru has government offices instead)', () => {
    for (const id of CORE_IDS) {
      const list = all.get(id);
      expect(list?.length, id).toBeGreaterThan(0);
      const caps = capitalsOf(list!);
      if (id === 'nru') expect(caps.map((c) => [c.name, c.cap])).toEqual([['Yaren', 2]]);
      else expect(caps.some((c) => c.cap === 1), id).toBe(true);
    }
  });

  it('keeps rows biggest first with unique ranks, and at most five ranked cities per country', () => {
    for (const [id, list] of all) {
      for (let i = 1; i < list.length; i++) expect(list[i - 1].pop >= list[i].pop, id).toBe(true);
      const top = largestCities(list);
      expect(top.length, id).toBeLessThanOrEqual(5);
      expect(top.map((c) => c.rank), id).toEqual(top.map((_, i) => i + 1));
      for (const c of list) {
        expect(Math.abs(c.lat) <= 90 && Math.abs(c.lon) <= 180, `${id} ${c.name}`).toBe(true);
        expect(c.cap > 0 || c.rank >= 1, `${id} ${c.name}`).toBe(true);
      }
    }
  });

  it('has the well-known cases right', () => {
    expect(largestCities(all.get('aus')!)[0].name).toBe('Sydney');
    expect(byName('aus', 'Canberra')).toMatchObject({ cap: 1 });
    expect(byName('aus', 'Canberra').rank).toBeGreaterThan(5);
    expect(largestCities(all.get('usa')!)[0].name).toBe('New York City');
    expect(largestCities(all.get('nld')!)[0].name).toBe('Amsterdam');
    expect(byName('nld', 'The Hague')).toMatchObject({ cap: 2, role: 'seat of government' });
    expect(largestCities(all.get('pak')!)[0].name).toBe('Karachi');
    expect(largestCities(all.get('sau')!)[0].name).toBe('Riyadh');
    expect(largestCities(all.get('tur')!)[0].name).toBe('Istanbul');
    // A capital inside a much bigger city is described as part of it.
    expect(byName('ind', 'New Delhi')).toMatchObject({ cap: 1, area: 'Delhi' });
    // …but neighbouring cities stay separate.
    expect(byName('mlt', 'Valletta').area).toBeUndefined();
    expect(byName('pse', 'Ramallah')).toMatchObject({ cap: 2, role: 'administrative centre' });
    expect(byName('pse', 'Ramallah').area).toBeUndefined();
    expect(capitalsOf(all.get('zaf')!).map((c) => `${c.name}: ${c.role}`).sort())
      .toEqual(['Bloemfontein: judicial capital', 'Cape Town: legislative capital', 'Pretoria: executive capital']);
    // Bangkok's districts are part of Bangkok.
    expect(all.get('tha')!.some((c) => /Khlong|Krabang|Bang Khae/.test(c.name))).toBe(false);
  });

  it('uses English names, not transliterations with diacritics', () => {
    const names = [...all.values()].flat().map((c) => c.name);
    expect(names).toContain('Cologne');
    expect(names).toContain('Mecca');
    // Arabic-script transliteration marks (ḩ, ḑ, ẕ, ‘ayn) don't belong in English place names.
    expect(names.filter((n) => /[ḩḨḑẕ‘]/.test(n))).toEqual([]);
    expect(names).toContain('Hama');
  });

  it('credits its sources', () => {
    expect(file.sources.map((s) => `${s.name} (${s.license})`)).toEqual(['GeoNames (CC BY 4.0)', 'Wikidata (CC0)']);
    expect(file.version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
