import type { TravelRecord } from './db';

/** Travel-status colours (kept separate from Freedom House status colours). */
export const TRACK = {
  unvisited: '#5e6b80',
  marker: '#dfe7f1',
  visited: '#2ed492',
  want: '#ffb547',
  selected: '#6ee7ff',
  territory: '#3b4657',
  antarctica: '#8592a4',
  disputed: '#ff8ac9',
  stroke: 'rgba(4, 10, 22, 0.9)',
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
