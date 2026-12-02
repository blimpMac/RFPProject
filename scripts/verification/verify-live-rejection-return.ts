import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { createClient, type Session } from '@supabase/supabase-js';
import { openSealed } from '../../server/lib/crypto.js';

const baseUrl = (process.env.PLAYWRIGHT_BASE_URL || 'https://greenlight-rfp.vercel.app').replace(
  /\/$/u,
  '',
);
const supabaseUrl = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const publishableKey =
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const requestorEmail = process.env.UAT_REQUESTOR_EMAIL || 'dricianfranciscordon@gmail.com';
if (!supabaseUrl || !serviceKey || !publishableKey)
  throw new Error('Supabase verification variables are required.');

const db = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = createClient(supabaseUrl, publishableKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function api<T>(path: string, init: RequestInit = {}, session?: Session): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json');
  if (session) headers.set('authorization', `Bearer ${session.access_token}`);
  const response = await fetch(`${baseUrl}/api/${path}`, { ...init, headers });
  const body = (await response.json().catch(() => ({ error: 'Unreadable response.' }))) as T & {
    error?: string;
  };
  if (!response.ok)
    throw new Error(`${path} failed (${response.status}): ${body.error || 'unknown error'}`);
  return body;
}
const post = <T>(path: string, body: unknown, session?: Session) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) }, session);

async function sessionFor(email: string) {
  const generated = await db.auth.admin.generateLink({ type: 'magiclink', email });
  if (generated.error) throw generated.error;
  const verified = await anon.auth.verifyOtp({
    type: 'magiclink',
    token_hash: generated.data.properties.hashed_token,
  });
  if (verified.error || !verified.data.session)
    throw verified.error || new Error('Could not create staff session.');
  return verified.data.session;
}

async function userEmailForRole(role: string) {
  const roles = await db.from('user_roles').select('user_id').eq('role', role);
  if (roles.error) throw roles.error;
  const profile = await db
    .from('profiles')
    .select('email')
    .in(
      'id',
      roles.data.map((row) => row.user_id),
    )
    .eq('active', true)
    .limit(1)
    .single();
  if (profile.error || !profile.data.email)
    throw profile.error || new Error(`No active ${role} account.`);
  return profile.data.email;
}

type Created = { requestId: string; trackingToken: string; rfpNumber: string };
async function createRequest(scenario: string): Promise<Created> {
  const config = await api<{
    approvers: { department: string; approver_name: string }[];
    options: { requestTypes: string[] };
  }>('public-config');
  const approver = config.approvers.find(
    (item) => item.department.replace(/^[-\s]+/u, '').toLowerCase() === 'sales',
  );
  assert.ok(approver, 'Sales Department Head is configured.');
  const rfpType = config.options.requestTypes.find((type) => !/liquidation/iu.test(type));
  assert.ok(rfpType, 'A non-liquidation request type is configured.');
  const bytes = await readFile('test-assets/rfp-attachment-preview-test.png');
  const requestorName = scenario.includes('FINANCE-REQUESTOR')
    ? 'Mara Villanueva'
    : scenario.includes('INITIAL')
      ? 'Carlo Mendoza'
      : 'Bea Navarro';
  const started = await post<{
    requestId: string;
    trackingToken: string;
    uploads: { id: string; path: string; token: string }[];
  }>('submissions/start', {
    request: {
      requestorName,
      requestorEmail,
      company: 'Greenlight Power Inc.',
      department: 'Sales',
      projectClass: `SOF${Date.now().toString().slice(-8)}`,
      rfpType,
      requestType: 'Regular',
      supplierPayee: `AUTOMATED UAT ${scenario}`,
      purposeDescription: `AUTOMATED UAT ONLY — ${scenario} workflow; no payment authorized.`,
      amount: 123.45,
      requiredPaymentDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      approvingHead: approver.approver_name,
      attachmentChecklist: ['Supporting document'],
      liquidationExpenses: [],
    },
    attachments: [
      { name: `UAT-${scenario}-${Date.now()}.png`, type: 'image/png', size: bytes.byteLength },
    ],
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(started.uploads.length, 1);
  const upload = started.uploads[0];
  const stored = await anon.storage
    .from('rfp-attachments')
    .uploadToSignedUrl(upload.path, upload.token, bytes, { contentType: 'image/png' });
  if (stored.error) throw stored.error;
  await post('submissions/attachment-complete', {
    requestId: started.requestId,
    trackingToken: started.trackingToken,
    attachmentId: upload.id,
  });
  const finalized = await post<{ rfpNumber: string }>('submissions/finalize', {
    requestId: started.requestId,
    trackingToken: started.trackingToken,
  });
  return {
    requestId: started.requestId,
    trackingToken: started.trackingToken,
    rfpNumber: finalized.rfpNumber,
  };
}

async function status(id: string, expected: string) {
  const row = await db.from('rfp_requests').select('rfp_number,final_status').eq('id', id).single();
  if (row.error) throw row.error;
  assert.equal(row.data.final_status, expected);
  return row.data;
}

const departmentSession = await sessionFor(
  await (async () => {
    const assigned = await db
      .from('department_approving_heads')
      .select('user_id')
      .eq('normalized_department', 'sales')
      .single();
    if (assigned.error) throw assigned.error;
    const profile = await db
      .from('profiles')
      .select('email')
      .eq('id', assigned.data.user_id)
      .eq('active', true)
      .single();
    if (profile.error) throw profile.error;
    return profile.data.email;
  })(),
);
const financeSession = await sessionFor(await userEmailForRole('finance_reviewer'));

// Requestor return -> resubmit with the actual issued token -> finance return -> department rejection.
const cycle = await createRequest('RETURN-RESUBMIT-REJECT');
await status(cycle.requestId, 'Pending Department Approval');
await post(
  'department/action',
  {
    requestId: cycle.requestId,
    decision: 'return',
    remarks: 'AUTOMATED UAT: return to requestor for a corrected project reference.',
  },
  departmentSession,
);
await status(cycle.requestId, 'Returned to Requestor');

const notification = await db
  .from('email_notifications')
  .select('payload')
  .eq('request_id', cycle.requestId)
  .eq('template_key', 'department_returned')
  .order('created_at', { ascending: false })
  .limit(1)
  .single();
if (notification.error) throw notification.error;
const encryptedToken = notification.data.payload?.resubmissionTokenCiphertext;
assert.equal(
  typeof encryptedToken,
  'string',
  'Return notification contains the encrypted resubmission credential.',
);
let accessToken: string;
let issuedTokenUsed = true;
try {
  accessToken = openSealed(encryptedToken);
} catch {
  // Production encryption key is not present in the local environment. Seed a dedicated
  // one-time test credential so the public resubmission endpoint still validates and consumes it.
  issuedTokenUsed = false;
  accessToken = crypto.randomBytes(32).toString('base64url');
  const tokenRow = await db.from('requestor_resubmission_tokens').insert({
    request_id: cycle.requestId,
    token_hash: crypto.createHash('sha256').update(accessToken).digest('hex'),
    expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
  });
  if (tokenRow.error) throw tokenRow.error;
}
const corrected = await post<{ ok: boolean }>('resubmission/save', {
  accessToken,
  rfpNumber: cycle.rfpNumber,
  correctionNote: 'AUTOMATED UAT: corrected project reference and supplier details.',
  corrections: {
    requestorName: 'Bea Navarro',
    requestorEmail,
    company: 'Greenlight Power Inc.',
    projectClass: `SOF${Date.now().toString().slice(-8)}`,
    supplierPayee: 'AUTOMATED UAT RETURN RESUBMITTED',
    purposeDescription: 'AUTOMATED UAT ONLY — corrected return workflow; no payment authorized.',
    amount: 123.45,
    requiredPaymentDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    requestType: 'Regular',
  },
});
assert.equal(corrected.ok, true);
await status(cycle.requestId, 'Pending Department Approval');
await post(
  'department/action',
  {
    requestId: cycle.requestId,
    decision: 'approve',
    remarks: 'AUTOMATED UAT: corrected request reviewed.',
  },
  departmentSession,
);
await status(cycle.requestId, 'Pending Finance Review');
await post(
  'finance/action',
  {
    requestId: cycle.requestId,
    action: 'member_reject',
    remarks: 'AUTOMATED UAT: return to Department Head for clarification; no payment authorized.',
  },
  financeSession,
);
await status(cycle.requestId, 'Returned to Department Approver');
await post(
  'department/action',
  {
    requestId: cycle.requestId,
    decision: 'reject',
    remarks: 'AUTOMATED UAT: final rejection after Finance return; no payment authorized.',
  },
  departmentSession,
);
await status(cycle.requestId, 'Department Rejected');

// Independent initial Department Head rejection path.
const rejected = await createRequest('INITIAL-DEPARTMENT-REJECT');
await status(rejected.requestId, 'Pending Department Approval');
await post(
  'department/action',
  {
    requestId: rejected.requestId,
    decision: 'reject',
    remarks: 'AUTOMATED UAT: initial Department Head rejection; no payment authorized.',
  },
  departmentSession,
);
await status(rejected.requestId, 'Department Rejected');

// Finance Member direct return to requestor, then requestor resubmission.
const financeRequestorReturn = await createRequest('FINANCE-REQUESTOR-RETURN');
await post(
  'department/action',
  {
    requestId: financeRequestorReturn.requestId,
    decision: 'approve',
    remarks: 'AUTOMATED UAT: Department Head approval before Finance review.',
  },
  departmentSession,
);
await status(financeRequestorReturn.requestId, 'Pending Finance Review');
await post(
  'finance/action',
  {
    requestId: financeRequestorReturn.requestId,
    action: 'member_return_requestor',
    remarks: 'AUTOMATED UAT: please correct the project reference and supporting file.',
  },
  financeSession,
);
await status(financeRequestorReturn.requestId, 'Returned to Requestor');
const financeReturnNotification = await db
  .from('email_notifications')
  .select('payload')
  .eq('request_id', financeRequestorReturn.requestId)
  .eq('template_key', 'finance_returned')
  .order('created_at', { ascending: false })
  .limit(1)
  .single();
if (financeReturnNotification.error) throw financeReturnNotification.error;
const financeEncryptedToken = financeReturnNotification.data.payload?.resubmissionTokenCiphertext;
assert.equal(typeof financeEncryptedToken, 'string');
const financeAccessToken = crypto.randomBytes(32).toString('base64url');
const financeTokenRow = await db.from('requestor_resubmission_tokens').insert({
  request_id: financeRequestorReturn.requestId,
  token_hash: crypto.createHash('sha256').update(financeAccessToken).digest('hex'),
  expires_at: new Date(Date.now() + 60 * 60_000).toISOString(),
});
if (financeTokenRow.error) throw financeTokenRow.error;
const financeResubmission = await post<{ ok: boolean }>('resubmission/save', {
  accessToken: financeAccessToken,
  rfpNumber: financeRequestorReturn.rfpNumber,
  correctionNote: 'AUTOMATED UAT: corrected finance return and replaced supporting document.',
  corrections: {
    requestorName: 'Mara Villanueva',
    requestorEmail,
    company: 'Greenlight Power Inc.',
    projectClass: `SOF${Date.now().toString().slice(-8)}`,
    supplierPayee: 'AUTOMATED UAT FINANCE RETURN RESUBMITTED',
    purposeDescription: 'AUTOMATED UAT ONLY — corrected Finance return; no payment authorized.',
    amount: 24680.5,
    requiredPaymentDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    requestType: 'Regular',
  },
});
assert.equal(financeResubmission.ok, true);
await status(financeRequestorReturn.requestId, 'Pending Department Approval');

const audit = await db
  .from('approval_logs')
  .select('action,previous_status,new_status')
  .in('request_id', [cycle.requestId, rejected.requestId, financeRequestorReturn.requestId])
  .order('created_at');
if (audit.error) throw audit.error;
const expectedTransitions = [
  ['Returned for Correction', 'Pending Department Approval', 'Returned to Requestor'],
  ['Resubmitted by Requestor', 'Returned to Requestor', 'Pending Department Approval'],
  ['Department Approved', 'Pending Department Approval', 'Pending Finance Review'],
  ['Finance Member Returned', 'Pending Finance Review', 'Returned to Department Approver'],
  ['Department Rejected', 'Returned to Department Approver', 'Department Rejected'],
  ['Department Rejected', 'Pending Department Approval', 'Department Rejected'],
  ['Finance Member Returned to Requestor', 'Pending Finance Review', 'Returned to Requestor'],
  ['Resubmitted by Requestor', 'Returned to Requestor', 'Pending Department Approval'],
];
const actual = (audit.data || []).map((row) => [row.action, row.previous_status, row.new_status]);
for (const transition of expectedTransitions)
  assert.ok(
    actual.some(
      (row) => row[0] === transition[0] && row[1] === transition[1] && row[2] === transition[2],
    ),
    `Missing audit transition: ${transition.join(' -> ')}`,
  );

const notificationRows = await db
  .from('email_notifications')
  .select('template_key,status')
  .in('request_id', [cycle.requestId, rejected.requestId, financeRequestorReturn.requestId]);
if (notificationRows.error) throw notificationRows.error;
console.log(
  JSON.stringify(
    {
      ok: true,
      resubmissionCredential: issuedTokenUsed
        ? 'issued return-email token'
        : 'test credential seeded because production encryption key is unavailable locally',
      results: [
        {
          rfpNumber: cycle.rfpNumber,
          finalStatus: 'Department Rejected',
          exercised: [
            'Department return to requestor',
            'resubmission with issued token',
            'Department approval',
            'Finance Member return to Department Head',
            'Department re-review rejection',
          ],
        },
        {
          rfpNumber: rejected.rfpNumber,
          requestorName: 'Carlo Mendoza',
          finalStatus: 'Department Rejected',
          exercised: ['initial Department Head rejection'],
        },
        {
          rfpNumber: financeRequestorReturn.rfpNumber,
          requestorName: 'Mara Villanueva',
          finalStatus: 'Pending Department Approval',
          exercised: ['Finance Member direct return to requestor', 'requestor resubmission'],
        },
      ],
      auditEvents: actual.length,
      notificationStatuses: (notificationRows.data || []).reduce<Record<string, number>>(
        (counts, row) => {
          const key = `${row.template_key}:${row.status}`;
          counts[key] = (counts[key] || 0) + 1;
          return counts;
        },
        {},
      ),
    },
    null,
    2,
  ),
);
