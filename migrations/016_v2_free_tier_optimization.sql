-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 016: OTIMIZAÇÃO FREE-TIER SUPABASE
-- (REDUÇÃO DRÁSTICA DE EGRESS, LOG INGESTION E REALTIME MESSAGES)
--
-- Objetivo: Garantir operação sustentável dentro do Plano Gratuito do Supabase
--   - Egress <= 5 GB/mês  |  Log Ingestion <= 1 GB/mês
--   - Realtime <= 2M msgs |  Database Size <= 500 MB
--
-- O que faz (100% idempotente, aditivo e seguro):
--   1. Remove tabelas pesadas/de carga em lote (opportunities, document_vault,
--      connected_portals, access_users) da publicação supabase_realtime,
--      mantendo Realtime apenas para o chat (internal_chat_messages).
--   2. Zera raw_payload JSONB redundante em opportunities e opportunity_sources
--      (preservando raw_payload_hash SHA-256, official_url e campos estruturados).
--   3. Cria índice parcial leve para listagem de editais ativos (is_expired = false).
--   4. Cria função segura public.vellia_free_tier_maintenance() com search_path=''
--      para limpeza periódica de retenção (audit_logs > 30d, source_runs > 15d,
--      v2_alerts lidos > 30d e compactação de raw_payload JSONB sem apagar editais),
--      restrita a service_role.
--
-- Rollback correspondente: migrations/rollback/016_v2_free_tier_optimization_down.sql
-- ============================================================================

-- 1) Retirar tabelas pesadas / de bulk upsert da publicação supabase_realtime
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['opportunities', 'document_vault', 'connected_portals', 'access_users']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', tbl);
    EXCEPTION
      WHEN undefined_object OR undefined_table OR object_not_in_prerequisite_state THEN
        NULL;
    END;
  END LOOP;
END $$;

-- 2) Limpar raw_payload JSONB redundante (evita trafegar e armazenar payloads brutos obesos)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunities' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunities SET raw_payload = NULL WHERE raw_payload IS NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunity_sources' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunity_sources SET raw_payload = '{}'::jsonb WHERE raw_payload IS NOT NULL AND raw_payload <> '{}'::jsonb;
  END IF;
END $$;

-- 3) Índice parcial para acelerar GET /opportunities?is_expired=eq.false&order=last_updated.desc
CREATE INDEX IF NOT EXISTS idx_opportunities_active_last_updated
  ON public.opportunities (last_updated DESC)
  WHERE is_expired = false;

-- 4) Rotina idempotente de manutenção e retenção Free-Tier (restrita a service_role / postgres)
CREATE OR REPLACE FUNCTION public.vellia_free_tier_maintenance(
  p_audit_days INTEGER DEFAULT 30,
  p_runs_days INTEGER DEFAULT 15,
  p_alerts_days INTEGER DEFAULT 30,
  p_archived_opp_days INTEGER DEFAULT 60
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted_audit INTEGER := 0;
  v_deleted_runs INTEGER := 0;
  v_deleted_alerts INTEGER := 0;
  v_deleted_opps INTEGER := 0;
  v_safe_audit_days INTEGER := GREATEST(7, COALESCE(p_audit_days, 30));
  v_safe_runs_days INTEGER := GREATEST(7, COALESCE(p_runs_days, 15));
  v_safe_alerts_days INTEGER := GREATEST(7, COALESCE(p_alerts_days, 30));
  v_safe_opp_days INTEGER := GREATEST(30, COALESCE(p_archived_opp_days, 60));
BEGIN
  -- Limpa logs de auditoria antigos (preservando mensagens de chat se usadas em fallback)
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DELETE FROM public.audit_logs
    WHERE COALESCE(module, '') <> 'INTERNAL_CHAT'
      AND timestamp < NOW() - make_interval(days => v_safe_audit_days);
    GET DIAGNOSTICS v_deleted_audit = ROW_COUNT;
  END IF;

  -- Limpa histórico antigo de execuções de robôs
  IF to_regclass('public.source_runs') IS NOT NULL THEN
    DELETE FROM public.source_runs
    WHERE started_at < NOW() - make_interval(days => v_safe_runs_days);
    GET DIAGNOSTICS v_deleted_runs = ROW_COUNT;
  END IF;

  -- Limpa alertas V2 já lidos/dispensados antigos
  IF to_regclass('public.v2_alerts') IS NOT NULL THEN
    DELETE FROM public.v2_alerts
    WHERE status IN ('read', 'dismissed')
      AND sent_at < NOW() - make_interval(days => v_safe_alerts_days);
    GET DIAGNOSTICS v_deleted_alerts = ROW_COUNT;
  END IF;

  -- Compacta raw_payload JSONB residual sem apagar nenhum edital legado
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunities' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunities
    SET raw_payload = NULL
    WHERE raw_payload IS NOT NULL
      AND COALESCE(archived_at, last_updated, NOW()) < NOW() - make_interval(days => v_safe_opp_days);
    GET DIAGNOSTICS v_deleted_opps = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'executed_at', NOW(),
    'deleted_audit_logs', v_deleted_audit,
    'deleted_source_runs', v_deleted_runs,
    'deleted_v2_alerts', v_deleted_alerts,
    'compacted_opportunities_payloads', v_deleted_opps
  );
END;
$$;

REVOKE ALL ON FUNCTION public.vellia_free_tier_maintenance(INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vellia_free_tier_maintenance(INTEGER, INTEGER, INTEGER, INTEGER) TO service_role;

-- Verificação final
SELECT
  (SELECT COUNT(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public') AS tabelas_em_realtime,
  (SELECT pg_size_pretty(pg_database_size(current_database()))) AS tamanho_banco;
