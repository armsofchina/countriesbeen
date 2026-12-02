export const fmtInt = (n: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(n);
export const fmtCompact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const fmtPct = (n: number, digits = 1) => `${n.toFixed(digits)}%`;

export function fmtMoney(v: number | null | undefined, currency: string): string {
  if (v == null || !Number.isFinite(v)) return 'Price unavailable';
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 0 }).format(v);
  } catch {
    return `${fmtInt(v)} ${currency}`;
  }
}

/** PPP values are in international dollars, not US$: label them explicitly. */
export const fmtIntlDollars = (n: number) => `Int$ ${fmtInt(n)}`;

export function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

export function fmtDate(isoDate: string | null): string {
  if (!isoDate) return 'date unavailable';
  const d = new Date(`${isoDate}T12:00:00Z`);
  return new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d);
}

export function ordinalPopulation(n: number | null): string {
  return n == null ? 'Not available' : fmtInt(n);
}
