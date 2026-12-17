-- 017_practice_account_type.sql
-- Adds setup_account_type ('practitioner' | 'office_admin') and
-- practice_setup_completed_at, plus a guarded RPC to safely set initial/unlinked
-- role between 'client' and 'office' without bypassing bureau key security.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS setup_account_type text NOT NULL DEFAULT 'practitioner',
  ADD COLUMN IF NOT EXISTS practice_setup_completed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'profiles_setup_account_type_check'
      AND conrelid = 'public.profiles'::regclass
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_setup_account_type_check
      CHECK (setup_account_type IN ('practitioner', 'office_admin'));
  END IF;
END $$;

-- Backfill existing profiles from role & saved practice fields
UPDATE public.profiles
SET setup_account_type = CASE
  WHEN role::text IN ('office', 'staff') THEN 'office_admin'
  ELSE 'practitioner'
END
WHERE role::text IN ('office', 'staff')
  AND setup_account_type <> 'office_admin';

UPDATE public.profiles
SET practice_setup_completed_at = coalesce(updated_at, now())
WHERE practice_setup_completed_at IS NULL
  AND coalesce(trim(full_name), '') <> ''
  AND coalesce(trim(practice_name), '') <> '';

-- Safe RPC for selecting Medical Practitioner ('client') or Office Admin ('office')
CREATE OR REPLACE FUNCTION public.set_practice_account_type(p_account_type text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := lower(trim(coalesce(p_account_type, '')));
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

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_uid;

  -- Authorize transaction-local role/profile updates past guards
  PERFORM set_config('app.allow_profile_link', 'true', true);
  PERFORM set_config('app.bypass_role_guard', 'on', true);

  -- Create profile row if missing (fresh signup edge case)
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
      CASE WHEN v_clean = 'office_admin' THEN 'office' ELSE 'client' END,
      v_clean,
      now()
    );

    UPDATE auth.users
    SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
      jsonb_build_object(
        'role',
        CASE WHEN v_clean = 'office_admin' THEN 'office' ELSE 'client' END
      )
    WHERE id = v_uid;

    RETURN jsonb_build_object(
      'role', CASE WHEN v_clean = 'office_admin' THEN 'office' ELSE 'client' END,
      'setup_account_type', v_clean,
      'bureau_license_id', NULL
    );
  END IF;

  -- Preserve privileged roles (admin / staff) — never let setup overwrite them
  IF v_profile.role::text IN ('admin', 'staff') THEN
    RETURN jsonb_build_object(
      'role', v_profile.role::text,
      'setup_account_type', v_profile.setup_account_type,
      'bureau_license_id', v_profile.bureau_license_id
    );
  END IF;

  -- Block switching role if linked to a bureau / licence owned by someone else
  IF (
    (v_clean = 'office_admin' AND v_profile.role::text <> 'office')
    OR (v_clean = 'practitioner' AND v_profile.role::text <> 'client')
  ) AND v_profile.bureau_license_id IS NOT NULL THEN
    SELECT *
    INTO v_lic
    FROM public.practice_licenses
    WHERE id = v_profile.bureau_license_id;

    IF FOUND THEN
      IF v_lic.license_key = 'MB-CTB-STARTER-FREE' AND v_clean = 'office_admin' THEN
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
    role = CASE
      WHEN v_clean = 'office_admin' THEN 'office'
      ELSE 'client'
    END,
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
  SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) ||
    jsonb_build_object('role', v_next_role)
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'role', v_next_role,
    'setup_account_type', v_clean,
    'bureau_license_id', v_next_bureau_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_practice_account_type(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_practice_account_type(text) TO authenticated;

NOTIFY pgrst, 'reload schema';