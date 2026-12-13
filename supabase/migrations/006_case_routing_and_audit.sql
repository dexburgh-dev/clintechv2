BEGIN;

-- 1. Set safe defaults on non-nullable cases columns
ALTER TABLE public.cases
  ALTER COLUMN case_ref SET DEFAULT ('CTB-' || to_char(now(), 'YYMMDD') || '-' || upper(substr(md5(random()::text), 1, 5))),
  ALTER COLUMN secondary_icd10 SET DEFAULT '[]'::jsonb,
  ALTER COLUMN tariffs SET DEFAULT '[]'::jsonb,
  ALTER COLUMN validation_status SET DEFAULT 'PENDING',
  ALTER COLUMN validation_findings SET DEFAULT '[]'::jsonb,
  ALTER COLUMN status SET DEFAULT 'SUBMITTED',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();

-- 2. Backfill bureau_license_id and license_id on any existing cases
UPDATE public.cases c
SET
  bureau_license_id = COALESCE(c.bureau_license_id, c.license_id, p.bureau_license_id),
  license_id        = COALESCE(c.license_id, c.bureau_license_id, p.bureau_license_id)
FROM public.profiles p
WHERE p.id = c.client_id
  AND (c.bureau_license_id IS NULL OR c.license_id IS NULL);

-- 3. Auto-stamp bureau_license_id & enforce monthly license case limit on INSERT
CREATE OR REPLACE FUNCTION public.stamp_case_bureau_and_enforce_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile_bureau uuid;
  v_limit integer;
  v_status text;
  v_expires_at timestamptz;
  v_month_count integer;
BEGIN
  IF NEW.client_id IS NULL THEN
    NEW.client_id := auth.uid();
  END IF;

  SELECT bureau_license_id
  INTO v_profile_bureau
  FROM public.profiles
  WHERE id = NEW.client_id;

  NEW.bureau_license_id := COALESCE(NEW.bureau_license_id, NEW.license_id, v_profile_bureau);
  NEW.license_id := COALESCE(NEW.license_id, NEW.bureau_license_id);

  IF TG_OP = 'INSERT' AND NEW.bureau_license_id IS NOT NULL THEN
    SELECT monthly_case_limit, status, expires_at
    INTO v_limit, v_status, v_expires_at
    FROM public.practice_licenses
    WHERE id = NEW.bureau_license_id;

    IF FOUND THEN
      IF lower(COALESCE(v_status, '')) <> 'active' THEN
        RAISE EXCEPTION 'Practice license is %; new cases cannot be submitted', v_status;
      END IF;

      IF v_expires_at IS NOT NULL AND v_expires_at < now() THEN
        RAISE EXCEPTION 'Practice license expired on %', v_expires_at::date;
      END IF;

      IF v_limit IS NOT NULL THEN
        SELECT count(*)
        INTO v_month_count
        FROM public.cases
        WHERE bureau_license_id = NEW.bureau_license_id
          AND date_trunc('month', created_at) = date_trunc('month', now());

        IF v_month_count >= v_limit THEN
          RAISE EXCEPTION 'Monthly case limit (% cases) reached for this license tier', v_limit;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_stamp_bureau ON public.cases;
CREATE TRIGGER trg_cases_stamp_bureau
BEFORE INSERT OR UPDATE ON public.cases
FOR EACH ROW
EXECUTE FUNCTION public.stamp_case_bureau_and_enforce_limit();

-- 4. Guarantee immutable audit trail in case_audit_logs on insert & status transitions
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
    VALUES (
      NEW.id,
      v_actor,
      'CASE_CREATED',
      NULL,
      NEW.status,
      'Case ' || NEW.case_ref || ' created'
    );
  ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.case_audit_logs (case_id, actor_id, action, old_status, new_status, note)
    VALUES (
      NEW.id,
      v_actor,
      'STATUS_CHANGED',
      OLD.status,
      NEW.status,
      COALESCE(NEW.office_query_note, 'Status updated to ' || NEW.status)
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_audit_status ON public.cases;
CREATE TRIGGER trg_cases_audit_status
AFTER INSERT OR UPDATE OF status ON public.cases
FOR EACH ROW
EXECUTE FUNCTION public.log_case_status_change();

-- 5. Add indexes on all RLS filter and foreign key columns
CREATE INDEX IF NOT EXISTS idx_cases_client_id ON public.cases (client_id);
CREATE INDEX IF NOT EXISTS idx_cases_bureau_license_id ON public.cases (bureau_license_id);
CREATE INDEX IF NOT EXISTS idx_cases_status ON public.cases (status);
CREATE INDEX IF NOT EXISTS idx_profiles_bureau_license_id ON public.profiles (bureau_license_id);
CREATE INDEX IF NOT EXISTS idx_case_audit_logs_case_id ON public.case_audit_logs (case_id);

COMMIT;