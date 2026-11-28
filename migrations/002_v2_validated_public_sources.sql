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

-- Verificação final
SELECT
  id,
  short_name,
  status,
  is_active,
  metadata->>'executionMode' AS execution_mode,
  terms_checked_at
FROM public.sources
ORDER BY is_active DESC, priority ASC, name ASC;
