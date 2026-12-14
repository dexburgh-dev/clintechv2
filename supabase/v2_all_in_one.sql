-- ============================================================
-- ClinTechBills v2 · Complete Self-Contained Database Bootstrap
-- ============================================================
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

GRANT ALL ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE public.user_role AS ENUM (
  'practitioner', 'billing_admin', 'client', 'office', 'staff', 'admin'
);

CREATE TYPE public.case_status AS ENUM (
  'draft', 'pending', 'submitted', 'in_review', 'queried', 'billed',
  'DRAFT', 'PENDING', 'SUBMITTED', 'IN_REVIEW', 'QUERIED', 'BILLED'
);

-- ============================================================
-- 1. Core Tables (in foreign-key dependency order)
-- ============================================================

CREATE TABLE public.practice_licenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  license_key text NOT NULL UNIQUE,
  plan_tier text NOT NULL DEFAULT 'FREE_STARTER',
  status text NOT NULL DEFAULT 'active',
  practice_name text,
  contact_email text,
  monthly_case_limit integer,
  max_practitioners integer DEFAULT 1,
  expires_at timestamptz,
  notes text,
  payfast_token text,
  is_listed_directory boolean NOT NULL DEFAULT true,
  agent_city text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX practice_licenses_payfast_token_uidx
  ON public.practice_licenses (payfast_token) WHERE payfast_token IS NOT NULL;

CREATE TABLE public.bureau_office_keys (
  license_id uuid PRIMARY KEY REFERENCES public.practice_licenses(id) ON DELETE CASCADE,
  office_key text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  full_name text,
  role text NOT NULL DEFAULT 'client',
  title text,
  practice_name text,
  practice_number text,
  bhf_practice_no text,
  hpcsa_number text,
  default_facility text,
  cellphone text,
  contact_phone text,
  alt_phone text,
  contact_email text,
  postal_address text,
  bureau_license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  bureau_nominated_at timestamptz,
  bureau_nomination_consent boolean NOT NULL DEFAULT false,
  capture_field_prefs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_role_check CHECK (role IN ('client', 'office', 'staff', 'admin', 'practitioner', 'billing_admin')),
  CONSTRAINT profiles_capture_field_prefs_check CHECK (jsonb_typeof(capture_field_prefs) = 'object'),
  CONSTRAINT profiles_detail_lengths_check CHECK (
    length(coalesce(title, '')) <= 40
    AND length(coalesce(hpcsa_number, '')) <= 40
    AND length(coalesce(alt_phone, '')) <= 40
    AND length(coalesce(postal_address, '')) <= 300
    AND length(coalesce(contact_email, '')) <= 200
    AND length(coalesce(full_name, '')) <= 160
    AND length(coalesce(practice_name, '')) <= 160
  )
);

CREATE INDEX idx_profiles_role ON public.profiles(role);
CREATE INDEX idx_profiles_bureau_license_id ON public.profiles(bureau_license_id);

CREATE TABLE public.cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_ref text NOT NULL DEFAULT (
    'CTB-' || to_char(now() AT TIME ZONE 'Africa/Johannesburg', 'YYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
  ),
  client_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  practitioner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  bureau_license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  patient_name text,
  patient_surname text,
  patient_reference text,
  patient_id_number text,
  patient_dob text,
  patient_cellphone text,
  medical_aid_name text,
  medical_aid_number text,
  medical_aid_plan text,
  dependant_code text,
  authorisation_number text,
  hospital_name text,
  ward_theatre text,
  referring_doctor text,
  surgeon_name text,
  anaesthetist_name text,
  service_date date,
  procedure_date date,
  start_time text,
  end_time text,
  duration_minutes integer,
  primary_icd10 text,
  primary_icd10_description text,
  secondary_icd10 jsonb NOT NULL DEFAULT '[]'::jsonb,
  diagnoses jsonb NOT NULL DEFAULT '[]'::jsonb,
  tariffs jsonb NOT NULL DEFAULT '[]'::jsonb,
  procedures jsonb NOT NULL DEFAULT '[]'::jsonb,
  notes text NOT NULL DEFAULT '',
  clinical_notes text,
  sticker_storage_path text,
  sticker_ocr_raw jsonb,
  validation_status text NOT NULL DEFAULT 'PENDING',
  validation_findings jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'SUBMITTED',
  office_query_note text,
  billing_account_number text,
  billed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  practitioner_snapshot jsonb,
  submitted_at timestamptz DEFAULT now(),
  billed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_cases_client_id ON public.cases (client_id);
CREATE INDEX idx_cases_bureau_license_id ON public.cases (bureau_license_id);
CREATE INDEX idx_cases_status ON public.cases (status);
CREATE INDEX cases_status_submitted_at_idx ON public.cases (status, submitted_at);
CREATE INDEX cases_practitioner_created_at_idx ON public.cases (practitioner_id, created_at DESC);

CREATE TABLE public.case_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  old_status text,
  new_status text,
  note text,
  details jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_case_audit_logs_case_id ON public.case_audit_logs (case_id);

CREATE TABLE public.case_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  bureau_license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_role text NOT NULL CHECK (author_role IN ('client', 'office')),
  kind text NOT NULL CHECK (kind IN ('QUERY', 'CODE_REQUEST', 'REFUND', 'REPLY', 'GENERAL')),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_case_messages_case ON public.case_messages (case_id, created_at);
CREATE INDEX idx_case_messages_bureau ON public.case_messages (bureau_license_id, created_at DESC);

CREATE TABLE public.case_message_reads (
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, user_id)
);

CREATE TABLE public.month_end_reports (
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

CREATE INDEX idx_month_end_reports_bureau ON public.month_end_reports (bureau_license_id, period);

CREATE TABLE public.payfast_payments (
  pf_payment_id text PRIMARY KEY,
  license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  amount_gross numeric(12,2),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.payfast_itn_events (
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

CREATE TABLE public.icd10_codes (
  code text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE public.procedure_codes_075 (
  code text PRIMARY KEY,
  description text NOT NULL,
  units numeric(10,2)
);

CREATE TABLE public.popia_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  action text NOT NULL,
  resource_id text,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid REFERENCES public.cases(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'DRAFT',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ============================================================
-- 2. Helper Functions & Triggers
-- ============================================================

CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  new.updated_at = now();
  return new;
END;
$$;

CREATE TRIGGER profiles_set_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER cases_set_updated_at
  BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.is_billing_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('billing_admin', 'office', 'staff', 'admin')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_practitioner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role IN ('practitioner', 'client')
  );
$$;

CREATE OR REPLACE FUNCTION public.is_office_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') IN ('office', 'staff', 'admin'), false)
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role IN ('office', 'staff', 'admin')
    );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    COALESCE((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin', false)
    OR EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = auth.uid()
        AND p.role = 'admin'
    );
$$;

CREATE OR REPLACE FUNCTION public.is_mediburgh_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_office_or_admin();
$$;

CREATE OR REPLACE FUNCTION public.is_office_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_office_or_admin();
$$;

CREATE OR REPLACE FUNCTION public.current_user_bureau_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT bureau_license_id
  FROM public.profiles
  WHERE id = auth.uid()
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.is_office_or_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_office_or_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.prevent_non_admin_role_change()
RETURNS trigger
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

CREATE TRIGGER trg_prevent_non_admin_role_change
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_non_admin_role_change();

CREATE OR REPLACE FUNCTION public.guard_profile_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR coalesce(current_setting('role', true), '') = 'service_role'
     OR coalesce(current_setting('app.allow_profile_link', true), '') = 'true'
     OR current_setting('app.bypass_role_guard', true) = 'on'
     OR public.is_admin() THEN
    RETURN NEW;
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'Direct modification of role is not permitted.';
  END IF;

  IF NEW.bureau_license_id IS DISTINCT FROM OLD.bureau_license_id THEN
    RAISE EXCEPTION 'Use nominate_billing_agent or activate_license_by_key to manage billing agent access.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_guard_profile_protected_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_protected_columns();

CREATE OR REPLACE FUNCTION public.sync_profile_role_to_auth_metadata()
RETURNS trigger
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

CREATE TRIGGER trg_sync_profile_role_to_auth
  AFTER INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_profile_role_to_auth_metadata();

CREATE OR REPLACE FUNCTION public.handle_new_clintech_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  assigned_role text;
BEGIN
  assigned_role := COALESCE(NULLIF(NEW.raw_app_meta_data ->> 'role', ''), 'client');
  IF assigned_role NOT IN ('client', 'office', 'staff', 'admin') THEN
    assigned_role := 'client';
  END IF;

  INSERT INTO public.profiles (
    id, email, full_name, practice_name, practice_number, role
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

DROP TRIGGER IF EXISTS on_auth_user_created_clintech ON auth.users;
DROP TRIGGER IF EXISTS auth_user_create_profile ON auth.users;

CREATE TRIGGER on_auth_user_created_clintech
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_clintech_user();

-- ============================================================
-- 3. Licence Normalization, Office Keys & Case Triggers
-- ============================================================

CREATE OR REPLACE FUNCTION public.normalize_practice_license()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.license_key := upper(trim(NEW.license_key));
  IF NEW.contact_email IS NOT NULL THEN
    NEW.contact_email := lower(trim(NEW.contact_email));
  END IF;
  IF NEW.status IS NOT NULL THEN
    NEW.status := lower(trim(NEW.status));
  END IF;

  IF NEW.plan_tier = 'FREE_COMP' THEN
    NEW.monthly_case_limit := NULL;
    NEW.expires_at := NULL;
    IF NEW.status IS NULL OR NEW.status = 'expired' THEN
      NEW.status := 'active';
    END IF;
  END IF;

  IF NEW.plan_tier = 'FREE_STARTER' AND NEW.monthly_case_limit IS NULL THEN
    NEW.monthly_case_limit := 15;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_normalize_practice_license
  BEFORE INSERT OR UPDATE ON public.practice_licenses
  FOR EACH ROW EXECUTE FUNCTION public.normalize_practice_license();

CREATE OR REPLACE FUNCTION public.ensure_office_key()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.plan_tier IN ('BUREAU_STARTER','BUREAU_SCALE','BUREAU_PAID','FREE_COMP','GROUP_PAID','BUREAU','ENTERPRISE') THEN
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

CREATE TRIGGER trg_licenses_office_key
  AFTER INSERT OR UPDATE OF plan_tier ON public.practice_licenses
  FOR EACH ROW EXECUTE FUNCTION public.ensure_office_key();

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
      NEW.client_id := COALESCE(NEW.client_id, v_uid);
      NEW.practitioner_id := COALESCE(NEW.practitioner_id, NEW.client_id);
      SELECT bureau_license_id INTO v_profile_bureau FROM public.profiles WHERE id = NEW.client_id;
      NEW.bureau_license_id := v_profile_bureau;
      NEW.license_id := COALESCE(
        v_profile_bureau,
        (SELECT id FROM public.practice_licenses WHERE license_key = 'MB-CTB-STARTER-FREE')
      );
    ELSE
      NEW.client_id := COALESCE(NEW.client_id, NEW.practitioner_id, v_uid);
      NEW.practitioner_id := COALESCE(NEW.practitioner_id, NEW.client_id);
      SELECT bureau_license_id INTO v_profile_bureau FROM public.profiles WHERE id = NEW.client_id;
      NEW.bureau_license_id := COALESCE(NEW.bureau_license_id, NEW.license_id, v_profile_bureau);
      NEW.license_id := COALESCE(NEW.license_id, NEW.bureau_license_id);
    END IF;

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
          v_use_starter := true;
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
      v_use_starter := true;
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

CREATE TRIGGER trg_cases_stamp_bureau
  BEFORE INSERT OR UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.stamp_case_bureau_and_enforce_limit();

CREATE OR REPLACE FUNCTION public.guard_case_client_updates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
BEGIN
  IF auth.uid() IS NULL
     OR public.is_admin()
     OR public.is_office_or_admin()
     OR auth.uid() IS DISTINCT FROM OLD.client_id
     OR current_setting('app.bypass_role_guard', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
     AND upper(COALESCE(NEW.status, '')) <> 'SUBMITTED' THEN
    RAISE EXCEPTION 'Practitioners can only submit or resubmit a case.';
  END IF;

  IF NEW.office_query_note IS NOT NULL
     AND NEW.office_query_note IS DISTINCT FROM OLD.office_query_note THEN
    RAISE EXCEPTION 'Query notes can only be written by the Medical Bureau.';
  END IF;

  FOREACH v_key IN ARRAY ARRAY['billed_by', 'billed_at', 'case_ref', 'created_at']
  LOOP
    IF (to_jsonb(NEW) -> v_key) IS DISTINCT FROM (to_jsonb(OLD) -> v_key) THEN
      RAISE EXCEPTION 'Field % can only be changed by the Medical Bureau.', v_key;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cases_guard_client_update
  BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.guard_case_client_updates();

CREATE OR REPLACE FUNCTION public.log_case_status_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := COALESCE(auth.uid(), NEW.billed_by, NEW.client_id);
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.case_audit_logs (case_id, actor_id, action, old_status, new_status, note)
    VALUES (NEW.id, v_actor, 'CASE_CREATED', NULL, NEW.status, 'Case ' || NEW.case_ref || ' created');
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.case_audit_logs (case_id, actor_id, action, old_status, new_status, note)
    VALUES (NEW.id, v_actor, 'STATUS_CHANGED', OLD.status, NEW.status, COALESCE(NEW.office_query_note, 'Status updated to ' || NEW.status));
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_cases_audit_status
  AFTER INSERT OR UPDATE OF status ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.log_case_status_change();

CREATE OR REPLACE VIEW public.bureau_case_queue
WITH (security_invoker = true) AS
SELECT
  c.*,
  COALESCE(c.practitioner_snapshot->>'full_name', p.full_name) AS practitioner_name,
  COALESCE(c.practitioner_snapshot->>'practice_name', p.practice_name) AS practitioner_practice,
  COALESCE(c.practitioner_snapshot->>'practice_number', p.practice_number) AS practitioner_practice_no,
  COALESCE(c.practitioner_snapshot->>'hpcsa_number', p.hpcsa_number) AS practitioner_hpcsa_no,
  COALESCE(c.practitioner_snapshot->>'cellphone', p.cellphone) AS practitioner_cellphone,
  COALESCE(c.practitioner_snapshot->>'email', COALESCE(p.contact_email, p.email)) AS practitioner_email
FROM public.cases c
LEFT JOIN public.profiles p ON p.id = c.client_id;

GRANT SELECT ON public.bureau_case_queue TO authenticated;

-- ============================================================
-- 4. RPC Functions (Licences, Billing Agent, Threads, Reports)
-- ============================================================

CREATE OR REPLACE FUNCTION public.activate_license_by_key(p_license_key text)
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

  IF lower(v_license.status) = 'suspended' THEN
    RAISE EXCEPTION 'This licence key has been suspended.';
  END IF;

  IF v_license.plan_tier <> 'FREE_COMP'
     AND (lower(v_license.status) = 'expired' OR (v_license.expires_at IS NOT NULL AND v_license.expires_at < now())) THEN
    RAISE EXCEPTION 'This licence key has expired.';
  END IF;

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

  PERFORM set_config('app.allow_profile_link', 'true', true);

  UPDATE public.profiles
  SET bureau_license_id = v_license.id,
      practice_name = COALESCE(NULLIF(practice_name, ''), v_license.practice_name),
      updated_at = now()
  WHERE id = v_user_id;

  UPDATE public.cases
  SET bureau_license_id = v_license.id,
      license_id = COALESCE(license_id, v_license.id)
  WHERE client_id = v_user_id
    AND bureau_license_id IS NULL;

  RETURN v_license;
END;
$$;

CREATE OR REPLACE FUNCTION public.upgrade_to_office_with_bureau_key(p_license_key text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := upper(trim(coalesce(p_license_key, '')));
  v_lic public.practice_licenses%ROWTYPE;
  v_current_role text;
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
  WHERE upper(k.office_key) = v_clean
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Office key not found. Office access needs the MB-OFC key, not the practitioner licence key.';
  END IF;
  IF lower(v_lic.status) <> 'active' THEN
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
    AND lower(pl.status) = 'active'
    AND pl.license_key <> 'MB-CTB-STARTER-FREE'
    AND (pl.expires_at IS NULL OR pl.expires_at > now())
  ORDER BY pl.practice_name ASC;
END;
$$;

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

  IF v_cleaned ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT * INTO v_license
    FROM public.practice_licenses
    WHERE id = v_cleaned::uuid
      AND license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  IF v_license.id IS NULL THEN
    SELECT * INTO v_license
    FROM public.practice_licenses
    WHERE upper(license_key) = upper(v_cleaned)
      AND license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  IF v_license.id IS NULL THEN
    SELECT pl.* INTO v_license
    FROM public.bureau_office_keys bok
    JOIN public.practice_licenses pl ON pl.id = bok.license_id
    WHERE upper(bok.office_key) = upper(v_cleaned)
      AND pl.license_key <> 'MB-CTB-STARTER-FREE'
    LIMIT 1;
  END IF;

  IF v_license.id IS NULL THEN
    RAISE EXCEPTION 'Billing company or agent code not found. Verify the code with your billing agent.';
  END IF;

  IF lower(v_license.status) = 'suspended' THEN
    RAISE EXCEPTION 'This billing company licence is currently suspended.';
  END IF;

  IF v_license.expires_at IS NOT NULL AND v_license.expires_at <= v_now THEN
    RAISE EXCEPTION 'This billing company licence has expired.';
  END IF;

  IF v_license.max_practitioners IS NOT NULL AND v_license.max_practitioners > 0 THEN
    SELECT count(*) INTO v_current_linked_count
    FROM public.profiles
    WHERE bureau_license_id = v_license.id
      AND role = 'client'
      AND id <> v_user_id;

    IF v_current_linked_count >= v_license.max_practitioners THEN
      RAISE EXCEPTION 'This billing company has reached its practitioner seat capacity (% seats).', v_license.max_practitioners;
    END IF;
  END IF;

  PERFORM set_config('app.allow_profile_link', 'true', true);

  UPDATE public.profiles
  SET
    bureau_license_id = v_license.id,
    bureau_nominated_at = v_now,
    bureau_nomination_consent = true,
    updated_at = v_now
  WHERE id = v_user_id;

  IF coalesce(p_sync_open_cases, true) THEN
    UPDATE public.cases
    SET bureau_license_id = v_license.id
    WHERE client_id = v_user_id
      AND bureau_license_id IS NULL
      AND upper(status) IN ('SUBMITTED', 'QUERIED', 'QUERY', 'RESUBMITTED');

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

  SELECT bureau_license_id INTO v_old_bureau_id
  FROM public.profiles WHERE id = v_user_id;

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
      AND upper(status) IN ('SUBMITTED', 'QUERIED', 'QUERY', 'RESUBMITTED');

    GET DIAGNOSTICS v_unlinked_cases = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'revoked', true,
    'unlinked_cases_count', v_unlinked_cases
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_license_pro_entitled(p_license_id uuid)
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
      AND lower(pl.status) = 'active'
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

CREATE OR REPLACE FUNCTION public.can_nominate_billing_agent(p_user_id uuid)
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

CREATE OR REPLACE FUNCTION public.post_case_message(
  p_case_id uuid,
  p_kind text,
  p_body text
)
RETURNS public.case_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_case public.cases%ROWTYPE;
  v_is_owner boolean;
  v_is_staff boolean;
  v_role text;
  v_body text := trim(COALESCE(p_body, ''));
  v_row public.case_messages;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF v_body = '' OR length(v_body) > 2000 THEN
    RAISE EXCEPTION 'Message must be 1-2000 characters.';
  END IF;
  IF p_kind NOT IN ('QUERY', 'CODE_REQUEST', 'REFUND', 'REPLY', 'GENERAL') THEN
    RAISE EXCEPTION 'Unknown message type.';
  END IF;

  SELECT * INTO v_case FROM public.cases WHERE id = p_case_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Case not found.';
  END IF;

  v_is_owner := (v_case.client_id = v_uid);
  v_is_staff := public.is_admin()
    OR (public.is_office_or_admin()
        AND v_case.bureau_license_id IS NOT NULL
        AND v_case.bureau_license_id = public.current_user_bureau_id());

  IF NOT (v_is_owner OR v_is_staff) THEN
    RAISE EXCEPTION 'You do not have access to this case.';
  END IF;

  v_role := CASE WHEN v_is_staff THEN 'office' ELSE 'client' END;

  IF p_kind IN ('QUERY', 'CODE_REQUEST') AND v_role <> 'office' THEN
    RAISE EXCEPTION 'Only the Medical Bureau can raise a query or code request.';
  END IF;

  INSERT INTO public.case_messages (case_id, bureau_license_id, author_id, author_role, kind, body)
  VALUES (p_case_id, v_case.bureau_license_id, v_uid, v_role, p_kind, v_body)
  RETURNING * INTO v_row;

  IF v_role = 'office' AND p_kind IN ('QUERY', 'CODE_REQUEST') THEN
    UPDATE public.cases
    SET status = 'QUERIED', office_query_note = v_body, updated_at = now()
    WHERE id = p_case_id;
  ELSIF v_role = 'client' AND p_kind = 'REPLY' AND upper(v_case.status) = 'QUERIED' THEN
    UPDATE public.cases
    SET status = 'SUBMITTED', office_query_note = NULL, updated_at = now()
    WHERE id = p_case_id;
  END IF;

  INSERT INTO public.case_message_reads (case_id, user_id, last_read_at)
  VALUES (p_case_id, v_uid, now())
  ON CONFLICT (case_id, user_id) DO UPDATE SET last_read_at = EXCLUDED.last_read_at;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_case_thread_read(p_case_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cases WHERE id = p_case_id) THEN
    RETURN;
  END IF;
  INSERT INTO public.case_message_reads (case_id, user_id, last_read_at)
  VALUES (p_case_id, auth.uid(), now())
  ON CONFLICT (case_id, user_id) DO UPDATE SET last_read_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.unread_case_threads()
RETURNS TABLE (case_id uuid, unread bigint)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT m.case_id, count(*) AS unread
  FROM public.case_messages m
  LEFT JOIN public.case_message_reads r
    ON r.case_id = m.case_id AND r.user_id = auth.uid()
  WHERE m.author_id IS DISTINCT FROM auth.uid()
    AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
  GROUP BY m.case_id;
$$;

REVOKE ALL ON FUNCTION public.activate_license_by_key(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.upgrade_to_office_with_bureau_key(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.list_registered_billing_agents() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nominate_billing_agent(text, boolean, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_billing_agent(boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.generate_month_end_report(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.submit_month_end_report(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.acknowledge_month_end_report(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_case_message(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_case_thread_read(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.unread_case_threads() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.activate_license_by_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upgrade_to_office_with_bureau_key(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_registered_billing_agents() TO authenticated;
GRANT EXECUTE ON FUNCTION public.nominate_billing_agent(text, boolean, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_billing_agent(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_license_pro_entitled(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_nominate_billing_agent(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.generate_month_end_report(date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_month_end_report(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_month_end_report(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.post_case_message(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_case_thread_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unread_case_threads() TO authenticated;

-- ============================================================
-- 5. Row-Level Security (RLS) & Table Grants
-- ============================================================

ALTER TABLE public.practice_licenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bureau_office_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_message_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.month_end_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payfast_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payfast_itn_events ENABLE ROW LEVEL SECURITY;

-- practice_licenses policies
CREATE POLICY "licenses_select_own_bureau_or_admin"
  ON public.practice_licenses FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR id = public.current_user_bureau_id()
    OR lower(COALESCE(contact_email, '')) = lower(COALESCE(auth.email(), ''))
    OR license_key = 'MB-CTB-STARTER-FREE'
  );

CREATE POLICY "licenses_insert_admin_only"
  ON public.practice_licenses FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "licenses_update_admin_only"
  ON public.practice_licenses FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "licenses_delete_admin_only"
  ON public.practice_licenses FOR DELETE TO authenticated
  USING (public.is_admin());

-- bureau_office_keys policies
CREATE POLICY "office_keys_select_office_or_admin"
  ON public.bureau_office_keys FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR (public.is_office_or_admin() AND license_id = public.current_user_bureau_id())
  );

-- profiles policies
CREATE POLICY "profiles_select_own_or_office"
  ON public.profiles FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

CREATE POLICY "profiles_insert_own"
  ON public.profiles FOR INSERT TO authenticated
  WITH CHECK (
    (id = auth.uid() AND role = 'client')
    OR public.is_admin()
  );

CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- cases policies
CREATE POLICY "cases_select_own_or_office"
  ON public.cases FOR SELECT TO authenticated
  USING (
    client_id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

CREATE POLICY "cases_insert_own_or_office"
  ON public.cases FOR INSERT TO authenticated
  WITH CHECK (
    client_id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

CREATE POLICY "cases_update_own_or_office"
  ON public.cases FOR UPDATE TO authenticated
  USING (
    (
      client_id = auth.uid()
      AND upper(coalesce(status, 'SUBMITTED')) IN ('DRAFT', 'PENDING', 'SUBMITTED', 'QUERIED')
    )
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  )
  WITH CHECK (
    client_id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

CREATE POLICY "cases_delete_admin_only"
  ON public.cases FOR DELETE TO authenticated
  USING (public.is_admin());

-- case_audit_logs policies
CREATE POLICY "Office and case owner view audit logs"
  ON public.case_audit_logs FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.cases c
      WHERE c.id = case_audit_logs.case_id
        AND (
          c.client_id = auth.uid()
          OR (
            public.is_office_or_admin()
            AND c.bureau_license_id IS NOT NULL
            AND c.bureau_license_id = public.current_user_bureau_id()
          )
        )
    )
  );

CREATE POLICY "Authenticated users insert audit logs"
  ON public.case_audit_logs FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = actor_id
    AND EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_audit_logs.case_id)
  );

-- case_messages & reads policies
CREATE POLICY "case_messages_select"
  ON public.case_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_messages.case_id));

CREATE POLICY "case_message_reads_own"
  ON public.case_message_reads FOR SELECT TO authenticated
  USING (user_id = auth.uid());

-- month_end_reports policies
CREATE POLICY "mer_select"
  ON public.month_end_reports FOR SELECT TO authenticated
  USING (
    client_id = auth.uid()
    OR public.is_admin()
    OR (
      public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id()
    )
  );

-- payfast_itn_events policies
CREATE POLICY "Service role full access on payfast_itn_events"
  ON public.payfast_itn_events FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

GRANT SELECT ON TABLE public.bureau_office_keys TO authenticated;
GRANT SELECT ON TABLE public.case_messages TO authenticated;
GRANT SELECT ON TABLE public.case_message_reads TO authenticated;
GRANT SELECT ON TABLE public.month_end_reports TO authenticated;
GRANT SELECT ON TABLE public.icd10_codes TO authenticated;
GRANT SELECT ON TABLE public.procedure_codes_075 TO authenticated;
GRANT SELECT, INSERT ON TABLE public.popia_audit_logs TO authenticated;
GRANT SELECT, UPDATE ON TABLE public.claims TO authenticated;

-- ============================================================
-- 6. Realtime Publication & Storage Buckets
-- ============================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'cases'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.cases;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'case_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.case_messages;
    END IF;
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('stickers', 'stickers', false),
  ('case-documents', 'case-documents', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "stickers_select_own_or_bureau" ON storage.objects;
DROP POLICY IF EXISTS "stickers_insert_authenticated" ON storage.objects;
DROP POLICY IF EXISTS "stickers_update_own" ON storage.objects;
DROP POLICY IF EXISTS "stickers_delete_own" ON storage.objects;

CREATE POLICY "stickers_select_own_or_bureau"
  ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR owner = auth.uid()
      OR public.is_admin()
      OR (
        public.is_office_or_admin()
        AND EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id::text = (storage.foldername(name))[1]
            AND p.bureau_license_id IS NOT NULL
            AND p.bureau_license_id = public.current_user_bureau_id()
        )
      )
    )
  );

CREATE POLICY "stickers_insert_authenticated"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_office_or_admin())
  );

CREATE POLICY "stickers_update_own"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

CREATE POLICY "stickers_delete_own"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
    AND ((storage.foldername(name))[1] = auth.uid()::text OR public.is_admin())
  );

-- ============================================================
-- 7. Seed Starter & Founding Licences + Return Both Keys
-- ============================================================

INSERT INTO public.practice_licenses (
  license_key, plan_tier, status, practice_name, contact_email, monthly_case_limit, max_practitioners, is_listed_directory, notes
)
VALUES
  ('MB-CTB-STARTER-FREE', 'FREE_STARTER', 'active', 'Starter Free Tier', 'support@mediburgh.co.za', 15, 1, false, 'Default 15-case/month starter tier'),
  ('MB-CTB-FOUNDER-075', 'FREE_COMP', 'active', 'MediBurgh Founding Practice', 'support@mediburgh.co.za', NULL, 50, true, 'ClinTech v2 founding workspace')
ON CONFLICT (license_key) DO NOTHING;

NOTIFY pgrst, 'reload schema';

SELECT
  pl.practice_name,
  pl.plan_tier,
  pl.license_key AS practitioner_key,
  bok.office_key AS bureau_office_key
FROM public.practice_licenses pl
LEFT JOIN public.bureau_office_keys bok ON bok.license_id = pl.id
ORDER BY pl.created_at ASC;
