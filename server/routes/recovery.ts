import { z } from 'zod';
import { clientHash } from '../lib/crypto.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import {
  sendBrandedRecoveryEmail,
  sendPasswordRecoveryAuditNotice,
} from '../email/recovery.js';
import { recoveryFromAddress } from '../email/recovery-template.js';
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
      return profile.data ? { id: user.id, email: user.email.trim() } : null;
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

  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD || !config.SMTP_FROM_EMAIL) {
    throw new HttpError(503, 'Email recovery is temporarily unavailable. Please contact IT.');
  }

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
  // This limit runs before account lookup, so the same response applies to
  // registered and unregistered addresses without exposing account existence.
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
  const generated = await db.auth.admin.generateLink({
    type: 'recovery',
    email: account.email,
    options: { redirectTo },
  });
  if (generated.error || !generated.data.properties?.action_link) {
    // Preserve account-enumeration protection, but leave a sanitized diagnostic
    // for operators. Never log the email, action link, or token-bearing error.
    console.warn('RFP password recovery link generation failed.', {
      code: generated.error?.code || 'missing_action_link',
    });
    return json(502, {
      ok: false,
      error: 'We could not generate a password reset link. Please try again later or contact IT.',
    });
  }

  const fromAddress = recoveryFromAddress(config.SMTP_FROM_EMAIL).address;
  const auditInsert = await db
    .from('password_recovery_delivery_logs')
    .insert({
      user_id: account.id,
      recipient_email: account.email,
      smtp_user: config.SMTP_USER,
      from_email: fromAddress,
      // Recovery links are confidential: no finance/source mailbox BCC.
      bcc_recipients: [],
      status: 'generated',
    })
    .select('id')
    .maybeSingle();
  const auditId = auditInsert.data?.id ?? null;
  if (auditInsert.error) {
    // The email path should continue even if diagnostics storage is unavailable.
    console.warn('RFP recovery audit insert failed.', {
      code: auditInsert.error.code || 'audit_insert_failed',
    });
  }

  try {
    const delivery = await sendBrandedRecoveryEmail(
      account.email,
      generated.data.properties.action_link,
    );
    const accepted = new Set(delivery.acceptedRecipients);
    const recipientAccepted = accepted.has(account.email.toLowerCase());
    // SMTP acceptance confirms the receiving mail server accepted the message,
    // not that it reached the recipient's Inbox. Keep that distinction in the audit.
    const status = recipientAccepted ? 'smtp_accepted' : 'failed';
    if (auditId !== null) {
      const updated = await db
        .from('password_recovery_delivery_logs')
        .update({
          status,
          message_id: delivery.messageId || null,
          smtp_response: delivery.response,
          accepted_recipients: delivery.acceptedRecipients,
          rejected_recipients: delivery.rejectedRecipients,
          error_code: recipientAccepted ? null : 'recipient_not_accepted_by_smtp',
          updated_at: new Date().toISOString(),
        })
        .eq('id', auditId);
      if (updated.error) {
        console.warn('RFP recovery audit update failed.', {
          code: updated.error.code || 'audit_update_failed',
        });
      }
    }
    if (status !== 'smtp_accepted') {
      console.warn('RFP recovery email was not accepted for every destination.', {
        status,
        recipientAccepted,
        smtpResponseCode: delivery.response.match(/^\\d{3}/)?.[0] || 'unavailable',
      });
      return json(502, {
        ok: false,
        error:
          'The reset email could not be accepted by the recipient mailbox. Please try again later or contact IT.',
      });
    }
  } catch (error) {
    // Avoid account enumeration and never log the recipient or token-bearing URL.
    const safeError =
      error && typeof error === 'object'
        ? (error as { code?: unknown; name?: unknown; responseCode?: unknown })
        : {};
    const errorCode =
      typeof safeError.code === 'string'
        ? safeError.code
        : typeof safeError.responseCode === 'number'
          ? String(safeError.responseCode)
          : 'smtp_delivery_failed';
    const errorName = typeof safeError.name === 'string' ? safeError.name : 'Error';
    if (auditId !== null) {
      const updated = await db
        .from('password_recovery_delivery_logs')
        .update({
          status: 'failed',
          error_code: errorCode,
          error_name: errorName,
          updated_at: new Date().toISOString(),
        })
        .eq('id', auditId);
      if (updated.error) {
        console.warn('RFP recovery audit update failed.', {
          code: updated.error.code || 'audit_update_failed',
        });
      }
    }
    console.warn('RFP password recovery SMTP delivery failed.', {
      code: errorCode,
      name: errorName,
    });
    return json(502, {
      ok: false,
      error: 'We could not send the password reset email. Please try again later or contact IT.',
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
