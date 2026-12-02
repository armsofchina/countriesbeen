/**
 * Builds the bundled globe geometry from Natural Earth 1:50m (v5.1.2):
 *  - applies the documented modifications in data/manual/geometry-modifications.json
 *  - maps every polygon to a destination id (or a non-destination territory)
 *  - simplifies for mobile rendering while keeping small shapes
 *  - computes camera focus points, extents and microstate markers
 *  - extracts disputed-area outlines for a distinct dashed overlay
 *
 * Outputs: src/data/generated/geometry.topo.json, src/data/generated/geo-meta.json
 */
import { join } from 'node:path';
// @ts-expect-error mapshaper ships no type declarations
import mapshaper from 'mapshaper';
import { geoArea, geoCentroid, geoDistance, geoContains } from 'd3-geo';
import type { Feature, FeatureCollection, MultiPolygon, Polygon, Position } from 'geojson';
import { feature as topoFeature } from 'topojson-client';
import {
  MANUAL, GENERATED, download, readJson, writeJson, readRegistry, today,
} from './lib.ts';
import { SOURCES } from './sources.ts';

type Props = Record<string, unknown>;
const EARTH_KM2 = 4 * Math.PI * 6371.0088 ** 2;
const RAD = 180 / Math.PI;

interface Mods {
  reassignAreas: { neBrkA3: string; name: string; to: string }[];
  mergeFeatures: { neAdm0A3: string; into: string }[];
  disputedOverlay: { exclude: string[] };
}
interface FocusOverride { focus: [number, number]; radius: number }

const TERRITORY_NOTES: Record<string, string> = {
  SAH: 'Non-self-governing territory on the UN list; status disputed. Not one of the 197 destinations.',
  ATA: 'Governed under the Antarctic Treaty System. Not one of the 197 destinations.',
  KAS: 'Siachen Glacier area, claimed by India and Pakistan. Not one of the 197 destinations.',
  ATF: 'French Southern and Antarctic Lands (overseas territory of France).',
};

function polygonsOf(geom: Polygon | MultiPolygon): Position[][][] {
  return geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;
}

async function main() {
  const registry = readRegistry();
  const mods = readJson<Mods>(join(MANUAL, 'geometry-modifications.json'));
  const focusOverrides = readJson<Record<string, FocusOverride>>(join(MANUAL, 'focus-overrides.json'));

  const countries = readJson<FeatureCollection<Polygon | MultiPolygon, Props>>(
    await download(SOURCES.ne50countries.url, SOURCES.ne50countries.file),
  );
  const disputed = readJson<FeatureCollection<Polygon | MultiPolygon, Props>>(
    await download(SOURCES.ne50disputed.url, SOURCES.ne50disputed.file),
  );

  // NE ADM0_A3 -> destination id
  const neToDest = new Map<string, string>();
  for (const d of registry.destinations) for (const c of d.mappings.naturalEarth) neToDest.set(c, d.id);
  for (const m of mods.mergeFeatures) neToDest.set(m.neAdm0A3, m.into);

  // SOVEREIGNT name -> destination id (from each destination's primary NE feature)
  const sovToDest = new Map<string, string>();
  const neProps = new Map<string, Props>();
  for (const f of countries.features) neProps.set(String(f.properties.ADM0_A3), f.properties);
  for (const d of registry.destinations) {
    const p = neProps.get(d.mappings.naturalEarth[0]);
    if (p) sovToDest.set(String(p.SOVEREIGNT), d.id);
  }

  // 1. Tag country features with gid (destination id or t:<ADM0_A3>)
  const territories: Record<string, { name: string; sovereign: string | null; note: string | null }> = {};
  for (const f of countries.features) {
    const a3 = String(f.properties.ADM0_A3);
    const dest = neToDest.get(a3);
    if (dest) {
      f.properties = { gid: dest };
    } else {
      const gid = `t:${a3}`;
      const sov = sovToDest.get(String(f.properties.SOVEREIGNT)) ?? null;
      territories[gid] = {
        name: String(f.properties.NAME_EN ?? f.properties.NAME),
        sovereign: sov && sov !== 'xx' ? sov : null,
        note: TERRITORY_NOTES[a3] ?? null,
      };
      f.properties = { gid };
    }
  }

  // 2. Reassignment pieces cut from the disputed-areas layer
  const pieces: FeatureCollection = { type: 'FeatureCollection', features: [] };
  for (const r of mods.reassignAreas) {
    const src = disputed.features.find((f) => f.properties.BRK_A3 === r.neBrkA3);
    if (!src) throw new Error(`Disputed area ${r.neBrkA3} not found`);
    pieces.features.push({ type: 'Feature', properties: { gid: r.to }, geometry: src.geometry });
  }

  // 3. Erase pieces from countries, add them back with new owner, dissolve by gid, simplify.
  const out = await mapshaper.applyCommands(
    [
      '-i countries.json name=countries',
      '-i pieces.json name=pieces',
      '-erase pieces target=countries',
      '-merge-layers target=countries,pieces force name=world',
      '-dissolve gid target=world',
      '-simplify 18% keep-shapes target=world',
      '-clean target=world allow-overlaps',
      '-o world.json format=geojson precision=0.0001 target=world',
    ].join(' '),
    { 'countries.json': countries, 'pieces.json': pieces },
  );
  const world = JSON.parse(out['world.json'].toString()) as FeatureCollection<Polygon | MultiPolygon, Props>;

  // Re-run topology build for the bundled TopoJSON (shared borders, quantized).
  const topoOut = await mapshaper.applyCommands(
    '-i world.json name=countries -o geometry.topo.json format=topojson quantization=100000',
    { 'world.json': world },
  );
  const topo = JSON.parse(topoOut['geometry.topo.json'].toString());

  // 4. Per-destination camera metadata
  const destMeta: Record<string, {
    focus: [number, number]; radius: number; areaKm2: number; marker: boolean; parts: number;
  }> = {};
  // Use the decoded TopoJSON (d3 spherical winding) — exactly what the client renders.
  const decoded = topoFeature(topo, topo.objects.countries) as unknown as FeatureCollection<Polygon | MultiPolygon, Props>;
  const featureByGid = new Map(decoded.features.map((f) => [String(f.properties.gid), f]));
  const missing: string[] = [];
  for (const d of registry.destinations) {
    const f = featureByGid.get(d.id);
    if (!f) {
      missing.push(d.id);
      continue;
    }
    const polys = polygonsOf(f.geometry);
    const parts = polys.map((coords) => {
      const g: Polygon = { type: 'Polygon', coordinates: coords };
      return { g, area: 0 };
    });
    // geoArea returns steradians; convert to km² (sphere area 4π sr)
    for (const p of parts) p.area = (geoArea(p.g) / (4 * Math.PI)) * EARTH_KM2;
    const total = parts.reduce((s, p) => s + p.area, 0);
    const largest = Math.max(...parts.map((p) => p.area));
    const main = parts.filter((p) => p.area >= 0.2 * total || p.area === largest);
    const mainGeom: MultiPolygon = { type: 'MultiPolygon', coordinates: main.map((p) => p.g.coordinates) };
    let focus = geoCentroid(mainGeom) as [number, number];
    // If the centroid falls outside a single-part shape (crescents), use NE's label point.
    const label = neProps.get(d.mappings.naturalEarth[0]);
    if (main.length === 1 && !geoContains(mainGeom, focus) && label) {
      focus = [Number(label.LABEL_X), Number(label.LABEL_Y)];
    }
    let radius = 0;
    for (const p of main) for (const ring of p.g.coordinates) for (const pt of ring) {
      radius = Math.max(radius, geoDistance(focus, pt as [number, number]) * RAD);
    }
    radius = Math.min(Math.max(radius, 0.15), 60);
    const ov = focusOverrides[d.id];
    if (ov) {
      focus = ov.focus;
      radius = ov.radius;
    }
    const marker = total < 3000 || largest < 1200;
    destMeta[d.id] = {
      focus: [Number(focus[0].toFixed(4)), Number(focus[1].toFixed(4))],
      radius: Number(radius.toFixed(2)),
      areaKm2: Math.round(total),
      marker,
      parts: parts.length,
    };
  }
  if (missing.length) throw new Error(`No geometry for destinations: ${missing.join(', ')}`);

  // 5. Disputed overlay outlines
  const overlay = disputed.features.filter((f) => !mods.disputedOverlay.exclude.includes(String(f.properties.BRK_A3)));
  // Simplify the overlay polygons (keeping attributes), then turn their rings into
  // named dashed paths. (mapshaper's -lines drops attributes on shared arcs.)
  const simplified = await mapshaper.applyCommands(
    '-i disputed.json name=disputed -simplify 20% keep-shapes -o out.json format=geojson precision=0.001',
    {
      'disputed.json': {
        type: 'FeatureCollection',
        features: overlay.map((f) => ({
          type: 'Feature',
          geometry: f.geometry,
          properties: { name: String(f.properties.BRK_NAME).trim(), note: String(f.properties.NOTE_BRK ?? '') },
        })),
      },
    },
  );
  const overlayFc = JSON.parse(simplified['out.json'].toString()) as FeatureCollection<Polygon | MultiPolygon, { name: string; note: string }>;
  const disputedPaths: { name: string; note: string; coords: [number, number][] }[] = [];
  for (const f of overlayFc.features) {
    for (const poly of polygonsOf(f.geometry)) {
      const ring = poly[0];
      if (!ring || ring.length < 3) continue;
      disputedPaths.push({
        name: f.properties.name,
        note: f.properties.note && f.properties.note !== 'None' ? f.properties.note : '',
        coords: ring.map((p) => [Number(p[0].toFixed(3)), Number(p[1].toFixed(3))] as [number, number]),
      });
    }
  }
  // Area labels for the overlay (one per disputed area, at its centroid)
  const disputedAreas = overlay.map((f) => ({
    name: String(f.properties.BRK_NAME).trim(),
    note: String(f.properties.NOTE_BRK ?? '').replace(/^None$/, ''),
    at: (geoCentroid(f as Feature<Polygon | MultiPolygon>) as number[]).map((v) => Number(v.toFixed(3))),
  }));

  writeJson(join(GENERATED, 'geometry.topo.json'), topo, false);
  writeJson(join(GENERATED, 'geo-meta.json'), {
    version: today(),
    source: {
      name: 'Natural Earth 1:50m Admin 0 – Countries, with documented modifications',
      version: 'v5.1.2',
      url: 'https://www.naturalearthdata.com/downloads/50m-cultural-vectors/',
      license: 'Public domain',
      modificationsFile: 'data/manual/geometry-modifications.json',
      simplification: 'mapshaper Visvalingam 18% (keep-shapes), quantized TopoJSON 1e5',
      disclaimer: 'Boundaries follow a convention informed by UN cartography with documented modifications to Natural Earth. Not endorsed by the United Nations.',
    },
    destinations: destMeta,
    territories,
    disputedPaths,
    disputedAreas,
  }, false);
  const nVerts = world.features.reduce((s, f) => s + polygonsOf(f.geometry).flat().reduce((a, r) => a + r.length, 0), 0);
  console.log(`Geometry: ${world.features.length} features, ${nVerts} vertices; ${Object.keys(territories).length} territories; ${disputedPaths.length} disputed paths`);
  console.log(`Markers: ${Object.entries(destMeta).filter(([, m]) => m.marker).map(([id]) => id).join(' ')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
