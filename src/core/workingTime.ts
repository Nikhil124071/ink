/**
 * Working-time calendar (§13). Deterministic: no AI, no network.
 *
 * Defaults come from the previous ADI SLA_Settings tab (confirmed by the owner on
 * 28 Nov 2026): 10:00–21:30 IST, Sunday off. Holidays and per-studio overrides are
 * passed in, so the database can own them.
 */
import type { Weekday } from './domain';

export type WorkCalendar = {
  /** Minutes after midnight, local studio time. */
  startMin: number;
  endMin: number;
  weeklyOff: Weekday[];
  /** yyyy-mm-dd dates (local) that are closed. */
  holidays: string[];
  /** Offset from UTC in minutes. India has no DST, so a fixed offset is exact. */
  utcOffsetMin: number;
};

export const DEFAULT_CALENDAR: WorkCalendar = {
  startMin: 10 * 60,
  endMin: 21 * 60 + 30,
  weeklyOff: ['Sun'],
  holidays: [],
  utcOffsetMin: 330, // IST
};

const DAYS: Weekday[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_MS = 86_400_000;

/** Local wall-clock parts for an instant. */
function local(ms: number, cal: WorkCalendar) {
  const shifted = new Date(ms + cal.utcOffsetMin * 60_000);
  const date = shifted.toISOString().slice(0, 10);
  const minute = shifted.getUTCHours() * 60 + shifted.getUTCMinutes() + shifted.getUTCSeconds() / 60;
  const dayStartUtc = ms - minute * 60_000 - shifted.getUTCMilliseconds();
  return { date, minute, weekday: DAYS[shifted.getUTCDay()], dayStartUtc };
}

export function isWorkingDay(dateMs: number, cal: WorkCalendar = DEFAULT_CALENDAR) {
  const l = local(dateMs, cal);
  return !cal.weeklyOff.includes(l.weekday) && !cal.holidays.includes(l.date);
}

/** Working minutes between two instants (0 if end <= start). */
export function workingMinutesBetween(startIso: string | number, endIso: string | number, cal: WorkCalendar = DEFAULT_CALENDAR): number {
  const a = typeof startIso === 'number' ? startIso : Date.parse(startIso);
  const b = typeof endIso === 'number' ? endIso : Date.parse(endIso);
  if (!(b > a)) return 0;
  let total = 0;
  let day = local(a, cal).dayStartUtc;
  for (let guard = 0; day < b && guard < 3660; guard++, day += DAY_MS) {
    if (!isWorkingDay(day + 12 * 3_600_000, cal)) continue;
    const open = day + cal.startMin * 60_000;
    const close = day + cal.endMin * 60_000;
    const s = Math.max(open, a);
    const e = Math.min(close, b);
    if (e > s) total += (e - s) / 60_000;
  }
  return Math.round(total * 100) / 100;
}

/** The instant `minutes` working minutes after `fromIso`. */
export function addWorkingMinutes(fromIso: string | number, minutes: number, cal: WorkCalendar = DEFAULT_CALENDAR): Date {
  let t = typeof fromIso === 'number' ? fromIso : Date.parse(fromIso);
  let left = minutes;
  let day = local(t, cal).dayStartUtc;
  for (let guard = 0; guard < 3660; guard++, day += DAY_MS) {
    if (!isWorkingDay(day + 12 * 3_600_000, cal)) continue;
    const open = day + cal.startMin * 60_000;
    const close = day + cal.endMin * 60_000;
    const s = Math.max(open, t);
    if (s >= close) continue;
    const avail = (close - s) / 60_000;
    if (left <= avail) return new Date(s + left * 60_000);
    left -= avail;
    t = close;
  }
  throw new Error('addWorkingMinutes: no working time found within 10 years');
}

/** Is the studio open at this instant? */
export function isOpenAt(iso: string | number, cal: WorkCalendar = DEFAULT_CALENDAR) {
  const ms = typeof iso === 'number' ? iso : Date.parse(iso);
  const l = local(ms, cal);
  return isWorkingDay(ms, cal) && l.minute >= cal.startMin && l.minute < cal.endMin;
}
