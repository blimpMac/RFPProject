import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, Search } from 'lucide-react';
import { post } from '../lib/api';
import { supabase } from '../lib/supabase';
import { Button, Spinner } from '../components/ui';
import { CaLiquidationEditor, type CaLiquidationExpense } from '../components/CaLiquidationEditor';
import {
  RfLiquidationEditor,
  emptyRfLiquidationDraft,
  normalizeRfDraft,
  validateRfDraft,
  type RfLiquidationDraft,
} from '../components/RfLiquidationEditor';
import { rfTotals } from '../../shared/utils/rf-liquidation';

type Resubmission = {
  id: string;
  rfp_number: string;
  requestor_name: string;
  requestor_email: string;
  company: string;
  department: string;
  project_class: string;
  rfp_type: string;
  request_type: string;
  supplier_payee: string;
  purpose_description: string;
  amount: number;
  required_payment_date: string;
  final_status: string;
};
type LookupResult = {
  request: Resubmission;
  attachments: { id: string; original_filename: string; status: string }[];
  liquidationExpenses?: { date: string; description: string; amount: number }[];
  rfLiquidation?: {
    custodianName?: string;
    periodCovered?: string;
    projectSof?: string;
    revolvingFundAmount?: number;
    previousReplenishment?: number;
    cashOnHandAsOf?: string;
    expenses?: {
      date: string;
      invoiceOrNo: string;
      name: string;
      itemDescription: string;
      account: string;
      amount: number;
    }[];
    unliquidatedAdvances?: { date: string; name: string; purpose: string; amount: number }[];
  } | null;
};
type Corrections = {
  requestorName: string;
  requestorEmail: string;
  company: string;
  projectClass: string;
  supplierPayee: string;
  purposeDescription: string;
  amount: string;
  requiredPaymentDate: string;
  requestType: string;
};
const companyOptions = ['Greenlight Power Inc.', 'Greenmetal Electric Manufacturing Corp.'];

function toRfDraft(value: LookupResult['rfLiquidation']): RfLiquidationDraft {
  if (!value) return emptyRfLiquidationDraft();
  return {
    custodianName: value.custodianName || '',
    periodCovered: value.periodCovered || '',
    projectSof: value.projectSof || '',
    revolvingFundAmount: value.revolvingFundAmount == null ? '' : String(value.revolvingFundAmount),
    previousReplenishment:
      value.previousReplenishment == null ? '' : String(value.previousReplenishment),
    cashOnHandAsOf: value.cashOnHandAsOf || '',
    expenses: (value.expenses || []).map((row) => ({
      date: row.date || '',
      invoiceOrNo: row.invoiceOrNo || '',
      name: row.name || '',
      itemDescription: row.itemDescription || '',
      account: row.account || '',
      amount: String(row.amount ?? ''),
    })),
    unliquidatedAdvances: (value.unliquidatedAdvances || []).map((row) => ({
      date: row.date || '',
      name: row.name || '',
      purpose: row.purpose || '',
      amount: String(row.amount ?? ''),
    })),
  };
}

export function ResubmissionPage() {
  const [searchParams] = useSearchParams();
  const accessToken = searchParams.get('access') || '';
  const [reference, setReference] = useState('');
  const [request, setRequest] = useState<Resubmission>();
  const [attachments, setAttachments] = useState<LookupResult['attachments']>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [form, setForm] = useState<Corrections>();
  const [liquidationExpenses, setLiquidationExpenses] = useState<CaLiquidationExpense[]>([]);
  const [rfDraft, setRfDraft] = useState<RfLiquidationDraft>(emptyRfLiquidationDraft());
  const [correctionNote, setCorrectionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const update = (key: keyof Corrections, value: string) =>
    setForm((current) => (current ? { ...current, [key]: value } : current));

  const lookup = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setRequest(undefined);
    setSuccess(false);
    try {
      const result = await post<LookupResult>('resubmission/lookup', {
        accessToken,
        rfpNumber: reference.trim().toUpperCase(),
      });
      setRequest(result.request);
      setAttachments(result.attachments || []);
      setForm({
        requestorName: result.request.requestor_name,
        requestorEmail: result.request.requestor_email,
        company: result.request.company,
        projectClass: result.request.project_class,
        supplierPayee: result.request.supplier_payee,
        purposeDescription: result.request.purpose_description,
        amount: String(result.request.amount),
        requiredPaymentDate: result.request.required_payment_date,
        requestType: result.request.request_type || 'Regular',
      });
      setLiquidationExpenses(
        (result.liquidationExpenses || []).map((row) => ({
          date: row.date || '',
          description: row.description || '',
          amount: String(row.amount ?? ''),
        })),
      );
      setRfDraft(toRfDraft(result.rfLiquidation));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request could not be found.');
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!request || !form) return;
    if (correctionNote.trim().length < 2) {
      setError('Explain what you corrected before resubmitting.');
      return;
    }
    if (
      request.rfp_type === 'CA Liquidation' &&
      (!liquidationExpenses.length ||
        liquidationExpenses.some(
          (row) => !row.date || row.description.trim().length < 2 || !(Number(row.amount) > 0),
        ))
    ) {
      setError('Complete each CA liquidation expense before resubmitting.');
      return;
    }
    if (request.rfp_type === 'RF Liquidation') {
      const rfError = validateRfDraft(rfDraft, form.company);
      if (rfError) {
        setError(rfError);
        return;
      }
    }
    const normalizedRf =
      request.rfp_type === 'RF Liquidation' ? normalizeRfDraft(rfDraft) : undefined;
    const submittedAmount =
      request.rfp_type === 'RF Liquidation'
        ? rfTotals(normalizedRf!).expenses.toFixed(2)
        : form.amount;
    setBusy(true);
    setError('');
    try {
      if (newFiles.length) {
        const started = await post<{
          uploads: { id: string; index: number; name: string; path: string; token: string }[];
        }>('resubmission/attachments/start', {
          accessToken,
          rfpNumber: request.rfp_number,
          attachments: newFiles.map((file) => ({
            name: file.name,
            type: file.type,
            size: file.size,
          })),
        });
        for (const upload of started.uploads) {
          const file = newFiles[upload.index];
          if (!file) throw new Error(`Missing selected file for ${upload.name}`);
          const { error: uploadError } = await supabase.storage
            .from('rfp-attachments')
            .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type });
          if (uploadError) throw uploadError;
          await post('resubmission/attachments/complete', {
            accessToken,
            rfpNumber: request.rfp_number,
            attachmentId: upload.id,
          });
        }
      }
      await post('resubmission/save', {
        accessToken,
        rfpNumber: request.rfp_number,
        correctionNote,
        corrections: {
          ...form,
          amount: Number(submittedAmount),
          liquidationExpenses:
            request.rfp_type === 'CA Liquidation'
              ? liquidationExpenses.map((row) => ({ ...row, amount: Number(row.amount) }))
              : undefined,
          rfLiquidation: normalizedRf,
        },
      });
      setSuccess(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Resubmission failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!accessToken) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-4">
        <div className="card max-w-lg p-8 text-center">
          <h1 className="text-2xl font-semibold">Resubmission invitation required</h1>
          <p className="mt-3 text-sm text-slate-600">
            Open the secure resubmission invitation sent to the original requestor email address.
          </p>
        </div>
      </main>
    );
  }

  if (success) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-50 p-4">
        <div className="card max-w-xl p-8 text-center">
          <CheckCircle2 className="mx-auto text-emerald-600" size={48} />
          <h1 className="mt-4 text-2xl font-semibold">Resubmission received</h1>
          <p className="mt-2 text-slate-600">
            Reference <strong>{request?.rfp_number}</strong> has been updated and sent back to
            Department Head approval. The original reference number has been retained.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8 sm:py-12">
      <div className="mx-auto max-w-4xl">
        <header className="mb-6">
          <p className="text-sm font-bold uppercase tracking-widest text-[#315c93]">
            Greenlight RFP
          </p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-900">Request resubmission</h1>
          <p className="mt-2 text-slate-600">
            Enter the reference number shown in your return email. Your previous answers and
            request-specific details will be loaded so you can correct the original request without
            creating a new one.
          </p>
        </header>
        <form onSubmit={lookup} className="card mb-5 p-5 sm:p-6">
          <label htmlFor="resubmission-reference" className="block text-sm font-semibold">
            RFP / CA / RF number
          </label>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row">
            <input
              id="resubmission-reference"
              className="input min-w-0 flex-1"
              required
              value={reference}
              onChange={(e) => setReference(e.target.value.toUpperCase())}
              placeholder="RFP-2026-0001, CA-2026-0001, or RF-2026-0001"
            />
            <Button type="submit" disabled={busy || !reference.trim()}>
              {busy ? (
                <Spinner label="Finding request" />
              ) : (
                <>
                  <Search size={16} /> Load previous request
                </>
              )}
            </Button>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            The number must match the request tied to your secure invitation. The reference cannot
            be changed.
          </p>
        </form>

        {request && form && (
          <form onSubmit={submit} className="card p-5 sm:p-7">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b pb-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Original reference — retained
                </p>
                <h2 className="mt-1 text-2xl font-bold text-[#173f6b]">{request.rfp_number}</h2>
              </div>
              <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">
                Returned for correction
              </span>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="field">
                <span>Requestor name</span>
                <input
                  className="input"
                  required
                  value={form.requestorName}
                  onChange={(e) => update('requestorName', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Requestor email (fixed)</span>
                <input
                  className="input"
                  type="email"
                  value={form.requestorEmail}
                  readOnly
                  disabled
                />
              </label>
              <label className="field">
                <span>Company</span>
                <select
                  className="input"
                  value={form.company}
                  onChange={(e) => update('company', e.target.value)}
                >
                  {companyOptions.map((value) => (
                    <option key={value}>{value}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Department (fixed)</span>
                <input className="input" value={request.department} readOnly disabled />
              </label>
              <label className="field">
                <span>SOF #</span>
                <input
                  className="input"
                  required
                  value={form.projectClass}
                  onChange={(e) =>
                    update('projectClass', e.target.value.toUpperCase().replace(/\s+/g, ''))
                  }
                />
              </label>
              <label className="field">
                <span>Request urgency</span>
                <select
                  className="input"
                  value={form.requestType}
                  onChange={(e) => update('requestType', e.target.value)}
                >
                  <option value="Regular">Regular</option>
                  <option value="Emergency">Emergency</option>
                </select>
              </label>
              <label className="field sm:col-span-2">
                <span>Request type (fixed)</span>
                <input className="input" value={request.rfp_type} readOnly disabled />
              </label>
              <label className="field sm:col-span-2">
                <span>Supplier / Payee</span>
                <input
                  className="input"
                  required
                  value={form.supplierPayee}
                  onChange={(e) => update('supplierPayee', e.target.value)}
                />
              </label>
              <label className="field sm:col-span-2">
                <span>Purpose / Description</span>
                <textarea
                  className="input min-h-28"
                  required
                  value={form.purposeDescription}
                  onChange={(e) => update('purposeDescription', e.target.value)}
                />
              </label>
              <label className="field">
                <span>
                  Amount (PHP){request.rfp_type === 'RF Liquidation' ? ' · calculated' : ''}
                </span>
                <input
                  className="input"
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={
                    request.rfp_type === 'RF Liquidation'
                      ? rfTotals(normalizeRfDraft(rfDraft)).expenses.toFixed(2)
                      : form.amount
                  }
                  readOnly={request.rfp_type === 'RF Liquidation'}
                  onChange={(e) => update('amount', e.target.value)}
                />
              </label>
              <label className="field">
                <span>Required payment date</span>
                <input
                  className="input"
                  type="date"
                  required
                  value={form.requiredPaymentDate}
                  onChange={(e) => update('requiredPaymentDate', e.target.value)}
                />
              </label>
            </div>

            {request.rfp_type === 'CA Liquidation' && (
              <div className="mt-6">
                <CaLiquidationEditor
                  expenses={liquidationExpenses}
                  onChange={setLiquidationExpenses}
                />
              </div>
            )}
            {request.rfp_type === 'RF Liquidation' && (
              <div className="mt-6">
                <RfLiquidationEditor
                  value={rfDraft}
                  onChange={setRfDraft}
                  company={form.company}
                  department={request.department}
                  requestorName={form.requestorName}
                />
              </div>
            )}

            <section className="mt-6 rounded-lg border border-slate-200 p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold">
                <FileText size={17} /> Existing supporting documents
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                Existing attachments remain linked to this original request and will be available to
                the Department Head during re-review.
              </p>
              {attachments.length ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {attachments.map((file) => (
                    <li key={file.id}>
                      {file.original_filename}{' '}
                      <span className="text-xs text-slate-500">({file.status})</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-slate-500">No attachments recorded.</p>
              )}
              <label className="mt-4 block text-sm font-medium text-slate-700">
                Add corrected supporting documents (optional)
                <input
                  className="mt-2 block w-full text-sm"
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.doc,.docx,.xls,.xlsx"
                  onChange={(event) => setNewFiles(Array.from(event.target.files || []))}
                />
              </label>
              {newFiles.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-slate-600">
                  {newFiles.map((file, index) => (
                    <li key={`${file.name}-${index}`}>{file.name}</li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-slate-500">
                Original attachments remain on the request for history. New files are added to the
                same reference and included in Department Head review.
              </p>
            </section>
            <label className="field mt-5">
              <span>Correction summary (required)</span>
              <textarea
                className="input min-h-24"
                required
                maxLength={1500}
                value={correctionNote}
                onChange={(e) => setCorrectionNote(e.target.value)}
                placeholder="Describe the changes made in response to the Department Head's remarks."
              />
            </label>
            <div className="mt-5 flex justify-end">
              <Button type="submit" disabled={busy}>
                {busy ? <Spinner label="Resubmitting" /> : 'Resubmit to Department Head'}
              </Button>
            </div>
          </form>
        )}
        {error && (
          <p
            className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800"
            role="alert"
          >
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
