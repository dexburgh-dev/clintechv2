'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import BillingAgentNominationCard, {
  NominatedBillingAgentSummary,
} from '@/components/BillingAgentNominationCard';
import {
  X,
  UserCheck,
  Save,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  ArrowDown,
  Edit3,
  Stethoscope,
  Building2,
  ShieldCheck,
  MapPin,
  Mail,
  Phone,
  Hash,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';

export type PracticeAccountType = 'practitioner' | 'office_admin';

export interface PractitionerProfileRecord {
  title: string;
  full_name: string;
  practice_name: string;
  practice_number: string;
  hpcsa_number: string;
  default_facility: string;
  cellphone: string;
  alt_phone: string;
  contact_email: string;
  postal_address: string;
  bureau_license_id?: string | null;
  role?: string;
  setup_account_type?: PracticeAccountType;
  practice_setup_completed_at?: string | null;
}

export interface ClientProfileModalProps {
  supabase?: SupabaseClient;
  userId?: string;
  open?: boolean;
  isOpen?: boolean;
  onClose?: () => void;
  onSaved?: (profile: PractitionerProfileRecord) => void;
  onProfileUpdated?: (profile?: PractitionerProfileRecord) => void;
}

const EMPTY_FORM: PractitionerProfileRecord = {
  title: 'Mr',
  full_name: '',
  practice_name: '',
  practice_number: '',
  hpcsa_number: '',
  default_facility: '',
  cellphone: '',
  alt_phone: '',
  contact_email: '',
  postal_address: '',
  bureau_license_id: null,
  role: 'client',
  setup_account_type: 'practitioner',
  practice_setup_completed_at: null,
};

function deriveAccountType(
  role?: string | null,
  stored?: string | null
): PracticeAccountType {
  if (stored === 'office_admin' || stored === 'practitioner') return stored;
  if (role === 'office' || role === 'staff') return 'office_admin';
  return 'practitioner';
}

function getLoadedRoleDisplay(
  role?: string | null,
  accountType?: PracticeAccountType
): {
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
  isOffice: boolean;
  isPrivileged: boolean;
} {
  const normalizedRole = (role || 'client').toLowerCase();

  if (normalizedRole === 'admin') {
    return {
      label: 'Loaded as: Administrator',
      shortLabel: 'Administrator',
      description: 'Full platform & MediBurgh admin portal access.',
      badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
      isOffice: true,
      isPrivileged: true,
    };
  }

  if (normalizedRole === 'staff') {
    return {
      label: 'Loaded as: Office Admin (Bureau Clerk)',
      shortLabel: 'Bureau Clerk',
      description: 'Manages billing queue submissions for your bureau.',
      badgeClass: 'border-[#00E5FF]/40 bg-[#00E5FF]/15 text-[#00E5FF]',
      isOffice: true,
      isPrivileged: true,
    };
  }

  if (normalizedRole === 'office' || accountType === 'office_admin') {
    return {
      label: 'Loaded as: Office Admin',
      shortLabel: 'Office Admin',
      description: 'Billing desk / practice manager workspace (/queue).',
      badgeClass: 'border-[#00E5FF]/40 bg-[#00E5FF]/15 text-[#00E5FF]',
      isOffice: true,
      isPrivileged: false,
    };
  }

  return {
    label: 'Loaded as: Medical Practitioner',
    shortLabel: 'Medical Practitioner',
    description: 'Clinical capture & claims submission workspace (/capture).',
    badgeClass: 'border-sky-400/40 bg-sky-500/15 text-sky-300',
    isOffice: false,
    isPrivileged: false,
  };
}

function formatSetupDate(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-ZA', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getMissingProfileFields(
  profile: Partial<PractitionerProfileRecord> | null | undefined
): string[] {
  if (!profile) {
    return [
      'Full Name',
      'Practice Name',
      'BHF Practice Number',
      'HPCSA Number',
      'Cellphone',
      'Billing Email',
    ];
  }

  const requiredFields: Array<[keyof PractitionerProfileRecord, string]> = [
    ['full_name', 'Full Name'],
    ['practice_name', 'Practice Name'],
    ['practice_number', 'BHF Practice Number'],
    ['hpcsa_number', 'HPCSA Number'],
    ['cellphone', 'Cellphone'],
    ['contact_email', 'Billing Email'],
  ];

  return requiredFields
    .filter(([key]) => !String(profile[key] ?? '').trim())
    .map(([, label]) => label);
}

export function ClientProfileModal({
  supabase: externalSupabase,
  userId: externalUserId,
  open,
  isOpen,
  onClose,
  onSaved,
  onProfileUpdated,
}: ClientProfileModalProps) {
  const modalOpen = open ?? isOpen ?? true;
  const supabase = useMemo(
    () => externalSupabase ?? createClient(),
    [externalSupabase]
  );

  const practiceSectionRef = useRef<HTMLDivElement | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [viewMode, setViewMode] = useState<'review' | 'edit'>('edit');
  const [showBureauCardForOffice, setShowBureauCardForOffice] = useState(false);
  const [hasSetupColumns, setHasSetupColumns] = useState(true);

  const [form, setForm] = useState<PractitionerProfileRecord>(EMPTY_FORM);
  const [savedSnapshot, setSavedSnapshot] =
    useState<PractitionerProfileRecord>(EMPTY_FORM);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const resolveUser = useCallback(async () => {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return {
      id: externalUserId || user?.id || null,
      email: user?.email || '',
    };
  }, [externalUserId, supabase]);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const resolved = await resolveUser();
      if (!resolved.id) return;

      let loadedRow: Record<string, unknown> | null = null;
      let columnsAvailable = true;

      const primary = await supabase
        .from('profiles')
        .select(
          'title, full_name, practice_name, practice_number, hpcsa_number, default_facility, cellphone, alt_phone, contact_email, postal_address, bureau_license_id, role, setup_account_type, practice_setup_completed_at'
        )
        .eq('id', resolved.id)
        .maybeSingle();

      if (primary.error) {
        columnsAvailable = false;
        const fallback = await supabase
          .from('profiles')
          .select(
            'title, full_name, practice_name, practice_number, hpcsa_number, default_facility, cellphone, alt_phone, contact_email, postal_address, bureau_license_id, role'
          )
          .eq('id', resolved.id)
          .maybeSingle();
        loadedRow = (fallback.data as Record<string, unknown> | null) ?? null;
      } else {
        loadedRow = (primary.data as Record<string, unknown> | null) ?? null;
      }

      setHasSetupColumns(columnsAvailable);

      if (loadedRow) {
        const roleVal = String(loadedRow.role || 'client');
        const acctType = deriveAccountType(
          roleVal,
          loadedRow.setup_account_type as string | null
        );
        const loaded: PractitionerProfileRecord = {
          title: String(loadedRow.title || 'Mr'),
          full_name: String(loadedRow.full_name || ''),
          practice_name: String(loadedRow.practice_name || ''),
          practice_number: String(loadedRow.practice_number || ''),
          hpcsa_number: String(loadedRow.hpcsa_number || ''),
          default_facility: String(loadedRow.default_facility || ''),
          cellphone: String(loadedRow.cellphone || ''),
          alt_phone: String(loadedRow.alt_phone || ''),
          contact_email: String(loadedRow.contact_email || resolved.email || ''),
          postal_address: String(loadedRow.postal_address || ''),
          bureau_license_id:
            (loadedRow.bureau_license_id as string | null) ?? null,
          role: roleVal,
          setup_account_type: acctType,
          practice_setup_completed_at:
            (loadedRow.practice_setup_completed_at as string | null) ?? null,
        };
        setForm(loaded);
        setSavedSnapshot(loaded);

        const isAlreadySetup =
          Boolean(loaded.full_name.trim()) &&
          Boolean(loaded.practice_name.trim());
        setViewMode(isAlreadySetup ? 'review' : 'edit');
      } else {
        const fallback = {
          ...EMPTY_FORM,
          contact_email: resolved.email || '',
        };
        setForm(fallback);
        setSavedSnapshot(fallback);
        setViewMode('edit');
      }
    } finally {
      setLoading(false);
    }
  }, [resolveUser, supabase]);

  useEffect(() => {
    if (modalOpen) {
      setStatusMessage(null);
      setShowBureauCardForOffice(false);
      void loadProfile();
    }
  }, [modalOpen, loadProfile]);

  const handleChange = (
    field: keyof PractitionerProfileRecord,
    value: string
  ) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMessage(null);

    try {
      const resolved = await resolveUser();
      if (!resolved.id) {
        setStatusMessage({
          type: 'error',
          text: 'Session expired. Please sign in again.',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const selectedType: PracticeAccountType =
        form.setup_account_type === 'office_admin'
          ? 'office_admin'
          : 'practitioner';

      const baseUpdate: Record<string, unknown> = {
        title: form.title.trim(),
        full_name: form.full_name.trim(),
        practice_name: form.practice_name.trim(),
        practice_number: form.practice_number.trim(),
        hpcsa_number: form.hpcsa_number.trim(),
        default_facility: form.default_facility.trim(),
        cellphone: form.cellphone.trim(),
        alt_phone: form.alt_phone.trim(),
        contact_email: form.contact_email.trim(),
        postal_address: form.postal_address.trim(),
      };

      if (hasSetupColumns) {
        baseUpdate.practice_setup_completed_at = nowIso;
      }

      const { error } = await supabase
        .from('profiles')
        .update(baseUpdate)
        .eq('id', resolved.id);

      if (error) {
        setStatusMessage({
          type: 'error',
          text: error.message || 'Could not update practice details.',
        });
        return;
      }

      // Sync role & account type cleanly via guarded RPC (never downgrades admin/staff)
      let resolvedRole = savedSnapshot.role || 'client';
      let resolvedBureauId = savedSnapshot.bureau_license_id ?? null;
      let resolvedAccountType: PracticeAccountType = deriveAccountType(
        resolvedRole,
        savedSnapshot.setup_account_type
      );
      let roleWarning: string | null = null;

      const isPrivileged =
        resolvedRole === 'admin' || resolvedRole === 'staff';

      if (hasSetupColumns && !isPrivileged) {
        const expectedRole =
          selectedType === 'office_admin' ? 'office' : 'client';
        if (
          resolvedRole !== expectedRole ||
          savedSnapshot.setup_account_type !== selectedType
        ) {
          const { data: roleRes, error: roleErr } = await supabase.rpc(
            'set_practice_account_type',
            { p_account_type: selectedType }
          );

          if (roleErr) {
            roleWarning =
              roleErr.message ||
              'Practice details saved, but account role could not be changed.';
          } else if (roleRes) {
            resolvedRole = String(roleRes.role || expectedRole);
            resolvedAccountType = deriveAccountType(
              resolvedRole,
              String(roleRes.setup_account_type || selectedType)
            );
            resolvedBureauId =
              (roleRes.bureau_license_id as string | null) ?? null;

            if (resolvedRole !== savedSnapshot.role) {
              await supabase.auth.refreshSession();
            }
          }
        } else {
          resolvedAccountType = selectedType;
        }
      } else if (!hasSetupColumns && !isPrivileged) {
        roleWarning =
          'Practice details saved. Run Migration 017 in Supabase SQL Editor to enable switching between Medical Practitioner and Office Admin.';
      }

      const finalPayload: PractitionerProfileRecord = {
        title: form.title.trim(),
        full_name: form.full_name.trim(),
        practice_name: form.practice_name.trim(),
        practice_number: form.practice_number.trim(),
        hpcsa_number: form.hpcsa_number.trim(),
        default_facility: form.default_facility.trim(),
        cellphone: form.cellphone.trim(),
        alt_phone: form.alt_phone.trim(),
        contact_email: form.contact_email.trim(),
        postal_address: form.postal_address.trim(),
        bureau_license_id: resolvedBureauId,
        role: resolvedRole,
        setup_account_type: resolvedAccountType,
        practice_setup_completed_at: hasSetupColumns
          ? nowIso
          : savedSnapshot.practice_setup_completed_at ?? null,
      };

      setForm(finalPayload);
      setSavedSnapshot(finalPayload);
      setViewMode('review');

      if (roleWarning) {
        setStatusMessage({ type: 'error', text: roleWarning });
      } else {
        const displayInfo = getLoadedRoleDisplay(
          finalPayload.role,
          finalPayload.setup_account_type
        );
        setStatusMessage({
          type: 'success',
          text: `Saved and loaded as ${displayInfo.shortLabel}. Review your details below or click Edit Details anytime.`,
        });
      }

      onSaved?.(finalPayload);
      onProfileUpdated?.(finalPayload);
    } finally {
      setSaving(false);
    }
  };

  const handleCancelEdit = () => {
    setForm(savedSnapshot);
    setStatusMessage(null);
    setViewMode('review');
  };

  const handleStartEdit = () => {
    setForm(savedSnapshot);
    setStatusMessage(null);
    setViewMode('edit');
    setTimeout(() => fullNameInputRef.current?.focus(), 100);
  };

  const handleBillingAgentChange = (
    agent: NominatedBillingAgentSummary | null
  ) => {
    const updated: PractitionerProfileRecord = {
      ...savedSnapshot,
      bureau_license_id: agent?.id ?? null,
    };
    setForm(updated);
    setSavedSnapshot(updated);
    onSaved?.(updated);
    onProfileUpdated?.(updated);
  };

  const focusPracticeDetails = () => {
    setViewMode('edit');
    practiceSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    setTimeout(() => fullNameInputRef.current?.focus(), 200);
  };

  const hasSavedPracticeMinimum =
    Boolean(savedSnapshot.full_name.trim()) &&
    Boolean(savedSnapshot.practice_name.trim());

  const missingFields = getMissingProfileFields(savedSnapshot);
  const roleDisplay = getLoadedRoleDisplay(
    savedSnapshot.role,
    savedSnapshot.setup_account_type
  );
  const formRoleDisplay = getLoadedRoleDisplay(
    savedSnapshot.role,
    form.setup_account_type
  );
  const setupTimestampLabel = formatSetupDate(
    savedSnapshot.practice_setup_completed_at
  );

  if (!modalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#05070a] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-[#080F24] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-wide text-white">
                  Practice Setup &amp; Billing Link
                </h2>
                {!loading && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase ${roleDisplay.badgeClass}`}
                  >
                    {roleDisplay.isOffice ? (
                      <Building2 className="h-3 w-3" />
                    ) : (
                      <Stethoscope className="h-3 w-3" />
                    )}
                    {roleDisplay.shortLabel}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400">
                1. Confirm role &amp; practice details → 2. Review, edit, or link your billing workspace
              </p>
            </div>
          </div>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700/80 bg-slate-900/90 p-1.5 text-slate-400 transition hover:border-slate-500 hover:text-white"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* STEP 1: Practice Setup / Review Card */}
          <div
            ref={practiceSectionRef}
            className="space-y-4 rounded-xl border border-slate-800 bg-[#080F24]/60 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="rounded border border-[#00E5FF]/35 bg-[#00E5FF]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00E5FF]">
                  STEP 1
                </span>
                <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
                  {viewMode === 'review'
                    ? 'Saved Practice Details'
                    : hasSavedPracticeMinimum
                    ? 'Edit Practice Details'
                    : 'Set Up Practice Details'}
                </h3>
              </div>

              <div className="flex items-center gap-2">
                {!loading && viewMode === 'review' && (
                  <button
                    type="button"
                    onClick={handleStartEdit}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/15 px-3 py-1.5 text-[11px] font-semibold text-[#00E5FF] transition hover:bg-[#00E5FF]/25"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit Practice Details
                  </button>
                )}

                {!loading && (
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                      missingFields.length === 0
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                    }`}
                  >
                    {missingFields.length === 0
                      ? 'Complete'
                      : `${missingFields.length} field${missingFields.length === 1 ? '' : 's'} remaining`}
                  </span>
                )}
              </div>
            </div>

            {statusMessage && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                  statusMessage.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                }`}
              >
                {statusMessage.type === 'success' ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                )}
                <span>{statusMessage.text}</span>
              </div>
            )}

            {loading ? (
              <div className="flex items-center gap-2 py-6 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#00E5FF]" />
                <span>Loading practice details...</span>
              </div>
            ) : viewMode === 'review' ? (
              /* ---------- REVIEW MODE (Read-Only Summary + Edit Button) ---------- */
              <div className="space-y-4">
                {/* Loaded-as Role Banner */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-700/80 bg-[#05070a] p-4">
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${roleDisplay.badgeClass}`}
                    >
                      {roleDisplay.isOffice ? (
                        <Building2 className="h-5 w-5" />
                      ) : (
                        <Stethoscope className="h-5 w-5" />
                      )}
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white">
                          {roleDisplay.label}
                        </span>
                        <ShieldCheck className="h-4 w-4 text-emerald-400" />
                      </div>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {roleDisplay.description}
                      </p>
                      {setupTimestampLabel && (
                        <p className="mt-1 font-mono text-[10px] text-slate-500">
                          Last saved: {setupTimestampLabel}
                        </p>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleStartEdit}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-200 transition hover:border-[#00E5FF]/40 hover:text-white"
                  >
                    Switch Role / Edit
                  </button>
                </div>

                {/* Read-only details grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="block text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      {roleDisplay.isOffice
                        ? 'Contact / Admin Name'
                        : 'Practitioner Name'}
                    </span>
                    <span className="mt-1 block text-xs font-semibold text-white">
                      {savedSnapshot.title ? `${savedSnapshot.title} ` : ''}
                      {savedSnapshot.full_name || '—'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="block text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      Practice / Bureau Name
                    </span>
                    <span className="mt-1 block text-xs font-semibold text-white">
                      {savedSnapshot.practice_name || '—'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <Hash className="h-3 w-3" />
                      BHF Practice Number
                    </span>
                    <span className="mt-1 block font-mono text-xs text-slate-200">
                      {savedSnapshot.practice_number || 'Not added'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <Hash className="h-3 w-3" />
                      HPCSA Registration No.
                    </span>
                    <span className="mt-1 block font-mono text-xs text-slate-200">
                      {savedSnapshot.hpcsa_number || 'Not added'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <Mail className="h-3 w-3" />
                      Billing / Statement Email
                    </span>
                    <span className="mt-1 block text-xs text-slate-200 break-all">
                      {savedSnapshot.contact_email || 'Not added'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <Phone className="h-3 w-3" />
                      Phone Numbers
                    </span>
                    <span className="mt-1 block text-xs text-slate-200">
                      {savedSnapshot.cellphone || 'Not added'}
                      {savedSnapshot.alt_phone
                        ? ` · ${savedSnapshot.alt_phone}`
                        : ''}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <Building2 className="h-3 w-3" />
                      Primary Hospital / Facility
                    </span>
                    <span className="mt-1 block text-xs text-slate-200">
                      {savedSnapshot.default_facility || 'Not added'}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-[#05070a]/80 p-3">
                    <span className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                      <MapPin className="h-3 w-3" />
                      Practice Address
                    </span>
                    <span className="mt-1 block text-xs text-slate-200">
                      {savedSnapshot.postal_address || 'Not added'}
                    </span>
                  </div>
                </div>

                {missingFields.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
                    <span>
                      Missing recommended fields: {missingFields.join(', ')}.
                    </span>
                    <button
                      type="button"
                      onClick={handleStartEdit}
                      className="font-semibold text-amber-100 underline"
                    >
                      Complete now
                    </button>
                  </div>
                )}
              </div>
            ) : (
              /* ---------- EDIT / SETUP MODE ---------- */
              <form onSubmit={handleSave} className="space-y-4">
                {/* Account Role Selector */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-200">
                    Load this practice as:
                  </label>

                  {formRoleDisplay.isPrivileged ? (
                    <div className="flex items-center justify-between rounded-lg border border-slate-700 bg-[#05070a] px-3.5 py-2.5 text-xs">
                      <span className="font-semibold text-white">
                        {formRoleDisplay.label}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        Managed in /admin
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleChange('setup_account_type', 'practitioner')
                        }
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                          form.setup_account_type !== 'office_admin'
                            ? 'border-sky-400 bg-sky-500/15 ring-1 ring-sky-400/30'
                            : 'border-slate-700 bg-[#05070a] hover:border-slate-500'
                        }`}
                      >
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                            form.setup_account_type !== 'office_admin'
                              ? 'border-sky-400/50 bg-sky-500/20 text-sky-300'
                              : 'border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          <Stethoscope className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white">
                              Medical Practitioner
                            </span>
                            {form.setup_account_type !== 'office_admin' && (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Capture clinical cases on /capture and link or
                            register a billing agent.
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          handleChange('setup_account_type', 'office_admin')
                        }
                        className={`flex items-start gap-3 rounded-xl border p-3.5 text-left transition ${
                          form.setup_account_type === 'office_admin'
                            ? 'border-[#00E5FF] bg-[#00E5FF]/12 ring-1 ring-[#00E5FF]/35'
                            : 'border-slate-700 bg-[#05070a] hover:border-slate-500'
                        }`}
                      >
                        <div
                          className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                            form.setup_account_type === 'office_admin'
                              ? 'border-[#00E5FF]/50 bg-[#00E5FF]/20 text-[#00E5FF]'
                              : 'border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          <Building2 className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-white">
                              Office Admin
                            </span>
                            {form.setup_account_type === 'office_admin' && (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#00E5FF]" />
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            Billing desk / practice manager handling incoming
                            cases on /queue.
                          </p>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Title
                    </label>
                    <select
                      value={form.title}
                      onChange={(e) => handleChange('title', e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 focus:border-[#00E5FF] focus:outline-none"
                    >
                      <option value="Mr">Mr</option>
                      <option value="Ms">Ms</option>
                      <option value="Mrs">Mrs</option>
                      <option value="Miss">Miss</option>
                      <option value="Dr">Dr</option>
                      <option value="Prof">Prof</option>
                    </select>
                  </div>

                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Full Name &amp; Surname *
                    </label>
                    <input
                      ref={fullNameInputRef}
                      type="text"
                      required
                      value={form.full_name}
                      onChange={(e) =>
                        handleChange('full_name', e.target.value)
                      }
                      placeholder={
                        form.setup_account_type === 'office_admin'
                          ? 'e.g. Sanet van der Merwe'
                          : 'e.g. Phumelele Cele'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Practice / Bureau Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.practice_name}
                      onChange={(e) =>
                        handleChange('practice_name', e.target.value)
                      }
                      placeholder={
                        form.setup_account_type === 'office_admin'
                          ? 'e.g. East Rand Medical Billing'
                          : 'e.g. Cele Clinical Tech Inc'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      BHF Practice Number (075)
                    </label>
                    <input
                      type="text"
                      value={form.practice_number}
                      onChange={(e) =>
                        handleChange('practice_number', e.target.value)
                      }
                      placeholder="e.g. 0751234"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      HPCSA Registration No.
                    </label>
                    <input
                      type="text"
                      value={form.hpcsa_number}
                      onChange={(e) =>
                        handleChange('hpcsa_number', e.target.value)
                      }
                      placeholder={
                        form.setup_account_type === 'office_admin'
                          ? 'Optional for admin'
                          : 'e.g. KT 0012345'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 font-mono text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Primary Hospital / Theatre Facility
                    </label>
                    <input
                      type="text"
                      value={form.default_facility}
                      onChange={(e) =>
                        handleChange('default_facility', e.target.value)
                      }
                      placeholder="e.g. Netcare Linksfield Hospital"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Billing / Statement Email
                    </label>
                    <input
                      type="email"
                      value={form.contact_email}
                      onChange={(e) =>
                        handleChange('contact_email', e.target.value)
                      }
                      placeholder="practice@domain.co.za"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Cellphone (WhatsApp Queries)
                    </label>
                    <input
                      type="tel"
                      value={form.cellphone}
                      onChange={(e) =>
                        handleChange('cellphone', e.target.value)
                      }
                      placeholder="e.g. 082 000 0000"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Alternative / Rooms Phone
                    </label>
                    <input
                      type="tel"
                      value={form.alt_phone}
                      onChange={(e) =>
                        handleChange('alt_phone', e.target.value)
                      }
                      placeholder="Optional"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-400">
                    Practice Postal / Physical Address
                  </label>
                  <input
                    type="text"
                    value={form.postal_address}
                    onChange={(e) =>
                      handleChange('postal_address', e.target.value)
                    }
                    placeholder="Street / PO Box, Suburb, City, Postal Code"
                    className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
                  {hasSavedPracticeMinimum && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleCancelEdit}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 hover:text-white"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#00E5FF] px-4 py-2 text-xs font-bold tracking-wide text-[#05070a] uppercase shadow-lg shadow-[#00E5FF]/20 transition hover:bg-[#33ecff] disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save &amp; Review Details
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Visual link connector */}
          <div className="flex items-center justify-center gap-2 font-mono text-[10px] tracking-wider text-slate-500 uppercase">
            <span className="h-px flex-1 bg-slate-800" />
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-[#080F24] px-3 py-1">
              <ArrowDown className="h-3 w-3 text-[#00E5FF]" />
              {roleDisplay.isOffice
                ? 'Office Admin workspace access'
                : 'Links under saved practice details'}
            </span>
            <span className="h-px flex-1 bg-slate-800" />
          </div>

          {/* STEP 2: Context-aware based on Medical Practitioner vs Office Admin */}
          {roleDisplay.isOffice && !showBureauCardForOffice ? (
            <div className="rounded-xl border border-[#00E5FF]/30 bg-gradient-to-b from-[#080F24] to-[#05070a] p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#00E5FF]/30 bg-[#00E5FF]/10 text-[#00E5FF]">
                    <Building2 className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-white">
                      Billing Desk Queue (/queue)
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {savedSnapshot.bureau_license_id
                        ? 'Your Office Admin profile is linked to a bureau workspace and ready to manage claims.'
                        : 'Open /queue and enter your MB-OFC-... Bureau Office Key to unlock your team’s incoming case queue.'}
                    </p>
                  </div>
                </div>

                <Link
                  href="/queue"
                  onClick={() => onClose?.()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#00E5FF] px-3.5 py-2 text-xs font-bold text-[#05070a] transition hover:bg-[#33ecff]"
                >
                  <span>Open /queue</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-[11px] text-slate-400">
                <span>
                  Need to link or manage a private billing bureau record under
                  this profile?
                </span>
                <button
                  type="button"
                  onClick={() => setShowBureauCardForOffice(true)}
                  className="font-semibold text-[#00E5FF] hover:underline"
                >
                  Show bureau link controls →
                </button>
              </div>
            </div>
          ) : (
            <BillingAgentNominationCard
              onLinkedChange={handleBillingAgentChange}
              providerContext={{
                full_name: savedSnapshot.full_name,
                practice_name: savedSnapshot.practice_name,
                practice_number: savedSnapshot.practice_number,
                cellphone: savedSnapshot.cellphone,
                contact_email: savedSnapshot.contact_email,
              }}
              practiceDetailsSaved={hasSavedPracticeMinimum}
              onFocusPracticeDetails={focusPracticeDetails}
            />
          )}

          {onClose && (
            <div className="flex justify-end gap-2 pt-1">
              {viewMode === 'review' && (
                <button
                  type="button"
                  onClick={handleStartEdit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:border-[#00E5FF]/40 hover:text-white"
                >
                  <Edit3 className="h-3.5 w-3.5 text-[#00E5FF]" />
                  Edit Details
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Done &amp; Close
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default ClientProfileModal;
