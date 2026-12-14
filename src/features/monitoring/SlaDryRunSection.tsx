import type { buildSlaDryRun } from '../../../shared/domain/sla-dry-run';
import { FinanceSlaSection } from './FinanceSlaSection';

const amount = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' });

export function SlaDryRunSection({
  rows,
  targetBusinessDays,
}: {
  rows: ReturnType<typeof buildSlaDryRun>;
  targetBusinessDays: number;
}) {
  return (
    <div className="space-y-5">
      <section className="card border-amber-300 p-5 dark:border-amber-800">
        <h3 className="text-lg font-semibold">SLA dry run — simulated data only</h3>
        <p className="mt-2 text-sm leading-6 text-slate-500">
          {rows.length} fictional requests use the current Finance reviewers and configured heads
          where available. All 11 RFP types, both urgency types and the Logistics threshold are
          represented. Simulated timing and amounts are not actual employee performance. No requests
          are submitted, payable or emailed.
        </p>
      </section>
      <FinanceSlaSection rows={rows} targetBusinessDays={targetBusinessDays} />
      <section className="card overflow-hidden">
        <h3 className="px-5 py-4 font-semibold">Dry-run request register</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1180px] text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-800">
              <tr>
                {[
                  'Test reference',
                  'Company / department',
                  'Request type',
                  'Payee / purpose',
                  'Amount',
                  'Department head',
                  'Finance reviewer',
                  'SLA',
                ].map((label) => (
                  <th key={label} className="px-4 py-3 font-semibold">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((row) => (
                <tr key={row.requestId}>
                  <td className="px-4 py-3 font-semibold">{row.rfpNumber}</td>
                  <td className="px-4 py-3">
                    {row.department}
                    <p className="text-xs text-slate-500">{row.company}</p>
                  </td>
                  <td className="px-4 py-3">
                    {row.rfpType}
                    <p className="text-xs text-slate-500">{row.requestType}</p>
                  </td>
                  <td className="px-4 py-3">
                    {row.payee}
                    <p className="text-xs text-slate-500">{row.purpose}</p>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums">
                    {amount.format(row.amount)}
                  </td>
                  <td className="px-4 py-3">{row.departmentHead}</td>
                  <td className="px-4 py-3">{row.employeeName}</td>
                  <td className="px-4 py-3">
                    {row.status === 'within' ? 'Within' : 'Outside'} ({row.elapsedBusinessDays}d)
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
