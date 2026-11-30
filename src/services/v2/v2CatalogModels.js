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
 * Catálogo canônico de FONTES/CONECTORES após validação oficial da Fase 2 (2026-11-28):
 * - Validados com documentação oficial OpenAPI 3.1.0 + consulta real permitida: PNCP e Compras.gov.br (server-side).
 * - TODOS os candidatos (PE-Integrado, BLL, BNC, Licitanet, Licitar Digital, Portal de Compras Públicas,
 *   Licitações-e BB, Petronect, Websupply) permanecem estritamente como 'a_validar' (isActive: false).
 * - Plataformas privadas B2B permanecem como 'disponivel_manualmente' (isActive: false).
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
    termsCheckedAt: '2026-11-28T14:22:39Z',
    termsNotes: 'Validado em 2026-11-28 via OpenAPI oficial (HTTP 200), /modulo-contratacoes/1_consultarContratacoes_PNCP_14133 (HTTP 200) e 1.1_..._Id (HTTP 200). CORS ausente: executa apenas no robô server-side.'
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
    method: 'Fluxo manual no portal + cobertura de editais Lei 14.133 via PNCP oficial (UF=PE)',
    status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
    priority: 'P1',
    uf: 'PE',
    esfera: 'E',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsCheckedAt: '2026-11-30T18:43:10Z',
    termsNotes: 'Auditado em 30/11/2026: portal web HTTP 200 com challenge/CAPTCHA e sem API REST pública para fornecedores. Proibido scraping/bypass; processos Lei 14.133 de PE são cobertos via PNCP oficial + acesso humano.'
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
    baseUrl: 'https://www.websupply.com.br',
    docsUrl: null,
    method: 'Confirmar canal atual do comprador (fluxo manual)',
    status: SOURCE_STATUS.A_VALIDAR,
    priority: 'P2',
    uf: 'BR',
    esfera: 'PRIV',
    scheduleCron: null,
    scheduleIntervalMinutes: null,
    isActive: false,
    termsNotes: '1ª onda V2 — referência inicial Neoenergia; validar vigência na Fase 5.'
  }
]);

/**
 * Catálogo inicial canônico de COMPRADORES & ALVOS (separado de fontes/conectores)
 */
export const CANONICAL_V2_BUYERS = Object.freeze([
  { id: 'buyer-compesa', slug: 'compesa', legalName: 'Companhia Pernambucana de Saneamento', tradeName: 'COMPESA', groupName: 'Estado de Pernambuco', segment: 'SANEAMENTO_PUBLICO', city: 'Recife', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://servicos.compesa.com.br/licitacoes-e-contratos/', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-pe-integrado', 'source-licitacoes-e-bb'], notes: '1ª onda V2 — validar URL oficial, cadastro e cruzamento PNCP.' },
  { id: 'buyer-embasa', slug: 'embasa', legalName: 'Empresa Baiana de Águas e Saneamento S.A.', tradeName: 'EMBASA', groupName: 'Estado da Bahia', segment: 'SANEAMENTO_PUBLICO', city: 'Salvador', uf: 'BA', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-licitacoes-e-bb'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-cagece', slug: 'cagece', legalName: 'Companhia de Água e Esgoto do Ceará', tradeName: 'CAGECE', groupName: 'Estado do Ceará', segment: 'SANEAMENTO_PUBLICO', city: 'Fortaleza', uf: 'CE', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-casal', slug: 'casal', legalName: 'Companhia de Saneamento de Alagoas', tradeName: 'CASAL', groupName: 'Estado de Alagoas', segment: 'SANEAMENTO_PUBLICO', city: 'Maceió', uf: 'AL', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-caern', slug: 'caern', legalName: 'Companhia de Águas e Esgotos do Rio Grande do Norte', tradeName: 'CAERN', groupName: 'Estado do Rio Grande do Norte', segment: 'SANEAMENTO_PUBLICO', city: 'Natal', uf: 'RN', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
  { id: 'buyer-cagepa', slug: 'cagepa', legalName: 'Companhia de Água e Esgotos da Paraíba', tradeName: 'CAGEPA', groupName: 'Estado da Paraíba', segment: 'SANEAMENTO_PUBLICO', city: 'João Pessoa', uf: 'PB', esfera: 'E', priority: 'P1', officialUrl: '', supplierStatus: 'alvo_identificado', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp'], notes: 'Saneamento P1 Nordeste.' },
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
  { id: 'buyer-neoenergia', slug: 'neoenergia', legalName: 'Neoenergia S.A.', tradeName: 'Neoenergia', groupName: 'Grupo Iberdrola', segment: 'ENERGIA_GAS', city: 'Recife / Salvador / Natal', uf: 'PE', esfera: 'PRIV', priority: 'P1', officialUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-websupply'], notes: '1ª onda V2 — confirmar canal atual (referência inicial: Websupply).' },
  { id: 'buyer-suape', slug: 'suape', legalName: 'Suape — Complexo Industrial Portuário Governador Eraldo Gueiros', tradeName: 'SUAPE', groupName: 'Estado de Pernambuco', segment: 'PORTOS_INFRA', city: 'Ipojuca', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://www.suape.pe.gov.br/pt/transparencia/licitacoes-contratos-e-fornecedores', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-pe-integrado', 'source-licitacoes-e-bb'], notes: '1ª onda V2 — licitações próprias, PE-Integrado e Licitações-e BB.' },
  { id: 'buyer-porto-recife', slug: 'porto-do-recife', legalName: 'Porto do Recife S.A.', tradeName: 'Porto do Recife', groupName: 'Estado de Pernambuco', segment: 'PORTOS_INFRA', city: 'Recife', uf: 'PE', esfera: 'E', priority: 'P1', officialUrl: 'https://www.portodorecife.pe.gov.br/', supplierStatus: 'alvo_identificado', companyAffinity: ['excelencia-ambiental', 'veeluen-solutions'], linkedSourceIds: ['source-pncp', 'source-pe-integrado'], notes: '1ª onda V2 — monitoramento ambiental, ruído e efluentes.' },
  { id: 'buyer-prefeituras-saaes', slug: 'prefeituras-saaes', legalName: 'Prefeituras Municipais & SAAEs (Cobertura PNCP)', tradeName: 'Prefeituras & SAAEs', groupName: 'Municípios Brasileiros', segment: 'PREFEITURA_SAAE', city: 'Nacional (5.570 municípios)', uf: 'BR', esfera: 'M', priority: 'P1', officialUrl: 'https://pncp.gov.br/app/editais', supplierStatus: 'nao_aplicavel', companyAffinity: ['veeluen-solutions', 'excelencia-ambiental'], linkedSourceIds: ['source-pncp', 'source-portal-compras-publicas', 'source-bll-compras', 'source-bnc-compras', 'source-licitanet', 'source-licitar-digital'], notes: 'Municípios específicos podem ser cadastrados como compradores individuais vinculados ao PNCP e plataformas municipais.' }
]);

export const VALIDATED_PUBLIC_SOURCE_IDS = Object.freeze([
  'source-pncp',
  'source-comprasgov'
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
    linkedSourceIds: [...buyer.linkedSourceIds]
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
