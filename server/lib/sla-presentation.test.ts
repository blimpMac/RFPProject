import assert from 'node:assert/strict';
import test from 'node:test';
import {
  controlledUatRfpNumbers,
  controlledUatRfpFilter,
  isControlledUatRfp,
} from '../domain/uat-reporting.js';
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

test('seeded requests and controlled tests are excluded before SLA reporting', () => {
  const excluded = controlledUatRfpFilter.slice(1, -1).split(',');
  assert.deepEqual(excluded, [...controlledUatRfpNumbers]);
  assert.equal(new Set(excluded).size, excluded.length);
  for (let index = 1; index <= 11; index++) {
    assert.ok(isControlledUatRfp('DEMO-RFP-' + String(index).padStart(3, '0')));
  }
  for (const number of ['RFP-0022', 'CA-0002', 'RF-0005', 'RF-2026-0008', 'RFP-2026-0062']) {
    assert.ok(isControlledUatRfp(number));
  }
});

test('the exclusion list does not hide adjacent or unrelated request numbers', () => {
  for (const number of [
    null,
    undefined,
    'RFP-0021',
    'RF-0004',
    'RF-2026-0020',
    'CA-2026-0011',
    'RFP-2026-0078',
  ]) {
    assert.equal(isControlledUatRfp(number), false);
  }
});

import { cutoff, groups, position } from '../../shared/domain/approval-matrix.js';
import { departmentMatchesCompany } from '../../shared/domain/departments.js';
test('company approval matrix keeps qualified rosters separate and legacy Logistics on GEMCOR', () => {
  const labels = [
    'Finance',
    'Logistics',
    'Inventory - Greenlight',
    'Inventory - GEMCOR',
    'Production - GEMCOR',
  ];
  const matrix = groups({
    labels,
    limits: { 'inventory - gemcor': 15500.75, 'inventory - greenlight': 15500.75 },
    heads: labels.map((department, i) => ({ department, uid: String(i), position: 1 })),
  });
  assert.equal(matrix.length, 4);
  assert.deepEqual(matrix.find((m) => m.name === 'Finance')?.rows, [['0', '0']]);
  assert.deepEqual(matrix.find((m) => m.name === 'Logistics')?.rows, [
    ['1', null],
    [null, null],
  ]);
  assert.deepEqual(matrix.find((m) => m.name === 'Inventory')?.rows, [
    ['3', '2'],
    [null, null],
  ]);
  assert.equal(matrix.find((m) => m.name === 'Inventory')?.limit, 15500.75);
  assert.deepEqual(matrix.find((m) => m.name === 'Production')?.rows, [['4', null]]);
  assert.equal(departmentMatchesCompany('Logistics', 'Greenlight Power Inc.'), false);
  assert.equal(departmentMatchesCompany('Logistics - Greenlight', 'Greenlight Power Inc.'), true);
  assert.equal(
    departmentMatchesCompany('Inventory - Greenlight', 'Greenmetal Electric Manufacturing Corp.'),
    false,
  );
});
test('configured cutoffs are inclusive and zero overrides default tiers', () => {
  assert.equal(position(15500.75, 15500.75), 1);
  assert.equal(position(15500.75, 15500.76), 2);
  assert.equal(cutoff({}, 'Logistics - GEMCOR'), 30000);
  assert.equal(cutoff({ 'logistics - gemcor': 0 }, 'Logistics - GEMCOR'), 0);
  assert.equal(position(0, 30001), 1);
  assert.equal(cutoff({}, 'Sales'), null);
});
