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

-- Verificação final
SELECT
  (SELECT COUNT(*) FROM public.sources) AS fontes_total,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS fontes_ativas,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'a_validar') AS fontes_a_validar;
