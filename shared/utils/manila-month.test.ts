import assert from 'node:assert/strict';
import test from 'node:test';
import { currentManilaMonthYear, manilaMonthRange } from './manila-month.js';

test('Manila month range uses local midnight and an exclusive next-month boundary', () => {
  assert.deepEqual(manilaMonthRange(2026, 12), {
    start: '2026-11-30T16:00:00.000Z',
    end: '2026-12-31T16:00:00.000Z',
  });
  assert.deepEqual(manilaMonthRange(2027, 1), {
    start: '2026-12-31T16:00:00.000Z',
    end: '2027-01-31T16:00:00.000Z',
  });
});

test('Manila month range includes leap-day months', () => {
  assert.deepEqual(manilaMonthRange(2028, 2), {
    start: '2028-01-31T16:00:00.000Z',
    end: '2028-02-29T16:00:00.000Z',
  });
});

test('Manila month range rejects invalid month and year values', () => {
  assert.throws(() => manilaMonthRange(1999, 12), RangeError);
  assert.throws(() => manilaMonthRange(2026, 13), RangeError);
});

test('current month/year is resolved using Asia/Manila rather than the browser timezone', () => {
  assert.deepEqual(currentManilaMonthYear(new Date('2026-11-30T16:30:00.000Z')), {
    year: 2026,
    month: 12,
  });
});
