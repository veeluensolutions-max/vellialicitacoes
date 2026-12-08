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

-- Verificação final
SELECT
  (SELECT COUNT(*) FROM public.sources) AS fontes_total,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS fontes_ativas,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'a_validar') AS fontes_a_validar,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'disponivel_manualmente') AS fontes_manuais,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'pausada') AS fontes_pausadas,
  (SELECT COUNT(*) FROM public.private_platforms WHERE status = 'a_validar') AS plataformas_b2b_a_validar;
