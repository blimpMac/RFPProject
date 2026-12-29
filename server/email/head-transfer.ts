import nodemailer from 'nodemailer';
import { transferScope, type TransferInvite } from '../../shared/domain/head-transfer.js';
import { assertRecipientsAccepted } from './delivery.js';
import { recoveryFromAddress } from './recovery-template.js';
import { config } from '../lib/config.js';

const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
export function renderTransferEmail(invite: TransferInvite, url: string, setup = false) {
  const title = invite.finance ? 'Finance Head' : 'Department Head';
  const subject = setup
    ? 'Greenlight RFP | Set up your account'
    : 'Greenlight RFP | ' + title + ' transfer invitation';
  const heading = setup ? 'Set up your RFP account' : 'Invitation to become ' + title;
  const action = setup ? 'Set password' : 'Review invitation';
  const expiry = new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(invite.expires));
  const lines = setup
    ? [
        'Set your password, then return to the original role invitation and sign in to accept it. Setting a password alone does not transfer any access.',
      ]
    : [
        invite.sender + ' invited you to take over the ' + title + ' role.',
        transferScope(invite),
        invite.finance
          ? 'Accepting transfers staff administration and approval authority. The previous Finance Head will lose this authority.'
          : 'Pending reviews will move to you when you accept. The current head retains access until then.',
        'Sign in as ' +
          invite.recipient +
          ' to accept. This invitation expires on ' +
          expiry +
          ' PHT.',
      ];
  const footer =
    'Do not forward this link. If you did not expect this invitation, contact your Finance team.';
  return {
    subject,
    text: [heading, ...lines, action, url, footer].join('\n\n'),
    html:
      '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="background:#eef2f6;color:#172033;font:15px/1.6 Arial,sans-serif;padding:18px 6px"><div style="max-width:580px;margin:auto;background:white"><div style="padding:20px;background:#102a43;color:white;font-size:18px"><b>Greenlight RFP</b></div><div style="padding:22px;overflow-wrap:anywhere"><h1 style="font-size:21px">' +
      heading +
      '</h1>' +
      lines.map((line) => '<p>' + escape(line) + '</p>').join('') +
      '<a style="display:inline-block;background:#096748;color:white;text-decoration:none;padding:12px 20px;border-radius:8px" href="' +
      escape(url) +
      '">' +
      action +
      '</a><p style="font-size:13px;color:#526174">' +
      footer +
      '</p></div></div></body></html>',
  };
}
export async function sendTransferEmail(invite: TransferInvite, url: string, setup = false) {
  const c = config();
  if (!c.SMTP_HOST || !c.SMTP_USER || !c.SMTP_PASSWORD || !c.SMTP_FROM_EMAIL)
    throw new Error('Email is not configured.');
  const transport = nodemailer.createTransport({
    host: c.SMTP_HOST,
    port: c.SMTP_PORT,
    secure: c.SMTP_SECURE,
    auth: { user: c.SMTP_USER, pass: c.SMTP_PASSWORD },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
  });
  try {
    const result = await transport.sendMail({
      from: recoveryFromAddress(c.SMTP_FROM_EMAIL),
      to: invite.recipient,
      ...renderTransferEmail(invite, url, setup),
    });
    assertRecipientsAccepted(result, [invite.recipient]);
  } finally {
    transport.close();
  }
}
