import { useState } from 'react';
import { Download } from 'lucide-react';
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
const FIRST_REPORT_YEAR = 2000;
const yearOptions = Array.from(
  { length: currentPeriod.year - FIRST_REPORT_YEAR + 1 },
  (_, index) => currentPeriod.year - index,
);

type MonthlyRfpReportDownloadProps = {
  month: number;
  year: number;
  onPeriodChange: (month: number, year: number) => void;
};

export function MonthlyRfpReportDownload({
  month,
  year,
  onPeriodChange,
}: MonthlyRfpReportDownloadProps) {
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
    <div
      className="flex min-w-0 flex-wrap items-center gap-2"
      aria-label="Monthly RFP report download"
    >
      <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-slate-500">
        <span>Month</span>
        <select
          id="monthly-rfp-report-month"
          className="input !min-h-11 !w-auto min-w-32 !py-1 !pl-2 !pr-8"
          value={month}
          onChange={(event) => onPeriodChange(Number(event.target.value), year)}
          aria-label="Report month"
          title="Choose report month"
        >
          {monthOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex min-w-0 items-center gap-2 text-xs font-medium text-slate-500">
        <span>Year</span>
        <select
          id="monthly-rfp-report-year"
          className="input !min-h-11 !w-auto min-w-24 !py-1 !pl-2 !pr-8"
          value={year}
          onChange={(event) => onPeriodChange(month, Number(event.target.value))}
          aria-label="Report year"
          title="Choose report year"
        >
          {yearOptions.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <Button
        variant="secondary"
        disabled={downloading}
        onClick={() => void downloadReport()}
        title="Download RFP requests PDF for the selected month and year"
      >
        <Download size={16} className={downloading ? 'animate-pulse' : ''} />
        {downloading ? 'Preparing…' : 'PDF'}
      </Button>
      {error && (
        <span role="alert" className="max-w-56 text-xs text-red-600">
          {error}
        </span>
      )}
      {message && (
        <span role="status" className="text-xs font-medium text-emerald-700">
          {message}
        </span>
      )}
    </div>
  );
}
