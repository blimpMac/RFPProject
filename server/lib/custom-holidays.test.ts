import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHolidayChange,
  canManageHolidays,
  holidayManagers,
  dateIssue,
} from '../../shared/domain/custom-holidays.ts';
import { financeOversightRoles } from '../domain/access.ts';
import { manilaReceiptSchedule } from '../../shared/utils/processing-sla.ts';
import { philippineWorkingDaysBetween } from '../../shared/utils/philippine-holidays.ts';

const holiday = { day: '2026-12-29', name: 'Closure' };
const action = { action: 'add' as const, holiday };
const head = ['finance_head'];
test('calendar editing is restricted to the RFP Finance Head role and its existing alias', () => {
  assert.deepEqual([...financeOversightRoles].sort(), [...holidayManagers].sort());
  for (const role of [
    'administrator',
    'finance_reviewer',
    'department_approver',
    'it_administrator',
    '',
  ]) {
    assert.equal(canManageHolidays([role]), false);
    assert.throws(() => applyHolidayChange([], action, [role]), /Finance Head/);
    assert.throws(
      () => applyHolidayChange([holiday], { action: 'remove', original: holiday }, [role]),
      /Finance Head/,
    );
    assert.throws(
      () => applyHolidayChange([holiday], { action: 'edit', original: holiday, holiday }, [role]),
      /Finance Head/,
    );
  }
});
test('one-off dates reject invalid, weekend, national, duplicate and stale edits', () => {
  for (const day of ['2027-02-29', '2026-12-27', '2026-12-30', '2026-12-29']) {
    assert.ok(dateIssue(day, [holiday]));
  }
  const entries = applyHolidayChange([], action, head);
  const edited = applyHolidayChange(
    entries,
    { action: 'edit', original: holiday, holiday: { day: '2027-01-04', name: 'Updated' } },
    head,
  );
  assert.throws(() => applyHolidayChange(edited, { action: 'remove', original: holiday }, head));
  assert.deepEqual(applyHolidayChange(edited, { action: 'remove', original: edited[0] }, head), []);
  assert.deepEqual(entries, [holiday]);
});
test('custom processing holidays are isolated, including the cutoff and year rollover', () => {
  const at = '2026-12-28T14:59:59+08:00';
  const dates = new Set([holiday.day, '2027-01-04']);
  assert.equal(manilaReceiptSchedule(at, dates).day3, '2027-01-06');
  assert.equal(manilaReceiptSchedule('2026-12-28T15:00:00+08:00', dates).day1, '2027-01-05');
  assert.equal(philippineWorkingDaysBetween('2026-12-28', '2027-01-06', dates), 2);
  assert.equal(manilaReceiptSchedule(at).day3, '2027-01-04');
});
import { holidayNotices, nextManilaMidnight } from '../../shared/domain/holiday-notices.ts';
import {
  builtInHolidayName,
  manilaDateKey,
  isPhilippineWorkingDay,
} from '../../shared/utils/philippine-holidays.ts';
import { addManilaCalendarDays } from '../../shared/utils/processing-sla.ts';
test('all 38 national dates have names and remain non-working', () => {
  const days = [];
  for (let d = '2026-01-01'; d < '2028-01-01'; d = addManilaCalendarDays(d, 1)) {
    const name = builtInHolidayName(d);
    if (name) {
      days.push(d);
      assert.notEqual(name, 'PH holiday');
      assert.equal(isPhilippineWorkingDay(d), false);
    }
  }
  assert.equal(days.length, 38);
  assert.equal(builtInHolidayName('2026-12-30'), 'Rizal Day');
  assert.equal(builtInHolidayName('2027-01-01'), 'New Year’s Day');
  assert.equal(builtInHolidayName('2026-03-20'), 'Eid’l Fitr');
  assert.equal(builtInHolidayName('2026-05-27'), 'Eid’l Adha');
});
test('three calendar days of notice include weekends, active day and expiry', () => {
  const monday = { day: '2027-01-11', name: 'Local holiday' };
  for (let delta = -4; delta <= 1; delta++) {
    const events = holidayNotices(addManilaCalendarDays(monday.day, delta), [monday]);
    assert.deepEqual(
      events.map((e) => e.daysAway),
      delta === -4 || delta === 1 ? [] : [Math.abs(delta)],
    );
  }
  assert.deepEqual(holidayNotices('2027-01-09', []), []);
  assert.deepEqual(
    holidayNotices('2026-12-29', [holiday]).map((h) => h.name),
    ['Closure', 'Rizal Day', 'Last Day of the Year', 'New Year’s Day'],
  );
});
test('activation is by Manila midnight and needs no database mutation', () => {
  const t = Date.parse('2026-12-28T15:59:59.999Z');
  const midnight = nextManilaMidnight(t);
  assert.equal(midnight, t + 1);
  const active = new Set([holiday.day]);
  assert.equal(isPhilippineWorkingDay(t, active), true);
  assert.equal(isPhilippineWorkingDay(midnight, active), false);
  assert.equal(holidayNotices(manilaDateKey(midnight), [holiday])[0].daysAway, 0);
  assert.equal(
    holidayNotices(manilaDateKey(nextManilaMidnight(midnight)), [holiday]).some(
      (h) => h.day === holiday.day,
    ),
    false,
  );
  assert.equal(manilaReceiptSchedule(midnight, active).day1, '2027-01-04');
});
