-- ============================================================================
-- ClinTechBills Migration 007
-- Fixes: office-role escalation, DB-enforced starter cap, activation RPC shape,
--        PayFast idempotency/renewals. Adds: client profile details,
--        practitioner snapshot on cases, bureau queue view, month-end reports.
--
-- ASSUMPTIONS (I could not read migrations 002/003, so check these first):
--   * helpers exist: is_admin(), is_office_or_admin(), current_user_bureau_id()
--   * profiles.role is TEXT ('client','office','staff','admin')
--   * cases has: client_id, bureau_license_id, license_id, status,
--     validation_status, created_at
--   * Postgres 15+ (Supabase default) for security_invoker views
-- Run in a staging project first.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Client (practitioner) details, so billing agents can tell ClinTechs apart
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS hpcsa_number text,
  ADD COLUMN IF NOT EXISTS alt_phone text,
  ADD COLUMN IF NOT EXISTS postal_address text,
  ADD COLUMN IF NOT EXISTS contact_email text;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_detail_lengths_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_detail_lengths_check CHECK (
    length(coalesce(title, '')) <= 40
    AND length(coalesce(hpcsa_number, '')) <= 40
    AND length(coalesce(alt_phone, '')) <= 40
    AND length(coalesce(postal_address, '')) <= 300
    AND length(coalesce(contact_email, '')) <= 200
    AND length(coalesce(full_name, '')) <= 160
    AND length(coalesce(practice_name, '')) <= 160
  );

-- Users may edit their own details but must not re-link themselves to a licence.
CREATE OR REPLACE FUNCTION public.guard_profile_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL
     AND current_setting('app.bypass_role_guard', true) IS DISTINCT FROM 'on'
     AND NOT public.is_admin()
     AND NEW.bureau_license_id IS DISTINCT FROM OLD.bureau_license_id THEN
    RAISE EXCEPTION 'Licence linking must go through the activation function.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_guard_protected ON public.profiles;
CREATE TRIGGER trg_profiles_guard_protected
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_profile_protected_columns();

-- ----------------------------------------------------------------------------
-- 2. Separate OFFICE key (fixes: any ClinTech with the shared key could
--    promote themselves to 'office' and read the whole bureau's data)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bureau_office_keys (
  license_id uuid PRIMARY KEY REFERENCES public.practice_licenses(id) ON DELETE CASCADE,
  office_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.bureau_office_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "office_keys_select_office_or_admin" ON public.bureau_office_keys;
CREATE POLICY "office_keys_select_office_or_admin"
ON public.bureau_office_keys
FOR SELECT TO authenticated
USING (
  public.is_admin()
  OR (public.is_office_or_admin() AND license_id = public.current_user_bureau_id())
);

GRANT SELECT ON TABLE public.bureau_office_keys TO authenticated;

CREATE OR REPLACE FUNCTION public.ensure_office_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.plan_tier IN ('BUREAU_STARTER','BUREAU_SCALE','BUREAU_PAID','FREE_COMP','GROUP_PAID') THEN
    INSERT INTO public.bureau_office_keys (license_id, office_key)
    VALUES (
      NEW.id,
      'MB-OFC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
    )
    ON CONFLICT (license_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_licenses_office_key ON public.practice_licenses;
CREATE TRIGGER trg_licenses_office_key
AFTER INSERT OR UPDATE OF plan_tier ON public.practice_licenses
FOR EACH ROW EXECUTE FUNCTION public.ensure_office_key();

-- Backfill existing bureau licences
INSERT INTO public.bureau_office_keys (license_id, office_key)
SELECT id, 'MB-OFC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
FROM public.practice_licenses
WHERE plan_tier IN ('BUREAU_STARTER','BUREAU_SCALE','BUREAU_PAID','FREE_COMP','GROUP_PAID')
ON CONFLICT (license_id) DO NOTHING;

-- Same RPC name/param so the app keeps working, but it now needs the OFFICE key,
-- and checks status + expiry.
CREATE OR REPLACE FUNCTION public.upgrade_to_office_with_bureau_key(p_license_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean TEXT := UPPER(TRIM(COALESCE(p_license_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
  v_current_role TEXT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF v_clean = '' THEN
    RAISE EXCEPTION 'Please enter your Bureau Office key (MB-OFC-...).';
  END IF;

  SELECT l.* INTO v_lic
  FROM public.practice_licenses l
  JOIN public.bureau_office_keys k ON k.license_id = l.id
  WHERE k.office_key = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Office key not found. Office access needs the MB-OFC key, not the practitioner licence key.';
  END IF;
  IF v_lic.status <> 'active' THEN
    RAISE EXCEPTION 'This licence is %; office access is unavailable.', v_lic.status;
  END IF;
  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at < now() THEN
    RAISE EXCEPTION 'This licence expired on %.', v_lic.expires_at::date;
  END IF;

  SELECT role INTO v_current_role FROM public.profiles WHERE id = v_uid;

  PERFORM set_config('app.bypass_role_guard', 'on', true);

  UPDATE public.profiles
  SET role = CASE WHEN v_current_role = 'admin' THEN 'admin' ELSE 'office' END,
      bureau_license_id = v_lic.id,
      practice_name = COALESCE(NULLIF(practice_name, ''), v_lic.practice_name),
      updated_at = now()
  WHERE id = v_uid;

  RETURN to_jsonb(v_lic);
END;
$$;

REVOKE ALL ON FUNCTION public.upgrade_to_office_with_bureau_key(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_to_office_with_bureau_key(TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. activate_license_by_key: merge 004 + 005 behaviour and return the FULL
--    licence row again (migration 005 dropped id/license_key/status/expires_at,
--    which useLicenseEntitlement.ts depends on)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_license_by_key(p_license_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := upper(trim(COALESCE(p_license_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
  v_seats integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;
  IF v_clean = '' THEN
    RAISE EXCEPTION 'Please enter a valid licence key';
  END IF;

  SELECT * INTO v_lic
  FROM public.practice_licenses
  WHERE upper(trim(license_key)) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Licence key not found. Check spelling or contact MediBurgh.';
  END IF;

  -- The free starter key is not bound to a profile
  IF v_lic.license_key = 'MB-CTB-STARTER-FREE' THEN
    RETURN to_jsonb(v_lic);
  END IF;

  IF lower(COALESCE(v_lic.status, '')) <> 'active' THEN
    RAISE EXCEPTION 'This licence is % and cannot be activated', v_lic.status;
  END IF;
  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at < now() THEN
    RAISE EXCEPTION 'This licence expired on %', v_lic.expires_at::date;
  END IF;

  IF v_lic.max_practitioners IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(v_lic.id::text));
    SELECT count(*) INTO v_seats
    FROM public.profiles
    WHERE bureau_license_id = v_lic.id
      AND id <> v_uid
      AND role = 'client';
    IF v_seats >= v_lic.max_practitioners THEN
      RAISE EXCEPTION 'Seat limit reached (% practitioners) for this licence', v_lic.max_practitioners;
    END IF;
  END IF;

  PERFORM set_config('app.bypass_role_guard', 'on', true);

  UPDATE public.profiles
  SET bureau_license_id = v_lic.id,
      practice_name = COALESCE(NULLIF(practice_name, ''), v_lic.practice_name),
      updated_at = now()
  WHERE id = v_uid;

  UPDATE public.cases
  SET bureau_license_id = v_lic.id,
      license_id = COALESCE(license_id, v_lic.id)
  WHERE client_id = v_uid
    AND bureau_license_id IS NULL;

  RETURN to_jsonb(v_lic);
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license_by_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_by_key(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Cases: practitioner snapshot + server-enforced ownership and caps
-- ----------------------------------------------------------------------------
ALTER TABLE public.cases
  ADD COLUMN IF NOT EXISTS practitioner_snapshot jsonb;

CREATE OR REPLACE FUNCTION public.stamp_case_bureau_and_enforce_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_profile_bureau uuid;
  v_lic public.practice_licenses%ROWTYPE;
  v_found boolean := false;
  v_use_starter boolean := false;
  v_limit integer;
  v_count integer;
  v_month_start timestamptz :=
    date_trunc('month', now() AT TIME ZONE 'Africa/Johannesburg') AT TIME ZONE 'Africa/Johannesburg';
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NOT NULL AND NOT v_is_admin THEN
      -- never trust client-supplied owner or routing
      NEW.client_id := v_uid;
      SELECT bureau_license_id INTO v_profile_bureau FROM public.profiles WHERE id = v_uid;
      NEW.bureau_license_id := v_profile_bureau;
      -- starter users have no bureau; keep pointing license_id at the starter row
      -- (the capture page sends it today)
      NEW.license_id := COALESCE(
        v_profile_bureau,
        (SELECT id FROM public.practice_licenses WHERE license_key = 'MB-CTB-STARTER-FREE')
      );
    ELSE
      IF NEW.client_id IS NULL THEN
        NEW.client_id := v_uid;
      END IF;
      SELECT bureau_license_id INTO v_profile_bureau FROM public.profiles WHERE id = NEW.client_id;
      NEW.bureau_license_id := COALESCE(NEW.bureau_license_id, NEW.license_id, v_profile_bureau);
      NEW.license_id := COALESCE(NEW.license_id, NEW.bureau_license_id);
    END IF;

    -- freeze who submitted this case (profile edits later don't rewrite history)
    SELECT jsonb_build_object(
             'full_name', full_name,
             'title', title,
             'practice_name', practice_name,
             'practice_number', practice_number,
             'hpcsa_number', hpcsa_number,
             'cellphone', cellphone,
             'alt_phone', alt_phone,
             'email', COALESCE(contact_email, email),
             'postal_address', postal_address,
             'default_facility', default_facility
           )
    INTO NEW.practitioner_snapshot
    FROM public.profiles
    WHERE id = NEW.client_id;

    PERFORM pg_advisory_xact_lock(
      hashtext(COALESCE(NEW.bureau_license_id::text, NEW.client_id::text))
    );

    IF NEW.bureau_license_id IS NOT NULL THEN
      SELECT * INTO v_lic FROM public.practice_licenses WHERE id = NEW.bureau_license_id;
      v_found := FOUND;
    END IF;

    IF v_found THEN
      IF lower(COALESCE(v_lic.status, '')) <> 'active' THEN
        RAISE EXCEPTION 'Practice licence is %; new cases cannot be submitted', v_lic.status;
      END IF;
      IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at < now() THEN
        IF v_lic.plan_tier = 'PRO_TRIAL' THEN
          v_use_starter := true;   -- expired trial falls back to the starter cap
        ELSE
          RAISE EXCEPTION 'Practice licence expired on %', v_lic.expires_at::date;
        END IF;
      ELSIF v_lic.monthly_case_limit IS NOT NULL THEN
        SELECT count(*) INTO v_count
        FROM public.cases
        WHERE bureau_license_id = NEW.bureau_license_id
          AND created_at >= v_month_start;
        IF v_count >= v_lic.monthly_case_limit THEN
          RAISE EXCEPTION 'Monthly case limit (% cases) reached for this licence tier', v_lic.monthly_case_limit;
        END IF;
      END IF;
    ELSE
      v_use_starter := true;       -- no licence linked = free starter
    END IF;

    IF v_use_starter THEN
      SELECT COALESCE(monthly_case_limit, 15) INTO v_limit
      FROM public.practice_licenses
      WHERE license_key = 'MB-CTB-STARTER-FREE';
      v_limit := COALESCE(v_limit, 15);

      SELECT count(*) INTO v_count
      FROM public.cases
      WHERE client_id = NEW.client_id
        AND created_at >= v_month_start;
      IF v_count >= v_limit THEN
        RAISE EXCEPTION 'Monthly Starter limit (% cases) reached. Upgrade to continue.', v_limit;
      END IF;
    END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    IF (NEW.client_id IS DISTINCT FROM OLD.client_id
        OR NEW.bureau_license_id IS DISTINCT FROM OLD.bureau_license_id
        OR NEW.license_id IS DISTINCT FROM OLD.license_id
        OR NEW.practitioner_snapshot IS DISTINCT FROM OLD.practitioner_snapshot)
       AND v_uid IS NOT NULL
       AND NOT v_is_admin
       AND current_setting('app.bypass_role_guard', true) IS DISTINCT FROM 'on' THEN
      RAISE EXCEPTION 'Case ownership and routing cannot be changed.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_stamp_bureau ON public.cases;
CREATE TRIGGER trg_cases_stamp_bureau
BEFORE INSERT OR UPDATE ON public.cases
FOR EACH ROW EXECUTE FUNCTION public.stamp_case_bureau_and_enforce_limit();

-- Longer case_ref suffix (5 hex chars collides at volume)
ALTER TABLE public.cases
  ALTER COLUMN case_ref SET DEFAULT
    ('CTB-' || to_char(now() AT TIME ZONE 'Africa/Johannesburg', 'YYMMDD') || '-' ||
     upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)));

-- ----------------------------------------------------------------------------
-- 5. Bureau queue view: each case shows WHO submitted it
--    (security_invoker = existing RLS on cases/profiles still applies)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.bureau_case_queue
WITH (security_invoker = true) AS
SELECT
  c.*,
  COALESCE(c.practitioner_snapshot->>'full_name', p.full_name)           AS practitioner_name,
  COALESCE(c.practitioner_snapshot->>'practice_name', p.practice_name)   AS practitioner_practice,
  COALESCE(c.practitioner_snapshot->>'practice_number', p.practice_number) AS practitioner_practice_no,
  COALESCE(c.practitioner_snapshot->>'hpcsa_number', p.hpcsa_number)     AS practitioner_hpcsa_no,
  COALESCE(c.practitioner_snapshot->>'cellphone', p.cellphone)           AS practitioner_cellphone,
  COALESCE(c.practitioner_snapshot->>'email', COALESCE(p.contact_email, p.email)) AS practitioner_email
FROM public.cases c
LEFT JOIN public.profiles p ON p.id = c.client_id;

GRANT SELECT ON public.bureau_case_queue TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. PayFast: idempotency + renewals (one row per PayFast payment; the
--    subscription token ties every monthly ITN to the same licence)
-- ----------------------------------------------------------------------------
ALTER TABLE public.practice_licenses
  ADD COLUMN IF NOT EXISTS payfast_token text;
CREATE UNIQUE INDEX IF NOT EXISTS practice_licenses_payfast_token_uidx
  ON public.practice_licenses (payfast_token) WHERE payfast_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.payfast_payments (
  pf_payment_id text PRIMARY KEY,
  license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  amount_gross numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.payfast_payments ENABLE ROW LEVEL SECURITY;  -- service role only

-- ----------------------------------------------------------------------------
-- 7. Month-end reports (client prepares and submits, bureau acknowledges).
--    All writes go through RPCs, so tables are read-only to the app.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.month_end_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  bureau_license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  period date NOT NULL CHECK (period = date_trunc('month', period)::date),
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','ACKNOWLEDGED')),
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  submitted_at timestamptz,
  acknowledged_by uuid REFERENCES public.profiles(id),
  acknowledged_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_id, period)
);

CREATE INDEX IF NOT EXISTS idx_month_end_reports_bureau ON public.month_end_reports (bureau_license_id, period);

ALTER TABLE public.month_end_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "mer_select" ON public.month_end_reports;
CREATE POLICY "mer_select"
ON public.month_end_reports
FOR SELECT TO authenticated
USING (
  client_id = auth.uid()
  OR public.is_admin()
  OR (public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id())
);

GRANT SELECT ON TABLE public.month_end_reports TO authenticated;

CREATE OR REPLACE FUNCTION public.generate_month_end_report(p_period date)
RETURNS public.month_end_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_period date := date_trunc('month', p_period)::date;
  v_start timestamptz;
  v_end timestamptz;
  v_bureau uuid;
  v_summary jsonb;
  v_row public.month_end_reports;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  v_start := v_period::timestamp AT TIME ZONE 'Africa/Johannesburg';
  v_end := (v_period + interval '1 month')::timestamp AT TIME ZONE 'Africa/Johannesburg';

  SELECT bureau_license_id INTO v_bureau FROM public.profiles WHERE id = v_uid;

  SELECT jsonb_build_object(
    'total_cases',
      (SELECT count(*) FROM public.cases
        WHERE client_id = v_uid AND created_at >= v_start AND created_at < v_end),
    'by_status',
      COALESCE((SELECT jsonb_object_agg(s, n) FROM (
        SELECT COALESCE(status, 'UNKNOWN') AS s, count(*) AS n
        FROM public.cases
        WHERE client_id = v_uid AND created_at >= v_start AND created_at < v_end
        GROUP BY 1) t), '{}'::jsonb),
    'by_validation',
      COALESCE((SELECT jsonb_object_agg(s, n) FROM (
        SELECT COALESCE(validation_status, 'UNKNOWN') AS s, count(*) AS n
        FROM public.cases
        WHERE client_id = v_uid AND created_at >= v_start AND created_at < v_end
        GROUP BY 1) t), '{}'::jsonb),
    'generated_at', now()
  ) INTO v_summary;

  INSERT INTO public.month_end_reports (client_id, bureau_license_id, period, summary)
  VALUES (v_uid, v_bureau, v_period, v_summary)
  ON CONFLICT (client_id, period) DO UPDATE
    SET summary = EXCLUDED.summary,
        bureau_license_id = EXCLUDED.bureau_license_id,
        updated_at = now()
    WHERE public.month_end_reports.status = 'DRAFT'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    SELECT * INTO v_row FROM public.month_end_reports
    WHERE client_id = v_uid AND period = v_period;
  END IF;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_month_end_report(p_report_id uuid)
RETURNS public.month_end_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.month_end_reports;
BEGIN
  UPDATE public.month_end_reports
  SET status = 'SUBMITTED', submitted_at = now(), updated_at = now()
  WHERE id = p_report_id AND client_id = auth.uid() AND status = 'DRAFT'
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found or already submitted.';
  END IF;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.acknowledge_month_end_report(p_report_id uuid)
RETURNS public.month_end_reports
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.month_end_reports;
BEGIN
  IF NOT public.is_office_or_admin() THEN
    RAISE EXCEPTION 'Only bureau office staff can acknowledge reports.';
  END IF;

  UPDATE public.month_end_reports
  SET status = 'ACKNOWLEDGED', acknowledged_by = auth.uid(),
      acknowledged_at = now(), updated_at = now()
  WHERE id = p_report_id
    AND status = 'SUBMITTED'
    AND (public.is_admin() OR bureau_license_id = public.current_user_bureau_id())
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Report not found, not submitted, or not in your bureau.';
  END IF;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.generate_month_end_report(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_month_end_report(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.acknowledge_month_end_report(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_month_end_report(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_month_end_report(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_month_end_report(uuid) TO authenticated;

COMMIT;