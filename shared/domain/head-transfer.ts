import { isLogisticsDepartment } from './logistics-approval.js';

export type Assignment = {
  id: string;
  department: string;
  position: number;
  cutoff?: number | null;
  finance: boolean;
  includesOther: boolean;
  reviews: number;
};
export type TransferEvent = {
  id: string;
  assignment_id: string;
  department: string;
  tier: number;
  finance: boolean;
  recipient: string;
  sender_email: string;
  state: string;
  created_at: string;
  expires_at: string;
  ended_at: string | null;
};
export type TransferList = { assignments: Assignment[]; history: TransferEvent[] };
export type TransferInvite = Omit<Assignment, 'reviews'> & {
  sender: string;
  recipient: string;
  expires: string;
  needsSetup: boolean;
};
export function transferScope(
  a: Pick<Assignment, 'department' | 'position' | 'cutoff' | 'finance' | 'includesOther'>,
) {
  if (a.finance)
    return a.includesOther
      ? 'Finance and Other · Finance administration across all departments'
      : 'Finance administration across all departments';
  const amount = a.cutoff ?? (isLogisticsDepartment(a.department) ? 30000 : 0);
  if (amount)
    return (
      a.department +
      (a.position === 1 ? ' · Up to and including ₱' : ' · Above ₱') +
      amount.toLocaleString('en-PH')
    );
  return a.department;
}
