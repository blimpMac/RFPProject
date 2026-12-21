import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import './finance-sla-layout.css';

export type FinanceSlaEntry = {
  approvalId: string;
  requestId: string | null;
  rfpNumber: string;
  amount: number | string | null;
  employeeId: string | null;
  employeeName: string | null;
  employeeEmail: string | null;
  receivedAt: string | null;
  approvedAt: string;
  deadlineAt: string | null;
  elapsedBusinessDays: number | null;
  status: 'within' | 'outside' | 'unmeasurable';
  submittedAt?: string;
  company?: string;
  department?: string;
  rfpType?: string;
  requestType?: string;
  payee?: string;
  purpose?: string;
  departmentHead?: string;
  headAssigned?: boolean;
  notificationRecipients?: string[];
};

type EmployeeSummary = {
  key: string;
  name: string;
  email: string;
  within: number;
  outside: number;
  unmeasurable: number;
  approvedRequests: number;
  approvedAmount: number;
  amountRecords: number;
};

const slaDate = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  timeZone: 'Asia/Manila',
});

const slaTime = new Intl.DateTimeFormat('en-PH', {
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'Asia/Manila',
});

function SlaTimestamp({ value }: { value: string | null }) {
  if (!value) return <span>—</span>;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return <span>—</span>;
  return (
    <time dateTime={value} className="sla-detail-timestamp">
      <span>{slaDate.format(date)}</span>
      <span className="sla-detail-secondary">{slaTime.format(date)}</span>
    </time>
  );
}

function companyLabel(company?: string) {
  if (company === 'Greenlight Power Inc.') return 'Greenlight Power';
  if (company === 'Greenmetal Electric Manufacturing Corp.') return 'Greenmetal Electric';
  return company;
}

function departmentHeadLabel(row: FinanceSlaEntry) {
  if (row.headAssigned !== false) return row.departmentHead || '—';
  const tier = row.departmentHead?.match(/tier ([12])/iu)?.[1];
  return tier ? `Tier ${tier} · unassigned` : 'Unassigned head';
}

const reviewerName = (row: FinanceSlaEntry) =>
  row.employeeName?.trim() || row.employeeEmail?.trim() || 'Unassigned reviewer';

const employeeKey = (row: FinanceSlaEntry) =>
  row.employeeId || row.employeeEmail?.trim().toLowerCase() || reviewerName(row);

const SLA_PAGE_SIZE = 10;

const businessDays = (value: number | null) =>
  value === null ? '—' : `${value} business day${value === 1 ? '' : 's'}`;

export function FinanceSlaSection({
  rows,
  targetBusinessDays,
  presentation = false,
}: {
  rows: FinanceSlaEntry[];
  targetBusinessDays: number;
  presentation?: boolean;
}) {
  const [reviewer, setReviewer] = useState('');
  const [page, setPage] = useState(1);
  const reviewerOptions = useMemo(
    () =>
      [...new Map(rows.map((row) => [employeeKey(row), reviewerName(row)]))].sort((a, b) =>
        a[1].localeCompare(b[1]),
      ),
    [rows],
  );
  const selectedReviewer = reviewerOptions.some(([id]) => id === reviewer) ? reviewer : '';
  const filteredRows = useMemo(
    () => rows.filter((row) => !selectedReviewer || employeeKey(row) === selectedReviewer),
    [rows, selectedReviewer],
  );
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / SLA_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRows = filteredRows.slice(
    (currentPage - 1) * SLA_PAGE_SIZE,
    currentPage * SLA_PAGE_SIZE,
  );
  const employees = useMemo(() => {
    const grouped = new Map<string, EmployeeSummary>();
    for (const row of filteredRows) {
      const key = employeeKey(row);
      const current = grouped.get(key) || {
        key,
        name: reviewerName(row),
        email: row.employeeEmail || '',
        within: 0,
        outside: 0,
        unmeasurable: 0,
        approvedRequests: 0,
        approvedAmount: 0,
        amountRecords: 0,
      };
      if (row.status === 'within') current.within += 1;
      else if (row.status === 'outside') current.outside += 1;
      else current.unmeasurable += 1;
      grouped.set(key, current);
    }
    // Rows arrive newest-first. Keep only the latest Finance approval per RFP so
    // re-approvals do not double-count the request amount.
    const latestApprovalByRequest = new Map<string, FinanceSlaEntry>();
    for (const row of rows) {
      const requestKey = row.requestId || row.approvalId;
      if (!latestApprovalByRequest.has(requestKey)) latestApprovalByRequest.set(requestKey, row);
    }
    for (const row of latestApprovalByRequest.values()) {
      const key = employeeKey(row);
      const employee = grouped.get(key);
      if (!employee) continue;
      employee.approvedRequests += 1;
      const amount =
        typeof row.amount === 'number'
          ? row.amount
          : row.amount === null || row.amount === ''
            ? Number.NaN
            : Number(
                String(row.amount)
                  .replace(/,/g, '')
                  .replace(/^₱\\s*/, ''),
              );
      if (Number.isFinite(amount)) {
        employee.approvedAmount += amount;
        employee.amountRecords += 1;
      }
    }
    return [...grouped.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [rows, filteredRows]);

  const formatAmount = (amount: number) =>
    new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount);

  const totals = useMemo(
    () =>
      employees.reduce(
        (total, employee) => ({
          within: total.within + employee.within,
          outside: total.outside + employee.outside,
          unmeasurable: total.unmeasurable + employee.unmeasurable,
        }),
        { within: 0, outside: 0, unmeasurable: 0 },
      ),
    [employees],
  );
  const measured = totals.within + totals.outside;
  const compliance = measured ? Math.round((totals.within / measured) * 100) : 0;

  return (
    <div className="space-y-5">
      <section className="card space-y-4 p-5 sm:p-6">
        {presentation && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
            Illustrative records only. No actual Finance approvals are recorded yet. The amounts and
            approval timings are fictional, not employee performance or payment authorizations.
          </p>
        )}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="text-lg font-semibold">Finance employee SLA performance</h3>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              The {targetBusinessDays}-business-day target starts at the latest Department approval
              handoff. Non-working days are excluded.
            </p>
          </div>
          <label className="flex flex-col gap-1 text-xs font-semibold text-slate-500">
            Processed by
            <select
              className="input min-w-48"
              value={selectedReviewer}
              onChange={(event) => {
                setReviewer(event.target.value);
                setPage(1);
              }}
            >
              <option value="">All Finance reviewers</option>
              {reviewerOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Measured approvals" value={measured} detail="Within or outside SLA" />
          <Metric
            label="Within SLA"
            value={totals.within}
            detail="Approved on or before deadline"
          />
          <Metric label="Outside SLA" value={totals.outside} detail="Approved after deadline" />
          <Metric
            label="Compliance rate"
            value={measured ? `${compliance}%` : '—'}
            detail={`${totals.unmeasurable} missing handoff timestamp${totals.unmeasurable === 1 ? '' : 's'}`}
          />
        </div>
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <h3 className="font-semibold">Breakdown by Finance employee</h3>
          <p className="mt-1 text-xs text-slate-500">
            Approval counts and the latest approved value per unique request.
          </p>
        </div>
        {employees.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-left text-sm">
              <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/70">
                <tr>
                  <th className="px-5 py-3 font-semibold">Finance employee</th>
                  <th className="px-4 py-3 text-center font-semibold">Within SLA</th>
                  <th className="px-4 py-3 text-center font-semibold">Outside SLA</th>
                  <th className="px-4 py-3 text-center font-semibold">Measured total</th>
                  <th className="px-4 py-3 text-right font-semibold">Compliance</th>
                  <th className="px-5 py-3 text-right font-semibold">Approved amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {employees.map((employee) => {
                  const total = employee.within + employee.outside;
                  const rate = total ? Math.round((employee.within / total) * 100) : 0;
                  return (
                    <tr key={employee.key}>
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-800 dark:text-slate-100">
                          {employee.name}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500">{employee.email || '—'}</p>
                        {employee.unmeasurable > 0 && (
                          <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                            {employee.unmeasurable} not measurable
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-center tabular-nums">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                          {employee.within} / {total}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                        {employee.outside}
                      </td>
                      <td className="px-4 py-3 text-center tabular-nums">{total}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {total ? `${rate}%` : '—'}
                      </td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums">
                        {employee.amountRecords ? formatAmount(employee.approvedAmount) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            No completed Finance member approvals have been recorded yet.
          </p>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-700">
          <h3 className="font-semibold">Request-level SLA details</h3>
          <p className="mt-1 text-xs text-slate-500">
            {presentation
              ? 'Illustrative requests · Notification matches only; no emails sent.'
              : 'Approval events without a recorded handoff are excluded from SLA compliance.'}
          </p>
        </div>
        {filteredRows.length ? (
          <div className="sla-detail-layout">
            <table
              role="table"
              aria-label="Request-level SLA details"
              className={
                presentation ? 'sla-detail-table sla-detail-table-expanded' : 'sla-detail-table'
              }
            >
              <thead
                role="rowgroup"
                className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500 dark:bg-slate-800/70"
              >
                <tr role="row">
                  <th role="columnheader" scope="col">
                    RFP #
                  </th>
                  {presentation && (
                    <>
                      <th role="columnheader" scope="col">
                        Department / approver
                      </th>
                      <th role="columnheader" scope="col">
                        Request type
                      </th>
                      <th role="columnheader" scope="col" className="sla-detail-memo">
                        Payee / memo
                      </th>
                      <th role="columnheader" scope="col">
                        Amount
                      </th>
                    </>
                  )}
                  <th role="columnheader" scope="col">
                    Finance employee
                  </th>
                  {presentation && (
                    <th role="columnheader" scope="col">
                      Eligible email alerts
                    </th>
                  )}
                  <th role="columnheader" scope="col">
                    Received by Finance
                  </th>
                  <th role="columnheader" scope="col">
                    Approved at
                  </th>
                  <th
                    role="columnheader"
                    scope="col"
                    aria-label="Elapsed (business days)"
                    title="Elapsed (business days)"
                    className="sla-detail-days-heading"
                  >
                    <span>Business</span>
                    <span>days</span>
                  </th>
                  <th role="columnheader" scope="col">
                    SLA result
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup" className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleRows.map((row) => (
                  <tr key={row.approvalId} role="row">
                    <td
                      role="cell"
                      data-label="RFP #"
                      className="sla-detail-reference font-semibold"
                    >
                      {row.rfpNumber}
                    </td>
                    {presentation && (
                      <>
                        <td role="cell" data-label="Department / approver">
                          <p className="font-medium">{row.department}</p>
                          {row.company && (
                            <p className="sla-detail-secondary" title={row.company}>
                              <span aria-hidden="true">{companyLabel(row.company)}</span>
                              <span className="sr-only">{row.company}</span>
                            </p>
                          )}
                          <p
                            className={
                              row.headAssigned === false
                                ? 'sla-detail-head text-amber-700 dark:text-amber-300'
                                : 'sla-detail-head'
                            }
                            title={row.departmentHead}
                          >
                            {departmentHeadLabel(row)}
                          </p>
                        </td>
                        <td role="cell" data-label="Request type">
                          {row.rfpType}
                          <p className="sla-detail-secondary">{row.requestType}</p>
                        </td>
                        <td role="cell" data-label="Payee / memo">
                          <p className="font-medium">{row.payee}</p>
                          <p className="sla-detail-memo-text">{row.purpose}</p>
                        </td>
                        <td
                          role="cell"
                          data-label="Amount"
                          className="sla-detail-amount tabular-nums"
                        >
                          {formatAmount(Number(row.amount))}
                        </td>
                      </>
                    )}
                    <td role="cell" data-label="Finance employee">
                      <p className="font-medium">{reviewerName(row)}</p>
                      {row.employeeEmail && (
                        <p className="sla-detail-secondary">{row.employeeEmail}</p>
                      )}
                    </td>
                    {presentation && (
                      <td role="cell" data-label="Eligible email alerts">
                        {row.notificationRecipients?.length ? (
                          row.notificationRecipients.join(', ')
                        ) : (
                          <span
                            className="sla-detail-secondary"
                            title="No assigned Finance Members"
                          >
                            Unassigned
                          </span>
                        )}
                      </td>
                    )}
                    <td role="cell" data-label="Received by Finance" className="tabular-nums">
                      <SlaTimestamp value={row.receivedAt} />
                    </td>
                    <td role="cell" data-label="Approved at" className="tabular-nums">
                      <SlaTimestamp value={row.approvedAt} />
                    </td>
                    <td role="cell" data-label="Elapsed (business days)" className="tabular-nums">
                      <span aria-label={businessDays(row.elapsedBusinessDays)}>
                        {row.elapsedBusinessDays ?? '—'}
                      </span>
                    </td>
                    <td role="cell" data-label="SLA result">
                      <SlaStatus status={row.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-8 text-center text-sm text-slate-500">
            There are no Finance approval records to display.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-5 py-3 text-sm dark:border-slate-700">
          <span aria-live="polite" className="text-slate-500">
            {filteredRows.length
              ? `${(currentPage - 1) * SLA_PAGE_SIZE + 1}–${Math.min(currentPage * SLA_PAGE_SIZE, filteredRows.length)} of ${filteredRows.length}`
              : '0 records'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="focus-ring table-page-button disabled:opacity-40"
              aria-label="Previous SLA page"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span className="text-xs text-slate-500">
              Page {currentPage} of {pageCount}
            </span>
            <button
              type="button"
              className="focus-ring table-page-button disabled:opacity-40"
              aria-label="Next SLA page"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: number | string;
  detail: string;
}) {
  return (
    <article className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 dark:border-slate-700 dark:bg-slate-800/40">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p>
    </article>
  );
}

function SlaStatus({ status }: { status: FinanceSlaEntry['status'] }) {
  const classes = {
    within:
      'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200',
    outside:
      'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200',
    unmeasurable:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200',
  }[status];
  const label = {
    within: 'Within SLA',
    outside: 'Outside SLA',
    unmeasurable: 'Not measurable',
  }[status];
  return (
    <span className={`sla-result-badge rounded-full border font-semibold ${classes}`}>{label}</span>
  );
}
