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

-- Verificação final
SELECT
  (SELECT COUNT(*) FROM public.sources) AS fontes_total,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS fontes_ativas,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'a_validar') AS fontes_a_validar;
