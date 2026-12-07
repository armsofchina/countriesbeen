/**
 * Country details: a bottom sheet on mobile, a side panel on desktop. Ivory by
 * default, or dark (Settings › Display › Country pages).
 *
 * The mobile sheet behaves like a native one: while it is half open, a vertical
 * swipe anywhere on it moves the sheet (up expands, down collapses or closes)
 * instead of scrolling a small strip of content or the page behind; once
 * expanded, the content scrolls on its own and a pull down from the top
 * collapses it again.
 */
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { useDarkSheet } from '../lib/hooks';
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

/* Sheet gesture thresholds (CSS pixels, and pixels per millisecond for flicks). */
const DRAG_SLOP = 8;
const EXPAND_AT = 40;
const COLLAPSE_AT = 60;
const CLOSE_AT = 110;
const PULL_TO_COLLAPSE = 90;
const FLICK = 0.5;

interface Drag {
  id: number;
  x0: number;
  y0: number;
  /** Sheet height when the drag started, and the most it may grow to. */
  h0: number;
  maxH: number;
  /** Past the slop: the sheet follows the finger and the pointer is captured. */
  active: boolean;
  lastY: number;
  lastT: number;
  vy: number;
}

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
  const bodyRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [dragDy, setDragDy] = useState(0);
  // Clicks that end a drag (on a button the swipe started on) are swallowed. Starts at
  // -Infinity: performance.now() counts from page load, so 0 would swallow early taps.
  const dragEndedAt = useRef(Number.NEGATIVE_INFINITY);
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
  // Expanded: pulling down from the top of the content collapses the sheet. Touch events
  // keep arriving while the browser scrolls natively, unlike pointer events.
  useEffect(() => {
    const b = bodyRef.current;
    if (!b || desktop || !expanded) return;
    let start: { x: number; y: number; top: number } | null = null;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = e.touches.length === 1 ? { x: t.clientX, y: t.clientY, top: b.scrollTop } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      if (!start || !t) return;
      const dy = t.clientY - start.y;
      const dx = t.clientX - start.x;
      if (start.top <= 0 && b.scrollTop <= 0 && dy > PULL_TO_COLLAPSE && dy > Math.abs(dx) * 1.5) onExpanded(false);
      start = null;
    };
    b.addEventListener('touchstart', onStart, { passive: true });
    b.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      b.removeEventListener('touchstart', onStart);
      b.removeEventListener('touchend', onEnd);
    };
  }, [desktop, expanded, onExpanded]);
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

  /* Sheet dragging (mobile only). Expanded, the content area scrolls natively instead. */
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (desktop || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, [contenteditable="true"]')) return;
    if (expanded && bodyRef.current?.contains(target)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    drag.current = {
      id: e.pointerId, x0: e.clientX, y0: e.clientY, h0: rect.height,
      // As tall as the expanded sheet can get (7% of the screen stays visible above it).
      maxH: Math.max(rect.height, rect.bottom - window.innerHeight * 0.07),
      active: false, lastY: e.clientY, lastT: e.timeStamp, vy: 0,
    };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    const dy = e.clientY - g.y0;
    const dx = e.clientX - g.x0;
    if (!g.active) {
      if (Math.abs(dx) > DRAG_SLOP && Math.abs(dx) > Math.abs(dy)) { drag.current = null; return; }
      if (Math.abs(dy) < DRAG_SLOP) return;
      g.active = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    const dt = e.timeStamp - g.lastT;
    if (dt > 0) g.vy = (e.clientY - g.lastY) / dt;
    g.lastY = e.clientY;
    g.lastT = e.timeStamp;
    setDragDy(dy);
  };
  const endDrag = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = drag.current;
    if (!g || e.pointerId !== g.id) return;
    drag.current = null;
    if (!g.active) return;
    dragEndedAt.current = performance.now();
    const dy = e.clientY - g.y0;
    setDragDy(0);
    if (cancelled) return;
    const flickUp = g.vy < -FLICK;
    const flickDown = g.vy > FLICK;
    if (expanded) {
      if (dy > COLLAPSE_AT || (flickDown && dy > DRAG_SLOP)) onExpanded(false);
    } else if (dy < -EXPAND_AT || (flickUp && dy < -DRAG_SLOP)) {
      onExpanded(true);
    } else if (dy > CLOSE_AT || (flickDown && dy > EXPAND_AT)) {
      onClose();
    }
  };
  const onClickCapture = (e: ReactMouseEvent) => {
    if (performance.now() - dragEndedAt.current < 400) { e.preventDefault(); e.stopPropagation(); }
  };
  // While dragging: up grows the half-open sheet (up to its expanded height); down slides it away.
  let dragStyle: CSSProperties | undefined;
  if (!desktop && dragDy && drag.current) {
    const { h0, maxH } = drag.current;
    if (dragDy < 0 && !expanded) dragStyle = { height: `${Math.min(maxH, h0 - dragDy)}px`, transition: 'none' };
    else if (dragDy > 0) dragStyle = { transform: `translateY(${dragDy}px)`, transition: 'none' };
  }

  return (
    <aside
      className={`panel ${dark ? 'slate' : 'ivory'} ${desktop ? 'side' : 'sheet'} ${expanded ? 'expanded' : ''}`}
      aria-labelledby="panel-title"
      style={dragStyle}
      onPointerDown={desktop ? undefined : onPointerDown}
      onPointerMove={desktop ? undefined : onPointerMove}
      onPointerUp={desktop ? undefined : (e) => endDrag(e, false)}
      onPointerCancel={desktop ? undefined : (e) => endDrag(e, true)}
      onClickCapture={desktop ? undefined : onClickCapture}
    >
      {!desktop && (
        <button
          type="button"
          className="sheet-handle"
          aria-label={expanded ? 'Collapse details' : 'Expand details'}
          aria-expanded={expanded}
          onClick={() => onExpanded(!expanded)}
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
      <div
        className="panel-body"
        ref={bodyRef}
        role="tabpanel"
        id={`tabpanel-${top}`}
        aria-labelledby={`tab-${top}`}
        // A wheel or keyboard scroll in the half-open sheet opens it fully first.
        onScroll={desktop || expanded ? undefined : (e) => { if (e.currentTarget.scrollTop > 2) onExpanded(true); }}
      >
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
