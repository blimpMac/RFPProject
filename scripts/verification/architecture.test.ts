import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path: string) => readFileSync(path, 'utf8');
const lineCount = (path: string) => read(path).split(/\r?\n/).length;

test('staff route stays a thin dispatcher', () => {
  const staff = read('server/routes/staff.ts');
  assert.ok(lineCount('server/routes/staff.ts') <= 70, 'staff.ts should remain a thin dispatcher');
  for (const route of ['finance/action', 'finance/update', 'department/action', 'audit-trail']) {
    assert.equal(staff.includes(route), false, `${route} must stay in a focused route module`);
  }
});

test('approval workspace stays feature-oriented', () => {
  assert.ok(
    lineCount('src/pages/ApprovalsPage.tsx') <= 750,
    'ApprovalsPage.tsx should compose feature modules instead of becoming a god component',
  );
  for (const path of [
    'src/features/approvals/workflow.ts',
    'src/features/approvals/ApprovalQueueFilters.tsx',
    'src/features/approvals/ApprovalQueueTable.tsx',
    'src/features/approvals/FinanceUpdateForm.tsx',
    'server/routes/staff/finance.ts',
    'server/routes/staff/monitoring.ts',
    'server/routes/staff/attachments.ts',
  ]) {
    assert.ok(read(path).length > 0, `${path} must exist`);
  }
});

test('IT can update only its own profile and receives a technical manual', () => {
  const profile = read('server/routes/staff/profile.ts');
  assert.match(profile, /requireStaff\(event, \[[\s\S]*?'it_administrator'/);
  assert.match(profile, /\.eq\('id', staff\.user\.id\)/);
  const manual = read('src/pages/ManualPage.tsx');
  assert.ok(manual.includes("roles.includes('it_administrator')"));
  assert.ok(manual.includes('IT Technical Manual'));
  assert.equal(manual.includes('to="/admin/new-request"'), false);
  assert.equal(manual.includes('to="/admin/preview-forms"'), false);
});

test('staff sign-out redirects immediately without stale auth state or blocked presence logging', () => {
  const auth = read('src/components/AuthProvider.tsx');
  const layout = read('src/layouts/AdminLayout.tsx');

  // Supabase auth callbacks cannot re-enter getSession while the auth lock is held.
  assert.ok(auth.includes('onAuthStateChange((_event, nextSession) => {'));
  assert.ok(auth.includes('window.setTimeout(() => {'));
  assert.equal(auth.includes('onAuthStateChange(() => void refresh())'), false);
  assert.ok(auth.includes("event === 'TOKEN_REFRESHED' && nextSession"));
  assert.match(
    auth,
    /if \(event === 'TOKEN_REFRESHED' && nextSession\) \{[\s\S]*?setSession\(nextSession\);[\s\S]*?return;/,
  );
  assert.match(auth, /if \(!nextSession\) \{[\s\S]*?clearSession\(\);/);

  // Stale /api/me results must not reinstate a user after they sign out.
  assert.ok(auth.includes('version !== sessionVersion.current'));

  // Presence tracking must never hold the user on the dashboard.
  assert.ok(layout.includes('keepalive: true'));
  assert.ok(layout.includes("supabase.auth.signOut({ scope: 'local' })"));
  assert.ok(layout.includes("navigate('/admin/login', { replace: true })"));
  assert.equal(layout.includes("await post('presence', { action: 'logout'"), false);
});

test('password recovery uses RFP branding and retains secure Supabase reset links', () => {
  const page = read('src/pages/PasswordRecoveryPage.tsx');
  const template = read('supabase/templates/recovery.html');
  const authConfig = read('supabase/config.toml');

  assert.ok(page.includes('RFP Monitoring System'));
  assert.ok(page.includes('Request received — email not confirmed'));
  assert.ok(page.includes("fetch('/api/auth/recover'"));
  assert.equal(page.includes('supabase.auth.resetPasswordForEmail'), false);
  assert.ok(page.includes('supabase.auth.updateUser'));
  const api = read('server/api.ts');
  const recovery = read('server/routes/recovery.ts');
  const delivery = read('server/email/recovery.ts');
  assert.ok(api.includes('handleRecoveryRoutes'));
  assert.ok(recovery.includes("route !== 'auth/recover'"));
  assert.ok(recovery.includes("type: 'recovery'"));
  assert.ok(recovery.includes('p_max_attempts: 10'));
  assert.ok(recovery.includes('p_max_attempts: 6'));
  assert.equal(recovery.includes('p_max_attempts: 3'), false);
  assert.match(recovery, /if \(!emailLimit\.data\) \{/);
  assert.match(recovery, /new HttpError\([\s\S]*?Too many password reset requests/);
  assert.ok(recovery.includes("eq('active', true)"));
  assert.match(recovery, /if \(!profile\.data\) return json\(200, receipt\);/);
  assert.ok(recovery.includes("'smtp_accepted'"));
  assert.ok(recovery.includes('bcc_recipients: []'));
  assert.equal(recovery.includes('recoverySourceRecipients'), false);
  assert.equal(delivery.includes('bcc:'), false);
  assert.equal(delivery.includes('sourceRecipients'), false);
  assert.ok(page.includes('exactly matches an active RFP staff account'));
  assert.ok(page.includes('SMTP acceptance does not guarantee Inbox delivery'));
  assert.ok(recovery.includes('return json(200, receipt)'));
  // Supabase link-generation errors and SMTP delivery failures must not be
  // converted into a successful receipt by the public recovery endpoint.
  assert.match(recovery, /if \(generated\.error[\s\S]*?return json\(502,/);
  assert.match(recovery, /if \(status !== 'smtp_accepted'\) \{[\s\S]*?return json\(502,/);
  assert.match(
    recovery,
    /catch \(error\) \{[\s\S]*?return json\(502,[\s\S]*?\n\s*\}\n\s*return json\(200, receipt\);/,
  );
  assert.ok(delivery.includes('sendMail'));
  assert.ok(template.includes('RFP Monitoring System'));
  assert.ok(template.includes('Reset my password'));
  assert.equal(template.split('{{ .ConfirmationURL }}').length - 1, 1);
  assert.match(template, /Didn't request this\?/);
  assert.match(authConfig, /\[auth\.email\.template\.recovery\]/);
  assert.ok(authConfig.includes('supabase/templates/recovery.html'));
});
