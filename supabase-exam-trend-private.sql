-- Keep exam trend ledgers in Supabase behind authenticated-user RLS.
-- Apply after supabase-schema.sql on existing projects.

BEGIN;

CREATE TABLE IF NOT EXISTS public.exam_trend_data (
  id TEXT PRIMARY KEY DEFAULT 'global' CHECK (id = 'global'),
  trend_ledger JSONB NOT NULL CHECK (jsonb_typeof(trend_ledger) = 'object'),
  major_ledger JSONB NOT NULL CHECK (jsonb_typeof(major_ledger) = 'object'),
  updated_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

ALTER TABLE public.exam_trend_data ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_trend_data FORCE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.exam_trend_data FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.exam_trend_data TO authenticated;

DROP POLICY IF EXISTS exam_trend_data_read ON public.exam_trend_data;
DROP POLICY IF EXISTS exam_trend_data_admin_insert ON public.exam_trend_data;
DROP POLICY IF EXISTS exam_trend_data_admin_update ON public.exam_trend_data;

CREATE POLICY exam_trend_data_read
  ON public.exam_trend_data FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.app_users u WHERE u.id = auth.uid()));
CREATE POLICY exam_trend_data_admin_insert
  ON public.exam_trend_data FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());
CREATE POLICY exam_trend_data_admin_update
  ON public.exam_trend_data FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

COMMIT;
