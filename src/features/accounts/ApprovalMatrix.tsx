import { useState, useEffect } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  Search,
  Settings2,
  CornerDownRight,
  ArrowRightLeft,
  Plus,
  Pencil,
  UserPlus,
} from 'lucide-react';
import { Modal, Spinner } from '../../components/ui';
import { get, post } from '../../lib/api';
import {
  groups,
  columns as companies,
  position,
  type Matrix,
  type Ranges,
} from '../../../shared/domain/approval-matrix';
import type { StaffUser } from '../../../shared/contracts/accounts';
import {
  isLogisticsDepartment,
  LOGISTICS_APPROVAL_CEILING,
} from '../../../shared/domain/logistics-approval';
import './approval-matrix.css';
const gem = '/brands/gemcor.png';
const gpi = '/brands/greenlight-power.png';
const previewDefault = (name: string, limit: number) =>
  isLogisticsDepartment(name) ? format(limit || LOGISTICS_APPROVAL_CEILING) : '';
const format = (v: number) =>
  v.toLocaleString('en-PH', {
    minimumFractionDigits: Number.isInteger(v) ? 0 : 2,
    maximumFractionDigits: 2,
  });
const money = (n: number) =>
  '₱' +
  n.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
function parsePHP(s: string) {
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?$/.test(s.trim())) return 0;
  const v = Number(s.trim().replaceAll(',', ''));
  return v > 0 && v < 1e12 ? v : 0;
}

type Props = {
  users: StaffUser[];
  finance: string;
  onClose: () => void;
  onAdd: () => void;
  onSaved: (text: string) => void;
};
export function ApprovalMatrix(props: Props) {
  const [matrix, setMatrix] = useState<Matrix>();
  const [error, fail] = useState('');
  useEffect(() => {
    let live = true;
    get<{ matrix: Matrix }>('department-matrix')
      .then((r) => {
        if (live) setMatrix(r.matrix);
      })
      .catch((e: Error) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, []);
  return matrix ? (
    <Editor {...props} snapshot={matrix} />
  ) : error ? (
    <div role="alert">
      {error} <button onClick={props.onClose}>Back to accounts</button>
    </div>
  ) : (
    <Spinner label="Loading approval rules" />
  );
}
function Editor({
  snapshot,
  users,
  finance,
  onClose,
  onAdd,
  onSaved,
}: Props & { snapshot: Matrix }) {
  const departments = groups(snapshot);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState(''),
    [filter, setFilter] = useState('all');
  const [rules, setRules] = useState<Ranges>([[null, null]]);
  const [limit, setLimit] = useState(0);
  const [company, setCompany] = useState(0),
    [amount, setAmount] = useState('');
  const [dialog, show] = useState<'rules' | 'edit' | 'copy' | 'save' | null>(null);
  const [cell, setCell] = useState([0, 0]),
    [choice, choose] = useState('');
  const [source, setSource] = useState(0);
  const [split, setSplit] = useState(false),
    [draft, setDraft] = useState('');
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const original = selected === null ? null : departments[selected];
  const deptName = original?.name || '';
  const person = (id: string | null) => {
    const u = users.find((u) => u.id === id);
    return u
      ? {
          name: u.fullName || u.email,
          email: u.protected ? 'Finance Head' : u.email,
          pending: u.invitationPending,
          active: u.active,
        }
      : null;
  };
  // Both the saved roster and unsaved edits reserve approvers. Sharing across
  // companies is an explicit action, separate from a new assignment.
  const assigned = new Set(snapshot.heads.map((head) => head.uid));
  for (const id of rules.flat()) if (id) assigned.add(id);
  const eligible = users.filter(
    (u) =>
      u.active &&
      u.invitationPending === false &&
      (u.roles.includes('department_approver') ||
        (u.roles.includes('super_administrator') && deptName === finance)),
  );
  const candidates = eligible.filter((u) => !assigned.has(u.id) && !u.assignedDepartments.length);
  const canShare = (id: string | null) => eligible.some((u) => u.id === id);
  const [row, col] = cell;
  const otherId = rules[row]?.[1 - col];
  const shared =
    otherId && otherId !== rules[row]?.[col] && canShare(otherId) ? person(otherId) : null;
  const both = rules.every((r) => !!r[0] && r[0] === r[1]);
  const nextCent = (n: number) => (Math.round(n * 100) + 1) / 100;
  const tier = (i: number) => (limit ? (i ? 'Above ₱' : 'Up to ₱') + format(limit) : 'All amounts');
  const logistics = isLogisticsDepartment(deptName);
  const amountPHP = logistics ? parsePHP(amount) : null;
  const previewRows =
    amountPHP === null ? rules.map((_, i) => i) : amountPHP ? [position(limit, amountPHP) - 1] : [];
  const dirty =
    original &&
    (limit !== original.limit || JSON.stringify(rules) !== JSON.stringify(original.rows));
  const blocked =
    rules.length === 2 && [0, 1].some((c) => rules[0][c] && rules[0][c] === rules[1][c]);
  const canLeave = () => !dirty || window.confirm('Discard your unsaved approval changes?');
  const close = () => {
    if (!busy) {
      show(null);
      fail('');
    }
  };
  function openDept(i: number) {
    const d = departments[i];
    setSelected(i);
    setRules(d.rows);
    setLimit(d.limit);
    setCompany(0);
    setAmount(previewDefault(d.name, d.limit));
    window.scrollTo(0, 0);
  }
  function edit(i: number, c: number) {
    setCell([i, c]);
    choose('');
    show('edit');
  }
  function change(value: string) {
    setRules(
      rules.map((r, i) =>
        i === row ? [col === 0 ? value || null : r[0], col === 1 ? value || null : r[1]] : r,
      ),
    );
    close();
  }
  function applyRule() {
    const n = split ? parsePHP(draft) : 0;
    if (split && (!n || n > 999999999999.98)) {
      fail('Enter a positive cutoff with up to two decimals.');
      return;
    }
    setRules(split ? [rules[0], rules[1] || [null, null]] : [rules[0]]);
    setLimit(n);
    setAmount(previewDefault(deptName, n));
    close();
  }
  async function save() {
    if (busy || !dirty || blocked) return;
    setBusy(true);
    fail('');
    try {
      await post('department-matrix', { base: deptName, rows: rules, limit, expected: snapshot });
      onSaved(deptName + ' approval rules saved for GEMCOR and Greenlight.');
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Unable to save the approval matrix.');
      setBusy(false);
    }
  }
  const directory = departments
    .map((d, i) => ({ ...d, i }))
    .filter(({ name, rows }) => {
      const text = [
        name,
        ...rows.flatMap((r) => r.flatMap((id) => [person(id)?.name, person(id)?.email])),
      ]
        .join(' ')
        .toLowerCase();
      return (
        text.includes(query.trim().toLowerCase()) &&
        (filter === 'all' ||
          (filter === 'two'
            ? rows.length === 2
            : filter === 'shared'
              ? rows.some((r) => r[0] && r[0] === r[1])
              : rows.some((r) => !r[+filter])))
      );
    });
  return (
    <div className="mx">
      <div className="mx-controls">
        <button
          className="mx-btn"
          onClick={() => {
            if (canLeave()) {
              if (original) setSelected(null);
              else onClose();
            }
          }}
        >
          <ArrowLeft size={15} />
          {original ? 'All departments' : 'Account Management'}
        </button>
        <button
          className="mx-btn"
          onClick={() => {
            if (canLeave()) onAdd();
          }}
        >
          <UserPlus size={16} />
          Add approver
        </button>
      </div>
      {!original ? (
        <>
          <div className="mx-title">
            <h2>Department approvals</h2>
            <p>
              Manage limits and company assignments across {departments.length} departments. Use Add
              department in Account Management to create another.
            </p>
          </div>
          <section className="mx-box">
            <div className="mx-filters">
              <label className="mx-search">
                <Search size={17} />
                <input
                  type="search"
                  placeholder="Search department or approver"
                  aria-label="Search departments or approvers"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <select
                aria-label="Filter departments"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">All assignments</option>
                <option value="0">Missing GEMCOR approver</option>
                <option value="1">Missing Greenlight approver</option>
                <option value="two">Two amount ranges</option>
                <option value="shared">Shared approver</option>
              </select>
              <small aria-live="polite">
                {directory.length} of {departments.length}
              </small>
            </div>
            <div className="mx-directory mx-head">
              <span>Department</span>
              <span>Approval rule</span>
              <span>GEMCOR</span>
              <span>Greenlight</span>
              <span></span>
            </div>
            {directory.map(({ i, name, rows }) => (
              <div key={name} className="mx-directory mx-dir-row">
                <div className="mx-dept-name">
                  <strong>{name}</strong>
                </div>
                <div className="mx-rule-text">
                  {departments[i].limit ? (
                    <>
                      Two ranges<small>Cutoff ₱{format(departments[i].limit)}</small>
                    </>
                  ) : (
                    'All amounts'
                  )}
                </div>
                {companies.map((c, j) => (
                  <div key={c} className="mx-dir-names">
                    <span className="mx-mobile">{c}</span>
                    {rows.map((r, k) => (
                      <span key={k} className={r[j] ? '' : 'mx-missing'}>
                        {rows.length === 2 ? (k ? 'Above · ' : 'Up to · ') : ''}
                        {person(r[j])?.name || 'Unassigned'}
                        {person(r[j])?.pending && (
                          <small className="mx-warn">Invitation pending</small>
                        )}
                      </span>
                    ))}
                  </div>
                ))}
                <button
                  className="mx-btn"
                  aria-label={'Manage ' + name}
                  onClick={() => openDept(i)}
                >
                  Manage
                  <ArrowRight size={14} />
                </button>
              </div>
            ))}
            {!directory.length && (
              <div className="mx-row mx-flex">
                <p>No departments match these filters.</p>
                <button
                  className="mx-btn"
                  onClick={() => {
                    setFilter('all');
                    setQuery('');
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
          </section>

          <p>
            Pending invitations appear beside each name. Amount-based approvals require a confirmed
            email.
          </p>
        </>
      ) : (
        <>
          <div className="mx-title">
            <h2>{deptName} approvers</h2>
            <p>Choose who reviews each company’s requests. Changes are drafts until you save.</p>
          </div>
          <section className="mx-box" aria-label={deptName + ' approval matrix'}>
            <div className="mx-flex mx-rules">
              <span>
                <Settings2 size={17} />
                {limit
                  ? 'Two approvers per company · ₱' + format(limit) + ' cutoff'
                  : 'One approver per company · All amounts'}
              </span>
              <button
                className="mx-btn"
                onClick={() => {
                  setSplit(!!limit);
                  setDraft(limit ? format(limit) : previewDefault(deptName, limit));
                  show('rules');
                }}
              >
                Edit rules
              </button>
              {!both &&
                companies.map(
                  (c, i) =>
                    rules.every((r) => canShare(r[i])) && (
                      <button
                        key={c}
                        className="mx-btn"
                        onClick={() => {
                          setSource(i);
                          show('copy');
                        }}
                      >
                        <ArrowRightLeft size={16} />
                        Use {rules.length === 2 ? 'both ' : ''}
                        {c} {rules.length === 2 ? 'approvers' : 'approver'}
                      </button>
                    ),
                )}
            </div>
            <div className="mx-line mx-header">
              <div>Request amount</div>
              {companies.map((c, i) => (
                <div key={c}>
                  <img alt={c} src={i ? gpi : gem} />
                  <span>
                    {rules.filter((r) => r[i]).length} of {rules.length} assigned
                  </span>
                </div>
              ))}
            </div>
            {rules.map((r, i) => (
              <div key={i} className="mx-line mx-record">
                <div className="mx-range">
                  <strong>{tier(i)}</strong>
                  <small>
                    {limit > 0
                      ? i === 0
                        ? money(limit) + ' included'
                        : 'From ' + money(nextCent(limit))
                      : 'No upper limit'}
                  </small>
                </div>
                {r.map((email, c) => {
                  const p = person(email);
                  return (
                    <div key={c}>
                      <span className="mx-mobile">{companies[c]}</span>
                      <button
                        className={'mx-person ' + (!p ? 'mx-empty' : '')}
                        aria-label={
                          (p ? 'Edit ' : 'Assign ') +
                          companies[c] +
                          ' ' +
                          tier(i) +
                          (p ? ' ' + p.name : '')
                        }
                        onClick={() => edit(i, c)}
                      >
                        {p ? (
                          <>
                            <span className={'mx-avatar ' + (i ? 'mx-blue' : '')}>
                              {p.name
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((n) => n[0])
                                .join('')}
                            </span>
                            <span className="mx-name">
                              <strong>{p.name}</strong>
                              <small>
                                {p.pending ? 'Invitation pending · ' : ''}
                                {p.email}
                              </small>
                            </span>
                            <Pencil size={15} />
                          </>
                        ) : (
                          <>
                            <Plus size={17} /> Assign {companies[c]}
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
          <section className="mx-box mx-test">
            <h3>
              <CornerDownRight size={18} aria-hidden="true" /> Who will review this request?
            </h3>
            <div className={logistics ? 'mx-grid' : 'mx-grid mx-company-only'}>
              <div>
                <span className="mx-label">Company</span>
                <div className="mx-select">
                  {companies.map((c, i) => (
                    <button
                      key={c}
                      aria-pressed={company === i}
                      onClick={() => {
                        setCompany(i);
                      }}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              {logistics && (
                <div>
                  <label>
                    Request amount (PHP)
                    <input
                      inputMode="decimal"
                      value={amount}
                      onChange={(e) => {
                        setAmount(e.target.value);
                      }}
                    />
                  </label>
                  {limit > 0 && (
                    <div className="mx-quick">
                      {[format(limit), format(nextCent(limit))].map((v) => (
                        <button
                          key={v}
                          onClick={() => {
                            setAmount(v);
                          }}
                        >
                          ₱{v}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <div aria-live="polite">
                <span className="mx-label">
                  {previewRows.length > 1 ? 'Approvers by amount' : 'Assigned approver'}
                </span>
                {!previewRows.length && (
                  <div className="mx-out mx-warn">
                    <AlertCircle size={17} />
                    <span>
                      <strong>Invalid amount</strong>
                      <small>Enter a positive amount with up to 2 decimals.</small>
                    </span>
                  </div>
                )}
                {previewRows.map((index) => {
                  const approver = person(rules[index][company]);
                  const available = approver && !(limit && approver.pending);
                  return (
                    <div key={index} className={available ? 'mx-out' : 'mx-out mx-warn'}>
                      {available ? <CheckCircle2 size={17} /> : <AlertCircle size={17} />}
                      <span>
                        {previewRows.length > 1 && <small>{tier(index)}</small>}
                        <strong>
                          {available
                            ? approver.name
                            : approver?.pending
                              ? 'Invitation pending'
                              : 'No approver assigned'}
                        </strong>
                        <small>
                          {available
                            ? approver.email
                            : approver?.pending
                              ? 'Confirmation required before approval.'
                              : 'Assign ' +
                                companies[company] +
                                (previewRows.length > 1 ? '' : ' · ' + tier(index))}
                        </small>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
          {dirty && (
            <div className="mx-savebar">
              <p className={blocked ? 'mx-warn' : ''}>
                {blocked
                  ? 'Choose different people for the two ranges in each company.'
                  : 'Unsaved changes for ' + deptName}
              </p>
              <button className="mx-btn" onClick={() => openDept(selected!)}>
                Discard
              </button>
              <button className="mx-btn solid" disabled={blocked} onClick={() => show('save')}>
                Review changes
              </button>
            </div>
          )}
        </>
      )}
      {dialog && (
        <Modal
          size="compact"
          onClose={close}
          title={
            deptName +
            ' · ' +
            (dialog === 'rules'
              ? 'Approval rules'
              : dialog === 'edit'
                ? companies[col] + ' approver'
                : dialog === 'save'
                  ? 'Review changes'
                  : 'Share approvers')
          }
        >
          <div className="mx mx-modal">
            {dialog === 'rules' && (
              <>
                <fieldset className="mx-modes">
                  <legend>Approval rule for both companies</legend>
                  {[false, true].map((v, i) => (
                    <label key={i}>
                      <input
                        type="radio"
                        name="mode"
                        checked={split === v}
                        onChange={() => {
                          setSplit(v);
                          fail('');
                        }}
                      />
                      <span>
                        <strong>
                          {v ? 'Two approvers by amount' : 'One approver for all amounts'}
                        </strong>
                        <small>
                          {v
                            ? 'Each request goes to one approver based on the total.'
                            : 'Choose one person for each company.'}
                        </small>
                      </span>
                    </label>
                  ))}
                </fieldset>
                {split && (
                  <>
                    <label>
                      Cutoff amount (PHP)
                      <input
                        required
                        inputMode="decimal"
                        value={draft}
                        onChange={(e) => {
                          setDraft(e.target.value);
                          fail('');
                        }}
                      />
                    </label>
                    {parsePHP(draft) > 0 && (
                      <div className="mx-review">
                        <strong>Up to {money(parsePHP(draft))}</strong>
                        <p>First approver, including the cutoff</p>
                        <strong>From {money(nextCent(parsePHP(draft)))}</strong>
                        <p>Second approver</p>
                      </div>
                    )}
                  </>
                )}

                <p>
                  {limit && !split
                    ? 'The lower range will cover all amounts. Upper assignments will be removed.'
                    : 'The limit applies to both companies. Each request has one approver.'}
                </p>
                <div className="mx-actions">
                  <button className="mx-btn" onClick={close}>
                    Cancel
                  </button>
                  <button className="mx-btn solid" onClick={applyRule}>
                    Apply rule
                  </button>
                </div>
              </>
            )}
            {dialog === 'edit' && (
              <>
                <h3>{tier(row)}</h3>
                <label>
                  Assigned approver
                  <select
                    value={choice}
                    disabled={!candidates.length}
                    onChange={(e) => choose(e.target.value)}
                  >
                    <option value="" disabled>
                      {candidates.length ? 'Choose an approver' : 'No available approvers'}
                    </option>
                    {candidates.map((u) => (
                      <option value={u.id} key={u.id}>
                        {u.fullName || u.email} · {u.protected ? 'Finance Head' : u.email}
                      </option>
                    ))}
                  </select>
                </label>
                {!candidates.length && (
                  <p>Only confirmed approvers without an assignment are listed.</p>
                )}
                {otherId && shared && (
                  <button className="mx-same" onClick={() => change(otherId)}>
                    Use {companies[1 - col]} approver · {shared.name}
                  </button>
                )}
                <div className="mx-actions">
                  {rules[row][col] && (
                    <button className="mx-remove" onClick={() => change('')}>
                      Unassign
                    </button>
                  )}
                  <button className="mx-btn" onClick={close}>
                    Cancel
                  </button>
                  <button
                    className="mx-btn solid"
                    disabled={!choice}
                    onClick={() => change(choice)}
                  >
                    Apply
                  </button>
                </div>
              </>
            )}
            {dialog === 'copy' && (
              <>
                <p>
                  Use the {companies[source]} assignments for {companies[1 - source]} in all ranges?
                  This replaces the current draft for {companies[1 - source]}.
                </p>
                <div className="mx-actions">
                  <button className="mx-btn" onClick={close}>
                    Cancel
                  </button>
                  <button
                    className="mx-btn solid"
                    onClick={() => {
                      setRules(rules.map((r) => [r[source], r[source]]));
                      close();
                    }}
                  >
                    Apply
                  </button>
                </div>
              </>
            )}
            {dialog === 'save' && (
              <>
                <p>
                  Save these live assignments? Each company will have a separate department entry.
                  Missing assignments block requests.
                </p>
                {companies.map((c, j) => (
                  <div key={c}>
                    <h3>{c}</h3>
                    {rules.map((r, i) => (
                      <div key={i}>
                        <strong>{tier(i)}</strong> · {person(r[j])?.name || 'Unassigned'}{' '}
                        {person(r[j])?.pending ? ' · Pending invitation' : ''}
                      </div>
                    ))}
                  </div>
                ))}
                <div className="mx-actions">
                  <button className="mx-btn" disabled={busy} onClick={close}>
                    Cancel
                  </button>
                  <button className="mx-btn solid" disabled={busy} onClick={() => void save()}>
                    {busy ? 'Saving…' : 'Save changes'}
                  </button>
                </div>
              </>
            )}
            {error && (
              <p role="alert" className="mx-warn">
                {error}
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
