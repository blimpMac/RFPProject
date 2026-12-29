import { useEffect, useState } from 'react';
import { ListFilter, Search } from 'lucide-react';
import { rfpRequestTypes } from '../../../shared/constants/request-types';
import { Button } from '../../components/ui';
export const emptyFilters = {
  paymentType: '',
  search: '',
  limitToMonth: false,
  column: 'requestor_name',
  value: '',
};
export type Filters = typeof emptyFilters;
export function filterQuery(filter: Filters) {
  const query = new URLSearchParams();
  if (filter.paymentType) query.set('paymentType', filter.paymentType);
  if (filter.search.trim()) query.set('search', filter.search.trim());
  if (filter.value) {
    query.set('column', filter.column);
    query.set('value', filter.value);
  }
  return query;
}
export function RecordFilters({
  filter,
  onChange,
  forms,
}: {
  filter: Filters;
  onChange: (filter: Filters) => void;
  forms: boolean;
}) {
  const [draft, setDraft] = useState(filter);
  const search = draft.search.trim();
  useEffect(() => {
    if (search === filter.search) return;
    const timer = window.setTimeout(() => onChange({ ...filter, search }), 350);
    return () => window.clearTimeout(timer);
  }, [search, filter, onChange]);
  return (
    <form
      className="card flex flex-wrap items-end gap-3 p-4"
      aria-label="Filter records"
      onSubmit={(e) => {
        e.preventDefault();
        onChange({ ...draft, search });
      }}
    >
      <div className="field min-w-0 flex-1 basis-52">
        <label htmlFor="payment-filter">Payment type</label>
        <select
          id="payment-filter"
          className="input"
          value={draft.paymentType}
          onChange={(e) => {
            const next = { ...draft, paymentType: e.target.value };
            setDraft(next);
            onChange({ ...next, search });
          }}
        >
          <option value="">All payment types</option>
          <option value="all-ca">All CA and CA Liquidation</option>
          {rfpRequestTypes.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
      </div>
      <div className="field min-w-0 flex-[2_1_18rem]">
        <label htmlFor="record-search">Search all records</label>
        <div className="relative">
          <Search
            size={17}
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            id="record-search"
            type="search"
            className="input !pl-10"
            maxLength={160}
            autoComplete="off"
            placeholder="Reference, name, payee, status…"
            value={draft.search}
            onChange={(e) => setDraft({ ...draft, search: e.target.value })}
          />
        </div>
      </div>
      {forms && (
        <>
          <div className="field min-w-0 flex-1 basis-36">
            <label htmlFor="column-filter">Filter column</label>
            <select
              id="column-filter"
              className="input"
              value={draft.column}
              onChange={(e) => setDraft({ ...draft, column: e.target.value })}
            >
              {Object.entries({
                requestor_name: 'Requestor',
                requestor_email: 'Email',
                company: 'Company',
                department: 'Department',
                project_class: 'PRF / SOF #',
                supplier_payee: 'Supplier / Payee',
                match_status: 'Match status',
                purpose_description: 'Purpose',
              }).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field min-w-0 flex-1 basis-36">
            <label htmlFor="column-value">Contains</label>
            <input
              id="column-value"
              className="input"
              value={draft.value}
              onChange={(e) => setDraft({ ...draft, value: e.target.value })}
              placeholder="Enter a value"
            />
          </div>
        </>
      )}
      <Button type="submit">
        <ListFilter size={16} />
        Apply
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          setDraft(emptyFilters);
          onChange(emptyFilters);
        }}
      >
        Clear
      </Button>
      {filter.search && !forms && (
        <label className="flex w-full items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="h-4 w-4 accent-emerald-700"
            checked={draft.limitToMonth}
            onChange={(e) => {
              const limitToMonth = e.target.checked;
              setDraft({ ...draft, limitToMonth });
              onChange({ ...filter, limitToMonth });
            }}
          />
          Limit search to the selected month
        </label>
      )}
    </form>
  );
}
