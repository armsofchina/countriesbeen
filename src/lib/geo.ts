/** Camera helpers for the globe (globe.gl altitude is in globe radii above the surface). */
export const HOME_POV = { lat: 22, lng: 12, altitude: 2.5 };
export const MIN_ALTITUDE = 0.12;
export const MAX_ALTITUDE = 4.5;
/** Degrees of globe surface per unit of altitude visible from the centre to the edge of a 50° FOV view. */
const DEG_PER_ALT = 26.7;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface ViewInfo {
  width: number;
  height: number;
  /** Fraction of the viewport height covered by a bottom sheet (0 on desktop). */
  sheetFraction: number;
}

/**
 * Point of view that frames a destination: brings it to the visible hemisphere,
 * zooms so its main landmass fits, and (on mobile) shifts it above the bottom sheet.
 */
export function focusPov(focus: [number, number], radiusDeg: number, view: ViewInfo): { lat: number; lng: number; altitude: number } {
  const visibleH = Math.max(0.3, 1 - view.sheetFraction);
  const aspect = view.width / Math.max(1, view.height * visibleH);
  const fit = Math.min(1, aspect) * visibleH;
  const altitude = clamp(radiusDeg / (DEG_PER_ALT * 0.55 * fit), 0.22, 2.7);
  // Camera looks slightly south of the country so it sits in the visible upper area.
  // The visible area's centre sits sheetFraction × (half the view height) above the screen centre.
  const shift = view.sheetFraction > 0 ? Math.min(30, view.sheetFraction * altitude * DEG_PER_ALT * 0.85) : 0;
  return { lat: clamp(focus[1] - shift, -80, 80), lng: focus[0], altitude };
}

/**
 * Home view sized so the whole globe floats inside the free area of the screen
 * (between the top bar and the legend/navigation), on phones and desktops alike.
 */
export function homePov(width: number, height: number, reservedHeight?: number): { lat: number; lng: number; altitude: number } {
  if (!width || !height) return HOME_POV;
  const desktop = width >= 760 && typeof window !== 'undefined' && window.innerWidth >= 900;
  const reserved = reservedHeight ?? (desktop ? 140 : 330);
  const targetRadius = Math.max(120, Math.min(width * 0.45, (height - reserved) * 0.5, desktop ? height * 0.36 : Infinity));
  // Screen radius of a sphere: (H/2)·tan(α)/tan(fov/2), α = asin(R/D); globe.gl fov = 50°.
  const alpha = Math.atan((2 * targetRadius / height) * Math.tan((25 * Math.PI) / 180));
  const altitude = clamp(1 / Math.sin(alpha) - 1, 1.6, MAX_ALTITUDE - 0.1);
  return { ...HOME_POV, altitude: Number(altitude.toFixed(3)) };
}

/** Marker radius (degrees) giving a roughly constant on-screen tap target. */
export function markerRadius(altitude: number): number {
  return clamp(altitude * 0.42, 0.05, 1.2);
}
