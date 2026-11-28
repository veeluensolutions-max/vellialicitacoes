-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 002 (FASE 2)
-- Reverte source_cursors e devolve source-comprasgov para 'a_validar'.
-- NÃO apaga oportunidades, compradores, proveniência nem dados da Fase 1.
-- ============================================================================

DROP POLICY IF EXISTS "vellia_source_cursors_rw" ON public.source_cursors;
DROP TRIGGER IF EXISTS trg_source_cursors_updated_at ON public.source_cursors;
DROP TABLE IF EXISTS public.source_cursors;

UPDATE public.sources
SET
  base_url = 'https://www.gov.br/compras/pt-br',
  docs_url = 'https://www.gov.br/compras/pt-br/cidadao/portal-de-dados-abertos/documentacao-interativa-da-api-de-dados-abertos',
  method = 'API Dados Abertos (a validar conector direto na Fase 2; hoje coberto via PNCP)',
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL,
  metadata = COALESCE(metadata, '{}'::jsonb) - 'executionMode' - 'corsAllowed' - 'openApiUrl' - 'validatedEndpoints' - 'validationDate'
WHERE id = 'source-comprasgov';
