import assert from 'node:assert/strict';
import test from 'node:test';
import { assertRecipientsAccepted } from './delivery.ts';

test('accepts intended mailboxes case-insensitively', () => {
  assert.doesNotThrow(() =>
    assertRecipientsAccepted(
      { accepted: ['staff@example.com', { address: 'alerts@example.com' }] },
      ['Staff <STAFF@example.com>', 'alerts@example.com'],
    ),
  );
});

test('rejects a partially accepted message when the staff recipient was rejected', () => {
  assert.throws(
    () =>
      assertRecipientsAccepted(
        { accepted: ['alerts@example.com'], rejected: ['staff@example.com'] },
        ['staff@example.com', 'alerts@example.com'],
      ),
    /did not accept all intended recipients/u,
  );
});

test('rejects when an intended process mailbox was not accepted', () => {
  assert.throws(
    () =>
      assertRecipientsAccepted({ accepted: ['staff@example.com'] }, [
        'staff@example.com',
        'alerts@example.com',
      ]),
    /did not accept all intended recipients/u,
  );
});

test('rejects missing or malformed SMTP delivery results', () => {
  assert.throws(() => assertRecipientsAccepted(undefined, ['staff@example.com']));
  assert.throws(() => assertRecipientsAccepted({ accepted: [] }, ['staff@example.com']));
});
