'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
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

const PLAN_TIERS = [
  { value: 'SOLO_STARTER', label: 'SOLO_STARTER (1 Practitioner)', seats: 1 },
  { value: 'PRO_TRIAL', label: 'PRO_TRIAL (14-Day Trial)', seats: 1 },
  { value: 'PRO_PAID', label: 'PRO_PAID (Solo Pro)', seats: 1 },
  { value: 'BUREAU_STARTER', label: 'BUREAU_STARTER (Up to 5 Seats)', seats: 5 },
  { value: 'BUREAU_PAID', label: 'BUREAU_PAID (Up to 15 Seats)', seats: 15 },
  { value: 'BUREAU_SCALE', label: 'BUREAU_SCALE (Up to 50 Seats)', seats: 50 },
  { value: 'GROUP_PAID', label: 'GROUP_PAID (Hospital Group)', seats: 25 },
  { value: 'FREE_COMP', label: 'FREE_COMP (Complimentary / Founder)', seats: 50 },
];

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

  const [activeTab, setActiveTab] = useState<'users' | 'licenses' | 'settings'>('users');
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [licenses, setLicenses] = useState<AdminLicenseRow[]>([]);
  const [envStatus, setEnvStatus] = useState<EnvStatus | null>(null);
  const [copiedTag, setCopiedTag] = useState<string | null>(null);

  // Search filters
  const [userQuery, setUserQuery] = useState('');
  const [licenseQuery, setLicenseQuery] = useState('');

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
  const [licPlanTier, setLicPlanTier] = useState('BUREAU_PAID');
  const [licCustomKey, setLicCustomKey] = useState('');
  const [licPracticeName, setLicPracticeName] = useState('');
  const [licContactEmail, setLicContactEmail] = useState('');
  const [licAgentCity, setLicAgentCity] = useState('');
  const [licSeats, setLicSeats] = useState('15');
  const [licMonthlyLimit, setLicMonthlyLimit] = useState('');
  const [licExpiresAt, setLicExpiresAt] = useState('');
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
  const [starterMonthlyLimit, setStarterMonthlyLimit] = useState('25');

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

  const copyText = async (tag: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedTag(tag);
      setTimeout(() => setCopiedTag(null), 2000);
    } catch {
      // Ignore clipboard permission errors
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

  const handleDeleteUser = async (u: AdminUserRow) => {
    if (!window.confirm(`Delete user ${u.full_name || u.email}? This cannot be undone.`)) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await callAdminAction({ action: 'delete_user', user_id: u.id });
      setSuccessMsg(`Deleted user ${u.email || u.id}.`);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete user.');
    } finally {
      setBusy(false);
    }
  };

  const openCreateLicense = () => {
    setEditingLicense(null);
    setLicPlanTier('BUREAU_PAID');
    setLicCustomKey('');
    setLicPracticeName('');
    setLicContactEmail('');
    setLicAgentCity('');
    setLicSeats('15');
    setLicMonthlyLimit('');
    setLicExpiresAt('');
    setLicListedDirectory(true);
    setLicNotes('');
    setShowLicenseModal(true);
  };

  const openEditLicense = (lic: AdminLicenseRow) => {
    setEditingLicense(lic);
    setLicPlanTier(lic.plan_tier);
    setLicCustomKey(lic.license_key);
    setLicPracticeName(lic.practice_name || '');
    setLicContactEmail(lic.contact_email || '');
    setLicAgentCity(lic.agent_city || '');
    setLicSeats(lic.max_practitioners !== null ? String(lic.max_practitioners) : '');
    setLicMonthlyLimit(lic.monthly_case_limit !== null ? String(lic.monthly_case_limit) : '');
    setLicExpiresAt(lic.expires_at ? lic.expires_at.slice(0, 10) : '');
    setLicListedDirectory(Boolean(lic.is_listed_directory));
    setLicNotes(lic.notes || '');
    setShowLicenseModal(true);
  };

  const handleSaveLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      if (editingLicense) {
        await callAdminAction({
          action: 'update_license',
          license_id: editingLicense.id,
          plan_tier: licPlanTier,
          practice_name: licPracticeName,
          contact_email: licContactEmail,
          agent_city: licAgentCity,
          max_practitioners: licSeats,
          monthly_case_limit: licMonthlyLimit,
          expires_at: licExpiresAt || null,
          is_listed_directory: licListedDirectory,
          notes: licNotes,
        });
        setSuccessMsg(`Updated licence ${editingLicense.license_key}.`);
      } else {
        const res = await callAdminAction({
          action: 'create_license',
          plan_tier: licPlanTier,
          license_key: licCustomKey,
          practice_name: licPracticeName,
          contact_email: licContactEmail,
          agent_city: licAgentCity,
          max_practitioners: licSeats,
          monthly_case_limit: licMonthlyLimit,
          expires_at: licExpiresAt || null,
          is_listed_directory: licListedDirectory,
          notes: licNotes,
        });
        const ofc = res?.license?.office_key ? ` (Bureau Key: ${res.license.office_key})` : '';
        setSuccessMsg(`Issued ${res?.license?.license_key || 'new licence'}${ofc}.`);
      }

      setShowLicenseModal(false);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save licence.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleLicenseStatus = async (lic: AdminLicenseRow) => {
    const next = lic.status.toUpperCase() === 'ACTIVE' ? 'suspended' : 'active';
    setBusy(true);
    setErrorMsg(null);
    try {
      await callAdminAction({
        action: 'update_license',
        license_id: lic.id,
        status: next,
      });
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteLicense = async (lic: AdminLicenseRow) => {
    if (!window.confirm(`Delete licence ${lic.license_key} (${lic.practice_name || 'Practice'})?`)) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await callAdminAction({ action: 'delete_license', license_id: lic.id });
      setSuccessMsg(`Deleted licence ${lic.license_key}.`);
      await loadAdminData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to delete licence.');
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

  const filteredLicenses = useMemo(() => {
    if (!licenseQuery.trim()) return licenses;
    const q = licenseQuery.toLowerCase();
    return licenses.filter((l) =>
      [
        l.license_key,
        l.office_key,
        l.practice_name,
        l.contact_email,
        l.plan_tier,
        l.agent_city,
        l.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [licenses, licenseQuery]);

  const handleGoBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push('/queue');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#08090D] flex items-center justify-center gap-2 text-xs font-mono text-slate-400">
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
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
                  ? 'No administrator is configured on this database yet.'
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
              <Link
                href="/admin/licenses"
                className="text-xs text-[#00D2C6] hover:underline"
              >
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
                  ClinTechBills · MediBurgh Admin Console
                </h1>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                  DISCIPLINE 075
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {users.length} users · {licenses.length} licences · {sessionEmail}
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
          <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successMsg && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('users')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'users'
                  ? 'bg-[#00D2C6] text-[#051014]'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Users & Roles ({users.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('licenses')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'licenses'
                  ? 'bg-[#00D2C6] text-[#051014]'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Licences & Bureau Keys ({licenses.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition ${
                activeTab === 'settings'
                  ? 'bg-[#00D2C6] text-[#051014]'
                  : 'bg-white/[0.04] text-slate-300 hover:text-white border border-white/10'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span>Settings & Health</span>
            </button>
          </div>

          {activeTab === 'users' && (
            <button
              type="button"
              onClick={openCreateUser}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold text-xs hover:bg-[#1ee8dc] transition"
            >
              <UserPlus className="w-4 h-4" />
              <span>Add User</span>
            </button>
          )}

          {activeTab === 'licenses' && (
            <button
              type="button"
              onClick={openCreateLicense}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00D2C6] text-[#051014] font-bold text-xs hover:bg-[#1ee8dc] transition"
            >
              <Plus className="w-4 h-4" />
              <span>Issue New Licence</span>
            </button>
          )}
        </div>

        {/* TAB 1: USERS */}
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
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                        {u.role}
                      </span>
                      {u.license_label && (
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                          {u.license_label}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span>{u.email}</span>
                      {u.practice_name && <span>Practice: {u.practice_name}</span>}
                      {u.practice_number && <span className="font-mono">BHF: {u.practice_number}</span>}
                      {u.hpcsa_number && <span className="font-mono">HPCSA: {u.hpcsa_number}</span>}
                      {u.cellphone && <span>Tel: {u.cellphone}</span>}
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEditUser(u)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/40"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#00D2C6]" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteUser(u)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 2: LICENCES */}
        {activeTab === 'licenses' && (
          <div className="space-y-4">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={licenseQuery}
                onChange={(e) => setLicenseQuery(e.target.value)}
                placeholder="Search practice name, MB-CTB key, MB-OFC key, or city..."
                className="w-full rounded-xl bg-[#0D1119] border border-white/10 pl-10 pr-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]"
              />
            </div>

            <div className="space-y-3">
              {filteredLicenses.map((lic) => {
                const active = lic.status.toUpperCase() === 'ACTIVE';
                return (
                  <div
                    key={lic.id}
                    className="rounded-2xl border border-white/10 bg-[#0E131D] p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-white">
                            {lic.practice_name || 'Unnamed Practice'}
                          </span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                            {lic.plan_tier}
                          </span>
                          <span
                            className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border ${
                              active
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            }`}
                          >
                            {lic.status}
                          </span>
                          {lic.is_listed_directory && (
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[#00D2C6]/15 text-[#00D2C6] border border-[#00D2C6]/30">
                              DIRECTORY LISTED
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                          {lic.contact_email && <span>{lic.contact_email}</span>}
                          {lic.agent_city && <span>City: {lic.agent_city}</span>}
                          <span>
                            Seats: {lic.active_users}/{lic.max_practitioners ?? '∞'}
                          </span>
                          {lic.expires_at && (
                            <span>Expires: {lic.expires_at.slice(0, 10)}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditLicense(lic)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:border-[#00D2C6]/40"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#00D2C6]" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleLicenseStatus(lic)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 hover:text-white"
                        >
                          {active ? (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
                              <span>Suspend</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Activate</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteLicense(lic)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      <div className="flex items-center justify-between rounded-xl bg-[#07090E] border border-white/10 px-3.5 py-2.5">
                        <div>
                          <span className="text-[10px] font-mono uppercase text-slate-500 block">
                            Practitioner Key (/capture)
                          </span>
                          <span className="font-mono text-xs font-bold text-white">
                            {lic.license_key}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void copyText(`ctb-${lic.id}`, lic.license_key)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.06] text-xs text-slate-300 hover:text-white"
                        >
                          {copiedTag === `ctb-${lic.id}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedTag === `ctb-${lic.id}` ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>

                      <div className="flex items-center justify-between rounded-xl bg-[#071114] border border-[#00D2C6]/30 px-3.5 py-2.5">
                        <div>
                          <span className="text-[10px] font-mono uppercase text-[#00D2C6] flex items-center gap-1">
                            <Building2 className="w-3 h-3" /> Bureau Office Key (/queue)
                          </span>
                          <span className="font-mono text-xs font-bold text-white">
                            {lic.office_key || 'No office key linked'}
                          </span>
                        </div>
                        {lic.office_key && (
                          <button
                            type="button"
                            onClick={() => void copyText(`ofc-${lic.id}`, lic.office_key!)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00D2C6]/15 text-xs font-semibold text-[#00D2C6] hover:bg-[#00D2C6]/25"
                          >
                            {copiedTag === `ofc-${lic.id}` ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <KeyRound className="w-3.5 h-3.5" />
                            )}
                            <span>{copiedTag === `ofc-${lic.id}` ? 'Copied' : 'Copy MB-OFC'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: SETTINGS & HEALTH */}
        {activeTab === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <form
              onSubmit={handleSaveSettings}
              className="lg:col-span-8 rounded-2xl border border-white/10 bg-[#0E131D] p-5 sm:p-6 space-y-4 text-xs"
            >
              <h2 className="text-sm font-bold text-white">
                Admin Profile & Starter Tier Limits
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

            {/* Environment Health Card */}
            <div className="lg:col-span-4 rounded-2xl border border-white/10 bg-[#0E131D] p-5 space-y-3 text-xs h-fit">
              <h2 className="text-sm font-bold text-white">Environment Integrations</h2>
              <p className="text-slate-400">
                Server environment variables active on this deployment:
              </p>
              {envStatus && (
                <div className="space-y-2 pt-1">
                  {[
                    { label: 'Supabase URL', ok: envStatus.supabaseUrl },
                    { label: 'Service Role Key', ok: envStatus.serviceRoleKey },
                    { label: 'Gemini Sticker OCR', ok: envStatus.geminiOcr },
                    { label: 'OpenAI Fallback OCR', ok: envStatus.openAiOcr },
                    { label: 'PayFast Checkout', ok: envStatus.payfast },
                    { label: 'Resend Email Recovery', ok: envStatus.resendEmail },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="flex items-center justify-between rounded-xl bg-[#07090E] border border-white/10 px-3 py-2"
                    >
                      <span className="text-slate-300">{item.label}</span>
                      <span
                        className={`font-mono text-[10px] px-2 py-0.5 rounded ${
                          item.ok
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {item.ok ? 'CONFIGURED' : 'NOT SET'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* USER MODAL */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-4 shadow-2xl text-xs">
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
                  <label className="block text-slate-400 mb-1">System Role</label>
                  <select
                    value={userRole}
                    onChange={(e) =>
                      setUserRole(e.target.value as 'client' | 'office' | 'staff' | 'admin')
                    }
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    <option value="client">client (Practitioner / Capture)</option>
                    <option value="office">office (Billing Bureau Desk)</option>
                    <option value="staff">staff (Bureau Clerk)</option>
                    <option value="admin">admin (Full Admin)</option>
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
                  <label className="block text-slate-400 mb-1">Linked Bureau / Licence</label>
                  <select
                    value={userBureauLicenseId}
                    onChange={(e) => setUserBureauLicenseId(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    <option value="">-- Unlinked --</option>
                    {licenses.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.practice_name || l.license_key} ({l.license_key})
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

      {/* LICENCE MODAL */}
      {showLicenseModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0E131D] p-6 space-y-4 shadow-2xl text-xs">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowLicenseModal(false)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-slate-300 hover:text-white"
                >
                  <ArrowLeft className="w-3.5 h-3.5 text-[#00D2C6]" />
                  <span>Back</span>
                </button>
                <Sparkles className="w-4 h-4 text-[#00D2C6]" />
                <h3 className="text-sm font-bold text-white">
                  {editingLicense
                    ? `Edit Licence (${editingLicense.license_key})`
                    : 'Issue Practice / Bureau Licence'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowLicenseModal(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLicense} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Plan Tier</label>
                  <select
                    value={licPlanTier}
                    onChange={(e) => {
                      const val = e.target.value;
                      setLicPlanTier(val);
                      const found = PLAN_TIERS.find((p) => p.value === val);
                      if (found && !editingLicense) setLicSeats(String(found.seats));
                    }}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  >
                    {PLAN_TIERS.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>

                {!editingLicense && (
                  <div>
                    <label className="block text-slate-400 mb-1">
                      Custom Key (optional)
                    </label>
                    <input
                      type="text"
                      value={licCustomKey}
                      onChange={(e) => setLicCustomKey(e.target.value.toUpperCase())}
                      placeholder="Auto-generates MB-CTB-..."
                      className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono uppercase text-white focus:outline-none focus:border-[#00D2C6]"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-400 mb-1">Practice / Bureau Name *</label>
                  <input
                    type="text"
                    required
                    value={licPracticeName}
                    onChange={(e) => setLicPracticeName(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Contact Email</label>
                  <input
                    type="email"
                    value={licContactEmail}
                    onChange={(e) => setLicContactEmail(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-slate-400 mb-1">City</label>
                  <input
                    type="text"
                    value={licAgentCity}
                    onChange={(e) => setLicAgentCity(e.target.value)}
                    placeholder="e.g. Johannesburg"
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Max Seats</label>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={licSeats}
                    onChange={(e) => setLicSeats(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Expiry Date</label>
                  <input
                    type="date"
                    value={licExpiresAt}
                    onChange={(e) => setLicExpiresAt(e.target.value)}
                    className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 font-mono text-white focus:outline-none focus:border-[#00D2C6]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-300 pt-1">
                <input
                  type="checkbox"
                  checked={licListedDirectory}
                  onChange={(e) => setLicListedDirectory(e.target.checked)}
                  className="rounded border-white/20 bg-[#07090E] text-[#00D2C6]"
                />
                <span>List in Verified Billing Companies directory for practitioners</span>
              </label>

              <div>
                <label className="block text-slate-400 mb-1">Notes</label>
                <input
                  type="text"
                  value={licNotes}
                  onChange={(e) => setLicNotes(e.target.value)}
                  className="w-full rounded-xl bg-[#07090E] border border-white/15 px-3 py-2 text-white focus:outline-none focus:border-[#00D2C6]"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLicenseModal(false)}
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
                  <span>{editingLicense ? 'Save Licence' : 'Issue Keys'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}