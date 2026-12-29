import type { PaymentStage } from '../../shared/domain/payment-progress.js';
import { coveredByTrackingEmail, directNotice } from './tracking-policy.js';
import nodemailer from 'nodemailer';
import { financeMemberNotificationTemplates } from '../../shared/constants/finance-email-types.js';
import { adminClient } from '../lib/supabase.js';
import { config } from '../lib/config.js';
import { renderEmail, renderEmailPreview, type EmailTemplateKey } from './templates.js';
import { isCorrection, prepareCorrectionLink } from '../services/correction-links.js';
import { openSealed, sha256 } from '../lib/crypto.js';
import { assertRecipientsAccepted } from './delivery.js';

type Notification = {
  id: string;
  request_id: string;
  created_at: string;
  template_key: string;
  recipient_email: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  max_attempts: number;
};
type QueueOptions = { limit?: number; requestId?: string; notificationId?: string };
export type QueueDeliverySummary = {
  configured: boolean;
  sent: number;
  retrying: number;
  failed: number;
};
export function retryUpdate(attempt: number, maxAttempts: number, now = Date.now()) {
  const terminal = attempt >= maxAttempts;
  const delayMinutes = Math.min(60, 2 ** Math.max(0, attempt - 1));
  return {
    status: terminal ? 'failed' : 'retry',
    nextAttemptAt: new Date(now + delayMinutes * 60_000).toISOString(),
  };
}

export function isEmailDeliveryConfigured() {
  const c = config();
  return Boolean(c.SMTP_HOST && c.SMTP_USER && c.SMTP_PASSWORD && c.SMTP_FROM_EMAIL);
}

function smtpTransport() {
  const c = config();
  if (!c.SMTP_HOST || !c.SMTP_USER || !c.SMTP_PASSWORD || !c.SMTP_FROM_EMAIL)
    throw new Error('SMTP configuration is incomplete');
  return {
    c,
    transport: nodemailer.createTransport({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      secure: c.SMTP_SECURE,
      auth: { user: c.SMTP_USER, pass: c.SMTP_PASSWORD },
    }),
  };
}

async function deliverNotification(notification: Notification) {
  const { c, transport } = smtpTransport();
  const db = adminClient();
  const replacement =
    isCorrection(notification.template_key) && Boolean(notification.payload?.correctionRequestedBy);
  const direct = replacement || directNotice(notification.template_key);
  const [requestResult, attachmentResult] = await Promise.all([
    db.from('rfp_requests').select('*').eq('id', notification.request_id).single(),
    direct
      ? { data: [], error: null }
      : db
          .from('request_attachments')
          .select('id,storage_path,mime_type,size_bytes,original_filename')
          .eq('request_id', notification.request_id)
          .eq('status', 'available'),
  ]);
  if (requestResult.error) throw requestResult.error;
  if (attachmentResult.error) throw attachmentResult.error;
  const request = requestResult.data;
  const payload = { ...(notification.payload || {}) };
  const requestor = request.requestor_email?.trim().toLowerCase();
  const recipient = notification.recipient_email.trim().toLowerCase();
  const approval = notification.template_key === 'department_approved';
  if (approval && recipient !== requestor) return null;
  // Old queued processing jobs targeted requestors and department heads.
  if (notification.template_key === 'processing_started') {
    if (!request.finance_reviewed_by) return null;
    const reviewer = await db
      .from('profiles')
      .select('email')
      .eq('id', request.finance_reviewed_by)
      .eq('active', true)
      .maybeSingle();
    if (reviewer.error) throw reviewer.error;
    if (recipient !== reviewer.data?.email?.trim().toLowerCase()) return null;
  }
  const covered = coveredByTrackingEmail(notification.template_key, recipient, requestor);
  if (covered || approval) {
    // Only the requestor's approval notice may reuse the original private link.
    const receipt = await db
      .from('email_notifications')
      .select('recipient_email,payload,status')
      .eq('request_id', notification.request_id)
      .eq('deduplication_key', notification.request_id + ':submission_received:requestor')
      .maybeSingle();
    if (receipt.error) throw receipt.error;
    if (
      receipt.data?.payload?.trackingTokenCiphertext &&
      receipt.data.recipient_email.toLowerCase() === notification.recipient_email.toLowerCase() &&
      !['cancelled', 'failed'].includes(receipt.data.status)
    ) {
      if (covered) return null;
      try {
        const token = openSealed(receipt.data.payload.trackingTokenCiphertext);
        if (sha256(token) === request.public_tracking_hash) payload.trackingToken = token;
      } catch {
        // A legacy encryption key may be unavailable. Still send the instructions.
      }
    }
  }
  const rows = attachmentResult.data;
  const attachments: { filename: string; content: Buffer; cid: string; contentType?: string }[] =
    [];
  const links: { name: string; url?: string; cid?: string }[] = [];
  for (const item of rows || []) {
    if (!item.storage_path) continue;
    if (String(item.mime_type).startsWith('image/') && Number(item.size_bytes || 0) <= 2_000_000) {
      const downloaded = await db.storage.from('rfp-attachments').download(item.storage_path);
      if (!downloaded.error) {
        const cid = `${item.id}@rfp.local`;
        attachments.push({
          filename: item.original_filename,
          content: Buffer.from(await downloaded.data.arrayBuffer()),
          cid,
          contentType: item.mime_type,
        });
        links.push({ name: item.original_filename, cid });
        continue;
      }
    }
    const signed = await db.storage
      .from('rfp-attachments')
      .createSignedUrl(item.storage_path, 60 * 60 * 24 * 3);
    links.push({ name: item.original_filename, url: signed.data?.signedUrl });
  }
  if (typeof payload.reviewTokenCiphertext === 'string') {
    payload.reviewToken = openSealed(payload.reviewTokenCiphertext);
    delete payload.reviewTokenCiphertext;
  }
  if (isCorrection(notification.template_key)) {
    const token = await prepareCorrectionLink(db, request, notification);
    if (!token) return null;
    payload.resubmissionToken = token;
    delete payload.resubmissionTokenCiphertext;
  }
  if (typeof payload.trackingTokenCiphertext === 'string') {
    payload.trackingToken = openSealed(payload.trackingTokenCiphertext);
    delete payload.trackingTokenCiphertext;
  }
  const rendered = renderEmail(notification.template_key, request, payload, c.SITE_URL, links);
  const fromEmail = c.SMTP_FROM_EMAIL;
  if (!fromEmail) throw new Error('SMTP sender address is not configured');
  const result = await transport.sendMail({
    from: fromEmail,
    to: notification.recipient_email,
    bcc: direct ? undefined : fromEmail,
    subject: rendered.subject,
    html: rendered.html,
    attachments,
  });
  const processMailbox = fromEmail.match(/<([^<>]+)>/u)?.[1] || fromEmail;
  assertRecipientsAccepted(
    result,
    direct ? [notification.recipient_email] : [notification.recipient_email, processMailbox],
  );
  return result.messageId;
}

const financeTemplateKeys = new Set<string>(financeMemberNotificationTemplates);

async function shouldSkipForFinancePreference(
  db: ReturnType<typeof adminClient>,
  notification: Notification,
): Promise<boolean> {
  if (!financeTemplateKeys.has(notification.template_key)) return false;
  const request = await db
    .from('rfp_requests')
    .select('rfp_type')
    .eq('id', notification.request_id)
    .single();
  if (request.error) throw request.error;
  const check = await db.rpc('finance_notification_allowed', {
    p_recipient_email: notification.recipient_email,
    p_request_type: request.data.rfp_type,
    p_template_key: notification.template_key,
  });
  // Never silently bypass the checklist if the database check fails.
  if (check.error) throw check.error;
  if (typeof check.data !== 'boolean') {
    throw new Error('Finance notification checklist returned an invalid decision.');
  }
  return !check.data;
}

export async function sendEmailPreview(
  template: EmailTemplateKey,
  recipient: string,
  stage?: PaymentStage,
) {
  const { c, transport } = smtpTransport();
  const rendered = renderEmailPreview(template, c.SITE_URL, stage);
  const result = await transport.sendMail({
    from: c.SMTP_FROM_EMAIL,
    to: recipient,
    subject: `[PREVIEW] ${rendered.subject}`,
    html: rendered.html,
  });
  assertRecipientsAccepted(result, [recipient]);
  return result.messageId;
}

export async function processEmailQueue(options: number | QueueOptions = 10) {
  if (!isEmailDeliveryConfigured())
    throw new Error('Email delivery is not configured; queued notifications were left untouched.');
  const normalized = typeof options === 'number' ? { limit: options } : options;
  const limit = normalized.limit ?? 10;
  const db = adminClient();
  if (!normalized.notificationId)
    await db
      .from('email_notifications')
      .update({
        status: 'retry',
        next_attempt_at: new Date().toISOString(),
        last_error: 'Delivery worker stopped before completion',
        updated_at: new Date().toISOString(),
      })
      .eq('status', 'sending')
      .lt('last_attempt_at', new Date(Date.now() - 15 * 60_000).toISOString());
  let data: Notification[] = [];
  if (normalized.requestId) {
    let pending = db
      .from('email_notifications')
      .select('*')
      .eq('request_id', normalized.requestId)
      .in('status', ['queued', 'retry']);
    if (normalized.notificationId) pending = pending.eq('id', normalized.notificationId);
    const candidates = await pending
      .lte('next_attempt_at', new Date().toISOString())
      .order('created_at')
      .limit(limit);
    if (candidates.error) throw candidates.error;
    for (const candidate of (candidates.data || []) as Notification[]) {
      const now = new Date().toISOString();
      const claimed = await db
        .from('email_notifications')
        .update({
          status: 'sending',
          attempt_count: candidate.attempt_count + 1,
          last_attempt_at: now,
          updated_at: now,
        })
        .eq('id', candidate.id)
        .eq('attempt_count', candidate.attempt_count)
        .in('status', ['queued', 'retry'])
        .select()
        .maybeSingle();
      if (claimed.error) throw claimed.error;
      if (claimed.data) data.push(claimed.data as Notification);
    }
  } else {
    const claimed = await db.rpc('claim_email_notifications', { p_limit: limit });
    if (claimed.error) throw claimed.error;
    data = (claimed.data || []) as Notification[];
  }
  const results = [];
  for (const item of data) {
    try {
      // Check again immediately before SMTP delivery, including jobs queued
      // before the Finance Manager changed the recipient's checklist.
      if (await shouldSkipForFinancePreference(db, item)) {
        const cancelled = await db
          .from('email_notifications')
          .update({
            status: 'cancelled',
            last_error: 'Excluded by Finance Manager request-type email preferences',
            updated_at: new Date().toISOString(),
          })
          .eq('id', item.id);
        if (cancelled.error) throw cancelled.error;
        results.push({ id: item.id, status: 'cancelled' });
        continue;
      }
      const messageId = await deliverNotification(item);
      if (messageId === null) {
        const cancelled = await db
          .from('email_notifications')
          .update({
            status: 'cancelled',
            last_error: isCorrection(item.template_key)
              ? 'This correction invitation is no longer current.'
              : 'Status available through the original private tracking email.',
          })
          .eq('id', item.id);
        if (cancelled.error) throw cancelled.error;
        results.push({ id: item.id, status: 'cancelled' });
        continue;
      }
      await db
        .from('email_notifications')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          provider_message_id: messageId,
          last_error: null,
        })
        .eq('id', item.id);
      results.push({ id: item.id, status: 'sent' });
    } catch (error) {
      const retry = retryUpdate(item.attempt_count, item.max_attempts);
      await db
        .from('email_notifications')
        .update({
          status: retry.status,
          next_attempt_at: retry.nextAttemptAt,
          last_error: error instanceof Error ? error.message : 'Delivery failed',
        })
        .eq('id', item.id);
      results.push({ id: item.id, status: retry.status });
    }
  }
  return results;
}

export async function flushEmailQueueForRequest(requestId: string): Promise<QueueDeliverySummary> {
  if (!isEmailDeliveryConfigured()) return { configured: false, sent: 0, retrying: 0, failed: 0 };
  try {
    const results = await processEmailQueue({ requestId, limit: 25 });
    return {
      configured: true,
      sent: results.filter((item) => item.status === 'sent').length,
      retrying: results.filter((item) => item.status === 'retry').length,
      failed: results.filter((item) => item.status === 'failed').length,
    };
  } catch (error) {
    console.error(
      'Immediate email delivery failed; notifications remain available for retry.',
      error,
    );
    return { configured: true, sent: 0, retrying: 0, failed: 1 };
  }
}
