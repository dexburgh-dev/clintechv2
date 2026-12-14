'use client';

import React, { useState } from 'react';
import {
  MailSearch,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';

export interface ForgotEmailPanelProps {
  onBack: () => void;
}

export function ForgotEmailPanel({ onBack }: ForgotEmailPanelProps) {
  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    maskedEmail: string;
    practiceName: string | null;
    emailReminderSent: boolean;
  } | null>(null);

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);

    const cleaned = identifier.trim();
    if (cleaned.length < 4) {
      setError(
        'Enter your HPCSA number, BHF practice number, or registered cellphone.'
      );
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/recover-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: cleaned }),
      });

      const data = (await res.json()) as {
        found?: boolean;
        error?: string;
        maskedEmail?: string;
        practiceName?: string | null;
        emailReminderSent?: boolean;
      };

      if (!res.ok || !data.found || !data.maskedEmail) {
        setError(
          data.error ||
            'No matching practice or practitioner profile was found.'
        );
        return;
      }

      setResult({
        maskedEmail: data.maskedEmail,
        practiceName: data.practiceName ?? null,
        emailReminderSent: Boolean(data.emailReminderSent),
      });
    } catch {
      setError('Network error while checking your practice record.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0D1117]/95 p-5 shadow-xl">
      <div className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#00D2C6]/40 bg-[#00D2C6]/10 text-[#00D2C6]">
            <MailSearch className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-white">
              Recover Login Email / Username
            </h3>
            <p className="text-[11px] text-slate-400">
              Look up your account using your HPCSA, BHF, or cellphone number
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-500 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back
        </button>
      </div>

      <form onSubmit={handleLookup} className="space-y-3">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            HPCSA Number, BHF Practice Number, or Cellphone
          </label>
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="e.g. KT 0012345 or 0751234 or 082 000 0000"
            className="w-full rounded-lg border border-slate-700 bg-[#090B0E] px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-[#00D2C6] focus:outline-none"
            autoFocus
          />
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {result && (
          <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-emerald-950/30 p-3.5 text-xs text-emerald-100">
            <div className="flex items-center gap-2 font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Account Located
                {result.practiceName ? ` · ${result.practiceName}` : ''}
              </span>
            </div>
            <p className="text-slate-300">
              Registered Login Email:{' '}
              <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-sm font-bold text-[#00E5FF]">
                {result.maskedEmail}
              </span>
            </p>
            <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-[#00D2C6]" />
              <span>
                {result.emailReminderSent
                  ? 'We also sent your full login email to that inbox.'
                  : 'Use the email address matching this hint on the Sign In screen.'}
              </span>
            </p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            Return to Sign In
          </button>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg bg-[#00D2C6] px-4 py-2 text-xs font-bold tracking-wide text-[#090B0E] uppercase transition hover:bg-[#19e6da] disabled:opacity-50"
          >
            {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Find My Email
          </button>
        </div>
      </form>
    </div>
  );
}

export default ForgotEmailPanel;
