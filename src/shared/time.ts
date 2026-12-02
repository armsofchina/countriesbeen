/**
 * Timezone-aware helpers. Local airport clock times are never subtracted
 * directly: they are first converted to UTC with the airport's IANA zone.
 */

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at instant `utcMs`, in minutes (e.g. +60 for CET in winter). */
export function tzOffsetMinutes(utcMs: number, tz: string): number {
  const parts = Object.fromEntries(dtf(tz).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return Math.round((asUtc - utcMs) / 60000);
}

/** Converts a local wall-clock time at `tz` to a UTC timestamp (ms). */
export function zonedTimeToUtc(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  const off1 = tzOffsetMinutes(naive, tz);
  let utc = naive - off1 * 60000;
  const off2 = tzOffsetMinutes(utc, tz);
  if (off2 !== off1) utc = naive - off2 * 60000;
  return utc;
}

/** Minutes between two local times at (possibly different) airports, or null if unknown. */
export function minutesBetween(
  a: { date: string | null; time: string | null; tz: string | null },
  b: { date: string | null; time: string | null; tz: string | null },
): number | null {
  if (!a.date || !a.time || !a.tz || !b.date || !b.time || !b.tz) return null;
  try {
    return Math.round((zonedTimeToUtc(b.date, b.time, b.tz) - zonedTimeToUtc(a.date, a.time, a.tz)) / 60000);
  } catch {
    return null;
  }
}

/** Whole calendar days between two local dates (for "+1 day" arrival badges). */
export function dayDifference(fromDate: string | null, toDate: string | null): number {
  if (!fromDate || !toDate) return 0;
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000);
}

/** Today's date in the user's local timezone as YYYY-MM-DD. */
export function localTodayIso(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
