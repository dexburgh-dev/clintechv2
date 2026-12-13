-- ============================================================================
-- ClinTechBills Migration: 004_security_hardening_and_profile_preferences.sql
-- Purpose:
--   1. Lock down public.practice_licenses so authenticated users cannot list
--      all practices' licence keys, and provide SECURITY DEFINER RPCs for
--      safe key activation and Medical Bureau desk linking.
--   2. Enforce role = 'client' on public self-signup inserts into public.profiles
--      so unverified signups cannot self-assign 'office' or 'admin' roles.
--   3. Scope office/staff SELECT access on public.profiles and storage.objects
--      strictly to their linked bureau_license_id (admins retain global access).
--   4. Add Practice Profile fields (cellphone, default_facility) and per-practice
--      patient/clinical field visibility preferences (capture_field_prefs).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Extend public.profiles with Practice Settings & Capture Field Preferences
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email TEXT,
  ADD COLUMN IF NOT EXISTS full_name TEXT,
  ADD COLUMN IF NOT EXISTS practice_name TEXT,
  ADD COLUMN IF NOT EXISTS practice_number TEXT,
  ADD COLUMN IF NOT EXISTS cellphone TEXT,
  ADD COLUMN IF NOT EXISTS default_facility TEXT,
  ADD COLUMN IF NOT EXISTS bureau_license_id UUID REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS capture_field_prefs JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_capture_field_prefs_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_capture_field_prefs_check
  CHECK (jsonb_typeof(capture_field_prefs) = 'object');

-- ----------------------------------------------------------------------------
-- 2. Harden Role-Change Triggers with Controlled Internal RPC Bypass
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_non_admin_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF current_setting('app.bypass_role_guard', true) IS DISTINCT FROM 'on'
       AND auth.uid() IS NOT NULL
       AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Only administrators may modify user roles.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.prevent_role_self_escalation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND current_setting('app.bypass_role_guard', true) IS DISTINCT FROM 'on'
     AND auth.role() = 'authenticated'
     AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only administrators can change user roles.';
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Force Public Self-Signups to 'client' Role on INSERT
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_clintech_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role TEXT;
BEGIN
  -- Only trust role from server-controlled app_metadata; public signups default to 'client'
  assigned_role := COALESCE(NULLIF(NEW.raw_app_meta_data ->> 'role', ''), 'client');
  IF assigned_role NOT IN ('client', 'office', 'staff', 'admin') THEN
    assigned_role := 'client';
  END IF;

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    practice_name,
    practice_number,
    role
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(
      NULLIF(NEW.raw_user_meta_data ->> 'full_name', ''),
      NULLIF(NEW.raw_user_meta_data ->> 'name', ''),
      split_part(NEW.email, '@', 1)
    ),
    NULLIF(NEW.raw_user_meta_data ->> 'practice_name', ''),
    NULLIF(NEW.raw_user_meta_data ->> 'practice_number', ''),
    assigned_role
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (id = auth.uid() AND role = 'client')
    OR public.is_admin()
  );

-- Scope office/staff profile visibility strictly to their own Medical Bureau
DROP POLICY IF EXISTS "profiles_select_own_or_office" ON public.profiles;
CREATE POLICY "profiles_select_own_or_office"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Lock Down public.practice_licenses (No Global Key Enumeration)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "licenses_select_authenticated" ON public.practice_licenses;
DROP POLICY IF EXISTS "licenses_select_own_or_admin" ON public.practice_licenses;

CREATE POLICY "licenses_select_own_or_admin"
  ON public.practice_licenses
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin()
    OR id = public.current_user_bureau_id()
    OR license_key = 'MB-CTB-STARTER-FREE'
  );

-- ----------------------------------------------------------------------------
-- 5. RPC: Safe Practitioner / Practice Key Activation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_license_by_key(p_license_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean TEXT := UPPER(TRIM(COALESCE(p_license_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean = '' THEN
    RAISE EXCEPTION 'Please enter a valid MB-CTB licence key.';
  END IF;

  SELECT *
  INTO v_lic
  FROM public.practice_licenses
  WHERE license_key = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Licence key not found. Check spelling or contact MediBurgh.';
  END IF;

  IF v_lic.status = 'suspended' THEN
    RAISE EXCEPTION 'This licence has been suspended. Contact MediBurgh support.';
  END IF;

  IF v_lic.license_key <> 'MB-CTB-STARTER-FREE' THEN
    UPDATE public.profiles
    SET bureau_license_id = v_lic.id,
        updated_at = NOW()
    WHERE id = v_uid;

    -- Route any previously unlinked open cases from this ClinTech straight to their linked bureau/practice
    UPDATE public.cases
    SET bureau_license_id = v_lic.id
    WHERE client_id = v_uid
      AND bureau_license_id IS NULL;
  END IF;

  RETURN to_jsonb(v_lic);
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license_by_key(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_by_key(TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: Safe Medical Bureau Key Activation & Office Role Promotion
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upgrade_to_office_with_bureau_key(p_license_key TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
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
    RAISE EXCEPTION 'Please enter a Medical Bureau licence key.';
  END IF;

  SELECT *
  INTO v_lic
  FROM public.practice_licenses
  WHERE license_key = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Medical Bureau licence key not found. Verify your MB-CTB key or subscribe.';
  END IF;

  IF v_lic.status = 'suspended' THEN
    RAISE EXCEPTION 'This Medical Bureau licence is suspended. Contact support@mediburgh.co.za.';
  END IF;

  IF v_lic.plan_tier NOT IN ('BUREAU_STARTER', 'BUREAU_SCALE', 'BUREAU_PAID', 'FREE_COMP', 'GROUP_PAID') THEN
    RAISE EXCEPTION 'This is a single-practitioner key. Enter a Medical Bureau Office key to unlock /queue.';
  END IF;

  SELECT role INTO v_current_role
  FROM public.profiles
  WHERE id = v_uid;

  PERFORM set_config('app.bypass_role_guard', 'on', true);

  UPDATE public.profiles
  SET role = CASE WHEN v_current_role = 'admin' THEN 'admin' ELSE 'office' END,
      bureau_license_id = v_lic.id,
      practice_name = COALESCE(NULLIF(practice_name, ''), v_lic.practice_name),
      updated_at = NOW()
  WHERE id = v_uid;

  RETURN to_jsonb(v_lic);
END;
$$;

REVOKE ALL ON FUNCTION public.upgrade_to_office_with_bureau_key(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_to_office_with_bureau_key(TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. Scope Storage Sticker Reads to Case Owner, Matching Bureau, or Global Admin
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "office_view_all_case_stickers" ON storage.objects;
    CREATE POLICY "office_view_all_case_stickers"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id IN ('stickers', 'case-stickers', 'patient-stickers', 'uploads')
        AND (
          owner = auth.uid()
          OR public.is_admin()
          OR (
            public.is_office_or_admin()
            AND EXISTS (
              SELECT 1
              FROM public.cases c
              WHERE c.sticker_storage_path = name
                AND c.bureau_license_id IS NOT NULL
                AND c.bureau_license_id = public.current_user_bureau_id()
            )
          )
        )
      );
  END IF;
END $$;

COMMIT;