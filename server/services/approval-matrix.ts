import { z } from 'zod';
import { cutoff, position, type Limits } from '../../shared/domain/approval-matrix.js';
import { requireStaff } from '../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import type { DatabaseClient, RouteHandler } from '../routes/context.js';

const id = z.uuid().nullable();
const matrixSchema = z
  .object({
    base: z.string().min(1).max(87),
    limit: z.number().min(0).max(999999999999.98),
    rows: z
      .array(z.tuple([id, id]))
      .min(1)
      .max(2),
    expected: z.object({
      labels: z.array(z.string()),
      limits: z.record(z.string(), z.number()),
      heads: z.array(z.object({ department: z.string(), position: z.number(), uid: z.uuid() })),
    }),
  })
  .strict();
export const matrixRoute: RouteHandler = async ({ event, db }) => {
  ensureMethod(event, 'GET', 'POST');
  const actor = await requireStaff(event, ['super_administrator']);
  if (event.httpMethod === 'POST') {
    const input = matrixSchema.parse(readJson(event));
    const saved = await db.rpc('save_department_matrix', {
      p_actor: actor.user.id,
      p_base: input.base,
      p_cutoff: input.limit,
      p_rows: input.rows,
      p_expected: input.expected,
    });
    if (saved.error) {
      if (saved.error.code === 'P0001') throw new HttpError(409, saved.error.message);
      throw saved.error;
    }
    return json(200, { ok: true });
  }
  const { data, error } = await db.rpc('department_matrix_snapshot');
  if (error) throw error;
  return json(200, { ok: true, matrix: data });
};
export async function readLimits(db: DatabaseClient): Promise<Limits> {
  const { data, error } = await db
    .from('system_settings')
    .select('value')
    .eq('key', 'department_cutoffs')
    .maybeSingle();
  if (error) throw error;
  return data?.value ?? {};
}
export async function assignedTo(db: DatabaseClient, uid: string, label: string, amount: number) {
  const rule = cutoff(await readLimits(db), label);
  const { data, error } = await db
    .from('department_approving_heads')
    .select('id')
    .eq('user_id', uid)
    .eq('normalized_department', label)
    .eq('position', position(rule, amount))
    .maybeSingle();
  if (error) throw error;
  return { assigned: !!data, managed: rule !== null };
}
// PostgREST applies this predicate before counting and paginating.
export async function departmentPredicate(db: DatabaseClient, uid: string) {
  const [limits, heads] = await Promise.all([
    readLimits(db),
    db
      .from('department_approving_heads')
      .select('normalized_department,position')
      .eq('user_id', uid),
  ]);
  if (heads.error) throw heads.error;
  const clauses: string[] = [];
  for (const row of heads.data || []) {
    const name = row.normalized_department,
      limit = cutoff(limits, name);
    const clause = 'normalized_department.eq.' + JSON.stringify(name);
    if (limit && (row.position === 1 || row.position === 2))
      clauses.push(
        'and(' + clause + ',amount.' + (row.position === 1 ? 'lte' : 'gt') + '.' + limit + ')',
      );
    else if (!limit && row.position === 1) clauses.push(clause);
  }
  if (!clauses.length) throw new HttpError(403, 'Your account has no department assignment.');
  return clauses.join(',');
}
