import { CaReference } from '../components/CaReference';
import { RequestHolidayNotice } from '../features/holidays/RequestHolidayNotice';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ArrowLeft,
  ArrowRight,
  Clock3,
  Pencil,
  ChevronDown,
} from 'lucide-react';
import { RequestGuide } from '../features/requests/RequestGuide';
import {
  ReviewDetails,
  ReviewSummary,
  AttachmentPreview,
} from '../features/requests/RequestReview';
import {
  getSteps,
  fields,
  sectionFields,
  type RequestFields,
  type InputStep,
  type Step,
  validateStep,
  type Issues,
} from '../features/requests/requestSteps';
import '../styles/guided-request.css';
import { FileDropzone } from '../components/FileDropzone';
import { CaLiquidationEditor, type CaLiquidationExpense } from '../components/CaLiquidationEditor';
import {
  RfLiquidationEditor,
  emptyRfLiquidationDraft,
  normalizeRfDraft,
  validateRfDraft,
} from '../components/RfLiquidationEditor';
import { rfTotals } from '../../shared/utils/rf-liquidation';
import { useAuth } from '../components/AuthProvider';
import { RequestSupportingDocuments } from '../components/RequestSupportingDocuments';
import { ThemeToggle } from '../components/ThemeToggle';
import { Button, Spinner } from '../components/ui';
import { get, post } from '../lib/api';
import { supabase } from '../lib/supabase';
import type { PublicOptions } from '../types';
import { position } from '../../shared/domain/approval-matrix';
import { departmentMatchesCompany } from '../../shared/domain/departments';
import { companies } from '../../shared/constants/companies';
import {
  isValidSofNumber,
  normalizeSofNumber,
  SOF_NUMBER_FORMAT_MESSAGE,
} from '../../shared/utils/sof-number';

const initial: RequestFields = {
  requestorName: '',
  requestorEmail: '',
  company: '',
  department: '',
  projectClass: '',
  rfpType: '',
  requestType: '',
  supplierPayee: '',
  purposeDescription: '',
  amount: '',
  requiredPaymentDate: '',
  approvingHead: '',
};
type StartResult = {
  requestId: string;
  rfpNumber: string;
  trackingToken: string;
  uploads: { id: string; name: string; path: string; token: string }[];
};
export function RequestPage({ embedded = false }: { embedded?: boolean }) {
  const { identity } = useAuth();
  const identityEmail = identity?.email;
  const identityFullName = identity?.fullName;
  const PageBody = embedded ? 'section' : 'main';
  const [ca, setCa] = useState('');
  const [verifiedCa, setVerifiedCa] = useState('');
  const [form, setForm] = useState(initial);
  const [files, setFiles] = useState<File[]>([]);
  const [rfDraft, setRfDraft] = useState(emptyRfLiquidationDraft);
  const [liquidationExpenses, setLiquidationExpenses] = useState<CaLiquidationExpense[]>([]);
  const [options, setOptions] = useState<PublicOptions>({ departments: [], requestTypes: [] });
  const [approvers, setApprovers] = useState<
    {
      department: string;
      approver_name: string;
      names?: (string | null)[];
      limit?: number | null;
    }[]
  >([]);
  const [limits, setLimits] = useState({ maxFiles: 10, maxSizeMb: 10 });
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState<Step>('requestor');
  const [guideOpen, setGuideOpen] = useState(true);
  const [issues, setIssues] = useState<Issues>({});
  const [preview, setPreview] = useState<File>();
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<Record<string, number>>({});
  const [error, setError] = useState('');
  const [success, setSuccess] = useState<{ rfpNumber: string; trackingToken: string }>();
  const [copied, setCopied] = useState(false);
  const isRfLiquidation = form.rfpType === 'RF Liquidation';
  const caKey = form.company + '|' + ca;
  const caReady = verifiedCa === caKey;
  const rfLiquidation = normalizeRfDraft(rfDraft);
  const rfExpenseTotal = rfTotals(rfLiquidation).expenses;
  const requestAmount = isRfLiquidation
    ? rfExpenseTotal > 0
      ? rfExpenseTotal.toFixed(2)
      : ''
    : form.amount;
  // Prefill verified signed-in contact details, but do not overwrite user edits.
  // The public form must remain unchanged and unauthenticated.
  useEffect(() => {
    if (!embedded || !identityEmail || !identityFullName) return;
    const fullName = identityFullName.trim();
    const hasFirstLast = fullName.split(/\s+/u).length >= 2;
    setForm((current) => ({
      ...current,
      requestorName: current.requestorName || (hasFirstLast ? fullName : ''),
      requestorEmail: current.requestorEmail || identityEmail,
    }));
  }, [embedded, identityEmail, identityFullName]);
  useEffect(() => {
    get<{
      options: PublicOptions;
      approvers: {
        department: string;
        approver_name: string;
        names?: (string | null)[];
        limit?: number | null;
      }[];
      limits: { maxFiles: number; maxSizeMb: number };
    }>('public-config')
      .then((r) => {
        setOptions(r.options);
        setApprovers(r.approvers);
        setLimits(r.limits);
      })
      .catch((e) => setError(e.message));
  }, []);
  const selectedApprover = useMemo(() => {
    const head = approvers.find(
      (a) =>
        a.department.replace(/^[- ]+/, '').toLowerCase() ===
        form.department.replace(/^[- ]+/, '').toLowerCase(),
    );
    if (!head?.limit || !head.names || !(Number(requestAmount) > 0)) return head;
    const name = head.names[position(head.limit, Number(requestAmount)) - 1];
    return name ? { ...head, approver_name: name } : undefined;
  }, [approvers, form.department, requestAmount]);
  useEffect(() => {
    setForm((f) => ({ ...f, approvingHead: selectedApprover?.approver_name || '' }));
  }, [selectedApprover]);
  const steps = getSteps(form.rfpType);
  const reviewing = step === 'review';
  const current = steps.findIndex((s) => s.id === step);
  const values = { ...form, amount: requestAmount };
  const focusTitle = () =>
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    });
  function move(target: Step) {
    if (submitting.current) return;
    setStep(target);
    setGuideOpen(false);
    setIssues({});
    setError('');
    focusTitle();
  }
  function validate(targets: InputStep[]) {
    for (const target of targets) {
      const problems = validateStep(target, values, rfDraft, liquidationExpenses, files);
      if (target === 'liquidation' && form.rfpType === 'CA Liquidation' && !caReady)
        problems.liquidation = 'Verify the original CA reference before entering expenses.';
      const [first] = Object.keys(problems);
      if (first) {
        setGuideOpen(false);
        setStep(target);
        setIssues(problems);
        requestAnimationFrame(() => {
          const el = document.getElementById('input-' + first);
          el?.focus({ preventScroll: true });
          el?.scrollIntoView({ block: 'center', behavior: 'instant' });
        });
        return false;
      }
    }
    return true;
  }
  function review() {
    if (!reviewing && !submitting.current && validate(steps.map((s) => s.id))) move('review');
  }
  function advance(event: React.FormEvent) {
    event.preventDefault();
    if (reviewing || busy) return;
    if (step === 'files') review();
    else if (validate([step])) move(steps[current + 1].id);
  }
  function field(key: keyof RequestFields) {
    const id = 'input-' + key;
    const rfAmount = key === 'amount' && isRfLiquidation;
    const readOnly = key === 'approvingHead' || rfAmount;
    const label = rfAmount ? 'Replenishment (PHP)' : fields[key];
    const problem =
      issues[key] ||
      ((key === 'department' || key === 'amount') && form.department && !selectedApprover
        ? 'No approver is assigned for this company, department and amount. Contact Finance.'
        : '');
    const choices =
      key === 'company'
        ? companies
        : key === 'department'
          ? options.departments.filter((d) => departmentMatchesCompany(d, form.company))
          : key === 'rfpType'
            ? options.requestTypes
            : key === 'requestType'
              ? ['Regular', 'Emergency']
              : null;
    const locked = key === 'department' && !form.company;
    const prompt = locked ? 'Select a company first' : 'Select…';
    const common = {
      id,
      value: values[key],
      required: !readOnly,
      'aria-invalid': !!problem,
      'aria-describedby': problem ? id + '-error' : undefined,
      onChange: (
        event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>,
      ) => {
        const value = event.target.value;
        setForm((prev) => ({
          ...prev,
          [key]: key === 'projectClass' ? normalizeSofNumber(value) : value,
          ...(key === 'company' ? { department: '', approvingHead: '' } : {}),
        }));
        setIssues((old) => ({
          ...old,
          [key]: undefined,
          ...(key === 'company'
            ? { department: undefined }
            : key === 'rfpType'
              ? { amount: undefined }
              : {}),
        }));
      },
    };
    return (
      <div
        key={key}
        className={
          'gr-field ' + (key === 'purposeDescription' || key === 'approvingHead' ? 'gr-wide' : '')
        }
      >
        <label htmlFor={id}>
          {label}
          {readOnly ? (
            <small>{rfAmount ? 'From expenses' : 'Assigned automatically'}</small>
          ) : (
            <span aria-hidden="true"> *</span>
          )}
        </label>
        {choices ? (
          <div className={'gr-select ' + (locked ? 'gr-muted' : '')}>
            <span aria-hidden="true">{values[key].replace(/^[- ]+/, '') || prompt}</span>
            <ChevronDown size={16} aria-hidden="true" />
            <select {...common} disabled={locked}>
              <option value="">{prompt}</option>
              {choices.map((o) => (
                <option key={o} value={o}>
                  {o.replace(/^[- ]+/, '')}
                </option>
              ))}
            </select>
          </div>
        ) : key === 'purposeDescription' ? (
          <textarea
            {...common}
            maxLength={3000}
            rows={3}
            placeholder="Describe what this payment covers"
          />
        ) : (
          <input
            {...common}
            type={
              key === 'amount'
                ? 'number'
                : key === 'requiredPaymentDate'
                  ? 'date'
                  : key === 'requestorEmail'
                    ? 'email'
                    : 'text'
            }
            readOnly={readOnly}
            maxLength={
              key === 'requestorName'
                ? 120
                : key === 'requestorEmail' || key === 'projectClass'
                  ? 160
                  : 180
            }
            {...(key === 'amount'
              ? { step: '.01', min: '.01', inputMode: 'decimal' as const, placeholder: '0.00' }
              : key === 'projectClass'
                ? {
                    pattern: '((PRF|SOF)-[0-9]{5}|SOF[0-9]+)',
                    autoCapitalize: 'characters',
                    spellCheck: false,
                    placeholder: 'PRF-12345 or SOF-12345',
                  }
                : key === 'requestorName'
                  ? { autoComplete: 'name', placeholder: 'First and last name' }
                  : key === 'requestorEmail'
                    ? { autoComplete: 'email', placeholder: 'Email address' }
                    : {})}
          />
        )}
        {problem && (
          <p role="alert" className="gr-error" id={id + '-error'}>
            {problem}
          </p>
        )}
      </div>
    );
  }
  const submit = async () => {
    if (!reviewing || submitting.current || busy || !validate(steps.map((s) => s.id))) return;

    setError('');
    const missing = Object.values({ ...form, amount: requestAmount }).some(
      (value) => !value.trim(),
    );
    if (missing || !selectedApprover) {
      setError(
        'Complete every required field and choose a department with an active Approving Head.',
      );
      return;
    }
    if (!isValidSofNumber(form.projectClass)) {
      setError(SOF_NUMBER_FORMAT_MESSAGE);
      return;
    }
    if (form.requestorName.trim().split(/\s+/u).length < 2) {
      setError('Enter the requestor’s full first and last name for check verification.');
      return;
    }
    if (isRfLiquidation) {
      const rfError = validateRfDraft(rfDraft, form.company);
      if (rfError) {
        setError(rfError);
        return;
      }
    }
    if (
      form.rfpType === 'CA Liquidation' &&
      (liquidationExpenses.length === 0 ||
        liquidationExpenses.some(
          (item) => !item.date || item.description.trim().length < 2 || !(Number(item.amount) > 0),
        ))
    ) {
      setError('Add the expense date, description, and amount for each liquidation item.');
      return;
    }
    submitting.current = true;
    setProgress({});
    setBusy(true);
    try {
      const started = await post<StartResult>('submissions/start', {
        request: {
          ...form,
          caReference: form.rfpType === 'CA Liquidation' ? ca : undefined,
          amount: Number(requestAmount),
          rfLiquidation: isRfLiquidation ? rfLiquidation : undefined,
          liquidationExpenses: isRfLiquidation
            ? rfLiquidation.expenses.map((row) => ({
                date: row.date,
                description: row.itemDescription,
                amount: row.amount,
              }))
            : form.rfpType === 'CA Liquidation'
              ? liquidationExpenses.map((item) => ({
                  date: item.date,
                  description: item.description.trim(),
                  amount: Number(item.amount),
                }))
              : [],
        },
        attachments: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
        idempotencyKey: crypto.randomUUID(),
      });
      for (const upload of started.uploads) {
        const file = files.find((f) => f.name === upload.name);
        if (!file) throw new Error(`Missing local file ${upload.name}`);
        setProgress((p) => ({ ...p, [upload.id]: 15 }));
        const { error: uploadError } = await supabase.storage
          .from('rfp-attachments')
          .uploadToSignedUrl(upload.path, upload.token, file, { contentType: file.type });
        if (uploadError) throw uploadError;
        setProgress((p) => ({ ...p, [upload.id]: 85 }));
        await post('submissions/attachment-complete', {
          requestId: started.requestId,
          trackingToken: started.trackingToken,
          attachmentId: upload.id,
        });
        setProgress((p) => ({ ...p, [upload.id]: 100 }));
      }
      const result = await post<{ rfpNumber: string }>('submissions/finalize', {
        requestId: started.requestId,
        trackingToken: started.trackingToken,
      });
      setSuccess({ rfpNumber: result.rfpNumber, trackingToken: started.trackingToken });
      const fullName = identity?.fullName.trim() || '';
      setForm({
        ...initial,
        requestorName: embedded && fullName.split(/\s+/u).length >= 2 ? fullName : '',
        requestorEmail: embedded ? identity?.email || '' : '',
      });
      setFiles([]);
      setCa('');
      setVerifiedCa('');
      setLiquidationExpenses([]);
      setRfDraft(emptyRfLiquidationDraft());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Submission failed.');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };
  if (success) {
    const trackingPath = `/track/${encodeURIComponent(success.trackingToken)}`;
    const copyLink = async () => {
      await navigator.clipboard.writeText(`${window.location.origin}${trackingPath}`);
      setCopied(true);
    };
    return (
      <div className={embedded ? 'min-w-0 w-full' : 'flex min-h-screen flex-col bg-slate-50'}>
        <PageBody
          className={
            embedded
              ? 'grid w-full min-w-0 place-items-center py-2 sm:py-6'
              : 'grid flex-1 place-items-center p-4 py-10'
          }
        >
          <div className="card w-full max-w-3xl overflow-hidden shadow-lg">
            <div className="grid md:grid-cols-[1.25fr_.75fr]">
              <div className="p-7 text-center sm:p-10">
                <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-emerald-50">
                  <CheckCircle2 className="text-emerald-600" size={38} />
                </div>
                <p className="mt-5 text-sm font-bold uppercase tracking-[.16em] text-emerald-700">
                  Successfully submitted
                </p>
                <h1 className="mt-2 text-3xl font-semibold">Request received</h1>
                <p className="mt-5 text-sm text-slate-500">Your RFP number</p>
                <p className="mt-1 text-4xl font-bold tracking-tight text-[#173f6b]">
                  {success.rfpNumber}
                </p>
                <p className="mx-auto mt-4 max-w-md text-sm text-slate-600">
                  Save the private tracking link. It is the fastest way to see approvals, finance
                  updates, and any requested corrections.
                </p>
                <div className="mt-6 flex flex-col justify-center gap-2 sm:flex-row">
                  <a
                    className="btn btn-primary"
                    href={trackingPath}
                    target={embedded ? '_blank' : undefined}
                    rel={embedded ? 'noopener noreferrer' : undefined}
                  >
                    View live status
                  </a>
                  <Button variant="secondary" onClick={() => void copyLink()}>
                    {copied ? <Check size={17} /> : <Copy size={17} />}{' '}
                    {copied ? 'Link copied' : 'Copy tracking link'}
                  </Button>
                </div>
                <button
                  className="mt-5 text-sm font-bold text-[#315c93] hover:underline"
                  onClick={() => {
                    setStep('requestor');
                    setGuideOpen(true);
                    setProgress({});
                    setSuccess(undefined);
                    focusTitle();
                    setCopied(false);
                  }}
                >
                  Submit another request
                </button>
              </div>
              <div className="bg-[#102a43] p-7 text-white sm:p-8">
                <h2 className="font-semibold">What happens next</h2>
                <ol className="mt-5 space-y-5 text-sm">
                  <li className="flex gap-3">
                    <span className="step-dot">1</span>
                    <span>
                      <strong className="block">Department review</strong>
                      <span className="text-slate-300">
                        The assigned approving heads can review this request.
                      </span>
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="step-dot">2</span>
                    <span>
                      <strong className="block">Finance processing</strong>
                      <span className="text-slate-300">
                        Approved requests move through finance and payment preparation.
                      </span>
                    </span>
                  </li>
                  <li className="flex gap-3">
                    <span className="step-dot">3</span>
                    <span>
                      <strong className="block">Status updates</strong>
                      <span className="text-slate-300">
                        Follow every action from your private tracking page.
                      </span>
                    </span>
                  </li>
                </ol>
              </div>
            </div>
          </div>
        </PageBody>
        {!embedded && <SiteFooter />}
      </div>
    );
  }
  return (
    <div className={embedded ? 'w-full min-w-0' : 'flex min-h-screen flex-col bg-slate-50'}>
      {!embedded && (
        <header className="public-header border-b">
          <div className="public-header-inner mx-auto flex w-full flex-nowrap items-center gap-3 px-4 py-3 sm:gap-5">
            <div className="brand-lockup" aria-label={form.company || 'Company'}>
              <img
                className="brand-logo"
                src={
                  /greenmetal|gemcor/i.test(form.company)
                    ? '/brands/gemcor.png'
                    : '/brands/greenlight-power.png'
                }
                alt={form.company || 'Select a company'}
              />
            </div>
            <div className="public-header-actions ml-auto flex items-center gap-2">
              <ThemeToggle compact />
              <a
                className="public-header-link rounded-md px-3 py-2 text-sm font-bold text-[#173f6b] hover:bg-slate-100"
                href="/admin"
              >
                Staff Login
              </a>
            </div>
          </div>
        </header>
      )}
      <PageBody
        className={
          embedded
            ? 'guided-rfp page-enter mx-auto w-full min-w-0 max-w-6xl pb-6'
            : 'guided-rfp page-enter mx-auto w-full min-w-0 max-w-[1092px] flex-1 px-4 py-5 sm:py-8'
        }
      >
        <div className="gr-intro">
          <h1 ref={heading} tabIndex={-1}>
            {reviewing ? 'Review your request' : 'New Payment Request'}
          </h1>
          {reviewing ? (
            <p>Check the payee, amount and supporting documents. Use Edit to make corrections.</p>
          ) : (
            <div role="note" aria-label="Finance processing notice" className="gr-notice">
              <Clock3 aria-hidden="true" />
              <div>
                <strong>3:00 PM cutoff</strong> · Submit before 3:00 PM on a working day for that
                day to count as Day 1. Later requests, weekends and holidays roll over to the next
                working day. Finance’s three working days begin after all approvals and receipt of
                original hard copies.
              </div>
            </div>
          )}
          {!reviewing && <RequestHolidayNotice />}
          <nav className="gr-switch" aria-label="Form and review">
            <button
              type="button"
              disabled={busy}
              aria-current={!reviewing ? 'page' : undefined}
              onClick={() => reviewing && move('requestor')}
            >
              Form
            </button>
            <button
              type="button"
              disabled={busy}
              aria-current={reviewing ? 'page' : undefined}
              onClick={review}
            >
              Review
            </button>
          </nav>
        </div>
        {!reviewing && (
          <RequestGuide
            open={guideOpen}
            limits={limits}
            toggle={() => setGuideOpen((v) => !v)}
            goToForm={() => {
              setGuideOpen(false);
              requestAnimationFrame(() => {
                content.current?.focus({ preventScroll: true });
                content.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
              });
            }}
          />
        )}
        <div className="gr-work">
          <nav
            className={'gr-steps gr-card ' + (steps.length === 4 ? 'gr-five' : '')}
            aria-label="Request progress"
          >
            <h2>Request progress</h2>
            {[...steps, { id: 'review' as const, label: 'Review', note: 'Check and confirm' }].map(
              ({ id, label, note }, i) => (
                <button
                  type="button"
                  key={id}
                  aria-current={step === id ? 'step' : undefined}
                  disabled={busy}
                  onClick={() => (id === 'review' ? review() : move(id))}
                >
                  <span className="gr-number">{i + 1}</span>
                  <span>
                    {id === 'liquidation' ? (
                      <>
                        <span className="gr-long">{label}</span>
                        <span className="gr-short">Expenses</span>
                      </>
                    ) : (
                      label
                    )}
                    <small>{note}</small>
                  </span>
                </button>
              ),
            )}
          </nav>
          <div ref={content} tabIndex={-1} className="gr-main">
            {reviewing && <ReviewSummary values={values} />}
            <form className="gr-card" noValidate onSubmit={advance}>
              {steps.map(({ id, title }, i) => {
                if (!reviewing && id !== step) return null;
                return (
                  <section key={id} aria-label={title} className={'gr-section gr-' + id}>
                    <div className="gr-heading">
                      <span className="gr-number">{i + 1}</span>
                      <h2>{title}</h2>
                      {reviewing && (
                        <button
                          type="button"
                          className="gr-edit"
                          aria-label={'Edit ' + title}
                          disabled={busy}
                          onClick={() => move(id)}
                        >
                          <Pencil size={16} /> Edit
                        </button>
                      )}
                    </div>
                    {reviewing && id === 'liquidation' && form.rfpType === 'CA Liquidation' && (
                      <p>
                        CA Reference # <strong>{ca}</strong>
                      </p>
                    )}
                    {reviewing ? (
                      <ReviewDetails
                        step={id}
                        values={values}
                        expenses={liquidationExpenses}
                        rf={isRfLiquidation ? rfLiquidation : undefined}
                        files={files}
                        preview={setPreview}
                      />
                    ) : id === 'requestor' || id === 'payment' ? (
                      <div className="gr-fields">{sectionFields[id].map(field)}</div>
                    ) : id === 'liquidation' ? (
                      <>
                        {issues.liquidation && (
                          <p role="alert" tabIndex={-1} className="gr-alert" id="input-liquidation">
                            {issues.liquidation}
                          </p>
                        )}
                        {isRfLiquidation ? (
                          <RfLiquidationEditor
                            value={rfDraft}
                            onChange={(next) => {
                              setRfDraft(next);
                              setIssues({});
                            }}
                            company={form.company}
                            department={form.department}
                            requestorName={form.requestorName}
                          />
                        ) : (
                          <>
                            <CaReference
                              company={form.company}
                              value={ca}
                              verified={caReady}
                              onChange={(v) => {
                                setCa(v);
                                setVerifiedCa('');
                              }}
                              onVerify={() => {
                                setVerifiedCa(caKey);
                                setIssues({});
                              }}
                            />
                            {caReady && (
                              <CaLiquidationEditor
                                expenses={liquidationExpenses}
                                onChange={setLiquidationExpenses}
                              />
                            )}
                          </>
                        )}
                      </>
                    ) : (
                      <>
                        {form.rfpType ? (
                          <RequestSupportingDocuments rfpType={form.rfpType} />
                        ) : (
                          <p>Select a payment type to see its document requirements.</p>
                        )}
                        <p className="gr-hint">
                          Attach at least one external document. PDF, JPG, PNG, WebP or GIF · Up to{' '}
                          {limits.maxFiles} files, {limits.maxSizeMb} MB each
                        </p>
                        {issues.files && (
                          <p role="alert" tabIndex={-1} id="input-files" className="gr-alert">
                            {issues.files}
                          </p>
                        )}
                        <FileDropzone
                          files={files}
                          onChange={(next) => {
                            setFiles(next);
                            setIssues({});
                          }}
                          maxFiles={limits.maxFiles}
                          maxSizeMb={limits.maxSizeMb}
                          onPreview={setPreview}
                        />
                      </>
                    )}
                  </section>
                );
              })}
              {error && (
                <p className="gr-alert" role="alert">
                  {error}
                </p>
              )}
              {busy &&
                Object.entries(progress).map(([id, value]) => (
                  <progress key={id} max={100} value={value} aria-label="Upload progress" />
                ))}
              <div className="gr-actions">
                {reviewing ? (
                  <>
                    <button
                      type="button"
                      className="gr-btn"
                      disabled={busy}
                      onClick={() => move('requestor')}
                    >
                      <ArrowLeft size={17} />
                      Back to edit
                    </button>
                    <button
                      type="button"
                      className="gr-btn gr-primary"
                      disabled={busy || !selectedApprover}
                      onClick={() => void submit()}
                    >
                      {busy ? (
                        <Spinner label="Submitting" />
                      ) : (
                        <>
                          Confirm and submit
                          <Check size={17} />
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <>
                    {current > 0 && (
                      <button
                        type="button"
                        className="gr-btn"
                        onClick={() => move(steps[current - 1].id)}
                      >
                        <ArrowLeft size={17} />
                        Back
                      </button>
                    )}
                    <button type="submit" className="gr-btn gr-primary">
                      {step === 'files' ? 'Review changes' : 'Continue'}
                      <ArrowRight size={17} />
                    </button>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
        {preview && (
          <AttachmentPreview
            key={preview.name}
            file={preview}
            close={() => setPreview(undefined)}
          />
        )}
      </PageBody>
      {!embedded && <SiteFooter />}
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 py-5 text-center sm:flex-row sm:text-left">
        <div>
          <p className="text-sm font-bold">RFP Monitoring System</p>
          <div className="footer-company-list">
            <p>© {new Date().getFullYear()} Greenlight Power Inc.</p>
            <p>© {new Date().getFullYear()} Greenmetal Electric Manufacturing Corp.</p>
          </div>
        </div>
        <a
          className="github-link focus-ring"
          href="https://github.com/blimpMac/RFPProject"
          target="_blank"
          rel="noreferrer"
          aria-label="View RFPProject repository on GitHub"
        >
          <GithubMark />
          <span>View source on GitHub</span>
        </a>
      </div>
    </footer>
  );
}
function GithubMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
      <path d="M12 .7A11.3 11.3 0 0 0 8.43 22.72c.57.1.78-.25.78-.55v-2.18c-3.18.69-3.85-1.35-3.85-1.35-.52-1.32-1.27-1.67-1.27-1.67-1.04-.71.08-.7.08-.7 1.15.08 1.76 1.18 1.76 1.18 1.02 1.75 2.68 1.25 3.33.96.1-.74.4-1.25.73-1.54-2.54-.29-5.21-1.27-5.21-5.65 0-1.25.45-2.27 1.18-3.07-.12-.29-.51-1.45.11-3.02 0 0 .96-.31 3.11 1.17A10.8 10.8 0 0 1 12 5.9c.96 0 1.92.13 2.83.38 2.15-1.48 3.11-1.17 3.11-1.17.62 1.57.23 2.73.11 3.02.73.8 1.18 1.82 1.18 3.07 0 4.39-2.68 5.36-5.22 5.64.41.35.77 1.05.77 2.12v3.2c0 .31.21.66.79.55A11.3 11.3 0 0 0 12 .7Z" />
    </svg>
  );
}
