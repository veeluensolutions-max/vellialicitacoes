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
