import { useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { Button } from '../../components/ui';
import { get } from '../../lib/api';
import { currentManilaMonthYear } from '../../../shared/utils/manila-month';
import { buildMonthlyRfpReportPdf, type MonthlyRfpReport } from './monthly-report-pdf';

const currentPeriod = currentManilaMonthYear();
const monthOptions = Array.from({ length: 12 }, (_, index) => ({
  value: index + 1,
  label: new Intl.DateTimeFormat('en-PH', { month: 'long' }).format(
    new Date(Date.UTC(2026, index, 15, 12)),
  ),
}));
const yearOptions = Array.from(
  { length: Math.max(1, currentPeriod.year - 2019) },
  (_, index) => currentPeriod.year - index,
);

export function MonthlyRfpReportDownload() {
  const [month, setMonth] = useState(currentPeriod.month);
  const [year, setYear] = useState(currentPeriod.year);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const downloadReport = async () => {
    setDownloading(true);
    setError('');
    setMessage('');
    try {
      const report = await get<MonthlyRfpReport>(
        'monitoring/monthly-report?month=' + month + '&year=' + year,
      );
      const pdf = buildMonthlyRfpReportPdf(report);
      const url = URL.createObjectURL(pdf);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'rfp-requests-' + year + '-' + String(month).padStart(2, '0') + '.pdf';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMessage(
        report.rows.length === 1
          ? 'Downloaded a report with 1 RFP request.'
          : 'Downloaded a report with ' + report.rows.length + ' RFP requests.',
      );
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Could not generate the monthly RFP report.',
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-labelledby="monthly-rfp-report-title">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#173f6b]">
          <FileText size={20} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <p className="eyebrow">Monthly reporting</p>
          <h3 id="monthly-rfp-report-title" className="mt-1 text-base font-semibold text-slate-900">
            Download RFP requests report
          </h3>
          <p className="mt-1 text-sm leading-5 text-slate-500">
            Choose a month and year to download a PDF showing each requestor, the RFP request type,
            and the request details for that period.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,0.7fr)_auto] sm:items-end">
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-600">Month</span>
          <select
            className="input"
            value={month}
            onChange={(event) => setMonth(Number(event.target.value))}
          >
            {monthOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-semibold text-slate-600">Year</span>
          <select
            className="input"
            value={year}
            onChange={(event) => setYear(Number(event.target.value))}
          >
            {yearOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <Button disabled={downloading} onClick={() => void downloadReport()}>
          <Download size={16} className={downloading ? 'animate-pulse' : ''} />
          {downloading ? 'Preparing PDF...' : 'Download PDF'}
        </Button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm font-medium text-emerald-700">
          {message}
        </p>
      )}
    </section>
  );
}
