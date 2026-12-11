import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMonthlyRfpReportPdf,
  type MonthlyRfpReport,
} from './monthly-report-pdf.ts';

function request(index: number) {
  return {
    rfp_number: 'RFP-2026-' + String(index).padStart(4, '0'),
    submitted_at: '2026-12-11T02:00:00.000Z',
    requestor_name: 'Requestor ' + index,
    requestor_email: 'requestor' + index + '@example.com',
    company: 'Greenlight Power Inc.',
    department: 'Sales',
    rfp_type: index % 2 ? 'Trade Suppliers' : 'Reimbursement',
    supplier_payee: 'Supplier ' + index,
    amount: 1234.5,
    final_status: 'Pending Department Approval',
  };
}

test('monthly RFP PDF contains the reporting month, requestors, request types and summary', async () => {
  const report: MonthlyRfpReport = {
    month: 12,
    year: 2026,
    timezone: 'Asia/Manila',
    count: 2,
    rows: [request(1), request(2)],
  };
  const blob = buildMonthlyRfpReportPdf(report, new Date('2026-12-11T02:00:00.000Z'));
  const content = await blob.text();

  assert.equal(blob.type, 'application/pdf');
  assert.match(content, /^%PDF-1\.4/u);
  assert.match(content, /MONTHLY RFP REQUEST REPORT/u);
  assert.match(content, /December 2026/u);
  assert.match(content, /Trade Suppliers/u);
  assert.match(content, /Reimbursement/u);
  assert.match(content, /Requestor 1/u);
  assert.match(content, /TOTAL REQUESTS/u);
  assert.match(content, /TOTAL REQUESTED AMOUNT/u);
  assert.match(content, /xref/u);
  assert.match(content, /%%EOF/u);
});

test('monthly RFP PDF creates additional pages instead of dropping later requests', async () => {
  const rows = Array.from({ length: 50 }, (_, index) => request(index + 1));
  const report: MonthlyRfpReport = {
    month: 12,
    year: 2026,
    timezone: 'Asia/Manila',
    count: rows.length,
    rows,
  };
  const content = await buildMonthlyRfpReportPdf(report).then((blob) => blob.text());

  assert.match(content, /Page 1 of 3/u);
  assert.match(content, /Page 2 of 3/u);
  assert.match(content, /Page 3 of 3/u);
  assert.match(content, /RFP-2026-0050/u);
});

test('monthly RFP PDF clearly reports an empty month', async () => {
  const report: MonthlyRfpReport = {
    month: 12,
    year: 2026,
    timezone: 'Asia/Manila',
    count: 0,
    rows: [],
  };
  const content = await buildMonthlyRfpReportPdf(report).then((blob) => blob.text());

  assert.match(content, /No submitted RFP requests were found for this month/u);
  assert.match(content, /No requests were submitted during this reporting period/u);
});
