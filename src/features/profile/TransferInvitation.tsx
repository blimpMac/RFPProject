import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../components/AuthProvider';
import { Button, Spinner, Modal } from '../../components/ui';
import { post } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { manilaDate } from '../../lib/format';
import { transferScope, type TransferInvite } from '../../../shared/domain/head-transfer';
import './transfer.css';

export default function TransferInvitation() {
  const { session, refresh } = useAuth();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('transfer'));
  const [invite, set] = useState<TransferInvite>(),
    [error, fail] = useState(''),
    [busy, wait] = useState(false),
    [setup, sent] = useState(false),
    [done, finish] = useState(''),
    [name, write] = useState(''),
    [confirm, show] = useState<'accept' | 'decline' | ''>('');
  useEffect(() => {
    let active = true;
    if (!token) {
      fail('Open the complete link in your transfer email.');
      return;
    }
    post<{ invite: TransferInvite }>('head-transfer', { action: 'inspect', token })
      .then((r) => {
        if (active) set(r.invite);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [token]);
  async function respond(action: 'setup' | 'accept' | 'decline') {
    if (busy) return;
    wait(true);
    fail('');
    try {
      await post('head-transfer', {
        action,
        token,
        fullName: action === 'setup' ? name.trim() : undefined,
      });
      if (action === 'setup') {
        sent(true);
        return;
      }
      finish(action);
      history.replaceState(null, '', location.pathname);
      if (action === 'accept') await refresh();
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Please try again.');
    } finally {
      wait(false);
      show('');
    }
  }
  const verified =
    session?.user.email?.toLowerCase() === invite?.recipient && session?.user.email_confirmed_at;
  return (
    <main className="tr-wrap min-h-screen items-center px-4 py-8">
      <section className="card tr-form mx-auto w-full max-w-xl">
        <header>
          <span className="tr-icon">
            <ArrowRightLeft />
          </span>
          <div>
            <small>Greenlight RFP</small>
            <h2>
              {done
                ? 'Transfer ' + (done === 'accept' ? 'complete' : 'declined')
                : 'Role transfer invitation'}
            </h2>
          </div>
        </header>
        {error && <div role="alert">{error}</div>}
        {done ? (
          <>
            <p role="status">
              {done === 'accept'
                ? 'You now hold the role. Pending reviews are available in your approval queue.'
                : 'The original head retains the role.'}
            </p>
            <Link className="btn btn-primary" to={done === 'accept' ? '/admin/approvals' : '/'}>
              {done === 'accept' ? 'Open approval queue' : 'Return to RFP'}
            </Link>
          </>
        ) : !invite ? (
          !error && <Spinner label="Checking invitation" />
        ) : (
          <>
            <div className="tr-summary">
              <small>{invite.finance ? 'Finance Head' : 'Department Head'}</small>
              <b>{transferScope(invite)}</b>
              <small>Invited by</small>
              <b>{invite.sender}</b>
              <small>New head</small>
              <b>{invite.recipient}</b>
              <small>Expires {manilaDate(invite.expires, true)} PHT</small>
            </div>
            <div className="tr-info">
              <ShieldCheck />
              <p>
                {invite.finance
                  ? 'Accepting gives you Finance Head administration and approval authority and replaces any Finance Member access.'
                  : 'Accepting transfers this assignment and its pending reviews to you.'}{' '}
                The current head will lose this role.
              </p>
            </div>
            {verified ? (
              <Button disabled={busy} onClick={() => show('accept')}>
                Accept role
              </Button>
            ) : invite.needsSetup ? (
              <>
                {setup ? (
                  <>
                    <p role="status">
                      Check your email for the account setup link. Set your password, sign in, then
                      reopen this invitation to accept the role.
                    </p>
                    <Button onClick={() => window.location.reload()}>I’ve set my password</Button>
                  </>
                ) : (
                  <form
                    className="tr-stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void respond('setup');
                    }}
                  >
                    <p>
                      Verify your email and set a password before accepting. We’ll send a separate
                      setup link to the invited address.
                    </p>
                    <div className="field">
                      <label htmlFor="full-name">Full name</label>
                      <input
                        className="input"
                        id="full-name"
                        type="text"
                        required
                        minLength={2}
                        maxLength={100}
                        value={name}
                        onChange={(e) => write(e.target.value)}
                      />
                    </div>
                    <Button disabled={busy}>Send account setup email</Button>
                  </form>
                )}
              </>
            ) : session ? (
              <>
                <p>Sign out of your current account, then sign in with the invited email.</p>
                <Button
                  disabled={busy}
                  onClick={async () => {
                    const result = await supabase.auth.signOut({ scope: 'local' });
                    if (result.error) fail(result.error.message);
                  }}
                >
                  Sign out
                </Button>
              </>
            ) : (
              <form
                className="tr-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy) return;
                  const password = String(new FormData(e.currentTarget).get('password'));
                  wait(true);
                  fail('');
                  try {
                    const r = await supabase.auth.signInWithPassword({
                      email: invite.recipient,
                      password,
                    });
                    if (r.error) fail(r.error.message);
                  } catch {
                    fail('Unable to sign in. Try again.');
                  } finally {
                    wait(false);
                  }
                }}
              >
                <div className="field">
                  <label htmlFor="transfer-password">RFP password for {invite.recipient}</label>
                  <input
                    required
                    type="password"
                    className="input"
                    autoComplete="current-password"
                    id="transfer-password"
                    name="password"
                  />
                </div>
                <Button disabled={busy}>Sign in to review</Button>
                <Link target="_blank" rel="noopener" to="/admin/forgot-password">
                  Forgot password?
                </Link>
              </form>
            )}
            <Button variant="secondary" disabled={busy} onClick={() => show('decline')}>
              Decline invitation
            </Button>
            {confirm && (
              <Modal
                title={confirm === 'accept' ? 'Accept role' : 'Decline invitation'}
                size="compact"
                onClose={() => {
                  if (!busy) show('');
                }}
              >
                <div className="tr-confirm tr-stack">
                  <p>
                    {confirm === 'accept'
                      ? 'Take over ' + transferScope(invite) + ' as ' + invite.recipient + ' now?'
                      : 'Declining closes this invitation. No permissions will change.'}
                  </p>
                  <div className="tr-buttons tr-end">
                    <Button disabled={busy} variant="secondary" onClick={() => show('')}>
                      Back
                    </Button>
                    <Button disabled={busy} onClick={() => respond(confirm)}>
                      {busy ? (
                        <Spinner label="Saving" />
                      ) : confirm === 'accept' ? (
                        'Confirm acceptance'
                      ) : (
                        'Confirm decline'
                      )}
                    </Button>
                  </div>
                </div>
              </Modal>
            )}
          </>
        )}
      </section>
    </main>
  );
}
