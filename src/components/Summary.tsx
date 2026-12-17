import { useEffect, useMemo, useRef, useState } from 'react';
import { summarize, useStore } from '../state/store';
import { TRACK } from '../lib/colors';
import { regionBreakdown } from '../lib/regions';
import { IconChevron, IconInfo, IconStar } from './Icons';

function fmtPercent(p: number): string {
  return p >= 99.95 || p === 0 ? String(Math.round(p)) : p.toFixed(1);
}

function Ring({ percent }: { percent: number }) {
  const r = 11;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <svg className="ring" width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r={r} className="ring-track" />
      {p > 0 && <circle cx="14" cy="14" r={r} className="ring-arc" strokeDasharray={`${Math.max(1.5, (p / 100) * c)} ${c}`} transform="rotate(-90 14 14)" />}
    </svg>
  );
}

/**
 * Compact progress chip (ring · X/197 visited · ★ want). Tap for details:
 * percentage, counts and a per-region breakdown.
 */
export function SummaryBar() {
  const travel = useStore((s) => s.travel);
  const s = summarize(travel);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDoc); document.removeEventListener('keydown', onKey); };
  }, [open]);
  const regions = useMemo(
    () => (open ? regionBreakdown(Object.values(travel).filter((r) => r.visited).map((r) => r.id)) : []),
    [open, travel],
  );
  const pct = fmtPercent(s.percent);
  return (
    <div className="summary-wrap" ref={ref}>
      <button type="button" className="summary" aria-expanded={open} aria-controls="summary-details" onClick={() => setOpen(!open)}
        title={`${pct}% of ${s.total} countries visited`}>
        <Ring percent={s.percent} />
        <span className="summary-main">
          <b className="num">{s.visited}</b><span className="of">/{s.total}</span><span className="lbl">visited</span>
        </span>
        {s.want > 0 && (
          <span className="summary-want"><IconStar filled size={12} className="want-ic" /><b>{s.want}</b><span className="sr-only"> want to visit</span></span>
        )}
        <span className="sr-only">, {pct}%</span>
        <IconChevron size={14} className="summary-chev" />
      </button>
      {open && (
        <div className="summary-pop" id="summary-details" role="region" aria-label="Travel details">
          <p className="sp-head"><b>{pct}%</b><span>of the world’s {s.total} countries</span></p>
          <div className="sp-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, s.percent)}%` }} /></div>
          <ul className="sp-counts">
            <li><b>{s.visited}</b><span><i style={{ background: TRACK.visited }} />Visited</span></li>
            <li><b>{s.want}</b><span><i style={{ background: TRACK.want }} />Want to visit</span></li>
            <li><b>{s.total - s.visited}</b><span><i style={{ background: TRACK.unvisited }} />Not yet</span></li>
          </ul>
          <p className="sp-title">By region</p>
          <ul className="sp-regions">
            {regions.map((r) => (
              <li key={r.region}>
                <span>{r.region}</span>
                <span className="sp-mini" aria-hidden="true"><i style={{ width: `${r.total ? (r.visited / r.total) * 100 : 0}%` }} /></span>
                <span className="sp-n"><b>{r.visited}</b>/{r.total}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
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
          <li><i style={{ background: TRACK.partVisited }} /> Province or state not visited yet, in a visited country (China’s Provinces tab, the US States tab)</li>
          <li><i className="sel" /> Selected</li>
          <li><i style={{ background: TRACK.territory }} /> Territory (not one of the 197)</li>
          {showDisputed && <li><i className="dash" style={{ borderColor: TRACK.disputed }} /> Disputed area boundary</li>}
          <li><i className="dot" /> Small country marker — tap to select</li>
        </ul>
      )}
    </div>
  );
}
