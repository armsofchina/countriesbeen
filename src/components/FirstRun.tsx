/** First-run intro over the globe: one question, two ways to start, and a privacy promise. */
import { IconClipboard, IconClose, IconLock, IconSearch } from './Icons';

interface Props {
  onFind: () => void;
  onPaste: () => void;
  onDismiss: () => void;
}

export function FirstRun({ onFind, onPaste, onDismiss }: Props) {
  return (
    <section className="first-run" aria-labelledby="first-run-h">
      <div className="first-run-card">
        <button type="button" className="icon first-run-close" onClick={onDismiss} aria-label="Hide the introduction"><IconClose size={18} /></button>
        <h1 id="first-run-h">Where have you been?</h1>
        <p className="first-run-lede">Tap a country or search to start your travel map.</p>
        <div className="first-run-actions">
          <button type="button" className="primary" onClick={onFind}><IconSearch size={18} />Find a country</button>
          <button type="button" className="secondary" onClick={onPaste}><IconClipboard size={18} />Paste your list</button>
        </div>
        <p className="first-run-note"><IconLock size={15} />Your map stays on this device.</p>
      </div>
    </section>
  );
}
