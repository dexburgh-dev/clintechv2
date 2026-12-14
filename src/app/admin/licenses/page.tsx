'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

type PlanTier =
  | 'SOLO_STARTER'
  | 'SOLO_PRO'
  | 'BUREAU_STARTER'
  | 'BUREAU_SCALE'
  | 'BUREAU_PAID'
  | 'GROUP_PAID'
  | 'FREE_COMP'
  | string;

interface BureauOfficeKeyJoin {
  office_key: string;
}

interface PracticeLicenseRow {
  id: string;
  license_key: string;
  plan_tier: PlanTier;
  status: 'ACTIVE' | 'SUSPENDED' | 'EXPIRED' | string;
  practice_name: string | null;
  contact_email: string | null;
  max_practitioners: number | null;
  expires_at: string | null;
  notes?: string | null;
  created_at: string;
  bureau_office_keys?: BureauOfficeKeyJoin[] | BureauOfficeKeyJoin | null;
}

const BUREAU_TIERS = new Set<string>([
  'BUREAU_STARTER',
  'BUREAU_SCALE',
  'BUREAU_PAID',
  'GROUP_PAID',
  'FREE_COMP',
]);

const PLAN_OPTIONS: Array<{ value: PlanTier; label: string; defaultSeats: number }> = [
  { value: 'BUREAU_STARTER', label: 'Bureau Starter (15 cases/mo cap)', defaultSeats: 3 },
  { value: 'BUREAU_SCALE', label: 'Bureau Scale (Unlimited)', defaultSeats: 15 },
  { value: 'BUREAU_PAID', label: 'Bureau Paid (Standard)', defaultSeats: 10 },
  { value: 'GROUP_PAID', label: 'Group Practice Paid', defaultSeats: 8 },
  { value: 'FREE_COMP', label: 'Complimentary / Pilot Bureau', defaultSeats: 5 },
  { value: 'SOLO_STARTER', label: 'Solo Practitioner Starter', defaultSeats: 1 },
  { value: 'SOLO_PRO', label: 'Solo Practitioner Pro', defaultSeats: 1 },
];

function extractOfficeKey(row: PracticeLicenseRow): string | null {
  const rel = row.bureau_office_keys;
  if (!rel) return null;
  if (Array.isArray(rel)) {
    return rel[0]?.office_key || null;
  }
  return rel.office_key || null;
}

function generateLicenseKey(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `MB-CTB-${block()}-${block()}`;
}

function formatDate(iso: string | null): string {
  if (!iso) return 'No expiry';
  try {
    return new Intl.DateTimeFormat('en-ZA', {
      timeZone: 'Africa/Johannesburg',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export default function AdminLicensesPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const handleGoBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
    } else {
      router.push("/");
    }
  };
  const expectedPasscode = process.env.NEXT_PUBLIC_ADMIN_PASSCODE || '';

  // Admin gate
  const [authorized, setAuthorized] = useState<boolean>(false);
  const [passcodeInput, setPasscodeInput] = useState<string>('');
  const [passcodeError, setPasscodeError] = useState<string | null>(null);

  // Data state
  const [licenses, setLicenses] = useState<PracticeLicenseRow[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState<string>('');
  const [tierFilter, setTierFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Clipboard feedback
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Issue Modal
  const [showIssueModal, setShowIssueModal] = useState<boolean>(false);
  const [newTier, setNewTier] = useState<PlanTier>('BUREAU_SCALE');
  const [newPracticeName, setNewPracticeName] = useState<string>('');
  const [newContactEmail, setNewContactEmail] = useState<string>('');
  const [newSeats, setNewSeats] = useState<number>(10);
  const [newValidDays, setNewValidDays] = useState<number>(365);
  const [newNotes, setNewNotes] = useState<string>('');
  const [issuing, setIssuing] = useState<boolean>(false);
  const [issuedResult, setIssuedResult] = useState<{
    licenseKey: string;
    officeKey: string | null;
    practiceName: string;
    planTier: string;
  } | null>(null);

  useEffect(() => {
    if (!expectedPasscode) {
      setAuthorized(true);
      return;
    }
    const saved =
      typeof window !== 'undefined' ? sessionStorage.getItem('ctb_admin_unlocked') : null;
    if (saved === '1') {
      setAuthorized(true);
    }
  }, [expectedPasscode]);

  const handleUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!expectedPasscode || passcodeInput === expectedPasscode) {
      setAuthorized(true);
      setPasscodeError(null);
      if (typeof window !== 'undefined') {
        sessionStorage.setItem('ctb_admin_unlocked', '1');
      }
    } else {
      setPasscodeError('Invalid admin passcode.');
    }
  };

  const loadLicenses = useCallback(async () => {
    setLoading(true);
    setError(null);

    const { data, error: fetchErr } = await supabase
      .from('practice_licenses')
      .select('*, bureau_office_keys(office_key)')
      .order('created_at', { ascending: false });

    if (fetchErr) {
      setError(fetchErr.message || 'Failed to load practice_licenses.');
      setLoading(false);
      return;
    }

    setLicenses((data as PracticeLicenseRow[]) || []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    if (authorized) {
      void loadLicenses();
    }
  }, [authorized, loadLicenses]);

  const copyValue = async (tag: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(tag);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const buildWhatsAppInvite = (row: PracticeLicenseRow) => {
    const officeKey = extractOfficeKey(row);
    const appOrigin =
      typeof window !== 'undefined' ? window.location.origin : 'https://clintechbills.co.za';
    const label = row.practice_name || 'your practice';

    if (officeKey || BUREAU_TIERS.has(row.plan_tier)) {
      return [
        `*ClinTechBills · MediBurgh Discipline 075 Bureau Access*`,
        `Hi ${label}, your bureau workspace (${row.plan_tier}) is active.`,
        ``,
        `1️⃣ *Practitioner Capture Key (Theatre / Bedside):*`,
        `\`${row.license_key}\``,
        `• Practitioners sign in at ${appOrigin}/capture and activate with the *MB-CTB* key above to link their cases to your bureau.`,
        ``,
        `2️⃣ *Bureau Office Queue Key (Billing Clerks):*`,
        `\`${officeKey || 'Pending generation'}\``,
        `• Billing staff sign in at ${appOrigin}/queue and unlock the bureau reconciliation desk using the *MB-OFC* key above.`,
        ``,
        `Need onboarding assistance? Reply directly here.`,
      ].join('\n');
    }

    return [
      `*ClinTechBills · MediBurgh Discipline 075 Access*`,
      `Hi ${label}, your practitioner licence (${row.plan_tier}) is active.`,
      ``,
      `🔑 *Practitioner Licence Key:*`,
      `\`${row.license_key}\``,
      `• Sign in at ${appOrigin}/capture and enter this *MB-CTB* key to activate case capture and month-end summaries.`,
    ].join('\n');
  };

  const copyWhatsAppInvite = (row: PracticeLicenseRow) => {
    void copyValue(`wa-${row.id}`, buildWhatsAppInvite(row));
  };

  const handleIssueLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (issuing) return;
    setIssuing(true);
    setError(null);

    const licenseKey = generateLicenseKey();
    const expiresAt =
      newValidDays > 0
        ? new Date(Date.now() + newValidDays * 24 * 60 * 60 * 1000).toISOString()
        : null;

    const { data: inserted, error: insertErr } = await supabase
      .from('practice_licenses')
      .insert({
        license_key: licenseKey,
        plan_tier: newTier,
        status: 'ACTIVE',
        practice_name: newPracticeName.trim() || null,
        contact_email: newContactEmail.trim() || null,
        max_practitioners: Number(newSeats) || 1,
        expires_at: expiresAt,
        notes: newNotes.trim() || null,
      })
      .select('id, license_key, plan_tier, practice_name')
      .single();

    if (insertErr || !inserted) {
      setError(insertErr?.message || 'Failed to issue licence.');
      setIssuing(false);
      return;
    }

    // Fetch trigger-generated MB-OFC-... key from bureau_office_keys
    const { data: ofkRow } = await supabase
      .from('bureau_office_keys')
      .select('office_key')
      .eq('license_id', inserted.id)
      .maybeSingle();

    setIssuedResult({
      licenseKey: inserted.license_key,
      officeKey: (ofkRow as { office_key?: string } | null)?.office_key || null,
      practiceName: inserted.practice_name || 'New Workspace',
      planTier: inserted.plan_tier,
    });

    setIssuing(false);
    await loadLicenses();
  };

  const handleToggleStatus = async (row: PracticeLicenseRow) => {
    const nextStatus = row.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    const { error: updErr } = await supabase
      .from('practice_licenses')
      .update({ status: nextStatus })
      .eq('id', row.id);

    if (!updErr) {
      await loadLicenses();
    }
  };

  const handleExtendDays = async (row: PracticeLicenseRow, days: number) => {
    const base =
      row.expires_at && new Date(row.expires_at).getTime() > Date.now()
        ? new Date(row.expires_at).getTime()
        : Date.now();
    const nextExpiry = new Date(base + days * 24 * 60 * 60 * 1000).toISOString();

    const { error: updErr } = await supabase
      .from('practice_licenses')
      .update({ expires_at: nextExpiry, status: 'ACTIVE' })
      .eq('id', row.id);

    if (!updErr) {
      await loadLicenses();
    }
  };

  const filteredLicenses = useMemo(() => {
    return licenses.filter((row) => {
      if (tierFilter === 'BUREAU_ONLY' && !BUREAU_TIERS.has(row.plan_tier)) return false;
      if (tierFilter !== 'ALL' && tierFilter !== 'BUREAU_ONLY' && row.plan_tier !== tierFilter) {
        return false;
      }
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const officeKey = extractOfficeKey(row) || '';
        const hay = [
          row.license_key,
          officeKey,
          row.practice_name,
          row.contact_email,
          row.plan_tier,
          row.notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [licenses, search, statusFilter, tierFilter]);

  if (!authorized) {
    return (
      <div className="min-h-screen bg-[#08090D] text-slate-100 flex items-center justify-center p-4">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleGoBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-white/25 hover:text-white transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
              Admin Gate
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#00D2C6]/15 border border-[#00D2C6]/35 flex items-center justify-center">
              <Lock className="w-5 h-5 text-[#00D2C6]" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">MediBurgh Licence Admin</h1>
              <p className="text-xs text-slate-400">ClinTechBills Key Provisioning</p>
            </div>
          </div>

          <input
            type="password"
            value={passcodeInput}
            onChange={(e) => setPasscodeInput(e.target.value)}
            placeholder="Enter admin passcode..."
            className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
          />

          {passcodeError && <p className="text-xs text-rose-300">{passcodeError}</p>}

          <button
            type="submit"
            className="w-full rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-sm py-2.5 hover:bg-[#1ee8dc] transition"
          >
            Unlock Licence Console
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090D] text-slate-100">
      {/* Header */}
      <header className="border-b border-white/10 bg-[#0B0E15]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <button
              type="button"
              onClick={handleGoBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs font-medium text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Back</span>
            </button>
            <div>
              <div className="flex items-center gap-2">
              <h1 className="text-lg font-bold text-white">
                ClinTechBills · Licence & Office Key Manager
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                MEDIBURGH ADMIN
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Manages Practitioner Keys (<span className="font-mono text-slate-300">MB-CTB-...</span>)
              & Bureau Office Keys (<span className="font-mono text-[#00D2C6]">MB-OFC-...</span>)
            </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadLicenses()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:text-white"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#00D2C6]' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setIssuedResult(null);
                setNewPracticeName('');
                setNewContactEmail('');
                setNewNotes('');
                setShowIssueModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-xs hover:bg-[#1ee8dc] transition"
            >
              <Plus className="w-4 h-4" />
              <span>Issue New Licence</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {error && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Filter Bar */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search practice name, email, MB-CTB-... key, or MB-OFC-... office key..."
              className="w-full rounded-xl bg-[#0D1119] border border-white/10 pl-10 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
            />
          </div>

          <div className="md:col-span-3">
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value)}
              className="w-full rounded-xl bg-[#0D1119] border border-white/10 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#00D2C6]"
            >
              <option value="ALL">All Tiers ({licenses.length})</option>
              <option value="BUREAU_ONLY">Bureau / Group / Comp Only</option>
              {PLAN_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.value}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full rounded-xl bg-[#0D1119] border border-white/10 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#00D2C6]"
            >
              <option value="ALL">All Statuses</option>
              <option value="ACTIVE">ACTIVE</option>
              <option value="SUSPENDED">SUSPENDED</option>
              <option value="EXPIRED">EXPIRED</option>
            </select>
          </div>
        </div>

        {/* Licences List */}
        {loading ? (
          <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D2C6]" />
            <span>LOADING LICENCES & BUREAU OFFICE KEYS...</span>
          </div>
        ) : filteredLicenses.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 text-center text-xs text-slate-400">
            No licences found matching your filters.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredLicenses.map((row) => {
              const officeKey = extractOfficeKey(row);
              const isBureau = BUREAU_TIERS.has(row.plan_tier) || Boolean(officeKey);

              return (
                <div
                  key={row.id}
                  className="rounded-2xl border border-white/10 bg-gradient-to-r from-[#0E131D] to-[#0B0E15] p-4 sm:p-5 space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-bold text-white">
                          {row.practice_name || 'Unnamed Practice / Bureau'}
                        </h2>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          {row.plan_tier}
                        </span>
                        <span
                          className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                            row.status === 'ACTIVE'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {row.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>{row.contact_email || 'No email recorded'}</span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5 text-slate-500" />
                          Seats: {row.max_practitioners ?? 1}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-500" />
                          Expires: {formatDate(row.expires_at)}
                        </span>
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyWhatsAppInvite(row)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/35 text-xs font-semibold hover:bg-[#00D2C6]/25 transition"
                      >
                        {copiedId === `wa-${row.id}` ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <MessageSquare className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedId === `wa-${row.id}` ? 'WhatsApp Invite Copied' : 'Copy WhatsApp Invite'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleExtendDays(row, 30)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:text-white"
                      >
                        +30d
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleToggleStatus(row)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition ${
                          row.status === 'ACTIVE'
                            ? 'bg-rose-500/10 text-rose-300 border-rose-500/25 hover:bg-rose-500/20'
                            : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/20'
                        }`}
                      >
                        {row.status === 'ACTIVE' ? (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Suspend</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Activate</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Key Badges: MB-CTB-... (Practitioner) & MB-OFC-... (Bureau Office Queue) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    <div className="flex items-center justify-between rounded-xl bg-[#07090E] border border-white/10 px-3.5 py-2.5">
                      <div className="space-y-0.5">
                        <span className="text-[10px] font-mono uppercase text-slate-500 block">
                          Practitioner Capture Key (/capture)
                        </span>
                        <span className="font-mono text-xs font-semibold text-slate-100">
                          {row.license_key}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyValue(`ctb-${row.id}`, row.license_key)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/10 text-xs text-slate-300"
                      >
                        {copiedId === `ctb-${row.id}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedId === `ctb-${row.id}` ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    {isBureau ? (
                      <div className="flex items-center justify-between rounded-xl bg-[#071114] border border-[#00D2C6]/30 px-3.5 py-2.5">
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-mono uppercase text-[#00D2C6] flex items-center gap-1">
                            <Building2 className="w-3 h-3" /> Bureau Office Queue Key (/queue)
                          </span>
                          <span className="font-mono text-xs font-bold text-white">
                            {officeKey || 'NOT GENERATED (CHECK MIGRATION 007)'}
                          </span>
                        </div>
                        {officeKey && (
                          <button
                            type="button"
                            onClick={() => void copyValue(`ofc-${row.id}`, officeKey)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00D2C6]/15 hover:bg-[#00D2C6]/25 text-xs text-[#00D2C6] font-medium"
                          >
                            {copiedId === `ofc-${row.id}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <KeyRound className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedId === `ofc-${row.id}` ? 'Copied' : 'Copy MB-OFC'}</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center rounded-xl bg-white/[0.02] border border-white/5 px-3.5 py-2.5 text-[11px] text-slate-500">
                        Solo practitioner tier — no bureau /queue office key issued.
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Issue New Licence Modal */}
      {showIssueModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (issuedResult) {
                      setIssuedResult(null);
                    } else {
                      setShowIssueModal(false);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs font-medium text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#00D2C6]" />
                  <h2 className="text-base font-bold text-white">Issue ClinTechBills Licence</h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIssueModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {issuedResult ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
                  Issued <span className="font-bold">{issuedResult.planTier}</span> for{' '}
                  <span className="font-bold">{issuedResult.practiceName}</span>.
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between rounded-xl bg-[#07090D] border border-white/10 p-3">
                    <div>
                      <span className="text-[10px] font-mono text-slate-400 block">
                        PRACTITIONER KEY (/capture)
                      </span>
                      <span className="font-mono text-sm font-bold text-white">
                        {issuedResult.licenseKey}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyValue('new-ctb', issuedResult.licenseKey)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 text-xs text-white"
                    >
                      {copiedId === 'new-ctb' ? 'Copied' : 'Copy'}
                    </button>
                  </div>

                  {issuedResult.officeKey && (
                    <div className="flex items-center justify-between rounded-xl bg-[#071114] border border-[#00D2C6]/35 p-3">
                      <div>
                        <span className="text-[10px] font-mono text-[#00D2C6] block">
                          BUREAU OFFICE QUEUE KEY (/queue)
                        </span>
                        <span className="font-mono text-sm font-bold text-white">
                          {issuedResult.officeKey}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyValue('new-ofc', issuedResult.officeKey!)}
                        className="px-3 py-1.5 rounded-lg bg-[#00D2C6] text-[#051014] font-semibold text-xs"
                      >
                        {copiedId === 'new-ofc' ? 'Copied' : 'Copy MB-OFC'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowIssueModal(false)}
                    className="px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-xs"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleIssueLicense} className="space-y-4 text-xs">
                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-300">Plan Tier</label>
                  <select
                    value={newTier}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewTier(val);
                      const found = PLAN_OPTIONS.find((p) => p.value === val);
                      if (found) setNewSeats(found.defaultSeats);
                    }}
                    className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2.5 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    {PLAN_OPTIONS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block font-medium text-slate-300">
                      Practice / Bureau Name
                    </label>
                    <input
                      type="text"
                      required
                      value={newPracticeName}
                      onChange={(e) => setNewPracticeName(e.target.value)}
                      placeholder="e.g. CardioTech Gauteng Bureau"
                      className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-medium text-slate-300">Contact Email</label>
                    <input
                      type="email"
                      value={newContactEmail}
                      onChange={(e) => setNewContactEmail(e.target.value)}
                      placeholder="billing@practice.co.za"
                      className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="block font-medium text-slate-300">Max Practitioner Seats</label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      value={newSeats}
                      onChange={(e) => setNewSeats(Number(e.target.value))}
                      className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block font-medium text-slate-300">Validity (Days)</label>
                    <input
                      type="number"
                      min={0}
                      max={3650}
                      value={newValidDays}
                      onChange={(e) => setNewValidDays(Number(e.target.value))}
                      className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-300">Internal Notes</label>
                  <input
                    type="text"
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Optional onboarding or billing note..."
                    className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3 py-2 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowIssueModal(false)}
                    className="px-4 py-2 rounded-xl border border-white/10 text-slate-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={issuing}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold hover:bg-[#1ee8dc] disabled:opacity-40"
                  >
                    {issuing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Generate Keys</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}