import { paymentStages } from '../../shared/domain/payment-progress.js';
import { matrixRoute, readLimits } from '../services/approval-matrix.js';
import {
  companyLabels,
  departmentLabels,
  splitDepartment,
} from '../../shared/domain/departments.js';
import { isLogisticsDepartment } from '../../shared/domain/logistics-approval.js';
import { z } from 'zod';
import { administrativeRoles, protectedAccountLabel } from '../domain/access.js';
import {
  isEmailDeliveryConfigured,
  processEmailQueue,
  sendEmailPreview,
} from '../email/service.js';
import { emailTemplateKeys, renderEmailPreview } from '../email/templates.js';
import { requireStaff } from '../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../lib/http.js';
import { canSendCorrection, queueCorrectionLink } from '../services/correction-links.js';
import { getApprovingHeadOverview } from '../services/approving-heads.js';
import { refreshPendingDepartmentReviews } from '../services/workflow-notifications.js';
import { handleAccountAdministrationRoutes } from './administration/accounts.js';
import { handleCustomHolidays } from '../services/custom-holidays.js';
import type { RouteHandler } from './context.js';

export const handleAdministrationRoutes: RouteHandler = async ({ event, route, db, config }) => {
  if (route === 'department-matrix') return matrixRoute({ event, db, route, config });
  if (route === 'custom-holidays') return handleCustomHolidays({ event, route, db, config });
  if (route === 'approving-heads') {
    if (event.httpMethod === 'GET') {
      await requireStaff(event, administrativeRoles);
      return json(200, { ok: true, ...(await getApprovingHeadOverview(db)) });
    }
    if (event.httpMethod === 'POST') {
      await requireStaff(event, ['super_administrator']);
      throw new HttpError(
        409,
        'Department Heads are managed from Account Management. Each department can have only one head.',
      );
    }
    throw new HttpError(405, 'Method not allowed.');
  }

  const accountResponse = await handleAccountAdministrationRoutes({ event, route, db, config });
  if (accountResponse) return accountResponse;

  if (route === 'departments') {
    ensureMethod(event, 'POST', 'PATCH');
    const actor = await requireStaff(event, ['super_administrator']);
    const input = z
      .object({
        original: z.string().min(1).max(100).optional(),
        name: z.string().trim().min(1).max(100),
        scope: z.enum([...companyLabels, 'both', 'shared']),
        keep: z.enum(companyLabels).optional(),
      })
      .strict()
      .parse(readJson(event));
    const { original, name, scope, keep } = input;
    if ((event.httpMethod === 'PATCH') !== Boolean(original))
      throw new HttpError(400, 'Choose an existing department to edit.');
    if (
      !/^[\p{L}\p{N}]/u.test(name) ||
      /[<>"\\\p{C}]/u.test(name) ||
      splitDepartment(name.replace(/\s+/gu, ' ')).company
    )
      throw new HttpError(400, 'Enter the department name without the company suffix.');
    if (
      original &&
      Object.hasOwn(await readLimits(db), original.toLowerCase()) &&
      original !== name + ' - ' + scope
    )
      throw new HttpError(
        409,
        'This department uses the approval matrix. Manage company assignments there.',
      );
    const oldScope = splitDepartment(original || '').company;
    if (scope === 'shared' && (!original || oldScope))
      throw new HttpError(400, 'Select a company or create two separate departments.');
    if (original && isLogisticsDepartment(original) !== isLogisticsDepartment(name))
      throw new HttpError(400, 'Keep the Logistics name to preserve its two approval tiers.');
    const labels = departmentLabels(name, scope);
    if (labels.some((item) => item.length > 100))
      throw new HttpError(
        400,
        'Shorten the department name to fit 100 characters including the company.',
      );
    if (scope === 'both' && original && !oldScope && !keep)
      throw new HttpError(400, 'Select the company that keeps the current head.');
    const primary = scope === 'both' && (oldScope ?? keep) === 'GEMCOR' ? labels[1] : labels[0];
    const result = await db.rpc('manage_rfp_department', {
      p_actor: actor.user.id,
      p_original: original ?? null,
      p_primary: primary,
      p_secondary: labels.find((item) => item !== primary) ?? null,
    });
    if (result.error) {
      if (result.error.code === 'P0001') throw new HttpError(409, result.error.message);
      throw result.error;
    }
    return json(original ? 200 : 201, { ok: true, departments: labels });
  }

  if (route === 'settings') {
    const settingsStaff = await requireStaff(event, administrativeRoles);
    if (event.httpMethod === 'GET') {
      const settings = await db.from('system_settings').select('*').order('key');
      if (settings.error) throw settings.error;
      return json(200, { ok: true, settings: settings.data || [] });
    }
    if (event.httpMethod === 'PATCH') {
      const input = z
        .object({
          key: z.enum(['workflow_targets', 'submission_options', 'upload_limits']),
          value: z.record(z.string(), z.unknown()),
        })
        .parse(readJson(event));
      if (input.key === 'submission_options') {
        if (!settingsStaff.roles.includes('super_administrator'))
          throw new HttpError(403, 'Only the Finance Head can change submission options.');
        const current = await db
          .from('system_settings')
          .select('value')
          .eq('key', 'submission_options')
          .single();
        if (current.error) throw current.error;
        if (
          JSON.stringify(input.value.departments) !==
            JSON.stringify(current.data.value.departments) ||
          input.value.financeDepartment !== current.data.value.financeDepartment
        )
          throw new HttpError(409, 'Use Account Management to edit departments.');
      }
      const setting = await db
        .from('system_settings')
        .update({ value: input.value, updated_by: settingsStaff.user.id })
        .eq('key', input.key)
        .select()
        .single();
      if (setting.error) throw setting.error;
      return json(200, { ok: true, setting: setting.data });
    }
    throw new HttpError(405, 'Method not allowed.');
  }

  if (route === 'department/resend-review') {
    ensureMethod(event, 'POST');
    await requireStaff(event, ['super_administrator']);
    const { requestId } = z.object({ requestId: z.uuid() }).strict().parse(readJson(event));
    if (!isEmailDeliveryConfigured()) throw new HttpError(503, 'Email delivery is not configured.');
    const request = await db
      .from('rfp_requests')
      .select('normalized_department')
      .eq('id', requestId)
      .eq('final_status', 'Pending Department Approval')
      .maybeSingle();
    if (request.error || !request.data)
      throw new HttpError(409, 'Only pending department reviews can be reissued.');
    const issued = await refreshPendingDepartmentReviews(
      db,
      [request.data.normalized_department],
      config.REVIEW_TOKEN_HOURS,
      [requestId],
    );
    if (!issued.includes(requestId))
      throw new HttpError(409, 'This request is not available for review.');
    const job = await db
      .from('email_notifications')
      .select('id')
      .eq('request_id', requestId)
      .eq('template_key', 'supervisor_review')
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (job.error) throw new HttpError(409, 'Could not locate the new notification.');
    const result = await processEmailQueue({ requestId, notificationId: job.data.id, limit: 1 });
    return json(200, { ok: true, status: result[0]?.status || 'queued' });
  }
  if (route === 'email-queue') {
    const operator = await requireStaff(event, ['it_administrator']);
    const validateRfp = z.string().regex(/^(?:(?:RFP|CA|RF)-\d{4}-\d{4,}|(?:RFP|CA|RF)-\d{4,})$/i);
    const rfpNumber =
      event.httpMethod === 'GET'
        ? validateRfp.parse(event.queryStringParameters?.rfpNumber)
        : validateRfp.parse(z.object({ rfpNumber: z.string() }).parse(readJson(event)).rfpNumber);
    const request = await db
      .from('rfp_requests')
      .select(
        'id,rfp_number,final_status,normalized_department,version,requestor_email,public_tracking_hash',
      )
      .eq('rfp_number', rfpNumber)
      .single();
    if (request.error || !request.data) throw new HttpError(404, 'Request reference not found.');
    if (event.httpMethod === 'GET') {
      const jobs = await db
        .from('email_notifications')
        .select('template_key,recipient_email,status,attempt_count,max_attempts,sent_at,last_error')
        .eq('request_id', request.data.id)
        .order('created_at');
      if (jobs.error) throw jobs.error;
      return json(200, {
        ok: true,
        reference: request.data.rfp_number,
        status: request.data.final_status,
        correction: canSendCorrection(request.data)
          ? { recipient: request.data.requestor_email, version: request.data.version }
          : null,
        notifications: jobs.data || [],
      });
    }
    if (event.httpMethod === 'POST') {
      const input = z
        .object({
          rfpNumber: z.string(),
          regenerateDepartmentReview: z.boolean().optional(),
          resendCorrectionLink: z.boolean().optional(),
          expectedVersion: z.number().int().positive().optional(),
        })
        .parse(readJson(event));
      if (input.resendCorrectionLink) {
        if (input.regenerateDepartmentReview || input.expectedVersion === undefined)
          throw new HttpError(
            400,
            'Inspect the returned request before requesting a correction link.',
          );
        if (!isEmailDeliveryConfigured())
          throw new HttpError(503, 'Email delivery is not configured.');
        const notificationId = await queueCorrectionLink(
          db,
          request.data,
          operator.user.id,
          input.expectedVersion,
        );
        const attempts = await processEmailQueue({
          requestId: request.data.id,
          notificationId,
          limit: 1,
        });
        return json(200, {
          ok: true,
          reference: rfpNumber,
          correctionDelivery: attempts[0]?.status ?? 'queued',
        });
      }
      let regeneratedReview = false;
      if (request.data.final_status === 'Pending Department Approval') {
        const active = await db
          .from('approval_tokens')
          .select('id')
          .eq('request_id', request.data.id)
          .is('used_at', null)
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString())
          .limit(1)
          .maybeSingle();
        if (active.error) throw active.error;
        // An administrator can explicitly reissue an invitation. A normal retry
        // also repairs a missing/expired token instead of resending a dead link.
        if (input.regenerateDepartmentReview || !active.data) {
          const refreshed = await refreshPendingDepartmentReviews(
            db,
            [request.data.normalized_department],
            config.REVIEW_TOKEN_HOURS,
            [request.data.id],
          );
          if (!refreshed.includes(request.data.id)) {
            throw new HttpError(
              409,
              'Could not regenerate the current Department Head review link.',
            );
          }
          regeneratedReview = true;
        }
      } else if (input.regenerateDepartmentReview) {
        throw new HttpError(
          409,
          'Only requests awaiting Department Head approval can get a new review link.',
        );
      }
      if (request.data.final_status !== 'Pending Department Approval') {
        // An obsolete supervisor-review URL must never be reissued after its decision.
        await db
          .from('email_notifications')
          .update({
            status: 'cancelled',
            last_error: 'Request is no longer awaiting department approval',
          })
          .eq('request_id', request.data.id)
          .eq('template_key', 'supervisor_review')
          .in('status', ['queued', 'retry', 'failed']);
      }
      await db
        .from('email_notifications')
        .update({
          status: 'retry',
          attempt_count: 0,
          next_attempt_at: new Date().toISOString(),
          last_error: null,
        })
        .eq('request_id', request.data.id)
        .eq('status', 'failed');
      await db
        .from('email_notifications')
        .update({ next_attempt_at: new Date().toISOString() })
        .eq('request_id', request.data.id)
        .in('status', ['queued', 'retry']);
      const attempts = await processEmailQueue({ requestId: request.data.id, limit: 25 });
      return json(200, {
        ok: true,
        reference: rfpNumber,
        attempts,
        regeneratedReview,
        sent: attempts.filter((row) => row.status === 'sent').length,
        retrying: attempts.filter((row) => row.status === 'retry').length,
        failed: attempts.filter((row) => row.status === 'failed').length,
      });
    }
    throw new HttpError(405, 'Method not allowed.');
  }

  if (route !== 'email-preview') return undefined;

  const staff = await requireStaff(event, ['it_administrator']);
  const previewSchema = z.object({
    template: z.enum(emailTemplateKeys),
    stage: z.enum(paymentStages).optional(),
  });
  if (event.httpMethod === 'GET') {
    const { template, stage } = previewSchema.parse({
      template: event.queryStringParameters?.template || 'supervisor_review',
      stage: event.queryStringParameters?.stage,
    });
    const deliveryConfigured = Boolean(
      config.SMTP_HOST && config.SMTP_USER && config.SMTP_PASSWORD && config.SMTP_FROM_EMAIL,
    );
    return json(200, {
      ok: true,
      ...renderEmailPreview(template, config.SITE_URL, stage),
      recipientLabel: protectedAccountLabel(staff.user.email),
      deliveryConfigured,
    });
  }
  if (event.httpMethod === 'POST') {
    const input = previewSchema.parse(readJson(event));
    if (!staff.user.email) {
      throw new HttpError(409, 'Your staff account does not have an email address.');
    }
    const messageId = await sendEmailPreview(input.template, staff.user.email, input.stage);
    return json(200, {
      ok: true,
      recipientLabel: protectedAccountLabel(staff.user.email),
      messageId,
    });
  }
  throw new HttpError(405, 'Method not allowed.');
};
