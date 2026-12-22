/** Logistics approval tiers use the amount in PHP; 30,000 is inclusive. */
export const LOGISTICS_APPROVAL_CEILING = 30_000;

export function isLogisticsDepartment(department: string) {
  return ['logistics', 'greenlightlogistics', 'greenmetallogistics'].includes(
    department
      .trim()
      .replace(/ - (Greenlight|GEMCOR)$/iu, '')
      .toLowerCase()
      .replace(/[\s-]+/gu, ''),
  );
}

export function logisticsApprovalPosition(amount: number): 1 | 2 {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new RangeError('A positive request amount is required.');
  }
  return amount <= LOGISTICS_APPROVAL_CEILING ? 1 : 2;
}
