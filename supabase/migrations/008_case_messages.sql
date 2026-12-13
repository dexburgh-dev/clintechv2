-- ============================================================================
-- ClinTechBills Migration 008: biller <-> client case threads
-- Run AFTER 007. Replaces the single, overwritten `office_query_note` with a
-- permanent message history per case (queries, clinical-code requests, refund
-- requests, replies). The old column is still kept in sync so the existing
-- "Referred / Queried" UI keeps working.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.case_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  bureau_license_id uuid REFERENCES public.practice_licenses(id) ON DELETE SET NULL,
  author_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_role text NOT NULL CHECK (author_role IN ('client', 'office')),
  kind text NOT NULL CHECK (kind IN ('QUERY', 'CODE_REQUEST', 'REFUND', 'REPLY', 'GENERAL')),
  body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_case_messages_case ON public.case_messages (case_id, created_at);
CREATE INDEX IF NOT EXISTS idx_case_messages_bureau ON public.case_messages (bureau_license_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.case_message_reads (
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_read_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, user_id)
);

ALTER TABLE public.case_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.case_message_reads ENABLE ROW LEVEL SECURITY;

-- Anyone who can see the case can read its thread (the EXISTS runs through the
-- existing RLS on public.cases: owner, same-bureau office, or admin).
DROP POLICY IF EXISTS "case_messages_select" ON public.case_messages;
CREATE POLICY "case_messages_select"
ON public.case_messages
FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.cases c WHERE c.id = case_messages.case_id));

DROP POLICY IF EXISTS "case_message_reads_own" ON public.case_message_reads;
CREATE POLICY "case_message_reads_own"
ON public.case_message_reads
FOR SELECT TO authenticated
USING (user_id = auth.uid());

-- No direct INSERT/UPDATE/DELETE policies: all writes go through the RPCs below.
GRANT SELECT ON TABLE public.case_messages TO authenticated;
GRANT SELECT ON TABLE public.case_message_reads TO authenticated;

-- ----------------------------------------------------------------------------
-- post_case_message: the only way to write to a thread
-- ----------------------------------------------------------------------------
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

  -- If someone is both (an admin viewing their own case), treat them as staff.
  v_role := CASE WHEN v_is_staff THEN 'office' ELSE 'client' END;

  IF p_kind IN ('QUERY', 'CODE_REQUEST') AND v_role <> 'office' THEN
    RAISE EXCEPTION 'Only the Medical Bureau can raise a query or code request.';
  END IF;

  INSERT INTO public.case_messages (case_id, bureau_license_id, author_id, author_role, kind, body)
  VALUES (p_case_id, v_case.bureau_license_id, v_uid, v_role, p_kind, v_body)
  RETURNING * INTO v_row;

  -- Keep the existing status workflow in step with the thread
  IF v_role = 'office' AND p_kind IN ('QUERY', 'CODE_REQUEST') THEN
    UPDATE public.cases
    SET status = 'QUERIED', office_query_note = v_body, updated_at = now()
    WHERE id = p_case_id;
  ELSIF v_role = 'client' AND p_kind = 'REPLY' AND v_case.status = 'QUERIED' THEN
    UPDATE public.cases
    SET status = 'SUBMITTED', office_query_note = NULL, updated_at = now()
    WHERE id = p_case_id;
  END IF;

  -- The author has obviously read the thread up to now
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
  -- only for cases the caller can see
  IF NOT EXISTS (SELECT 1 FROM public.cases WHERE id = p_case_id) THEN
    RETURN;
  END IF;
  INSERT INTO public.case_message_reads (case_id, user_id, last_read_at)
  VALUES (p_case_id, auth.uid(), now())
  ON CONFLICT (case_id, user_id) DO UPDATE SET last_read_at = now();
END;
$$;

-- Unread count per case for the signed-in user (messages from the OTHER side
-- newer than the last time they opened the thread)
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

REVOKE ALL ON FUNCTION public.post_case_message(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_case_thread_read(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.unread_case_threads() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.post_case_message(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_case_thread_read(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unread_case_threads() TO authenticated;

-- ----------------------------------------------------------------------------
-- Backfill: turn every open query note into the first message of its thread
-- ----------------------------------------------------------------------------
INSERT INTO public.case_messages (case_id, bureau_license_id, author_id, author_role, kind, body)
SELECT c.id, c.bureau_license_id, NULL, 'office', 'QUERY', left(trim(c.office_query_note), 2000)
FROM public.cases c
WHERE c.status = 'QUERIED'
  AND c.office_query_note IS NOT NULL
  AND trim(c.office_query_note) <> ''
  AND NOT EXISTS (SELECT 1 FROM public.case_messages m WHERE m.case_id = c.id);

-- ----------------------------------------------------------------------------
-- Realtime (so a new message pops up live on both sides)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'case_messages'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.case_messages;
  END IF;
END $$;

COMMIT;