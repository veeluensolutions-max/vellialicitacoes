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

-- Verificação final
SELECT
  status,
  COUNT(*) AS total
FROM public.sources
GROUP BY status
ORDER BY status;
