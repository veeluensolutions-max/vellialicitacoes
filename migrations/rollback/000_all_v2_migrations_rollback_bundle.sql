-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK CONSOLIDADO ÚNICO (ORDEM REVERSA: 016, 015, 014, 013, 011–001)
-- Remove EXCLUSIVAMENTE os objetos criados pelas migrações V2 (001–011 + 013–016).
-- Preserva 100% intactas todas as tabelas e registros legados originais.
-- ============================================================================

BEGIN;

-- ############################################################################
-- ROLLBACK 1/15 — 016_v2_free_tier_optimization_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 016 (OTIMIZAÇÃO FREE-TIER)
-- Remove a função de manutenção e o índice parcial; reativa oportunidades no
-- Realtime apenas se a publicação existir. Zero remoção de tabelas ou dados.
-- ============================================================================

DROP FUNCTION IF EXISTS public.vellia_free_tier_maintenance(INTEGER, INTEGER, INTEGER, INTEGER);
DROP INDEX IF EXISTS public.idx_opportunities_active_last_updated;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['opportunities', 'connected_portals', 'access_users']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    EXCEPTION
      WHEN duplicate_object OR undefined_object OR undefined_table THEN
        NULL;
    END;
  END LOOP;
END $$;

-- ############################################################################
-- ROLLBACK 2/15 — 015_v2_wave5_querido_diario_official_source_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 015 (ONDA 5 OFICIAL — QUERIDO DIÁRIO)
-- Remove source-querido-diario somente se não houver proveniências vinculadas.
-- Preserva 100% intactas todas as tabelas legadas e registros de oportunidades.
-- ============================================================================

DELETE FROM public.sources s
WHERE s.id = 'source-querido-diario'
  AND NOT EXISTS (
    SELECT 1 FROM public.opportunity_sources os WHERE os.source_id = s.id
  );

-- ############################################################################
-- ROLLBACK 3/15 — 014_v2_wave4_tcm_ba_official_source_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 014 (ONDA 4 OFICIAL — TCM-BA)
-- Remove source-tcm-ba somente se não houver proveniências vinculadas.
-- Preserva 100% intactas todas as tabelas legadas e registros de oportunidades.
-- ============================================================================

DELETE FROM public.sources s
WHERE s.id = 'source-tcm-ba'
  AND NOT EXISTS (
    SELECT 1 FROM public.opportunity_sources os WHERE os.source_id = s.id
  );

-- ############################################################################
-- ROLLBACK 4/15 — 013_v2_wave3_official_sources_and_b2b_audit_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 013
-- (ONDA 3 OFICIAL PB/TCE-PE/TCE-CE/TCE-PI & AUDITORIA B2B)
-- Reverte apenas os registros inseridos/atualizados pela Migração 013.
-- Preserva 100% intactas todas as tabelas legadas e registros de oportunidades.
-- ============================================================================

-- 1. Remove os 28 vínculos adicionados pela Migração 013 em public.buyer_sources
DELETE FROM public.buyer_sources
WHERE (buyer_id, source_id) IN (
  ('buyer-compesa', 'source-tce-pe'),
  ('buyer-suape', 'source-tce-pe'),
  ('buyer-porto-recife', 'source-tce-pe'),
  ('buyer-copergas', 'source-tce-pe'),
  ('buyer-cagepa', 'source-portal-estadual-pb'),
  ('buyer-porto-pecem', 'source-tce-ce'),
  ('buyer-agespisa', 'source-tce-pi'),
  ('buyer-aguas-do-sertao', 'source-ariba'),
  ('buyer-axia-energia', 'source-ariba'),
  ('buyer-nts', 'source-ariba'),
  ('buyer-energisa', 'source-websupply'),
  ('buyer-neoenergia', 'source-ariba'),
  ('buyer-termopernambuco', 'source-ariba'),
  ('buyer-embasa', 'source-pncp'),
  ('buyer-embasa', 'source-licitacoes-e-bb'),
  ('buyer-cagece', 'source-pncp'),
  ('buyer-casal', 'source-pncp'),
  ('buyer-caern', 'source-pncp'),
  ('buyer-cagepa', 'source-pncp'),
  ('buyer-deso', 'source-pncp'),
  ('buyer-sabesp', 'source-pncp'),
  ('buyer-copasa', 'source-pncp'),
  ('buyer-cesan', 'source-pncp'),
  ('buyer-cedae', 'source-pncp'),
  ('buyer-sanepar', 'source-pncp'),
  ('buyer-casan', 'source-pncp'),
  ('buyer-saneago', 'source-pncp'),
  ('buyer-caesb', 'source-pncp')
);

-- 2. Reverte status das 4 plataformas B2B em public.private_platforms (estado pós-005/011)
UPDATE public.private_platforms
SET status = 'a_validar'
WHERE id IN ('plat-websupply', 'plat-bionexo');

-- 3. Reverte status em public.sources (estado pós-010)
UPDATE public.sources
SET
  source_type = 'public_portal',
  status = 'disponivel_manualmente',
  is_active = false,
  priority = 'P2'
WHERE id = 'source-portal-estadual-pb';

UPDATE public.sources
SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-websupply',
  'source-nimbi',
  'source-oracle-supplier',
  'source-bionexo'
);

-- 4. Remove source-tce-pe, source-tce-ce e source-tce-pi somente se sem proveniências vinculadas
DELETE FROM public.sources s
WHERE s.id IN ('source-tce-pe', 'source-tce-ce', 'source-tce-pi')
  AND NOT EXISTS (
    SELECT 1 FROM public.opportunity_sources os WHERE os.source_id = s.id
  );

-- ############################################################################
-- ROLLBACK 5/15 — 011_v2_phase5_private_procurement_enhancements_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 011 (FASE 5 COMPRAS PRIVADAS)
-- Remove exclusivamente os seeds aditivos e colunas introduzidos pela Migração 011.
-- Preserva integralmente os dados das Migrações 001–010 e todas as tabelas legadas.
-- ============================================================================

DELETE FROM public.private_target_accounts
WHERE id IN (
  'tgt-aegea', 'tgt-brk', 'tgt-igua', 'tgt-aguas-sertao', 'tgt-verde-alagoas', 'tgt-gs-inima',
  'tgt-aguas-do-brasil', 'tgt-ambiental-ceara', 'tgt-aguas-do-rio', 'tgt-aguas-de-teresina', 'tgt-aguas-de-manaus',
  'tgt-transpetro', 'tgt-neoenergia', 'tgt-termopernambuco', 'tgt-copergas', 'tgt-engie', 'tgt-tag',
  'tgt-axia-energia', 'tgt-nts', 'tgt-tbg', 'tgt-equatorial', 'tgt-energisa',
  'tgt-gerdau', 'tgt-braskem', 'tgt-vale', 'tgt-stellantis', 'tgt-ambev', 'tgt-heineken', 'tgt-suzano',
  'tgt-votorantim-cimentos', 'tgt-cimento-nacional', 'tgt-dexco', 'tgt-pepsico', 'tgt-grupo-petropolis',
  'tgt-tecon-suape', 'tgt-aena', 'tgt-wilson-sons',
  'tgt-coruripe', 'tgt-caete', 'tgt-trapiche', 'tgt-petribu', 'tgt-raizen',
  'tgt-sao-martinho', 'tgt-tercio-wanderley', 'tgt-usina-sao-jose'
)
AND supplier_status = 'alvo_identificado'
AND contact_history = '[]'::jsonb;

UPDATE public.private_target_accounts
SET supplier_status = 'alvo_identificado'
WHERE supplier_status = 'nao_aplicavel';

ALTER TABLE public.private_target_accounts
  DROP CONSTRAINT IF EXISTS private_target_accounts_supplier_status_check;

ALTER TABLE public.private_target_accounts
  ADD CONSTRAINT private_target_accounts_supplier_status_check
  CHECK (supplier_status IN (
    'alvo_identificado',
    'cadastro_solicitado',
    'documentos_enviados',
    'homologacao_pendente',
    'homologado',
    'intervencao_necessaria',
    'bloqueado'
  ));

DROP INDEX IF EXISTS public.idx_private_targets_commercial_owner;

ALTER TABLE public.private_target_accounts
  DROP COLUMN IF EXISTS supplier_status_by_company,
  DROP COLUMN IF EXISTS official_site_url,
  DROP COLUMN IF EXISTS city;

-- ############################################################################
-- ROLLBACK 6/15 — 010_v2_wave2_source_evidence_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 010 (EVIDÊNCIAS ONDA 2 & NORDESTE)
-- Retorna as 15 fontes da Onda 2 e Portais Estaduais do Nordeste para 'a_validar'.
-- Preserva integralmente PNCP, Compras.gov.br, Onda 1 e todas as tabelas legadas.
-- ============================================================================

UPDATE public.sources
SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-bbmnet',
  'source-compras-br',
  'source-licita-mais-brasil',
  'source-licitacoes-caixa',
  'source-sistema-s',
  'source-m2a-compras',
  'source-pregao-banrisul',
  'source-portal-estadual-al',
  'source-portal-estadual-pb',
  'source-portal-estadual-rn',
  'source-portal-estadual-ce',
  'source-portal-estadual-ba',
  'source-portal-estadual-se',
  'source-portal-estadual-pi',
  'source-portal-estadual-ma'
);

-- ############################################################################
-- ROLLBACK 7/15 — 009_v2_phase1_catalog_expansion_down.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 009 (EXPANSÃO CATÁLOGO FASE 1)
-- Remove exclusivamente os seeds aditivos e colunas introduzidos pela Migração 009.
-- Preserva integralmente os registros das Migrações 001-008 e todas as tabelas legadas.
-- ============================================================================

DELETE FROM public.buyer_sources
WHERE buyer_id IN (
  'buyer-agespisa',
  'buyer-caema',
  'buyer-sanesul',
  'buyer-cosanpa',
  'buyer-gs-inima',
  'buyer-aguas-do-brasil',
  'buyer-aguas-de-manaus',
  'buyer-aguas-do-rio',
  'buyer-aguas-de-teresina',
  'buyer-ambiental-ceara',
  'buyer-aguas-do-sertao',
  'buyer-verde-alagoas',
  'buyer-axia-energia',
  'buyer-tag',
  'buyer-nts',
  'buyer-tbg',
  'buyer-engie',
  'buyer-termopernambuco',
  'buyer-copergas',
  'buyer-equatorial',
  'buyer-energisa',
  'buyer-vale',
  'buyer-gerdau',
  'buyer-braskem',
  'buyer-stellantis',
  'buyer-votorantim-cimentos',
  'buyer-cimento-nacional',
  'buyer-dexco',
  'buyer-pepsico',
  'buyer-ambev',
  'buyer-heineken',
  'buyer-grupo-petropolis',
  'buyer-suzano',
  'buyer-dnit',
  'buyer-tecon-suape',
  'buyer-wilson-sons',
  'buyer-infraero',
  'buyer-aena-brasil',
  'buyer-porto-maceio',
  'buyer-porto-cabedelo',
  'buyer-porto-pecem',
  'buyer-portos-bahia',
  'buyer-sao-martinho',
  'buyer-raizen',
  'buyer-coruripe',
  'buyer-tercio-wanderley',
  'buyer-caete',
  'buyer-trapiche',
  'buyer-petribu',
  'buyer-usina-sao-jose'
) OR source_id IN (
  'source-nimbi',
  'source-bionexo',
  'source-oracle-supplier',
  'source-bbmnet',
  'source-compras-br',
  'source-licita-mais-brasil',
  'source-licitacoes-caixa',
  'source-sistema-s',
  'source-m2a-compras',
  'source-pregao-banrisul',
  'source-portal-estadual-al',
  'source-portal-estadual-pb',
  'source-portal-estadual-rn',
  'source-portal-estadual-ce',
  'source-portal-estadual-ba',
  'source-portal-estadual-se',
  'source-portal-estadual-pi',
  'source-portal-estadual-ma'
);

DELETE FROM public.buyers
WHERE id IN (
  'buyer-agespisa',
  'buyer-caema',
  'buyer-sanesul',
  'buyer-cosanpa',
  'buyer-gs-inima',
  'buyer-aguas-do-brasil',
  'buyer-aguas-de-manaus',
  'buyer-aguas-do-rio',
  'buyer-aguas-de-teresina',
  'buyer-ambiental-ceara',
  'buyer-aguas-do-sertao',
  'buyer-verde-alagoas',
  'buyer-axia-energia',
  'buyer-tag',
  'buyer-nts',
  'buyer-tbg',
  'buyer-engie',
  'buyer-termopernambuco',
  'buyer-copergas',
  'buyer-equatorial',
  'buyer-energisa',
  'buyer-vale',
  'buyer-gerdau',
  'buyer-braskem',
  'buyer-stellantis',
  'buyer-votorantim-cimentos',
  'buyer-cimento-nacional',
  'buyer-dexco',
  'buyer-pepsico',
  'buyer-ambev',
  'buyer-heineken',
  'buyer-grupo-petropolis',
  'buyer-suzano',
  'buyer-dnit',
  'buyer-tecon-suape',
  'buyer-wilson-sons',
  'buyer-infraero',
  'buyer-aena-brasil',
  'buyer-porto-maceio',
  'buyer-porto-cabedelo',
  'buyer-porto-pecem',
  'buyer-portos-bahia',
  'buyer-sao-martinho',
  'buyer-raizen',
  'buyer-coruripe',
  'buyer-tercio-wanderley',
  'buyer-caete',
  'buyer-trapiche',
  'buyer-petribu',
  'buyer-usina-sao-jose'
);

DELETE FROM public.sources
WHERE id IN (
  'source-nimbi',
  'source-bionexo',
  'source-oracle-supplier',
  'source-bbmnet',
  'source-compras-br',
  'source-licita-mais-brasil',
  'source-licitacoes-caixa',
  'source-sistema-s',
  'source-m2a-compras',
  'source-pregao-banrisul',
  'source-portal-estadual-al',
  'source-portal-estadual-pb',
  'source-portal-estadual-rn',
  'source-portal-estadual-ce',
  'source-portal-estadual-ba',
  'source-portal-estadual-se',
  'source-portal-estadual-pi',
  'source-portal-estadual-ma'
);

DROP INDEX IF EXISTS public.idx_buyers_commercial_owner;
DROP INDEX IF EXISTS public.idx_buyers_segment_priority;

ALTER TABLE public.buyers
  DROP COLUMN IF EXISTS contact_history,
  DROP COLUMN IF EXISTS next_action,
  DROP COLUMN IF EXISTS commercial_owner,
  DROP COLUMN IF EXISTS service_ids,
  DROP COLUMN IF EXISTS supplier_status_by_company,
  DROP COLUMN IF EXISTS supplier_portal_url,
  DROP COLUMN IF EXISTS units;

-- ############################################################################
-- ROLLBACK 8/15 — 008_v2_wave1_source_evidence_down.sql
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
-- ROLLBACK 9/15 — 007_v2_security_rls_hardening_down.sql
-- ############################################################################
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

-- ############################################################################
-- ROLLBACK 10/15 — 006_v2_commercial_pipeline_down.sql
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
-- ROLLBACK 11/15 — 005_v2_private_procurement_down.sql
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
-- ROLLBACK 12/15 — 004_v2_future_radar_down.sql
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
-- ROLLBACK 13/15 — 003_v2_qualification_taxonomy_down.sql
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
-- ROLLBACK 14/15 — 002_v2_validated_public_sources_down.sql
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
-- ROLLBACK 15/15 — 001_v2_foundation_down.sql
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
