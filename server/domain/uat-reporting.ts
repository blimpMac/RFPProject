// These records were created as controlled production workflow tests. Keep
// their audit history intact while excluding them from ordinary operations.
export const controlledUatRfpNumbers = [
  // Seeded by the company and demo requests migration.
  ...Array.from({ length: 11 }, (_, i) => 'DEMO-RFP-' + String(i + 1).padStart(3, '0')),
  // Earlier end-to-end runs explicitly marked TEST ONLY on the submitted forms.
  'RFP-0022',
  'RFP-0023',
  'RFP-0024',
  'RFP-0025',
  'RFP-0026',
  'RFP-0027',
  'CA-0001',
  'CA-0002',
  'RF-0005',
  'RF-2026-0008',
  // Controlled workflow tests.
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

// The November 25 UAT run was deleted before its related records were
// excluded. Match only those detached forms and logs, leaving genuine
// unmatched submissions and future references visible.
const detachedFormIds = [
  '42059566-01d1-47c5-94a9-166d3cd4b0d1',
  '0966e616-9106-4383-a0ed-04153b6e4c56',
  '6eb96d40-108a-4cce-b19b-d6a1bfaf2013',
  'fb61be4f-a36e-45f3-a1ce-219dff864ed3',
  '92dd1a81-12eb-42f3-a4cd-2e46e0ca932a',
  'e39bfa9f-300f-46c7-af64-4e6eea8e1ead',
  '69ddc397-361a-4769-9d93-312274a8a277',
  '973beb20-53c8-4e92-9748-6ac07587725d',
  '531cf652-cef4-4bd8-af1c-6383440cc242',
  '66a22fd8-140a-4297-b173-7e83479d84ea',
  '13c6d23c-5c07-42e1-a4f7-886f15fc2e7c',
];
export const detachedUatFormFilter = '(' + detachedFormIds.join(',') + ')';
export const detachedUatLogFilter =
  '(RFP-0029,RFP-0030,RFP-0031,RFP-0032,RFP-0033,RFP-0034,RFP-0035,CA-0003,CA-0004,RF-0006,RF-0007)';
