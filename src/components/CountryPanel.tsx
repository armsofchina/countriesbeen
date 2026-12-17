/**
 * Country details. On phones it opens as a full-screen page over the globe and
 * scrolls as one: a slim bar with the close button (and the country's name once
 * the big title has scrolled away) and the tabs stay pinned at the top. On
 * desktop it is a side panel with the same layout. "Show on globe" minimises
 * the phone page to a small bar so the globe is visible; tapping it reopens.
 * Ivory by default, or dark (Settings › Display › Country pages).
 */
import { useEffect, useRef, useState } from 'react';
import { useDarkSheet } from '../lib/hooks';
import { DEST_BY_ID, STATS } from '../data/reference';
import { statusOf, STATUS_LABEL } from '../lib/colors';
import { useStore } from '../state/store';
import { StatusActions } from './StatusToggles';
import { VisaLine } from './Visa';
import { Overview } from './tabs/Overview';
import { HistoryReligion, TopAttractions } from './tabs/Places';
import { FlightsTab } from './flights/FlightsTab';
import { ProvincesTab } from './tabs/Provinces';
import { PLACE_COUNTRIES } from '../shared/places';
import { fmtPeople } from '../lib/format';
import { IconChevron, IconClose, IconPin, flagEmoji } from './Icons';

/** URL-level view: Explore has two sub-views (Sights, Heritage) so each can be linked. */
export type Tab = 'overview' | 'provinces' | 'sights' | 'heritage' | 'flights';
export const TAB_VALUES: Tab[] = ['overview', 'provinces', 'sights', 'heritage', 'flights'];
/** Older links used separate tabs for attractions and history. */
export const LEGACY_TABS: Record<string, Tab> = { attractions: 'sights', history: 'heritage', states: 'provinces' };

type TopTab = 'overview' | 'provinces' | 'explore' | 'flights';
const ALL_TABS: { id: TopTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'provinces', label: 'Provinces' },
  { id: 'explore', label: 'Explore' },
  { id: 'flights', label: 'Flights' },
];
/** Provinces (States for the US) only for countries with places to tick off. */
const tabsFor = (id: string) => ALL_TABS.filter((t) => t.id !== 'provinces' || id in PLACE_COUNTRIES)
  .map((t) => (t.id === 'provinces' ? { ...t, label: PLACE_COUNTRIES[id].tab } : t));
const topOf = (t: Tab, id: string): TopTab => (t === 'sights' || t === 'heritage' ? 'explore' : t === 'provinces' && !(id in PLACE_COUNTRIES) ? 'overview' : t);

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
  const dark = useDarkSheet();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  // The big title has scrolled under the top bar: show the name in the bar instead.
  const [compact, setCompact] = useState(false);
  const minimised = !desktop && !expanded;
  // Returning to Explore reopens the sub-view the person last used.
  const lastExplore = useRef<'sights' | 'heritage'>('sights');
  useEffect(() => { if (tab === 'sights' || tab === 'heritage') lastExplore.current = tab; }, [tab]);

  // A different country (or reopening from the small bar) starts at the top.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true });
    scrollRef.current?.scrollTo({ top: 0 });
  }, [id, minimised]);
  // Switching tabs while they're pinned shows the new tab from its start, tabs still pinned.
  useEffect(() => {
    const sc = scrollRef.current;
    const tabs = tabsRef.current;
    if (!sc || !tabs) return;
    const pinnedAt = tabs.offsetTop - (barRef.current?.offsetHeight ?? 0);
    if (sc.scrollTop > pinnedAt) sc.scrollTop = pinnedAt;
  }, [tab]);
  useEffect(() => {
    const sc = scrollRef.current;
    const h = headingRef.current;
    if (!sc || !h || minimised) { setCompact(false); return; }
    // The title starts under the (see-through) bar, so it counts as gone once it has fully scrolled out.
    const io = new IntersectionObserver(([e]) => setCompact(!e.isIntersecting), { root: sc });
    io.observe(h);
    return () => io.disconnect();
  }, [id, minimised]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!d) return null;
  const pop = STATS.countries[id]?.pop;
  const status = statusOf(rec);
  const top = topOf(tab, id);
  const TABS = tabsFor(id);
  const pickTop = (t: TopTab) => onTab(t === 'explore' ? lastExplore.current : t);
  const theme = dark ? 'slate' : 'ivory';
  const closeButton = <button type="button" className="icon close" onClick={onClose} aria-label="Close details"><IconClose size={18} /></button>;

  if (minimised) {
    return (
      <aside className={`panel ${theme} sheet minimised`} aria-labelledby="panel-title">
        <div className="mini-bar" onClick={(e) => { if (e.target === e.currentTarget) onExpanded(true); }}>
          <span className="panel-flag" aria-hidden="true">{flagEmoji(d.iso2)}</span>
          <div className="title-text">
            <h2 id="panel-title" ref={headingRef} tabIndex={-1}>{d.name}</h2>
            <p className={`panel-region panel-status s-${status}`}>{STATUS_LABEL[status]}</p>
          </div>
          <button type="button" className="secondary mini-open" onClick={() => onExpanded(true)} aria-expanded={false}>
            Details<IconChevron size={16} />
          </button>
          {closeButton}
        </div>
      </aside>
    );
  }

  return (
    <aside className={`panel ${theme} ${desktop ? 'side' : 'sheet'}`} aria-labelledby="panel-title">
      <div className="panel-scroll" ref={scrollRef}>
        <div className={`panel-bar${compact ? ' compact' : ''}`} ref={barRef}>
          <p className="panel-bar-title" aria-hidden="true">
            <span className="panel-bar-flag">{flagEmoji(d.iso2)}</span>{d.name}
          </p>
          {closeButton}
        </div>
        <header className="panel-head">
          <div className="title-row">
            <span className="panel-flag" aria-hidden="true">{flagEmoji(d.iso2)}</span>
            <div className="title-text">
              <h2 id="panel-title" ref={headingRef} tabIndex={-1}>{d.name}</h2>
              <p className="panel-region">{[d.subregion, d.region].filter(Boolean).join(' · ') || 'Destination'}</p>
            </div>
          </div>
          <p className="panel-meta">
            {pop != null && <><span>{fmtPeople(pop)}</span><span className="dot-sep" aria-hidden="true">·</span></>}
            <span className={`panel-status s-${status}`}>{STATUS_LABEL[status]}</span>
            {onShowOnGlobe && <><span className="dot-sep" aria-hidden="true">·</span><button type="button" className="link" onClick={onShowOnGlobe}><IconPin size={14} /> Show on globe</button></>}
          </p>
          <VisaLine id={id} />
          <StatusActions id={id} />
        </header>
        <div className={`tabs${TABS.length > 3 ? ' four' : ''}`} role="tablist" aria-label="Country details" ref={tabsRef}>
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
              onClick={() => pickTop(t.id)}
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
        <div className="panel-body" role="tabpanel" id={`tabpanel-${top}`} aria-labelledby={`tab-${top}`}>
          {top === 'overview' && <Overview id={id} />}
          {top === 'provinces' && <ProvincesTab id={id} />}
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
      </div>
    </aside>
  );
}
