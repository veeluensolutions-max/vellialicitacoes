-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 007 — HARDENING AUTH/RLS E RETENÇÃO LGPD (FASE 7)
-- Remove exclusivamente políticas, funções e tabelas criadas na Fase 7 e
-- restaura as políticas de compatibilidade das Migrações 005/006 se as tabelas existirem.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_tenant_auth" ON public.v2_alert_preferences;
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_anon_transition" ON public.v2_alert_preferences;
DROP POLICY IF EXISTS "vellia_v2_alerts_tenant_auth" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_v2_alerts_anon_transition" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_private_invitations_tenant_auth" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_private_invites_anon_transition" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_tenant_auth" ON public.commercial_pipeline_history;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_anon_transition" ON public.commercial_pipeline_history;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_tenant_auth" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_anon_transition" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_user_profiles_admin_write" ON public.user_profiles_rbac;
DROP POLICY IF EXISTS "vellia_user_profiles_self_or_admin" ON public.user_profiles_rbac;
DROP POLICY IF EXISTS "vellia_retention_read_all" ON public.data_retention_policies;

DO $$ BEGIN
  IF to_regclass('public.commercial_pipeline') IS NOT NULL THEN
    CREATE POLICY "vellia_commercial_pipeline_all" ON public.commercial_pipeline FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  END IF;
  IF to_regclass('public.commercial_pipeline_history') IS NOT NULL THEN
    CREATE POLICY "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  END IF;
  IF to_regclass('public.private_invitations') IS NOT NULL THEN
    CREATE POLICY "vellia_private_invites_all" ON public.private_invitations FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  END IF;
  IF to_regclass('public.v2_alerts') IS NOT NULL THEN
    CREATE POLICY "vellia_v2_alerts_all" ON public.v2_alerts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  END IF;
  IF to_regclass('public.v2_alert_preferences') IS NOT NULL THEN
    CREATE POLICY "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DROP FUNCTION IF EXISTS public.vellia_prune_old_alerts(INTEGER);
DROP FUNCTION IF EXISTS public.vellia_can_access_company(TEXT);
DROP FUNCTION IF EXISTS public.vellia_current_company_scope();
DROP FUNCTION IF EXISTS public.vellia_current_role();

DROP TRIGGER IF EXISTS trg_user_profiles_rbac_updated_at ON public.user_profiles_rbac;

DROP TABLE IF EXISTS public.data_retention_policies;
DROP TABLE IF EXISTS public.user_profiles_rbac;
