// Only informational updates are covered by the original private link.
// Staff work assignments and links requiring requestor action are separate.
const trackedUpdates = new Set([
  'department_approved',
  'department_rejected',
  'processing_started',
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
