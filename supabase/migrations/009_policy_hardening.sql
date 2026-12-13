-- ============================================================================
-- ClinTechBills Migration 009: RLS hardening found by auditing pg_policies
-- Run AFTER 007 and 008.
--
-- Problems in the live policies:
--  1. cases UPDATE: WITH CHECK doesn't restrict the NEW status, so a practitioner
--     can set their own case to BILLED (or edit billing fields) via the API.
--  2. cases INSERT: any bureau office user can insert a case for ANY client_id
--     and ANY bureau_license_id (policy only checks is_office_or_admin()).
--  3. case_audit_logs INSERT: any signed-in user can write audit rows against
--     cases they have no access to (policy only checks actor_id = auth.uid()).
-- ============================================================================

BEGIN;

-- 1. Practitioners may only resubmit; they cannot move a case to billed or
--    touch bureau-owned fields.
CREATE OR REPLACE FUNCTION public.guard_case_client_updates()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key text;
BEGIN
  -- Only constrain the owning practitioner (staff/admin/service role pass)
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

  -- The biller's query text can be cleared on resubmit, never rewritten
  IF NEW.office_query_note IS NOT NULL
     AND NEW.office_query_note IS DISTINCT FROM OLD.office_query_note THEN
    RAISE EXCEPTION 'Query notes can only be written by the Medical Bureau.';
  END IF;

  -- Bureau-owned / system fields (ignored if a column does not exist)
  FOREACH v_key IN ARRAY ARRAY['billed_by', 'billed_at', 'case_ref', 'created_at']
  LOOP
    IF (to_jsonb(NEW) -> v_key) IS DISTINCT FROM (to_jsonb(OLD) -> v_key) THEN
      RAISE EXCEPTION 'Field % can only be changed by the Medical Bureau.', v_key;
    END IF;
  END LOOP;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_cases_guard_client_update ON public.cases;
CREATE TRIGGER trg_cases_guard_client_update
BEFORE UPDATE ON public.cases
FOR EACH ROW EXECUTE FUNCTION public.guard_case_client_updates();

-- 2. Office users may only insert into their own bureau (trigger in 007 stamps
--    bureau_license_id before this check runs)
DROP POLICY IF EXISTS "cases_insert_own_or_office" ON public.cases;
CREATE POLICY "cases_insert_own_or_office"
ON public.cases
FOR INSERT TO authenticated
WITH CHECK (
  client_id = auth.uid()
  OR public.is_admin()
  OR (public.is_office_or_admin()
      AND bureau_license_id IS NOT NULL
      AND bureau_license_id = public.current_user_bureau_id())
);

-- 3. Audit rows only for cases the writer can actually see
DROP POLICY IF EXISTS "Authenticated users insert audit logs" ON public.case_audit_logs;
CREATE POLICY "Authenticated users insert audit logs"
ON public.case_audit_logs
FOR INSERT TO authenticated
WITH CHECK (
  auth.uid() = actor_id
  AND EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_audit_logs.case_id)
);

COMMIT;