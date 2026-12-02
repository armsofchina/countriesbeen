/** Local CSV generation (UTF-8, RFC 4180 escaping). */
import type { TravelRecord } from './db';
import type { Destination } from '../data/types';
import { compareNames } from './text';

export type CsvScope = 'visited' | 'want' | 'all';

export function csvEscape(v: string): string {
  return /[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function buildCsv(destinations: Destination[], travel: Record<string, TravelRecord>, scope: CsvScope): string {
  const rows = destinations
    .filter((d) => {
      const r = travel[d.id];
      if (scope === 'visited') return !!r?.visited;
      if (scope === 'want') return !!r?.wantToVisit;
      return d.core || !!r;
    })
    .sort((a, b) => compareNames(a.name, b.name))
    .map((d) => {
      const r = travel[d.id];
      return [d.id, d.name, r?.visited ? 'true' : 'false', r?.wantToVisit ? 'true' : 'false'].map(csvEscape).join(',');
    });
  return ['country_id,country_name,visited,want_to_visit', ...rows].join('\r\n') + '\r\n';
}

export function csvFilename(scope: CsvScope, date = new Date()): string {
  const d = date.toISOString().slice(0, 10);
  const label = scope === 'visited' ? 'visited' : scope === 'want' ? 'want-to-visit' : 'all';
  return `country-tracker-${label}-${d}.csv`;
}

export function visitedText(destinations: Destination[], travel: Record<string, TravelRecord>, format: 'lines' | 'comma', order: 'az' | 'za' = 'az'): string {
  const names = destinations.filter((d) => travel[d.id]?.visited).map((d) => d.name).sort(compareNames);
  if (order === 'za') names.reverse();
  return format === 'lines' ? names.join('\n') : names.join(', ');
}
