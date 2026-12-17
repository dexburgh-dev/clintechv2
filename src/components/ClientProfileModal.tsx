'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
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
} from 'lucide-react';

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
};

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

  const practiceFormRef = useRef<HTMLFormElement | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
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

      const { data } = await supabase
        .from('profiles')
        .select(
          'title, full_name, practice_name, practice_number, hpcsa_number, default_facility, cellphone, alt_phone, contact_email, postal_address, bureau_license_id'
        )
        .eq('id', resolved.id)
        .maybeSingle();

      if (data) {
        const loaded: PractitionerProfileRecord = {
          title: data.title || 'Mr',
          full_name: data.full_name || '',
          practice_name: data.practice_name || '',
          practice_number: data.practice_number || '',
          hpcsa_number: data.hpcsa_number || '',
          default_facility: data.default_facility || '',
          cellphone: data.cellphone || '',
          alt_phone: data.alt_phone || '',
          contact_email: data.contact_email || resolved.email || '',
          postal_address: data.postal_address || '',
          bureau_license_id: data.bureau_license_id ?? null,
        };
        setForm(loaded);
        setSavedSnapshot(loaded);
      } else {
        const fallback = {
          ...EMPTY_FORM,
          contact_email: resolved.email || '',
        };
        setForm(fallback);
        setSavedSnapshot(fallback);
      }
    } finally {
      setLoading(false);
    }
  }, [resolveUser, supabase]);

  useEffect(() => {
    if (modalOpen) {
      setStatusMessage(null);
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

      const payload: PractitionerProfileRecord = {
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
        bureau_license_id: form.bureau_license_id ?? null,
      };

      const { error } = await supabase
        .from('profiles')
        .update({
          title: payload.title,
          full_name: payload.full_name,
          practice_name: payload.practice_name,
          practice_number: payload.practice_number,
          hpcsa_number: payload.hpcsa_number,
          default_facility: payload.default_facility,
          cellphone: payload.cellphone,
          alt_phone: payload.alt_phone,
          contact_email: payload.contact_email,
          postal_address: payload.postal_address,
        })
        .eq('id', resolved.id);

      if (error) {
        setStatusMessage({
          type: 'error',
          text: error.message || 'Could not update practitioner profile.',
        });
        return;
      }

      setForm(payload);
      setSavedSnapshot(payload);
      setStatusMessage({
        type: 'success',
        text: 'Practice details saved. You can now link or register your billing agent below.',
      });
      onSaved?.(payload);
      onProfileUpdated?.(payload);
    } finally {
      setSaving(false);
    }
  };

  const handleBillingAgentChange = (
    agent: NominatedBillingAgentSummary | null
  ) => {
    const updated: PractitionerProfileRecord = {
      ...form,
      bureau_license_id: agent?.id ?? null,
    };
    setForm(updated);
    setSavedSnapshot((prev) => ({
      ...prev,
      bureau_license_id: agent?.id ?? null,
    }));
    onSaved?.(updated);
    onProfileUpdated?.(updated);
  };

  const focusPracticeDetails = () => {
    practiceFormRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    setTimeout(() => fullNameInputRef.current?.focus(), 250);
  };

  const hasSavedPracticeMinimum =
    Boolean(savedSnapshot.full_name.trim()) &&
    Boolean(savedSnapshot.practice_name.trim());

  const missingFields = getMissingProfileFields(form);

  if (!modalOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="relative flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-[#05070a] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-[#080F24] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#00E5FF]/40 bg-[#00E5FF]/10 text-[#00E5FF]">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold tracking-wide text-white">
                Practice Details &amp; Billing Agent Link
              </h2>
              <p className="text-xs text-slate-400">
                1. Save Discipline 075 practice details → 2. Link or register a billing agent / bureau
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

        {/* Scrollable Body — Strict Order: Practice Details -> Billing Agent / Bureau */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {/* STEP 1: Practitioner & BHF Practice Details */}
          <form
            ref={practiceFormRef}
            onSubmit={handleSave}
            className="space-y-4 rounded-xl border border-slate-800 bg-[#080F24]/60 p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="rounded border border-[#00E5FF]/35 bg-[#00E5FF]/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00E5FF]">
                  STEP 1
                </span>
                <h3 className="text-xs font-semibold tracking-wider text-slate-200 uppercase">
                  Practitioner &amp; BHF Practice Details
                </h3>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${
                  missingFields.length === 0
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                }`}
              >
                {missingFields.length === 0
                  ? 'Practice Ready'
                  : `${missingFields.length} field${missingFields.length === 1 ? '' : 's'} remaining`}
              </span>
            </div>

            {statusMessage && (
              <div
                className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                  statusMessage.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                    : 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                }`}
              >
                {statusMessage.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                )}
                <span>{statusMessage.text}</span>
              </div>
            )}

            {loading ? (
              <div className="flex items-center gap-2 py-6 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-[#00E5FF]" />
                <span>Loading practitioner profile...</span>
              </div>
            ) : (
              <>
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
                      placeholder="e.g. Phumelele Cele"
                      className="w-full rounded-lg border border-slate-700 bg-[#05070a] px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-[#00E5FF] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-400">
                      Practice / Trading Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.practice_name}
                      onChange={(e) =>
                        handleChange('practice_name', e.target.value)
                      }
                      placeholder="e.g. Cele Clinical Tech Inc"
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
                      placeholder="e.g. KT 0012345"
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
                      placeholder="practitioner@domain.co.za"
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

                <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-2 rounded-lg bg-slate-100 px-4 py-2 text-xs font-bold tracking-wide text-[#05070a] uppercase transition hover:bg-white disabled:opacity-50"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                    Save Practice Details
                  </button>
                </div>
              </>
            )}
          </form>

          {/* Visual link connector */}
          <div className="flex items-center justify-center gap-2 text-[10px] font-mono tracking-wider text-slate-500 uppercase">
            <span className="h-px flex-1 bg-slate-800" />
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-[#080F24] px-3 py-1">
              <ArrowDown className="h-3 w-3 text-[#00E5FF]" />
              Links under saved practice details
            </span>
            <span className="h-px flex-1 bg-slate-800" />
          </div>

          {/* STEP 2: Nominate Existing OR Register New Billing Agent / Bureau */}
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

          {onClose && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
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
