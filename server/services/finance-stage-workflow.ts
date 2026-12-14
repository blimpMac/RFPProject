import { isLogisticsDepartment } from '../../shared/domain/logistics-approval.js';
import { resolveReviewProfile } from './department-review-routing.js';
import { HttpError } from '../lib/http.js';
import { manilaReceiptSchedule } from '../../shared/utils/processing-sla.js';
import { adminClient } from '../lib/supabase.js';
import { canPerformFinanceStageAction } from '../lib/staff-access.js';
import { issueFinanceRequestorResubmissionAccess } from './workflow-notifications.js';

type DatabaseClient = ReturnType<typeof adminClient>;
type RequestRow = Record<string, unknown>;

type FinanceStageInput = {
  requestId: string;
  action: string;
  remarks: string;
  originalsReceivedDate?: string | null;
  documentVerification?: 'Complete' | 'Incomplete' | null;
  verificationRemarks?: string | null;
  plannedCheckDate?: string | null;
  financeRemarks?: string | null;
  lateDocuments?: string[];
};

type FinanceActor = {
  email: string;
  userId: string;
  roles: string[];
};

const stageActions = new Set([
  'member_approve',
  'member_reject',
  'member_return_requestor',
  'request_documents',
  'hard_copy_approve',
  'send_check_approval',
  'check_releasing',
  'check_released',
  'liquidation_approve',
  'liquidation_return',
]);

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown) => String(value ?? '').trim();

const uniqueEmails = (emails: (string | null | undefined)[]) => [
  ...new Set(emails.map((email) => email?.trim().toLowerCase()).filter(Boolean) as string[]),
];

export function isFinanceStageAction(action: string) {
  return stageActions.has(action);
}

async function departmentHeadEmails(db: DatabaseClient, request: RequestRow) {
  const normalizedDepartment = asText(request.normalized_department);
  if (isLogisticsDepartment(normalizedDepartment)) {
    const profile = await resolveReviewProfile(db, normalizedDepartment, Number(request.amount));
    return profile ? uniqueEmails([profile.email]) : [];
  }
  const assignments = normalizedDepartment
    ? await db
        .from('department_approving_heads')
        .select('user_id')
        .eq('normalized_department', normalizedDepartment)
    : { data: [], error: null };
  if (assignments.error) throw assignments.error;
  const userIds = [...new Set((assignments.data || []).map((row) => row.user_id))];
  const profiles = userIds.length
    ? await db.from('profiles').select('id,email,active').in('id', userIds).eq('active', true)
    : { data: [], error: null };
  if (profiles.error) throw profiles.error;
  const emails = uniqueEmails((profiles.data || []).map((profile) => profile.email));
  if (emails.length) return emails;
  return uniqueEmails([asText(request.approver_email)]);
}

async function queueNotifications(
  db: DatabaseClient,
  request: RequestRow,
  recipients: string[],
  templateKey: string,
  subject: string,
  payload: Record<string, unknown>,
  version: number,
) {
  const emails = uniqueEmails(recipients);
  if (!emails.length) return;
  const requestId = asText(request.id);
  const rows = emails.map((email) => ({
    request_id: requestId,
    template_key: templateKey,
    recipient_email: email,
    subject,
    payload,
    deduplication_key: `${requestId}:${templateKey}:${version}:${email}`,
  }));
  const result = await db
    .from('email_notifications')
    .upsert(rows, { onConflict: 'deduplication_key', ignoreDuplicates: true });
  if (result.error) throw result.error;
}

function requireRemarks(remarks: string, label: string) {
  if (!remarks.trim()) throw new HttpError(400, `${label} requires a reason or remarks.`);
}

function requireStatus(currentStatus: string, allowed: string[], label: string) {
  if (!allowed.includes(currentStatus))
    throw new HttpError(409, `${label} is not available from ${currentStatus}.`);
}

export async function performFinanceStageAction(
  db: DatabaseClient,
  input: FinanceStageInput,
  actor: FinanceActor,
) {
  if (!canPerformFinanceStageAction(input.action, actor.roles)) {
    throw new HttpError(403, 'Your account is not authorized for this Finance action.');
  }
  const current = await db.from('rfp_requests').select('*').eq('id', input.requestId).single();
  if (current.error || !current.data) throw new HttpError(404, 'Request not found.');
  const request = current.data as RequestRow;
  const currentStatus = asText(request.final_status);
  const raw = asRecord(request.raw_record);
  const workflow = asRecord(raw.finance_workflow);
  const financeOperations = asRecord(raw.finance_operations);
  const now = new Date();
  const nowIso = now.toISOString();
  const nextWorkflow: Record<string, unknown> = { ...workflow };
  const updateFields: Record<string, unknown> = {};
  const version = Number(request.version || 1);
  const nextVersion = version + 1;
  let nextStatus: string;
  let actionLabel: string;

  switch (input.action) {
    case 'member_approve': {
      requireStatus(
        currentStatus,
        ['Pending Finance Review', 'Documentation Required', 'Pending Finance Head Review'],
        'Finance member approval',
      );
      if (!asText(input.originalsReceivedDate) || input.documentVerification !== 'Complete') {
        throw new HttpError(
          400,
          'Record the original documents received date and mark document verification Complete before approving.',
        );
      }
      const schedule = manilaReceiptSchedule(now);
      const operations = {
        ...financeOperations,
        originals_received_date: input.originalsReceivedDate,
        document_verification: 'Complete',
        verification_remarks: asText(input.verificationRemarks) || null,
        updated_at: nowIso,
        updated_by: actor.email,
      };
      const receipt = asRecord(raw.finance_receipt);
      const receiptHardCopy = asRecord(receipt.hard_copy);
      const receiptProcessing = asRecord(receipt.processing);
      raw.finance_receipt = {
        ...receipt,
        hard_copy: {
          ...receiptHardCopy,
          received_date: input.originalsReceivedDate,
          status: 'Complete',
          remarks: asText(input.verificationRemarks) || null,
          verified_by: actor.email,
          verified_at: nowIso,
        },
        processing: {
          ...receiptProcessing,
          target_release_date: input.plannedCheckDate || schedule.day3,
          status: 'Processing',
        },
        late_documents: input.lateDocuments || receipt.late_documents || [],
        updated_at: nowIso,
        updated_by: actor.email,
      };
      nextStatus = 'Check Approval';
      actionLabel = 'Finance Member Approved · Documents Received · Processing Started';
      nextWorkflow.member_status = 'Approved';
      nextWorkflow.member_reviewed_at = nowIso;
      nextWorkflow.member_reviewed_by = actor.email;
      nextWorkflow.hard_copy_status = 'Approved';
      nextWorkflow.hard_copy_approved_at = nowIso;
      nextWorkflow.hard_copy_approved_by = actor.email;
      nextWorkflow.processing_started_at = nowIso;
      nextWorkflow.processing_due_at = schedule.dueAt;
      nextWorkflow.processing_day1 = schedule.day1;
      nextWorkflow.processing_day3 = schedule.day3;
      nextWorkflow.received_after_cutoff = schedule.afterCutoff;
      updateFields.finance_review = 'Approved';
      updateFields.finance_review_at = nowIso;
      updateFields.finance_reviewed_by = actor.userId;
      updateFields.finance_remarks =
        asText(input.financeRemarks) || input.remarks.trim() || request.finance_remarks || null;
      updateFields.planned_check_date = input.plannedCheckDate || schedule.day3;
      raw.finance_operations = operations;
      break;
    }

    case 'member_reject':
      requireStatus(
        currentStatus,
        ['Pending Finance Review', 'Documentation Required', 'Pending Finance Head Review'],
        'Finance member return',
      );
      requireRemarks(input.remarks, 'Returning a request to the Department Head');
      nextStatus = 'Returned to Department Approver';
      actionLabel = 'Finance Member Returned';
      nextWorkflow.member_status = 'Returned';
      nextWorkflow.member_reviewed_at = nowIso;
      nextWorkflow.member_reviewed_by = actor.email;
      updateFields.finance_review = 'Returned';
      updateFields.finance_review_at = nowIso;
      updateFields.finance_reviewed_by = actor.userId;
      updateFields.finance_remarks = input.remarks.trim();
      break;

    case 'member_return_requestor':
      requireStatus(
        currentStatus,
        ['Pending Finance Review', 'Documentation Required', 'Pending Finance Head Review'],
        'Finance return to requestor',
      );
      requireRemarks(input.remarks, 'Returning a request to the requestor');
      nextStatus = 'Returned to Requestor';
      actionLabel = 'Finance Member Returned to Requestor';
      nextWorkflow.member_status = 'Returned';
      nextWorkflow.member_reviewed_at = nowIso;
      nextWorkflow.member_reviewed_by = actor.email;
      updateFields.finance_review = 'Returned';
      updateFields.finance_review_at = nowIso;
      updateFields.finance_reviewed_by = actor.userId;
      updateFields.finance_remarks = input.remarks.trim();
      break;

    case 'request_documents':
      requireStatus(
        currentStatus,
        ['Pending Finance Review', 'Documentation Required', 'Pending Finance Head Review'],
        'Document request',
      );
      requireRemarks(input.remarks, 'Requesting documents');
      nextStatus = 'Documentation Required';
      actionLabel = 'Documentation Required';
      nextWorkflow.member_status = 'Documentation Required';
      nextWorkflow.member_reviewed_at = nowIso;
      nextWorkflow.member_reviewed_by = actor.email;
      updateFields.finance_review = 'Documentation Required';
      updateFields.finance_review_at = nowIso;
      updateFields.finance_reviewed_by = actor.userId;
      updateFields.finance_remarks = input.remarks.trim();
      break;

    case 'hard_copy_approve': {
      requireStatus(currentStatus, ['Awaiting Hard Copy Verification'], 'Hard-copy approval');
      if (
        financeOperations.document_verification !== 'Complete' ||
        !asText(financeOperations.originals_received_date)
      ) {
        throw new HttpError(
          409,
          'Record the hard-copy received date and mark document verification Complete before approval.',
        );
      }
      const schedule = manilaReceiptSchedule(now);
      nextStatus = 'Processing';
      actionLabel = 'Hard Copy Approved · Processing Started';
      nextWorkflow.hard_copy_status = 'Approved';
      nextWorkflow.hard_copy_approved_at = nowIso;
      nextWorkflow.hard_copy_approved_by = actor.email;
      nextWorkflow.processing_started_at = nowIso;
      nextWorkflow.processing_due_at = schedule.dueAt;
      nextWorkflow.processing_day1 = schedule.day1;
      nextWorkflow.processing_day3 = schedule.day3;
      nextWorkflow.received_after_cutoff = schedule.afterCutoff;
      updateFields.finance_review = 'Approved';
      updateFields.finance_review_at = nowIso;
      updateFields.planned_check_date = schedule.day3;
      break;
    }

    case 'send_check_approval':
      requireStatus(currentStatus, ['Processing', 'Check Preparation'], 'Check approval handoff');
      nextStatus = 'Check Approval';
      actionLabel = 'Sent for Check Approval';
      nextWorkflow.check_approval_sent_at = nowIso;
      nextWorkflow.check_approval_sent_by = actor.email;
      break;

    case 'check_releasing':
      requireStatus(currentStatus, ['Check Approval', 'Awaiting Signatory'], 'Check releasing');
      nextStatus = 'Check Releasing';
      actionLabel = 'Check Approved for Releasing';
      nextWorkflow.check_releasing_at = nowIso;
      nextWorkflow.check_releasing_by = actor.email;
      break;

    case 'check_released':
      requireStatus(currentStatus, ['Check Releasing'], 'Check release confirmation');
      nextStatus = 'Check Released';
      actionLabel = 'Check Released';
      nextWorkflow.check_released_at = nowIso;
      nextWorkflow.check_released_by = actor.email;
      break;

    case 'liquidation_approve':
      requireStatus(currentStatus, ['Liquidation Submitted'], 'Expense liquidation approval');
      nextStatus = 'Liquidation Complete';
      actionLabel = 'Expense Liquidation Approved';
      nextWorkflow.liquidation_status = 'Approved';
      nextWorkflow.liquidation_reviewed_at = nowIso;
      nextWorkflow.liquidation_reviewed_by = actor.email;
      break;

    case 'liquidation_return':
      requireStatus(currentStatus, ['Liquidation Submitted'], 'Expense liquidation return');
      requireRemarks(input.remarks, 'Returning expense liquidation');
      nextStatus = 'Pending Liquidation';
      actionLabel = 'Expense Liquidation Returned';
      nextWorkflow.liquidation_status = 'Returned';
      nextWorkflow.liquidation_reviewed_at = nowIso;
      nextWorkflow.liquidation_reviewed_by = actor.email;
      break;

    default:
      throw new HttpError(400, 'Unsupported Finance stage action.');
  }

  nextWorkflow.updated_at = nowIso;
  nextWorkflow.updated_by = actor.email;
  const updated = await db
    .from('rfp_requests')
    .update({
      ...updateFields,
      raw_record: { ...raw, finance_workflow: nextWorkflow },
      final_status: nextStatus,
      last_action: actionLabel,
      version: nextVersion,
    })
    .eq('id', input.requestId)
    .eq('version', version)
    .select('*')
    .single();
  if (updated.error || !updated.data) {
    throw new HttpError(
      409,
      updated.error?.message || 'This request changed. Refresh and try the action again.',
    );
  }

  const log = await db.from('approval_logs').insert({
    request_id: input.requestId,
    rfp_number: asText(request.rfp_number),
    action: actionLabel,
    actor_email: actor.email.toLowerCase(),
    actor_user_id: actor.userId,
    remarks: input.remarks.trim() || null,
    previous_status: currentStatus,
    new_status: nextStatus,
  });
  if (log.error) throw log.error;

  const rfpNumber = asText(request.rfp_number);
  if (input.action === 'member_approve') {
    const recipients = [
      asText(request.requestor_email),
      ...(await departmentHeadEmails(db, request)),
    ];
    await queueNotifications(
      db,
      request,
      recipients,
      'processing_started',
      `${rfpNumber} is processing and ready for check approval`,
      {
        processingDueAt: asText(nextWorkflow.processing_due_at),
        plannedCheckDate: asText(nextWorkflow.processing_day3),
        remarks: input.remarks.trim() || null,
      },
      nextVersion,
    );
  } else if (input.action === 'member_reject') {
    const heads = await departmentHeadEmails(db, request);
    await queueNotifications(
      db,
      request,
      heads,
      'finance_returned',
      `${rfpNumber} returned to Department Head`,
      { remarks: input.remarks.trim() },
      nextVersion,
    );
  } else if (input.action === 'member_return_requestor') {
    await issueFinanceRequestorResubmissionAccess(db, input.requestId, input.remarks.trim());
  } else if (input.action === 'request_documents') {
    const recipients = [
      ...(await departmentHeadEmails(db, request)),
      asText(request.requestor_email),
    ];
    await queueNotifications(
      db,
      request,
      recipients,
      'documentation_required',
      `${rfpNumber} needs supporting documents`,
      { remarks: input.remarks.trim() },
      nextVersion,
    );
  } else if (input.action === 'check_released') {
    await queueNotifications(
      db,
      request,
      [asText(request.requestor_email)],
      'check_released',
      `${rfpNumber} check released`,
      { remarks: input.remarks.trim() || null },
      nextVersion,
    );
  } else if (input.action === 'liquidation_approve' || input.action === 'liquidation_return') {
    await queueNotifications(
      db,
      request,
      [asText(request.requestor_email)],
      input.action === 'liquidation_approve' ? 'liquidation_approved' : 'liquidation_returned',
      `${rfpNumber} expense liquidation ${input.action === 'liquidation_approve' ? 'approved' : 'returned'}`,
      { remarks: input.remarks.trim() || null },
      nextVersion,
    );
  } else if (input.action === 'hard_copy_approve') {
    const dueAt = asText(nextWorkflow.processing_due_at);
    const recipients = [
      asText(request.requestor_email),
      ...(await departmentHeadEmails(db, request)),
    ];
    await queueNotifications(
      db,
      request,
      recipients,
      'processing_started',
      `${rfpNumber} is processing`,
      {
        processingDueAt: dueAt,
        plannedCheckDate: dueAt ? dueAt.slice(0, 10) : null,
        remarks: input.remarks.trim() || null,
      },
      nextVersion,
    );
  }

  return updated.data;
}
