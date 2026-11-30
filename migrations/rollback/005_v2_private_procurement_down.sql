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
