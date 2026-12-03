import { useEffect, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { Button, Spinner } from '../components/ui';
import { supabase } from '../lib/supabase';

type RecoveryResponse = { ok?: boolean; email?: string; error?: string };
type Stage = 'request' | 'sending' | 'sent' | 'processing' | 'complete' | 'invalid';

export function AccountRecoveryPage() {
  const [oldEmail, setOldEmail] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [stage, setStage] = useState<Stage>('request');
  const [error, setError] = useState('');
  const [updatedEmail, setUpdatedEmail] = useState('');
  const attempted = useRef(false);

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const callbackPresent =
      search.has('code') ||
      hash.has('access_token') ||
      hash.has('code') ||
      search.get('type') === 'magiclink' ||
      hash.get('type') === 'magiclink';
    if (!callbackPresent) return;

    let active = true;
    let expiryTimer: number | undefined;

    const finish = (session: Session | null) => {
      if (!session || attempted.current) return;
      attempted.current = true;
      if (expiryTimer) window.clearTimeout(expiryTimer);
      setStage('processing');
      window.setTimeout(async () => {
        try {
          const response = await fetch('/api/auth/account-recover/complete', {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({}),
          });
          const payload = (await response.json().catch(() => ({}))) as RecoveryResponse;
          if (!response.ok || !payload.ok) {
            throw new Error(
              payload.error || 'This one-time recovery link is invalid or has expired.',
            );
          }
          window.history.replaceState({}, document.title, '/admin/recover-account');
          setUpdatedEmail(payload.email || session.user.email || '');
          await supabase.auth.signOut({ scope: 'local' });
          if (active) setStage('complete');
        } catch (cause) {
          if (active) {
            setError(
              cause instanceof Error ? cause.message : 'Account recovery could not be completed.',
            );
            setStage('invalid');
          }
        }
      }, 0);
    };

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') {
        finish(session);
      }
    });

    void supabase.auth
      .getSession()
      .then(({ data: sessionData, error: sessionError }) => {
        if (!active) return;
        if (sessionError) {
          setError(sessionError.message);
          setStage('invalid');
        } else if (sessionData.session) {
          finish(sessionData.session);
        } else {
          expiryTimer = window.setTimeout(() => {
            if (active && !attempted.current) {
              setError(
                'No valid one-time verification session was found. Request a fresh recovery link and open it from your current registered email address.',
              );
              setStage('invalid');
            }
          }, 12_000);
        }
      })
      .catch(() => {
        if (active) {
          setError('The one-time login link could not be verified. Request a fresh recovery link.');
          setStage('invalid');
        }
      });

    return () => {
      active = false;
      if (expiryTimer) window.clearTimeout(expiryTimer);
      data.subscription.unsubscribe();
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (stage === 'sending') return;
    setStage('sending');
    setError('');
    try {
      const response = await fetch('/api/auth/account-recover', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ oldEmail: oldEmail.trim(), newEmail: newEmail.trim() }),
      });
      const payload = (await response.json().catch(() => ({}))) as RecoveryResponse;
      if (!response.ok || !payload.ok) {
        throw new Error(payload.error || 'The recovery request could not be submitted.');
      }
      setStage('sent');
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'The recovery request could not be submitted.',
      );
      setStage('request');
    }
  }

  return (
    <main className="flex min-h-[100dvh] min-w-0 flex-col overflow-x-hidden bg-[#081824] px-3 py-6 text-slate-100 sm:px-6 sm:py-8">
      <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center">
        <Link
          to="/admin/login"
          className="focus-ring mb-6 inline-flex w-fit items-center gap-2 rounded-lg text-sm font-semibold text-slate-300 transition-colors hover:text-white"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          Back to Staff Login
        </Link>
        <section className="w-full min-w-0 rounded-2xl border border-[#294358] bg-[#102334] shadow-[0_25px_70px_rgba(0,0,0,0.28)]">
          <div className="min-w-0 px-5 pb-7 pt-7 sm:px-8 sm:pb-8 sm:pt-8">
            <h1 className="break-words text-2xl font-bold leading-tight tracking-tight text-white sm:text-[1.7rem]">
              {stage === 'complete'
                ? 'Work email updated'
                : stage === 'processing'
                  ? 'Verifying your recovery link'
                  : stage === 'sent'
                    ? 'Recovery request received'
                    : 'Can’t access your work email?'}
            </h1>
            <p className="mt-3 break-words text-sm leading-6 text-slate-300">
              {stage === 'complete'
                ? `Your login email is now ${updatedEmail}. Your existing account and RFP history remain. Workflow roles and department access were cleared. Contact the Finance Head to assign access again. Sign in with your new email and existing password.`
                : stage === 'processing'
                  ? 'We are checking the one-time link and updating the existing account.'
                  : stage === 'sent'
                    ? 'If the registered work email matched an active RFP staff account, a one-time verification link was sent only to that current address. Open it to complete the change. If you cannot access your current mailbox, contact the Finance Head for identity verification.'
                    : 'Enter the work email currently registered to your account and the new email address you can access. The one-time verification link goes only to your current registered address. Your existing account ID and RFP history are retained.'}
            </p>

            {stage === 'complete' ? (
              <div className="mt-6 space-y-4">
                <div
                  className="flex items-start gap-3 rounded-xl border border-[#256e66] bg-[#12382f] p-4"
                  role="status"
                >
                  <CheckCircle2
                    size={20}
                    className="mt-0.5 shrink-0 text-[#8af1d8]"
                    aria-hidden="true"
                  />
                  <p className="text-sm leading-6 text-slate-200">
                    The existing account remains intact. Only the login email changed. You must
                    receive a new role and department assignment from the Finance Head before using
                    the workspace.
                  </p>
                </div>
                <Link
                  to="/admin/login"
                  className="btn btn-primary flex w-full items-center justify-center"
                >
                  Continue to Staff Login
                </Link>
              </div>
            ) : stage === 'processing' ? (
              <div className="mt-6">
                <Spinner label="Verifying one-time link" />
              </div>
            ) : stage === 'sent' ? (
              <div className="mt-6 space-y-4">
                <div
                  className="flex items-start gap-3 rounded-xl border border-[#256e66] bg-[#12382f] p-4"
                  role="status"
                >
                  <Mail size={20} className="mt-0.5 shrink-0 text-[#8af1d8]" aria-hidden="true" />
                  <p className="text-sm leading-6 text-slate-200">
                    Check your current registered mailbox, including Spam and All Mail. The Finance
                    notification mailbox receives only an event notice; it never receives the
                    verification link or authentication token.
                  </p>
                </div>
                <button
                  type="button"
                  className="focus-ring w-full rounded-md py-2 text-center text-sm font-semibold text-[#8af1d8] hover:underline"
                  onClick={() => {
                    setStage('request');
                    setError('');
                  }}
                >
                  Submit another recovery request
                </button>
              </div>
            ) : stage === 'invalid' ? (
              <div className="mt-6 space-y-4">
                <p className="rounded-lg bg-red-900/40 p-3 text-sm text-red-100" role="alert">
                  {error}
                </p>
                <button
                  type="button"
                  className="focus-ring w-full rounded-md py-2 text-center text-sm font-semibold text-[#8af1d8] hover:underline"
                  onClick={() => {
                    attempted.current = false;
                    setStage('request');
                    setError('');
                  }}
                >
                  Request a fresh recovery link
                </button>
              </div>
            ) : (
              <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-5">
                <div className="field min-w-0">
                  <label
                    htmlFor="recovery-old-email"
                    className="mb-2 block text-sm font-semibold text-slate-100"
                  >
                    Current registered work email
                  </label>
                  <input
                    className="input w-full min-w-0"
                    id="recovery-old-email"
                    type="email"
                    autoComplete="email"
                    placeholder="old@company.com"
                    required
                    disabled={stage === 'sending'}
                    value={oldEmail}
                    onChange={(event) => {
                      setOldEmail(event.target.value);
                      setError('');
                    }}
                  />
                </div>
                <div className="field min-w-0">
                  <label
                    htmlFor="recovery-new-email"
                    className="mb-2 block text-sm font-semibold text-slate-100"
                  >
                    New email address you can access
                  </label>
                  <input
                    className="input w-full min-w-0"
                    id="recovery-new-email"
                    type="email"
                    autoComplete="email"
                    placeholder="new@company.com"
                    required
                    disabled={stage === 'sending'}
                    value={newEmail}
                    onChange={(event) => {
                      setNewEmail(event.target.value);
                      setError('');
                    }}
                  />
                </div>
                {error && (
                  <p className="error rounded-lg p-3 text-sm" role="alert">
                    {error}
                  </p>
                )}
                <Button
                  className="w-full min-w-0"
                  disabled={stage === 'sending' || !oldEmail.trim() || !newEmail.trim()}
                >
                  {stage === 'sending' ? (
                    <Spinner label="Submitting request" />
                  ) : (
                    'Send one-time login link'
                  )}
                </Button>
                <p className="text-center text-xs leading-5 text-slate-400">
                  The verification link is single-use and expires. If you no longer have access to
                  your current registered mailbox, contact the Finance Head.
                </p>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
