import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { feature } from 'topojson-client';
import registry from '../../data/registry/destinations.json';
import destinations from '../../src/data/generated/destinations.json';
import geoMeta from '../../src/data/generated/geo-meta.json';
import stats from '../../src/data/generated/stats.json';
import airports from '../../src/data/generated/airports.json';

const topo = JSON.parse(readFileSync('src/data/generated/geometry.topo.json', 'utf8'));
const features = (feature(topo, topo.objects.countries) as unknown as { features: { properties: { gid: string } }[] }).features;
const gids = new Set(features.map((f) => f.properties.gid));
const core = destinations.destinations.filter((d) => d.core);

describe('destination registry and coverage', () => {
  it('has exactly 197 core destinations: 193 UN members + Palestine + Vatican City + Taiwan + Kosovo', () => {
    expect(core).toHaveLength(197);
    expect(destinations.coreCount).toBe(197);
    expect(core.filter((d) => d.status === 'un-member')).toHaveLength(193);
    expect(core.filter((d) => d.status === 'un-observer').map((d) => d.id).sort()).toEqual(['pse', 'vat']);
    expect(core.filter((d) => d.status === 'other').map((d) => d.id).sort()).toEqual(['twn', 'xkx']);
  });

  it('uses unique, stable lowercase ids', () => {
    const ids = core.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]{3}$/);
  });

  it('does not claim an official ISO code for Kosovo', () => {
    const xkx = core.find((d) => d.id === 'xkx')!;
    expect(xkx.isoOfficial).toBe(false);
    expect(core.filter((d) => !d.isoOfficial).map((d) => d.id)).toEqual(['xkx']);
  });

  it.each(['vat', 'mco', 'smr', 'lie', 'and', 'nru', 'tuv', 'plw', 'twn', 'xkx'])('%s is selectable on the globe', (id) => {
    expect(gids.has(id)).toBe(true);
    expect(geoMeta.destinations[id as keyof typeof geoMeta.destinations]).toBeTruthy();
  });

  it('gives microstates and small island states enlarged marker targets', () => {
    for (const id of ['vat', 'mco', 'smr', 'lie', 'and', 'nru', 'tuv', 'plw', 'mdv', 'mlt', 'sgp', 'kna']) {
      expect(geoMeta.destinations[id as keyof typeof geoMeta.destinations].marker, id).toBe(true);
    }
    expect(geoMeta.destinations.fra.marker).toBe(false);
  });

  it('maps every core destination to geometry, camera focus, statistics and airports/gateways', () => {
    for (const d of core) {
      expect(gids.has(d.id), `geometry ${d.id}`).toBe(true);
      const m = geoMeta.destinations[d.id as keyof typeof geoMeta.destinations];
      expect(m, `focus ${d.id}`).toBeTruthy();
      expect(m.focus[0]).toBeGreaterThanOrEqual(-180);
      expect(m.focus[0]).toBeLessThanOrEqual(180);
      expect(Math.abs(m.focus[1])).toBeLessThanOrEqual(90);
      expect(stats.countries[d.id as keyof typeof stats.countries], `stats ${d.id}`).toBeTruthy();
      const s = airports.suggestions[d.id as keyof typeof airports.suggestions] as { all: number; gateways?: unknown[] };
      expect(s.all > 0 || (s.gateways?.length ?? 0) > 0, `airports ${d.id}`).toBe(true);
    }
  });

  it('keeps registry mappings explicit and unique per source', () => {
    for (const key of ['wpp', 'worldBank', 'imf', 'pew', 'ourAirports', 'wikidata'] as const) {
      const vals = registry.destinations.map((d) => d.mappings[key]).filter((v) => v != null);
      expect(new Set(vals.map(String)).size, key).toBe(vals.length);
    }
    const ne = registry.destinations.flatMap((d) => d.mappings.naturalEarth);
    expect(new Set(ne).size).toBe(ne.length);
  });

  it('applies the documented boundary modifications (N. Cyprus → Cyprus, Somaliland → Somalia)', () => {
    expect(registry.destinations.find((d) => d.id === 'cyp')!.mappings.naturalEarth).toEqual(['CYP', 'CYN']);
    expect(registry.destinations.find((d) => d.id === 'som')!.mappings.naturalEarth).toEqual(['SOM', 'SOL']);
    expect(gids.has('t:CYN')).toBe(false);
    expect(gids.has('t:SOL')).toBe(false);
    expect(gids.has('t:SAH')).toBe(true);
    expect(geoMeta.disputedPaths.some((p) => p.name === 'Crimea')).toBe(true);
  });
});
