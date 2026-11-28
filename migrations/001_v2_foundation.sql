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
UPDATE public.opportunities
SET
  canonical_key = COALESCE(canonical_key, NULLIF(id_pncp, ''), id),
  value_status = CASE
    WHEN COALESCE(estimated_value, '') ILIKE '%sigiloso%' THEN 'sigiloso'
    WHEN COALESCE(estimated_value, '') ~ '^R\$\s*[0-9]' THEN 'estimado'
    ELSE 'nao_informado'
  END
WHERE canonical_key IS NULL;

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
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.buyers;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.source_runs;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Verificação final
SELECT
  (SELECT COUNT(*) FROM public.sources) AS total_sources,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS sources_ativas,
  (SELECT COUNT(*) FROM public.buyers) AS total_buyers,
  (SELECT COUNT(*) FROM public.buyer_sources) AS total_vinculos,
  (SELECT COUNT(*) FROM public.opportunity_sources) AS total_proveniencias;
