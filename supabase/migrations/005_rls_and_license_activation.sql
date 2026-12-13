BEGIN;

-- 1. Backfill legacy profile columns into Migration 004 columns
UPDATE public.profiles
SET
  practice_number = COALESCE(practice_number, bhf_practice_no),
  cellphone       = COALESCE(cellphone, contact_phone),
  contact_email   = COALESCE(contact_email, email)
WHERE practice_number IS NULL
   OR cellphone IS NULL
   OR contact_email IS NULL;

-- 2. Restore required table GRANTs for authenticated users
GRANT SELECT ON TABLE public.icd10_codes TO authenticated;
GRANT SELECT ON TABLE public.procedure_codes_075 TO authenticated;
GRANT SELECT, INSERT ON TABLE public.popia_audit_logs TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.claims TO authenticated;

-- 3. Pin search_path on remaining SECURITY DEFINER helper functions
ALTER FUNCTION public.is_mediburgh_staff() SET search_path = public;
ALTER FUNCTION public.is_office_staff() SET search_path = public;

-- 4. Lock down practice_licenses SELECT so users only see their own bureau's license (admins see all)
DROP POLICY IF EXISTS "licenses_select_authenticated" ON public.practice_licenses;
CREATE POLICY "licenses_select_own_bureau_or_admin"
ON public.practice_licenses
FOR SELECT
TO authenticated
USING (
  is_admin()
  OR id = current_user_bureau_id()
  OR lower(COALESCE(contact_email, '')) = lower(COALESCE(auth.email(), ''))
);

-- 5. Create secure license activation RPC (handles MB-CTB key lookup, capacity check & profile binding)
CREATE OR REPLACE FUNCTION public.activate_license_by_key(p_license_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_key text := upper(trim(COALESCE(p_license_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
  v_current_users integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF v_clean_key = '' THEN
    RAISE EXCEPTION 'Please enter a valid license key';
  END IF;

  SELECT *
  INTO v_lic
  FROM public.practice_licenses
  WHERE upper(trim(license_key)) = v_clean_key
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid license key: %', v_clean_key;
  END IF;

  IF lower(COALESCE(v_lic.status, '')) <> 'active' THEN
    RAISE EXCEPTION 'This license key is % and cannot be activated', v_lic.status;
  END IF;

  IF v_lic.expires_at IS NOT NULL AND v_lic.expires_at < now() THEN
    RAISE EXCEPTION 'This license key expired on %', v_lic.expires_at::date;
  END IF;

  IF v_lic.max_practitioners IS NOT NULL THEN
    SELECT count(*)
    INTO v_current_users
    FROM public.profiles
    WHERE bureau_license_id = v_lic.id
      AND id <> v_uid;

    IF v_current_users >= v_lic.max_practitioners THEN
      RAISE EXCEPTION 'Seat limit reached (% practitioners) for this license', v_lic.max_practitioners;
    END IF;
  END IF;

  UPDATE public.profiles
  SET
    bureau_license_id = v_lic.id,
    practice_name = COALESCE(NULLIF(practice_name, ''), v_lic.practice_name)
  WHERE id = v_uid;

  RETURN jsonb_build_object(
    'success', true,
    'bureau_license_id', v_lic.id,
    'practice_name', v_lic.practice_name,
    'plan_tier', v_lic.plan_tier,
    'monthly_case_limit', v_lic.monthly_case_limit,
    'max_practitioners', v_lic.max_practitioners
  );
END;
$$;

REVOKE ALL ON FUNCTION public.activate_license_by_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.activate_license_by_key(text) TO authenticated;

-- 6. Scope profiles & case_audit_logs SELECT strictly to own bureau for office staff
DROP POLICY IF EXISTS "profiles_select_own_or_office" ON public.profiles;
CREATE POLICY "profiles_select_own_or_office"
ON public.profiles
FOR SELECT
TO authenticated
USING (
  id = auth.uid()
  OR is_admin()
  OR (
    is_office_or_admin()
    AND bureau_license_id IS NOT NULL
    AND bureau_license_id = current_user_bureau_id()
  )
);

DROP POLICY IF EXISTS "Office and case owner view audit logs" ON public.case_audit_logs;
CREATE POLICY "Office and case owner view audit logs"
ON public.case_audit_logs
FOR SELECT
TO authenticated
USING (
  is_admin()
  OR EXISTS (
    SELECT 1
    FROM public.cases c
    WHERE c.id = case_audit_logs.case_id
      AND (
        c.client_id = auth.uid()
        OR (
          is_office_or_admin()
          AND c.bureau_license_id IS NOT NULL
          AND c.bureau_license_id = current_user_bureau_id()
        )
      )
  )
);

-- 7. Unify sticker storage policies across both buckets with bureau isolation
DROP POLICY IF EXISTS "Authenticated users upload own stickers" ON storage.objects;
DROP POLICY IF EXISTS "Clients and staff read authorized stickers" ON storage.objects;
DROP POLICY IF EXISTS "Clients upload own stickers" ON storage.objects;
DROP POLICY IF EXISTS "Owner and office read stickers" ON storage.objects;
DROP POLICY IF EXISTS "clients_upload_own_case_stickers" ON storage.objects;
DROP POLICY IF EXISTS "office_view_all_case_stickers" ON storage.objects;

CREATE POLICY "stickers_insert_own_or_bureau"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id IN ('stickers', 'hospital-stickers')
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR owner = auth.uid()
    OR is_office_or_admin()
  )
);

CREATE POLICY "stickers_select_own_or_bureau"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers')
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR owner = auth.uid()
    OR is_admin()
    OR (
      is_office_or_admin()
      AND EXISTS (
        SELECT 1
        FROM public.profiles p
        WHERE p.id::text = (storage.foldername(name))[1]
          AND p.bureau_license_id IS NOT NULL
          AND p.bureau_license_id = current_user_bureau_id()
      )
    )
  )
);

CREATE POLICY "stickers_update_own_or_admin"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers')
  AND ((storage.foldername(name))[1] = auth.uid()::text OR owner = auth.uid() OR is_admin())
);

CREATE POLICY "stickers_delete_own_or_admin"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers')
  AND ((storage.foldername(name))[1] = auth.uid()::text OR owner = auth.uid() OR is_admin())
);

COMMIT;