import {
  isLogisticsDepartment,
  logisticsApprovalPosition,
} from '../../shared/domain/logistics-approval.js';
import { resolveReviewProfile } from './department-review-routing.js';
import { randomToken, seal, sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import { adminClient } from '../lib/supabase.js';
import { reviewerIsCurrentDepartmentHead } from '../lib/department-review-access.js';

type DatabaseClient = ReturnType<typeof adminClient>;

export async function queueSubmissionReceipt(
  db: DatabaseClient,
  requestId: string,
  rfpNumber: string,
  trackingToken: string,
) {
  const requestor = await db
    .from('rfp_requests')
    .select('requestor_email')
    .eq('id', requestId)
    .single();
  if (requestor.error || !requestor.data?.requestor_email) {
    throw requestor.error || new HttpError(409, 'The requestor email is missing.');
  }
  const queued = await db.from('email_notifications').upsert(
    {
      request_id: requestId,
      template_key: 'submission_received',
      recipient_email: requestor.data.requestor_email,
      subject: `${rfpNumber} was submitted`,
      payload: { trackingTokenCiphertext: seal(trackingToken) },
      deduplication_key: `${requestId}:submission_received:requestor`,
    },
    { onConflict: 'deduplication_key', ignoreDuplicates: true },
  );
  if (queued.error) throw queued.error;
}

export async function cancelPendingDepartmentReview(db: DatabaseClient, requestId: string) {
  const cancelled = await db
    .from('email_notifications')
    .update({
      status: 'cancelled',
      last_error: 'Request is no longer awaiting department approval',
      updated_at: new Date().toISOString(),
    })
    .eq('request_id', requestId)
    .eq('template_key', 'supervisor_review')
    .in('status', ['queued', 'retry', 'failed']);
  if (cancelled.error) throw cancelled.error;
  const revoked = await db
    .from('approval_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('request_id', requestId)
    .is('used_at', null)
    .is('revoked_at', null);
  if (revoked.error) throw revoked.error;
}

export async function assertCurrentDepartmentReviewToken(db: DatabaseClient, tokenHash: string) {
  const tokenResult = await db
    .from('approval_tokens')
    .select('id,request_id,reviewer_email,expires_at,used_at,revoked_at')
    .eq('token_hash', tokenHash)
    .single();
  const token = tokenResult.data;
  if (
    tokenResult.error ||
    !token ||
    token.used_at ||
    token.revoked_at ||
    new Date(token.expires_at) < new Date()
  ) {
    throw new HttpError(410, 'This review link is invalid, expired, or already used.');
  }
  const request = await db
    .from('rfp_requests')
    .select('id,final_status,normalized_department,amount,approver_email')
    .eq('id', token.request_id)
    .single();
  const profile = await db
    .from('profiles')
    .select('id,email,active')
    .eq('email', token.reviewer_email.toLowerCase())
    .maybeSingle();
  if (profile.error) throw profile.error;
  const userId = profile.data?.id;
  const [roleRows, assignments] = userId
    ? await Promise.all([
        db.from('user_roles').select('role').eq('user_id', userId),
        db
          .from('department_approving_heads')
          .select('normalized_department,position')
          .eq('user_id', userId),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
      ];
  if (request.error || roleRows.error || assignments.error) {
    throw request.error || roleRows.error || assignments.error;
  }
  const eligible = reviewerIsCurrentDepartmentHead({
    reviewerEmail: token.reviewer_email,
    requestStatus: request.data?.final_status || '',
    requestDepartment: request.data?.normalized_department || '',
    profile: profile.data,
    roles: (roleRows.data || []).map((row) => row.role),
    assignedDepartments: (assignments.data || [])
      .filter(
        (row) =>
          !isLogisticsDepartment(request.data?.normalized_department || '') ||
          row.position === logisticsApprovalPosition(Number(request.data?.amount)),
      )
      .map((row) => row.normalized_department),
  });
  if (
    !eligible ||
    (isLogisticsDepartment(request.data?.normalized_department || '') &&
      request.data?.approver_email?.toLowerCase() !== token.reviewer_email.toLowerCase())
  ) {
    await db
      .from('approval_tokens')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', token.id);
    throw new HttpError(410, 'This review link no longer belongs to the active Department Head.');
  }
  return token;
}

export async function refreshPendingDepartmentReviews(
  db: DatabaseClient,
  departmentKeys: string[],
  reviewTokenHours: number,
  requestIds?: string[],
) {
  const keys = [...new Set(departmentKeys.filter(Boolean))];
  const refreshed: string[] = [];
  for (const departmentKey of keys) {
    let pendingQuery = db
      .from('rfp_requests')
      .select('id,rfp_number,version,amount,approver_id')
      .eq('normalized_department', departmentKey)
      .eq('final_status', 'Pending Department Approval');
    // Only rotate the requested RFP's token in the administrator retry tool.
    if (requestIds?.length) pendingQuery = pendingQuery.in('id', requestIds);
    const requests = await pendingQuery;
    if (requests.error) throw requests.error;
    for (const request of requests.data || []) {
      const profile = await resolveReviewProfile(db, departmentKey, Number(request.amount));
      if (!profile && requestIds?.length) {
        throw new HttpError(
          409,
          'Assign an active Department Head for this request before regenerating its review link.',
        );
      }
      await cancelPendingDepartmentReview(db, request.id);
      if (!profile) continue;
      const legacy = await db
        .from('approvers')
        .select('id')
        .eq('normalized_department', departmentKey)
        .eq('active', true)
        .limit(1)
        .maybeSingle();
      if (legacy.error) throw legacy.error;
      const reviewToken = randomToken();
      const expiresAt = new Date(Date.now() + reviewTokenHours * 60 * 60_000).toISOString();
      const nextVersion = Number(request.version || 1) + 1;
      const updated = await db
        .from('rfp_requests')
        .update({
          approver_id: legacy.data?.id || request.approver_id,
          approver_email: profile.email.toLowerCase(),
          approving_head: profile.full_name || profile.email,
          version: nextVersion,
        })
        .eq('id', request.id)
        .eq('version', request.version)
        .select('id')
        .maybeSingle();
      if (updated.error || !updated.data) {
        throw updated.error || new HttpError(409, 'A pending request changed during reassignment.');
      }
      const token = await db.from('approval_tokens').insert({
        request_id: request.id,
        token_hash: sha256(reviewToken),
        reviewer_email: profile.email.toLowerCase(),
        expires_at: expiresAt,
      });
      if (token.error) throw token.error;
      const notification = await db.from('email_notifications').insert({
        request_id: request.id,
        template_key: 'supervisor_review',
        recipient_email: profile.email.toLowerCase(),
        subject: `Review required: ${request.rfp_number}`,
        payload: { reviewTokenCiphertext: seal(reviewToken) },
        deduplication_key: `${request.id}:supervisor_review:head-change:${nextVersion}`,
      });
      if (notification.error) throw notification.error;
      refreshed.push(request.id);
    }
  }
  return refreshed;
}

export async function issueRequestorResubmissionAccess(
  db: DatabaseClient,
  requestId: string,
  remarks: string,
) {
  const token = randomToken();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString();
  const inserted = await db.from('requestor_resubmission_tokens').insert({
    request_id: requestId,
    token_hash: sha256(token),
    expires_at: expiresAt,
  });
  if (inserted.error) throw inserted.error;
  const notification = await db
    .from('email_notifications')
    .select('id,subject')
    .eq('request_id', requestId)
    .in('template_key', ['department_returned', 'department_rejected'])
    .in('status', ['queued', 'retry'])
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (notification.error) throw notification.error;
  if (!notification.data)
    throw new HttpError(409, 'The requestor return notification was not queued.');
  const updated = await db
    .from('email_notifications')
    .update({
      template_key: 'department_returned',
      subject: `${notification.data.subject?.replace('rejected by department', 'returned for correction') || 'Request returned for correction'}`,
      payload: { remarks, resubmissionTokenCiphertext: seal(token) },
    })
    .eq('id', notification.data.id);
  if (updated.error) throw updated.error;
}

export async function issueFinanceRequestorResubmissionAccess(
  db: DatabaseClient,
  requestId: string,
  remarks: string,
) {
  const request = await db
    .from('rfp_requests')
    .select('id,rfp_number,requestor_email,final_status,version')
    .eq('id', requestId)
    .single();
  if (request.error || !request.data)
    throw request.error || new HttpError(404, 'Request not found.');
  if (request.data.final_status !== 'Returned to Requestor') {
    throw new HttpError(409, 'The request is not awaiting requestor corrections.');
  }
  const token = randomToken();
  const insertedToken = await db.from('requestor_resubmission_tokens').insert({
    request_id: requestId,
    token_hash: sha256(token),
    expires_at: new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString(),
  });
  if (insertedToken.error) throw insertedToken.error;
  const notification = await db.from('email_notifications').upsert(
    {
      request_id: requestId,
      template_key: 'finance_returned_to_requestor',
      recipient_email: request.data.requestor_email,
      subject: `${request.data.rfp_number} returned for your correction`,
      payload: { remarks, resubmissionTokenCiphertext: seal(token) },
      deduplication_key: `${requestId}:finance_returned_to_requestor:${request.data.version}:${request.data.requestor_email.toLowerCase()}`,
    },
    { onConflict: 'deduplication_key', ignoreDuplicates: true },
  );
  if (notification.error) throw notification.error;
}
