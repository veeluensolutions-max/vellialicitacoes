-- ============================================================================
-- VELLIA LICITAÇÕES V2 — FAXINA & AJUSTE PARA PLANO GRATUITO DO SUPABASE
-- Arquivo: migrations/999_free_tier_cleanup_slim.sql
--
-- COMO USAR:
--   Cole este script no SQL Editor do Supabase e clique em RUN.
--   Ele limpa exclusivamente dados pesados/desnecessários (módulos desativados,
--   PDFs Base64 antigos, raw_payload JSONB, logs e runs antigos), preservando:
--     - Todos os editais abertos e todos os editais com decisão humana (GO/NO-GO)
--     - Todos os usuários (access_users / user_profiles_rbac)
--     - Catálogo de 37 fontes (8 APIs ativas) e 74 compradores
--     - Mensagens do chat interno (internal_chat_messages)
-- ============================================================================

-- 1) Retirar tabelas pesadas da publicação supabase_realtime (corta >90% das mensagens Realtime)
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

-- 2) Remover PDFs Base64 gigantes do Cofre de Certidões (módulo desativado)
DO $$
BEGIN
  IF to_regclass('public.document_vault') IS NOT NULL THEN
    UPDATE public.document_vault
    SET metadata = COALESCE(metadata, '{}'::jsonb) - 'fileDataUrl'
    WHERE metadata ? 'fileDataUrl';
  END IF;
END $$;

-- 3) Zerar raw_payload JSONB redundante em opportunities e opportunity_sources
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
    UPDATE public.opportunity_sources
    SET raw_payload = '{}'::jsonb
    WHERE raw_payload IS NOT NULL AND raw_payload <> '{}'::jsonb;
  END IF;
END $$;

-- 4) Limpar logs de auditoria antigos (> 15 dias, preservando fallback de chat),
--    execuções de robôs antigas (> 15 dias), alertas lidos (> 15 dias)
--    e editais expirados há mais de 30 dias SEM decisão humana
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DELETE FROM public.audit_logs
    WHERE COALESCE(module, '') <> 'INTERNAL_CHAT'
      AND timestamp < NOW() - INTERVAL '15 days';
  END IF;

  IF to_regclass('public.source_runs') IS NOT NULL THEN
    DELETE FROM public.source_runs
    WHERE started_at < NOW() - INTERVAL '15 days';
  END IF;

  IF to_regclass('public.v2_alerts') IS NOT NULL THEN
    DELETE FROM public.v2_alerts
    WHERE status IN ('read', 'dismissed')
      AND sent_at < NOW() - INTERVAL '15 days';
  END IF;

  IF to_regclass('public.opportunities') IS NOT NULL THEN
    DELETE FROM public.opportunities
    WHERE is_expired = true
      AND decision IS NULL
      AND COALESCE(archived_at, last_updated, NOW()) < NOW() - INTERVAL '30 days';
  END IF;
END $$;

-- 5) Índice parcial leve para consultas de editais ativos
CREATE INDEX IF NOT EXISTS idx_opportunities_active_last_updated
  ON public.opportunities (last_updated DESC)
  WHERE is_expired = false;

-- 6) Diagnóstico final de tamanho por tabela no schema public
SELECT
  relname AS tabela,
  n_live_tup AS linhas_estimadas,
  pg_size_pretty(pg_total_relation_size(relid)) AS tamanho_total
FROM pg_stat_user_tables
WHERE schemaname = 'public'
ORDER BY pg_total_relation_size(relid) DESC
LIMIT 15;
