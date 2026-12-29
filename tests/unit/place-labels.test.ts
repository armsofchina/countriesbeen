import { describe, expect, it } from 'vitest';
import type { MultiPolygon, Polygon } from 'geojson';
import { feature } from 'topojson-client';
import type { Topology } from 'topojson-specification';
import shapes from '../../src/data/generated/provinces.topo.json';
import { anchorsIn, bestSpot, coverage, insideRings, nameLayouts, ringsOf, type Box, type Point } from '../../src/lib/placeLabels';

const square: Point[] = [[0, 0], [200, 0], [200, 100], [0, 100]];
const at = (x: number, y: number) => ({ x, y });
const spots = [at(100, 50), at(50, 50), at(100, 80), at(150, 50), at(195, 50)];
const name = { w: 60, h: 13 };

describe('province and state name placement', () => {
  it('finds spots inside every bundled shape', () => {
    const topo = shapes as unknown as Topology;
    const fc = feature(topo, topo.objects.provinces) as unknown as { features: { properties: { id: string }; geometry: Polygon | MultiPolygon }[] };
    for (const f of fc.features) {
      const a = anchorsIn(f.geometry);
      expect(a.length, f.properties.id).toBeGreaterThan(8);
      expect(a.every(([x, y]) => insideRings(x, y, ringsOf(f.geometry))), f.properties.id).toBe(true);
    }
  });

  it('splits long names evenly', () => {
    expect(nameLayouts('Texas')).toEqual(['Texas']);
    expect(nameLayouts('North Dakota')).toEqual(['North Dakota', 'North\nDakota']);
    expect(nameLayouts('Northern Mariana Islands')[1]).toBe('Northern\nMariana Islands');
  });

  it('keeps the usual spot when it is free', () => {
    expect(bestSpot(spots, [name], [square], spots[0], true, () => true)?.anchor).toBe(spots[0]);
  });

  it('moves within the shape when the usual spot is taken or off screen', () => {
    const taken: Box = { x: 70, y: 40, w: 60, h: 20 };
    const free = (b: Box) => !(b.x < taken.x + taken.w && b.x + b.w > taken.x && b.y < taken.y + taken.h && b.y + b.h > taken.y);
    const s = bestSpot(spots, [name], [square], spots[0], true, free)!;
    expect(s.anchor).toBe(spots[2]);
    expect(coverage(s.box, [square])).toBe(1);
    // Only the right part is on screen.
    expect(bestSpot(spots, [name], [square], spots[0], true, (b) => b.x > 110)?.anchor).toBe(spots[3]);
  });

  it('never moves a name off its shape, and gives up when nothing fits', () => {
    expect(bestSpot([at(100, 50), at(205, 50)], [name], [square], at(100, 50), true, (b) => b.x > 160)).toBeNull();
    expect(bestSpot(spots, [name], [square], spots[0], true, () => false)).toBeNull();
  });

  it('uses two lines when one spills over the border', () => {
    const narrow: Point[] = [[70, 0], [130, 0], [130, 100], [70, 100]];
    expect(bestSpot([at(100, 50)], [{ w: 90, h: 13 }, { w: 50, h: 24 }], [narrow], at(100, 50), true, () => true)?.layout).toBe(1);
    // A small state keeps its name even though it spills over.
    expect(bestSpot([at(100, 50)], [{ w: 90, h: 13 }], [narrow], at(100, 50), true, () => true)?.layout).toBe(0);
  });
});
