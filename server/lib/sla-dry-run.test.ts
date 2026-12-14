import assert from 'node:assert/strict';
import test from 'node:test';
import { rfpRequestTypes } from '../../shared/constants/request-types.js';
import { buildSlaDryRun } from '../../shared/domain/sla-dry-run.js';
import {
  isLogisticsDepartment,
  logisticsApprovalPosition,
} from '../../shared/domain/logistics-approval.js';

test('logistics amount boundary is inclusive and invalid amounts fail', () => {
  assert.equal(logisticsApprovalPosition(29999.99), 1);
  assert.equal(logisticsApprovalPosition(30000), 1);
  assert.equal(logisticsApprovalPosition(30000.01), 2);
  assert.throws(() => logisticsApprovalPosition(0));
  assert.throws(() => logisticsApprovalPosition(Number.NaN));
  assert.equal(isLogisticsDepartment('Greenmetal- Logistics'), true);
  assert.equal(isLogisticsDepartment('Sales'), false);
});

test('isolated SLA scenarios cover all request types and mixed performance', () => {
  const reviewers = ['A', 'B', 'C'].map((name) => ({ id: name, name }));
  const rows = buildSlaDryRun(3, reviewers, [
    { department: 'Logistics', position: 1, name: 'Lower-tier Head' },
    { department: 'Logistics', position: 2, name: 'Upper-tier Head' },
  ]);
  assert.equal(rows.length, 24);
  assert.equal(new Set(rows.map((row) => row.requestId)).size, 24);
  assert.deepEqual(
    [...new Set(rows.map((row) => row.rfpType))].sort(),
    [...rfpRequestTypes].sort(),
  );
  assert.equal(new Set(rows.map((row) => row.employeeId)).size, 3);
  assert.ok(rows.some((row) => row.status === 'outside'));
  assert.ok(rows.some((row) => row.status === 'within'));
  assert.ok(rows.every((row) => row.employeeEmail === 'Simulation only'));
  assert.deepEqual(buildSlaDryRun(3, []), []);
  assert.ok(rows.every((row) => row.rfpNumber.startsWith('UAT-SLA-')));
  const boundary = rows.find((row) => row.amount === 30000);
  assert.equal(boundary?.departmentHead, 'Lower-tier Head');
  assert.equal(rows.find((row) => row.amount === 30000.01)?.departmentHead, 'Upper-tier Head');
});
