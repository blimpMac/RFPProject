import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildRecoveryUrl,
  recoveryFromAddress,
  recoverySubject,
  renderRecoveryEmail,
} from './recovery-template.ts';

test('recovery email uses a first-party link that defers token verification until user action', () => {
  const tokenHash = 'a'.repeat(64);
  const recoveryUrl = buildRecoveryUrl(tokenHash);
  const parsedUrl = new URL(recoveryUrl);
  const fragment = new URLSearchParams(parsedUrl.hash.replace(/^#/, ''));
  const html = renderRecoveryEmail(recoveryUrl);

  assert.equal(recoverySubject, 'Greenlight RFP | Reset your password');
  assert.equal(parsedUrl.origin, 'https://greenlight-rfp.vercel.app');
  assert.equal(parsedUrl.pathname, '/reset-password');
  assert.equal(fragment.get('token_hash'), tokenHash);
  assert.equal(fragment.get('type'), 'recovery');
  assert.ok(html.includes('Greenlight RFP'));
  assert.ok(!html.includes('GPI &bull; GEMCOR'));
  assert.ok(html.includes('Reset my password'));
  assert.ok(html.includes('token_hash='));
  assert.ok(html.includes('confirm the request there'));
  assert.ok(!html.includes('supabase.co/auth/v1/verify'));
  assert.ok(html.includes("Didn't request this?"));
});

test('recovery email rejects external, unencrypted, and direct Supabase action URLs', () => {
  assert.throws(
    () => renderRecoveryEmail('http://example.com/token'),
    /valid Greenlight RFP recovery URL/,
  );
  assert.throws(
    () => renderRecoveryEmail('javascript:alert(1)'),
    /valid Greenlight RFP recovery URL/,
  );
  assert.throws(
    () =>
      renderRecoveryEmail('https://project.supabase.co/auth/v1/verify?token=sample&type=recovery'),
    /valid Greenlight RFP recovery URL/,
  );
  assert.throws(() => buildRecoveryUrl(''), /recovery token is required/);
});

test('sender keeps the configured SMTP address but displays RFP branding', () => {
  assert.deepEqual(recoveryFromAddress('RFP Desk <notifications@example.com>'), {
    name: 'Greenlight RFP',
    address: 'notifications@example.com',
  });
  assert.deepEqual(recoveryFromAddress('notifications@example.com'), {
    name: 'Greenlight RFP',
    address: 'notifications@example.com',
  });
  assert.throws(() => recoveryFromAddress('RFP Desk'), /From address is invalid/);
});

test('recovery template has no finance/source mailbox recipient helper', () => {
  const template = readFileSync('server/email/recovery-template.ts', 'utf8');
  assert.equal(template.includes('recoverySourceRecipients'), false);
});
