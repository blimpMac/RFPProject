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
