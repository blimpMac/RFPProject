import process from 'node:process';

const recipient = process.env.PASSWORD_RECOVERY_TEST_EMAIL?.trim() || process.argv[2]?.trim();
const siteUrl = 'https://greenlight-rfp.vercel.app';

if (!recipient) {
  throw new Error('Set PASSWORD_RECOVERY_TEST_EMAIL or pass an email argument to test recovery.');
}

const origin = new URL(siteUrl);
if (origin.protocol !== 'https:') {
  throw new Error('Password recovery delivery tests require an HTTPS website URL.');
}

const response = await fetch(new URL('/api/auth/recover', origin), {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: recipient }),
});
const payload = (await response.json().catch(() => ({}))) as {
  ok?: boolean;
  message?: string;
  error?: string;
};
const maskedRecipient = recipient.replace(/^(.{2}).*(@.*)$/, '$1***$2');

if (!response.ok || payload.ok !== true) {
  console.error(
    JSON.stringify(
      {
        ok: false,
        status: response.status,
        recipient: maskedRecipient,
        error: payload.error || 'Password recovery request failed.',
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
} else {
  console.log(
    JSON.stringify(
      {
        ok: true,
        status: response.status,
        recipient: maskedRecipient,
        channel: 'RFP website password recovery endpoint',
        smtpAcceptance: 'The endpoint only succeeds after the SMTP server accepts the recipient.',
        inboxDelivery: 'Not verified by this script; check the recipient inbox and spam folder.',
      },
      null,
      2,
    ),
  );
}
