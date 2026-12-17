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
  PlusCircle,
  Copy,
  Check,
  MessageSquare,
  Mail,
  Lock,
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
  is_verified?: boolean;
  is_self_registered?: boolean;
  office_key?: string | null;
}

export interface ProviderContextSummary {
  full_name: string;
  practice_name: string;
  practice_number: string;
  cellphone?: string;
  contact_email?: string;
}

interface BillingAgentNominationCardProps {
  onLinkedChange?: (agent: NominatedBillingAgentSummary | null) => void;
  providerContext?: ProviderContextSummary | null;
  practiceDetailsSaved?: boolean;
  onFocusPracticeDetails?: () => void;
}

interface SelfRegisteredInvite {
  id: string;
  practice_name: string;
  contact_email: string | null;
  agent_contact_name?: string | null;
  agent_phone?: string | null;
  agent_city?: string | null;
  is_verified?: boolean;
  office_key: string;
}

function buildAgentWhatsAppInvite(
  invite: SelfRegisteredInvite,
  provider?: ProviderContextSummary | null
): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://clintechbills.co.za';
  const providerLine = provider?.practice_name
    ? `${provider.practice_name}${provider.practice_number ? ` (BHF: ${provider.practice_number})` : ''}`
    : provider?.full_name || 'my practice';

  return [
    `*ClinTechBills — Billing Desk Invitation*`,
    `Hi ${invite.agent_contact_name || invite.practice_name},`,
    '',
    `I have registered *${invite.practice_name}* as the nominated billing agent/bureau for *${providerLine}* under POPIA Operator consent.`,
    '',
    `*Your Private Billing Desk Key (/queue):*`,
    `${invite.office_key}`,
    '',
    `1. Open: ${origin}/queue`,
    `2. Sign in or create an account with *${invite.contact_email || 'your billing email'}*`,
    `3. Enter the *MB-OFC-...* key above to unlock my case queue.`,
    '',
    `_(Keep this key strictly within your billing team.)_`,
  ].join('\n');
}

function buildAgentEmailInvite(
  invite: SelfRegisteredInvite,
  provider?: ProviderContextSummary | null
): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://clintechbills.co.za';
  const providerLine = provider?.practice_name
    ? `${provider.practice_name}${provider.practice_number ? ` (BHF: ${provider.practice_number})` : ''}`
    : provider?.full_name || 'my practice';

  return [
    `Subject: Billing Desk Access Key — ${providerLine} on ClinTechBills`,
    '',
    `Hi ${invite.agent_contact_name || invite.practice_name},`,
    '',
    `I have registered ${invite.practice_name} as my nominated billing agent/bureau on ClinTechBills for ${providerLine}.`,
    '',
    `Billing Desk Queue Link: ${origin}/queue`,
    `Billing Desk Office Key: ${invite.office_key}`,
    '',
    `Sign in using ${invite.contact_email || 'your billing email'} and enter the MB-OFC key above to access submitted cases, patient stickers, and billing queries.`,
    '',
    `Please keep this office key confidential to authorised billing staff.`,
    '',
    `Regards,`,
    provider?.full_name || provider?.practice_name || 'Practice Admin',
  ].join('\n');
}

export default function BillingAgentNominationCard({
  onLinkedChange,
  providerContext,
  practiceDetailsSaved = true,
  onFocusPracticeDetails,
}: BillingAgentNominationCardProps) {
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const [currentAgent, setCurrentAgent] =
    useState<NominatedBillingAgentSummary | null>(null);
  const [ownBureauInvite, setOwnBureauInvite] =
    useState<SelfRegisteredInvite | null>(null);
  const [justRegisteredInvite, setJustRegisteredInvite] =
    useState<SelfRegisteredInvite | null>(null);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  const [directoryAgents, setDirectoryAgents] = useState<
    RegisteredBillingAgent[]
  >([]);

  const [mode, setMode] = useState<'directory' | 'code' | 'register'>('directory');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentCode, setAgentCode] = useState('');

  // Register new bureau fields
  const [regBureauName, setRegBureauName] = useState('');
  const [regContactName, setRegContactName] = useState('');
  const [regContactEmail, setRegContactEmail] = useState('');
  const [regContactPhone, setRegContactPhone] = useState('');
  const [regCity, setRegCity] = useState('');
  const [regBusinessNo, setRegBusinessNo] = useState('');

  const [popiaConsent, setPopiaConsent] = useState(false);
  const [syncOpenCases, setSyncOpenCases] = useState(true);

  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [unlinkOpenOnRevoke, setUnlinkOpenOnRevoke] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const copyText = async (tag: string, value: string, msg?: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTag(tag);
      if (msg) setFeedback({ type: 'success', message: msg });
      setTimeout(() => setCopiedTag((p) => (p === tag ? null : p)), 2200);
    } catch {
      setFeedback({
        type: 'error',
        message: 'Clipboard access blocked. Please select and copy the key manually.',
      });
    }
  };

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
            setCurrentAgent({
              id: lic.id,
              practice_name: lic.practice_name || 'Nominated Billing Company',
              contact_email: lic.contact_email ?? null,
              plan_tier: lic.plan_tier || 'BUREAU',
              agent_city: lic.agent_city ?? null,
              nominated_at: profile.bureau_nominated_at ?? null,
            });
          } else {
            setCurrentAgent(null);
          }

          // Only returns an invite key if THIS user self-registered the linked bureau
          const { data: ownInviteData, error: ownInviteErr } = await supabase.rpc(
            'get_my_registered_bureau_office_key'
          );
          if (!ownInviteErr && ownInviteData && ownInviteData.office_key) {
            setOwnBureauInvite(ownInviteData as SelfRegisteredInvite);
          } else {
            setOwnBureauInvite(null);
          }
        } else {
          setCurrentAgent(null);
          setOwnBureauInvite(null);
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
    void loadState();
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

    if (!popiaConsent) {
      setFeedback({
        type: 'error',
        message:
          'Please confirm POPIA Operator authorisation before linking a billing agent.',
      });
      return;
    }

    if (mode === 'register') {
      const hasPracticeBase =
        Boolean(providerContext?.full_name?.trim()) &&
        Boolean(providerContext?.practice_name?.trim());

      if (!practiceDetailsSaved || (providerContext && !hasPracticeBase)) {
        setFeedback({
          type: 'error',
          message:
            'Save Step 1 (Full Name and Practice Name under Practice Details) first so the new bureau links cleanly under your practice.',
        });
        onFocusPracticeDetails?.();
        return;
      }

      if (regBureauName.trim().length < 2) {
        setFeedback({
          type: 'error',
          message: 'Please enter the billing agent or bureau name.',
        });
        return;
      }

      if (!regContactEmail.trim() || !regContactEmail.includes('@')) {
        setFeedback({
          type: 'error',
          message: 'Please enter a valid billing email address for your agent.',
        });
        return;
      }

      setSubmitting(true);
      try {
        const { data, error } = await supabase.rpc(
          'register_and_link_billing_agent',
          {
            p_bureau_name: regBureauName.trim(),
            p_contact_email: regContactEmail.trim(),
            p_contact_name: regContactName.trim() || null,
            p_contact_phone: regContactPhone.trim() || null,
            p_city: regCity.trim() || null,
            p_registration_no: regBusinessNo.trim() || null,
            p_consent: popiaConsent,
            p_sync_open_cases: syncOpenCases,
          }
        );

        if (error) {
          setFeedback({
            type: 'error',
            message:
              error.message || 'Unable to register and link billing agent.',
          });
          return;
        }

        const created = data as NominatedBillingAgentSummary & {
          office_key?: string | null;
          synced_cases_count?: number;
        };

        setCurrentAgent(created);
        setPopiaConsent(false);
        setConfirmRevoke(false);

        if (created.office_key) {
          const invitePayload: SelfRegisteredInvite = {
            id: created.id,
            practice_name: created.practice_name,
            contact_email: created.contact_email,
            agent_contact_name: regContactName.trim() || null,
            agent_phone: regContactPhone.trim() || null,
            agent_city: created.agent_city ?? null,
            is_verified: false,
            office_key: created.office_key,
          };
          setJustRegisteredInvite(invitePayload);
          setOwnBureauInvite(invitePayload);
        }

        setRegBureauName('');
        setRegContactName('');
        setRegContactEmail('');
        setRegContactPhone('');
        setRegCity('');
        setRegBusinessNo('');

        const syncedNote =
          created.synced_cases_count && created.synced_cases_count > 0
            ? ` (${created.synced_cases_count} open case${
                created.synced_cases_count === 1 ? '' : 's'
              } routed to their queue)`
            : '';

        setFeedback({
          type: 'success',
          message: `Registered & linked ${created.practice_name} under your practice${syncedNote}. Share the Billing Desk key below so they can access /queue.`,
        });

        onLinkedChange?.(created);
      } finally {
        setSubmitting(false);
      }
      return;
    }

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
      setOwnBureauInvite(null);
      setJustRegisteredInvite(null);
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

      onLinkedChange?.(linked);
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
      setOwnBureauInvite(null);
      setJustRegisteredInvite(null);
      setConfirmRevoke(false);
      setUnlinkOpenOnRevoke(false);
      setFeedback({
        type: 'success',
        message:
          'Billing agent access revoked. Future captures remain private to your account.',
      });

      onLinkedChange?.(null);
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

  const activeInvite = justRegisteredInvite || ownBureauInvite;
  const practiceLabel = providerContext?.practice_name?.trim()
    ? `${providerContext.practice_name.trim()}${
        providerContext.practice_number?.trim()
          ? ` · BHF ${providerContext.practice_number.trim()}`
          : ''
      }`
    : null;

  return (
    <div className="rounded-xl border border-slate-700/80 bg-gradient-to-b from-[#080F24] to-[#05070a] p-5 shadow-xl">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#00E5FF]/30 bg-[#00E5FF]/10 text-[#00E5FF]">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-[#00E5FF]/35 bg-[#00E5FF]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00E5FF]">
                STEP 2
              </span>
              <h3 className="text-sm font-semibold tracking-wide text-slate-100 uppercase">
                Billing Agent / Bureau Link
              </h3>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              Select a verified bureau, enter a bureau code, or register a new
              private billing agent directly under your practice.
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
          {currentAgent ? 'Linked to Practice' : 'Self-Managed / Unlinked'}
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
        <div className="mt-4 space-y-3 rounded-lg border border-[#00E5FF]/30 bg-[#00E5FF]/5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#00E5FF]" />
                <span className="text-sm font-semibold text-white">
                  {currentAgent.practice_name}
                </span>
                <span className="rounded border border-slate-600 bg-slate-900/90 px-2 py-0.5 text-[10px] font-medium text-slate-300 uppercase">
                  {currentAgent.plan_tier.replace(/_/g, ' ')}
                </span>
                {activeInvite && activeInvite.is_verified === false && (
                  <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                    Private · Pending Verification
                  </span>
                )}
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

          {/* Self-Registered Billing Desk Invite Card (visible ONLY to creating provider) */}
          {activeInvite && activeInvite.office_key && (
            <div className="rounded-lg border border-[#00E5FF]/35 bg-[#050a10] p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-[#00E5FF] uppercase">
                    <KeyRound className="h-3 w-3" />
                    Billing Desk Invite Key (/queue)
                  </span>
                  <span className="mt-0.5 block font-mono text-sm font-bold text-white">
                    {activeInvite.office_key}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void copyText('own-ofc', activeInvite.office_key)
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-3 py-1.5 text-xs font-semibold text-[#00E5FF] hover:bg-[#00E5FF]/25"
                >
                  {copiedTag === 'own-ofc' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedTag === 'own-ofc' ? 'Copied' : 'Copy Key'}
                </button>
              </div>

              <p className="text-[11px] text-slate-400">
                Send this key to your billing agent so they can unlock{' '}
                <code className="text-slate-200">/queue</code>. Keep it strictly
                within your billing team.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'own-wa',
                      buildAgentWhatsAppInvite(activeInvite, providerContext),
                      'WhatsApp onboarding invite copied to clipboard.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00E5FF]/15 border border-[#00E5FF]/35 px-3 py-1.5 text-[11px] font-semibold text-[#00E5FF] hover:bg-[#00E5FF]/25"
                >
                  {copiedTag === 'own-wa' ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <MessageSquare className="h-3.5 w-3.5" />
                  )}
                  {copiedTag === 'own-wa'
                    ? 'WhatsApp Copied'
                    : 'Copy WhatsApp Invite'}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void copyText(
                      'own-em',
                      buildAgentEmailInvite(activeInvite, providerContext),
                      'Email onboarding invite copied to clipboard.'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] border border-white/15 px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/10"
                >
                  {copiedTag === 'own-em' ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Mail className="h-3.5 w-3.5" />
                  )}
                  {copiedTag === 'own-em'
                    ? 'Email Copied'
                    : 'Copy Email Invite'}
                </button>
              </div>
            </div>
          )}

          {confirmRevoke && (
            <div className="rounded-lg border border-rose-500/40 bg-[#05070a] p-3">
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

      {/* Mode Switcher: Directory / Code / Register New */}
      <form onSubmit={handleNominate} className="mt-4 space-y-4">
        <div className="grid grid-cols-1 gap-1 rounded-lg border border-slate-800 bg-[#05070a] p-1 sm:grid-cols-3">
          <button
            type="button"
            onClick={() => {
              setMode('directory');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-2 text-xs font-medium transition ${
              mode === 'directory'
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              Directory ({directoryAgents.length})
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('code');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-2 text-xs font-medium transition ${
              mode === 'code'
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Bureau Code</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMode('register');
              setFeedback(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md py-2 px-2 text-xs font-medium transition ${
              mode === 'register'
                ? 'bg-[#00E5FF]/15 text-[#00E5FF] border border-[#00E5FF]/40'
                : 'text-slate-400 hover:text-slate-200 border border-transparent'
            }`}
          >
            <PlusCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Register New Agent</span>
          </button>
        </div>

        {mode === 'directory' && (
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
                No matching verified companies found. Enter a{' '}
                <button
                  type="button"
                  onClick={() => setMode('code')}
                  className="font-semibold text-[#00E5FF] underline"
                >
                  Bureau Code
                </button>{' '}
                or{' '}
                <button
                  type="button"
                  onClick={() => setMode('register')}
                  className="font-semibold text-[#00E5FF] underline"
                >
                  register your own agent / bureau
                </button>
                .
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
        )}

        {mode === 'code' && (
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

        {mode === 'register' && (
          <div className="space-y-3 rounded-lg border border-slate-700/80 bg-[#05070a]/90 p-3.5">
            {!practiceDetailsSaved ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                <span className="flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                  Save Step 1 (Practice Details) first so this bureau links under your practice.
                </span>
                {onFocusPracticeDetails && (
                  <button
                    type="button"
                    onClick={onFocusPracticeDetails}
                    className="font-semibold underline text-amber-100"
                  >
                    Go to Step 1 ↑
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-[#00E5FF]/25 bg-[#00E5FF]/5 px-3 py-2 text-[11px] text-slate-300">
                <Lock className="h-3.5 w-3.5 shrink-0 text-[#00E5FF]" />
                <span>
                  Will link privately under:{' '}
                  <strong className="text-white">
                    {practiceLabel || providerContext?.full_name || 'Your Practice'}
                  </strong>
                  . Hidden from the public directory until verified by MediBurgh.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Billing Agent / Bureau Name *
                </label>
                <input
                  type="text"
                  value={regBureauName}
                  onChange={(e) => setRegBureauName(e.target.value)}
                  placeholder="e.g. East Rand Medical Billing"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Billing Email (for /queue Login) *
                </label>
                <input
                  type="email"
                  value={regContactEmail}
                  onChange={(e) => setRegContactEmail(e.target.value)}
                  placeholder="accounts@billingagent.co.za"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Primary Contact Person
                </label>
                <input
                  type="text"
                  value={regContactName}
                  onChange={(e) => setRegContactName(e.target.value)}
                  placeholder="e.g. Sanet van der Merwe"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Phone / WhatsApp Number
                </label>
                <input
                  type="tel"
                  value={regContactPhone}
                  onChange={(e) => setRegContactPhone(e.target.value)}
                  placeholder="e.g. 082 555 1234"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  City / Region
                </label>
                <input
                  type="text"
                  value={regCity}
                  onChange={(e) => setRegCity(e.target.value)}
                  placeholder="e.g. Springs / Johannesburg"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-400">
                  Company Reg / BHF Bureau No (Optional)
                </label>
                <input
                  type="text"
                  value={regBusinessNo}
                  onChange={(e) => setRegBusinessNo(e.target.value)}
                  placeholder="Optional reference"
                  className="w-full rounded-lg border border-slate-700 bg-[#080F24]/50 px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-400">
              Your current monthly case quota carries over automatically — creating
              a private bureau generates a dedicated{' '}
              <code className="text-[#00E5FF]">MB-OFC-...</code> desk key immediately
              and flags it for verification in MediBurgh Admin.
            </p>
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

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => void loadState()}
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
            ) : mode === 'register' ? (
              <PlusCircle className="h-3.5 w-3.5" />
            ) : (
              <Link2 className="h-3.5 w-3.5" />
            )}
            {mode === 'register'
              ? 'Register & Link Under My Practice'
              : currentAgent
              ? 'Switch Billing Agent'
              : 'Link Billing Agent'}
          </button>
        </div>
      </form>
    </div>
  );
}
