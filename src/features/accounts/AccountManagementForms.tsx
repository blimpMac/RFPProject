import { isLogisticsDepartment } from '../../../shared/domain/logistics-approval';
import { useState } from 'react';
import { BellRing, Trash2 } from 'lucide-react';
import type { AccessLevel, StaffUser } from '../../../shared/contracts/accounts';
import { Button, Modal, Spinner, StatusBadge } from '../../components/ui';
import { patch, post } from '../../lib/api';

const normalizeDepartment = (value: string | null | undefined) =>
  (value || '')
    .replace(/^[-–—\s]+/, '')
    .trim()
    .toLowerCase();

export function AccountRow({
  user,
  busy,
  onEdit,
  onNotifications,
  onRemove,
  onLink,
}: {
  user: StaffUser;
  busy: boolean;
  onEdit: () => void;
  onNotifications: () => void;
  onRemove: () => void;
  onLink: (invite: boolean) => void;
}) {
  const isSuperAdministrator = user.roles.includes('super_administrator');
  const accessLabel = user.roles.includes('super_administrator')
    ? 'Finance Head (Super Admin)'
    : user.accessLevel === 'approver'
      ? 'Department Head'
      : user.accessLevel === 'staff'
        ? 'Finance Member'
        : 'Access not assigned';
  return (
    <article className="account-directory-row flex flex-col gap-3 p-4 xl:flex-row xl:items-center">
      <div className="account-directory-identity min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-semibold">{user.fullName || 'Account'}</p>
          <StatusBadge>{accessLabel}</StatusBadge>
          <StatusBadge>{user.active ? 'Active' : 'Inactive'}</StatusBadge>
          {user.invitationPending && <StatusBadge>Invitation pending</StatusBadge>}
          {user.protected && <StatusBadge>Protected</StatusBadge>}
        </div>
        <p className="mt-1 truncate text-xs text-slate-500">
          {user.protected ? 'Email hidden' : user.email}
          {user.roles.includes('super_administrator')
            ? ' · Finance'
            : user.department
              ? ` · ${user.department}`
              : ''}
        </p>
        {user.roles.includes('finance_reviewer') && !isSuperAdministrator && (
          <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            Assigned request types:{' '}
            {user.financeNotificationTypes === null
              ? 'None assigned'
              : user.financeNotificationTypes.length === 0
                ? 'None'
                : user.financeNotificationTypes.length === 1 &&
                    user.financeNotificationTypes[0] === 'revolving_fund'
                  ? 'RF only (including liquidation)'
                  : `${user.financeNotificationTypes.length} selected type(s)`}
          </p>
        )}
      </div>
      <div className="account-directory-actions flex flex-wrap gap-2">
        {user.roles.includes('finance_reviewer') && !isSuperAdministrator && (
          <Button variant="secondary" disabled={busy} onClick={onNotifications}>
            <BellRing size={16} />
            Assignment checklist
          </Button>
        )}
        {!isSuperAdministrator && !user.protected && (
          <Button variant="secondary" disabled={busy} onClick={onEdit}>
            {user.accessLevel === 'approver'
              ? 'Edit / Transfer'
              : user.accessLevel === 'staff'
                ? 'Edit'
                : 'Assign access'}
          </Button>
        )}
        {user.active && user.accessLevel && !user.protected && !isSuperAdministrator && (
          <>
            {user.invitationPending && (
              <Button variant="secondary" disabled={busy} onClick={() => onLink(true)}>
                Resend invitation
              </Button>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => onLink(false)}>
              Send reset link
            </Button>
          </>
        )}
        {!user.protected && !user.roles.includes('super_administrator') && (
          <Button variant="danger" disabled={busy} onClick={onRemove}>
            <Trash2 size={16} />
            Delete
          </Button>
        )}
      </div>
    </article>
  );
}

export function AccountForm({
  newApprover,
  managed,
  value,
  users,
  departments,
  financeDepartment,
  onClose,
  onSaved,
}: {
  newApprover: boolean;
  managed: string[];
  value: StaffUser | 'new';
  users: StaffUser[];
  departments: string[];
  financeDepartment: string;
  onClose: () => void;
  onSaved: (message?: string) => void;
}) {
  const isFinance = (label: string) =>
    normalizeDepartment(label) === normalizeDepartment(financeDepartment);
  const editing = value !== 'new';
  const editingId = editing ? value.id : '';
  const [email, setEmail] = useState(editing ? value.email : '');
  const [fullName, setFullName] = useState(editing ? value.fullName || '' : '');
  const [accessLevel, setAccessLevel] = useState<AccessLevel | ''>(
    editing ? value.accessLevel || '' : newApprover ? 'approver' : 'staff',
  );
  const matrixAccount =
    editing &&
    value.accessLevel === 'approver' &&
    (!value.assignedDepartments.length ||
      value.assignedDepartments.some((d) => managed.includes(normalizeDepartment(d))));
  const initialDepartment = matrixAccount
    ? '__matrix__'
    : editing
      ? value.department || ''
      : newApprover
        ? '__matrix__'
        : '';
  const [department, setDepartment] = useState(initialDepartment);
  const [logisticsPosition, setLogisticsPosition] = useState<1 | 2 | ''>(
    editing ? value.logisticsPosition || '' : '',
  );
  const logistics = isLogisticsDepartment(department);
  const [active, setActive] = useState(editing ? value.active : true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const occupiedDepartments = new Set(
    users
      .filter(
        (user) =>
          user.id !== editingId &&
          user.accessLevel === 'approver' &&
          user.active &&
          user.department,
      )
      .map((user) => normalizeDepartment(user.department)),
  );
  const headDepartments = departments.filter(
    (item) => !isFinance(item) && !managed.includes(normalizeDepartment(item)),
  );
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const nextEmail = email.trim().toLowerCase();
    if (editing && nextEmail !== value.email.toLowerCase()) {
      if (!window.confirm('Change the login and future notifications to ' + nextEmail + '?'))
        return;
      setBusy(true);
      setError('');
      try {
        const result = await patch<{ warning?: string }>('staff-users/email', {
          userId: value.id,
          previousEmail: value.email,
          email: nextEmail,
        });
        onSaved(result.warning || 'Work email updated. Use the new address to sign in.');
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not change the email.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!accessLevel) {
      setError('Select the access role to assign to this account.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const body = {
        fullName,
        accessLevel,
        department: accessLevel === 'approver' ? department : undefined,
        logisticsPosition: logistics && logisticsPosition ? logisticsPosition : undefined,
      };
      if (editing) await patch('staff-users', { ...body, userId: value.id, active });
      else await post('staff-users', { ...body, email });
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the account.');
    } finally {
      setBusy(false);
    }
  };
  const emailChanged = editing && email.trim().toLowerCase() !== value.email.toLowerCase();
  const detailsChanged =
    editing &&
    (fullName !== (value.fullName || '') ||
      active !== value.active ||
      accessLevel !== (value.accessLevel || '') ||
      department !== initialDepartment ||
      logisticsPosition !== (value.logisticsPosition || ''));
  return (
    <Modal title={editing ? 'Edit account' : 'Add account'} onClose={onClose} size="compact">
      <form onSubmit={submit} className="space-y-4">
        <Text
          label="Work email"
          type="email"
          value={email}
          onChange={setEmail}
          disabled={busy || detailsChanged}
        />
        {emailChanged && (
          <p role="status" className="text-sm">
            Saving changes the staff login and notification address. Roles and assignments stay the
            same.
          </p>
        )}
        {detailsChanged && (
          <p className="text-sm">Save account details before changing the work email.</p>
        )}
        <fieldset disabled={emailChanged || busy} className="space-y-4">
          <Text label="Full name" value={fullName} onChange={setFullName} />
          <div className="field">
            <label htmlFor="account-access-level">Account type</label>
            <select
              id="account-access-level"
              className="input"
              value={accessLevel}
              onChange={(event) => {
                const next = event.target.value as AccessLevel | '';
                setAccessLevel(next);
                if (next === 'staff') setDepartment(financeDepartment);
                else if (next === 'approver' && isFinance(department)) setDepartment('');
              }}
            >
              <option value="">Select access to assign</option>
              <option value="staff">Finance Member</option>
              <option value="approver">Department Head</option>
            </select>
          </div>
          {accessLevel === 'approver' && (
            <div className="field">
              <label htmlFor="account-department">Department</label>
              <select
                className="input"
                id="account-department"
                disabled={matrixAccount}
                required
                value={department}
                onChange={(event) => {
                  setDepartment(event.target.value);
                  setLogisticsPosition('');
                }}
              >
                <option value="">Select department</option>
                {(!editing || matrixAccount) && (
                  <option value="__matrix__">
                    {editing ? 'Managed in approval matrix' : 'Assign later in approval matrix'}
                  </option>
                )}
                {headDepartments.map((item) => {
                  const occupied =
                    !isLogisticsDepartment(item) &&
                    occupiedDepartments.has(normalizeDepartment(item));
                  return (
                    <option key={item} value={item} disabled={occupied}>
                      {item}
                      {occupied ? ' — Department Head already assigned' : ''}
                    </option>
                  );
                })}
              </select>
              <p className="mt-1 text-xs text-slate-500">
                Use the approval matrix for shared heads and custom limits. Assign later creates an
                account without review access.
              </p>
            </div>
          )}
          {accessLevel === 'approver' && logistics && (
            <div className="field">
              <label htmlFor="logistics-tier">Logistics approval tier</label>
              <select
                id="logistics-tier"
                className="input"
                required
                value={logisticsPosition}
                onChange={(event) =>
                  setLogisticsPosition(
                    event.target.value ? (Number(event.target.value) as 1 | 2) : '',
                  )
                }
              >
                <option value="">Choose the approved authority limit</option>
                <option value="1">Up to PHP 30,000 (inclusive)</option>
                <option value="2">Above PHP 30,000</option>
              </select>
              <p className="text-xs text-slate-500">
                Confirm the authorized tier before saving. The other tier is not replaced.
              </p>
            </div>
          )}
          {editing && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={active}
                onChange={(event) => setActive(event.target.checked)}
              />
              Active
            </label>
          )}
        </fieldset>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={
              busy ||
              !email.trim() ||
              (!emailChanged &&
                (!accessLevel ||
                  !fullName ||
                  (accessLevel === 'approver' &&
                    (!department || (logistics && !logisticsPosition)))))
            }
          >
            {busy ? (
              <Spinner />
            ) : emailChanged ? (
              'Save email'
            ) : editing ? (
              'Save changes'
            ) : (
              'Send invite'
            )}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Text({
  label,
  value,
  onChange,
  type = 'text',
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  disabled?: boolean;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      <input
        className="input"
        type={type}
        required
        disabled={disabled}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
