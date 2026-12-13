-- 011_fix_case_documents_storage.sql
-- Restore case-documents bucket access under tenant-isolated Storage RLS

INSERT INTO storage.buckets (id, name, public)
VALUES ('case-documents', 'case-documents', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "stickers_select_own_or_bureau" ON storage.objects;
DROP POLICY IF EXISTS "stickers_insert_authenticated" ON storage.objects;
DROP POLICY IF EXISTS "stickers_update_own" ON storage.objects;
DROP POLICY IF EXISTS "stickers_delete_own" ON storage.objects;

CREATE POLICY "stickers_select_own_or_bureau"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (
      SELECT 1
      FROM public.cases c
      JOIN public.profiles p ON p.id = auth.uid()
      WHERE (
        c.sticker_storage_path = storage.objects.name
        OR c.id::text = (storage.foldername(storage.objects.name))[2]
      )
      AND (
        c.client_id = auth.uid()
        OR (
          p.role IN ('bureau', 'admin')
          AND (
            p.role = 'admin'
            OR (p.bureau_license_id IS NOT NULL AND c.bureau_license_id = p.bureau_license_id)
          )
        )
      )
    )
  )
);

CREATE POLICY "stickers_insert_authenticated"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "stickers_update_own"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
  AND (storage.foldername(name))[1] = auth.uid()::text
)
WITH CHECK (
  bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
  AND (storage.foldername(name))[1] = auth.uid()::text
);

CREATE POLICY "stickers_delete_own"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id IN ('stickers', 'hospital-stickers', 'case-documents')
  AND (storage.foldername(name))[1] = auth.uid()::text
);