import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { sendEmailPreview } from '../../server/email/service.js';
import { renderEmailPreview, type EmailTemplateKey } from '../../server/email/templates.js';
import {
  api,
  createPersona,
  db,
  expectRealtime,
  outputDir,
  publicClient,
  receiveMail,
  saveMail,
  site,
} from './isolated-uat-support.js';

const passed: string[] = [];
const mailboxes: Array<{ address: string; template: string; subject: string }> = [];
const pass = (name: string) => {
  passed.push(name);
  console.log('UAT PASS: ' + name);
};
const requestData = {
  requestorName: 'UAT Requestor',
  requestorEmail: 'requestor@rfp.test',
  company: 'Greenlight Power Inc.',
  department: 'UAT Verification',
  projectClass: 'SOF12345678',
  rfpType: 'Trade Suppliers',
  requestType: 'Regular',
  supplierPayee: 'UAT Sample Vendor',
  purposeDescription: 'Isolated acceptance test; no production financial record.',
  amount: 123.45,
  requiredPaymentDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
  approvingHead: 'UAT Department',
  attachmentChecklist: ['Supporting document'],
  liquidationExpenses: [],
};
type RequestResult = {
  request: { id: string; rfp_number: string; final_status: string; version: number };
};
type Created = { requestId: string; trackingToken: string; rfpNumber: string };
type MessageHistory = {
  messages: Array<{
    id: string;
    body: string;
    unsentAt: string | null;
    attachments: Array<{ id: string; fileName: string }>;
  }>;
};

async function createRequest(): Promise<Created> {
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5uUAAAAASUVORK5CYII=',
    'base64',
  );
  const started = await api<{
    requestId: string;
    trackingToken: string;
    uploads: Array<{ id: string; path: string; token: string }>;
  }>('submissions/start', {
    body: {
      request: requestData,
      attachments: [{ name: 'uat-support.png', type: 'image/png', size: bytes.length }],
      idempotencyKey: crypto.randomUUID(),
    },
  });
  assert.equal(started.uploads.length, 1);
  const upload = started.uploads[0];
  const result = await publicClient()
    .storage.from('rfp-attachments')
    .uploadToSignedUrl(upload.path, upload.token, bytes, { contentType: 'image/png' });
  if (result.error) throw result.error;
  await api('submissions/attachment-complete', {
    body: {
      requestId: started.requestId,
      trackingToken: started.trackingToken,
      attachmentId: upload.id,
    },
  });
  const finalized = await api<{ rfpNumber: string; delivery: { sent: number; failed: number } }>(
    'submissions/finalize',
    {
      body: { requestId: started.requestId, trackingToken: started.trackingToken },
    },
  );
  assert.ok(finalized.delivery.sent >= 2, 'Submission receipt and review email must be accepted');
  assert.equal(finalized.delivery.failed, 0);
  const tracked = await api<
    RequestResult & {
      request: {
        company: string;
        rfp_type: string;
        request_type: string;
        project_class: string;
        supplier_payee: string;
        amount: number;
        required_payment_date: string;
      };
      attachments: { original_filename: string }[];
    }
  >('track/' + started.trackingToken);
  // These values are shown on the review screen and feed the tracking receipt.
  assert.equal(tracked.request.rfp_number, finalized.rfpNumber);
  assert.equal(tracked.request.company, requestData.company);
  assert.equal(tracked.request.project_class, requestData.projectClass);
  assert.equal(tracked.request.rfp_type, requestData.rfpType);
  assert.equal(tracked.request.request_type, requestData.requestType);
  assert.equal(tracked.request.supplier_payee, requestData.supplierPayee);
  assert.equal(Number(tracked.request.amount), requestData.amount);
  assert.equal(tracked.request.required_payment_date, requestData.requiredPaymentDate);
  assert.deepEqual(
    tracked.attachments.map((file) => file.original_filename),
    ['uat-support.png'],
  );
  assert.equal(tracked.request.final_status, 'Pending Department Approval');
  assert.equal(tracked.request.id, started.requestId);
  return {
    requestId: started.requestId,
    trackingToken: started.trackingToken,
    rfpNumber: finalized.rfpNumber,
  };
}

async function reviewLink(request: Created, evidenceName: string) {
  const mail = await receiveMail('department@rfp.test', (subject) =>
    subject.includes(request.rfpNumber),
  );
  await saveMail(mail, evidenceName);
  const link = mail.HTML.match(/\/review\/([^"'?]+)\?action=approve/u);
  assert.ok(link, 'Department review email must contain the actual approval link');
  return 'review/' + decodeURIComponent(link[1]);
}

let completed = false;
try {
  const requestor = await createPersona('requestor', 'UAT Requestor');
  const department = await createPersona('department', 'UAT Department', 'department_approver');
  const finance = await createPersona('finance', 'UAT Finance', 'finance_reviewer');
  const head = await createPersona('finance-head', 'UAT Finance Head', 'super_administrator');
  const it = await createPersona('it', 'UAT IT', 'it_administrator');
  pass('Five isolated dummy accounts signed in');
  // Use the disposable local database only. Remove the date before the workflow checks.
  const holiday = { day: '2027-01-11', name: 'Isolated closure' };
  const renamed = { ...holiday, name: 'Updated closure' };
  const createHoliday = { action: 'add', holiday };
  const editHoliday = { action: 'edit', original: holiday, holiday: renamed };
  const removeHoliday = { action: 'remove', original: renamed };
  await api('custom-holidays', { body: createHoliday, status: 401 });
  for (const persona of [requestor, department, finance, it]) {
    for (const body of [createHoliday, editHoliday, removeHoliday]) {
      await api('custom-holidays', { session: persona.session, body, status: 403 });
    }
  }
  const savedCalendar = await api<{ holidays: (typeof holiday)[] }>('custom-holidays', {
    session: head.session,
    body: createHoliday,
  });
  assert.ok(
    savedCalendar.holidays.some((item) => item.day === holiday.day && item.name === holiday.name),
  );
  await api('custom-holidays', { session: head.session, body: createHoliday, status: 409 });
  await api('custom-holidays', { session: head.session, body: editHoliday });
  const memberCalendar = await api<{ holidays: (typeof holiday)[] }>('custom-holidays', {
    session: finance.session,
  });
  assert.ok(
    memberCalendar.holidays.some((item) => item.day === renamed.day && item.name === renamed.name),
  );
  const clearedCalendar = await api<{ holidays: (typeof holiday)[] }>('custom-holidays', {
    session: head.session,
    body: removeHoliday,
  });
  assert.ok(!clearedCalendar.holidays.some((item) => item.day === holiday.day));
  pass('Only the active Finance Head can add, edit and remove calendar dates');
  const newDepartment = { name: 'UAT Inventory', scope: 'both' };
  await api('departments', { body: newDepartment, status: 401 });
  for (const persona of [requestor, department, finance, it]) {
    await api('departments', { session: persona.session, body: newDepartment, status: 403 });
    await api('departments', {
      session: persona.session,
      method: 'PATCH',
      body: { ...newDepartment, original: 'Sales' },
      status: 403,
    });
  }
  const added = await api<{ departments: string[] }>('departments', {
    session: head.session,
    body: newDepartment,
    status: 201,
  });
  assert.deepEqual(added.departments, ['UAT Inventory - Greenlight', 'UAT Inventory - GEMCOR']);
  await api('departments', {
    session: head.session,
    body: { ...newDepartment, name: 'uat inventory' },
    status: 409,
  });
  const edited = await api<{ departments: string[] }>('departments', {
    session: head.session,
    method: 'PATCH',
    body: { original: added.departments[0], name: 'UAT Stock', scope: 'Greenlight' },
  });
  assert.deepEqual(edited.departments, ['UAT Stock - Greenlight']);
  await api('submissions/start', {
    body: {
      request: { ...requestData, department: added.departments[1] },
      attachments: [],
      idempotencyKey: crypto.randomUUID(),
    },
    status: 400,
  });
  pass(
    'Finance Head alone adds and edits company departments, with duplicate and cross-company rejection',
  );

  const cases = [
    [requestor, 'submission_received'],
    [department, 'supervisor_review'],
    [finance, 'finance_review_required'],
    [head, 'finance_head_review_required'],
    [it, 'payment_completed'],
  ] as const;
  for (const [index, [person, template]] of cases.entries()) {
    const key: EmailTemplateKey = template;
    const expected = '[PREVIEW] ' + renderEmailPreview(key, site).subject;
    const messageId = await sendEmailPreview(key, person.email);
    assert.ok(messageId, 'SMTP must return a message ID');
    const message = await receiveMail(person.email, (subject) => subject === expected);
    await saveMail(message, String(index + 1).padStart(2, '0') + '-' + person.email.split('@')[0]);
    mailboxes.push({ address: person.email, template: key, subject: message.Subject });
    pass('SMTP inbox opened and message inspected: ' + person.email);
  }

  const settings = await db
    .from('system_settings')
    .select('value')
    .eq('key', 'submission_options')
    .single();
  if (settings.error) throw settings.error;
  const existing = settings.data.value as { departments?: string[] };
  const updated = await db
    .from('system_settings')
    .update({
      value: {
        ...existing,
        departments: [...new Set([...(existing.departments || []), requestData.department])],
      },
    })
    .eq('key', 'submission_options');
  if (updated.error) throw updated.error;
  for (const result of [
    await db.from('approvers').insert({
      department: requestData.department,
      approver_name: department.name,
      approver_email: department.email,
      active: true,
    }),
    await db.from('department_approving_heads').insert({
      department: requestData.department,
      user_id: department.id,
      position: 1,
    }),
  ]) {
    if (result.error) throw result.error;
  }
  const assign = (allowedTypes: string[], session = head.session, status = 200) =>
    api('staff-users/email-preferences', {
      method: 'PATCH',
      body: { userId: finance.id, allowedTypes },
      session,
      status,
    });
  for (const persona of [finance, department, it])
    await assign(['trade_suppliers'], persona.session, 403);
  await assign(['trade_suppliers']);
  const created = await createRequest();
  pass('RFP submission, signed attachment upload, finalize, public tracking and email queue');
  // The isolated database includes seeded demo requests. Test the actual
  // API filters and counts, including form rows linked by UUID.
  const sessionOptions = { session: head.session };
  const requests = await api<{ rows: { id: string; rfp_number: string }[]; count: number }>(
    'monitoring/requests?pageSize=200',
    sessionOptions,
  );
  assert.ok(requests.rows.some((row) => row.id === created.requestId));
  assert.ok(requests.rows.every((row) => !row.rfp_number?.startsWith('DEMO-')));
  assert.equal(requests.count, requests.rows.length);
  const responses = await api<{
    rows: { matched_request_id: string | null; match_method: string | null }[];
  }>('monitoring/forms?pageSize=200', sessionOptions);
  assert.ok(responses.rows.some((row) => row.matched_request_id === created.requestId));
  assert.ok(responses.rows.every((row) => row.match_method !== 'demo_seed'));
  const sla = await api<{ rows: unknown[] }>('monitoring/finance-sla', sessionOptions);
  assert.equal('presentationRows' in sla, false);
  assert.equal(sla.rows.length, 0);
  pass('Seeded examples excluded from approval queues, forms and Finance SLA');
  const receipt = await receiveMail(requestor.email, (subject) =>
    subject.includes(created.rfpNumber),
  );
  await saveMail(receipt, 'workflow-submission-receipt');
  const review = await reviewLink(created, 'workflow-department-review');
  const pending = await api<RequestResult>(review);
  assert.equal(pending.request.id, created.requestId);
  const approved = await api<RequestResult>(review, {
    body: { decision: 'approve', remarks: 'Isolated approval' },
  });
  assert.equal(approved.request.final_status, 'Pending Finance Review');
  const financeNotice = await receiveMail(finance.email, (subject) =>
    subject.includes(created.rfpNumber),
  );
  await saveMail(financeNotice, 'workflow-finance-review');
  pass('Opened a delivered review email, approved it and received the Finance alert');

  const financeBody = {
    requestId: created.requestId,
    action: 'member_approve',
    remarks: 'Isolated finance approval',
    originalsReceivedDate: new Date().toISOString().slice(0, 10),
    documentVerification: 'Complete',
  };
  await api('finance/action', { body: financeBody, session: department.session, status: 403 });
  await api('finance/action', {
    body: { ...financeBody, documentVerification: 'Incomplete' },
    session: head.session,
    status: 400,
  });
  await api('finance/action', { body: financeBody, session: it.session, status: 403 });
  const inQueue = async (session = finance.session) => {
    const page = await api<{ rows: { id: string }[] }>('monitoring/requests', { session });
    return page.rows.some((row) => row.id === created.requestId);
  };
  assert.equal(await inQueue(), true);
  await assign(['revolving_fund']);
  assert.equal(await inQueue(), false);
  assert.equal(await inQueue(head.session), true);
  await api('finance/action', { body: financeBody, session: finance.session, status: 403 });
  await api('finance/update', {
    body: { requestId: created.requestId },
    session: finance.session,
    status: 403,
  });
  await api('digital-rfp/' + created.requestId, { session: finance.session, status: 403 });
  await api('request-attachments?requestId=' + created.requestId, {
    session: finance.session,
    status: 403,
  });
  await assign(['trade_suppliers']);
  pass(
    'Only the Finance Head can assign types. Removing a type blocks the queue, files and actions.',
  );
  const checked = await api<RequestResult>('finance/action', {
    body: financeBody,
    session: finance.session,
  });
  assert.equal(checked.request.final_status, 'Check Approval');
  const release = {
    requestId: created.requestId,
    action: 'confirm_check_release',
    expectedVersion: checked.request.version,
    remarks: 'Approved check handed over in isolated test',
  };
  await api('finance/action', { body: release, session: department.session, status: 403 });
  await api('finance/action', { body: release, session: head.session, status: 403 });
  await assign([]);
  await api('finance/action', { body: release, session: finance.session, status: 403 });
  assert.equal(await inQueue(), false);
  await assign(['trade_suppliers']);
  await api('finance/action', { body: release, session: finance.session, status: 409 });
  for (const stage of ['For Deposit', 'Deposited']) {
    const result = await api<RequestResult>('finance/progress', {
      session: finance.session,
      body: {
        requestId: created.requestId,
        expectedVersion: release.expectedVersion,
        stage,
      },
    });
    release.expectedVersion = result.request.version;
  }
  const paid = await api<RequestResult>('finance/action', {
    body: release,
    session: finance.session,
  });
  assert.equal(paid.request.final_status, 'Paid');
  await api('finance/action', { body: release, session: finance.session, status: 409 });
  const events = await db
    .from('approval_logs')
    .select('action')
    .eq('request_id', created.requestId)
    .in('action', ['Check Released', 'Payment Completed']);
  assert.ifError(events.error);
  assert.deepEqual(events.data?.map((row) => row.action).sort(), [
    'Check Released',
    'Payment Completed',
  ]);
  const notices = await db
    .from('email_notifications')
    .select('template_key,status,recipient_email,payload')
    .eq('request_id', created.requestId)
    .neq('status', 'cancelled');
  assert.ifError(notices.error);
  const messages = notices.data || [];
  assert.deepEqual(
    messages
      .filter((m) => m.recipient_email === requestor.email)
      .map((m) => m.template_key)
      .sort(),
    ['department_approved', 'payment_progress', 'payment_progress', 'submission_received'],
  );
  const recipients = (key: string, stage?: string) =>
    messages
      .filter((m) => m.template_key === key && (!stage || m.payload.stage === stage))
      .map((m) => [m.recipient_email, m.status])
      .sort();
  assert.deepEqual(recipients('department_approved'), [[requestor.email, 'sent']]);
  assert.deepEqual(recipients('processing_started'), [[finance.email, 'sent']]);
  const printNotice = await receiveMail(
    requestor.email,
    (subject) =>
      subject.includes(created.rfpNumber) && subject.includes('approved by Department Head'),
  );
  assert.ok(
    printNotice.HTML.includes('/track/' + created.trackingToken),
    'Approval must include the original tracking link',
  );
  assert.match(printNotice.HTML, /Print your RFP and submit the hard copy to Finance/i);
  await saveMail(printNotice, 'workflow-approval-print');
  await receiveMail(finance.email, (subject) => subject === created.rfpNumber + ' is processing');
  for (const stage of ['For Deposit', 'Deposited']) {
    assert.deepEqual(
      recipients('payment_progress', stage),
      [
        [department.email, 'sent'],
        [requestor.email, 'sent'],
      ].sort(),
    );
    for (const person of [requestor, department]) {
      const message = await receiveMail(
        person.email,
        (subject) => subject.includes(created.rfpNumber) && subject.endsWith(stage),
      );
      assert.match(message.HTML, /Manila time/);
      assert.ok(
        !message.HTML.includes(created.trackingToken),
        'Payment updates must not share the private link',
      );
    }
  }
  assert.match(receipt.HTML, /View live request status/);
  const latest = await api<{
    request: { final_status: string };
    paymentEvents: { stage: string; at: string }[];
  }>('track/' + created.trackingToken);
  assert.equal(latest.request.final_status, 'Paid');
  assert.deepEqual(
    latest.paymentEvents.map((e) => e.stage),
    ['For Deposit', 'Deposited'],
  );
  assert.ok(latest.paymentEvents.every((e) => Number.isFinite(Date.parse(e.at))));
  pass(
    'Separate approval, processing and milestone emails reach only their intended recipients and tracking continues through Paid',
  );

  const returned = await createRequest();
  const returnReview = await reviewLink(returned, 'workflow-return-review');
  const correction = await api<RequestResult>(returnReview, {
    body: { decision: 'return', remarks: 'Correct the sample invoice number' },
  });
  assert.equal(correction.request.final_status, 'Returned to Requestor');
  const returnMail = await receiveMail(
    requestor.email,
    (subject) => subject.includes(returned.rfpNumber) && /return|correction/i.test(subject),
  );
  await saveMail(returnMail, 'workflow-return-to-requestor');
  const link = returnMail.HTML.match(/resubmit\?access=([^"'&\s]+)/u);
  assert.ok(link, 'Returned request must include a resubmission link');
  const resend = {
    rfpNumber: returned.rfpNumber,
    resendCorrectionLink: true,
    expectedVersion: correction.request.version,
  };
  await api('email-queue', { session: finance.session, body: resend, status: 403 });
  const inspected = await api<{ correction: { recipient: string; version: number } }>(
    'email-queue?rfpNumber=' + returned.rfpNumber,
    { session: it.session },
  );
  assert.equal(inspected.correction.recipient, requestor.email);
  assert.equal(inspected.correction.version, resend.expectedVersion);
  const delivery = await api<{ correctionDelivery: string }>('email-queue', {
    session: it.session,
    body: resend,
  });
  assert.equal(delivery.correctionDelivery, 'sent');
  const renewed = await receiveMail(requestor.email, (subject) => subject === returnMail.Subject);
  assert.notEqual(renewed.ID, returnMail.ID);
  const newLink = renewed.HTML.match(/resubmit\?access=([^"'&\s]+)/u);
  assert.ok(newLink);
  assert.notEqual(newLink[1], link[1]);
  await api('resubmission/lookup', {
    body: { rfpNumber: returned.rfpNumber, accessToken: decodeURIComponent(link[1]) },
    status: 410,
  });
  const lookup = { rfpNumber: returned.rfpNumber, accessToken: decodeURIComponent(newLink[1]) };
  await api('resubmission/lookup', { body: lookup });
  pass('Only IT could reissue the original requestor link and the superseded link failed');
  const resubmitted = await api<RequestResult>('resubmission/save', {
    body: {
      accessToken: lookup.accessToken,
      rfpNumber: returned.rfpNumber,
      correctionNote: 'Corrected isolated UAT invoice',
      corrections: { ...requestData, supplierPayee: 'Corrected sample vendor' },
    },
  });
  assert.equal(resubmitted.request.final_status, 'Pending Department Approval');
  assert.equal(resubmitted.request.rfp_number, returned.rfpNumber);
  await api('resubmission/lookup', { body: lookup, status: 410 });
  await api('email-queue', { session: it.session, body: resend, status: 409 });
  pass('Department return email opened, correction resubmitted under the same reference');

  const queue = await db
    .from('email_notifications')
    .select('template_key,status,provider_message_id,sent_at')
    .in('request_id', [created.requestId, returned.requestId]);
  if (queue.error) throw queue.error;
  assert.ok(queue.data.some((item) => item.template_key === 'submission_received'));
  assert.ok(queue.data.some((item) => item.template_key === 'finance_review_required'));
  assert.ok(
    queue.data.every(
      (item) =>
        item.status === 'cancelled' ||
        (item.status === 'sent' && item.provider_message_id && item.sent_at),
    ),
    'All eligible workflow notifications must have confirmed SMTP acceptance',
  );
  pass('Workflow email queue persisted sent/provider evidence');
  // Run payment and mail checks independently of the Realtime service startup.
  await api('chat/conversations', { status: 401 });
  await api('chat/conversations', { session: requestor.session, status: 403 });
  pass('Anonymous and unassigned accounts cannot access staff chat');

  const { conversation } = await api<{ conversation: { id: string } }>('chat/conversations', {
    body: { participantIds: [finance.id] },
    session: department.session,
    status: 201,
  });
  const chat = 'chat/conversations/' + conversation.id;
  await api(chat + '/messages', {
    session: it.session,
    body: { clientMessageId: crypto.randomUUID(), body: 'Not a member' },
    status: 404,
  });
  const messageId = crypto.randomUUID();
  const file = Buffer.from('Isolated UAT chat attachment', 'utf8');
  const storagePath = department.id + '/' + crypto.randomUUID() + '/uat.txt';
  const uploaded = await department.client.storage
    .from('staff-chat-files')
    .upload(storagePath, file, { contentType: 'text/plain' });
  if (uploaded.error) throw uploaded.error;
  const sendChat = () =>
    api(chat + '/messages', {
      body: {
        clientMessageId: messageId,
        body: 'Isolated realtime test',
        attachments: [
          { storagePath, fileName: 'uat.txt', mimeType: 'text/plain', sizeBytes: file.length },
        ],
      },
      session: department.session,
      status: 201,
    });
  const live = await expectRealtime(finance, conversation.id, 'INSERT', messageId, sendChat);
  await sendChat(); // retrying a committed upload must not duplicate it or remove the original file
  assert.equal(live.body, 'Isolated realtime test');
  const inbox = async () =>
    (
      await api<{
        conversations: {
          id: string;
          lastMessageId: string;
          unreadCount: number;
          lastMessageUnsent: boolean;
        }[];
      }>('chat/conversations', { session: finance.session })
    ).conversations.find((item) => item.id === conversation.id);
  const unread = await inbox();
  assert.equal(unread?.lastMessageId, messageId);
  assert.equal(unread.unreadCount, 1);
  await api(chat + '/read', { body: { throughMessageId: messageId }, session: finance.session });
  assert.equal((await inbox())?.unreadCount, 0);
  pass('Retrying the same send keeps one message and read clears the unread count');
  const history = await api<MessageHistory>(chat + '/messages', { session: finance.session });
  assert.equal(history.messages.filter((message) => message.id === messageId).length, 1);
  const sent = history.messages.find((message) => message.id === messageId);
  assert.ok(sent);
  assert.equal(sent.attachments.length, 1);
  const attachment = chat + '/attachments/' + sent.attachments[0].id;
  const download = await api<{ url: string }>(attachment + '?mode=download', {
    session: finance.session,
  });
  const downloaded = await fetch(download.url);
  assert.ok(downloaded.ok);
  assert.equal(await downloaded.text(), file.toString());
  await api(chat + '/messages', { session: it.session, status: 404 });
  await api(chat + '/unsend', {
    body: { messageIds: [messageId] },
    session: finance.session,
    status: 403,
  });
  const removed = await expectRealtime(finance, conversation.id, 'UPDATE', messageId, () =>
    api(chat + '/unsend', {
      body: { messageIds: [messageId] },
      session: department.session,
    }),
  );
  assert.equal(removed.body, '');
  assert.ok(removed.unsent_at);
  assert.equal((await inbox())?.lastMessageUnsent, true);
  const after = await api<MessageHistory>(chat + '/messages', { session: finance.session });
  assert.ok(after.messages.find((message) => message.id === messageId)?.unsentAt);
  assert.deepEqual(after.messages.find((message) => message.id === messageId)?.attachments, []);
  await api(attachment + '?mode=download', { session: finance.session, status: 404 });
  pass('Realtime message INSERT and UPDATE, file download, sender-only unsend and membership');

  const textId = crypto.randomUUID();
  const sendText = () =>
    api(chat + '/messages', {
      session: department.session,
      body: { clientMessageId: textId, body: 'Text delivery test' },
      status: 201,
    });
  const textEvent = await expectRealtime(finance, conversation.id, 'INSERT', textId, sendText);
  assert.equal(textEvent.body, 'Text delivery test');
  await sendText();
  const received = await api<MessageHistory>(chat + '/messages', { session: finance.session });
  assert.equal(received.messages.filter((item) => item.id === textId).length, 1);
  pass('Text-only sends require membership and reach the recipient once on retry');

  const fastId = crypto.randomUUID();
  const fastInput = {
    p_conversation_id: conversation.id,
    p_message_id: fastId,
    p_expected_user: department.id,
    p_body: 'Direct authenticated text',
    p_kind: 'text',
    p_language: null,
  };
  const rpcName = 'deliver_staff_chat_text';
  assert.ok((await publicClient().rpc(rpcName, fastInput)).error);
  assert.ok((await it.client.rpc(rpcName, { ...fastInput, p_expected_user: it.id })).error);
  assert.ok((await finance.client.rpc(rpcName, fastInput)).error);
  assert.ok((await department.client.rpc(rpcName, { ...fastInput, p_body: ' ' })).error);
  let startedAt = 0;
  let savedAt = 0;
  const fastSend = async () => {
    startedAt = performance.now();
    const result = await department.client.rpc(rpcName, fastInput);
    if (result.error) throw result.error;
    savedAt = performance.now();
    assert.equal(result.data.messageId, fastId);
  };
  const fastEvent = await expectRealtime(finance, conversation.id, 'INSERT', fastId, fastSend);
  const completedAt = performance.now();
  assert.equal(fastEvent.sender_id, department.id);
  assert.equal(fastEvent.body, fastInput.p_body);
  console.log(
    'Chat timing (isolated) save_ms=' +
      Math.round(savedAt - startedAt) +
      ' save_and_receive_ms=' +
      Math.round(completedAt - startedAt),
  );
  await fastSend();
  const checkText = await finance.client.from('chat_messages').select('id').eq('id', fastId);
  assert.deepEqual(checkText.data, [{ id: fastId }]);
  pass('Fast chat delivery to second account, retry deduplication and access checks');

  completed = true;
} finally {
  await mkdir(outputDir, { recursive: true });
  await writeFile(
    outputDir + '/report.json',
    JSON.stringify(
      { completed, passed, mailboxes, environment: 'isolated local Supabase and SMTP' },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({ completed, checksPassed: passed.length, mailboxesOpened: mailboxes.length }),
  );
}
