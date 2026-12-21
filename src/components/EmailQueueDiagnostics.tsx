import { useState } from 'react';
import { MailCheck, RefreshCw, Send } from 'lucide-react';
import { get, post } from '../lib/api';
import { Button, Spinner } from './ui';

type EmailJob = {
  template_key: string;
  recipient_email: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
  sent_at: string | null;
  last_error: string | null;
};
type Diagnostics = {
  reference: string;
  status: string;
  notifications: EmailJob[];
  correction?: { recipient: string; version: number } | null;
};
type RetryResult = {
  reference: string;
  sent: number;
  retrying: number;
  failed: number;
  regeneratedReview?: boolean;
};

export function EmailQueueDiagnostics() {
  const [reference, setReference] = useState('');
  const [results, setResults] = useState<Diagnostics>();
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function inspect() {
    if (loading) return;
    setResults(undefined);
    setNotice('');
    const value = reference.trim().toUpperCase();
    if (!/^(?:(?:RFP|CA|RF)-\d{4}-\d{4,}|(?:RFP|CA|RF)-\d{4,})$/i.test(value)) {
      setError('Enter a valid reference, such as RFP-2026-0001, CA-2026-0001, or RF-2026-0001.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      setResults(await get<Diagnostics>(`email-queue?rfpNumber=${encodeURIComponent(value)}`));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to read email queue.');
    } finally {
      setLoading(false);
    }
  }
  async function sendCorrection() {
    if (!results?.correction || loading) return;
    const { reference: number, correction } = results;
    if (
      !window.confirm(
        'Send a new correction link for ' +
          number +
          ' to ' +
          correction.recipient +
          '? This replaces any previous link. The new link is valid once for seven days.',
      )
    )
      return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await post<{ correctionDelivery: string }>('email-queue', {
        rfpNumber: number,
        resendCorrectionLink: true,
        expectedVersion: correction.version,
      });
      switch (result.correctionDelivery) {
        case 'sent':
          setNotice(
            'The email provider accepted the correction link for ' +
              number +
              '. Ask the requestor to use the newest email.',
          );
          break;
        case 'queued':
        case 'retry':
          setNotice(
            'Correction email queued for ' +
              number +
              '. Inspect again to check delivery before retrying.',
          );
          break;
        case 'cancelled':
          setError('The return is no longer current. Inspect the request again.');
          break;
        default:
          setError(
            'Correction email delivery could not be confirmed. Inspect the delivery details before retrying.',
          );
      }
      setResults(await get<Diagnostics>('email-queue?rfpNumber=' + encodeURIComponent(number)));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to confirm delivery. Inspect the request again.',
      );
    } finally {
      setLoading(false);
    }
  }
  async function retry(regenerateDepartmentReview = false) {
    if (!results) return;
    setLoading(true);
    setError('');
    setNotice('');
    try {
      const result = await post<RetryResult>('email-queue', {
        rfpNumber: results.reference,
        regenerateDepartmentReview,
      });
      setNotice(
        `${result.regeneratedReview ? 'A fresh secure Department Head invitation was issued. ' : ''}Delivery attempts finished: ${result.sent} accepted, ${result.retrying} queued for retry, ${result.failed} failed. Check recipient inbox/spam after provider acceptance.`,
      );
      setResults(
        await get<Diagnostics>(`email-queue?rfpNumber=${encodeURIComponent(results.reference)}`),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Email retry failed.');
    } finally {
      setLoading(false);
    }
  }
  return (
    <section className="card overflow-hidden">
      <div className="border-b p-5">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <MailCheck size={18} /> RFP email delivery diagnostics
        </h2>
        <p className="mt-2 text-sm text-slate-500">
          Inspect which emails were queued for one request and retry only those messages. Obsolete
          Department Head approval links are never resent after approval.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            className="input min-w-0 flex-1 sm:max-w-64"
            placeholder="RFP-2026-0001"
            aria-label="Request reference"
            value={reference}
            disabled={loading}
            onChange={(e) => {
              setReference(e.target.value);
              setResults(undefined);
              setNotice('');
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void inspect();
            }}
          />
          <Button onClick={() => void inspect()} disabled={loading}>
            <RefreshCw size={16} /> Inspect
          </Button>
          {results && (
            <Button variant="secondary" onClick={() => void retry()} disabled={loading}>
              <Send size={16} /> Retry pending
            </Button>
          )}
          {results?.status === 'Returned to Requestor' && results.correction && (
            <Button variant="secondary" onClick={() => void sendCorrection()} disabled={loading}>
              <Send size={16} /> Send correction link
            </Button>
          )}
          {results?.status === 'Pending Department Approval' && (
            <Button variant="secondary" onClick={() => void retry(true)} disabled={loading}>
              <MailCheck size={16} /> Regenerate Department Head link
            </Button>
          )}
        </div>
      </div>
      {loading && (
        <div className="p-4">
          <Spinner label="Checking delivery" />
        </div>
      )}
      {error && (
        <p
          className="m-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800"
          role="alert"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          className="m-4 rounded border border-green-200 bg-green-50 p-3 text-sm text-green-800"
          role="status"
        >
          {notice}
        </p>
      )}
      {results && (
        <div className="overflow-x-auto p-4">
          <p className="mb-3 text-sm font-semibold">
            {results.reference} · {results.status}
          </p>
          {results.status === 'Returned to Requestor' && (
            <p className="mb-3 max-w-lg break-words text-sm">
              {results.correction
                ? 'Send a single-use correction link to ' +
                  results.correction.recipient +
                  '. The request stays under the same reference.'
                : 'No eligible requestor or tracking record. Check the original submission before sending.'}
            </p>
          )}
          <table className="w-full min-w-[38rem] border-collapse text-left text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="p-2">Notification</th>
                <th className="p-2">Recipient</th>
                <th className="p-2">Delivery</th>
                <th className="p-2">Attempts</th>
                <th className="p-2">Detail</th>
              </tr>
            </thead>
            <tbody>
              {results.notifications.map((job, index) => (
                <tr
                  className="border-t"
                  key={`${job.template_key}-${job.recipient_email}-${index}`}
                >
                  <td className="p-2">{job.template_key.replaceAll('_', ' ')}</td>
                  <td className="p-2">{job.recipient_email}</td>
                  <td className="p-2 font-semibold">{job.status}</td>
                  <td className="p-2">
                    {job.attempt_count} / {job.max_attempts}
                  </td>
                  <td className="max-w-72 break-words p-2">
                    {job.last_error?.slice(0, 150) || (job.sent_at ? 'Provider accepted' : '—')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
