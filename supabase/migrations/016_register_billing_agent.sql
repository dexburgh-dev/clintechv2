-- 016_register_billing_agent.sql
-- Lets providers register a private billing agent / bureau directly under their
-- Practice Details, atomically creating the BUREAU_STARTER licence, generating its
-- MB-OFC-... desk key, linking profiles.bureau_license_id under POPIA consent,
-- and routing unbilled open cases while preserving the provider's case quota.

ALTER TABLE public.practice_licenses
  ADD COLUMN IF NOT EXISTS registered_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agent_contact_name text,
  ADD COLUMN IF NOT EXISTS agent_phone text,
  ADD COLUMN IF NOT EXISTS agent_registration_no text,
  ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS notes text;

-- Atomic RPC: Practice Details (Step 1) -> Create Private Bureau -> Generate MB-OFC Key
-- -> Link Provider Profile -> Route Open Cases (Step 2)
CREATE OR REPLACE FUNCTION public.register_and_link_billing_agent(
  p_bureau_name text,
  p_contact_email text,
  p_contact_name text DEFAULT NULL,
  p_contact_phone text DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_registration_no text DEFAULT NULL,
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
  v_now timestamptz := now();
  v_profile public.profiles%ROWTYPE;
  v_prev_lic public.practice_licenses%ROWTYPE;
  v_new_lic public.practice_licenses%ROWTYPE;

  v_clean_name text := trim(coalesce(p_bureau_name, ''));
  v_clean_email text := lower(trim(coalesce(p_contact_email, '')));
  v_clean_contact text := trim(coalesce(p_contact_name, ''));
  v_clean_phone text := trim(coalesce(p_contact_phone, ''));
  v_clean_city text := trim(coalesce(p_city, ''));
  v_clean_reg_no text := trim(coalesce(p_registration_no, ''));

  v_unverified_count integer := 0;
  v_starter_limit integer := 15;
  v_inherited_limit integer := 15;
  v_inherited_expiry timestamptz := NULL;
  v_inherited_source text := 'STARTER_DEFAULT';
  v_license_key text;
  v_office_key text;
  v_synced_cases integer := 0;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF NOT coalesce(p_consent, false) THEN
    RAISE EXCEPTION 'POPIA Operator authorisation consent is required before creating and linking a billing agent.';
  END IF;

  IF length(v_clean_name) < 2 THEN
    RAISE EXCEPTION 'Enter the billing agent or bureau name (at least 2 characters).';
  END IF;

  IF v_clean_email = '' OR v_clean_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Enter a valid billing email address for the agent or bureau.';
  END IF;

  -- Step 1: Verify provider profile & Practice Details exist first
  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_user_id;

  IF NOT FOUND OR coalesce(trim(v_profile.full_name), '') = '' OR coalesce(trim(v_profile.practice_name), '') = '' THEN
    RAISE EXCEPTION 'Complete and save Step 1 (Full Name and Practice Name under Practice Details) before registering a billing agent.';
  END IF;

  -- Prevent duplicate active self-registered bureau email by the same provider
  IF EXISTS (
    SELECT 1
    FROM public.practice_licenses
    WHERE registered_by_user_id = v_user_id
      AND lower(coalesce(contact_email, '')) = v_clean_email
      AND lower(coalesce(status, '')) = 'active'
  ) THEN
    RAISE EXCEPTION 'You already registered a billing bureau with email %. Use the bureau code tab to re-link or edit it via MediBurgh Support.', v_clean_email;
  END IF;

  -- Cap unverified self-registrations per provider to prevent spam
  SELECT count(*)
  INTO v_unverified_count
  FROM public.practice_licenses
  WHERE registered_by_user_id = v_user_id
    AND is_verified = false;

  IF v_unverified_count >= 3 THEN
    RAISE EXCEPTION 'You have reached the limit of 3 self-registered billing bureaus pending verification. Contact MediBurgh Support to add another.';
  END IF;

  -- Look up Starter Free monthly cap fallback
  SELECT coalesce(monthly_case_limit, 15)
  INTO v_starter_limit
  FROM public.practice_licenses
  WHERE license_key = 'MB-CTB-STARTER-FREE'
  LIMIT 1;

  IF v_starter_limit IS NULL THEN
    v_starter_limit := 15;
  END IF;

  -- Preserve provider's current case quota (prevents free-tier paywall bypass AND protects paid/comp users)
  IF v_profile.bureau_license_id IS NOT NULL THEN
    SELECT *
    INTO v_prev_lic
    FROM public.practice_licenses
    WHERE id = v_profile.bureau_license_id;

    IF FOUND
      AND lower(coalesce(v_prev_lic.status, '')) = 'active'
      AND (v_prev_lic.expires_at IS NULL OR v_prev_lic.expires_at > v_now)
      AND v_prev_lic.license_key <> 'MB-CTB-STARTER-FREE'
      AND upper(coalesce(v_prev_lic.plan_tier, '')) NOT IN ('FREE_STARTER', 'SOLO_STARTER')
    THEN
      v_inherited_limit := v_prev_lic.monthly_case_limit; -- NULL stays unlimited if already entitled
      v_inherited_expiry := v_prev_lic.expires_at;
      v_inherited_source := upper(coalesce(v_prev_lic.plan_tier, 'LINKED'));
    ELSE
      v_inherited_limit := v_starter_limit;
      v_inherited_expiry := NULL;
      v_inherited_source := 'STARTER_DEFAULT';
    END IF;
  ELSE
    v_inherited_limit := v_starter_limit;
    v_inherited_expiry := NULL;
    v_inherited_source := 'STARTER_DEFAULT';
  END IF;

  -- Step 2: Create private unverified BUREAU_STARTER workspace (1 practitioner seat until verified)
  v_license_key := 'MB-CTB-AGT-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  INSERT INTO public.practice_licenses (
    license_key,
    plan_tier,
    status,
    practice_name,
    contact_email,
    agent_city,
    is_listed_directory,
    is_verified,
    registered_by_user_id,
    agent_contact_name,
    agent_phone,
    agent_registration_no,
    max_practitioners,
    monthly_case_limit,
    expires_at,
    notes
  )
  VALUES (
    v_license_key,
    'BUREAU_STARTER',
    'active',
    v_clean_name,
    v_clean_email,
    nullif(v_clean_city, ''),
    false,
    false,
    v_user_id,
    nullif(v_clean_contact, ''),
    nullif(v_clean_phone, ''),
    nullif(v_clean_reg_no, ''),
    1,
    v_inherited_limit,
    v_inherited_expiry,
    format(
      'Self-registered under %s (BHF: %s) by %s. Quota source: %s. Pending admin verification.',
      coalesce(nullif(v_profile.practice_name, ''), 'Practice'),
      coalesce(nullif(v_profile.practice_number, ''), 'N/A'),
      coalesce(nullif(v_profile.full_name, ''), v_user_id::text),
      v_inherited_source
    )
  )
  RETURNING * INTO v_new_lic;

  -- Step 3: Read auto-generated MB-OFC-... desk key from trigger trg_licenses_office_key
  SELECT office_key
  INTO v_office_key
  FROM public.bureau_office_keys
  WHERE license_id = v_new_lic.id
  LIMIT 1;

  IF v_office_key IS NULL THEN
    INSERT INTO public.bureau_office_keys (license_id, office_key)
    VALUES (
      v_new_lic.id,
      'MB-OFC-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12))
    )
    ON CONFLICT (license_id) DO NOTHING
    RETURNING office_key INTO v_office_key;

    IF v_office_key IS NULL THEN
      SELECT office_key INTO v_office_key
      FROM public.bureau_office_keys
      WHERE license_id = v_new_lic.id
      LIMIT 1;
    END IF;
  END IF;

  -- Step 4: Link provider's profile to the newly created bureau (role stays untouched)
  PERFORM set_config('app.allow_profile_link', 'true', true);
  PERFORM set_config('app.bypass_role_guard', 'on', true);

  UPDATE public.profiles
  SET
    bureau_license_id = v_new_lic.id,
    bureau_nominated_at = v_now,
    bureau_nomination_consent = true,
    updated_at = v_now
  WHERE id = v_user_id;

  -- Step 5: Route existing unbilled open cases to the new bureau
  IF coalesce(p_sync_open_cases, true) THEN
    UPDATE public.cases
    SET bureau_license_id = v_new_lic.id
    WHERE client_id = v_user_id
      AND bureau_license_id IS NULL
      AND status IN ('SUBMITTED', 'QUERY', 'RESUBMITTED');

    GET DIAGNOSTICS v_synced_cases = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'id', v_new_lic.id,
    'practice_name', v_new_lic.practice_name,
    'contact_email', v_new_lic.contact_email,
    'plan_tier', v_new_lic.plan_tier,
    'agent_city', v_new_lic.agent_city,
    'agent_contact_name', v_new_lic.agent_contact_name,
    'agent_phone', v_new_lic.agent_phone,
    'agent_registration_no', v_new_lic.agent_registration_no,
    'is_verified', false,
    'is_self_registered', true,
    'nominated_at', v_now,
    'office_key', v_office_key,
    'synced_cases_count', v_synced_cases,
    'monthly_case_limit', v_new_lic.monthly_case_limit
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_and_link_billing_agent(text, text, text, text, text, text, boolean, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.register_and_link_billing_agent(text, text, text, text, text, text, boolean, boolean) TO authenticated;

-- Lets ONLY the provider who self-registered their currently linked bureau retrieve its MB-OFC invite key
CREATE OR REPLACE FUNCTION public.get_my_registered_bureau_office_key()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_row record;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT
    pl.id,
    pl.practice_name,
    pl.contact_email,
    pl.agent_city,
    pl.agent_contact_name,
    pl.agent_phone,
    pl.is_verified,
    bok.office_key
  INTO v_row
  FROM public.profiles p
  JOIN public.practice_licenses pl ON pl.id = p.bureau_license_id
  LEFT JOIN public.bureau_office_keys bok ON bok.license_id = pl.id
  WHERE p.id = v_user_id
    AND pl.registered_by_user_id = v_user_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'practice_name', v_row.practice_name,
    'contact_email', v_row.contact_email,
    'agent_city', v_row.agent_city,
    'agent_contact_name', v_row.agent_contact_name,
    'agent_phone', v_row.agent_phone,
    'is_verified', coalesce(v_row.is_verified, false),
    'office_key', v_row.office_key
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_registered_bureau_office_key() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_my_registered_bureau_office_key() TO authenticated;

NOTIFY pgrst, 'reload schema';