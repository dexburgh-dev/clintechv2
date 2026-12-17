'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Download,
  FileCheck2,
  FileImage,
  Filter,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  RotateCw,
  Search,
  Settings2,
  ShieldCheck,
  Stethoscope,
  Unlock,
  UserCog,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import CaseThread, { MessageKind } from '@/components/CaseThread';
import { PracticeSettingsModal } from '@/components/PracticeSettingsModal';
import { ClientProfileModal } from '@/components/ClientProfileModal';

type CaseStatus = 'DRAFT' | 'SUBMITTED' | 'IN_REVIEW' | 'QUERIED' | 'BILLED' | string;

interface SelectedTariffItem {
  procedure_code?: string;
  code?: string;
  description?: string;
  units?: number;
  quantity?: number;
  modifiers?: string[];
  is_pmb?: boolean;
}

interface BureauCaseRow {
  id: string;
  case_ref: string | null;
  status: CaseStatus;
  service_date: string | null;
  patient_name: string | null;
  patient_dob: string | null;
  patient_id_number?: string | null;
  medical_aid_name?: string | null;
  medical_aid_option?: string | null;
  medical_aid_number?: string | null;
  dependent_code?: string | null;
  authorization_number?: string | null;
  hospital_name?: string | null;
  theatre_start?: string | null;
  theatre_end?: string | null;
  theatre_minutes?: number | null;
  icd10_codes?: string[] | null;
  selected_tariffs?: SelectedTariffItem[] | null;
  clinical_notes?: string | null;
  office_query_note?: string | null;
  billing_account_number?: string | null;
  sticker_url?: string | null;
  sticker_path?: string | null;
  sticker_bucket?: string | null;
  practitioner_id?: string | null;
  bureau_license_id?: string | null;
  practitioner_title?: string | null;
  practitioner_name?: string | null;
  practitioner_practice_name?: string | null;
  practitioner_practice_no?: string | null;
  practitioner_hpcsa_no?: string | null;
  practitioner_cellphone?: string | null;
  practitioner_email?: string | null;
  practitioner_facility?: string | null;
  practitioner_snapshot?: Record<string, unknown> | null;
  created_at: string;
  updated_at?: string | null;
  billed_at?: string | null;
}

interface OfficeProfile {
  id: string;
  full_name: string | null;
  practice_name: string | null;
  role: string | null;
  setup_account_type: string | null;
  practice_setup_completed_at: string | null;
  bureau_license_id: string | null;
}

interface MonthEndReportRow {
  id: string;
  bureau_license_id: string;
  practitioner_id: string;
  period_start: string;
  period_end: string;
  status: 'DRAFT' | 'SUBMITTED' | 'ACKNOWLEDGED' | string;
  total_cases: number | null;
  billed_cases: number | null;
  queried_cases: number | null;
  submitted_cases?: number | null;
  practitioner_name?: string | null;
  practitioner_practice_name?: string | null;
  practitioner_hpcsa_no?: string | null;
  summary?: Record<string, unknown> | null;
  submitted_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by?: string | null;
  office_note?: string | null;
  created_at: string;
}

function getLoadedRoleMeta(profile: OfficeProfile | null): {
  label: string;
  badgeClass: string;
  isOffice: boolean;
} {
  const role = (profile?.role || 'client').toLowerCase();
  const setupType = (profile?.setup_account_type || '').toLowerCase();

  if (role === 'admin') {
    return {
      label: 'Loaded as: Administrator',
      badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
      isOffice: true,
    };
  }

  if (role === 'staff') {
    return {
      label: 'Loaded as: Office Admin (Bureau Clerk)',
      badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/35',
      isOffice: true,
    };
  }

  if (role === 'office' || setupType === 'office_admin') {
    return {
      label: 'Loaded as: Office Admin',
      badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/35',
      isOffice: true,
    };
  }

  return {
    label: 'Loaded as: Medical Practitioner',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    isOffice: false,
  };
}

function getSnapshotField(row: BureauCaseRow, key: string): string {
  const direct = (row as unknown as Record<string, unknown>)[key];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const snap = row.practitioner_snapshot;
  if (snap && typeof snap[key] === 'string' && (snap[key] as string).trim()) {
    return (snap[key] as string).trim();
  }
  return '';
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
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

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-ZA', {
      timeZone: 'Africa/Johannesburg',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function statusBadge(status: CaseStatus): string {
  switch (status) {
    case 'SUBMITTED':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'IN_REVIEW':
      return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
    case 'QUERIED':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    case 'BILLED':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    default:
      return 'bg-slate-500/15 text-slate-300 border-slate-500/30';
  }
}

export default function OfficeQueuePage() {
  const supabase = useMemo(() => createClient(), []);

  // Auth & bureau link state
  const [booting, setBooting] = useState<boolean>(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [profile, setProfile] = useState<OfficeProfile | null>(null);

  // Modals
  const [showKeyModal, setShowKeyModal] = useState<boolean>(false);
  const [showPracticeSettings, setShowPracticeSettings] = useState<boolean>(false);
  const [showProfileModal, setShowProfileModal] = useState<boolean>(false);
  const [officeKeyInput, setOfficeKeyInput] = useState<string>('');
  const [activatingKey, setActivatingKey] = useState<boolean>(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  // Desk tabs & filters
  const [activeTab, setActiveTab] = useState<'CASES' | 'REPORTS'>('CASES');
  const [statusFilter, setStatusFilter] = useState<string>('ACTIVE');
  const [practitionerFilter, setPractitionerFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Cases & unread thread counts
  const [cases, setCases] = useState<BureauCaseRow[]>([]);
  const [loadingCases, setLoadingCases] = useState<boolean>(false);
  const [unreadMap, setUnreadMap] = useState<Record<string, number>>({});
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);

  // Active case processing inputs
  const [accountNumberInput, setAccountNumberInput] = useState<string>('');
  const [savingCaseAction, setSavingCaseAction] = useState<boolean>(false);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Sticker preview state
  const [stickerSignedUrl, setStickerSignedUrl] = useState<string | null>(null);
  const [loadingSticker, setLoadingSticker] = useState<boolean>(false);
  const [stickerZoom, setStickerZoom] = useState<number>(1);
  const [stickerRotation, setStickerRotation] = useState<number>(0);

  // Month-end reports state
  const [reports, setReports] = useState<MonthEndReportRow[]>([]);
  const [loadingReports, setLoadingReports] = useState<boolean>(false);
  const [ackNotes, setAckNotes] = useState<Record<string, string>>({});
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);

  const hasOfficeAccess = Boolean(
    profile &&
      (profile.role === 'office' ||
        profile.role === 'staff' ||
        profile.role === 'admin') &&
      profile.bureau_license_id
  );

  const roleMeta = useMemo(() => getLoadedRoleMeta(profile), [profile]);

  const copyText = async (label: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(label);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const loadSessionAndProfile = useCallback(
    async (silent = false) => {
      if (!silent) setBooting(true);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
          setUserId(null);
          setProfile(null);
          return;
        }

        setUserId(user.id);
        setUserEmail(user.email || null);

        const { data: prof } = await supabase
          .from('profiles')
          .select(
            'id, full_name, practice_name, role, setup_account_type, practice_setup_completed_at, bureau_license_id'
          )
          .eq('id', user.id)
          .maybeSingle();

        setProfile((prof as OfficeProfile | null) || null);
      } finally {
        if (!silent) setBooting(false);
      }
    },
    [supabase]
  );

  useEffect(() => {
    void loadSessionAndProfile(false);
  }, [loadSessionAndProfile]);

  const loadUnreadCounts = useCallback(async () => {
    const { data, error } = await supabase.rpc('unread_case_threads');
    if (error || !Array.isArray(data)) return;

    const next: Record<string, number> = {};
    for (const item of data as Array<{ case_id?: string; unread_count?: number }>) {
      if (item.case_id && typeof item.unread_count === 'number' && item.unread_count > 0) {
        next[item.case_id] = item.unread_count;
      }
    }
    setUnreadMap(next);
  }, [supabase]);

  const loadQueue = useCallback(async () => {
    if (!hasOfficeAccess) return;
    setLoadingCases(true);

    // Primary read from public.bureau_case_queue view
    const { data, error } = await supabase
      .from('bureau_case_queue')
      .select('*')
      .order('created_at', { ascending: false });

    if (!error && data) {
      setCases(data as BureauCaseRow[]);
    } else {
      // Fallback to cases table if view permissions are still propagating
      const { data: fallbackData } = await supabase
        .from('cases')
        .select('*')
        .order('created_at', { ascending: false });
      setCases((fallbackData as BureauCaseRow[]) || []);
    }

    await loadUnreadCounts();
    setLoadingCases(false);
  }, [hasOfficeAccess, loadUnreadCounts, supabase]);

  const loadMonthEndReports = useCallback(async () => {
    if (!hasOfficeAccess) return;
    setLoadingReports(true);

    const { data, error } = await supabase
      .from('month_end_reports')
      .select('*')
      .order('period_start', { ascending: false });

    if (!error && data) {
      setReports(data as MonthEndReportRow[]);
    }
    setLoadingReports(false);
  }, [hasOfficeAccess, supabase]);

  useEffect(() => {
    if (hasOfficeAccess) {
      void loadQueue();
      void loadMonthEndReports();
    }
  }, [hasOfficeAccess, loadMonthEndReports, loadQueue]);

  // Realtime sync for queue cases, messages, and month-end reports
  useEffect(() => {
    if (!hasOfficeAccess) return;

    const channel = supabase
      .channel('bureau-desk-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'cases' },
        () => {
          void loadQueue();
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'case_messages' },
        () => {
          void loadUnreadCounts();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'month_end_reports' },
        () => {
          void loadMonthEndReports();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [hasOfficeAccess, loadMonthEndReports, loadQueue, loadUnreadCounts, supabase]);

  const selectedCase = useMemo(
    () => cases.find((c) => c.id === selectedCaseId) || null,
    [cases, selectedCaseId]
  );

  // Resolve sticker image across stickers, hospital-stickers, and case-documents buckets
  useEffect(() => {
    let active = true;
    setStickerSignedUrl(null);
    setStickerZoom(1);
    setStickerRotation(0);

    if (!selectedCase) return;
    setAccountNumberInput(selectedCase.billing_account_number || '');
    setDrawerNotice(null);

    const rawPath = selectedCase.sticker_path || selectedCase.sticker_url;
    if (!rawPath) return;

    if (rawPath.startsWith('http://') || rawPath.startsWith('https://')) {
      setStickerSignedUrl(rawPath);
      return;
    }

    const resolveSticker = async () => {
      setLoadingSticker(true);

      let explicitBucket = selectedCase.sticker_bucket || null;
      let objectPath = rawPath.replace(/^\/+/, '');

      const knownBuckets = ['stickers', 'hospital-stickers', 'case-documents'];
      for (const b of knownBuckets) {
        if (objectPath.startsWith(`${b}/`)) {
          explicitBucket = b;
          objectPath = objectPath.slice(b.length + 1);
          break;
        }
      }

      const bucketsToTry = explicitBucket
        ? [explicitBucket, ...knownBuckets.filter((b) => b !== explicitBucket)]
        : knownBuckets;

      for (const bucket of bucketsToTry) {
        const { data, error } = await supabase.storage
          .from(bucket)
          .createSignedUrl(objectPath, 3600);
        if (!error && data?.signedUrl) {
          if (active) {
            setStickerSignedUrl(data.signedUrl);
            setLoadingSticker(false);
          }
          return;
        }
      }

      if (active) setLoadingSticker(false);
    };

    void resolveSticker();
    return () => {
      active = false;
    };
  }, [selectedCase, supabase]);

  const handleActivateOfficeKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = officeKeyInput.trim().toUpperCase();
    if (!cleaned) return;

    if (cleaned.startsWith('MB-CTB-')) {
      setKeyError(
        'That is a Practitioner Capture Key (MB-CTB-...). Bureau clerks must enter the Office Queue Key (MB-OFC-...) issued to your bureau.'
      );
      return;
    }

    setActivatingKey(true);
    setKeyError(null);

    // Call Migration 015 upgrade_to_office_with_bureau_key using p_office_key directly
    let rpcRes = await supabase.rpc('upgrade_to_office_with_bureau_key', {
      p_office_key: cleaned,
    });

    if (rpcRes.error?.code === 'PGRST202') {
      rpcRes = await supabase.rpc('upgrade_to_office_with_bureau_key', {
        p_key: cleaned,
      });
    }

    if (rpcRes.error) {
      setKeyError(
        rpcRes.error.message ||
          'Office key not found. Office access requires a valid MB-OFC-... key.'
      );
      setActivatingKey(false);
      return;
    }

    await supabase.auth.refreshSession();
    setOfficeKeyInput('');
    setShowKeyModal(false);
    setActivatingKey(false);
    await loadSessionAndProfile(true);
  };

  const handleUpdateCaseStatus = async (nextStatus: CaseStatus) => {
    if (!selectedCase || savingCaseAction) return;
    setSavingCaseAction(true);
    setDrawerNotice(null);

    const payload: Record<string, unknown> = {
      status: nextStatus,
      billing_account_number: accountNumberInput.trim() || null,
    };

    if (nextStatus === 'BILLED') {
      payload.billed_at = new Date().toISOString();
      if (userId) payload.billed_by = userId;
    }

    const { error } = await supabase
      .from('cases')
      .update(payload)
      .eq('id', selectedCase.id);

    if (error) {
      setDrawerNotice(`Error: ${error.message}`);
      setSavingCaseAction(false);
      return;
    }

    setDrawerNotice(
      nextStatus === 'BILLED'
        ? 'Case marked BILLED and locked for practitioner edits.'
        : `Case status updated to ${nextStatus}.`
    );
    setSavingCaseAction(false);
    await loadQueue();
  };

  const handleSaveAccountNumberOnly = async () => {
    if (!selectedCase || savingCaseAction) return;
    setSavingCaseAction(true);
    setDrawerNotice(null);

    const { error } = await supabase
      .from('cases')
      .update({ billing_account_number: accountNumberInput.trim() || null })
      .eq('id', selectedCase.id);

    if (error) {
      setDrawerNotice(`Error: ${error.message}`);
    } else {
      setDrawerNotice('Billing / Elixir account number saved.');
      await loadQueue();
    }
    setSavingCaseAction(false);
  };

  const handleThreadMessagePosted = async (kind: MessageKind) => {
    if (kind === 'QUERY' || kind === 'CODE_REQUEST') {
      setDrawerNotice('Query posted to thread and case flagged as QUERIED.');
    } else {
      setDrawerNotice('Message posted to practitioner thread.');
    }
    await loadQueue();
  };

  const handleAcknowledgeReport = async (reportId: string) => {
    if (acknowledgingId) return;
    setAcknowledgingId(reportId);
    const note = (ackNotes[reportId] || '').trim() || null;

    let res = await supabase.rpc('acknowledge_month_end_report', {
      p_report_id: reportId,
      p_note: note,
    });

    if (res.error?.code === 'PGRST202') {
      res = await supabase.rpc('acknowledge_month_end_report', {
        p_report_id: reportId,
      });
    }

    if (!res.error) {
      await loadMonthEndReports();
    }
    setAcknowledgingId(null);
  };

  const practitionerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of cases) {
      const name = getSnapshotField(c, 'practitioner_name');
      const pracNo = getSnapshotField(c, 'practitioner_practice_no');
      if (name) {
        map.set(name, pracNo ? `${name} (${pracNo})` : name);
      }
    }
    return Array.from(map.entries());
  }, [cases]);

  const filteredCases = useMemo(() => {
    return cases.filter((c) => {
      if (statusFilter === 'ACTIVE') {
        if (c.status === 'BILLED' || c.status === 'DRAFT') return false;
      } else if (statusFilter === 'UNREAD') {
        if (!unreadMap[c.id]) return false;
      } else if (statusFilter !== 'ALL' && c.status !== statusFilter) {
        return false;
      }

      const pracName = getSnapshotField(c, 'practitioner_name');
      if (practitionerFilter !== 'ALL' && pracName !== practitionerFilter) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const haystack = [
          c.case_ref,
          c.patient_name,
          c.medical_aid_name,
          c.medical_aid_number,
          c.billing_account_number,
          c.hospital_name,
          pracName,
          getSnapshotField(c, 'practitioner_practice_no'),
          getSnapshotField(c, 'practitioner_hpcsa_no'),
          ...(c.icd10_codes || []),
          ...(c.selected_tariffs || []).map((t) => t.procedure_code || t.code || ''),
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [cases, practitionerFilter, searchQuery, statusFilter, unreadMap]);

  const stats = useMemo(() => {
    const submitted = cases.filter(
      (c) => c.status === 'SUBMITTED' || c.status === 'IN_REVIEW'
    ).length;
    const queried = cases.filter((c) => c.status === 'QUERIED').length;
    const billed = cases.filter((c) => c.status === 'BILLED').length;
    const unreadThreads = Object.keys(unreadMap).length;
    const pendingReports = reports.filter((r) => r.status === 'SUBMITTED').length;
    return { submitted, queried, billed, unreadThreads, pendingReports };
  }, [cases, reports, unreadMap]);

  const exportCsv = () => {
    const headers = [
      'Case Ref',
      'Status',
      'Service Date',
      'Practitioner',
      'Practice No',
      'HPCSA No',
      'Patient Name',
      'DOB',
      'Medical Aid',
      'Membership No',
      'Auth No',
      'Hospital',
      'Theatre Minutes',
      'Tariffs',
      'ICD-10',
      'Billing Account No',
    ];

    const rows = filteredCases.map((c) => [
      c.case_ref || '',
      c.status || '',
      c.service_date || '',
      getSnapshotField(c, 'practitioner_name'),
      getSnapshotField(c, 'practitioner_practice_no'),
      getSnapshotField(c, 'practitioner_hpcsa_no'),
      c.patient_name || '',
      c.patient_dob || '',
      c.medical_aid_name || '',
      c.medical_aid_number || '',
      c.authorization_number || '',
      c.hospital_name || '',
      c.theatre_minutes ?? '',
      (c.selected_tariffs || [])
        .map((t) => `${t.procedure_code || t.code || ''}x${t.units || t.quantity || 1}`)
        .join('; '),
      (c.icd10_codes || []).join('; '),
      c.billing_account_number || '',
    ]);

    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clintechbills-bureau-queue-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const buildElixirClipboardBlock = (c: BureauCaseRow) => {
    const tariffs = (c.selected_tariffs || [])
      .map(
        (t) =>
          `${t.procedure_code || t.code || 'N/A'} (${t.units || t.quantity || 1}u${
            t.modifiers?.length ? ` · Mod ${t.modifiers.join(',')}` : ''
          })`
      )
      .join(', ');

    return [
      `CASE REF: ${c.case_ref || c.id}`,
      `PRACTITIONER: ${getSnapshotField(c, 'practitioner_title')} ${getSnapshotField(
        c,
        'practitioner_name'
      )} | Pr: ${getSnapshotField(c, 'practitioner_practice_no')} | HPCSA: ${getSnapshotField(
        c,
        'practitioner_hpcsa_no'
      )}`,
      `PATIENT: ${c.patient_name || '—'} (DOB: ${c.patient_dob || '—'})`,
      `SCHEME: ${c.medical_aid_name || '—'} (${c.medical_aid_option || 'Standard'}) | Mem: ${
        c.medical_aid_number || '—'
      } | Dep: ${c.dependent_code || '00'} | Auth: ${c.authorization_number || '—'}`,
      `DOS: ${c.service_date || '—'} | FACILITY: ${c.hospital_name || '—'} | THEATRE: ${
        c.theatre_start || '—'
      } - ${c.theatre_end || '—'} (${c.theatre_minutes ?? 0} min)`,
      `ICD-10: ${(c.icd10_codes || []).join(', ') || '—'}`,
      `TARIFFS (075): ${tariffs || '—'}`,
      c.clinical_notes ? `NOTES: ${c.clinical_notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#08080B] flex items-center justify-center">
        <div className="flex items-center gap-3 text-[#00D2C6] font-mono text-sm">
          <Loader2 className="w-5 h-5 animate-spin" />
          <span>LOADING MEDICAL BUREAU DESK...</span>
        </div>
      </div>
    );
  }

  // Unauthenticated or non-bureau / unlinked user gate (requires MB-OFC-... key)
  if (!userId || !hasOfficeAccess) {
    return (
      <div className="min-h-screen bg-[#08080B] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-gradient-to-b from-[#121722] to-[#0B0E14] p-6 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#00D2C6]/15 border border-[#00D2C6]/35 flex items-center justify-center">
              <Lock className="w-5 h-5 text-[#00D2C6]" />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight text-white">
                Bureau Billing Desk
              </h1>
              <p className="text-xs text-slate-400">
                ClinTechBills · MediBurgh Discipline 075 Queue
              </p>
            </div>
          </div>

          {!userId ? (
            <div className="space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Sign in with your bureau clerk account first, then link your{' '}
                <span className="font-mono text-[#00D2C6]">MB-OFC-XXXX-XXXX</span> office key to
                unlock incoming practitioner cases.
              </p>
              <Link
                href="/"
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-sm py-2.5 hover:bg-[#1de6da] transition"
              >
                <Unlock className="w-4 h-4" />
                <span>Sign In to Continue</span>
              </Link>
            </div>
          ) : (
            <form onSubmit={handleActivateOfficeKey} className="space-y-4">
              <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 text-xs text-slate-300 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-slate-400">Signed in as:</p>
                    <p className="font-mono text-[#00D2C6]">{userEmail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-[#00D2C6]/45 hover:text-white transition"
                  >
                    <UserCog className="w-3.5 h-3.5 text-[#00D2C6]" />
                    <span>My Details</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-2">
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border ${roleMeta.badgeClass}`}
                  >
                    {roleMeta.isOffice ? (
                      <Building2 className="w-3 h-3" />
                    ) : (
                      <Stethoscope className="w-3 h-3" />
                    )}
                    {roleMeta.label}
                  </span>
                  {profile?.practice_name && (
                    <span className="text-[11px] text-slate-400 truncate max-w-[160px]">
                      {profile.practice_name}
                    </span>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Bureau Office Key (<span className="font-mono text-[#00D2C6]">MB-OFC-...</span>)
                </label>
                <input
                  type="text"
                  value={officeKeyInput}
                  onChange={(e) => setOfficeKeyInput(e.target.value.toUpperCase())}
                  placeholder="MB-OFC-XXXX-XXXX"
                  className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                />
                <p className="text-[11px] text-slate-500">
                  Enter the <span className="font-mono text-slate-300">MB-OFC-...</span> office
                  key from your bureau welcome email. Practitioner{' '}
                  <span className="font-mono text-slate-400">MB-CTB-...</span> keys are for{' '}
                  <span className="font-mono">/capture</span> only.
                </p>
              </div>

              {keyError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{keyError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!officeKeyInput.trim() || activatingKey}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-sm py-2.5 hover:bg-[#1de6da] disabled:opacity-40 transition"
              >
                {activatingKey ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <KeyRound className="w-4 h-4" />
                )}
                <span>Unlock Bureau Queue</span>
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10 text-xs">
                <div className="flex items-center gap-3">
                  {!roleMeta.isOffice && (
                    <Link
                      href="/capture"
                      className="text-sky-300 hover:underline font-medium"
                    >
                      Go to /capture
                    </Link>
                  )}
                  {profile?.role === 'admin' && (
                    <Link
                      href="/admin"
                      className="text-emerald-300 hover:underline font-medium"
                    >
                      Open /admin
                    </Link>
                  )}
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    await supabase.auth.signOut();
                    window.location.href = '/';
                  }}
                  className="inline-flex items-center gap-1.5 text-slate-400 hover:text-rose-300 transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </form>
          )}
        </div>

        {userId && (
          <ClientProfileModal
            supabase={supabase}
            userId={userId}
            open={showProfileModal}
            onClose={() => setShowProfileModal(false)}
            onSaved={() => {
              void loadSessionAndProfile(true);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090D] text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0E15]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#00D2C6]/25 to-slate-800 border border-[#00D2C6]/40 flex items-center justify-center">
              <Layers className="w-4 h-4 text-[#00D2C6]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">
                  ClinTechBills · Bureau Queue
                </h1>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                  DISCIPLINE 075
                </span>
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border ${roleMeta.badgeClass}`}
                >
                  {roleMeta.isOffice ? (
                    <Building2 className="w-3 h-3" />
                  ) : (
                    <Stethoscope className="w-3 h-3" />
                  )}
                  {roleMeta.label}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {profile?.full_name || userEmail}
                {profile?.practice_name ? ` · ${profile.practice_name}` : ''} · Live Bureau
                Reconciliation Desk
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowProfileModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D2C6]/10 border border-[#00D2C6]/35 text-xs font-medium text-[#00D2C6] hover:bg-[#00D2C6]/20 transition"
            >
              <UserCog className="w-3.5 h-3.5" />
              <span>My Details</span>
            </button>

            <button
              type="button"
              onClick={() => setShowPracticeSettings(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Capture Fields</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setKeyError(null);
                setShowKeyModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Switch Bureau Key</span>
            </button>

            <button
              type="button"
              onClick={() => {
                void loadQueue();
                void loadMonthEndReports();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:text-white transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loadingCases ? 'animate-spin text-[#00D2C6]' : ''}`}
              />
              <span>Sync</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut();
                window.location.href = '/';
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-slate-400 hover:text-rose-300 transition"
              title="Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-xl border border-white/10 bg-[#0D1119] p-3.5">
            <p className="text-[11px] font-mono text-slate-400">READY TO BILL</p>
            <p className="text-2xl font-bold text-sky-300 mt-1">{stats.submitted}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0D1119] p-3.5">
            <p className="text-[11px] font-mono text-slate-400">OPEN QUERIES</p>
            <p className="text-2xl font-bold text-rose-300 mt-1">{stats.queried}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0D1119] p-3.5">
            <p className="text-[11px] font-mono text-slate-400">UNREAD THREADS</p>
            <p className="text-2xl font-bold text-[#00D2C6] mt-1">{stats.unreadThreads}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0D1119] p-3.5">
            <p className="text-[11px] font-mono text-slate-400">BILLED TOTAL</p>
            <p className="text-2xl font-bold text-emerald-300 mt-1">{stats.billed}</p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0D1119] p-3.5 col-span-2 sm:col-span-1">
            <p className="text-[11px] font-mono text-slate-400">MONTH-END REPORTS</p>
            <p className="text-2xl font-bold text-amber-300 mt-1">{stats.pendingReports}</p>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('CASES')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition ${
                activeTab === 'CASES'
                  ? 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/45'
                  : 'bg-[#0D1119] text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              <Stethoscope className="w-4 h-4" />
              <span>Case Queue ({cases.length})</span>
              {stats.unreadThreads > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-[#00D2C6] text-[#051014]">
                  {stats.unreadThreads}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('REPORTS')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border transition ${
                activeTab === 'REPORTS'
                  ? 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/45'
                  : 'bg-[#0D1119] text-slate-400 border-white/10 hover:text-white'
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
              <span>Month-End Reports ({reports.length})</span>
              {stats.pendingReports > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono rounded-full bg-amber-400 text-[#051014]">
                  {stats.pendingReports}
                </span>
              )}
            </button>
          </div>

          {activeTab === 'CASES' && (
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/40 transition"
            >
              <Download className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Export Filtered CSV</span>
            </button>
          )}
        </div>

        {activeTab === 'CASES' ? (
          <>
            {/* Filters */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-5 relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search patient, ref, practitioner, HPCSA, scheme, tariff..."
                  className="w-full rounded-xl bg-[#0D1119] border border-white/10 pl-10 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
                />
              </div>

              <div className="md:col-span-4 flex items-center gap-1.5 overflow-x-auto">
                {[
                  { id: 'ACTIVE', label: 'Active' },
                  { id: 'SUBMITTED', label: 'Submitted' },
                  { id: 'QUERIED', label: 'Queried' },
                  { id: 'UNREAD', label: `Unread (${stats.unreadThreads})` },
                  { id: 'BILLED', label: 'Billed' },
                  { id: 'ALL', label: 'All' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border whitespace-nowrap transition ${
                      statusFilter === tab.id
                        ? 'bg-[#00D2C6]/20 text-[#00D2C6] border-[#00D2C6]/45'
                        : 'bg-[#0D1119] text-slate-400 border-white/10 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="md:col-span-3 relative">
                <Filter className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <select
                  value={practitionerFilter}
                  onChange={(e) => setPractitionerFilter(e.target.value)}
                  className="w-full rounded-xl bg-[#0D1119] border border-white/10 pl-9 pr-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#00D2C6]"
                >
                  <option value="ALL">All Practitioners</option>
                  {practitionerOptions.map(([val, label]) => (
                    <option key={val} value={val}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Case List */}
            {loadingCases ? (
              <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#00D2C6]" />
                <span>LOADING BUREAU CASE QUEUE...</span>
              </div>
            ) : filteredCases.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 text-center px-4">
                <p className="text-sm font-medium text-slate-300">No cases match current filters</p>
                <p className="text-xs text-slate-500 mt-1">
                  Adjust status or practitioner filters, or wait for incoming submissions.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3">
                {filteredCases.map((c) => {
                  const pracTitle = getSnapshotField(c, 'practitioner_title');
                  const pracName = getSnapshotField(c, 'practitioner_name') || 'Unknown Practitioner';
                  const pracPractice = getSnapshotField(c, 'practitioner_practice_name');
                  const pracNo = getSnapshotField(c, 'practitioner_practice_no');
                  const hpcsaNo = getSnapshotField(c, 'practitioner_hpcsa_no');
                  const unread = unreadMap[c.id] || 0;

                  return (
                    <div
                      key={c.id}
                      onClick={() => setSelectedCaseId(c.id)}
                      className="cursor-pointer rounded-xl border border-white/10 bg-gradient-to-r from-[#0E131D] to-[#0B0E15] hover:border-[#00D2C6]/45 p-4 transition group"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-[#00D2C6]">
                              {c.case_ref || c.id.slice(0, 8).toUpperCase()}
                            </span>
                            <span
                              className={`text-[10px] font-mono px-2 py-0.5 rounded border ${statusBadge(
                                c.status
                              )}`}
                            >
                              {c.status}
                            </span>
                            {unread > 0 && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#00D2C6] text-[#051014] font-bold">
                                <MessageSquare className="w-2.5 h-2.5" />
                                {unread} NEW
                              </span>
                            )}
                            {c.billing_account_number && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                                ACC: {c.billing_account_number}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold text-white">
                            <span>{c.patient_name || 'Unnamed Patient'}</span>
                            <span className="text-xs font-normal text-slate-400">
                              {c.medical_aid_name || 'Private / Scheme Pending'}
                              {c.medical_aid_number ? ` · ${c.medical_aid_number}` : ''}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                            <span className="text-slate-200 font-medium">
                              {[pracTitle, pracName].filter(Boolean).join(' ')}
                            </span>
                            {pracPractice && <span>· {pracPractice}</span>}
                            {pracNo && (
                              <span className="font-mono text-[11px] text-slate-300">
                                Pr: {pracNo}
                              </span>
                            )}
                            {hpcsaNo && (
                              <span className="font-mono text-[11px] text-slate-400">
                                HPCSA: {hpcsaNo}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col items-end gap-1.5 text-right">
                          <span className="inline-flex items-center gap-1 text-xs font-mono text-slate-300">
                            <Calendar className="w-3.5 h-3.5 text-[#00D2C6]" />
                            DOS: {c.service_date || formatDate(c.created_at)}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {c.hospital_name || getSnapshotField(c, 'practitioner_facility') || 'Facility N/A'}
                            {c.theatre_minutes ? ` · ${c.theatre_minutes} min` : ''}
                          </span>
                          <div className="flex flex-wrap justify-end gap-1 mt-1">
                            {(c.selected_tariffs || []).slice(0, 4).map((t, idx) => (
                              <span
                                key={idx}
                                className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/10"
                              >
                                {t.procedure_code || t.code}
                              </span>
                            ))}
                            {(c.selected_tariffs || []).length > 4 && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-400">
                                +{(c.selected_tariffs || []).length - 4}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          /* Month-End Reports Review & Acknowledgement Tab */
          <div className="space-y-4">
            {loadingReports ? (
              <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-[#00D2C6]" />
                <span>LOADING MONTH-END REPORTS...</span>
              </div>
            ) : reports.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#0D1119] py-16 text-center px-4">
                <p className="text-sm font-medium text-slate-300">No month-end reports submitted yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  When practitioners close a billing period in /capture, their sign-off reports appear here.
                </p>
              </div>
            ) : (
              reports.map((rep) => {
                const isAck = rep.status === 'ACKNOWLEDGED';
                return (
                  <div
                    key={rep.id}
                    className="rounded-2xl border border-white/10 bg-[#0D1119] p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-bold text-white">
                            {rep.practitioner_name || 'Practitioner Period Report'}
                          </h3>
                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                              isAck
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {rep.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                          Period: <span className="font-mono text-slate-200">{rep.period_start}</span>{' '}
                          to <span className="font-mono text-slate-200">{rep.period_end}</span>
                          {rep.practitioner_hpcsa_no ? ` · HPCSA: ${rep.practitioner_hpcsa_no}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center gap-4 text-xs font-mono">
                        <div>
                          <span className="text-slate-500 block text-[10px]">TOTAL</span>
                          <span className="text-white font-bold">{rep.total_cases ?? 0}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">BILLED</span>
                          <span className="text-emerald-300 font-bold">{rep.billed_cases ?? 0}</span>
                        </div>
                        <div>
                          <span className="text-slate-500 block text-[10px]">QUERIED</span>
                          <span className="text-rose-300 font-bold">{rep.queried_cases ?? 0}</span>
                        </div>
                      </div>
                    </div>

                    {isAck ? (
                      <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          Acknowledged {formatDateTime(rep.acknowledged_at)}
                        </span>
                        {rep.office_note && (
                          <span className="text-emerald-300/90">Note: {rep.office_note}</span>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={ackNotes[rep.id] || ''}
                          onChange={(e) =>
                            setAckNotes((prev) => ({ ...prev, [rep.id]: e.target.value }))
                          }
                          placeholder="Optional bureau reconciliation note..."
                          className="flex-1 rounded-xl bg-[#080A0F] border border-white/10 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
                        />
                        <button
                          type="button"
                          disabled={acknowledgingId === rep.id}
                          onClick={() => void handleAcknowledgeReport(rep.id)}
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-xs hover:bg-[#1ee8dc] disabled:opacity-40 transition"
                        >
                          {acknowledgingId === rep.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3.5 h-3.5" />
                          )}
                          <span>Acknowledge Month-End</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </main>

      {/* Active Case Inspection & Billing Drawer */}
      {selectedCase && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end">
          <div className="w-full max-w-3xl bg-[#0A0D13] border-l border-white/10 h-full overflow-y-auto p-5 sm:p-6 space-y-6">
            {/* Drawer Top */}
            <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-bold text-[#00D2C6]">
                    {selectedCase.case_ref || selectedCase.id}
                  </span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded border ${statusBadge(
                      selectedCase.status
                    )}`}
                  >
                    {selectedCase.status}
                  </span>
                </div>
                <h2 className="text-lg font-bold text-white mt-1">
                  {selectedCase.patient_name || 'Unnamed Patient'}
                </h2>
                <p className="text-xs text-slate-400">
                  Submitted {formatDateTime(selectedCase.created_at)} · DOS:{' '}
                  {selectedCase.service_date || '—'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void copyText('elixir-block', buildElixirClipboardBlock(selectedCase))
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/50 transition"
                >
                  {copiedKey === 'elixir-block' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <ClipboardCheck className="w-3.5 h-3.5 text-[#00D2C6]" />
                  )}
                  <span>{copiedKey === 'elixir-block' ? 'Copied Summary' : 'Copy for Elixir'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedCaseId(null)}
                  className="p-2 rounded-lg bg-white/[0.05] border border-white/10 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {drawerNotice && (
              <div className="rounded-xl bg-[#00D2C6]/10 border border-[#00D2C6]/35 px-4 py-2.5 text-xs text-[#9ff7f1]">
                {drawerNotice}
              </div>
            )}

            {/* Practitioner Identity Card (from practitioner_snapshot) */}
            <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono uppercase tracking-wider text-[#00D2C6] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" /> Submitting Practitioner Snapshot
                </span>
                {getSnapshotField(selectedCase, 'practitioner_practice_no') && (
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        'prac-no',
                        getSnapshotField(selectedCase, 'practitioner_practice_no')
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-300 hover:text-[#00D2C6]"
                  >
                    {copiedKey === 'prac-no' ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    Pr: {getSnapshotField(selectedCase, 'practitioner_practice_no')}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-500">Practitioner: </span>
                  <span className="text-white font-medium">
                    {[
                      getSnapshotField(selectedCase, 'practitioner_title'),
                      getSnapshotField(selectedCase, 'practitioner_name'),
                    ]
                      .filter(Boolean)
                      .join(' ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Practice: </span>
                  <span className="text-slate-200">
                    {getSnapshotField(selectedCase, 'practitioner_practice_name') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">HPCSA Reg: </span>
                  <span className="font-mono text-slate-200">
                    {getSnapshotField(selectedCase, 'practitioner_hpcsa_no') || '—'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {getSnapshotField(selectedCase, 'practitioner_cellphone') && (
                    <a
                      href={`tel:${getSnapshotField(selectedCase, 'practitioner_cellphone')}`}
                      className="inline-flex items-center gap-1 text-[#00D2C6] hover:underline"
                    >
                      <Phone className="w-3 h-3" />
                      {getSnapshotField(selectedCase, 'practitioner_cellphone')}
                    </a>
                  )}
                  {getSnapshotField(selectedCase, 'practitioner_email') && (
                    <a
                      href={`mailto:${getSnapshotField(selectedCase, 'practitioner_email')}`}
                      className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                    >
                      <Mail className="w-3 h-3" />
                      {getSnapshotField(selectedCase, 'practitioner_email')}
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Patient, Scheme & Procedure Details */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-2 text-xs">
                <p className="text-[11px] font-mono uppercase text-slate-400">
                  Patient &amp; Medical Scheme
                </p>
                <p>
                  <span className="text-slate-500">DOB / ID: </span>
                  <span className="text-slate-200 font-mono">
                    {selectedCase.patient_dob || '—'}
                    {selectedCase.patient_id_number ? ` · ${selectedCase.patient_id_number}` : ''}
                  </span>
                </p>
                <p>
                  <span className="text-slate-500">Scheme: </span>
                  <span className="text-white font-medium">
                    {selectedCase.medical_aid_name || '—'}
                  </span>
                  {selectedCase.medical_aid_option ? ` (${selectedCase.medical_aid_option})` : ''}
                </p>
                <p>
                  <span className="text-slate-500">Membership: </span>
                  <span className="font-mono text-slate-200">
                    {selectedCase.medical_aid_number || '—'} · Dep{' '}
                    {selectedCase.dependent_code || '00'}
                  </span>
                </p>
                <p>
                  <span className="text-slate-500">Auth No: </span>
                  <span className="font-mono text-[#00D2C6]">
                    {selectedCase.authorization_number || '—'}
                  </span>
                </p>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-2 text-xs">
                <p className="text-[11px] font-mono uppercase text-slate-400">
                  Theatre &amp; Diagnostic Coding
                </p>
                <p>
                  <span className="text-slate-500">Hospital: </span>
                  <span className="text-slate-200">{selectedCase.hospital_name || '—'}</span>
                </p>
                <p className="inline-flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#00D2C6]" />
                  <span className="font-mono text-slate-200">
                    {selectedCase.theatre_start || '—'} → {selectedCase.theatre_end || '—'} (
                    {selectedCase.theatre_minutes ?? 0} mins)
                  </span>
                </p>
                <div>
                  <span className="text-slate-500 block mb-1">ICD-10 Codes:</span>
                  <div className="flex flex-wrap gap-1.5">
                    {(selectedCase.icd10_codes || []).length > 0 ? (
                      selectedCase.icd10_codes!.map((code) => (
                        <span
                          key={code}
                          className="font-mono text-[11px] px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30"
                        >
                          {code}
                        </span>
                      ))
                    ) : (
                      <span className="text-slate-500">None recorded</span>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Selected Discipline 075 Tariffs */}
            <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-2.5">
              <p className="text-[11px] font-mono uppercase text-slate-400">
                Discipline 075 Tariff Lines
              </p>
              {(selectedCase.selected_tariffs || []).length === 0 ? (
                <p className="text-xs text-slate-500">No tariff codes selected.</p>
              ) : (
                <div className="divide-y divide-white/5">
                  {selectedCase.selected_tariffs!.map((t, idx) => {
                    const code = t.procedure_code || t.code || '—';
                    const qty = t.units || t.quantity || 1;
                    return (
                      <div key={idx} className="py-2 flex items-start justify-between gap-3 text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#00D2C6]">{code}</span>
                            {t.is_pmb && (
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                                PMB
                              </span>
                            )}
                            {t.modifiers && t.modifiers.length > 0 && (
                              <span className="text-[10px] font-mono text-slate-400">
                                Mod: {t.modifiers.join(', ')}
                              </span>
                            )}
                          </div>
                          {t.description && (
                            <p className="text-slate-300 mt-0.5 leading-snug">{t.description}</p>
                          )}
                        </div>
                        <span className="font-mono text-slate-200 shrink-0">× {qty}</span>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedCase.clinical_notes && (
                <div className="pt-2 border-t border-white/10 text-xs">
                  <span className="text-slate-500">Clinical Notes: </span>
                  <span className="text-slate-200">{selectedCase.clinical_notes}</span>
                </div>
              )}
            </div>

            {/* Hospital Admission Sticker Viewer */}
            {(selectedCase.sticker_path || selectedCase.sticker_url) && (
              <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono uppercase text-slate-400 inline-flex items-center gap-1.5">
                    <FileImage className="w-3.5 h-3.5 text-[#00D2C6]" /> Hospital Admission Sticker
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStickerZoom((z) => Math.max(0.75, +(z - 0.25).toFixed(2)))}
                      className="p-1.5 rounded bg-white/5 hover:bg-white/10 text-slate-300"
                      title="Zoom Out"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setStickerZoom((z) => Math.min(2.5, +(z + 0.25).toFixed(2)))}
                      className="p-1.5 rounded bg-white/5 hover:bg-white/10 text-slate-300"
                      title="Zoom In"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setStickerRotation((r) => (r + 90) % 360)}
                      className="p-1.5 rounded bg-white/5 hover:bg-white/10 text-slate-300"
                      title="Rotate 90°"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded-lg bg-[#07090D] border border-white/10 overflow-auto max-h-72 flex items-center justify-center p-3">
                  {loadingSticker ? (
                    <div className="py-10 flex items-center gap-2 text-xs font-mono text-slate-400">
                      <Loader2 className="w-4 h-4 animate-spin text-[#00D2C6]" />
                      <span>DECRYPTING STICKER URL...</span>
                    </div>
                  ) : stickerSignedUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={stickerSignedUrl}
                      alt="Patient hospital admission sticker"
                      style={{
                        transform: `scale(${stickerZoom}) rotate(${stickerRotation}deg)`,
                        transformOrigin: 'center center',
                      }}
                      className="max-h-64 object-contain transition-transform"
                    />
                  ) : (
                    <p className="text-xs text-rose-300 py-6">
                      Sticker file could not be resolved from storage buckets.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Two-Way Bureau <-> Practitioner Case Thread */}
            <CaseThread
              caseId={selectedCase.id}
              role="office"
              currentStatus={selectedCase.status}
              onMessagePosted={(kind) => void handleThreadMessagePosted(kind)}
              onUnreadCleared={() =>
                setUnreadMap((prev) => {
                  const copy = { ...prev };
                  delete copy[selectedCase.id];
                  return copy;
                })
              }
            />

            {/* Bureau Billing & Status Actions */}
            <div className="rounded-xl border border-white/10 bg-[#0F141F] p-4 space-y-3">
              <p className="text-[11px] font-mono uppercase text-slate-400">
                Elixir Live / Practice Software Reconciliation
              </p>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={accountNumberInput}
                  onChange={(e) => setAccountNumberInput(e.target.value)}
                  placeholder="Enter Elixir / Billing Account Number (e.g. ACC-10492)"
                  className="flex-1 rounded-xl bg-[#07090D] border border-white/15 px-3.5 py-2 font-mono text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                />
                <button
                  type="button"
                  disabled={savingCaseAction}
                  onClick={() => void handleSaveAccountNumberOnly()}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-xs font-medium text-slate-200 hover:border-[#00D2C6]/45 transition"
                >
                  Save Account #
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {selectedCase.status !== 'IN_REVIEW' && selectedCase.status !== 'BILLED' && (
                  <button
                    type="button"
                    disabled={savingCaseAction}
                    onClick={() => void handleUpdateCaseStatus('IN_REVIEW')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-500/20 text-indigo-200 border border-indigo-500/35 text-xs font-semibold hover:bg-indigo-500/30 transition"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Mark In Review</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={savingCaseAction}
                  onClick={() => void handleUpdateCaseStatus('BILLED')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 text-[#04130D] text-xs font-bold hover:bg-emerald-400 disabled:opacity-40 transition ml-auto"
                >
                  {savingCaseAction ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>Mark Case BILLED</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Switch / Link Bureau Office Key Modal */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Link Bureau Office Key</h3>
              <button
                type="button"
                onClick={() => setShowKeyModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleActivateOfficeKey} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Bureau Office Key (<span className="font-mono text-[#00D2C6]">MB-OFC-...</span>)
                </label>
                <input
                  type="text"
                  value={officeKeyInput}
                  onChange={(e) => setOfficeKeyInput(e.target.value.toUpperCase())}
                  placeholder="MB-OFC-XXXX-XXXX"
                  className="w-full rounded-xl bg-[#07090D] border border-white/15 px-3.5 py-2.5 font-mono text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                />
                <p className="text-[11px] text-slate-500">
                  Use the <span className="font-mono text-slate-300">MB-OFC-...</span> key issued
                  for your billing office. Do not paste a practitioner{' '}
                  <span className="font-mono">MB-CTB-...</span> licence key here.
                </p>
              </div>

              {keyError && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{keyError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowKeyModal(false)}
                  className="px-4 py-2 rounded-xl border border-white/10 text-xs text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!officeKeyInput.trim() || activatingKey}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-semibold text-xs hover:bg-[#1ee8dc] disabled:opacity-40"
                >
                  {activatingKey && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Activate Office Key</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Capture Field Configuration Modal */}
      <PracticeSettingsModal
        open={showPracticeSettings}
        onClose={() => setShowPracticeSettings(false)}
        userId={userId}
        userEmail={userEmail || ''}
        onSaved={() => {
          void loadSessionAndProfile(true);
        }}
      />

      {/* Practice Details Review / Edit & Role Badge Modal */}
      <ClientProfileModal
        supabase={supabase}
        userId={userId}
        open={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        onSaved={() => {
          void loadSessionAndProfile(true);
        }}
      />
    </div>
  );
}
