-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 012: CUTOVER FINAL SUPABASE AUTH + RBAC (FASE 7)
--
-- ATENÇÃO — MIGRAÇÃO DE CUTOVER (NÃO EXECUTAR ANTES DO PROVISIONAMENTO!):
--   Pré-requisitos obrigatórios antes de rodar no SQL Editor do Supabase:
--     1. Migrações 001–011 já aplicadas (`migrations/000_all_v2_migrations_bundle.sql`).
--     2. Contas migradas para `auth.users` e vinculadas em `public.user_profiles_rbac`
--        via `node scripts/provision-supabase-auth-users.mjs --apply`.
--     3. `SUPABASE_SERVICE_ROLE_KEY` configurada nos GitHub Actions Secrets para os robôs.
--     4. `VITE_FF_V2_SUPABASE_AUTH=true` validado em produção com login JWT real.
--
-- Proteções implementadas (Boas Práticas Supabase & Postgres):
--   - Trava pre-flight anti-lockout: aborta a transação se não houver >= 1 ADMIN ativo
--     em `public.user_profiles_rbac` vinculado a um usuário existente em `auth.users`.
--   - Fail-closed real: `vellia_current_role()` retorna 'NONE' sem perfil ativo;
--     `vellia_is_active_user()` impede sessões anônimas ou órfãs de passarem `TO authenticated`.
--   - Nunca usa `auth.role()` (depreciado) nem `user_metadata` para decisões de autorização.
--   - Envolve funções com `(SELECT ...)` para caching por consulta (initPlan) e adiciona
--     índices explícitos nas colunas usadas em predicados RLS.
--   - Remove todas as 5 políticas `*_anon_transition` (Migração 007) e revoga acesso `anon`
--     das 24 tabelas V2 sem tocar nem destruir nenhuma tabela legada.
--
-- Rollback imediato: `migrations/rollback/012_v2_auth_rbac_cutover_down.sql`
-- Runbook completo:  `docs/RUNBOOK_CUTOVER_AUTH_RBAC.md`
-- ============================================================================

BEGIN;

-- 1. TRAVA PRE-FLIGHT ANTI-LOCKOUT (IMPEDE CORTE ACIDENTAL ANTES DO PROVISIONAMENTO)
DO $$
DECLARE
  v_active_admins INTEGER := 0;
BEGIN
  IF to_regclass('public.user_profiles_rbac') IS NULL THEN
    RAISE EXCEPTION 'Pre-flight bloqueado: tabela public.user_profiles_rbac ausente. Aplique 000_all_v2_migrations_bundle.sql (001–011) antes da 012.';
  END IF;

  SELECT COUNT(*)
    INTO v_active_admins
  FROM public.user_profiles_rbac p
  JOIN auth.users au ON au.id = p.auth_user_id
  WHERE p.active = true
    AND p.role = 'ADMIN';

  IF v_active_admins < 1 THEN
    RAISE EXCEPTION 'Pre-flight anti-lockout bloqueado: nenhum ADMIN ativo em public.user_profiles_rbac vinculado a auth.users. Execute `node scripts/provision-supabase-auth-users.mjs --apply` antes de aplicar a Migração 012.';
  END IF;
END $$;

-- 2. INTEGRIDADE REFERENCIAL OPCIONAL ENTRE user_profiles_rbac.auth_user_id E auth.users(id)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_user_profiles_rbac_auth_user'
      AND conrelid = 'public.user_profiles_rbac'::regclass
  ) THEN
    ALTER TABLE public.user_profiles_rbac
      ADD CONSTRAINT fk_user_profiles_rbac_auth_user
      FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 3. ENDURECIMENTO FAIL-CLOSED DAS FUNÇÕES AUXILIARES DE AUTORIZAÇÃO RBAC
--    (SECURITY DEFINER com SET search_path = '' e verificação explícita de auth.uid())
CREATE OR REPLACE FUNCTION public.vellia_is_active_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    (SELECT auth.uid()) IS NOT NULL
    AND EXISTS (
      SELECT 1
      FROM public.user_profiles_rbac
      WHERE auth_user_id = (SELECT auth.uid())
        AND active = true
    );
$$;

CREATE OR REPLACE FUNCTION public.vellia_current_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN 'NONE'
    ELSE COALESCE(
      (
        SELECT role
        FROM public.user_profiles_rbac
        WHERE auth_user_id = (SELECT auth.uid())
          AND active = true
        LIMIT 1
      ),
      'NONE'
    )
  END;
$$;

CREATE OR REPLACE FUNCTION public.vellia_current_company_scope()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (SELECT auth.uid()) IS NULL THEN 'NONE'
    ELSE COALESCE(
      (
        SELECT company_scope
        FROM public.user_profiles_rbac
        WHERE auth_user_id = (SELECT auth.uid())
          AND active = true
        LIMIT 1
      ),
      'NONE'
    )
  END;
$$;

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
      WHEN public.vellia_current_role() = 'NONE' THEN false
      WHEN public.vellia_current_role() = 'ADMIN' THEN true
      WHEN public.vellia_current_company_scope() = 'ALL' THEN true
      WHEN p_company_id IS NULL OR p_company_id = 'ALL' THEN true
      ELSE public.vellia_current_company_scope() = p_company_id
    END;
$$;

CREATE OR REPLACE FUNCTION public.vellia_can_access_company_list(p_company_ids JSONB)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    CASE
      WHEN (SELECT auth.uid()) IS NULL THEN false
      WHEN public.vellia_current_role() = 'NONE' THEN false
      WHEN public.vellia_current_role() = 'ADMIN' THEN true
      WHEN public.vellia_current_company_scope() = 'ALL' THEN true
      WHEN p_company_ids IS NULL
        OR jsonb_typeof(p_company_ids) <> 'array'
        OR jsonb_array_length(p_company_ids) = 0 THEN true
      ELSE p_company_ids ? public.vellia_current_company_scope()
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.vellia_is_active_user() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_current_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_current_company_scope() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_can_access_company_list(JSONB) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.vellia_is_active_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_current_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_current_company_scope() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_can_access_company_list(JSONB) TO authenticated, service_role;

-- 4. ÍNDICES DE PERFORMANCE PARA COLUNAS FILTRADAS POR RLS
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_company_id
  ON public.commercial_pipeline (company_id);
CREATE INDEX IF NOT EXISTS idx_private_invitations_company_id
  ON public.private_invitations (company_id);
CREATE INDEX IF NOT EXISTS idx_v2_alerts_company_id
  ON public.v2_alerts (company_id);
CREATE INDEX IF NOT EXISTS idx_v2_alert_prefs_user_id
  ON public.v2_alert_preferences (user_id);
CREATE INDEX IF NOT EXISTS idx_review_queue_company_id
  ON public.opportunity_review_queue (company_id);
CREATE INDEX IF NOT EXISTS idx_future_signals_company_id
  ON public.future_commercial_signals (company_id);

-- 5. REMOÇÃO DEFINITIVA DAS 5 POLÍTICAS `*_anon_transition` (MIGRAÇÃO 007)
DROP POLICY IF EXISTS "vellia_commercial_pipeline_anon_transition" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_anon_transition" ON public.commercial_pipeline_history;
DROP POLICY IF EXISTS "vellia_private_invites_anon_transition" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_v2_alerts_anon_transition" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_anon_transition" ON public.v2_alert_preferences;

-- 6. SUBSTITUIÇÃO DAS POLÍTICAS PERMISSIVAS `TO anon, authenticated` NAS DEMAIS TABELAS V2
--    Todas as políticas abaixo usam exclusivamente `TO authenticated` + verificação de perfil ativo/RBAC.

-- 6.1. Catálogo & Governança (leitura: usuário ativo; escrita: ADMIN / GESTOR_EMPRESA / DIRETORIA)
DROP POLICY IF EXISTS "vellia_sources_all" ON public.sources;
DROP POLICY IF EXISTS "vellia_sources_auth_select" ON public.sources;
DROP POLICY IF EXISTS "vellia_sources_auth_write" ON public.sources;
CREATE POLICY "vellia_sources_auth_select" ON public.sources
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_sources_auth_write" ON public.sources
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'));

DROP POLICY IF EXISTS "vellia_buyers_all" ON public.buyers;
DROP POLICY IF EXISTS "vellia_buyers_auth_select" ON public.buyers;
DROP POLICY IF EXISTS "vellia_buyers_auth_write" ON public.buyers;
CREATE POLICY "vellia_buyers_auth_select" ON public.buyers
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_buyers_auth_write" ON public.buyers
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

DROP POLICY IF EXISTS "vellia_buyer_sources_all" ON public.buyer_sources;
DROP POLICY IF EXISTS "vellia_buyer_sources_auth_select" ON public.buyer_sources;
DROP POLICY IF EXISTS "vellia_buyer_sources_auth_write" ON public.buyer_sources;
CREATE POLICY "vellia_buyer_sources_auth_select" ON public.buyer_sources
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_buyer_sources_auth_write" ON public.buyer_sources
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'));

DROP POLICY IF EXISTS "vellia_service_taxonomy_all" ON public.service_taxonomy;
DROP POLICY IF EXISTS "vellia_service_taxonomy_auth_select" ON public.service_taxonomy;
DROP POLICY IF EXISTS "vellia_service_taxonomy_auth_write" ON public.service_taxonomy;
CREATE POLICY "vellia_service_taxonomy_auth_select" ON public.service_taxonomy
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_service_taxonomy_auth_write" ON public.service_taxonomy
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'));

DROP POLICY IF EXISTS "vellia_private_platforms_all" ON public.private_platforms;
DROP POLICY IF EXISTS "vellia_private_platforms_auth_select" ON public.private_platforms;
DROP POLICY IF EXISTS "vellia_private_platforms_auth_write" ON public.private_platforms;
CREATE POLICY "vellia_private_platforms_auth_select" ON public.private_platforms
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_private_platforms_auth_write" ON public.private_platforms
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA'));

-- 6.2. Telemetria & Proveniência (workers server-side usam service_role; UI usa JWT autenticado)
DROP POLICY IF EXISTS "vellia_source_runs_rw" ON public.source_runs;
DROP POLICY IF EXISTS "vellia_source_runs_auth_select" ON public.source_runs;
DROP POLICY IF EXISTS "vellia_source_runs_auth_write" ON public.source_runs;
CREATE POLICY "vellia_source_runs_auth_select" ON public.source_runs
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_source_runs_auth_write" ON public.source_runs
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

DROP POLICY IF EXISTS "vellia_source_cursors_rw" ON public.source_cursors;
DROP POLICY IF EXISTS "vellia_source_cursors_auth_select" ON public.source_cursors;
DROP POLICY IF EXISTS "vellia_source_cursors_auth_write" ON public.source_cursors;
CREATE POLICY "vellia_source_cursors_auth_select" ON public.source_cursors
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_source_cursors_auth_write" ON public.source_cursors
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

DROP POLICY IF EXISTS "vellia_opportunity_sources_rw" ON public.opportunity_sources;
DROP POLICY IF EXISTS "vellia_opportunity_sources_auth_select" ON public.opportunity_sources;
DROP POLICY IF EXISTS "vellia_opportunity_sources_auth_write" ON public.opportunity_sources;
CREATE POLICY "vellia_opportunity_sources_auth_select" ON public.opportunity_sources
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_opportunity_sources_auth_write" ON public.opportunity_sources
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

DROP POLICY IF EXISTS "vellia_opportunity_documents_rw" ON public.opportunity_documents;
DROP POLICY IF EXISTS "vellia_opportunity_documents_auth_select" ON public.opportunity_documents;
DROP POLICY IF EXISTS "vellia_opportunity_documents_auth_write" ON public.opportunity_documents;
CREATE POLICY "vellia_opportunity_documents_auth_select" ON public.opportunity_documents
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_opportunity_documents_auth_write" ON public.opportunity_documents
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

-- 6.3. Qualificação, Revisão Humana & Deduplicação (isolamento por empresa)
DROP POLICY IF EXISTS "vellia_opportunity_matches_rw" ON public.opportunity_matches;
DROP POLICY IF EXISTS "vellia_opportunity_matches_tenant_select" ON public.opportunity_matches;
DROP POLICY IF EXISTS "vellia_opportunity_matches_tenant_write" ON public.opportunity_matches;
CREATE POLICY "vellia_opportunity_matches_tenant_select" ON public.opportunity_matches
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)));
CREATE POLICY "vellia_opportunity_matches_tenant_write" ON public.opportunity_matches
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

DROP POLICY IF EXISTS "vellia_review_queue_rw" ON public.opportunity_review_queue;
DROP POLICY IF EXISTS "vellia_review_queue_tenant_select" ON public.opportunity_review_queue;
DROP POLICY IF EXISTS "vellia_review_queue_tenant_write" ON public.opportunity_review_queue;
CREATE POLICY "vellia_review_queue_tenant_select" ON public.opportunity_review_queue
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)));
CREATE POLICY "vellia_review_queue_tenant_write" ON public.opportunity_review_queue
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

DROP POLICY IF EXISTS "vellia_merge_suggestions_rw" ON public.merge_suggestions;
DROP POLICY IF EXISTS "vellia_merge_suggestions_auth_select" ON public.merge_suggestions;
DROP POLICY IF EXISTS "vellia_merge_suggestions_auth_write" ON public.merge_suggestions;
CREATE POLICY "vellia_merge_suggestions_auth_select" ON public.merge_suggestions
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_merge_suggestions_auth_write" ON public.merge_suggestions
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'))
  WITH CHECK ((SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA'));

-- 6.4. Radar Futuro (PCA, Contratos, Atas e Sinais — isolamento por company_ids / company_id)
DROP POLICY IF EXISTS "vellia_procurement_plans_all" ON public.procurement_plans;
DROP POLICY IF EXISTS "vellia_procurement_plans_tenant_select" ON public.procurement_plans;
DROP POLICY IF EXISTS "vellia_procurement_plans_tenant_write" ON public.procurement_plans;
CREATE POLICY "vellia_procurement_plans_tenant_select" ON public.procurement_plans
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company_list(company_ids)));
CREATE POLICY "vellia_procurement_plans_tenant_write" ON public.procurement_plans
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

DROP POLICY IF EXISTS "vellia_public_contracts_all" ON public.public_contracts;
DROP POLICY IF EXISTS "vellia_public_contracts_tenant_select" ON public.public_contracts;
DROP POLICY IF EXISTS "vellia_public_contracts_tenant_write" ON public.public_contracts;
CREATE POLICY "vellia_public_contracts_tenant_select" ON public.public_contracts
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company_list(company_ids)));
CREATE POLICY "vellia_public_contracts_tenant_write" ON public.public_contracts
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

DROP POLICY IF EXISTS "vellia_atas_all" ON public.price_registration_atas;
DROP POLICY IF EXISTS "vellia_atas_tenant_select" ON public.price_registration_atas;
DROP POLICY IF EXISTS "vellia_atas_tenant_write" ON public.price_registration_atas;
CREATE POLICY "vellia_atas_tenant_select" ON public.price_registration_atas
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company_list(company_ids)));
CREATE POLICY "vellia_atas_tenant_write" ON public.price_registration_atas
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

DROP POLICY IF EXISTS "vellia_future_signals_all" ON public.future_commercial_signals;
DROP POLICY IF EXISTS "vellia_future_signals_tenant_select" ON public.future_commercial_signals;
DROP POLICY IF EXISTS "vellia_future_signals_tenant_write" ON public.future_commercial_signals;
CREATE POLICY "vellia_future_signals_tenant_select" ON public.future_commercial_signals
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)));
CREATE POLICY "vellia_future_signals_tenant_write" ON public.future_commercial_signals
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- 6.5. Compras Privadas (contas-alvo isoladas por company_ids)
DROP POLICY IF EXISTS "vellia_private_targets_all" ON public.private_target_accounts;
DROP POLICY IF EXISTS "vellia_private_targets_tenant_select" ON public.private_target_accounts;
DROP POLICY IF EXISTS "vellia_private_targets_tenant_write" ON public.private_target_accounts;
CREATE POLICY "vellia_private_targets_tenant_select" ON public.private_target_accounts
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_can_access_company_list(company_ids)));
CREATE POLICY "vellia_private_targets_tenant_write" ON public.private_target_accounts
  FOR ALL TO authenticated
  USING (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  )
  WITH CHECK (
    (SELECT public.vellia_can_access_company_list(company_ids))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- 6.6. Retenção LGPD (somente usuário autenticado ativo lê; somente ADMIN altera)
DROP POLICY IF EXISTS "vellia_retention_read_all" ON public.data_retention_policies;
DROP POLICY IF EXISTS "vellia_retention_auth_select" ON public.data_retention_policies;
DROP POLICY IF EXISTS "vellia_retention_admin_write" ON public.data_retention_policies;
CREATE POLICY "vellia_retention_auth_select" ON public.data_retention_policies
  FOR SELECT TO authenticated
  USING ((SELECT public.vellia_is_active_user()));
CREATE POLICY "vellia_retention_admin_write" ON public.data_retention_policies
  FOR ALL TO authenticated
  USING ((SELECT public.vellia_current_role()) = 'ADMIN')
  WITH CHECK ((SELECT public.vellia_current_role()) = 'ADMIN');

-- 7. PRINCÍPIO DO MENOR PRIVILÉGIO: REVOGA GRANTS DIRETOS DE `anon` NAS 24 TABELAS V2
REVOKE ALL ON TABLE
  public.sources,
  public.buyers,
  public.buyer_sources,
  public.source_runs,
  public.source_cursors,
  public.opportunity_sources,
  public.opportunity_documents,
  public.service_taxonomy,
  public.opportunity_matches,
  public.opportunity_review_queue,
  public.merge_suggestions,
  public.procurement_plans,
  public.public_contracts,
  public.price_registration_atas,
  public.future_commercial_signals,
  public.private_platforms,
  public.private_target_accounts,
  public.private_invitations,
  public.commercial_pipeline,
  public.commercial_pipeline_history,
  public.v2_alerts,
  public.v2_alert_preferences,
  public.data_retention_policies,
  public.user_profiles_rbac
FROM anon;

COMMIT;

-- Verificação pós-cutover (deve retornar 0 políticas restantes com 'anon_transition')
SELECT
  (SELECT COUNT(*) FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%anon_transition%') AS politicas_anon_transition_restantes,
  (SELECT COUNT(*) FROM public.user_profiles_rbac WHERE active = true AND auth_user_id IS NOT NULL) AS perfis_rbac_ativos_vinculados;
