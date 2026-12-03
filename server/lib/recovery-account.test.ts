import assert from 'node:assert/strict';
import test from 'node:test';
import { findMatchingAuthAccount } from './recovery-account.ts';

test('recovery matches the canonical Auth address case-insensitively', () => {
  const account = { id: 'staff-1', email: ' Finance.User@Example.com ' };
  assert.equal(findMatchingAuthAccount([account], 'finance.user@example.com'), account);
});

test('recovery requires an exact Auth email match', () => {
  const accounts = [{ id: 'staff-1', email: 'person@example.com' }];
  assert.equal(findMatchingAuthAccount(accounts, 'other@example.com'), null);
});
