import { useCallback, useEffect, useRef, useState } from 'react';
import { ClipboardList, Clock3, Database, RefreshCw, ScrollText } from 'lucide-react';
import { DataTable } from '../components/DataTable';
import { Button, Spinner } from '../components/ui';
import { get } from '../lib/api';
import { useAuth } from '../components/AuthProvider';
import { FinanceSlaSection, type FinanceSlaEntry } from '../features/monitoring/FinanceSlaSection';
import { MonthlyRfpReportDownload } from '../features/monitoring/MonthlyRfpReportDownload';
import { currentManilaMonthYear } from '../../shared/utils/manila-month';

const tabs = [
  ['requests', 'Active requests', 'Current RFP workflow records', Database],
  ['forms', 'Form responses', 'Original submitted response data', ClipboardList],
  ['logs', 'Approval log', 'Recorded decisions and status changes', ScrollText],
  ['finance-sla', 'Finance SLA', 'Performance by Finance employee', Clock3],
] as const;
const defaults: Record<string, string[]> = {
  requests: [
    'rfp_number',
    'submitted_at',
    'requestor_name',
    'company',
    'department',
    'supplier_payee',
    'amount',
    'final_status',
  ],
  forms: [
    'source_timestamp',
    'requestor_email',
    'requestor_name',
    'company',
    'department',
    'project_class',
    'rfp_type',
    'supplier_payee',
    'amount',
    'match_status',
  ],
  logs: [
    'occurred_at',
    'rfp_number',
    'action',
    'actor_email',
    'remarks',
    'previous_status',
    'new_status',
  ],
};
type Result = {
  rows: Record<string, unknown>[];
  count: number;
  page: number;
  pageSize: number;
  targetBusinessDays?: number;
  presentationRows?: FinanceSlaEntry[];
};
export function MonitoringPage() {
  const { roles } = useAuth();
  const available = tabs.filter(([key]) => {
    const administrative = roles.some((role) =>
      ['super_administrator', 'administrator'].includes(role),
    );
    if (key === 'forms') return administrative;
    if (key === 'finance-sla')
      return roles.some((role) => ['super_administrator', 'finance_reviewer'].includes(role));
    return true;
  });
  const [tab, setTab] = useState(available[0]?.[0] || 'requests');
  const [slaSource, setSlaSource] = useState<'presentation' | 'actual'>('presentation');
  const canPresent = roles.includes('super_administrator');
  const presentation = canPresent && slaSource === 'presentation';
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [requestPeriod, setRequestPeriod] = useState(() => currentManilaMonthYear());
  const loadSequence = useRef(0);
  const [data, setData] = useState<Result>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>();
  const load = useCallback(() => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    const query = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    if (tab === 'requests') {
      query.set('month', String(requestPeriod.month));
      query.set('year', String(requestPeriod.year));
    }
    return get<Result>(`monitoring/${tab}?${query.toString()}`)
      .then((result) => {
        if (sequence !== loadSequence.current) return;
        setData(result);
        setLastUpdated(new Date());
      })
      .catch((cause) => {
        if (sequence === loadSequence.current) setError(cause.message);
      })
      .finally(() => {
        if (sequence === loadSequence.current) setLoading(false);
      });
  }, [page, pageSize, requestPeriod.month, requestPeriod.year, tab]);
  useEffect(() => {
    void load();
    return () => {
      loadSequence.current += 1;
    };
  }, [load]);

  const loadRequestExportRows = useCallback(async () => {
    const rows: Record<string, unknown>[] = [];
    const exportPageSize = 200;
    for (let exportPage = 1; ; exportPage += 1) {
      const result = await get<Result>(
        `monitoring/requests?page=${exportPage}&pageSize=${exportPageSize}&month=${requestPeriod.month}&year=${requestPeriod.year}`,
      );
      rows.push(...result.rows);
      if (rows.length >= result.count || result.rows.length < exportPageSize) break;
    }
    return rows;
  }, [requestPeriod.month, requestPeriod.year]);
  const change = (key: string) => {
    setTab(key as typeof tab);
    setPage(1);
  };
  return (
    <div className="space-y-5">
      <section className="dashboard-hero">
        <div>
          <p className="eyebrow">Records workspace</p>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">RFP monitor</h2>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">
            Search, inspect, sort, and export the same live records used by the approval workflow.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {lastUpdated && (
            <span className="last-updated">
              <span aria-hidden="true" />
              Updated{' '}
              {lastUpdated.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}
            </span>
          )}
          <Button variant="secondary" disabled={loading} onClick={() => void load()}>
            <RefreshCw className={loading ? 'animate-spin' : ''} size={16} />
            Refresh
          </Button>
        </div>
      </section>

      <div className="workspace-tabs overflow-x-auto">
        <div className="flex min-w-max gap-1 p-1.5">
          {available.map(([key, label, description, Icon]) => (
            <button
              key={key}
              onClick={() => change(key)}
              className={`workspace-tab ${tab === key ? 'workspace-tab-active' : ''}`}
              aria-pressed={tab === key}
            >
              <Icon size={17} />
              <span className="text-left">
                <strong>{label}</strong>
                <small>{description}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
      {loading ? (
        <div className="card p-10 text-center">
          <Spinner />
        </div>
      ) : error ? (
        <p className="rounded bg-red-50 p-4 text-red-700">{error}</p>
      ) : tab === 'finance-sla' ? (
        <div className="space-y-4">
          {canPresent && (
            <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <p className="text-sm text-slate-600 dark:text-slate-300">
                {presentation
                  ? 'Presentation data — illustrative transactions and timings; not actual employee performance or payable requests.'
                  : 'Actual employee performance from recorded approvals.'}
              </p>
              <label className="flex items-center gap-2 text-sm font-medium">
                Data source
                <select
                  className="input w-auto"
                  value={slaSource}
                  onChange={(event) =>
                    setSlaSource(event.target.value === 'actual' ? 'actual' : 'presentation')
                  }
                >
                  <option value="presentation">Presentation</option>
                  <option value="actual">Actual records</option>
                </select>
              </label>
            </div>
          )}
          <FinanceSlaSection
            rows={
              presentation
                ? data?.presentationRows || []
                : ((data?.rows || []) as unknown as FinanceSlaEntry[])
            }
            targetBusinessDays={data?.targetBusinessDays ?? 3}
            presentation={presentation}
          />
        </div>
      ) : (
        <div className={`monitoring-data-table monitoring-data-table-${tab}`}>
          <DataTable
            key={tab}
            rows={data?.rows || []}
            total={data?.count || 0}
            page={page}
            pageSize={pageSize}
            onPage={setPage}
            onPageSize={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            defaultKeys={defaults[tab]}
            title={tabs.find(([key]) => key === tab)?.[1] || tab}
            loadExportRows={tab === 'requests' ? loadRequestExportRows : undefined}
            toolbarActions={
              tab === 'requests' ? (
                <MonthlyRfpReportDownload
                  month={requestPeriod.month}
                  year={requestPeriod.year}
                  onPeriodChange={(month, year) => {
                    setRequestPeriod({ month, year });
                    setPage(1);
                  }}
                />
              ) : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
