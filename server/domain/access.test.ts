import assert from 'node:assert/strict';
import test from 'node:test';
import {
  administrativeRoles,
  departmentDecisionRoles,
  financeActionRoles,
  financeRoles,
  financeOversightRoles,
} from './access.ts';

test('Finance authority excludes the legacy administrator role', () => {
  assert.deepEqual(financeRoles, ['super_administrator', 'finance_reviewer']);
  assert.equal(financeRoles.includes('administrator'), false);
  assert.deepEqual(financeActionRoles, ['super_administrator', 'finance_reviewer']);
  assert.deepEqual(financeOversightRoles, ['super_administrator', 'finance_head']);
});

test('legacy administrator has no application authority', () => {
  assert.deepEqual(administrativeRoles, ['super_administrator']);
  assert.deepEqual(departmentDecisionRoles, ['department_approver', 'super_administrator']);
  assert.equal(administrativeRoles.includes('administrator'), false);
  assert.equal(departmentDecisionRoles.includes('administrator'), false);
});
