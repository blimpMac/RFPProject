import type { Holiday } from './custom-holidays.js';
import { builtInHolidayName, manilaDateKey } from '../utils/philippine-holidays.js';
import { addManilaCalendarDays } from '../utils/processing-sla.js';

export const noticeDays = 3;
export function holidayNotices(today: string, custom: readonly Holiday[]) {
  const byDate = new Map(custom.map((h) => [h.day, h.name]));
  const events: Array<Holiday & { daysAway: number }> = [];
  for (let daysAway = 0; daysAway <= noticeDays; daysAway++) {
    const day = addManilaCalendarDays(today, daysAway);
    const name = builtInHolidayName(day) || byDate.get(day);
    if (name) events.push({ day, name, daysAway });
  }
  return events;
}
export function nextManilaMidnight(at: number) {
  return Date.parse(addManilaCalendarDays(manilaDateKey(at), 1) + 'T00:00:00+08:00');
}
