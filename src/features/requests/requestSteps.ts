import { isValidSofNumber } from '../../../shared/utils/sof-number';
import { validateRfDraft, type RfLiquidationDraft } from '../../components/RfLiquidationEditor';
import type { CaLiquidationExpense } from '../../components/CaLiquidationEditor';

export const fields = {
  requestorName: 'Requestor full name',
  requestorEmail: 'Requestor email',
  company: 'Company',
  department: 'Department',
  projectClass: 'PRF / SOF #',
  rfpType: 'Payment type',
  requestType: 'Type of request',
  supplierPayee: 'Supplier / Payee',
  amount: 'Amount (PHP)',
  requiredPaymentDate: 'Date needed',
  approvingHead: 'Approving head',
  purposeDescription: 'Purpose / Description',
};
export type RequestFields = Record<keyof typeof fields, string>;
export const sectionFields = {
  requestor: ['requestorName', 'requestorEmail', 'company', 'department'],
  payment: [
    'projectClass',
    'rfpType',
    'requestType',
    'supplierPayee',
    'amount',
    'requiredPaymentDate',
    'approvingHead',
    'purposeDescription',
  ],
} as const;
export type InputStep = 'requestor' | 'payment' | 'liquidation' | 'files';
export type Step = InputStep | 'review';
export type Issues = Partial<Record<keyof RequestFields | 'liquidation' | 'files', string>>;
export function getSteps(kind: string) {
  const steps: { id: InputStep; label: string; title: string; note: string }[] = [
    {
      id: 'requestor',
      label: 'Requestor',
      title: 'Requestor & organization',
      note: 'Name and company',
    },
    { id: 'payment', label: 'Payment', title: 'Payment details', note: 'Payee and amount' },
  ];
  if (kind === 'CA Liquidation' || kind === 'RF Liquidation')
    steps.push({
      id: 'liquidation',
      label: 'Liquidation',
      title: kind,
      note: 'Expenses and balances',
    });
  steps.push({
    id: 'files',
    label: 'Files',
    title: 'Supporting documents',
    note: 'Supporting documents',
  });
  return steps;
}
const validMoney = (value: string, max: number) => {
  const n = Number(value);
  return (
    Number.isFinite(n) && n > 0 && n <= max && Math.abs(n * 100 - Math.round(n * 100)) < 0.00001
  );
};
export function validateStep(
  step: InputStep,
  f: RequestFields,
  rf: RfLiquidationDraft,
  ca: CaLiquidationExpense[],
  files: File[],
): Issues {
  const issues: Issues = {};
  if (step === 'requestor') {
    if (f.requestorName.trim().split(/\s+/u).length < 2)
      issues.requestorName = 'Enter your first and last name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.requestorEmail.trim()))
      issues.requestorEmail = 'Enter a valid email address.';
    if (!f.company) issues.company = 'Choose a company.';
    if (!f.department) issues.department = 'Choose a department.';
    else if (!f.approvingHead)
      issues.department =
        'No active approving head is assigned to this department. Ask an administrator to configure approval routing.';
  }
  if (step === 'payment') {
    if (!isValidSofNumber(f.projectClass)) issues.projectClass = 'Enter PRF-12345 or SOF-12345.';
    if (!f.rfpType) issues.rfpType = 'Choose a payment type.';
    if (!f.requestType) issues.requestType = 'Choose Regular or Emergency.';
    if (!f.supplierPayee.trim()) issues.supplierPayee = 'Enter the supplier or payee.';
    if (f.rfpType !== 'RF Liquidation' && !validMoney(f.amount, 999999999999.99))
      issues.amount = 'Enter a positive amount with up to two decimal places.';
    if (!f.requiredPaymentDate) issues.requiredPaymentDate = 'Choose a date.';
    if (f.purposeDescription.trim().length < 5)
      issues.purposeDescription = 'Describe the payment in at least five characters.';
  }
  if (step === 'liquidation') {
    if (f.rfpType === 'RF Liquidation') {
      const problem = validateRfDraft(rf, f.company);
      if (problem) issues.liquidation = problem;
      else if (
        !validMoney(rf.revolvingFundAmount, 999999999.99) ||
        (Number(rf.previousReplenishment) !== 0 &&
          !validMoney(rf.previousReplenishment, 999999999.99))
      )
        issues.liquidation = 'Check the fund amounts. Use up to two decimal places.';
    } else if (
      !ca.length ||
      ca.some(
        (x) => !x.date || x.description.trim().length < 2 || !validMoney(x.amount, 999999999.99),
      )
    )
      issues.liquidation =
        'Add at least one expense and complete the date, description and positive amount for each item.';
  }
  if (step === 'files') {
    if (!files.length) issues.files = 'Attach at least one external document before continuing.';
    else if (files.some((x) => !x.size || x.name.length > 180))
      issues.files = 'Choose nonempty files with names up to 180 characters.';
    // Signed upload slots are matched by file name.
    else if (new Set(files.map((x) => x.name)).size !== files.length)
      issues.files = 'Two files have the same name. Rename one and attach it again.';
  }
  return issues;
}
