import { useEffect, useMemo, useState } from 'react';
import { Search, UserPlus } from 'lucide-react';
import { ApprovalMatrix } from '../features/accounts/ApprovalMatrix';
import { Navigate, useSearchParams } from 'react-router-dom';
import type { StaffUser } from '../../shared/contracts/accounts';
import { useAuth } from '../components/AuthProvider';
import { Button, Spinner } from '../components/ui';
import { DepartmentManager } from '../features/accounts/DepartmentManager';
import { AccountPagination } from '../features/accounts/AccountPagination';
import { FinanceEmailChecklist } from '../features/accounts/FinanceEmailChecklist';
import { AccountForm, AccountRow } from '../features/accounts/AccountManagementForms';
import { useAccountDirectory } from '../features/accounts/useAccountDirectory';
import { financeEmailTypes } from '../../shared/constants/finance-email-types';
import { del, post } from '../lib/api';

type AccessFilter = 'all' | 'approver' | 'staff' | 'unassigned';
const PAGE_SIZE = 6;
export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const matrix = params.get('view') === 'departments';
  const [newApprover, setNewApprover] = useState(false);
  const { roles, session } = useAuth();
  const isSuper = roles.includes('super_administrator');
  const currentUserId = session?.user.id;
  const { users, managed, departments, financeDepartment, loading, error, setError, load } =
    useAccountDirectory(isSuper);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [accessFilter, setAccessFilter] = useState<AccessFilter>('all');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState('');
  const [notice, setNotice] = useState('');
  const [account, setAccount] = useState<StaffUser | 'new'>();
  const [notificationAccount, setNotificationAccount] = useState<StaffUser>();

  useEffect(() => setPage(1), [accessFilter, search, statusFilter]);

  const filteredUsers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return users
      .filter((user) => {
        if (user.id === currentUserId) return false;
        const statusMatches =
          statusFilter === 'all' || (statusFilter === 'active' ? user.active : !user.active);
        const accessMatches =
          accessFilter === 'all' ||
          (accessFilter === 'approver' && user.accessLevel === 'approver') ||
          (accessFilter === 'staff' && user.accessLevel === 'staff') ||
          (accessFilter === 'unassigned' && user.accessLevel === null);
        const searchMatches =
          !query ||
          [
            user.fullName,
            user.email,
            user.department,
            ...user.assignedDepartments,
            ...user.roles,
          ].some((value) => value?.toLowerCase().includes(query));
        return statusMatches && accessMatches && searchMatches;
      })
      .sort((a, b) => (a.fullName || a.email).localeCompare(b.fullName || b.email));
  }, [accessFilter, currentUserId, search, statusFilter, users]);
  const unassigned = financeEmailTypes.filter(
    ({ id }) =>
      !users.some(
        (user) =>
          user.active &&
          user.roles.includes('finance_reviewer') &&
          !user.roles.includes('super_administrator') &&
          user.financeNotificationTypes?.includes(id),
      ),
  );
  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const firstVisible = (currentPage - 1) * PAGE_SIZE;
  const paginatedUsers = filteredUsers.slice(firstVisible, firstVisible + PAGE_SIZE);

  async function sendLink(user: StaffUser, invite: boolean) {
    const label = invite ? 'invitation' : 'password reset link';
    if (!window.confirm('Send a new ' + label + ' to ' + user.email + '?')) return;
    setBusyId(user.id);
    setError('');
    setNotice('');
    try {
      await post(invite ? 'staff-users/invite' : 'staff-users/reset-password', { userId: user.id });
      setNotice((invite ? 'Invitation' : 'Password reset link') + ' sent to ' + user.email + '.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send the link.');
    } finally {
      setBusyId('');
    }
  }
  async function removeUser(user: StaffUser) {
    if (!window.confirm(`Delete ${user.fullName || 'this account'}? This cannot be undone.`))
      return;
    setBusyId(user.id);
    setError('');
    setNotice('');
    try {
      await del('staff-users', { userId: user.id });
      setNotice('Account deleted. Its department is now available for another Department Head.');
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not delete the account.');
    } finally {
      setBusyId('');
    }
  }

  if (!isSuper) return <Navigate to="/admin" replace />;
  if (loading) return <Spinner label="Loading accounts" />;
  if (matrix && !error && !account)
    return (
      <ApprovalMatrix
        users={users}
        finance={financeDepartment}
        onClose={() => setParams({})}
        onAdd={() => {
          setNewApprover(true);
          setAccount('new');
        }}
        onSaved={(message) => {
          setNotice(message);
          setParams({});
          void load();
        }}
      />
    );
  return (
    <div className="space-y-4">
      <section className="account-page-hero">
        <div className="account-page-heading">
          <div>
            <p className="eyebrow">Administration / Access control</p>
            <h1>Account Management</h1>
            <p>Manage staff access, department ownership, and Finance assignments.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                setError('');
                setParams({ view: 'departments' });
              }}
            >
              All departments
            </Button>
            <DepartmentManager
              departments={departments}
              users={users}
              financeDepartment={financeDepartment}
              onSaved={(message) => {
                setNotice(message);
                void load();
              }}
            />
            <Button
              onClick={() => {
                setNewApprover(false);
                setAccount('new');
              }}
            >
              <UserPlus size={16} />
              Add account
            </Button>
          </div>
        </div>
        <div className="account-summary-grid" aria-label="Account summary">
          <article>
            <span>Total accounts</span>
            <strong>{users.length}</strong>
            <small>Excluding your own login</small>
          </article>
          <article>
            <span>Active accounts</span>
            <strong>{users.filter((user) => user.active).length}</strong>
            <small>Currently enabled</small>
          </article>
          <article>
            <span>Finance Members</span>
            <strong>{users.filter((user) => user.accessLevel === 'staff').length}</strong>
            <small>Finance processing access</small>
          </article>
          <article>
            <span>Department Heads</span>
            <strong>{users.filter((user) => user.accessLevel === 'approver').length}</strong>
            <small>Department approval access</small>
          </article>
        </div>
      </section>
      {!error && unassigned.length > 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
        >
          <strong>Unassigned request types</strong>
          <p>{unassigned.map((type) => type.label).join(' · ')}</p>
          <p className="mt-1">
            Only the Finance Head can assign these types. Open a Finance Member’s Assignment
            checklist to enable alerts, queue access and processing.
          </p>
        </div>
      )}
      {error && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="rounded bg-emerald-50 p-3 text-sm text-emerald-800" role="status">
          {notice}
        </p>
      )}
      <section className="account-directory card overflow-hidden" aria-label="Account directory">
        <div className="account-directory-toolbar grid gap-3 border-b p-4 lg:grid-cols-[minmax(18rem,1fr)_13rem_13rem]">
          <div className="field">
            <label htmlFor="account-search">Search</label>
            <div className="relative">
              <Search
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                size={16}
              />
              <input
                id="account-search"
                className="input !pl-10"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name, department, or email"
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="account-access-filter">Access</label>
            <select
              id="account-access-filter"
              className="input"
              value={accessFilter}
              onChange={(event) => setAccessFilter(event.target.value as AccessFilter)}
            >
              <option value="all">All access</option>
              <option value="approver">Department Heads</option>
              <option value="staff">Finance Members</option>
              <option value="unassigned">Access not assigned</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="account-status-filter">Status</label>
            <select
              id="account-status-filter"
              className="input"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)}
            >
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>
        <div className="account-directory-list">
          {paginatedUsers.map((user) => (
            <AccountRow
              key={user.id}
              user={user}
              busy={busyId === user.id}
              onEdit={() => setAccount(user)}
              onNotifications={() => setNotificationAccount(user)}
              onLink={(invite) => void sendLink(user, invite)}
              onRemove={() => void removeUser(user)}
            />
          ))}
          {!paginatedUsers.length && (
            <p className="p-10 text-center text-sm text-slate-500">No matching accounts.</p>
          )}
        </div>
        <AccountPagination
          currentPage={currentPage}
          totalPages={totalPages}
          firstVisible={firstVisible}
          itemCount={filteredUsers.length}
          pageSize={PAGE_SIZE}
          itemLabel="accounts"
          onPageChange={setPage}
        />
      </section>
      {account && (
        <AccountForm
          newApprover={newApprover}
          managed={managed}
          value={account}
          users={users.filter((user) => user.id !== currentUserId)}
          departments={departments}
          financeDepartment={financeDepartment}
          onClose={() => setAccount(undefined)}
          onSaved={async (message) => {
            const added = account === 'new';
            setAccount(undefined);
            setNotice(message || (added ? 'Account invitation sent.' : 'Account updated.'));
            await load();
          }}
        />
      )}
      {notificationAccount && (
        <FinanceEmailChecklist
          user={notificationAccount}
          onClose={() => setNotificationAccount(undefined)}
          onSaved={async (allowedTypes) => {
            setNotificationAccount(undefined);
            setNotice(
              allowedTypes.length === 0
                ? 'All Finance assignments, approval access and request alerts removed for this member.'
                : 'Finance assignments saved. The member’s queue, approvals and alerts now follow the checklist.',
            );
            await load();
          }}
        />
      )}
    </div>
  );
}
