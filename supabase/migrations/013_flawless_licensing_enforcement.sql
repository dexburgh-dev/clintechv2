-- ============================================================================
-- Migration 013: Flawless Licensing, Honorary Comp Protection & SAST Quotas
-- Uses exact schema columns: profiles.bureau_license_id & cases.client_id
-- ============================================================================

-- 1. Idempotency log for PayFast ITN webhooks (prevents double-extensions on retries)
CREATE TABLE IF NOT EXISTS public.payfast_itn_events (
  pf_payment_id text PRIMARY KEY,
  m_payment_id text,
  payment_status text NOT NULL,
  amount_gross numeric(10, 2) NOT NULL,
  plan_tier text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  raw_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  processed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payfast_itn_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role full access on payfast_itn_events" ON public.payfast_itn_events;
CREATE POLICY "Service role full access on payfast_itn_events"
  ON public.payfast_itn_events
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 2. Normalize license keys & protect Honorary / Founding Memberships (FREE_COMP)
CREATE OR REPLACE FUNCTION public.normalize_practice_license()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.license_key := upper(trim(NEW.license_key));
  IF NEW.contact_email IS NOT NULL THEN
    NEW.contact_email := lower(trim(NEW.contact_email));
  END IF;

  -- Honorary / Founding Membership: never capped, never expires
  IF NEW.plan_tier = 'FREE_COMP' THEN
    NEW.monthly_case_limit := NULL;
    NEW.expires_at := NULL;
    IF NEW.status IS NULL OR NEW.status = 'expired' THEN
      NEW.status := 'active';
    END IF;
  END IF;

  -- Starter Free is always capped at 15 cases/month unless explicitly overridden
  IF NEW.plan_tier = 'FREE_STARTER' AND NEW.monthly_case_limit IS NULL THEN
    NEW.monthly_case_limit := 15;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_normalize_practice_license ON public.practice_licenses;
CREATE TRIGGER trg_normalize_practice_license
  BEFORE INSERT OR UPDATE ON public.practice_licenses
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_practice_license();

-- 3. Helper: Exact Pro / Paid / Honorary entitlement check via profiles.bureau_license_id
DROP FUNCTION IF EXISTS public.is_license_pro_entitled(uuid);
CREATE FUNCTION public.is_license_pro_entitled(p_license_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.practice_licenses pl
    WHERE pl.id = p_license_id
      AND pl.status = 'active'
      AND (
        pl.plan_tier = 'FREE_COMP'
        OR (
          pl.plan_tier IN ('PRO_PAID', 'GROUP_PAID', 'BUREAU_STARTER', 'BUREAU_SCALE', 'BUREAU_PAID', 'BUREAU', 'ENTERPRISE')
          AND (pl.expires_at IS NULL OR pl.expires_at > now())
        )
        OR (
          pl.plan_tier = 'PRO_TRIAL'
          AND pl.expires_at IS NOT NULL
          AND pl.expires_at > now()
        )
      )
  );
$$;

DROP FUNCTION IF EXISTS public.can_nominate_billing_agent(uuid);
CREATE FUNCTION public.can_nominate_billing_agent(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT public.is_license_pro_entitled(p.bureau_license_id)
      FROM public.profiles p
      WHERE p.id = p_user_id
    ),
    false
  );
$$;

-- 4. Server-side SAST monthly case quota enforcement on public.cases (uses client_id & bureau_license_id)
CREATE OR REPLACE FUNCTION public.enforce_monthly_case_quota()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_license public.practice_licenses%ROWTYPE;
  v_effective_limit integer;
  v_sast_month_start timestamptz;
  v_current_count integer;
BEGIN
  -- Locate practitioner's linked licence (personal or nominated bureau)
  SELECT pl.*
  INTO v_license
  FROM public.profiles p
  JOIN public.practice_licenses pl ON pl.id = p.bureau_license_id
  WHERE p.id = NEW.client_id;

  IF NOT FOUND THEN
    -- Unlinked new signup defaults to Starter Free (15 cases/month)
    v_effective_limit := 15;
  ELSE
    -- Ensure case inherits the practitioner's active bureau_license_id if not already set
    IF NEW.bureau_license_id IS NULL AND v_license.license_key <> 'MB-CTB-STARTER-FREE' THEN
      NEW.bureau_license_id := v_license.id;
    END IF;

    IF v_license.status = 'suspended' THEN
      RAISE EXCEPTION 'LICENSE_SUSPENDED: Your ClinTechBills licence is suspended. Contact MediBurgh support.'
        USING ERRCODE = 'P0001';
    ELSIF v_license.plan_tier = 'FREE_COMP' AND v_license.status = 'active' THEN
      -- Honorary founding membership: unlimited permanently
      RETURN NEW;
    ELSIF v_license.status = 'expired'
       OR (v_license.expires_at IS NOT NULL AND v_license.expires_at < now()) THEN
      IF v_license.plan_tier = 'PRO_TRIAL' THEN
        v_effective_limit := 15;
      ELSE
        RAISE EXCEPTION 'LICENSE_EXPIRED: Your subscription has expired. Renew in Billing to log new cases.'
          USING ERRCODE = 'P0001';
      END IF;
    ELSE
      v_effective_limit := v_license.monthly_case_limit;
    END IF;
  END IF;

  -- NULL limit = unlimited paid/comp/bureau plan
  IF v_effective_limit IS NULL THEN
    RETURN NEW;
  END IF;

  -- Start of current calendar month in South Africa Standard Time (Africa/Johannesburg, UTC+2)
  v_sast_month_start := (date_trunc('month', now() AT TIME ZONE 'Africa/Johannesburg') AT TIME ZONE 'Africa/Johannesburg');

  SELECT count(*)::integer
  INTO v_current_count
  FROM public.cases c
  WHERE c.client_id = NEW.client_id
    AND c.created_at >= v_sast_month_start;

  IF v_current_count >= v_effective_limit THEN
    RAISE EXCEPTION 'MONTHLY_CASE_LIMIT_REACHED: You have reached your % monthly case limit. Upgrade to Pro Practitioner (R495/mo) for unlimited submissions.', v_effective_limit
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_monthly_case_quota ON public.cases;
CREATE TRIGGER trg_enforce_monthly_case_quota
  BEFORE INSERT ON public.cases
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_monthly_case_quota();

-- 5. Drop old signature first, then recreate atomic key activation RPC returning practice_licenses
DROP FUNCTION IF EXISTS public.activate_license_by_key(text);

CREATE FUNCTION public.activate_license_by_key(
  p_license_key text
)
RETURNS public.practice_licenses
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_clean_key text := upper(trim(coalesce(p_license_key, '')));
  v_license public.practice_licenses%ROWTYPE;
  v_active_seats integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF length(v_clean_key) < 8 THEN
    RAISE EXCEPTION 'Enter a valid MediBurgh licence key (e.g. MB-CTB-XXXX-XXXX).';
  END IF;

  SELECT *
  INTO v_license
  FROM public.practice_licenses
  WHERE upper(license_key) = v_clean_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Licence key not found. Check spelling or contact MediBurgh.';
  END IF;

  IF v_license.status = 'suspended' THEN
    RAISE EXCEPTION 'This licence key has been suspended.';
  END IF;

  IF v_license.plan_tier <> 'FREE_COMP'
     AND (v_license.status = 'expired' OR (v_license.expires_at IS NOT NULL AND v_license.expires_at < now())) THEN
    RAISE EXCEPTION 'This licence key has expired.';
  END IF;

  -- Enforce practitioner seat limit (excluding current user if already linked)
  IF v_license.license_key <> 'MB-CTB-STARTER-FREE' AND v_license.max_practitioners IS NOT NULL THEN
    SELECT count(*)::integer
    INTO v_active_seats
    FROM public.profiles
    WHERE bureau_license_id = v_license.id
      AND role = 'client'
      AND id <> v_user_id;

    IF v_active_seats >= v_license.max_practitioners THEN
      RAISE EXCEPTION 'All % practitioner seat(s) on this licence are already in use.', v_license.max_practitioners;
    END IF;
  END IF;

  -- Authorize transaction-local profile update past guard_profile_protected_columns()
  PERFORM set_config('app.allow_profile_link', 'true', true);

  UPDATE public.profiles
  SET bureau_license_id = v_license.id,
      updated_at = now()
  WHERE id = v_user_id;

  RETURN v_license;
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license_by_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_by_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_license_pro_entitled(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_nominate_billing_agent(uuid) TO authenticated;