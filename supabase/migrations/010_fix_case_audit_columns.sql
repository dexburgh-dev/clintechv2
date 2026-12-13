-- ============================================================================
-- ClinTechBills Migration 010: fix "column old_status of relation
-- case_audit_logs does not exist" on case submit.
--
-- Cause: migration 006's trigger log_case_status_change() writes
-- (old_status, new_status, note) into case_audit_logs, but the live table
-- doesn't have those columns (the app itself writes `details` jsonb).
-- Fix: add the missing columns so BOTH the trigger and the app can log.
-- ============================================================================

BEGIN;

ALTER TABLE public.case_audit_logs
  ADD COLUMN IF NOT EXISTS old_status text,
  ADD COLUMN IF NOT EXISTS new_status text,
  ADD COLUMN IF NOT EXISTS note text,
  ADD COLUMN IF NOT EXISTS details jsonb;

-- The trigger doesn't set `details`; make sure that can't violate NOT NULL
ALTER TABLE public.case_audit_logs
  ALTER COLUMN details SET DEFAULT '{}'::jsonb;

COMMIT;

-- If submit still fails afterwards, run this and send me the output:
--   select column_name, data_type, is_nullable, column_default
--   from information_schema.columns
--   where table_schema = 'public' and table_name = 'case_audit_logs'
--   order by ordinal_position;
--   select conname, pg_get_constraintdef(oid)
--   from pg_constraint where conrelid = 'public.case_audit_logs'::regclass;