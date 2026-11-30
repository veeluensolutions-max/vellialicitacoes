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
