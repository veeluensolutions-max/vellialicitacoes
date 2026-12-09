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
