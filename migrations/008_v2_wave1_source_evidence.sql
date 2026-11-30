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

SELECT
  id,
  short_name,
  status,
  is_active,
  terms_checked_at
FROM public.sources
ORDER BY is_active DESC, status ASC, short_name ASC;
