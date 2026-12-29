/**
 * Stationary, manually controlled 3D globe (WebGL via three.js / react-globe.gl).
 *
 * Motion rules: no auto-rotation, no idle spin, no resume timers. The camera only
 * moves when the user drags/pinches/scrolls, presses a zoom or reset control, or
 * explicitly selects a country (one short transition that then stops).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import { MeshPhongMaterial, Color, type PerspectiveCamera } from 'three';
import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { feature as topoFeature } from 'topojson-client';
import { GEO_META, DEST_BY_ID, loadCities, loadPlaces, loadProvinceShapes } from '../data/reference';
import { TRACK, fillFor, partFillFor, selectedFillFor, statusOf, STATUS_LABEL } from '../lib/colors';
import { PLACE_COUNTRIES, TERRITORY_PLACE, placeCountry, provinceVisited, type CountryPlaces, type Province } from '../shared/places';
import { HOME_POV, MAX_ALTITUDE, MIN_ALTITUDE, clamp, focusPov, homePov, markerRadius } from '../lib/geo';
import { anchorsIn, bestSpot, nameLayouts, ringsOf, type Point } from '../lib/placeLabels';
import type { TravelRecord } from '../lib/db';
import { IconMinus, IconPlus, IconReset } from './Icons';
import { LabelToggle } from './LabelToggle';
import { CitiesToggle } from './CitiesToggle';
import { TOP_CITIES, cityRanksForAltitude, globeCities, type CapitalKind, type City, type CityMode } from '../shared/cities';

export type CountryFeature = Feature<Polygon | MultiPolygon, { gid: string }>;
/** A province or state drawn over its country; clicks and hovers act on the country (gid). */
type ProvinceFeature = Feature<Polygon | MultiPolygon, { gid: string; province?: string }>;
interface PlaceLayers { byCountry: Map<string, CountryPlaces>; features: Map<string, ProvinceFeature[]>; spots: Map<string, PlaceSpots> }
/** For a place's name: spots inside its shape and the shape's outline ([lon, lat]). */
interface PlaceSpots { anchors: Point[]; rings: Point[][] }

/** Zoomed in closer than radius × this (China ≈ 1.9), a country's province or state names replace its own. */
const ZOOM_PER_RADIUS = 0.075;
/** Province data loads once the camera comes this close (or a place is ticked). */
const PLACES_LOAD_ALTITUDE = 2.4;
/** A province gets its name once it spans this many pixels on screen… */
const MIN_PLACE_PX = 16;
/** …or at the closest zoom, whatever its size. */
const CLOSEST_ALTITUDE = 0.3;
/** Chinese names under the English ones from this close. */
const ZH_ALTITUDE = 0.7;
/** Letter spacing of province names (0.12em at 9.5px). */
const PLACE_TRACKING = 1.14;
/** Hover tips need a pointer that hovers: on touch screens they'd stay behind after a tap. */
const HAS_HOVER = typeof window === 'undefined' || !window.matchMedia || window.matchMedia('(hover: hover)').matches;

export interface FocusRequest {
  id: string;
  seq: number;
  /** Fraction of the viewport the details sheet will cover once open (mobile). */
  sheetFraction: number;
}

interface Props {
  features: CountryFeature[];
  travel: Record<string, TravelRecord>;
  selectedId: string | null;
  focus: FocusRequest | null;
  visible: boolean;
  /** A full-screen page covers the globe: stop drawing it once the camera has settled. */
  covered?: boolean;
  reducedMotion: boolean;
  showDisputed: boolean;
  onSelect: (id: string) => void;
  onTerritory: (gid: string) => void;
  onFailure: (reason: string) => void;
  /** Vertical space taken by overlays when sizing the home view (defaults suit the full-screen globe). */
  reservedHeight?: number;
  /** Only the main globe exposes the test/diagnostic hook. */
  exposeTestHook?: boolean;
  /** Show country names (HTML labels that hide behind the globe). */
  showLabels?: boolean;
  onToggleLabels?: () => void;
  /** Cities on the globe: off, capitals, or each country's biggest cities. */
  cityMode?: CityMode;
  onCityMode?: (mode: CityMode) => void;
}

interface MarkerDatum {
  id: string;
  lat: number;
  lng: number;
  ring: boolean;
}

// Deep, slightly glossy ocean: a soft specular sheen gives the sphere visible depth.
/** Covered by a page, keep drawing this long so a camera move (900 ms) can finish first. */
const COVERED_PAUSE_MS = 1400;

/** Destinations ordered by land area: big countries get names first when zoomed out. */
const BY_AREA = Object.entries(GEO_META.destinations).sort((a, b) => b[1].areaKm2 - a[1].areaKm2).map(([id]) => id);
const AREA_RANK = new Map(BY_AREA.map((id, i) => [id, i]));
interface LabelDatum {
  id: string; lat: number; lng: number; name: string; big: boolean; sel: boolean;
  /** Set for a city: 0 = city, 1 = capital, 2 = other official seat. */
  city?: CapitalKind;
  /** Set for a province or state: its Chinese name (closest zoom) and whether it's visited. */
  place?: { zh: string | null; on: boolean };
}
/** Most city labels placed at once (the overlap check usually stops well before). */
const MAX_CITY_LABELS = 160;
const measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
const widthCache = new Map<string, number>();
/** Rendered width of a label, measured with the same font as the CSS. */
function measureLabel(text: string, px: number, weight = 600): number {
  const key = `${px}|${weight}|${text}`;
  let w = widthCache.get(key);
  if (w == null) {
    if (measureCtx) {
      measureCtx.font = `${weight} ${px}px "Inter Variable", Inter, system-ui, sans-serif`;
      w = measureCtx.measureText(text).width + text.length * 0.2;
    } else w = text.length * px * 0.6;
    widthCache.set(key, w);
  }
  return w;
}

/** Upper bound on candidate names at a given camera altitude (collision culling trims further). */
export function labelCount(altitude: number): number {
  return altitude >= 2.6 ? 60 : altitude >= 1.8 ? 90 : altitude >= 1.1 ? 130 : altitude >= 0.6 ? 170 : BY_AREA.length;
}

// Matte ocean: low specular so the globe reads as an atlas, not glass.
const OCEAN = new MeshPhongMaterial({ color: new Color(TRACK.ocean), emissive: new Color('#06121c'), specular: new Color('#1a3044'), shininess: 6 });

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export default function GlobeView(props: Props) {
  const { features, travel, selectedId, focus, visible, covered = false, reducedMotion, showDisputed, onSelect, onTerritory, onFailure, reservedHeight, exposeTestHook = true, showLabels = false, onToggleLabels, cityMode = 'off', onCityMode } = props;
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [altitude, setAltitude] = useState(HOME_POV.altitude);
  const [chooser, setChooser] = useState<{ x: number; y: number; ids: string[] } | null>(null);
  const altRef = useRef(HOME_POV.altitude);
  const sizeRef = useRef({ w: 0, h: 0 });
  const readyRef = useRef(false);
  const pendingFocus = useRef<FocusRequest | null>(null);
  sizeRef.current = size;

  // Size to container
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      // Hidden (another screen is showing): keep the globe mounted and its camera untouched.
      if (width < 1 || height < 1) return;
      setSize({ w: Math.round(width), h: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Suspend rendering when hidden (other screen, background tab) or covered by a full-screen
  // page, so scrolling that page stays smooth. Covered, it waits for camera moves to finish.
  useEffect(() => {
    const g = globeRef.current;
    if (!g) return;
    let timer = 0;
    const apply = () => {
      window.clearTimeout(timer);
      if (!visible || document.visibilityState !== 'visible') g.pauseAnimation();
      else if (!covered) g.resumeAnimation();
      else {
        g.resumeAnimation();
        timer = window.setTimeout(() => g.pauseAnimation(), COVERED_PAUSE_MS);
      }
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', apply);
    };
  }, [visible, covered, focus]);

  const onReady = useCallback(() => {
    const g = globeRef.current;
    if (!g) return;
    const controls = g.controls();
    controls.autoRotate = false;
    controls.enablePan = false;
    // No inertia: the globe stops the moment the user lifts their finger or mouse.
    controls.enableDamping = false;
    controls.minDistance = 100 * (1 + MIN_ALTITUDE);
    controls.maxDistance = 100 * (1 + MAX_ALTITUDE);
    controls.zoomSpeed = 0.9;
    controls.rotateSpeed = clamp(HOME_POV.altitude * 0.35, 0.08, 1);
    // globe.gl's near plane (0.05) leaves too little depth precision: borders 0.01 above the
    // land break up into dashes. The camera never comes closer than 9 units to anything.
    const camera = g.camera() as PerspectiveCamera;
    camera.near = 1;
    camera.updateProjectionMatrix();
    const renderer = g.renderer();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      onFailure('The 3D view lost its graphics context.');
    });
    const home = homePov(sizeRef.current.w, sizeRef.current.h, reservedHeight);
    g.pointOfView(home, 0);
    altRef.current = home.altitude;
    setAltitude(home.altitude);
    readyRef.current = true;
    labelHook.current();
    if (!visible) g.pauseAnimation();
    // A selection that arrived before the globe was ready (e.g. a deep link).
    const pending = pendingFocus.current;
    pendingFocus.current = null;
    if (pending) {
      const meta = GEO_META.destinations[pending.id];
      if (meta) g.pointOfView(focusPov(meta.focus, meta.radius, { width: sizeRef.current.w, height: sizeRef.current.h, sheetFraction: pending.sheetFraction }), reducedMotion ? 0 : 900);
    }
    // Test/diagnostic hook: lets automated tests confirm the camera is stationary.
    if (exposeTestHook) (window as unknown as { __countryTracker?: object }).__countryTracker = {
      pointOfView: () => g.pointOfView(),
      /** Moves the camera at once (tests and screenshots). */
      setPointOfView: (pov: { lat: number; lng: number; altitude: number }) => g.pointOfView(pov, 0),
      screenCoords: (lat: number, lng: number) => g.getScreenCoords(lat, lng),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onFailure, visible]);

  const handleZoom = useCallback((pov: { altitude: number }) => {
    const g = globeRef.current;
    if (g) g.controls().rotateSpeed = clamp(pov.altitude * 0.35, 0.06, 1);
    // Rescale markers only on meaningful zoom changes to avoid re-render storms.
    if (Math.abs(pov.altitude - altRef.current) / altRef.current > 0.15) {
      altRef.current = pov.altitude;
      setAltitude(pov.altitude);
    }
    setChooser(null);
    labelHook.current();
  }, []);
  const labelHook = useRef<() => void>(() => undefined);

  // Explicit selection: one short transition, then the camera stops.
  useEffect(() => {
    if (!focus) return;
    const g = globeRef.current;
    const meta = GEO_META.destinations[focus.id];
    if (!meta) return;
    if (!g || !readyRef.current || !size.w) {
      pendingFocus.current = focus;
      return;
    }
    const pov = focusPov(meta.focus, meta.radius, { width: size.w, height: size.h, sheetFraction: focus.sheetFraction });
    g.controls().update();
    g.pointOfView(pov, reducedMotion ? 0 : 900);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.seq]);

  const zoomBy = (factor: number) => {
    const g = globeRef.current;
    if (!g) return;
    const pov = g.pointOfView();
    g.pointOfView({ ...pov, altitude: clamp(pov.altitude * factor, MIN_ALTITUDE, MAX_ALTITUDE) }, reducedMotion ? 0 : 250);
  };
  const reset = () => globeRef.current?.pointOfView(homePov(sizeRef.current.w, sizeRef.current.h, reservedHeight), reducedMotion ? 0 : 600);

  // --- Provinces and states: drawn over their country once any place there is ticked, and
  // while zoomed in on it (faint borders under the province names) ---
  const tracked = useMemo(() => {
    const set = new Set<string>();
    for (const rec of Object.values(travel)) if (rec.visited) { const c = placeCountry(rec.id); if (c) set.add(c); }
    return [...set].sort().join(',');
  }, [travel]);
  /** Countries zoomed in on (set by the label pass), comma-separated. */
  const [zoomed, setZoomed] = useState('');
  const [places, setPlaces] = useState<PlaceLayers | null>(null);
  const wantPlaces = !!tracked || altitude < PLACES_LOAD_ALTITUDE;
  useEffect(() => {
    if (!wantPlaces || places) return;
    let live = true;
    Promise.all([loadProvinceShapes(), Promise.all(Object.keys(PLACE_COUNTRIES).map((c) => loadPlaces(c)))]).then(([topo, list]) => {
      if (!live) return;
      const fc = topoFeature(topo, topo.objects.provinces) as unknown as { features: Feature<Polygon | MultiPolygon, { id: string }>[] };
      const byCountry = new Map<string, CountryPlaces>();
      for (const d of list) if (d) byCountry.set(d.country, d);
      const shapes = new Map<string, ProvinceFeature[]>();
      for (const f of fc.features) {
        const c = placeCountry(f.properties.id);
        if (!c) continue;
        const own = shapes.get(c) ?? [];
        own.push({ ...f, properties: { gid: c, province: f.properties.id } });
        shapes.set(c, own);
      }
      const spots = new Map(fc.features.map((f) => [f.properties.id, { anchors: anchorsIn(f.geometry), rings: ringsOf(f.geometry) as Point[][] }]));
      setPlaces({ byCountry, features: shapes, spots });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [wantPlaces, places]);
  const trackedSet = useMemo(() => new Set(tracked ? tracked.split(',') : []), [tracked]);
  const drawnKey = useMemo(() => [...new Set([...trackedSet, ...(zoomed ? zoomed.split(',') : [])])].sort().join(','), [trackedSet, zoomed]);
  const drawnShapes = useMemo(() => (places && drawnKey ? drawnKey.split(',').flatMap((c) => places.features.get(c) ?? []) : []), [places, drawnKey]);
  const polygons = useMemo(() => (drawnShapes.length ? [...features, ...drawnShapes] : features), [features, drawnShapes]);
  const placeOn = useCallback((pid: string) => {
    const c = placeCountry(pid);
    const p = c ? places?.byCountry.get(c)?.provinceById.get(pid) : undefined;
    return p ? provinceVisited(p, (x) => !!travel[x]?.visited) : !!travel[pid]?.visited;
  }, [places, travel]);
  /** Ticked places shade the rest of their country; borders shown only for zooming keep its colour. */
  const tinted = useCallback((gid: string) => trackedSet.has(gid) && !!places?.features.has(gid), [trackedSet, places]);

  // --- Accessors (memoised so unrelated renders do not rebuild layers) ---
  const capColor = useCallback((f: object) => {
    const { gid, province } = (f as ProvinceFeature).properties;
    const sel = gid === selectedId;
    if (province && placeOn(province)) return sel ? selectedFillFor('visited') : TRACK.visited;
    // Under its provinces the country takes the "not this province" shade, so gaps between them blend in.
    if (tinted(gid)) return partFillFor(statusOf(travel[gid]), sel);
    if (sel) return selectedFillFor(statusOf(travel[gid]));
    if (TERRITORY_PLACE[gid] && placeOn(TERRITORY_PLACE[gid])) return TRACK.visited;
    if (gid.startsWith('t:')) return gid === 't:ATA' ? TRACK.antarctica : TRACK.territory;
    return fillFor(statusOf(travel[gid]));
  }, [travel, selectedId, placeOn, tinted]);

  const strokeColor = useCallback((f: object) => {
    const { gid, province } = (f as ProvinceFeature).properties;
    if (province) return gid === selectedId ? TRACK.selectedProvince : trackedSet.has(gid) ? TRACK.provinceStroke : TRACK.provinceFaint;
    if (gid === selectedId) return TRACK.selected;
    return statusOf(travel[gid]) === 'both' ? TRACK.want : TRACK.stroke;
  }, [travel, selectedId, trackedSet]);

  // A country under its provinces sits clearly lower: land is drawn in flat facets (4° wide) that
  // dip below their edges, so a thinner gap lets the country show through its provinces.
  const drawnSet = useMemo(() => new Set(drawnShapes.map((f) => f.properties.gid)), [drawnShapes]);
  const polyAltitude = useCallback((f: object) => {
    const { gid, province } = (f as ProvinceFeature).properties;
    return (gid === selectedId ? 0.03 : 0.008) - (!province && drawnSet.has(gid) ? 0.0025 : 0);
  }, [selectedId, drawnSet]);

  const polyLabel = useCallback((f: object) => {
    if (!HAS_HOVER) return '';
    const { gid, province } = (f as ProvinceFeature).properties;
    if (province) {
      const p = places?.byCountry.get(gid)?.provinceById.get(province);
      return `<div class="globe-tip"><b>${escapeHtml(p?.name ?? province)}</b><br/>${escapeHtml(DEST_BY_ID.get(gid)?.name ?? '')} · ${placeOn(province) ? 'Visited' : 'Not visited yet'}</div>`;
    }
    if (gid.startsWith('t:')) {
      const t = GEO_META.territories[gid];
      const place = TERRITORY_PLACE[gid];
      const where = place ? PLACE_COUNTRIES[placeCountry(place)!].where : '';
      if (place && placeOn(place)) return `<div class="globe-tip"><b>${escapeHtml(t?.name ?? gid)}</b><br/>Visited · ticked in ${escapeHtml(where)}</div>`;
      if (place) return `<div class="globe-tip"><b>${escapeHtml(t?.name ?? gid)}</b><br/>Not visited yet · listed in ${escapeHtml(where)}</div>`;
      return `<div class="globe-tip"><b>${escapeHtml(t?.name ?? gid)}</b><br/>Not one of the 197 destinations</div>`;
    }
    const d = DEST_BY_ID.get(gid);
    return `<div class="globe-tip"><b>${escapeHtml(d?.name ?? gid)}</b><br/>${STATUS_LABEL[statusOf(travel[gid])]}</div>`;
  }, [travel, places, placeOn]);

  const markers = useMemo<MarkerDatum[]>(() => {
    const out: MarkerDatum[] = [];
    for (const [id, m] of Object.entries(GEO_META.destinations)) {
      const both = statusOf(travel[id]) === 'both';
      if (m.marker) {
        if (both) out.push({ id, lat: m.focus[1], lng: m.focus[0], ring: true });
        out.push({ id, lat: m.focus[1], lng: m.focus[0], ring: false });
      } else if (both) {
        // "Visited and want to return": ochre marker in addition to the ochre outline.
        out.push({ id, lat: m.focus[1], lng: m.focus[0], ring: true });
      }
    }
    return out;
  }, [travel]);

  const r = markerRadius(altitude);
  const pointRadius = useCallback((d: object) => {
    const m = d as MarkerDatum;
    const micro = GEO_META.destinations[m.id]?.marker;
    if (!micro) return r * 0.4;
    return m.ring ? r * 1.3 : r * 0.8;
  }, [r]);
  const pointColor = useCallback((d: object) => {
    const m = d as MarkerDatum;
    if (m.ring) return TRACK.want;
    if (m.id === selectedId) return TRACK.selected;
    const st = statusOf(travel[m.id]);
    return st === 'none' ? TRACK.marker : fillFor(st);
  }, [travel, selectedId]);
  // Flat discs just above the country caps (caps sit at 0.008).
  const pointAlt = useCallback((d: object) => ((d as MarkerDatum).ring ? 0.0095 : 0.0105), []);

  const handlePolygonClick = useCallback((f: object) => {
    setChooser(null);
    const gid = (f as CountryFeature).properties.gid;
    if (gid.startsWith('t:')) onTerritory(gid);
    else onSelect(gid);
  }, [onSelect, onTerritory]);

  // Overlapping microstate markers: offer a chooser instead of guessing.
  const handlePointClick = useCallback((d: object, ev: MouseEvent) => {
    const g = globeRef.current;
    const m = d as MarkerDatum;
    if (!g) return onSelect(m.id);
    const here = g.getScreenCoords(m.lat, m.lng);
    const near = new Set<string>();
    for (const [id, meta] of Object.entries(GEO_META.destinations)) {
      if (!meta.marker) continue;
      const s = g.getScreenCoords(meta.focus[1], meta.focus[0]);
      if (Math.hypot(s.x - here.x, s.y - here.y) < 30) near.add(id);
    }
    near.add(m.id);
    if (near.size > 1) {
      const rect = wrapRef.current?.getBoundingClientRect();
      setChooser({ x: ev.clientX - (rect?.left ?? 0), y: ev.clientY - (rect?.top ?? 0), ids: [...near] });
    } else onSelect(m.id);
  }, [onSelect]);

  const paths = showDisputed ? GEO_META.disputedPaths : [];

  // Cities (capitals or biggest cities), loaded the first time they're turned on.
  const [cities, setCities] = useState<Map<string, City[]> | null>(null);
  useEffect(() => {
    if (cityMode === 'off' || cities) return;
    let live = true;
    loadCities().then((d) => { if (live) setCities(d.byCountry); }).catch(() => undefined);
    return () => { live = false; };
  }, [cityMode, cities]);

  // Country names and cities: after the camera settles, keep only labels that
  // face the camera, fit on screen and do not overlap (the selected country
  // wins, then bigger countries, then cities by importance). Zoomed in on a
  // country with provinces or states, their names take the place of its own.
  const [labels, setLabels] = useState<LabelDatum[]>([]);
  const labelTimer = useRef<number | null>(null);
  const labelState = useRef({ showLabels, selectedId, cityMode, cities, places, travel });
  labelState.current = { showLabels, selectedId, cityMode, cities, places, travel };
  const computeLabels = useCallback(() => {
    const g = globeRef.current;
    const { showLabels: on, selectedId: sel, cityMode: mode, cities: cityData, places: placeData, travel: tr } = labelState.current;
    const citiesOn = mode !== 'off' && !!cityData;
    if (!g || !readyRef.current) {
      setLabels((cur) => (cur.length ? [] : cur));
      return;
    }
    const { w, h } = sizeRef.current;
    const cam = g.camera().position;
    const alt = g.pointOfView().altitude;
    /** How squarely a point faces the camera (1 = straight on, below 0 = behind the globe). */
    const facing = (lat: number, lng: number) => {
      const p = g.getCoords(lat, lng, 0.012);
      const len = Math.hypot(p.x, p.y, p.z) || 1;
      const vx = cam.x - p.x;
      const vy = cam.y - p.y;
      const vz = cam.z - p.z;
      return (p.x * vx + p.y * vy + p.z * vz) / (len * (Math.hypot(vx, vy, vz) || 1));
    };

    // Which countries with provinces or states are zoomed in on: close enough, with any of
    // their places on screen and well inside the visible side of the globe (not at its rim).
    const zoomedIn: string[] = [];
    if (placeData) {
      for (const [country, data] of placeData.byCountry) {
        const meta = GEO_META.destinations[country];
        if (!meta || alt >= meta.radius * ZOOM_PER_RADIUS) continue;
        const inView = ([lng, lat]: Point) => {
          if (facing(lat, lng) < 0.5) return false;
          const sc = g.getScreenCoords(lat, lng, 0.012);
          return sc.x >= 0 && sc.y >= 0 && sc.x <= w && sc.y <= h;
        };
        // Label points first; up close, all of them can be off screen.
        const seen = data.provinces.some((p) => inView(p.label)) || data.provinces.some((p) => placeData.spots.get(p.id)?.anchors.some(inView));
        if (seen) zoomedIn.push(country);
      }
    }
    const zoomKey = zoomedIn.join(',');
    setZoomed((cur) => (cur === zoomKey ? cur : zoomKey));
    if (!on && !citiesOn) {
      setLabels((cur) => (cur.length ? [] : cur));
      return;
    }

    // Country names (the selected one first, then by area), then cities, then the
    // provinces or states of countries zoomed in on: the selected country's first, then
    // by land area. Places a city stands for (Beijing, Washington D.C.) come last.
    const zoomSet = new Set(zoomedIn);
    const candidates = on ? BY_AREA.slice(0, labelCount(alt)) : [];
    if (on && sel && GEO_META.destinations[sel]) candidates.unshift(sel);
    const areas: Province[] = [];
    const later: Province[] = [];
    if (on) {
      for (const c of zoomedIn) for (const p of placeData!.byCountry.get(c)!.provinces) (p.sameAs ? later : areas).push(p);
      areas.sort((a, b) => Number(b.country === sel) - Number(a.country === sel) || b.area - a.area);
    }
    // Keep names clear of on-screen UI (search, summary, controls, legend, sheet, nav).
    const avoid: { x: number; y: number; w: number; h: number }[] = [];
    const wrapRect = wrapRef.current?.getBoundingClientRect();
    if (wrapRect) {
      const els = [
        ...Array.from(wrapRef.current!.querySelectorAll('.globe-controls, .marker-chooser, .label-toggle, .cities-pop')),
        ...Array.from(document.querySelectorAll('.globe-top .brand-row, .globe-top .searchbox, .globe-top .summary, .globe-top .label-toggle, .globe-top .cities-pop, .globe-bottom .legend, .panel.sheet, .bottom-nav, .territory-card')),
      ];
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        avoid.push({ x: r.left - wrapRect.left - 4, y: r.top - wrapRect.top - 4, w: r.width + 8, h: r.height + 8 });
      }
    }
    const hits = (box: { x: number; y: number; w: number; h: number }, list: { x: number; y: number; w: number; h: number }[], gx = 6, gy = 3) =>
      list.some((b) => box.x < b.x + b.w + gx && box.x + box.w + gx > b.x && box.y < b.y + b.h + gy && box.y + box.h + gy > b.y);
    const outside = (box: { x: number; y: number; w: number; h: number }, m = 6) => box.x < m || box.y < m || box.x + box.w > w - m || box.y + box.h > h - m;
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const out: LabelDatum[] = [];
    const seen = new Set<string>();
    const zhOn = alt < ZH_ALTITUDE;
    const visited = (x: string) => !!tr[x]?.visited;
    // On phones the bar at the top spans the screen: no names above it (the status bar is there).
    const brand = document.querySelector('.globe-top .brand-row')?.getBoundingClientRect();
    const top = brand && wrapRect && brand.width > w * 0.7 ? brand.bottom - wrapRect.top : 0;
    // A province or state: spaced capitals, no marker; small ones once they're big enough on
    // screen. If its label point is taken or off screen, the name moves within its shape.
    const placeName = (p: Province) => {
      const spots = placeData?.spots.get(p.id);
      const project = ([lng, lat]: Point) => ({ ...g.getScreenCoords(lat, lng, 0.012), lat, lng });
      const home = facing(p.label[1], p.label[0]) >= 0.25;
      const anchors = [...(home ? [p.label] : []), ...(spots?.anchors ?? []).filter(([lng, lat]) => facing(lat, lng) >= 0.25)]
        .map(project).filter((a, i) => (home && i === 0) || (a.x > 0 && a.y > 0 && a.x < w && a.y < h));
      if (!anchors.length) return;
      if (alt > CLOSEST_ALTITUDE) {
        const a = anchors[0];
        const north = g.getScreenCoords(a.lat + 0.5, a.lng, 0.012);
        const pxPerDeg = Math.hypot(north.x - a.x, north.y - a.y) * 2;
        if ((Math.sqrt(p.area) / 111.2) * pxPerDeg < MIN_PLACE_PX) return;
      }
      const zh = zhOn && PLACE_COUNTRIES[p.country]?.zhLabels && p.zh ? p.zh : null;
      const names = nameLayouts(p.name);
      const layouts = names.map((name) => {
        const lines = name.toUpperCase().split('\n');
        const widths = lines.map((l) => measureLabel(l, 9.5) + l.length * PLACE_TRACKING);
        return { w: Math.max(...widths, zh ? measureLabel(zh, 9.5, 500) : 0) + 6, h: 2 + 11 * lines.length + (zh ? 11 : 0) };
      });
      const rings = (spots?.rings ?? []).map((r) => r.map((pt): Point => { const c = project(pt); return [c.x, c.y]; }));
      const spot = bestSpot(anchors, layouts, rings, project(p.label), home,
        (box) => !outside(box, 3) && box.y >= top && !hits(box, avoid, 0, 0) && !hits(box, boxes, 3, 2));
      if (!spot) return;
      boxes.push(spot.box);
      out.push({
        id: `place:${p.id}`, lat: spot.anchor.lat, lng: spot.anchor.lng, name: names[spot.layout], big: false, sel: p.country === sel,
        place: { zh, on: provinceVisited(p, visited) },
      });
    };
    for (const id of candidates) {
      if (seen.has(id) || zoomSet.has(id)) continue;
      seen.add(id);
      const m = GEO_META.destinations[id];
      if (facing(m.focus[1], m.focus[0]) < 0.25) continue; // behind or too close to the limb
      const sc = g.getScreenCoords(m.focus[1], m.focus[0], 0.012);
      const name = DEST_BY_ID.get(id)?.name ?? id;
      const big = (AREA_RANK.get(id) ?? 999) < 30;
      const isSel = id === sel;
      const bw = measureLabel(name, isSel ? 13 : big ? 12 : 11) + 8;
      const bh = isSel ? 18 : 16;
      const box = { x: sc.x - bw / 2, y: sc.y - bh / 2, w: bw, h: bh };
      if (outside(box)) continue;
      if (hits(box, avoid, 0, 0)) continue;
      if (!isSel && hits(box, boxes)) continue;
      boxes.push(box);
      out.push({ id, lat: m.focus[1], lng: m.focus[0], name, big, sel: isSel });
    }
    const shown = new Set<string>();
    if (citiesOn) {
      // The selected country's cities first, then everyone's by importance.
      const ranked = globeCities(cityData, mode, cityRanksForAltitude(alt));
      const own = sel ? globeCities(new Map([[sel, cityData.get(sel) ?? []]]), mode, TOP_CITIES) : [];
      const placed = new Set<string>();
      let n = 0;
      for (const c of [...own, ...ranked]) {
        if (n >= MAX_CITY_LABELS) break;
        const key = `${c.country}|${c.name}`;
        if (placed.has(key)) continue;
        placed.add(key);
        if (facing(c.lat, c.lon) < 0.25) continue;
        const sc = g.getScreenCoords(c.lat, c.lon, 0.012);
        const capital = c.cap > 0;
        // Marker (left) and name (right of it), as one box.
        const bw = 12 + measureLabel(c.name, capital ? 11 : 10.5, capital ? 600 : 500);
        const box = { x: sc.x - 6, y: sc.y - 8, w: bw, h: 16 };
        if (outside(box)) continue;
        if (hits(box, avoid, 0, 0) || hits(box, boxes, 4, 2)) continue;
        boxes.push(box);
        out.push({ id: `city:${key}`, lat: c.lat, lng: c.lon, name: c.name, big: c.rank === 1, sel: c.country === sel, city: c.cap });
        shown.add(key);
        n++;
      }
    }
    // Places whose usual spot is in view first, so a name moved in from the edge never displaces them.
    const usualInView = (p: Province) => {
      if (facing(p.label[1], p.label[0]) < 0.25) return false;
      const c = g.getScreenCoords(p.label[1], p.label[0], 0.012);
      return c.x > 24 && c.x < w - 24 && c.y > top && c.y < h;
    };
    const inPlace = new Set(areas.filter(usualInView));
    for (const p of inPlace) placeName(p);
    for (const p of areas) if (!inPlace.has(p)) placeName(p);
    // Beijing, Shanghai, Washington D.C.…: no second name when the city's star or dot is already there.
    for (const p of later) if (!shown.has(`${p.country}|${p.sameAs}`)) placeName(p);
    setLabels(out);
  }, []);
  const scheduleLabels = useCallback((delay = 160) => {
    if (labelTimer.current) window.clearTimeout(labelTimer.current);
    labelTimer.current = window.setTimeout(computeLabels, delay);
  }, [computeLabels]);
  // Runs with names and cities off too: it also decides which countries are zoomed in on (borders).
  labelHook.current = () => scheduleLabels();
  useEffect(() => { scheduleLabels(selectedId ? 350 : 0); }, [showLabels, cityMode, cities, places, travel, selectedId, size.w, size.h, scheduleLabels]);
  useEffect(() => () => { if (labelTimer.current) window.clearTimeout(labelTimer.current); }, []);
  const labelElement = useCallback((d: object) => {
    const l = d as LabelDatum;
    const el = document.createElement('div');
    el.setAttribute('aria-hidden', 'true');
    if (l.city != null) {
      // A zero-size anchor at the city: marker centred on it, name to its right.
      el.className = `globe-city${l.city === 1 ? ' cap' : l.city === 2 ? ' seat' : ''}${l.big ? ' big' : ''}${l.sel ? ' sel' : ''}`;
      el.dataset.city = l.name;
      const mark = document.createElement('i');
      const name = document.createElement('span');
      name.textContent = l.name;
      el.append(mark, name);
      return el;
    }
    if (l.place) {
      // Province or state: spaced capitals, Chinese name below at the closest zoom.
      el.className = `globe-label gp${l.place.on ? ' on' : ''}`;
      el.dataset.place = l.id.slice(6);
      const name = document.createElement('span');
      name.textContent = l.name;
      el.append(name);
      if (l.place.zh) {
        const zh = document.createElement('small');
        zh.lang = 'zh-Hans';
        zh.textContent = l.place.zh;
        el.append(zh);
      }
      return el;
    }
    el.className = `globe-label${l.big ? ' big' : ''}${l.sel ? ' sel' : ''}`;
    el.textContent = l.name;
    return el;
  }, []);

  return (
    <div
      className="globe-wrap"
      ref={wrapRef}
      data-provinces={drawnShapes.length ? drawnShapes.filter((f) => placeOn(f.properties.province!)).length : undefined}
      data-zoomed={zoomed || undefined}
    >
      {size.w > 0 && (
        <Globe
          ref={globeRef}
          width={size.w}
          height={size.h}
          animateIn={false}
          rendererConfig={{ antialias: true, powerPreference: 'low-power', alpha: true }}
          backgroundColor="rgba(0,0,0,0)"
          globeMaterial={OCEAN}
          showAtmosphere
          atmosphereColor="#9DB4C8"
          atmosphereAltitude={0.13}
          showGraticules
          onGlobeReady={onReady}
          onZoom={handleZoom}
          onGlobeClick={() => setChooser(null)}
          polygonsData={polygons}
          polygonCapColor={capColor}
          polygonSideColor={() => 'rgba(6, 12, 18, 0.75)'}
          polygonStrokeColor={strokeColor}
          polygonAltitude={polyAltitude}
          polygonCapCurvatureResolution={4}
          polygonsTransitionDuration={reducedMotion ? 0 : 200}
          polygonLabel={polyLabel}
          onPolygonClick={handlePolygonClick}
          pointsData={markers}
          pointLat="lat"
          pointLng="lng"
          pointColor={pointColor}
          pointRadius={pointRadius}
          pointAltitude={pointAlt}
          pointResolution={14}
          pointsTransitionDuration={0}
          pointLabel={(d: object) => !HAS_HOVER ? '' : `<div class="globe-tip"><b>${escapeHtml(DEST_BY_ID.get((d as MarkerDatum).id)?.name ?? '')}</b></div>`}
          onPointClick={handlePointClick}
          pathsData={paths}
          pathPoints="coords"
          pathPointLat={(p: number[]) => p[1]}
          pathPointLng={(p: number[]) => p[0]}
          pathPointAlt={0.009}
          pathColor={() => TRACK.disputed}
          pathDashLength={0.35}
          pathDashGap={0.25}
          pathDashAnimateTime={0}
          pathTransitionDuration={0}
          htmlElementsData={labels}
          htmlLat="lat"
          htmlLng="lng"
          htmlAltitude={0.012}
          htmlElement={labelElement}
          htmlTransitionDuration={0}
          pathLabel={(p: object) => {
            if (!HAS_HOVER) return '';
            const d = p as { name: string; note: string };
            return `<div class="globe-tip"><b>${escapeHtml(d.name)}</b> (disputed)<br/>${escapeHtml(d.note)}</div>`;
          }}
        />
      )}
      {chooser && (
        <div className="marker-chooser" style={{ left: clamp(chooser.x, 8, size.w - 208), top: clamp(chooser.y, 8, size.h - 40 * chooser.ids.length - 50) }} role="dialog" aria-label="Choose a country">
          <p>Several small countries here:</p>
          {chooser.ids.map((id) => (
            <button key={id} type="button" onClick={() => { setChooser(null); onSelect(id); }}>{DEST_BY_ID.get(id)?.name}</button>
          ))}
          <button type="button" className="link" onClick={() => setChooser(null)}>Cancel</button>
        </div>
      )}
      <div className="globe-controls" role="group" aria-label="Globe controls">
        <button type="button" onClick={() => zoomBy(0.7)} aria-label="Zoom in" title="Zoom in"><IconPlus size={18} /></button>
        <span className="ctl-sep" aria-hidden="true" />
        <button type="button" onClick={() => zoomBy(1.4)} aria-label="Zoom out" title="Zoom out"><IconMinus size={18} /></button>
        <span className="ctl-sep" aria-hidden="true" />
        <button type="button" onClick={reset} aria-label="Reset globe" title="Reset globe" className="reset"><IconReset size={16} /></button>
      </div>
      {(onToggleLabels || onCityMode) && (
        <div className="layer-toggles floating">
          {onCityMode && <CitiesToggle mode={cityMode} onChange={onCityMode} />}
          {onToggleLabels && <LabelToggle on={showLabels} onToggle={onToggleLabels} />}
        </div>
      )}
    </div>
  );
}
