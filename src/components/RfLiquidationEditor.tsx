import { useLayoutEffect, useRef, useState } from 'react';
import {
  Pencil,
  Trash2,
  Plus,
  ChevronRight,
  ArrowLeft,
  Search,
  CircleCheck,
  Wallet,
  ReceiptText,
} from 'lucide-react';
import {
  rfExpenseRowsPerForm,
  rfTotals,
  toCentavos,
  type RfLiquidation,
} from '../../shared/utils/rf-liquidation';
import {
  blankRfExpense,
  blankRfAdvance,
  rfRowHasAnyValue,
  rfExpenseRowComplete,
  rfAdvanceRowComplete,
  RF_MAX_ADVANCE_ROWS,
  type RfExpenseDraftRow,
  type RfAdvanceDraftRow,
} from '../../shared/utils/rf-entry-rows';

type Pending<T> = { row?: T; edit?: { index: number; row: T } };
function unfinished<T extends object>(pending?: Pending<T>) {
  return !!pending?.edit || !!(pending?.row && rfRowHasAnyValue(pending.row));
}
export type RfLiquidationDraft = {
  pendingExpense?: Pending<RfExpenseDraftRow>;
  pendingAdvance?: Pending<RfAdvanceDraftRow>;
  custodianName: string;
  periodCovered: string;
  projectSof: string;
  revolvingFundAmount: string;
  previousReplenishment: string;
  cashOnHandAsOf: string;
  expenses: RfExpenseDraftRow[];
  unliquidatedAdvances: RfAdvanceDraftRow[];
};

export const emptyRfLiquidationDraft = (): RfLiquidationDraft => ({
  custodianName: '',
  periodCovered: '',
  projectSof: '',
  revolvingFundAmount: '',
  previousReplenishment: '',
  cashOnHandAsOf: '',
  expenses: [],
  unliquidatedAdvances: [],
});

const php = (amount: number) =>
  new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' }).format(amount);
const num = (v: string) => Number(v) || 0;

export function normalizeRfDraft(draft: RfLiquidationDraft): RfLiquidation {
  return {
    custodianName: draft.custodianName.trim(),
    periodCovered: draft.periodCovered.trim(),
    projectSof: draft.projectSof.trim(),
    revolvingFundAmount: num(draft.revolvingFundAmount),
    previousReplenishment: num(draft.previousReplenishment),
    cashOnHandAsOf: draft.cashOnHandAsOf,
    expenses: draft.expenses.filter(rfRowHasAnyValue).map((row) => ({
      date: row.date,
      sofNumber: row.sofNumber?.trim().toUpperCase() || undefined,
      invoiceOrNo: row.invoiceOrNo.trim(),
      name: row.name.trim(),
      itemDescription: row.itemDescription.trim(),
      account: row.account.trim(),
      amount: num(row.amount),
    })),
    unliquidatedAdvances: draft.unliquidatedAdvances.filter(rfRowHasAnyValue).map((row) => ({
      date: row.date,
      name: row.name.trim(),
      purpose: row.purpose.trim(),
      amount: num(row.amount),
    })),
  };
}

export function validateRfDraft(draft: RfLiquidationDraft, company = ''): string | null {
  if (unfinished(draft.pendingExpense))
    return 'RF form: Add or clear your unfinished expense, or finish editing it.';
  if (unfinished(draft.pendingAdvance))
    return 'RF form: Add or clear your unfinished advance, or finish editing it.';
  const v = normalizeRfDraft(draft);
  if (!v.custodianName || v.custodianName.split(/\s+/).length < 2)
    return 'RF form: Enter the full first and last name of the custodian.';
  if (!v.periodCovered || !v.projectSof || !v.cashOnHandAsOf)
    return 'RF form: Complete Period Covered, Project/SOF, and Cash On Hand As Of.';
  if (!Number.isFinite(v.revolvingFundAmount) || v.revolvingFundAmount <= 0)
    return 'RF form: Enter a valid positive Revolving Fund Amount.';
  if (!Number.isFinite(v.previousReplenishment) || v.previousReplenishment < 0)
    return 'RF form: Previous replenishment cannot be negative.';
  if (!v.expenses.length) return 'RF form: Enter at least one complete expense row.';
  for (const [i, row] of v.expenses.entries()) {
    if (
      !row.date ||
      !row.invoiceOrNo ||
      !row.name ||
      !row.itemDescription ||
      !row.account ||
      !(row.amount > 0) ||
      !Number.isFinite(row.amount) ||
      Math.abs(toCentavos(row.amount) - row.amount * 100) > 0.00001
    ) {
      return `RF form: Complete all six fields in expense row ${i + 1} (use N/A if no OR number).`;
    }
  }
  for (const [i, row] of v.unliquidatedAdvances.entries()) {
    if (
      !row.date ||
      !row.name ||
      !row.purpose ||
      !(row.amount > 0) ||
      !Number.isFinite(row.amount) ||
      Math.abs(toCentavos(row.amount) - row.amount * 100) > 0.00001
    ) {
      return `RF form: Complete Date, Name, Purpose, and Amount in unliquidated CA row ${i + 1}.`;
    }
  }
  if (
    v.expenses.length > rfExpenseRowsPerForm(company) ||
    v.unliquidatedAdvances.length > RF_MAX_ADVANCE_ROWS
  )
    return 'The RF liquidation exceeds the maximum supported number of entries.';
  return null;
}

type Field<T> = {
  key: keyof T;
  label: string;
  hint?: string;
  type?: 'date' | 'number';
  min?: number;
  max?: number;
};
const expenseFields: Field<RfExpenseDraftRow>[] = [
  { key: 'date', label: 'Expense date', type: 'date' },
  { key: 'invoiceOrNo', label: 'Invoice / OR no.', hint: 'OR no. or N/A', max: 160 },
  { key: 'name', label: 'Name / Payee', hint: 'Supplier or recipient', min: 2, max: 160 },
  {
    key: 'itemDescription',
    label: 'Item description',
    hint: 'What was purchased',
    min: 2,
    max: 280,
  },
  { key: 'sofNumber', label: 'SOF #', hint: 'SOF-12345', min: 0, max: 160 },
  { key: 'account', label: 'Purpose', hint: 'Expense purpose', max: 120 },
  { key: 'amount', label: 'Amount (PHP)', type: 'number', hint: '0.00' },
];
const advanceFields: Field<RfAdvanceDraftRow>[] = [
  { key: 'date', label: 'Advance date', type: 'date' },
  { key: 'name', label: 'Recipient name', hint: 'Who received the cash', min: 2, max: 160 },
  { key: 'purpose', label: 'Purpose', hint: 'What the advance is for', min: 2, max: 180 },
  { key: 'amount', label: 'Amount (PHP)', type: 'number', hint: '0.00' },
];
function EntryPanel<T extends RfExpenseDraftRow | RfAdvanceDraftRow>({
  rows,
  pending = {},
  change,
  blank,
  fields,
  complete,
  limit,
  advance = false,
}: {
  rows: T[];
  pending?: Pending<T>;
  change: (rows: T[], pending: Pending<T>) => void;
  blank: () => T;
  fields: Field<T>[];
  complete: (r: T) => boolean;
  limit: number;
  advance?: boolean;
}) {
  const [review, setReview] = useState(false);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [remove, setRemove] = useState<number>();
  const editor = useRef<HTMLDivElement>(null);
  const label = advance ? 'advance' : 'expense';
  const edit = pending.edit;
  const row = edit?.row ?? pending.row ?? blank();
  const full = rows.length >= limit;
  const showEditor = !review && (!full || !!edit || rfRowHasAnyValue(row));
  const all = rows.map((item, index) => ({ item, index })).reverse();
  const filtered = all.filter(({ item }) =>
    Object.values(item).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const lastPage = Math.max(0, Math.ceil(filtered.length / 5) - 1);
  const current = Math.min(lastPage, page);
  const shown = review
    ? filtered.slice(current * 5, current * 5 + 5)
    : all.slice(0, advance ? 2 : 3);
  // Focus after React commits the new row, before the user can start the next one.
  const refocus = useRef(false);
  useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    editor.current?.querySelector<HTMLInputElement>('input')?.focus();
  });
  function switchView(next: boolean) {
    setReview(next);
    setError('');
    setRemove(undefined);
    setNotice('');
    refocus.current = true;
  }
  function save(nextReview = false) {
    const inputs = Array.from(editor.current?.querySelectorAll('input') ?? []);
    const invalid = fields.findIndex(
      ({ key, min = 1 }, i) => String(row[key]).trim().length < min || !inputs[i]?.validity.valid,
    );
    if (invalid >= 0 || !complete(row)) {
      const i = invalid < 0 ? fields.length - 1 : invalid;
      setError(
        fields[i].type === 'number'
          ? 'Enter a positive amount with up to two decimal places.'
          : 'Complete ' + fields[i].label + (fields[i].min ? ' (at least two characters).' : '.'),
      );
      inputs[i]?.focus();
      return;
    }
    if (!edit && full) {
      setError('Entry limit reached. Remove a row or clear this entry.');
      return;
    }
    const updated = edit ? rows.map((old, i) => (i === edit.index ? row : old)) : [...rows, row];
    change(updated, edit ? { row: pending.row } : {});
    setNotice(
      (advance ? 'Advance' : 'Expense') +
        ' #' +
        ((edit?.index ?? rows.length) + 1) +
        (edit ? ' updated.' : ' added.'),
    );
    setError('');
    setRemove(undefined);
    if (!edit) {
      setQuery('');
      setPage(0);
    }
    setReview(nextReview);
    refocus.current = true;
  }
  const [fromReview, setFromReview] = useState(false);
  return (
    <>
      <div ref={editor} className="rf-pad">
        {review ? (
          <div className="rf-line">
            <label className="rf-find">
              <Search size={17} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search expenses"
                placeholder="Search by payee, OR no. or item"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                  setRemove(undefined);
                }}
              />
            </label>
            <button type="button" onClick={() => switchView(false)}>
              <ArrowLeft size={16} />
              Back to entry
            </button>
          </div>
        ) : (
          <>
            <div className="rf-line">
              <h4>
                {edit
                  ? 'Edit ' + label + ' #' + (edit.index + 1)
                  : full
                    ? 'Entry limit reached'
                    : 'New ' + label + ' #' + (rows.length + 1)}
              </h4>
              <span role="status" className="rf-notice">
                {notice && (
                  <>
                    <CircleCheck size={15} />
                    {notice}
                  </>
                )}
              </span>
            </div>
            {showEditor && (
              <div
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    if (!e.repeat) save(!!edit && fromReview);
                  }
                }}
              >
                <div className={'rf-fields' + (advance ? ' rf-four' : '')}>
                  {fields.map(({ key, label: caption, type, hint, max, min }) => (
                    <label key={String(key)}>
                      {caption}
                      <input
                        className="input"
                        type={type ?? 'text'}
                        value={String(row[key] ?? '')}
                        placeholder={hint}
                        minLength={min}
                        maxLength={max}
                        min={type === 'number' ? '0.01' : undefined}
                        step={type === 'number' ? '0.01' : undefined}
                        inputMode={type === 'number' ? 'decimal' : undefined}
                        onChange={(e) => {
                          const updated = { ...row, [key]: e.target.value };
                          change(
                            rows,
                            edit
                              ? { ...pending, edit: { ...edit, row: updated } }
                              : { row: updated },
                          );
                          setNotice('');
                          setError('');
                        }}
                      />
                    </label>
                  ))}
                </div>
                {error && (
                  <p className="rf-error" role="alert">
                    {error}
                  </p>
                )}
                <div className="rf-line rf-actions">
                  {(edit || rfRowHasAnyValue(row)) && (
                    <button
                      type="button"
                      onClick={() => {
                        change(rows, edit ? { row: pending.row } : {});
                        switchView(!!edit && fromReview);
                      }}
                    >
                      {edit ? 'Cancel edit' : 'Clear entry'}
                    </button>
                  )}
                  <div className="rf-group">
                    <button
                      type="button"
                      className="rf-main"
                      onClick={() => save(!!edit && fromReview)}
                    >
                      {!edit && <Plus size={16} />}
                      {edit
                        ? 'Save changes'
                        : advance
                          ? 'Add advance'
                          : rows.length + 1 === limit
                            ? 'Add expense'
                            : 'Add & next'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
        {review && notice && (
          <p className="rf-notice" role="status">
            {notice}
          </p>
        )}
      </div>
      <div className="rf-history">
        <div className="rf-line">
          <h4>
            {advance ? 'Unliquidated advances' : review ? 'All expenses' : 'Recent expenses'} (
            {review ? filtered.length : shown.length})
          </h4>
          {!advance && !review && !edit && rows.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setPage(0);
                switchView(true);
              }}
            >
              View all {rows.length}
              <ChevronRight size={16} />
            </button>
          )}
        </div>
        {!shown.length && (
          <p className="rf-hint">
            {review
              ? 'No matching expenses.'
              : advance
                ? 'No advances recorded.'
                : 'No expenses recorded.'}
          </p>
        )}
        {shown.map(({ item, index }) => (
          <div className="rf-record" key={index}>
            <div className="rf-info">
              <strong>
                #{index + 1} · {item.name}
              </strong>
              <span>
                {item.date}
                {'invoiceOrNo' in item ? ' · ' + item.invoiceOrNo : ''}
              </span>
            </div>
            <div className="rf-info">
              {'itemDescription' in item ? (
                <>
                  <span>{item.itemDescription}</span>
                  {item.sofNumber && <span>SOF # {item.sofNumber}</span>}
                  {review && <span>{item.account}</span>}
                </>
              ) : (
                <span>{item.purpose}</span>
              )}
            </div>
            <strong className="rf-money">{php(num(item.amount))}</strong>
            {!edit && (
              <div className="rf-group">
                {remove === index ? (
                  <>
                    <button type="button" onClick={() => setRemove(undefined)}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="rf-danger"
                      onClick={() => {
                        change(
                          rows.filter((_, i) => i !== index),
                          pending,
                        );
                        setRemove(undefined);
                        setPage(current);
                        setNotice('Removed ' + label + ' #' + (index + 1) + '.');
                      }}
                    >
                      Remove?
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label={'Edit ' + label + ' ' + (index + 1)}
                      onClick={() => {
                        setFromReview(review);
                        change(rows, { ...pending, edit: { index, row: item } });
                        switchView(false);
                      }}
                    >
                      <Pencil size={15} />
                      Edit
                    </button>
                    <button
                      type="button"
                      className="rf-danger"
                      aria-label={'Remove ' + label + ' ' + (index + 1)}
                      onClick={() => setRemove(index)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
        {review && lastPage > 0 && (
          <div className="rf-line rf-pager">
            <button
              type="button"
              disabled={!current}
              onClick={() => {
                setPage(current - 1);
                setRemove(undefined);
              }}
            >
              Previous
            </button>
            <small>
              Page {current + 1} of {lastPage + 1}
            </small>
            <button
              type="button"
              disabled={current === lastPage}
              onClick={() => {
                setPage(current + 1);
                setRemove(undefined);
              }}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </>
  );
}
export function RfLiquidationEditor({
  value,
  onChange,
  company,
  department,
  requestorName,
}: {
  value: RfLiquidationDraft;
  onChange: (next: RfLiquidationDraft) => void;
  company: string;
  department: string;
  requestorName: string;
}) {
  const capacity = rfExpenseRowsPerForm(company);
  const totals = rfTotals(normalizeRfDraft(value));
  const [advances, setAdvances] = useState(false);
  const [details, setDetails] = useState(
    !value.custodianName ||
      !value.periodCovered ||
      !value.projectSof ||
      !value.revolvingFundAmount ||
      !value.cashOnHandAsOf,
  );
  const expenses = value.expenses.filter(rfRowHasAnyValue);
  const open = value.unliquidatedAdvances.filter(rfRowHasAnyValue);
  const pendingExpense = unfinished(value.pendingExpense);
  const pendingAdvance = unfinished(value.pendingAdvance);
  const detail = (
    key:
      | 'custodianName'
      | 'periodCovered'
      | 'projectSof'
      | 'revolvingFundAmount'
      | 'cashOnHandAsOf'
      | 'previousReplenishment',
    label: string,
    type = 'text',
    placeholder = '',
  ) => (
    <label>
      {label}
      <input
        className="input"
        type={type}
        value={value[key]}
        placeholder={placeholder}
        min={type === 'number' ? (key === 'previousReplenishment' ? 0 : 0.01) : undefined}
        step={type === 'number' ? '0.01' : undefined}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
      />
    </label>
  );
  return (
    <section
      className="rf-editor md:col-span-2"
      aria-label="RF liquidation form"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
    >
      <div className="rf-line rf-heading">
        <div>
          <h3>RF liquidation</h3>
          <p>
            {/gemcor|greenmetal/i.test(company) ? 'GEMCOR' : 'Greenlight'} ·{' '}
            {department || 'Department'} · {value.custodianName || requestorName || 'Custodian'}
          </p>
        </div>
        <button type="button" aria-expanded={details} onClick={() => setDetails(!details)}>
          {details ? 'Hide fund details' : 'Fund details'}
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="rf-details" hidden={!details} onInvalidCapture={() => setDetails(true)}>
        <div className="rf-fields">
          {detail('custodianName', 'Custodian name', 'text', 'First and last name')}
          {detail('periodCovered', 'Period covered', 'text', 'e.g. Dec 1–22, 2026')}
          {detail('projectSof', 'Project / SOF #')}
          {detail('revolvingFundAmount', 'Revolving fund (PHP)', 'number', '0.00')}
          {detail('cashOnHandAsOf', 'Cash on hand as of', 'date')}
          {detail(
            'previousReplenishment',
            'Previous replenishment pending (PHP)',
            'number',
            '0.00 if none',
          )}
        </div>
      </div>
      <dl className="rf-balances" aria-live="polite">
        <div>
          <dt>Revolving fund</dt>
          <dd>{php(totals.revolvingFundAmount)}</dd>
        </div>
        <div>
          <dt>Unliquidated CA</dt>
          <dd>{php(totals.unliquidatedAdvances)}</dd>
        </div>
        <div>
          <dt>Cash on hand</dt>
          <dd>{php(totals.cashOnHand)}</dd>
        </div>
        <div>
          <dt>Replenishment</dt>
          <dd>{php(totals.expenses)}</dd>
        </div>
      </dl>
      <div className="rf-switch" role="group" aria-label="Entry type">
        <button type="button" aria-pressed={!advances} onClick={() => setAdvances(false)}>
          <ReceiptText size={17} />
          Expenses{' '}
          <span>
            {expenses.length}/{capacity}
          </span>
          {pendingExpense && <small>Draft</small>}
        </button>
        <button type="button" aria-pressed={advances} onClick={() => setAdvances(true)}>
          <Wallet size={17} />
          Unliquidated advances{' '}
          <span>
            {open.length}/{RF_MAX_ADVANCE_ROWS}
          </span>
          {pendingAdvance && <small>Draft</small>}
        </button>
      </div>
      {expenses.length > capacity && (
        <p role="alert" className="rf-error">
          This company allows {capacity} expenses. Remove {expenses.length - capacity} before
          submitting.
        </p>
      )}
      {advances ? (
        <EntryPanel
          key="advances"
          advance
          rows={open}
          pending={value.pendingAdvance}
          fields={advanceFields}
          limit={RF_MAX_ADVANCE_ROWS}
          blank={blankRfAdvance}
          complete={rfAdvanceRowComplete}
          change={(unliquidatedAdvances, pendingAdvance) =>
            onChange({ ...value, unliquidatedAdvances, pendingAdvance })
          }
        />
      ) : (
        <EntryPanel
          key="expenses"
          rows={expenses}
          pending={value.pendingExpense}
          fields={expenseFields}
          limit={capacity}
          blank={blankRfExpense}
          complete={rfExpenseRowComplete}
          change={(expenses, pendingExpense) => onChange({ ...value, expenses, pendingExpense })}
        />
      )}
    </section>
  );
}
