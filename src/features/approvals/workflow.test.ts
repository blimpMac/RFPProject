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

test('deposit and collection require a dated path with an overdue explanation', async () => {
  const { recordStage, readyToRelease } = await import('../../../shared/domain/payment-progress');
  const at = '2026-12-28T04:00:00Z',
    due = '2026-12-27T04:00:00Z';
  assert.throws(() => recordStage([], 'Deposited', 'staff', at));
  assert.throws(() => recordStage([], 'For Deposit', 'staff', at, due));
  const start = recordStage([], 'For Funding', 'staff', at, due, 'Awaiting bank clearance');
  const delayed = recordStage(start, 'With Signatory Concerns', 'staff', at);
  assert.equal(readyToRelease(delayed), false);
  const transfer = recordStage(delayed, 'For Deposit', 'staff', at);
  assert.equal(readyToRelease(recordStage(transfer, 'Deposited', 'staff', at)), true);
  const pickup = recordStage([], 'For Release', 'staff', at);
  assert.equal(readyToRelease(recordStage(pickup, 'Collected', 'staff', at)), true);
  assert.throws(() => recordStage(pickup, 'Deposited', 'staff', at));
});

test('requestor tracking exposes only valid dated stages without staff emails or delay notes', async () => {
  const { trackingEvents } = await import('../../../shared/domain/payment-progress');
  const at = '2026-12-28T03:57:01Z';
  assert.deepEqual(
    trackingEvents([
      { stage: 'For Funding', at, by: 'staff@example.test', explanation: 'internal' },
      { stage: 'Unknown', at },
      { stage: 'Deposited', at: 'bad' },
      null,
    ]),
    [{ stage: 'For Funding', at }],
  );
  assert.deepEqual(trackingEvents(undefined), []);
});
