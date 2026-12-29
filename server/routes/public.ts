import { trackingEvents } from '../../shared/domain/payment-progress.js';
import { z } from 'zod';
import { validCaReference, cashAdvanceType } from '../../shared/utils/ca-reference.js';
import { manilaDateKey } from '../../shared/utils/philippine-holidays.js';
import { noticeDays } from '../../shared/domain/holiday-notices.js';
import { addManilaCalendarDays } from '../../shared/utils/processing-sla.js';
import { departmentMatchesCompany } from '../../shared/domain/departments.js';
import { flushEmailQueueForRequest } from '../email/service.js';
import { randomToken, seal, sha256 } from '../lib/crypto.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import { normalizeDepartment } from '../lib/staff-access.js';
import {
  completeAttachmentSchema,
  decisionSchema,
  finalizeSchema,
  liquidationSubmissionSchema,
  resubmissionAttachmentCompleteSchema,
  resubmissionAttachmentRemoveSchema,
  resubmissionAttachmentStartSchema,
  resubmissionLookupSchema,
  resubmissionSaveSchema,
  startSchema,
} from '../lib/validation.js';
import { enforceSubmissionLimit } from '../lib/rate-limit.js';
import { resolveReviewProfile } from '../services/department-review-routing.js';
import { getPublicApprovers } from '../services/approving-heads.js';
import { rfpRequestTypes } from '../../shared/constants/request-types.js';
import {
  assertCurrentDepartmentReviewToken,
  cancelPendingDepartmentReview,
  queueSubmissionReceipt,
} from '../services/workflow-notifications.js';
import type { RouteHandler } from './context.js';
import { normalizeFinanceReceipt } from '../../shared/contracts/digital-rfp.js';

async function requireAdvance(
  db: Parameters<RouteHandler>[0]['db'],
  company: string,
  reference?: string,
) {
  if (!reference || !validCaReference(reference))
    throw new HttpError(400, 'Enter the original cash advance number.');
  const match = await db
    .from('rfp_requests')
    .select('id')
    .eq('company', company)
    .eq('rfp_type', cashAdvanceType)
    .eq('rfp_number', reference)
    .not('submitted_at', 'is', null)
    .neq('final_status', 'Department Rejected')
    .maybeSingle();
  if (match.error) throw new HttpError(503, 'The reference could not be checked. Try again.');
  if (!match.data)
    throw new HttpError(400, 'No matching cash advance for this company. Check the CA reference.');
}
export const handlePublicRoutes: RouteHandler = async ({ event, route, db, config }) => {
  if (route === 'ca/verify') {
    ensureMethod(event, 'POST');
    const body = z
      .object({ company: z.string().max(160), reference: z.string().trim().toUpperCase().max(40) })
      .parse(readJson(event));
    await requireAdvance(db, body.company, body.reference);
    return json(200, { ok: true });
  }
  if (route === 'resubmission/lookup') {
    ensureMethod(event, 'POST');
    const input = resubmissionLookupSchema.parse(readJson(event));
    const token = await db
      .from('requestor_resubmission_tokens')
      .select('id,request_id,expires_at,used_at,revoked_at')
      .eq('token_hash', sha256(input.accessToken))
      .maybeSingle();
    if (
      token.error ||
      !token.data ||
      token.data.used_at ||
      token.data.revoked_at ||
      new Date(token.data.expires_at) < new Date()
    ) {
      throw new HttpError(410, 'This resubmission link is invalid, expired, or already used.');
    }
    const request = await db
      .from('rfp_requests')
      .select(
        'id,rfp_number,requestor_name,requestor_email,company,department,project_class,rfp_type,supplier_payee,purpose_description,amount,required_payment_date,final_status,version,raw_record',
      )
      .eq('id', token.data.request_id)
      .eq('rfp_number', input.rfpNumber)
      .single();
    if (request.error || !request.data)
      throw new HttpError(404, 'The reference number does not match this resubmission invitation.');
    if (request.data.final_status !== 'Returned to Requestor') {
      throw new HttpError(409, 'This request is no longer awaiting requestor corrections.');
    }
    const raw =
      request.data.raw_record &&
      typeof request.data.raw_record === 'object' &&
      !Array.isArray(request.data.raw_record)
        ? (request.data.raw_record as Record<string, unknown>)
        : {};
    const [attachments, returnLog] = await Promise.all([
      db
        .from('request_attachments')
        .select('id,original_filename,mime_type,status')
        .eq('request_id', request.data.id)
        .neq('status', 'deleted'),
      db
        .from('approval_logs')
        .select('action,remarks,occurred_at')
        .eq('request_id', request.data.id)
        .eq('new_status', 'Returned to Requestor')
        .neq('previous_status', 'Returned to Requestor')
        .order('occurred_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);
    if (attachments.error || returnLog.error) throw attachments.error || returnLog.error;
    return json(200, {
      ok: true,
      request: {
        ...request.data,
        ca_reference: raw.ca_reference,
        request_type: typeof raw.request_type === 'string' ? raw.request_type : 'Regular',
        raw_record: undefined,
      },
      attachments: attachments.data || [],
      returnDetails: returnLog.data || null,
      correctionHistory: raw.requestor_correction_history || [],
      liquidationExpenses: Array.isArray(raw.liquidation_expenses) ? raw.liquidation_expenses : [],
      rfLiquidation: raw.rf_liquidation || null,
    });
  }

  if (route === 'resubmission/attachments/start') {
    ensureMethod(event, 'POST');
    const input = resubmissionAttachmentStartSchema.parse(readJson(event));
    const token = await db
      .from('requestor_resubmission_tokens')
      .select('request_id,expires_at,used_at,revoked_at')
      .eq('token_hash', sha256(input.accessToken))
      .maybeSingle();
    if (
      token.error ||
      !token.data ||
      token.data.used_at ||
      token.data.revoked_at ||
      new Date(token.data.expires_at) < new Date()
    ) {
      throw new HttpError(410, 'This resubmission link is invalid, expired, or already used.');
    }
    const request = await db
      .from('rfp_requests')
      .select('id,rfp_number,final_status')
      .eq('id', token.data.request_id)
      .eq('rfp_number', input.rfpNumber)
      .single();
    if (!request.data) throw new HttpError(404, 'Request not found for this resubmission link.');
    if (request.data.final_status !== 'Returned to Requestor') {
      throw new HttpError(409, 'This request is no longer awaiting requestor corrections.');
    }
    if (
      input.attachments.length > config.MAX_UPLOAD_FILES ||
      input.attachments.some((file) => file.size > config.MAX_UPLOAD_SIZE_MB * 1024 * 1024)
    ) {
      throw new HttpError(400, 'Attachment limit exceeded.');
    }

    const existingAttachments = await db
      .from('request_attachments')
      .select('id', { count: 'exact', head: true })
      .eq('request_id', request.data.id)
      .neq('status', 'deleted');
    if (existingAttachments.error) throw existingAttachments.error;
    if ((existingAttachments.count || 0) + input.attachments.length > config.MAX_UPLOAD_FILES) {
      throw new HttpError(
        400,
        `A maximum of ${config.MAX_UPLOAD_FILES} supporting files is allowed. Remove a file before adding another.`,
      );
    }

    const uploads = [];
    for (const [index, file] of input.attachments.entries()) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140);
      const storagePath = `${request.data.id}/${randomToken()}-${safeName}`;
      const inserted = await db
        .from('request_attachments')
        .insert({
          request_id: request.data.id,
          original_filename: file.name,
          storage_bucket: 'rfp-attachments',
          storage_path: storagePath,
          mime_type: file.type,
          size_bytes: file.size,
          status: 'awaiting_upload',
        })
        .select('id')
        .single();
      if (inserted.error || !inserted.data)
        throw inserted.error || new Error('Could not create attachment record.');
      const signed = await db.storage.from('rfp-attachments').createSignedUploadUrl(storagePath);
      if (signed.error) throw signed.error;
      uploads.push({
        id: inserted.data.id,
        index,
        name: file.name,
        path: storagePath,
        token: signed.data.token,
      });
    }
    return json(200, { ok: true, uploads });
  }

  if (route === 'resubmission/attachments/complete') {
    ensureMethod(event, 'POST');
    const input = resubmissionAttachmentCompleteSchema.parse(readJson(event));
    const token = await db
      .from('requestor_resubmission_tokens')
      .select('request_id,expires_at,used_at,revoked_at')
      .eq('token_hash', sha256(input.accessToken))
      .maybeSingle();
    if (
      token.error ||
      !token.data ||
      token.data.used_at ||
      token.data.revoked_at ||
      new Date(token.data.expires_at) < new Date()
    ) {
      throw new HttpError(410, 'This resubmission link is invalid, expired, or already used.');
    }
    const request = await db
      .from('rfp_requests')
      .select('id,final_status')
      .eq('id', token.data.request_id)
      .eq('rfp_number', input.rfpNumber)
      .single();
    if (!request.data || request.data.final_status !== 'Returned to Requestor') {
      throw new HttpError(409, 'This request is no longer awaiting requestor corrections.');
    }
    const item = await db
      .from('request_attachments')
      .select('id,storage_path,status')
      .eq('id', input.attachmentId)
      .eq('request_id', request.data.id)
      .single();
    if (!item.data?.storage_path || item.data.status !== 'awaiting_upload') {
      throw new HttpError(404, 'Attachment upload record not found.');
    }
    const folder = request.data.id;
    const filename = item.data.storage_path.slice(folder.length + 1);
    const listed = await db.storage
      .from('rfp-attachments')
      .list(folder, { search: filename, limit: 10 });
    if (!listed.data?.some((file) => file.name === filename && Number(file.metadata?.size) > 0)) {
      throw new HttpError(409, 'The upload was not found in private storage.');
    }
    const updated = await db
      .from('request_attachments')
      .update({ status: 'available', uploaded_at: new Date().toISOString() })
      .eq('id', item.data.id);
    if (updated.error) throw updated.error;
    return json(200, { ok: true });
  }

  if (route === 'resubmission/attachments/remove') {
    ensureMethod(event, 'POST');
    const input = resubmissionAttachmentRemoveSchema.parse(readJson(event));
    const token = await db
      .from('requestor_resubmission_tokens')
      .select('request_id,expires_at,used_at,revoked_at')
      .eq('token_hash', sha256(input.accessToken))
      .maybeSingle();
    if (
      token.error ||
      !token.data ||
      token.data.used_at ||
      token.data.revoked_at ||
      new Date(token.data.expires_at) < new Date()
    ) {
      throw new HttpError(410, 'This resubmission link is invalid, expired, or already used.');
    }
    const request = await db
      .from('rfp_requests')
      .select('id,rfp_number,requestor_email,final_status')
      .eq('id', token.data.request_id)
      .eq('rfp_number', input.rfpNumber)
      .single();
    if (request.error || !request.data)
      throw new HttpError(404, 'Request not found for this resubmission link.');
    if (request.data.final_status !== 'Returned to Requestor') {
      throw new HttpError(409, 'This request is no longer awaiting requestor corrections.');
    }
    const item = await db
      .from('request_attachments')
      .select('id,original_filename,status')
      .eq('id', input.attachmentId)
      .eq('request_id', request.data.id)
      .neq('status', 'deleted')
      .single();
    if (item.error || !item.data) throw new HttpError(404, 'Supporting document not found.');
    const removed = await db
      .from('request_attachments')
      .update({ status: 'deleted' })
      .eq('id', item.data.id)
      .eq('request_id', request.data.id)
      .neq('status', 'deleted')
      .select('id')
      .maybeSingle();
    if (removed.error || !removed.data) {
      throw new HttpError(409, 'This supporting document changed. Reload and try again.');
    }
    const audit = await db.from('approval_logs').insert({
      request_id: request.data.id,
      rfp_number: request.data.rfp_number,
      action: 'Requestor Removed Supporting Document',
      actor_email: request.data.requestor_email,
      remarks: `Removed ${item.data.original_filename}`,
      previous_status: 'Returned to Requestor',
      new_status: 'Returned to Requestor',
    });
    if (audit.error) throw audit.error;
    return json(200, { ok: true, attachmentId: item.data.id });
  }

  if (route === 'resubmission/save') {
    ensureMethod(event, 'POST');
    const input = resubmissionSaveSchema.parse(readJson(event));
    const token = await db
      .from('requestor_resubmission_tokens')
      .select('id,request_id,expires_at,used_at,revoked_at')
      .eq('token_hash', sha256(input.accessToken))
      .maybeSingle();
    if (
      token.error ||
      !token.data ||
      token.data.used_at ||
      token.data.revoked_at ||
      new Date(token.data.expires_at) < new Date()
    ) {
      throw new HttpError(410, 'This resubmission link is invalid, expired, or already used.');
    }
    const current = await db
      .from('rfp_requests')
      .select(
        'id,rfp_number,requestor_email,public_tracking_hash,final_status,version,raw_record,rfp_type,normalized_department,approver_email',
      )
      .eq('id', token.data.request_id)
      .eq('rfp_number', input.rfpNumber)
      .single();
    if (current.error || !current.data)
      throw new HttpError(404, 'Request not found for this resubmission link.');
    if (current.data.final_status !== 'Returned to Requestor') {
      throw new HttpError(409, 'This request is no longer awaiting requestor corrections.');
    }
    if (
      input.corrections.requestorEmail.toLowerCase() !== current.data.requestor_email.toLowerCase()
    ) {
      throw new HttpError(
        400,
        'The original requestor email cannot be changed through resubmission.',
      );
    }
    const raw =
      current.data.raw_record &&
      typeof current.data.raw_record === 'object' &&
      !Array.isArray(current.data.raw_record)
        ? (current.data.raw_record as Record<string, unknown>)
        : {};
    const documents = await db
      .from('request_attachments')
      .select('status,storage_path')
      .eq('request_id', current.data.id);
    if (documents.error) throw documents.error;
    if (!documents.data.some((file) => file.status === 'available' && file.storage_path))
      throw new HttpError(409, 'Attach at least one external document before resubmitting.');
    if (documents.data.some((file) => file.status === 'awaiting_upload')) {
      throw new HttpError(
        409,
        'Finish uploading or remove the pending supporting file before resubmitting.',
      );
    }
    const c = input.corrections;
    if (current.data.rfp_type === 'CA Liquidation')
      await requireAdvance(db, c.company, c.caReference);
    if (!departmentMatchesCompany(current.data.normalized_department, c.company)) {
      throw new HttpError(400, 'This department is assigned to a different company.');
    }
    if (current.data.rfp_type === 'CA Liquidation' && !c.liquidationExpenses?.length) {
      throw new HttpError(
        400,
        'Add at least one complete CA liquidation expense before resubmitting.',
      );
    }
    if (current.data.rfp_type === 'RF Liquidation' && !c.rfLiquidation) {
      throw new HttpError(400, 'Complete the RF liquidation details before resubmitting.');
    }
    if (c.rfLiquidation) {
      const maxExpenseRows = /greenmetal|gemcor/i.test(c.company) ? 35 : 49;
      if (c.rfLiquidation.expenses.length > maxExpenseRows) {
        throw new HttpError(
          400,
          `This company’s RF form allows at most ${maxExpenseRows} expense rows.`,
        );
      }
      const expenseTotal = c.rfLiquidation.expenses.reduce(
        (sum, row) => sum + Math.round(row.amount * 100),
        0,
      );
      if (Math.round(c.amount * 100) !== expenseTotal) {
        throw new HttpError(400, 'The RF amount must match the total of its itemized expenses.');
      }
    }
    // A returned request may still name a former head. The resubmit procedure
    // uses this address for the token but sends mail to the current assignment.
    const reviewer = await resolveReviewProfile(db, current.data.normalized_department, c.amount);
    if (!reviewer)
      throw new HttpError(
        409,
        'No eligible Department Head was found for this correction. Contact the RFP administrator.',
      );
    const nextRaw = {
      ...raw,
      ca_reference: current.data.rfp_type === 'CA Liquidation' ? c.caReference : raw.ca_reference,
      request_type: c.requestType,
      liquidation_expenses: c.liquidationExpenses ?? raw.liquidation_expenses ?? [],
      rf_liquidation: c.rfLiquidation ?? raw.rf_liquidation ?? null,
      requestor_correction_history: [
        ...(Array.isArray(raw.requestor_correction_history)
          ? raw.requestor_correction_history
          : []),
        {
          note: input.correctionNote,
          submittedAt: new Date().toISOString(),
          version: Number(current.data.version || 1) + 1,
        },
      ],
    };
    const updated = await db
      .from('rfp_requests')
      .update({
        ...(reviewer.email.toLowerCase() !== current.data.approver_email?.toLowerCase()
          ? {
              approver_email: reviewer.email.toLowerCase(),
              approving_head: reviewer.full_name || reviewer.email,
            }
          : {}),
        requestor_name: c.requestorName,
        company: c.company,
        project_class: c.projectClass,
        supplier_payee: c.supplierPayee,
        purpose_description: c.purposeDescription,
        amount: c.amount,
        required_payment_date: c.requiredPaymentDate,
        raw_record: nextRaw,
        version: Number(current.data.version || 1) + 1,
      })
      .eq('id', current.data.id)
      .eq('version', current.data.version)
      .eq('normalized_department', current.data.normalized_department)
      .eq('final_status', 'Returned to Requestor')
      .select('id')
      .maybeSingle();
    if (updated.error || !updated.data)
      throw new HttpError(409, 'The request changed while you were editing. Reload and try again.');
    const responseUpdate = await db
      .from('form_responses')
      .update({
        requestor_name: c.requestorName,
        company: c.company,
        project_class: c.projectClass,
        supplier_payee: c.supplierPayee,
        purpose_description: c.purposeDescription,
        amount: c.amount,
        required_payment_date: c.requiredPaymentDate,
        raw_record: nextRaw,
      })
      .eq('matched_request_id', current.data.id);
    if (responseUpdate.error) throw responseUpdate.error;
    const reviewToken = randomToken();
    const expiresAt = new Date(Date.now() + config.REVIEW_TOKEN_HOURS * 60 * 60_000).toISOString();
    const result = await db.rpc('resubmit_returned_request', {
      p_request_id: current.data.id,
      p_tracking_hash: current.data.public_tracking_hash,
      p_review_token_hash: sha256(reviewToken),
      p_review_token_ciphertext: seal(reviewToken),
      p_review_expires_at: expiresAt,
      p_correction_note: input.correctionNote,
    });
    if (result.error) throw new HttpError(409, result.error.message);
    const consumed = await db
      .from('requestor_resubmission_tokens')
      .update({ used_at: new Date().toISOString() })
      .eq('id', token.data.id)
      .is('used_at', null)
      .is('revoked_at', null);
    if (consumed.error) throw consumed.error;
    const delivery = await flushEmailQueueForRequest(current.data.id);
    return json(200, { ok: true, request: result.data, delivery });
  }

  if (route === 'holiday-notices') {
    ensureMethod(event, 'GET');
    const today = manilaDateKey(Date.now());
    const end = addManilaCalendarDays(today, noticeDays);
    // Fixed four-day window only. No staff identifiers or administrative metadata.
    const { data, error } = await db
      .from('rfp_custom_holidays')
      .select('day,name')
      .gte('day', today)
      .lte('day', end)
      .order('day');
    if (error) throw error;
    return json(200, { ok: true, holidays: data || [] });
  }

  if (route === 'public-config') {
    ensureMethod(event, 'GET');
    const { data } = await db
      .from('system_settings')
      .select('value')
      .eq('key', 'submission_options')
      .single();
    const approvers = await getPublicApprovers(db);
    const configuredOptions = (data?.value || {}) as { departments?: string[] };
    return json(200, {
      ok: true,
      options: { ...configuredOptions, requestTypes: [...rfpRequestTypes] },
      approvers,
      limits: { maxFiles: config.MAX_UPLOAD_FILES, maxSizeMb: config.MAX_UPLOAD_SIZE_MB },
    });
  }

  if (route === 'submissions/start') {
    ensureMethod(event, 'POST');
    await enforceSubmissionLimit(event);
    const input = startSchema.parse(readJson(event));
    if (input.request.rfpType === 'CA Liquidation')
      await requireAdvance(db, input.request.company, input.request.caReference);
    const isRfLiquidation = input.request.rfpType === 'RF Liquidation';
    const rfExpenses =
      isRfLiquidation && input.request.rfLiquidation
        ? input.request.rfLiquidation.expenses.map((row) => ({
            date: row.date,
            description: row.itemDescription,
            amount: row.amount,
          }))
        : null;
    if (
      /^(CA|RF) Liquidation$/i.test(input.request.rfpType) &&
      !(rfExpenses ?? input.request.liquidationExpenses).length
    ) {
      throw new HttpError(
        400,
        'List the expense date, description, and amount for at least one liquidation item.',
      );
    }
    if (
      input.attachments.length > config.MAX_UPLOAD_FILES ||
      input.attachments.some((file) => file.size > config.MAX_UPLOAD_SIZE_MB * 1024 * 1024)
    ) {
      throw new HttpError(400, 'Attachment limit exceeded.');
    }

    const optionRow = await db
      .from('system_settings')
      .select('value')
      .eq('key', 'submission_options')
      .single();
    if (optionRow.error) throw optionRow.error;
    const options = optionRow.data.value as { departments?: string[] };
    const configuredDepartment = options.departments?.find(
      (department) =>
        normalizeDepartment(department) === normalizeDepartment(input.request.department),
    );
    const requestTypeAllowed = rfpRequestTypes.some(
      (requestType) =>
        normalizeDepartment(requestType) === normalizeDepartment(input.request.rfpType),
    );
    if (
      !configuredDepartment ||
      !departmentMatchesCompany(configuredDepartment, input.request.company) ||
      !requestTypeAllowed
    ) {
      throw new HttpError(400, 'Department or Type is not an allowed option.');
    }

    input.request.department = configuredDepartment;
    const trackingToken = randomToken();
    const started = await db.rpc('start_rfp_submission', {
      p_request: input.request,
      p_idempotency_key: input.idempotencyKey,
      p_tracking_hash: sha256(trackingToken),
      p_attachments: input.attachments,
    });
    if (started.error) throw new HttpError(400, started.error.message);
    const existingRequest = await db
      .from('rfp_requests')
      .select('raw_record,normalized_department,company')
      .eq('id', started.data.requestId)
      .single();
    if (existingRequest.error) throw existingRequest.error;
    if (
      existingRequest.data.normalized_department !== normalizeDepartment(configuredDepartment) ||
      (started.data.duplicate &&
        existingRequest.data.company &&
        existingRequest.data.company !== input.request.company)
    )
      throw new HttpError(409, 'The department or company changed. Start a new request.');
    const existingRaw =
      existingRequest.data.raw_record &&
      typeof existingRequest.data.raw_record === 'object' &&
      !Array.isArray(existingRequest.data.raw_record)
        ? (existingRequest.data.raw_record as Record<string, unknown>)
        : {};
    const companyUpdate = await db
      .from('rfp_requests')
      .update({
        company: input.request.company,
        raw_record: {
          ...existingRaw,
          ca_reference:
            input.request.rfpType === 'CA Liquidation' ? input.request.caReference : undefined,
          request_type: input.request.requestType,
          submission_checklist: input.request.attachmentChecklist || [],
          liquidation_expenses: rfExpenses ?? input.request.liquidationExpenses ?? [],
          rf_liquidation: isRfLiquidation ? input.request.rfLiquidation : undefined,
        },
      })
      .eq('id', started.data.requestId);
    if (companyUpdate.error) throw companyUpdate.error;
    const items = await db
      .from('request_attachments')
      .select('id,original_filename,storage_path')
      .eq('request_id', started.data.requestId)
      .order('created_at');
    if (items.error) throw items.error;

    const uploads = [];
    for (const item of items.data || []) {
      const signed = await db.storage
        .from('rfp-attachments')
        .createSignedUploadUrl(item.storage_path);
      if (signed.error) throw signed.error;
      uploads.push({
        id: item.id,
        name: item.original_filename,
        path: item.storage_path,
        token: signed.data.token,
      });
    }
    return json(200, { ok: true, ...started.data, trackingToken, uploads });
  }

  if (route === 'submissions/attachment-complete') {
    ensureMethod(event, 'POST');
    const input = completeAttachmentSchema.parse(readJson(event));
    const request = await db
      .from('rfp_requests')
      .select('id')
      .eq('id', input.requestId)
      .eq('public_tracking_hash', sha256(input.trackingToken))
      .single();
    if (!request.data) throw new HttpError(403, 'Invalid submission credential.');
    const item = await db
      .from('request_attachments')
      .select('*')
      .eq('id', input.attachmentId)
      .eq('request_id', input.requestId)
      .single();
    if (!item.data?.storage_path) throw new HttpError(404, 'Attachment record not found.');

    const folder = input.requestId;
    const filename = item.data.storage_path.slice(folder.length + 1);
    const listed = await db.storage
      .from('rfp-attachments')
      .list(folder, { search: filename, limit: 10 });
    if (!listed.data?.some((file) => file.name === filename && Number(file.metadata?.size) > 0)) {
      throw new HttpError(409, 'The upload was not found in private storage.');
    }
    const updated = await db
      .from('request_attachments')
      .update({ status: 'available', uploaded_at: new Date().toISOString() })
      .eq('id', item.data.id);
    if (updated.error) throw updated.error;
    return json(200, { ok: true });
  }

  if (route === 'submissions/finalize') {
    ensureMethod(event, 'POST');
    const input = finalizeSchema.parse(readJson(event));
    const request = await db
      .from('rfp_requests')
      .select('id')
      .eq('id', input.requestId)
      .eq('public_tracking_hash', sha256(input.trackingToken))
      .single();
    if (!request.data) throw new HttpError(403, 'Invalid submission credential.');
    const reviewToken = randomToken();
    const expiresAt = new Date(Date.now() + config.REVIEW_TOKEN_HOURS * 60 * 60_000).toISOString();
    const finalized = await db.rpc('finalize_rfp_submission', {
      p_request_id: input.requestId,
      p_review_token_hash: sha256(reviewToken),
      p_review_token_ciphertext: seal(reviewToken),
      p_review_expires_at: expiresAt,
    });
    if (finalized.error) throw new HttpError(409, finalized.error.message);
    await queueSubmissionReceipt(
      db,
      input.requestId,
      finalized.data.rfpNumber,
      input.trackingToken,
    );
    const delivery = await flushEmailQueueForRequest(input.requestId);
    return json(200, { ok: true, ...finalized.data, delivery });
  }

  if (route === 'submissions/liquidate') {
    ensureMethod(event, 'POST');
    const input = liquidationSubmissionSchema.parse(readJson(event));
    const current = await db
      .from('rfp_requests')
      .select('id,rfp_number,requestor_email,final_status,rfp_type,raw_record,version')
      .eq('id', input.requestId)
      .eq('public_tracking_hash', sha256(input.trackingToken))
      .single();
    if (current.error || !current.data)
      throw new HttpError(403, 'Invalid requestor tracking credential.');
    if (current.data.final_status !== 'Pending Liquidation')
      throw new HttpError(409, 'This request is not yet awaiting expense liquidation.');
    if (!/cash advance|revolving fund|^(CA|RF)/i.test(current.data.rfp_type))
      throw new HttpError(409, 'Only CA and RF requests can submit this liquidation.');
    const raw =
      current.data.raw_record &&
      typeof current.data.raw_record === 'object' &&
      !Array.isArray(current.data.raw_record)
        ? (current.data.raw_record as Record<string, unknown>)
        : {};
    const updated = await db
      .from('rfp_requests')
      .update({
        raw_record: {
          ...raw,
          liquidation_expenses: input.expenses,
          liquidation_submitted_at: new Date().toISOString(),
        },
        final_status: 'Liquidation Submitted',
        last_action: 'Expense Liquidation Submitted',
        version: current.data.version + 1,
      })
      .eq('id', input.requestId)
      .eq('version', current.data.version)
      .eq('final_status', 'Pending Liquidation')
      .select('id')
      .maybeSingle();
    if (updated.error || !updated.data)
      throw new HttpError(409, 'Unable to save liquidation; refresh and retry.');
    const total = input.expenses.reduce((sum, entry) => sum + entry.amount, 0);
    const log = await db.from('approval_logs').insert({
      request_id: input.requestId,
      rfp_number: current.data.rfp_number,
      action: 'Expense Liquidation Submitted',
      actor_email: current.data.requestor_email,
      remarks: `${input.expenses.length} expense line(s) · PHP ${total.toFixed(2)}`,
      previous_status: 'Pending Liquidation',
      new_status: 'Liquidation Submitted',
    });
    if (log.error) throw log.error;
    const roles = await db.from('user_roles').select('user_id').eq('role', 'finance_reviewer');
    if (roles.error) throw roles.error;
    const memberIds = [...new Set((roles.data || []).map((row) => row.user_id))];
    if (memberIds.length) {
      const profiles = await db
        .from('profiles')
        .select('email')
        .in('id', memberIds)
        .eq('active', true);
      if (profiles.error) throw profiles.error;
      const queued = await db.from('email_notifications').upsert(
        (profiles.data || [])
          .filter((p) => !!p.email)
          .map((p) => ({
            request_id: input.requestId,
            template_key: 'liquidation_submitted',
            recipient_email: p.email.toLowerCase(),
            subject: `Liquidation review: ${current.data.rfp_number}`,
            payload: { expenseCount: input.expenses.length, expenseTotal: total },
            deduplication_key: `${input.requestId}:liquidation_submitted:${current.data.version + 1}:${p.email.toLowerCase()}`,
          })),
        { onConflict: 'deduplication_key', ignoreDuplicates: true },
      );
      if (queued.error) throw queued.error;
    }
    await flushEmailQueueForRequest(input.requestId);
    return json(200, {
      ok: true,
      rfpNumber: current.data.rfp_number,
      status: 'Liquidation Submitted',
    });
  }

  if (route.startsWith('track/')) {
    ensureMethod(event, 'GET');
    const token = decodeURIComponent(route.slice(6));
    if (token.length < 20) throw new HttpError(403, 'Invalid tracking credential.');
    const request = await db
      .from('rfp_requests')
      .select(
        'id,rfp_number,submitted_at,requestor_name,company,department,project_class,rfp_type,supplier_payee,purpose_description,amount,required_payment_date,approving_head,department_approval,department_approval_at,finance_review,finance_review_at,final_status,last_action,planned_check_date,raw_record',
      )
      .eq('public_tracking_hash', sha256(token))
      .single();
    if (request.error || !request.data) throw new HttpError(404, 'Request not found.');
    const rawRecord =
      request.data.raw_record &&
      typeof request.data.raw_record === 'object' &&
      !Array.isArray(request.data.raw_record)
        ? (request.data.raw_record as Record<string, unknown>)
        : {};
    const workflow =
      rawRecord.finance_workflow &&
      typeof rawRecord.finance_workflow === 'object' &&
      !Array.isArray(rawRecord.finance_workflow)
        ? (rawRecord.finance_workflow as Record<string, unknown>)
        : {};
    const financeOperations =
      rawRecord.finance_operations &&
      typeof rawRecord.finance_operations === 'object' &&
      !Array.isArray(rawRecord.finance_operations)
        ? (rawRecord.finance_operations as Record<string, unknown>)
        : {};
    const submissionChecklist = Array.isArray(rawRecord.submission_checklist)
      ? rawRecord.submission_checklist.filter((item): item is string => typeof item === 'string')
      : [];
    const financeReceipt = normalizeFinanceReceipt(rawRecord, {
      finalStatus: request.data.final_status,
      plannedCheckDate: request.data.planned_check_date,
    });
    const [logs, attachments] = await Promise.all([
      db
        .from('approval_logs')
        .select('occurred_at,action,remarks,new_status')
        .eq('request_id', request.data.id)
        // Receipt edits retain the previous workflow state. Keep them in the staff audit trail only.
        .neq('action', 'Digital RFP Receipt Updated')
        .order('occurred_at'),
      db
        .from('request_attachments')
        .select('id,original_filename,mime_type,status')
        .eq('request_id', request.data.id),
    ]);
    if (logs.error || attachments.error) throw logs.error || attachments.error;
    return json(200, {
      ok: true,
      request: {
        ...request.data,
        request_type: typeof rawRecord.request_type === 'string' ? rawRecord.request_type : null,
        raw_record: undefined,
      },
      liquidationExpenses: Array.isArray(rawRecord.liquidation_expenses)
        ? rawRecord.liquidation_expenses
        : [],
      rfLiquidation: rawRecord.rf_liquidation || null,
      paymentEvents: trackingEvents(rawRecord.payment_events),
      workflow: { ...workflow, review_delay_explanation: undefined },
      financeOperations,
      financeReceipt,
      submissionChecklist,
      logs: (logs.data || []).map((log) =>
        ['Check Approval', 'Check Released', 'Paid'].includes(log.new_status)
          ? { ...log, remarks: null }
          : log,
      ),
      attachments: attachments.data || [],
    });
  }

  if (!route.startsWith('review/')) return undefined;

  const token = decodeURIComponent(route.slice(7));
  if (event.httpMethod === 'GET') {
    const record = await assertCurrentDepartmentReviewToken(db, sha256(token));
    const request = await db
      .from('rfp_requests')
      .select(
        'id,rfp_number,requestor_name,requestor_email,company,department,project_class,rfp_type,supplier_payee,purpose_description,amount,required_payment_date,final_status,raw_record',
      )
      .eq('id', record.request_id)
      .single();
    if (request.error) throw request.error;
    const reviewRaw =
      request.data.raw_record &&
      typeof request.data.raw_record === 'object' &&
      !Array.isArray(request.data.raw_record)
        ? (request.data.raw_record as Record<string, unknown>)
        : {};
    const attachments = await db
      .from('request_attachments')
      .select('id,original_filename,mime_type,storage_path')
      .eq('request_id', record.request_id)
      .eq('status', 'available');
    if (attachments.error) throw attachments.error;
    const previews = await Promise.all(
      (attachments.data || []).map(async (item) => {
        if (!item.storage_path) {
          return {
            id: item.id,
            original_filename: item.original_filename,
            mime_type: item.mime_type,
            url: null,
            download_url: null,
          };
        }
        const [preview, download] = await Promise.all([
          db.storage.from('rfp-attachments').createSignedUrl(item.storage_path, 900),
          db.storage
            .from('rfp-attachments')
            .createSignedUrl(item.storage_path, 900, { download: item.original_filename }),
        ]);
        if (preview.error) throw preview.error;
        if (download.error) throw download.error;
        return {
          id: item.id,
          original_filename: item.original_filename,
          mime_type: item.mime_type,
          url: preview.data.signedUrl,
          download_url: download.data.signedUrl,
        };
      }),
    );
    return json(200, {
      ok: true,
      request: {
        ...request.data,
        request_type: typeof reviewRaw.request_type === 'string' ? reviewRaw.request_type : null,
        raw_record: undefined,
      },
      attachments: previews,
    });
  }

  if (event.httpMethod === 'POST') {
    const input = decisionSchema.parse({ ...(readJson(event) as object), token });
    if ((input.decision === 'reject' || input.decision === 'return') && !input.remarks.trim())
      throw new HttpError(400, 'Remarks are required when rejecting or returning a request.');
    await assertCurrentDepartmentReviewToken(db, sha256(input.token));
    const decision = await db.rpc('consume_department_review', {
      p_token_hash: sha256(input.token),
      p_decision: input.decision,
      p_remarks: input.remarks.trim(),
    });
    if (decision.error) throw new HttpError(409, decision.error.message);
    await cancelPendingDepartmentReview(db, decision.data.id);
    const delivery = await flushEmailQueueForRequest(decision.data.id);
    return json(200, { ok: true, request: decision.data, delivery });
  }

  throw new HttpError(405, 'Method not allowed.');
};
