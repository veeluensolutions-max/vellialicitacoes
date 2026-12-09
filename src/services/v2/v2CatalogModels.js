/**
 * VELLIA LICITAÇÕES V2 — MODELOS CANÔNICOS DO CATÁLOGO DE FONTES E COMPRADORES (FASE 1)
 * Espelha fielmente a migração SQL migrations/001_v2_foundation.sql.
 * Regra de honestidade técnica: apenas PNCP inicia como 'ativa'; todas as demais fontes
 * iniciam como 'a_validar' ou 'disponivel_manualmente' até validação oficial na Fase 2/5.
 */

export const SOURCE_STATUS = Object.freeze({
  A_VALIDAR: 'a_validar',
  DISPONIVEL_MANUALMENTE: 'disponivel_manualmente',
  AUTORIZADA: 'autorizada',
  EM_TESTE: 'em_teste',
  ATIVA: 'ativa',
  DEGRADADA: 'degradada',
  BLOQUEADA: 'bloqueada',
  PAUSADA: 'pausada',
  DESCONTINUADA: 'descontinuada'
});

export const SOURCE_STATUS_META = Object.freeze({
  a_validar: { label: 'A validar', tagClass: 'v-tag-warning', dotColor: 'var(--status-warning)' },
  disponivel_manualmente: { label: 'Disponível manualmente', tagClass: 'v-tag-info', dotColor: 'var(--status-info)' },
  autorizada: { label: 'Autorizada', tagClass: 'v-tag-info', dotColor: 'var(--status-info)' },
  em_teste: { label: 'Em teste', tagClass: 'v-tag-warning', dotColor: 'var(--status-warning)' },
  ativa: { label: 'Ativa', tagClass: 'v-tag-success', dotColor: 'var(--status-success)' },
  degradada: { label: 'Degradada', tagClass: 'v-tag-warning', dotColor: 'var(--status-warning)' },
  bloqueada: { label: 'Bloqueada', tagClass: 'v-tag-danger', dotColor: 'var(--status-danger)' },
  pausada: { label: 'Pausada', tagClass: '', dotColor: 'var(--text-light)' },
  descontinuada: { label: 'Descontinuada', tagClass: '', dotColor: 'var(--text-light)' }
});

/**
 * Estados de integração que podem ser ajustados pelo gestor no console.
 * O estado 'ativa' exige evidência de adaptador validado (VALIDATED_PUBLIC_SOURCE_IDS).
 */
export const CONSOLE_EDITABLE_SOURCE_STATUSES = Object.freeze([
  SOURCE_STATUS.A_VALIDAR,
  SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
  SOURCE_STATUS.AUTORIZADA,
  SOURCE_STATUS.EM_TESTE,
  SOURCE_STATUS.DEGRADADA,
  SOURCE_STATUS.BLOQUEADA,
  SOURCE_STATUS.PAUSADA,
  SOURCE_STATUS.DESCONTINUADA
]);

export function createDefaultCompanyHomologation(baseStatus = 'alvo_identificado') {
  const safe = baseStatus && baseStatus in SUPPLIER_STATUS_META ? baseStatus : 'alvo_identificado';
  return {
    'excelencia-ambiental': safe,
    'veeluen-solutions': safe
  };
}

export const SOURCE_TYPE_META = Object.freeze({
  public_api: { label: 'API Pública Oficial', tagClass: 'v-tag-success' },
  public_portal: { label: 'Portal Público / Disputa', tagClass: 'v-tag-info' },
  private_platform: { label: 'Plataforma Privada B2B', tagClass: 'v-tag-warning' },
  manual: { label: 'Fluxo Manual', tagClass: '' }
});

export const BUYER_SEGMENT_META = Object.freeze({
  SANEAMENTO_PUBLICO: { label: 'Saneamento Público', tagClass: 'v-tag-info' },
  SANEAMENTO_PRIVADO: { label: 'Saneamento Privado', tagClass: 'v-tag-warning' },
  PREFEITURA_SAAE: { label: 'Prefeitura / SAAE', tagClass: 'v-tag-success' },
  ENERGIA_GAS: { label: 'Energia & Gás', tagClass: 'v-tag-warning' },
  INDUSTRIA: { label: 'Indústria', tagClass: '' },
  PORTOS_INFRA: { label: 'Portos & Infraestrutura', tagClass: 'v-tag-info' },
  SUCROENERGIA: { label: 'Sucroenergia', tagClass: '' },
  ORGAO_PUBLICO: { label: 'Órgão Público', tagClass: '' }
});

export const SUPPLIER_STATUS_META = Object.freeze({
  alvo_identificado: { label: 'Alvo identificado', tagClass: '' },
  cadastro_solicitado: { label: 'Cadastro solicitado', tagClass: 'v-tag-info' },
  documentos_enviados: { label: 'Documentos enviados', tagClass: 'v-tag-info' },
  homologacao_pendente: { label: 'Homologação pendente', tagClass: 'v-tag-warning' },
  homologado: { label: 'Homologado', tagClass: 'v-tag-success' },
  nao_aplicavel: { label: 'Acesso público direto', tagClass: 'v-tag-success' },
  bloqueado: { label: 'Bloqueado / Restrito', tagClass: 'v-tag-danger' }
});

export const OPPORTUNITY_KIND = Object.freeze({
  EDITAL: 'EDITAL',
  DISPENSA: 'DISPENSA',
  COTACAO: 'COTACAO',
  CONVITE: 'CONVITE',
  PCA: 'PCA',
  CONTRATO: 'CONTRATO',
  ALVO: 'ALVO'
});

export const VALUE_STATUS = Object.freeze({
  SIGILOSO: 'sigiloso',
  NAO_INFORMADO: 'nao_informado',
  ESTIMADO: 'estimado',
  CONTRATADO: 'contratado',
  PROPOSTO: 'proposto'
});

/**
 * Catálogo canônico de FONTES/CONECTORES após auditorias oficiais (Ondas 1–2, PB, TCEs NE e Plataformas B2B):
 * - 5 APIs públicas oficiais validadas em produção (`ativa`): PNCP, Compras.gov.br, Dados Abertos PB, TCE-PE e TCE-CE.
 * - 28 portais públicos/estaduais e plataformas B2B auditados sem API aberta (`disponivel_manualmente`, isActive: false).
 * - 1 plataforma vertical hospitalar auditada com baixa aderência ao core ambiental (`pausada`, isActive: false: Bionexo).
 * - 0 fontes pendentes em `a_validar`.
 */
export const CANONICAL_V2_SOURCES = Object.freeze([
  {
    id: 'source-pncp',
    slug: 'pncp',
    name: 'PNCP — Portal Nacional de Contratações Públicas',
    shortName: 'PNCP',
    sourceType: 'public_api',
    category: 'API_PUBLICA_NACIONAL',
    baseUrl: 'https://pncp.gov.br/api/consulta/v1',
    docsUrl: 'https://pncp.gov.br/api/consulta/swagger-ui/index.html',
    openApiUrl: 'https://pncp.gov.br/api/consulta/v3/api-docs',
    method: 'API pública oficial REST v1 (OpenAPI 3.1.0, CORS liberado, sem API Key)',
    executionMode: 'browser_and_server',
    corsAllowed: true,
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'BR',
    esfera: 'ALL',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    termsCheckedAt: '2026-11-28T14:22:37Z',
    termsNotes: 'Validado em 2026-11-28 via OpenAPI oficial (HTTP 200), /api/consulta/v1/contratacoes/publicacao (HTTP 200, CORS *), /contratacoes/proposta (HTTP 204 vazio) e /api/pncp/v1/.../arquivos (HTTP 200).'
  },
  {
    id: 'source-comprasgov',
    slug: 'comprasgov',
    name: 'Compras.gov.br (Dados Abertos MGI)',
    shortName: 'Compras.gov.br',
    sourceType: 'public_api',
    category: 'API_PUBLICA_FEDERAL',
    baseUrl: 'https://dadosabertos.compras.gov.br',
    docsUrl: 'https://dadosabertos.compras.gov.br/swagger-ui/index.html',
    openApiUrl: 'https://dadosabertos.compras.gov.br/v3/api-docs',
    method: 'API Dados Abertos MGI REST (OpenAPI 3.1.0, sem API Key, execução server-side por ausência de CORS)',
    executionMode: 'server_only',
    corsAllowed: false,
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'BR',
    esfera: 'F',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    termsCheckedAt: '2026-12-07T11:35:00Z',
    termsNotes: 'Validado em 2026-12-07 (OpenAPI 3.1.0, HTTP 200): /modulo-contratacoes/1_consultarContratacoes_PNCP_14133 (SIASG mod 5=Pregão Eletrônico, 3=Concorrência, 6=Dispensa, 7=Inexigibilidade + filtro objetoCompra), /modulo-arp/1.2_consultarARP_FimVigencia (HTTP 200), /modulo-contratos/1.2_consultarContratos_FimVigencia (HTTP 200 com codigoOrgao), /modulo-pgc/1_consultarPgcDetalhe (CNPJ 14d) e 2_consultarPgcDetalheCatalogo (tipo=Servico + CATSER 941/942/943/949/835/833). Módulo legado retornou total=0 em 2026 (não ativado). CORS ausente: executa apenas no robô server-side.'
  },
  {
    id: 'source-pe-integrado',
    slug: 'pe-integrado',
    name: 'PE-Integrado (Governo de Pernambuco)',
    shortName: 'PE-Integrado',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://www.peintegrado.pe.gov.br/portal/',
    docsUrl: 'https://www.peintegrado.pe.gov.br/portal/Pages/CadastroFornecedor.aspx',
    method: 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (UF=PE) e estatais/municípios via TCE-PE',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'PE',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: portal web HTTP 200 com challenge/CAPTCHA e sem API REST pública para fornecedores. Proibido scraping/bypass; processos Lei 14.133 de PE são cobertos via PNCP oficial + TCE-PE + acesso humano.'
  },
  {
    id: 'source-tce-pe',
    slug: 'tce-pe',
    name: 'TCE-PE — Dados Abertos (RemessaTCEPE / Tome Conta)',
    shortName: 'TCE-PE',
    sourceType: 'public_api',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://sistemas.tcepe.tc.br/DadosAbertos',
    docsUrl: 'https://sistemas.tcepe.tc.br/DadosAbertos/',
    openApiUrl: null,
    method: 'API pública oficial REST !json (RemessaTCEPE, ISO-8859-1, sem API Key, execução server-side por ausência de CORS)',
    executionMode: 'server_only',
    corsAllowed: false,
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'PE',
    esfera: 'ALL',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    termsCheckedAt: '2026-12-07T17:02:00Z',
    termsNotes: 'Validado ao vivo em 07/12/2026 (https://sistemas.tcepe.tc.br/DadosAbertos/, HTTP 200, ISO-8859-1): Remessa_ProcessoContratacao!json (estagioId=2 Em andamento + dataPublicacao diária para todo PE), Remessa_ProcessoContratacaoDocumento!json (LinkDownload do edital), Remessa_ProcessoContratacaoOrcamento!json e Remessa_InstrumentoJuridico!json (Contratos e ARPs em execução com Objeto completo e DataFimVigencia atualizada). Cobre estatais Lei 13.303 fora do PNCP: COMPESA (UJ=802, 231 processos / 86 em andamento / 381 contratos 2026), SUAPE (UJ=1041, 104 / 19 / 68), Copergás (UJ=801, 103), Porto do Recife (UJ=809, 6), CPRH, SEMAS, SRHS, SESAN, EMLURB e 185 municípios PE. CORS ausente: executa apenas no robô server-side.'
  },
  {
    id: 'source-portal-compras-publicas',
    slug: 'portal-compras-publicas',
    name: 'Portal de Compras Públicas',
    shortName: 'Compras Públicas',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://www.portaldecompraspublicas.com.br',
    docsUrl: null,
    method: 'Cobertura automatizada legal via PNCP oficial (linkSistemaOrigem) + consulta manual no portal',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: HTTP 200; integração ativa com PNCP comprovada ao vivo em linkSistemaOrigem (www.portaldecompraspublicas.com.br). Sem API pública aberta para scraping direto.'
  },
  {
    id: 'source-bll-compras',
    slug: 'bll-compras',
    name: 'BLL Compras (Bolsa de Licitações e Leilões)',
    shortName: 'BLL Compras',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://bll.org.br',
    docsUrl: null,
    method: 'Fluxo manual + cobertura de editais Lei 14.133 via PNCP oficial (robots.txt proíbe coleta direta)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: HTTP 200, porém robots.txt declara explicitamente Disallow: / para *. Coleta direta proibida; monitorar exclusivamente via API oficial do PNCP e acesso humano.'
  },
  {
    id: 'source-bnc-compras',
    slug: 'bnc-compras',
    name: 'BNC — Bolsa Nacional de Compras',
    shortName: 'BNC Compras',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://bnccompras.com',
    docsUrl: null,
    method: 'Fluxo manual (exige login humano) + cobertura Lei 14.133 via PNCP oficial',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: redireciona para /Home/Login com challenge/CAPTCHA. Proibido login automatizado ou bypass; acompanhar via PNCP oficial e acesso humano.'
  },
  {
    id: 'source-licitanet',
    slug: 'licitanet',
    name: 'Licitanet — Licitações Eletrônicas',
    shortName: 'Licitanet',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://licitanet.com.br',
    docsUrl: null,
    method: 'Fluxo manual + cobertura Lei 14.133 via PNCP oficial (acesso automatizado direto bloqueado HTTP 403)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: retorna HTTP 403 Forbidden na raiz e em robots.txt. Proibido contorno de WAF; monitorar via PNCP oficial e acesso humano.'
  },
  {
    id: 'source-licitar-digital',
    slug: 'licitar-digital',
    name: 'Licitar Digital',
    shortName: 'Licitar Digital',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://licitardigital.com.br',
    docsUrl: null,
    method: 'Fluxo manual + cobertura Lei 14.133 via PNCP oficial (WAF/HTTP 403 em coleta direta)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: retorna HTTP 403 com challenge/WAF. Proibido contorno; monitorar via PNCP oficial e acesso humano.'
  },
  {
    id: 'source-licitacoes-e-bb',
    slug: 'licitacoes-e-bb',
    name: 'Licitações-e (Banco do Brasil)',
    shortName: 'Licitações-e (BB)',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://www.licitacoes-e.com.br',
    docsUrl: null,
    method: 'Consulta manual no portal + cruzamento via PNCP oficial (sem API pública aberta documentada)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'ALL',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: SPA sem API REST pública aberta documentada (HTTP 200/404 intermitente na raiz). Usar consulta humana e cruzamento via PNCP para órgãos Lei 14.133.'
  },
  {
    id: 'source-petronect',
    slug: 'petronect',
    name: 'Petronect (Grupo Petrobras)',
    shortName: 'Petronect',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_ESTATAL',
    baseUrl: 'https://www.petronect.com.br/irj/portal/anonymous',
    docsUrl: 'https://www.minhapetronect.com.br',
    method: 'Área Pública manual; integração automática somente mediante credencial oficial da API Store Petronect',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: redireciona para /irj/portal/anonymous (HTTP 200). Existe API Store oficial em minhapetronect.com.br condicionada a conta fornecedor ativa e credenciais autorizadas.'
  },
  {
    id: 'source-ariba',
    slug: 'sap-ariba',
    name: 'SAP Business Network / Ariba',
    shortName: 'SAP Ariba',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://www.ariba.com',
    docsUrl: null,
    method: 'Conta fornecedor / relacionamento comprador (fluxo manual)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsNotes: '1ª onda V2 — plataforma privada B2B; gestão manual e convites autorizados.'
  },
  {
    id: 'source-mercado-eletronico',
    slug: 'mercado-eletronico',
    name: 'Mercado Eletrônico',
    shortName: 'Mercado Eletrônico',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://www.me.com.br',
    docsUrl: null,
    method: 'Cadastro de fornecedor e convites autorizados (fluxo manual)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsNotes: '1ª onda V2 — plataforma privada B2B.'
  },
  {
    id: 'source-coupa',
    slug: 'coupa',
    name: 'Coupa Supplier Portal',
    shortName: 'Coupa',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://supplier.coupa.com',
    docsUrl: null,
    method: 'Convite do comprador / relacionamento (fluxo manual)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsNotes: '1ª onda V2 — plataforma privada B2B.'
  },
  {
    id: 'source-websupply',
    slug: 'websupply',
    name: 'Websupply',
    shortName: 'Websupply',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://www.websupply.com.br/',
    docsUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor',
    method: 'Cadastro manual de fornecedor + convites autorizados (ComprasNeo/Websupply + GoSupply; sem API pública aberta)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-07T19:25:00Z',
    termsNotes: 'Auditado ao vivo em 07/12/2026: websupply.com.br (HTTP 200, 686ms, robots.txt 200) e comprasneo.neoenergia.com/acesso/ (HTTP 200, 1471ms, title="Websupply") confirmam uso vigente pela Neoenergia/Termopernambuco (complementado por GoSupply em portal.mygosupply.com para qualificação ESG/financeira). Sem API pública aberta para descoberta de RFQs; proibido login automatizado.'
  },
  // --- PLATAFORMAS PRIVADAS B2B ADICIONAIS (SEÇÃO 5 — AUDITADAS EM 07/12/2026) ---
  {
    id: 'source-nimbi',
    slug: 'nimbi',
    name: 'Nimbi — Plataforma de Compras B2B',
    shortName: 'Nimbi',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://nimbi.com.br/',
    docsUrl: null,
    method: 'Cadastro manual de fornecedor e convites autorizados (API REST B2B exige ClientAPI_ID/ClientAPI_Key ou OAuth 2.0 contratual)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-07T19:25:00Z',
    termsNotes: 'Auditado ao vivo em 07/12/2026: nimbi.com.br (HTTP 200, 982ms, robots.txt 200). Endpoint oficial api001.nimbi.com.br/API/rest/ConnectivityTest/v1/TestConnectivity retornou HTTP 400 JSON exigindo headers ClientAPI_ID e ClientAPI_Key (suporta também OAuth 2.0 Client Credentials em /oauth/rest/token/v1). Sem feed público anônimo; operar manualmente até eventual credencial oficial de fornecedor homologado.'
  },
  {
    id: 'source-bionexo',
    slug: 'bionexo',
    name: 'Bionexo',
    shortName: 'Bionexo',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://bionexo.com/',
    docsUrl: null,
    method: 'Marketplace vertical hospitalar/saúde — pausado por baixa aderência ao core ambiental/saneamento (uso sob demanda se houver convite)',
    status: SOURCE_STATUS.PAUSADA,
    priority: 'P3',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-07T19:25:00Z',
    termsNotes: 'Auditado ao vivo em 07/12/2026: bionexo.com (HTTP 200, 756ms, title="Bionexo Tasy - Sistema Hospitalar Integrado"; bionexo.com.br retorna HTTP 404). Marketplace especializado em medicamentos, materiais médicos e OPME com exigência sanitária (ANVISA/AFE) e API privada integrada a ERPs hospitalares (Tasy/MV/SAP). Pausada por baixa aderência direta à Excelência Ambiental e Veeluen Solutions; reativar manualmente apenas mediante convite direto de rede hospitalar.'
  },
  {
    id: 'source-oracle-supplier',
    slug: 'oracle-supplier-portal',
    name: 'Oracle Supplier Portal',
    shortName: 'Oracle Supplier',
    sourceType: 'private_platform',
    category: 'PLATAFORMA_PRIVADA',
    baseUrl: 'https://www.oracle.com',
    docsUrl: 'https://docs.oracle.com/en/cloud/saas/procurement/26d/fapra/index.html',
    method: 'Instância dedicada (pod) por comprador via OCI IAM/IDCS; acesso humano obrigatório (sem diretório público global)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P3',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-07T19:25:00Z',
    termsNotes: 'Auditado ao vivo em 07/12/2026: documentação oficial Oracle Fusion Cloud Procurement REST API 26D (HTTP 200, 795ms) confirma arquitetura multi-tenant isolada por comprador (<instance>.fa.<region>.oraclecloud.com/fscmRestApi/resources/11.13.18.05/) exigindo OAuth 2.0 (OCI IAM/IDCS) ou JWT Assertion vinculado a usuário fornecedor provisionado no pod do comprador, com MFA/WAF frequentes. Proibido login automatizado; operar manualmente.'
  },
  // --- PORTAIS PÚBLICOS DA 2ª ONDA E EXPANSÃO (AUDITADOS EM 01/12/2026) ---
  {
    id: 'source-bbmnet',
    slug: 'bbmnet',
    name: 'BBMNET Licitações',
    shortName: 'BBMNET',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://bbmnet.com.br/',
    docsUrl: null,
    method: 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (linkSistemaOrigem)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: bbmnetlicitacoes.com.br redireciona (HTTP 200, 1617ms) para https://bbmnet.com.br/ (robots.txt 200, sem OpenAPI aberto para fornecedores). Monitorar via PNCP + acesso manual.'
  },
  {
    id: 'source-compras-br',
    slug: 'compras-br',
    name: 'Compras BR',
    shortName: 'Compras BR',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://comprasbr.com.br/',
    docsUrl: null,
    method: 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (linkSistemaOrigem)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: HTTP 200 (622ms), robots.txt 200, sem API REST aberta para fornecedores. Monitorar via PNCP oficial + acesso humano.'
  },
  {
    id: 'source-licita-mais-brasil',
    slug: 'licita-mais-brasil',
    name: 'Licita Mais Brasil',
    shortName: 'Licita Mais Brasil',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://licitamaisbrasil.com.br/',
    docsUrl: null,
    method: 'Fluxo manual no portal + cobertura Lei 14.133 via PNCP oficial',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: site oficial confirmado em https://licitamaisbrasil.com.br/ (HTTP 200, 784ms, robots.txt 200, sem OpenAPI público). Monitorar via PNCP + acesso manual.'
  },
  {
    id: 'source-licitacoes-caixa',
    slug: 'licitacoes-caixa',
    name: 'Licitações Caixa (Caixa Econômica Federal)',
    shortName: 'Licitações Caixa',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_ESTATAL',
    baseUrl: 'https://licitacoes.caixa.gov.br/',
    docsUrl: null,
    method: 'Consulta humana direta no portal (Radware Bot Manager ativo — proibido bypass)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'F',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: redireciona para Radware Bot Manager (validate.perfdrive.com). Proibido contorno de anti-bot; operar exclusivamente por consulta humana e cruzamento PNCP.'
  },
  {
    id: 'source-sistema-s',
    slug: 'sistema-s',
    name: 'Sistema S (SESI / SENAI / SESC / SENAC)',
    shortName: 'Sistema S',
    sourceType: 'public_portal',
    category: 'PORTAL_INSTITUCIONAL',
    baseUrl: 'https://www.portaldaindustria.com.br/',
    docsUrl: null,
    method: 'Consulta institucional manual nos portais regionais (regulamento próprio fora da Lei 14.133)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BR',
    esfera: 'ALL',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: entidades descentralizadas com regulamento próprio (portaldaindustria.com.br timeout 14s na sonda). Parte dos certames ocorre em Portal de Compras Públicas/Licitar Digital; manter fluxo manual.'
  },
  {
    id: 'source-m2a-compras',
    slug: 'm2a-compras',
    name: 'M2A Compras',
    shortName: 'M2A Compras',
    sourceType: 'public_portal',
    category: 'PLATAFORMA_DISPUTA',
    baseUrl: 'https://compras.m2atecnologia.com.br/',
    docsUrl: null,
    method: 'Fluxo manual + cobertura de editais Lei 14.133 via PNCP oficial',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P3',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: portal oficial localizado em https://compras.m2atecnologia.com.br/ (HTTP 200, 382ms, sem API pública documentada). Monitorar via PNCP + acesso manual.'
  },
  {
    id: 'source-pregao-banrisul',
    slug: 'pregao-banrisul',
    name: 'Pregão Banrisul (Compras RS)',
    shortName: 'Pregão Banrisul',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://pregaobanrisul.com.br/',
    docsUrl: null,
    method: 'Cobertura automatizada legal via PNCP oficial (comprovado em linkSistemaOrigem) + acesso manual',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P3',
    uf: 'RS',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://pregaobanrisul.com.br/ (HTTP 200, 473ms, robots.txt 200) e presença comprovada ao vivo no PNCP (9/50 registros na Onda 1). Monitorar via PNCP + acesso manual.'
  },
  // --- PORTAIS ESTADUAIS DO NORDESTE (AUDITADOS EM 01/12/2026) ---
  {
    id: 'source-portal-estadual-al',
    slug: 'portal-estadual-al',
    name: 'Portal Estadual de Compras — Alagoas (AL)',
    shortName: 'Compras AL',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://transparencia.al.gov.br/',
    docsUrl: null,
    method: 'Cobertura via APIs oficiais Compras.gov.br e PNCP (UF=AL) + consulta manual de transparência',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'AL',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://transparencia.al.gov.br/ (HTTP 200, 454ms). O Estado adota Compras.gov.br e PNCP para certames Lei 14.133; cobertura automatizada via APIs oficiais + consulta manual.'
  },
  {
    id: 'source-portal-estadual-pb',
    slug: 'portal-estadual-pb',
    name: 'Dados Abertos Paraíba — Compras PB (CODATA)',
    shortName: 'Compras PB',
    sourceType: 'public_api',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://api.dados.pb.gov.br/api/v1',
    docsUrl: 'https://api.dados.pb.gov.br/swagger/',
    openApiUrl: 'https://api.dados.pb.gov.br/api/v1/swagger.json',
    method: 'API pública oficial Swagger 2.0 (CODATA/PB, sem API Key, execução server-side por ausência de CORS) + cadastro SEAD e-Fornecedor',
    executionMode: 'server_only',
    corsAllowed: false,
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'PB',
    esfera: 'E',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    termsCheckedAt: '2026-12-07T12:48:00Z',
    termsNotes: 'Validado ao vivo em 07/12/2026 via Swagger 2.0 oficial v2.0.0 (https://api.dados.pb.gov.br/api/v1/swagger.json, HTTP 200, 39 rotas): /compras/contratacoes (2.641 em 2026, ~41% sem urlPncp incl. Porto de Cabedelo/DOCAS 8/8 Lei 13.303), /compras/contratos (282 CAGEPA), /compras/ata_registro_preco (2.387) e /compras/plano_anual_contratacao (4.214 SERVICO). Filtros vazios retornam HTTP 404 JSON. Deduplicação 1:1 com PNCP via urlPncp. CORS ausente: executa apenas no robô server-side. Cadastro estadual: https://segc.sead.pb.gov.br/efornecedor/.'
  },
  {
    id: 'source-portal-estadual-rn',
    slug: 'portal-estadual-rn',
    name: 'Portal Estadual de Compras — Rio Grande do Norte (RN)',
    shortName: 'Compras RN',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://www.compras.rn.gov.br/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=RN) + consulta manual no Compras RN',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'RN',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://www.compras.rn.gov.br/ (HTTP 200, 1038ms, robots.txt 200, sem OpenAPI público). Monitorar via PNCP (UF=RN) + acesso manual.'
  },
  {
    id: 'source-portal-estadual-ce',
    slug: 'portal-estadual-ce',
    name: 'Portal Estadual de Compras — Ceará (CE)',
    shortName: 'Compras CE',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://www.ce.gov.br/portalcompras/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=CE) + consulta humana no navegador (cadeia TLS incompleta no servidor)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'CE',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://www.ce.gov.br/portalcompras/ retornou UNABLE_TO_VERIFY_LEAF_SIGNATURE (cadeia TLS incompleta — proibido desabilitar verificação TLS). Monitorar via PNCP (UF=CE), TCE-CE SIM (contratos municipais) e acesso manual.'
  },
  {
    id: 'source-tce-ce',
    slug: 'tce-ce',
    name: 'TCE-CE — Dados Abertos SIM 1.0 (Radar de Contratos CE)',
    shortName: 'TCE-CE',
    sourceType: 'public_api',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://api.tce.ce.gov.br/index.php/sim/1_0',
    docsUrl: 'https://municipios-licitacoes.tce.ce.gov.br',
    openApiUrl: null,
    method: 'API pública oficial REST .json (SIM 1.0, robots.txt aberto, sem API Key, execução server-side por ausência de CORS) — Radar Futuro de contratos municipais',
    executionMode: 'server_only',
    corsAllowed: false,
    status: SOURCE_STATUS.ATIVA,
    priority: 'P2',
    uf: 'CE',
    esfera: 'M',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    termsCheckedAt: '2026-12-07T19:01:00Z',
    termsNotes: 'Validado ao vivo em 07/12/2026 (https://api.tce.ce.gov.br/index.php/sim/1_0, robots.txt aberto): municipios.json (184 municípios) e contratos.json (Fortaleza 057: 2.988 contratos, Sobral 162: 2.279, Juazeiro 094: 1.444, Maracanaú 099: 1.312, Caucaia 043: 1.007, São Gonçalo do Amarante/Pecém 157: 784). Defasagem contábil mensal (~38d): utilizado exclusivamente no Radar Futuro (public_contracts) com descarte obrigatório de cpf_gestor (LGPD). CORS ausente: executa apenas no robô server-side.'
  },
  {
    id: 'source-portal-estadual-ba',
    slug: 'portal-estadual-ba',
    name: 'Portal Estadual de Compras — Bahia (BA)',
    shortName: 'Compras BA',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://www.comprasnet.ba.gov.br/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=BA) + consulta humana (challenge/CAPTCHA detectado)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'BA',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://www.comprasnet.ba.gov.br/ (HTTP 200, 1267ms) apresenta challenge/CAPTCHA/login. Proibido bypass; monitorar via PNCP (UF=BA) + acesso humano.'
  },
  {
    id: 'source-portal-estadual-se',
    slug: 'portal-estadual-se',
    name: 'Portal Estadual de Compras — Sergipe (SE)',
    shortName: 'Compras SE',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://comprasnet.se.gov.br/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=SE) + consulta manual no ComprasNet.SE',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'SE',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://comprasnet.se.gov.br/ (HTTP 200, 589ms, sem API pública aberta). Monitorar via PNCP (UF=SE) + acesso manual.'
  },
  {
    id: 'source-portal-estadual-pi',
    slug: 'portal-estadual-pi',
    name: 'Portal Estadual de Compras — Piauí (PI)',
    shortName: 'Compras PI',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://centraldecompras.sead.pi.gov.br/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=PI) + consulta manual na Central de Compras SEAD-PI',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'PI',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: https://centraldecompras.sead.pi.gov.br/ (HTTP 200, 1485ms, robots.txt 200, sem OpenAPI público). Monitorar via PNCP (UF=PI) + TCE-PI (MURALIC/MURALCON) + acesso manual.'
  },
  {
    id: 'source-tce-pi',
    slug: 'tce-pi',
    name: 'TCE-PI — API Oficial MURALIC & MURALCON (Piauí)',
    shortName: 'TCE-PI',
    sourceType: 'public_api',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://sistemas.tce.pi.gov.br/muralic/api',
    docsUrl: 'https://sistemas.tce.pi.gov.br/muralic/api/swagger.json',
    method: 'API REST Oficial Swagger 2.0 (MURALIC v3.0.0 editais + MURALCON v3.0.1 contratos vigentes — robô server-side)',
    status: SOURCE_STATUS.ATIVA,
    priority: 'P2',
    uf: 'PI',
    esfera: 'ALL',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    executionMode: 'server_only',
    corsAllowed: true,
    openApiUrl: 'https://sistemas.tce.pi.gov.br/muralic/api/swagger.json',
    termsCheckedAt: '2026-12-08T13:38:00Z',
    termsNotes: 'Validado ao vivo em 08/12/2026 (https://sistemas.tce.pi.gov.br/muralic/api/swagger.json e /muralcon/api/swagger.json, HTTP 200, 224-232ms, CORS *, robots.txt libera /muralic/api e /muralcon/api): cobre 999 UGs estaduais e municipais do Piauí em tempo real (editais abertos com anexos + contratos vigentes no Radar Futuro), com normalização HTTPS estrita e remoção de CPF/contatos pessoais (LGPD).'
  },
  {
    id: 'source-tcm-ba',
    slug: 'tcm-ba',
    name: 'TCM-BA — API Oficial Portal TCM (Municípios da Bahia)',
    shortName: 'TCM-BA',
    sourceType: 'public_api',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://portaltcm-api.tcm.ba.gov.br',
    docsUrl: 'https://portaltcm-api.tcm.ba.gov.br/v3/api-docs',
    method: 'API REST Oficial OpenAPI 3.1.0 (Portal TCM — editais municipais de 417 municípios BA, sem API Key, robô server-side)',
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'BA',
    esfera: 'M',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    executionMode: 'server_only',
    corsAllowed: false,
    openApiUrl: 'https://portaltcm-api.tcm.ba.gov.br/v3/api-docs',
    termsCheckedAt: '2026-12-08T14:43:00Z',
    termsNotes: 'Validado ao vivo em 08/12/2026 (OpenAPI 3.1.0, 111 rotas, sec=false, HTTP 200, 569-844ms, robots.txt sem Disallow): /api/licitacao/editais cobre 1.105 unidades jurisdicionadas dos 417 municípios BA (Salvador 334, Camaçari 69, Feira de Santana 129, LIMPURB 928, EMASA Itabuna 967, SAAE Juazeiro 855, SAAE Alagoinhas 831); 161 editais nov-dez/2026 nos 16 polos. Uma entidade por chamada; sem CORS (server-only); respeita stEditalSigiloso e remove nmUsuarioSGBD.'
  },
  {
    id: 'source-querido-diario',
    slug: 'querido-diario',
    name: 'Querido Diário — API Oficial OpenAPI 3.1 (Diários Oficiais Municipais NE)',
    shortName: 'Querido Diário',
    sourceType: 'public_api',
    category: 'PLATAFORMA_PUBLICA',
    baseUrl: 'https://queridodiario.ok.org.br/api',
    docsUrl: 'https://queridodiario.ok.org.br/api/openapi.json',
    method: 'API REST Oficial OpenAPI 3.1.0 (Open Knowledge Brasil — avisos de licitação em Diários Oficiais de 346 municípios NE, sem API Key, robô server-side)',
    status: SOURCE_STATUS.ATIVA,
    priority: 'P1',
    uf: 'BR',
    esfera: 'M',
    scheduleCron: '0 10,15,20 * * *',
    scheduleIntervalMinutes: 300,
    isActive: true,
    executionMode: 'server_only',
    corsAllowed: true,
    openApiUrl: 'https://queridodiario.ok.org.br/api/openapi.json',
    termsCheckedAt: '2026-12-09T12:20:00Z',
    termsNotes: 'Validado ao vivo em 09/12/2026 (OpenAPI 3.1.0 v0.19.0, 17 rotas, HTTP 200, 307ms, CORS *, sem API Key): cobre 346 municípios do Nordeste — preenchendo os 4 estados sem TCE aberto (AL 94, MA 37, SE 30, RN 9) além de BA (109), PE (27), CE (19), PB (18) e PI (3); 932 diários em dez/2026 para pregão + saneamento/ambiental com PDF oficial em data.queridodiario.ok.org.br. Filtra estritamente avisos de licitação e aplica higiene LGPD (omite CPF/e-mail).'
  },
  {
    id: 'source-portal-estadual-ma',
    slug: 'portal-estadual-ma',
    name: 'Portal Estadual de Compras — Maranhão (MA)',
    shortName: 'Compras MA',
    sourceType: 'public_portal',
    category: 'PORTAL_ESTADUAL',
    baseUrl: 'https://www.compras.ma.gov.br/portal/',
    docsUrl: null,
    method: 'Cobertura Lei 14.133 via PNCP (UF=MA) + consulta manual no Portal de Compras MA',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P2',
    uf: 'MA',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-12-01T14:11:00Z',
    termsNotes: 'Auditado em 01/12/2026: compras.ma.gov.br redireciona (HTTP 200, 2471ms) para https://www.compras.ma.gov.br/portal/ (robots.txt 200, sem API aberta). Monitorar via PNCP (UF=MA) + acesso manual.'
  }
]);

/**
 * Catálogo inicial canônico de COMPRADORES & ALVOS (separado de fontes/conectores)
 */
export const CANONICAL_V2_BUYERS = Object.freeze([
  { id: 'buyer-compesa', slug: 'compesa', legalName: 'Companhia Pernambucana de Saneamento', tradeName: 'COMPESA', groupName: 'Estado de Pernambuco', segment: 'SANEAMENTO_PUBLICO', city: 'Recife', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://servicos.compesa.com.br/licitacoes-e-contratos/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-tce-pe', 'source-pe-integrado', 'source-licitacoes-e-bb'], notes: '1ª onda V2 — cobertura direta Lei 13.303 via TCE-PE RemessaTCEPE (UJ=802, CNPJ 09.769.035/0001-64).' },
  { id: 'buyer-embasa', slug: 'embasa', legalName: 'Empresa Baiana de Águas e Saneamento S.A.', tradeName: 'EMBASA', groupName: 'Estado da Bahia', segment: 'SANEAMENTO_PUBLICO', city: 'Salvador', uf: 'BA', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-licitacoes-e-bb'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-cagece', slug: 'cagece', legalName: 'Companhia de Água e Esgoto do Ceará', tradeName: 'CAGECE', groupName: 'Estado do Ceará', segment: 'SANEAMENTO_PUBLICO', city: 'Fortaleza', uf: 'CE', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-casal', slug: 'casal', legalName: 'Companhia de Saneamento de Alagoas', tradeName: 'CASAL', groupName: 'Estado de Alagoas', segment: 'SANEAMENTO_PUBLICO', city: 'Maceió', uf: 'AL', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-caern', slug: 'caern', legalName: 'Companhia de Águas e Esgotos do Rio Grande do Norte', tradeName: 'CAERN', groupName: 'Estado do Rio Grande do Norte', segment: 'SANEAMENTO_PUBLICO', city: 'Natal', uf: 'RN', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-cagepa', slug: 'cagepa', legalName: 'Companhia de Água e Esgotos da Paraíba', tradeName: 'CAGEPA', groupName: 'Estado da Paraíba', segment: 'SANEAMENTO_PUBLICO', city: 'João Pessoa', uf: 'PB', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-portal-estadual-pb'], notes: 'Saneamento P1 Nordeste — 282 contratos validados em Dados Abertos PB (CODATA).' },
  { id: 'buyer-deso', slug: 'deso', legalName: 'Companhia de Saneamento de Sergipe', tradeName: 'DESO', groupName: 'Estado de Sergipe', segment: 'SANEAMENTO_PUBLICO', city: 'Aracaju', uf: 'SE', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Validar entidade contratante atual e concessões.' },
  { id: 'buyer-sabesp', slug: 'sabesp', legalName: 'Companhia de Saneamento Básico do Estado de São Paulo', tradeName: 'SABESP', groupName: 'SABESP', segment: 'SANEAMENTO_PUBLICO', city: 'São Paulo', uf: 'SP', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Monitorar contratos de maior porte.' },
  { id: 'buyer-copasa', slug: 'copasa', legalName: 'Companhia de Saneamento de Minas Gerais', tradeName: 'COPASA', groupName: 'Estado de Minas Gerais', segment: 'SANEAMENTO_PUBLICO', city: 'Belo Horizonte', uf: 'MG', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Monitorar contratos de maior porte.' },
  { id: 'buyer-cesan', slug: 'cesan', legalName: 'Companhia Espírito Santense de Saneamento', tradeName: 'CESAN', groupName: 'Estado do Espírito Santo', segment: 'SANEAMENTO_PUBLICO', city: 'Vitória', uf: 'ES', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Herdado do agrupamento Sudeste.' },
  { id: 'buyer-cedae', slug: 'cedae', legalName: 'Companhia Estadual de Águas e Esgotos do Rio de Janeiro', tradeName: 'CEDAE', groupName: 'Estado do Rio de Janeiro', segment: 'SANEAMENTO_PUBLICO', city: 'Rio de Janeiro', uf: 'RJ', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Herdado do agrupamento Sudeste.' },
  { id: 'buyer-sanepar', slug: 'sanepar', legalName: 'Companhia de Saneamento do Paraná', tradeName: 'SANEPAR', groupName: 'Estado do Paraná', segment: 'SANEAMENTO_PUBLICO', city: 'Curitiba', uf: 'PR', esfera: 'E', priority: 'P2', officialUrl: 'https://www.sanepar.com.br/licitacoes', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Monitorar contratos de maior porte.' },
  { id: 'buyer-casan', slug: 'casan', legalName: 'Companhia Catarinense de Águas e Saneamento', tradeName: 'CASAN', groupName: 'Estado de Santa Catarina', segment: 'SANEAMENTO_PUBLICO', city: 'Florianópolis', uf: 'SC', esfera: 'E', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Herdado do agrupamento Sul/Centro.' },
  { id: 'buyer-corsan', slug: 'corsan', legalName: 'Companhia Riograndense de Saneamento', tradeName: 'CORSAN / Aegea', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Porto Alegre', uf: 'RS', esfera: 'PRIV', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: [], notes: 'Confirmar canal de compras do grupo Aegea.' },
  { id: 'buyer-saneago', slug: 'saneago', legalName: 'Saneamento de Goiás S.A.', tradeName: 'SANEAGO', groupName: 'Estado de Goiás', segment: 'SANEAMENTO_PUBLICO', city: 'Goiânia', uf: 'GO', esfera: 'E', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Herdado do agrupamento Sul/Centro.' },
  { id: 'buyer-caesb', slug: 'caesb', legalName: 'Companhia de Saneamento Ambiental do Distrito Federal', tradeName: 'CAESB', groupName: 'Distrito Federal', segment: 'SANEAMENTO_PUBLICO', city: 'Brasília', uf: 'DF', esfera: 'E', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Herdado do agrupamento Sul/Centro.' },
  { id: 'buyer-aegea', slug: 'aegea', legalName: 'Aegea Saneamento e Participações S.A.', tradeName: 'Aegea', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Nacional', uf: 'BR', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://fornecedores.aegea.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: '1ª onda V2 — homologação de fornecedor e convites autorizados.' },
  { id: 'buyer-brk', slug: 'brk', legalName: 'BRK Ambiental Participações S.A.', tradeName: 'BRK Ambiental', groupName: 'Grupo BRK', segment: 'SANEAMENTO_PRIVADO', city: 'Recife / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://compradores.sertras.com/brk-ambiental/fornecedores-locais/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: '1ª onda V2 auditada em 30/11/2026: fornecedoresbrk.com.br redireciona (HTTP 200) para portal Sertras (compradores.sertras.com/brk-ambiental/fornecedores-locais/).' },
  { id: 'buyer-igua', slug: 'igua', legalName: 'Iguá Saneamento S.A.', tradeName: 'Iguá Saneamento', groupName: 'Grupo Iguá', segment: 'SANEAMENTO_PRIVADO', city: 'Nacional', uf: 'BR', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.igua.com.br/fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: '1ª onda V2 — homologação de fornecedor e convites autorizados.' },
  { id: 'buyer-transpetro', slug: 'transpetro', legalName: 'Petrobras Transporte S.A.', tradeName: 'Transpetro', groupName: 'Grupo Petrobras', segment: 'ENERGIA_GAS', city: 'Rio de Janeiro / Suape', uf: 'BR', esfera: 'E', priority: 'P1', officialUrl: 'https://transpetro.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-petronect'], notes: '1ª onda V2 — emissões, ruído, NR-13, NR-20 e efluentes.' },
  { id: 'buyer-neoenergia', slug: 'neoenergia', legalName: 'Neoenergia S.A.', tradeName: 'Neoenergia', groupName: 'Grupo Iberdrola', segment: 'ENERGIA_GAS', city: 'Recife / Salvador / Natal', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-websupply', 'source-ariba'], notes: '1ª onda V2 auditada em 07/12/2026: portal operacional ComprasNeo/Websupply (comprasneo.neoenergia.com/acesso/) + qualificação GoSupply (portal.mygosupply.com) + portal global Iberdrola/SAP Ariba.' },
  { id: 'buyer-suape', slug: 'suape', legalName: 'Suape — Complexo Industrial Portuário Governador Eraldo Gueiros', tradeName: 'SUAPE', groupName: 'Estado de Pernambuco', segment: 'PORTOS_INFRA', city: 'Ipojuca', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://www.suape.pe.gov.br/pt/transparencia/licitacoes-contratos-e-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-tce-pe', 'source-pe-integrado', 'source-licitacoes-e-bb'], notes: '1ª onda V2 — cobertura direta Lei 13.303 via TCE-PE RemessaTCEPE (UJ=1041, CNPJ 11.448.933/0001-62).' },
  { id: 'buyer-porto-recife', slug: 'porto-do-recife', legalName: 'Porto do Recife S.A.', tradeName: 'Porto do Recife', groupName: 'Estado de Pernambuco', segment: 'PORTOS_INFRA', city: 'Recife', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://www.portodorecife.pe.gov.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-tce-pe', 'source-pe-integrado'], notes: '1ª onda V2 — monitoramento ambiental via TCE-PE RemessaTCEPE (UJ=809, CNPJ 04.417.870/0001-11).' },
  { id: 'buyer-prefeituras-saaes', slug: 'prefeituras-saaes', legalName: 'Prefeituras Municipais & SAAEs (Cobertura PNCP)', tradeName: 'Prefeituras & SAAEs', groupName: 'Municípios Brasileiros', segment: 'PREFEITURA_SAAE', city: 'Nacional (5.570 municípios)', uf: 'BR', esfera: 'M', priority: 'P1', officialUrl: 'https://pncp.gov.br/app/editais', supplierStatus: 'nao_aplicavel', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-portal-compras-publicas', 'source-bll-compras', 'source-bnc-compras', 'source-licitanet', 'source-licitar-digital'], notes: 'Municípios específicos podem ser cadastrados como compradores individuais vinculados ao PNCP e plataformas municipais.' },

  // --- SANEAMENTO PÚBLICO ADICIONAL (SEÇÃO 3) ---
  { id: 'buyer-agespisa', slug: 'agespisa', legalName: 'Águas e Esgotos do Piauí S.A.', tradeName: 'AGESPISA', groupName: 'Estado do Piauí', segment: 'SANEAMENTO_PUBLICO', city: 'Teresina', uf: 'PI', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-portal-estadual-pi', 'source-tce-pi'], notes: 'Seção 3 — cobertura automatizada estadual/municipal no Piauí via TCE-PI MURALIC/MURALCON + PNCP.' },
  { id: 'buyer-caema', slug: 'caema', legalName: 'Companhia de Saneamento Ambiental do Maranhão', tradeName: 'CAEMA', groupName: 'Estado do Maranhão', segment: 'SANEAMENTO_PUBLICO', city: 'São Luís', uf: 'MA', esfera: 'E', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-portal-estadual-ma'], notes: 'Seção 3 — validar canais oficiais de licitação e contratos de ETE/ETA.' },
  { id: 'buyer-sanesul', slug: 'sanesul', legalName: 'Empresa de Saneamento de Mato Grosso do Sul S.A.', tradeName: 'SANESUL', groupName: 'Estado de Mato Grosso do Sul', segment: 'SANEAMENTO_PUBLICO', city: 'Campo Grande', uf: 'MS', esfera: 'E', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Seção 3 — identificar plataforma efetiva e área de atendimento.' },
  { id: 'buyer-cosanpa', slug: 'cosanpa', legalName: 'Companhia de Saneamento do Pará', tradeName: 'COSANPA', groupName: 'Estado do Pará', segment: 'SANEAMENTO_PUBLICO', city: 'Belém', uf: 'PA', esfera: 'E', priority: 'P3', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Seção 3 — validar canal de licitações e contratos de maior porte.' },

  // --- SANEAMENTO PRIVADO / CONCESSIONÁRIAS (SEÇÃO 3) ---
  { id: 'buyer-gs-inima', slug: 'gs-inima', legalName: 'GS Inima Brasil Ltda.', tradeName: 'GS Inima', groupName: 'Grupo GS Inima', segment: 'SANEAMENTO_PRIVADO', city: 'São Paulo / Nacional', uf: 'SP', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.gsinimabrasil.com.br/portal-do-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — auditado em 08/12/2026: Portal do Fornecedor (/portal-do-fornecedor e /quero-ser-fornecedor) confirmado (HTTP 200).' },
  { id: 'buyer-aguas-do-brasil', slug: 'aguas-do-brasil', legalName: 'SAAB — Grupo Águas do Brasil', tradeName: 'Águas do Brasil', groupName: 'Grupo Águas do Brasil', segment: 'SANEAMENTO_PRIVADO', city: 'Niterói / Nacional', uf: 'RJ', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.grupoaguasdobrasil.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — auditado em 08/12/2026: site oficial HTTP 200; confirmar canal Sym Supply/Flua por concessão.' },
  { id: 'buyer-aguas-de-manaus', slug: 'aguas-de-manaus', legalName: 'Águas de Manaus S.A.', tradeName: 'Águas de Manaus', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Manaus', uf: 'AM', esfera: 'PRIV', priority: 'P3', officialUrl: 'https://fornecedores.aegea.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 3 — unidade do Grupo Aegea; confirmar canal centralizado de homologação.' },
  { id: 'buyer-aguas-do-rio', slug: 'aguas-do-rio', legalName: 'Águas do Rio 1 e 4 SPE S.A.', tradeName: 'Águas do Rio', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Rio de Janeiro', uf: 'RJ', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://fornecedores.aegea.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — unidade do Grupo Aegea; mapear compras de operação ETE/redes.' },
  { id: 'buyer-aguas-de-teresina', slug: 'aguas-de-teresina', legalName: 'Águas de Teresina Saneamento SPE S.A.', tradeName: 'Águas de Teresina', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Teresina', uf: 'PI', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://fornecedores.aegea.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — unidade Nordeste do Grupo Aegea.' },
  { id: 'buyer-ambiental-ceara', slug: 'ambiental-ceara', legalName: 'Ambiental Ceará SPE S.A.', tradeName: 'Ambiental Ceará', groupName: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', city: 'Fortaleza / RMF', uf: 'CE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://fornecedores.aegea.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — PPP de esgotamento sanitário P1 Nordeste (Grupo Aegea).' },
  { id: 'buyer-aguas-do-sertao', slug: 'aguas-do-sertao', legalName: 'Águas do Sertão S.A.', tradeName: 'Águas do Sertão', groupName: 'Conasa Infraestrutura', segment: 'SANEAMENTO_PRIVADO', city: 'Maceió / Agreste e Sertão', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.aguasdosertao.com/seja-nosso-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-ariba'], notes: 'Seção 3 — concessionária P1 Nordeste (Alagoas). Auditado em 07/12/2026: /seja-nosso-fornecedor HTTP 200 (ref. SAP Ariba).' },
  { id: 'buyer-verde-alagoas', slug: 'verde-alagoas', legalName: 'Verde Alagoas Saneamento S.A.', tradeName: 'Verde Alagoas', groupName: 'Grupo Cymi / Saneamento', segment: 'SANEAMENTO_PRIVADO', city: 'Litoral e Zona da Mata', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: [], notes: 'Seção 3 — concessionária P1 Nordeste (Alagoas). Auditado em 07/12/2026: verdealagoas.com.br protegido por Cloudflare (HTTP 403); acessar humanamente.' },

  // --- ENERGIA E GÁS (SEÇÃO 4) ---
  { id: 'buyer-axia-energia', slug: 'axia-energia', legalName: 'AXIA Energia', tradeName: 'AXIA Energia', groupName: 'AXIA Energia', segment: 'ENERGIA_GAS', city: 'Nacional', uf: 'BR', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://axia.com.br/negocios/fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-ariba'], notes: 'Seção 4 — auditado em 08/12/2026: jornada de fornecedores confirmada (HTTP 200, referência SAP Ariba).' },
  { id: 'buyer-tag', slug: 'tag-gas', legalName: 'Transportadora Associada de Gás S.A.', tradeName: 'TAG', groupName: 'ENGIE / CDPQ', segment: 'ENERGIA_GAS', city: 'Nordeste / Sudeste', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — malha de gasodutos no Nordeste. Auditado em 07/12/2026: ntag.com.br protegido por WAF (HTTP 403); acessar humanamente.' },
  { id: 'buyer-nts', slug: 'nts-gas', legalName: 'Nova Transportadora do Sudeste S.A.', tradeName: 'NTS', groupName: 'NTS', segment: 'ENERGIA_GAS', city: 'Rio de Janeiro / Sudeste', uf: 'RJ', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.ntsbrasil.com/seja-nossoa-fornecedora/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-ariba'], notes: 'Seção 4 — auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com link direto SAP Ariba (realm=ntsbrasil).' },
  { id: 'buyer-tbg', slug: 'tbg-gas', legalName: 'Transportadora Brasileira Gasoduto Bolívia-Brasil S.A.', tradeName: 'TBG', groupName: 'TBG / Grupo Petrobras', segment: 'ENERGIA_GAS', city: 'Rio de Janeiro / Sul-Sudeste', uf: 'RJ', esfera: 'E', priority: 'P2', officialUrl: 'https://www.tbg.com.br/regras-de-contratacao-para-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-petronect'], notes: 'Seção 4 — auditado em 08/12/2026: regras + Portal de Compras TBG (comprastbg.com.br) confirmados (HTTP 200).' },
  { id: 'buyer-engie', slug: 'engie-brasil', legalName: 'ENGIE Brasil Energia S.A.', tradeName: 'ENGIE', groupName: 'Grupo ENGIE', segment: 'ENERGIA_GAS', city: 'Nordeste / Nacional', uf: 'BR', esfera: 'PRIV', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — geração e transmissão. Auditado em 07/12/2026: engie.com.br protegido por WAF (HTTP 403); confirmar canal Oracle humanamente.' },
  { id: 'buyer-termopernambuco', slug: 'termopernambuco', legalName: 'Termopernambuco S.A.', tradeName: 'Termopernambuco', groupName: 'Grupo Neoenergia / Iberdrola', segment: 'ENERGIA_GAS', city: 'Ipojuca (Suape)', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-websupply', 'source-ariba'], notes: 'Seção 4 — usina termelétrica em Suape/PE (emissões, isocinética, ruído, efluentes); canal Neoenergia auditado em 07/12/2026: ComprasNeo/Websupply + GoSupply + SAP Ariba.' },
  { id: 'buyer-copergas', slug: 'copergas', legalName: 'Companhia Pernambucana de Gás', tradeName: 'Copergás', groupName: 'Estado de Pernambuco / Mitsui / Commit', segment: 'ENERGIA_GAS', city: 'Recife', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://copergas.com.br/atendimento/fornecedores/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-tce-pe', 'source-licitacoes-e-bb'], notes: 'Seção 4 — cobertura direta Lei 13.303 via TCE-PE RemessaTCEPE (UJ=801, CNPJ 41.025.313/0001-81); página de fornecedores confirmada em 07/12/2026 (HTTP 200).' },
  { id: 'buyer-equatorial', slug: 'equatorial-energia', legalName: 'Equatorial Energia S.A.', tradeName: 'Equatorial', groupName: 'Grupo Equatorial', segment: 'ENERGIA_GAS', city: 'Nordeste / Norte / Sul', uf: 'AL', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: portal centralizado SupplyLabs (equatorial.supplylabs.com.br/SEJA-FORNECEDOR) confirmado (HTTP 200).' },
  { id: 'buyer-energisa', slug: 'energisa', legalName: 'Energisa S.A.', tradeName: 'Energisa', groupName: 'Grupo Energisa', segment: 'ENERGIA_GAS', city: 'João Pessoa / Aracaju / Nacional', uf: 'PB', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.energisa.com.br/fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-websupply'], notes: 'Seção 4 — auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com cadastro Websupply (energisa1.websupply.com.br) + SCData.' },

  // --- INDÚSTRIAS (SEÇÃO 4) ---
  { id: 'buyer-vale', slug: 'vale', legalName: 'Vale S.A.', tradeName: 'Vale', groupName: 'Vale', segment: 'INDUSTRIA', city: 'Nacional (MA / MG / ES / PA)', uf: 'BR', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://vale.com/pt/cadastro-de-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — alvo de prospecção (amostragem, qualidade do ar, dispersão, efluentes).' },
  { id: 'buyer-gerdau', slug: 'gerdau', legalName: 'Gerdau S.A.', tradeName: 'Gerdau', groupName: 'Grupo Gerdau', segment: 'INDUSTRIA', city: 'Recife / Cabo / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www2.gerdau.com.br/fornecedores/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-ariba'], notes: 'Seção 4/5 — referência inicial SAP Ariba; confirmar vigência e aderência ao escopo.' },
  { id: 'buyer-braskem', slug: 'braskem', legalName: 'Braskem S.A.', tradeName: 'Braskem', groupName: 'Braskem', segment: 'INDUSTRIA', city: 'Maceió / Camaçari / Nacional', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.braskem.com.br/formulario-de-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-coupa'], notes: 'Seção 4/5 — referência inicial Coupa; confirmar vigência e unidades industriais.' },
  { id: 'buyer-stellantis', slug: 'stellantis', legalName: 'Stellantis Automóveis Brasil Ltda.', tradeName: 'Stellantis', groupName: 'Grupo Stellantis', segment: 'INDUSTRIA', city: 'Goiana', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://esupplierconnect.com/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — Polo Automotivo Goiana (PE). Auditado em 07/12/2026: portal eSupplierConnect confirmado (HTTP 200).' },
  { id: 'buyer-votorantim-cimentos', slug: 'votorantim-cimentos', legalName: 'Votorantim Cimentos S.A.', tradeName: 'Votorantim Cimentos', groupName: 'Votorantim', segment: 'INDUSTRIA', city: 'Nordeste / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: votorantimcimentos.com.br protegido por Cloudflare (HTTP 403); confirmar canal SAP Ariba/EZProc humanamente.' },
  { id: 'buyer-cimento-nacional', slug: 'cimento-nacional', legalName: 'Cimento Nacional (Brennand Cimentos)', tradeName: 'Cimento Nacional', groupName: 'Grupo Ricardo Brennand', segment: 'INDUSTRIA', city: 'Pitimbu / Nacional', uf: 'PB', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://cimentonacional.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: site oficial HTTP 200; sem portal aberto de autocadastro.' },
  { id: 'buyer-dexco', slug: 'dexco', legalName: 'Dexco S.A.', tradeName: 'Dexco', groupName: 'Itaúsa / Dexco', segment: 'INDUSTRIA', city: 'Cabo de Santo Agostinho / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.dex.co/fornecedores/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: Portal de Fornecedores Dexco confirmado (HTTP 200).' },
  { id: 'buyer-pepsico', slug: 'pepsico', legalName: 'PepsiCo do Brasil Ltda.', tradeName: 'PepsiCo', groupName: 'PepsiCo', segment: 'INDUSTRIA', city: 'Cabo de Santo Agostinho / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: pepsico.com.br protegido por WAF (HTTP 403); validar canal por contato humano.' },
  { id: 'buyer-ambev', slug: 'ambev', legalName: 'Ambev S.A.', tradeName: 'Ambev', groupName: 'AB InBev', segment: 'INDUSTRIA', city: 'Itapissuma / Camaçari / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://connect.ambev.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — cervejarias no Nordeste (ETE, caldeiras/emissões, ruído, NR-13). Auditado em 07/12/2026: portal Ambev One Connect (HTTP 200; cadastro sob convite).' },
  { id: 'buyer-heineken', slug: 'heineken', legalName: 'Cervejarias Kaiser Brasil S.A. (HEINEKEN)', tradeName: 'Heineken', groupName: 'Grupo HEINEKEN', segment: 'INDUSTRIA', city: 'Igarassu / Alagoinhas / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.heinekenbrasil.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — cervejarias em PE e BA. Auditado em 07/12/2026: site oficial HTTP 200; sem autocadastro aberto (onboarding via Suprimentos Corporativos).' },
  { id: 'buyer-grupo-petropolis', slug: 'grupo-petropolis', legalName: 'Cervejaria Petrópolis S.A.', tradeName: 'Grupo Petrópolis', groupName: 'Grupo Petrópolis', segment: 'INDUSTRIA', city: 'Itapissuma / Alagoinhas', uf: 'PE', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.grupopetropolis.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: site oficial HTTP 200; sem portal aberto de autocadastro.' },
  { id: 'buyer-suzano', slug: 'suzano', legalName: 'Suzano S.A.', tradeName: 'Suzano', groupName: 'Suzano', segment: 'INDUSTRIA', city: 'Mucuri / Imperatriz / Nacional', uf: 'BA', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.suzano.com.br/fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com link para portaldofornecedor.suzano.com.br.' },

  // --- PORTOS E INFRAESTRUTURA (SEÇÃO 4) ---
  { id: 'buyer-dnit', slug: 'dnit', legalName: 'Departamento Nacional de Infraestrutura de Transportes', tradeName: 'DNIT', groupName: 'Governo Federal', segment: 'PORTOS_INFRA', city: 'Brasília / Nacional', uf: 'BR', esfera: 'F', priority: 'P1', officialUrl: 'https://www.gov.br/dnit/pt-br/acesso-a-informacao/licitacoes', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-comprasgov'], notes: 'Seção 4 — monitoramento ambiental, ruído, gestão ambiental e infraestrutura.' },
  { id: 'buyer-tecon-suape', slug: 'tecon-suape', legalName: 'Tecon Suape S.A.', tradeName: 'Tecon Suape', groupName: 'ICTSI', segment: 'PORTOS_INFRA', city: 'Ipojuca (Suape)', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.teconsuape.com/portalservicos/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — terminal portuário em Suape/PE. Auditado em 07/12/2026: Portal de Serviços confirmado (HTTP 200).' },
  { id: 'buyer-wilson-sons', slug: 'wilson-sons', legalName: 'Wilson Sons S.A.', tradeName: 'Wilson Sons', groupName: 'Wilson Sons', segment: 'PORTOS_INFRA', city: 'Salvador / Recife / Nacional', uf: 'BA', esfera: 'PRIV', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: wilsonsons.com.br protegido por AWS WAF (HTTP 202); acessar humanamente (ref. Coupa + G-certifica).' },
  { id: 'buyer-infraero', slug: 'infraero', legalName: 'Empresa Brasileira de Infraestrutura Aeroportuária', tradeName: 'Infraero', groupName: 'Governo Federal', segment: 'PORTOS_INFRA', city: 'Brasília / Nacional', uf: 'BR', esfera: 'F', priority: 'P2', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-licitacoes-e-bb'], notes: 'Seção 4 — monitoramento ambiental, ruído aeronáutico e efluentes.' },
  { id: 'buyer-aena-brasil', slug: 'aena-brasil', legalName: 'Aena Desenvolvimento Internacional S.A. (Aena Brasil)', tradeName: 'Aena Brasil', groupName: 'Grupo Aena', segment: 'PORTOS_INFRA', city: 'Recife / Nordeste / Nacional', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://centralhub.aenabrasil.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — concessionária dos aeroportos do Nordeste. Auditado em 07/12/2026: Aena Central Hub confirmado (HTTP 200).' },
  { id: 'buyer-porto-maceio', slug: 'porto-de-maceio', legalName: 'Administração do Porto de Maceió (APMC)', tradeName: 'Porto de Maceió', groupName: 'Autoridade Portuária', segment: 'PORTOS_INFRA', city: 'Maceió', uf: 'AL', esfera: 'F', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp'], notes: 'Seção 4 — monitoramento ambiental portuário, ruído e efluentes (AL).' },
  { id: 'buyer-porto-cabedelo', slug: 'porto-de-cabedelo', legalName: 'Companhia Docas da Paraíba — Porto de Cabedelo', tradeName: 'Porto de Cabedelo', groupName: 'Estado da Paraíba', segment: 'PORTOS_INFRA', city: 'Cabedelo', uf: 'PB', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-portal-estadual-pb'], notes: 'Seção 4 — porto estadual da Paraíba; validar publicações no PNCP.' },
  { id: 'buyer-porto-pecem', slug: 'porto-de-pecem', legalName: 'Complexo Industrial e Portuário do Pecém (CIPP S.A.)', tradeName: 'Porto de Pecém', groupName: 'Estado do Ceará / Porto de Roterdã', segment: 'PORTOS_INFRA', city: 'São Gonçalo do Amarante', uf: 'CE', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-portal-estadual-ce', 'source-tce-ce'], notes: 'Seção 4 — complexo industrial/portuário P1 no Ceará (município São Gonçalo do Amarante coberto no Radar Futuro TCE-CE SIM 157).' },
  { id: 'buyer-portos-bahia', slug: 'portos-da-bahia', legalName: 'Companhia das Docas do Estado da Bahia (CODEBA)', tradeName: 'Portos da Bahia', groupName: 'CODEBA', segment: 'PORTOS_INFRA', city: 'Salvador / Aratu / Ilhéus', uf: 'BA', esfera: 'F', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-licitacoes-e-bb'], notes: 'Seção 4 — Portos de Salvador, Aratu-Candeias e Ilhéus (BA).' },

  // --- SUCROENERGIA (SEÇÃO 4) ---
  { id: 'buyer-sao-martinho', slug: 'sao-martinho', legalName: 'São Martinho S.A.', tradeName: 'São Martinho', groupName: 'Grupo São Martinho', segment: 'SUCROENERGIA', city: 'Pradópolis / Quirinópolis', uf: 'SP', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.saomartinho.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: site oficial HTTP 200; portal público é de cana (serviços via Suprimentos, ref. Paradigma).' },
  { id: 'buyer-raizen', slug: 'raizen', legalName: 'Raízen S.A.', tradeName: 'Raízen', groupName: 'Cosan / Shell', segment: 'SUCROENERGIA', city: 'Nacional', uf: 'SP', esfera: 'PRIV', priority: 'P2', officialUrl: 'https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — auditado em 08/12/2026: Portal dos Fornecedores Raízen confirmado (HTTP 200) com cadastro via Linkana.' },
  { id: 'buyer-coruripe', slug: 'usina-coruripe', legalName: 'S.A. Usina Coruripe Açúcar e Álcool', tradeName: 'Usina Coruripe', groupName: 'Grupo Tércio Wanderley', segment: 'SUCROENERGIA', city: 'Coruripe / Matriz', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.usinacoruripe.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — P1 Nordeste (Alagoas/MG). Auditado em 07/12/2026: site oficial HTTP 200; cadastro sob demanda do depto. de compras.' },
  { id: 'buyer-tercio-wanderley', slug: 'tercio-wanderley', legalName: 'Grupo Tércio Wanderley (Unidades Sucroenergéticas)', tradeName: 'Tércio Wanderley', groupName: 'Grupo Tércio Wanderley', segment: 'SUCROENERGIA', city: 'Coruripe', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.usinacoruripe.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — grupo controlador sucroenergético em Alagoas (Usina Coruripe, HTTP 200 em 07/12/2026).' },
  { id: 'buyer-caete', slug: 'usina-caete', legalName: 'Usina Caeté S.A.', tradeName: 'Usina Caeté', groupName: 'Grupo Carlos Lyra', segment: 'SUCROENERGIA', city: 'São Miguel dos Campos', uf: 'AL', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://usinacaete.com/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — P1 Nordeste (Alagoas). Auditado em 07/12/2026: site Grupo Carlos Lyra HTTP 200 (publica Manual de Boas Práticas para Fornecedores).' },
  { id: 'buyer-trapiche', slug: 'usina-trapiche', legalName: 'Usina Trapiche S.A.', tradeName: 'Usina Trapiche', groupName: 'Grupo Brennand', segment: 'SUCROENERGIA', city: 'Sirinhaém', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.usinaserragrande.com.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — P1 Pernambuco. Auditado em 07/12/2026: portal conjunto Serra Grande / Trapiche HTTP 200.' },
  { id: 'buyer-petribu', slug: 'usina-petribu', legalName: 'Usina Petribu S.A.', tradeName: 'Usina Petribu', groupName: 'Grupo Petribu', segment: 'SUCROENERGIA', city: 'Lagoa de Itaenga', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.petribu.com.br/sejaumfornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — P1 Pernambuco. Auditado em 07/12/2026: /sejaumfornecedor e /portaldofornecedor confirmados (HTTP 200).' },
  { id: 'buyer-usina-sao-jose', slug: 'usina-sao-jose', legalName: 'Usina São José S.A.', tradeName: 'Usina São José', groupName: 'Grupo Cavalcanti Petribú', segment: 'SUCROENERGIA', city: 'Igarassu', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.saojoseagroindustrial.com.br/portal-do-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: [], notes: 'Seção 4 — P1 Pernambuco (RMR Norte). Auditado em 07/12/2026: Portal do Fornecedor confirmado (HTTP 200).' }
]);

export const VALIDATED_PUBLIC_SOURCE_IDS = Object.freeze([
  'source-pncp',
  'source-comprasgov',
  'source-portal-estadual-pb',
  'source-tce-pe',
  'source-tce-ce',
  'source-tce-pi',
  'source-tcm-ba',
  'source-querido-diario'
]);

/**
 * Gera payload de seed idempotente de fontes, compradores e vínculos buyer_sources.
 * - `allToValidate: true` gera todas as fontes em 'a_validar' (ou 'disponivel_manualmente' para privadas)
 *   para inicialização conservadora antes da validação oficial.
 * - `allToValidate: false` (padrão pós-Fase 2) mantém somente PNCP e Compras.gov.br como 'ativa'
 *   e garante que NENHUM candidato seja marcado ativo.
 */
export function buildIdempotentCatalogSeed({ allToValidate = false } = {}) {
  const sources = CANONICAL_V2_SOURCES.map((src) => {
    const isValidated = !allToValidate && VALIDATED_PUBLIC_SOURCE_IDS.includes(src.id);
    const status = allToValidate
      ? (src.sourceType === 'private_platform' && src.status === SOURCE_STATUS.DISPONIVEL_MANUALMENTE
        ? SOURCE_STATUS.DISPONIVEL_MANUALMENTE
        : SOURCE_STATUS.A_VALIDAR)
      : isValidated
        ? SOURCE_STATUS.ATIVA
        : src.status;

    return {
      ...src,
      status,
      isActive: isValidated
    };
  });

  const buyers = CANONICAL_V2_BUYERS.map((buyer) => ({
    ...buyer,
    companyAffinity: [...buyer.companyAffinity],
    linkedSourceIds: [...buyer.linkedSourceIds],
    supplierStatusByCompany: createDefaultCompanyHomologation(buyer.supplierStatus),
    units: Array.isArray(buyer.units) ? [...buyer.units] : [],
    supplierPortalUrl: buyer.supplierPortalUrl || buyer.officialUrl || '',
    serviceIds: Array.isArray(buyer.serviceIds) ? [...buyer.serviceIds] : [],
    commercialOwner: buyer.commercialOwner || '',
    nextAction: buyer.nextAction || '',
    contactHistory: Array.isArray(buyer.contactHistory) ? [...buyer.contactHistory] : []
  }));

  const buyerSources = [];
  const seenPairs = new Set();
  for (const buyer of buyers) {
    for (const sourceId of buyer.linkedSourceIds) {
      const pairKey = `${buyer.id}::${sourceId}`;
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      buyerSources.push({
        buyer_id: buyer.id,
        source_id: sourceId,
        relation_type:
          !allToValidate && buyer.id === 'buyer-prefeituras-saaes' && sourceId === 'source-pncp'
            ? 'publishes_on'
            : 'candidate_channel',
        verified:
          !allToValidate && buyer.id === 'buyer-prefeituras-saaes' && sourceId === 'source-pncp'
      });
    }
  }

  return { sources, buyers, buyerSources };
}
