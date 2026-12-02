import { applyUpdate, retryOffline, useOfflineState } from '../pwa/offline';
import { useOnline } from '../lib/hooks';

export function OfflineBadge({ detailed = false }: { detailed?: boolean }) {
  const st = useOfflineState();
  const online = useOnline();
  return (
    <div className={`offline-badge ${st.status}`} role="status" aria-live="polite">
      {!online && <span className="pill warn">Offline</span>}
      {st.status === 'downloading' && <span className="pill">Downloading offline data…{st.total ? ` (${st.done}/${st.total})` : ''}</span>}
      {st.status === 'checking' && <span className="pill">Checking offline data…</span>}
      {st.status === 'ready' && <span className="pill ok">Ready for offline use</span>}
      {st.status === 'unsupported' && detailed && <span className="pill warn">This browser cannot store the app for offline use.</span>}
      {st.status === 'dev' && detailed && <span className="pill">Offline caching is disabled in development builds.</span>}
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
