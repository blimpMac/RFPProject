import { builtInHolidayName, isPhilippineWorkingDay } from '../utils/philippine-holidays.js';

export type Holiday = { day: string; name: string };
export type HolidayChange =
  | { action: 'add'; holiday: Holiday }
  | { action: 'edit'; original: Holiday; holiday: Holiday }
  | { action: 'remove'; original: Holiday };

export const holidayManagers = ['finance_head', 'super_administrator'];
export const canManageHolidays = (roles: readonly string[]) =>
  roles.some((role) => holidayManagers.includes(role));

export function validDay(day: string) {
  if (day > '9998-12-31' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(day)) return false;
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}
export function dateIssue(day: string, list: Holiday[], original?: Holiday) {
  if (!validDay(day)) return 'Choose a valid calendar date.';
  const name = builtInHolidayName(day);
  if (name) return name + ' is already a Philippine holiday.';
  if (!isPhilippineWorkingDay(day)) return 'Weekends are already excluded.';
  if (day !== original?.day && list.some((entry) => entry.day === day))
    return 'A custom holiday already exists on this date.';
  return '';
}
export function nameIssue(name: string) {
  if (!name.trim()) return 'Enter a holiday name.';
  if (name.trim().length > 80 || /[\p{Cc}]/u.test(name))
    return 'Use up to 80 characters on one line.';
  return '';
}
export function applyHolidayChange(
  list: Holiday[],
  change: HolidayChange,
  roles: readonly string[],
) {
  if (!canManageHolidays(roles)) throw new Error('Only the Finance Head can change holidays.');
  const original = change.action === 'add' ? undefined : change.original;
  if (original && !list.some((row) => row.day === original.day && row.name === original.name)) {
    throw new Error('This holiday has changed. Reload to see the latest calendar.');
  }
  const next = list.filter((h) => h.day !== original?.day);
  if (change.action !== 'remove') {
    const { day, name } = change.holiday;
    const issue = dateIssue(day, list, original) || nameIssue(name);
    if (issue) throw new Error(issue);
    next.push({ day, name: name.trim() });
  }
  return next.sort((a, b) => a.day.localeCompare(b.day));
}
