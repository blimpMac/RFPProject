import { isLogisticsDepartment } from './logistics-approval.js';

export type Assignment = {
  id: string;
  department: string;
  position: number;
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
  a: Pick<Assignment, 'department' | 'position' | 'finance' | 'includesOther'>,
) {
  if (a.finance)
    return a.includesOther
      ? 'Finance and Other · Finance administration across all departments'
      : 'Finance administration across all departments';
  if (isLogisticsDepartment(a.department))
    return (
      a.department + (a.position === 1 ? ' · Up to and including ₱30,000' : ' · Above ₱30,000')
    );
  return a.department;
}
