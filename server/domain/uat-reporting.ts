// These records were created as controlled production workflow tests. Keep
// their audit history intact while excluding them from ordinary operations.
export const controlledUatRfpNumbers = [
  'RFP-2026-0062',
  'RFP-2026-0063',
  'RFP-2026-0064',
  'RFP-2026-0065',
  'RFP-2026-0066',
  'RFP-2026-0067',
  'RFP-2026-0068',
  'RFP-2026-0069',
  'RFP-2026-0070',
  'RFP-2026-0071',
  'RFP-2026-0072',
  'RFP-2026-0073',
  'RFP-2026-0074',
  'RFP-2026-0075',
  'RFP-2026-0076',
  'RFP-2026-0077',
  'CA-2026-0009',
  'CA-2026-0010',
  'RF-2026-0017',
  'RF-2026-0018',
  'RF-2026-0019',
] as const;

export const controlledUatRfpFilter = `(${controlledUatRfpNumbers.join(',')})`;

export const isControlledUatRfp = (rfpNumber: string | null | undefined) =>
  Boolean(rfpNumber && controlledUatRfpNumbers.some((knownNumber) => knownNumber === rfpNumber));
