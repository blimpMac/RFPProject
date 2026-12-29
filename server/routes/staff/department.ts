import { isControlledUatRfp } from '../../domain/uat-reporting.js';
import { assignedTo } from '../../services/approval-matrix.js';
import { departmentDecisionRoles } from '../../domain/access.js';
import { flushEmailQueueForRequest } from '../../email/service.js';
import { requireStaff } from '../../lib/auth.js';
import { ensureMethod, HttpError, json, readJson } from '../../lib/http.js';
import { normalizeDepartment } from '../../lib/staff-access.js';
import { departmentRereviewSchema } from '../../lib/validation.js';
import { cancelPendingDepartmentReview } from '../../services/workflow-notifications.js';
import type { RouteHandler } from '../context.js';

export const handleDepartmentRoutes: RouteHandler = async ({ event, route, db }) => {
  if (route === 'department/action') {
    ensureMethod(event, 'POST');
    const staff = await requireStaff(event, departmentDecisionRoles);
    const input = departmentRereviewSchema.parse(readJson(event));
    const request = await db
      .from('rfp_requests')
      .select('rfp_number,department,final_status,amount')
      .eq('id', input.requestId)
      .single();
    if (request.error || !request.data || isControlledUatRfp(request.data.rfp_number))
      throw new HttpError(404, 'Request not found.');
    const grant = await assignedTo(
      db,
      staff.user.id,
      normalizeDepartment(request.data.department),
      Number(request.data.amount),
    );
    if (!grant.assigned && (grant.managed || !staff.roles.includes('super_administrator')))
      throw new HttpError(
        403,
        'Only the assigned approver for this company and amount can decide this request.',
      );
    const procedure =
      request.data.final_status === 'Pending Department Approval'
        ? 'decide_department_request'
        : request.data.final_status === 'Returned to Department Approver'
          ? 'department_rereview_action'
          : null;
    if (!procedure) {
      throw new HttpError(409, 'This request is not awaiting a department decision.');
    }
    const result = await db.rpc(procedure, {
      p_request_id: input.requestId,
      p_decision: input.decision,
      p_remarks: input.remarks,
      p_actor_email: staff.user.email,
      p_actor_user_id: staff.user.id,
    });
    if (result.error) throw new HttpError(409, result.error.message);
    await cancelPendingDepartmentReview(db, input.requestId);
    const delivery = await flushEmailQueueForRequest(input.requestId);
    return json(200, { ok: true, request: result.data, delivery });
  }

  return undefined;
};
