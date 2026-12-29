/**
 * Where a province or state name goes on the globe: at its usual label point, or,
 * when that is taken, off screen or a poor fit, somewhere else inside its shape.
 */
import type { MultiPolygon, Polygon, Position } from 'geojson';

export interface Box { x: number; y: number; w: number; h: number }
export type Point = [number, number];

/** Even-odd test over all rings, so holes count as outside. */
export function insideRings(x: number, y: number, rings: readonly (readonly (Position | Point)[])[]): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i];
      const [xj, yj] = r[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export const ringsOf = (g: Polygon | MultiPolygon): Position[][] => (g.type === 'Polygon' ? g.coordinates : g.coordinates.flat());

const GRID = 12;
/** Spots ([lon, lat]) spread evenly inside a shape; islands much smaller than its main part are left out. */
export function anchorsIn(g: Polygon | MultiPolygon): Point[] {
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((rings) => {
    const xs = rings[0].map((p) => p[0]);
    const ys = rings[0].map((p) => p[1]);
    const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    return { rings, b, size: (b.x1 - b.x0) * (b.y1 - b.y0) };
  });
  const biggest = Math.max(...polys.map((p) => p.size));
  const out: Point[] = [];
  for (const { rings, b, size } of polys) {
    if (size < biggest * 0.2) continue;
    for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) {
      const x = b.x0 + ((i + 0.5) / GRID) * (b.x1 - b.x0);
      const y = b.y0 + ((j + 0.5) / GRID) * (b.y1 - b.y0);
      if (insideRings(x, y, rings)) out.push([x, y]);
    }
  }
  return out;
}

/** The name on one line and, if it has a space, on two lines as even as possible. */
export function nameLayouts(name: string): string[] {
  const words = name.split(' ');
  if (words.length < 2) return [name];
  let best = '';
  let len = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const l = Math.max(a.length, b.length);
    if (l < len) { len = l; best = `${a}\n${b}`; }
  }
  return [name, best];
}

/** Share of a box that lies on the shape. */
export function coverage(box: Box, rings: readonly (readonly Point[])[]): number {
  let n = 0;
  for (const fx of [0.06, 0.28, 0.5, 0.72, 0.94]) for (const fy of [0.2, 0.8]) if (insideRings(box.x + box.w * fx, box.y + box.h * fy, rings)) n++;
  return n / 10;
}

/** Away from its usual point, a name must sit at least this much on its own shape. */
const MIN_COVERAGE = 0.6;

export interface Spot<A> { anchor: A; layout: number; box: Box }
/**
 * The best free spot for a name. The first anchor is the usual label point when `home` is
 * set: allowed even if the name spills over the border (small states). The others are only
 * used where the name stays on its shape; near the usual point is better.
 */
export function bestSpot<A extends { x: number; y: number }>(
  anchors: readonly A[],
  layouts: readonly { w: number; h: number }[],
  rings: readonly (readonly Point[])[],
  usual: { x: number; y: number },
  home: boolean,
  free: (box: Box) => boolean,
): Spot<A> | null {
  let best: Spot<A> | null = null;
  let bestCost = Infinity;
  anchors.forEach((a, i) => {
    const away = Math.hypot(a.x - usual.x, a.y - usual.y) * 0.4;
    layouts.forEach((l, k) => {
      const base = away + k * 8;
      if (base >= bestCost) return;
      const box = { x: a.x - l.w / 2, y: a.y - l.h / 2, w: l.w, h: l.h };
      if (!free(box)) return;
      const cov = rings.length ? coverage(box, rings) : 1;
      if (!(home && i === 0) && cov < MIN_COVERAGE) return;
      const cost = base + (1 - cov) * 120;
      if (cost < bestCost) { bestCost = cost; best = { anchor: a, layout: k, box }; }
    });
  });
  return best;
}
