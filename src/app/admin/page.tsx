'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Crown,
  Edit3,
  Eye,
  EyeOff,
  Infinity as InfinityIcon,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

interface AdminProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  role: string;
  practice_name: string | null;
  practice_number: string | null;
  hpcsa_number: string | null;
  cellphone: string | null;
  contact_email: string | null;
  default_facility: string | null;
  postal_address: string | null;
  bureau_license_id: string | null;
}

interface AdminUserRow extends AdminProfile {
  created_at?: string;
  license_label?: string | null;
}

interface AdminLicenseRow {
  id: string;
  license_key: string;
  office_key: string | null;
  plan_tier: string;
  status: string;
  practice_name: string | null;
  contact_email: string | null;
  agent_city: string | null;
  notes: string | null;
  is_listed_directory: boolean;
  max_practitioners: number | null;
  monthly_case_limit: number | null;
  expires_at: string | null;
  active_users: number;
  created_at?: string;
}

interface EnvStatus {
  supabaseUrl: boolean;
  serviceRoleKey: boolean;
  geminiOcr: boolean;
  openAiOcr: boolean;
  payfast: boolean;
  resendEmail: boolean;
}

interface PlanDefinition {
  value: string;
  name: string;
  tagline: string;
  group: 'solo' | 'bureau';
  defaultSeats: number;
  defaultCases: string; // '' = unlimited
  defaultDuration: DurationPreset;
  includesBureauDesk: boolean;
  badgeClass: string;
}

type DurationPreset = '14d' | '30d' | '90d' | '1y' | 'lifetime' | 'custom';
type LicenseFilter =
  | 'ALL'
  | 'ACTIVE'
  | 'BUREAU'
  | 'SOLO'
  | 'EXPIRING'
  | 'SUSPENDED'
  | 'DIRECTORY';
type LicenseSort = 'newest' | 'name' | 'expiry' | 'seats';

const PLAN_DEFINITIONS: PlanDefinition[] = [
  {
    value: 'SOLO_STARTER',
    name: 'Starter Free',
    tagline: '1 practitioner · capped monthly cases',
    group: 'solo',
    defaultSeats: 1,
    defaultCases: '15',
    defaultDuration: 'lifetime',
    includesBureauDesk: false,
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
  {
    value: 'PRO_TRIAL',
    name: '14-Day Pro Trial',
    tagline: 'Full capture test run · auto-expires in 14d',
    group: 'solo',
    defaultSeats: 1,
    defaultCases: '',
    defaultDuration: '14d',
    includesBureauDesk: false,
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    value: 'PRO_PAID',
    name: 'Solo Pro',
    tagline: '1 practitioner · unlimited case capture',
    group: 'solo',
    defaultSeats: 1,
    defaultCases: '',
    defaultDuration: '30d',
    includesBureauDesk: false,
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  {
    value: 'BUREAU_STARTER',
    name: 'Bureau Starter',
    tagline: 'Up to 5 seats · includes Billing Desk (/queue)',
    group: 'bureau',
    defaultSeats: 5,
    defaultCases: '',
    defaultDuration: '30d',
    includesBureauDesk: true,
    badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/35',
  },
  {
    value: 'BUREAU_PAID',
    name: 'Bureau Growth',
    tagline: 'Up to 15 seats · includes Billing Desk (/queue)',
    group: 'bureau',
    defaultSeats: 15,
    defaultCases: '',
    defaultDuration: '30d',
    includesBureauDesk: true,
    badgeClass: 'bg-[#00D2C6]/20 text-[#34efe5] border-[#00D2C6]/45',
  },
  {
    value: 'BUREAU_SCALE',
    name: 'Bureau Scale',
    tagline: 'Up to 50 seats · high-volume billing desk',
    group: 'bureau',
    defaultSeats: 50,
    defaultCases: '',
    defaultDuration: '1y',
    includesBureauDesk: true,
    badgeClass: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40',
  },
  {
    value: 'GROUP_PAID',
    name: 'Hospital Group',
    tagline: 'Up to 25 seats · multi-practice group queue',
    group: 'bureau',
    defaultSeats: 25,
    defaultCases: '',
    defaultDuration: '1y',
    includesBureauDesk: true,
    badgeClass: 'bg-indigo-500/20 text-indigo-300 border-indigo-400/40',
  },
  {
    value: 'FREE_COMP',
    name: 'Founding Lifetime',
    tagline: 'Complimentary access · permanent unlimited',
    group: 'bureau',
    defaultSeats: 50,
    defaultCases: '',
    defaultDuration: 'lifetime',
    includesBureauDesk: true,
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
];

const BUREAU_TIER_SET = new Set(
  PLAN_DEFINITIONS.filter((p) => p.includesBureauDesk).map((p) => p.value)
);

function getPlanMeta(tier: string): PlanDefinition {
  const normalized = (tier || '').toUpperCase();
  return (
    PLAN_DEFINITIONS.find((p) => p.value === normalized) || {
      value: normalized || 'CUSTOM',
      name: normalized ? normalized.replace(/_/g, ' ') : 'Custom Plan',
      tagline: 'Custom licence configuration',
      group: 'solo',
      defaultSeats: 1,
      defaultCases: '',
      defaultDuration: 'custom',
      includesBureauDesk: false,
      badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    }
  );
}

function addDaysToDateInput(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatReadableDate(iso: string | null): string {
  if (!iso) return 'Lifetime';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-ZA', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function getExpiryMeta(lic: AdminLicenseRow): {
  label: string;
  shortTag: string;
  daysLeft: number | null;
  state: 'lifetime' | 'ok' | 'soon' | 'expired' | 'suspended';
} {
  if ((lic.status || '').toLowerCase() === 'suspended') {
    return {
      label: 'Paused by admin',
      shortTag: 'Paused',
      daysLeft: null,
      state: 'suspended',
    };
  }

  if (!lic.expires_at) {
    return {
      label: 'Lifetime access (no expiry)',
      shortTag: 'Lifetime',
      daysLeft: null,
      state: 'lifetime',
    };
  }

  const expiryTime = new Date(lic.expires_at).getTime();
  if (Number.isNaN(expiryTime)) {
    return {
      label: 'No valid expiry date',
      shortTag: 'Open',
      daysLeft: null,
      state: 'lifetime',
    };
  }

  const diffDays = Math.ceil((expiryTime - Date.now()) / (1000 * 60 * 60 * 24));
  const dateText = formatReadableDate(lic.expires_at);

  if (diffDays < 0 || (lic.status || '').toLowerCase() === 'expired') {
    return {
      label: `Expired ${Math.abs(diffDays)}d ago (${dateText})`,
      shortTag: 'Expired',
      daysLeft: diffDays,
      state: 'expired',
    };
  }

  if (diffDays <= 14) {
    return {
      label:
        diffDays === 0
          ? `Expires today (${dateText})`
          : `Expires in ${diffDays}d (${dateText})`,
      shortTag: diffDays === 0 ? 'Today' : `${diffDays}d left`,
      daysLeft: diffDays,
      state: 'soon',
    };
  }

  return {
    label: `Valid until ${dateText} (${diffDays}d left)`,
    shortTag: `${diffDays}d left`,
    daysLeft: diffDays,
    state: 'ok',
  };
}

function buildOnboardingWhatsApp(lic: AdminLicenseRow): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://clintechbills.co.za';
  const meta = getPlanMeta(lic.plan_tier);
  const practice = lic.practice_name || 'your practice';

  const lines = [
    `*ClinTechBills — Welcome, ${practice}*`,
    `Plan: *${meta.name}*`,
    `Validity: ${lic.expires_at ? `Until ${formatReadableDate(lic.expires_at)}` : 'Lifetime Access'}`,
    '',
    `*1. Practitioner Capture Key* (Doctors / Clinical Techs):`,
    `${lic.license_key}`,
    `Sign in & capture: ${origin}/capture`,
  ];

  if (lic.office_key) {
    lines.push(
      '',
      `*2. Billing Desk Key* (Office / Admin Queue):`,
      `${lic.office_key}`,
      `Open billing queue: ${origin}/queue`,
      `_(Keep this office key strictly for billing staff.)_`
    );
  }

  lines.push('', 'Reply if you need help linking your first practitioner.');
  return lines.join('\n');
}

function buildOnboardingEmail(lic: AdminLicenseRow): string {
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'https://clintechbills.co.za';
  const meta = getPlanMeta(lic.plan_tier);
  const practice = lic.practice_name || 'your practice';

  const parts = [
    `Subject: Your ClinTechBills Access Keys — ${practice}`,
    '',
    `Hi ${practice} team,`,
    '',
    `Your ClinTechBills workspace (${meta.name}) is ready.`,
    `Validity: ${lic.expires_at ? `Active until ${formatReadableDate(lic.expires_at)}` : 'Lifetime Access'}`,
    `Practitioner Seats: ${lic.max_practitioners ?? 'Unlimited'}`,
    '',
    `Practitioner Capture Key (/capture): ${lic.license_key}`,
    `Portal Link: ${origin}/capture`,
  ];

  if (lic.office_key) {
    parts.push(
      '',
      `Billing Desk Office Key (/queue): ${lic.office_key}`,
      `Queue Link: ${origin}/queue`,
      '(Share the MB-OFC office key only with authorised billing staff.)'
    );
  }

  parts.push('', 'Regards,', 'MediBurgh Support');
  return parts.join('\n');
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [isAdmin, setIsAdmin] = useState(false);
  const [canClaimFirstAdmin, setCanClaimFirstAdmin] = useState(false);
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<'licenses' | 'users' | 'settings'>('licenses');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [licenses, setLicenses] = useState<AdminLicenseRow[]>([]);
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  // Filters & sorting
  const [userQuery, setUserQuery] = useState('');
  const [licenseQuery, setLicenseQuery] = useState('');
  const [licenseFilter, setLicenseFilter] = useState<LicenseFilter>('ALL');
  const [licenseSort, setLicenseSort] = useState<LicenseSort>('newest');

  // Inline Delete Confirmation Modal
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'license'; item: AdminLicenseRow }
    | { kind: 'user'; item: AdminUserRow }
    | null
  >(null);

  // Create / Edit User Modal
  const [showUserModal, setShowUserModal] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [userEmail, setUserEmail] = useState('');
  const [userPassword, setUserPassword] = useState('');
  const [showUserPassword, setShowUserPassword] = useState(false);
  const [userFullName, setUserFullName] = useState('');
  const [userRole, setUserRole] = useState<'client' | 'office' | 'staff' | 'admin'>('client');
  const [userPracticeName, setUserPracticeName] = useState('');
  const [userPracticeNumber, setUserPracticeNumber] = useState('');
  const [userHpcsaNumber, setUserHpcsaNumber] = useState('');
  const [userCellphone, setUserCellphone] = useState('');
  const [userBureauLicenseId, setUserBureauLicenseId] = useState('');

  // Create / Edit Licence Modal
  const [showLicenseModal, setShowLicenseModal] = useState(false);
  const [editingLicense, setEditingLicense] = useState<AdminLicenseRow | null>(null);
  const [issuedLicense, setIssuedLicense] = useState<AdminLicenseRow | null>(null);
  const [showAdvancedLic, setShowAdvancedLic] = useState(false);

  const [licPlanTier, setLicPlanTier] = useState('BUREAU_PAID');
  const [licCustomKey, setLicCustomKey] = useState('');
  const [licPracticeName, setLicPracticeName] = useState('');
  const [licContactEmail, setLicContactEmail] = useState('');
  const [licAgentCity, setLicAgentCity] = useState('');
  const [licSeats, setLicSeats] = useState(15);
  const [licUnlimitedCases, setLicUnlimitedCases] = useState(true);
  const [licMonthlyLimit, setLicMonthlyLimit] = useState('25');
  const [licDurationPreset, setLicDurationPreset] = useState<DurationPreset>('30d');
  const [licExpiresAt, setLicExpiresAt] = useState(() => addDaysToDateInput(30));
  const [licListedDirectory, setLicListedDirectory] = useState(true);
  const [licNotes, setLicNotes] = useState('');

  // Settings form
  const [adminFullName, setAdminFullName] = useState('');
  const [adminPracticeName, setAdminPracticeName] = useState('');
  const [adminPracticeNumber, setAdminPracticeNumber] = useState('');
  const [adminHpcsaNumber, setAdminHpcsaNumber] = useState('');
  const [adminCellphone, setAdminCellphone] = useState('');
  const [adminContactEmail, setAdminContactEmail] = useState('');
  const [adminDefaultFacility, setAdminDefaultFacility] = useState('');
  const [adminPostalAddress, setAdminPostalAddress] = useState('');
  const [starterMonthlyLimit, setStarterMonthlyLimit] = useState('15');

  const getAccessToken = useCallback(async (): Promise<string | null> => {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session?.access_token || null;
  }, [supabase]);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);

    try {
      const token = await getAccessToken();
      if (!token) {
        router.replace('/');
        return;
      }

      const res = await fetch('/api/admin', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: 'no-store',
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load admin console.');
      }

      if (!data.isAdmin) {
        setIsAdmin(false);
        setCanClaimFirstAdmin(Boolean(data.canClaimFirstAdmin));
        setSessionEmail(data.email || null);
        setLoading(false);
        return;
      }

      setIsAdmin(true);
      setCanClaimFirstAdmin(false);
      setUsers(data.users || []);
      setLicenses(data.licenses || []);
      setEnvStatus(data.envStatus || null);

      const p: AdminProfile | null = data.currentUser || null;
      if (p) {
        setSessionEmail(p.email || null);
        setAdminFullName(p.full_name || '');
        setAdminPracticeName(p.practice_name || '');
        setAdminPracticeNumber(p.practice_number || '');
        setAdminHpcsaNumber(p.hpcsa_number || '');
        setAdminCellphone(p.cellphone || '');
        setAdminContactEmail(p.contact_email || p.email || '');
        setAdminDefaultFacility(p.default_facility || '');
        setAdminPostalAddress(p.postal_address || '');
      }

      if (data.starterLicense?.monthly_case_limit) {
        setStarterMonthlyLimit(String(data.starterLicense.monthly_case_limit));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, [getAccessToken, router]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  const callAdminAction = async (payload: Record<string, unknown>) => {
    const token = await getAccessToken();
    if (!token) throw new Error('Session expired. Please sign in again.');

    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Admin operation failed.');
    }
    return data;
  };

  const handleClaimFirstAdmin = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await callAdminAction({ action: 'claim_first_admin' });
      setSuccessMsg('Administrator privileges granted.');
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to claim admin role.');
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (tag: string, value: string, flash?: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTag(tag);
      if (flash) {
        setSuccessMsg(flash);
      }
      setTimeout(() => setCopiedTag((prev) => (prev === tag ? null : prev)), 2200);
    } catch {
      setErrorMsg('Clipboard access blocked. Select and copy manually.');
    }
  };

  // Licence Stats
  const licenseStats = useMemo(() => {
    let activeCount = 0;
    let suspendedCount = 0;
    let bureauCount = 0;
    let expiringSoonCount = 0;
    let expiredCount = 0;
    let usedSeats = 0;
    let totalSeats = 0;

    for (const lic of licenses) {
      const status = (lic.status || '').toLowerCase();
      const meta = getExpiryMeta(lic);
      const isBureau =
        BUREAU_TIER_SET.has((lic.plan_tier || '').toUpperCase()) ||
        Boolean(lic.office_key);

      if (status === 'suspended') {
        suspendedCount += 1;
      } else if (meta.state === 'expired') {
        expiredCount += 1;
      } else {
        activeCount += 1;
      }

      if (isBureau) bureauCount += 1;
      if (meta.state === 'soon') expiringSoonCount += 1;

      usedSeats += lic.active_users || 0;
      totalSeats += lic.max_practitioners || 0;
    }

    const seatPercent =
      totalSeats > 0 ? Math.min(100, Math.round((usedSeats / totalSeats) * 100)) : 0;

    return {
      total: licenses.length,
      activeCount,
      suspendedCount,
      bureauCount,
      expiringSoonCount,
      expiredCount,
      usedSeats,
      totalSeats,
      seatPercent,
    };
  }, [licenses]);

  const filteredLicenses = useMemo(() => {
    const query = licenseQuery.trim().toLowerCase();

    const list = licenses.filter((lic) => {
      const isBureau =
        BUREAU_TIER_SET.has((lic.plan_tier || '').toUpperCase()) ||
        Boolean(lic.office_key);
      const expiry = getExpiryMeta(lic);
      const isSuspended = (lic.status || '').toLowerCase() === 'suspended';

      if (licenseFilter === 'ACTIVE' && (isSuspended || expiry.state === 'expired')) {
        return false;
      }
      if (licenseFilter === 'BUREAU' && !isBureau) return false;
      if (licenseFilter === 'SOLO' && isBureau) return false;
      if (
        licenseFilter === 'EXPIRING' &&
        expiry.state !== 'soon' &&
        expiry.state !== 'expired'
      ) {
        return false;
      }
      if (licenseFilter === 'SUSPENDED' && !isSuspended) return false;
      if (licenseFilter === 'DIRECTORY' && !lic.is_listed_directory) return false;

      if (!query) return true;

      const meta = getPlanMeta(lic.plan_tier);
      return [
        lic.practice_name,
        meta.name,
        lic.license_key,
        lic.office_key,
        lic.contact_email,
        lic.agent_city,
        lic.plan_tier,
        lic.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query);
    });

    return [...list].sort((a, b) => {
      if (licenseSort === 'name') {
        return (a.practice_name || '').localeCompare(b.practice_name || '');
      }
      if (licenseSort === 'seats') {
        return (b.active_users || 0) - (a.active_users || 0);
      }
      if (licenseSort === 'expiry') {
        const aTime = a.expires_at ? new Date(a.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
        const bTime = b.expires_at ? new Date(b.expires_at).getTime() : Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      }
      const aCreated = a.created_at ? new Date(a.created_at).getTime() : 0;
      const bCreated = b.created_at ? new Date(b.created_at).getTime() : 0;
      return bCreated - aCreated;
    });
  }, [licenses, licenseQuery, licenseFilter, licenseSort]);

  const filteredUsers = useMemo(() => {
    if (!userQuery.trim()) return users;
    const q = userQuery.toLowerCase();
    return users.filter((u) =>
      [
        u.full_name,
        u.email,
        u.role,
        u.practice_name,
        u.practice_number,
        u.hpcsa_number,
        u.cellphone,
        u.license_label,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [users, userQuery]);

  // Select a plan inside the modal & apply friendly defaults
  const handleSelectPlanCard = (tierValue: string) => {
    setLicPlanTier(tierValue);
    const meta = getPlanMeta(tierValue);
    if (!editingLicense) {
      setLicSeats(meta.defaultSeats);
      setLicListedDirectory(meta.includesBureauDesk);
      if (meta.defaultCases === '') {
        setLicUnlimitedCases(true);
      } else {
        setLicUnlimitedCases(false);
        setLicMonthlyLimit(meta.defaultCases);
      }
      applyDurationPreset(meta.defaultDuration);
    }
  };

  const applyDurationPreset = (preset: DurationPreset) => {
    setLicDurationPreset(preset);
    if (preset === '14d') setLicExpiresAt(addDaysToDateInput(14));
    else if (preset === '30d') setLicExpiresAt(addDaysToDateInput(30));
    else if (preset === '90d') setLicExpiresAt(addDaysToDateInput(90));
    else if (preset === '1y') setLicExpiresAt(addDaysToDateInput(365));
    else if (preset === 'lifetime') setLicExpiresAt('');
  };

  const openCreateLicense = () => {
    setEditingLicense(null);
    setIssuedLicense(null);
    setShowAdvancedLic(false);
    setLicPlanTier('BUREAU_PAID');
    setLicCustomKey('');
    setLicPracticeName('');
    setLicContactEmail('');
    setLicAgentCity('');
    setLicSeats(15);
    setLicUnlimitedCases(true);
    setLicMonthlyLimit('25');
    setLicDurationPreset('30d');
    setLicExpiresAt(addDaysToDateInput(30));
    setLicListedDirectory(true);
    setLicNotes('');
    setShowLicenseModal(true);
  };

  const openEditLicense = (lic: AdminLicenseRow) => {
    setEditingLicense(lic);
    setIssuedLicense(null);
    setShowAdvancedLic(Boolean(lic.notes));
    setLicPlanTier(lic.plan_tier);
    setLicCustomKey(lic.license_key);
    setLicPracticeName(lic.practice_name || '');
    setLicContactEmail(lic.contact_email || '');
    setLicAgentCity(lic.agent_city || '');
    setLicSeats(lic.max_practitioners ?? 1);
    if (lic.monthly_case_limit === null || lic.monthly_case_limit === undefined) {
      setLicUnlimitedCases(true);
      setLicMonthlyLimit('25');
    } else {
      setLicUnlimitedCases(false);
      setLicMonthlyLimit(String(lic.monthly_case_limit));
    }
    if (lic.expires_at) {
      setLicDurationPreset('custom');
      setLicExpiresAt(lic.expires_at.slice(0, 10));
    } else {
      setLicDurationPreset('lifetime');
      setLicExpiresAt('');
    }
    setLicListedDirectory(Boolean(lic.is_listed_directory));
    setLicNotes(lic.notes || '');
    setShowLicenseModal(true);
  };

  const handleSaveLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const expiresPayload =
      licDurationPreset === 'lifetime' || !licExpiresAt
        ? null
        : `${licExpiresAt}T23:59:59.000Z`;
    const caseCapPayload = licUnlimitedCases
      ? null
      : Math.max(1, Number(licMonthlyLimit) || 1);

    try {
      if (editingLicense) {
        await callAdminAction({
          action: 'update_license',
          license_id: editingLicense.id,
          plan_tier: licPlanTier,
          practice_name: licPracticeName,
          contact_email: licContactEmail,
          agent_city: licAgentCity,
          max_practitioners: Math.max(1, licSeats),
          monthly_case_limit: caseCapPayload,
          expires_at: expiresPayload,
          is_listed_directory: licListedDirectory,
          notes: licNotes,
        });
        setShowLicenseModal(false);
        setSuccessMsg(`Saved changes for ${licPracticeName || editingLicense.license_key}.`);
        await loadAdminData();
      } else {
        const res = await callAdminAction({
          action: 'create_license',
          plan_tier: licPlanTier,
          license_key: licCustomKey,
          practice_name: licPracticeName,
          contact_email: licContactEmail,
          agent_city: licAgentCity,
          max_practitioners: Math.max(1, licSeats),
          monthly_case_limit: caseCapPayload,
          expires_at: expiresPayload,
          is_listed_directory: licListedDirectory,
          notes: licNotes,
        });
        if (res?.license) {
          setIssuedLicense({
            ...res.license,
            active_users: 0,
          });
        }
        await loadAdminData();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save licence.');
    } finally {
      setBusy(false);
    }
  };

  const handleQuickExtend = async (lic: AdminLicenseRow, days: number, label: string) => {
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    const existing = lic.expires_at ? new Date(lic.expires_at).getTime() : 0;
    const base = existing > Date.now() ? new Date(existing) : new Date();
    base.setUTCDate(base.getUTCDate() + days);

    try {
      await callAdminAction({
        action: 'update_license',
        license_id: lic.id,
        status: 'active',
        expires_at: base.toISOString(),
      });
      setSuccessMsg(
        `Extended ${lic.practice_name || lic.license_key} by ${label} (until ${formatReadableDate(base.toISOString())}).`
      );
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to extend licence.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLicenseStatus = async (lic: AdminLicenseRow) => {
    const isActive = (lic.status || '').toLowerCase() === 'active';
    const next = isActive ? 'suspended' : 'active';
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      await callAdminAction({
        action: 'update_license',
        license_id: lic.id,
        status: next,
      });
      setSuccessMsg(
        `${lic.practice_name || lic.license_key} is now ${next === 'active' ? 'active' : 'paused'}.`
      );
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusy(false);
    }
  };

  const openCreateUser = () => {
    setEditingUser(null);
    setUserEmail('');
    setUserPassword('');
    setShowUserPassword(false);
    setUserFullName('');
    setUserRole('client');
    setUserPracticeName('');
    setUserPracticeNumber('');
    setUserHpcsaNumber('');
    setUserCellphone('');
    setUserBureauLicenseId('');
    setShowUserModal(true);
  };

  const openEditUser = (u: AdminUserRow) => {
    setEditingUser(u);
    setUserEmail(u.email || '');
    setUserPassword('');
    setShowUserPassword(false);
    setUserFullName(u.full_name || '');
    const roleVal = ['client', 'office', 'staff', 'admin'].includes(u.role)
      ? (u.role as 'client' | 'office' | 'staff' | 'admin')
      : 'client';
    setUserRole(roleVal);
    setUserPracticeName(u.practice_name || '');
    setUserPracticeNumber(u.practice_number || '');
    setUserHpcsaNumber(u.hpcsa_number || '');
    setUserCellphone(u.cellphone || '');
    setUserBureauLicenseId(u.bureau_license_id || '');
    setShowUserModal(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (editingUser) {
        await callAdminAction({
          action: 'update_user',
          user_id: editingUser.id,
          full_name: userFullName,
          role: userRole,
          practice_name: userPracticeName,
          practice_number: userPracticeNumber,
          hpcsa_number: userHpcsaNumber,
          cellphone: userCellphone,
          bureau_license_id: userBureauLicenseId || null,
          new_password: userPassword || undefined,
        });
        setSuccessMsg(`Updated user ${userFullName || userEmail}.`);
      } else {
        await callAdminAction({
          action: 'create_user',
          email: userEmail,
          password: userPassword,
          full_name: userFullName,
          role: userRole,
          practice_name: userPracticeName,
          practice_number: userPracticeNumber,
          hpcsa_number: userHpcsaNumber,
          cellphone: userCellphone,
          bureau_license_id: userBureauLicenseId || null,
        });
        setSuccessMsg(`Created user ${userEmail}.`);
      }

      setShowUserModal(false);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save user.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (pendingDelete.kind === 'license') {
        await callAdminAction({
          action: 'delete_license',
          license_id: pendingDelete.item.id,
        });
        setSuccessMsg(
          `Removed ${pendingDelete.item.practice_name || pendingDelete.item.license_key}.`
        );
      } else {
        await callAdminAction({
          action: 'delete_user',
          user_id: pendingDelete.item.id,
        });
        setSuccessMsg(
          `Deleted user ${pendingDelete.item.full_name || pendingDelete.item.email}.`
        );
      }
      setPendingDelete(null);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      await callAdminAction({
        action: 'update_settings',
        admin_profile: {
          full_name: adminFullName,
          practice_name: adminPracticeName,
          practice_number: adminPracticeNumber,
          hpcsa_number: adminHpcsaNumber,
          cellphone: adminCellphone,
          contact_email: adminContactEmail,
          default_facility: adminDefaultFacility,
          postal_address: adminPostalAddress,
        },
        starter_monthly_limit: starterMonthlyLimit,
      });
      setSuccessMsg('System & admin profile settings saved.');
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push('/queue');
    }
  };

  const selectedPlanMeta = getPlanMeta(licPlanTier);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090D] flex items-center justify-center gap-2.5 text-xs font-mono text-slate-400">
        <Loader2 className="w-5 h-5 animate-spin text-[#00D2C6]" />
        <span>LOADING MEDIBURGH ADMIN CONSOLE...</span>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-screen bg-[#08090D] text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-5 shadow-2xl">
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleGoBack}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-300 hover:text-white transition"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Back</span>
            </button>
            <span className="text-[10px] font-mono uppercase text-slate-500">
              {sessionEmail || 'Authenticated User'}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#00D2C6]/15 border border-[#00D2C6]/35 flex items-center justify-center">
              <Lock className="w-5 h-5 text-[#00D2C6]" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">MediBurgh Admin Access</h1>
              <p className="text-xs text-slate-400">
                {canClaimFirstAdmin
                  ? 'No administrator is set up on this database yet.'
                  : 'Your account does not hold the admin role.'}
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {canClaimFirstAdmin ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleClaimFirstAdmin()}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold text-xs uppercase tracking-wider py-3 hover:bg-[#1ee8dc] disabled:opacity-50 transition"
            >
              {busy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>Claim Founding Admin Role</span>
            </button>
          ) : (
            <div className="flex items-center justify-between gap-2 pt-1">
              <Link href="/admin/licenses" className="text-xs text-[#00D2C6] hover:underline">
                Open Passcode Licence Manager →
              </Link>
              <button
                type="button"
                onClick={() => router.push('/')}
                className="px-3.5 py-2 rounded-xl border border-white/10 text-xs text-slate-300 hover:text-white"
              >
                Switch Account
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#08090D] text-slate-100">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B0E15]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleGoBack}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Back</span>
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base sm:text-lg font-bold text-white">
                  ClinTechBills · Admin Portal
                </h1>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                  MEDIBURGH
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Manage practice access, bureau workspaces, and user accounts · {sessionEmail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/admin/licenses"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/40 hover:text-white transition"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#00D2C6]" />
              <span>Quick Key View</span>
            </Link>

            <button
              type="button"
              onClick={() => void loadAdminData()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:text-white transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin text-[#00D2C6]' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {errorMsg && (
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-rose-300/70 hover:text-rose-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setSuccessMsg(null)}
              className="text-emerald-300/70 hover:text-emerald-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('licenses')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'licenses'
                  ? 'bg-[#00D2C6] text-[#051014] shadow-lg shadow-[#00D2C6]/20'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Licences & Access ({licenses.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'users'
                  ? 'bg-[#00D2C6] text-[#051014] shadow-lg shadow-[#00D2C6]/20'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Users & Roles ({users.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'settings'
                  ? 'bg-[#00D2C6] text-[#051014] shadow-lg shadow-[#00D2C6]/20'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings & Health</span>
            </button>
          </div>

          {activeTab === 'licenses' && (
            <button
              type="button"
              onClick={openCreateLicense}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold text-xs hover:bg-[#1ee8dc] shadow-lg shadow-[#00D2C6]/15 transition"
            >
              <Plus className="w-4 h-4" />
              <span>New Practice Licence</span>
            </button>
          )}

          {activeTab === 'users' && (
            <button
              type="button"
              onClick={openCreateUser}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold text-xs hover:bg-[#1ee8dc] shadow-lg shadow-[#00D2C6]/15 transition"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          )}
        </div>

        {/* ==================== TAB 1: LICENCES & ACCESS ==================== */}
        {activeTab === 'licenses' && (
          <div className="space-y-5">
            {/* KPI Snapshot Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#0F1521] to-[#0B0E15] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Active Practices</span>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                </div>
                <div className="text-2xl font-bold text-white">{licenseStats.activeCount}</div>
                <p className="text-[11px] text-slate-500">
                  {licenseStats.total} total · {licenseStats.suspendedCount} paused
                </p>
              </div>

              <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#0F1521] to-[#0B0E15] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Seat Capacity</span>
                  <Users className="w-4 h-4 text-[#00D2C6]" />
                </div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold text-white">{licenseStats.usedSeats}</span>
                  <span className="text-xs text-slate-500">
                    / {licenseStats.totalSeats || '∞'} seats
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      licenseStats.seatPercent >= 90
                        ? 'bg-rose-400'
                        : licenseStats.seatPercent >= 75
                        ? 'bg-amber-400'
                        : 'bg-[#00D2C6]'
                    }`}
                    style={{ width: `${licenseStats.seatPercent}%` }}
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#0F1521] to-[#0B0E15] p-4 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Billing Bureaus</span>
                  <Building2 className="w-4 h-4 text-cyan-400" />
                </div>
                <div className="text-2xl font-bold text-white">{licenseStats.bureauCount}</div>
                <p className="text-[11px] text-slate-500">
                  Includes /queue billing desk access
                </p>
              </div>

              <div
                className={`rounded-2xl border p-4 space-y-1.5 bg-gradient-to-br ${
                  licenseStats.expiringSoonCount + licenseStats.expiredCount > 0
                    ? 'border-amber-500/35 from-amber-500/[0.08] to-[#0B0E15]'
                    : 'border-white/10 from-[#0F1521] to-[#0B0E15]'
                }`}
              >
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Needs Attention</span>
                  <Clock
                    className={`w-4 h-4 ${
                      licenseStats.expiringSoonCount + licenseStats.expiredCount > 0
                        ? 'text-amber-400'
                        : 'text-slate-500'
                    }`}
                  />
                </div>
                <div className="text-2xl font-bold text-white">
                  {licenseStats.expiringSoonCount + licenseStats.expiredCount}
                </div>
                <p className="text-[11px] text-slate-500">
                  {licenseStats.expiringSoonCount} expiring soon · {licenseStats.expiredCount}{' '}
                  expired
                </p>
              </div>
            </div>

            {/* Search, Sort & Filter Pills */}
            <div className="rounded-2xl border border-white/10 bg-[#0D1119] p-3.5 space-y-3">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={licenseQuery}
                    onChange={(e) => setLicenseQuery(e.target.value)}
                    placeholder="Search practice name, city, email, or key..."
                    className="w-full rounded-xl bg-[#07090E] border border-white/10 pl-10 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>

                <select
                  value={licenseSort}
                  onChange={(e) => setLicenseSort(e.target.value as LicenseSort)}
                  className="rounded-xl bg-[#07090E] border border-white/10 px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-[#00D2C6]"
                >
                  <option value="newest">Sort: Newest First</option>
                  <option value="name">Sort: Practice A–Z</option>
                  <option value="expiry">Sort: Expiring Soonest</option>
                  <option value="seats">Sort: Most Active Seats</option>
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', label: `All (${licenses.length})` },
                    { id: 'ACTIVE', label: 'Active' },
                    { id: 'BUREAU', label: 'Billing Bureaus' },
                    { id: 'SOLO', label: 'Solo Practices' },
                    {
                      id: 'EXPIRING',
                      label: `Expiring / Expired (${licenseStats.expiringSoonCount + licenseStats.expiredCount})`,
                    },
                    { id: 'SUSPENDED', label: `Paused (${licenseStats.suspendedCount})` },
                    { id: 'DIRECTORY', label: 'Directory Listed' },
                  ] as { id: LicenseFilter; label: string }[]
                ).map((pill) => {
                  const selected = licenseFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setLicenseFilter(pill.id)}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-medium transition border ${
                        selected
                          ? 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/45'
                          : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white hover:border-white/20'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Practice Licence Cards */}
            {filteredLicenses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/15 bg-[#0D1119] py-14 px-6 text-center space-y-3">
                <KeyRound className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">No licences match this view</p>
                  <p className="text-xs text-slate-400">
                    Try clearing your search or issue a new practice workspace.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setLicenseQuery('');
                    setLicenseFilter('ALL');
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-slate-200 hover:text-white"
                >
                  Clear Filters
                </button>
              </div>
            ) : (
              <div className="space-y-3.5">
                {filteredLicenses.map((lic) => {
                  const meta = getPlanMeta(lic.plan_tier);
                  const expiry = getExpiryMeta(lic);
                  const isActive = (lic.status || '').toLowerCase() === 'active';
                  const isBureau = meta.includesBureauDesk || Boolean(lic.office_key);
                  const isSystemStarter = lic.license_key === 'MB-CTB-STARTER-FREE';
                  const maxSeats = lic.max_practitioners;
                  const usedSeats = lic.active_users || 0;
                  const seatPct =
                    maxSeats && maxSeats > 0
                      ? Math.min(100, Math.round((usedSeats / maxSeats) * 100))
                      : 0;

                  const statusPill =
                    expiry.state === 'suspended'
                      ? {
                          label: 'Paused',
                          cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
                          dot: 'bg-rose-400',
                        }
                      : expiry.state === 'expired'
                      ? {
                          label: 'Expired',
                          cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
                          dot: 'bg-rose-400',
                        }
                      : expiry.state === 'soon'
                      ? {
                          label: expiry.shortTag,
                          cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
                          dot: 'bg-amber-400',
                        }
                      : expiry.state === 'lifetime'
                      ? {
                          label: 'Lifetime',
                          cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                          dot: 'bg-emerald-400',
                        }
                      : {
                          label: 'Active',
                          cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
                          dot: 'bg-emerald-400',
                        };

                  return (
                    <div
                      key={lic.id}
                      className="rounded-2xl border border-white/10 bg-gradient-to-b from-[#101521] to-[#0B0F17] p-4 sm:p-5 space-y-4 hover:border-white/20 transition"
                    >
                      {/* Top Row: Practice identity + friendly pills + quick actions */}
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                              lic.plan_tier === 'FREE_COMP'
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                                : isBureau
                                ? 'bg-[#00D2C6]/10 border-[#00D2C6]/35 text-[#00D2C6]'
                                : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                            }`}
                          >
                            {lic.plan_tier === 'FREE_COMP' ? (
                              <Crown className="w-5 h-5" />
                            ) : isBureau ? (
                              <Building2 className="w-5 h-5" />
                            ) : (
                              <Stethoscope className="w-5 h-5" />
                            )}
                          </div>

                          <div className="space-y-1.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                                {lic.practice_name || 'Unnamed Practice'}
                              </h2>

                              <span
                                className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${statusPill.cls}`}
                              >
                                <span className={`w-1.5 h-1.5 rounded-full ${statusPill.dot}`} />
                                {statusPill.label}
                              </span>

                              <span
                                className={`text-[11px] font-medium px-2.5 py-0.5 rounded-full border ${meta.badgeClass}`}
                              >
                                {meta.name}
                              </span>

                              {lic.is_listed_directory && (
                                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-white/[0.06] text-slate-300 border border-white/15">
                                  Public Directory
                                </span>
                              )}

                              {isSystemStarter && (
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-500/15 text-slate-400 border border-slate-500/30">
                                  Default Tier
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                              <span className="inline-flex items-center gap-1.5">
                                <Mail className="w-3.5 h-3.5 text-slate-500" />
                                {lic.contact_email || 'No email added'}
                              </span>
                              {lic.agent_city && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="w-3.5 h-3.5 text-slate-500" />
                                  {lic.agent_city}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1.5">
                                <Calendar className="w-3.5 h-3.5 text-slate-500" />
                                {expiry.label}
                              </span>
                              <span className="text-slate-400">
                                {lic.monthly_case_limit
                                  ? `${lic.monthly_case_limit} cases/mo`
                                  : 'Unlimited cases'}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Action buttons */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(
                                `wa-${lic.id}`,
                                buildOnboardingWhatsApp(lic),
                                `WhatsApp welcome message copied for ${lic.practice_name || 'practice'}.`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/35 text-xs font-semibold hover:bg-[#00D2C6]/25 transition"
                          >
                            {copiedTag === `wa-${lic.id}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <MessageSquare className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedTag === `wa-${lic.id}` ? 'Invite Copied' : 'WhatsApp Invite'}
                            </span>
                          </button>

                          {!isSystemStarter && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickExtend(lic, 30, '30 days')}
                                title="Extend expiry by 30 days"
                                className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/35 hover:text-white transition"
                              >
                                +30d
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleQuickExtend(lic, 365, '1 year')}
                                title="Extend expiry by 1 year"
                                className="px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/10 text-xs text-slate-300 hover:border-[#00D2C6]/35 hover:text-white transition"
                              >
                                +1y
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => openEditLicense(lic)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/40 transition"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-[#00D2C6]" />
                            <span>Edit</span>
                          </button>

                          {!isSystemStarter && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleLicenseStatus(lic)}
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs transition ${
                                  isActive
                                    ? 'bg-amber-500/10 text-amber-300 border-amber-500/25 hover:bg-amber-500/20'
                                    : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/20'
                                }`}
                              >
                                {isActive ? (
                                  <>
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                    <span>Pause</span>
                                  </>
                                ) : (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5" />
                                    <span>Reactivate</span>
                                  </>
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => setPendingDelete({ kind: 'license', item: lic })}
                                title="Delete licence"
                                className="p-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {/* Seat capacity bar */}
                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        <div className="flex items-center gap-2 text-xs text-slate-300 min-w-[145px]">
                          <Users className="w-3.5 h-3.5 text-[#00D2C6]" />
                          <span>
                            <strong className="text-white">{usedSeats}</strong> of{' '}
                            <strong className="text-white">{maxSeats ?? '∞'}</strong> seats used
                          </span>
                        </div>
                        <div className="flex-1 min-w-[120px] h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              maxSeats && seatPct >= 100
                                ? 'bg-rose-400'
                                : maxSeats && seatPct >= 80
                                ? 'bg-amber-400'
                                : 'bg-[#00D2C6]'
                            }`}
                            style={{ width: `${maxSeats ? seatPct : 12}%` }}
                          />
                        </div>
                        {lic.notes && (
                          <span className="text-[11px] text-slate-500 italic truncate max-w-xs">
                            “{lic.notes}”
                          </span>
                        )}
                      </div>

                      {/* Access Keys Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#070A10] border border-white/10 px-3.5 py-2.5">
                          <div className="space-y-0.5 min-w-0">
                            <span className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                              <Stethoscope className="w-3 h-3 text-slate-400" />
                              Practitioner Key · Capture App
                            </span>
                            <span className="font-mono text-xs sm:text-sm font-semibold text-white block truncate">
                              {lic.license_key}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(`ctb-${lic.id}`, lic.license_key)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/10 text-xs text-slate-200 shrink-0 transition"
                          >
                            {copiedTag === `ctb-${lic.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedTag === `ctb-${lic.id}` ? 'Copied' : 'Copy'}</span>
                          </button>
                        </div>

                        {isBureau ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#071316] border border-[#00D2C6]/35 px-3.5 py-2.5">
                            <div className="space-y-0.5 min-w-0">
                              <span className="text-[10px] uppercase tracking-wider text-[#00D2C6] flex items-center gap-1.5">
                                <Building2 className="w-3 h-3" />
                                Billing Desk Key · Office Queue
                              </span>
                              <span className="font-mono text-xs sm:text-sm font-bold text-white block truncate">
                                {lic.office_key || 'Pending generation'}
                              </span>
                            </div>
                            {lic.office_key && (
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(`ofc-${lic.id}`, lic.office_key!)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#00D2C6]/15 hover:bg-[#00D2C6]/25 text-xs font-semibold text-[#00D2C6] shrink-0 transition"
                              >
                                {copiedTag === `ofc-${lic.id}` ? (
                                  <Check className="w-3.5 h-3.5" />
                                ) : (
                                  <KeyRound className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {copiedTag === `ofc-${lic.id}` ? 'Copied' : 'Copy Key'}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center justify-between rounded-xl bg-white/[0.02] border border-dashed border-white/10 px-3.5 py-2.5 text-xs text-slate-500">
                            <span>Solo plan — no Billing Desk queue key</span>
                            <button
                              type="button"
                              onClick={() => openEditLicense(lic)}
                              className="text-[11px] text-[#00D2C6] hover:underline shrink-0"
                            >
                              Upgrade →
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: USERS & ROLES ==================== */}
        {activeTab === 'users' && (
          <div className="space-y-4">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder="Search name, email, role, HPCSA, BHF, or bureau..."
                className="w-full rounded-xl bg-[#0D1119] border border-white/10 pl-10 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
              />
            </div>

            <div className="space-y-2.5">
              {filteredUsers.map((u) => (
                <div
                  key={u.id}
                  className="rounded-2xl border border-white/10 bg-[#0E131D] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-white">
                        {u.full_name || 'Unnamed User'}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                        {u.role === 'client'
                          ? 'Practitioner'
                          : u.role === 'office'
                          ? 'Billing Desk'
                          : u.role === 'staff'
                          ? 'Bureau Clerk'
                          : 'Admin'}
                      </span>
                      {u.license_label && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          {u.license_label}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span>{u.email}</span>
                      {u.practice_name && <span>{u.practice_name}</span>}
                      {u.practice_number && (
                        <span className="font-mono">BHF: {u.practice_number}</span>
                      )}
                      {u.hpcsa_number && (
                        <span className="font-mono">HPCSA: {u.hpcsa_number}</span>
                      )}
                      {u.cellphone && <span>{u.cellphone}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditUser(u)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/40"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#00D2C6]" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDelete({ kind: 'user', item: u })}
                      className="p-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ==================== TAB 3: SETTINGS & HEALTH ==================== */}
        {activeTab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="lg:col-span-8 rounded-2xl border border-white/10 bg-[#0E131D] p-5 sm:p-6 space-y-4 text-xs"
            >
              <h2 className="text-sm font-bold text-white">
                Admin Profile & Starter Free Limits
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={adminFullName}
                    onChange={(e) => setAdminFullName(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Practice / Bureau Name</label>
                  <input
                    type="text"
                    value={adminPracticeName}
                    onChange={(e) => setAdminPracticeName(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">BHF Practice No (075)</label>
                  <input
                    type="text"
                    value={adminPracticeNumber}
                    onChange={(e) => setAdminPracticeNumber(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">HPCSA Number</label>
                  <input
                    type="text"
                    value={adminHpcsaNumber}
                    onChange={(e) => setAdminHpcsaNumber(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Cellphone</label>
                  <input
                    type="text"
                    value={adminCellphone}
                    onChange={(e) => setAdminCellphone(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Contact Email</label>
                  <input
                    type="email"
                    value={adminContactEmail}
                    onChange={(e) => setAdminContactEmail(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Default Hospital / Facility</label>
                  <input
                    type="text"
                    value={adminDefaultFacility}
                    onChange={(e) => setAdminDefaultFacility(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">
                    Free Starter Monthly Case Limit
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000}
                    value={starterMonthlyLimit}
                    onChange={(e) => setStarterMonthlyLimit(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">Postal / Billing Address</label>
                <input
                  type="text"
                  value={adminPostalAddress}
                  onChange={(e) => setAdminPostalAddress(e.target.value)}
                  className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                />
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold hover:bg-[#1ee8dc] disabled:opacity-50"
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Save Settings</span>
                </button>
              </div>
            </form>

            <div className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#0E131D] p-5 space-y-3 text-xs h-fit">
              <h2 className="text-sm font-bold text-white">Connected Services</h2>
              <p className="text-slate-400">
                Active server integrations detected on this deployment:
              </p>
              {envStatus && (
                <div className="space-y-2 pt-1">
                  {[
                    { label: 'Supabase Database', ok: envStatus.supabaseUrl },
                    { label: 'Admin Service Key', ok: envStatus.serviceRoleKey },
                    { label: 'Gemini Sticker OCR', ok: envStatus.geminiOcr },
                    { label: 'OpenAI Backup OCR', ok: envStatus.openAiOcr },
                    { label: 'PayFast Checkout', ok: envStatus.payfast },
                    { label: 'Resend Email Recovery', ok: envStatus.resendEmail },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between rounded-xl bg-[#07090E] border border-white/10 px-3 py-2"
                    >
                      <span className="text-slate-300">{item.label}</span>
                      <span
                        className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
                          item.ok
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {item.ok ? 'Ready' : 'Not set'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ==================== ISSUE / EDIT LICENCE WIZARD MODAL ==================== */}
      {showLicenseModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#0D121C] shadow-2xl">
            {/* Modal Header */}
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-5 sm:px-6 py-4 border-b border-white/10 bg-[#0D121C]/95 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (issuedLicense) setIssuedLicense(null);
                    else setShowLicenseModal(false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
                  <span>Back</span>
                </button>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#00D2C6]" />
                  <h2 className="text-sm sm:text-base font-bold text-white">
                    {issuedLicense
                      ? 'Workspace Keys Ready'
                      : editingLicense
                      ? `Edit ${editingLicense.practice_name || 'Practice Licence'}`
                      : 'Create Practice Licence'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLicenseModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {issuedLicense ? (
              /* Post-Creation Onboarding Screen */
              <div className="p-5 sm:p-6 space-y-5">
                <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-sm font-bold text-white">
                      {issuedLicense.practice_name} is live on{' '}
                      {getPlanMeta(issuedLicense.plan_tier).name}
                    </p>
                    <p className="text-xs text-emerald-100/80">
                      {issuedLicense.max_practitioners} practitioner seat
                      {issuedLicense.max_practitioners === 1 ? '' : 's'} ·{' '}
                      {issuedLicense.expires_at
                        ? `Valid until ${formatReadableDate(issuedLicense.expires_at)}`
                        : 'Lifetime access'}
                    </p>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3 rounded-xl bg-[#070A10] border border-white/10 p-4">
                    <div>
                      <span className="text-[11px] uppercase tracking-wider text-slate-400 block">
                        Practitioner Key (/capture)
                      </span>
                      <span className="font-mono text-base font-bold text-white">
                        {issuedLicense.license_key}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void copyText('issued-ctb', issuedLicense.license_key)
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                    >
                      {copiedTag === 'issued-ctb' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedTag === 'issued-ctb' ? 'Copied' : 'Copy Key'}</span>
                    </button>
                  </div>

                  {issuedLicense.office_key && (
                    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#071316] border border-[#00D2C6]/40 p-4">
                      <div>
                        <span className="text-[11px] uppercase tracking-wider text-[#00D2C6] flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5" />
                          Billing Desk Key (/queue)
                        </span>
                        <span className="font-mono text-base font-bold text-white">
                          {issuedLicense.office_key}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText('issued-ofc', issuedLicense.office_key!)
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00D2C6] text-[#051014] text-xs font-bold hover:bg-[#1ee8dc]"
                      >
                        {copiedTag === 'issued-ofc' ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <KeyRound className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {copiedTag === 'issued-ofc' ? 'Copied' : 'Copy Desk Key'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {/* One-click Share Packs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText('issued-wa', buildOnboardingWhatsApp(issuedLicense))
                    }
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#00D2C6]/15 border border-[#00D2C6]/40 text-xs font-bold text-[#00D2C6] hover:bg-[#00D2C6]/25 transition"
                  >
                    {copiedTag === 'issued-wa' ? (
                      <Check className="w-4 h-4" />
                    ) : (
                      <MessageSquare className="w-4 h-4" />
                    )}
                    <span>
                      {copiedTag === 'issued-wa'
                        ? 'WhatsApp Pack Copied!'
                        : 'Copy WhatsApp Welcome Pack'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void copyText('issued-em', buildOnboardingEmail(issuedLicense))
                    }
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-white/[0.06] border border-white/15 text-xs font-semibold text-white hover:bg-white/10 transition"
                  >
                    {copiedTag === 'issued-em' ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Mail className="w-4 h-4" />
                    )}
                    <span>
                      {copiedTag === 'issued-em'
                        ? 'Email Welcome Copied!'
                        : 'Copy Email Welcome'}
                    </span>
                  </button>
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setIssuedLicense(null);
                      setLicPracticeName('');
                      setLicContactEmail('');
                      setLicCustomKey('');
                      setLicNotes('');
                    }}
                    className="text-xs text-slate-400 hover:text-white"
                  >
                    + Issue another licence
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLicenseModal(false)}
                    className="px-5 py-2 rounded-xl bg-[#00D2C6] text-[#051014] text-xs font-bold hover:bg-[#1ee8dc]"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveLicense} className="p-5 sm:p-6 space-y-5 text-xs">
                {/* 1. Plan Selection Cards */}
                <div className="space-y-3">
                  <label className="text-xs font-bold text-white uppercase tracking-wider">
                    1. Choose a Plan
                  </label>

                  <div className="space-y-2">
                    <span className="text-[10px] font-mono uppercase text-slate-500 block">
                      Billing Bureaus & Groups (includes /queue Desk Key)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {PLAN_DEFINITIONS.filter((p) => p.group === 'bureau').map((plan) => {
                        const active = licPlanTier === plan.value;
                        return (
                          <button
                            key={plan.value}
                            type="button"
                            onClick={() => handleSelectPlanCard(plan.value)}
                            className={`text-left rounded-xl p-3 border transition ${
                              active
                                ? 'bg-[#00D2C6]/12 border-[#00D2C6] ring-1 ring-[#00D2C6]/40'
                                : 'bg-[#070A10] border-white/10 hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-white">{plan.name}</span>
                              {active && <Check className="w-3.5 h-3.5 text-[#00D2C6]" />}
                            </div>
                            <p className="text-[11px] text-slate-400 mt-0.5">{plan.tagline}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <span className="text-[10px] font-mono uppercase text-slate-500 block">
                      Solo Practitioners (/capture only)
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {PLAN_DEFINITIONS.filter((p) => p.group === 'solo').map((plan) => {
                        const active = licPlanTier === plan.value;
                        return (
                          <button
                            key={plan.value}
                            type="button"
                            onClick={() => handleSelectPlanCard(plan.value)}
                            className={`text-left rounded-xl p-3 border transition ${
                              active
                                ? 'bg-sky-500/15 border-sky-400 ring-1 ring-sky-400/35'
                                : 'bg-[#070A10] border-white/10 hover:border-white/25'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-white">{plan.name}</span>
                              {active && <Check className="w-3.5 h-3.5 text-sky-400" />}
                            </div>
                            <p className="text-[10px] text-slate-400 mt-0.5">{plan.tagline}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 2. Practice Details */}
                <div className="space-y-3 pt-1">
                  <label className="text-xs font-bold text-white uppercase tracking-wider">
                    2. Practice Details
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <span className="block text-slate-400 mb-1">Practice / Bureau Name *</span>
                      <input
                        type="text"
                        required
                        value={licPracticeName}
                        onChange={(e) => setLicPracticeName(e.target.value)}
                        placeholder="e.g. Gauteng Cardio Bureau"
                        className="w-full rounded-xl bg-[#070A10] border border-white/15 px-3 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                      />
                    </div>
                    <div>
                      <span className="block text-slate-400 mb-1">Contact Email</span>
                      <input
                        type="email"
                        value={licContactEmail}
                        onChange={(e) => setLicContactEmail(e.target.value)}
                        placeholder="billing@practice.co.za"
                        className="w-full rounded-xl bg-[#070A10] border border-white/15 px-3 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div>
                      <span className="block text-slate-400 mb-1">City / Region</span>
                      <input
                        type="text"
                        value={licAgentCity}
                        onChange={(e) => setLicAgentCity(e.target.value)}
                        placeholder="e.g. Johannesburg, Springs, Pretoria"
                        className="w-full rounded-xl bg-[#070A10] border border-white/15 px-3 py-2.5 text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00D2C6]"
                      />
                    </div>

                    {/* Friendly Toggle Switch */}
                    <button
                      type="button"
                      onClick={() => setLicListedDirectory((prev) => !prev)}
                      className={`mt-4 sm:mt-5 flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 border text-left transition ${
                        licListedDirectory
                          ? 'bg-[#00D2C6]/10 border-[#00D2C6]/40 text-white'
                          : 'bg-[#070A10] border-white/10 text-slate-400'
                      }`}
                    >
                      <span className="text-[11px] font-medium">
                        Show in Billing Agent Directory
                      </span>
                      <span
                        className={`w-9 h-5 rounded-full p-0.5 transition flex items-center shrink-0 ${
                          licListedDirectory ? 'bg-[#00D2C6] justify-end' : 'bg-white/15 justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-[#070A10]" />
                      </span>
                    </button>
                  </div>
                </div>

                {/* 3. Access Limits & Duration */}
                <div className="space-y-3 pt-1">
                  <label className="text-xs font-bold text-white uppercase tracking-wider">
                    3. Access Duration & Limits
                  </label>

                  {/* Duration presets */}
                  <div className="space-y-2">
                    <span className="block text-slate-400">How long should access stay active?</span>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: '14d', label: '14 Days' },
                          { id: '30d', label: '30 Days' },
                          { id: '90d', label: '90 Days' },
                          { id: '1y', label: '1 Year' },
                          { id: 'lifetime', label: 'Lifetime' },
                        ] as { id: DurationPreset; label: string }[]
                      ).map((preset) => {
                        const active = licDurationPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => applyDurationPreset(preset.id)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                              active
                                ? 'bg-[#00D2C6] text-[#051014] border-[#00D2C6]'
                                : 'bg-[#070A10] text-slate-300 border-white/15 hover:border-white/30'
                            }`}
                          >
                            {preset.id === 'lifetime' && <InfinityIcon className="w-3 h-3" />}
                            <span>{preset.label}</span>
                          </button>
                        );
                      })}
                      <input
                        type="date"
                        value={licExpiresAt}
                        onChange={(e) => {
                          setLicExpiresAt(e.target.value);
                          setLicDurationPreset(e.target.value ? 'custom' : 'lifetime');
                        }}
                        aria-label="Custom expiry date"
                        className="rounded-full bg-[#070A10] border border-white/15 px-3 py-1 text-[11px] font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                      />
                    </div>
                  </div>

                  {/* Seats & Case Limit */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="rounded-xl bg-[#070A10] border border-white/10 p-3 space-y-2">
                      <span className="text-slate-400 block">Practitioner Seats</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLicSeats((s) => Math.max(1, s - 1))}
                          className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-white hover:bg-white/10"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <input
                          type="number"
                          min={1}
                          max={500}
                          value={licSeats}
                          onChange={(e) =>
                            setLicSeats(Math.max(1, Number(e.target.value) || 1))
                          }
                          className="flex-1 text-center rounded-lg bg-[#0D121C] border border-white/15 py-1.5 font-mono text-sm font-bold text-white focus:outline-none focus:border-[#00D2C6]"
                        />
                        <button
                          type="button"
                          onClick={() => setLicSeats((s) => Math.min(500, s + 1))}
                          className="w-8 h-8 rounded-lg bg-white/[0.06] border border-white/10 flex items-center justify-center text-white hover:bg-white/10"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {[1, 5, 15, 25, 50].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setLicSeats(num)}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                              licSeats === num
                                ? 'bg-[#00D2C6]/20 text-[#00D2C6] border-[#00D2C6]/40'
                                : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-white'
                            }`}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#070A10] border border-white/10 p-3 space-y-2">
                      <span className="text-slate-400 block">Monthly Case Limit</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setLicUnlimitedCases(true)}
                          className={`py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                            licUnlimitedCases
                              ? 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/40'
                              : 'bg-white/[0.03] text-slate-400 border-white/10'
                          }`}
                        >
                          Unlimited
                        </button>
                        <button
                          type="button"
                          onClick={() => setLicUnlimitedCases(false)}
                          className={`py-1.5 rounded-lg text-[11px] font-semibold border transition ${
                            !licUnlimitedCases
                              ? 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/40'
                              : 'bg-white/[0.03] text-slate-400 border-white/10'
                          }`}
                        >
                          Monthly Cap
                        </button>
                      </div>
                      {!licUnlimitedCases ? (
                        <input
                          type="number"
                          min={1}
                          max={50000}
                          value={licMonthlyLimit}
                          onChange={(e) => setLicMonthlyLimit(e.target.value)}
                          placeholder="e.g. 25"
                          className="w-full rounded-lg bg-[#0D121C] border border-white/15 px-3 py-1.5 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                        />
                      ) : (
                        <p className="text-[11px] text-slate-500 pt-1">
                          No monthly restriction per practitioner.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Collapsible Advanced Options */}
                <div className="rounded-xl border border-white/10 bg-[#070A10] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedLic((prev) => !prev)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 text-[11px] font-medium text-slate-400 hover:text-white"
                  >
                    <span>Optional: Custom Key & Internal Notes</span>
                    {showAdvancedLic ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  {showAdvancedLic && (
                    <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-white/10">
                      {!editingLicense && (
                        <div>
                          <span className="block text-slate-400 mb-1">
                            Custom Practitioner Key (leave blank to auto-generate)
                          </span>
                          <input
                            type="text"
                            value={licCustomKey}
                            onChange={(e) => setLicCustomKey(e.target.value.toUpperCase())}
                            placeholder="MB-CTB-XXXX-XXXX"
                            className="w-full rounded-lg bg-[#0D121C] border border-white/15 px-3 py-2 font-mono uppercase text-white focus:outline-none focus:border-[#00D2C6]"
                          />
                        </div>
                      )}
                      <div>
                        <span className="block text-slate-400 mb-1">Internal Note</span>
                        <input
                          type="text"
                          value={licNotes}
                          onChange={(e) => setLicNotes(e.target.value)}
                          placeholder="e.g. Onboarding via Will, invoice due end of month..."
                          className="w-full rounded-lg bg-[#0D121C] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Summary Bar */}
                <div className="rounded-xl bg-[#071316] border border-[#00D2C6]/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-200">
                  <span>
                    <strong className="text-[#00D2C6]">{selectedPlanMeta.name}</strong> ·{' '}
                    {licSeats} seat{licSeats === 1 ? '' : 's'} ·{' '}
                    {licUnlimitedCases ? 'Unlimited cases' : `${licMonthlyLimit} cases/mo`} ·{' '}
                    {licDurationPreset === 'lifetime' || !licExpiresAt
                      ? 'Lifetime'
                      : `Until ${formatReadableDate(`${licExpiresAt}T00:00:00Z`)}`}
                  </span>
                  {selectedPlanMeta.includesBureauDesk && !editingLicense && (
                    <span className="text-[#00D2C6] font-medium">
                      Auto-issues Billing Desk key
                    </span>
                  )}
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowLicenseModal(false)}
                    className="px-4 py-2.5 rounded-xl border border-white/10 text-slate-300 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#00D2C6] text-[#051014] font-bold hover:bg-[#1ee8dc] disabled:opacity-50 transition"
                  >
                    {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {editingLicense ? 'Save Changes' : 'Create Licence & Keys'}
                    </span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* ==================== USER MODAL ==================== */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#0D121C] p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
                  <span>Back</span>
                </button>
                <h3 className="text-sm font-bold text-white">
                  {editingUser ? 'Edit User Account' : 'Create New User'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Email Address *</label>
                  <input
                    type="email"
                    required
                    disabled={Boolean(editingUser)}
                    value={userEmail}
                    onChange={(e) => setUserEmail(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white disabled:opacity-60 focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">
                    {editingUser ? 'Reset Password (optional)' : 'Initial Password *'}
                  </label>
                  <div className="relative">
                    <input
                      type={showUserPassword ? 'text' : 'password'}
                      required={!editingUser}
                      minLength={6}
                      value={userPassword}
                      onChange={(e) => setUserPassword(e.target.value)}
                      placeholder={editingUser ? 'Leave blank to keep' : 'Min 6 chars'}
                      className="w-full rounded-xl bg-[#07090E] border border-white/15 pl-3 pr-9 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUserPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                    >
                      {showUserPassword ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={userFullName}
                    onChange={(e) => setUserFullName(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Account Role</label>
                  <select
                    value={userRole}
                    onChange={(e) =>
                      setUserRole(e.target.value as 'client' | 'office' | 'staff' | 'admin')
                    }
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    <option value="client">Practitioner (/capture)</option>
                    <option value="office">Billing Desk (/queue)</option>
                    <option value="staff">Bureau Clerk</option>
                    <option value="admin">Administrator</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Practice / Bureau Name</label>
                  <input
                    type="text"
                    value={userPracticeName}
                    onChange={(e) => setUserPracticeName(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Assigned Practice Licence</label>
                  <select
                    value={userBureauLicenseId}
                    onChange={(e) => setUserBureauLicenseId(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    <option value="">-- Unlinked --</option>
                    {licenses.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.practice_name || l.license_key} ({getPlanMeta(l.plan_tier).name})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">BHF No (075)</label>
                  <input
                    type="text"
                    value={userPracticeNumber}
                    onChange={(e) => setUserPracticeNumber(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">HPCSA No</label>
                  <input
                    type="text"
                    value={userHpcsaNumber}
                    onChange={(e) => setUserHpcsaNumber(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Cellphone</label>
                  <input
                    type="text"
                    value={userCellphone}
                    onChange={(e) => setUserCellphone(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="px-4 py-2 rounded-xl border border-white/10 text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold hover:bg-[#1ee8dc] disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingUser ? 'Save Changes' : 'Create User'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== INLINE DELETE CONFIRM MODAL ==================== */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/30 bg-[#0D121C] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4 text-rose-400" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">
                  {pendingDelete.kind === 'license'
                    ? 'Remove Practice Licence?'
                    : 'Delete User Account?'}
                </h3>
                <p className="text-xs text-slate-400">
                  {pendingDelete.kind === 'license'
                    ? `This removes ${pendingDelete.item.practice_name || pendingDelete.item.license_key} and its linked office key. Linked users will lose access.`
                    : `This permanently deletes ${pendingDelete.item.full_name || pendingDelete.item.email}.`}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingDelete(null)}
                className="px-4 py-2 rounded-xl border border-white/10 text-xs text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-bold hover:bg-rose-400 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
