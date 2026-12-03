import { z } from 'zod';
import { isLegacyProtectedStaffEmail } from '../domain/access.js';
import {
  sendAccountRecoveryNotice,
  sendBrandedAccountRecoveryLink,
} from '../email/account-recovery.js';
import { clientHash } from '../lib/crypto.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import { refreshPendingDepartmentReviews } from '../services/workflow-notifications.js';
import type { RouteHandler, DatabaseClient } from './context.js';

const requestSchema = z
  .object({
    oldEmail: z.email().max(254),
    newEmail: z.email().max(254),
  })
  .strict();

const receipt = {
  ok: true,
  message:
    'If the existing work email matches an active RFP staff account, a one-time verification link will be sent to that existing address. The email changes only after that link is opened.',
};

async function assertNewEmailAvailable(db: DatabaseClient, userId: string, email: string) {
  const profileMatch = await db
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .neq('id', userId)
    .limit(1);
  if (profileMatch.error)
    throw new HttpError(503, 'Could not verify whether the new email is available.');
  if (profileMatch.data?.length) {
    throw new HttpError(409, 'That email address is already assigned to another staff profile.');
  }

  for (let page = 1; page <= 100; page += 1) {
    const result = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (result.error)
      throw new HttpError(503, 'Could not verify whether the new email is available.');
    const users = result.data.users as unknown as Array<{ id: string; email?: string | null }>;
    if (users.some((user) => user.id !== userId && user.email?.trim().toLowerCase() === email)) {
      throw new HttpError(409, 'That email address is already assigned to another login.');
    }
    if (users.length < 1000) return;
  }
  throw new HttpError(
    503,
    'The account directory is too large to verify safely. Contact the Finance Head.',
  );
}

async function rateLimit(
  db: DatabaseClient,
  event: Parameters<RouteHandler>[0]['event'],
  email: string,
) {
  const ip =
    event.headers['x-vercel-forwarded-for']?.split(',')[0] ||
    event.headers['x-real-ip'] ||
    event.headers['x-forwarded-for']?.split(',')[0] ||
    'unknown';
  const ipLimit = await db.rpc('record_submission_attempt', {
    p_client_hash: clientHash('account-recovery:ip:' + ip),
    p_window_minutes: 60,
    p_max_attempts: 10,
  });
  if (ipLimit.error) throw ipLimit.error;
  if (!ipLimit.data) throw new HttpError(429, 'Too many recovery requests. Try again later.');

  const emailLimit = await db.rpc('record_submission_attempt', {
    p_client_hash: clientHash('account-recovery:email:' + email),
    p_window_minutes: 60,
    p_max_attempts: 6,
  });
  if (emailLimit.error) throw emailLimit.error;
  if (!emailLimit.data)
    throw new HttpError(429, 'Too many recovery requests for this address. Try again later.');
}

async function requestRecovery(
  event: Parameters<RouteHandler>[0]['event'],
  db: DatabaseClient,
  config: Parameters<RouteHandler>[0]['config'],
) {
  ensureMethod(event, 'POST');
  if ((event.body?.length ?? 0) > 2000) throw new HttpError(413, 'Request is too large.');
  const input = requestSchema.parse(readJson(event));
  const oldEmail = input.oldEmail.trim().toLowerCase();
  const newEmail = input.newEmail.trim().toLowerCase();
  if (oldEmail === newEmail)
    throw new HttpError(400, 'Enter a new email address different from the existing work email.');

  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD || !config.SMTP_FROM_EMAIL) {
    throw new HttpError(
      503,
      'Account recovery email delivery is not configured. Contact the Finance Head.',
    );
  }
  await rateLimit(db, event, oldEmail);
  const profile = await db
    .from('profiles')
    .select('id,email,active,protected_account')
    .eq('email', oldEmail)
    .eq('active', true)
    .maybeSingle();
  if (profile.error) throw profile.error;
  if (!profile.data) return json(200, receipt);

  if (profile.data.protected_account || isLegacyProtectedStaffEmail(profile.data.email)) {
    return json(200, receipt);
  }

  const [authUser, roles, itAccount] = await Promise.all([
    db.auth.admin.getUserById(profile.data.id),
    db.from('user_roles').select('role').eq('user_id', profile.data.id),
    db.from('it_administrators').select('active').eq('user_id', profile.data.id).maybeSingle(),
  ]);
  if (authUser.error || !authUser.data.user?.email) return json(200, receipt);
  if (authUser.data.user.email.trim().toLowerCase() !== oldEmail) return json(200, receipt);
  if (roles.error) throw roles.error;
  if (roles.data?.some((row) => row.role === 'super_administrator')) return json(200, receipt);
  if (itAccount.error && !['42P01', 'PGRST205', 'PGRST116'].includes(itAccount.error.code)) {
    throw itAccount.error;
  }
  if (itAccount.data?.active) return json(200, receipt);

  await assertNewEmailAvailable(db, profile.data.id, newEmail);
  const issued = await db.rpc('issue_account_recovery_request', {
    p_user_id: profile.data.id,
    p_old_email: oldEmail,
    p_new_email: newEmail,
  });
  if (issued.error || typeof issued.data !== 'string') {
    if (issued.error?.code === '23505') {
      throw new HttpError(409, 'A recovery request is already pending for that new email address.');
    }
    throw new HttpError(503, 'A recovery request could not be created. Please try again.');
  }
  const requestId = issued.data;
  const redirectTo = new URL('/admin/recover-account', config.SITE_URL).toString();
  const generated = await db.auth.admin.generateLink({
    type: 'magiclink',
    email: oldEmail,
    options: { redirectTo },
  });
  if (generated.error || !generated.data.properties?.action_link) {
    await db.from('account_recovery_requests').update({ status: 'cancelled' }).eq('id', requestId);
    console.warn('Account recovery magic-link generation failed.', {
      code: generated.error?.code || 'missing_action_link',
    });
    throw new HttpError(
      503,
      'A one-time login link could not be generated. Please try again or contact the Finance Head.',
    );
  }

  try {
    const delivery = await sendBrandedAccountRecoveryLink(
      oldEmail,
      generated.data.properties.action_link,
    );
    if (!delivery.acceptedRecipients.includes(oldEmail)) {
      await db
        .from('account_recovery_requests')
        .update({ status: 'cancelled' })
        .eq('id', requestId);
      throw new HttpError(
        502,
        'The current registered mailbox did not accept the verification link. Contact the Finance Head if you cannot access it.',
      );
    }
  } catch (cause) {
    await db.from('account_recovery_requests').update({ status: 'cancelled' }).eq('id', requestId);
    if (cause instanceof HttpError) throw cause;
    console.warn('Account recovery magic-link email delivery failed.');
    throw new HttpError(
      502,
      'The current registered mailbox could not accept the verification link. Please try again or contact the Finance Head.',
    );
  }

  try {
    await sendAccountRecoveryNotice({ oldEmail, newEmail, event: 'requested' });
  } catch {
    console.warn('Account recovery request process notice could not be delivered.');
  }
  return json(200, receipt);
}

async function completeRecovery(
  event: Parameters<RouteHandler>[0]['event'],
  db: DatabaseClient,
  config: Parameters<RouteHandler>[0]['config'],
) {
  ensureMethod(event, 'POST');
  const token = event.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token)
    throw new HttpError(
      401,
      'Open the one-time verification link from your current registered email address.',
    );

  const {
    data: { user },
    error: authError,
  } = await db.auth.getUser(token);
  if (authError || !user)
    throw new HttpError(401, 'The one-time login link is invalid or has expired.');

  const pending = await db
    .from('account_recovery_requests')
    .select('id,user_id,old_email,new_email,expires_at,status')
    .eq('user_id', user.id)
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (pending.error) throw pending.error;
  if (!pending.data)
    throw new HttpError(
      409,
      'There is no active recovery request for this account. Request a new link.',
    );

  const profile = await db
    .from('profiles')
    .select('id,email,active,protected_account')
    .eq('id', user.id)
    .maybeSingle();
  if (profile.error) throw profile.error;
  if (
    !profile.data ||
    !profile.data.active ||
    profile.data.protected_account === true ||
    profile.data.email.trim().toLowerCase() !== pending.data.old_email
  ) {
    throw new HttpError(
      409,
      'The existing staff account no longer matches this recovery request. Contact the Finance Head.',
    );
  }
  if ((user.email || '').trim().toLowerCase() !== pending.data.old_email) {
    throw new HttpError(
      409,
      'The account email changed after this recovery link was issued. Request a new link.',
    );
  }
  await assertNewEmailAvailable(db, user.id, pending.data.new_email);

  const authUpdate = await db.auth.admin.updateUserById(user.id, {
    email: pending.data.new_email,
    email_confirm: true,
  });
  if (authUpdate.error || !authUpdate.data.user) {
    throw new HttpError(
      409,
      'The new login email could not be applied. The existing email remains unchanged.',
    );
  }

  const completed = await db.rpc('complete_account_recovery_request', {
    p_request_id: pending.data.id,
    p_user_id: user.id,
  });
  if (completed.error) {
    const rollback = await db.auth.admin.updateUserById(user.id, {
      email: pending.data.old_email,
      email_confirm: true,
    });
    if (rollback.error) {
      console.error(
        'Account recovery Auth rollback failed; manual account reconciliation is required.',
      );
      throw new HttpError(
        500,
        'The login email changed but account recovery could not finish. Contact the Finance Head immediately.',
      );
    }
    throw new HttpError(
      503,
      'The account could not be finalized. Your previous login email remains active.',
    );
  }

  const result = Array.isArray(completed.data) ? completed.data[0] : completed.data;
  const departmentKeys = Array.isArray(result?.department_keys)
    ? result.department_keys.filter((value: unknown): value is string => typeof value === 'string')
    : [];
  if (departmentKeys.length) {
    try {
      await refreshPendingDepartmentReviews(db, departmentKeys, config.REVIEW_TOKEN_HOURS);
    } catch {
      console.warn('Department approval links require reconciliation after account recovery.');
    }
  }

  try {
    await sendAccountRecoveryNotice({
      oldEmail: pending.data.old_email,
      newEmail: pending.data.new_email,
      event: 'completed',
    });
  } catch {
    console.warn('Account recovery completion process notice could not be delivered.');
  }

  return json(200, {
    ok: true,
    message:
      'Your login email has been updated. Your RFP history remains, and your account is waiting for the Finance Head to assign your role.',
    email: pending.data.new_email,
  });
}

export const handleAccountRecoveryRoutes: RouteHandler = async ({ event, route, db, config }) => {
  if (route === 'auth/account-recover') return requestRecovery(event, db, config);
  if (route === 'auth/account-recover/complete') return completeRecovery(event, db, config);
  return undefined;
};
