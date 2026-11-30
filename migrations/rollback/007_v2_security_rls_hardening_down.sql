-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 007 — HARDENING AUTH/RLS E RETENÇÃO LGPD (FASE 7)
-- Remove exclusivamente políticas, funções e tabelas criadas na Fase 7.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_v2_alerts_tenant_auth" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_private_invitations_tenant_auth" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_tenant_auth" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_user_profiles_admin_write" ON public.user_profiles_rbac;
DROP POLICY IF EXISTS "vellia_user_profiles_self_or_admin" ON public.user_profiles_rbac;
DROP POLICY IF EXISTS "vellia_retention_read_all" ON public.data_retention_policies;

DROP FUNCTION IF EXISTS public.vellia_prune_old_alerts(INTEGER);
DROP FUNCTION IF EXISTS public.vellia_can_access_company(TEXT);
DROP FUNCTION IF EXISTS public.vellia_current_company_scope();
DROP FUNCTION IF EXISTS public.vellia_current_role();

DROP TRIGGER IF EXISTS trg_user_profiles_rbac_updated_at ON public.user_profiles_rbac;

DROP TABLE IF EXISTS public.data_retention_policies;
DROP TABLE IF EXISTS public.user_profiles_rbac;
