/** Explicit travel-status controls. Changes save immediately and offer Undo. */
import { getRecord, setFlags, undoLast, useStore } from '../state/store';
import { showToast } from '../state/toast';
import { DEST_BY_ID } from '../data/reference';
import { IconCircleCheck, IconStar } from './Icons';

export function changeFlag(id: string, flag: 'visited' | 'wantToVisit', value: boolean) {
  setFlags(id, { [flag]: value });
  const name = DEST_BY_ID.get(id)?.name ?? id;
  const msg = flag === 'visited'
    ? value ? `${name} marked as visited` : `${name} removed from visited`
    : value ? `${name} added to want to visit` : `${name} removed from want to visit`;
  showToast(msg, { label: 'Undo', run: () => { const u = undoLast(); if (u) showToast(`Undid: ${u.label}`); } }, 6000);
}

export function StatusToggles({ id, compact = false }: { id: string; compact?: boolean }) {
  const rec = useStore((s) => s.travel[id]) ?? getRecord(id);
  const name = DEST_BY_ID.get(id)?.name ?? id;
  return (
    <div className={`status-toggles${compact ? ' compact' : ''}`} role="group" aria-label={`Travel status for ${name}`}>
      <button
        type="button"
        className={`toggle visited${rec.visited ? ' on' : ''}`}
        aria-pressed={rec.visited}
        aria-label={compact ? `Visited ${name}` : undefined}
        onClick={() => changeFlag(id, 'visited', !rec.visited)}
      >
        <IconCircleCheck filled={rec.visited} size={compact ? 22 : 18} />{compact ? '' : <span>Visited</span>}
      </button>
      <button
        type="button"
        className={`toggle want${rec.wantToVisit ? ' on' : ''}`}
        aria-pressed={rec.wantToVisit}
        aria-label={compact ? `Want to visit ${name}` : undefined}
        onClick={() => changeFlag(id, 'wantToVisit', !rec.wantToVisit)}
      >
        <IconStar filled={rec.wantToVisit} size={compact ? 22 : 18} />{compact ? '' : <span>{rec.visited ? 'Want to return' : 'Want to visit'}</span>}
      </button>
    </div>
  );
}
