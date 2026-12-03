import type { TravelRecord } from './db';

/**
 * Travel-status colours for the globe and map (Midnight Atlas palette; kept
 * separate from Freedom House status colours). Matte jade and ochre on a deep
 * ocean; on ivory surfaces the CSS uses darker inks of the same hues.
 */
export const TRACK = {
  ocean: '#12283A',
  unvisited: '#637384',
  marker: '#E3E7EA',
  visited: '#69BFA0',
  want: '#E3B66D',
  /** Brass outline marks the selected country; its fill is a lighter tint of its status. */
  selected: '#C8A86B',
  territory: '#46525E',
  antarctica: '#8A94A0',
  disputed: '#E08DB4',
  stroke: 'rgba(11, 17, 24, 0.9)',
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

/** The selected country keeps its status hue, lifted towards ivory, so selection never hides status. */
const SELECTED_FILL = { visited: '#A8D5C0', want: '#EBD0A4', none: '#A4ABB1' } as const;
export function selectedFillFor(status: TrackStatus): string {
  return status === 'visited' || status === 'both' ? SELECTED_FILL.visited : status === 'want' ? SELECTED_FILL.want : SELECTED_FILL.none;
}

export const STATUS_LABEL: Record<TrackStatus, string> = {
  none: 'Not visited',
  visited: 'Visited',
  want: 'Want to visit',
  both: 'Visited · want to return',
};
