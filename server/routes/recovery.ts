import { z } from 'zod';
import { clientHash } from '../lib/crypto.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import {
  sendPasswordRecoveryAuditNotice,
} from '../email/recovery.js';
import { findMatchingAuthAccount } from '../lib/recovery-account.js';
import type { RouteHandler } from './context.js';

const inputSchema = z
  .object({
    email: z.email().max(254),
  })
  .strict();

const receipt = {
  ok: true,
  message:
    'If an active staff account uses this address, a reset link is on its way. Check your inbox and spam folder.',
};

async function findActiveAccount(db: Parameters<RouteHandler>[0]['db'], email: string) {
  for (let page = 1; page <= 100; page += 1) {
    const result = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (result.error) {
      throw new HttpError(503, 'Password recovery is temporarily unavailable. Please try again.');
    }

    const users = result.data.users;
    const user = findMatchingAuthAccount(users, email);
    if (user?.email) {
      const profile = await db
        .from('profiles')
        .select('id')
        .eq('id', user.id)
        .eq('active', true)
        .maybeSingle();
      if (profile.error) throw profile.error;
      return profile.data ? { email: user.email.trim() } : null;
    }

    if (users.length < 1000) return null;
  }

  throw new HttpError(503, 'The account directory could not be checked. Please contact IT.');
}

/** Public recovery endpoint; account lookup is rate-limited to reduce enumeration abuse. */
export const handleRecoveryRoutes: RouteHandler = async ({ event, route, db, config }) => {
  if (route !== 'auth/recover') return undefined;
  ensureMethod(event, 'POST');
  if ((event.body?.length ?? 0) > 1000) throw new HttpError(413, 'Request is too large.');
  const { email: suppliedEmail } = inputSchema.parse(readJson(event));
  const email = suppliedEmail.trim().toLowerCase();

  // The existing transactional rate limiter is database-backed and atomic.
  // Namespace both hashes separately from RFP request submissions.
  const ip =
    event.headers['x-vercel-forwarded-for']?.split(',')[0] ||
    event.headers['x-real-ip'] ||
    event.headers['x-forwarded-for']?.split(',')[0] ||
    'unknown';
  const ipLimit = await db.rpc('record_submission_attempt', {
    p_client_hash: clientHash(`auth-recovery:ip:${ip}`),
    p_window_minutes: 60,
    p_max_attempts: 10,
  });
  if (ipLimit.error) throw ipLimit.error;
  if (!ipLimit.data) throw new HttpError(429, 'Too many recovery requests. Try again later.');

  const emailLimit = await db.rpc('record_submission_attempt', {
    p_client_hash: clientHash(`auth-recovery:email:${email}`),
    p_window_minutes: 60,
    p_max_attempts: 6,
  });
  if (emailLimit.error) throw emailLimit.error;
  // This limit runs before account lookup to constrain repeated probes.
  if (!emailLimit.data) {
    throw new HttpError(
      429,
      'Too many password reset requests for this address. Please wait up to 60 minutes before trying again.',
    );
  }

  // Auth owns the canonical login email. Require an active staff profile by
  // Auth user ID so stale/case-different profile emails do not hide real users.
  const account = await findActiveAccount(db, email);
  if (!account) {
    return json(404, {
      ok: false,
      error: 'No accounts found in the current database. Please check your email again and try again.',
    });
  }

  const redirectTo = new URL('/admin/reset-password', config.SITE_URL).toString();
  // Let Supabase Auth deliver the recovery email through its configured mailer.
  // This is the original working path; the custom Vercel SMTP path only created
  // an Auth link and depended on a separate SMTP configuration.
  const { error } = await db.auth.resetPasswordForEmail(account.email, { redirectTo });
  if (error) {
    const errorCode =
      'code' in error && typeof error.code === 'string' ? error.code : 'auth_mailer_error';
    console.warn('Supabase Auth password recovery request failed.', { code: errorCode });
    return json(502, {
      ok: false,
      error: 'We could not request a password reset email. Please try again later or contact IT.',
    });
  }
  try {
    await sendPasswordRecoveryAuditNotice(account.email);
  } catch (error) {
    const safeError =
      error && typeof error === 'object'
        ? (error as { code?: unknown; name?: unknown })
        : {};
    console.warn('RFP password recovery process notice could not be delivered.', {
      code: typeof safeError.code === 'string' ? safeError.code : 'audit_notice_failed',
      name: typeof safeError.name === 'string' ? safeError.name : 'Error',
    });
  }

  return json(200, receipt);
};
