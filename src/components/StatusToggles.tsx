/** Explicit travel-status controls. Changes save immediately and offer Undo. */
import { getRecord, getState, setFlags, summarize, undoLast, useStore } from '../state/store';
import { showToast } from '../state/toast';
import { DEST_BY_ID } from '../data/reference';
import { IconCheck, IconCircleCheck, IconStar } from './Icons';

export function changeFlag(id: string, flag: 'visited' | 'wantToVisit', value: boolean) {
  setFlags(id, { [flag]: value });
  const name = DEST_BY_ID.get(id)?.name ?? id;
  let msg: string;
  if (flag === 'visited') {
    const s = summarize(getState().travel);
    msg = value ? `${name} added · ${s.visited} of ${s.total}` : `${name} removed from visited`;
  } else {
    msg = value ? `${name} added to your wish list` : `${name} removed from your wish list`;
  }
  showToast(msg, { label: 'Undo', run: () => { const u = undoLast(); if (u) showToast(`Undid: ${u.label}`); } }, 6000);
}

/**
 * The sheet's two actions: one clear main button ("Mark as visited", which
 * becomes a quieter "Visited" once pressed) and a secondary wish-list toggle.
 */
export function StatusActions({ id }: { id: string }) {
  const rec = useStore((s) => s.travel[id]) ?? getRecord(id);
  const name = DEST_BY_ID.get(id)?.name ?? id;
  return (
    <div className="status-actions" role="group" aria-label={`Travel status for ${name}`}>
      <button
        type="button"
        className={`act-visited${rec.visited ? ' on' : ''}`}
        aria-pressed={rec.visited}
        onClick={() => changeFlag(id, 'visited', !rec.visited)}
      >
        <IconCheck size={18} />{rec.visited ? 'Visited' : 'Mark as visited'}
      </button>
      <button
        type="button"
        className={`act-want${rec.wantToVisit ? ' on' : ''}`}
        aria-pressed={rec.wantToVisit}
        onClick={() => changeFlag(id, 'wantToVisit', !rec.wantToVisit)}
      >
        <IconStar filled={rec.wantToVisit} size={17} />{rec.visited ? 'Want to return' : 'Want to visit'}
      </button>
    </div>
  );
}

/** Compact icon toggles for list rows. */
export function StatusToggles({ id }: { id: string }) {
  const rec = useStore((s) => s.travel[id]) ?? getRecord(id);
  const name = DEST_BY_ID.get(id)?.name ?? id;
  return (
    <div className="status-toggles compact" role="group" aria-label={`Travel status for ${name}`}>
      <button
        type="button"
        className={`toggle visited${rec.visited ? ' on' : ''}`}
        aria-pressed={rec.visited}
        aria-label={`Visited ${name}`}
        onClick={() => changeFlag(id, 'visited', !rec.visited)}
      >
        <IconCircleCheck filled={rec.visited} size={22} />
      </button>
      <button
        type="button"
        className={`toggle want${rec.wantToVisit ? ' on' : ''}`}
        aria-pressed={rec.wantToVisit}
        aria-label={`Want to visit ${name}`}
        onClick={() => changeFlag(id, 'wantToVisit', !rec.wantToVisit)}
      >
        <IconStar filled={rec.wantToVisit} size={22} />
      </button>
    </div>
  );
}
