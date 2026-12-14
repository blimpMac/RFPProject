import { financeEmailCategory } from '../constants/finance-email-types.js';
import type { rfpRequestTypes } from '../constants/request-types.js';
import { logisticsApprovalPosition, isLogisticsDepartment } from './logistics-approval.js';
import {
  addManilaBusinessDays,
  isWithinManilaBusinessDaySla,
  manilaBusinessDaysElapsed,
} from '../utils/finance-review-sla.js';

type RequestType = (typeof rfpRequestTypes)[number];
type Scenario = readonly [
  department: string,
  rfpType: RequestType,
  payee: string,
  purpose: string,
  amount: number,
  elapsed: number,
  urgency?: 'Emergency',
];

// Illustrative business transactions. Never insert into payable requests or audit logs.
const scenarios: Scenario[] = [
  ["Logistics","Trade Suppliers","Fleetline Parts Trading","PO-261115: replacement brake pads, oil filters and fan belts for two delivery trucks.",28740,1],
  ["Logistics","Kaliwaan Suppliers","Westbridge Tire Center","Cash-on-delivery settlement for four 215/75R17.5 truck tires, including fitting and balancing.",30000,3],
  ["Logistics","Subcon Payment Request","Ridgeway Hauling Services","Progress billing for transport and unloading of LV switchgear at the Laguna project site.",46500,4],
  ["Logistics","TPC Request","Harborcrest Freight Services","Third-party cargo handling, forklift rental and delivery coordination for incoming materials.",52800,2],
  ["Production","Manpower Agency Payments","Summit Workforce Services","Weekly manpower billing for panel assembly, wiring and fabrication crew, November 16–21.",93680,5],
  ["Sales","Reimbursement","Sales Account Coordinator","Reimbursement for client site visits, expressway tolls, parking and transportation.",4635.75,1],
  ["HR","Opex - non PO transactions","Cedar Occupational Health","Annual physical examination package for production and warehouse personnel.",22400,3],
  ["Project Management","Cash Advance (CA)","Site Project Engineer","Mobilization allowance for commissioning crew travel, meals and lodging in Batangas.",24500,2],
  ["Inventory Management","Revolving Fund (RF)","Warehouse Fund Custodian","Replenishment of warehouse operating fund for packaging, labels and handling supplies.",18000,4],
  ["Project Management","CA Liquidation","Field Service Engineer","Liquidation of site commissioning travel advance; transportation, accommodation and meal receipts attached.",19385.5,1],
  ["Finance","RF Liquidation","Finance Fund Custodian","Settlement of petty cash expenses for courier, bank charges and office supplies.",7826.25,3],
  ["Procurement","Trade Suppliers","Meridian Copper and Electrical Supply","PO-261132: copper busbars, insulators and terminal blocks for MCC fabrication.",184560,6],
  ["Production","Kaliwaan Suppliers","Eastbay Sheet Metal Supply","Urgent COD purchase of galvanized sheets for enclosure fabrication against confirmed production schedule.",48750,1,"Emergency"],
  ["Project Management","Subcon Payment Request","Crestview Electrical Installation","Second progress billing for cable pulling, glanding and termination at warehouse expansion project.",278400,4],
  ["Tender Management","TPC Request","Axis Compliance Services","Third-party inspection and technical compliance documentation for switchgear bid submission.",36750,2],
  ["Production","Manpower Agency Payments","Primefield Industrial Staffing","Manpower service invoice for welding, grinding and final assembly shifts, November 23–28.",74620,3],
  ["Logistics","Reimbursement","Fleet Dispatch Coordinator","Fuel, toll and parking reimbursement for inter-warehouse deliveries and site material transfer.",11847.8,5],
  ["IT","Opex - non PO transactions","Nexus Network Solutions","Replacement managed switch, patch panel and network troubleshooting for office and warehouse.",28480,2],
  ["Logistics","Cash Advance (CA)","Fleet Operations Supervisor","Travel and loading advance for long-haul delivery team assigned to Cebu distribution route.",58500,4],
  ["Sales","Revolving Fund (RF)","Sales Office Fund Custodian","Replenishment for client documentation, local transportation and approved representation expenses.",20000,1],
  ["Logistics","CA Liquidation","Dispatch Operations Officer","Liquidation of freight mobilization advance with fuel, toll and lodging expense receipts.",29999.99,3],
  ["Inventory Management","RF Liquidation","Warehouse Fund Custodian","Settlement of warehouse revolving fund for packing materials, minor repairs and courier charges.",15642.4,2],
  ["Marketing","Reimbursement","Marketing Coordinator","Reimbursement for trade exhibit transport, printed collateral and local installation supplies.",9850.5,4],
  ["Executives","Opex - non PO transactions","Lakeshore Corporate Services","Quarterly business registration, notarization and regulatory documentation services.",68500,1],
  ["Logistics","TPC Request","Coastline Cargo Services","Additional vehicle and lifting service for delivery of control panels to Cavite; final invoice balance.",30000.01,2],
  ["Project Management","Cash Advance (CA)","Commissioning Team Lead","Field allowance for three technicians supporting energized equipment commissioning.",32750,3,"Emergency"],
  ["Production","Manpower Agency Payments","Horizon Industrial Services","Labor services for busbar punching, bending and quality inspection during month-end production.",102960,2],
  ["Procurement","Trade Suppliers","Apex Cable and Controls Trading","PO-261149: control cable, cable glands and industrial relays for panel production.",126840,5],
];

export type SlaReviewer = { id: string; name: string; allowedTypes: string[] | null };
export type SlaHead = { department: string; position: number; name: string };

export function buildSlaPresentation(
  targetBusinessDays: number,
  reviewers: SlaReviewer[],
  heads: SlaHead[] = [],
) {
  if (!reviewers.length) return [];
  const normalized = (value: string) => value.trim().toLowerCase();
  return scenarios
    .map(([department, rfpType, payee, purpose, amount, elapsed, urgency], index) => {
      const serial = String(index + 1).padStart(4, '0');
      const key = 'presentation-' + serial;
      const submittedAt = addManilaBusinessDays('2026-11-16T01:15:00.000Z', index % 11);
      const receivedAt = addManilaBusinessDays(submittedAt, (index % 3) + 1);
      const approvedAt = addManilaBusinessDays(receivedAt, elapsed);
      const category = financeEmailCategory(rfpType);
      const eligible = reviewers.filter((reviewer) => reviewer.allowedTypes?.includes(category));
      // An email preference is not approval permission: unmatched requests may be
      // picked up by a Finance reviewer from the shared work queue.
      const employee = eligible.length
        ? eligible[index % eligible.length]
        : reviewers[index % reviewers.length];
      const tier = isLogisticsDepartment(department) ? logisticsApprovalPosition(amount) : null;
      const head = heads.find(
        (item) =>
          normalized(item.department) === normalized(department) &&
          item.position === (tier ?? 1),
      );
      return {
        approvalId: key + '-approval',
        requestId: key,
        rfpNumber: 'RFP-P-2026-' + serial,
        company: index % 3 === 0
          ? 'Greenmetal Electric Manufacturing Corp.'
          : 'Greenlight Power Inc.',
        department,
        rfpType,
        requestType: urgency || 'Regular',
        payee,
        purpose,
        amount,
        departmentHead: head?.name || (tier
          ? 'Logistics Head — tier ' + tier
          : department + ' Head'),
        headAssigned: Boolean(head),
        submittedAt,
        employeeId: 'presentation-' + employee.id,
        employeeName: employee.name,
        employeeEmail: 'Presentation record',
        notificationRecipients: eligible.map((reviewer) => reviewer.name),
        receivedAt,
        approvedAt,
        deadlineAt: addManilaBusinessDays(receivedAt, targetBusinessDays),
        elapsedBusinessDays: manilaBusinessDaysElapsed(receivedAt, approvedAt),
        status: isWithinManilaBusinessDaySla(receivedAt, approvedAt, targetBusinessDays)
          ? ('within' as const)
          : ('outside' as const),
      };
    })
    .sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt));
}
