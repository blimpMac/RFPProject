import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  chatAttachmentPreviewKind,
  mergeChatHistory,
  openChatWindow,
  parseChatInsert,
  pushChatNotification,
  redactChatMessage,
  visibleChatWindows,
  withPendingMessages,
} from '../../shared/chat-behavior.js';

const read = (path: string) => readFileSync(path, 'utf8');
const lineCount = (path: string) => read(path).split(/\r?\n/).length;
const readChatWidget = () =>
  [
    'src/features/chat/StaffChatWidget.tsx',
    'src/features/chat/chat-delivery.ts',
    'src/features/chat/ConversationWindow.tsx',
    'src/features/chat/ChatNotificationToast.tsx',
  ]
    .map(read)
    .join('\n');

test('staff route stays a thin dispatcher', () => {
  const staff = read('server/routes/staff.ts');
  assert.ok(lineCount('server/routes/staff.ts') <= 70, 'staff.ts should remain a thin dispatcher');
  for (const route of ['finance/action', 'finance/update', 'department/action', 'audit-trail']) {
    assert.equal(staff.includes(route), false, `${route} must stay in a focused route module`);
  }
});

test('approval workspace composes dedicated feature modules', () => {
  // The page still owns the workflow orchestration, but its major UI and
  // domain concerns must remain in dedicated feature modules.
  assert.ok(lineCount('src/pages/ApprovalsPage.tsx') <= 850);
  for (const path of [
    'src/features/approvals/workflow.ts',
    'src/features/approvals/ApprovalQueueFilters.tsx',
    'src/features/approvals/ApprovalQueueTable.tsx',
    'src/features/approvals/FinanceUpdateForm.tsx',
    'src/features/approvals/WorkflowActionPanel.tsx',
    'src/features/approvals/RequestSla.tsx',
    'server/routes/staff/finance.ts',
    'server/routes/staff/monitoring.ts',
    'server/routes/staff/attachments.ts',
  ]) {
    assert.ok(read(path).length > 0, `${path} must exist and contain its feature implementation`);
  }
  const page = read('src/pages/ApprovalsPage.tsx');
  assert.ok(page.includes('ApprovalQueueFilters'));
  assert.ok(page.includes('ApprovalQueueTable'));
  assert.ok(page.includes('FinanceUpdateForm'));
  assert.ok(page.includes('WorkflowActionPanel'));
});

test('return destinations stay distinct and requestors can manage resubmission files', () => {
  const actionOptions = read('src/features/approvals/workflow.ts');
  const approvalsPage = read('src/pages/ApprovalsPage.tsx');
  const financeFlow = read('server/services/finance-stage-workflow.ts');
  const financeRoute = read('server/routes/staff/finance.ts');
  const validation = read('server/lib/validation.ts');
  const publicRoutes = read('server/routes/public.ts');
  const resubmissionPage = read('src/pages/ResubmissionPage.tsx');

  assert.match(actionOptions, /member_reject', label: 'Return to Department Head'/);
  assert.match(
    actionOptions,
    /member_return_requestor', label: 'Return to Requestor for correction'/,
  );
  assert.match(approvalsPage, /action === 'department_return'[\s\S]*?'return'/);
  assert.match(financeFlow, /member_return_requestor[\s\S]*?Returned to Requestor/);
  assert.match(validation, /'member_return_requestor'/);
  assert.match(financeRoute, /action: normalizedAction/);
  assert.ok(publicRoutes.includes("route === 'resubmission/attachments/remove'"));
  assert.ok(resubmissionPage.includes('resubmission/attachments/remove'));
  assert.ok(resubmissionPage.includes('<FileDropzone'));
});

test('staff self-service profile updates are scoped to the authenticated user', () => {
  const profile = read('server/routes/staff/profile.ts');
  assert.match(profile, /const staffRoles = \[/);
  assert.match(profile, /'it_administrator'/);
  assert.match(profile, /requireStaff\(event, staffRoles\)/);
  assert.match(profile, /\.eq\('id', staff\.user\.id\)/);
  const manual = read('src/pages/ManualPage.tsx');
  assert.match(manual, /const isIT = roles\.includes\('it_administrator'\)/);
  assert.ok(manual.includes('IT Technical Manual'));
});

test('staff auth refresh preserves identity and sign-out clears stale state', () => {
  const auth = read('src/components/AuthProvider.tsx');
  const layout = read('src/layouts/AdminLayout.tsx');

  // Token refresh updates the credential only; it must not re-fetch roles or
  // replace the authenticated page with a loading state. Supabase also emits
  // SIGNED_IN when it restores the existing session after tab visibility.
  assert.ok(auth.includes('onAuthStateChange((event, nextSession) => {'));
  assert.match(
    auth,
    /!shouldReloadStaffForAuthEvent\(event, nextSession\.user\.id, loadedUserId\.current\)[\s\S]*?setSession\(nextSession\);\s*return;/,
  );
  assert.ok(auth.includes('window.setTimeout(() => {'));
  assert.ok(auth.includes('version !== sessionVersion.current'));
  assert.match(auth, /if \(!nextSession\) \{[\s\S]*?clearSession\(\);/);

  // Presence is best-effort and cannot delay local sign-out/navigation.
  assert.ok(layout.includes('keepalive: true'));
  assert.ok(layout.includes("supabase.auth.signOut({ scope: 'local' })"));
  assert.ok(layout.includes("navigate('/admin/login', { replace: true })"));
  assert.ok(layout.includes("void post('presence', { action: 'heartbeat'"));
});

test('account recovery proves control of the existing mailbox before changing login email', () => {
  const recovery = read('server/routes/account-recovery.ts');
  const page = read('src/pages/AccountRecoveryPage.tsx');
  assert.match(recovery, /sendBrandedAccountRecoveryLink\(\s*oldEmail,/);
  assert.match(recovery, /acceptedRecipients\.includes\(oldEmail\)/);
  assert.doesNotMatch(recovery, /sendBrandedAccountRecoveryLink\(\s*newEmail,/);
  assert.match(page, /verification link goes only to your current registered address/);
});

test('staff pages do not poll workflow data while idle or in a background tab', () => {
  const approvals = read('src/pages/ApprovalsPage.tsx');
  const tracking = read('src/pages/TrackPage.tsx');
  const itDashboard = read('src/pages/ITDashboardPage.tsx');
  const layout = read('src/layouts/AdminLayout.tsx');

  assert.equal(approvals.includes('useAutoRefresh'), false);
  assert.equal(tracking.includes('useAutoRefresh'), false);
  assert.equal(itDashboard.includes('setInterval'), false);
  assert.match(layout, /document\.visibilityState !== 'visible'/);
  assert.match(layout, /document\.addEventListener\('visibilitychange', onVisibilityChange\)/);
  assert.ok(approvals.includes('onClick={() => void load()}'));
  assert.ok(itDashboard.includes('onClick={() => void reload()}'));
});

test('controlled UAT records stay out of operational dashboards and reports', () => {
  const dashboard = read('server/routes/staff/dashboard.ts');
  const monitoring = read('server/routes/staff/monitoring.ts');
  const uatReporting = read('server/domain/uat-reporting.ts');

  assert.ok(dashboard.includes('controlledUatRfpFilter'));
  assert.ok(monitoring.includes('controlledUatRfpFilter'));
  assert.ok(monitoring.includes("query.not('rfp_number', 'in', controlledUatRfpFilter)"));
  assert.ok(uatReporting.includes("'RFP-2026-0062'"));
  assert.ok(uatReporting.includes("'RFP-2026-0070'"));
  assert.ok(uatReporting.includes("'RF-2026-0019'"));
});

test('password recovery uses RFP branding and retains secure Supabase reset links', () => {
  const page = read('src/pages/PasswordRecoveryPage.tsx');
  const loginPage = read('src/pages/LoginPage.tsx');
  const app = read('src/App.tsx');
  const vercel = JSON.parse(read('vercel.json')) as {
    rewrites: { source: string; destination: string }[];
  };
  const template = read('supabase/templates/recovery.html');
  const appRecoveryTemplate = read('server/email/recovery-template.ts');
  const authConfig = read('supabase/config.toml');
  const recoverySmoke = read('scripts/verification/send-auth-recovery-tests.ts');

  assert.ok(page.includes('RFP Monitoring System'));
  assert.ok(page.includes('Check your email'));
  assert.ok(page.includes('Check your inbox and spam folder'));
  assert.ok(page.includes("fetch('/api/auth/recover'"));
  assert.ok(recoverySmoke.includes("new URL('/api/auth/recover', origin)"));
  assert.ok(recoverySmoke.includes('PASSWORD_RECOVERY_TEST_EMAIL'));
  assert.ok(recoverySmoke.includes("'https://greenlight-rfp.vercel.app'"));
  assert.equal(recoverySmoke.includes('resetPasswordForEmail'), false);
  assert.equal(page.includes('supabase.auth.resetPasswordForEmail'), false);
  assert.ok(page.includes('supabase.auth.updateUser'));
  assert.ok(page.includes('function verifyRecoveryToken(tokenHash: string)'));
  assert.ok(page.includes(".verifyOtp({ token_hash: tokenHash, type: 'recovery' })"));
  assert.ok(page.includes('token_hash: tokenHash'));
  assert.ok(page.includes("type: 'recovery'"));
  assert.ok(page.includes('void verifyRecoveryToken(tokenHash).then'));
  assert.equal(page.includes('awaiting-confirmation'), false);
  assert.equal(page.includes('Verify recovery link'), false);
  assert.ok(page.includes("navigate('/admin/login?password-reset=success'"));
  assert.ok(loginPage.includes('passwordResetSuccess'));
  assert.ok(
    loginPage.includes(
      'Your password has been reset successfully. Sign in with your new password.',
    ),
  );
  const api = read('server/api.ts');
  const serverConfig = read('server/lib/config.ts');
  const recovery = read('server/routes/recovery.ts');
  const delivery = read('server/email/recovery.ts');
  const auditNotice = delivery.slice(
    delivery.indexOf('export async function sendPasswordRecoveryAuditNotice'),
  );
  const recoveryAuditMigration = read(
    'supabase/migrations/20261203052935_allow_smtp_accepted_recovery_status.sql',
  );
  assert.ok(api.includes('handleRecoveryRoutes'));
  assert.ok(recovery.includes("route !== 'auth/recover'"));
  assert.ok(recovery.includes('findMatchingAuthAccount(users, email)'));
  assert.ok(recovery.includes(".eq('id', user.id)"));
  assert.ok(recovery.includes(".eq('active', true)"));
  assert.ok(recovery.includes("db.auth.admin.generateLink({\n    type: 'recovery'"));
  assert.ok(recovery.includes('sendBrandedRecoveryEmail('));
  assert.ok(recovery.includes('config.SMTP_USER'));
  assert.ok(recovery.includes("'https://greenlight-rfp.vercel.app/reset-password'"));
  assert.ok(recovery.includes('generated.data.properties?.hashed_token'));
  assert.ok(recovery.includes('const recoveryUrl = buildRecoveryUrl(tokenHash)'));
  assert.ok(app.includes('<Route path="/reset-password" element={<PasswordResetPage />} />'));
  assert.ok(app.includes('<Route path="/admin/reset-password" element={<PasswordResetPage />} />'));
  assert.ok(
    app.indexOf('<Route path="/reset-password"') <
      app.indexOf('<Route path="/admin" element={<AdminLayout />}>'),
    'The password reset route must remain outside the signed-in admin layout.',
  );
  assert.ok(
    vercel.rewrites.some(
      (rule) => rule.source === '/reset-password' && rule.destination === '/index.html',
    ),
    'Direct requests to the public password reset URL must load the SPA.',
  );
  assert.ok(serverConfig.includes("process.env.VERCEL_ENV === 'production'"));
  assert.ok(serverConfig.includes("SITE_URL: 'https://greenlight-rfp.vercel.app'"));
  assert.equal(recovery.includes('user_roles'), false);
  assert.equal(recovery.includes(".eq('role'"), false);
  assert.ok(recovery.includes('p_max_attempts: 10'));
  assert.ok(recovery.includes('p_max_attempts: 6'));
  assert.equal(recovery.includes('p_max_attempts: 3'), false);
  assert.match(recovery, /if \(!emailLimit\.data\) \{/);
  assert.match(recovery, /new HttpError\([\s\S]*?Too many password reset requests/);
  assert.ok(recovery.includes(".eq('active', true)"));
  assert.match(recovery, /if \(!account\) \{\s*return json\(404,/);
  assert.ok(recoveryAuditMigration.includes("'smtp_accepted'"));
  assert.ok(recovery.includes('sendPasswordRecoveryAuditNotice(account.email)'));
  assert.equal(recovery.includes('recoverySourceRecipients'), false);
  assert.equal(delivery.includes('bcc:'), false);
  assert.equal(delivery.includes('sourceRecipients'), false);
  assert.ok(auditNotice.includes('to: noticeRecipient'));
  assert.ok(auditNotice.includes('Password reset requested'));
  assert.equal(auditNotice.includes('actionLink'), false);
  assert.equal(auditNotice.includes('generateLink'), false);
  assert.ok(auditNotice.includes('no reset link, one-time code, or recovery token'));
  assert.ok(page.includes('If an active staff account uses this email'));
  assert.ok(recovery.includes('return json(200, receipt)'));
  assert.match(recovery, /if \(generated\.error \|\| !tokenHash\)/);
  assert.match(recovery, /if \(!recipientAccepted\) \{[\s\S]*?return json\(502,/);
  assert.ok(delivery.includes('sendMail'));
  assert.ok(template.includes('RFP Monitoring System'));
  assert.ok(template.includes('Reset my password'));
  assert.ok(template.includes('{{ .TokenHash }}'));
  assert.ok(template.includes('https://greenlight-rfp.vercel.app/reset-password#token_hash='));
  assert.equal(template.includes('{{ .ConfirmationURL }}'), false);
  assert.ok(appRecoveryTemplate.includes('buildRecoveryUrl'));
  assert.ok(appRecoveryTemplate.includes('token_hash'));
  assert.ok(appRecoveryTemplate.includes('confirm the request there'));
  assert.ok(!appRecoveryTemplate.includes('supabase.co/auth/v1/verify'));
  assert.match(template, /Didn't request this\?/);
  assert.match(authConfig, /\[auth\.email\.template\.recovery\]/);
  assert.ok(authConfig.includes('supabase/templates/recovery.html'));
});

test('department review keeps reject and return as distinct database outcomes', () => {
  const routes = read('server/routes/public.ts');
  assert.ok(routes.includes('p_decision: input.decision,'));
  assert.equal(routes.includes("input.decision === 'reject' ? 'return' : input.decision"), false);
});

test('requestor resubmission links resolve directly on Vercel', () => {
  const config = JSON.parse(read('vercel.json')) as {
    rewrites: { source: string; destination: string }[];
  };
  assert.ok(
    config.rewrites.some(
      (rule) => rule.source === '/resubmit' && rule.destination === '/index.html',
    ),
    'The secure /resubmit invitation route must be rewritten to the SPA entry point.',
  );
});

test('Finance Head remains view-only and is excluded from Finance Member SLA', () => {
  const access = read('server/domain/access.ts');
  const monitoring = read('server/routes/staff/monitoring.ts');
  const approvals = read('src/pages/ApprovalsPage.tsx');
  assert.match(access, /financeActionRoles: string\[\] = \['finance_reviewer'\]/);
  assert.match(
    access,
    /financeOversightRoles: string\[\] = \['super_administrator', 'finance_head'\]/,
  );
  assert.ok(monitoring.includes('financeOversightRoles'));
  assert.ok(monitoring.includes('oversightIds.has(log.actor_user_id)'));
  assert.ok(monitoring.includes('oversightEmails.has(actorEmail)'));
  assert.ok(
    approvals.includes(
      "roles.includes('finance_reviewer') && !roles.includes('super_administrator')",
    ),
  );
});

test('monthly RFP PDF export is placed in the Active requests data toolbar', () => {
  const page = read('src/pages/MonitoringPage.tsx');
  const table = read('src/components/DataTable.tsx');
  const report = read('src/features/monitoring/MonthlyRfpReportDownload.tsx');

  assert.ok(page.includes("tab === 'requests' ? ("));
  assert.ok(page.includes('<MonthlyRfpReportDownload'));
  assert.ok(table.includes('toolbarActions?: ReactNode'));
  assert.ok(table.includes('{toolbarActions}'));
  assert.ok(report.includes('aria-label="Report month"'));
  assert.ok(report.includes('aria-label="Report year"'));
  assert.ok(report.includes("'PDF'"));
});

test('RFP Monitor month/year selectors filter the live request list and all-page exports', () => {
  const page = read('src/pages/MonitoringPage.tsx');
  const report = read('src/features/monitoring/MonthlyRfpReportDownload.tsx');
  const monitoring = read('server/routes/staff/monitoring.ts');

  assert.ok(page.includes("query.set('month', String(requestPeriod.month))"));
  assert.ok(page.includes("query.set('year', String(requestPeriod.year))"));
  assert.ok(page.includes('loadRequestExportRows'));
  assert.ok(
    page.includes("loadExportRows={tab === 'requests' ? loadRequestExportRows : undefined}"),
  );
  assert.ok(page.includes('setRequestPeriod({ month, year })'));
  assert.ok(report.includes('onPeriodChange(Number(event.target.value), year)'));
  assert.ok(report.includes('onPeriodChange(month, Number(event.target.value))'));
  assert.ok(monitoring.includes('Month and year must be provided together.'));
  assert.ok(monitoring.includes(".gte('submitted_at', requestRange.start)"));
  assert.ok(monitoring.includes(".lt('submitted_at', requestRange.end)"));
});

test('Staff Chat is mounted only in the authenticated workspace and uses the restricted chat API', () => {
  const layout = read('src/layouts/AdminLayout.tsx');
  const widget = readChatWidget();
  const api = read('server/api.ts');
  const routes = read('server/routes/chat.ts');
  const migration = read('supabase/migrations/20261211000200_staff_messenger_chat.sql');

  assert.ok(layout.includes('<StaffChatWidget />'));
  assert.ok(widget.includes('onMouseEnter={() => setOpen(true)}'));
  assert.ok(widget.includes('staff-chat-inbox:'));
  assert.ok(widget.includes('postgres_changes'));
  assert.ok(widget.includes('config: { private: true, broadcast: { self: false } }'));
  assert.ok(widget.includes("event: 'typing'"));
  assert.ok(widget.includes('isTyping'));
  assert.ok(widget.includes('CHAT_BUCKET'));
  assert.ok(api.includes('handleChatRoutes'));
  assert.ok(routes.includes('requireStaff(event, chatApiRoles)'));
  assert.ok(routes.includes('chat/online'));
  assert.ok(routes.includes('chat/conversations'));
  assert.ok(migration.includes('private.is_staff_chat_member'));
  assert.ok(migration.includes('staff_chat_typing_receive'));
  assert.ok(migration.includes('staff_chat_typing_send'));
  assert.ok(migration.includes('grant select on public.chat_messages to authenticated'));
  assert.ok(migration.includes("bucket_id = 'staff-chat-files'"));
});

test('staff messenger keeps two independent conversation windows in activity order', () => {
  const first = { id: 'first' };
  const second = { id: 'second' };
  const third = { id: 'third' };
  assert.deepEqual(openChatWindow([], first), [first]);
  assert.deepEqual(openChatWindow([first, second], first), [second, first]);
  assert.deepEqual(openChatWindow([first, second], third), [second, third]);
});

test('chat Back shows only the inbox and keeps both drafts available', () => {
  const chats = [{ id: 'first' }, { id: 'second' }];
  for (const panels of [1, 2, 3]) {
    assert.deepEqual(visibleChatWindows(chats, 'inbox', panels), []);
    assert.deepEqual(visibleChatWindows(chats, 'new', panels), []);
    assert.deepEqual(visibleChatWindows(chats, 'conversation', panels), [{ id: 'second' }]);
    assert.deepEqual(visibleChatWindows(chats, 'both', panels), panels < 2 ? [chats[1]] : chats);
    assert.equal(chats.length, 2);
  }
});

test('pending sends stay ordered and realtime confirmations replace their local copies', () => {
  const saved = { id: 'saved', body: 'old' };
  const first = { id: 'one', body: 'first' };
  const second = { id: 'two', body: 'second' };
  const confirmed = { id: 'one', body: 'confirmed' };
  assert.deepEqual(withPendingMessages([saved], [first, second]), [saved, first, second]);
  assert.deepEqual(withPendingMessages([saved, confirmed], [first, second]), [
    saved,
    confirmed,
    second,
  ]);
  assert.deepEqual(withPendingMessages([confirmed, second], [first, second]), [confirmed, second]);
});

test('staff messenger history deduplicates refreshes and retains chronological order', () => {
  const first = { id: 'one', createdAt: '2026-12-14T00:00:00Z', body: 'first' };
  const second = { id: 'two', createdAt: '2026-12-14T00:00:01Z', body: 'second' };
  const refreshed = { ...first, body: 'updated' };
  assert.deepEqual(mergeChatHistory([second, first], [refreshed]), [refreshed, second]);
});

test('staff messenger read receipts are tied to the last observed conversation message', () => {
  const widget = readChatWidget();
  const routes = read('server/routes/chat.ts');
  assert.ok(widget.includes("document.visibilityState === 'visible'"));
  assert.ok(widget.includes('throughMessageId: messageId'));
  assert.ok(routes.includes(".eq('id', throughMessageId)"));
  assert.ok(routes.includes(".lt('last_read_at', readAt)"));
});

test('chat database insert payloads are usable without a history reload', () => {
  const row = {
    id: 'message',
    conversation_id: 'conversation',
    sender_id: 'sender',
    body: 'Hello',
    message_type: 'text',
    code_language: null,
    created_at: '2026-12-14T00:00:00Z',
  };
  assert.deepEqual(parseChatInsert(row), {
    id: 'message',
    conversationId: 'conversation',
    senderId: 'sender',
    body: 'Hello',
    messageType: 'text',
    codeLanguage: null,
    createdAt: row.created_at,
  });
  assert.equal(parseChatInsert({ ...row, message_type: 'invalid' }), null);
  assert.equal(parseChatInsert({ ...row, created_at: 'invalid' }), null);
  assert.equal(parseChatInsert(null), null);
});

test('staff messenger uses one fixed panel size and optimistic message IDs', () => {
  const widget = readChatWidget();
  const motion = read('src/features/chat/staff-chat-motion.css');
  const routes = read('server/routes/chat.ts');
  assert.ok(motion.includes('width: min(400px, calc(100vw - 2rem))'));
  assert.ok(motion.includes('height: min(520px, calc(100dvh - 6rem))'));
  assert.equal(widget.includes('resizeRef'), false);
  assert.ok(widget.includes('parseChatInsert(payload.new)'));
  assert.ok(widget.includes('clientMessageId: optimistic.id'));
  assert.ok(routes.includes('clientMessageId: z.uuid().optional()'));
});

test('chat attachment previews allow only supported inline types and escaped text', () => {
  const file = { fileName: 'photo.png', mimeType: 'image/png', kind: 'image', sizeBytes: 1024 };
  assert.equal(chatAttachmentPreviewKind(file), 'image');
  assert.equal(
    chatAttachmentPreviewKind({
      ...file,
      fileName: 'report.pdf',
      mimeType: 'application/pdf',
      kind: 'file',
    }),
    'pdf',
  );
  assert.equal(
    chatAttachmentPreviewKind({
      ...file,
      fileName: 'source.html',
      mimeType: 'text/html',
      kind: 'code',
    }),
    'text',
  );
  assert.equal(
    chatAttachmentPreviewKind({
      ...file,
      fileName: 'report.docx',
      mimeType: 'application/octet-stream',
      kind: 'file',
    }),
    'details',
  );
  assert.equal(
    chatAttachmentPreviewKind({
      ...file,
      fileName: 'fake.pdf',
      mimeType: 'text/html',
      kind: 'file',
    }),
    'details',
  );
  assert.equal(
    chatAttachmentPreviewKind({
      ...file,
      fileName: 'source.js',
      mimeType: 'text/plain',
      kind: 'code',
      sizeBytes: 2 * 1024 * 1024,
    }),
    'details',
  );
});

test('chat attachment viewer stays in the website and reauthorizes private downloads', () => {
  const widget = readChatWidget();
  const modal = read('src/features/chat/ChatAttachmentPreview.tsx');
  const routes = read('server/routes/chat.ts');
  assert.ok(widget.includes('<ChatAttachmentPreview'));
  assert.ok(widget.includes('onClick={() => setAttachmentPreview(attachment)}'));
  assert.ok(modal.includes('dialog.showModal()'));
  assert.ok(modal.includes("path + '?mode=download'"));
  assert.ok(modal.includes('link.download = attachment.fileName'));
  assert.equal(modal.includes('target="_blank"'), false);
  assert.ok(routes.includes("segments[3] === 'attachments'"));
  assert.ok(routes.includes('await assertConversationMember(db, conversationId, staff.user.id)'));
  assert.ok(routes.includes(".eq('id', item.message_id)"));
  assert.ok(routes.includes(".eq('conversation_id', conversationId)"));
  assert.ok(routes.includes('{ download: item.file_name }'));
});

test('digital RFP finance stages remain on one full-width status row', () => {
  const receipt = read('src/components/DigitalRfpReceipt.tsx');
  const styles = read('src/styles/digital-rfp.css');
  const responsive = read('src/styles/responsive-fix.css');
  const row = styles.match(/\.digital-rfp-processing-row\s*\{([^}]+)\}/)?.[1] || '';
  const status = styles.match(/\.digital-rfp-processing-status\s*\{([^}]+)\}/)?.[1] || '';

  assert.ok(row.includes('grid-template-columns: minmax(0, 1fr)'));
  assert.ok(status.includes('flex-wrap: nowrap'));
  assert.ok(status.includes('overflow-x: auto'));
  assert.ok(status.includes('white-space: nowrap'));
  assert.ok(receipt.includes('aria-label="Finance processing status"'));
  assert.equal(responsive.includes('52mm minmax(0, 1fr) !important'), false);
});

test('unsent messages cannot be resurrected by an older history response', () => {
  const original = {
    id: 'one',
    createdAt: '2026-12-14T00:00:00Z',
    body: 'Original text',
    messageType: 'text' as const,
    codeLanguage: null,
    attachments: ['private-file'],
  };
  const unsent = redactChatMessage(original, '2026-12-14T00:01:00Z');
  assert.equal(unsent.body, '');
  assert.deepEqual(unsent.attachments, []);
  assert.deepEqual(mergeChatHistory([unsent], [original]), [unsent]);
  assert.deepEqual(mergeChatHistory([original], [unsent]), [unsent]);
});

test('chat notifications deduplicate messages and show only the newest three', () => {
  const first = { id: '1' };
  const second = { id: '2' };
  const third = { id: '3' };
  const fourth = { id: '4' };
  const current = [third, second, first];
  assert.deepEqual(pushChatNotification(current, second), current);
  assert.deepEqual(pushChatNotification(current, fourth), [fourth, third, second]);
});

test('unsend is restricted to the authenticated sender and removed files stay hidden', () => {
  const route = read('server/routes/chat.ts');
  const widget = readChatWidget();
  const unsend = route.slice(
    route.indexOf("segments[3] === 'unsend'"),
    route.indexOf("segments[3] === 'attachments'"),
  );
  assert.ok(unsend.includes('await assertConversationMember'));
  assert.ok(unsend.includes(".eq('sender_id', staff.user.id)"));
  assert.ok(unsend.includes('owned.data.length !== messageIds.length'));
  assert.ok(unsend.includes("body: '', message_type: 'text', code_language: null"));
  assert.ok(
    route.includes(
      ".eq('id', item.message_id)\n      .eq('conversation_id', conversationId)\n      .is('unsent_at', null)",
    ),
  );
  assert.ok(widget.includes("event: 'UPDATE', schema: 'public', table: 'chat_messages'"));
  assert.ok(widget.includes('has removed a message'));
  assert.ok(widget.includes('Unsend for everyone'));
  assert.ok(widget.includes('senderName} sent a message'));
  assert.ok(widget.includes('row.senderId !== currentUserId'));
});

test('legacy account-management URLs redirect to the consolidated screen', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('path="approver-management"'));
  assert.ok(app.includes('path="approving-heads"'));
  assert.ok(app.includes('to="../account-management"'));
  assert.equal(app.includes('ApproverManagementPage'), false);
  assert.equal(app.includes('ApprovingHeadsPage'), false);
});

test('chat attachment validation shares one policy across browser and server', () => {
  const policy = read('shared/chat-attachment-policy.ts');
  const window = read('src/features/chat/ConversationWindow.tsx');
  const service = read('server/services/staff-chat.ts');
  assert.ok(window.includes('shared/chat-attachment-policy'));
  assert.ok(service.includes('shared/chat-attachment-policy.js'));
  assert.ok(policy.includes('isAllowedChatFileName'));
  assert.ok(policy.includes('classifyChatAttachment'));
  assert.equal(window.includes('function safeFileName'), false);
});

test('monitoring renders empty periods without substituting sample requests or approvals', () => {
  const page = read('src/pages/MonitoringPage.tsx');
  const sla = read('src/features/monitoring/FinanceSlaSection.tsx');
  const dashboard = read('src/pages/DashboardPage.tsx');
  const dashboardRoute = read('server/routes/staff/dashboard.ts');
  const route = read('server/routes/staff/monitoring.ts');
  assert.doesNotMatch(
    page + sla + route,
    /presentationRows|exampleRequests|buildSlaPresentation|RFP-P-/u,
  );
  assert.ok(page.includes('report?.tab === tab'));
  assert.ok(
    page.includes("loadExportRows={tab === 'requests' ? loadRequestExportRows : undefined}"),
  );
  assert.ok(sla.includes('No completed Finance member approvals'));
  assert.ok(sla.includes('There are no Finance approval records to display.'));
  assert.equal(page.includes('setSlaSource'), false);
  assert.equal(page.includes("'Approval log'"), false);
  assert.equal(dashboard.includes('Recently submitted'), false);
  assert.equal(dashboardRoute.includes('recentActivity:'), false);
  assert.ok(sla.includes('const SLA_PAGE_SIZE = 10'));
  assert.ok(sla.includes('visibleRows.map'));
  assert.ok(sla.includes('All Finance reviewers'));
});

test('request SLA details fit their container and retain every field on narrow screens', () => {
  const sla = read('src/features/monitoring/FinanceSlaSection.tsx');
  const css = read('src/features/monitoring/finance-sla-layout.css');
  const details = sla.slice(sla.indexOf('Request-level SLA details'));
  assert.ok(details.includes('className="sla-detail-table"'));
  assert.equal(details.includes('overflow-x-auto'), false);
  assert.equal(details.includes('min-w-[1540px]'), false);
  assert.equal(details.includes('min-w-[260px]'), false);
  for (const label of [
    'RFP #',
    'Finance employee',
    'Received by Finance',
    'Approved at',
    'Elapsed (business days)',
    'SLA result',
  ]) {
    assert.ok(details.includes('data-label="' + label + '"'));
  }
  assert.ok(css.includes('table-layout: fixed'));
  assert.ok(css.includes('@container sla-details'));
  assert.ok(css.includes('content: attr(data-label)'));
  assert.ok(css.includes('overflow-wrap: anywhere'));
  const badge = css.slice(css.indexOf('.sla-result-badge {'), css.indexOf('/* At narrower'));
  assert.ok(badge.includes('white-space: nowrap'));
  assert.ok(sla.includes('const SLA_PAGE_SIZE = 10'));
  assert.ok(sla.includes('visibleRows.map'));
});

test('SLA detail rows use compact dates and handle missing Finance reviewer names', () => {
  const sla = read('src/features/monitoring/FinanceSlaSection.tsx');
  const css = read('src/features/monitoring/finance-sla-layout.css');
  assert.ok(sla.includes('function SlaTimestamp'));
  assert.ok(sla.includes('reviewerName(row)'));
  assert.ok(sla.includes('Unassigned reviewer'));
  assert.ok(sla.includes('employeeEmail?.trim()'));
  assert.ok(css.includes('.admin-shell #main-content .sla-detail-table'));
  assert.ok(css.includes('vertical-align: top'));
});

test('SLA duration heading reserves space for whole words', () => {
  const sla = read('src/features/monitoring/FinanceSlaSection.tsx');
  const css = read('src/features/monitoring/finance-sla-layout.css');
  assert.ok(sla.includes('aria-label="Elapsed (business days)"'));
  assert.ok(sla.includes('<span>Business</span>'));
  assert.ok(sla.includes('<span>days</span>'));
  assert.ok(css.includes('.sla-detail-table th:nth-last-child(2) {\n  width: 5rem;'));
  const header = css.slice(
    css.indexOf('.sla-detail-table th {'),
    css.indexOf('.admin-shell #main-content .sla-detail-table thead th'),
  );
  assert.ok(header.includes('overflow-wrap: normal'));
  assert.ok(header.includes('word-break: normal'));
  const duration = css.slice(css.indexOf('.sla-detail-days-heading > span {'));
  assert.ok(duration.includes('white-space: nowrap'));
});

test('SLA table distributes ordinary columns equally with consistent cell gutters', () => {
  const css = read('src/features/monitoring/finance-sla-layout.css');
  assert.ok(css.includes('table-layout: fixed'));
  assert.ok(css.includes('padding: 0.7rem clamp(0.5rem, 0.65cqi, 0.875rem)'));
  assert.ok(css.includes('th:nth-last-child(2) {\n  width: 5rem;'));
  assert.ok(css.includes('th:last-child {\n  width: 8rem;'));
  assert.equal(/th:nth-child\(\d+\)\s*\{\s*width:/u.test(css), false);
  assert.ok(css.includes('.sla-detail-table :is(th, td):last-child'));
});
