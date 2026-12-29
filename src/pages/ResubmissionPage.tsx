import { splitDepartment } from '../../shared/domain/departments';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, FileText, Search, X } from 'lucide-react';
import { FileDropzone } from '../components/FileDropzone';
import { get, post } from '../lib/api';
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
import { CaReference } from '../components/CaReference';
import { isValidSofNumber } from '../../shared/utils/sof-number';
import { rfTotals } from '../../shared/utils/rf-liquidation';

type Resubmission = {
  id: string;
  rfp_number: string;
  ca_reference?: string;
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
  returnDetails?: { action: string; remarks: string | null } | null;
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
      sofNumber?: string;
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
      sofNumber: row.sofNumber || '',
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
  const [ca, setCa] = useState('');
  const [verifiedCa, setVerifiedCa] = useState('');
  const [attachments, setAttachments] = useState<LookupResult['attachments']>([]);
  const [newFiles, setNewFiles] = useState<File[]>([]);
  const [returnDetails, setReturnDetails] = useState<LookupResult['returnDetails']>(null);
  const [limits, setLimits] = useState({ maxFiles: 10, maxSizeMb: 10 });
  const [removingAttachment, setRemovingAttachment] = useState('');
  const [form, setForm] = useState<Corrections>();
  const [liquidationExpenses, setLiquidationExpenses] = useState<CaLiquidationExpense[]>([]);
  const [rfDraft, setRfDraft] = useState<RfLiquidationDraft>(emptyRfLiquidationDraft());
  const [correctionNote, setCorrectionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    get<{ limits: { maxFiles: number; maxSizeMb: number } }>('public-config')
      .then((result) => setLimits(result.limits))
      .catch(() => undefined);
  }, []);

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
      setCa(result.request.ca_reference || '');
      setVerifiedCa('');
      setAttachments(result.attachments || []);
      setReturnDetails(result.returnDetails || null);
      setNewFiles([]);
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

  const removeAttachment = async (attachmentId: string) => {
    if (!request) return;
    setRemovingAttachment(attachmentId);
    setError('');
    try {
      await post('resubmission/attachments/remove', {
        accessToken,
        rfpNumber: request.rfp_number,
        attachmentId,
      });
      setAttachments((current) => current.filter((file) => file.id !== attachmentId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove this supporting file.');
    } finally {
      setRemovingAttachment('');
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!request || !form) return;
    if (!attachments.some((file) => file.status === 'available') && !newFiles.length) {
      setError('Attach at least one external document before resubmitting.');
      return;
    }
    if (request.rfp_type === 'CA Liquidation' && verifiedCa !== form.company + '|' + ca) {
      setError('Verify the original cash advance number.');
      return;
    }
    if (!isValidSofNumber(form.projectClass)) {
      setError('Use PRF-12345 or SOF-12345.');
      return;
    }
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
          caReference: request.rfp_type === 'CA Liquidation' ? ca : undefined,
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
            {returnDetails && (
              <section className="mb-5 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                <h3 className="font-semibold">Returned for correction</h3>
                <p className="mt-1">{returnDetails.action.replaceAll('_', ' ')}</p>
                {returnDetails.remarks && (
                  <p className="mt-2 whitespace-pre-wrap">{returnDetails.remarks}</p>
                )}
              </section>
            )}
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
                  disabled={Boolean(splitDepartment(request.department).company)}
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
                <span>PRF / SOF #</span>
                <input
                  className="input"
                  required
                  aria-invalid={!isValidSofNumber(form.projectClass)}
                  aria-describedby="correction-sof-help"
                  value={form.projectClass}
                  onChange={(e) =>
                    update('projectClass', e.target.value.toUpperCase().replace(/\s+/g, ''))
                  }
                />
                <span id="correction-sof-help" className="text-xs text-slate-600">
                  {isValidSofNumber(form.projectClass)
                    ? 'Use PRF-12345 or SOF-12345.'
                    : 'Update this field before resubmitting. Use PRF-12345 or SOF-12345.'}
                </span>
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
                <CaReference
                  company={form.company}
                  value={ca}
                  verified={verifiedCa === form.company + '|' + ca}
                  onChange={(v) => {
                    setCa(v);
                    setVerifiedCa('');
                  }}
                  onVerify={() => setVerifiedCa(form.company + '|' + ca)}
                />
                {verifiedCa === form.company + '|' + ca && (
                  <CaLiquidationEditor
                    expenses={liquidationExpenses}
                    onChange={setLiquidationExpenses}
                  />
                )}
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
                <FileText size={17} /> Supporting documents
              </h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Remove files Finance or the Department Head asked you to replace, then add corrected
                or missing files. The remaining files and new uploads will be sent for Department
                Head re-review.
              </p>
              {attachments.length ? (
                <ul className="mt-3 space-y-1 text-sm">
                  {attachments.map((file) => (
                    <li
                      key={file.id}
                      className="flex min-w-0 items-center gap-2 rounded-md border border-slate-200 bg-white p-2"
                    >
                      <span className="min-w-0 flex-1 break-all">{file.original_filename}</span>
                      <span className="shrink-0 text-xs text-slate-500">{file.status}</span>
                      <button
                        type="button"
                        className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-md text-slate-600 hover:bg-red-50 hover:text-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                        aria-label={`Remove ${file.original_filename}`}
                        disabled={busy || removingAttachment === file.id}
                        onClick={() => void removeAttachment(file.id)}
                      >
                        {removingAttachment === file.id ? (
                          <Spinner label="Removing file" />
                        ) : (
                          <X size={17} />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-slate-500">
                  Attach at least one external document.
                </p>
              )}
              <div className="mt-4">
                <FileDropzone
                  files={newFiles}
                  onChange={setNewFiles}
                  maxFiles={Math.max(0, limits.maxFiles - attachments.length)}
                  maxSizeMb={limits.maxSizeMb}
                />
                <p className="mt-2 text-xs text-slate-500">
                  {attachments.length + newFiles.length} of {limits.maxFiles} files selected.
                  Removed files are retained in the audit history and excluded from review.
                </p>
              </div>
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
