export const fmtInt = (n: number) => new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(n);
export const fmtCompact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
/** Plain-language population for headers: "123.1 million people", "1.46 billion people", "398,000 people". */
export function fmtPeople(n: number): string {
  const trim = (v: number, digits: number) => v.toFixed(digits).replace(/\.?0+$/, '');
  if (n >= 1e9) return `${trim(n / 1e9, 2)} billion people`;
  if (n >= 1e6) return `${trim(n / 1e6, 1)} million people`;
  return `${fmtInt(Math.round(n / 1000) * 1000 || n)} people`;
}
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

/** "2026-02-17" → "17 Feb 2026". */
export function fmtDayMonthYear(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(d);
}

export function ordinalPopulation(n: number | null): string {
  return n == null ? 'Not available' : fmtInt(n);
}
