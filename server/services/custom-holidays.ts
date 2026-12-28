import { z } from 'zod';
import {
  dateIssue,
  nameIssue,
  validDay,
  type Holiday,
} from '../../shared/domain/custom-holidays.js';
import { manilaReceiptSchedule } from '../../shared/utils/processing-sla.js';
import { manilaDateKey } from '../../shared/utils/philippine-holidays.js';
import { financeOversightRoles } from '../domain/access.js';
import { requireStaff } from '../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import type { DatabaseClient, RouteHandler } from '../routes/context.js';

const table = 'rfp_custom_holidays';
const holiday = z
  .object({ day: z.string().refine(validDay), name: z.string().trim().min(1).max(80) })
  .strict();
const mutation = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), holiday }).strict(),
  z.object({ action: z.literal('edit'), holiday, original: holiday }).strict(),
  z.object({ action: z.literal('remove'), original: holiday }).strict(),
]);

export async function listHolidays(db: DatabaseClient, from?: string) {
  const rows: Holiday[] = [];
  for (;;) {
    let query = db.from(table).select('day,name').order('day').limit(500);
    if (from) query = query.gte('day', from);
    if (rows.length) query = query.gt('day', rows[rows.length - 1].day);
    const { data, error } = await query;
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < 500) return rows;
  }
}

// Store the calendar with the schedule. Later edits apply only to new processing starts.
export async function processingCalendar(db: DatabaseClient, at: Date) {
  const holidays = await listHolidays(db, manilaDateKey(at));
  const dates = holidays.map((h) => h.day);
  return { schedule: manilaReceiptSchedule(at, new Set(dates)), dates };
}

export const handleCustomHolidays: RouteHandler = async ({ route, event, db }) => {
  if (route !== 'custom-holidays') return;
  ensureMethod(event, 'GET', 'POST');
  if (event.httpMethod === 'GET') {
    await requireStaff(event, [
      ...financeOversightRoles,
      'department_approver',
      'finance_reviewer',
      'it_administrator',
    ]);
    return json(200, { ok: true, holidays: await listHolidays(db) });
  }
  const actor = await requireStaff(event, financeOversightRoles);
  const input = mutation.parse(readJson(event));
  if (input.action !== 'remove') {
    const issue = dateIssue(input.holiday.day, []) || nameIssue(input.holiday.name);
    if (issue) throw new HttpError(400, issue);
  }
  const audit = { updated_by: actor.user.id, updated_at: new Date().toISOString() };
  const rows = db.from(table);
  const query =
    input.action === 'add'
      ? rows.insert({ ...input.holiday, ...audit, created_by: actor.user.id })
      : (input.action === 'remove' ? rows.delete() : rows.update({ ...input.holiday, ...audit }))
          .eq('day', input.original.day)
          .eq('name', input.original.name);
  const { data, error } = await query.select('day').maybeSingle();
  if (error?.code === '23505') throw new HttpError(409, 'A holiday already exists on that date.');
  if (error) throw error;
  if (!data)
    throw new HttpError(409, 'This holiday has changed. Reload the calendar before editing.');
  return json(200, { ok: true, holidays: await listHolidays(db) });
};
