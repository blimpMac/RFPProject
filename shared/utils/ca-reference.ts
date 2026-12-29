export const validCaReference = (value: string) =>
  /^CA-(?:[0-9]{4}-)?[0-9]{4,}$/.test(value.trim().toUpperCase());
export const cashAdvanceType = 'Cash Advance (CA)';
export const caLiquidationType = 'CA Liquidation';
