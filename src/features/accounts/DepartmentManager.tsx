import { useRef, useState } from 'react';
import { Building2, Pencil, Plus } from 'lucide-react';
import type { StaffUser } from '../../../shared/contracts/accounts';
import {
  companyLabels,
  departmentLabels,
  splitDepartment,
  type DepartmentScope,
  type CompanyLabel,
} from '../../../shared/domain/departments';
import { isLogisticsDepartment } from '../../../shared/domain/logistics-approval';
import { Button, Modal, Spinner } from '../../components/ui';
import { post, patch } from '../../lib/api';

type Props = {
  departments: string[];
  financeDepartment: string;
  users: StaffUser[];
  onSaved: (message: string) => void;
};

export function DepartmentManager({ departments, financeDepartment, users, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [original, setOriginal] = useState('');
  const [name, setName] = useState('');
  const [scope, setScope] = useState<DepartmentScope | ''>('');
  const [keep, setKeep] = useState<CompanyLabel | ''>('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const editing = Boolean(original);
  const oldCompany = splitDepartment(original).company;
  const finance = original === financeDepartment;
  const splitting = editing && !oldCompany && scope === 'both';
  const labels = scope === '' || !name.trim() ? [] : departmentLabels(name, scope);
  const heads = (label: string) =>
    users
      .filter((user) => user.active && user.assignedDepartments.includes(label))
      .map((user) => user.fullName || user.email)
      .join(', ');
  const needsChoice = splitting && Boolean(heads(original));
  function select(label: string) {
    const current = splitDepartment(label);
    setOriginal(label);
    setName(current.name);
    setScope(current.company ?? (label ? 'shared' : ''));
    setKeep('');
    setError('');
    input.current?.closest('.modal-panel')?.scrollTo({ top: 0 });
    input.current?.focus();
  }
  function close() {
    if (!busy) setOpen(false);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !name.trim() || scope === '') return;
    setBusy(true);
    setError('');
    try {
      const send = editing ? patch : post;
      const saved = await send<{ departments: string[] }>('departments', {
        original: original || undefined,
        name,
        scope,
        keep: splitting ? keep || 'Greenlight' : undefined,
      });
      setOpen(false);
      onSaved(
        saved.departments.join(' and ') +
          (editing ? ' updated.' : ' added.') +
          (saved.departments.length > 1 || !editing
            ? ' Assign each unassigned Department Head using Add account or Edit / Transfer.'
            : ''),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this department.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          select('');
          setOpen(true);
        }}
      >
        <Building2 size={16} aria-hidden="true" />
        Add department
      </Button>
      {open && (
        <Modal
          title={editing ? 'Edit department' : 'Add department'}
          onClose={close}
          initialFocusRef={input}
        >
          <form onSubmit={submit} className="space-y-4 p-5">
            <div className="field">
              <label htmlFor="department-name">Department name</label>
              <input
                className="input"
                id="department-name"
                ref={input}
                required
                value={name}
                maxLength={100}
                placeholder="e.g. Inventory"
                disabled={busy}
                readOnly={editing && isLogisticsDepartment(original)}
                onChange={(e) => {
                  setName(e.target.value);
                  setError('');
                }}
              />
            </div>
            <div className="field">
              <label htmlFor="department-company">Company</label>
              <select
                id="department-company"
                className="input"
                value={scope}
                required
                disabled={busy || finance}
                onChange={(e) => {
                  setScope((e.target.value || '') as DepartmentScope | '');
                  setError('');
                }}
              >
                <option value="" disabled>
                  Choose company
                </option>
                {editing && !oldCompany && (
                  <option value="shared">Keep existing shared department</option>
                )}
                {companyLabels.map((item) => (
                  <option key={item}>{item}</option>
                ))}
                <option value="both">Both companies — separate heads</option>
              </select>
            </div>
            {needsChoice && (
              <div className="field">
                <label htmlFor="department-keep">Which company keeps the current assignment?</label>
                <select
                  className="input"
                  id="department-keep"
                  value={keep}
                  required
                  disabled={busy}
                  onChange={(e) => setKeep(e.target.value as CompanyLabel)}
                >
                  <option value="">Choose company</option>
                  {companyLabels.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </div>
            )}
            {labels.length > 0 && (
              <div
                className="space-y-1 rounded-lg bg-slate-100 p-3 text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-100"
                aria-live="polite"
              >
                {labels.map((label) => (
                  <div
                    key={label}
                    className="flex flex-wrap justify-between gap-1 [overflow-wrap:anywhere]"
                  >
                    <strong>{label}</strong>
                    <span>
                      {finance
                        ? 'Finance Head'
                        : (editing &&
                            (scope !== 'both' ||
                              (oldCompany ?? keep) === splitDepartment(label).company) &&
                            heads(original)) ||
                          'Unassigned'}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={busy || !name.trim() || !scope || (needsChoice && !keep)}
              >
                {busy ? <Spinner label="Saving" /> : editing ? 'Save changes' : 'Add department'}
              </Button>
            </div>
          </form>
          <div className="border-t px-5 pb-4 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Current departments ({departments.length})</h3>
              {editing && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => select('')}
                >
                  <Plus size={15} />
                  New
                </Button>
              )}
            </div>
            <ul className="divide-y divide-slate-200 dark:divide-slate-700">
              {departments.map((label) => (
                <li key={label} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <div className="text-sm font-semibold">{label}</div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">
                      {label === financeDepartment ? 'Finance Head' : heads(label) || 'Unassigned'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="focus-ring inline-flex min-h-11 shrink-0 items-center gap-1 rounded px-2 text-sm font-semibold text-blue-800 hover:underline dark:text-blue-200"
                    disabled={busy}
                    aria-label={'Edit ' + label}
                    onClick={() => select(label)}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    Edit
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </Modal>
      )}
    </>
  );
}
