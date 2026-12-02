/** Country details: bottom sheet on mobile, side panel on desktop. */
import { useEffect, useRef, useState } from 'react';
import { DEST_BY_ID, STATS } from '../data/reference';
import { statusOf, STATUS_LABEL } from '../lib/colors';
import { useStore } from '../state/store';
import { StatusToggles } from './StatusToggles';
import { Overview } from './tabs/Overview';
import { HistoryReligion, TopAttractions } from './tabs/Places';
import { FlightsTab } from './flights/FlightsTab';
import { fmtCompact } from '../lib/format';
import { IconClose, IconPin, flagEmoji } from './Icons';

export type Tab = 'overview' | 'attractions' | 'history' | 'flights';
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'attractions', label: 'Top attractions' },
  { id: 'history', label: 'History & religion' },
  { id: 'flights', label: 'Flights' },
];

interface Props {
  id: string;
  tab: Tab;
  desktop: boolean;
  expanded: boolean;
  onExpanded: (v: boolean) => void;
  onTab: (t: Tab) => void;
  onClose: () => void;
  onShowOnGlobe?: () => void;
}

export function CountryPanel({ id, tab, desktop, expanded, onExpanded, onTab, onClose, onShowOnGlobe }: Props) {
  const d = DEST_BY_ID.get(id);
  const rec = useStore((s) => s.travel[id]);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  const [dragDy, setDragDy] = useState(0);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    bodyRef.current?.scrollTo({ top: 0 });
  }, [id]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!d) return null;
  const pop = STATS.countries[id]?.pop;

  return (
    <aside
      className={`panel ${desktop ? 'side' : 'sheet'} ${expanded ? 'expanded' : ''}`}
      aria-labelledby="panel-title"
      style={!desktop && dragDy ? { transform: `translateY(${Math.max(-40, dragDy)}px)` } : undefined}
    >
      {!desktop && (
        <button
          type="button"
          className="sheet-handle"
          aria-label={expanded ? 'Collapse details' : 'Expand details'}
          aria-expanded={expanded}
          onClick={() => onExpanded(!expanded)}
          onPointerDown={(e) => { dragStart.current = e.clientY; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (dragStart.current != null) setDragDy(e.clientY - dragStart.current); }}
          onPointerUp={() => {
            if (dragStart.current != null) {
              if (dragDy < -40) onExpanded(true);
              else if (dragDy > 120) (expanded ? onExpanded(false) : onClose());
              else if (dragDy > 40) onExpanded(false);
            }
            dragStart.current = null;
            setDragDy(0);
          }}
        ><span /></button>
      )}
      <header className="panel-head">
        <div className="title-row">
          <span className="panel-flag" aria-hidden="true">{flagEmoji(d.iso2)}</span>
          <div className="title-text">
            <p className="eyebrow">{[d.subregion, d.region].filter(Boolean).join(' · ') || 'Destination'}</p>
            <h2 id="panel-title" ref={headingRef} tabIndex={-1}>{d.name}</h2>
          </div>
          <button type="button" className="icon close" onClick={onClose} aria-label="Close details"><IconClose size={20} /></button>
        </div>
        <p className="panel-meta">
          <span className={`status-dot s-${statusOf(rec)}`} aria-hidden="true" />
          <span>{STATUS_LABEL[statusOf(rec)]}</span>
          {pop != null && <><span className="dot-sep" aria-hidden="true">·</span><span>{fmtCompact(pop)} people</span></>}
          {onShowOnGlobe && <><span className="dot-sep" aria-hidden="true">·</span><button type="button" className="link" onClick={onShowOnGlobe}><IconPin size={14} /> Show on globe</button></>}
        </p>
        <StatusToggles id={id} />
        <div className="tabs" role="tablist" aria-label="Country details">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`tabpanel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className={tab === t.id ? 'on' : ''}
              onClick={() => { onTab(t.id); if (!desktop) onExpanded(true); }}
              onKeyDown={(e) => {
                const i = TABS.findIndex((x) => x.id === tab);
                if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                  onTab(next.id);
                  document.getElementById(`tab-${next.id}`)?.focus();
                }
              }}
            >{t.label}</button>
          ))}
        </div>
      </header>
      <div className="panel-body" ref={bodyRef} role="tabpanel" id={`tabpanel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'overview' && <Overview id={id} />}
        {tab === 'attractions' && <TopAttractions id={id} />}
        {tab === 'history' && <HistoryReligion id={id} />}
        {tab === 'flights' && <FlightsTab id={id} />}
      </div>
    </aside>
  );
}
