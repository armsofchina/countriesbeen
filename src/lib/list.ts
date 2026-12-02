/** Country list filtering and sorting (pure, tested). */
import type { Destination } from '../data/types';
import type { TravelRecord } from './db';
import { compareNames } from './text';

export type ListFilter = 'all' | 'visited' | 'want' | 'unvisited';
export type ListSort = 'name-asc' | 'name-desc' | 'pop-desc' | 'pop-asc';

export function matchesFilter(r: TravelRecord | undefined, f: ListFilter): boolean {
  if (f === 'all') return true;
  if (f === 'visited') return !!r?.visited;
  if (f === 'want') return !!r?.wantToVisit;
  return !r?.visited;
}

/** Population sorts numerically; missing values always last; names break ties. */
export function sortDestinations(list: Destination[], sort: ListSort, popOf: (id: string) => number | null): Destination[] {
  return [...list].sort((a, b) => {
    if (sort === 'name-asc') return compareNames(a.name, b.name);
    if (sort === 'name-desc') return compareNames(b.name, a.name);
    const pa = popOf(a.id);
    const pb = popOf(b.id);
    if (pa == null && pb == null) return compareNames(a.name, b.name);
    if (pa == null) return 1;
    if (pb == null) return -1;
    const diff = sort === 'pop-desc' ? pb - pa : pa - pb;
    return diff || compareNames(a.name, b.name);
  });
}
