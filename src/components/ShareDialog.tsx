/**
 * "Share your map": builds a privacy-preserving public link from the visited set.
 * Works offline (pure encoding); nothing is uploaded.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { CORE_IDS } from '../data/reference';
import { summarize, useStore } from '../state/store';
import { encodeShareCode, shareUrl } from '../lib/share-code';
import { canShareFiles, copyText, downloadBlob, shareBlob } from '../lib/share';
import { renderShareImage, shareImageFilename } from '../lib/share-image';
import { showToast } from '../state/toast';
import { IconClose, IconLink, IconLock, IconShare } from './Icons';

const CORE = new Set(CORE_IDS);

export function ShareDialog({ onClose }: { onClose: () => void }) {
  const travel = useStore((s) => s.travel);
  const [includeWant, setIncludeWant] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const sum = summarize(travel);

  const { url, visitedCount, wantCount, visited, want } = useMemo(() => {
    const visited = Object.values(travel).filter((r) => r.visited && CORE.has(r.id)).map((r) => r.id);
    const want = Object.values(travel).filter((r) => r.wantToVisit && CORE.has(r.id)).map((r) => r.id);
    const code = encodeShareCode(visited, includeWant ? want : null);
    return { url: shareUrl(window.location.origin, code), visitedCount: visited.length, wantCount: want.length, visited, want };
  }, [travel, includeWant]);

  // Share as image: rendered on this device whenever the content changes.
  const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  useEffect(() => {
    if (!visited.length) return;
    let alive = true;
    let objectUrl: string | null = null;
    setImageError(null);
    renderShareImage({ visited: new Set(visited), want: includeWant ? new Set(want) : null, total: sum.total, host: window.location.host })
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setImage((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { blob, url: objectUrl! }; });
      })
      .catch((e: Error) => alive && setImageError(e.message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visited.join(','), want.join(','), includeWant]);
  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

  const filename = shareImageFilename();
  const shareImage = async () => {
    if (!image) return;
    try {
      await shareBlob(filename, image.blob, `I've visited ${visitedCount} of ${sum.total} countries.`);
    } catch {
      downloadBlob(filename, image.blob);
      showToast('Image downloaded');
    }
  };

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const canShareNative = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = async () => {
    const ok = await copyText(url);
    showToast(ok ? 'Link copied' : 'Copy failed — select the link and copy it');
  };
  const nativeShare = async () => {
    try {
      await navigator.share({ title: 'My travel map', text: `I've visited ${visitedCount} of ${sum.total} countries.`, url });
    } catch (e) {
      if ((e as Error).name !== 'AbortError') void copy();
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <div className="modal-head">
          <div>
            <p className="eyebrow">Share your map</p>
            <h2 id="share-title">{visitedCount} {visitedCount === 1 ? 'country' : 'countries'} visited</h2>
            <p className="muted small">{sum.percent.toFixed(1)}% of {sum.total}</p>
          </div>
          <button ref={closeRef} type="button" className="icon close" aria-label="Close" onClick={onClose}><IconClose size={20} /></button>
        </div>

        {visitedCount === 0 ? (
          <p className="gap">Mark some countries as visited first. Then you can share your map.</p>
        ) : (
          <>
            <label className="share-link">
              <span className="sr-only">Public link</span>
              <IconLink size={18} />
              <input type="text" readOnly value={url} onFocus={(e) => e.currentTarget.select()} aria-label="Public link to your map" />
            </label>
            <div className="row">
              <button type="button" className="primary" onClick={() => void copy()}>Copy link</button>
              {canShareNative && <button type="button" className="secondary" onClick={() => void nativeShare()}><IconShare size={18} /> Share…</button>}
              <a className="button secondary" href={url} target="_blank" rel="noopener">Preview</a>
            </div>
            <label className="check">
              <input type="checkbox" checked={includeWant} onChange={(e) => setIncludeWant(e.target.checked)} disabled={wantCount === 0} />
              <span>Also include my want-to-visit list {wantCount ? `(${wantCount})` : '(empty)'}</span>
            </label>

            <div className="share-image">
              <h3>Share as image</h3>
              {imageError ? <p className="gap">{imageError}</p> : image ? (
                <img src={image.url} width={1080} height={1350} alt={`Image of your travel map: ${visitedCount} countries visited`} className="share-preview" />
              ) : <div className="share-preview placeholder" role="status">Creating image…</div>}
              <div className="row">
                {image && canShareFiles(image.blob, filename) && <button type="button" className="primary" onClick={() => void shareImage()}>Share image</button>}
                <button type="button" className="secondary" disabled={!image} onClick={() => { if (image) { downloadBlob(filename, image.blob); showToast('Image downloaded'); } }}>Download PNG</button>
              </div>
              <p className="small muted">Made on this device. Like the link, it shows only countries, nothing about you.</p>
            </div>
          </>
        )}

        <div className="privacy-note">
          <p className="privacy-title"><IconLock size={16} /> How this link protects your privacy</p>
          <ul>
            <li>The link contains <b>only the list of countries</b>: no name, account, email, device ID or location.</li>
            <li>It is <b>the same link for everyone</b> with exactly the same countries, so it doesn’t single you out.</li>
            <li>Nothing is uploaded or stored. The countries are encoded after the “#”, and browsers don’t send that part to our server.</li>
            <li>Anyone who has the link can see these countries, and a link can’t be withdrawn. If your countries change, you get a new link; old links keep showing the old list.</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
