/** Country details: ivory bottom sheet on mobile, side panel on desktop. */
import { useEffect, useRef, useState } from 'react';
import { DEST_BY_ID, STATS } from '../data/reference';
import { statusOf, STATUS_LABEL } from '../lib/colors';
import { useStore } from '../state/store';
import { StatusActions } from './StatusToggles';
import { VisaLine } from './Visa';
import { Overview } from './tabs/Overview';
import { HistoryReligion, TopAttractions } from './tabs/Places';
import { FlightsTab } from './flights/FlightsTab';
import { fmtPeople } from '../lib/format';
import { IconClose, IconPin, flagEmoji } from './Icons';

/** URL-level view: Explore has two sub-views (Sights, Heritage) so each can be linked. */
export type Tab = 'overview' | 'sights' | 'heritage' | 'flights';
export const TAB_VALUES: Tab[] = ['overview', 'sights', 'heritage', 'flights'];
/** Older links used separate tabs for attractions and history. */
export const LEGACY_TABS: Record<string, Tab> = { attractions: 'sights', history: 'heritage' };

type TopTab = 'overview' | 'explore' | 'flights';
const TABS: { id: TopTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'explore', label: 'Explore' },
  { id: 'flights', label: 'Flights' },
];
const topOf = (t: Tab): TopTab => (t === 'sights' || t === 'heritage' ? 'explore' : t);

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
  // Returning to Explore reopens the sub-view the person last used.
  const lastExplore = useRef<'sights' | 'heritage'>('sights');
  useEffect(() => { if (tab === 'sights' || tab === 'heritage') lastExplore.current = tab; }, [tab]);

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    bodyRef.current?.scrollTo({ top: 0 });
  }, [id]);
  // A different tab starts at its top.
  const topTab = topOf(tab);
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [topTab]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!d) return null;
  const pop = STATS.countries[id]?.pop;
  const status = statusOf(rec);
  const top = topTab;
  const pickTop = (t: TopTab) => onTab(t === 'explore' ? lastExplore.current : t);

  return (
    <aside
      className={`panel ivory ${desktop ? 'side' : 'sheet'} ${expanded ? 'expanded' : ''}`}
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
            <h2 id="panel-title" ref={headingRef} tabIndex={-1}>{d.name}</h2>
            <p className="panel-region">{[d.subregion, d.region].filter(Boolean).join(' · ') || 'Destination'}</p>
          </div>
          <button type="button" className="icon close" onClick={onClose} aria-label="Close details"><IconClose size={18} /></button>
        </div>
        <p className="panel-meta">
          {pop != null && <><span>{fmtPeople(pop)}</span><span className="dot-sep" aria-hidden="true">·</span></>}
          <span className={`panel-status s-${status}`}>{STATUS_LABEL[status]}</span>
          {onShowOnGlobe && <><span className="dot-sep" aria-hidden="true">·</span><button type="button" className="link" onClick={onShowOnGlobe}><IconPin size={14} /> Show on globe</button></>}
        </p>
        <VisaLine id={id} />
        <StatusActions id={id} />
      </header>
      <div className="tabs" role="tablist" aria-label="Country details">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`tab-${t.id}`}
            aria-selected={top === t.id}
            aria-controls={`tabpanel-${t.id}`}
            tabIndex={top === t.id ? 0 : -1}
            className={top === t.id ? 'on' : ''}
            onClick={() => { pickTop(t.id); if (!desktop) onExpanded(true); }}
            onKeyDown={(e) => {
              const i = TABS.findIndex((x) => x.id === top);
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                pickTop(next.id);
                document.getElementById(`tab-${next.id}`)?.focus();
              }
            }}
          >{t.label}</button>
        ))}
      </div>
      <div className="panel-body" ref={bodyRef} role="tabpanel" id={`tabpanel-${top}`} aria-labelledby={`tab-${top}`}>
        {top === 'overview' && <Overview id={id} />}
        {top === 'explore' && (
          <>
            <div className="seg-control" role="radiogroup" aria-label="Explore">
              {(['sights', 'heritage'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={tab === v} className={tab === v ? 'on' : ''} onClick={() => onTab(v)}>
                  {v === 'sights' ? 'Sights' : 'Heritage'}
                </button>
              ))}
            </div>
            {tab === 'sights' ? <TopAttractions id={id} /> : <HistoryReligion id={id} />}
          </>
        )}
        {top === 'flights' && <FlightsTab id={id} />}
      </div>
    </aside>
  );
}
