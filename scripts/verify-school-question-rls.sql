-- SQL Editor: replace all five UUIDs with dedicated test accounts before running.
-- Both test schools must have no existing school_question_banks row.
-- Only synthetic test rows are written, and all writes are rolled back.
DO $$
DECLARE
  teacher_a UUID := '00000000-0000-0000-0000-000000000001';
  student_a UUID := '00000000-0000-0000-0000-000000000002';
  teacher_b UUID := '00000000-0000-0000-0000-000000000003';
  student_b UUID := '00000000-0000-0000-0000-000000000004';
  admin_user UUID := '00000000-0000-0000-0000-000000000005';
  school_a UUID;
  school_b UUID;
  identity UUID;
  blocked BOOLEAN;
  content JSONB := '{"questions":[],"images":[]}'::jsonb;
BEGIN
  SELECT school_id INTO school_a FROM public.app_users WHERE id = teacher_a AND role = 'teacher';
  SELECT school_id INTO school_b FROM public.app_users WHERE id = teacher_b AND role = 'teacher';
  IF school_a IS NULL OR school_b IS NULL OR school_a = school_b
    OR NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = student_a AND role = 'student' AND school_id = school_a)
    OR NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = student_b AND role = 'student' AND school_id = school_b)
    OR NOT EXISTS (SELECT 1 FROM public.app_users WHERE id = admin_user AND role = 'admin')
    OR EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id IN (school_a, school_b)) THEN
    RAISE EXCEPTION '別々のテスト校2校、各校の学生・教員、管理者と空の教材領域が必要です。';
  END IF;

  BEGIN
    PERFORM set_config('request.jwt.claim.sub', teacher_a::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', teacher_a, 'role', 'authenticated')::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
    IF public.save_school_question_bank(0, content) <> 1 THEN RAISE EXCEPTION '教員Aの教材保存に失敗しました。'; END IF;
    INSERT INTO storage.objects (bucket_id, name) VALUES ('school-question-images', school_a::text || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png');
    blocked := FALSE;
    BEGIN
      INSERT INTO storage.objects (bucket_id, name) VALUES ('school-question-images', school_b::text || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png');
    EXCEPTION WHEN insufficient_privilege THEN blocked := TRUE;
    END;
    IF NOT blocked THEN RAISE EXCEPTION '教員Aが別校に画像を登録できます。'; END IF;

    PERFORM set_config('request.jwt.claim.sub', teacher_b::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', teacher_b, 'role', 'authenticated')::text, true);
    IF EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id = school_a)
      OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'school-question-images' AND name LIKE school_a::text || '/%')
    THEN RAISE EXCEPTION '教員Bが別校の教材を読めます。'; END IF;
    IF public.save_school_question_bank(0, content) <> 1 THEN RAISE EXCEPTION '教員Bの教材保存に失敗しました。'; END IF;
    INSERT INTO storage.objects (bucket_id, name) VALUES ('school-question-images', school_b::text || '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png');

    FOREACH identity IN ARRAY ARRAY[student_a, student_b, admin_user] LOOP
      PERFORM set_config('request.jwt.claim.sub', identity::text, true);
      PERFORM set_config('request.jwt.claims', json_build_object('sub', identity, 'role', 'authenticated')::text, true);
      IF identity = student_a AND (
        NOT EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id = school_a)
        OR EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id = school_b)
        OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'school-question-images' AND name LIKE school_b::text || '/%')
      ) THEN RAISE EXCEPTION '学生Aの学校別アクセス制御が不正です。'; END IF;
      IF identity = student_b AND (
        NOT EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id = school_b)
        OR EXISTS (SELECT 1 FROM public.school_question_banks WHERE school_id = school_a)
        OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'school-question-images' AND name LIKE school_a::text || '/%')
      ) THEN RAISE EXCEPTION '学生Bの学校別アクセス制御が不正です。'; END IF;
      IF identity = admin_user AND (
        EXISTS (SELECT 1 FROM public.school_question_banks)
        OR EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id = 'school-question-images')
      ) THEN RAISE EXCEPTION '管理者が通常権限で教材を読めます。'; END IF;
      blocked := FALSE;
      BEGIN
        PERFORM public.save_school_question_bank(1, content);
      EXCEPTION WHEN insufficient_privilege THEN blocked := TRUE;
      END;
      IF NOT blocked THEN RAISE EXCEPTION '学生または管理者が教材を更新できます。'; END IF;
      blocked := FALSE;
      BEGIN
        INSERT INTO storage.objects (bucket_id, name) VALUES ('school-question-images', school_a::text || '/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png');
      EXCEPTION WHEN insufficient_privilege THEN blocked := TRUE;
      END;
      IF NOT blocked THEN RAISE EXCEPTION '学生または管理者が画像を登録できます。'; END IF;
    END LOOP;

    PERFORM set_config('request.jwt.claim.sub', teacher_a::text, true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', teacher_a, 'role', 'authenticated')::text, true);
    blocked := FALSE;
    BEGIN
      PERFORM public.save_school_question_bank(0, content);
    EXCEPTION WHEN serialization_failure THEN blocked := TRUE;
    END;
    IF NOT blocked THEN RAISE EXCEPTION '古いバージョンで教材を上書きできます。'; END IF;
    RAISE SQLSTATE 'P0002' USING MESSAGE = 'rollback synthetic test data';
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    RAISE NOTICE '学校別アクセス制御と同時更新拒否を確認しました。テストデータはロールバックされました。';
  END;
END;
$$;
