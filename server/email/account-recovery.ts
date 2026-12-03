import nodemailer from 'nodemailer';
import { config } from '../lib/config.js';
import { recoveryFromAddress } from './recovery-template.js';

type DeliveryResult = {
  messageId: string;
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

function createTransport() {
  const c = config();
  if (!c.SMTP_HOST || !c.SMTP_USER || !c.SMTP_PASSWORD || !c.SMTP_FROM_EMAIL) {
    throw new Error('Account recovery email delivery is not configured');
  }
  return {
    transport: nodemailer.createTransport({
      host: c.SMTP_HOST,
      port: c.SMTP_PORT,
      secure: c.SMTP_SECURE,
      auth: { user: c.SMTP_USER, pass: c.SMTP_PASSWORD },
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    }),
    from: recoveryFromAddress(c.SMTP_FROM_EMAIL),
  };
}

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function safeActionLink(value: string) {
  const link = new URL(value);
  if (link.protocol !== 'https:') throw new Error('An HTTPS login link is required.');
  return escapeHtml(link.toString());
}

/** Sends the one-use verification link only to the existing registered mailbox. */
export async function sendBrandedAccountRecoveryLink(
  recipient: string,
  actionLink: string,
): Promise<DeliveryResult> {
  const { transport, from } = createTransport();
  const link = safeActionLink(actionLink);
  const html =
    '<!doctype html><html lang="en"><head><meta charset="UTF-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Greenlight RFP sign-in link</title></head>' +
    '<body style="margin:0;padding:32px 12px;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#21384a">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">' +
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#fff;border:1px solid #d9e3e9;border-radius:14px;overflow:hidden">' +
    '<tr><td style="background:#0b2232;padding:26px 30px;color:#fff;font-size:20px;font-weight:800">Greenlight RFP</td></tr>' +
    '<tr><td style="padding:32px 30px">' +
    '<p style="margin:0 0 10px;color:#167b70;font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase">Account recovery</p>' +
    '<h1 style="margin:0 0 14px;font-size:25px;color:#102a3a">Your new staff login link</h1>' +
    '<p style="font-size:15px;line-height:24px;color:#40596b">Use this one-time link to move your existing Greenlight RFP account to this email address.</p>' +
    '<p style="margin:26px 0"><a href="' +
    link +
    '" style="display:inline-block;padding:14px 22px;border-radius:9px;background:#156b62;color:#fff;text-decoration:none;font-weight:700">Continue to Greenlight RFP</a></p>' +
    '<p style="font-size:14px;line-height:22px;color:#40596b">Your existing account history will remain. Previous workflow roles and department access will be cleared after recovery until the Finance Head assigns access again.</p>' +
    '<p style="font-size:13px;line-height:21px;color:#637987">This link is single-use and expires. If you did not request this change, do not use it and contact the Finance Head.</p>' +
    '</td></tr><tr><td style="padding:20px 30px;background:#f8fafb;border-top:1px solid #e8edf0;font-size:12px;line-height:19px;color:#637987">Greenlight RFP — automated account-security message.</td></tr>' +
    '</table></td></tr></table></body></html>';
  try {
    const result = await transport.sendMail({
      from: { ...from, name: 'Greenlight RFP' },
      to: recipient,
      subject: 'Greenlight RFP | Verify your account recovery request',
      text:
        'Greenlight RFP — Verify your account recovery request\n\n' +
        'Use this one-time link to verify that you control the current email address on your account. The login email changes only after this verification:\n\n' +
        actionLink +
        '\n\nYour existing account history remains. Previous workflow roles and department access will be cleared until the Finance Head assigns access again.\n\n' +
        'This link is single-use and expires. If you did not request this change, do not use it and contact the Finance Head.',
      html,
    });
    return {
      messageId: result.messageId || '',
      acceptedRecipients: normalizeMailboxes(result.accepted || []),
      rejectedRecipients: normalizeMailboxes(result.rejected || []),
    };
  } finally {
    transport.close();
  }
}

/** Process-only notice to the configured notification mailbox. It never contains a link or token. */
export async function sendAccountRecoveryNotice(input: {
  oldEmail: string;
  newEmail: string;
  event: 'requested' | 'completed';
}) {
  const { transport, from } = createTransport();
  const recipient = from.address.toLowerCase();
  const eventLabel =
    input.event === 'completed'
      ? 'Staff account email replaced'
      : 'Staff account recovery requested';
  try {
    const result = await transport.sendMail({
      from: { ...from, name: 'Greenlight RFP' },
      to: recipient,
      subject: 'Greenlight RFP | ' + eventLabel,
      text:
        'Greenlight RFP — ' +
        eventLabel +
        '\n\n' +
        'Previous login email: ' +
        input.oldEmail +
        '\n' +
        'Proposed/new login email: ' +
        input.newEmail +
        '\n' +
        (input.event === 'completed'
          ? 'The existing account identity and request history were retained. Workflow roles and department assignments were cleared pending Finance Head reassignment.\n'
          : 'A one-time verification link was sent only to the existing registered email address. This notice does not contain the link or any authentication credential.\n'),
    });
    if (!normalizeMailboxes(result.accepted || []).includes(recipient)) {
      throw new Error('The account recovery notice was not accepted by the notification mailbox.');
    }
  } finally {
    transport.close();
  }
}
