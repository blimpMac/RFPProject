import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  accessRole,
  canAccessFinance,
  canPerformFinanceStageAction,
  canAccessDepartment,
  isDepartmentOnly,
  normalizeDepartment,
} from './staff-access.ts';

test('normalizes department labels consistently', () => {
  assert.equal(normalizeDepartment(' — Finance '), 'finance');
  assert.equal(normalizeDepartment('- Operations'), 'operations');
  assert.equal(canAccessDepartment('Finance', '– finance'), true);
  assert.equal(canAccessDepartment('', 'Finance'), false);
});

test('keeps legacy administrators outside Finance permissions', () => {
  assert.equal(canAccessFinance(['administrator']), false);
  assert.equal(canAccessFinance(['finance_reviewer']), true);
  assert.equal(canAccessFinance(['super_administrator']), true);
  assert.equal(canPerformFinanceStageAction('member_approve', ['finance_reviewer']), true);
  assert.equal(canPerformFinanceStageAction('member_reject', ['finance_reviewer']), true);
  assert.equal(canPerformFinanceStageAction('member_return_requestor', ['finance_reviewer']), true);
  assert.equal(
    canPerformFinanceStageAction('member_return_requestor', ['super_administrator']),
    false,
  );
  assert.equal(canPerformFinanceStageAction('member_reject', ['super_administrator']), false);
  assert.equal(canPerformFinanceStageAction('member_approve', ['administrator']), false);
  assert.equal(canPerformFinanceStageAction('head_approve', ['finance_reviewer']), false);
  assert.equal(canPerformFinanceStageAction('head_approve', ['super_administrator']), false);
  assert.equal(canPerformFinanceStageAction('member_approve', ['super_administrator']), false);
  assert.equal(
    canPerformFinanceStageAction('member_approve', ['super_administrator', 'finance_reviewer']),
    false,
  );
});

test('maps account access levels to workflow roles', () => {
  assert.equal(accessRole('approver'), 'department_approver');
  assert.equal(accessRole('staff'), 'finance_reviewer');
});

test('limits department-only access without restricting elevated roles', () => {
  assert.equal(isDepartmentOnly(['department_approver']), true);
  assert.equal(isDepartmentOnly(['department_approver', 'administrator']), true);
  assert.equal(isDepartmentOnly(['department_approver', 'finance_reviewer']), false);
  assert.equal(isDepartmentOnly(['department_approver', 'super_administrator']), false);
  assert.equal(isDepartmentOnly(['finance_reviewer']), false);
});

test('request data routes accept only Finance and Department Head roles', () => {
  const dashboard = readFileSync('server/routes/staff/dashboard.ts', 'utf8');
  const monitoring = readFileSync('server/routes/staff/monitoring.ts', 'utf8');
  const attachments = readFileSync('server/routes/staff/attachments.ts', 'utf8');
  for (const source of [dashboard, monitoring, attachments]) {
    assert.ok(source.includes("'super_administrator'"));
    assert.ok(source.includes("'finance_reviewer'"));
    assert.ok(source.includes("'department_approver'"));
  }
  assert.ok(monitoring.includes('specification.roles || requestReadRoles'));
});

test('only the consolidated release action is accepted for payment', async () => {
  const { financeSchema } = await import('./validation.ts');
  const requestId = '00000000-0000-4000-8000-000000000001';
  assert.ok(
    financeSchema.safeParse({ requestId, action: 'confirm_check_release', expectedVersion: 1 })
      .success,
  );
  for (const action of ['check_releasing', 'check_released', 'payment_released']) {
    assert.equal(financeSchema.safeParse({ requestId, action }).success, false);
  }
});
