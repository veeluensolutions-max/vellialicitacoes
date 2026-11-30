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
