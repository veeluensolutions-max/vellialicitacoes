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
