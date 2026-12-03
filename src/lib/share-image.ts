/**
 * "Share as image": renders a 1080×1350 PNG of the user's map entirely on the
 * device (2D canvas, bundled fonts and geometry), so it works offline and
 * nothing is uploaded. Like share links, the image contains only countries —
 * no name, account or location.
 */
import { geoEqualEarth, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import { DESTINATIONS, GEO_META, loadGeometry } from '../data/reference';

export const SHARE_IMAGE_SIZE = { width: 1080, height: 1350 } as const;
const REGIONS = ['Africa', 'Americas', 'Asia', 'Europe', 'Oceania'] as const;

export interface RegionCount { region: string; visited: number; total: number }

/** Visited destinations per UN region, out of the core destinations in that region. */
export function regionBreakdown(visited: Iterable<string>): RegionCount[] {
  const v = new Set(visited);
  return REGIONS.map((region) => {
    const inRegion = DESTINATIONS.filter((d) => d.core && d.region === region);
    return { region, visited: inRegion.filter((d) => v.has(d.id)).length, total: inRegion.length };
  });
}

const C = {
  visited: '#2ed492',
  want: '#ffb547',
  land: '#3d4a5e',
  territory: '#283244',
  stroke: '#081222',
  text: '#eef3fb',
  muted: '#8f9db2',
  accent: '#6ee7ff',
};
const SERIF = '"Instrument Serif", Georgia, serif';
const SANS = '"Inter Variable", Inter, system-ui, sans-serif';

/** Deterministic pseudo-random stars (same countries → same image). */
function stars(ctx: CanvasRenderingContext2D, w: number, h: number) {
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 140; i++) {
    const x = rnd() * w;
    const y = rnd() * h;
    const r = rnd() * 1.3 + 0.2;
    ctx.fillStyle = `rgba(220, 235, 255, ${0.15 + rnd() * 0.5})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function setSpacing(ctx: CanvasRenderingContext2D, px: number) {
  (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${px}px`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export interface ShareImageInput {
  visited: Set<string>;
  want: Set<string> | null;
  total: number;
  host: string;
}

export async function renderShareImage(input: ShareImageInput): Promise<Blob> {
  const { width: W, height: H } = SHARE_IMAGE_SIZE;
  const topo = (await loadGeometry()) as Topology<{ countries: GeometryCollection<{ gid: string }> }>;
  const fc = feature(topo, topo.objects.countries) as unknown as FeatureCollection<Polygon | MultiPolygon, { gid: string }>;
  await Promise.all([
    document.fonts.load(`400 200px ${SERIF}`),
    document.fonts.load(`600 28px ${SANS}`),
    document.fonts.load(`500 28px ${SANS}`),
  ]).catch(() => undefined);
  const logo = await loadImage('/favicon.svg');

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot create images.');

  // Background: deep space with a soft glow.
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0b1a33');
  bg.addColorStop(1, '#040912');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.78, H * 0.08, 0, W * 0.78, H * 0.08, W * 0.8);
  glow.addColorStop(0, 'rgba(70, 120, 220, 0.35)');
  glow.addColorStop(1, 'rgba(70, 120, 220, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  stars(ctx, W, H);

  const pad = 80;
  const visitedCount = input.visited.size;
  const pct = input.total ? (visitedCount / input.total) * 100 : 0;

  // Header
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = C.muted;
  ctx.font = `600 24px ${SANS}`;
  setSpacing(ctx, 5);
  ctx.fillText('MY TRAVEL MAP', pad, 150);
  setSpacing(ctx, 0);

  ctx.fillStyle = C.text;
  ctx.font = `400 210px ${SERIF}`;
  const num = String(visitedCount);
  ctx.fillText(num, pad - 6, 345);
  const numW = ctx.measureText(num).width;
  ctx.font = `400 64px ${SERIF}`;
  ctx.fillText(visitedCount === 1 ? 'country' : 'countries', pad + numW + 28, 270);
  ctx.fillStyle = C.muted;
  ctx.font = `500 32px ${SANS}`;
  ctx.fillText(`visited of ${input.total}`, pad + numW + 30, 330);

  // Progress bar
  const barY = 395;
  const barW = W - pad * 2;
  ctx.fillStyle = 'rgba(148, 170, 205, 0.18)';
  roundRect(ctx, pad, barY, barW, 14, 7);
  ctx.fill();
  if (pct > 0) {
    const fill = ctx.createLinearGradient(pad, 0, pad + barW, 0);
    fill.addColorStop(0, '#45e2a4');
    fill.addColorStop(1, '#22c283');
    ctx.fillStyle = fill;
    roundRect(ctx, pad, barY, Math.max(14, (barW * pct) / 100), 14, 7);
    ctx.fill();
  }
  ctx.fillStyle = C.text;
  ctx.font = `600 28px ${SANS}`;
  ctx.fillText(`${pct.toFixed(1)}% of the world’s ${input.total} countries`, pad, barY + 62);
  if (input.want) {
    ctx.fillStyle = C.want;
    ctx.font = `500 26px ${SANS}`;
    const t = `★ ${input.want.size} on the wish list`;
    ctx.fillText(t, W - pad - ctx.measureText(t).width, barY + 62);
  }

  // World map (Equal Earth), Antarctica omitted to give the inhabited world more room.
  const shown = fc.features.filter((f) => f.properties.gid !== 't:ATA');
  const mapTop = 500;
  const mapBottom = 1035;
  const projection = geoEqualEarth().fitExtent([[pad - 30, mapTop], [W - pad + 30, mapBottom]], { type: 'FeatureCollection', features: shown } as FeatureCollection);
  const path = geoPath(projection, ctx);
  ctx.lineJoin = 'round';
  for (const f of shown) {
    const gid = f.properties.gid;
    ctx.beginPath();
    path(f as Feature);
    ctx.fillStyle = input.visited.has(gid) ? C.visited : input.want?.has(gid) ? C.want : gid.startsWith('t:') ? C.territory : C.land;
    ctx.fill();
    ctx.strokeStyle = C.stroke;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }
  // Small countries are invisible at this scale: mark them with dots.
  for (const [id, m] of Object.entries(GEO_META.destinations)) {
    if (!m.marker) continue;
    const isV = input.visited.has(id);
    const isW = input.want?.has(id);
    if (!isV && !isW) continue;
    const p = projection(m.focus);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p[0], p[1], 6, 0, Math.PI * 2);
    ctx.fillStyle = isV ? C.visited : C.want;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#04101e';
    ctx.stroke();
  }

  // Region breakdown
  const regions = regionBreakdown(input.visited);
  const colW = (W - pad * 2) / regions.length;
  const ry = 1110;
  regions.forEach((r, i) => {
    const x = pad + i * colW;
    ctx.fillStyle = C.muted;
    ctx.font = `600 20px ${SANS}`;
    setSpacing(ctx, 3);
    ctx.fillText(r.region.toUpperCase(), x, ry);
    setSpacing(ctx, 0);
    ctx.fillStyle = C.text;
    ctx.font = `400 64px ${SERIF}`;
    const n = String(r.visited);
    ctx.fillText(n, x, ry + 66);
    const nw = ctx.measureText(n).width;
    ctx.fillStyle = C.muted;
    ctx.font = `500 24px ${SANS}`;
    ctx.fillText(`/${r.total}`, x + nw + 6, ry + 66);
  });

  // Footer
  ctx.strokeStyle = 'rgba(148, 170, 205, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, 1225);
  ctx.lineTo(W - pad, 1225);
  ctx.stroke();
  if (logo) ctx.drawImage(logo, pad, 1252, 48, 48);
  ctx.fillStyle = C.text;
  ctx.font = `400 42px ${SERIF}`;
  ctx.fillText('Country Tracker', pad + (logo ? 64 : 0), 1290);
  ctx.fillStyle = C.muted;
  ctx.font = `500 24px ${SANS}`;
  const host = input.host;
  ctx.fillText(host, W - pad - ctx.measureText(host).width, 1288);

  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image.'))), 'image/png');
  });
}

export function shareImageFilename(date = new Date()): string {
  return `country-tracker-map-${date.toISOString().slice(0, 10)}.png`;
}
