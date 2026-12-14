import { logisticsApprovalPosition, isLogisticsDepartment } from './logistics-approval.js';
import {
  addManilaBusinessDays,
  isWithinManilaBusinessDaySla,
  manilaBusinessDaysElapsed,
} from '../utils/finance-review-sla.js';
import type { rfpRequestTypes } from '../constants/request-types.js';

type RequestType = (typeof rfpRequestTypes)[number];

type Scenario = {
  department: string;
  rfpType: RequestType;
  payee: string;
  purpose: string;
  amount: number;
  finance: 0 | 1 | 2;
  elapsed: number;
  urgency?: 'Emergency';
};

// Fictional business scenarios, not submitted requests or real employee performance.
const scenarios: Scenario[] = [
  { department: 'Logistics', rfpType: 'Trade Suppliers', payee: 'Demo Fleet Parts Trading', purpose: 'Brake pads and filters for two delivery trucks', amount: 28450, finance: 0, elapsed: 1 },
  { department: 'Logistics', rfpType: 'Kaliwaan Suppliers', payee: 'Demo Industrial Tire Supply', purpose: 'Replacement tires, cash on delivery', amount: 30000, finance: 1, elapsed: 3 },
  { department: 'Logistics', rfpType: 'Subcon Payment Request', payee: 'Demo Regional Hauling Services', purpose: 'Transport of switchgear to a project site', amount: 30000.01, finance: 2, elapsed: 4 },
  { department: 'Logistics', rfpType: 'TPC Request', payee: 'Demo Freight Coordination', purpose: 'Third-party trucking and handling request', amount: 48750, finance: 0, elapsed: 2 },
  { department: 'Production', rfpType: 'Manpower Agency Payments', payee: 'Demo Industrial Staffing', purpose: 'Weekly contract labor for panel assembly', amount: 86400, finance: 1, elapsed: 5 },
  { department: 'Sales', rfpType: 'Reimbursement', payee: 'Demo Sales Coordinator', purpose: 'Client site visit transportation and parking', amount: 3260.5, finance: 2, elapsed: 1 },
  { department: 'HR', rfpType: 'Opex - non PO transactions', payee: 'Demo Workplace Clinic', purpose: 'Annual employee medical examination billing', amount: 19500, finance: 0, elapsed: 3 },
  { department: 'Project Management', rfpType: 'Cash Advance (CA)', payee: 'Demo Site Engineer', purpose: 'Advance for commissioning travel and meals', amount: 18000, finance: 1, elapsed: 2 },
  { department: 'Inventory Management', rfpType: 'Revolving Fund (RF)', payee: 'Demo Warehouse Custodian', purpose: 'Warehouse petty cash replenishment', amount: 15000, finance: 2, elapsed: 4 },
  { department: 'Project Management', rfpType: 'CA Liquidation', payee: 'Demo Field Engineer', purpose: 'Liquidation of site testing travel expenses', amount: 12780, finance: 0, elapsed: 1 },
  { department: 'Finance', rfpType: 'RF Liquidation', payee: 'Demo Finance Custodian', purpose: 'Liquidation of office revolving fund expenses', amount: 8640.75, finance: 1, elapsed: 3 },
  { department: 'Procurement', rfpType: 'Trade Suppliers', payee: 'Demo Electrical Components', purpose: 'Busbar copper and insulation materials', amount: 165800, finance: 2, elapsed: 6 },
  { department: 'Production', rfpType: 'Kaliwaan Suppliers', payee: 'Demo Metal Fabrication Supply', purpose: 'Emergency sheet metal delivery', amount: 42500, finance: 0, elapsed: 1, urgency: 'Emergency' },
  { department: 'Project Management', rfpType: 'Subcon Payment Request', payee: 'Demo Electrical Installation', purpose: 'Progress billing for cable termination works', amount: 234500, finance: 1, elapsed: 4 },
  { department: 'Tender Management', rfpType: 'TPC Request', payee: 'Demo Technical Services', purpose: 'Third-party testing support for tender compliance', amount: 32500, finance: 2, elapsed: 2 },
  { department: 'Production', rfpType: 'Manpower Agency Payments', payee: 'Demo Skilled Workforce Agency', purpose: 'Overtime labor billing for fabrication team', amount: 67200, finance: 0, elapsed: 3 },
  { department: 'Logistics', rfpType: 'Reimbursement', payee: 'Demo Delivery Coordinator', purpose: 'Toll fees, fuel and parking for deliveries', amount: 9650.25, finance: 1, elapsed: 5 },
  { department: 'IT', rfpType: 'Opex - non PO transactions', payee: 'Demo Office Network Solutions', purpose: 'Replacement network switch and maintenance', amount: 27600, finance: 2, elapsed: 2 },
  { department: 'Logistics', rfpType: 'Cash Advance (CA)', payee: 'Demo Fleet Supervisor', purpose: 'Inter-island delivery travel and loading expenses', amount: 52000, finance: 0, elapsed: 4 },
  { department: 'Sales', rfpType: 'Revolving Fund (RF)', payee: 'Demo Sales Custodian', purpose: 'Sales office field expense revolving fund', amount: 20000, finance: 1, elapsed: 1 },
  { department: 'Logistics', rfpType: 'CA Liquidation', payee: 'Demo Dispatch Officer', purpose: 'Liquidation of freight, fuel and lodging advance', amount: 29999.99, finance: 2, elapsed: 3 },
  { department: 'Inventory Management', rfpType: 'RF Liquidation', payee: 'Demo Warehouse Custodian', purpose: 'Liquidation of packaging and warehouse supplies', amount: 14375.5, finance: 0, elapsed: 2 },
  { department: 'Marketing', rfpType: 'Reimbursement', payee: 'Demo Marketing Coordinator', purpose: 'Exhibition materials and local transport', amount: 7850, finance: 1, elapsed: 4 },
  { department: 'Executives', rfpType: 'Opex - non PO transactions', payee: 'Demo Corporate Services', purpose: 'Quarterly compliance and business registration fees', amount: 56000, finance: 2, elapsed: 1 },
];

export type SlaReviewer = { id: string; name: string };
export type SlaHead = { department: string; position: number; name: string };

export function buildSlaDryRun(
  targetBusinessDays: number,
  reviewers: SlaReviewer[],
  heads: SlaHead[] = [],
) {
  if (!reviewers.length) return [];
  const normalized = (value: string) => value.toLowerCase().trim();
  return scenarios.map((scenario, index) => {
    const key = 'UAT-SLA-' + String(index + 1).padStart(3, '0');
    const submittedAt = new Date(Date.UTC(2026, 10, 2 + (index % 12), 1)).toISOString();
    const receivedAt = addManilaBusinessDays(submittedAt, index % 3);
    const approvedAt = addManilaBusinessDays(receivedAt, scenario.elapsed);
    const employee = reviewers[index % reviewers.length];
    const tier = isLogisticsDepartment(scenario.department)
      ? logisticsApprovalPosition(scenario.amount)
      : null;
    const head = heads.find(
      (item) => normalized(item.department) === normalized(scenario.department) &&
        item.position === (tier ?? 1),
    );
    return {
      ...scenario,
      company: index % 3 === 0 ? 'Greenmetal Electric Manufacturing Corp.' : 'Greenlight Power Inc.',
      requestType: scenario.urgency || 'Regular',
      departmentHead: head?.name || (tier
        ? 'Unassigned Logistics tier ' + tier + ' (simulated)'
        : 'Demo ' + scenario.department + ' Head'),
      submittedAt,
      approvalId: key + '-approval',
      requestId: key,
      rfpNumber: key,
      employeeId: 'uat-finance-' + employee.id,
      employeeName: employee.name,
      employeeEmail: 'Simulation only',
      receivedAt,
      approvedAt,
      deadlineAt: addManilaBusinessDays(receivedAt, targetBusinessDays),
      elapsedBusinessDays: manilaBusinessDaysElapsed(receivedAt, approvedAt),
      status: isWithinManilaBusinessDaySla(receivedAt, approvedAt, targetBusinessDays)
        ? ('within' as const)
        : ('outside' as const),
    };
  }).sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt));
}
