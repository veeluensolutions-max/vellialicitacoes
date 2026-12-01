-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 007: HARDENING AUTH/RLS, RBAC E RETENÇÃO LGPD (FASE 7)
-- Referência: Especificação V2 Seção 12 (Segurança, RBAC, Minimização, Retenção e Exclusão)
--
-- Boas práticas Postgres / Supabase aplicadas:
--   - Usa (SELECT auth.uid()) nas políticas RLS para caching por query (initPlan).
--   - Funções SECURITY DEFINER com search_path fixo (public, pg_temp).
--   - Índices explícitos em chaves estrangeiras e colunas usadas em filtros RLS.
--   - Compatibilidade preservada durante a transição do login legado para Supabase Auth:
--     políticas estritas são aplicadas imediatamente para sessões JWT autenticadas;
--     as políticas legadas anon permanecem até a execução do corte final documentado
--     em docs/FASE_7_OPERACAO_E_GOLIVE.md.
-- Rollback correspondente: migrations/rollback/007_v2_security_rls_hardening_down.sql
-- ============================================================================

-- 1. PERFIS RBAC VINCULADOS AO SUPABASE AUTH (4 perfis oficiais V2 + compatibilidade DIRETORIA)
CREATE TABLE IF NOT EXISTS public.user_profiles_rbac (
  id TEXT PRIMARY KEY,
  auth_user_id UUID UNIQUE,
  legacy_user_id TEXT UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'VISUALIZADOR'
    CHECK (role IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA', 'VISUALIZADOR')),
  company_scope TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_scope IN ('ALL', 'excelencia-ambiental', 'veeluen-solutions')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_rbac_auth_uid
  ON public.user_profiles_rbac (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_profiles_rbac_scope
  ON public.user_profiles_rbac (company_scope, role) WHERE active = true;

DROP TRIGGER IF EXISTS trg_user_profiles_rbac_updated_at ON public.user_profiles_rbac;
CREATE TRIGGER trg_user_profiles_rbac_updated_at
  BEFORE UPDATE ON public.user_profiles_rbac
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. FUNÇÕES AUXILIARES DE AUTORIZAÇÃO PARA RLS (SECURITY DEFINER + search_path vazio/seguro)
CREATE OR REPLACE FUNCTION public.vellia_current_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT role FROM public.user_profiles_rbac WHERE auth_user_id = (SELECT auth.uid()) AND active = true LIMIT 1),
    'VISUALIZADOR'
  );
$$;

CREATE OR REPLACE FUNCTION public.vellia_current_company_scope()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT company_scope FROM public.user_profiles_rbac WHERE auth_user_id = (SELECT auth.uid()) AND active = true LIMIT 1),
    'NONE'
  );
$$;

-- Padrão fail-closed: sem sessão JWT autenticada (auth.uid() IS NULL) retorna FALSE.
CREATE OR REPLACE FUNCTION public.vellia_can_access_company(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    CASE
      WHEN (SELECT auth.uid()) IS NULL THEN false
      WHEN public.vellia_current_role() = 'ADMIN' THEN true
      WHEN public.vellia_current_company_scope() = 'ALL' THEN true
      WHEN p_company_id IS NULL OR p_company_id = 'ALL' THEN true
      ELSE public.vellia_current_company_scope() = p_company_id
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.vellia_current_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_current_company_scope() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vellia_current_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_current_company_scope() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) TO authenticated, service_role;

-- 3. POLÍTICAS RLS ESTRITAS PARA SESSÕES AUTENTICADAS (JWT) NAS TABELAS MULTI-EMPRESA V2
--    Importante (Postgres RLS): políticas PERMISSIVE são combinadas com OR.
--    Portanto, as políticas legadas *_all (TO anon, authenticated) são substituídas por:
--      a) *_anon_transition (exclusivamente TO anon, a ser removida no cutover final do Supabase Auth)
--      b) *_tenant_auth (exclusivamente TO authenticated, impondo isolamento por empresa e papel RBAC)
ALTER TABLE public.user_profiles_rbac ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_user_profiles_self_or_admin" ON public.user_profiles_rbac;
CREATE POLICY "vellia_user_profiles_self_or_admin"
  ON public.user_profiles_rbac
  FOR SELECT
  TO authenticated
  USING (
    auth_user_id = (SELECT auth.uid())
    OR (SELECT public.vellia_current_role()) = 'ADMIN'
  );

DROP POLICY IF EXISTS "vellia_user_profiles_admin_write" ON public.user_profiles_rbac;
CREATE POLICY "vellia_user_profiles_admin_write"
  ON public.user_profiles_rbac
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_current_role()) = 'ADMIN')
  WITH CHECK ((SELECT public.vellia_current_role()) = 'ADMIN');

-- Isolamento por empresa para commercial_pipeline sob sessão autenticada
DROP POLICY IF EXISTS "vellia_commercial_pipeline_all" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_anon_transition" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_anon_transition"
  ON public.commercial_pipeline
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_tenant_auth" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_tenant_auth"
  ON public.commercial_pipeline
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para commercial_pipeline_history sob sessão autenticada
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_anon_transition" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_anon_transition"
  ON public.commercial_pipeline_history
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_tenant_auth" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_tenant_auth"
  ON public.commercial_pipeline_history
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.commercial_pipeline cp
      WHERE cp.id = pipeline_id
        AND (SELECT public.vellia_can_access_company(cp.company_id))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.commercial_pipeline cp
      WHERE cp.id = pipeline_id
        AND (SELECT public.vellia_can_access_company(cp.company_id))
    )
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para private_invitations sob sessão autenticada
DROP POLICY IF EXISTS "vellia_private_invites_all" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_private_invites_anon_transition" ON public.private_invitations;
CREATE POLICY "vellia_private_invites_anon_transition"
  ON public.private_invitations
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_private_invitations_tenant_auth" ON public.private_invitations;
CREATE POLICY "vellia_private_invitations_tenant_auth"
  ON public.private_invitations
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para v2_alerts sob sessão autenticada
DROP POLICY IF EXISTS "vellia_v2_alerts_all" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_v2_alerts_anon_transition" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_anon_transition"
  ON public.v2_alerts
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alerts_tenant_auth" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_tenant_auth"
  ON public.v2_alerts
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK ((SELECT public.vellia_can_access_company(company_id)));

-- Isolamento por empresa/usuário para v2_alert_preferences sob sessão autenticada
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences;
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_anon_transition" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_anon_transition"
  ON public.v2_alert_preferences
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_tenant_auth" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_tenant_auth"
  ON public.v2_alert_preferences
  FOR ALL
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())::text
    OR (SELECT public.vellia_current_role()) = 'ADMIN'
  )
  WITH CHECK (
    (
      user_id = (SELECT auth.uid())::text
      OR (SELECT public.vellia_current_role()) = 'ADMIN'
    )
    AND (SELECT public.vellia_can_access_company(company_scope))
  );

-- 4. POLÍTICAS DE RETENÇÃO E EXCLUSÃO LGPD (V2 Seção 12)
CREATE TABLE IF NOT EXISTS public.data_retention_policies (
  table_name TEXT PRIMARY KEY,
  retention_days INTEGER NOT NULL CHECK (retention_days >= 30),
  legal_basis TEXT NOT NULL,
  deletion_strategy TEXT NOT NULL CHECK (deletion_strategy IN ('archive_and_prune', 'anonymize_pii', 'retain_audit')),
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.data_retention_policies (table_name, retention_days, legal_basis, deletion_strategy, notes) VALUES
  ('audit_logs', 1825, 'Obrigação legal / compliance e auditoria', 'retain_audit', 'Retenção de 5 anos; nunca armazenar segredos ou senhas.'),
  ('source_runs', 365, 'Operação técnica e observabilidade', 'archive_and_prune', 'Expurgo anual de telemetria detalhada preservando métricas agregadas.'),
  ('v2_alerts', 180, 'Minimização de dados operacionais', 'archive_and_prune', 'Remover alertas lidos/dispensados após 180 dias.'),
  ('private_invitations', 730, 'Execução comercial e histórico de propostas', 'anonymize_pii', 'Anonimizar remetente pessoal após 2 anos preservando histórico comercial.'),
  ('commercial_pipeline_history', 1825, 'Auditoria comercial e governança', 'retain_audit', 'Retenção de 5 anos para rastreabilidade de propostas e margens.')
ON CONFLICT (table_name) DO NOTHING;

-- Função segura de expurgo de alertas antigos (restrita a ADMIN ou service_role; nunca invocável por anon)
CREATE OR REPLACE FUNCTION public.vellia_prune_old_alerts(p_days INTEGER DEFAULT 180)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted INTEGER := 0;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_jwt_role <> 'service_role'
     AND current_user <> 'postgres'
     AND public.vellia_current_role() <> 'ADMIN' THEN
    RAISE EXCEPTION 'Acesso negado: apenas ADMIN ou service_role pode executar expurgo de alertas.';
  END IF;

  IF p_days < 30 THEN
    RAISE EXCEPTION 'Janela mínima de retenção para alertas é 30 dias.';
  END IF;

  DELETE FROM public.v2_alerts
  WHERE delivery_status IN ('read', 'dismissed')
    AND sent_at < NOW() - make_interval(days => p_days);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.vellia_prune_old_alerts(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vellia_prune_old_alerts(INTEGER) TO authenticated, service_role;

GRANT SELECT ON public.data_retention_policies TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_profiles_rbac TO authenticated;

ALTER TABLE public.data_retention_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "vellia_retention_read_all" ON public.data_retention_policies;
CREATE POLICY "vellia_retention_read_all" ON public.data_retention_policies FOR SELECT TO anon, authenticated USING (true);

SELECT
  (SELECT COUNT(*) FROM public.data_retention_policies) AS total_politicas_retencao,
  (SELECT COUNT(*) FROM public.user_profiles_rbac) AS total_perfis_rbac;
