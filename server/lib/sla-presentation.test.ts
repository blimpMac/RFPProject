import assert from 'node:assert/strict';
import test from 'node:test';
import { rfpRequestTypes } from '../../shared/constants/request-types.js';
import { buildSlaPresentation } from '../../shared/domain/sla-presentation.js';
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

test('presentation contains realistic isolated requests for every configured request type', () => {
  const reviewers = [
    { id: 'A', name: 'Reviewer A', allowedTypes: ['tpc_request', 'manpower_agency', 'opex'] },
    { id: 'B', name: 'Reviewer B', allowedTypes: ['cash_advance', 'revolving_fund'] },
    { id: 'C', name: 'Reviewer C', allowedTypes: null },
  ];
  const rows = buildSlaPresentation(3, reviewers, [
    { department: 'Logistics', position: 1, name: 'Lower-tier Head' },
    { department: 'Logistics', position: 2, name: 'Upper-tier Head' },
  ]);
  assert.equal(rows.length, 28);
  assert.equal(new Set(rows.map((row) => row.requestId)).size, rows.length);
  assert.deepEqual(
    [...new Set(rows.map((row) => row.rfpType))].sort(),
    [...rfpRequestTypes].sort(),
  );
  assert.equal(new Set(rows.map((row) => row.employeeId)).size, 3);
  assert.ok(rows.some((row) => row.status === 'outside'));
  assert.ok(rows.some((row) => row.status === 'within'));
  assert.ok(rows.every((row) => row.rfpNumber.startsWith('RFP-P-')));
  assert.ok(rows.every((row) => !/\b(demo|test|testing|dummy|uat)\b/i.test(row.purpose)));
  assert.ok(rows.every((row) => !row.notificationRecipients.includes('Reviewer C')));
  assert.ok(rows.every((row) => row.amount > 0));
  assert.ok(rows.every((row) => row.submittedAt.startsWith('2026-12-')));
  assert.ok(rows.some((row) => row.payee === 'Schneider Electric Philippines'));
  assert.ok(rows.some((row) => row.payee === '2GO Group, Inc.'));
  assert.deepEqual(buildSlaPresentation(3, []), []);
  assert.equal(rows.find((row) => row.amount === 30000)?.departmentHead, 'Lower-tier Head');
  assert.equal(rows.find((row) => row.amount === 30000.01)?.departmentHead, 'Upper-tier Head');
  for (const row of rows.filter((item) => item.rfpType.includes('Liquidation'))) {
    assert.deepEqual(row.notificationRecipients, ['Reviewer B']);
  }
  for (const row of rows.filter((item) => item.rfpType === 'Trade Suppliers')) {
    assert.deepEqual(row.notificationRecipients, []);
    assert.equal(row.employeeName, 'Unassigned');
  }
});
