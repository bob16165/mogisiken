-- Apply after the existing security, qualification and past-question storage SQL.
BEGIN;

CREATE TABLE IF NOT EXISTS public.original_question_school_access (
  school_id UUID PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE
);

ALTER TABLE public.original_question_school_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.original_question_school_access FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.original_question_school_access FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.original_question_school_access TO authenticated;

DROP POLICY IF EXISTS original_school_access_read ON public.original_question_school_access;
CREATE POLICY original_school_access_read ON public.original_question_school_access FOR SELECT TO authenticated
  USING (public.is_admin() OR EXISTS (
    SELECT 1 FROM public.app_users u
    WHERE u.id = auth.uid() AND u.role IN ('student', 'teacher')
      AND u.school_id = original_question_school_access.school_id
  ));
DROP POLICY IF EXISTS original_school_access_insert ON public.original_question_school_access;
CREATE POLICY original_school_access_insert ON public.original_question_school_access FOR INSERT TO authenticated
  WITH CHECK (public.is_admin() AND EXISTS (
    SELECT 1 FROM public.schools s
    WHERE s.id = original_question_school_access.school_id AND s.qualification_group = 'judo'
  ));
DROP POLICY IF EXISTS original_school_access_delete ON public.original_question_school_access;
CREATE POLICY original_school_access_delete ON public.original_question_school_access FOR DELETE TO authenticated
  USING (public.is_admin());

CREATE OR REPLACE FUNCTION public.can_access_original_questions()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.app_users u
    JOIN public.schools s ON s.id = u.school_id
    JOIN public.original_question_school_access a ON a.school_id = s.id
    WHERE u.id = auth.uid()
      AND u.role IN ('student', 'teacher')
      AND s.qualification_group = 'judo'
  );
$$;
REVOKE ALL ON FUNCTION public.can_access_original_questions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_original_questions() TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('original-question-content', 'original-question-content', FALSE, 10485760,
  ARRAY['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS original_question_authorized_select ON storage.objects;
CREATE POLICY original_question_authorized_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'original-question-content' AND public.can_access_original_questions()
    AND (name = 'workbook.xlsx' OR name LIKE 'images/%'));

COMMIT;
