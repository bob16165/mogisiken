-- MogiSiken 商品化向けスキーマ
-- 認証: Supabase Auth (auth.users)
-- 認可: app_users の role / school_id / student_id と各テーブルのRLS
-- AuthユーザーはDashboardまたは管理用Edge Functionから作成する。パスワードはここに保存しない。

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE schools (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE app_users (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  school_id UUID REFERENCES schools(id) ON DELETE RESTRICT,
  student_id TEXT,
  login_id TEXT,
  display_name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CHECK ((role = 'student' AND student_id IS NOT NULL AND school_id IS NOT NULL) OR (role = 'teacher' AND school_id IS NOT NULL) OR role = 'admin')
);

CREATE TABLE student_master (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  student_id TEXT NOT NULL,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  enrollment_year INTEGER,
  course_years INTEGER,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CONSTRAINT student_master_course_years_valid CHECK (course_years IS NULL OR course_years IN (3, 4)),
  CONSTRAINT student_master_academic_info_pair CHECK ((enrollment_year IS NULL) = (course_years IS NULL)),
  CONSTRAINT student_master_enrollment_year_valid CHECK (enrollment_year IS NULL OR enrollment_year BETWEEN 1900 AND 2200)
);

CREATE TABLE exams (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  exam_name TEXT NOT NULL,
  question_layout JSONB NOT NULL DEFAULT '[]'::jsonb,
  question_overrides JSONB NOT NULL DEFAULT '{}'::jsonb,
  hide_correct_answer BOOLEAN DEFAULT false NOT NULL,
  is_published BOOLEAN DEFAULT false NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE student_exam_results (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  student_name TEXT NOT NULL,
  required_score INTEGER DEFAULT 0 NOT NULL,
  anatomy_score INTEGER DEFAULT 0 NOT NULL,
  physiology_score INTEGER DEFAULT 0 NOT NULL,
  kinesiology_score INTEGER DEFAULT 0 NOT NULL,
  pathology_score INTEGER DEFAULT 0 NOT NULL,
  hygiene_score INTEGER DEFAULT 0 NOT NULL,
  rehabilitation_score INTEGER DEFAULT 0 NOT NULL,
  general_clinical_score INTEGER DEFAULT 0 NOT NULL,
  surgery_score INTEGER DEFAULT 0 NOT NULL,
  orthopedics_score INTEGER DEFAULT 0 NOT NULL,
  judo_therapy_score INTEGER DEFAULT 0 NOT NULL,
  question_details JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE(exam_id, student_id)
);

CREATE TABLE source_mapping (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
  subject_name TEXT,
  source_number TEXT NOT NULL,
  item_name TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE(school_id, subject_name, source_number)
);

CREATE TABLE exam_trend_data (
  id TEXT PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  trend_ledger JSONB NOT NULL CHECK (jsonb_typeof(trend_ledger) = 'object'),
  major_ledger JSONB NOT NULL CHECK (jsonb_typeof(major_ledger) = 'object'),
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE student_chat_messages (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  exam_id UUID REFERENCES exams(id) ON DELETE SET NULL,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  provider TEXT DEFAULT 'local' NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE TABLE student_study_tasks (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  exam_id UUID NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL,
  task_key TEXT NOT NULL,
  day_label TEXT NOT NULL,
  subject_name TEXT,
  task_text TEXT NOT NULL,
  is_done BOOLEAN DEFAULT false NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  UNIQUE(student_id, exam_id, task_key)
);

CREATE TABLE maintenance_announcements (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  content TEXT NOT NULL CHECK (char_length(btrim(content)) BETWEEN 1 AND 5000),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by UUID NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  CONSTRAINT maintenance_announcements_valid_period CHECK (ends_at > starts_at)
);

CREATE TABLE maintenance_announcement_reads (
  announcement_id UUID NOT NULL REFERENCES maintenance_announcements(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  read_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
  PRIMARY KEY (announcement_id, user_id)
);

CREATE INDEX idx_app_users_school ON app_users(school_id);
CREATE INDEX idx_results_school_student ON student_exam_results(school_id, student_id);
CREATE INDEX idx_exams_school ON exams(school_id);
CREATE INDEX idx_chat_school_student ON student_chat_messages(school_id, student_id);
CREATE INDEX idx_tasks_school_student ON student_study_tasks(school_id, student_id);
CREATE INDEX idx_maintenance_announcements_ends_at ON maintenance_announcements(ends_at);

ALTER TABLE app_users
  ADD CONSTRAINT app_users_school_student_key UNIQUE (school_id, student_id);

ALTER TABLE app_users
  ADD CONSTRAINT app_users_login_id_key UNIQUE (login_id);

ALTER TABLE student_master
  ADD CONSTRAINT student_master_school_student_key UNIQUE (school_id, student_id);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM app_users
    WHERE id = auth.uid()
      AND role = 'admin'
      AND (auth.jwt() ->> 'aal') = 'aal2'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_teacher_of(target_school UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM app_users
    WHERE id = auth.uid()
      AND (
        (role = 'teacher' AND school_id = target_school)
        OR (role = 'admin' AND (auth.jwt() ->> 'aal') = 'aal2')
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.is_student_owner(target_school UUID, target_student_id TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM app_users WHERE id = auth.uid() AND role = 'student' AND school_id = target_school AND student_id = target_student_id);
$$;

CREATE OR REPLACE FUNCTION public.can_receive_maintenance_notices()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM app_users
    WHERE id = auth.uid() AND role IN ('student', 'teacher')
  );
$$;

ALTER TABLE schools ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_master ENABLE ROW LEVEL SECURITY;
ALTER TABLE exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_mapping ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_trend_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_chat_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE student_study_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_announcement_reads ENABLE ROW LEVEL SECURITY;

-- テーブル所有者や誤った接続経路によるRLSバイパスも防ぐ。本番DBではRLSを強制する。
ALTER TABLE schools FORCE ROW LEVEL SECURITY;
ALTER TABLE app_users FORCE ROW LEVEL SECURITY;
ALTER TABLE student_master FORCE ROW LEVEL SECURITY;
ALTER TABLE exams FORCE ROW LEVEL SECURITY;
ALTER TABLE student_exam_results FORCE ROW LEVEL SECURITY;
ALTER TABLE source_mapping FORCE ROW LEVEL SECURITY;
ALTER TABLE exam_trend_data FORCE ROW LEVEL SECURITY;
ALTER TABLE student_chat_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE student_study_tasks FORCE ROW LEVEL SECURITY;
ALTER TABLE maintenance_announcements FORCE ROW LEVEL SECURITY;
ALTER TABLE maintenance_announcement_reads FORCE ROW LEVEL SECURITY;

-- anonロールから業務テーブルへ直接到達できないようにする。
REVOKE ALL ON TABLE schools, app_users, student_master, exams, student_exam_results,
  source_mapping, exam_trend_data, student_chat_messages, student_study_tasks,
  maintenance_announcements, maintenance_announcement_reads FROM anon;

REVOKE ALL ON TABLE exam_trend_data FROM PUBLIC, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE exam_trend_data TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE maintenance_announcements TO authenticated;
GRANT SELECT, INSERT ON TABLE maintenance_announcement_reads TO authenticated;

CREATE POLICY schools_read_member ON schools FOR SELECT TO authenticated USING (public.is_teacher_of(id) OR EXISTS (SELECT 1 FROM app_users u WHERE u.id = auth.uid() AND u.school_id = id));
CREATE POLICY app_users_self_or_school_teacher ON app_users FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_teacher_of(school_id));
CREATE POLICY app_users_admin_write ON app_users FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY student_master_read ON student_master FOR SELECT TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY student_master_teacher_write ON student_master FOR INSERT TO authenticated WITH CHECK (public.is_teacher_of(school_id));
CREATE POLICY student_master_teacher_update ON student_master FOR UPDATE TO authenticated USING (public.is_teacher_of(school_id)) WITH CHECK (public.is_teacher_of(school_id));
CREATE POLICY student_master_teacher_delete ON student_master FOR DELETE TO authenticated USING (public.is_teacher_of(school_id));
CREATE POLICY exams_read ON exams FOR SELECT TO authenticated USING (public.is_teacher_of(school_id) OR (is_published AND EXISTS (SELECT 1 FROM app_users u WHERE u.id = auth.uid() AND u.role = 'student' AND u.school_id = exams.school_id)));
CREATE POLICY exams_teacher_write ON exams FOR ALL TO authenticated USING (public.is_teacher_of(school_id)) WITH CHECK (public.is_teacher_of(school_id) AND created_by = auth.uid());
CREATE POLICY results_read ON student_exam_results FOR SELECT TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY results_teacher_write ON student_exam_results FOR ALL TO authenticated USING (public.is_teacher_of(school_id)) WITH CHECK (public.is_teacher_of(school_id));
CREATE POLICY source_mapping_read ON source_mapping FOR SELECT TO authenticated USING (school_id IS NULL OR public.is_teacher_of(school_id) OR EXISTS (SELECT 1 FROM app_users u WHERE u.id = auth.uid() AND u.school_id = source_mapping.school_id));
CREATE POLICY source_mapping_admin_write ON source_mapping FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY exam_trend_data_read ON exam_trend_data FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM app_users u WHERE u.id = auth.uid()));
CREATE POLICY exam_trend_data_admin_insert ON exam_trend_data FOR INSERT TO authenticated WITH CHECK (public.is_admin());
CREATE POLICY exam_trend_data_admin_update ON exam_trend_data FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY chat_owner_read ON student_chat_messages FOR SELECT TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY chat_owner_user_insert ON student_chat_messages FOR INSERT TO authenticated WITH CHECK (role = 'user' AND public.is_student_owner(school_id, student_id));
CREATE POLICY chat_owner_user_update ON student_chat_messages FOR UPDATE TO authenticated USING (role = 'user' AND public.is_student_owner(school_id, student_id)) WITH CHECK (role = 'user' AND public.is_student_owner(school_id, student_id));
CREATE POLICY chat_owner_delete ON student_chat_messages FOR DELETE TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY task_owner_read ON student_study_tasks FOR SELECT TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY task_owner_insert ON student_study_tasks FOR INSERT TO authenticated WITH CHECK (public.is_student_owner(school_id, student_id));
CREATE POLICY task_owner_update ON student_study_tasks FOR UPDATE TO authenticated USING (public.is_student_owner(school_id, student_id)) WITH CHECK (public.is_student_owner(school_id, student_id));
CREATE POLICY task_owner_delete ON student_study_tasks FOR DELETE TO authenticated USING (public.is_student_owner(school_id, student_id) OR public.is_teacher_of(school_id));
CREATE POLICY maintenance_announcements_admin_manage ON maintenance_announcements FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
CREATE POLICY maintenance_announcements_recipient_read ON maintenance_announcements FOR SELECT TO authenticated USING (public.can_receive_maintenance_notices() AND ends_at > NOW());
CREATE POLICY maintenance_announcement_reads_owner_read ON maintenance_announcement_reads FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY maintenance_announcement_reads_owner_insert ON maintenance_announcement_reads FOR INSERT TO authenticated WITH CHECK (user_id = auth.uid() AND public.can_receive_maintenance_notices());

-- 認可判定用関数も匿名クライアントから直接実行できないようにする。
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_teacher_of(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_student_owner(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_receive_maintenance_notices() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_teacher_of(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_student_owner(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_receive_maintenance_notices() TO authenticated, service_role;

-- 初期アカウントはINSERTしない。Supabase Authでユーザーを作成後、app_usersへ管理者が紐付ける。
