/**
 * Philippine nationwide non-working holidays used by Finance SLA calculations.
 * Source calendars: Proclamation No. 1006 (2026) and Proclamation No. 1427 (2027).
 * Eid'l Fitr / Eid'l Adha 2026 dates are included from Proclamations 1189 and 1264.
 * Add future-year Eid dates when separately proclaimed by the Office of the President.
 */
const PH_NON_WORKING_HOLIDAYS = new Map<string, string>([
  ['2026-01-01', 'New Year’s Day'],
  ['2026-02-17', 'Chinese New Year'],
  ['2026-03-20', 'Eid’l Fitr'],
  ['2026-04-02', 'Maundy Thursday'],
  ['2026-04-03', 'Good Friday'],
  ['2026-04-04', 'Black Saturday'],
  ['2026-04-09', 'Araw ng Kagitingan'],
  ['2026-05-01', 'Labor Day'],
  ['2026-05-27', 'Eid’l Adha'],
  ['2026-06-12', 'Independence Day'],
  ['2026-08-21', 'Ninoy Aquino Day'],
  ['2026-08-31', 'National Heroes Day'],
  ['2026-11-01', 'All Saints’ Day'],
  ['2026-11-02', 'All Souls’ Day'],
  ['2026-11-30', 'Bonifacio Day'],
  ['2026-12-08', 'Feast of the Immaculate Conception of Mary'],
  ['2026-12-24', 'Christmas Eve'],
  ['2026-12-25', 'Christmas Day'],
  ['2026-12-30', 'Rizal Day'],
  ['2026-12-31', 'Last Day of the Year'],
  ['2027-01-01', 'New Year’s Day'],
  ['2027-02-06', 'Chinese New Year'],
  ['2027-03-25', 'Maundy Thursday'],
  ['2027-03-26', 'Good Friday'],
  ['2027-03-27', 'Black Saturday'],
  ['2027-04-09', 'Araw ng Kagitingan'],
  ['2027-05-01', 'Labor Day'],
  ['2027-06-12', 'Independence Day'],
  ['2027-08-21', 'Ninoy Aquino Day'],
  ['2027-08-30', 'National Heroes Day'],
  ['2027-11-01', 'All Saints’ Day'],
  ['2027-11-02', 'All Souls’ Day'],
  ['2027-11-30', 'Bonifacio Day'],
  ['2027-12-08', 'Feast of the Immaculate Conception of Mary'],
  ['2027-12-24', 'Christmas Eve'],
  ['2027-12-25', 'Christmas Day'],
  ['2027-12-30', 'Rizal Day'],
  ['2027-12-31', 'Last Day of the Year'],
]);

export function builtInHolidayName(day: string) {
  return PH_NON_WORKING_HOLIDAYS.get(day);
}

const dateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const weekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila',
  weekday: 'short',
});

export function manilaDateKey(value: string | number | Date): string {
  const parts = Object.fromEntries(
    dateFormatter.formatToParts(new Date(value)).map((p) => [p.type, p.value]),
  );
  return [parts.year, parts.month, parts.day].join('-');
}

export function isBuiltInHoliday(day: string) {
  return PH_NON_WORKING_HOLIDAYS.has(day);
}

export function isPhilippineWorkingDay(
  value: string | number | Date,
  customDates?: ReadonlySet<string>,
): boolean {
  const date = new Date(value);
  const weekday = weekdayFormatter.format(date);
  const key = manilaDateKey(date);
  return weekday !== 'Sat' && weekday !== 'Sun' && !isBuiltInHoliday(key) && !customDates?.has(key);
}

export function addPhilippineWorkingDaysToDate(
  day: string,
  days: number,
  customDates?: ReadonlySet<string>,
): string {
  const [year, month, date] = day.split('-').map(Number);
  let cursor = Date.UTC(year, month - 1, date);
  let remaining = Math.max(0, Math.floor(days));
  while (remaining > 0) {
    cursor += 86_400_000;
    if (isPhilippineWorkingDay(new Date(cursor + 12 * 60 * 60 * 1000), customDates)) remaining -= 1;
  }
  return new Date(cursor).toISOString().slice(0, 10);
}

export function nextPhilippineWorkingDay(
  day: string,
  includeToday = true,
  customDates?: ReadonlySet<string>,
): string {
  const [year, month, date] = day.split('-').map(Number);
  let cursor = Date.UTC(year, month - 1, date);
  if (!includeToday) cursor += 86_400_000;
  while (!isPhilippineWorkingDay(new Date(cursor + 12 * 60 * 60 * 1000), customDates)) {
    cursor += 86_400_000;
  }
  return new Date(cursor).toISOString().slice(0, 10);
}

export function philippineWorkingDaysBetween(
  fromDay: string,
  toDay: string,
  customDates?: ReadonlySet<string>,
): number {
  const [fromYear, fromMonth, fromDate] = fromDay.split('-').map(Number);
  const [toYear, toMonth, toDate] = toDay.split('-').map(Number);
  let cursor = Date.UTC(fromYear, fromMonth - 1, fromDate) + 86_400_000;
  const end = Date.UTC(toYear, toMonth - 1, toDate);
  let count = 0;
  while (cursor <= end) {
    if (isPhilippineWorkingDay(new Date(cursor + 12 * 60 * 60 * 1000), customDates)) count += 1;
    cursor += 86_400_000;
  }
  return count;
}
