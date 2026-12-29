import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRightLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  History,
  Mail,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../components/AuthProvider';
import { Button, Modal, Spinner } from '../../components/ui';
import { get, post } from '../../lib/api';
import { manilaDate } from '../../lib/format';
import {
  transferScope,
  type TransferList,
  type Assignment,
  type TransferEvent,
} from '../../../shared/domain/head-transfer';
import './transfer.css';

export default function TransferPage() {
  const { identity, roles } = useAuth();
  const [data, set] = useState<TransferList>(),
    [chosen, choose] = useState(''),
    [error, fail] = useState('');
  const allowed = roles.includes('department_approver') || roles.includes('super_administrator');
  const load = useCallback(async () => {
    try {
      set(await get<TransferList>('profile/transfers'));
      fail('');
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Failed to load transfers.');
    }
  }, []);
  useEffect(() => {
    if (allowed) {
      void load();
      window.addEventListener('focus', load);
      return () => window.removeEventListener('focus', load);
    }
  }, [allowed, load]);
  if (!allowed || !identity) return <p>Only an assigned head can transfer a role.</p>;
  if (error)
    return (
      <div role="alert">
        {error} <Button onClick={load}>Reload</Button>
      </div>
    );
  if (!data) return <Spinner label="Loading your assignments" />;
  const assignment = data.assignments.find((a) => a.id === chosen) ?? data.assignments[0];
  const pending = data.history.find(
    (e) =>
      e.state === 'Pending' &&
      e.assignment_id === assignment?.id &&
      e.sender_email === identity.email.toLowerCase(),
  );
  return (
    <div className="tr-wrap">
      {data.assignments.length > 1 && (
        <div className="field">
          <label htmlFor="role-assignment">Assignment to transfer</label>
          <select
            id="role-assignment"
            className="input"
            value={assignment.id}
            onChange={(e) => choose(e.target.value)}
          >
            {data.assignments.map((a) => (
              <option key={a.id} value={a.id}>
                {transferScope(a)}
              </option>
            ))}
          </select>
        </div>
      )}
      {assignment ? (
        <TransferForm
          key={assignment.id}
          a={assignment}
          pending={pending}
          name={identity.fullName}
          email={identity.email}
          load={load}
        />
      ) : (
        <p>
          No department head assignment is currently available. Sign in again if your role changed.
        </p>
      )}
      <section className="card tr-history">
        <h2>
          <History />
          Transfer history
        </h2>
        {!data.history.length && <p>No transfers yet.</p>}
        {data.history.map((e) => (
          <article key={e.id} className="tr-event">
            <div>
              <b>
                {e.sender_email} → {e.recipient}
              </b>
              <small>
                {transferScope({
                  department: e.department,
                  finance: e.finance,
                  position: e.tier,
                  includesOther: false,
                })}{' '}
                · {manilaDate(e.created_at, true)} PHT
              </small>
              {(e.ended_at || e.state === 'Expired') && (
                <small>
                  {e.state} {manilaDate(e.ended_at || e.expires_at, true)} PHT
                </small>
              )}
            </div>
            <span className={'tr-status ' + e.state}>{e.state}</span>
          </article>
        ))}
      </section>
    </div>
  );
}

function TransferForm({
  a,
  pending,
  name,
  email,
  load,
}: {
  a: Assignment;
  pending?: TransferEvent;
  name: string;
  email: string;
  load: () => Promise<void>;
}) {
  const [address, write] = useState(''),
    [error, fail] = useState(''),
    [notice, tell] = useState(''),
    [action, show] = useState<'send' | 'cancel' | 'resend' | ''>(''),
    [ok, agree] = useState(false),
    [busy, wait] = useState(false);
  const title = a.finance ? 'Finance Head' : 'Department Head';
  const recipient = pending?.recipient ?? address.trim().toLowerCase();
  const scope = transferScope(a);
  function review(cmd: typeof action) {
    fail('');
    tell('');
    agree(false);
    if (
      cmd === 'send' &&
      (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(recipient) || recipient === email.trim().toLowerCase())
    ) {
      fail('Enter a valid work email different from your own.');
      document.getElementById('successor')?.focus();
      return;
    }
    show(cmd);
  }
  async function submit() {
    if (!action || busy || (action === 'send' && !ok)) return;
    wait(true);
    fail('');
    try {
      await post(
        'profile/transfers',
        action === 'cancel'
          ? { action, id: pending?.id }
          : {
              action: 'send',
              assignment: a.id,
              email: recipient,
              confirmed: true,
              replaces: action === 'resend' ? pending?.id : undefined,
            },
      );
      tell(
        action === 'cancel'
          ? 'Invitation cancelled. Your role is unchanged.'
          : 'Invitation sent to ' + recipient + '.',
      );
      write('');
      show('');
    } catch (e) {
      show('');
      fail(e instanceof Error ? e.message : 'Check your transfer status and try again.');
    } finally {
      await load();
      wait(false);
    }
  }
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(
      () => void load(),
      Math.max(500, Date.parse(pending.expires_at) - Date.now() + 500),
    );
    return () => clearTimeout(timer);
  }, [pending, load]);
  return (
    <div className="tr-grid">
      <aside className="card tr-person">
        <div className="tr-who">
          <span className="tr-avatar">
            {name
              .split(/\s+/)
              .slice(0, 2)
              .map((s) => s[0])
              .join('')
              .toUpperCase()}
          </span>
          <div>
            <h2>{name}</h2>
            <div className="tr-role">
              <CheckCircle2 />
              {title}
            </div>
          </div>
        </div>
        <div className="tr-block">
          <Mail />
          <div>
            <small>Account email</small>
            <b>{email}</b>
          </div>
        </div>
        <div className="tr-block">
          <Building2 />
          <div>
            <small>Department</small>
            <b>{a.department}</b>
            {scope !== a.department && <span>{scope}</span>}
          </div>
        </div>
        <Link className="tr-block tr-queue" to="/admin/approvals">
          <ClipboardCheck />
          <div>
            <small>Pending department reviews</small>
            <b>
              {a.reviews} {a.reviews === 1 ? 'request' : 'requests'}
            </b>
          </div>
          <ChevronRight />
        </Link>
      </aside>
      <section className="card tr-form">
        <header>
          <span className="tr-icon">
            <ArrowRightLeft />
          </span>
          <div>
            <h2>Transfer {title} role</h2>
            <p>
              {pending
                ? 'Your access stays in place until the recipient accepts.'
                : 'Invite someone to take over your role using their work email.'}
            </p>
          </div>
        </header>
        {notice && (
          <div className="tr-outcome" role="status">
            <CheckCircle2 />
            {notice}
          </div>
        )}
        {error && <div role="alert">{error}</div>}
        {pending ? (
          <>
            <div className="tr-wait">
              <span className="tr-status Pending">
                <Clock3 />
                Awaiting acceptance
              </span>
              <b>{recipient}</b>
              <small>Expires {manilaDate(pending.expires_at, true)} PHT</small>
            </div>
            <div className="tr-buttons">
              <Button disabled={busy} onClick={() => review('resend')}>
                Resend invitation
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => review('cancel')}>
                Cancel invitation
              </Button>
            </div>
          </>
        ) : (
          <form
            className="tr-stack"
            onSubmit={(e) => {
              e.preventDefault();
              review('send');
            }}
          >
            <div className="field">
              <label htmlFor="successor">New {title} email</label>
              <div className="tr-email">
                <Mail />
                <input
                  className="input"
                  id="successor"
                  required
                  maxLength={160}
                  autoComplete="off"
                  type="email"
                  value={address}
                  placeholder="name@company.com"
                  onChange={(e) => {
                    write(e.target.value);
                    fail('');
                    tell('');
                  }}
                />
              </div>
              <small>You keep your role until the recipient signs in and accepts.</small>
            </div>
            <div className="tr-info">
              <ShieldCheck />
              <div>
                <b>When the recipient accepts</b>
                <p>
                  {a.finance
                    ? 'The new Finance Head will manage staff accounts, department assignments and approvals across all departments.'
                    : 'Only this assignment will transfer. Other departments and Logistics tiers stay with their current heads.'}{' '}
                  Your pending reviews will move to the new head. Past decisions stay under the
                  original approver’s name.
                </p>
              </div>
            </div>
            <div className="tr-buttons tr-end">
              <Button disabled={busy}>
                Review transfer <ArrowRight size={17} />
              </Button>
            </div>
          </form>
        )}
      </section>
      {action && (
        <Modal
          title={
            action === 'send'
              ? 'Review transfer'
              : action === 'resend'
                ? 'Resend invitation'
                : 'Cancel invitation'
          }
          onClose={() => {
            if (!busy) show('');
          }}
          size="compact"
        >
          <div className="tr-confirm tr-stack">
            <div className="tr-summary">
              <small>{title}</small>
              <b>{scope}</b>
              <small>Current account</small>
              <b>{email}</b>
              <small>New head</small>
              <b>{recipient}</b>
            </div>
            {action === 'send' ? (
              <>
                <p>
                  The invitation expires in 24 hours. You can cancel it until the recipient accepts.
                </p>
                <label>
                  <input type="checkbox" checked={ok} onChange={(e) => agree(e.target.checked)} />I
                  understand that acceptance removes my{' '}
                  {a.finance
                    ? 'Finance Head approval and administration rights'
                    : 'approval rights for this assignment'}{' '}
                  and gives them to the recipient.
                </label>
              </>
            ) : (
              <p>
                {action === 'resend'
                  ? 'A new invitation will replace the existing link and expire in 24 hours.'
                  : 'The invitation will stop working. Your role will stay the same.'}
              </p>
            )}
            <div className="tr-buttons tr-end">
              <Button disabled={busy} variant="secondary" onClick={() => show('')}>
                Back
              </Button>
              <Button disabled={busy || (action === 'send' && !ok)} onClick={submit}>
                {busy ? (
                  <Spinner label="Saving" />
                ) : action === 'cancel' ? (
                  'Confirm cancellation'
                ) : (
                  <>
                    <Send size={16} />
                    {action === 'resend' ? 'Confirm resend' : 'Send invitation'}
                  </>
                )}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
