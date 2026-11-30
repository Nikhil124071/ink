/**
 * Reverse design planning (migrated from the old ADI Design_Tasks behaviour, Live_Tests
 * A12a–A12c): every appointment gets six tasks, each due a number of the ARTIST's working
 * days before the tattoo date. Weekly offs and holidays are skipped.
 */
import type { Role, Weekday } from './domain';

export const REVERSE_STEPS: { step: string; daysBefore: number; owner: Role; mandatory: boolean }[] = [
  { step: 'Draft', daysBefore: 6, owner: 'artist', mandatory: false },
  { step: 'Quality review', daysBefore: 5, owner: 'lead_designer', mandatory: true },
  { step: 'Client presentation', daysBefore: 4, owner: 'artist', mandatory: false },
  { step: 'Revision', daysBefore: 3, owner: 'artist', mandatory: false },
  { step: 'Final approval', daysBefore: 2, owner: 'studio_manager', mandatory: false },
  { step: 'Appointment confirmation', daysBefore: 1, owner: 'studio_manager', mandatory: false },
];

const DAYS: Weekday[] = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shift = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const weekdayOf = (date: string) => DAYS[new Date(`${date}T12:00:00Z`).getUTCDay()];

/** The date `n` artist-working-days before `date` (yyyy-mm-dd). */
export function workingDaysBefore(date: string, n: number, weeklyOff: Weekday[], holidays: string[] = []): string {
  let d = date;
  let left = n;
  for (let guard = 0; guard < 400 && left > 0; guard++) {
    d = shift(d, -1);
    if (!weeklyOff.includes(weekdayOf(d)) && !holidays.includes(d)) left--;
  }
  return d;
}

export function reversePlan(appointmentDate: string, weeklyOff: Weekday[], holidays: string[] = []) {
  return REVERSE_STEPS.map((s) => ({ ...s, due: workingDaysBefore(appointmentDate, s.daysBefore, weeklyOff, holidays) }));
}

/** Earliest tattoo date that leaves room for the six planning steps from today. */
export function earliestFeasibleDate(today: string, weeklyOff: Weekday[], holidays: string[] = []) {
  let d = today;
  let n = 0;
  for (let guard = 0; guard < 400 && n < 7; guard++) {
    d = shift(d, 1);
    if (!weeklyOff.includes(weekdayOf(d)) && !holidays.includes(d)) n++;
  }
  return d;
}

export { shift as addDays };
