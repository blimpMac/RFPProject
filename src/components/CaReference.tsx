import { useState } from 'react';
import { post } from '../lib/api';
import { validCaReference } from '../../shared/utils/ca-reference';
import { Button } from './ui';

export function CaReference({
  company,
  value,
  onChange,
  verified,
  onVerify,
}: {
  company: string;
  value: string;
  onChange: (v: string) => void;
  verified: boolean;
  onVerify: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function verify() {
    setBusy(true);
    setError('');
    try {
      await post('ca/verify', { company, reference: value });
      onVerify();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to verify the CA reference.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-4 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
      <label className="block text-sm font-semibold" htmlFor="ca-reference">
        CA Reference # *
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          className="input min-w-0 flex-1"
          id="ca-reference"
          disabled={busy}
          placeholder="CA-2026-0001"
          value={value}
          maxLength={40}
          onChange={(e) => {
            onChange(e.target.value.toUpperCase().trim());
            setError('');
          }}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={busy || verified || !company || !validCaReference(value)}
          onClick={() => void verify()}
        >
          {verified ? 'Verified' : busy ? 'Checking…' : 'Verify reference'}
        </Button>
      </div>
      <p className="mt-2 text-sm" role="status">
        {verified
          ? 'Cash advance matched. You can now enter the liquidation expenses.'
          : !company
            ? 'Choose the company in Requestor first.'
            : 'Enter the original cash advance number to unlock the expense form.'}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
