import { isControlledUatRfp } from '../../domain/uat-reporting.js';
import {
  isLogisticsDepartment,
  logisticsApprovalPosition,
} from '../../../shared/domain/logistics-approval.js';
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
    // Logistics still requires the exact assigned amount tier.
    if (
      !staff.roles.includes('super_administrator') ||
      isLogisticsDepartment(request.data.department)
    ) {
      let assignmentQuery = db
        .from('department_approving_heads')
        .select('id')
        .eq('normalized_department', normalizeDepartment(request.data.department))
        .eq('user_id', staff.user.id);
      if (isLogisticsDepartment(request.data.department)) {
        assignmentQuery = assignmentQuery.eq(
          'position',
          logisticsApprovalPosition(Number(request.data.amount)),
        );
      }
      const assignment = await assignmentQuery.maybeSingle();
      if (assignment.error || !assignment.data) {
        throw new HttpError(403, 'You are not assigned as an approving head for this department.');
      }
    }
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
