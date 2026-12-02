import { useEffect, useRef, useState } from 'react';
import { summarize, useStore } from '../state/store';
import { TRACK } from '../lib/colors';
import { IconInfo, IconStar } from './Icons';

function Ring({ percent }: { percent: number }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <svg className="ring" width="52" height="52" viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r={r} className="ring-track" />
      <circle cx="26" cy="26" r={r} className="ring-arc" strokeDasharray={`${(p / 100) * c} ${c}`} transform="rotate(-90 26 26)" />
      <text x="26" y="27" textAnchor="middle" dominantBaseline="middle" className="ring-text">{p >= 99.95 || p === 0 ? Math.round(p) : p.toFixed(1)}%</text>
    </svg>
  );
}

/** Visited: X / 197 · Want to visit: Y · percentage visited. */
export function SummaryBar() {
  const travel = useStore((s) => s.travel);
  const s = summarize(travel);
  return (
    <div className="summary" aria-label="Travel summary">
      <Ring percent={s.percent} />
      <div className="summary-text">
        <p className="summary-main">
          <span className="sr-only">Visited: </span>
          <b className="num">{s.visited}</b><span className="of"> / {s.total}</span> <span className="lbl" aria-hidden="true">visited</span>
        </p>
        <p className="summary-sub">
          <IconStar filled size={13} className="want-ic" />
          <span>Want to visit: <b>{s.want}</b></span>
          <span className="sr-only">{s.percent.toFixed(1)}% visited</span>
        </p>
      </div>
    </div>
  );
}

export function Legend({ showDisputed }: { showDisputed: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDoc);
    return () => document.removeEventListener('pointerdown', onDoc);
  }, [open]);
  return (
    <div className="legend" ref={ref}>
      <div className="legend-inline" aria-label="Map colours">
        <span><i style={{ background: TRACK.visited }} />Visited</span>
        <span><i style={{ background: TRACK.want }} />Want to visit</span>
        <span><i style={{ background: TRACK.unvisited }} />Not yet</span>
        <button type="button" className="legend-more" aria-expanded={open} aria-label="Full legend" onClick={() => setOpen(!open)}>
          <IconInfo size={16} />
        </button>
      </div>
      {open && (
        <ul className="legend-full" role="list">
          <li><i style={{ background: TRACK.unvisited }} /> Not visited</li>
          <li><i style={{ background: TRACK.visited }} /> Visited</li>
          <li><i style={{ background: TRACK.want }} /> Want to visit</li>
          <li><i style={{ background: TRACK.visited, boxShadow: `0 0 0 2.5px ${TRACK.want}` }} /> Visited · want to return</li>
          <li><i style={{ background: TRACK.selected }} /> Selected</li>
          <li><i style={{ background: TRACK.territory }} /> Territory (not one of the 197)</li>
          {showDisputed && <li><i className="dash" style={{ borderColor: TRACK.disputed }} /> Disputed area boundary</li>}
          <li><i className="dot" /> Small country marker — tap to select</li>
        </ul>
      )}
    </div>
  );
}
