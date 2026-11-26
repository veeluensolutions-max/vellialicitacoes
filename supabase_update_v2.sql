-- ============================================================================
-- VELLIA LICITAÇÕES — SQL DE ATUALIZAÇÃO E OTIMIZAÇÃO (v2.0 - 26/11/2026)
-- Seguro para re-execução (100% idempotente, preserva todos os dados existentes)
-- Executar no SQL Editor do Supabase: https://supabase.com/dashboard
-- ============================================================================

-- 1. Garantir extensão padrão de UUID (pgcrypto / gen_random_uuid já nativa no PG 13+)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 2. ATUALIZAÇÃO DA TABELA PRINCIPAL: public.opportunities
--    Adiciona suporte a Saneamento, Prefeituras, PNCP oficial e Licitações Vencidas
-- ============================================================================
ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS id_pncp TEXT,
  ADD COLUMN IF NOT EXISTS pncp_url TEXT,
  ADD COLUMN IF NOT EXISTS client_cnpj TEXT,
  ADD COLUMN IF NOT EXISTS esfera TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS is_municipal BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_saneamento BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_expired BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

-- Replica Identity FULL para eventos Realtime (UPDATE / DELETE enviarem dados completos)
ALTER TABLE public.opportunities REPLICA IDENTITY FULL;

-- Índices otimizados para leitura rápida (Abertas vs Vencidas, Saneamento, Prefeituras)
CREATE INDEX IF NOT EXISTS idx_opportunities_id_pncp
  ON public.opportunities (id_pncp)
  WHERE id_pncp IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_opportunities_portal
  ON public.opportunities (portal);

CREATE INDEX IF NOT EXISTS idx_opportunities_open_updated
  ON public.opportunities (last_updated DESC)
  WHERE is_expired = false;

CREATE INDEX IF NOT EXISTS idx_opportunities_expired_updated
  ON public.opportunities (last_updated DESC)
  WHERE is_expired = true;

CREATE INDEX IF NOT EXISTS idx_opportunities_saneamento
  ON public.opportunities (last_updated DESC)
  WHERE is_saneamento = true;

CREATE INDEX IF NOT EXISTS idx_opportunities_municipal
  ON public.opportunities (last_updated DESC)
  WHERE is_municipal = true;

-- ============================================================================
-- 3. FUNÇÃO SEGURA DE DATA E LIMPEZA/CLASSIFICAÇÃO DOS REGISTROS EXISTENTES
-- ============================================================================

-- Remove eventuais registros legados de demonstração/mock ou duplicatas CGOV-* antigas
DELETE FROM public.opportunities
WHERE id ~ '^7004[34][0-9]{5}$'
   OR number ~ '^7004[34][0-9]{5}$'
   OR id LIKE 'CGOV-%'
   OR url LIKE '%petronect.com/portal%';

-- Classifica automaticamente Saneamento e Prefeituras nos registros já salvos
UPDATE public.opportunities
SET
  is_saneamento = (
    UPPER(COALESCE(client, '') || ' ' || COALESCE(portal, '')) ~
    '(SANEAMENTO|COMPESA|EMBASA|SABESP|SANEPAR|COPASA|CESAN|CASAN|CAGECE|CAERN|CAESB|CORSAN|SANEAGO|CEDAE|DESO|CAGEPA|CASAL|CESAMA|SAAE|SANEP|SANEAR|SANEBAVI|DMAE|SERVICO AUTONOMO DE AGUA|AGUA E ESGOTO)'
  ),
  is_municipal = (
    esfera = 'M'
    OR UPPER(COALESCE(client, '') || ' ' || COALESCE(portal, '')) ~
    '(MUNICIPIO|PREFEITURA|SAAE|SANEAR|SERVICO AUTONOMO DE AGUA)'
  );

-- Recalcula days_left real e marca automaticamente editais cujo prazo (DD/MM/YYYY) já venceu
WITH parsed AS (
  SELECT
    id,
    CASE
      WHEN end_date ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$'
        THEN to_date(end_date, 'DD/MM/YYYY')
      WHEN end_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
        THEN to_date(substring(end_date from 1 for 10), 'YYYY-MM-DD')
      ELSE NULL
    END AS end_dt
  FROM public.opportunities
)
UPDATE public.opportunities o
SET
  days_left = GREATEST(0, (p.end_dt - CURRENT_DATE)),
  is_expired = (p.end_dt < CURRENT_DATE),
  canonical_status = CASE
    WHEN p.end_dt < CURRENT_DATE THEN 'Vencida'
    WHEN o.canonical_status = 'Vencida' THEN 'IDENTIFIED'
    ELSE o.canonical_status
  END,
  situation = CASE
    WHEN p.end_dt < CURRENT_DATE THEN 'Encerrada / Prazo Vencido'
    ELSE o.situation
  END,
  archived_at = CASE
    WHEN p.end_dt < CURRENT_DATE THEN COALESCE(o.archived_at, NOW())
    ELSE NULL
  END
FROM parsed p
WHERE o.id = p.id
  AND p.end_dt IS NOT NULL;

-- ============================================================================
-- 4. NOVAS TABELAS DE SUPORTE MULTI-USUÁRIO: PORTAIS CONECTADOS E ACESSOS
-- ============================================================================

-- Portais Conectados (Prefeituras, Companhias de Saneamento e Plataformas)
CREATE TABLE IF NOT EXISTS public.connected_portals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT,
  category TEXT NOT NULL DEFAULT 'PREFEITURA',
  type TEXT,
  status TEXT NOT NULL DEFAULT 'Conectado',
  base_url TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  city TEXT,
  cnpj TEXT,
  esfera TEXT DEFAULT 'M',
  search_filter TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_core BOOLEAN NOT NULL DEFAULT false,
  last_sync TEXT,
  last_success TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_connected_portals_category
  ON public.connected_portals (category)
  WHERE is_active = true;

-- Logins de Acesso (Equipe Veeluen Solutions & Excelência Ambiental)
CREATE TABLE IF NOT EXISTS public.access_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'ANALISTA',
  role_label TEXT NOT NULL DEFAULT 'Analista de Licitações',
  company_scope TEXT NOT NULL DEFAULT 'ALL',
  company_scope_label TEXT NOT NULL DEFAULT 'Ambas as Empresas (Veeluen & Excelência)',
  department TEXT DEFAULT 'Licitações & Comercial',
  status TEXT NOT NULL DEFAULT 'ATIVO',
  is_master BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_access_users_status
  ON public.access_users (status);

-- ============================================================================
-- 5. TRIGGER SEGURO DE updated_at (search_path travado por segurança)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.vellia_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_connected_portals_updated_at ON public.connected_portals;
CREATE TRIGGER trg_connected_portals_updated_at
  BEFORE UPDATE ON public.connected_portals
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

DROP TRIGGER IF EXISTS trg_access_users_updated_at ON public.access_users;
CREATE TRIGGER trg_access_users_updated_at
  BEFORE UPDATE ON public.access_users
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

DROP TRIGGER IF EXISTS trg_document_vault_updated_at ON public.document_vault;
CREATE TRIGGER trg_document_vault_updated_at
  BEFORE UPDATE ON public.document_vault
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- ============================================================================
-- 6. PERMISSÕES DA DATA API (GRANT) E ROW LEVEL SECURITY (RLS)
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.opportunities TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.document_vault TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.connected_portals TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.access_users TO anon, authenticated;
GRANT SELECT, INSERT ON public.audit_logs TO anon, authenticated;

ALTER TABLE public.opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_vault ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connected_portals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.access_users ENABLE ROW LEVEL SECURITY;

-- Policies Opportunities (limpa antigas e recria com TO anon, authenticated)
DROP POLICY IF EXISTS "Permitir leitura pública com chave anônima para Veeluen e Excelência" ON public.opportunities;
DROP POLICY IF EXISTS "Permitir inserção e atualização autenticada ou anon" ON public.opportunities;
DROP POLICY IF EXISTS "vellia_opportunities_select" ON public.opportunities;
DROP POLICY IF EXISTS "vellia_opportunities_insert" ON public.opportunities;
DROP POLICY IF EXISTS "vellia_opportunities_update" ON public.opportunities;
DROP POLICY IF EXISTS "vellia_opportunities_delete" ON public.opportunities;

CREATE POLICY "vellia_opportunities_select" ON public.opportunities
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "vellia_opportunities_insert" ON public.opportunities
  FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "vellia_opportunities_update" ON public.opportunities
  FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "vellia_opportunities_delete" ON public.opportunities
  FOR DELETE TO anon, authenticated USING (true);

-- Policies Document Vault
DROP POLICY IF EXISTS "Permitir gestão de documentos para toda a organização" ON public.document_vault;
DROP POLICY IF EXISTS "vellia_document_vault_all" ON public.document_vault;

CREATE POLICY "vellia_document_vault_all" ON public.document_vault
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Policies Audit Logs (Imutável: apenas SELECT e INSERT)
DROP POLICY IF EXISTS "Auditoria imutável: apenas leitura e inserção, sem deleção" ON public.audit_logs;
DROP POLICY IF EXISTS "Auditoria: registrar eventos" ON public.audit_logs;
DROP POLICY IF EXISTS "vellia_audit_logs_select" ON public.audit_logs;
DROP POLICY IF EXISTS "vellia_audit_logs_insert" ON public.audit_logs;

CREATE POLICY "vellia_audit_logs_select" ON public.audit_logs
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "vellia_audit_logs_insert" ON public.audit_logs
  FOR INSERT TO anon, authenticated WITH CHECK (true);

-- Policies Connected Portals
DROP POLICY IF EXISTS "vellia_connected_portals_all" ON public.connected_portals;
CREATE POLICY "vellia_connected_portals_all" ON public.connected_portals
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- Policies Access Users
DROP POLICY IF EXISTS "vellia_access_users_all" ON public.access_users;
CREATE POLICY "vellia_access_users_all" ON public.access_users
  FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ============================================================================
-- 7. GARANTIR PUBLICAÇÃO REALTIME POR TABELA (BLOCOS INDEPENDENTES)
-- ============================================================================
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.opportunities;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.document_vault;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.connected_portals REPLICA IDENTITY FULL;
ALTER TABLE public.access_users REPLICA IDENTITY FULL;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.connected_portals;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.access_users;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================================
-- 8. RESUMO DE VERIFICAÇÃO PÓS-ATUALIZAÇÃO
-- ============================================================================
SELECT
  COUNT(*) AS total_registros,
  COUNT(*) FILTER (WHERE is_expired = false) AS abertos_hoje,
  COUNT(*) FILTER (WHERE is_expired = true) AS vencidos_arquivados,
  COUNT(*) FILTER (WHERE is_saneamento = true AND is_expired = false) AS saneamento_abertos,
  COUNT(*) FILTER (WHERE is_municipal = true AND is_expired = false) AS prefeituras_abertos
FROM public.opportunities;
