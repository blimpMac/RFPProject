import { z } from 'zod';
import type { TransferInvite } from '../../../shared/domain/head-transfer.js';
import { sendTransferEmail } from '../../email/head-transfer.js';
import { buildRecoveryUrl } from '../../email/recovery-template.js';
import { flushEmailQueueForRequest, isEmailDeliveryConfigured } from '../../email/service.js';
import { requireStaff } from '../../lib/auth.js';
import { clientHash, randomToken, seal, sha256 } from '../../lib/crypto.js';
import { ensureMethod, HttpError, json, readJson } from '../../lib/http.js';
import type { RouteHandler } from '../context.js';

const code = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const input = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('send'),
    assignment: z.uuid(),
    email: z.string().trim().toLowerCase().pipe(z.email().max(160)),
    replaces: z.uuid().optional(),
    confirmed: z.literal(true),
  }),
  z.object({ action: z.literal('cancel'), id: z.uuid() }),
]);
const response = z.object({
  action: z.enum(['inspect', 'setup', 'accept', 'decline']),
  token: code,
  fullName: z.string().trim().min(2).max(100).optional(),
});
type ServerInvite = TransferInvite & { userId: string | null };
export const handleHeadTransfer: RouteHandler = async ({ db, event, route, config }) => {
  if (route !== 'profile/transfers' && route !== 'head-transfer') return;
  async function call<T>(action: string, params: Record<string, unknown>) {
    const { error, data } = await db.rpc('handle_head_transfer', { p_action: action, ...params });
    if (error) {
      if (error.code === 'P0001') throw new HttpError(409, error.message);
      throw new HttpError(
        503,
        'Role transfer is temporarily unavailable. Reload your profile and check the latest status.',
      );
    }
    return data as T;
  }
  if (route === 'profile/transfers') {
    ensureMethod(event, 'GET', 'POST');
    const staff = await requireStaff(event, ['super_administrator', 'department_approver']);
    const actor = { p_actor: staff.user.id };
    if (event.httpMethod === 'GET')
      return json(200, { ok: true, ...(await call<object>('list', actor)) });
    const body = input.parse(readJson(event));
    if (body.action === 'cancel') {
      await call('cancel', { ...actor, p_id: body.id });
      return json(200, { ok: true });
    }
    if (!isEmailDeliveryConfigured())
      throw new HttpError(503, 'Email delivery is unavailable. No invitation was sent.');
    const token = randomToken();
    const invite = await call<ServerInvite>('prepare', {
      ...actor,
      p_assignment: body.assignment,
      p_recipient: body.email,
      p_digest: sha256(token),
      p_id: body.replaces ?? null,
    });
    try {
      const url = new URL('/admin/head-transfer', config.SITE_URL);
      url.hash = new URLSearchParams({ transfer: token }).toString();
      await sendTransferEmail(invite, url.toString());
    } catch {
      await call('failed', { ...actor, p_id: invite.id });
      throw new HttpError(
        503,
        'The transfer email could not be delivered. Your role has not changed.',
      );
    }
    await call('delivered', { ...actor, p_id: invite.id });
    return json(200, { ok: true });
  }
  ensureMethod(event, 'POST');
  const body = response.parse(readJson(event));
  const proof = { p_digest: sha256(body.token) };
  if (body.action === 'decline') {
    await call('decline', proof);
    return json(200, { ok: true });
  }
  const invite = await call<ServerInvite>('inspect', proof);
  if (body.action === 'inspect') {
    const visible = { ...invite, userId: undefined };
    return json(200, { ok: true, invite: visible });
  }
  if (body.action === 'setup') {
    if (!invite.needsSetup)
      throw new HttpError(409, 'This account is already verified. Sign in to continue.');
    if (!isEmailDeliveryConfigured()) throw new HttpError(503, 'Email delivery is unavailable.');
    const limit = await db.rpc('record_submission_attempt', {
      p_client_hash: clientHash('head-setup:' + invite.recipient),
      p_window_minutes: 60,
      p_max_attempts: 4,
    });
    if (limit.error || !limit.data)
      throw new HttpError(429, 'Please wait before requesting another setup email.');
    const generated = await db.auth.admin.generateLink({
      type: 'invite',
      email: invite.recipient,
      options: {
        redirectTo: new URL('/reset-password', config.SITE_URL).toString(),
        data: { full_name: body.fullName || invite.recipient.split('@')[0] },
      },
    });
    if (
      generated.error ||
      !generated.data.properties?.hashed_token ||
      !generated.data.user ||
      (invite.userId && invite.userId !== generated.data.user.id) ||
      generated.data.user.email?.toLowerCase() !== invite.recipient
    )
      throw new HttpError(
        409,
        'Setup could not start. Reload the invitation or use your existing login.',
      );
    try {
      await sendTransferEmail(
        invite,
        buildRecoveryUrl(generated.data.properties.hashed_token, 'invite'),
        true,
      );
    } catch {
      throw new HttpError(503, 'Account setup email could not be delivered. Please try again.');
    }
    return json(200, { ok: true });
  }
  const staff = await requireStaff(event, ['finance_reviewer', 'department_approver'], {
    allowUnassigned: true,
  });
  if (
    !staff.user.email_confirmed_at ||
    staff.user.email?.toLowerCase() !== invite.recipient ||
    staff.user.id !== invite.userId
  )
    throw new HttpError(403, 'Sign in with the invited, verified work email to accept.');
  const links: Record<string, { digest: string; sealed: string }> = {};
  // The database locks and rechecks the exact department and tier. A new
  // pending request without a prepared credential rolls the handoff back.
  for (let start = 0; ; start += 500) {
    const rows = await db
      .from('rfp_requests')
      .select('id')
      .in(
        'normalized_department',
        invite.includesOther
          ? [invite.department.toLowerCase(), 'other']
          : [invite.department.toLowerCase()],
      )
      .eq('final_status', 'Pending Department Approval')
      .order('id')
      .range(start, start + 499);
    if (rows.error) throw new HttpError(503, 'Could not check pending reviews. Try again.');
    for (const row of rows.data) {
      const token = randomToken();
      links[row.id] = { digest: sha256(token), sealed: seal(token) };
    }
    if (rows.data.length < 500) break;
  }
  const handoff = await call<{ refreshed: string[] }>('accept', {
    ...proof,
    p_actor: staff.user.id,
    p_links: links,
    p_hours: config.REVIEW_TOKEN_HOURS,
  });
  // The durable queue handles further deliveries and retries.
  await Promise.allSettled(
    handoff.refreshed.slice(0, 3).map((id) => flushEmailQueueForRequest(id)),
  );
  return json(200, { ok: true, count: handoff.refreshed.length });
};
