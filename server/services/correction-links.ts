import { z } from 'zod';
import { openSealed, randomToken, seal, sha256 } from '../lib/crypto.js';
import { HttpError } from '../lib/http.js';
import type { DatabaseClient } from '../routes/context.js';

const correctionTemplates = ['department_returned', 'finance_returned_to_requestor'];
export const isCorrection = (template: string) => correctionTemplates.includes(template);

type Request = {
  id: string;
  rfp_number: string;
  requestor_email: string;
  final_status: string;
  public_tracking_hash: string | null;
  version: number;
};

export function canSendCorrection(request: Request) {
  return (
    request.final_status === 'Returned to Requestor' &&
    Boolean(request.public_tracking_hash) &&
    z.email().safeParse(request.requestor_email).success
  );
}

function returnDecision(db: DatabaseClient, requestId: string) {
  return db
    .from('approval_logs')
    .select('action,remarks,occurred_at')
    .eq('request_id', requestId)
    .eq('new_status', 'Returned to Requestor')
    .neq('previous_status', 'Returned to Requestor')
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();
}

async function latestCorrection(db: DatabaseClient, requestId: string) {
  const result = await db
    .from('email_notifications')
    .select('id,status,created_at,payload')
    .eq('request_id', requestId)
    .in('template_key', correctionTemplates)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (result.error) throw result.error;
  return result.data;
}

export async function queueCorrectionLink(
  db: DatabaseClient,
  request: Request,
  actorId: string,
  expectedVersion: number,
) {
  if (!canSendCorrection(request) || request.version !== expectedVersion) {
    throw new HttpError(
      409,
      'Inspect the request again. Only a current return with a registered requestor can receive a correction link.',
    );
  }
  const [decision, previous] = await Promise.all([
    returnDecision(db, request.id),
    latestCorrection(db, request.id),
  ]);
  if (decision.error) throw decision.error;
  const returned = decision.data;
  if (!returned?.remarks?.trim()) {
    throw new HttpError(
      409,
      'No return instructions were found. Check the decision history before sending.',
    );
  }
  if (previous && Date.parse(previous.created_at) >= Date.parse(returned.occurred_at)) {
    if (['queued', 'retry', 'sending'].includes(previous.status)) {
      throw new HttpError(
        409,
        'A correction email is already pending. Check its delivery status before sending another.',
      );
    }
    if (
      previous.payload?.correctionRequestedBy &&
      Date.now() - Date.parse(previous.created_at) < 60_000
    ) {
      throw new HttpError(
        409,
        'A replacement was just requested. Wait a minute and inspect again.',
      );
    }
  }

  // Concurrent clicks for the same prior notification share a unique queue key.
  const job = await db
    .from('email_notifications')
    .insert({
      request_id: request.id,
      template_key:
        returned.action === 'Finance Member Returned to Requestor'
          ? 'finance_returned_to_requestor'
          : 'department_returned',
      recipient_email: request.requestor_email,
      subject: request.rfp_number + ' correction link',
      payload: {
        remarks: returned.remarks,
        correctionRequestedBy: actorId,
        correctionVersion: request.version,
      },
      deduplication_key: [
        request.id,
        'correction-link',
        request.version,
        previous?.id || 'first',
      ].join(':'),
    })
    .select('id')
    .single();
  if (job.error?.code === '23505')
    throw new HttpError(409, 'A correction email was already requested. Inspect again.');
  if (job.error) throw job.error;
  return job.data.id;
}

type CorrectionJob = {
  id: string;
  created_at: string;
  recipient_email: string;
  payload: Record<string, unknown>;
};

/** The worker owns the claimed job. Never send a correction email before its
 * single-use credential is saved, even when a cron run races a return. */
export async function prepareCorrectionLink(
  db: DatabaseClient,
  request: Request,
  job: CorrectionJob,
) {
  if (
    !canSendCorrection(request) ||
    request.requestor_email.toLowerCase() !== job.recipient_email.toLowerCase() ||
    (job.payload.correctionVersion != null && job.payload.correctionVersion !== request.version)
  )
    return null;
  const [latest, decision] = await Promise.all([
    latestCorrection(db, request.id),
    returnDecision(db, request.id),
  ]);
  if (decision.error) throw decision.error;
  if (
    latest?.id !== job.id ||
    !decision.data ||
    Date.parse(job.created_at) < Date.parse(decision.data.occurred_at)
  )
    return null;

  const sealed = job.payload.resubmissionTokenCiphertext;
  if (typeof sealed === 'string') {
    const prior = openSealed(sealed);
    const existing = await db
      .from('requestor_resubmission_tokens')
      .select('id')
      .eq('request_id', request.id)
      .eq('token_hash', sha256(prior))
      .is('used_at', null)
      .is('revoked_at', null)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) return prior;
  }
  const token = randomToken();
  const tokenHash = sha256(token);
  const inserted = await db
    .from('requestor_resubmission_tokens')
    .insert({
      request_id: request.id,
      token_hash: tokenHash,
      expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
    })
    .select('created_at')
    .single();
  if (inserted.error) throw inserted.error;
  const revoked = await db
    .from('requestor_resubmission_tokens')
    .update({ revoked_at: new Date().toISOString() })
    .eq('request_id', request.id)
    .neq('token_hash', tokenHash)
    .lte('created_at', inserted.data.created_at)
    .is('used_at', null)
    .is('revoked_at', null);
  if (revoked.error) throw revoked.error;
  const saved = await db
    .from('email_notifications')
    .update({
      payload: {
        ...job.payload,
        correctionVersion: request.version,
        resubmissionTokenCiphertext: seal(token),
      },
    })
    .eq('id', job.id)
    .eq('status', 'sending')
    .select('id')
    .single();
  if (saved.error) throw saved.error;
  return token;
}
