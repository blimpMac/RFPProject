import { isControlledUatRfp } from '../domain/uat-reporting.js';
import type { Staff } from './auth.js';
import { HttpError } from './http.js';
import type { DatabaseClient } from '../routes/context.js';
import { isValidFinanceEmailType } from '../../shared/constants/finance-email-types.js';

// null preserves the caller's existing role-specific checks. Never turn an
// empty Finance Member assignment into an unfiltered service-role query.
export async function financeScope(db: DatabaseClient, staff: Staff): Promise<string[] | null> {
  if (!staff.roles.includes('finance_reviewer') || staff.roles.includes('super_administrator'))
    return null;
  const result = await db
    .from('finance_email_preferences')
    .select('allowed_types')
    .eq('user_id', staff.user.id)
    .maybeSingle();
  if (result.error) throw result.error;
  const types: string[] = Array.isArray(result.data?.allowed_types)
    ? result.data.allowed_types.filter(isValidFinanceEmailType)
    : [];
  return types.length ? types : ['__unassigned__'];
}

export async function requireAssignedRequest(db: DatabaseClient, staff: Staff, requestId: string) {
  const scope = await financeScope(db, staff);
  let query = db.from('rfp_requests').select('id,rfp_number').eq('id', requestId);
  if (scope) query = query.in('finance_category', scope);
  const result = await query.maybeSingle();
  if (result.error) throw result.error;
  if (isControlledUatRfp(result.data?.rfp_number) || (!scope && !result.data))
    throw new HttpError(404, 'Request not found.');
  if (!result.data)
    throw new HttpError(403, 'This request type is not assigned to you. Contact the Finance Head.');
}
