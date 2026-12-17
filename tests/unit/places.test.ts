import { describe, expect, it } from 'vitest';
import provincesFile from '../../src/data/generated/provinces.json';
import provinceShapes from '../../src/data/generated/provinces.topo.json';
import manual from '../../data/manual/china-provinces.json';
import geoMeta from '../../src/data/generated/geo-meta.json';
import {
  PLACE_COUNTRIES, TERRITORY_PLACE, cityIdsOf, decodePlaces, foldPlaceName, isMainPlace, isPlaceId, placeChanges, placeCountry,
  placeProgress, provinceVisited, splitPlaceName, type PlacesFile,
} from '../../src/shared/places';

const file = provincesFile as unknown as PlacesFile;
const china = decodePlaces(file, 'chn')!;
const usa = decodePlaces(file, 'usa')!;
const state = (name: string) => usa.provinces.find((p) => p.name === name)!;
const prov = (name: string) => china.provinces.find((p) => p.name === name)!;
const cityIn = (province: string, name: string) => prov(province).cities.find((c) => c.short === name)!;
const visitedSet = (ids: string[]) => { const s = new Set(ids); return (id: string) => s.has(id); };

describe('place ids', () => {
  it('tells provinces and cities apart from countries', () => {
    expect(isPlaceId('CN-GD')).toBe(true);
    expect(isPlaceId('CN-GD-440300')).toBe(true);
    expect(isPlaceId('CN-XJ-Q139408867')).toBe(true);
    for (const bad of ['chn', 'CN', 'cn-gd', 'CN-GD-', 'CN-GDX', '<CN-GD>', 42, null]) expect(isPlaceId(bad)).toBe(false);
    expect(placeCountry('CN-SC-510100')).toBe('chn');
    expect(placeCountry('US-CA')).toBe('usa');
    expect(placeCountry('DE-BY')).toBeNull();
    expect(placeCountry('jpn')).toBeNull();
  });
});

describe('China’s provinces and cities (bundled data)', () => {
  it('has the 33 tracked province-level divisions, without Taiwan', () => {
    expect(china.provinces).toHaveLength(33);
    const kinds = china.provinces.reduce<Record<string, number>>((n, p) => ({ ...n, [p.kind]: (n[p.kind] ?? 0) + 1 }), {});
    expect(kinds).toEqual({ province: 22, region: 5, municipality: 4, sar: 2 });
    expect(china.provinces.map((p) => p.name)).not.toContain('Taiwan');
    expect(china.provinces.map((p) => p.name)).toEqual([...china.provinces.map((p) => p.name)].sort((a, b) => a.localeCompare(b)));
  });

  it('matches the official number of prefecture-level divisions in every province', () => {
    let total = 0;
    for (const [id, n] of Object.entries(manual.prefectureCounts)) {
      const p = china.provinceById.get(id)!;
      expect(p.cities.filter((c) => c.kind !== 'd').length, p.name).toBe(n);
      total += n;
    }
    expect(total).toBe(333);
    expect(china.cityTotal).toBe(372);
  });

  it('lists cities governed directly by their province', () => {
    expect(prov('Hainan').cities.filter((c) => c.kind === 'd')).toHaveLength(15);
    expect(prov('Hubei').cities.filter((c) => c.kind === 'd').map((c) => c.short).sort()).toEqual(['Qianjiang', 'Shennongjia', 'Tianmen', 'Xiantao']);
    expect(cityIn('Henan', 'Jiyuan').kind).toBe('d');
    expect(cityIn('Xinjiang', 'Shihezi').kind).toBe('d');
  });

  it('puts each province’s capital first', () => {
    const caps: Record<string, string> = {
      Sichuan: 'Chengdu', Guangdong: 'Guangzhou', Tibet: 'Lhasa', Xinjiang: 'Ürümqi', 'Inner Mongolia': 'Hohhot',
      Heilongjiang: 'Harbin', Shaanxi: "Xi'an", Hebei: 'Shijiazhuang', Guangxi: 'Nanning', Yunnan: 'Kunming',
    };
    for (const [p, c] of Object.entries(caps)) {
      expect(prov(p).cities[0].short, p).toBe(c);
      expect(prov(p).cities[0].capital).toBe(true);
    }
    for (const p of china.provinces) {
      if (p.cities.length) expect(p.cities.filter((c) => c.capital), p.name).toHaveLength(1);
    }
  });

  it('counts municipalities and SARs as one city with the province’s own id', () => {
    for (const name of ['Beijing', 'Shanghai', 'Tianjin', 'Chongqing', 'Hong Kong', 'Macau']) {
      const p = prov(name);
      expect(p.cities).toEqual([]);
      expect(cityIdsOf(p)).toEqual([p.id]);
    }
  });

  it('gives every city a unique id inside its province, an English and a Chinese name', () => {
    const ids = new Set<string>();
    for (const p of china.provinces) for (const c of p.cities) {
      expect(c.id.startsWith(`${p.id}-`)).toBe(true);
      expect(isPlaceId(c.id)).toBe(true);
      expect(ids.has(c.id)).toBe(false);
      ids.add(c.id);
      expect(c.name).toMatch(/^[A-ZÜ]/);
      expect(c.zh).toMatch(/[\u4e00-\u9fff]/);
    }
    expect(cityIn('Guangdong', 'Shenzhen').id).toBe('CN-GD-440300');
    expect(cityIn('Tibet', 'Shannan').zh).toBe('山南市');
    expect(cityIn('Shandong', 'Jinan')).toBeTruthy();
    expect(prov('Shandong').cities.map((c) => c.short)).not.toContain('Laiwu'); // merged into Jinan in 2019
  });

  it('has a globe shape for every province and state except those drawn as territories', () => {
    const topo = provinceShapes as unknown as { objects: { provinces: { geometries: { properties: { id: string } }[] } } };
    const shapes = topo.objects.provinces.geometries.map((g) => g.properties.id).sort();
    const drawn = [...china.provinces, ...usa.provinces].filter((p) => p.kind !== 'sar' && p.kind !== 'territory').map((p) => p.id);
    expect(shapes).toEqual(drawn.sort());
    expect(shapes).toHaveLength(31 + 51);
  });

  it('gives every place a label point inside its country and a land area, so big ones get names first', () => {
    const bounds: Record<string, [number, number, number, number]> = { chn: [73, 18, 135, 54], usa: [-180, -15, 180, 72] };
    for (const data of [china, usa]) for (const p of data.provinces) {
      const [w, s, e, n] = bounds[data.country];
      expect(p.label[0], p.name).toBeGreaterThanOrEqual(w);
      expect(p.label[0], p.name).toBeLessThanOrEqual(e);
      expect(p.label[1], p.name).toBeGreaterThanOrEqual(s);
      expect(p.label[1], p.name).toBeLessThanOrEqual(n);
      expect(p.area, p.name).toBeGreaterThan(10);
    }
    const biggest = (d: typeof china, n: number) => [...d.provinces].sort((a, b) => b.area - a.area).slice(0, n).map((p) => p.name);
    expect(biggest(china, 5)).toEqual(['Xinjiang', 'Inner Mongolia', 'Tibet', 'Qinghai', 'Sichuan']);
    expect(biggest(usa, 3)).toEqual(['Alaska', 'Texas', 'California']);
    expect(prov('Ningxia').area).toBeGreaterThan(prov('Shanghai').area);
    // Sichuan's label sits in Sichuan, near Chengdu (30.7°N, 104.1°E).
    expect(Math.abs(prov('Sichuan').label[1] - 30.6)).toBeLessThan(2);
  });

  it('knows which city stands for a single-city place, so the globe shows one name', () => {
    expect(china.provinces.filter((p) => p.sameAs).map((p) => p.sameAs).sort()).toEqual(['Beijing', 'Chongqing', 'Hong Kong', 'Macau', 'Shanghai', 'Tianjin']);
    expect(usa.provinces.filter((p) => p.sameAs).map((p) => [p.id, p.sameAs])).toEqual([['US-DC', 'Washington']]);
    expect(prov('Sichuan').capitalName).toBe('Chengdu');
  });

  it('maps the territories drawn on the globe to their places', () => {
    const territories = geoMeta.territories as Record<string, { sovereign: string | null }>;
    for (const [gid, id] of Object.entries(TERRITORY_PLACE)) {
      const country = placeCountry(id)!;
      expect(territories[gid]?.sovereign, gid).toBe(country);
      expect(decodePlaces(file, country)!.provinceById.get(id)?.kind, id).toMatch(/^(sar|territory)$/);
    }
  });

  it('credits its sources', () => {
    expect(file.sources.map((s) => s.name)).toEqual(['Wikidata', 'Natural Earth']);
  });
});

describe('ticking places', () => {
  const chengdu = cityIn('Sichuan', 'Chengdu');
  const leshan = cityIn('Sichuan', 'Leshan');
  const sichuan = prov('Sichuan');

  it('ticking a city ticks its province and the country', () => {
    expect(placeChanges(china, chengdu.id, true, visitedSet([]))).toEqual([
      { id: chengdu.id, visited: true }, { id: sichuan.id, visited: true }, { id: 'chn', visited: true },
    ]);
    expect(placeChanges(china, leshan.id, true, visitedSet(['chn', sichuan.id, chengdu.id]))).toEqual([{ id: leshan.id, visited: true }]);
  });

  it('ticking a province ticks the country; a municipality is province and city at once', () => {
    expect(placeChanges(china, sichuan.id, true, visitedSet(['chn']))).toEqual([{ id: sichuan.id, visited: true }]);
    expect(placeChanges(china, 'CN-BJ', true, visitedSet([]))).toEqual([{ id: 'CN-BJ', visited: true }, { id: 'chn', visited: true }]);
  });

  it('unticking a city leaves its province; unticking a province clears its cities', () => {
    const v = visitedSet(['chn', sichuan.id, chengdu.id, leshan.id]);
    expect(placeChanges(china, leshan.id, false, v)).toEqual([{ id: leshan.id, visited: false }]);
    expect(placeChanges(china, sichuan.id, false, v)).toEqual([
      { id: sichuan.id, visited: false }, { id: chengdu.id, visited: false }, { id: leshan.id, visited: false },
    ]);
    expect(placeChanges(china, 'CN-XX', true, v)).toEqual([]);
  });

  it('counts progress, with a city making its province visited', () => {
    const v = visitedSet([chengdu.id, 'CN-BJ', 'CN-HK']);
    expect(provinceVisited(sichuan, v)).toBe(true);
    expect(placeProgress(china, v)).toEqual({ provinces: 3, provinceTotal: 33, others: 0, otherTotal: 0, cities: 3, cityTotal: 372 });
  });
});

describe('US states (bundled data)', () => {
  it('has the 50 states, then D.C. and the five inhabited territories, without cities', () => {
    expect(usa.provinces).toHaveLength(56);
    const kinds = usa.provinces.reduce<Record<string, number>>((n, p) => ({ ...n, [p.kind]: (n[p.kind] ?? 0) + 1 }), {});
    expect(kinds).toEqual({ state: 50, district: 1, territory: 5 });
    expect(usa.provinces.filter((p) => !isMainPlace(p)).map((p) => p.name)).toEqual([
      'American Samoa', 'Guam', 'Northern Mariana Islands', 'Puerto Rico', 'U.S. Virgin Islands', 'Washington, D.C.',
    ]);
    expect(usa.cityTotal).toBe(0);
    expect(usa.provinces.every((p) => p.cities.length === 0 && isPlaceId(p.id) && p.id.startsWith('US-'))).toBe(true);
    expect(state('California').capitalName).toBe('Sacramento');
    expect(state('New York').capitalName).toBe('Albany');
    expect(state('Puerto Rico').capitalName).toBe('San Juan');
    expect(usa.provinces.filter((p) => p.kind === 'state').every((p) => p.capitalName)).toBe(true);
    expect(PLACE_COUNTRIES.usa.tab).toBe('States');
  });

  it('ticking a state ticks the United States; progress counts states and the rest apart', () => {
    expect(placeChanges(usa, 'US-CA', true, visitedSet([]))).toEqual([{ id: 'US-CA', visited: true }, { id: 'usa', visited: true }]);
    expect(placeChanges(usa, 'US-CA', false, visitedSet(['usa', 'US-CA']))).toEqual([{ id: 'US-CA', visited: false }]);
    const v = visitedSet(['usa', 'US-CA', 'US-TX', 'US-PR']);
    expect(placeProgress(usa, v)).toEqual({ provinces: 2, provinceTotal: 50, others: 1, otherTotal: 6, cities: 0, cityTotal: 0 });
  });
});

describe('place names', () => {
  it('folds accents, apostrophes and case for search', () => {
    expect(foldPlaceName("Xi'an")).toBe('xian');
    expect(foldPlaceName('Ürümqi')).toBe('urumqi');
    expect(foldPlaceName('Garzê')).toBe('garze');
    expect(foldPlaceName('Hong Kong')).toBe('hongkong');
    expect(foldPlaceName('Washington, D.C.')).toBe('washingtondc');
  });

  it('splits autonomous prefectures and counties into name and kind', () => {
    expect(splitPlaceName('Xishuangbanna Dai Autonomous Prefecture')).toEqual(['Xishuangbanna', 'Dai Autonomous Prefecture']);
    expect(splitPlaceName('Hinggan League')).toEqual(['Hinggan', 'League']);
    expect(splitPlaceName("Ding'an County")).toEqual(["Ding'an", 'County']);
    expect(splitPlaceName('Guilin')).toEqual(['Guilin', '']);
  });
});
