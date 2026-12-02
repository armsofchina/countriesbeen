/**
 * Paste a list of countries and mark them as visited after reviewing the matches.
 * Works offline: matching uses the bundled registry only.
 */
import { useId, useMemo, useState } from 'react';
import { DESTINATIONS, DEST_BY_ID, GEO_META } from '../data/reference';
import { AMBIGUOUS_LABELS, parseCountryList, type PasteContext, type PasteEntry } from '../lib/paste';
import { normalizeText } from '../lib/text';
import { restoreRecords, setFlagBatch, useStore } from '../state/store';
import { showToast } from '../state/toast';

const CONTEXT: PasteContext = {
  destinations: DESTINATIONS.filter((d) => d.core),
  territories: Object.values(GEO_META.territories).map((t) => ({ name: t.name, sovereign: t.sovereign })),
};

const nameOf = (id: string | undefined) => (id ? DEST_BY_ID.get(id)?.name ?? id : '');
const VIA: Record<string, string> = { alias: 'other name', code: 'country code', flag: 'flag emoji' };

/** Default choice for an entry: certain matches and confident suggestions are pre-selected. */
function defaultChoice(e: PasteEntry): string | null {
  if (e.status === 'match') return e.id ?? null;
  if (e.status === 'suggest' && e.confidence === 'high') return e.id ?? null;
  return null;
}

export function PasteVisited({ onDone }: { onDone?: () => void }) {
  const travel = useStore((s) => s.travel);
  const [text, setText] = useState('');
  const [overrides, setOverrides] = useState<Record<string, string | null>>({});
  const id = useId();
  const parsed = useMemo(() => parseCountryList(text, CONTEXT), [text]);
  const keyOf = (e: PasteEntry, i: number) => `${i}:${e.raw}`;
  const choiceOf = (e: PasteEntry, i: number) => {
    const k = keyOf(e, i);
    return k in overrides ? overrides[k] : defaultChoice(e);
  };
  const choose = (e: PasteEntry, i: number, v: string | null) => setOverrides((o) => ({ ...o, [keyOf(e, i)]: v }));

  const matches = parsed.entries.map((e, i) => ({ e, i })).filter(({ e }) => e.status === 'match');
  const ready = matches.filter(({ e }) => !travel[e.id!]?.visited);
  const already = matches.filter(({ e }) => travel[e.id!]?.visited);
  const review = parsed.entries.map((e, i) => ({ e, i })).filter(({ e }) => e.status === 'suggest' || e.status === 'territory');
  const unknown = parsed.entries.filter((e) => e.status === 'unknown');

  const selected = useMemo(() => {
    const ids = new Set<string>();
    parsed.entries.forEach((e, i) => {
      const c = choiceOf(e, i);
      if (c && !travel[c]?.visited) ids.add(c);
    });
    return [...ids];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, overrides, travel]);

  const apply = () => {
    const before = setFlagBatch(selected, 'visited', true);
    const n = before.length;
    setText('');
    setOverrides({});
    showToast(`Marked ${n} ${n === 1 ? 'country' : 'countries'} as visited`, { label: 'Undo', run: () => { restoreRecords(before); showToast('Undid pasted list'); } }, 9000);
    onDone?.();
  };

  const pasteFromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (t) setText((cur) => (cur ? `${cur}\n${t}` : t));
      else showToast('The clipboard is empty');
    } catch {
      showToast('Clipboard access was blocked — paste into the box instead');
    }
  };

  const labelFrom = (e: PasteEntry) => {
    const name = nameOf(e.id);
    const differs = normalizeText(e.raw) !== normalizeText(name);
    return (
      <>
        <b>{name}</b>
        {differs && <span className="muted small"> · from “{e.raw}”{e.via && VIA[e.via] ? ` (${VIA[e.via]})` : ''}</span>}
        {e.repeats ? <span className="muted small"> · listed {e.repeats + 1}×</span> : null}
      </>
    );
  };

  return (
    <div className="paste-visited">
      <label htmlFor={`${id}-text`}>Paste countries you have visited</label>
      <textarea
        id={`${id}-text`}
        rows={5}
        value={text}
        onChange={(e) => { setText(e.target.value); setOverrides({}); }}
        placeholder={'One per line or separated by commas, e.g.\nFrance\nJapan, Peru, USA\n🇮🇹 Italy (2019)'}
        spellCheck={false}
      />
      <div className="row">
        <button type="button" className="secondary" onClick={() => void pasteFromClipboard()}>Paste from clipboard</button>
        {text && <button type="button" className="link" onClick={() => { setText(''); setOverrides({}); }}>Clear</button>}
      </div>
      <p className="small muted">Names, other names (USA, Burma, Holy See…), capitalised ISO codes (FR, DEU) and flag emoji are recognised. Nothing changes until you confirm.</p>

      {text.trim() && (
        <div className="paste-review" aria-live="polite">
          {ready.length > 0 && (
            <section>
              <h4>Ready to mark as visited ({ready.length})</h4>
              <ul className="paste-list">
                {ready.map(({ e, i }) => (
                  <li key={keyOf(e, i)}>
                    <label className="check">
                      <input type="checkbox" checked={choiceOf(e, i) === e.id} onChange={(ev) => choose(e, i, ev.target.checked ? e.id! : null)} />
                      <span>{labelFrom(e)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {review.length > 0 && (
            <section>
              <h4>Please check ({review.length})</h4>
              <ul className="paste-list">
                {review.map(({ e, i }) => (
                  <li key={keyOf(e, i)}>
                    {e.candidates ? (
                      <label>
                        <span>{e.note}</span>
                        <select value={choiceOf(e, i) ?? ''} onChange={(ev) => choose(e, i, ev.target.value || null)}>
                          <option value="">Skip</option>
                          {e.candidates.map((c) => <option key={c} value={c}>{AMBIGUOUS_LABELS[c] ?? nameOf(c)}</option>)}
                        </select>
                      </label>
                    ) : e.status === 'territory' ? (
                      <>
                        <p className="small">“{e.raw}”: {e.note}</p>
                        {e.id && (
                          <label className="check">
                            <input type="checkbox" checked={choiceOf(e, i) === e.id} onChange={(ev) => choose(e, i, ev.target.checked ? e.id! : null)} />
                            <span>Mark {nameOf(e.id)} as visited instead{travel[e.id]?.visited ? ' (already visited)' : ''}</span>
                          </label>
                        )}
                      </>
                    ) : (
                      <label className="check">
                        <input type="checkbox" checked={choiceOf(e, i) === e.id} onChange={(ev) => choose(e, i, ev.target.checked ? e.id! : null)} />
                        <span>Did you mean <b>{nameOf(e.id)}</b>? <span className="muted small">(you typed “{e.raw}”){travel[e.id!]?.visited ? ' · already visited' : ''}</span></span>
                      </label>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {already.length > 0 && (
            <details>
              <summary>Already visited ({already.length})</summary>
              <p className="small">{already.map(({ e }) => nameOf(e.id)).join(', ')}</p>
            </details>
          )}

          {unknown.length > 0 && (
            <section>
              <h4>Not recognised ({unknown.length})</h4>
              <p className="small muted">{unknown.map((e) => `“${e.raw}”`).join(', ')}</p>
              <p className="small muted">Check the spelling, or find these with the country search.</p>
            </section>
          )}

          {parsed.duplicates > 0 && <p className="small muted">{parsed.duplicates} repeated {parsed.duplicates === 1 ? 'entry was' : 'entries were'} counted once.</p>}

          <button type="button" className="primary wide" disabled={!selected.length} onClick={apply}>
            {selected.length ? `Mark ${selected.length} ${selected.length === 1 ? 'country' : 'countries'} as visited` : 'Nothing new to mark'}
          </button>
        </div>
      )}
    </div>
  );
}
