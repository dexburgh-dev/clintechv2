'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Phone,
  Save,
  Settings2,
  SlidersHorizontal,
  Stethoscope,
  User,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import {
  CAPTURE_FIELD_DEFINITIONS,
  CaptureFieldKey,
  CaptureFieldVisibilityMap,
  FIELD_VISIBILITY_PRESETS,
  PracticeProfileSettings,
  mergeCaptureFieldPrefs,
  readCachedPracticeSettings,
  writeCachedPracticeSettings,
} from '@/lib/captureFieldPrefs';

interface PracticeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  userId: string | null;
  userEmail: string;
  onSaved?: (settings: PracticeProfileSettings) => void;
  onActivateLicenseKey?: (key: string) => Promise<{ ok: boolean; error?: string }>;
  activeLicenseLabel?: string;
}

export function PracticeSettingsModal({
  open,
  onClose,
  userId,
  userEmail,
  onSaved,
  onActivateLicenseKey,
  activeLicenseLabel,
}: PracticeSettingsModalProps) {
  const supabase = useMemo(() => createClient(), []);

  const [activeTab, setActiveTab] = useState<'PROFILE' | 'FIELDS'>('PROFILE');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  // Profile fields
  const [fullName, setFullName] = useState('');
  const [practiceName, setPracticeName] = useState('');
  const [practiceNumber, setPracticeNumber] = useState('');
  const [cellphone, setCellphone] = useState('');
  const [defaultFacility, setDefaultFacility] = useState('');

  // Optional Bureau / Pro Key linking inside Settings
  const [licenseKeyInput, setLicenseKeyInput] = useState('');
  const [linkingKey, setLinkingKey] = useState(false);

  // Field visibility map
  const [fieldPrefs, setFieldPrefs] = useState<CaptureFieldVisibilityMap>(() =>
    mergeCaptureFieldPrefs(null)
  );

  useEffect(() => {
    if (!open) return;
    let active = true;
    setFeedback(null);

    const cached = readCachedPracticeSettings();
    if (cached) {
      setFullName(cached.full_name);
      setPracticeName(cached.practice_name);
      setPracticeNumber(cached.practice_number);
      setCellphone(cached.cellphone);
      setDefaultFacility(cached.default_facility);
      setFieldPrefs(cached.capture_field_prefs);
    }

    async function loadProfile() {
      if (!userId) {
        setLoading(false);
        return;
      }

      setLoading(true);
      const { data, error } = await supabase
        .from('profiles')
        .select(
          'full_name, practice_name, practice_number, cellphone, default_facility, capture_field_prefs'
        )
        .eq('id', userId)
        .maybeSingle();

      if (!active) return;

      if (!error && data) {
        const nextSettings: PracticeProfileSettings = {
          full_name: data.full_name || '',
          practice_name: data.practice_name || '',
          practice_number: data.practice_number || '',
          cellphone: data.cellphone || '',
          default_facility: data.default_facility || '',
          capture_field_prefs: mergeCaptureFieldPrefs(data.capture_field_prefs),
        };
        setFullName(nextSettings.full_name);
        setPracticeName(nextSettings.practice_name);
        setPracticeNumber(nextSettings.practice_number);
        setCellphone(nextSettings.cellphone);
        setDefaultFacility(nextSettings.default_facility);
        setFieldPrefs(nextSettings.capture_field_prefs);
        writeCachedPracticeSettings(nextSettings);
      }

      setLoading(false);
    }

    loadProfile();
    return () => {
      active = false;
    };
  }, [open, supabase, userId]);

  function toggleField(key: CaptureFieldKey) {
    setFieldPrefs((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }

  function applyPreset(presetPrefs: CaptureFieldVisibilityMap) {
    setFieldPrefs({ ...presetPrefs });
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!userId) return;

    setSaving(true);
    setFeedback(null);

    const payload: PracticeProfileSettings = {
      full_name: fullName.trim(),
      practice_name: practiceName.trim(),
      practice_number: practiceNumber.trim(),
      cellphone: cellphone.trim(),
      default_facility: defaultFacility.trim(),
      capture_field_prefs: fieldPrefs,
    };

    const { error } = await supabase
      .from('profiles')
      .update({
        full_name: payload.full_name || null,
        practice_name: payload.practice_name || null,
        practice_number: payload.practice_number || null,
        cellphone: payload.cellphone || null,
        default_facility: payload.default_facility || null,
        capture_field_prefs: payload.capture_field_prefs,
      })
      .eq('id', userId);

    setSaving(false);

    if (error) {
      setFeedback({ type: 'err', msg: error.message });
      return;
    }

    writeCachedPracticeSettings(payload);
    onSaved?.(payload);
    setFeedback({
      type: 'ok',
      msg: 'Practice profile and capture field preferences saved.',
    });
  }

  async function handleLinkKey() {
    if (!onActivateLicenseKey || !licenseKeyInput.trim()) return;
    setLinkingKey(true);
    setFeedback(null);

    const res = await onActivateLicenseKey(licenseKeyInput.trim());
    setLinkingKey(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        msg: res.error || 'Could not activate licence key.',
      });
      return;
    }

    setLicenseKeyInput('');
    setFeedback({
      type: 'ok',
      msg: 'Licence / Medical Bureau key linked to your profile.',
    });
  }

  if (!open) return null;

  const visibleCount = Object.values(fieldPrefs).filter(Boolean).length;
  const totalCount = CAPTURE_FIELD_DEFINITIONS.length;

  const sections: Array<{
    id: 'PATIENT_SCHEME' | 'HOSPITAL_REFERRAL' | 'PERFUSION_CLINICAL';
    title: string;
  }> = [
    { id: 'PATIENT_SCHEME', title: '1. Patient & Medical Aid Scheme Fields' },
    { id: 'HOSPITAL_REFERRAL', title: '2. Hospital & Referring Doctor Fields' },
    { id: 'PERFUSION_CLINICAL', title: '3. Perfusion, Cell-Saver & Consumables' },
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 sm:p-4 backdrop-blur-sm">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#2C3545] bg-[#14181F] text-[#F3F6FA] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#232B38] bg-[#0E1218] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#00D2C6]/40 bg-[#00D2C6]/15 text-[#00D2C6]">
              <Settings2 className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-[family-name:var(--font-montserrat)] text-sm sm:text-base font-extrabold text-white">
                Practice Profile &amp; Capture Fields
              </h2>
              <p className="text-[11px] text-[#8B98AB]">
                Customize your Discipline 075 profile and hide patient fields your practice does not need
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-lg p-1.5 text-[#8B98AB] hover:bg-[#1B212B] hover:text-white transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 border-b border-[#232B38] bg-[#0B0E14] px-5 pt-3 gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('PROFILE')}
            className={`flex items-center justify-center gap-2 rounded-t-xl border-b-2 pb-2.5 pt-1.5 text-xs font-bold transition ${
              activeTab === 'PROFILE'
                ? 'border-[#00D2C6] text-[#00D2C6]'
                : 'border-transparent text-[#8B98AB] hover:text-white'
            }`}
          >
            <Stethoscope className="h-3.5 w-3.5" />
            <span>Practice Profile</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('FIELDS')}
            className={`flex items-center justify-center gap-2 rounded-t-xl border-b-2 pb-2.5 pt-1.5 text-xs font-bold transition ${
              activeTab === 'FIELDS'
                ? 'border-[#00D2C6] text-[#00D2C6]'
                : 'border-transparent text-[#8B98AB] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              Capture Fields ({visibleCount}/{totalCount})
            </span>
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={handleSaveSettings}
          className="flex-1 overflow-y-auto px-5 py-5 space-y-5"
        >
          {loading ? (
            <div className="flex items-center justify-center py-12 text-xs font-mono text-[#8B98AB] gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-[#00D2C6]" />
              <span>Loading practice profile...</span>
            </div>
          ) : activeTab === 'PROFILE' ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    Practitioner Full Name
                  </label>
                  <div className="relative">
                    <User className="h-4 w-4 text-[#6A7689] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. J. van der Merwe"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0E1218] border border-[#232B38] focus:border-[#00D2C6] focus:outline-none text-xs text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    Account Email (Read-Only)
                  </label>
                  <input
                    type="email"
                    value={userEmail}
                    disabled
                    className="w-full h-10 px-3 rounded-xl bg-[#090B0E] border border-[#1E2530] text-xs text-[#6A7689] cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    Practice / Trading Name
                  </label>
                  <div className="relative">
                    <Building2 className="h-4 w-4 text-[#6A7689] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={practiceName}
                      onChange={(e) => setPracticeName(e.target.value)}
                      placeholder="e.g. Gauteng Perfusion Services"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0E1218] border border-[#232B38] focus:border-[#00D2C6] focus:outline-none text-xs text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    BHF Practice Number (075)
                  </label>
                  <input
                    type="text"
                    value={practiceNumber}
                    onChange={(e) => setPracticeNumber(e.target.value)}
                    placeholder="e.g. 0751234"
                    className="w-full h-10 px-3 rounded-xl bg-[#0E1218] border border-[#232B38] focus:border-[#00D2C6] focus:outline-none font-mono text-xs text-white"
                  />
                </div>

                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    Practitioner Cellphone
                  </label>
                  <div className="relative">
                    <Phone className="h-4 w-4 text-[#6A7689] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={cellphone}
                      onChange={(e) => setCellphone(e.target.value)}
                      placeholder="e.g. 082 555 0199"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#0E1218] border border-[#232B38] focus:border-[#00D2C6] focus:outline-none text-xs text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] mb-1">
                    Default Hospital / Facility
                  </label>
                  <input
                    type="text"
                    value={defaultFacility}
                    onChange={(e) => setDefaultFacility(e.target.value)}
                    placeholder="e.g. Netcare Sunninghill Hospital"
                    className="w-full h-10 px-3 rounded-xl bg-[#0E1218] border border-[#232B38] focus:border-[#00D2C6] focus:outline-none text-xs text-white"
                  />
                </div>
              </div>

              {onActivateLicenseKey && (
                <div className="rounded-xl border border-[#232B38] bg-[#0E1218] p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#00D2C6]">
                      <KeyRound className="h-3.5 w-3.5" />
                      Medical Bureau / Practice Licence Key
                    </span>
                    {activeLicenseLabel && (
                      <span className="rounded bg-[#00D2C6]/15 border border-[#00D2C6]/35 px-2 py-0.5 font-mono text-[10px] font-bold text-[#00D2C6]">
                        {activeLicenseLabel}
                      </span>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={licenseKeyInput}
                      onChange={(e) =>
                        setLicenseKeyInput(e.target.value.toUpperCase())
                      }
                      placeholder="MB-CTB-XXXX-XXXX"
                      className="flex-1 h-9 rounded-lg border border-[#232B38] bg-[#14181F] px-3 font-mono text-xs uppercase text-white placeholder-[#4E5B6E] focus:border-[#00D2C6] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={linkingKey || !licenseKeyInput.trim()}
                      onClick={handleLinkKey}
                      className="rounded-lg bg-[#00D2C6]/15 hover:bg-[#00D2C6] border border-[#00D2C6]/40 px-3.5 text-xs font-extrabold text-[#00D2C6] hover:text-[#08080B] transition disabled:opacity-50"
                    >
                      {linkingKey ? 'Linking...' : 'Link Key'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* Quick Presets */}
              <div className="space-y-2">
                <span className="font-mono text-[10px] uppercase tracking-wider text-[#8B98AB] block">
                  Quick Specialty Presets
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {FIELD_VISIBILITY_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.prefs)}
                      className="rounded-xl border border-[#232B38] bg-[#0E1218] p-3 text-left hover:border-[#00D2C6] transition space-y-1"
                    >
                      <p className="text-xs font-bold text-white">
                        {preset.label}
                      </p>
                      <p className="text-[11px] text-[#8B98AB] leading-snug">
                        {preset.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#232B38] bg-[#0E1218] px-3.5 py-2.5 text-[11px] text-[#8B98AB]">
                <strong className="text-white">Always Required:</strong> Patient
                First Name, Patient Surname, Service Date, Theatre Start/End Time,
                Primary ICD-10, and Discipline 075 Tariff Codes always remain active
                for valid medical scheme claims.
              </div>

              {/* Field Toggles Grouped by Section */}
              {sections.map((sec) => {
                const items = CAPTURE_FIELD_DEFINITIONS.filter(
                  (d) => d.section === sec.id
                );
                return (
                  <div key={sec.id} className="space-y-2">
                    <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-[#00D2C6]">
                      {sec.title}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {items.map((field) => {
                        const enabled = fieldPrefs[field.key];
                        return (
                          <button
                            key={field.key}
                            type="button"
                            onClick={() => toggleField(field.key)}
                            className={`flex items-start justify-between gap-2.5 rounded-xl border p-3 text-left transition ${
                              enabled
                                ? 'border-[#00D2C6]/45 bg-[#0E151B]'
                                : 'border-[#232B38] bg-[#0B0E13] opacity-65 hover:opacity-100'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white">
                                {field.label}
                              </p>
                              <p className="text-[11px] text-[#8B98AB] leading-snug mt-0.5">
                                {field.description}
                              </p>
                            </div>
                            <span
                              className={`mt-0.5 inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[10px] font-bold shrink-0 ${
                                enabled
                                  ? 'bg-[#00D2C6]/20 text-[#00D2C6]'
                                  : 'bg-[#1B212B] text-[#8B98AB]'
                              }`}
                            >
                              {enabled ? (
                                <>
                                  <Eye className="h-3 w-3" /> Show
                                </>
                              ) : (
                                <>
                                  <EyeOff className="h-3 w-3" /> Hide
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {feedback && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              }`}
            >
              {feedback.type === 'ok' && (
                <CheckCircle2 className="h-4 w-4 text-emerald-300 shrink-0" />
              )}
              <span>{feedback.msg}</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 border-t border-[#232B38] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#2C3545] bg-[#1B212B] px-4 py-2 text-xs font-semibold text-[#C5D0DF] hover:text-white transition"
            >
              Close
            </button>

            <button
              type="submit"
              disabled={saving || loading}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#00D2C6] hover:bg-[#00E5D8] px-4 py-2 text-xs font-extrabold text-[#08080B] transition disabled:opacity-50"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <Save className="h-3.5 w-3.5" />
                  <span>Save Settings</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}