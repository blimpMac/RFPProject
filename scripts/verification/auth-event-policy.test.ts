import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldReloadStaffForAuthEvent } from '../../shared/auth-event-policy.ts';

test('same-user Supabase session recovery keeps loaded staff state', () => {
  assert.equal(shouldReloadStaffForAuthEvent('SIGNED_IN', 'user-1', 'user-1'), false);
  assert.equal(shouldReloadStaffForAuthEvent('TOKEN_REFRESHED', 'user-1', 'user-1'), false);
});

test('new users and other auth transitions reload staff state', () => {
  assert.equal(shouldReloadStaffForAuthEvent('SIGNED_IN', 'user-2', 'user-1'), true);
  assert.equal(shouldReloadStaffForAuthEvent('USER_UPDATED', 'user-1', 'user-1'), true);
  assert.equal(shouldReloadStaffForAuthEvent('SIGNED_OUT', null, 'user-1'), true);
  assert.equal(shouldReloadStaffForAuthEvent('SIGNED_IN', 'user-1', null), true);
});
