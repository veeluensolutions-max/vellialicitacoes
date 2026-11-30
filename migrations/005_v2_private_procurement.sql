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

SELECT
  (SELECT COUNT(*) FROM public.private_platforms) AS total_plataformas_privadas,
  (SELECT COUNT(*) FROM public.private_invitations) AS total_convites;
