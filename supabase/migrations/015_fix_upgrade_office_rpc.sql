DROP FUNCTION IF EXISTS public.upgrade_to_office_with_bureau_key(text);

CREATE OR REPLACE FUNCTION public.upgrade_to_office_with_bureau_key(p_office_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := upper(trim(coalesce(p_office_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
  v_email text;
  v_full_name text;
  v_next_role text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean = '' THEN
    RAISE EXCEPTION 'Please enter your Bureau Office key (MB-OFC-...).';
  END IF;

  SELECT l.*
  INTO v_lic
  FROM public.practice_licenses l
  JOIN public.bureau_office_keys k ON k.license_id = l.id
  WHERE upper(trim(k.office_key)) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Office key not found. Office access requires an MB-OFC key, not a practitioner MB-CTB key.';
  END IF;

  IF lower(coalesce(v_lic.status, '')) <> 'active' THEN
    RAISE EXCEPTION 'This licence is %; office access is unavailable.', v_lic.status;
  END IF;

  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at < now() THEN
    RAISE EXCEPTION 'This licence expired on %.', v_lic.expires_at::date;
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
    id, email, full_name, role, bureau_license_id, practice_name, updated_at
  )
  VALUES (
    v_uid,
    v_email,
    v_full_name,
    'office',
    v_lic.id,
    v_lic.practice_name,
    now()
  )
  ON CONFLICT (id) DO UPDATE SET
    role = CASE
      WHEN public.profiles.role::text = 'admin' THEN public.profiles.role
      ELSE 'office'
    END,
    bureau_license_id = v_lic.id,
    practice_name = coalesce(nullif(public.profiles.practice_name, ''), v_lic.practice_name),
    updated_at = now();

  SELECT role::text INTO v_next_role FROM public.profiles WHERE id = v_uid;

  UPDATE auth.users
  SET raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', v_next_role)
  WHERE id = v_uid;

  RETURN to_jsonb(v_lic);
END;
$$;

REVOKE ALL ON FUNCTION public.upgrade_to_office_with_bureau_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upgrade_to_office_with_bureau_key(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
