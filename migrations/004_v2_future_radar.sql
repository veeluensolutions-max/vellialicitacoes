-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 004: RADAR DE CONTRATAÇÕES FUTURAS (FASE 4)
-- Separa rigorosamente PCA, Contratos Vigentes e Atas de Registro de Preços
-- dos editais abertos (public.opportunities).
-- Estratégia: 100% aditiva e idempotente.
-- Rollback correspondente: migrations/rollback/004_v2_future_radar_down.sql
-- ============================================================================

-- 1. PLANOS DE CONTRATAÇÃO ANUAL (PCA)
CREATE TABLE IF NOT EXISTS public.procurement_plans (
  id TEXT PRIMARY KEY,
  source_id TEXT REFERENCES public.sources(id) ON DELETE SET NULL,
  external_id TEXT NOT NULL,
  buyer_id TEXT REFERENCES public.buyers(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL,
  buyer_cnpj TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  city TEXT,
  pca_year INTEGER,
  item_number TEXT,
  object TEXT NOT NULL,
  planned_date DATE,
  estimated_value NUMERIC(18,2),
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  lifecycle_status TEXT NOT NULL DEFAULT 'previsto'
    CHECK (lifecycle_status IN ('previsto', 'publicado', 'vinculado', 'cancelado', 'encerrado')),
  company_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence TEXT NOT NULL DEFAULT 'media' CHECK (confidence IN ('baixa', 'media', 'alta')),
  official_url TEXT,
  linked_opportunity_id TEXT REFERENCES public.opportunities(id) ON DELETE SET NULL,
  link_status TEXT NOT NULL DEFAULT 'unlinked'
    CHECK (link_status IN ('unlinked', 'suggested', 'confirmed', 'rejected')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  raw_payload_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_procurement_plans_buyer_id ON public.procurement_plans (buyer_id) WHERE buyer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_procurement_plans_planned_date ON public.procurement_plans (planned_date);
CREATE INDEX IF NOT EXISTS idx_procurement_plans_linked_opp ON public.procurement_plans (linked_opportunity_id) WHERE linked_opportunity_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_procurement_plans_updated_at ON public.procurement_plans;
CREATE TRIGGER trg_procurement_plans_updated_at
  BEFORE UPDATE ON public.procurement_plans
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. CONTRATOS VIGENTES & ADITIVOS (SEPARADO DE ATAS E EDITAIS)
CREATE TABLE IF NOT EXISTS public.public_contracts (
  id TEXT PRIMARY KEY,
  source_id TEXT REFERENCES public.sources(id) ON DELETE SET NULL,
  external_id TEXT NOT NULL,
  pncp_purchase_id TEXT,
  pncp_ata_id TEXT,
  buyer_id TEXT REFERENCES public.buyers(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL,
  buyer_cnpj TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  city TEXT,
  contract_number TEXT,
  object TEXT NOT NULL,
  winner_supplier_name TEXT,
  winner_supplier_ni TEXT,
  start_date DATE,
  end_date DATE,
  original_end_date DATE,
  initial_value NUMERIC(18,2),
  current_value NUMERIC(18,2),
  accumulated_value NUMERIC(18,2),
  amendments_count INTEGER NOT NULL DEFAULT 0,
  amendments_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  lifecycle_status TEXT NOT NULL DEFAULT 'previsto'
    CHECK (lifecycle_status IN ('previsto', 'publicado', 'vinculado', 'cancelado', 'encerrado')),
  company_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence TEXT NOT NULL DEFAULT 'media' CHECK (confidence IN ('baixa', 'media', 'alta')),
  official_url TEXT,
  linked_opportunity_id TEXT REFERENCES public.opportunities(id) ON DELETE SET NULL,
  link_status TEXT NOT NULL DEFAULT 'unlinked'
    CHECK (link_status IN ('unlinked', 'suggested', 'confirmed', 'rejected')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_public_contracts_buyer_id ON public.public_contracts (buyer_id) WHERE buyer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_public_contracts_end_date ON public.public_contracts (end_date);
CREATE INDEX IF NOT EXISTS idx_public_contracts_pncp_purchase ON public.public_contracts (pncp_purchase_id) WHERE pncp_purchase_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_public_contracts_linked_opp ON public.public_contracts (linked_opportunity_id) WHERE linked_opportunity_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_public_contracts_updated_at ON public.public_contracts;
CREATE TRIGGER trg_public_contracts_updated_at
  BEFORE UPDATE ON public.public_contracts
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 3. ATAS DE REGISTRO DE PREÇOS (ARP — NUNCA CONFUNDIR COM CONTRATO)
CREATE TABLE IF NOT EXISTS public.price_registration_atas (
  id TEXT PRIMARY KEY,
  source_id TEXT REFERENCES public.sources(id) ON DELETE SET NULL,
  external_id TEXT NOT NULL,
  pncp_purchase_id TEXT,
  buyer_id TEXT REFERENCES public.buyers(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL,
  buyer_cnpj TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  city TEXT,
  ata_number TEXT,
  ata_year INTEGER,
  object TEXT NOT NULL,
  supplier_name TEXT,
  start_date DATE,
  end_date DATE,
  total_value NUMERIC(18,2),
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  allows_adhesion BOOLEAN,
  canceled BOOLEAN NOT NULL DEFAULT false,
  lifecycle_status TEXT NOT NULL DEFAULT 'previsto'
    CHECK (lifecycle_status IN ('previsto', 'publicado', 'vinculado', 'cancelado', 'encerrado')),
  company_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  confidence TEXT NOT NULL DEFAULT 'media' CHECK (confidence IN ('baixa', 'media', 'alta')),
  official_url TEXT,
  linked_opportunity_id TEXT REFERENCES public.opportunities(id) ON DELETE SET NULL,
  link_status TEXT NOT NULL DEFAULT 'unlinked'
    CHECK (link_status IN ('unlinked', 'suggested', 'confirmed', 'rejected')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_payload_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_atas_buyer_id ON public.price_registration_atas (buyer_id) WHERE buyer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_atas_end_date ON public.price_registration_atas (end_date);
CREATE INDEX IF NOT EXISTS idx_atas_linked_opp ON public.price_registration_atas (linked_opportunity_id) WHERE linked_opportunity_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_price_registration_atas_updated_at ON public.price_registration_atas;
CREATE TRIGGER trg_price_registration_atas_updated_at
  BEFORE UPDATE ON public.price_registration_atas
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 4. SINAIS COMERCIAIS & ALERTAS CONFIGURÁVEIS DE RENOVAÇÃO/PREVISÃO
CREATE TABLE IF NOT EXISTS public.future_commercial_signals (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('PCA', 'CONTRATO', 'ATA')),
  entity_id TEXT NOT NULL,
  company_id TEXT CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  owner_name TEXT,
  reason TEXT NOT NULL,
  confidence TEXT NOT NULL DEFAULT 'media' CHECK (confidence IN ('baixa', 'media', 'alta')),
  alert_window_days INTEGER,
  next_action TEXT,
  lifecycle_stage TEXT NOT NULL DEFAULT 'previsto'
    CHECK (lifecycle_stage IN ('previsto', 'publicado', 'vinculado', 'cancelado', 'encerrado')),
  linked_opportunity_id TEXT REFERENCES public.opportunities(id) ON DELETE SET NULL,
  link_confirmed_by TEXT,
  link_confirmed_at TIMESTAMPTZ,
  source_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_type, entity_id, alert_window_days)
);

CREATE INDEX IF NOT EXISTS idx_future_signals_entity ON public.future_commercial_signals (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_future_signals_linked_opp ON public.future_commercial_signals (linked_opportunity_id) WHERE linked_opportunity_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_future_commercial_signals_updated_at ON public.future_commercial_signals;
CREATE TRIGGER trg_future_commercial_signals_updated_at
  BEFORE UPDATE ON public.future_commercial_signals
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 5. PERMISSÕES E RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON public.procurement_plans TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.public_contracts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.price_registration_atas TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.future_commercial_signals TO anon, authenticated;

ALTER TABLE public.procurement_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.public_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_registration_atas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.future_commercial_signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_procurement_plans_all" ON public.procurement_plans;
CREATE POLICY "vellia_procurement_plans_all" ON public.procurement_plans FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_public_contracts_all" ON public.public_contracts;
CREATE POLICY "vellia_public_contracts_all" ON public.public_contracts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_atas_all" ON public.price_registration_atas;
CREATE POLICY "vellia_atas_all" ON public.price_registration_atas FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_future_signals_all" ON public.future_commercial_signals;
CREATE POLICY "vellia_future_signals_all" ON public.future_commercial_signals FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

SELECT
  (SELECT COUNT(*) FROM public.procurement_plans) AS total_pca,
  (SELECT COUNT(*) FROM public.public_contracts) AS total_contratos,
  (SELECT COUNT(*) FROM public.price_registration_atas) AS total_atas,
  (SELECT COUNT(*) FROM public.future_commercial_signals) AS total_sinais;
