-- Apply after the existing security and qualification migrations.
BEGIN;

CREATE TABLE IF NOT EXISTS public.school_question_banks (
  school_id UUID PRIMARY KEY REFERENCES public.schools(id) ON DELETE CASCADE,
  version BIGINT NOT NULL DEFAULT 1 CHECK (version > 0),
  content JSONB NOT NULL CHECK (jsonb_typeof(content) = 'object'),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.school_question_banks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.school_question_banks FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_question_banks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.school_question_banks TO authenticated;

CREATE OR REPLACE FUNCTION public.school_question_school_id(teacher_only BOOLEAN DEFAULT FALSE)
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.school_id
  FROM public.app_users AS u
  JOIN public.schools AS s ON s.id = u.school_id
  WHERE u.id = auth.uid()
    AND s.qualification_group = 'judo'
    AND (u.role = 'teacher' OR (NOT teacher_only AND u.role = 'student'))
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.school_question_school_id(BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.school_question_school_id(BOOLEAN) TO authenticated;

DROP POLICY IF EXISTS school_question_read ON public.school_question_banks;
CREATE POLICY school_question_read ON public.school_question_banks FOR SELECT TO authenticated
  USING (school_id = public.school_question_school_id(FALSE));

CREATE OR REPLACE FUNCTION public.save_school_question_bank(expected_version BIGINT, new_content JSONB)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  own_school UUID := public.school_question_school_id(TRUE);
  new_version BIGINT;
BEGIN
  IF own_school IS NULL THEN
    RAISE EXCEPTION '所属する柔整学校の教員のみ登録できます。' USING ERRCODE = '42501';
  END IF;
  IF expected_version IS NULL OR expected_version < 0 OR jsonb_typeof(new_content) IS DISTINCT FROM 'object'
     OR jsonb_typeof(new_content->'questions') IS DISTINCT FROM 'array'
     OR jsonb_typeof(new_content->'images') IS DISTINCT FROM 'array'
     OR octet_length(new_content::text) > 16777216 THEN
    RAISE EXCEPTION '教材データの形式またはサイズが不正です。' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(new_content->'images') AS image
    WHERE jsonb_typeof(image->'name') IS DISTINCT FROM 'string'
      OR jsonb_typeof(image->'path') IS DISTINCT FROM 'string'
      OR split_part(image->>'path', '/', 1) <> own_school::text
      OR image->>'path' !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$'
  ) THEN
    RAISE EXCEPTION '画像の保存先が不正です。' USING ERRCODE = '22023';
  END IF;
  IF expected_version = 0 THEN
    INSERT INTO public.school_question_banks (school_id, content)
    VALUES (own_school, new_content) ON CONFLICT DO NOTHING
    RETURNING version INTO new_version;
  ELSE
    UPDATE public.school_question_banks
    SET content = new_content, version = version + 1, updated_at = now()
    WHERE school_id = own_school AND version = expected_version
    RETURNING version INTO new_version;
  END IF;
  IF new_version IS NULL THEN
    RAISE EXCEPTION '教材が他の教員によって更新されました。再読み込みしてからやり直してください。'
      USING ERRCODE = '40001';
  END IF;
  RETURN new_version;
END;
$$;
REVOKE ALL ON FUNCTION public.save_school_question_bank(BIGINT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_school_question_bank(BIGINT, JSONB) TO authenticated;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('school-question-images', 'school-question-images', FALSE, 5242880, ARRAY['image/png'])
ON CONFLICT (id) DO UPDATE SET public = FALSE, file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS school_question_image_read ON storage.objects;
CREATE POLICY school_question_image_read ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'school-question-images'
    AND split_part(name, '/', 1) = public.school_question_school_id(FALSE)::text);
DROP POLICY IF EXISTS school_question_image_insert ON storage.objects;
CREATE POLICY school_question_image_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'school-question-images'
    AND split_part(name, '/', 1) = public.school_question_school_id(TRUE)::text
    AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.png$');

COMMIT;
