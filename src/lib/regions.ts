/** Visited counts per UN region (Africa, Americas, Asia, Europe, Oceania). */
import { DESTINATIONS } from '../data/reference';

export const REGIONS = ['Africa', 'Americas', 'Asia', 'Europe', 'Oceania'] as const;

export interface RegionCount { region: string; visited: number; total: number }

/** Visited destinations per UN region, out of the core destinations in that region. */
export function regionBreakdown(visited: Iterable<string>): RegionCount[] {
  const v = new Set(visited);
  return REGIONS.map((region) => {
    const inRegion = DESTINATIONS.filter((d) => d.core && d.region === region);
    return { region, visited: inRegion.filter((d) => v.has(d.id)).length, total: inRegion.length };
  });
}
