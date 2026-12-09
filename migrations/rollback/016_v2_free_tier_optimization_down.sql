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
