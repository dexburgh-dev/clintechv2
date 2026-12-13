export type PlanTier =
  | 'FREE_STARTER'
  | 'FREE_COMP'
  | 'PRO_TRIAL'
  | 'PRO_PAID'
  | 'GROUP_PAID'
  | 'BUREAU_STARTER'
  | 'BUREAU_SCALE'
  | 'BUREAU_PAID';

export type LicenseStatus = 'active' | 'suspended' | 'expired';

export interface PracticeLicense {
  id: string;
  practice_name: string;
  contact_email: string;
  license_key: string;
  plan_tier: PlanTier;
  status: LicenseStatus;
  monthly_case_limit: number | null;
  max_practitioners: number;
  expires_at: string | null;
  issued_by: string | null;
  notes: string | null;
  created_at: string;
}

export interface PlanPreset {
  tier: PlanTier;
  label: string;
  badgeColor: string;
  priceZar: number;
  priceLabel: string;
  defaultMonthlyLimit: number | null;
  defaultPractitioners: number;
  defaultTrialDays: number | null;
  selfServeCheckout: boolean;
  description: string;
}

export const PLAN_PRESETS: Record<PlanTier, PlanPreset> = {
  FREE_STARTER: {
    tier: 'FREE_STARTER',
    label: 'Starter (Free)',
    badgeColor: 'bg-slate-800 text-slate-200 border-slate-600',
    priceZar: 0,
    priceLabel: 'R0 / mo',
    defaultMonthlyLimit: 15,
    defaultPractitioners: 1,
    defaultTrialDays: null,
    selfServeCheckout: false,
    description: '1 Practitioner • Capped at 15 cases per calendar month',
  },
  FREE_COMP: {
    tier: 'FREE_COMP',
    label: 'Honorary / Founding Membership',
    badgeColor: 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40',
    priceZar: 0,
    priceLabel: 'R0 / mo (Honorary)',
    defaultMonthlyLimit: null,
    defaultPractitioners: 3,
    defaultTrialDays: null,
    selfServeCheckout: false,
    description: 'Unlimited cases • Full Pro features waived for Founding Practices & KOLs',
  },
  PRO_TRIAL: {
    tier: 'PRO_TRIAL',
    label: 'Pro Trial (30 Days)',
    badgeColor: 'bg-amber-950/80 text-amber-300 border-amber-500/40',
    priceZar: 0,
    priceLabel: 'R0 (30-Day Trial)',
    defaultMonthlyLimit: null,
    defaultPractitioners: 1,
    defaultTrialDays: 30,
    selfServeCheckout: false,
    description: 'Unlimited cases for 30 days • Auto-falls back to 15-case Starter cap on expiry',
  },
  PRO_PAID: {
    tier: 'PRO_PAID',
    label: 'Pro Practitioner',
    badgeColor: 'bg-cyan-950/80 text-[#00C2D1] border-[#00C2D1]/40',
    priceZar: 495,
    priceLabel: 'R495 / mo',
    defaultMonthlyLimit: null,
    defaultPractitioners: 1,
    defaultTrialDays: null,
    selfServeCheckout: true,
    description: '1 Practitioner + 2 Admin seats • Unlimited cases, guardrails & PMS CSV export',
  },
  GROUP_PAID: {
    tier: 'GROUP_PAID',
    label: 'Practice Group',
    badgeColor: 'bg-indigo-950/80 text-indigo-300 border-indigo-500/40',
    priceZar: 1195,
    priceLabel: 'R1,195 / mo',
    defaultMonthlyLimit: null,
    defaultPractitioners: 5,
    defaultTrialDays: null,
    selfServeCheckout: true,
    description: 'Up to 5 Practitioners + 3 Admin seats • Shared directories & centralized queue',
  },
  BUREAU_STARTER: {
    tier: 'BUREAU_STARTER',
    label: 'Bureau Office Starter',
    badgeColor: 'bg-purple-950/80 text-purple-300 border-purple-500/40',
    priceZar: 1950,
    priceLabel: 'R1,950 / mo',
    defaultMonthlyLimit: null,
    defaultPractitioners: 5,
    defaultTrialDays: null,
    selfServeCheckout: true,
    description: 'Dedicated /queue tenant • Up to 5 ClinTechs + 3 Office Clerks',
  },
  BUREAU_SCALE: {
    tier: 'BUREAU_SCALE',
    label: 'Bureau Office Scale',
    badgeColor: 'bg-purple-950/80 text-purple-300 border-purple-500/40',
    priceZar: 3450,
    priceLabel: 'R3,450 / mo',
    defaultMonthlyLimit: null,
    defaultPractitioners: 15,
    defaultTrialDays: null,
    selfServeCheckout: true,
    description: 'Dedicated /queue tenant • Up to 15 ClinTechs + 10 Office Clerks',
  },
  BUREAU_PAID: {
    tier: 'BUREAU_PAID',
    label: 'Bureau Enterprise',
    badgeColor: 'bg-purple-950/80 text-purple-300 border-purple-500/40',
    priceZar: 5950,
    priceLabel: 'R5,950 / mo',
    defaultMonthlyLimit: null,
    defaultPractitioners: 35,
    defaultTrialDays: null,
    selfServeCheckout: true,
    description: 'Dedicated /queue tenant • Up to 35 ClinTechs + Unlimited Office Clerks',
  },
};

export function generateLicenseKey(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `MB-CTB-${block()}-${block()}`;
}

export function isHonoraryLicense(license: PracticeLicense | null): boolean {
  return Boolean(license && license.plan_tier === 'FREE_COMP' && license.status === 'active');
}

export function isLicenseExpired(license: PracticeLicense): boolean {
  // Honorary / Founding memberships never expire
  if (license.plan_tier === 'FREE_COMP' && license.status === 'active') return false;
  if (license.status === 'expired') return true;
  if (!license.expires_at) return false;
  return new Date(license.expires_at).getTime() < Date.now();
}

export function hasProFeatures(license: PracticeLicense | null): boolean {
  if (!license || license.status !== 'active') return false;
  if (license.plan_tier === 'FREE_COMP') return true;
  if (isLicenseExpired(license)) return false;
  return [
    'PRO_TRIAL',
    'PRO_PAID',
    'GROUP_PAID',
    'BUREAU_STARTER',
    'BUREAU_SCALE',
    'BUREAU_PAID',
  ].includes(license.plan_tier);
}

export function canInitiatePaidCheckout(license: PracticeLicense | null): boolean {
  // Prevent honorary founding practice from accidentally charging themselves
  if (isHonoraryLicense(license)) return false;
  return true;
}

export function getEffectiveMonthlyLimit(license: PracticeLicense | null): number | null {
  if (!license) return 15;
  if (license.status === 'suspended') return 0;
  if (isHonoraryLicense(license)) return null;
  if (isLicenseExpired(license)) {
    return license.plan_tier === 'PRO_TRIAL' ? 15 : 0;
  }
  return license.monthly_case_limit;
}

/**
 * Returns the ISO timestamp for the 1st of the current month at 00:00:00 SAST (+02:00),
 * matching PostgreSQL date_trunc('month', now() AT TIME ZONE 'Africa/Johannesburg').
 */
export function getSastMonthStartIso(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Johannesburg',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(now);

  const year = parts.find((p) => p.type === 'year')?.value ?? String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}-01T00:00:00+02:00`;
}