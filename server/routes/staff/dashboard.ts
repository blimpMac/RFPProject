import { requireStaff } from '../../lib/auth.js';
import { ensureMethod, HttpError, json } from '../../lib/http.js';
import { isDepartmentOnly, normalizeDepartment } from '../../lib/staff-access.js';
import { getAssignedDepartments } from '../../services/approving-heads.js';
import { controlledUatRfpFilter } from '../../domain/uat-reporting.js';
import type { RouteHandler } from '../context.js';

export const handleDashboardRoute: RouteHandler = async ({ event, route, db }) => {
  if (route === 'dashboard') {
    ensureMethod(event, 'GET');
    const staff = await requireStaff(event, [
      'super_administrator',
      'finance_reviewer',
      'department_approver',
    ]);
    let requestQuery = db
      .from('rfp_requests')
      .select(
        'id,rfp_number,submitted_at,company,department,amount,final_status,department_approval_at,finance_review_at,required_payment_date,planned_check_date,updated_at',
      )
      .not('submitted_at', 'is', null)
      .not('rfp_number', 'in', controlledUatRfpFilter)
      .order('submitted_at', { ascending: false })
      .limit(5000);
    const departmentOnly = isDepartmentOnly(staff.roles);
    let assignedDepartments: string[] = [];
    if (departmentOnly) {
      assignedDepartments = await getAssignedDepartments(db, staff.user.id);
      if (!assignedDepartments.length) {
        throw new HttpError(403, 'Your approver account has no department assignment.');
      }
      requestQuery = requestQuery.in('normalized_department', assignedDepartments);
    }
    const [metrics, requests, submissionOptions, completionLogs] = await Promise.all([
      db.from('dashboard_metrics').select('*').single(),
      requestQuery,
      db.from('system_settings').select('value').eq('key', 'submission_options').maybeSingle(),
      db
        .from('approval_logs')
        .select('request_id,occurred_at')
        .eq('action', 'Payment Completed')
        .not('rfp_number', 'in', controlledUatRfpFilter)
        .order('occurred_at', { ascending: false })
        .limit(5000),
    ]);
    if (metrics.error) throw metrics.error;
    if (requests.error) throw requests.error;
    if (submissionOptions.error) throw submissionOptions.error;
    const requestIds = (requests.data || []).map((request) => request.id);
    const requestIdSet = new Set(requestIds);
    if (completionLogs.error) throw completionLogs.error;
    const completedAtByRequest = new Map<string, string>();
    for (const log of completionLogs.data || []) {
      if (
        log.request_id &&
        requestIdSet.has(log.request_id) &&
        !completedAtByRequest.has(log.request_id)
      ) {
        completedAtByRequest.set(log.request_id, log.occurred_at);
      }
    }
    const dashboardRequests = (requests.data || []).map((request) => ({
      ...request,
      completed_at:
        completedAtByRequest.get(request.id) ||
        (/paid/i.test(request.final_status) ? request.updated_at : null),
    }));
    const turnaroundHours = dashboardRequests.flatMap((request) => {
      const reviewedAt = request.finance_review_at || request.department_approval_at;
      return reviewedAt
        ? [(new Date(reviewedAt).getTime() - new Date(request.submitted_at).getTime()) / 36e5]
        : [];
    });
    let logsQuery = db
      .from('approval_logs')
      .select('*')
      .not('rfp_number', 'in', controlledUatRfpFilter)
      .order('occurred_at', { ascending: false })
      .limit(500);
    if (departmentOnly) {
      logsQuery = requestIds.length
        ? logsQuery.in('request_id', requestIds)
        : logsQuery.eq('request_id', '00000000-0000-0000-0000-000000000000');
    }
    const logs = await logsQuery;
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
    const departments = (
      departmentOnly
        ? assignedDepartments.map((department) => departmentLabels.get(department) || department)
        : [...departmentLabels.values()]
    ).sort((a, b) => a.localeCompare(b));
    return json(200, {
      ok: true,
      metrics: {
        ...metrics.data,
        total_requests: dashboardRequests.length,
        approved_requests: dashboardRequests.filter((request) =>
          ['Paid', 'Check Released'].includes(request.final_status),
        ).length,
        rejected_requests: dashboardRequests.filter((request) =>
          [
            'Department Rejected',
            'Returned to Requestor',
            'Returned to Department Approver',
          ].includes(request.final_status),
        ).length,
        pending_requests: dashboardRequests.filter(
          (request) =>
            ![
              'Paid',
              'Check Released',
              'Department Rejected',
              'Returned to Requestor',
              'Returned to Department Approver',
            ].includes(request.final_status),
        ).length,
        average_turnaround_hours: turnaroundHours.length
          ? turnaroundHours.reduce((total, value) => total + value, 0) / turnaroundHours.length
          : 0,
      },
      departments,
      requests: dashboardRequests,
      recentActivity: (logs.data || []).slice(0, 8),
    });
  }

  return undefined;
};
