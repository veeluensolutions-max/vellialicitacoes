-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 012 — RESTAURA POLÍTICAS DE TRANSIÇÃO `anon` (EMERGÊNCIA)
-- Uso exclusivo caso seja necessário reverter o cutover Supabase Auth + RBAC
-- para o modo híbrido/transição da Migração 007 sem perda de dados.
-- ============================================================================

BEGIN;

-- 1. Restaura GRANTS de transição para `anon` nas tabelas V2
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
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
  public.v2_alert_preferences
TO anon;

GRANT SELECT ON TABLE public.data_retention_policies TO anon;

-- 2. Remove políticas estritas criadas na Migração 012
DROP POLICY IF EXISTS "vellia_sources_auth_select" ON public.sources;
DROP POLICY IF EXISTS "vellia_sources_auth_write" ON public.sources;
DROP POLICY IF EXISTS "vellia_buyers_auth_select" ON public.buyers;
DROP POLICY IF EXISTS "vellia_buyers_auth_write" ON public.buyers;
DROP POLICY IF EXISTS "vellia_buyer_sources_auth_select" ON public.buyer_sources;
DROP POLICY IF EXISTS "vellia_buyer_sources_auth_write" ON public.buyer_sources;
DROP POLICY IF EXISTS "vellia_service_taxonomy_auth_select" ON public.service_taxonomy;
DROP POLICY IF EXISTS "vellia_service_taxonomy_auth_write" ON public.service_taxonomy;
DROP POLICY IF EXISTS "vellia_private_platforms_auth_select" ON public.private_platforms;
DROP POLICY IF EXISTS "vellia_private_platforms_auth_write" ON public.private_platforms;
DROP POLICY IF EXISTS "vellia_source_runs_auth_select" ON public.source_runs;
DROP POLICY IF EXISTS "vellia_source_runs_auth_write" ON public.source_runs;
DROP POLICY IF EXISTS "vellia_source_cursors_auth_select" ON public.source_cursors;
DROP POLICY IF EXISTS "vellia_source_cursors_auth_write" ON public.source_cursors;
DROP POLICY IF EXISTS "vellia_opportunity_sources_auth_select" ON public.opportunity_sources;
DROP POLICY IF EXISTS "vellia_opportunity_sources_auth_write" ON public.opportunity_sources;
DROP POLICY IF EXISTS "vellia_opportunity_documents_auth_select" ON public.opportunity_documents;
DROP POLICY IF EXISTS "vellia_opportunity_documents_auth_write" ON public.opportunity_documents;
DROP POLICY IF EXISTS "vellia_opportunity_matches_tenant_select" ON public.opportunity_matches;
DROP POLICY IF EXISTS "vellia_opportunity_matches_tenant_write" ON public.opportunity_matches;
DROP POLICY IF EXISTS "vellia_review_queue_tenant_select" ON public.opportunity_review_queue;
DROP POLICY IF EXISTS "vellia_review_queue_tenant_write" ON public.opportunity_review_queue;
DROP POLICY IF EXISTS "vellia_merge_suggestions_auth_select" ON public.merge_suggestions;
DROP POLICY IF EXISTS "vellia_merge_suggestions_auth_write" ON public.merge_suggestions;
DROP POLICY IF EXISTS "vellia_procurement_plans_tenant_select" ON public.procurement_plans;
DROP POLICY IF EXISTS "vellia_procurement_plans_tenant_write" ON public.procurement_plans;
DROP POLICY IF EXISTS "vellia_public_contracts_tenant_select" ON public.public_contracts;
DROP POLICY IF EXISTS "vellia_public_contracts_tenant_write" ON public.public_contracts;
DROP POLICY IF EXISTS "vellia_atas_tenant_select" ON public.price_registration_atas;
DROP POLICY IF EXISTS "vellia_atas_tenant_write" ON public.price_registration_atas;
DROP POLICY IF EXISTS "vellia_future_signals_tenant_select" ON public.future_commercial_signals;
DROP POLICY IF EXISTS "vellia_future_signals_tenant_write" ON public.future_commercial_signals;
DROP POLICY IF EXISTS "vellia_private_targets_tenant_select" ON public.private_target_accounts;
DROP POLICY IF EXISTS "vellia_private_targets_tenant_write" ON public.private_target_accounts;
DROP POLICY IF EXISTS "vellia_retention_auth_select" ON public.data_retention_policies;
DROP POLICY IF EXISTS "vellia_retention_admin_write" ON public.data_retention_policies;

-- 3. Restaura as 5 políticas `*_anon_transition` da Migração 007
DROP POLICY IF EXISTS "vellia_commercial_pipeline_anon_transition" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_anon_transition"
  ON public.commercial_pipeline FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_anon_transition" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_anon_transition"
  ON public.commercial_pipeline_history FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_private_invites_anon_transition" ON public.private_invitations;
CREATE POLICY "vellia_private_invites_anon_transition"
  ON public.private_invitations FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alerts_anon_transition" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_anon_transition"
  ON public.v2_alerts FOR ALL TO anon USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_anon_transition" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_anon_transition"
  ON public.v2_alert_preferences FOR ALL TO anon USING (true) WITH CHECK (true);

-- 4. Restaura políticas de compatibilidade das Migrações 001–007
CREATE POLICY "vellia_sources_all" ON public.sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_buyers_all" ON public.buyers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_buyer_sources_all" ON public.buyer_sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_source_runs_rw" ON public.source_runs FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_source_cursors_rw" ON public.source_cursors FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_opportunity_sources_rw" ON public.opportunity_sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_opportunity_documents_rw" ON public.opportunity_documents FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_service_taxonomy_all" ON public.service_taxonomy FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_opportunity_matches_rw" ON public.opportunity_matches FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_review_queue_rw" ON public.opportunity_review_queue FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_merge_suggestions_rw" ON public.merge_suggestions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_procurement_plans_all" ON public.procurement_plans FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_public_contracts_all" ON public.public_contracts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_atas_all" ON public.price_registration_atas FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_future_signals_all" ON public.future_commercial_signals FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_private_platforms_all" ON public.private_platforms FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_private_targets_all" ON public.private_target_accounts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_retention_read_all" ON public.data_retention_policies FOR SELECT TO anon, authenticated USING (true);

-- 5. Remove funções auxiliares exclusivas da 012 e FK adicionada
DROP FUNCTION IF EXISTS public.vellia_can_access_company_list(JSONB);
DROP FUNCTION IF EXISTS public.vellia_is_active_user();

ALTER TABLE public.user_profiles_rbac
  DROP CONSTRAINT IF EXISTS fk_user_profiles_rbac_auth_user;

COMMIT;
