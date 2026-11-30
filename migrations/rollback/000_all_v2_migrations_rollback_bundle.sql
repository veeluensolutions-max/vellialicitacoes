-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK CONSOLIDADO ÚNICO (ORDEM REVERSA: 008 A 001)
-- Remove EXCLUSIVAMENTE os objetos criados pelas migrações V2 (001 a 008).
-- Preserva 100% intactas todas as tabelas e registros legados originais.
-- ============================================================================

BEGIN;

-- ############################################################################
-- ROLLBACK 1/8 — 008_v2_wave1_source_evidence_down.sql
-- ############################################################################
-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 008 — EVIDÊNCIAS DA 1ª ONDA
-- Retorna as 8 plataformas públicas/estatais para status = 'a_validar' (is_active = false).
-- ============================================================================

UPDATE public.sources SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-pe-integrado',
  'source-portal-compras-publicas',
  'source-bll-compras',
  'source-bnc-compras',
  'source-licitanet',
  'source-licitar-digital',
  'source-licitacoes-e-bb',
  'source-petronect'
);

UPDATE public.buyers SET
  official_url = 'https://fornecedoresbrk.com.br/'
WHERE id = 'buyer-brk';

-- ############################################################################
-- ROLLBACK 2/8 — 007_v2_security_rls_hardening_down.sql
-- ############################################################################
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

-- ############################################################################
-- ROLLBACK 3/8 — 006_v2_commercial_pipeline_down.sql
-- ############################################################################
-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 006 — FUNIL COMERCIAL, INDICADORES E ALERTAS (FASE 6)
-- Remove exclusivamente as tabelas criadas na Fase 6 sem afetar dados existentes.
-- ============================================================================

DROP TRIGGER IF EXISTS trg_v2_alert_preferences_updated_at ON public.v2_alert_preferences;
DROP TRIGGER IF EXISTS trg_commercial_pipeline_updated_at ON public.commercial_pipeline;

DROP TABLE IF EXISTS public.commercial_pipeline_history;
DROP TABLE IF EXISTS public.commercial_pipeline;
DROP TABLE IF EXISTS public.v2_alerts;
DROP TABLE IF EXISTS public.v2_alert_preferences;

-- ############################################################################
-- ROLLBACK 4/8 — 005_v2_private_procurement_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 005 (FASE 5)
-- Remove exclusivamente as 3 tabelas de Compras Privadas.
-- Preserva integralmente oportunidades públicas e Fases 1 a 4.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_private_invites_all" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_private_targets_all" ON public.private_target_accounts;
DROP POLICY IF EXISTS "vellia_private_platforms_all" ON public.private_platforms;

DROP TRIGGER IF EXISTS trg_private_invitations_updated_at ON public.private_invitations;
DROP TRIGGER IF EXISTS trg_private_target_accounts_updated_at ON public.private_target_accounts;
DROP TRIGGER IF EXISTS trg_private_platforms_updated_at ON public.private_platforms;

DROP TABLE IF EXISTS public.private_invitations;
DROP TABLE IF EXISTS public.private_target_accounts;
DROP TABLE IF EXISTS public.private_platforms;

-- ############################################################################
-- ROLLBACK 5/8 — 004_v2_future_radar_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 004 (FASE 4)
-- Remove exclusivamente as 4 tabelas do Radar de Contratações Futuras.
-- Preserva integralmente editais (opportunities) e tabelas das Fases 1, 2 e 3.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_future_signals_all" ON public.future_commercial_signals;
DROP POLICY IF EXISTS "vellia_atas_all" ON public.price_registration_atas;
DROP POLICY IF EXISTS "vellia_public_contracts_all" ON public.public_contracts;
DROP POLICY IF EXISTS "vellia_procurement_plans_all" ON public.procurement_plans;

DROP TRIGGER IF EXISTS trg_future_commercial_signals_updated_at ON public.future_commercial_signals;
DROP TRIGGER IF EXISTS trg_price_registration_atas_updated_at ON public.price_registration_atas;
DROP TRIGGER IF EXISTS trg_public_contracts_updated_at ON public.public_contracts;
DROP TRIGGER IF EXISTS trg_procurement_plans_updated_at ON public.procurement_plans;

DROP TABLE IF EXISTS public.future_commercial_signals;
DROP TABLE IF EXISTS public.price_registration_atas;
DROP TABLE IF EXISTS public.public_contracts;
DROP TABLE IF EXISTS public.procurement_plans;

-- ############################################################################
-- ROLLBACK 6/8 — 003_v2_qualification_taxonomy_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 003 (FASE 3)
-- Remove apenas tabelas criadas na Fase 3 (preserva 100% das Fases 0, 1 e 2).
-- ============================================================================

DROP POLICY IF EXISTS "vellia_merge_suggestions_rw" ON public.merge_suggestions;
DROP POLICY IF EXISTS "vellia_review_queue_rw" ON public.opportunity_review_queue;
DROP POLICY IF EXISTS "vellia_opportunity_matches_rw" ON public.opportunity_matches;
DROP POLICY IF EXISTS "vellia_service_taxonomy_all" ON public.service_taxonomy;

DROP TRIGGER IF EXISTS trg_opportunity_review_queue_updated_at ON public.opportunity_review_queue;
DROP TRIGGER IF EXISTS trg_opportunity_matches_updated_at ON public.opportunity_matches;
DROP TRIGGER IF EXISTS trg_service_taxonomy_updated_at ON public.service_taxonomy;

DROP TABLE IF EXISTS public.merge_suggestions;
DROP TABLE IF EXISTS public.opportunity_review_queue;
DROP TABLE IF EXISTS public.opportunity_matches;
DROP TABLE IF EXISTS public.service_taxonomy;

-- ############################################################################
-- ROLLBACK 7/8 — 002_v2_validated_public_sources_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 002 (FASE 2)
-- Reverte source_cursors e devolve source-comprasgov para 'a_validar'.
-- NÃO apaga oportunidades, compradores, proveniência nem dados da Fase 1.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_source_cursors_rw" ON public.source_cursors;
DROP TRIGGER IF EXISTS trg_source_cursors_updated_at ON public.source_cursors;
DROP TABLE IF EXISTS public.source_cursors;

UPDATE public.sources
SET
  base_url = 'https://www.gov.br/compras/pt-br',
  docs_url = 'https://www.gov.br/compras/pt-br/cidadao/portal-de-dados-abertos/documentacao-interativa-da-api-de-dados-abertos',
  method = 'API Dados Abertos (a validar conector direto na Fase 2; hoje coberto via PNCP)',
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL,
  metadata = COALESCE(metadata, '{}'::jsonb) - 'executionMode' - 'corsAllowed' - 'openApiUrl' - 'validatedEndpoints' - 'validationDate'
WHERE id = 'source-comprasgov';

-- ############################################################################
-- ROLLBACK 8/8 — 001_v2_foundation_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK SEGURO DA MIGRAÇÃO 001 (FASE 1: FUNDAÇÃO)
-- Remove APENAS os novos objetos criados pela migração 001.
-- Preserva 100% intactas as tabelas originais (opportunities, connected_portals,
-- access_users, document_vault, audit_logs, internal_chat_messages) e todos os seus dados.
-- ============================================================================

-- 1. Remover tabelas novas da publicação Realtime (ignora se não estiverem)
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime DROP TABLE public.source_runs;
EXCEPTION WHEN undefined_object OR undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime DROP TABLE public.buyers;
EXCEPTION WHEN undefined_object OR undefined_table THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime DROP TABLE public.sources;
EXCEPTION WHEN undefined_object OR undefined_table THEN NULL; END $$;

-- 2. Remover índices e colunas aditivas da Fase 1 em public.opportunities
DROP INDEX IF EXISTS public.idx_opportunities_canonical_key;
DROP INDEX IF EXISTS public.idx_opportunities_kind;
DROP INDEX IF EXISTS public.idx_opportunities_buyer_id;

ALTER TABLE public.opportunities
  DROP COLUMN IF EXISTS source_verified_at,
  DROP COLUMN IF EXISTS deadline_at,
  DROP COLUMN IF EXISTS published_at,
  DROP COLUMN IF EXISTS value_status,
  DROP COLUMN IF EXISTS canonical_key,
  DROP COLUMN IF EXISTS buyer_id,
  DROP COLUMN IF EXISTS kind;

-- 3. Remover novas tabelas na ordem inversa de dependência (FKs)
DROP TABLE IF EXISTS public.opportunity_documents;
DROP TABLE IF EXISTS public.opportunity_sources;
DROP TABLE IF EXISTS public.source_runs;
DROP TABLE IF EXISTS public.buyer_sources;
DROP TABLE IF EXISTS public.buyers;
DROP TABLE IF EXISTS public.sources;

COMMIT;

SELECT (SELECT COUNT(*) FROM public.opportunities) AS editais_legados_intactos;
