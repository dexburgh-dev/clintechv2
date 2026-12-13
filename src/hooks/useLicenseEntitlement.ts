'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import {
  PracticeLicense,
  getEffectiveMonthlyLimit,
  isLicenseExpired,
} from '@/lib/licensing';

const STORAGE_KEY = 'clintechbills_active_license_key';
const DEFAULT_STARTER_KEY = 'MB-CTB-STARTER-FREE';

function getSouthAfricaMonthStartIso(now = new Date()): string {
  const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
  const sastNow = new Date(now.getTime() + SAST_OFFSET_MS);
  const year = sastNow.getUTCFullYear();
  const month = sastNow.getUTCMonth();
  const sastMonthStartUtcMs =
    Date.UTC(year, month, 1, 0, 0, 0) - SAST_OFFSET_MS;
  return new Date(sastMonthStartUtcMs).toISOString();
}

export interface LicenseEntitlementState {
  loading: boolean;
  license: PracticeLicense | null;
  bureauLicenseId: string | null;
  nominatedBureauName: string | null;
  activeKey: string;
  casesUsedThisMonth: number;
  effectiveMonthlyLimit: number | null;
  remainingCases: number | null;
  canSubmitCase: boolean;
  blockReason: string | null;
  activateLicenseKey: (key: string) => Promise<{ ok: boolean; error?: string }>;
  refreshUsage: () => Promise<void>;
}

export function useLicenseEntitlement(): LicenseEntitlementState {
  const supabase = useMemo(() => createClient(), []);
  const [loading, setLoading] = useState(true);
  const [activeKey, setActiveKey] = useState<string>(DEFAULT_STARTER_KEY);
  const [license, setLicense] = useState<PracticeLicense | null>(null);
  const [bureauLicenseId, setBureauLicenseId] = useState<string | null>(null);
  const [nominatedBureauName, setNominatedBureauName] = useState<string | null>(
    null
  );
  const [casesUsedThisMonth, setCasesUsedThisMonth] = useState<number>(0);

  const loadEntitlement = useCallback(
    async (keyToLoad: string) => {
      setLoading(true);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        let profileBureauId: string | null = null;
        let profileBureauLicense: PracticeLicense | null = null;

        if (user) {
          const { data: profileData } = await supabase
            .from('profiles')
            .select('bureau_license_id')
            .eq('id', user.id)
            .maybeSingle();

          profileBureauId =
            (profileData?.bureau_license_id as string | null) ?? null;

          if (profileBureauId) {
            const { data: linkedLic } = await supabase
              .from('practice_licenses')
              .select('*')
              .eq('id', profileBureauId)
              .maybeSingle();

            if (linkedLic && linkedLic.status !== 'suspended') {
              profileBureauLicense = linkedLic as PracticeLicense;
            }
          }
        }

        setBureauLicenseId(profileBureauId);
        setNominatedBureauName(profileBureauLicense?.practice_name ?? null);

        const normalized =
          keyToLoad.trim().toUpperCase() || DEFAULT_STARTER_KEY;
        let resolvedLicense: PracticeLicense | null = null;

        if (normalized !== DEFAULT_STARTER_KEY) {
          const { data: rpcLic, error: rpcError } = await supabase.rpc(
            'activate_license_by_key',
            { p_license_key: normalized }
          );

          if (!rpcError && rpcLic) {
            resolvedLicense = rpcLic as PracticeLicense;
            setActiveKey(resolvedLicense.license_key);
          } else {
            if (typeof window !== 'undefined') {
              localStorage.setItem(STORAGE_KEY, DEFAULT_STARTER_KEY);
            }
            setActiveKey(DEFAULT_STARTER_KEY);
          }
        }

        if (!resolvedLicense && profileBureauLicense) {
          resolvedLicense = profileBureauLicense;
          setActiveKey(DEFAULT_STARTER_KEY);
        }

        if (!resolvedLicense) {
          const { data: starterData } = await supabase
            .from('practice_licenses')
            .select('*')
            .eq('license_key', DEFAULT_STARTER_KEY)
            .maybeSingle();
          resolvedLicense = starterData as PracticeLicense | null;
          setActiveKey(DEFAULT_STARTER_KEY);
        }

        setLicense(resolvedLicense);

        const monthStart = getSouthAfricaMonthStartIso();
        if (user) {
          const { count } = await supabase
            .from('cases')
            .select('id', { count: 'exact', head: true })
            .eq('client_id', user.id)
            .gte('created_at', monthStart);
          setCasesUsedThisMonth(count ?? 0);
        } else {
          setCasesUsedThisMonth(0);
        }
      } finally {
        setLoading(false);
      }
    },
    [supabase]
  );

  useEffect(() => {
    const saved =
      typeof window !== 'undefined'
        ? localStorage.getItem(STORAGE_KEY) || DEFAULT_STARTER_KEY
        : DEFAULT_STARTER_KEY;
    loadEntitlement(saved);
  }, [loadEntitlement]);

  const activateLicenseKey = useCallback(
    async (rawKey: string): Promise<{ ok: boolean; error?: string }> => {
      const cleaned = rawKey.trim().toUpperCase();
      if (!cleaned) {
        return { ok: false, error: 'Please enter a valid MB-CTB licence key.' };
      }

      const { data, error } = await supabase.rpc('activate_license_by_key', {
        p_license_key: cleaned,
      });

      if (error || !data) {
        return {
          ok: false,
          error:
            error?.message ||
            'Licence key not found. Check spelling or contact MediBurgh.',
        };
      }

      const found = data as PracticeLicense;

      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, found.license_key);
      }

      await loadEntitlement(found.license_key);
      return { ok: true };
    },
    [loadEntitlement, supabase]
  );

  const effectiveLimit = getEffectiveMonthlyLimit(license);
  const expired = license ? isLicenseExpired(license) : false;

  let canSubmitCase = true;
  let blockReason: string | null = null;
  let remainingCases: number | null = null;

  if (license?.status === 'suspended') {
    canSubmitCase = false;
    blockReason =
      'Licence suspended. Please contact MediBurgh Billing Support to restore capture.';
  } else if (expired && license?.plan_tier !== 'PRO_TRIAL') {
    canSubmitCase = false;
    blockReason = `Licence expired on ${new Date(
      license!.expires_at!
    ).toLocaleDateString('en-ZA')}. Renew to resume submissions.`;
  } else if (effectiveLimit !== null) {
    remainingCases = Math.max(0, effectiveLimit - casesUsedThisMonth);
    if (casesUsedThisMonth >= effectiveLimit) {
      canSubmitCase = false;
      blockReason = `Monthly Starter quota reached (${casesUsedThisMonth}/${effectiveLimit} cases). Nominate a registered billing company or enter a Pro licence key to unlock unlimited captures.`;
    }
  }

  return {
    loading,
    license,
    bureauLicenseId,
    nominatedBureauName,
    activeKey,
    casesUsedThisMonth,
    effectiveMonthlyLimit: effectiveLimit,
    remainingCases,
    canSubmitCase,
    blockReason,
    activateLicenseKey,
    refreshUsage: () => loadEntitlement(activeKey),
  };
}