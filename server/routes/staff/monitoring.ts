import { financeReviewTarget } from '../../lib/finance-review-target.js';
import { financeScope } from '../../lib/finance-assignments.js';
import { z } from 'zod';
import { isLogisticsDepartment } from '../../../shared/domain/logistics-approval.js';
import { administrativeRoles, financeOversightRoles, financeRoles } from '../../domain/access.js';
import { requireStaff } from '../../lib/auth.js';
import { ensureMethod, HttpError, json } from '../../lib/http.js';
import { isDepartmentOnly, normalizeDepartment } from '../../lib/staff-access.js';
import { getAssignedDepartments } from '../../services/approving-heads.js';
import {
  controlledUatRfpFilter,
  controlledUatRfpNumbers,
  detachedUatFormFilter,
  detachedUatLogFilter,
  isControlledUatRfp,
} from '../../domain/uat-reporting.js';
import { auditTrailRow } from '../../services/audit-trail.js';
import {
  addManilaBusinessDays,
  isWithinManilaBusinessDaySla,
  manilaBusinessDaysElapsed,
} from '../../../shared/utils/finance-review-sla.js';
import { manilaMonthRange } from '../../../shared/utils/manila-month.js';
import type { DatabaseClient, RouteHandler } from '../context.js';

type MonitoredRequest = {
  final_status: string;
  updated_at: string;
  raw_record?: {
    payment_events?: { stage: string; at: string }[];
    finance_workflow?: { payment_completed_at?: string };
  };
};

const tableMap: Record<string, { table: string; order: string; roles?: string[] }> = {
  requests: { table: 'rfp_requests', order: 'submitted_at' },
  forms: { table: 'form_responses', order: 'source_timestamp', roles: administrativeRoles },
  logs: { table: 'approval_logs', order: 'occurred_at' },
  flow: { table: 'process_flow_steps', order: 'display_order' },
  documents: {
    table: 'request_attachments',
    order: 'created_at',
    roles: financeRoles,
  },
};
const requestReadRoles = ['super_administrator', 'finance_reviewer', 'department_approver'];

// Form responses and attachments refer to the request by UUID. Exclude
// matching records before pagination, counts and exports.
async function excludedRequestIds(db: DatabaseClient) {
  const result = await db
    .from('rfp_requests')
    .select('id')
    .in('rfp_number', [...controlledUatRfpNumbers]);
  if (result.error) throw result.error;
  const ids = (result.data || []).map((row) => row.id);
  return ids.length ? '(' + ids.join(',') + ')' : null;
}

export const handleMonitoringRoutes: RouteHandler = async ({ event, route, db }) => {
  if (route === 'audit-trail') {
    ensureMethod(event, 'GET');
    await requireStaff(event, ['it_administrator']);
    const input = z
      .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(25).max(200).default(50),
        table: z.string().max(80).optional(),
        operation: z.enum(['INSERT', 'UPDATE', 'DELETE']).optional(),
        from: z.iso.date().optional(),
        to: z.iso.date().optional(),
        export: z.enum(['true', 'false']).default('false'),
      })
      .parse(event.queryStringParameters || {});
    const exporting = input.export === 'true';
    const pageSize = exporting ? 10_000 : input.pageSize;
    const page = exporting ? 1 : input.page;
    let query = db
      .from('audit_logs')
      .select(
        'id,table_name,record_id,operation,actor_user_id,actor_email,old_values,new_values,occurred_at',
        { count: 'exact' },
      )
      .order('occurred_at', { ascending: false });
    if (input.table) query = query.eq('table_name', input.table);
    if (input.operation) query = query.eq('operation', input.operation);
    if (input.from) query = query.gte('occurred_at', `${input.from}T00:00:00+08:00`);
    if (input.to) query = query.lte('occurred_at', `${input.to}T23:59:59.999+08:00`);
    const result = await query.range((page - 1) * pageSize, page * pageSize - 1);
    if (result.error) throw result.error;
    return json(200, {
      ok: true,
      rows: ((result.data || []) as Record<string, unknown>[]).map(auditTrailRow),
      count: result.count || 0,
      page,
      pageSize,
      truncated: exporting && (result.count || 0) > pageSize,
    });
  }

  if (route === 'monitoring/finance-sla') {
    ensureMethod(event, 'GET');
    const staff = await requireStaff(event, financeRoles);

    const scope = await financeScope(db, staff);
    const targetBusinessDays = await financeReviewTarget(db);
    type FinanceSlaLog = {
      id: string;
      request_id: string | null;
      rfp_number: string;
      occurred_at: string;
      action: string;
      actor_email: string | null;
      actor_user_id: string | null;
    };
    const approvalActions = [
      'Finance Member Approved',
      'Finance Member Approved · Documents Received · Processing Started',
    ];
    const logs: FinanceSlaLog[] = [];
    const batchSize = 1000;
    for (let offset = 0; ; offset += batchSize) {
      const logsTable = db.from('approval_logs');
      let query = (
        scope
          ? logsTable.select(
              'id,request_id,rfp_number,occurred_at,action,actor_email,actor_user_id,rfp_requests!inner(id)',
            )
          : logsTable.select(
              'id,request_id,rfp_number,occurred_at,action,actor_email,actor_user_id',
            )
      )
        .in('action', ['Department Approved', 'Department Re-approved', ...approvalActions])
        .not('rfp_number', 'in', controlledUatRfpFilter)
        .order('occurred_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + batchSize - 1);
      if (scope) query = query.in('rfp_requests.finance_category', scope);
      const result = await query;
      if (result.error) throw result.error;
      const batch = (result.data || []) as FinanceSlaLog[];
      logs.push(...batch);
      if (batch.length < batchSize) break;
    }

    const oversightRoles = await db
      .from('user_roles')
      .select('user_id')
      .in('role', financeOversightRoles);
    if (oversightRoles.error) throw oversightRoles.error;
    const oversightIds = new Set((oversightRoles.data || []).map((row) => row.user_id));
    const oversightProfiles = oversightIds.size
      ? await db
          .from('profiles')
          .select('email')
          .in('id', [...oversightIds])
      : { data: [], error: null };
    if (oversightProfiles.error) throw oversightProfiles.error;
    const oversightEmails = new Set(
      (oversightProfiles.data || []).map((profile) => profile.email.toLowerCase()),
    );
    const approvalLogs = logs.filter((log) => {
      if (isControlledUatRfp(log.rfp_number)) return false;
      if (!approvalActions.includes(log.action)) return false;
      if (log.actor_user_id && oversightIds.has(log.actor_user_id)) return false;
      const actorEmail = log.actor_email?.toLowerCase();
      return !actorEmail || !oversightEmails.has(actorEmail);
    });
    const requestIds = [
      ...new Set(approvalLogs.map((log) => log.request_id).filter(Boolean) as string[]),
    ];
    const actorIds = [
      ...new Set(approvalLogs.map((log) => log.actor_user_id).filter(Boolean) as string[]),
    ];

    const requestRows: {
      id: string;
      department_approval_at: string | null;
      amount: number | string | null;
    }[] = [];
    for (let offset = 0; offset < requestIds.length; offset += 500) {
      const result = await db
        .from('rfp_requests')
        .select('id,department_approval_at,amount')
        .in('id', requestIds.slice(offset, offset + 500));
      if (result.error) throw result.error;
      requestRows.push(...((result.data || []) as typeof requestRows));
    }

    const profileRows: { id: string; full_name: string | null; email: string }[] = [];
    for (let offset = 0; offset < actorIds.length; offset += 500) {
      const result = await db
        .from('profiles')
        .select('id,full_name,email')
        .in('id', actorIds.slice(offset, offset + 500));
      if (result.error) throw result.error;
      profileRows.push(...((result.data || []) as typeof profileRows));
    }

    const requestById = new Map(requestRows.map((request) => [request.id, request]));
    const profileById = new Map(profileRows.map((profile) => [profile.id, profile]));
    const handoffsByRequest = new Map<string, string[]>();
    for (const log of logs) {
      if (
        !log.request_id ||
        !['Department Approved', 'Department Re-approved'].includes(log.action)
      ) {
        continue;
      }
      const handoffs = handoffsByRequest.get(log.request_id) || [];
      handoffs.push(log.occurred_at);
      handoffsByRequest.set(log.request_id, handoffs);
    }

    const rows = approvalLogs
      .map((log) => {
        const approvedAt = new Date(log.occurred_at).getTime();
        const handoffs = handoffsByRequest.get(log.request_id || '') || [];
        let receivedAt: string | null = null;
        for (const handoff of handoffs) {
          if (new Date(handoff).getTime() <= approvedAt) receivedAt = handoff;
          else break;
        }
        const fallbackHandoff = requestById.get(log.request_id || '')?.department_approval_at;
        if (!receivedAt && fallbackHandoff && new Date(fallbackHandoff).getTime() <= approvedAt) {
          receivedAt = fallbackHandoff;
        }

        const profile = log.actor_user_id ? profileById.get(log.actor_user_id) : undefined;
        const employeeEmail = profile?.email || log.actor_email || '';
        const employeeName =
          profile?.full_name?.trim() || employeeEmail || 'Unknown Finance employee';
        const deadlineAt = receivedAt
          ? addManilaBusinessDays(receivedAt, targetBusinessDays)
          : null;
        const status = !receivedAt
          ? 'unmeasurable'
          : isWithinManilaBusinessDaySla(receivedAt, log.occurred_at, targetBusinessDays)
            ? 'within'
            : 'outside';

        return {
          approvalId: log.id,
          requestId: log.request_id,
          rfpNumber: log.rfp_number,
          amount: requestById.get(log.request_id || '')?.amount ?? null,
          employeeId: log.actor_user_id,
          employeeName,
          employeeEmail,
          receivedAt,
          approvedAt: log.occurred_at,
          deadlineAt,
          elapsedBusinessDays: receivedAt
            ? manilaBusinessDaysElapsed(receivedAt, log.occurred_at)
            : null,
          status,
        };
      })
      .sort(
        (left, right) => new Date(right.approvedAt).getTime() - new Date(left.approvedAt).getTime(),
      );

    return json(200, {
      ok: true,
      rows,
      count: rows.length,
      targetBusinessDays,
      unmeasurableCount: rows.filter((row) => row.status === 'unmeasurable').length,
    });
  }

  if (route === 'monitoring/monthly-report') {
    ensureMethod(event, 'GET');
    const staff = await requireStaff(event, requestReadRoles);
    const input = z
      .object({
        month: z.coerce.number().int().min(1).max(12),
        year: z.coerce.number().int().min(2000).max(2100),
      })
      .parse(event.queryStringParameters || {});
    const range = manilaMonthRange(input.year, input.month);
    const scope = await financeScope(db, staff);
    let departments: string[] | undefined;
    if (isDepartmentOnly(staff.roles)) {
      departments = await getAssignedDepartments(db, staff.user.id);
      if (!departments.length) {
        throw new HttpError(403, 'Your approver account has no department assignment.');
      }
    }

    type MonthlyRequestRow = {
      rfp_number: string | null;
      submitted_at: string;
      requestor_name: string;
      requestor_email: string;
      company: string | null;
      department: string;
      rfp_type: string;
      supplier_payee: string;
      amount: number | string;
      final_status: string;
    };
    const rows: MonthlyRequestRow[] = [];
    const batchSize = 1000;
    for (let offset = 0; ; offset += batchSize) {
      let query = db
        .from('rfp_requests')
        .select(
          'rfp_number,submitted_at,requestor_name,requestor_email,company,department,rfp_type,supplier_payee,amount,final_status',
        )
        .not('submitted_at', 'is', null)
        .gte('submitted_at', range.start)
        .lt('submitted_at', range.end)
        .not('rfp_number', 'in', controlledUatRfpFilter)
        .order('submitted_at', { ascending: true })
        .order('rfp_number', { ascending: true })
        .range(offset, offset + batchSize - 1);
      if (scope) query = query.in('finance_category', scope);
      if (departments) query = query.in('normalized_department', departments);
      const result = await query;
      if (result.error) throw result.error;
      const batch = (result.data || []) as MonthlyRequestRow[];
      rows.push(...batch);
      if (batch.length < batchSize) break;
    }

    return json(200, {
      ok: true,
      month: input.month,
      year: input.year,
      timezone: 'Asia/Manila',
      count: rows.length,
      rows,
    });
  }

  if (route.startsWith('monitoring/')) {
    ensureMethod(event, 'GET');
    const key = route.slice(11);
    const specification = tableMap[key];
    if (!specification) throw new HttpError(404, 'Worksheet not found.');
    const staff = await requireStaff(event, specification.roles || requestReadRoles);
    const page = Math.max(1, Number(event.queryStringParameters?.page) || 1);
    const pageSize = Math.min(
      200,
      Math.max(10, Number(event.queryStringParameters?.pageSize) || 50),
    );
    let requestRange: ReturnType<typeof manilaMonthRange> | undefined;
    if (key === 'requests') {
      const period = z
        .object({
          month: z.coerce.number().int().min(1).max(12).optional(),
          year: z.coerce.number().int().min(2000).max(2100).optional(),
        })
        .refine(
          (value) => (value.month === undefined) === (value.year === undefined),
          'Month and year must be provided together.',
        )
        .parse(event.queryStringParameters || {});
      if (period.month !== undefined && period.year !== undefined) {
        requestRange = manilaMonthRange(period.year, period.month);
      }
    }
    const scope = await financeScope(db, staff);
    const linked = scope && (key === 'logs' || key === 'documents');
    const table = db.from(specification.table);
    const search =
      key === 'requests' || key === 'forms'
        ? z.string().trim().max(160).optional().parse(event.queryStringParameters?.search)
        : undefined;
    // The search functions return table rows so assignment and department
    // restrictions still apply before the result count, pagination and exports.
    let query = (
      search
        ? db.rpc(
            key === 'requests' ? 'search_monitor_requests' : 'search_monitor_forms',
            { p_search: search },
            { count: 'exact' },
          )
        : linked
          ? table.select('*,rfp_requests!inner(id)', { count: 'exact' })
          : table.select('*', { count: 'exact' })
    )
      .order(specification.order, { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);
    if (key === 'requests' || key === 'forms') {
      const filters = z
        .object({
          paymentType: z.string().max(100).optional(),
          caReference: z.string().max(40).optional(),
          column: z
            .enum([
              'requestor_name',
              'requestor_email',
              'company',
              'department',
              'project_class',
              'supplier_payee',
              'match_status',
              'purpose_description',
            ])
            .optional(),
          value: z.string().trim().max(160).optional(),
        })
        .parse(event.queryStringParameters || {});
      if (filters.paymentType === 'all-ca')
        query = query.in('rfp_type', ['Cash Advance (CA)', 'CA Liquidation']);
      else if (filters.paymentType) query = query.eq('rfp_type', filters.paymentType);
      if (filters.caReference) query = query.eq('ca_reference', filters.caReference.toUpperCase());
      if (key === 'forms' && filters.value && filters.column)
        query = query.ilike(filters.column, '%' + filters.value + '%');
    }
    if (scope && key === 'requests') query = query.in('finance_category', scope);
    if (scope && linked) query = query.in('rfp_requests.finance_category', scope);
    if (requestRange) {
      query = query
        .not('submitted_at', 'is', null)
        .gte('submitted_at', requestRange.start)
        .lt('submitted_at', requestRange.end);
    }
    if (key === 'requests' || key === 'logs') {
      query = query.not('rfp_number', 'in', controlledUatRfpFilter);
    }
    if (key === 'forms' || key === 'documents') {
      const excluded = await excludedRequestIds(db);
      if (key === 'forms') {
        query = query.not('id', 'in', detachedUatFormFilter);
        if (excluded)
          query = query.or('matched_request_id.is.null,matched_request_id.not.in.' + excluded);
      } else if (excluded) {
        query = query.not('request_id', 'in', excluded);
      }
    }
    if (key === 'logs') {
      query = query.or('request_id.not.is.null,rfp_number.not.in.' + detachedUatLogFilter);
    }
    if (key === 'requests' && isDepartmentOnly(staff.roles)) {
      const departments = await getAssignedDepartments(db, staff.user.id);
      if (!departments.length) {
        throw new HttpError(403, 'Your approver account has no department assignment.');
      }
      query = query.in('normalized_department', departments);
      const logistics = await db
        .from('department_approving_heads')
        .select('normalized_department,position')
        .eq('user_id', staff.user.id);
      if (logistics.error) throw logistics.error;
      const tierFilters = (logistics.data || [])
        .filter((row) => isLogisticsDepartment(row.normalized_department))
        .map((row) => {
          const department = row.normalized_department.replace(/"/gu, '');
          const operator = row.position === 1 ? 'lte' : 'gt';
          return `and(normalized_department.eq."${department}",amount.${operator}.30000)`;
        });
      const ordinary = departments.filter((item) => !isLogisticsDepartment(item));
      if (tierFilters.length) {
        if (ordinary.length) {
          tierFilters.push(
            `normalized_department.in.(${ordinary.map((item) => JSON.stringify(item)).join(',')})`,
          );
        }
        query = query.or(tierFilters.join(','));
      } else if (!ordinary.length) {
        query = query.eq('id', '00000000-0000-0000-0000-000000000000');
      }
    }
    if (key === 'logs' && isDepartmentOnly(staff.roles)) {
      const departments = await getAssignedDepartments(db, staff.user.id);
      if (!departments.length) {
        throw new HttpError(403, 'Your approver account has no department assignment.');
      }
      const assigned = await db
        .from('rfp_requests')
        .select('id')
        .in('normalized_department', departments);
      const ids = (assigned.data || []).map((request) => request.id);
      query = ids.length
        ? query.in('request_id', ids)
        : query.eq('request_id', '00000000-0000-0000-0000-000000000000');
    }
    const result = await query;
    if (result.error) throw result.error;
    return json(200, {
      ok: true,
      financeReviewDays:
        key === 'requests' && !requestRange ? await financeReviewTarget(db) : undefined,
      rows:
        key === 'requests'
          ? (result.data || []).map((row: MonitoredRequest) => {
              const history = row.raw_record?.payment_events || [];
              const last = history.at(-1);
              return {
                ...row,
                payment_status:
                  row.final_status === 'Paid' ? 'Paid' : last?.stage || row.final_status,
                status_date:
                  row.raw_record?.finance_workflow?.payment_completed_at ||
                  last?.at ||
                  row.updated_at,
              };
            })
          : result.data || [],
      count: result.count,
      page,
      pageSize,
    });
  }

  if (route === 'documents') {
    ensureMethod(event, 'GET');
    const staff = await requireStaff(event, financeRoles);
    const scope = await financeScope(db, staff);
    const excluded = await excludedRequestIds(db);
    const filesTable = db.from('request_attachments');
    let attachmentQuery = (
      scope
        ? filesTable.select(
            'id,request_id,original_filename,mime_type,size_bytes,status,created_at,rfp_requests!inner(id)',
          )
        : filesTable.select(
            'id,request_id,original_filename,mime_type,size_bytes,status,created_at',
          )
    )
      .order('created_at', { ascending: false })
      .limit(2000);
    if (excluded) attachmentQuery = attachmentQuery.not('request_id', 'in', excluded);
    let requestQuery = db
      .from('rfp_requests')
      .select(
        'id,rfp_number,requestor_name,requestor_email,company,department,supplier_payee,amount,required_payment_date,final_status,last_action,submitted_at',
      )
      .not('submitted_at', 'is', null)
      .not('rfp_number', 'in', controlledUatRfpFilter)
      .order('submitted_at', { ascending: false })
      .limit(5000);
    if (scope) {
      attachmentQuery = attachmentQuery.in('rfp_requests.finance_category', scope);
      requestQuery = requestQuery.in('finance_category', scope);
    }
    const [attachments, requests, submissionOptions] = await Promise.all([
      attachmentQuery,
      requestQuery,
      db.from('system_settings').select('value').eq('key', 'submission_options').maybeSingle(),
    ]);
    if (attachments.error) throw attachments.error;
    if (requests.error) throw requests.error;
    if (submissionOptions.error) throw submissionOptions.error;

    const requestMap = new Map((requests.data || []).map((request) => [request.id, request]));
    const rows = (attachments.data || []).map((attachment) => {
      const request = requestMap.get(attachment.request_id);
      return {
        ...attachment,
        rfp_number: request?.rfp_number || 'Unknown RFP',
        requestor_name: request?.requestor_name || 'Unknown requestor',
        requestor_email: request?.requestor_email || '',
        company: request?.company || '',
        department: request?.department || '',
        supplier_payee: request?.supplier_payee || '',
        amount: request?.amount || 0,
        required_payment_date: request?.required_payment_date || null,
        final_status: request?.final_status || 'Unknown',
        last_action: request?.last_action || '',
        request_date: request?.submitted_at || attachment.created_at,
      };
    });

    const configuredDepartments = Array.isArray(
      (submissionOptions.data?.value as { departments?: unknown } | null)?.departments,
    )
      ? (submissionOptions.data?.value as { departments: unknown[] }).departments.filter(
          (department): department is string =>
            typeof department === 'string' && Boolean(department.trim()),
        )
      : [];
    const departmentLabels = new Map<string, string>();
    for (const department of [
      ...configuredDepartments,
      ...(requests.data || []).map((request) => request.department),
    ]) {
      const label = String(department || '').trim();
      if (!label) continue;
      departmentLabels.set(normalizeDepartment(label), label);
    }
    const requestors = new Map<string, string>();
    for (const request of requests.data || []) {
      const email = String(request.requestor_email || '')
        .trim()
        .toLowerCase();
      if (!email) continue;
      requestors.set(email, String(request.requestor_name || email).trim() || email);
    }
    const companies = [
      ...new Set(
        (requests.data || [])
          .map((request) => String(request.company || '').trim())
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b));
    const statuses = [
      ...new Set(
        (requests.data || [])
          .map((request) => String(request.final_status || '').trim())
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b));

    return json(200, {
      ok: true,
      rows,
      filters: {
        companies,
        departments: [...departmentLabels.values()].sort((a, b) => a.localeCompare(b)),
        statuses,
        requestors: [...requestors.entries()]
          .map(([value, label]) => ({ value, label }))
          .sort((a, b) => a.label.localeCompare(b.label)),
      },
    });
  }

  return undefined;
};
