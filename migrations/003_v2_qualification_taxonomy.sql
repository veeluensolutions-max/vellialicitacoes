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

SELECT COUNT(*) AS total_servicos_taxonomia FROM public.service_taxonomy;
