-- 012_billing_agent_nomination.sql
-- Allows providers (clients) to nominate or revoke a registered billing agent / company,
-- linking their live case database under POPIA Operator consent without exposing master keys.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bureau_nominated_at timestamptz,
  ADD COLUMN IF NOT EXISTS bureau_nomination_consent boolean NOT NULL DEFAULT false;

ALTER TABLE public.practice_licenses
  ADD COLUMN IF NOT EXISTS is_listed_directory boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS agent_city text;

-- Ensure solo starter/pro keys are not listed as public billing bureaus by default
UPDATE public.practice_licenses
SET is_listed_directory = CASE
  WHEN plan_tier IN ('BUREAU', 'ENTERPRISE') AND license_key <> 'MB-CTB-STARTER-FREE' THEN true
  ELSE false
END;

-- Update profile column guard so only service_role or vetted SECURITY DEFINER RPCs
-- (via transaction-local app.allow_profile_link = 'true') can update role or bureau_license_id.
CREATE OR REPLACE FUNCTION public.guard_profile_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF coalesce(current_setting('role', true), '') = 'service_role'
     OR coalesce(current_setting('app.allow_profile_link', true), '') = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Direct modification of role is not permitted.';
  END IF;

  IF NEW.bureau_license_id IS DISTINCT FROM OLD.bureau_license_id THEN
    RAISE EXCEPTION 'Use nominate_billing_agent or revoke_billing_agent to manage billing agent access.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_protected_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_protected_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_protected_columns();

-- Public directory RPC for authenticated providers: returns ONLY active, directory-listed
-- billing companies without leaking raw license_key or office_key secrets.
CREATE OR REPLACE FUNCTION public.list_registered_billing_agents()
RETURNS TABLE (
  id uuid,
  practice_name text,
  contact_email text,
  plan_tier text,
  agent_city text,
  key_hint text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  RETURN QUERY
  SELECT
    pl.id,
    pl.practice_name,
    pl.contact_email,
    pl.plan_tier,
    pl.agent_city,
    CASE
      WHEN length(pl.license_key) >= 8
        THEN left(pl.license_key, 7) || '••••' || right(pl.license_key, 4)
      ELSE 'MB-CTB-••••'
    END AS key_hint
  FROM public.practice_licenses pl
  WHERE pl.is_listed_directory = true
    AND pl.status = 'active'
    AND pl.license_key <> 'MB-CTB-STARTER-FREE'
    AND (pl.expires_at IS NULL OR pl.expires_at > now())
  ORDER BY pl.practice_name ASC;
END;
$$;

REVOKE ALL ON FUNCTION public.list_registered_billing_agents() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.list_registered_billing_agents() TO authenticated;

-- Nominate a billing company by UUID (from directory) OR by Bureau Key (MB-CTB-...) / Office Key (MB-OFC-...)
CREATE OR REPLACE FUNCTION public.nominate_billing_agent(
  p_agent_identifier text,
  p_consent boolean DEFAULT false,
  p_sync_open_cases boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_cleaned text := trim(coalesce(p_agent_identifier, ''));
  v_license public.practice_licenses%ROWTYPE;
  v_current_linked_count integer := 0;
  v_synced_cases integer := 0;
  v_now timestamptz := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT coalesce(p_consent, false) THEN
    RAISE EXCEPTION 'POPIA Operator authorisation consent is required before linking a billing company.';
  END IF;

  IF v_cleaned = '' THEN
    RAISE EXCEPTION 'Select a registered billing company or enter a valid Bureau / Agent code.';
  END IF;

  -- 1. Match by UUID (directory selection)
  IF v_cleaned ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT *
    INTO v_license
    FROM public.practice_licenses
    WHERE id = v_cleaned::uuid
      AND license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  -- 2. Match by master Bureau Licence Key (MB-CTB-...)
  IF v_license.id IS NULL THEN
    SELECT *
    INTO v_license
    FROM public.practice_licenses
    WHERE upper(license_key) = upper(v_cleaned)
      AND license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  -- 3. Match by Bureau Office / Agent Code (MB-OFC-...) if bureau_office_keys exists
  IF v_license.id IS NULL AND to_regclass('public.bureau_office_keys') IS NOT NULL THEN
    SELECT pl.*
    INTO v_license
    FROM public.bureau_office_keys bok
    JOIN public.practice_licenses pl ON pl.id = bok.license_id
    WHERE upper(bok.office_key) = upper(v_cleaned)
      AND pl.license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  IF v_license.id IS NULL THEN
    RAISE EXCEPTION 'Billing company or agent code not found. Verify the code with your billing agent.';
  END IF;

  IF v_license.status = 'suspended' THEN
    RAISE EXCEPTION 'This billing company licence is currently suspended.';
  END IF;

  IF v_license.expires_at IS NOT NULL AND v_license.expires_at <= v_now THEN
    RAISE EXCEPTION 'This billing company licence has expired.';
  END IF;

  -- Check practitioner seat limit (excluding current user if already linked)
  IF v_license.max_practitioners IS NOT NULL AND v_license.max_practitioners > 0 THEN
    SELECT count(*)
    INTO v_current_linked_count
    FROM public.profiles
    WHERE bureau_license_id = v_license.id
      AND role = 'client'
      AND id <> v_user_id;

    IF v_current_linked_count >= v_license.max_practitioners THEN
      RAISE EXCEPTION 'This billing company has reached its practitioner seat capacity (% seats).', v_license.max_practitioners;
    END IF;
  END IF;

  -- Authorize transaction-local profile update
  PERFORM set_config('app.allow_profile_link', 'true', true);

  UPDATE public.profiles
  SET
    bureau_license_id = v_license.id,
    bureau_nominated_at = v_now,
    bureau_nomination_consent = true,
    updated_at = v_now
  WHERE id = v_user_id;

  -- Optionally route existing unbilled/open cases to the newly nominated billing company
  IF coalesce(p_sync_open_cases, true) THEN
    UPDATE public.cases
    SET bureau_license_id = v_license.id
    WHERE client_id = v_user_id
      AND bureau_license_id IS NULL
      AND status IN ('SUBMITTED', 'QUERY', 'RESUBMITTED');

    GET DIAGNOSTICS v_synced_cases = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'id', v_license.id,
    'practice_name', v_license.practice_name,
    'contact_email', v_license.contact_email,
    'plan_tier', v_license.plan_tier,
    'agent_city', v_license.agent_city,
    'nominated_at', v_now,
    'synced_cases_count', v_synced_cases
  );
END;
$$;

REVOKE ALL ON FUNCTION public.nominate_billing_agent(text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.nominate_billing_agent(text, boolean, boolean) TO authenticated;

-- Revoke billing agent access cleanly while preserving historical billed audit trail
CREATE OR REPLACE FUNCTION public.revoke_billing_agent(
  p_unlink_open_cases boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_old_bureau_id uuid;
  v_unlinked_cases integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT bureau_license_id
  INTO v_old_bureau_id
  FROM public.profiles
  WHERE id = v_user_id;

  PERFORM set_config('app.allow_profile_link', 'true', true);

  UPDATE public.profiles
  SET
    bureau_license_id = NULL,
    bureau_nominated_at = NULL,
    bureau_nomination_consent = false,
    updated_at = now()
  WHERE id = v_user_id;

  IF coalesce(p_unlink_open_cases, false) AND v_old_bureau_id IS NOT NULL THEN
    UPDATE public.cases
    SET bureau_license_id = NULL
    WHERE client_id = v_user_id
      AND bureau_license_id = v_old_bureau_id
      AND status IN ('SUBMITTED', 'QUERY', 'RESUBMITTED');

    GET DIAGNOSTICS v_unlinked_cases = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'revoked', true,
    'unlinked_cases_count', v_unlinked_cases
  );
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_billing_agent(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_billing_agent(boolean) TO authenticated;

-- Allow linked clients to read basic metadata of their own nominated billing company
DROP POLICY IF EXISTS "practice_licenses_select_nominated_client" ON public.practice_licenses;
CREATE POLICY "practice_licenses_select_nominated_client"
ON public.practice_licenses
FOR SELECT
TO authenticated
USING (
  id IN (
    SELECT bureau_license_id
    FROM public.profiles
    WHERE id = auth.uid()
      AND bureau_license_id IS NOT NULL
  )
);