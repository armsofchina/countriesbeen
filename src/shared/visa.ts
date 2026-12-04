/**
 * Entry requirements by passport. Shared by the data pipeline (which encodes
 * the Passport Index dataset into compact tokens) and the app (which decodes
 * them for the country sheet).
 *
 * Token per passport → destination pair:
 *   F<days>  visa-free for <days> days      F   visa-free, no day limit given
 *   A        visa on arrival                T   electronic travel authorisation
 *   E        e-visa                         V   visa required before travel
 *   N        no admission                   S   the passport's own country
 *   (empty)  no data
 */

export type VisaKind = 'free' | 'voa' | 'eta' | 'evisa' | 'required' | 'none' | 'own';
export interface VisaRequirement { kind: VisaKind; days?: number }

export interface VisaFile {
  /** Dataset date ("Last updated" in the source README), YYYY-MM-DD. */
  version: string;
  /** When the pipeline last downloaded and checked it, YYYY-MM-DD. */
  checked: string;
  source: { name: string; url: string; license: string; origin: string };
  /** Destination ids, in the order used by every row. */
  dest: string[];
  /** Passports offered in Settings: [id, name]. Ids are destination ids, plus hkg and mac. */
  passports: [string, string][];
  /** Comma-separated tokens per passport id, aligned with `dest`. */
  rows: Record<string, string>;
}

/** Passport ids are lower-case three-letter codes (destination ids, plus hkg and mac). */
export function isPassportId(v: unknown): v is string {
  return typeof v === 'string' && /^[a-z]{3}$/.test(v);
}

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** The dataset README's "Last updated: **17 February 2026**" → "2026-02-17". */
export function parseDatasetDate(readme: string): string | null {
  const m = readme.match(/Last updated:\s*\**\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  if (month < 0) return null;
  return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Encode a raw dataset value ("90", "visa free", "e-visa", "-1", ...). Returns null if unrecognised. */
export function encodeRequirement(raw: string): string | null {
  const v = raw.trim().toLowerCase();
  if (/^\d+$/.test(v)) return Number(v) > 0 ? `F${Number(v)}` : null;
  switch (v) {
    case 'visa free': return 'F';
    case 'visa on arrival': return 'A';
    case 'eta': return 'T';
    case 'e-visa': return 'E';
    case 'visa required': return 'V';
    case 'no admission': return 'N';
    case '-1': return 'S';
    default: return null;
  }
}

export function decodeToken(token: string | undefined): VisaRequirement | null {
  if (!token) return null;
  switch (token[0]) {
    case 'F': {
      const days = Number(token.slice(1));
      return token.length > 1 && days > 0 ? { kind: 'free', days } : { kind: 'free' };
    }
    case 'A': return { kind: 'voa' };
    case 'T': return { kind: 'eta' };
    case 'E': return { kind: 'evisa' };
    case 'V': return { kind: 'required' };
    case 'N': return { kind: 'none' };
    case 'S': return { kind: 'own' };
    default: return null;
  }
}

/** Look up the requirement for one passport and destination. */
export function requirementFor(file: VisaFile, passport: string, destId: string): VisaRequirement | null {
  if (passport === destId) return { kind: 'own' };
  const row = file.rows[passport];
  const i = file.dest.indexOf(destId);
  if (!row || i < 0) return null;
  return decodeToken(row.split(',')[i]);
}

export const VISA_LABEL: Record<VisaKind, string> = {
  free: 'Visa-free',
  voa: 'Visa on arrival',
  eta: 'eTA',
  evisa: 'eVisa',
  required: 'Visa required',
  none: 'No admission',
  own: 'Your passport country',
};

/** One-line explanation shown under the badge. */
export function visaDetail(r: VisaRequirement): string {
  switch (r.kind) {
    case 'free': return r.days ? `Stay up to ${r.days} days without a visa.` : 'No visa needed; the stay limit varies or does not apply.';
    case 'voa': return 'Get the visa when you land; a fee may apply.';
    case 'eta': return 'Apply online for an electronic travel authorisation before you fly.';
    case 'evisa': return 'Apply for the visa online before you travel.';
    case 'required': return 'Apply for a visa at an embassy or consulate before you travel.';
    case 'none': return 'Entry is currently not permitted for holders of this passport.';
    case 'own': return 'No visa needed: this is the country that issued your passport.';
  }
}

/** Short badge text, e.g. "Visa-free · 90 days". */
export function visaBadge(r: VisaRequirement): string {
  return r.kind === 'free' && r.days ? `${VISA_LABEL.free} · ${r.days} days` : VISA_LABEL[r.kind];
}
