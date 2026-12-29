import { z } from 'zod';
import { isLogisticsDepartment } from '../../../shared/domain/logistics-approval.js';
import type { StaffUser } from '../../../shared/contracts/accounts.js';
import { isValidFinanceEmailType } from '../../../shared/constants/finance-email-types.js';
import { isLegacyProtectedStaffEmail } from '../../domain/access.js';
import { flushEmailQueueForRequest } from '../../email/service.js';
import { inviteStaffUser } from '../../email/staff-invitation.js';
import { requireStaff } from '../../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../../lib/http.js';
import { clientHash } from '../../lib/crypto.js';
import { ensureEmailAvailable } from '../staff/profile.js';
import { handleRecoveryRoutes } from '../recovery.js';
import { getAssignedDepartments } from '../../services/approving-heads.js';
import { readLimits } from '../../services/approval-matrix.js';
import { accessRole } from '../../lib/staff-access.js';
import {
  assignDepartmentHead,
  clearDepartmentHeadAssignments,
  financeDepartmentName,
  resolveDepartmentHeadTarget,
} from '../../services/account-governance.js';
import { refreshPendingDepartmentReviews } from '../../services/workflow-notifications.js';
import type { RouteHandler } from '../context.js';

async function refreshDepartmentReviewers(requestIds: string[]) {
  for (const requestId of requestIds) await flushEmailQueueForRequest(requestId);
}

async function assertNotITAccount(db: import('../context.js').DatabaseClient, userId: string) {
  const result = await db
    .from('it_administrators')
    .select('active')
    .eq('user_id', userId)
    .maybeSingle();
  if (result.error && !['42P01', 'PGRST205', 'PGRST116'].includes(result.error.code)) {
    throw result.error;
  }
  if (result.data?.active) {
    throw new HttpError(403, 'IT administrator accounts are managed separately from Finance.');
  }
}

const staffAccountSchema = z.discriminatedUnion('accessLevel', [
  z.object({
    email: z.email(),
    fullName: z.string().min(2).max(160),
    accessLevel: z.literal('staff'),
    department: z.string().max(100).optional(),
  }),
  z.object({
    email: z.email(),
    fullName: z.string().min(2).max(160),
    accessLevel: z.literal('approver'),
    department: z.string().min(1).max(100),
    logisticsPosition: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
]);

export const handleAccountAdministrationRoutes: RouteHandler = async ({
  event,
  route,
  db,
  config,
}) => {
  if (
    route === 'staff-users/reset-password' ||
    route === 'staff-users/invite' ||
    route === 'staff-users/email'
  ) {
    const changing = route === 'staff-users/email';
    ensureMethod(event, changing ? 'PATCH' : 'POST');
    const staff = await requireStaff(event, ['super_administrator']);
    const body = readJson(event);
    const { userId } = z.object({ userId: z.uuid() }).parse(body);
    if (userId === staff.user.id)
      throw new HttpError(403, 'Use your own profile to manage this account.');
    await assertNotITAccount(db, userId);
    const [account, profile, roles] = await Promise.all([
      db.auth.admin.getUserById(userId),
      db
        .from('profiles')
        .select('active,email,full_name,protected_account,department')
        .eq('id', userId)
        .single(),
      db.from('user_roles').select('role').eq('user_id', userId),
    ]);
    const user = account.data.user;
    if (account.error || !user?.email || profile.error || !profile.data || roles.error)
      throw new HttpError(409, 'Account details could not be verified. Reload Account Management.');
    const previous = user.email.trim().toLowerCase();
    const memberRoles = roles.data.map((row) => row.role);
    if (
      profile.data.protected_account ||
      isLegacyProtectedStaffEmail(previous) ||
      memberRoles.includes('super_administrator')
    )
      throw new HttpError(403, 'Protected accounts cannot be managed here.');
    if (changing) {
      const { email, previousEmail } = z
        .object({
          email: z.string().trim().toLowerCase().pipe(z.email().max(160)),
          previousEmail: z.email(),
        })
        .parse(body);
      if (
        previousEmail.toLowerCase() !== previous ||
        profile.data.email?.toLowerCase() !== previous
      )
        throw new HttpError(409, 'The work email changed. Reload the directory before editing.');
      if (email === previous) return json(200, { ok: true });
      await ensureEmailAvailable(db, userId, email);
      const departments = await getAssignedDepartments(db, userId);
      const updated = await db.auth.admin.updateUserById(userId, {
        email,
        email_confirm: Boolean(user.email_confirmed_at),
      });
      if (updated.error || updated.data.user?.email?.toLowerCase() !== email)
        throw new HttpError(
          409,
          'Could not change the login email. Check that the new address is valid and unused.',
        );
      const synced = await db.rpc('sync_managed_staff_email', {
        p_actor: staff.user.id,
        p_user: userId,
        p_previous: previous,
        p_email: email,
      });
      if (synced.error) {
        const current = await db.from('profiles').select('email').eq('id', userId).single();
        if (current.data?.email === previous) {
          const restored = await db.auth.admin.updateUserById(userId, {
            email: previous,
            email_confirm: Boolean(user.email_confirmed_at),
          });
          if (!restored.error)
            throw new HttpError(
              409,
              'The directory could not be updated. The original login was restored.',
            );
        }
        if (current.data?.email !== email)
          throw new HttpError(
            503,
            'Could not confirm the login and directory match. Contact IT before retrying.',
          );
      }
      try {
        const pending = await db
          .from('rfp_requests')
          .select('id')
          .eq('final_status', 'Pending Department Approval')
          .eq('approver_email', previous);
        if (pending.error) throw pending.error;
        if (pending.data.length && departments.length)
          await refreshDepartmentReviewers(
            await refreshPendingDepartmentReviews(
              db,
              departments,
              config.REVIEW_TOKEN_HOURS,
              pending.data.map((row) => row.id),
            ),
          );
      } catch {
        return json(200, {
          ok: true,
          warning: 'Email updated. Reissue outstanding review links from the approval queue.',
        });
      }
      return json(200, { ok: true });
    }
    if (
      !profile.data.active ||
      !memberRoles.some((role) => ['department_approver', 'finance_reviewer'].includes(role))
    )
      throw new HttpError(409, 'Activate the account and assign access before sending a link.');
    // The caller may only request delivery to the current Auth mailbox.
    if (route === 'staff-users/reset-password') {
      return handleRecoveryRoutes({
        event: { ...event, body: JSON.stringify({ email: previous }) },
        route: 'auth/recover',
        db,
        config,
      });
    }
    if (user.email_confirmed_at)
      throw new HttpError(
        409,
        'This invitation has already been accepted. Send a reset link instead.',
      );
    const limit = await db.rpc('record_submission_attempt', {
      p_client_hash: clientHash('staff-invite:' + userId),
      p_window_minutes: 60,
      p_max_attempts: 6,
    });
    if (limit.error || !limit.data)
      throw new HttpError(429, 'Please wait before sending another invitation.');
    await inviteStaffUser(
      db,
      {
        email: previous,
        fullName: profile.data.full_name || 'Staff',
        department: profile.data.department || 'Finance',
        accessLevel: memberRoles.includes('department_approver') ? 'approver' : 'staff',
      },
      userId,
    );
    return json(200, { ok: true });
  }

  if (route === 'staff-users/email-preferences') {
    ensureMethod(event, 'PATCH');
    // Only the Finance Head may grant request access and approval authority.
    const actor = await requireStaff(event, ['super_administrator']);
    const input = z
      .object({
        userId: z.uuid(),
        allowedTypes: z
          .array(z.string().refine(isValidFinanceEmailType, 'Unrecognized request type'))
          .max(11)
          .refine((types) => new Set(types).size === types.length, 'Duplicate request type'),
      })
      .strict()
      .parse(readJson(event));
    await assertNotITAccount(db, input.userId);
    const [roles, profile, previous] = await Promise.all([
      db.from('user_roles').select('role').eq('user_id', input.userId),
      db.from('profiles').select('id,email').eq('id', input.userId).maybeSingle(),
      db
        .from('finance_email_preferences')
        .select('allowed_types')
        .eq('user_id', input.userId)
        .maybeSingle(),
    ]);
    if (roles.error) throw roles.error;
    if (profile.error) throw profile.error;
    if (previous.error) throw previous.error;
    if (!profile.data) throw new HttpError(404, 'Finance Member account not found.');
    if (
      !roles.data?.some((row) => row.role === 'finance_reviewer') ||
      roles.data.some((row) => row.role === 'super_administrator')
    ) {
      throw new HttpError(403, 'Only Finance Members can receive request assignments.');
    }

    const updated = await db.from('finance_email_preferences').upsert(
      {
        user_id: input.userId,
        allowed_types: input.allowedTypes,
        updated_by: actor.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    if (updated.error) throw updated.error;

    // Queue-level INSERT filter handles new notifications; the delivery worker
    // also rechecks pending messages against the latest saved preference.
    const audit = await db.from('audit_logs').insert({
      table_name: 'finance_email_preferences',
      record_id: input.userId,
      operation: previous.data ? 'UPDATE' : 'INSERT',
      actor_user_id: actor.user.id,
      actor_email: actor.user.email || null,
      old_values: previous.data ? { allowed_types: previous.data.allowed_types } : null,
      new_values: { allowed_types: input.allowedTypes },
    });
    if (audit.error) console.error('Finance assignment audit failed', audit.error.code);
    return json(200, { ok: true, allowedTypes: input.allowedTypes });
  }

  if (route === 'staff-users') {
    const staff = await requireStaff(event, ['super_administrator']);
    if (event.httpMethod === 'GET') {
      const listed = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (listed.error) throw listed.error;

      // Keep the auth user shape explicit here: some generated Supabase client
      // configurations infer listUsers()'s users array as never[].
      const authUsers = listed.data.users as Array<{
        id: string;
        email?: string | null;
        created_at: string;
        last_sign_in_at?: string | null;
        email_confirmed_at?: string | null;
      }>;

      const [roleResult, profileResult, headResult, itResult, preferenceResult] = await Promise.all(
        [
          db.from('user_roles').select('user_id,role'),
          db.from('profiles').select('*'),
          db
            .from('department_approving_heads')
            .select('user_id,department,position')
            .order('position'),
          db.from('it_administrators').select('user_id').eq('active', true),
          db.from('finance_email_preferences').select('user_id,allowed_types'),
        ],
      );
      if (roleResult.error) throw roleResult.error;
      if (profileResult.error) throw profileResult.error;
      if (headResult.error) throw headResult.error;
      if (preferenceResult.error) throw preferenceResult.error;
      const preferencesById = new Map(
        (preferenceResult.data || []).map((entry) => [entry.user_id, entry.allowed_types]),
      );
      if (itResult.error && !['42P01', 'PGRST205', 'PGRST116'].includes(itResult.error.code)) {
        throw itResult.error;
      }
      const itIds = new Set((itResult.data || []).map((row) => row.user_id));

      const rolesByUser = new Map<string, string[]>();
      for (const row of roleResult.data || []) {
        rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) || []), row.role]);
      }
      const profilesById = new Map(
        (profileResult.data || []).map((profile) => [profile.id, profile]),
      );
      const departmentsByUser = new Map<string, string[]>();
      for (const row of headResult.data || []) {
        const departments = departmentsByUser.get(row.user_id) || [];
        if (!departments.includes(row.department)) departments.push(row.department);
        departmentsByUser.set(row.user_id, departments);
      }

      const users: StaffUser[] = authUsers
        .filter((user) => !itIds.has(user.id))
        .map((user) => {
          const roles = rolesByUser.get(user.id) || [];
          const profile = profilesById.get(user.id);
          return {
            id: user.id,
            email: user.email || '',
            createdAt: user.created_at,
            invitationPending: !user.email_confirmed_at,
            lastSignInAt: user.last_sign_in_at || null,
            roles,
            fullName: profile?.full_name || null,
            department: profile?.department || null,
            assignedDepartments: departmentsByUser.get(user.id) || [],
            logisticsPosition: ((headResult.data || []).find(
              (row) => row.user_id === user.id && isLogisticsDepartment(row.department),
            )?.position ?? null) as 1 | 2 | null,
            active: profile?.active ?? true,
            accessLevel: roles.includes('department_approver')
              ? 'approver'
              : roles.includes('finance_reviewer')
                ? 'staff'
                : null,
            protected: profile?.protected_account ?? isLegacyProtectedStaffEmail(user.email),
            financeNotificationTypes: roles.includes('finance_reviewer')
              ? (preferencesById.get(user.id) ?? null)
              : null,
          };
        });
      return json(200, { ok: true, users, canRemove: true });
    }

    if (event.httpMethod === 'POST') {
      const input = staffAccountSchema.parse(readJson(event));
      const role = accessRole(input.accessLevel);
      const email = input.email.toLowerCase();
      const department =
        input.accessLevel === 'approver'
          ? input.department === '__matrix__'
            ? 'Unassigned'
            : await resolveDepartmentHeadTarget(
                db,
                input.department,
                undefined,
                input.logisticsPosition,
              )
          : await financeDepartmentName(db);
      await ensureEmailAvailable(db, '00000000-0000-0000-0000-000000000000', email);
      const invitedUser = await inviteStaffUser(db, {
        email,
        fullName: input.fullName,
        department,
        accessLevel: input.accessLevel,
      });
      const profile = await db
        .from('profiles')
        .upsert(
          { id: invitedUser.id, email, full_name: input.fullName, department, active: true },
          { onConflict: 'id' },
        );
      if (profile.error) {
        await db.auth.admin.deleteUser(invitedUser.id);
        throw profile.error;
      }
      const assigned = await db
        .from('user_roles')
        .insert({ user_id: invitedUser.id, role, granted_by: staff.user.id });
      if (assigned.error) {
        await db.auth.admin.deleteUser(invitedUser.id);
        throw assigned.error;
      }
      try {
        if (input.accessLevel === 'approver' && input.department !== '__matrix__') {
          const departments = await assignDepartmentHead(
            db,
            staff.user.id,
            invitedUser.id,
            input.fullName,
            email,
            department,
            input.logisticsPosition,
          );
          await refreshDepartmentReviewers(
            await refreshPendingDepartmentReviews(db, departments, config.REVIEW_TOKEN_HOURS),
          );
        }
      } catch (cause) {
        await db.auth.admin.deleteUser(invitedUser.id);
        throw cause;
      }
      return json(201, {
        ok: true,
        user: {
          id: invitedUser.id,
          email: invitedUser.email,
          roles: [role],
          fullName: input.fullName,
          department,
          active: true,
          protected: false,
          accessLevel: input.accessLevel,
          financeNotificationTypes: null,
        },
      });
    }

    if (event.httpMethod === 'PATCH') {
      const input = z
        .object({
          userId: z.uuid(),
          fullName: z.string().min(2).max(160),
          accessLevel: z.enum(['staff', 'approver']),
          department: z.string().max(100).optional(),
          active: z.boolean(),
          logisticsPosition: z.union([z.literal(1), z.literal(2)]).optional(),
        })
        .refine((value) => value.accessLevel !== 'approver' || Boolean(value.department?.trim()), {
          message: 'Department is required for Department Heads.',
          path: ['department'],
        })
        .parse(readJson(event));
      await assertNotITAccount(db, input.userId);
      const [existing, target] = await Promise.all([
        db.from('user_roles').select('role').eq('user_id', input.userId),
        db.auth.admin.getUserById(input.userId),
      ]);
      if (existing.error) throw existing.error;
      if (target.error || !target.data.user?.email) throw new HttpError(404, 'Account not found.');
      if (existing.data?.some((row) => row.role === 'super_administrator')) {
        throw new HttpError(
          403,
          'The Super Administrator account cannot be converted or transferred here.',
        );
      }
      const [limits, assigned] = await Promise.all([
        readLimits(db),
        getAssignedDepartments(db, input.userId),
      ]);
      if (
        input.active &&
        input.accessLevel === 'approver' &&
        existing.data?.some((r) => r.role === 'department_approver') &&
        (assigned.some((d) => Object.hasOwn(limits, d)) || input.department === '__matrix__')
      ) {
        const result = await db
          .from('profiles')
          .update({ full_name: input.fullName, active: true })
          .eq('id', input.userId);
        if (result.error) throw result.error;
        return json(200, { ok: true });
      }
      const department =
        input.accessLevel === 'approver'
          ? await resolveDepartmentHeadTarget(
              db,
              input.department || '',
              input.userId,
              input.logisticsPosition,
            )
          : await financeDepartmentName(db);
      // A former reviewer must not regain stale permissions on a later role change.
      if (
        input.accessLevel !== 'staff' ||
        !existing.data?.some((row) => row.role === 'finance_reviewer')
      ) {
        const cleared = await db
          .from('finance_email_preferences')
          .delete()
          .eq('user_id', input.userId);
        if (cleared.error) throw cleared.error;
      }
      const removedRoles = await db.from('user_roles').delete().eq('user_id', input.userId);
      if (removedRoles.error) throw removedRoles.error;
      const assignedRole = await db.from('user_roles').insert({
        user_id: input.userId,
        role: accessRole(input.accessLevel),
        granted_by: staff.user.id,
      });
      if (assignedRole.error) throw assignedRole.error;
      const profile = await db
        .from('profiles')
        .update({ full_name: input.fullName, department, active: input.active })
        .eq('id', input.userId);
      if (profile.error) throw profile.error;
      if (input.accessLevel === 'approver' && input.active) {
        const departments = await assignDepartmentHead(
          db,
          staff.user.id,
          input.userId,
          input.fullName,
          target.data.user.email,
          department,
          input.logisticsPosition,
        );
        await refreshDepartmentReviewers(
          await refreshPendingDepartmentReviews(db, departments, config.REVIEW_TOKEN_HOURS),
        );
      } else {
        const departments = await clearDepartmentHeadAssignments(db, input.userId);
        await refreshPendingDepartmentReviews(db, departments, config.REVIEW_TOKEN_HOURS);
      }
      return json(200, { ok: true });
    }

    if (event.httpMethod === 'DELETE') {
      const input = z.object({ userId: z.uuid() }).parse(readJson(event));
      if (input.userId === staff.user.id)
        throw new HttpError(409, 'You cannot remove your own account.');
      await assertNotITAccount(db, input.userId);
      const [target, profile, targetRoles] = await Promise.all([
        db.auth.admin.getUserById(input.userId),
        db.from('profiles').select('*').eq('id', input.userId).maybeSingle(),
        db.from('user_roles').select('role').eq('user_id', input.userId),
      ]);
      if (target.error || !target.data.user) throw new HttpError(404, 'Account not found.');
      if (profile.error) throw profile.error;
      if (targetRoles.error) throw targetRoles.error;
      if (profile.data?.protected_account ?? isLegacyProtectedStaffEmail(target.data.user.email)) {
        throw new HttpError(409, 'This protected operational account cannot be removed.');
      }
      if (targetRoles.data?.some((row) => row.role === 'super_administrator')) {
        throw new HttpError(409, 'The Super Administrator account cannot be removed here.');
      }
      const departments = await getAssignedDepartments(db, input.userId);
      // Auth cascades the profile and assignments. Never remove a head first:
      // a failed deletion used to strand an active account without its route.
      const removed = await db.auth.admin.deleteUser(input.userId);
      if (removed.error) {
        throw new HttpError(
          409,
          'Deletion was blocked by the account service. No assignments were removed. Use Edit to deactivate the account while retaining its records.',
        );
      }
      for (const key of departments) {
        const remaining = await db
          .from('department_approving_heads')
          .select('id')
          .eq('normalized_department', key)
          .limit(1);
        if (remaining.error) throw remaining.error;
        if (!remaining.data.length) {
          const retired = await db
            .from('approvers')
            .update({ active: false })
            .eq('normalized_department', key);
          if (retired.error) throw retired.error;
        }
      }
      await refreshDepartmentReviewers(
        await refreshPendingDepartmentReviews(db, departments, config.REVIEW_TOKEN_HOURS),
      );
      return json(200, { ok: true });
    }

    throw new HttpError(405, 'Method not allowed.');
  }

  return undefined;
};
