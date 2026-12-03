import nodemailer from 'nodemailer';
import { config } from '../lib/config.js';
import { recoveryFromAddress, recoverySubject, renderRecoveryEmail } from './recovery-template.js';

export type RecoveryDeliveryResult = {
  messageId: string;
  response: string;
  acceptedRecipients: string[];
  rejectedRecipients: string[];
};

function normalizeMailboxes(values: unknown[]): string[] {
  return values
    .map((value) => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object' && 'address' in value) {
        return String((value as { address?: unknown }).address || '');
      }
      return '';
    })
    .filter(Boolean)
    .map((address) => address.trim().toLowerCase());
}

function createRecoveryTransport() {
  const c = config();
  if (!c.SMTP_HOST || !c.SMTP_USER || !c.SMTP_PASSWORD || !c.SMTP_FROM_EMAIL) {
    throw new Error('SMTP recovery delivery is not configured');
  }

  return {
    config: c,
    from: recoveryFromAddress(c.SMTP_FROM_EMAIL),
    transport: nodemailer.createTransport({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      secure: c.SMTP_SECURE,
      auth: { user: c.SMTP_USER, pass: c.SMTP_PASSWORD },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    }),
  };
}

/**
 * Sends the password-reset link only to the active staff account's registered
 * email. The notification mailbox is never a recipient of this message.
 */
export async function sendBrandedRecoveryEmail(
  recipient: string,
  actionLink: string,
): Promise<RecoveryDeliveryResult> {
  const { transport, from } = createRecoveryTransport();

  try {
    const result = await transport.sendMail({
      from,
      to: recipient,
      subject: recoverySubject,
      html: renderRecoveryEmail(actionLink),
      text: `RFP Monitoring System — Reset your password

Use the following secure link to set a new password:

${actionLink}

If you did not request this, ignore this email. Never share your password or recovery link.`,
    });

    return {
      messageId: result.messageId || '',
      response: String(result.response || '').slice(0, 1000),
      acceptedRecipients: normalizeMailboxes(result.accepted || []),
      rejectedRecipients: normalizeMailboxes(result.rejected || []),
    };
  } finally {
    transport.close();
  }
}

/**
 * Sends a separate process-only notice to the configured SMTP account.
 * It contains the account email and request time, never the reset URL or token.
 */
export async function sendPasswordRecoveryAuditNotice(recipientEmail: string): Promise<void> {
  const { config: c, from, transport } = createRecoveryTransport();
  const noticeRecipient = c.SMTP_USER?.trim().toLowerCase();
  if (!noticeRecipient)
    throw new Error('Password recovery notification mailbox is not configured.');

  try {
    const result = await transport.sendMail({
      from,
      to: noticeRecipient,
      subject: 'Greenlight RFP | Password reset requested',
      text: `Greenlight RFP — Password reset requested

A staff account requested a password reset.

Account email: ${recipientEmail}
Request time (UTC): ${new Date().toISOString()}

The reset link was addressed only to the registered staff email. This process notice contains no reset link, one-time code, or recovery token. SMTP acceptance does not confirm final Inbox delivery.`,
    });

    if (!normalizeMailboxes(result.accepted || []).includes(noticeRecipient)) {
      throw new Error(
        'Password recovery process notice was not accepted by the notification mailbox.',
      );
    }
  } finally {
    transport.close();
  }
}
