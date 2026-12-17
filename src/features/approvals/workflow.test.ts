import assert from 'node:assert/strict';
import test from 'node:test';
import { financeActionOptions } from './workflow';

test('check approval and older open releases offer one confirmation', () => {
  for (const status of [
    'Check Approval',
    'Awaiting Signatory',
    'Check Releasing',
    'Check Released',
    'Payment Released',
  ]) {
    assert.deepEqual(
      financeActionOptions(status).map((option) => option.value),
      ['confirm_check_release'],
    );
  }
  for (const status of [
    'Pending Finance Review',
    'Documentation Required',
    'Paid',
    'Liquidation Complete',
    'Pending Liquidation',
    'Liquidation Submitted',
  ]) {
    assert.ok(!financeActionOptions(status).some((x) => x.value === 'confirm_check_release'));
  }
});
