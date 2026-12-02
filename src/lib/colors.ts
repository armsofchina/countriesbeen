import type { TravelRecord } from './db';

/** Travel-status colours (kept separate from Freedom House status colours). */
export const TRACK = {
  unvisited: '#8a96a5',
  visited: '#2fbf71',
  want: '#f5a524',
  selected: '#4cc9f0',
  territory: '#3a4554',
  antarctica: '#596577',
  disputed: '#ff7ac2',
  stroke: 'rgba(8, 17, 31, 0.75)',
} as const;

export type TrackStatus = 'none' | 'visited' | 'want' | 'both';

export function statusOf(r: TravelRecord | undefined): TrackStatus {
  if (!r) return 'none';
  if (r.visited && r.wantToVisit) return 'both';
  if (r.visited) return 'visited';
  if (r.wantToVisit) return 'want';
  return 'none';
}

export function fillFor(status: TrackStatus): string {
  return status === 'visited' || status === 'both' ? TRACK.visited : status === 'want' ? TRACK.want : TRACK.unvisited;
}

export const STATUS_LABEL: Record<TrackStatus, string> = {
  none: 'Not visited',
  visited: 'Visited',
  want: 'Want to visit',
  both: 'Visited · want to return',
};
