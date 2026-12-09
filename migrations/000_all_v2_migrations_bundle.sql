-- ============================================================================
-- VELLIA LICITAÇÕES V2 — PACOTE SQL CONSOLIDADO ÚNICO (MIGRAÇÕES 001–011 + 013–016)
-- Nota: Migração 012 (cutover Auth/RBAC) permanece propositalmente separada
--       para execução pós-provisionamento de usuários em auth.users.
-- Empresas: Excelência Ambiental & Veeluen Solutions
--
-- COMO USAR NO SUPABASE SQL EDITOR:
--   1. Faça backup/snapshot prévio em Database -> Backups no painel do Supabase.
--   2. Cole todo o conteúdo deste arquivo em SQL Editor -> New Query e clique em RUN.
--   3. 100% ADITIVO E IDEMPOTENTE: seguro para reexecução; preserva 100% das tabelas
--      e registros legados (opportunities, access_users, audit_logs, document_vault,
--      connected_portals, internal_chat_messages).
--   4. Rollback único correspondente:
--      migrations/rollback/000_all_v2_migrations_rollback_bundle.sql
-- ============================================================================

BEGIN;

-- ############################################################################
-- PARTE 1/15 — 001_v2_foundation.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 001: FUNDAÇÃO (CATÁLOGO, COMPRADORES E PROVENIÊNCIA)
-- Estratégia: Expandir -> Migrar -> Contrair (100% aditiva e idempotente)
-- Preserva integralmente todas as tabelas e registros existentes.
-- Rollback correspondente: migrations/rollback/001_v2_foundation_down.sql
-- ============================================================================

-- 1. GARANTIR FUNÇÃO DE updated_at SEGURA (search_path travado)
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

-- ============================================================================
-- 2. TABELA: public.sources (Fontes, APIs e Plataformas de Disputa)
--    Separada estritamente de buyers (compradores/órgãos/empresas-alvo).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.sources (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'public_portal'
    CHECK (source_type IN ('public_api', 'public_portal', 'private_platform', 'manual')),
  category TEXT NOT NULL DEFAULT 'PLATAFORMA_PUBLICA',
  base_url TEXT,
  docs_url TEXT,
  method TEXT NOT NULL DEFAULT 'a_validar',
  status TEXT NOT NULL DEFAULT 'a_validar'
    CHECK (status IN (
      'a_validar',
      'disponivel_manualmente',
      'autorizada',
      'em_teste',
      'ativa',
      'degradada',
      'bloqueada',
      'pausada',
      'descontinuada'
    )),
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P1', 'P2', 'P3')),
  uf VARCHAR(2) DEFAULT 'BR',
  esfera TEXT DEFAULT 'ALL',
  schedule_cron TEXT,
  schedule_interval_minutes INTEGER DEFAULT 300,
  last_success_at TIMESTAMPTZ,
  last_error_at TIMESTAMPTZ,
  last_error_message TEXT,
  terms_checked_at TIMESTAMPTZ,
  terms_notes TEXT,
  credential_ref TEXT,
  is_active BOOLEAN NOT NULL DEFAULT false,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sources_status ON public.sources (status);
CREATE INDEX IF NOT EXISTS idx_sources_priority_type ON public.sources (priority, source_type);

-- ============================================================================
-- 3. TABELA: public.buyers (Compradores Públicos, Estatais, Saneamento e Alvos Privados)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.buyers (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  legal_name TEXT NOT NULL,
  trade_name TEXT,
  cnpj TEXT,
  group_name TEXT,
  segment TEXT NOT NULL DEFAULT 'ORGAO_PUBLICO'
    CHECK (segment IN (
      'SANEAMENTO_PUBLICO',
      'SANEAMENTO_PRIVADO',
      'PREFEITURA_SAAE',
      'ENERGIA_GAS',
      'INDUSTRIA',
      'PORTOS_INFRA',
      'SUCROENERGIA',
      'ORGAO_PUBLICO'
    )),
  city TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  esfera TEXT DEFAULT 'ALL',
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P1', 'P2', 'P3')),
  official_url TEXT,
  supplier_status TEXT NOT NULL DEFAULT 'alvo_identificado'
    CHECK (supplier_status IN (
      'alvo_identificado',
      'cadastro_solicitado',
      'documentos_enviados',
      'homologacao_pendente',
      'homologado',
      'nao_aplicavel',
      'bloqueado'
    )),
  company_affinity JSONB NOT NULL DEFAULT '[]'::jsonb,
  contact_info JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buyers_segment_uf ON public.buyers (segment, uf);
CREATE INDEX IF NOT EXISTS idx_buyers_cnpj ON public.buyers (cnpj) WHERE cnpj IS NOT NULL AND cnpj <> '';
CREATE INDEX IF NOT EXISTS idx_buyers_supplier_status ON public.buyers (supplier_status);

-- ============================================================================
-- 4. TABELA DE RELACIONAMENTO N:N: public.buyer_sources
--    Vincula cada comprador às fontes/plataformas onde efetivamente publica.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.buyer_sources (
  buyer_id TEXT NOT NULL REFERENCES public.buyers(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.sources(id) ON DELETE CASCADE,
  relation_type TEXT NOT NULL DEFAULT 'candidate_channel'
    CHECK (relation_type IN ('publishes_on', 'candidate_channel', 'manual_portal')),
  verified BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (buyer_id, source_id)
);

CREATE INDEX IF NOT EXISTS idx_buyer_sources_source_id ON public.buyer_sources (source_id);

-- ============================================================================
-- 5. TABELA: public.source_runs (Observabilidade e Fila/Cursor de Execuções)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.source_runs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_key TEXT UNIQUE,
  source_id TEXT NOT NULL REFERENCES public.sources(id) ON DELETE CASCADE,
  trigger_type TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (trigger_type IN ('scheduled', 'manual', 'test')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  duration_ms INTEGER,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'success', 'partial', 'failed', 'skipped')),
  cursor_in TEXT,
  cursor_out TEXT,
  total_read INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0,
  updated_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  rejected_count INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_source_runs_source_started
  ON public.source_runs (source_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_source_runs_status_started
  ON public.source_runs (status, started_at DESC);

-- ============================================================================
-- 6. EXPANSÃO ADITIVA DE public.opportunities (sem alterar nem apagar dados)
-- ============================================================================
ALTER TABLE public.opportunities
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'EDITAL'
    CHECK (kind IN ('EDITAL', 'DISPENSA', 'COTACAO', 'CONVITE', 'PCA', 'CONTRATO', 'ALVO')),
  ADD COLUMN IF NOT EXISTS buyer_id TEXT REFERENCES public.buyers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS canonical_key TEXT,
  ADD COLUMN IF NOT EXISTS value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS source_verified_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_opportunities_buyer_id
  ON public.opportunities (buyer_id) WHERE buyer_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_kind
  ON public.opportunities (kind);
CREATE UNIQUE INDEX IF NOT EXISTS idx_opportunities_canonical_key
  ON public.opportunities (canonical_key) WHERE canonical_key IS NOT NULL;

-- ============================================================================
-- 7. TABELA: public.opportunity_sources (Proveniência Múltipla por Oportunidade)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.opportunity_sources (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.sources(id) ON DELETE RESTRICT,
  external_id TEXT NOT NULL,
  official_url TEXT,
  published_at TIMESTAMPTZ,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_number INTEGER NOT NULL DEFAULT 1,
  payload_hash TEXT,
  raw_excerpt JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_opportunity_sources_opportunity_id
  ON public.opportunity_sources (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_opportunity_sources_source_fetched
  ON public.opportunity_sources (source_id, fetched_at DESC);

-- ============================================================================
-- 8. TABELA: public.opportunity_documents (Anexos / Editais / TRs com Hash)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.opportunity_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  source_id TEXT REFERENCES public.sources(id) ON DELETE SET NULL,
  external_doc_id TEXT,
  title TEXT NOT NULL,
  doc_type TEXT,
  official_url TEXT NOT NULL,
  mime_type TEXT,
  file_size_bytes BIGINT,
  sha256_hash TEXT,
  extraction_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (extraction_status IN ('pending', 'extracted', 'failed', 'skipped')),
  extracted_text_ref TEXT,
  published_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, official_url)
);

CREATE INDEX IF NOT EXISTS idx_opportunity_documents_opportunity_id
  ON public.opportunity_documents (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_opportunity_documents_source_id
  ON public.opportunity_documents (source_id) WHERE source_id IS NOT NULL;

-- ============================================================================
-- 9. TRIGGERS DE updated_at
-- ============================================================================
DROP TRIGGER IF EXISTS trg_sources_updated_at ON public.sources;
CREATE TRIGGER trg_sources_updated_at
  BEFORE UPDATE ON public.sources
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

DROP TRIGGER IF EXISTS trg_buyers_updated_at ON public.buyers;
CREATE TRIGGER trg_buyers_updated_at
  BEFORE UPDATE ON public.buyers
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- ============================================================================
-- 10. SEED IDEMPOTENTE: FONTES (APENAS PNCP ATIVA; DEMAIS A_VALIDAR / MANUAL)
-- ============================================================================
INSERT INTO public.sources (
  id, slug, name, short_name, source_type, category, base_url, docs_url,
  method, status, priority, uf, esfera, schedule_cron, schedule_interval_minutes,
  is_active, terms_notes
) VALUES
  ('source-pncp', 'pncp', 'PNCP — Portal Nacional de Contratações Públicas', 'PNCP',
   'public_api', 'API_PUBLICA_NACIONAL', 'https://pncp.gov.br', 'https://www.gov.br/pncp/pt-br/acesso-a-informacao/dados-abertos',
   'API pública oficial REST (CORS liberado)', 'ativa', 'P1', 'BR', 'ALL', '0 10,15,20 * * *', 300,
   true, 'Única fonte com coleta automatizada validada na Fase 0 (api/search, api/consulta/v1 e api/pncp/v1).'),

  ('source-comprasgov', 'comprasgov', 'Compras.gov.br (Dados Abertos)', 'Compras.gov.br',
   'public_api', 'API_PUBLICA_FEDERAL', 'https://www.gov.br/compras/pt-br', 'https://www.gov.br/compras/pt-br/cidadao/portal-de-dados-abertos/documentacao-interativa-da-api-de-dados-abertos',
   'API Dados Abertos (a validar conector direto na Fase 2; hoje coberto via PNCP)', 'a_validar', 'P1', 'BR', 'F', '0 10,15,20 * * *', 300,
   false, 'Fase 0 identificou que o coletor atual consulta PNCP; endpoint direto Dados Abertos será validado na Fase 2.'),

  ('source-pe-integrado', 'pe-integrado', 'PE-Integrado (Governo de Pernambuco)', 'PE-Integrado',
   'public_portal', 'PORTAL_ESTADUAL', 'https://www.peintegrado.pe.gov.br/portal/', 'https://www.peintegrado.pe.gov.br/portal/Pages/CadastroFornecedor.aspx',
   'Consulta pública / cadastro de fornecedor separado (a validar)', 'a_validar', 'P1', 'PE', 'E', NULL, 360,
   false, '1ª onda V2 — validar método permitido e cobertura via PNCP na Fase 2.'),

  ('source-portal-compras-publicas', 'portal-compras-publicas', 'Portal de Compras Públicas', 'Compras Públicas',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://www.portaldecompraspublicas.com.br', NULL,
   'PNCP e consulta autorizada (a validar)', 'a_validar', 'P1', 'BR', 'M', NULL, 360,
   false, 'Hoje classificado via link_sistema_origem do PNCP; consulta direta a validar na Fase 2.'),

  ('source-bll-compras', 'bll-compras', 'BLL Compras (Bolsa de Licitações e Leilões)', 'BLL Compras',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://bll.org.br', NULL,
   'PNCP / consulta pública (a validar)', 'a_validar', 'P1', 'BR', 'M', NULL, 360,
   false, 'Desmembrado do card legado agrupado (BLL/Licitanet/BNC).'),

  ('source-bnc-compras', 'bnc-compras', 'BNC — Bolsa Nacional de Compras', 'BNC Compras',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://bnccompras.com', NULL,
   'PNCP / consulta pública (a validar)', 'a_validar', 'P1', 'BR', 'M', NULL, 360,
   false, '1ª onda V2 — desmembrado do card legado agrupado.'),

  ('source-licitanet', 'licitanet', 'Licitanet — Licitações Eletrônicas', 'Licitanet',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://licitanet.com.br', NULL,
   'PNCP / consulta pública (a validar)', 'a_validar', 'P1', 'BR', 'M', NULL, 360,
   false, '1ª onda V2 — desmembrado do card legado agrupado.'),

  ('source-licitar-digital', 'licitar-digital', 'Licitar Digital', 'Licitar Digital',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://licitardigital.com.br', NULL,
   'PNCP / consulta pública (a validar)', 'a_validar', 'P1', 'BR', 'M', NULL, 360,
   false, '1ª onda V2 — plataforma municipal/estadual a validar na Fase 2.'),

  ('source-licitacoes-e-bb', 'licitacoes-e-bb', 'Licitações-e (Banco do Brasil)', 'Licitações-e (BB)',
   'public_portal', 'PLATAFORMA_DISPUTA', 'https://www.licitacoes-e.com.br', NULL,
   'Consulta pública / PNCP (a validar)', 'a_validar', 'P1', 'BR', 'ALL', NULL, 360,
   false, 'Utilizado por grandes prefeituras, SUAPE e estatais de saneamento.'),

  ('source-petronect', 'petronect', 'Petronect (Grupo Petrobras)', 'Petronect',
   'public_portal', 'PLATAFORMA_ESTATAL', 'https://www.petronect.com.br', NULL,
   'Área pública / acesso autorizado (a validar)', 'a_validar', 'P1', 'BR', 'E', NULL, 360,
   false, 'Fase 0 confirmou que hoje consulta apenas PNCP; validar área pública e termos na Fase 2.'),

  ('source-ariba', 'sap-ariba', 'SAP Business Network / Ariba', 'SAP Ariba',
   'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.ariba.com', NULL,
   'Conta fornecedor / relacionamento comprador (fluxo manual)', 'disponivel_manualmente', 'P1', 'BR', 'PRIV', NULL, NULL,
   false, '1ª onda V2 — plataforma privada (ex.: Gerdau). Proibido login automatizado sem autorização.'),

  ('source-mercado-eletronico', 'mercado-eletronico', 'Mercado Eletrônico', 'Mercado Eletrônico',
   'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.me.com.br', NULL,
   'Cadastro de fornecedor e convites autorizados (fluxo manual)', 'disponivel_manualmente', 'P1', 'BR', 'PRIV', NULL, NULL,
   false, '1ª onda V2 — plataforma privada B2B.'),

  ('source-coupa', 'coupa', 'Coupa Supplier Portal', 'Coupa',
   'private_platform', 'PLATAFORMA_PRIVADA', 'https://supplier.coupa.com', NULL,
   'Convite do comprador / relacionamento (fluxo manual)', 'disponivel_manualmente', 'P1', 'BR', 'PRIV', NULL, NULL,
   false, '1ª onda V2 — plataforma privada (ex.: Braskem).'),

  ('source-websupply', 'websupply', 'Websupply', 'Websupply',
   'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.websupply.com.br', NULL,
   'Confirmar canal atual do comprador (fluxo manual)', 'a_validar', 'P2', 'BR', 'PRIV', NULL, NULL,
   false, '1ª onda V2 — referência inicial Neoenergia; confirmar vigência na Fase 5.')
ON CONFLICT (id) DO NOTHING;

-- ============================================================================
-- 11. SEED IDEMPOTENTE: COMPRADORES & ALVOS (SEPARADOS DE FONTES/CONECTORES)
-- ============================================================================
INSERT INTO public.buyers (
  id, slug, legal_name, trade_name, group_name, segment, city, uf, esfera,
  priority, official_url, supplier_status, company_affinity, notes
) VALUES
  -- Saneamento Público P1 (Nordeste)
  ('buyer-compesa', 'compesa', 'Companhia Pernambucana de Saneamento', 'COMPESA', 'Estado de Pernambuco', 'SANEAMENTO_PUBLICO', 'Recife', 'PE', 'E', 'P1', 'https://servicos.compesa.com.br/licitacoes-e-contratos/', 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '1ª onda V2 — validar URL oficial, cadastro e cruzamento PNCP.'),
  ('buyer-embasa', 'embasa', 'Empresa Baiana de Águas e Saneamento S.A.', 'EMBASA', 'Estado da Bahia', 'SANEAMENTO_PUBLICO', 'Salvador', 'BA', 'E', 'P1', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Saneamento P1 Nordeste.'),
  ('buyer-cagece', 'cagece', 'Companhia de Água e Esgoto do Ceará', 'CAGECE', 'Estado do Ceará', 'SANEAMENTO_PUBLICO', 'Fortaleza', 'CE', 'E', 'P1', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Saneamento P1 Nordeste.'),
  ('buyer-casal', 'casal', 'Companhia de Saneamento de Alagoas', 'CASAL', 'Estado de Alagoas', 'SANEAMENTO_PUBLICO', 'Maceió', 'AL', 'E', 'P1', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Saneamento P1 Nordeste.'),
  ('buyer-caern', 'caern', 'Companhia de Águas e Esgotos do Rio Grande do Norte', 'CAERN', 'Estado do Rio Grande do Norte', 'SANEAMENTO_PUBLICO', 'Natal', 'RN', 'E', 'P1', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Saneamento P1 Nordeste.'),
  ('buyer-cagepa', 'cagepa', 'Companhia de Água e Esgotos da Paraíba', 'CAGEPA', 'Estado da Paraíba', 'SANEAMENTO_PUBLICO', 'João Pessoa', 'PB', 'E', 'P1', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Saneamento P1 Nordeste.'),

  -- Saneamento Público P2/P3 (Demais Estados herdados dos cards antigos)
  ('buyer-deso', 'deso', 'Companhia de Saneamento de Sergipe', 'DESO', 'Estado de Sergipe', 'SANEAMENTO_PUBLICO', 'Aracaju', 'SE', 'E', 'P2', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Validar entidade contratante atual e concessões.'),
  ('buyer-sabesp', 'sabesp', 'Companhia de Saneamento Básico do Estado de São Paulo', 'SABESP', 'SABESP', 'SANEAMENTO_PUBLICO', 'São Paulo', 'SP', 'E', 'P2', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Monitorar contratos de maior porte.'),
  ('buyer-copasa', 'copasa', 'Companhia de Saneamento de Minas Gerais', 'COPASA', 'Estado de Minas Gerais', 'SANEAMENTO_PUBLICO', 'Belo Horizonte', 'MG', 'E', 'P2', NULL, 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Monitorar contratos de maior porte.'),
  ('buyer-cesan', 'cesan', 'Companhia Espírito Santense de Saneamento', 'CESAN', 'Estado do Espírito Santo', 'SANEAMENTO_PUBLICO', 'Vitória', 'ES', 'E', 'P2', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Herdado do card Sudeste.'),
  ('buyer-cedae', 'cedae', 'Companhia Estadual de Águas e Esgotos do Rio de Janeiro', 'CEDAE', 'Estado do Rio de Janeiro', 'SANEAMENTO_PUBLICO', 'Rio de Janeiro', 'RJ', 'E', 'P2', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Herdado do card Sudeste.'),
  ('buyer-sanepar', 'sanepar', 'Companhia de Saneamento do Paraná', 'SANEPAR', 'Estado do Paraná', 'SANEAMENTO_PUBLICO', 'Curitiba', 'PR', 'E', 'P2', 'https://www.sanepar.com.br/licitacoes', 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Monitorar contratos de maior porte.'),
  ('buyer-casan', 'casan', 'Companhia Catarinense de Águas e Saneamento', 'CASAN', 'Estado de Santa Catarina', 'SANEAMENTO_PUBLICO', 'Florianópolis', 'SC', 'E', 'P3', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Herdado do card Sul/Centro.'),
  ('buyer-corsan', 'corsan', 'Companhia Riograndense de Saneamento', 'CORSAN / Aegea', 'Aegea', 'SANEAMENTO_PRIVADO', 'Porto Alegre', 'RS', 'PRIV', 'P3', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Confirmar canal de compras do grupo Aegea.'),
  ('buyer-saneago', 'saneago', 'Saneamento de Goiás S.A.', 'SANEAGO', 'Estado de Goiás', 'SANEAMENTO_PUBLICO', 'Goiânia', 'GO', 'E', 'P3', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Herdado do card Sul/Centro.'),
  ('buyer-caesb', 'caesb', 'Companhia de Saneamento Ambiental do Distrito Federal', 'CAESB', 'Distrito Federal', 'SANEAMENTO_PUBLICO', 'Brasília', 'DF', 'E', 'P3', NULL, 'alvo_identificado', '["veeluen-solutions"]'::jsonb, 'Herdado do card Sul/Centro.'),

  -- Saneamento Privado P1 (1ª onda V2)
  ('buyer-aegea', 'aegea', 'Aegea Saneamento e Participações S.A.', 'Aegea', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'São Paulo', 'BR', 'PRIV', 'P1', 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '1ª onda V2 — homologação de fornecedor e convites autorizados.'),
  ('buyer-brk', 'brk', 'BRK Ambiental Participações S.A.', 'BRK Ambiental', 'Grupo BRK', 'SANEAMENTO_PRIVADO', 'Recife / Nacional', 'PE', 'PRIV', 'P1', 'https://fornecedoresbrk.com.br/', 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '1ª onda V2 — homologação de fornecedor e convites autorizados.'),
  ('buyer-igua', 'igua', 'Iguá Saneamento S.A.', 'Iguá Saneamento', 'Grupo Iguá', 'SANEAMENTO_PRIVADO', 'Nacional', 'BR', 'PRIV', 'P1', 'https://www.igua.com.br/fornecedores', 'alvo_identificado', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '1ª onda V2 — homologação de fornecedor e convites autorizados.'),

  -- Energia, Portos & Infraestrutura (1ª onda V2)
  ('buyer-transpetro', 'transpetro', 'Petrobras Transporte S.A.', 'Transpetro', 'Grupo Petrobras', 'ENERGIA_GAS', 'Rio de Janeiro / Suape', 'BR', 'E', 'P1', 'https://transpetro.com.br/', 'alvo_identificado', '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '1ª onda V2 — emissões, ruído, NR-13, NR-20 e efluentes.'),
  ('buyer-neoenergia', 'neoenergia', 'Neoenergia S.A.', 'Neoenergia', 'Grupo Iberdrola', 'ENERGIA_GAS', 'Recife / Salvador / Natal', 'PE', 'PRIV', 'P1', 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', 'alvo_identificado', '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '1ª onda V2 — confirmar canal atual (referência inicial: Websupply).'),
  ('buyer-suape', 'suape', 'Suape — Complexo Industrial Portuário Governador Eraldo Gueiros', 'SUAPE', 'Estado de Pernambuco', 'PORTOS_INFRA', 'Ipojuca', 'PE', 'E', 'P1', 'https://www.suape.pe.gov.br/pt/transparencia/licitacoes-contratos-e-fornecedores', 'alvo_identificado', '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '1ª onda V2 — licitações próprias, PE-Integrado e Licitações-e BB.'),
  ('buyer-porto-recife', 'porto-do-recife', 'Porto do Recife S.A.', 'Porto do Recife', 'Estado de Pernambuco', 'PORTOS_INFRA', 'Recife', 'PE', 'E', 'P1', 'https://www.portodorecife.pe.gov.br/', 'alvo_identificado', '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '1ª onda V2 — monitoramento ambiental, ruído e efluentes.'),

  -- Escopo Municipal Consolidado (herdado)
  ('buyer-prefeituras-saaes', 'prefeituras-saaes', 'Prefeituras Municipais & SAAEs (Cobertura PNCP)', 'Prefeituras & SAAEs', 'Municípios Brasileiros', 'PREFEITURA_SAAE', 'Nacional (5.570 municípios)', 'BR', 'M', 'P1', 'https://pncp.gov.br/app/editais', 'nao_aplicavel', '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Municípios específicos podem ser cadastrados como compradores individuais vinculados ao PNCP e plataformas municipais.')
ON CONFLICT (id) DO NOTHING;

-- Vínculos iniciais Comprador <-> Fonte (todos candidatos até validação oficial na Fase 2/5)
INSERT INTO public.buyer_sources (buyer_id, source_id, relation_type, verified, notes) VALUES
  ('buyer-compesa', 'source-pncp', 'candidate_channel', false, 'Cruzar editais no PNCP e portal próprio COMPESA.'),
  ('buyer-compesa', 'source-pe-integrado', 'candidate_channel', false, 'Verificar publicações via PE-Integrado.'),
  ('buyer-compesa', 'source-licitacoes-e-bb', 'candidate_channel', false, 'Verificar uso de Licitações-e BB.'),
  ('buyer-suape', 'source-pncp', 'candidate_channel', false, 'Cruzar editais no PNCP.'),
  ('buyer-suape', 'source-pe-integrado', 'candidate_channel', false, 'Verificar publicações via PE-Integrado.'),
  ('buyer-suape', 'source-licitacoes-e-bb', 'candidate_channel', false, 'Verificar uso de Licitações-e BB.'),
  ('buyer-porto-recife', 'source-pncp', 'candidate_channel', false, 'Cruzar editais no PNCP.'),
  ('buyer-porto-recife', 'source-pe-integrado', 'candidate_channel', false, 'Verificar publicações via PE-Integrado.'),
  ('buyer-transpetro', 'source-petronect', 'candidate_channel', false, 'Canal principal do Grupo Petrobras (validar acesso público/autorizado).'),
  ('buyer-neoenergia', 'source-websupply', 'candidate_channel', false, 'Referência inicial V2; confirmar vigência na Fase 5.'),
  ('buyer-prefeituras-saaes', 'source-pncp', 'publishes_on', true, 'Cobertura nacional ativa via API oficial PNCP.'),
  ('buyer-prefeituras-saaes', 'source-portal-compras-publicas', 'candidate_channel', false, 'Plataforma municipal frequente.'),
  ('buyer-prefeituras-saaes', 'source-bll-compras', 'candidate_channel', false, 'Plataforma municipal frequente.'),
  ('buyer-prefeituras-saaes', 'source-bnc-compras', 'candidate_channel', false, 'Plataforma municipal frequente.'),
  ('buyer-prefeituras-saaes', 'source-licitanet', 'candidate_channel', false, 'Plataforma municipal frequente.'),
  ('buyer-prefeituras-saaes', 'source-licitar-digital', 'candidate_channel', false, 'Plataforma municipal frequente.')
ON CONFLICT (buyer_id, source_id) DO NOTHING;

-- ============================================================================
-- 12. BACKFILL IDEMPOTENTE DE PROVENIÊNCIA PARA OPORTUNIDADES EXISTENTES
-- ============================================================================
WITH ranked_legacy AS (
  SELECT
    id,
    COALESCE(NULLIF(id_pncp, ''), id) AS base_key,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(NULLIF(id_pncp, ''), id)
      ORDER BY COALESCE(capture_date, last_updated, NOW()) ASC, id ASC
    ) AS rn
  FROM public.opportunities
  WHERE canonical_key IS NULL
)
UPDATE public.opportunities o
SET
  canonical_key = CASE
    WHEN r.rn = 1 AND NOT EXISTS (
      SELECT 1 FROM public.opportunities existing WHERE existing.canonical_key = r.base_key
    ) THEN r.base_key
    ELSE r.base_key || '::legacy-dup::' || o.id
  END,
  value_status = CASE
    WHEN COALESCE(o.estimated_value, '') ILIKE '%sigiloso%' THEN 'sigiloso'
    WHEN COALESCE(o.estimated_value, '') ~ '^R\$\s*[0-9]' THEN 'estimado'
    ELSE 'nao_informado'
  END
FROM ranked_legacy r
WHERE o.id = r.id
  AND o.canonical_key IS NULL;

INSERT INTO public.opportunity_sources (
  opportunity_id, source_id, external_id, official_url, fetched_at
)
SELECT
  o.id,
  'source-pncp',
  COALESCE(NULLIF(o.id_pncp, ''), o.id),
  COALESCE(NULLIF(o.pncp_url, ''), NULLIF(o.url, '')),
  COALESCE(o.capture_date, o.last_updated, NOW())
FROM public.opportunities o
ON CONFLICT (source_id, external_id) DO NOTHING;

-- ============================================================================
-- 13. PERMISSÕES, RLS E REALTIME PARA AS NOVAS TABELAS DA FASE 1
-- ============================================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.buyers TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.buyer_sources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.source_runs TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.opportunity_sources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.opportunity_documents TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.source_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunity_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunity_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_sources_all" ON public.sources;
CREATE POLICY "vellia_sources_all" ON public.sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_buyers_all" ON public.buyers;
CREATE POLICY "vellia_buyers_all" ON public.buyers FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_buyer_sources_all" ON public.buyer_sources;
CREATE POLICY "vellia_buyer_sources_all" ON public.buyer_sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_source_runs_rw" ON public.source_runs;
CREATE POLICY "vellia_source_runs_rw" ON public.source_runs FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_opportunity_sources_rw" ON public.opportunity_sources;
CREATE POLICY "vellia_opportunity_sources_rw" ON public.opportunity_sources FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_opportunity_documents_rw" ON public.opportunity_documents;
CREATE POLICY "vellia_opportunity_documents_rw" ON public.opportunity_documents FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

ALTER TABLE public.sources REPLICA IDENTITY FULL;
ALTER TABLE public.buyers REPLICA IDENTITY FULL;
ALTER TABLE public.source_runs REPLICA IDENTITY FULL;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.sources;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.buyers;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.source_runs;
EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL; END $$;

-- ############################################################################
-- PARTE 2/15 — 002_v2_validated_public_sources.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 002: FONTES PÚBLICAS VALIDADAS & CURSORES (FASE 2)
-- Pré-requisito: migrations/001_v2_foundation.sql
-- Estratégia: 100% aditiva e idempotente.
-- Regra de honestidade técnica:
--   - Registra evidências oficiais validadas em 2026-11-28 SOMENTE para:
--       1) PNCP (https://pncp.gov.br/api/consulta/v1 + /api/pncp/v1)
--       2) Compras.gov.br Dados Abertos (https://dadosabertos.compras.gov.br — server-side)
--   - NENHUMA fonte candidata (PE-Integrado, BLL, BNC, Licitanet, Licitar Digital,
--     Portal de Compras Públicas, Licitações-e BB, Petronect, Websupply) é marcada ativa.
-- Rollback correspondente: migrations/rollback/002_v2_validated_public_sources_down.sql
-- ============================================================================

-- 1. TABELA DE CURSORES PERSISTIDOS POR FONTE/ESCOPO
CREATE TABLE IF NOT EXISTS public.source_cursors (
  source_id TEXT NOT NULL REFERENCES public.sources(id) ON DELETE CASCADE,
  scope_key TEXT NOT NULL DEFAULT 'default',
  cursor_value TEXT,
  cursor_state JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_run_key TEXT,
  last_status TEXT CHECK (last_status IN ('success', 'partial', 'failed', 'skipped')),
  last_error_code TEXT,
  last_error_message TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (source_id, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_source_cursors_updated_at
  ON public.source_cursors (updated_at DESC);

DROP TRIGGER IF EXISTS trg_source_cursors_updated_at ON public.source_cursors;
CREATE TRIGGER trg_source_cursors_updated_at
  BEFORE UPDATE ON public.source_cursors
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. ATUALIZAÇÃO IDEMPOTENTE DAS EVIDÊNCIAS OFICIAIS VALIDADAS (PNCP & COMPRAS.GOV.BR)
UPDATE public.sources
SET
  base_url = 'https://pncp.gov.br/api/consulta/v1',
  docs_url = 'https://pncp.gov.br/api/consulta/swagger-ui/index.html',
  method = 'API pública oficial REST v1 (OpenAPI 3.1.0, CORS liberado, sem API Key)',
  status = 'ativa',
  is_active = true,
  terms_checked_at = '2026-11-28T14:22:37Z'::timestamptz,
  terms_notes = 'Validado em 2026-11-28 via OpenAPI oficial (v3/api-docs, HTTP 200), GET /api/consulta/v1/contratacoes/publicacao (HTTP 200, 4.960 registros na janela), GET /api/consulta/v1/contratacoes/proposta (HTTP 204 tratado como vazio) e GET /api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/arquivos (HTTP 200).',
  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
    'executionMode', 'browser_and_server',
    'corsAllowed', true,
    'openApiUrl', 'https://pncp.gov.br/api/consulta/v3/api-docs',
    'validatedEndpoints', jsonb_build_array(
      'GET /api/consulta/v1/contratacoes/publicacao',
      'GET /api/consulta/v1/contratacoes/proposta',
      'GET /api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/arquivos'
    ),
    'validationDate', '2026-11-28T14:22:37Z'
  )
WHERE id = 'source-pncp';

UPDATE public.sources
SET
  base_url = 'https://dadosabertos.compras.gov.br',
  docs_url = 'https://dadosabertos.compras.gov.br/swagger-ui/index.html',
  method = 'API Dados Abertos MGI REST (OpenAPI 3.1.0, sem API Key, execução server-side obrigatória por CORS)',
  status = 'ativa',
  is_active = true,
  terms_checked_at = '2026-11-28T14:22:39Z'::timestamptz,
  terms_notes = 'Validado em 2026-11-28 via OpenAPI oficial (v3/api-docs, HTTP 200), GET /modulo-contratacoes/1_consultarContratacoes_PNCP_14133 (HTTP 200, 1.869 registros na janela) e GET /modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id (HTTP 200). CORS ausente: consumo exclusivo via worker server-side.',
  metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
    'executionMode', 'server_only',
    'corsAllowed', false,
    'openApiUrl', 'https://dadosabertos.compras.gov.br/v3/api-docs',
    'validatedEndpoints', jsonb_build_array(
      'GET /modulo-contratacoes/1_consultarContratacoes_PNCP_14133',
      'GET /modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id',
      'GET /modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id'
    ),
    'validationDate', '2026-11-28T14:22:39Z'
  )
WHERE id = 'source-comprasgov';

-- 3. GARANTIA EXPLÍCITA: CANDIDATOS NÃO VALIDADOS NUNCA FICAM ATIVOS
UPDATE public.sources
SET is_active = false
WHERE id NOT IN ('source-pncp', 'source-comprasgov')
  AND status IN ('a_validar', 'disponivel_manualmente');

-- 4. PERMISSÕES E RLS PARA public.source_cursors
GRANT SELECT, INSERT, UPDATE ON public.source_cursors TO anon, authenticated;
ALTER TABLE public.source_cursors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_source_cursors_rw" ON public.source_cursors;
CREATE POLICY "vellia_source_cursors_rw"
  ON public.source_cursors FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ############################################################################
-- PARTE 3/15 — 003_v2_qualification_taxonomy.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 003: TAXONOMIA, QUALIFICAÇÃO E REVISÃO (FASE 3)
-- Pré-requisito: migrations/001_v2_foundation.sql
-- Estratégia: 100% aditiva e idempotente; não altera nem apaga registros existentes.
-- Rollback correspondente: migrations/rollback/003_v2_qualification_taxonomy_down.sql
-- ============================================================================

-- 1. TAXONOMIA EDITÁVEL DE SERVIÇOS POR EMPRESA (V2 Seção 8)
CREATE TABLE IF NOT EXISTS public.service_taxonomy (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  company_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  terms JSONB NOT NULL DEFAULT '[]'::jsonb,
  synonyms JSONB NOT NULL DEFAULT '[]'::jsonb,
  catmat_catser_codes JSONB NOT NULL DEFAULT '[]'::jsonb,
  contextual_negatives JSONB NOT NULL DEFAULT '[]'::jsonb,
  requires_capability_check BOOLEAN NOT NULL DEFAULT true,
  default_weight NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  enabled BOOLEAN NOT NULL DEFAULT true,
  notes TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_taxonomy_enabled ON public.service_taxonomy (enabled);

DROP TRIGGER IF EXISTS trg_service_taxonomy_updated_at ON public.service_taxonomy;
CREATE TRIGGER trg_service_taxonomy_updated_at
  BEFORE UPDATE ON public.service_taxonomy
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. MATCHES & QUALIFICAÇÃO ESTRUTURADA COM EVIDÊNCIA (V2 Seção 7 & 9)
CREATE TABLE IF NOT EXISTS public.opportunity_matches (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions')),
  model_version TEXT NOT NULL DEFAULT 'v2-lexical-1.0',
  input_hash TEXT NOT NULL,
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  score NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (score >= 0 AND score <= 100),
  score_band TEXT NOT NULL DEFAULT 'baixa_aderencia'
    CHECK (score_band IN ('prioridade_alta', 'analise_comercial', 'revisao', 'baixa_aderencia')),
  score_components JSONB NOT NULL DEFAULT '{}'::jsonb,
  confidence TEXT NOT NULL DEFAULT 'baixa' CHECK (confidence IN ('baixa', 'media', 'alta')),
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  risks JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_data JSONB NOT NULL DEFAULT '[]'::jsonb,
  suggested_action TEXT NOT NULL DEFAULT 'REVISAO_HUMANA_NECESSARIA',
  blocked_reason TEXT,
  needs_human_review BOOLEAN NOT NULL DEFAULT true,
  prompt_injection_flags JSONB NOT NULL DEFAULT '[]'::jsonb,
  provider_used TEXT NOT NULL DEFAULT 'lexical_deterministic',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, company_id, model_version)
);

CREATE INDEX IF NOT EXISTS idx_opportunity_matches_opp_id ON public.opportunity_matches (opportunity_id);
CREATE INDEX IF NOT EXISTS idx_opportunity_matches_company_score
  ON public.opportunity_matches (company_id, score DESC);
CREATE INDEX IF NOT EXISTS idx_opportunity_matches_input_hash
  ON public.opportunity_matches (input_hash, model_version);

DROP TRIGGER IF EXISTS trg_opportunity_matches_updated_at ON public.opportunity_matches;
CREATE TRIGGER trg_opportunity_matches_updated_at
  BEFORE UPDATE ON public.opportunity_matches
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 3. FILA DE REVISÃO HUMANA & JUSTIFICATIVAS
CREATE TABLE IF NOT EXISTS public.opportunity_review_queue (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  company_id TEXT CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'adjusted', 'rejected')),
  reason_code TEXT,
  justification TEXT,
  adjusted_company_id TEXT,
  adjusted_service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  reviewer_name TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id)
);

CREATE INDEX IF NOT EXISTS idx_review_queue_status_updated
  ON public.opportunity_review_queue (status, updated_at DESC);

DROP TRIGGER IF EXISTS trg_opportunity_review_queue_updated_at ON public.opportunity_review_queue;
CREATE TRIGGER trg_opportunity_review_queue_updated_at
  BEFORE UPDATE ON public.opportunity_review_queue
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 4. SUGESTÕES CONSERVADORAS DE FUSÃO (NUNCA FUNDE AUTOMATICAMENTE POR TEXTO SEMELHANTE)
CREATE TABLE IF NOT EXISTS public.merge_suggestions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  opportunity_id_a TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  opportunity_id_b TEXT NOT NULL REFERENCES public.opportunities(id) ON DELETE CASCADE,
  similarity_score NUMERIC(4,3) NOT NULL DEFAULT 0,
  match_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'dismissed')),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id_a, opportunity_id_b)
);

CREATE INDEX IF NOT EXISTS idx_merge_suggestions_opp_a ON public.merge_suggestions (opportunity_id_a);
CREATE INDEX IF NOT EXISTS idx_merge_suggestions_opp_b ON public.merge_suggestions (opportunity_id_b);
CREATE INDEX IF NOT EXISTS idx_merge_suggestions_status ON public.merge_suggestions (status);

-- 5. SEED IDEMPOTENTE DOS 11 SERVIÇOS CANÔNICOS DA V2 (SEÇÃO 8)
INSERT INTO public.service_taxonomy (
  id, slug, name, company_ids, terms, synonyms, catmat_catser_codes,
  contextual_negatives, requires_capability_check, notes
) VALUES
  ('srv-emissoes-atmosfericas', 'emissoes-atmosfericas', 'Emissões atmosféricas',
   '["excelencia-ambiental"]'::jsonb,
   '["emissoes atmosfericas","amostragem isocinetica","fontes fixas","chamines"]'::jsonb,
   '["gases de combustao","material particulado","opacidade","ringelmann","medicao de chamine","monitoramento de emissoes"]'::jsonb,
   '[]'::jsonb,
   '["emissao de nota fiscal","emissao de notas fiscais","emissao de passagem","emissao de boleto","emissao de carteira","emissao de certidao","emissao de diploma"]'::jsonb,
   true, 'Atribuição inicial Excelência Ambiental; validar acreditação ISO 17025 quando exigida.'),

  ('srv-qualidade-ar', 'qualidade-do-ar', 'Qualidade do ar',
   '["excelencia-ambiental"]'::jsonb,
   '["qualidade do ar","monitoramento atmosferico","estacoes de ar","monitoramento do ar"]'::jsonb,
   '["pts","mp10","mp2,5","mp2.5","so2","no2","particulas totais em suspensao","ar ambiente"]'::jsonb,
   '[]'::jsonb,
   '["ar condicionado","climatizacao","manutencao de split","aquisicao de purificador de ar","qualidade do ar interior de escritorio"]'::jsonb,
   true, 'Atribuição inicial Excelência Ambiental.'),

  ('srv-dispersao', 'dispersao-atmosferica', 'Dispersão atmosférica',
   '["excelencia-ambiental"]'::jsonb,
   '["aermod","dispersao atmosferica","modelagem de poluentes","inventario de emissoes"]'::jsonb,
   '["pluma atmosferica","modelagem atmosferica","estudo de dispersao","inventario de gases de efeito estufa"]'::jsonb,
   '[]'::jsonb,
   '["dispersao de sementes","dispersao escolar","dispersao de medicamentos"]'::jsonb,
   true, 'Atribuição inicial Excelência Ambiental.'),

  ('srv-ruido', 'ruido-ambiental', 'Ruído ambiental',
   '["excelencia-ambiental"]'::jsonb,
   '["ruido ambiental","sonometria","avaliacao acustica","pressao sonora"]'::jsonb,
   '["nbr 10151","monitoramento de ruido","mapa acustico","laudo acustico","medicao de ruido ambiental"]'::jsonb,
   '[]'::jsonb,
   '["protetor auricular","aquisicao de decibelimetro","cancelamento de ruido","fone com reducao de ruido"]'::jsonb,
   true, 'Atribuição inicial Excelência Ambiental.'),

  ('srv-saneamento', 'saneamento-ete-eta', 'Saneamento (ETE / ETA / Efluentes)',
   '["veeluen-solutions"]'::jsonb,
   '["estacao de tratamento de esgoto","estacao de tratamento de agua","tratamento de efluentes","operacao de ete","operacao de eta"]'::jsonb,
   '["ete","eta","etei","tratamento de esgoto","tratamento de agua","efluentes industriais","efluentes sanitarios","manutencao de ete","manutencao de eta"]'::jsonb,
   '[]'::jsonb,
   '["aquisicao de agua mineral","fornecimento de garrafao de agua","bebedouro","saneamento de dados","saneamento processual"]'::jsonb,
   true, 'Atribuição inicial Veeluen Solutions.'),

  ('srv-redes-esgoto', 'redes-de-esgoto', 'Redes de esgoto e hidrojateamento',
   '["veeluen-solutions"]'::jsonb,
   '["redes de esgoto","hidrojateamento","desobstrucao","limpeza de redes"]'::jsonb,
   '["succao","caminhao vacuo","inspecao de tubulacao","videoinspecao","manutencao de rede coletora","limpeza de fossa","limpeza de galeria"]'::jsonb,
   '[]'::jsonb,
   '["rede de computadores","rede logica","rede eletrica","cabeamento estruturado"]'::jsonb,
   true, 'Atribuição inicial Veeluen Solutions.'),

  ('srv-nr13', 'nr13-caldeiras-vasos', 'NR-13 (Caldeiras, vasos e tanques)',
   '["veeluen-solutions","excelencia-ambiental"]'::jsonb,
   '["nr-13","nr 13","vasos de pressao","inspecao de caldeiras","inspecao de integridade"]'::jsonb,
   '["caldeira","tanques metalicos","ensaio por ultrassom","teste hidrostatico","calibracao de valvula de seguranca","prontuario nr-13"]'::jsonb,
   '[]'::jsonb,
   '["aquisicao de caldeira nova","compra de compressor","atender as normas nr-13","obrigacao de cumprir nr"]'::jsonb,
   true, 'Ambas configuráveis conforme acervo técnico e ART por CNPJ (não presumir habilitação).'),

  ('srv-nr20', 'nr20-seguranca-processos', 'NR-20 (Segurança de processos e inflamáveis)',
   '["excelencia-ambiental","veeluen-solutions"]'::jsonb,
   '["nr-20","nr 20","hazop","classificacao de areas","seguranca de processos"]'::jsonb,
   '["analise de riscos","inflamaveis","combustiveis","prontuario nr-20","analise preliminar de perigos"]'::jsonb,
   '[]'::jsonb,
   '["curso basico online","fornecimento de combustivel","abastecimento de frota","vale combustivel"]'::jsonb,
   true, 'Ambas configuráveis conforme acervo técnico real.'),

  ('srv-meio-ambiente', 'meio-ambiente-licenciamento', 'Meio ambiente e licenciamento',
   '["excelencia-ambiental","veeluen-solutions"]'::jsonb,
   '["licenciamento ambiental","monitoramento ambiental","condicionantes ambientais","gestao ambiental"]'::jsonb,
   '["automonitoramento","estudo ambiental","eia","rima","relatorio ambiental","diagnostico ambiental","pca ambiental"]'::jsonb,
   '[]'::jsonb,
   '["educacao ambiental escolar","poda de arvore","jardinagem","paisagismo","limpeza urbana domiciliar"]'::jsonb,
   true, 'Ambas configuráveis; revisar escopo e condicionantes por CNPJ.'),

  ('srv-residuos', 'residuos-pgrs', 'Resíduos e PGRS',
   '["excelencia-ambiental","veeluen-solutions"]'::jsonb,
   '["pgrs","gerenciamento de residuos","destinacao de residuos","transporte de residuos"]'::jsonb,
   '["plano de gerenciamento de residuos","residuos industriais","residuos perigosos","residuos classe i","lodo de ete","destinacao final"]'::jsonb,
   '[]'::jsonb,
   '["coleta de lixo domestico","varricao de vias","saco de lixo","lixeira plastica"]'::jsonb,
   true, 'Ambas configuráveis conforme licenças ambientais e acervo.'),

  ('srv-higiene-ocupacional', 'higiene-ocupacional', 'Higiene ocupacional',
   '["excelencia-ambiental","veeluen-solutions"]'::jsonb,
   '["higiene ocupacional","agentes quimicos","avaliacao ocupacional","exposicao ocupacional"]'::jsonb,
   '["ltcat","pgr ocupacional","dosimetria","laudo de insalubridade","avaliacao quantitativa de agentes","avaliacao de poeiras e fumos"]'::jsonb,
   '[]'::jsonb,
   '["material de higiene pessoal","papel higienico","sabonete liquido","aquisicao de epi"]'::jsonb,
   true, 'Ambas configuráveis conforme equipe técnica habilitada.')
ON CONFLICT (id) DO NOTHING;

-- 6. PERMISSÕES E RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON public.service_taxonomy TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.opportunity_matches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.opportunity_review_queue TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.merge_suggestions TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;

ALTER TABLE public.service_taxonomy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunity_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.opportunity_review_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merge_suggestions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_service_taxonomy_all" ON public.service_taxonomy;
CREATE POLICY "vellia_service_taxonomy_all" ON public.service_taxonomy FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_opportunity_matches_rw" ON public.opportunity_matches;
CREATE POLICY "vellia_opportunity_matches_rw" ON public.opportunity_matches FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_review_queue_rw" ON public.opportunity_review_queue;
CREATE POLICY "vellia_review_queue_rw" ON public.opportunity_review_queue FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_merge_suggestions_rw" ON public.merge_suggestions;
CREATE POLICY "vellia_merge_suggestions_rw" ON public.merge_suggestions FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ############################################################################
-- PARTE 4/15 — 004_v2_future_radar.sql
-- ############################################################################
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

-- ############################################################################
-- PARTE 5/15 — 005_v2_private_procurement.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 005: COMPRAS PRIVADAS, HOMOLOGAÇÃO E CONVITES (FASE 5)
-- Regras de segurança (V2 Seção 5):
--   - Separa estritamente status de fornecedor/homologação de convites/cotações.
--   - Nenhuma plataforma privada recebe automação de login, lances ou envio de propostas.
--   - Alvos catalogados NÃO são oportunidades confirmadas; tabela de convites inicia vazia.
-- Rollback correspondente: migrations/rollback/005_v2_private_procurement_down.sql
-- ============================================================================

-- 1. PLATAFORMAS PRIVADAS B2B
CREATE TABLE IF NOT EXISTS public.private_platforms (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  entry_domain TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P1', 'P2', 'P3')),
  status TEXT NOT NULL DEFAULT 'disponivel_manualmente'
    CHECK (status IN ('a_validar', 'disponivel_manualmente', 'intervencao_necessaria', 'pausada')),
  automation_allowed BOOLEAN NOT NULL DEFAULT false CHECK (automation_allowed = false),
  treatment_notes TEXT,
  buyer_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_private_platforms_updated_at ON public.private_platforms;
CREATE TRIGGER trg_private_platforms_updated_at
  BEFORE UPDATE ON public.private_platforms
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. CONTAS-ALVO PRIVADAS, GRUPOS ECONÔMICOS, UNIDADES E HOMOLOGAÇÃO
CREATE TABLE IF NOT EXISTS public.private_target_accounts (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  trade_name TEXT NOT NULL,
  legal_name TEXT,
  cnpj TEXT,
  economic_group TEXT NOT NULL,
  segment TEXT NOT NULL
    CHECK (segment IN ('SANEAMENTO_PRIVADO', 'ENERGIA_GAS', 'INDUSTRIA', 'PORTOS_INFRA', 'SUCROENERGIA')),
  priority TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P1', 'P2', 'P3')),
  uf VARCHAR(2) DEFAULT 'BR',
  units JSONB NOT NULL DEFAULT '[]'::jsonb,
  platform_id TEXT REFERENCES public.private_platforms(id) ON DELETE SET NULL,
  channel_confirmed BOOLEAN NOT NULL DEFAULT false,
  official_supplier_url TEXT,
  supplier_status TEXT NOT NULL DEFAULT 'alvo_identificado'
    CHECK (supplier_status IN (
      'alvo_identificado',
      'cadastro_solicitado',
      'documentos_enviados',
      'homologacao_pendente',
      'homologado',
      'intervencao_necessaria',
      'bloqueado'
    )),
  company_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  commercial_owner TEXT,
  next_action TEXT,
  contact_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_private_targets_segment_prio ON public.private_target_accounts (segment, priority);
CREATE INDEX IF NOT EXISTS idx_private_targets_supplier_status ON public.private_target_accounts (supplier_status);
CREATE INDEX IF NOT EXISTS idx_private_targets_platform_id ON public.private_target_accounts (platform_id) WHERE platform_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_private_target_accounts_updated_at ON public.private_target_accounts;
CREATE TRIGGER trg_private_target_accounts_updated_at
  BEFORE UPDATE ON public.private_target_accounts
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 3. CONVITES & COTAÇÕES PRIVADAS (SEPARADOS DE HOMOLOGAÇÃO E DE EDITAIS PÚBLICOS)
CREATE TABLE IF NOT EXISTS public.private_invitations (
  id TEXT PRIMARY KEY,
  target_account_id TEXT REFERENCES public.private_target_accounts(id) ON DELETE SET NULL,
  buyer_name TEXT NOT NULL,
  unit_name TEXT,
  platform_id TEXT REFERENCES public.private_platforms(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'CONVITE' CHECK (kind IN ('CONVITE', 'COTACAO')),
  external_rfq_code TEXT,
  company_id TEXT CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  title TEXT NOT NULL,
  object TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deadline_at TIMESTAMPTZ,
  estimated_value NUMERIC(18,2),
  proposed_value NUMERIC(18,2),
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  invite_status TEXT NOT NULL DEFAULT 'convite_recebido'
    CHECK (invite_status IN (
      'convite_recebido',
      'analise_cotacao',
      'proposta_em_preparo',
      'proposta_enviada',
      'ganha',
      'perdida',
      'desistida',
      'intervencao_necessaria'
    )),
  import_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (import_source IN ('manual', 'authorized_email_import')),
  consent_recorded BOOLEAN NOT NULL DEFAULT false,
  consent_actor TEXT,
  consent_at TIMESTAMPTZ,
  sender_domain TEXT,
  owner_name TEXT,
  next_action TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_private_invites_account_id ON public.private_invitations (target_account_id) WHERE target_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_private_invites_platform_id ON public.private_invitations (platform_id) WHERE platform_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_private_invites_status ON public.private_invitations (invite_status);

DROP TRIGGER IF EXISTS trg_private_invitations_updated_at ON public.private_invitations;
CREATE TRIGGER trg_private_invitations_updated_at
  BEFORE UPDATE ON public.private_invitations
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 4. SEED IDEMPOTENTE DAS 7 PLATAFORMAS PRIVADAS (ZERO AUTOMAÇÃO RESTRITA)
INSERT INTO public.private_platforms (
  id, slug, name, entry_domain, priority, status, automation_allowed, treatment_notes, buyer_references
) VALUES
  ('plat-ariba', 'sap-ariba', 'SAP Business Network / Ariba', 'ariba.com', 'P1', 'disponivel_manualmente', false,
   'Conta de fornecedor / relacionamento comprador. Proibido login automatizado.', '["Gerdau (confirmar vigência)"]'::jsonb),
  ('plat-me', 'mercado-eletronico', 'Mercado Eletrônico', 'me.com.br', 'P1', 'disponivel_manualmente', false,
   'Cadastro de fornecedor e convites autorizados.', '[]'::jsonb),
  ('plat-coupa', 'coupa', 'Coupa Supplier Portal', 'supplier.coupa.com', 'P1', 'disponivel_manualmente', false,
   'Convite do comprador / relacionamento.', '["Braskem (confirmar vigência)"]'::jsonb),
  ('plat-websupply', 'websupply', 'Websupply', 'websupply.com.br', 'P2', 'a_validar', false,
   'Confirmar canal atual vigente com o comprador.', '["Neoenergia (confirmar vigência)"]'::jsonb),
  ('plat-nimbi', 'nimbi', 'Nimbi', 'nimbi.com.br', 'P2', 'disponivel_manualmente', false,
   'Cadastro manual de fornecedor.', '[]'::jsonb),
  ('plat-bionexo', 'bionexo', 'Bionexo', 'bionexo.com', 'P3', 'a_validar', false,
   'Avaliar aderência a serviços de saúde/infraestrutura.', '[]'::jsonb),
  ('plat-oracle', 'oracle-supplier-portal', 'Oracle Supplier Portal', 'oracle.com', 'P3', 'disponivel_manualmente', false,
   'Instância específica por comprador; acesso humano obrigatório.', '[]'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- 5. PERMISSÕES E RLS
GRANT SELECT, INSERT, UPDATE, DELETE ON public.private_platforms TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.private_target_accounts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.private_invitations TO anon, authenticated;

ALTER TABLE public.private_platforms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_target_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.private_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_private_platforms_all" ON public.private_platforms;
CREATE POLICY "vellia_private_platforms_all" ON public.private_platforms FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_private_targets_all" ON public.private_target_accounts;
CREATE POLICY "vellia_private_targets_all" ON public.private_target_accounts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_private_invites_all" ON public.private_invitations;
CREATE POLICY "vellia_private_invites_all" ON public.private_invitations FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ############################################################################
-- PARTE 6/15 — 006_v2_commercial_pipeline.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 006: FUNIL COMERCIAL, INDICADORES E ALERTAS (FASE 6)
-- Referência: Especificação V2 Seções 7 e 11
-- Regras:
--   - 100% aditiva e idempotente (não altera nem apaga tabelas ou registros legados).
--   - Separa margem estimada (proposta vs custo estimado) de margem realizada (ganha vs custo realizado).
--   - Registra histórico imutável de transição de etapa com data, ator e motivo.
--   - Deduplica alertas por chave única (regra + entidade + usuário + bucket).
-- Rollback correspondente: migrations/rollback/006_v2_commercial_pipeline_down.sql
-- ============================================================================

-- 1. FUNIL COMERCIAL & PROPOSTAS
CREATE TABLE IF NOT EXISTS public.commercial_pipeline (
  id TEXT PRIMARY KEY,
  entity_kind TEXT NOT NULL
    CHECK (entity_kind IN ('EDITAL', 'DISPENSA', 'CONVITE', 'COTACAO', 'FUTURA')),
  entity_id TEXT NOT NULL,
  canonical_key TEXT,
  company_id TEXT NOT NULL
    CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions')),
  title TEXT NOT NULL,
  buyer_name TEXT,
  source_id TEXT,
  uf VARCHAR(2),
  owner_id TEXT,
  owner_name TEXT,
  stage TEXT NOT NULL DEFAULT 'captada'
    CHECK (stage IN (
      'captada',
      'em_analise',
      'qualificada',
      'decisao_concorrer',
      'proposta_em_preparacao',
      'enviada',
      'aguardando_resultado',
      'ganha',
      'perdida',
      'desistida'
    )),
  estimated_cost NUMERIC(18,2) CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  proposed_value NUMERIC(18,2) CHECK (proposed_value IS NULL OR proposed_value >= 0),
  won_value NUMERIC(18,2) CHECK (won_value IS NULL OR won_value >= 0),
  realized_cost NUMERIC(18,2) CHECK (realized_cost IS NULL OR realized_cost >= 0),
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  next_action TEXT,
  loss_or_withdraw_reason TEXT,
  stage_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_kind, entity_id, company_id)
);

CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_company_stage
  ON public.commercial_pipeline (company_id, stage);
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_canonical_key
  ON public.commercial_pipeline (canonical_key) WHERE canonical_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_source_id
  ON public.commercial_pipeline (source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_stage_updated
  ON public.commercial_pipeline (stage_updated_at DESC);

DROP TRIGGER IF EXISTS trg_commercial_pipeline_updated_at ON public.commercial_pipeline;
CREATE TRIGGER trg_commercial_pipeline_updated_at
  BEFORE UPDATE ON public.commercial_pipeline
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. HISTÓRICO IMUTÁVEL DE TRANSIÇÕES DO FUNIL (DATA, ATOR E MOTIVO)
CREATE TABLE IF NOT EXISTS public.commercial_pipeline_history (
  id TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL REFERENCES public.commercial_pipeline(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL
    CHECK (to_stage IN (
      'captada',
      'em_analise',
      'qualificada',
      'decisao_concorrer',
      'proposta_em_preparacao',
      'enviada',
      'aguardando_resultado',
      'ganha',
      'perdida',
      'desistida'
    )),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_history_pipe_time
  ON public.commercial_pipeline_history (pipeline_id, changed_at DESC);

-- 3. ALERTAS DEDUPLICADOS POR EVENTO, USUÁRIO E REGRA (V2 Seções 7 & 11)
CREATE TABLE IF NOT EXISTS public.v2_alerts (
  id TEXT PRIMARY KEY,
  dedup_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  company_id TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  rule_id TEXT NOT NULL
    CHECK (rule_id IN (
      'high_adherence_new',
      'deadline_7d',
      'deadline_3d',
      'deadline_1d',
      'opportunity_changed',
      'future_contract_window',
      'source_persistent_failure'
    )),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('critical', 'warning', 'info')),
  channel TEXT NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'daily_digest', 'email', 'whatsapp')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'sent', 'read', 'dismissed', 'failed')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_v2_alerts_user_status_time
  ON public.v2_alerts (user_id, delivery_status, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_v2_alerts_rule_entity
  ON public.v2_alerts (rule_id, entity_id);

-- 4. PREFERÊNCIAS DE ALERTAS E RESUMO DIÁRIO CONFIGURÁVEL
CREATE TABLE IF NOT EXISTS public.v2_alert_preferences (
  user_id TEXT PRIMARY KEY,
  company_scope TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_scope IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  daily_digest_enabled BOOLEAN NOT NULL DEFAULT true,
  daily_digest_hour TEXT NOT NULL DEFAULT '07:30',
  min_high_adherence_score INTEGER NOT NULL DEFAULT 80
    CHECK (min_high_adherence_score BETWEEN 40 AND 100),
  deadline_windows_days JSONB NOT NULL DEFAULT '[7, 3, 1]'::jsonb,
  source_failure_threshold INTEGER NOT NULL DEFAULT 3
    CHECK (source_failure_threshold BETWEEN 1 AND 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_v2_alert_preferences_updated_at ON public.v2_alert_preferences;
CREATE TRIGGER trg_v2_alert_preferences_updated_at
  BEFORE UPDATE ON public.v2_alert_preferences
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 5. PERMISSÕES E RLS (compatível com Fases 1-5; endurecido por claims na Fase 7)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.commercial_pipeline TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.commercial_pipeline_history TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.v2_alerts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.v2_alert_preferences TO anon, authenticated;

ALTER TABLE public.commercial_pipeline ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_pipeline_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.v2_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.v2_alert_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_commercial_pipeline_all" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_all" ON public.commercial_pipeline FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alerts_all" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_all" ON public.v2_alerts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

-- ############################################################################
-- PARTE 7/15 — 007_v2_security_rls_hardening.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 007: HARDENING AUTH/RLS, RBAC E RETENÇÃO LGPD (FASE 7)
-- Referência: Especificação V2 Seção 12 (Segurança, RBAC, Minimização, Retenção e Exclusão)
--
-- Boas práticas Postgres / Supabase aplicadas:
--   - Usa (SELECT auth.uid()) nas políticas RLS para caching por query (initPlan).
--   - Funções SECURITY DEFINER com search_path fixo (public, pg_temp).
--   - Índices explícitos em chaves estrangeiras e colunas usadas em filtros RLS.
--   - Compatibilidade preservada durante a transição do login legado para Supabase Auth:
--     políticas estritas são aplicadas imediatamente para sessões JWT autenticadas;
--     as políticas legadas anon permanecem até a execução do corte final documentado
--     em docs/FASE_7_OPERACAO_E_GOLIVE.md.
-- Rollback correspondente: migrations/rollback/007_v2_security_rls_hardening_down.sql
-- ============================================================================

-- 1. PERFIS RBAC VINCULADOS AO SUPABASE AUTH (4 perfis oficiais V2 + compatibilidade DIRETORIA)
CREATE TABLE IF NOT EXISTS public.user_profiles_rbac (
  id TEXT PRIMARY KEY,
  auth_user_id UUID UNIQUE,
  legacy_user_id TEXT UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'VISUALIZADOR'
    CHECK (role IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA', 'VISUALIZADOR')),
  company_scope TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_scope IN ('ALL', 'excelencia-ambiental', 'veeluen-solutions')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_rbac_auth_uid
  ON public.user_profiles_rbac (auth_user_id) WHERE auth_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_profiles_rbac_scope
  ON public.user_profiles_rbac (company_scope, role) WHERE active = true;

DROP TRIGGER IF EXISTS trg_user_profiles_rbac_updated_at ON public.user_profiles_rbac;
CREATE TRIGGER trg_user_profiles_rbac_updated_at
  BEFORE UPDATE ON public.user_profiles_rbac
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. FUNÇÕES AUXILIARES DE AUTORIZAÇÃO PARA RLS (SECURITY DEFINER + search_path vazio/seguro)
CREATE OR REPLACE FUNCTION public.vellia_current_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT role FROM public.user_profiles_rbac WHERE auth_user_id = (SELECT auth.uid()) AND active = true LIMIT 1),
    'VISUALIZADOR'
  );
$$;

CREATE OR REPLACE FUNCTION public.vellia_current_company_scope()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(
    (SELECT company_scope FROM public.user_profiles_rbac WHERE auth_user_id = (SELECT auth.uid()) AND active = true LIMIT 1),
    'NONE'
  );
$$;

-- Padrão fail-closed: sem sessão JWT autenticada (auth.uid() IS NULL) retorna FALSE.
CREATE OR REPLACE FUNCTION public.vellia_can_access_company(p_company_id TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    CASE
      WHEN (SELECT auth.uid()) IS NULL THEN false
      WHEN public.vellia_current_role() = 'ADMIN' THEN true
      WHEN public.vellia_current_company_scope() = 'ALL' THEN true
      WHEN p_company_id IS NULL OR p_company_id = 'ALL' THEN true
      ELSE public.vellia_current_company_scope() = p_company_id
    END;
$$;

REVOKE EXECUTE ON FUNCTION public.vellia_current_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_current_company_scope() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vellia_current_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_current_company_scope() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.vellia_can_access_company(TEXT) TO authenticated, service_role;

-- 3. POLÍTICAS RLS ESTRITAS PARA SESSÕES AUTENTICADAS (JWT) NAS TABELAS MULTI-EMPRESA V2
--    Importante (Postgres RLS): políticas PERMISSIVE são combinadas com OR.
--    Portanto, as políticas legadas *_all (TO anon, authenticated) são substituídas por:
--      a) *_anon_transition (exclusivamente TO anon, a ser removida no cutover final do Supabase Auth)
--      b) *_tenant_auth (exclusivamente TO authenticated, impondo isolamento por empresa e papel RBAC)
ALTER TABLE public.user_profiles_rbac ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_user_profiles_self_or_admin" ON public.user_profiles_rbac;
CREATE POLICY "vellia_user_profiles_self_or_admin"
  ON public.user_profiles_rbac
  FOR SELECT
  TO authenticated
  USING (
    auth_user_id = (SELECT auth.uid())
    OR (SELECT public.vellia_current_role()) = 'ADMIN'
  );

DROP POLICY IF EXISTS "vellia_user_profiles_admin_write" ON public.user_profiles_rbac;
CREATE POLICY "vellia_user_profiles_admin_write"
  ON public.user_profiles_rbac
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_current_role()) = 'ADMIN')
  WITH CHECK ((SELECT public.vellia_current_role()) = 'ADMIN');

-- Isolamento por empresa para commercial_pipeline sob sessão autenticada
DROP POLICY IF EXISTS "vellia_commercial_pipeline_all" ON public.commercial_pipeline;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_anon_transition" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_anon_transition"
  ON public.commercial_pipeline
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_tenant_auth" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_tenant_auth"
  ON public.commercial_pipeline
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para commercial_pipeline_history sob sessão autenticada
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history;
DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_anon_transition" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_anon_transition"
  ON public.commercial_pipeline_history
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_tenant_auth" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_tenant_auth"
  ON public.commercial_pipeline_history
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.commercial_pipeline cp
      WHERE cp.id = pipeline_id
        AND (SELECT public.vellia_can_access_company(cp.company_id))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.commercial_pipeline cp
      WHERE cp.id = pipeline_id
        AND (SELECT public.vellia_can_access_company(cp.company_id))
    )
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para private_invitations sob sessão autenticada
DROP POLICY IF EXISTS "vellia_private_invites_all" ON public.private_invitations;
DROP POLICY IF EXISTS "vellia_private_invites_anon_transition" ON public.private_invitations;
CREATE POLICY "vellia_private_invites_anon_transition"
  ON public.private_invitations
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_private_invitations_tenant_auth" ON public.private_invitations;
CREATE POLICY "vellia_private_invitations_tenant_auth"
  ON public.private_invitations
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK (
    (SELECT public.vellia_can_access_company(company_id))
    AND (SELECT public.vellia_current_role()) IN ('ADMIN', 'GESTOR_EMPRESA', 'DIRETORIA', 'ANALISTA')
  );

-- Isolamento por empresa para v2_alerts sob sessão autenticada
DROP POLICY IF EXISTS "vellia_v2_alerts_all" ON public.v2_alerts;
DROP POLICY IF EXISTS "vellia_v2_alerts_anon_transition" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_anon_transition"
  ON public.v2_alerts
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alerts_tenant_auth" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_tenant_auth"
  ON public.v2_alerts
  FOR ALL
  TO authenticated
  USING ((SELECT public.vellia_can_access_company(company_id)))
  WITH CHECK ((SELECT public.vellia_can_access_company(company_id)));

-- Isolamento por empresa/usuário para v2_alert_preferences sob sessão autenticada
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences;
DROP POLICY IF EXISTS "vellia_v2_alert_preferences_anon_transition" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_anon_transition"
  ON public.v2_alert_preferences
  FOR ALL
  TO anon
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_tenant_auth" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_tenant_auth"
  ON public.v2_alert_preferences
  FOR ALL
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())::text
    OR (SELECT public.vellia_current_role()) = 'ADMIN'
  )
  WITH CHECK (
    (
      user_id = (SELECT auth.uid())::text
      OR (SELECT public.vellia_current_role()) = 'ADMIN'
    )
    AND (SELECT public.vellia_can_access_company(company_scope))
  );

-- 4. POLÍTICAS DE RETENÇÃO E EXCLUSÃO LGPD (V2 Seção 12)
CREATE TABLE IF NOT EXISTS public.data_retention_policies (
  table_name TEXT PRIMARY KEY,
  retention_days INTEGER NOT NULL CHECK (retention_days >= 30),
  legal_basis TEXT NOT NULL,
  deletion_strategy TEXT NOT NULL CHECK (deletion_strategy IN ('archive_and_prune', 'anonymize_pii', 'retain_audit')),
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.data_retention_policies (table_name, retention_days, legal_basis, deletion_strategy, notes) VALUES
  ('audit_logs', 1825, 'Obrigação legal / compliance e auditoria', 'retain_audit', 'Retenção de 5 anos; nunca armazenar segredos ou senhas.'),
  ('source_runs', 365, 'Operação técnica e observabilidade', 'archive_and_prune', 'Expurgo anual de telemetria detalhada preservando métricas agregadas.'),
  ('v2_alerts', 180, 'Minimização de dados operacionais', 'archive_and_prune', 'Remover alertas lidos/dispensados após 180 dias.'),
  ('private_invitations', 730, 'Execução comercial e histórico de propostas', 'anonymize_pii', 'Anonimizar remetente pessoal após 2 anos preservando histórico comercial.'),
  ('commercial_pipeline_history', 1825, 'Auditoria comercial e governança', 'retain_audit', 'Retenção de 5 anos para rastreabilidade de propostas e margens.')
ON CONFLICT (table_name) DO NOTHING;

-- Função segura de expurgo de alertas antigos (restrita a ADMIN ou service_role; nunca invocável por anon)
CREATE OR REPLACE FUNCTION public.vellia_prune_old_alerts(p_days INTEGER DEFAULT 180)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted INTEGER := 0;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_jwt_role <> 'service_role'
     AND current_user <> 'postgres'
     AND public.vellia_current_role() <> 'ADMIN' THEN
    RAISE EXCEPTION 'Acesso negado: apenas ADMIN ou service_role pode executar expurgo de alertas.';
  END IF;

  IF p_days < 30 THEN
    RAISE EXCEPTION 'Janela mínima de retenção para alertas é 30 dias.';
  END IF;

  DELETE FROM public.v2_alerts
  WHERE delivery_status IN ('read', 'dismissed')
    AND sent_at < NOW() - make_interval(days => p_days);

  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.vellia_prune_old_alerts(INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vellia_prune_old_alerts(INTEGER) TO authenticated, service_role;

GRANT SELECT ON public.data_retention_policies TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_profiles_rbac TO authenticated;

ALTER TABLE public.data_retention_policies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "vellia_retention_read_all" ON public.data_retention_policies;
CREATE POLICY "vellia_retention_read_all" ON public.data_retention_policies FOR SELECT TO anon, authenticated USING (true);

-- ############################################################################
-- PARTE 8/15 — 008_v2_wave1_source_evidence.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 008: EVIDÊNCIAS DE AUDITORIA DA 1ª ONDA
-- Registra os resultados reais da auditoria read-only executada em 30/11/2026
-- (HTTP status, redirecionamentos, robots.txt, WAF/CAPTCHA e cobertura via PNCP).
-- Regra de honestidade técnica:
--   - Apenas PNCP e Compras.gov.br permanecem com status = 'ativa' (is_active = true).
--   - As 8 plataformas públicas/estatais auditadas passam para 'disponivel_manualmente'
--     (is_active = false) porque possuem bloqueio robots.txt, HTTP 403/WAF, login/CAPTCHA
--     ou API condicionada a credencial fornecedor — sem scraping proibido.
-- Rollback correspondente: migrations/rollback/008_v2_wave1_source_evidence_down.sql
-- ============================================================================

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (UF=PE)',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: portal web HTTP 200 com challenge/CAPTCHA e sem API REST pública para fornecedores. Proibido scraping/bypass.'
WHERE id = 'source-pe-integrado';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura automatizada legal via PNCP oficial (linkSistemaOrigem) + consulta manual no portal',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: HTTP 200; integração ativa com PNCP comprovada ao vivo em linkSistemaOrigem (www.portaldecompraspublicas.com.br).'
WHERE id = 'source-portal-compras-publicas';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual + cobertura Lei 14.133 via PNCP oficial (robots.txt proíbe coleta direta)',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: HTTP 200, porém robots.txt declara Disallow: / para *. Coleta direta proibida.'
WHERE id = 'source-bll-compras';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual (exige login humano) + cobertura Lei 14.133 via PNCP oficial',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: redireciona para /Home/Login com challenge/CAPTCHA. Proibido login automatizado ou bypass.'
WHERE id = 'source-bnc-compras';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual + cobertura Lei 14.133 via PNCP oficial (HTTP 403 em coleta direta)',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: retorna HTTP 403 Forbidden na raiz e em robots.txt. Proibido contorno de WAF.'
WHERE id = 'source-licitanet';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual + cobertura Lei 14.133 via PNCP oficial (WAF/HTTP 403 em coleta direta)',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: retorna HTTP 403 com challenge/WAF. Proibido contorno.'
WHERE id = 'source-licitar-digital';

UPDATE public.sources SET
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Consulta manual no portal + cruzamento via PNCP oficial (sem API pública aberta documentada)',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: SPA sem API REST pública aberta documentada. Usar consulta humana e cruzamento PNCP.'
WHERE id = 'source-licitacoes-e-bb';

UPDATE public.sources SET
  base_url = 'https://www.petronect.com.br/irj/portal/anonymous',
  docs_url = 'https://www.minhapetronect.com.br',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Área Pública manual; integração automática somente mediante credencial oficial da API Store Petronect',
  terms_checked_at = '2026-11-30T18:43:10Z'::timestamptz,
  terms_notes = 'Auditado em 30/11/2026: redireciona para /irj/portal/anonymous (HTTP 200). API Store oficial em minhapetronect.com.br exige conta ativa.'
WHERE id = 'source-petronect';

-- Atualiza URL oficial redirecionada de BRK Ambiental (fornecedoresbrk.com.br -> Sertras)
UPDATE public.buyers SET
  official_url = 'https://compradores.sertras.com/brk-ambiental/fornecedores-locais/',
  notes = '1ª onda V2 auditada em 30/11/2026: fornecedoresbrk.com.br redireciona (HTTP 200) para portal Sertras (fornecedores locais).'
WHERE id = 'buyer-brk';

-- ############################################################################
-- PARTE 9/15 — 009_v2_phase1_catalog_expansion.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 009: EXPANSÃO DO CATÁLOGO FASE 1
--   - Adiciona homologação independente por empresa (Excelência Ambiental x Veeluen)
--     e campos de gestão comercial em public.buyers (unidades, canal fornecedor,
--     responsável comercial, próxima ação e histórico de contatos).
--   - Cadastra 18 novas fontes/plataformas (Onda 2, Estaduais NE e B2B)
--     ESTRITAMENTE como 'a_validar' (is_active = false).
--   - Cadastra os 50 compradores estratégicos adicionais (Seções 3 e 4).
-- Estratégia: 100% aditiva e idempotente (preserva dados legados e edições existentes).
-- Rollback correspondente: migrations/rollback/009_v2_phase1_catalog_expansion_down.sql
-- ============================================================================

-- 1. EXPANSÃO ADITIVA EM public.buyers (METADATA-ONLY, ZERO LOCK DE REESCRITA)
ALTER TABLE public.buyers
  ADD COLUMN IF NOT EXISTS units JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS supplier_portal_url TEXT,
  ADD COLUMN IF NOT EXISTS supplier_status_by_company JSONB NOT NULL DEFAULT '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb,
  ADD COLUMN IF NOT EXISTS service_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS commercial_owner TEXT,
  ADD COLUMN IF NOT EXISTS next_action TEXT,
  ADD COLUMN IF NOT EXISTS contact_history JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS idx_buyers_segment_priority
  ON public.buyers (segment, priority);

CREATE INDEX IF NOT EXISTS idx_buyers_commercial_owner
  ON public.buyers (commercial_owner)
  WHERE commercial_owner IS NOT NULL AND commercial_owner <> '';

-- Backfill idempotente de supplier_status_by_company e supplier_portal_url nos compradores existentes
UPDATE public.buyers
SET
  supplier_status_by_company = jsonb_build_object(
    'excelencia-ambiental', COALESCE(supplier_status, 'alvo_identificado'),
    'veeluen-solutions', COALESCE(supplier_status, 'alvo_identificado')
  ),
  supplier_portal_url = COALESCE(supplier_portal_url, official_url)
WHERE supplier_status_by_company = '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb
  AND COALESCE(supplier_status, 'alvo_identificado') <> 'alvo_identificado';

-- 2. SEED IDEMPOTENTE DAS 18 NOVAS FONTES / PLATAFORMAS (TODAS A_VALIDAR)
INSERT INTO public.sources (
  id, slug, name, short_name, source_type, category, base_url, docs_url,
  method, status, priority, uf, esfera, terms_notes, is_active
) VALUES
  ('source-nimbi', 'nimbi', 'Nimbi — Plataforma de Compras B2B', 'Nimbi', 'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.nimbi.com.br', NULL, 'Cadastro de fornecedor e convites autorizados (fluxo manual — sem automação restrita)', 'a_validar', 'P2', 'BR', 'PRIV', 'Especificação V2 Seção 5 — plataforma privada B2B; validar adesão de compradores-alvo.', false),
  ('source-bionexo', 'bionexo', 'Bionexo', 'Bionexo', 'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.bionexo.com', NULL, 'Avaliar aderência a serviços de saúde/infraestrutura (fluxo manual)', 'a_validar', 'P3', 'BR', 'PRIV', 'Especificação V2 Seção 5 — avaliar aderência para efluentes, ar e utilidades hospitalares/infraestrutura.', false),
  ('source-oracle-supplier', 'oracle-supplier-portal', 'Oracle Supplier Portal', 'Oracle Supplier', 'private_platform', 'PLATAFORMA_PRIVADA', 'https://www.oracle.com', NULL, 'Instância dedicada por comprador; acesso humano obrigatório', 'a_validar', 'P3', 'BR', 'PRIV', 'Especificação V2 Seção 5 — cada comprador opera instância própria; proibido login automatizado.', false),
  ('source-bbmnet', 'bbmnet', 'BBMNET Licitações', 'BBMNET', 'public_portal', 'PLATAFORMA_DISPUTA', 'https://bbmnetlicitacoes.com.br', NULL, 'Candidato 2ª onda — validar documentação, termos e cobertura PNCP antes de qualquer automação', 'a_validar', 'P2', 'BR', 'M', 'Especificação V2 Seção 2 (2ª onda) — cadastrado como a_validar até auditoria técnica oficial.', false),
  ('source-compras-br', 'compras-br', 'Compras BR', 'Compras BR', 'public_portal', 'PLATAFORMA_DISPUTA', 'https://comprasbr.com.br', NULL, 'Candidato 2ª onda — validar termos, robots.txt e cobertura via PNCP', 'a_validar', 'P2', 'BR', 'M', 'Especificação V2 Seção 2 (2ª onda) — cadastrado como a_validar até auditoria técnica oficial.', false),
  ('source-licita-mais-brasil', 'licita-mais-brasil', 'Licita Mais Brasil', 'Licita Mais Brasil', 'public_portal', 'PLATAFORMA_DISPUTA', NULL, NULL, 'Candidato 2ª onda — localizar site oficial e verificar publicação no PNCP', 'a_validar', 'P2', 'BR', 'M', 'Especificação V2 Seção 2 (2ª onda) — URL oficial ainda não validada; não inventar endpoint.', false),
  ('source-licitacoes-caixa', 'licitacoes-caixa', 'Licitações Caixa (Caixa Econômica Federal)', 'Licitações Caixa', 'public_portal', 'PLATAFORMA_ESTATAL', 'https://licitacoes.caixa.gov.br', NULL, 'Candidato 2ª onda — validar consulta pública permitida e aderência aos serviços', 'a_validar', 'P2', 'BR', 'F', 'Especificação V2 Seção 2 (2ª onda) — cadastrado como a_validar até auditoria oficial.', false),
  ('source-sistema-s', 'sistema-s', 'Sistema S (SESI / SENAI / SESC / SENAC)', 'Sistema S', 'public_portal', 'PORTAL_INSTITUCIONAL', NULL, NULL, 'Candidato 2ª onda — mapear portais regionais (prioridade Nordeste) e consulta institucional', 'a_validar', 'P2', 'BR', 'ALL', 'Especificação V2 Seção 2 (2ª onda) — regulamentos próprios fora da Lei 14.133; mapear canais regionais.', false),
  ('source-m2a-compras', 'm2a-compras', 'M2A Compras', 'M2A Compras', 'public_portal', 'PLATAFORMA_DISPUTA', NULL, NULL, 'Candidato expansão (P3) — localizar site oficial e confirmar cobertura no PNCP', 'a_validar', 'P3', 'BR', 'M', 'Especificação V2 Seção 2 (P3) — URL oficial a confirmar na validação da 2ª onda.', false),
  ('source-pregao-banrisul', 'pregao-banrisul', 'Pregão Banrisul (Compras RS)', 'Pregão Banrisul', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato expansão (P3) — identificado em linkSistemaOrigem do PNCP; confirmar canal oficial', 'a_validar', 'P3', 'RS', 'E', 'Especificação V2 Seção 2 (P3) — 9 ocorrências observadas no linkSistemaOrigem do PNCP na auditoria Onda 1.', false),
  ('source-portal-estadual-al', 'portal-estadual-al', 'Portal Estadual de Compras — Alagoas (AL)', 'Compras AL', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar se publica integralmente via PNCP', 'a_validar', 'P2', 'AL', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=AL).', false),
  ('source-portal-estadual-pb', 'portal-estadual-pb', 'Portal Estadual de Compras — Paraíba (PB)', 'Compras PB', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'PB', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=PB).', false),
  ('source-portal-estadual-rn', 'portal-estadual-rn', 'Portal Estadual de Compras — Rio Grande do Norte (RN)', 'Compras RN', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'RN', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=RN).', false),
  ('source-portal-estadual-ce', 'portal-estadual-ce', 'Portal Estadual de Compras — Ceará (CE)', 'Compras CE', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'CE', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=CE).', false),
  ('source-portal-estadual-ba', 'portal-estadual-ba', 'Portal Estadual de Compras — Bahia (BA)', 'Compras BA', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial (Comprasnet.BA) e verificar cobertura PNCP', 'a_validar', 'P2', 'BA', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=BA).', false),
  ('source-portal-estadual-se', 'portal-estadual-se', 'Portal Estadual de Compras — Sergipe (SE)', 'Compras SE', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'SE', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=SE).', false),
  ('source-portal-estadual-pi', 'portal-estadual-pi', 'Portal Estadual de Compras — Piauí (PI)', 'Compras PI', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'PI', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=PI).', false),
  ('source-portal-estadual-ma', 'portal-estadual-ma', 'Portal Estadual de Compras — Maranhão (MA)', 'Compras MA', 'public_portal', 'PORTAL_ESTADUAL', NULL, NULL, 'Candidato 2ª onda — localizar página oficial e verificar publicação via PNCP', 'a_validar', 'P2', 'MA', 'E', 'Especificação V2 Seção 2 (Nordeste) — cadastrado como a_validar; validar integração PNCP (UF=MA).', false)
ON CONFLICT (id) DO NOTHING;

-- 3. SEED IDEMPOTENTE DOS 50 COMPRADORES ESTRATÉGICOS ADICIONAIS (SEÇÕES 3 E 4)
INSERT INTO public.buyers (
  id, slug, legal_name, trade_name, group_name, segment, city, uf, esfera,
  priority, official_url, supplier_portal_url, supplier_status,
  supplier_status_by_company, company_affinity, notes
) VALUES
  ('buyer-agespisa', 'agespisa', 'Águas e Esgotos do Piauí S.A.', 'AGESPISA', 'Estado do Piauí', 'SANEAMENTO_PUBLICO', 'Teresina', 'PI', 'E', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — validar entidade contratante vigente e concessões regionais no Piauí.'),
  ('buyer-caema', 'caema', 'Companhia de Saneamento Ambiental do Maranhão', 'CAEMA', 'Estado do Maranhão', 'SANEAMENTO_PUBLICO', 'São Luís', 'MA', 'E', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — validar canais oficiais de licitação e contratos de ETE/ETA.'),
  ('buyer-sanesul', 'sanesul', 'Empresa de Saneamento de Mato Grosso do Sul S.A.', 'SANESUL', 'Estado de Mato Grosso do Sul', 'SANEAMENTO_PUBLICO', 'Campo Grande', 'MS', 'E', 'P3', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions"]'::jsonb, 'Seção 3 — identificar plataforma efetiva e área de atendimento.'),
  ('buyer-cosanpa', 'cosanpa', 'Companhia de Saneamento do Pará', 'COSANPA', 'Estado do Pará', 'SANEAMENTO_PUBLICO', 'Belém', 'PA', 'E', 'P3', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions"]'::jsonb, 'Seção 3 — validar canal de licitações e contratos de maior porte.'),
  ('buyer-gs-inima', 'gs-inima', 'GS Inima Brasil Ltda.', 'GS Inima', 'Grupo GS Inima', 'SANEAMENTO_PRIVADO', 'São Paulo / Nacional', 'SP', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — alvo privado (não é oportunidade confirmada); mapear compras por unidade/concessão.'),
  ('buyer-aguas-do-brasil', 'aguas-do-brasil', 'SAAB — Grupo Águas do Brasil', 'Águas do Brasil', 'Grupo Águas do Brasil', 'SANEAMENTO_PRIVADO', 'Niterói / Nacional', 'RJ', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — alvo privado; mapear concessões e canal oficial de cadastro.'),
  ('buyer-aguas-de-manaus', 'aguas-de-manaus', 'Águas de Manaus S.A.', 'Águas de Manaus', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'Manaus', 'AM', 'PRIV', 'P3', 'https://fornecedores.aegea.com.br/', 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions"]'::jsonb, 'Seção 3 — unidade do Grupo Aegea; confirmar canal centralizado de homologação.'),
  ('buyer-aguas-do-rio', 'aguas-do-rio', 'Águas do Rio 1 e 4 SPE S.A.', 'Águas do Rio', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'Rio de Janeiro', 'RJ', 'PRIV', 'P2', 'https://fornecedores.aegea.com.br/', 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — unidade do Grupo Aegea; mapear compras de operação ETE/redes.'),
  ('buyer-aguas-de-teresina', 'aguas-de-teresina', 'Águas de Teresina Saneamento SPE S.A.', 'Águas de Teresina', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'Teresina', 'PI', 'PRIV', 'P2', 'https://fornecedores.aegea.com.br/', 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — unidade Nordeste do Grupo Aegea.'),
  ('buyer-ambiental-ceara', 'ambiental-ceara', 'Ambiental Ceará SPE S.A.', 'Ambiental Ceará', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'Fortaleza / RMF', 'CE', 'PRIV', 'P1', 'https://fornecedores.aegea.com.br/', 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — PPP de esgotamento sanitário P1 Nordeste (Grupo Aegea).'),
  ('buyer-aguas-do-sertao', 'aguas-do-sertao', 'Águas do Sertão S.A.', 'Águas do Sertão', 'Conasa Infraestrutura', 'SANEAMENTO_PRIVADO', 'Maceió / Agreste e Sertão', 'AL', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — concessionária P1 Nordeste (Alagoas); validar canal de homologação.'),
  ('buyer-verde-alagoas', 'verde-alagoas', 'Verde Alagoas Saneamento S.A.', 'Verde Alagoas', 'Grupo Cymi / Saneamento', 'SANEAMENTO_PRIVADO', 'Litoral e Zona da Mata', 'AL', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, 'Seção 3 — concessionária P1 Nordeste (Alagoas); validar canal oficial de cadastro.'),
  ('buyer-axia-energia', 'axia-energia', 'AXIA Energia', 'AXIA Energia', 'AXIA Energia', 'ENERGIA_GAS', 'Nacional', 'BR', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — alvo de prospecção (emissões, ruído, NR-13, NR-20, efluentes).'),
  ('buyer-tag', 'tag-gas', 'Transportadora Associada de Gás S.A.', 'TAG', 'ENGIE / CDPQ', 'ENERGIA_GAS', 'Nordeste / Sudeste', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — malha de gasodutos no Nordeste; validar plataforma de fornecedores.'),
  ('buyer-nts', 'nts-gas', 'Nova Transportadora do Sudeste S.A.', 'NTS', 'NTS', 'ENERGIA_GAS', 'Rio de Janeiro / Sudeste', 'RJ', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — transporte de gás natural; validar canal de compras.'),
  ('buyer-tbg', 'tbg-gas', 'Transportadora Brasileira Gasoduto Bolívia-Brasil S.A.', 'TBG', 'TBG / Grupo Petrobras', 'ENERGIA_GAS', 'Rio de Janeiro / Sul-Sudeste', 'RJ', 'E', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — confirmar uso de Petronect ou canal próprio.'),
  ('buyer-engie', 'engie-brasil', 'ENGIE Brasil Energia S.A.', 'ENGIE', 'Grupo ENGIE', 'ENERGIA_GAS', 'Nordeste / Nacional', 'BR', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — geração e transmissão; mapear portal oficial de fornecedores.'),
  ('buyer-termopernambuco', 'termopernambuco', 'Termopernambuco S.A.', 'Termopernambuco', 'Grupo Neoenergia / Iberdrola', 'ENERGIA_GAS', 'Ipojuca (Suape)', 'PE', 'PRIV', 'P1', 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — usina termelétrica em Suape/PE (emissões, isocinética, ruído, efluentes).'),
  ('buyer-copergas', 'copergas', 'Companhia Pernambucana de Gás', 'Copergás', 'Estado de Pernambuco / Mitsui / Commit', 'ENERGIA_GAS', 'Recife', 'PE', 'E', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — distribuidora estadual de gás em PE; validar canal de licitações.'),
  ('buyer-equatorial', 'equatorial-energia', 'Equatorial Energia S.A.', 'Equatorial', 'Grupo Equatorial', 'ENERGIA_GAS', 'Nordeste / Norte / Sul', 'AL', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — distribuidoras em AL, PI, MA, PA, RS e GO; validar portal de fornecedores.'),
  ('buyer-energisa', 'energisa', 'Energisa S.A.', 'Energisa', 'Grupo Energisa', 'ENERGIA_GAS', 'João Pessoa / Aracaju / Nacional', 'PB', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — concessionárias de energia (PB, SE, MG e demais UFs); validar canal.'),
  ('buyer-vale', 'vale', 'Vale S.A.', 'Vale', 'Vale', 'INDUSTRIA', 'Nacional (MA / MG / ES / PA)', 'BR', 'PRIV', 'P1', 'https://vale.com/pt/cadastro-de-fornecedores', 'https://vale.com/pt/cadastro-de-fornecedores', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — alvo de prospecção (amostragem, qualidade do ar, dispersão, efluentes).'),
  ('buyer-gerdau', 'gerdau', 'Gerdau S.A.', 'Gerdau', 'Grupo Gerdau', 'INDUSTRIA', 'Recife / Cabo / Nacional', 'PE', 'PRIV', 'P1', 'https://www2.gerdau.com.br/fornecedores/', 'https://www2.gerdau.com.br/fornecedores/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4/5 — referência inicial SAP Ariba; confirmar vigência e aderência ao escopo.'),
  ('buyer-braskem', 'braskem', 'Braskem S.A.', 'Braskem', 'Braskem', 'INDUSTRIA', 'Maceió / Camaçari / Nacional', 'AL', 'PRIV', 'P1', 'https://www.braskem.com.br/formulario-de-fornecedores', 'https://www.braskem.com.br/formulario-de-fornecedores', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4/5 — referência inicial Coupa; confirmar vigência e unidades industriais.'),
  ('buyer-stellantis', 'stellantis', 'Stellantis Automóveis Brasil Ltda.', 'Stellantis', 'Grupo Stellantis', 'INDUSTRIA', 'Goiana', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — Polo Automotivo Goiana (PE); validar canal de compras e fornecedores.'),
  ('buyer-votorantim-cimentos', 'votorantim-cimentos', 'Votorantim Cimentos S.A.', 'Votorantim Cimentos', 'Votorantim', 'INDUSTRIA', 'Nordeste / Nacional', 'PE', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — fornos cimenteiros (amostragem isocinética, emissões, qualidade do ar).'),
  ('buyer-cimento-nacional', 'cimento-nacional', 'Cimento Nacional (Brennand Cimentos)', 'Cimento Nacional', 'Grupo Ricardo Brennand', 'INDUSTRIA', 'Pitimbu / Nacional', 'PB', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — indústria cimenteira no Nordeste; validar canal de fornecedores.'),
  ('buyer-dexco', 'dexco', 'Dexco S.A.', 'Dexco', 'Itaúsa / Dexco', 'INDUSTRIA', 'Cabo de Santo Agostinho / Nacional', 'PE', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — unidade industrial em PE; emissões, ruído e tratamento de efluentes.'),
  ('buyer-pepsico', 'pepsico', 'PepsiCo do Brasil Ltda.', 'PepsiCo', 'PepsiCo', 'INDUSTRIA', 'Cabo de Santo Agostinho / Nacional', 'PE', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — indústria de alimentos/bebidas em PE (ETE industrial, emissões, ruído).'),
  ('buyer-ambev', 'ambev', 'Ambev S.A.', 'Ambev', 'AB InBev', 'INDUSTRIA', 'Itapissuma / Camaçari / Nacional', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — cervejarias no Nordeste (ETE, caldeiras/emissões, ruído, NR-13).'),
  ('buyer-heineken', 'heineken', 'Cervejarias Kaiser Brasil S.A. (HEINEKEN)', 'Heineken', 'Grupo HEINEKEN', 'INDUSTRIA', 'Igarassu / Alagoinhas / Nacional', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — cervejarias em PE e BA; validar portal de fornecedores.'),
  ('buyer-grupo-petropolis', 'grupo-petropolis', 'Cervejaria Petrópolis S.A.', 'Grupo Petrópolis', 'Grupo Petrópolis', 'INDUSTRIA', 'Itapissuma / Alagoinhas', 'PE', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — planta em Itapissuma/PE e Alagoinhas/BA; mapear compras.'),
  ('buyer-suzano', 'suzano', 'Suzano S.A.', 'Suzano', 'Suzano', 'INDUSTRIA', 'Mucuri / Imperatriz / Nacional', 'BA', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — celulose e papel (emissões atmosféricas, dispersão, ETE industrial).'),
  ('buyer-dnit', 'dnit', 'Departamento Nacional de Infraestrutura de Transportes', 'DNIT', 'Governo Federal', 'PORTOS_INFRA', 'Brasília / Nacional', 'BR', 'F', 'P1', 'https://www.gov.br/dnit/pt-br/acesso-a-informacao/licitacoes', 'https://www.gov.br/dnit/pt-br/acesso-a-informacao/licitacoes', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — monitoramento ambiental, ruído, gestão ambiental e infraestrutura.'),
  ('buyer-tecon-suape', 'tecon-suape', 'Tecon Suape S.A.', 'Tecon Suape', 'ICTSI', 'PORTOS_INFRA', 'Ipojuca (Suape)', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — terminal portuário em Suape/PE (ruído, efluentes, gestão ambiental).'),
  ('buyer-wilson-sons', 'wilson-sons', 'Wilson Sons S.A.', 'Wilson Sons', 'Wilson Sons', 'PORTOS_INFRA', 'Salvador / Recife / Nacional', 'BA', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — terminais portuários e estaleiros; validar canal de cadastro.'),
  ('buyer-infraero', 'infraero', 'Empresa Brasileira de Infraestrutura Aeroportuária', 'Infraero', 'Governo Federal', 'PORTOS_INFRA', 'Brasília / Nacional', 'BR', 'F', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — monitoramento ambiental, ruído aeronáutico e efluentes.'),
  ('buyer-aena-brasil', 'aena-brasil', 'Aena Desenvolvimento Internacional S.A. (Aena Brasil)', 'Aena Brasil', 'Grupo Aena', 'PORTOS_INFRA', 'Recife / Nordeste / Nacional', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — concessionária dos aeroportos do Nordeste (Recife, Maceió, João Pessoa, Aracaju, Juazeiro, Campina Grande).'),
  ('buyer-porto-maceio', 'porto-de-maceio', 'Administração do Porto de Maceió (APMC)', 'Porto de Maceió', 'Autoridade Portuária', 'PORTOS_INFRA', 'Maceió', 'AL', 'F', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — monitoramento ambiental portuário, ruído e efluentes (AL).'),
  ('buyer-porto-cabedelo', 'porto-de-cabedelo', 'Companhia Docas da Paraíba — Porto de Cabedelo', 'Porto de Cabedelo', 'Estado da Paraíba', 'PORTOS_INFRA', 'Cabedelo', 'PB', 'E', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — porto estadual da Paraíba; validar publicações no PNCP.'),
  ('buyer-porto-pecem', 'porto-de-pecem', 'Complexo Industrial e Portuário do Pecém (CIPP S.A.)', 'Porto de Pecém', 'Estado do Ceará / Porto de Roterdã', 'PORTOS_INFRA', 'São Gonçalo do Amarante', 'CE', 'E', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — complexo industrial/portuário P1 no Ceará.'),
  ('buyer-portos-bahia', 'portos-da-bahia', 'Companhia das Docas do Estado da Bahia (CODEBA)', 'Portos da Bahia', 'CODEBA', 'PORTOS_INFRA', 'Salvador / Aratu / Ilhéus', 'BA', 'F', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — Portos de Salvador, Aratu-Candeias e Ilhéus (BA).'),
  ('buyer-sao-martinho', 'sao-martinho', 'São Martinho S.A.', 'São Martinho', 'Grupo São Martinho', 'SUCROENERGIA', 'Pradópolis / Quirinópolis', 'SP', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — caldeiras, emissões atmosféricas, NR-13/20 e efluentes.'),
  ('buyer-raizen', 'raizen', 'Raízen S.A.', 'Raízen', 'Cosan / Shell', 'SUCROENERGIA', 'Nacional', 'SP', 'PRIV', 'P2', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — bioenergia, caldeiras, tanques, emissões e efluentes.'),
  ('buyer-coruripe', 'usina-coruripe', 'S.A. Usina Coruripe Açúcar e Álcool', 'Usina Coruripe', 'Grupo Tércio Wanderley', 'SUCROENERGIA', 'Coruripe / Matriz', 'AL', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — P1 Nordeste (Alagoas/MG); emissões de caldeiras, NR-13 e efluentes.'),
  ('buyer-tercio-wanderley', 'tercio-wanderley', 'Grupo Tércio Wanderley (Unidades Sucroenergéticas)', 'Tércio Wanderley', 'Grupo Tércio Wanderley', 'SUCROENERGIA', 'Coruripe', 'AL', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — grupo controlador sucroenergético em Alagoas.'),
  ('buyer-caete', 'usina-caete', 'Usina Caeté S.A.', 'Usina Caeté', 'Grupo Carlos Lyra', 'SUCROENERGIA', 'São Miguel dos Campos', 'AL', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — P1 Nordeste (Alagoas); emissões, caldeiras, NR-13 e efluentes.'),
  ('buyer-trapiche', 'usina-trapiche', 'Usina Trapiche S.A.', 'Usina Trapiche', 'Grupo Brennand', 'SUCROENERGIA', 'Sirinhaém', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — P1 Pernambuco; caldeiras, emissões atmosféricas e efluentes.'),
  ('buyer-petribu', 'usina-petribu', 'Usina Petribu S.A.', 'Usina Petribu', 'Grupo Petribu', 'SUCROENERGIA', 'Lagoa de Itaenga', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — P1 Pernambuco; emissões, caldeiras, tanques e efluentes.'),
  ('buyer-usina-sao-jose', 'usina-sao-jose', 'Usina São José S.A.', 'Usina São José', 'Grupo Cavalcanti Petribú', 'SUCROENERGIA', 'Igarassu', 'PE', 'PRIV', 'P1', NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, 'Seção 4 — P1 Pernambuco (RMR Norte); emissões, NR-13/20 e efluentes.')
ON CONFLICT (id) DO NOTHING;

-- 4. VÍNCULOS CANDIDATOS buyer_sources (verified = false)
INSERT INTO public.buyer_sources (buyer_id, source_id, relation_type, verified) VALUES
  ('buyer-agespisa', 'source-pncp', 'candidate_channel', false),
  ('buyer-agespisa', 'source-portal-estadual-pi', 'candidate_channel', false),
  ('buyer-caema', 'source-pncp', 'candidate_channel', false),
  ('buyer-caema', 'source-portal-estadual-ma', 'candidate_channel', false),
  ('buyer-sanesul', 'source-pncp', 'candidate_channel', false),
  ('buyer-cosanpa', 'source-pncp', 'candidate_channel', false),
  ('buyer-tbg', 'source-petronect', 'candidate_channel', false),
  ('buyer-termopernambuco', 'source-websupply', 'candidate_channel', false),
  ('buyer-copergas', 'source-pncp', 'candidate_channel', false),
  ('buyer-copergas', 'source-licitacoes-e-bb', 'candidate_channel', false),
  ('buyer-gerdau', 'source-ariba', 'candidate_channel', false),
  ('buyer-braskem', 'source-coupa', 'candidate_channel', false),
  ('buyer-dnit', 'source-pncp', 'candidate_channel', false),
  ('buyer-dnit', 'source-comprasgov', 'candidate_channel', false),
  ('buyer-infraero', 'source-pncp', 'candidate_channel', false),
  ('buyer-infraero', 'source-licitacoes-e-bb', 'candidate_channel', false),
  ('buyer-porto-maceio', 'source-pncp', 'candidate_channel', false),
  ('buyer-porto-cabedelo', 'source-pncp', 'candidate_channel', false),
  ('buyer-porto-cabedelo', 'source-portal-estadual-pb', 'candidate_channel', false),
  ('buyer-porto-pecem', 'source-pncp', 'candidate_channel', false),
  ('buyer-porto-pecem', 'source-portal-estadual-ce', 'candidate_channel', false),
  ('buyer-portos-bahia', 'source-pncp', 'candidate_channel', false),
  ('buyer-portos-bahia', 'source-licitacoes-e-bb', 'candidate_channel', false)
ON CONFLICT (buyer_id, source_id) DO NOTHING;

-- ############################################################################
-- PARTE 10/15 — 010_v2_wave2_source_evidence.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 010: EVIDÊNCIAS OFICIAIS DA 2ª ONDA & NORDESTE (FASE 2)
-- Registra as URLs oficiais confirmadas, timestamps de auditoria e reclassificação
-- honesta das 15 fontes da Onda 2 e Portais Estaduais do Nordeste para
-- 'disponivel_manualmente' (is_active = false), preservando exclusivamente PNCP e
-- Compras.gov.br como 'ativa'.
-- Estratégia: 100% aditiva, idempotente e reversível.
-- Rollback correspondente: migrations/rollback/010_v2_wave2_source_evidence_down.sql
-- ============================================================================

UPDATE public.sources SET
  base_url = 'https://bbmnet.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (linkSistemaOrigem)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: bbmnetlicitacoes.com.br redireciona (HTTP 200, 1617ms) para https://bbmnet.com.br/ (robots.txt 200, sem OpenAPI aberto para fornecedores). Monitorar via PNCP + acesso manual.'
WHERE id = 'source-bbmnet';

UPDATE public.sources SET
  base_url = 'https://comprasbr.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (linkSistemaOrigem)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: HTTP 200 (622ms), robots.txt 200, sem API REST aberta para fornecedores. Monitorar via PNCP oficial + acesso humano.'
WHERE id = 'source-compras-br';

UPDATE public.sources SET
  base_url = 'https://licitamaisbrasil.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual no portal + cobertura Lei 14.133 via PNCP oficial',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: site oficial confirmado em https://licitamaisbrasil.com.br/ (HTTP 200, 784ms, robots.txt 200, sem OpenAPI público). Monitorar via PNCP + acesso manual.'
WHERE id = 'source-licita-mais-brasil';

UPDATE public.sources SET
  base_url = 'https://licitacoes.caixa.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Consulta humana direta no portal (Radware Bot Manager ativo — proibido bypass)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: redireciona para Radware Bot Manager (validate.perfdrive.com). Proibido contorno de anti-bot; operar exclusivamente por consulta humana e cruzamento PNCP.'
WHERE id = 'source-licitacoes-caixa';

UPDATE public.sources SET
  base_url = 'https://www.portaldaindustria.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Consulta institucional manual nos portais regionais (regulamento próprio fora da Lei 14.133)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: entidades descentralizadas com regulamento próprio (portaldaindustria.com.br timeout 14s na sonda). Manter fluxo manual institucional.'
WHERE id = 'source-sistema-s';

UPDATE public.sources SET
  base_url = 'https://compras.m2atecnologia.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Fluxo manual + cobertura de editais Lei 14.133 via PNCP oficial',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: portal oficial localizado em https://compras.m2atecnologia.com.br/ (HTTP 200, 382ms, sem API pública documentada). Monitorar via PNCP + acesso manual.'
WHERE id = 'source-m2a-compras';

UPDATE public.sources SET
  base_url = 'https://pregaobanrisul.com.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura automatizada legal via PNCP oficial (comprovado em linkSistemaOrigem) + acesso manual',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://pregaobanrisul.com.br/ (HTTP 200, 473ms, robots.txt 200) e presença comprovada ao vivo no PNCP (9/50 registros na Onda 1). Monitorar via PNCP + acesso manual.'
WHERE id = 'source-pregao-banrisul';

UPDATE public.sources SET
  base_url = 'https://transparencia.al.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura via APIs oficiais Compras.gov.br e PNCP (UF=AL) + consulta manual de transparência',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://transparencia.al.gov.br/ (HTTP 200, 454ms). O Estado adota Compras.gov.br e PNCP para certames Lei 14.133.'
WHERE id = 'source-portal-estadual-al';

UPDATE public.sources SET
  base_url = 'https://transparencia.pb.gov.br/',
  docs_url = 'https://segc.sead.pb.gov.br/efornecedor/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=PB) + consulta manual / cadastro SEAD e-Fornecedor',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://transparencia.pb.gov.br/ (HTTP 200, 460ms, robots.txt 200); cadastro estadual em segc.sead.pb.gov.br/efornecedor.'
WHERE id = 'source-portal-estadual-pb';

UPDATE public.sources SET
  base_url = 'https://www.compras.rn.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=RN) + consulta manual no Compras RN',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://www.compras.rn.gov.br/ (HTTP 200, 1038ms, robots.txt 200, sem OpenAPI público).'
WHERE id = 'source-portal-estadual-rn';

UPDATE public.sources SET
  base_url = 'https://www.ce.gov.br/portalcompras/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=CE) + consulta humana no navegador (cadeia TLS incompleta no servidor)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://www.ce.gov.br/portalcompras/ retornou UNABLE_TO_VERIFY_LEAF_SIGNATURE (cadeia TLS incompleta — proibido desabilitar validação TLS).'
WHERE id = 'source-portal-estadual-ce';

UPDATE public.sources SET
  base_url = 'https://www.comprasnet.ba.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=BA) + consulta humana (challenge/CAPTCHA detectado)',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://www.comprasnet.ba.gov.br/ (HTTP 200, 1267ms) apresenta challenge/CAPTCHA/login. Proibido bypass; monitorar via PNCP (UF=BA) + acesso humano.'
WHERE id = 'source-portal-estadual-ba';

UPDATE public.sources SET
  base_url = 'https://comprasnet.se.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=SE) + consulta manual no ComprasNet.SE',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://comprasnet.se.gov.br/ (HTTP 200, 589ms, sem API pública aberta).'
WHERE id = 'source-portal-estadual-se';

UPDATE public.sources SET
  base_url = 'https://centraldecompras.sead.pi.gov.br/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=PI) + consulta manual na Central de Compras SEAD-PI',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: https://centraldecompras.sead.pi.gov.br/ (HTTP 200, 1485ms, robots.txt 200, sem OpenAPI público).'
WHERE id = 'source-portal-estadual-pi';

UPDATE public.sources SET
  base_url = 'https://www.compras.ma.gov.br/portal/',
  status = 'disponivel_manualmente',
  is_active = false,
  method = 'Cobertura Lei 14.133 via PNCP (UF=MA) + consulta manual no Portal de Compras MA',
  terms_checked_at = '2026-12-01T14:11:00Z'::timestamptz,
  terms_notes = 'Auditado em 01/12/2026: compras.ma.gov.br redireciona (HTTP 200, 2471ms) para https://www.compras.ma.gov.br/portal/ (robots.txt 200, sem API aberta).'
WHERE id = 'source-portal-estadual-ma';

-- ############################################################################
-- PARTE 11/15 — 011_v2_phase5_private_procurement_enhancements.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 011: FASE 5 COMPRAS PRIVADAS & HOMOLOGAÇÃO POR EMPRESA
--   - Adiciona homologação independente por empresa (supplier_status_by_company),
--     cidade (city) e site oficial (official_site_url) em public.private_target_accounts.
--   - Permite status 'nao_aplicavel' na homologação de fornecedor por empresa.
--   - Seed idempotente dos 45 alvos privados estratégicos (Seções 3 e 4 da Spec V2),
--     todos em status 'alvo_identificado' e channel_confirmed = false (zero oportunidades
--     ou convites fictícios).
-- Estratégia: 100% aditiva e idempotente (preserva dados legados e registros existentes).
-- Rollback correspondente: migrations/rollback/011_v2_phase5_private_procurement_enhancements_down.sql
-- ============================================================================

-- 1. EXPANSÃO ADITIVA EM public.private_target_accounts (METADATA-ONLY, ZERO REESCRITA)
ALTER TABLE public.private_target_accounts
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS official_site_url TEXT,
  ADD COLUMN IF NOT EXISTS supplier_status_by_company JSONB NOT NULL DEFAULT '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb;

ALTER TABLE public.private_target_accounts
  DROP CONSTRAINT IF EXISTS private_target_accounts_supplier_status_check;

ALTER TABLE public.private_target_accounts
  ADD CONSTRAINT private_target_accounts_supplier_status_check
  CHECK (supplier_status IN (
    'alvo_identificado',
    'cadastro_solicitado',
    'documentos_enviados',
    'homologacao_pendente',
    'homologado',
    'intervencao_necessaria',
    'bloqueado',
    'nao_aplicavel'
  ));

CREATE INDEX IF NOT EXISTS idx_private_targets_commercial_owner
  ON public.private_target_accounts (commercial_owner)
  WHERE commercial_owner IS NOT NULL AND commercial_owner <> '';

-- Backfill idempotente de supplier_status_by_company a partir de supplier_status existente
UPDATE public.private_target_accounts
SET supplier_status_by_company = jsonb_build_object(
  'excelencia-ambiental', COALESCE(supplier_status, 'alvo_identificado'),
  'veeluen-solutions', COALESCE(supplier_status, 'alvo_identificado')
)
WHERE supplier_status_by_company = '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb
  AND COALESCE(supplier_status, 'alvo_identificado') <> 'alvo_identificado';

-- 2. SEED IDEMPOTENTE DOS 45 ALVOS PRIVADOS ESTRATÉGICOS (ALVOS DE PROSPECÇÃO — ZERO CONVITES FICTÍCIOS)
INSERT INTO public.private_target_accounts (
  id, slug, trade_name, legal_name, economic_group, segment, priority, city, uf,
  units, platform_id, channel_confirmed, official_site_url, official_supplier_url,
  supplier_status, supplier_status_by_company, company_ids, service_ids, notes
) VALUES
  ('tgt-aegea', 'aegea', 'Aegea', 'Aegea Saneamento e Participações S.A.', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'P1', 'Nacional', 'BR', '["Corporativo","Águas do Rio","Águas de Teresina","Ambiental Ceará"]'::jsonb, NULL, false, NULL, 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto","srv-meio-ambiente"]'::jsonb, 'Validar portal vigente e requisitos por concessão.'),
  ('tgt-brk', 'brk-ambiental', 'BRK Ambiental', 'BRK Ambiental Participações S.A.', 'Grupo BRK', 'SANEAMENTO_PRIVADO', 'P1', 'Recife / Nacional', 'PE', '["Região Metropolitana do Recife (PE)","Maceió (AL)"]'::jsonb, NULL, false, NULL, 'https://compradores.sertras.com/brk-ambiental/fornecedores-locais/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto","srv-meio-ambiente"]'::jsonb, '1ª onda V2 auditada em 30/11/2026: fornecedoresbrk.com.br redireciona (HTTP 200) para Sertras (fornecedores locais); confirmar escopo com comprador.'),
  ('tgt-igua', 'igua-saneamento', 'Iguá Saneamento', 'Iguá Saneamento S.A.', 'Grupo Iguá', 'SANEAMENTO_PRIVADO', 'P1', 'Nacional', 'BR', '["Operações Regionais"]'::jsonb, NULL, false, NULL, 'https://www.igua.com.br/fornecedores', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, '1ª onda V2 — homologação de fornecedor.'),
  ('tgt-aguas-sertao', 'aguas-do-sertao', 'Águas do Sertão', 'Águas do Sertão S.A.', 'Conasa / Águas do Sertão', 'SANEAMENTO_PRIVADO', 'P1', 'Maceió / Agreste e Sertão', 'AL', '["Alagoas"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Localizar canal oficial de cadastro de fornecedores.'),
  ('tgt-verde-alagoas', 'verde-alagoas', 'Verde Alagoas', 'Verde Alagoas Saneamento S.A.', 'Grupo Equatorial / Verde Alagoas', 'SANEAMENTO_PRIVADO', 'P1', 'Litoral e Zona da Mata', 'AL', '["Alagoas"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Localizar canal oficial de compras.'),
  ('tgt-gs-inima', 'gs-inima', 'GS Inima Brasil', 'GS Inima Brasil Ltda.', 'GS Inima', 'SANEAMENTO_PRIVADO', 'P2', 'São Paulo / Nacional', 'BR', '["Unidades Industriais & Concessões"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento"]'::jsonb, 'Mapear compras por unidade.'),
  ('tgt-aguas-do-brasil', 'aguas-do-brasil', 'Águas do Brasil', 'SAAB — Grupo Águas do Brasil', 'Grupo Águas do Brasil', 'SANEAMENTO_PRIVADO', 'P2', 'Niterói / Nacional', 'RJ', '["Concessões RJ","Concessões SP/MG"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Seção 3 — mapear compras por unidade e grupo.'),
  ('tgt-ambiental-ceara', 'ambiental-ceara', 'Ambiental Ceará', 'Ambiental Ceará SPE S.A.', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'P1', 'Fortaleza / RMF', 'CE', '["Região Metropolitana de Fortaleza (CE)","Cariri (CE)"]'::jsonb, NULL, false, NULL, 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto","srv-meio-ambiente"]'::jsonb, 'Seção 3 — PPP de esgotamento sanitário P1 Nordeste (Grupo Aegea).'),
  ('tgt-aguas-do-rio', 'aguas-do-rio', 'Águas do Rio', 'Águas do Rio 1 e 4 SPE S.A.', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'P2', 'Rio de Janeiro', 'RJ', '["Bloco 1 (RJ)","Bloco 4 (RJ)"]'::jsonb, NULL, false, NULL, 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Seção 3 — unidade do Grupo Aegea; confirmar canal centralizado.'),
  ('tgt-aguas-de-teresina', 'aguas-de-teresina', 'Águas de Teresina', 'Águas de Teresina Saneamento SPE S.A.', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'P2', 'Teresina', 'PI', '["Teresina (PI)"]'::jsonb, NULL, false, NULL, 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions","excelencia-ambiental"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Seção 3 — unidade Nordeste do Grupo Aegea.'),
  ('tgt-aguas-de-manaus', 'aguas-de-manaus', 'Águas de Manaus', 'Águas de Manaus S.A.', 'Grupo Aegea', 'SANEAMENTO_PRIVADO', 'P3', 'Manaus', 'AM', '["Manaus (AM)"]'::jsonb, NULL, false, NULL, 'https://fornecedores.aegea.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["veeluen-solutions"]'::jsonb, '["srv-saneamento","srv-redes-esgoto"]'::jsonb, 'Seção 3 — unidade do Grupo Aegea; confirmar requisitos regionais.'),
  ('tgt-transpetro', 'transpetro', 'Transpetro', 'Petrobras Transporte S.A.', 'Grupo Petrobras', 'ENERGIA_GAS', 'P1', 'Suape / Nacional', 'PE', '["Terminal Suape (PE)","Nacional"]'::jsonb, NULL, false, 'https://transpetro.com.br/', 'https://transpetro.com.br/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-ruido","srv-nr13","srv-nr20","srv-saneamento"]'::jsonb, 'Canal Petronect a confirmar conforme acesso autorizado.'),
  ('tgt-neoenergia', 'neoenergia', 'Neoenergia', 'Neoenergia S.A.', 'Grupo Iberdrola', 'ENERGIA_GAS', 'P1', 'Recife / Salvador / Natal', 'PE', '["Pernambuco","Bahia","Rio Grande do Norte"]'::jsonb, 'plat-websupply', false, NULL, 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-meio-ambiente","srv-residuos"]'::jsonb, 'Referência inicial Websupply — confirmar vigência atual.'),
  ('tgt-termopernambuco', 'termopernambuco', 'Termopernambuco', 'Termopernambuco S.A.', 'Grupo Iberdrola / Neoenergia', 'ENERGIA_GAS', 'P1', 'Ipojuca (Suape)', 'PE', '["Complexo de Suape (PE)"]'::jsonb, 'plat-websupply', false, NULL, 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-nr13","srv-saneamento"]'::jsonb, 'Alvo estratégico Suape — emissões, ruído, NR-13 e efluentes.'),
  ('tgt-copergas', 'copergas', 'Copergás', 'Companhia Pernambucana de Gás', 'Companhia Pernambucana de Gás', 'ENERGIA_GAS', 'P1', 'Recife', 'PE', '["Pernambuco"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-nr20","srv-meio-ambiente"]'::jsonb, 'Verificar canal oficial de licitações e cadastro.'),
  ('tgt-engie', 'engie-brasil', 'ENGIE Brasil', 'ENGIE Brasil Energia S.A.', 'Grupo ENGIE', 'ENERGIA_GAS', 'P2', 'Nordeste / Nacional', 'BR', '["Geração e Transmissão"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-ruido","srv-nr13"]'::jsonb, 'Confirmar portal de fornecedores vigente.'),
  ('tgt-tag', 'tag-transportadora', 'TAG — Transportadora Associada de Gás', 'Transportadora Associada de Gás S.A.', 'Grupo ENGIE / CDPQ', 'ENERGIA_GAS', 'P2', 'Nordeste / Sudeste', 'BR', '["Malha Nordeste"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-nr13","srv-nr20","srv-meio-ambiente"]'::jsonb, 'Alvo de gasodutos e estações de compressão.'),
  ('tgt-axia-energia', 'axia-energia', 'AXIA Energia', 'AXIA Energia', 'AXIA Energia', 'ENERGIA_GAS', 'P2', 'Nacional', 'BR', '["Operações de Geração"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-ruido","srv-nr13","srv-nr20"]'::jsonb, 'Seção 4 — alvo de prospecção (emissões, ruído, NR-13/20 e efluentes).'),
  ('tgt-nts', 'nts-gas', 'NTS — Nova Transportadora do Sudeste', 'Nova Transportadora do Sudeste S.A.', 'Grupo NTS', 'ENERGIA_GAS', 'P2', 'Rio de Janeiro / Sudeste', 'RJ', '["Malha Sudeste"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-nr13","srv-nr20","srv-ruido","srv-meio-ambiente"]'::jsonb, 'Seção 4 — transporte de gás natural; validar plataforma de compras.'),
  ('tgt-tbg', 'tbg-gas', 'TBG — Gasoduto Bolívia-Brasil', 'Transportadora Brasileira Gasoduto Bolívia-Brasil S.A.', 'TBG / Grupo Petrobras', 'ENERGIA_GAS', 'P2', 'Rio de Janeiro / Sul-Sudeste', 'RJ', '["Estações de Compressão"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-nr13","srv-nr20","srv-emissoes-atmosfericas"]'::jsonb, 'Seção 4 — confirmar uso de Petronect ou portal próprio.'),
  ('tgt-equatorial', 'equatorial-energia', 'Equatorial Energia', 'Equatorial Energia S.A.', 'Grupo Equatorial', 'ENERGIA_GAS', 'P2', 'Maceió / Teresina / São Luís', 'AL', '["Alagoas","Piauí","Maranhão"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-meio-ambiente","srv-residuos","srv-saneamento"]'::jsonb, 'Seção 4 — distribuidoras Nordeste/Norte/Sul; validar canal de fornecedores.'),
  ('tgt-energisa', 'energisa', 'Energisa', 'Energisa S.A.', 'Grupo Energisa', 'ENERGIA_GAS', 'P2', 'João Pessoa / Aracaju', 'PB', '["Paraíba","Sergipe"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-meio-ambiente","srv-residuos"]'::jsonb, 'Seção 4 — concessionárias PB/SE/MG; mapear portal oficial.'),
  ('tgt-gerdau', 'gerdau', 'Gerdau', 'Gerdau S.A.', 'Grupo Gerdau', 'INDUSTRIA', 'P1', 'Recife / Nacional', 'PE', '["Açonorte (Recife-PE)","Nacional"]'::jsonb, 'plat-ariba', false, NULL, 'https://www2.gerdau.com.br/fornecedores/', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-dispersao","srv-nr13"]'::jsonb, 'Referência inicial SAP Ariba — confirmar vigência para serviços.'),
  ('tgt-braskem', 'braskem', 'Braskem', 'Braskem S.A.', 'Grupo Braskem', 'INDUSTRIA', 'P1', 'Camaçari / Maceió', 'BA', '["Camaçari (BA)","Maceió (AL)"]'::jsonb, 'plat-coupa', false, NULL, 'https://www.braskem.com.br/formulario-de-fornecedores', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-nr20","srv-saneamento"]'::jsonb, 'Referência inicial Coupa — confirmar vigência e escopo.'),
  ('tgt-vale', 'vale', 'Vale', 'Vale S.A.', 'Vale S.A.', 'INDUSTRIA', 'P1', 'Nacional', 'BR', '["Operações Norte / Sudeste"]'::jsonb, NULL, false, NULL, 'https://vale.com/pt/cadastro-de-fornecedores', 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-qualidade-ar","srv-dispersao","srv-ruido","srv-meio-ambiente"]'::jsonb, 'Verificar requisitos rigorosos de homologação.'),
  ('tgt-stellantis', 'stellantis', 'Stellantis (Polo Goiana)', 'Stellantis Automóveis Brasil Ltda.', 'Grupo Stellantis', 'INDUSTRIA', 'P1', 'Goiana', 'PE', '["Goiana (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-saneamento","srv-residuos"]'::jsonb, 'Alvo estratégico em Pernambuco.'),
  ('tgt-ambev', 'ambev', 'Ambev', 'Ambev S.A.', 'AB InBev / Ambev', 'INDUSTRIA', 'P2', 'Itapissuma / Camaçari', 'PE', '["Itapissuma (PE)","Camaçari (BA)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-saneamento","srv-nr13"]'::jsonb, 'Alvo de caldeiras, emissões e ETEI.'),
  ('tgt-heineken', 'heineken', 'Heineken Brasil', 'Cervejarias Kaiser Brasil S.A. (HEINEKEN)', 'Grupo Heineken', 'INDUSTRIA', 'P2', 'Igarassu / Alagoinhas', 'PE', '["Igarassu (PE)","Alagoinhas (BA)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-saneamento","srv-nr13"]'::jsonb, 'Unidade estratégica em Pernambuco.'),
  ('tgt-suzano', 'suzano', 'Suzano', 'Suzano S.A.', 'Suzano S.A.', 'INDUSTRIA', 'P2', 'Mucuri / Imperatriz', 'BA', '["Mucuri (BA)","Imperatriz (MA)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-dispersao"]'::jsonb, 'Confirmar portal de cadastro de fornecedores.'),
  ('tgt-votorantim-cimentos', 'votorantim-cimentos', 'Votorantim Cimentos', 'Votorantim Cimentos S.A.', 'Grupo Votorantim', 'INDUSTRIA', 'P2', 'Nordeste / Nacional', 'PE', '["Unidades Nordeste"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-dispersao","srv-ruido"]'::jsonb, 'Seção 4 — fornos cimenteiros (amostragem isocinética, qualidade do ar, condicionantes).'),
  ('tgt-cimento-nacional', 'cimento-nacional', 'Cimento Nacional', 'Cimento Nacional (Brennand Cimentos)', 'Grupo Ricardo Brennand', 'INDUSTRIA', 'P2', 'Pitimbu / Nacional', 'PB', '["Pitimbu (PB)","Sete Lagoas (MG)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-qualidade-ar","srv-meio-ambiente"]'::jsonb, 'Seção 4 — indústria cimenteira no Nordeste; mapear portal de fornecedores.'),
  ('tgt-dexco', 'dexco', 'Dexco', 'Dexco S.A.', 'Itaúsa / Dexco', 'INDUSTRIA', 'P2', 'Cabo de Santo Agostinho', 'PE', '["Cabo de Santo Agostinho (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-ruido","srv-saneamento"]'::jsonb, 'Seção 4 — unidade industrial em Pernambuco.'),
  ('tgt-pepsico', 'pepsico', 'PepsiCo Brasil', 'PepsiCo do Brasil Ltda.', 'PepsiCo', 'INDUSTRIA', 'P2', 'Cabo de Santo Agostinho', 'PE', '["Cabo de Santo Agostinho (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-saneamento","srv-emissoes-atmosfericas","srv-ruido"]'::jsonb, 'Seção 4 — planta alimentos/bebidas em PE (ETE industrial, emissões, ruído).'),
  ('tgt-grupo-petropolis', 'grupo-petropolis', 'Grupo Petrópolis', 'Cervejaria Petrópolis S.A.', 'Grupo Petrópolis', 'INDUSTRIA', 'P2', 'Itapissuma / Alagoinhas', 'PE', '["Itapissuma (PE)","Alagoinhas (BA)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-saneamento","srv-emissoes-atmosfericas","srv-nr13"]'::jsonb, 'Seção 4 — plantas industriais em PE e BA.'),
  ('tgt-tecon-suape', 'tecon-suape', 'Tecon Suape', 'Tecon Suape S.A.', 'ICTSI / Tecon Suape', 'PORTOS_INFRA', 'P1', 'Ipojuca (Suape)', 'PE', '["Porto de Suape (Ipojuca-PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-meio-ambiente","srv-saneamento","srv-residuos"]'::jsonb, 'Operador privado em Suape.'),
  ('tgt-aena', 'aena-brasil', 'Aena Brasil', 'Aena Desenvolvimento Internacional S.A.', 'Grupo Aena', 'PORTOS_INFRA', 'P1', 'Recife / Nordeste', 'PE', '["Aeroporto do Recife","Maceió","João Pessoa","Aracaju"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-saneamento","srv-residuos","srv-meio-ambiente"]'::jsonb, 'Concessionária aeroportuária Nordeste.'),
  ('tgt-wilson-sons', 'wilson-sons', 'Wilson Sons', 'Wilson Sons S.A.', 'Grupo Wilson Sons', 'PORTOS_INFRA', 'P2', 'Salvador / Recife', 'BA', '["Tecon Salvador (BA)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-ruido","srv-meio-ambiente","srv-residuos"]'::jsonb, 'Mapear canal de compras.'),
  ('tgt-coruripe', 'usina-coruripe', 'Usina Coruripe', 'S.A. Usina Coruripe Açúcar e Álcool', 'Grupo Tércio Wanderley / Coruripe', 'SUCROENERGIA', 'P1', 'Coruripe', 'AL', '["Coruripe (AL)","Minas Gerais"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-nr20","srv-saneamento"]'::jsonb, 'Caldeiras, emissões atmosféricas, NR-13/20 e efluentes.'),
  ('tgt-caete', 'usina-caete', 'Usina Caeté', 'Usina Caeté S.A.', 'Grupo Carlos Lyra', 'SUCROENERGIA', 'P1', 'São Miguel dos Campos', 'AL', '["São Miguel dos Campos (AL)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-saneamento"]'::jsonb, 'Caldeiras, emissões e efluentes.'),
  ('tgt-trapiche', 'usina-trapiche', 'Usina Trapiche', 'Usina Trapiche S.A.', 'Grupo Brennand / Trapiche', 'SUCROENERGIA', 'P1', 'Sirinhaém', 'PE', '["Sirinhaém (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-saneamento"]'::jsonb, 'Usina localizada em Pernambuco.'),
  ('tgt-petribu', 'usina-petribu', 'Usina Petribu', 'Usina Petribu S.A.', 'Grupo Petribu', 'SUCROENERGIA', 'P1', 'Lagoa de Itaenga', 'PE', '["Lagoa de Itaenga (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-saneamento"]'::jsonb, 'Usina localizada em Pernambuco.'),
  ('tgt-raizen', 'raizen', 'Raízen', 'Raízen S.A.', 'Grupo Raízen (Cosan / Shell)', 'SUCROENERGIA', 'P2', 'Nacional', 'BR', '["Bioparques & Terminais"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-nr20"]'::jsonb, 'Mapear plataforma de fornecedores vigente.'),
  ('tgt-sao-martinho', 'sao-martinho', 'São Martinho', 'São Martinho S.A.', 'Grupo São Martinho', 'SUCROENERGIA', 'P2', 'Pradópolis / Quirinópolis', 'SP', '["Usina São Martinho (SP)","Boa Vista (GO)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-nr20","srv-saneamento"]'::jsonb, 'Seção 4 — caldeiras, emissões, tanques NR-13/20 e efluentes.'),
  ('tgt-tercio-wanderley', 'tercio-wanderley', 'Grupo Tércio Wanderley', 'Grupo Tércio Wanderley (Unidades Sucroenergéticas)', 'Grupo Tércio Wanderley', 'SUCROENERGIA', 'P1', 'Coruripe', 'AL', '["Coruripe (AL)","Unidades MG"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-saneamento"]'::jsonb, 'Seção 4 — controlador sucroenergético em Alagoas.'),
  ('tgt-usina-sao-jose', 'usina-sao-jose', 'Usina São José', 'Usina São José S.A.', 'Grupo Cavalcanti Petribú', 'SUCROENERGIA', 'P1', 'Igarassu', 'PE', '["Igarassu (PE)"]'::jsonb, NULL, false, NULL, NULL, 'alvo_identificado', '{"excelencia-ambiental":"alvo_identificado","veeluen-solutions":"alvo_identificado"}'::jsonb, '["excelencia-ambiental","veeluen-solutions"]'::jsonb, '["srv-emissoes-atmosfericas","srv-nr13","srv-nr20","srv-saneamento"]'::jsonb, 'Seção 4 — P1 Pernambuco (RMR Norte); emissões, caldeiras e efluentes.')
ON CONFLICT (id) DO NOTHING;

-- ############################################################################
-- PARTE 12/15 — 013_v2_wave3_official_sources_and_b2b_audit.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 013: ONDA 3 OFICIAL (PB/TCE-PE/TCE-CE/TCE-PI)
-- & AUDITORIA B2B / PORTAIS DE FORNECEDORES (35 FONTES, 6 ATIVAS, 0 A VALIDAR)
--
-- Alinha o banco Supabase de Go-Live ao catálogo V2 auditado ao vivo em 07-08/12/2026:
--   1. Insere/atualiza as 3 novas APIs públicas oficiais validadas:
--      - source-tce-pe (RemessaTCEPE — editais estatais Lei 13.303 + Radar Futuro PE)
--      - source-tce-ce (SIM 1.0 — Radar Futuro de contratos municipais CE, LGPD)
--      - source-tce-pi (MURALIC v3.0 editais + MURALCON v3.0.1 contratos PI, HTTPS/LGPD)
--   2. Promove source-portal-estadual-pb (CODATA Swagger 2.0) para 'ativa' (6ª fonte ativa).
--   3. Conclui a auditoria das 4 plataformas privadas B2B (0 fontes em 'a_validar'):
--      - source-websupply, source-nimbi, source-oracle-supplier -> 'disponivel_manualmente'
--      - source-bionexo -> 'pausada' (marketplace hospitalar/OPME, fora do core ambiental)
--   4. Sincroniza os 28 vínculos oficiais faltantes em public.buyer_sources.
--   5. Alinha public.private_platforms e os 17 portais oficiais auditados em
--      public.private_target_accounts e public.buyers preservando homologações humanas.
--
-- Estratégia: 100% aditiva, idempotente e reversível (zero perda de dados legados).
-- Rollback correspondente: migrations/rollback/013_v2_wave3_official_sources_and_b2b_audit_down.sql
-- ============================================================================

-- 1. INSERIR / ATUALIZAR AS 3 NOVAS APIS PÚBLICAS OFICIAIS VALIDADAS AO VIVO (TCE-PE, TCE-CE, TCE-PI)
INSERT INTO public.sources (
  id, slug, name, short_name, source_type, category,
  base_url, docs_url, method, status, priority, uf, esfera,
  schedule_cron, schedule_interval_minutes, terms_checked_at, terms_notes,
  is_active, metadata
) VALUES
  (
    'source-tce-pe',
    'tce-pe',
    'TCE-PE — Dados Abertos (RemessaTCEPE / Tome Conta)',
    'TCE-PE',
    'public_api',
    'PORTAL_ESTADUAL',
    'https://sistemas.tcepe.tc.br/DadosAbertos',
    'https://sistemas.tcepe.tc.br/DadosAbertos/',
    'API pública oficial REST !json (RemessaTCEPE, ISO-8859-1, sem API Key, execução server-side por ausência de CORS)',
    'ativa',
    'P1',
    'PE',
    'ALL',
    '0 10,15,20 * * *',
    300,
    '2026-12-07T17:02:00Z'::timestamptz,
    'Validado ao vivo em 07/12/2026 (https://sistemas.tcepe.tc.br/DadosAbertos/, HTTP 200, ISO-8859-1): Remessa_ProcessoContratacao!json (estagioId=2 Em andamento + dataPublicacao diária para todo PE), Remessa_ProcessoContratacaoDocumento!json (LinkDownload do edital), Remessa_ProcessoContratacaoOrcamento!json e Remessa_InstrumentoJuridico!json (Contratos e ARPs em execução com Objeto completo e DataFimVigencia atualizada). Cobre estatais Lei 13.303 fora do PNCP: COMPESA (UJ=802, 231 processos / 86 em andamento / 381 contratos 2026), SUAPE (UJ=1041, 104 / 19 / 68), Copergás (UJ=801, 103), Porto do Recife (UJ=809, 6), CPRH, SEMAS, SRHS, SESAN, EMLURB e 185 municípios PE. CORS ausente: executa apenas no robô server-side.',
    true,
    '{"executionMode":"server_only","corsAllowed":false,"openApiUrl":null}'::jsonb
  ),
  (
    'source-tce-ce',
    'tce-ce',
    'TCE-CE — Dados Abertos SIM 1.0 (Radar de Contratos CE)',
    'TCE-CE',
    'public_api',
    'PORTAL_ESTADUAL',
    'https://api.tce.ce.gov.br/index.php/sim/1_0',
    'https://municipios-licitacoes.tce.ce.gov.br',
    'API pública oficial REST .json (SIM 1.0, robots.txt aberto, sem API Key, execução server-side por ausência de CORS) — Radar Futuro de contratos municipais',
    'ativa',
    'P2',
    'CE',
    'M',
    '0 10,15,20 * * *',
    300,
    '2026-12-07T19:01:00Z'::timestamptz,
    'Validado ao vivo em 07/12/2026 (https://api.tce.ce.gov.br/index.php/sim/1_0, robots.txt aberto): municipios.json (184 municípios) e contratos.json (Fortaleza 057: 2.988 contratos, Sobral 162: 2.279, Juazeiro 094: 1.444, Maracanaú 099: 1.312, Caucaia 043: 1.007, São Gonçalo do Amarante/Pecém 157: 784). Defasagem contábil mensal (~38d): utilizado exclusivamente no Radar Futuro (public_contracts) com descarte obrigatório de cpf_gestor (LGPD). CORS ausente: executa apenas no robô server-side.',
    true,
    '{"executionMode":"server_only","corsAllowed":false,"openApiUrl":null}'::jsonb
  ),
  (
    'source-tce-pi',
    'tce-pi',
    'TCE-PI — API Oficial MURALIC & MURALCON (Piauí)',
    'TCE-PI',
    'public_api',
    'PORTAL_ESTADUAL',
    'https://sistemas.tce.pi.gov.br/muralic/api',
    'https://sistemas.tce.pi.gov.br/muralic/api/swagger.json',
    'API REST Oficial Swagger 2.0 (MURALIC v3.0.0 editais + MURALCON v3.0.1 contratos vigentes — robô server-side)',
    'ativa',
    'P2',
    'PI',
    'ALL',
    '0 10,15,20 * * *',
    300,
    '2026-12-08T13:38:00Z'::timestamptz,
    'Validado ao vivo em 08/12/2026 (https://sistemas.tce.pi.gov.br/muralic/api/swagger.json e /muralcon/api/swagger.json, HTTP 200, 224-232ms, CORS *, robots.txt libera /muralic/api e /muralcon/api): cobre 999 UGs estaduais e municipais do Piauí em tempo real (editais abertos com anexos + contratos vigentes no Radar Futuro), com normalização HTTPS estrita e remoção de CPF/contatos pessoais (LGPD).',
    true,
    '{"executionMode":"server_only","corsAllowed":true,"openApiUrl":"https://sistemas.tce.pi.gov.br/muralic/api/swagger.json"}'::jsonb
  )
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  short_name = EXCLUDED.short_name,
  source_type = EXCLUDED.source_type,
  category = EXCLUDED.category,
  base_url = EXCLUDED.base_url,
  docs_url = EXCLUDED.docs_url,
  method = EXCLUDED.method,
  status = EXCLUDED.status,
  priority = EXCLUDED.priority,
  uf = EXCLUDED.uf,
  esfera = EXCLUDED.esfera,
  schedule_cron = EXCLUDED.schedule_cron,
  schedule_interval_minutes = EXCLUDED.schedule_interval_minutes,
  terms_checked_at = EXCLUDED.terms_checked_at,
  terms_notes = EXCLUDED.terms_notes,
  is_active = EXCLUDED.is_active,
  metadata = COALESCE(public.sources.metadata, '{}'::jsonb) || EXCLUDED.metadata;

-- 2. PROMOVER DADOS ABERTOS PARAÍBA (CODATA SWAGGER 2.0) PARA API PÚBLICA OFICIAL ATIVA
UPDATE public.sources SET
  name = 'Dados Abertos Paraíba — Compras PB (CODATA)',
  short_name = 'Compras PB',
  source_type = 'public_api',
  base_url = 'https://api.dados.pb.gov.br/api/v1',
  docs_url = 'https://api.dados.pb.gov.br/swagger/',
  method = 'API pública oficial Swagger 2.0 (CODATA/PB, sem API Key, execução server-side por ausência de CORS) + cadastro SEAD e-Fornecedor',
  status = 'ativa',
  priority = 'P1',
  schedule_cron = '0 10,15,20 * * *',
  schedule_interval_minutes = 300,
  terms_checked_at = '2026-12-07T12:48:00Z'::timestamptz,
  terms_notes = 'Validado ao vivo em 07/12/2026 via Swagger 2.0 oficial v2.0.0 (https://api.dados.pb.gov.br/api/v1/swagger.json, HTTP 200, 39 rotas): /compras/contratacoes (2.641 em 2026, ~41% sem urlPncp incl. Porto de Cabedelo/DOCAS 8/8 Lei 13.303), /compras/contratos (282 CAGEPA), /compras/ata_registro_preco (2.387) e /compras/plano_anual_contratacao (4.214 SERVICO). Filtros vazios retornam HTTP 404 JSON. Deduplicação 1:1 com PNCP via urlPncp. CORS ausente: executa apenas no robô server-side. Cadastro estadual: https://segc.sead.pb.gov.br/efornecedor/.',
  is_active = true,
  metadata = COALESCE(metadata, '{}'::jsonb) || '{"executionMode":"server_only","corsAllowed":false,"openApiUrl":"https://api.dados.pb.gov.br/api/v1/swagger.json"}'::jsonb
WHERE id = 'source-portal-estadual-pb';

-- 3. CONCLUIR AUDITORIA DAS 4 PLATAFORMAS PRIVADAS B2B EM public.sources (0 FONTES EM 'a_validar')
UPDATE public.sources SET
  base_url = 'https://www.websupply.com.br/',
  docs_url = 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor',
  method = 'Cadastro manual de fornecedor + convites autorizados (ComprasNeo/Websupply + GoSupply; sem API pública aberta)',
  status = 'disponivel_manualmente',
  schedule_cron = NULL,
  schedule_interval_minutes = NULL,
  terms_checked_at = '2026-12-07T19:25:00Z'::timestamptz,
  terms_notes = 'Auditado ao vivo em 07/12/2026: websupply.com.br (HTTP 200, 686ms, robots.txt 200) e comprasneo.neoenergia.com/acesso/ (HTTP 200, 1471ms, title="Websupply") confirmam uso vigente pela Neoenergia/Termopernambuco (complementado por GoSupply em portal.mygosupply.com para qualificação ESG/financeira). Sem API pública aberta para descoberta de RFQs; proibido login automatizado.',
  is_active = false
WHERE id = 'source-websupply';

UPDATE public.sources SET
  base_url = 'https://nimbi.com.br/',
  docs_url = NULL,
  method = 'Cadastro manual de fornecedor e convites autorizados (API REST B2B exige ClientAPI_ID/ClientAPI_Key ou OAuth 2.0 contratual)',
  status = 'disponivel_manualmente',
  schedule_cron = NULL,
  schedule_interval_minutes = NULL,
  terms_checked_at = '2026-12-07T19:25:00Z'::timestamptz,
  terms_notes = 'Auditado ao vivo em 07/12/2026: nimbi.com.br (HTTP 200, 982ms, robots.txt 200). Endpoint oficial api001.nimbi.com.br/API/rest/ConnectivityTest/v1/TestConnectivity retornou HTTP 400 JSON exigindo headers ClientAPI_ID e ClientAPI_Key (suporta também OAuth 2.0 Client Credentials em /oauth/rest/token/v1). Sem feed público anônimo; operar manualmente até eventual credencial oficial de fornecedor homologado.',
  is_active = false
WHERE id = 'source-nimbi';

UPDATE public.sources SET
  base_url = 'https://www.oracle.com',
  docs_url = 'https://docs.oracle.com/en/cloud/saas/procurement/26d/fapra/index.html',
  method = 'Instância dedicada (pod) por comprador via OCI IAM/IDCS; acesso humano obrigatório (sem diretório público global)',
  status = 'disponivel_manualmente',
  schedule_cron = NULL,
  schedule_interval_minutes = NULL,
  terms_checked_at = '2026-12-07T19:25:00Z'::timestamptz,
  terms_notes = 'Auditado ao vivo em 07/12/2026: documentação oficial Oracle Fusion Cloud Procurement REST API 26D (HTTP 200, 795ms) confirma arquitetura multi-tenant isolada por comprador (<instance>.fa.<region>.oraclecloud.com/fscmRestApi/resources/11.13.18.05/) exigindo OAuth 2.0 (OCI IAM/IDCS) ou JWT Assertion vinculado a usuário fornecedor provisionado no pod do comprador, com MFA/WAF frequentes. Proibido login automatizado; operar manualmente.',
  is_active = false
WHERE id = 'source-oracle-supplier';

UPDATE public.sources SET
  base_url = 'https://bionexo.com/',
  docs_url = NULL,
  method = 'Marketplace vertical hospitalar/saúde — pausado por baixa aderência ao core ambiental/saneamento (uso sob demanda se houver convite)',
  status = 'pausada',
  schedule_cron = NULL,
  schedule_interval_minutes = NULL,
  terms_checked_at = '2026-12-07T19:25:00Z'::timestamptz,
  terms_notes = 'Auditado ao vivo em 07/12/2026: bionexo.com (HTTP 200, 756ms, title="Bionexo Tasy - Sistema Hospitalar Integrado"; bionexo.com.br retorna HTTP 404). Marketplace especializado em medicamentos, materiais médicos e OPME com exigência sanitária (ANVISA/AFE) e API privada integrada a ERPs hospitalares (Tasy/MV/SAP). Pausada por baixa aderência direta à Excelência Ambiental e Veeluen Solutions; reativar manualmente apenas mediante convite direto de rede hospitalar.',
  is_active = false
WHERE id = 'source-bionexo';

-- 4. SINCRONIZAR OS 28 VÍNCULOS OFICIAIS FALTANTES EM public.buyer_sources (ON CONFLICT DO NOTHING)
INSERT INTO public.buyer_sources (buyer_id, source_id, relation_type, verified, notes)
VALUES
  ('buyer-compesa', 'source-tce-pe', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: COMPESA (UJ=802, Lei 13.303) publicada na API RemessaTCEPE.'),
  ('buyer-suape', 'source-tce-pe', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: Complexo Industrial Portuário de Suape (UJ=1041, Lei 13.303) via RemessaTCEPE.'),
  ('buyer-porto-recife', 'source-tce-pe', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: Porto do Recife S.A. (UJ=809) via RemessaTCEPE.'),
  ('buyer-copergas', 'source-tce-pe', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: Copergás (UJ=801, Lei 13.303) via RemessaTCEPE.'),
  ('buyer-cagepa', 'source-portal-estadual-pb', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: CAGEPA coberta na API Dados Abertos PB (CODATA Swagger 2.0).'),
  ('buyer-porto-pecem', 'source-tce-ce', 'publishes_on', true, 'Auditado ao vivo 07/12/2026: região São Gonçalo do Amarante/Pecém (código SIM 157) no Radar Futuro TCE-CE.'),
  ('buyer-agespisa', 'source-tce-pi', 'publishes_on', true, 'Auditado ao vivo 08/12/2026: AGESPISA coberta pela API oficial TCE-PI (MURALIC v3.0 / MURALCON v3.0.1).'),
  ('buyer-aguas-do-sertao', 'source-ariba', 'manual_portal', false, 'Auditado em 07/12/2026: referência SAP Ariba via portal oficial de fornecedores.'),
  ('buyer-axia-energia', 'source-ariba', 'manual_portal', false, 'Auditado em 08/12/2026: jornada de fornecedores com referência SAP Ariba.'),
  ('buyer-nts', 'source-ariba', 'manual_portal', false, 'Auditado em 08/12/2026: link direto SAP Ariba (realm=ntsbrasil) no portal oficial.'),
  ('buyer-energisa', 'source-websupply', 'manual_portal', false, 'Auditado em 08/12/2026: cadastro Websupply (energisa1.websupply.com.br) + SCData.'),
  ('buyer-neoenergia', 'source-ariba', 'manual_portal', false, 'Portal global Grupo Iberdrola (SAP Ariba) complementar ao ComprasNeo/Websupply e GoSupply.'),
  ('buyer-termopernambuco', 'source-ariba', 'manual_portal', false, 'Portal global Grupo Iberdrola/Neoenergia (SAP Ariba) complementar ao ComprasNeo/Websupply.'),
  ('buyer-embasa', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-embasa', 'source-licitacoes-e-bb', 'manual_portal', false, 'Portal de disputa Licitações-e (Banco do Brasil) — acesso humano.'),
  ('buyer-cagece', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-casal', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-caern', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-cagepa', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-deso', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-sabesp', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-copasa', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-cesan', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-cedae', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-sanepar', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-casan', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-saneago', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.'),
  ('buyer-caesb', 'source-pncp', 'publishes_on', true, 'Cobertura via API oficial PNCP.')
ON CONFLICT (buyer_id, source_id) DO NOTHING;

-- 5. ALINHAR public.private_platforms COM A AUDITORIA B2B (0 PLATAFORMAS EM 'a_validar')
UPDATE public.private_platforms SET
  status = 'disponivel_manualmente',
  treatment_notes = 'Auditado em 07/12/2026: confirmado em comprasneo.neoenergia.com/acesso/ (junto com GoSupply) e energisa.com.br/fornecedores (energisa1.websupply.com.br). Sem API pública aberta; proibido login automatizado.',
  buyer_references = '["Neoenergia (ComprasNeo confirmado)","Termopernambuco (Grupo Neoenergia)","Energisa (energisa1.websupply.com.br)"]'::jsonb
WHERE id = 'plat-websupply';

UPDATE public.private_platforms SET
  status = 'disponivel_manualmente',
  treatment_notes = 'Auditado em 07/12/2026: API REST (api001.nimbi.com.br) exige ClientAPI_ID/ClientAPI_Key ou OAuth 2.0 contratual; sem feed público anônimo. Operar por cadastro manual e convites.'
WHERE id = 'plat-nimbi';

UPDATE public.private_platforms SET
  status = 'pausada',
  treatment_notes = 'Auditado em 07/12/2026: marketplace vertical hospitalar/OPME (Bionexo Tasy, exigência ANVISA/AFE). Pausada por baixa aderência ao core ambiental/saneamento; usar apenas sob convite direto.'
WHERE id = 'plat-bionexo';

UPDATE public.private_platforms SET
  status = 'disponivel_manualmente',
  treatment_notes = 'Auditado em 07/12/2026: arquitetura multi-tenant isolada por comprador (pod Fusion Cloud + OCI IAM/IDCS OAuth 2.0/JWT). Sem diretório global; acesso humano obrigatório.'
WHERE id = 'plat-oracle';

-- 6. ENRIQUECER PORTAIS OFICIAIS AUDITADOS (07-08/12/2026) EM public.private_target_accounts
--    Preserva integralmente supplier_status, supplier_status_by_company, commercial_owner e contact_history.
UPDATE public.private_target_accounts SET
  platform_id = 'plat-ariba',
  official_site_url = 'https://www.aguasdosertao.com/',
  official_supplier_url = 'https://www.aguasdosertao.com/seja-nosso-fornecedor',
  notes = 'Auditado em 07/12/2026: portal oficial de cadastro em /seja-nosso-fornecedor (HTTP 200, referência SAP Ariba).'
WHERE id = 'tgt-aguas-sertao';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.gsinimabrasil.com.br/',
  official_supplier_url = 'https://www.gsinimabrasil.com.br/portal-do-fornecedor',
  notes = 'Auditado em 08/12/2026: Portal do Fornecedor (/portal-do-fornecedor e /quero-ser-fornecedor) confirmado (HTTP 200).'
WHERE id = 'tgt-gs-inima';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://copergas.com.br/',
  official_supplier_url = 'https://copergas.com.br/atendimento/fornecedores/',
  notes = 'Auditado em 07/12/2026: página de fornecedores confirmada (HTTP 200) + cobertura automática Lei 13.303 via TCE-PE (UJ=801).'
WHERE id = 'tgt-copergas';

UPDATE public.private_target_accounts SET
  platform_id = 'plat-ariba',
  official_site_url = 'https://axia.com.br/',
  official_supplier_url = 'https://axia.com.br/negocios/fornecedores',
  notes = 'Auditado em 08/12/2026: jornada de fornecedores confirmada (HTTP 200, referência SAP Ariba).'
WHERE id = 'tgt-axia-energia';

UPDATE public.private_target_accounts SET
  platform_id = 'plat-ariba',
  official_site_url = 'https://www.ntsbrasil.com/',
  official_supplier_url = 'https://www.ntsbrasil.com/seja-nossoa-fornecedora/',
  notes = 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com link direto SAP Ariba (realm=ntsbrasil).'
WHERE id = 'tgt-nts';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://comprastbg.com.br/',
  official_supplier_url = 'https://www.tbg.com.br/regras-de-contratacao-para-fornecedores',
  notes = 'Auditado em 08/12/2026: página de regras + Portal de Compras TBG (comprastbg.com.br) confirmados (HTTP 200).'
WHERE id = 'tgt-tbg';

UPDATE public.private_target_accounts SET
  official_supplier_url = 'https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR',
  notes = 'Auditado em 08/12/2026: portal centralizado SupplyLabs (equatorial.supplylabs.com.br/SEJA-FORNECEDOR) confirmado (HTTP 200).'
WHERE id = 'tgt-equatorial';

UPDATE public.private_target_accounts SET
  platform_id = 'plat-websupply',
  official_site_url = 'https://www.energisa.com.br/',
  official_supplier_url = 'https://www.energisa.com.br/fornecedores',
  notes = 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com cadastro Websupply (energisa1.websupply.com.br) + SCData.'
WHERE id = 'tgt-energisa';

UPDATE public.private_target_accounts SET
  notes = 'Auditado em 07/12/2026: ComprasNeo/Websupply (comprasneo.neoenergia.com/acesso/) + qualificação GoSupply (portal.mygosupply.com) + portal global Iberdrola/SAP Ariba.'
WHERE id = 'tgt-neoenergia';

UPDATE public.private_target_accounts SET
  notes = 'Alvo estratégico Suape — emissões, ruído, NR-13 e efluentes. Canal Neoenergia auditado em 07/12/2026: ComprasNeo/Websupply + GoSupply.'
WHERE id = 'tgt-termopernambuco';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.stellantis.com/en/sustainability/engaging-our-stakeholders/suppliers-and-partners',
  official_supplier_url = 'https://esupplierconnect.com/',
  notes = 'Alvo estratégico em Pernambuco. Auditado em 07/12/2026: portal global eSupplierConnect (HTTP 200 → fcagroup.esupplierconnect.com).'
WHERE id = 'tgt-stellantis';

UPDATE public.private_target_accounts SET
  official_supplier_url = 'https://connect.ambev.com.br/',
  notes = 'Alvo de caldeiras, emissões e ETEI. Auditado em 07/12/2026: portal Ambev One Connect (HTTP 200; cadastro mediante convite do comprador).'
WHERE id = 'tgt-ambev';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.suzano.com.br/',
  official_supplier_url = 'https://www.suzano.com.br/fornecedores',
  notes = 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com acesso a portaldofornecedor.suzano.com.br.'
WHERE id = 'tgt-suzano';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.dex.co/',
  official_supplier_url = 'https://www.dex.co/fornecedores/',
  notes = 'Auditado em 08/12/2026: Portal de Fornecedores Dexco confirmado (HTTP 200).'
WHERE id = 'tgt-dexco';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.teconsuape.com/',
  official_supplier_url = 'https://www.teconsuape.com/portalservicos/',
  notes = 'Operador privado em Suape. Auditado em 07/12/2026: Portal de Serviços confirmado (HTTP 200).'
WHERE id = 'tgt-tecon-suape';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.aenabrasil.com.br/pt/index.html',
  official_supplier_url = 'https://centralhub.aenabrasil.com.br/',
  notes = 'Concessionária aeroportuária Nordeste. Auditado em 07/12/2026: Aena Central Hub confirmado (HTTP 200).'
WHERE id = 'tgt-aena';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.petribu.com.br/',
  official_supplier_url = 'https://www.petribu.com.br/sejaumfornecedor',
  notes = 'Usina localizada em Pernambuco. Auditado em 07/12/2026: /sejaumfornecedor e /portaldofornecedor confirmados (HTTP 200).'
WHERE id = 'tgt-petribu';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.raizen.com.br/',
  official_supplier_url = 'https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores',
  notes = 'Auditado em 08/12/2026: Portal dos Fornecedores Raízen confirmado (HTTP 200) com cadastro via Linkana (/portais-e-sistemas).'
WHERE id = 'tgt-raizen';

UPDATE public.private_target_accounts SET
  official_site_url = 'https://www.saojoseagroindustrial.com.br/',
  official_supplier_url = 'https://www.saojoseagroindustrial.com.br/portal-do-fornecedor',
  notes = 'Seção 4 — P1 Pernambuco (RMR Norte). Auditado em 07/12/2026: Portal do Fornecedor confirmado (HTTP 200).'
WHERE id = 'tgt-usina-sao-jose';

-- 7. PREENCHER official_url EM public.buyers (SOMENTE QUANDO VAZIO, PRESERVANDO EDIÇÕES HUMANAS)
UPDATE public.buyers SET official_url = 'https://www.aguasdosertao.com/seja-nosso-fornecedor'
  WHERE id = 'buyer-aguas-do-sertao' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.gsinimabrasil.com.br/portal-do-fornecedor'
  WHERE id = 'buyer-gs-inima' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://copergas.com.br/atendimento/fornecedores/'
  WHERE id = 'buyer-copergas' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://axia.com.br/negocios/fornecedores'
  WHERE id = 'buyer-axia-energia' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.ntsbrasil.com/seja-nossoa-fornecedora/'
  WHERE id = 'buyer-nts' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.tbg.com.br/regras-de-contratacao-para-fornecedores'
  WHERE id = 'buyer-tbg' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR'
  WHERE id = 'buyer-equatorial' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.energisa.com.br/fornecedores'
  WHERE id = 'buyer-energisa' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://esupplierconnect.com/'
  WHERE id = 'buyer-stellantis' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://connect.ambev.com.br/'
  WHERE id = 'buyer-ambev' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.suzano.com.br/fornecedores'
  WHERE id = 'buyer-suzano' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.dex.co/fornecedores/'
  WHERE id = 'buyer-dexco' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.teconsuape.com/portalservicos/'
  WHERE id = 'buyer-tecon-suape' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://centralhub.aenabrasil.com.br/'
  WHERE id = 'buyer-aena-brasil' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.petribu.com.br/sejaumfornecedor'
  WHERE id = 'buyer-petribu' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores'
  WHERE id = 'buyer-raizen' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.saojoseagroindustrial.com.br/portal-do-fornecedor'
  WHERE id = 'buyer-usina-sao-jose' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.grupoaguasdobrasil.com.br/'
  WHERE id = 'buyer-aguas-do-brasil' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://cimentonacional.com.br/'
  WHERE id = 'buyer-cimento-nacional' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.heinekenbrasil.com.br/'
  WHERE id = 'buyer-heineken' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.grupopetropolis.com.br/'
  WHERE id = 'buyer-grupo-petropolis' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.saomartinho.com.br/'
  WHERE id = 'buyer-sao-martinho' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.usinacoruripe.com.br/'
  WHERE id = 'buyer-coruripe' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.usinacoruripe.com.br/'
  WHERE id = 'buyer-tercio-wanderley' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://usinacaete.com/'
  WHERE id = 'buyer-caete' AND COALESCE(official_url, '') = '';
UPDATE public.buyers SET official_url = 'https://www.usinaserragrande.com.br/'
  WHERE id = 'buyer-trapiche' AND COALESCE(official_url, '') = '';

-- ############################################################################
-- PARTE 13/15 — 014_v2_wave4_tcm_ba_official_source.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 014: ONDA 4 OFICIAL — TCM-BA PORTAL TCM
-- (7ª API PÚBLICA OFICIAL ATIVA: 417 MUNICÍPIOS DA BAHIA, 36 FONTES TOTAIS)
--
-- Insere / atualiza de forma idempotente a 7ª fonte pública oficial validada ao vivo
-- em 08/12/2026:
--   - source-tcm-ba (https://portaltcm-api.tcm.ba.gov.br — OpenAPI 3.1.0, 111 rotas,
--     1.105 unidades jurisdicionadas dos 417 municípios BA, sem API Key, server_only).
--
-- Estratégia: 100% aditiva, idempotente e reversível (zero perda de dados legados).
-- Rollback correspondente: migrations/rollback/014_v2_wave4_tcm_ba_official_source_down.sql
-- ============================================================================

INSERT INTO public.sources (
  id, slug, name, short_name, source_type, category,
  base_url, docs_url, method, status, priority, uf, esfera,
  schedule_cron, schedule_interval_minutes, terms_checked_at, terms_notes,
  is_active, metadata
) VALUES (
  'source-tcm-ba',
  'tcm-ba',
  'TCM-BA — API Oficial Portal TCM (Municípios da Bahia)',
  'TCM-BA',
  'public_api',
  'PORTAL_ESTADUAL',
  'https://portaltcm-api.tcm.ba.gov.br',
  'https://portaltcm-api.tcm.ba.gov.br/v3/api-docs',
  'API REST Oficial OpenAPI 3.1.0 (Portal TCM — editais municipais de 417 municípios BA, sem API Key, robô server-side)',
  'ativa',
  'P1',
  'BA',
  'M',
  '0 10,15,20 * * *',
  300,
  '2026-12-08T14:43:00Z'::timestamptz,
  'Validado ao vivo em 08/12/2026 (OpenAPI 3.1.0, 111 rotas, sec=false, HTTP 200, 569-844ms, robots.txt sem Disallow): /api/licitacao/editais cobre 1.105 unidades jurisdicionadas dos 417 municípios BA (Salvador 334, Camaçari 69, Feira de Santana 129, LIMPURB 928, EMASA Itabuna 967, SAAE Juazeiro 855, SAAE Alagoinhas 831); 161 editais nov-dez/2026 nos 16 polos. Uma entidade por chamada; sem CORS (server-only); respeita stEditalSigiloso e remove nmUsuarioSGBD.',
  true,
  '{"executionMode":"server_only","corsAllowed":false,"openApiUrl":"https://portaltcm-api.tcm.ba.gov.br/v3/api-docs"}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  short_name = EXCLUDED.short_name,
  source_type = EXCLUDED.source_type,
  category = EXCLUDED.category,
  base_url = EXCLUDED.base_url,
  docs_url = EXCLUDED.docs_url,
  method = EXCLUDED.method,
  status = EXCLUDED.status,
  priority = EXCLUDED.priority,
  uf = EXCLUDED.uf,
  esfera = EXCLUDED.esfera,
  schedule_cron = EXCLUDED.schedule_cron,
  schedule_interval_minutes = EXCLUDED.schedule_interval_minutes,
  terms_checked_at = EXCLUDED.terms_checked_at,
  terms_notes = EXCLUDED.terms_notes,
  is_active = EXCLUDED.is_active,
  metadata = COALESCE(public.sources.metadata, '{}'::jsonb) || EXCLUDED.metadata;

-- ############################################################################
-- PARTE 14/15 — 015_v2_wave5_querido_diario_official_source.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 015: ONDA 5 OFICIAL — QUERIDO DIÁRIO (OPENAPI 3.1.0)
-- (8ª API PÚBLICA OFICIAL ATIVA: 346 MUNICÍPIOS DO NORDESTE, 37 FONTES TOTAIS)
--
-- Insere / atualiza de forma idempotente a 8ª fonte pública oficial validada ao vivo
-- em 09/12/2026:
--   - source-querido-diario (https://queridodiario.ok.org.br/api — OpenAPI 3.1.0 v0.19.0,
--     17 rotas, sem API Key, CORS *, cobre 346 municípios NE preenchendo os 4 estados sem
--     TCE aberto: AL 94, MA 37, SE 30, RN 9 + BA 109, PE 27, CE 19, PB 18, PI 3).
--
-- Estratégia: 100% aditiva, idempotente e reversível (zero perda de dados legados).
-- Rollback correspondente: migrations/rollback/015_v2_wave5_querido_diario_official_source_down.sql
-- ============================================================================

INSERT INTO public.sources (
  id, slug, name, short_name, source_type, category,
  base_url, docs_url, method, status, priority, uf, esfera,
  schedule_cron, schedule_interval_minutes, terms_checked_at, terms_notes,
  is_active, metadata
) VALUES (
  'source-querido-diario',
  'querido-diario',
  'Querido Diário — API Oficial OpenAPI 3.1 (Diários Oficiais Municipais NE)',
  'Querido Diário',
  'public_api',
  'PLATAFORMA_PUBLICA',
  'https://queridodiario.ok.org.br/api',
  'https://queridodiario.ok.org.br/api/openapi.json',
  'API REST Oficial OpenAPI 3.1.0 (Open Knowledge Brasil — avisos de licitação em Diários Oficiais de 346 municípios NE, sem API Key, robô server-side)',
  'ativa',
  'P1',
  'BR',
  'M',
  '0 10,15,20 * * *',
  300,
  '2026-12-09T12:20:00Z'::timestamptz,
  'Validado ao vivo em 09/12/2026 (OpenAPI 3.1.0 v0.19.0, 17 rotas, HTTP 200, 307ms, CORS *, sem API Key): cobre 346 municípios do Nordeste — preenchendo os 4 estados sem TCE aberto (AL 94, MA 37, SE 30, RN 9) além de BA (109), PE (27), CE (19), PB (18) e PI (3); 932 diários em dez/2026 para pregão + saneamento/ambiental com PDF oficial em data.queridodiario.ok.org.br. Filtra estritamente avisos de licitação e aplica higiene LGPD (omite CPF/e-mail).',
  true,
  '{"executionMode":"server_only","corsAllowed":true,"openApiUrl":"https://queridodiario.ok.org.br/api/openapi.json"}'::jsonb
)
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  short_name = EXCLUDED.short_name,
  source_type = EXCLUDED.source_type,
  category = EXCLUDED.category,
  base_url = EXCLUDED.base_url,
  docs_url = EXCLUDED.docs_url,
  method = EXCLUDED.method,
  status = EXCLUDED.status,
  priority = EXCLUDED.priority,
  uf = EXCLUDED.uf,
  esfera = EXCLUDED.esfera,
  schedule_cron = EXCLUDED.schedule_cron,
  schedule_interval_minutes = EXCLUDED.schedule_interval_minutes,
  terms_checked_at = EXCLUDED.terms_checked_at,
  terms_notes = EXCLUDED.terms_notes,
  is_active = EXCLUDED.is_active,
  metadata = COALESCE(public.sources.metadata, '{}'::jsonb) || EXCLUDED.metadata;

-- ############################################################################
-- PARTE 15/15 — 016_v2_free_tier_optimization.sql
-- ############################################################################
-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 016: OTIMIZAÇÃO FREE-TIER SUPABASE
-- (REDUÇÃO DRÁSTICA DE EGRESS, LOG INGESTION E REALTIME MESSAGES)
--
-- Objetivo: Garantir operação sustentável dentro do Plano Gratuito do Supabase
--   - Egress <= 5 GB/mês  |  Log Ingestion <= 1 GB/mês
--   - Realtime <= 2M msgs |  Database Size <= 500 MB
--
-- O que faz (100% idempotente, aditivo e seguro):
--   1. Remove tabelas pesadas/de carga em lote (opportunities, document_vault,
--      connected_portals, access_users) da publicação supabase_realtime,
--      mantendo Realtime apenas para o chat (internal_chat_messages).
--   2. Zera raw_payload JSONB redundante em opportunities e opportunity_sources
--      (preservando raw_payload_hash SHA-256, official_url e campos estruturados).
--   3. Cria índice parcial leve para listagem de editais ativos (is_expired = false).
--   4. Cria função segura public.vellia_free_tier_maintenance() com search_path=''
--      para limpeza periódica de retenção (audit_logs > 30d, source_runs > 15d,
--      v2_alerts lidos > 30d e compactação de raw_payload JSONB sem apagar editais),
--      restrita a service_role.
--
-- Rollback correspondente: migrations/rollback/016_v2_free_tier_optimization_down.sql
-- ============================================================================

-- 1) Retirar tabelas pesadas / de bulk upsert da publicação supabase_realtime
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['opportunities', 'document_vault', 'connected_portals', 'access_users']
  LOOP
    BEGIN
      EXECUTE format('ALTER PUBLICATION supabase_realtime DROP TABLE public.%I', tbl);
    EXCEPTION
      WHEN undefined_object OR undefined_table OR object_not_in_prerequisite_state THEN
        NULL;
    END;
  END LOOP;
END $$;

-- 2) Limpar raw_payload JSONB redundante (evita trafegar e armazenar payloads brutos obesos)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunities' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunities SET raw_payload = NULL WHERE raw_payload IS NOT NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunity_sources' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunity_sources SET raw_payload = '{}'::jsonb WHERE raw_payload IS NOT NULL AND raw_payload <> '{}'::jsonb;
  END IF;
END $$;

-- 3) Índice parcial para acelerar GET /opportunities?is_expired=eq.false&order=last_updated.desc
CREATE INDEX IF NOT EXISTS idx_opportunities_active_last_updated
  ON public.opportunities (last_updated DESC)
  WHERE is_expired = false;

-- 4) Rotina idempotente de manutenção e retenção Free-Tier (restrita a service_role / postgres)
CREATE OR REPLACE FUNCTION public.vellia_free_tier_maintenance(
  p_audit_days INTEGER DEFAULT 30,
  p_runs_days INTEGER DEFAULT 15,
  p_alerts_days INTEGER DEFAULT 30,
  p_archived_opp_days INTEGER DEFAULT 60
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_deleted_audit INTEGER := 0;
  v_deleted_runs INTEGER := 0;
  v_deleted_alerts INTEGER := 0;
  v_deleted_opps INTEGER := 0;
  v_safe_audit_days INTEGER := GREATEST(7, COALESCE(p_audit_days, 30));
  v_safe_runs_days INTEGER := GREATEST(7, COALESCE(p_runs_days, 15));
  v_safe_alerts_days INTEGER := GREATEST(7, COALESCE(p_alerts_days, 30));
  v_safe_opp_days INTEGER := GREATEST(30, COALESCE(p_archived_opp_days, 60));
BEGIN
  -- Limpa logs de auditoria antigos (preservando mensagens de chat se usadas em fallback)
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DELETE FROM public.audit_logs
    WHERE COALESCE(module, '') <> 'INTERNAL_CHAT'
      AND timestamp < NOW() - make_interval(days => v_safe_audit_days);
    GET DIAGNOSTICS v_deleted_audit = ROW_COUNT;
  END IF;

  -- Limpa histórico antigo de execuções de robôs
  IF to_regclass('public.source_runs') IS NOT NULL THEN
    DELETE FROM public.source_runs
    WHERE started_at < NOW() - make_interval(days => v_safe_runs_days);
    GET DIAGNOSTICS v_deleted_runs = ROW_COUNT;
  END IF;

  -- Limpa alertas V2 já lidos/dispensados antigos
  IF to_regclass('public.v2_alerts') IS NOT NULL THEN
    DELETE FROM public.v2_alerts
    WHERE status IN ('read', 'dismissed')
      AND sent_at < NOW() - make_interval(days => v_safe_alerts_days);
    GET DIAGNOSTICS v_deleted_alerts = ROW_COUNT;
  END IF;

  -- Compacta raw_payload JSONB residual sem apagar nenhum edital legado
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'opportunities' AND column_name = 'raw_payload'
  ) THEN
    UPDATE public.opportunities
    SET raw_payload = NULL
    WHERE raw_payload IS NOT NULL
      AND COALESCE(archived_at, last_updated, NOW()) < NOW() - make_interval(days => v_safe_opp_days);
    GET DIAGNOSTICS v_deleted_opps = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'executed_at', NOW(),
    'deleted_audit_logs', v_deleted_audit,
    'deleted_source_runs', v_deleted_runs,
    'deleted_v2_alerts', v_deleted_alerts,
    'compacted_opportunities_payloads', v_deleted_opps
  );
END;
$$;

REVOKE ALL ON FUNCTION public.vellia_free_tier_maintenance(INTEGER, INTEGER, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.vellia_free_tier_maintenance(INTEGER, INTEGER, INTEGER, INTEGER) TO service_role;

COMMIT;

-- ============================================================================
-- VERIFICAÇÃO FINAL CONSOLIDADA (TODAS AS TABELAS V2 CRIADAS + BASE LEGADA)
-- ============================================================================
SELECT
  (SELECT COUNT(*) FROM public.opportunities) AS editais_legados_preservados,
  (SELECT COUNT(*) FROM public.sources) AS v2_fontes_total,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS v2_fontes_ativas,
  (SELECT COUNT(*) FROM public.buyers) AS v2_compradores,
  (SELECT COUNT(*) FROM public.opportunity_sources) AS v2_proveniencias,
  (SELECT COUNT(*) FROM public.service_taxonomy) AS v2_servicos_taxonomia,
  (SELECT COUNT(*) FROM public.private_platforms) AS v2_plataformas_privadas,
  (SELECT COUNT(*) FROM public.private_target_accounts) AS v2_alvos_privados,
  (SELECT COUNT(*) FROM public.private_invitations) AS v2_convites_privados,
  (SELECT COUNT(*) FROM public.commercial_pipeline) AS v2_itens_funil,
  (SELECT COUNT(*) FROM public.data_retention_policies) AS v2_politicas_lgpd;
