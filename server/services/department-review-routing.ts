import {
  isLogisticsDepartment,
  logisticsApprovalPosition,
} from '../../shared/domain/logistics-approval.js';
import { adminClient } from '../lib/supabase.js';

type DatabaseClient = ReturnType<typeof adminClient>;

export async function resolveReviewProfile(db: DatabaseClient, department: string, amount: number) {
  const logistics = isLogisticsDepartment(department);
  let query = db
    .from('department_approving_heads')
    .select('user_id')
    .eq('normalized_department', department);
  if (logistics) query = query.eq('position', logisticsApprovalPosition(amount));
  const assignment = await query.order('position').limit(1).maybeSingle();
  if (assignment.error) throw assignment.error;
  if (!assignment.data) return null;
  const [profile, role, auth] = await Promise.all([
    db
      .from('profiles')
      .select('id,email,full_name,active')
      .eq('id', assignment.data.user_id)
      .eq('active', true)
      .maybeSingle(),
    db
      .from('user_roles')
      .select('role')
      .eq('user_id', assignment.data.user_id)
      .in(
        'role',
        logistics ? ['department_approver'] : ['department_approver', 'super_administrator'],
      )
      .limit(1)
      .maybeSingle(),
    logistics ? db.auth.admin.getUserById(assignment.data.user_id) : Promise.resolve(null),
  ]);
  if (profile.error || role.error || auth?.error) throw profile.error || role.error || auth?.error;
  if (!profile.data?.email || !role.data) return null;
  if (
    logistics &&
    (!auth?.data.user?.email_confirmed_at ||
      auth.data.user.email?.toLowerCase() !== profile.data.email.toLowerCase())
  )
    return null;
  return profile.data;
}
