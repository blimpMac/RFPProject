import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTransferEmail } from './head-transfer.js';
import { transferScope } from '../../shared/domain/head-transfer.js';
import { handleHeadTransfer } from '../routes/staff/head-transfer.js';
import type { RouteContext } from '../routes/context.js';
const invite = {
  id: 'test',
  department: 'Finance',
  position: 1,
  includesOther: true,
  finance: true,
  recipient: 'new@example.test',
  sender: 'old@example.test',
  expires: '2026-12-29T12:00:00Z',
  needsSetup: false,
};
const url = 'https://example.test/admin/head-transfer#transfer=abc';
test('Finance transfer invitation describes its authority and uses a single review link', () => {
  const r = renderTransferEmail(invite, url);
  assert.ok(r.text.includes('Finance and Other'));
  assert.ok(r.text.includes('administration'));
  assert.ok(r.text.includes('PHT'));
  assert.equal(r.html.split('href=').length, 2);
  assert.ok(r.html.includes(url));
  assert.ok(!renderTransferEmail(invite, url, true).text.includes('approval authority'));
});
test('transfer scopes preserve company and Logistics tiers, and escape dynamic HTML', () => {
  const a = { ...invite, department: 'Logistics', finance: false, includesOther: false };
  assert.match(transferScope(a), /including ₱30,000/);
  assert.match(transferScope({ ...a, position: 2 }), /Above ₱30,000/);
  assert.equal(
    transferScope({ ...a, department: 'Inventory Management - GEMCOR' }),
    'Inventory Management - GEMCOR',
  );
  assert.ok(
    !renderTransferEmail({ ...a, department: '<script>bad</script>' }, url).html.includes(
      '<script>',
    ),
  );
});
test('transfer preview uses only a hashed credential and does not expose staff IDs', async () => {
  const token = 'q'.repeat(43);
  const fake = {
    event: { httpMethod: 'POST', body: JSON.stringify({ action: 'inspect', token }) },
    route: 'head-transfer',
    db: {
      rpc: async (name: string, args: Record<string, string>) => {
        assert.equal(name, 'handle_head_transfer');
        assert.equal(args.p_action, 'inspect');
        assert.match(args.p_digest, /^[a-f0-9]{64}$/);
        assert.ok(!JSON.stringify(args).includes(token));
        return { data: { ...invite, userId: 'hidden' }, error: null };
      },
    },
  } as unknown as RouteContext;
  const result = await handleHeadTransfer(fake);
  assert.deepEqual(JSON.parse(result?.body ?? '{}'), { ok: true, invite });
});
test('opening an invitation does not grant a role and only POST can submit a decision', async () => {
  const fake = { event: { httpMethod: 'GET' }, route: 'head-transfer' } as RouteContext;
  await assert.rejects(() => handleHeadTransfer(fake), /Method not allowed/);
  assert.equal(await handleHeadTransfer({ ...fake, route: 'profile/name' }), undefined);
});
