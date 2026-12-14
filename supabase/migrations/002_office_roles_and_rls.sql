-- ============================================================================
-- ClinTechBills Migration: 002_office_roles_and_rls.sql
-- Purpose:
--   1. Add role support ('client', 'office', 'staff', 'admin') to public.profiles
--      and sync roles with auth.users.raw_app_meta_data.
--   2. Auto-provision & backfill missing public.profiles rows so inner joins
--      on the office queue never drop registered clients' cases.
--   3. Replace broken/restrictive RLS policies so office/staff/admin users can
--      SELECT and UPDATE all registered clients' submitted cases & sticker files,
--      while clients remain isolated to their own records.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Ensure public.profiles exists with a validated role column
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT,
  role TEXT NOT NULL DEFAULT 'client',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'client';

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_role_check;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('client', 'office', 'staff', 'admin'));

CREATE INDEX IF NOT EXISTS idx_profiles_role ON public.profiles(role);

-- Backfill any auth.users that do not yet have a public.profiles row
-- (prevents profiles!inner(...) joins in /(office)/queue from hiding cases)
DO $$
DECLARE
  has_email BOOLEAN;
  has_full_name BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email'
  ) INTO has_email;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'full_name'
  ) INTO has_full_name;

  IF has_email AND has_full_name THEN
    INSERT INTO public.profiles (id, email, full_name, role)
    SELECT
      u.id,
      u.email,
      COALESCE(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', split_part(u.email, '@', 1)),
      COALESCE(NULLIF(u.raw_app_meta_data ->> 'role', ''), 'client')::public.user_role
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id);
  ELSIF has_email THEN
    INSERT INTO public.profiles (id, email, role)
    SELECT
      u.id,
      u.email,
      COALESCE(NULLIF(u.raw_app_meta_data ->> 'role', ''), 'client')::public.user_role
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id);
  ELSE
    INSERT INTO public.profiles (id, role)
    SELECT
      u.id,
      COALESCE(NULLIF(u.raw_app_meta_data ->> 'role', ''), 'client')::public.user_role
    FROM auth.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. SECURITY DEFINER Role Helpers (avoids RLS infinite recursion)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_office_or_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') IN ('office', 'staff', 'admin'), FALSE)
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('office', 'staff', 'admin')
    );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', FALSE)
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = 'admin'
    );
$$;

REVOKE ALL ON FUNCTION public.is_office_or_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_office_or_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Role Privilege Guard & JWT Metadata Sync Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_non_admin_role_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    -- Allow direct SQL Editor / service_role migrations (auth.uid() IS NULL) or admins
    IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Only administrators may modify user roles.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_non_admin_role_change ON public.profiles;
CREATE TRIGGER trg_prevent_non_admin_role_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_non_admin_role_change();

CREATE OR REPLACE FUNCTION public.sync_profile_role_to_auth_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
BEGIN
  UPDATE auth.users
  SET raw_app_meta_data = COALESCE(raw_app_meta_data, '{}'::jsonb) || jsonb_build_object('role', NEW.role)
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_profile_role_to_auth ON public.profiles;
CREATE TRIGGER trg_sync_profile_role_to_auth
  AFTER INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_profile_role_to_auth_metadata();

-- Auto-create profile on future signups
CREATE OR REPLACE FUNCTION public.handle_new_clintech_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  has_email BOOLEAN;
  has_full_name BOOLEAN;
  assigned_role TEXT;
BEGIN
  assigned_role := COALESCE(NULLIF(NEW.raw_app_meta_data ->> 'role', ''), 'client');
  IF assigned_role NOT IN ('client', 'office', 'staff', 'admin') THEN
    assigned_role := 'client';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'email'
  ) INTO has_email;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'full_name'
  ) INTO has_full_name;

  IF has_email AND has_full_name THEN
    INSERT INTO public.profiles (id, email, full_name, role)
    VALUES (
      NEW.id,
      NEW.email,
      COALESCE(NEW.raw_user_meta_data ->> 'full_name', NEW.raw_user_meta_data ->> 'name', split_part(NEW.email, '@', 1)),
      assigned_role
    )
    ON CONFLICT (id) DO NOTHING;
  ELSIF has_email THEN
    INSERT INTO public.profiles (id, email, role)
    VALUES (NEW.id, NEW.email, assigned_role)
    ON CONFLICT (id) DO NOTHING;
  ELSE
    INSERT INTO public.profiles (id, role)
    VALUES (NEW.id, assigned_role)
    ON CONFLICT (id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created_clintech ON auth.users;
CREATE TRIGGER on_auth_user_created_clintech
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_clintech_user();

-- ----------------------------------------------------------------------------
-- 4. RLS Policies for public.profiles
-- ----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'profiles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.profiles', pol.policyname);
  END LOOP;
END $$;

-- Clients see their own profile; office/staff/admin see ALL registered clients
CREATE POLICY "profiles_select_own_or_office"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (id = auth.uid() OR public.is_office_or_admin());

-- Users can insert their own initial profile row
CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- Clients can update their own profile details; admins can update any profile
CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 5. RLS Policies for public.cases (Auto-detects owner & status columns)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  pol RECORD;
  has_cases BOOLEAN;
  has_user_id BOOLEAN;
  has_client_id BOOLEAN;
  has_practitioner_id BOOLEAN;
  has_status BOOLEAN;
  owner_expr TEXT;
  client_update_using TEXT;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'cases'
  ) INTO has_cases;

  IF NOT has_cases THEN
    RAISE EXCEPTION 'Table public.cases does not exist. Verify schema table name before applying RLS.';
  END IF;

  EXECUTE 'ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY';

  FOR pol IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'cases'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.cases', pol.policyname);
  END LOOP;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cases' AND column_name = 'user_id'
  ) INTO has_user_id;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cases' AND column_name = 'client_id'
  ) INTO has_client_id;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cases' AND column_name = 'practitioner_id'
  ) INTO has_practitioner_id;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'cases' AND column_name = 'status'
  ) INTO has_status;

  -- Build dynamic owner predicate matching 001_clintechbills_schema.sql
  owner_expr := '';
  IF has_user_id THEN
    owner_expr := owner_expr || 'user_id = auth.uid()';
  END IF;
  IF has_client_id THEN
    IF owner_expr <> '' THEN owner_expr := owner_expr || ' OR '; END IF;
    owner_expr := owner_expr || 'client_id = auth.uid()';
  END IF;
  IF has_practitioner_id THEN
    IF owner_expr <> '' THEN owner_expr := owner_expr || ' OR '; END IF;
    owner_expr := owner_expr || 'practitioner_id = auth.uid()';
  END IF;

  IF owner_expr = '' THEN
    RAISE EXCEPTION 'Could not find user_id, client_id, or practitioner_id on public.cases.';
  END IF;

  -- Clients may only edit their own cases while still unbilled/unreferred
  IF has_status THEN
    client_update_using := format(
      '((%s) AND COALESCE(status, ''submitted'') IN (''draft'', ''pending'', ''submitted''))',
      owner_expr
    );
  ELSE
    client_update_using := format('(%s)', owner_expr);
  END IF;

  -- SELECT: Clients see their own cases; office/staff/admin see ALL clients' cases
  EXECUTE format(
    'CREATE POLICY "cases_select_own_or_office" ON public.cases FOR SELECT TO authenticated USING ((%s) OR public.is_office_or_admin())',
    owner_expr
  );

  -- INSERT: Clients submit their own cases; office/staff/admin can capture on behalf of clients
  EXECUTE format(
    'CREATE POLICY "cases_insert_own_or_office" ON public.cases FOR INSERT TO authenticated WITH CHECK ((%s) OR public.is_office_or_admin())',
    owner_expr
  );

  -- UPDATE: Office/staff/admin can update ALL cases (status, billed/refer dates, coding);
  --         clients can only update their own unbilled cases
  EXECUTE format(
    'CREATE POLICY "cases_update_own_or_office" ON public.cases FOR UPDATE TO authenticated USING (%s OR public.is_office_or_admin()) WITH CHECK ((%s) OR public.is_office_or_admin())',
    client_update_using,
    owner_expr
  );

  -- DELETE: Restricted to admins only for POPIA & billing audit integrity
  EXECUTE 'CREATE POLICY "cases_delete_admin_only" ON public.cases FOR DELETE TO authenticated USING (public.is_admin())';
END $$;

-- ----------------------------------------------------------------------------
-- 6. RLS Policies for Optional Child / Licensing Tables (if present)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
  pol RECORD;
  child_tables TEXT[] := ARRAY['case_items', 'case_procedures', 'case_codes', 'licenses', 'subscriptions'];
  has_case_id BOOLEAN;
  has_user_id BOOLEAN;
  has_client_id BOOLEAN;
  owner_sql TEXT;
BEGIN
  FOREACH tbl IN ARRAY child_tables
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);

      FOR pol IN
        SELECT policyname FROM pg_policies
        WHERE schemaname = 'public' AND tablename = tbl
      LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', pol.policyname, tbl);
      END LOOP;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'case_id'
      ) INTO has_case_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'user_id'
      ) INTO has_user_id;

      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'client_id'
      ) INTO has_client_id;

      IF has_case_id THEN
        -- Inherits case visibility directly from public.cases RLS
        owner_sql := 'EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_id)';
      ELSIF has_user_id THEN
        owner_sql := 'user_id = auth.uid()';
      ELSIF has_client_id THEN
        owner_sql := 'client_id = auth.uid()';
      ELSE
        owner_sql := 'FALSE';
      END IF;

      EXECUTE format(
        'CREATE POLICY "%s_select_own_or_office" ON public.%I FOR SELECT TO authenticated USING ((%s) OR public.is_office_or_admin())',
        tbl, tbl, owner_sql
      );

      EXECUTE format(
        'CREATE POLICY "%s_modify_own_or_office" ON public.%I FOR ALL TO authenticated USING ((%s) OR public.is_office_or_admin()) WITH CHECK ((%s) OR public.is_office_or_admin())',
        tbl, tbl, owner_sql, owner_sql
      );
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 7. Supabase Storage RLS (Patient Sticker Images in Office Queue)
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
        AND (owner = auth.uid() OR public.is_office_or_admin())
      );

    DROP POLICY IF EXISTS "clients_upload_own_case_stickers" ON storage.objects;
    CREATE POLICY "clients_upload_own_case_stickers"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id IN ('stickers', 'case-stickers', 'patient-stickers', 'uploads')
        AND (owner = auth.uid() OR public.is_office_or_admin())
      );
  END IF;
END $$;

COMMIT;