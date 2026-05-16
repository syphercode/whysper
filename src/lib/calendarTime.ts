/**
 * Small date utilities for the Calendar feature.
 * All dates flow through native Date objects; we treat the user's local
 * timezone as authoritative for display and grid math.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export function startOfDay(d: Date): Date {
  const n = new Date(d);
  n.setHours(0, 0, 0, 0);
  return n;
}

export function endOfDay(d: Date): Date {
  const n = new Date(d);
  n.setHours(23, 59, 59, 999);
  return n;
}

export function addDays(d: Date, days: number): Date {
  const n = new Date(d);
  n.setDate(n.getDate() + days);
  return n;
}

export function addMonths(d: Date, months: number): Date {
  const n = new Date(d);
  n.setMonth(n.getMonth() + months);
  return n;
}

/** Sunday-start week. */
export function startOfWeek(d: Date): Date {
  const n = startOfDay(d);
  n.setDate(n.getDate() - n.getDay());
  return n;
}

export function startOfMonth(d: Date): Date {
  const n = new Date(d.getFullYear(), d.getMonth(), 1);
  n.setHours(0, 0, 0, 0);
  return n;
}

export function endOfMonth(d: Date): Date {
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 0);
  n.setHours(23, 59, 59, 999);
  return n;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/** Inclusive list of 42 day-cells covering the displayed month grid. */
export function monthGrid(month: Date): Date[] {
  const first = startOfMonth(month);
  const gridStart = startOfWeek(first);
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
}

export function weekGrid(anchor: Date): Date[] {
  const start = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function formatDayLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

export function formatTime(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatRange(start: Date, end: Date): string {
  const sameDay = isSameDay(start, end);
  if (sameDay) return `${formatTime(start)} – ${formatTime(end)}`;
  return `${start.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} – ${end.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
}

export function formatMonth(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

export function meetingOverlapsDay(startIso: string, endIso: string, day: Date): boolean {
  const s = Date.parse(startIso);
  const e = Date.parse(endIso);
  return e > startOfDay(day).getTime() && s < endOfDay(day).getTime();
}

export function isPast(iso: string): boolean {
  return Date.parse(iso) < Date.now();
}

/**
 * Build a default 30-minute slot starting at the next half-hour from `now`.
 * Returns { start, end } as ISO strings — useful when prefilling the create modal.
 */
export function nextHalfHourSlot(now = new Date()): { start: string; end: string } {
  const start = new Date(now);
  start.setSeconds(0, 0);
  const m = start.getMinutes();
  if (m >= 30) {
    start.setHours(start.getHours() + 1);
    start.setMinutes(0);
  } else {
    start.setMinutes(30);
  }
  const end = new Date(start.getTime() + 30 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

/**
 * Convert an ISO timestamp into the value an <input type="datetime-local"> expects:
 * `YYYY-MM-DDTHH:MM` in local time.
 */
export function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function localInputToIso(value: string): string {
  // value is local time without TZ; new Date() interprets it as local.
  return new Date(value).toISOString();
}

export { DAY_MS };
