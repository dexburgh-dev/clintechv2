'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  Building2,
  ShieldCheck,
  KeyRound,
  Search,
  Link2,
  Unlink,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  RefreshCw,
} from 'lucide-react';

export interface RegisteredBillingAgent {
  id: string;
  practice_name: string;
  contact_email: string | null;
  plan_tier: string;
  agent_city: string | null;
  key_hint: string;
}

export interface NominatedBillingAgentSummary {
  id: string;
  practice_name: string;
  contact_email: string | null;
  plan_tier: string;
  agent_city?: string | null;
  nominated_at?: string | null;
}

interface BillingAgentNominationCardProps {
  onLinkedChange?: (agent: NominatedBillingAgentSummary | null) => void;
}

export default function BillingAgentNominationCard({
  onLinkedChange,
}: BillingAgentNominationCardProps) {
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const [currentAgent, setCurrentAgent] =
    useState<NominatedBillingAgentSummary | null>(null);
  const [directoryAgents, setDirectoryAgents] = useState<
    RegisteredBillingAgent[]
  >([]);

  const [mode, setMode] = useState<'directory' | 'code'>('directory');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentCode, setAgentCode] = useState('');
  const [popiaConsent, setPopiaConsent] = useState(false);
  const [syncOpenCases, setSyncOpenCases] = useState(true);

  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [unlinkOpenOnRevoke, setUnlinkOpenOnRevoke] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const loadState = useCallback(async () => {
    setLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from('profiles')
          .select('bureau_license_id, bureau_nominated_at')
          .eq('id', user.id)
          .maybeSingle();

        if (profile?.bureau_license_id) {
          const { data: lic } = await supabase
            .from('practice_licenses')
            .select('id, practice_name, contact_email, plan_tier, agent_city')
            .eq('id', profile.bureau_license_id)
            .maybeSingle();

          if (lic) {
            const summary: NominatedBillingAgentSummary = {
              id: lic.id,
              practice_name: lic.practice_name || 'Nominated Billing Company',
              contact_email: lic.contact_email ?? null,
              plan_tier: lic.plan_tier || 'BUREAU',
              agent_city: lic.agent_city ?? null,
              nominated_at: profile.bureau_nominated_at ?? null,
            };
            setCurrentAgent(summary);
          } else {
            setCurrentAgent(null);
          }
        } else {
          setCurrentAgent(null);
        }
      }

      const { data: dirData } = await supabase.rpc(
        'list_registered_billing_agents'
      );
      if (Array.isArray(dirData)) {
        setDirectoryAgents(dirData as RegisteredBillingAgent[]);
      }
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    loadState();
  }, [loadState]);

  const filteredDirectory = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return directoryAgents;
    return directoryAgents.filter(
      (a) =>
        a.practice_name.toLowerCase().includes(q) ||
        (a.agent_city || '').toLowerCase().includes(q) ||
        (a.contact_email || '').toLowerCase().includes(q)
    );
  }, [directoryAgents, searchTerm]);

  const handleNominate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const identifier =
      mode === 'directory' ? selectedAgentId.trim() : agentCode.trim();

    if (!identifier) {
      setFeedback({
        type: 'error',
        message:
          mode === 'directory'
            ? 'Please select a billing company from the list.'
            : 'Please enter the Bureau / Agent code provided by your billing company.',
      });
      return;
    }

    if (!popiaConsent) {
      setFeedback({
        type: 'error',
        message:
          'Please confirm POPIA Operator authorisation before granting database access.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const { data, error } = await supabase.rpc('nominate_billing_agent', {
        p_agent_identifier: identifier,
        p_consent: popiaConsent,
        p_sync_open_cases: syncOpenCases,
      });

      if (error) {
        setFeedback({
          type: 'error',
          message: error.message || 'Unable to link billing agent.',
        });
        return;
      }

      const linked = data as NominatedBillingAgentSummary & {
        synced_cases_count?: number;
      };

      setCurrentAgent(linked);
      setPopiaConsent(false);
      setAgentCode('');
      setSelectedAgentId('');
      setConfirmRevoke(false);

      const syncedNote =
        linked.synced_cases_count && linked.synced_cases_count > 0
          ? ` (${linked.synced_cases_count} open case${
              linked.synced_cases_count === 1 ? '' : 's'
            } routed to their queue)`
          : '';

      setFeedback({
        type: 'success',
        message: `Database linked to ${linked.practice_name}${syncedNote}.`,
      });

      if (onLinkedChange) {
        onLinkedChange(linked);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    setRevoking(true);
    setFeedback(null);
    try {
      const { error } = await supabase.rpc('revoke_billing_agent', {
        p_unlink_open_cases: unlinkOpenOnRevoke,
      });

      if (error) {
        setFeedback({
          type: 'error',
          message: error.message || 'Failed to revoke billing agent access.',
        });
        return;
      }

      setCurrentAgent(null);
      setConfirmRevoke(false);
      setUnlinkOpenOnRevoke(false);
      setFeedback({
        type: 'success',
        message:
          'Billing agent access revoked. Future captures remain private to your account.',
      });

      if (onLinkedChange) {
        onLinkedChange(null);
      }
    } finally {
      setRevoking(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-700/80 bg-[#05070a]/90 p-5 text-slate-300">
        <div className="flex items-center gap-2.5 text-sm">
          <Loader2 className="h-4 w-4 animate-spin text-[#00E5FF]" />
          <span>Checking nominated billing company link...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-700/80 bg-gradient-to-b from-[#080F24] to-[#05070a] p-5 shadow-xl">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#00E5FF]/30 bg-[#00E5FF]/10 text-[#00E5FF]">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
              Nominated Billing Agent / Company
            </h3>
            <p className="text-xs text-slate-400">
              Authorise your billing company to receive cases, query stickers, and
              manage claims directly from your database.
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold tracking-wide uppercase ${
            currentAgent
              ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
              : 'border border-slate-600/60 bg-slate-800/70 text-slate-300'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              currentAgent ? 'bg-emerald-400 animate-pulse' : 'bg-slate-400'
            }`}
          />
          {currentAgent ? 'Database Linked' : 'Self-Managed / Unlinked'}
        </span>
      </div>

      {feedback && (
        <div
          className={`mt-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
            feedback.type === 'success'
              ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Active Billing Agent Banner */}
      {currentAgent && (
        <div className="mt-4 rounded-lg border border-[#00E5FF]/30 bg-[#00E5FF]/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#00E5FF]" />
                <span className="text-sm font-semibold text-white">
                  {currentAgent.practice_name}
                </span>
                <span className="rounded border border-slate-600 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-slate-300 uppercase">
                  {currentAgent.plan_tier}
                </span>
              </div>
              <div className="mt-1 space-y-0.5 text-xs text-slate-400">
                {currentAgent.contact_email && (
                  <p>Billing Desk: {currentAgent.contact_email}</p>
                )}
                {currentAgent.agent_city && (
                  <p>Region: {currentAgent.agent_city}</p>
                )}
                {currentAgent.nominated_at && (
                  <p>
                    POPIA Operator Linked:{' '}
                    {new Date(currentAgent.nominated_at).toLocaleDateString(
                      'en-ZA',
                      {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      }
                    )}
                  </p>
                )}
              </div>
            </div>

            {!confirmRevoke && (
              <button
                type="button"
                onClick={() => setConfirmRevoke(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 transition hover:bg-rose-900/50"
              >
                <Unlink className="h-3.5 w-3.5" />
                Revoke Access
              </button>
            )}
          </div>

          {confirmRevoke && (
            <div className="mt-3 rounded-lg border border-rose-500/40 bg-[#05070a] p-3">
              <p className="text-xs font-medium text-rose-200">
                Revoke {currentAgent.practice_name}&apos;s access to new case
                submissions?
              </p>
              <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={unlinkOpenOnRevoke}
                  onChange={(e) => setUnlinkOpenOnRevoke(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-[#00E5FF]"
                />
                <span>
                  Also remove currently unbilled open cases from their queue
                </span>
              </label>
              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  disabled={revoking}
                  onClick={handleRevoke}
                  className="inline-flex items-center gap-1.5 rounded-md bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {revoking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Unlink className="h-3.5 w-3.5" />
                  )}
                  Confirm Revoke
                </button>
                <button
                  type="button"
                  disabled={revoking}
                  onClick={() => setConfirmRevoke(false)}
                  className="rounded-md border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Nomination Form */}
      <form onSubmit={handleNominate} className="mt-4 space-y-4">
        <div className="flex rounded-lg border border-slate-800 bg-[#05070a] p-1">
          <button
            type="button"
            onClick={() => setMode('directory')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              mode === 'directory'
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Search className="h-3.5 w-3.5" />
            Verified Billing Companies ({directoryAgents.length})
          </button>
          <button
            type="button"
            onClick={() => setMode('code')}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition ${
              mode === 'code'
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Enter Bureau / Agent Code
          </button>
        </div>

        {mode === 'directory' ? (
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search registered billing company or city..."
                className="w-full rounded-lg border border-slate-700 bg-[#05070a] py-2 pr-3 pl-8 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
              />
            </div>

            {filteredDirectory.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-700 bg-[#05070a]/70 p-3 text-center text-xs text-slate-400">
                No matching directory billing companies found. Switch to{' '}
                <button
                  type="button"
                  onClick={() => setMode('code')}
                  className="font-semibold text-[#00E5FF] underline"
                >
                  Enter Bureau / Agent Code
                </button>{' '}
                if your bureau gave you an <code className="text-slate-200">MB-OFC-</code> or{' '}
                <code className="text-slate-200">MB-CTB-</code> code.
              </div>
            ) : (
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {filteredDirectory.map((agent) => {
                  const isSelected = selectedAgentId === agent.id;
                  const isAlreadyCurrent = currentAgent?.id === agent.id;
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedAgentId(agent.id)}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${
                        isSelected
                          ? 'border-[#00E5FF] bg-[#00E5FF]/10'
                          : 'border-slate-800 bg-[#05070a]/80 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100">
                          {agent.practice_name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {isAlreadyCurrent ? 'CURRENTLY LINKED' : agent.key_hint}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-400">
                        {agent.agent_city && <span>{agent.agent_city}</span>}
                        {agent.contact_email && <span>{agent.contact_email}</span>}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Billing Company Code (<code className="text-[#00E5FF]">MB-OFC-...</code> or{' '}
              <code className="text-[#00E5FF]">MB-CTB-...</code>)
            </label>
            <input
              type="text"
              value={agentCode}
              onChange={(e) => setAgentCode(e.target.value.toUpperCase())}
              placeholder="e.g. MB-OFC-ICAN-2026"
              className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 uppercase focus:border-[#00E5FF] focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-2 rounded-lg border border-slate-800 bg-[#05070a]/90 p-3">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={syncOpenCases}
              onChange={(e) => setSyncOpenCases(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-[#00E5FF]"
            />
            <span>
              Automatically route my existing unbilled open cases to this billing
              company&apos;s queue.
            </span>
          </label>

          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={popiaConsent}
              onChange={(e) => setPopiaConsent(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 text-[#00E5FF]"
            />
            <span>
              <strong className="text-slate-100">POPIA Operator Mandate:</strong>{' '}
              I nominate this billing agent/company to access my submitted cases,
              patient stickers, and clinical coding records for medical scheme
              billing and reconciliation.
            </span>
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={loadState}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>

          <button
            type="submit"
            disabled={submitting || !popiaConsent}
            className="inline-flex items-center gap-2 rounded-lg bg-[#00E5FF] px-4 py-2 text-xs font-bold tracking-wide text-[#05070a] uppercase shadow-lg shadow-[#00E5FF]/20 transition hover:bg-[#33ecff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            {currentAgent ? 'Switch Billing Agent' : 'Link Billing Agent'}
          </button>
        </div>
      </form>
    </div>
  );
}