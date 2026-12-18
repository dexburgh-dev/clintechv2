BEGIN;

-- 1. Ensure updated_at helper exists with locked search_path
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  NEW.updated_at = pg_catalog.now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS profiles_set_updated_at ON public.profiles;
CREATE TRIGGER profiles_set_updated_at
BEFORE UPDATE ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION public.set_updated_at();

-- 2. Drop the redundant role trigger that ignores RPC bypass flags
DROP TRIGGER IF EXISTS trg_prevent_non_admin_role_change ON public.profiles;

-- 3. Add missing shared practice columns onto public.practice_licenses
ALTER TABLE public.practice_licenses
  ADD COLUMN IF NOT EXISTS bhf_practice_no text,
  ADD COLUMN IF NOT EXISTS default_facility text,
  ADD COLUMN IF NOT EXISTS postal_address text,
  ADD COLUMN IF NOT EXISTS alt_phone text,
  ADD COLUMN IF NOT EXISTS capture_field_prefs jsonb;

-- 4. Non-destructive backfill from existing non-starter licence owners
UPDATE public.practice_licenses pl
SET
  bhf_practice_no = coalesce(
    nullif(trim(pl.bhf_practice_no), ''),
    nullif(trim(p.practice_number), ''),
    nullif(trim(p.bhf_practice_no), '')
  ),
  default_facility = coalesce(
    nullif(trim(pl.default_facility), ''),
    nullif(trim(p.default_facility), '')
  ),
  postal_address = coalesce(
    nullif(trim(pl.postal_address), ''),
    nullif(trim(p.postal_address), '')
  ),
  alt_phone = coalesce(
    nullif(trim(pl.alt_phone), ''),
    nullif(trim(p.alt_phone), '')
  ),
  agent_phone = coalesce(
    nullif(trim(pl.agent_phone), ''),
    nullif(trim(p.cellphone), ''),
    nullif(trim(p.contact_phone), '')
  ),
  contact_email = coalesce(
    nullif(trim(pl.contact_email), ''),
    nullif(trim(p.contact_email), ''),
    nullif(trim(p.email), '')
  ),
  capture_field_prefs = coalesce(pl.capture_field_prefs, p.capture_field_prefs),
  updated_at = now()
FROM public.profiles p
WHERE pl.registered_by_user_id = p.id
  AND upper(coalesce(pl.license_key, '')) <> 'MB-CTB-STARTER-FREE';

-- 5. Recreate role RPCs dynamically matched to public.profiles.role column type
DO $$
DECLARE
  v_role_udt text;
  v_role_type text;
  v_office_expr text;
  v_client_expr text;
  v_sql text;
BEGIN
  SELECT c.udt_name
  INTO v_role_udt
  FROM information_schema.columns c
  WHERE c.table_schema = 'public'
    AND c.table_name = 'profiles'
    AND c.column_name = 'role';

  IF v_role_udt IS NULL THEN
    RAISE EXCEPTION 'Column public.profiles.role not found.';
  END IF;

  IF v_role_udt IN ('text', 'varchar') THEN
    v_role_type := 'text';
    v_office_expr := quote_literal('office');
    v_client_expr := quote_literal('client');
  ELSE
    v_role_type := format('public.%I', v_role_udt);
    v_office_expr := format('%L::public.%I', 'office', v_role_udt);
    v_client_expr := format('%L::public.%I', 'client', v_role_udt);
  END IF;

  -- upgrade_to_office_with_bureau_key: bypass flags + sync setup_account_type + preserve admin/staff
  v_sql := $tpl$
CREATE OR REPLACE FUNCTION public.upgrade_to_office_with_bureau_key(p_office_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_key text := upper(trim(coalesce(p_office_key, '')));
  v_rec record;
  v_email text;
  v_full_name text;
  v_next_role text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'You must be signed in to activate a bureau office key.';
  END IF;

  IF v_clean_key = '' THEN
    RAISE EXCEPTION 'Please enter a valid bureau office key (MB-OFC-...).';
  END IF;

  SELECT
    bok.office_key,
    pl.id AS license_id,
    pl.practice_name,
    pl.status,
    pl.expires_at
  INTO v_rec
  FROM public.bureau_office_keys bok
  JOIN public.practice_licenses pl ON pl.id = bok.license_id
  WHERE upper(trim(bok.office_key)) = v_clean_key
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid bureau office key (%). Check the key and try again.', v_clean_key;
  END IF;

  IF upper(coalesce(v_rec.status, '')) <> 'ACTIVE' THEN
    RAISE EXCEPTION 'This bureau licence is currently %.', v_rec.status;
  END IF;

  IF v_rec.expires_at IS NOT NULL AND v_rec.expires_at <= now() THEN
    RAISE EXCEPTION 'This bureau licence expired on %.', v_rec.expires_at::date;
  END IF;

  SELECT
    u.email,
    coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1))
  INTO v_email, v_full_name
  FROM auth.users u
  WHERE u.id = v_uid;

  PERFORM set_config('app.allow_profile_link', 'true', true);
  PERFORM set_config('app.bypass_role_guard', 'on', true);

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    role,
    setup_account_type,
    bureau_license_id,
    practice_name,
    updated_at
  )
  VALUES (
    v_uid,
    v_email,
    v_full_name,
    __OFFICE_ROLE__,
    'office_admin',
    v_rec.license_id,
    v_rec.practice_name,
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    role = CASE
      WHEN public.profiles.role::text IN ('admin', 'staff') THEN public.profiles.role
      ELSE __OFFICE_ROLE__
    END,
    setup_account_type = 'office_admin',
    bureau_license_id = v_rec.license_id,
    practice_name = coalesce(nullif(public.profiles.practice_name, ''), v_rec.practice_name),
    updated_at = now();

  SELECT role::text INTO v_next_role FROM public.profiles WHERE id = v_uid;

  UPDATE auth.users
  SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('role', v_next_role)
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'license_id', v_rec.license_id,
    'practice_name', v_rec.practice_name,
    'office_key', v_rec.office_key,
    'role', v_next_role
  );
END;
$fn$;
$tpl$;

  v_sql := replace(replace(v_sql, '__OFFICE_ROLE__', v_office_expr), '__CLIENT_ROLE__', v_client_expr);
  EXECUTE v_sql;

  -- set_practice_account_type: explicit type-safe assignment matched to profiles.role
  v_sql := $tpl$
CREATE OR REPLACE FUNCTION public.set_practice_account_type(p_account_type text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := lower(trim(coalesce(p_account_type, '')));
  v_target_role __ROLE_TYPE__;
  v_profile public.profiles%ROWTYPE;
  v_lic public.practice_licenses%ROWTYPE;
  v_clear_starter boolean := false;
  v_email text;
  v_full_name text;
  v_next_role text;
  v_next_bureau_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean NOT IN ('practitioner', 'office_admin') THEN
    RAISE EXCEPTION 'Invalid account type. Choose practitioner or office_admin.';
  END IF;

  v_target_role := CASE
    WHEN v_clean = 'office_admin' THEN __OFFICE_ROLE__
    ELSE __CLIENT_ROLE__
  END;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  PERFORM set_config('app.allow_profile_link', 'true', true);
  PERFORM set_config('app.bypass_role_guard', 'on', true);

  IF NOT FOUND THEN
    SELECT
      u.email,
      coalesce(u.raw_user_meta_data ->> 'full_name', split_part(u.email, '@', 1))
    INTO v_email, v_full_name
    FROM auth.users u
    WHERE u.id = v_uid;

    INSERT INTO public.profiles (
      id, email, full_name, role, setup_account_type, updated_at
    )
    VALUES (
      v_uid,
      v_email,
      v_full_name,
      v_target_role,
      v_clean,
      now()
    );

    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
      || jsonb_build_object('role', v_target_role::text)
    WHERE id = v_uid;

    RETURN jsonb_build_object(
      'role', v_target_role::text,
      'setup_account_type', v_clean,
      'bureau_license_id', NULL
    );
  END IF;

  IF v_profile.role::text IN ('admin', 'staff') THEN
    RETURN jsonb_build_object(
      'role', v_profile.role::text,
      'setup_account_type', v_profile.setup_account_type,
      'bureau_license_id', v_profile.bureau_license_id
    );
  END IF;

  IF (
    (v_clean = 'office_admin' AND v_profile.role::text <> 'office')
    OR (v_clean = 'practitioner' AND v_profile.role::text <> 'client')
  ) AND v_profile.bureau_license_id IS NOT NULL THEN
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE id = v_profile.bureau_license_id;

    IF FOUND THEN
      IF upper(coalesce(v_lic.license_key, '')) = 'MB-CTB-STARTER-FREE' AND v_clean = 'office_admin' THEN
        v_clear_starter := true;
      ELSIF v_lic.registered_by_user_id IS DISTINCT FROM v_uid THEN
        IF v_clean = 'office_admin' THEN
          RAISE EXCEPTION 'This account is linked to % as a practitioner. Enter its MB-OFC-... Office Key on /queue to upgrade to Office Admin, or revoke the link first.', coalesce(v_lic.practice_name, 'a billing bureau');
        ELSE
          RAISE EXCEPTION 'This account is linked to % as an Office Admin. Unlink it first or contact MediBurgh Support to switch to Medical Practitioner.', coalesce(v_lic.practice_name, 'a billing bureau');
        END IF;
      END IF;
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    role = v_target_role,
    setup_account_type = v_clean,
    bureau_license_id = CASE
      WHEN v_clear_starter THEN NULL
      ELSE bureau_license_id
    END,
    updated_at = now()
  WHERE id = v_uid
  RETURNING role::text, bureau_license_id
  INTO v_next_role, v_next_bureau_id;

  UPDATE auth.users
  SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
    || jsonb_build_object('role', v_next_role)
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'role', v_next_role,
    'setup_account_type', v_clean,
    'bureau_license_id', v_next_bureau_id
  );
END;
$fn$;
$tpl$;

  v_sql := replace(
    replace(
      replace(v_sql, '__ROLE_TYPE__', v_role_type),
      '__OFFICE_ROLE__',
      v_office_expr
    ),
    '__CLIENT_ROLE__',
    v_client_expr
  );
  EXECUTE v_sql;
END $$;

-- 6. Shared practice backend read RPC (never exposes payfast_token or full paid keys)
CREATE OR REPLACE FUNCTION public.get_shared_practice_settings()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_lic public.practice_licenses%ROWTYPE;
  v_is_starter boolean := false;
  v_is_owner boolean := false;
  v_can_edit boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_profile.bureau_license_id IS NOT NULL THEN
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE id = v_profile.bureau_license_id
    LIMIT 1;
  ELSE
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE registered_by_user_id = v_uid
      AND upper(coalesce(license_key, '')) <> 'MB-CTB-STARTER-FREE'
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  v_is_starter := upper(coalesce(v_lic.license_key, '')) = 'MB-CTB-STARTER-FREE';
  v_is_owner := v_lic.registered_by_user_id IS NOT DISTINCT FROM v_uid;
  v_can_edit := (NOT v_is_starter) AND (
    public.is_admin()
    OR v_is_owner
    OR lower(coalesce(v_profile.role::text, '')) IN ('office', 'staff')
  );

  RETURN jsonb_build_object(
    'license_id', v_lic.id,
    'license_key_masked', CASE
      WHEN v_is_starter THEN 'MB-CTB-STARTER-FREE'
      ELSE left(coalesce(v_lic.license_key, ''), 10) || '****'
    END,
    'is_starter', v_is_starter,
    'is_owner', v_is_owner,
    'can_edit', v_can_edit,
    'practice_name', coalesce(v_lic.practice_name, ''),
    'bhf_practice_no', coalesce(v_lic.bhf_practice_no, ''),
    'default_facility', coalesce(v_lic.default_facility, ''),
    'contact_email', coalesce(v_lic.contact_email, ''),
    'agent_phone', coalesce(v_lic.agent_phone, ''),
    'alt_phone', coalesce(v_lic.alt_phone, ''),
    'postal_address', coalesce(v_lic.postal_address, ''),
    'agent_contact_name', coalesce(v_lic.agent_contact_name, ''),
    'agent_registration_no', coalesce(v_lic.agent_registration_no, ''),
    'agent_city', coalesce(v_lic.agent_city, ''),
    'capture_field_prefs', v_lic.capture_field_prefs,
    'updated_at', v_lic.updated_at
  );
END;
$fn$;

-- 7. Shared practice backend save RPC (owner / office / staff / admin only; skips starter key)
CREATE OR REPLACE FUNCTION public.save_shared_practice_settings(
  p_practice_name text DEFAULT NULL,
  p_bhf_practice_no text DEFAULT NULL,
  p_default_facility text DEFAULT NULL,
  p_contact_email text DEFAULT NULL,
  p_agent_phone text DEFAULT NULL,
  p_alt_phone text DEFAULT NULL,
  p_postal_address text DEFAULT NULL,
  p_capture_field_prefs jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $fn$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_lic public.practice_licenses%ROWTYPE;
  v_is_starter boolean := false;
  v_is_owner boolean := false;
  v_can_edit boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'profile_not_found');
  END IF;

  IF v_profile.bureau_license_id IS NOT NULL THEN
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE id = v_profile.bureau_license_id
    LIMIT 1;
  ELSE
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE registered_by_user_id = v_uid
      AND upper(coalesce(license_key, '')) <> 'MB-CTB-STARTER-FREE'
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'no_linked_license');
  END IF;

  v_is_starter := upper(coalesce(v_lic.license_key, '')) = 'MB-CTB-STARTER-FREE';
  IF v_is_starter THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'starter_key_not_shared');
  END IF;

  v_is_owner := v_lic.registered_by_user_id IS NOT DISTINCT FROM v_uid;
  v_can_edit := public.is_admin()
    OR v_is_owner
    OR lower(coalesce(v_profile.role::text, '')) IN ('office', 'staff');

  IF NOT v_can_edit THEN
    RETURN jsonb_build_object('saved', false, 'reason', 'read_only_member');
  END IF;

  UPDATE public.practice_licenses
  SET
    practice_name = CASE
      WHEN p_practice_name IS NOT NULL AND trim(p_practice_name) <> '' THEN trim(p_practice_name)
      ELSE practice_name
    END,
    bhf_practice_no = CASE
      WHEN p_bhf_practice_no IS NOT NULL THEN nullif(trim(p_bhf_practice_no), '')
      ELSE bhf_practice_no
    END,
    default_facility = CASE
      WHEN p_default_facility IS NOT NULL THEN nullif(trim(p_default_facility), '')
      ELSE default_facility
    END,
    contact_email = CASE
      WHEN p_contact_email IS NOT NULL AND trim(p_contact_email) <> '' THEN trim(p_contact_email)
      ELSE contact_email
    END,
    agent_phone = CASE
      WHEN p_agent_phone IS NOT NULL AND trim(p_agent_phone) <> '' THEN trim(p_agent_phone)
      ELSE agent_phone
    END,
    alt_phone = CASE
      WHEN p_alt_phone IS NOT NULL THEN nullif(trim(p_alt_phone), '')
      ELSE alt_phone
    END,
    postal_address = CASE
      WHEN p_postal_address IS NOT NULL THEN nullif(trim(p_postal_address), '')
      ELSE postal_address
    END,
    capture_field_prefs = coalesce(p_capture_field_prefs, capture_field_prefs),
    updated_at = now()
  WHERE id = v_lic.id;

  RETURN jsonb_build_object(
    'saved', true,
    'license_id', v_lic.id,
    'practice_name', coalesce(nullif(trim(p_practice_name), ''), v_lic.practice_name)
  );
END;
$fn$;

-- 8. Explicit RPC permissions
REVOKE ALL ON FUNCTION public.get_shared_practice_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shared_practice_settings() TO authenticated;

REVOKE ALL ON FUNCTION public.save_shared_practice_settings(text, text, text, text, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_shared_practice_settings(text, text, text, text, text, text, text, jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.upgrade_to_office_with_bureau_key(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upgrade_to_office_with_bureau_key(text) TO authenticated;

REVOKE ALL ON FUNCTION public.set_practice_account_type(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_practice_account_type(text) TO authenticated;

COMMIT;

-- Verification summary (confirm PASS across all rows)
SELECT 'trigger' AS check_type, t.tgname AS name, 'ACTIVE' AS status
FROM pg_trigger t
JOIN pg_class c ON c.oid = t.tgrelid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname = 'profiles'
  AND NOT t.tgisinternal
UNION ALL
SELECT 'column_type', 'profiles.role', c.udt_name
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'profiles'
  AND c.column_name = 'role'
UNION ALL
SELECT 'license_col', c.column_name, c.udt_name
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name = 'practice_licenses'
  AND c.column_name IN (
    'bhf_practice_no', 'default_facility', 'postal_address', 'alt_phone', 'capture_field_prefs'
  )
UNION ALL
SELECT 'rpc', p.proname, CASE WHEN p.prosecdef THEN 'SECDEF_OK' ELSE 'CHECK' END
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'upgrade_to_office_with_bureau_key',
    'set_practice_account_type',
    'get_shared_practice_settings',
    'save_shared_practice_settings'
  )
ORDER BY check_type, name;