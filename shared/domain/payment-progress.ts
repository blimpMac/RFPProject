export const paymentStages = [
  'For Deposit',
  'Deposited',
  'For Release',
  'Collected',
  'For Funding',
  'With Signatory Concerns',
] as const;
export type PaymentStage = (typeof paymentStages)[number];
export type PaymentEvent = { stage: PaymentStage; at: string; by: string; explanation?: string };
export const isReleaseStage = (status: string) =>
  ['Check Approval', 'Awaiting Signatory', 'Check Releasing'].includes(status);
export function nextStages(current?: PaymentStage) {
  const common: PaymentStage[] = [
    'For Deposit',
    'For Release',
    'For Funding',
    'With Signatory Concerns',
  ];
  if (current === 'Deposited' || current === 'Collected') return [];
  if (current === 'For Deposit')
    return ['Deposited', 'For Funding', 'With Signatory Concerns'] as PaymentStage[];
  if (current === 'For Release')
    return ['Collected', 'For Funding', 'With Signatory Concerns'] as PaymentStage[];
  return common.filter((s) => s !== current);
}
export function readyToRelease(history: PaymentEvent[]) {
  return ['Deposited', 'Collected'].includes(history.at(-1)?.stage || '');
}
export function recordStage(
  history: PaymentEvent[],
  stage: PaymentStage,
  by: string,
  at: string,
  due?: string | null,
  explanation = '',
) {
  if (!nextStages(history.at(-1)?.stage).includes(stage))
    throw new Error('Refresh and select a valid next status.');
  const late = due && Date.parse(at) > Date.parse(due);
  if (late && !explanation.trim()) throw new Error('Explain the SLA delay before saving.');
  return [...history, { stage, at, by, explanation: explanation.trim() || undefined }];
}

// Project only status and time for the private requestor link. Processing
// notes, internal explanations and employee identifiers stay in Finance.
export function trackingEvents(events: unknown): Pick<PaymentEvent, 'stage' | 'at'>[] {
  if (!Array.isArray(events)) return [];
  return events
    .filter(
      (item) =>
        item &&
        paymentStages.includes(item.stage) &&
        typeof item.at === 'string' &&
        Number.isFinite(Date.parse(item.at)),
    )
    .map(({ stage, at }) => ({ stage, at }));
}

// Payment milestones refine Check Approval until release or payment supersedes them.
export function currentPaymentStage(status: string, events: unknown) {
  return isReleaseStage(status) ? trackingEvents(events).at(-1)?.stage : undefined;
}
