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
