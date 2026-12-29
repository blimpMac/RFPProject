// Only informational updates are covered by the original private link.
// Staff work assignments and links requiring requestor action are separate.
const trackedUpdates = new Set([
  'department_rejected',
  'check_released',
  'payment_completed',
  'liquidation_approved',
]);

export function coveredByTrackingEmail(
  template: string,
  recipient: string,
  requestor: string | undefined | null,
) {
  return (
    !!requestor &&
    trackedUpdates.has(template) &&
    recipient.trim().toLowerCase() === requestor.trim().toLowerCase()
  );
}

export function directNotice(template: string) {
  return ['department_approved', 'processing_started', 'payment_progress'].includes(template);
}
