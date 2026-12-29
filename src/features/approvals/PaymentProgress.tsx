import { useState } from 'react';
import { CalendarClock, Check } from 'lucide-react';
import { Button } from '../../components/ui';
import { post } from '../../lib/api';
import { manilaDate } from '../../lib/format';
import {
  paymentStages,
  nextStages,
  isReleaseStage,
  type PaymentStage,
} from '../../../shared/domain/payment-progress';
import type { RfpRequest } from '../../types';

export function PaymentProgress({
  request,
  editable,
  refresh,
}: {
  request: RfpRequest;
  editable: boolean;
  refresh: () => Promise<void>;
}) {
  const [stage, setStage] = useState<PaymentStage | ''>('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const history = request.raw_record?.payment_events || [];
  const current = history.at(-1)?.stage;
  const due = request.raw_record?.finance_workflow?.processing_due_at;
  const late = !!due && Date.now() > Date.parse(due);
  const allowed = nextStages(current);
  const open = isReleaseStage(request.final_status);
  if (!open && !history.length) return null;
  async function save() {
    setBusy(true);
    setMessage('');
    try {
      await post('finance/progress', {
        requestId: request.id,
        expectedVersion: request.version,
        stage,
        explanation: reason,
      });
      setStage('');
      setReason('');
      await refresh();
      setMessage('Payment status saved.');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to update status.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-900"
      aria-label="Payment progress"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <CalendarClock size={18} />
          Payment progress
        </h3>
        {due && (
          <span className={late && open ? 'text-sm font-semibold text-amber-700' : 'text-sm'}>
            {late && open ? 'Outside SLA · ' : ''}Due {manilaDate(due, true)}
          </span>
        )}
      </div>
      <ol className="my-3 space-y-2 border-l-2 border-emerald-600 pl-4 text-sm">
        {request.raw_record?.finance_workflow?.processing_started_at && (
          <li>
            <strong>Check Approval</strong> ·{' '}
            {manilaDate(request.raw_record.finance_workflow.processing_started_at, true)}
          </li>
        )}
        {history.map((item, i) => (
          <li key={i}>
            <strong>{item.stage}</strong> · {manilaDate(item.at, true)} · {item.by}
            {item.explanation && (
              <p className="mt-1 break-words text-sm">Explanation — {item.explanation}</p>
            )}
          </li>
        ))}
        {request.final_status === 'Paid' && (
          <li>
            <strong>Paid</strong>
            {request.raw_record?.finance_workflow?.payment_completed_at
              ? ' · ' + manilaDate(request.raw_record.finance_workflow.payment_completed_at, true)
              : ''}
          </li>
        )}
      </ol>
      {open && (
        <fieldset disabled={busy || !editable} className="mb-4 min-w-0">
          <legend className="mb-2 text-sm font-semibold">Payment status</legend>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {paymentStages.map((option) => {
              const selected = (stage || current) === option;
              const available = editable && allowed.includes(option);
              const hint =
                option === current
                  ? 'Current'
                  : !available && editable && allowed.length
                    ? option === 'Deposited'
                      ? 'After For Deposit'
                      : option === 'Collected'
                        ? 'After For Release'
                        : 'Unavailable'
                    : '';
              return (
                <label
                  key={option}
                  className={`flex min-h-12 items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${selected ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : available ? 'border-slate-300 bg-white text-slate-800 hover:border-emerald-600' : 'border-slate-200 bg-slate-100 text-slate-600'} ${available ? 'cursor-pointer' : 'cursor-default'}`}
                >
                  <input
                    type="radio"
                    name="payment-stage"
                    aria-label={option}
                    value={option}
                    disabled={!available}
                    checked={selected}
                    className="h-4 w-4 shrink-0 accent-emerald-700"
                    onChange={() => {
                      setStage(option);
                      setMessage('');
                    }}
                  />
                  <span>{option}</span>
                  {hint && <span className="ml-auto text-right text-xs">{hint}</span>}
                </label>
              );
            })}
          </div>
          {editable && !!allowed.length && (
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">
              Saving updates the requestor’s private tracking link with the date and time.
            </p>
          )}
        </fieldset>
      )}
      {editable &&
        open &&
        (allowed.length ? (
          <div className="space-y-3">
            <div className="field">
              <label htmlFor="delay-reason">
                {late ? 'SLA delay explanation *' : 'Notes (optional)'}
              </label>
              <textarea
                id="delay-reason"
                rows={2}
                className="input"
                maxLength={1500}
                required={late}
                value={reason}
                placeholder={
                  late
                    ? 'Explain what delayed this payment and the next step.'
                    : 'Add a note to this status change.'
                }
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                disabled={busy || !stage || !allowed.includes(stage) || (late && !reason.trim())}
                onClick={() => void save()}
              >
                <Check size={16} />
                Save payment status
              </Button>
              <small>Date, time and handler are recorded automatically.</small>
            </div>
          </div>
        ) : (
          <p className="text-sm">An assigned Finance Member can now confirm payment below.</p>
        ))}
      {message && (
        <p className="mt-2 text-sm" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
