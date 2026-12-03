import { useEffect, useRef, useState } from 'react';
import { applyUpdate, retryOffline, useOfflineState, type OfflineState } from '../pwa/offline';
import { useOnline } from '../lib/hooks';

/**
 * Offline status. In the globe's top bar it is a small dot (jade = ready,
 * pulsing brass with progress = downloading, ochre = no connection) that shows
 * the full text when tapped. Settings shows the full text. Errors and the
 * update prompt always appear in full because they need an action.
 */
export function OfflineBadge({ detailed = false }: { detailed?: boolean }) {
  const st = useOfflineState();
  const online = useOnline();
  return (
    <div className={`offline-badge ${detailed ? '' : 'compact '}${st.status}`} role="status" aria-live="polite">
      {detailed ? <DetailedStatus st={st} online={online} /> : <StatusDot st={st} online={online} />}
      {st.status === 'error' && (
        <span className="pill err">
          {st.error ?? 'Offline preparation failed.'}{' '}
          <button type="button" className="link" onClick={() => void retryOffline()}>Retry</button>
        </span>
      )}
      {st.updateAvailable && (
        <span className="pill update">
          A new version is available.{' '}
          <button type="button" className="link" onClick={applyUpdate} disabled={st.updating}>{st.updating ? 'Updating…' : 'Update now'}</button>
        </span>
      )}
    </div>
  );
}

function downloadingText(st: OfflineState): string {
  return `Downloading offline data…${st.total ? ` (${st.done}/${st.total})` : ''}`;
}

function DetailedStatus({ st, online }: { st: OfflineState; online: boolean }) {
  return (
    <>
      {!online && <span className="pill warn">Offline</span>}
      {st.status === 'downloading' && <span className="pill">{downloadingText(st)}</span>}
      {st.status === 'checking' && <span className="pill">Checking offline data…</span>}
      {st.status === 'ready' && <span className="pill ok">Ready for offline use</span>}
      {st.status === 'unsupported' && <span className="pill warn">This browser cannot store the app for offline use.</span>}
      {st.status === 'dev' && <span className="pill">Offline caching is disabled in development builds.</span>}
    </>
  );
}

const ARC = 2 * Math.PI * 8;

function StatusDot({ st, online }: { st: OfflineState; online: boolean }) {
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

  const busy = st.status === 'downloading' || st.status === 'checking';
  const ready = st.status === 'ready';
  if (online && !busy && !ready) return null; // errors/updates render as pills; unsupported/dev only in Settings

  const tone = !online ? 'warn' : busy ? 'busy' : 'ok';
  const progress = st.status === 'downloading' && st.total ? Math.min(1, st.done / st.total) : null;
  const title = !online ? 'Offline'
    : ready ? 'Ready for offline use'
    : st.status === 'downloading' ? downloadingText(st)
    : 'Checking offline data…';
  const detail = !online
    ? ready
      ? 'No connection right now. Everything still works and your changes are saved on this device. Flight prices need internet.'
      : 'No connection right now, and offline data isn’t fully downloaded yet. Connect to the internet to finish.'
    : ready
      ? 'Maps, country facts and your list are saved on this device, so the app works without internet.'
      : 'Keep the app open for a moment. After that it works without internet.';

  return (
    <div className="offline-dot-wrap" ref={ref}>
      <button type="button" className={`offline-dot ${tone}`} aria-expanded={open} aria-controls="offline-details" title={title} onClick={() => setOpen(!open)}>
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
          {progress !== null && (
            <>
              <circle className="sd-track" cx="10" cy="10" r="8" />
              <circle className="sd-arc" cx="10" cy="10" r="8" strokeDasharray={`${progress * ARC} ${ARC}`} transform="rotate(-90 10 10)" />
            </>
          )}
          <circle className="sd-core" cx="10" cy="10" r="4" />
        </svg>
        <span className="sr-only">{title}</span>
      </button>
      {open && (
        <div className={`status-pop ${tone}`} id="offline-details">
          <p className="status-pop-title">{title}</p>
          <p>{detail}</p>
        </div>
      )}
    </div>
  );
}
