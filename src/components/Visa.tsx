/** Entry requirements for the person's passport: picker, sheet badge and Overview section. */
import { Link } from 'react-router-dom';
import { loadVisas } from '../data/reference';
import { useAsync } from '../lib/hooks';
import { setPref, useStore } from '../state/store';
import { showToast } from '../state/toast';
import { requirementFor, visaBadge, visaDetail, type VisaFile, type VisaRequirement } from '../shared/visa';
import { fmtDayMonthYear } from '../lib/format';

export function useVisaFile(): VisaFile | null {
  return useAsync(loadVisas, []).data;
}

export function passportName(file: VisaFile | null, id: string | null): string | null {
  if (!file || !id) return null;
  return file.passports.find(([p]) => p === id)?.[1] ?? null;
}

/** Requirement for the saved passport at one destination, or null when unset or unknown. */
export function useVisa(destId: string): { passport: string | null; name: string | null; req: VisaRequirement | null; file: VisaFile | null } {
  const passport = useStore((s) => s.prefs.passport);
  const file = useVisaFile();
  const req = file && passport ? requirementFor(file, passport, destId) : null;
  return { passport, name: passportName(file, passport), req, file };
}

export function savePassport(file: VisaFile | null, id: string | null) {
  setPref('passport', id);
  const name = passportName(file, id);
  showToast(id ? `Passport saved: ${name ?? id.toUpperCase()}` : 'Passport cleared');
}

/** Native select: searchable by typing on desktop, the system picker on phones. */
export function PassportSelect({ id, label = 'Passport nationality' }: { id: string; label?: string }) {
  const file = useVisaFile();
  const passport = useStore((s) => s.prefs.passport);
  return (
    <label htmlFor={id}>
      {label}
      <select id={id} value={passport ?? ''} disabled={!file} onChange={(e) => savePassport(file, e.target.value || null)}>
        <option value="">{file ? 'Not set' : 'Loading…'}</option>
        {file?.passports.map(([pid, name]) => <option key={pid} value={pid}>{name}</option>)}
      </select>
    </label>
  );
}

export function VisaBadge({ req }: { req: VisaRequirement }) {
  return <span className={`visa-badge v-${req.kind}`}>{visaBadge(req)}</span>;
}

/** One line in the sheet header, visible on every tab. Hidden until a passport is chosen. */
export function VisaLine({ id }: { id: string }) {
  const { req, name } = useVisa(id);
  if (!req) return null;
  return (
    <p className="panel-visa">
      <span className="sr-only">Entry requirement: </span>
      <VisaBadge req={req} />
      {req.kind !== 'own' && name && <span className="panel-visa-for">{name} passport</span>}
    </p>
  );
}

/** Overview section: the requirement in words, where it comes from, and a way to set or change the passport. */
export function VisaSection({ id }: { id: string }) {
  const { passport, req, name, file } = useVisa(id);
  return (
    <section aria-labelledby="visa-h" className="visa-section">
      <h3 id="visa-h">Entry requirements {name && <span className="muted small">{name} passport · tourist visit</span>}</h3>
      {!passport ? (
        <>
          <p>Choose your passport to see whether you need a visa here. It’s saved on this device and used for every country.</p>
          <PassportSelect id="visa-passport-inline" label="Your passport" />
        </>
      ) : !file ? (
        <p className="muted">Loading…</p>
      ) : !req ? (
        <p className="gap">No entry information for this passport and destination.</p>
      ) : (
        <>
          <p className="visa-row"><VisaBadge req={req} /></p>
          <p>{visaDetail(req)}</p>
        </>
      )}
      {file && passport && (
        <p className="muted">
          <a href={file.source.url} target="_blank" rel="noopener noreferrer">Passport Index data</a>, updated {fmtDayMonthYear(file.version)}.
          {' '}Rules change and depend on the purpose and length of your stay: confirm with the destination’s official government website or embassy before you travel.
          {' '}<Link to="/settings#passport">Change passport</Link>
        </p>
      )}
    </section>
  );
}
