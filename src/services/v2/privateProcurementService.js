/**
 * VELLIA LICITAÇÕES V2 — COMPRAS PRIVADAS, HOMOLOGAÇÃO POR EMPRESA E CONVITES (FASE 5)
 * Implementa as Seções 3, 4 e 5 da Especificação V2:
 * - Catálogo editável de plataformas B2B privadas (ZERO automação de login, lances ou propostas).
 * - 45 contas-alvo estratégicas, grupos econômicos, unidades e matriz de aderência (ALVOS, não oportunidades).
 * - Homologação independente por empresa (Excelência Ambiental × Veeluen Solutions).
 * - Separação rigorosa entre status de homologação (fornecedor) e status de convite/cotação (oportunidade privada).
 * - Cadastro manual de convites e importação de e-mails (.eml ou texto) SOMENTE com consentimento expresso,
 *   escopo mínimo e redação automática de credenciais, senhas, tokens e links mágicos.
 */

import { EventBus } from '../eventBus.js';
import { supabaseClient } from '../cloud/supabaseClient.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';
import { normalizeTextToken } from './provenanceService.js';
import { qualifyOpportunitySync } from './qualificationEngineV2.js';
import { VALUE_STATUS } from './v2CatalogModels.js';
import { validateExternalOfficialUrl, sanitizeUntrustedHtml } from './securityGuardService.js';

const PLATFORMS_STORAGE_KEY = 'vellia_v2_private_platforms_v1';
const ACCOUNTS_STORAGE_KEY = 'vellia_v2_private_targets_v1';
const INVITES_STORAGE_KEY = 'vellia_v2_private_invites_v1';

export const V2_PRIVATE_UPDATED_EVENT = 'vellia-v2-private-updated';
export const MAX_AUTHORIZED_EMAIL_BYTES = 512 * 1024; // 512 KB

const VALID_COMPANY_IDS = ['excelencia-ambiental', 'veeluen-solutions'];

/**
 * Política inegociável de segurança da Fase 5 (V2 Seção 5)
 */
export const PRIVATE_SECURITY_POLICY = Object.freeze({
  allowAutomatedLogin: false,
  allowCaptchaOrMfaBypass: false,
  allowAutoBidOrProposal: false,
  allowAutoDocumentSubmission: false,
  requireExplicitConsentForMessageImport: true
});

export const PRIVATE_PLATFORM_STATUS_META = Object.freeze({
  a_validar: { label: 'A validar', tagClass: 'v-tag-warning' },
  disponivel_manualmente: { label: 'Disponível manualmente', tagClass: 'v-tag-info' },
  intervencao_necessaria: { label: 'Intervenção necessária (humano)', tagClass: 'v-tag-warning' },
  pausada: { label: 'Pausada', tagClass: '' }
});

export const PRIVATE_SUPPLIER_STATUS = Object.freeze({
  ALVO_IDENTIFICADO: 'alvo_identificado',
  CADASTRO_SOLICITADO: 'cadastro_solicitado',
  DOCUMENTOS_ENVIADOS: 'documentos_enviados',
  HOMOLOGACAO_PENDENTE: 'homologacao_pendente',
  HOMOLOGADO: 'homologado',
  INTERVENCAO_NECESSARIA: 'intervencao_necessaria',
  BLOQUEADO: 'bloqueado',
  NAO_APLICAVEL: 'nao_aplicavel'
});

export const PRIVATE_SUPPLIER_STATUS_META = Object.freeze({
  alvo_identificado: { label: 'Alvo identificado', tagClass: '' },
  cadastro_solicitado: { label: 'Cadastro solicitado', tagClass: 'v-tag-info' },
  documentos_enviados: { label: 'Documentos enviados', tagClass: 'v-tag-info' },
  homologacao_pendente: { label: 'Homologação pendente', tagClass: 'v-tag-warning' },
  homologado: { label: 'Homologado', tagClass: 'v-tag-success' },
  intervencao_necessaria: { label: 'Intervenção necessária (humano)', tagClass: 'v-tag-warning' },
  bloqueado: { label: 'Bloqueado / Restrito', tagClass: 'v-tag-danger' },
  nao_aplicavel: { label: 'Não aplicável', tagClass: '' }
});

export const PRIVATE_INVITE_STATUS = Object.freeze({
  CONVITE_RECEBIDO: 'convite_recebido',
  ANALISE_COTACAO: 'analise_cotacao',
  PROPOSTA_EM_PREPARO: 'proposta_em_preparo',
  PROPOSTA_ENVIADA: 'proposta_enviada',
  GANHA: 'ganha',
  PERDIDA: 'perdida',
  DESISTIDA: 'desistida',
  INTERVENCAO_NECESSARIA: 'intervencao_necessaria'
});

export const PRIVATE_INVITE_STATUS_META = Object.freeze({
  convite_recebido: { label: 'Convite recebido', tagClass: 'v-tag-info' },
  analise_cotacao: { label: 'Análise de cotação', tagClass: 'v-tag-info' },
  proposta_em_preparo: { label: 'Proposta em preparo', tagClass: 'v-tag-warning' },
  proposta_enviada: { label: 'Proposta enviada (manual)', tagClass: 'v-tag-info' },
  ganha: { label: 'Ganha', tagClass: 'v-tag-success' },
  perdida: { label: 'Perdida', tagClass: 'v-tag-danger' },
  desistida: { label: 'Desistida', tagClass: '' },
  intervencao_necessaria: { label: 'Intervenção necessária', tagClass: 'v-tag-warning' }
});

export const PRIVATE_SEGMENT_META = Object.freeze({
  SANEAMENTO_PRIVADO: { label: 'Saneamento Privado', tagClass: 'v-tag-info' },
  ENERGIA_GAS: { label: 'Energia & Gás', tagClass: 'v-tag-warning' },
  INDUSTRIA: { label: 'Indústria', tagClass: '' },
  PORTOS_INFRA: { label: 'Portos & Infraestrutura', tagClass: 'v-tag-info' },
  SUCROENERGIA: { label: 'Sucroenergia', tagClass: 'v-tag-success' }
});

export const CANONICAL_PRIVATE_PLATFORMS = Object.freeze([
  { id: 'plat-ariba', slug: 'sap-ariba', name: 'SAP Business Network / Ariba', entryDomain: 'ariba.com', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Conta fornecedor / relacionamento comprador. Proibido login automatizado.', buyerReferences: ['Gerdau (confirmar vigência)', 'Neoenergia / Iberdrola (portal global)', 'Águas do Sertão (auditado)', 'NTS (realm=ntsbrasil)', 'AXIA Energia (auditado)'] },
  { id: 'plat-me', slug: 'mercado-eletronico', name: 'Mercado Eletrônico', entryDomain: 'me.com.br', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Cadastro de fornecedor e convites autorizados.', buyerReferences: [] },
  { id: 'plat-coupa', slug: 'coupa', name: 'Coupa Supplier Portal', entryDomain: 'supplier.coupa.com', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Convite do comprador / relacionamento.', buyerReferences: ['Braskem (confirmar vigência)'] },
  { id: 'plat-websupply', slug: 'websupply', name: 'Websupply', entryDomain: 'websupply.com.br', priority: 'P2', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Auditado em 07/12/2026: confirmado em comprasneo.neoenergia.com/acesso/ (junto com GoSupply) e energisa.com.br/fornecedores (energisa1.websupply.com.br). Sem API pública aberta; proibido login automatizado.', buyerReferences: ['Neoenergia (ComprasNeo confirmado)', 'Termopernambuco (Grupo Neoenergia)', 'Energisa (energisa1.websupply.com.br)'] },
  { id: 'plat-nimbi', slug: 'nimbi', name: 'Nimbi', entryDomain: 'nimbi.com.br', priority: 'P2', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Auditado em 07/12/2026: API REST (api001.nimbi.com.br) exige ClientAPI_ID/ClientAPI_Key ou OAuth 2.0 contratual; sem feed público anônimo. Operar por cadastro manual e convites.', buyerReferences: [] },
  { id: 'plat-bionexo', slug: 'bionexo', name: 'Bionexo', entryDomain: 'bionexo.com', priority: 'P3', status: 'pausada', automationAllowed: false, treatmentNotes: 'Auditado em 07/12/2026: marketplace vertical hospitalar/OPME (Bionexo Tasy, exigência ANVISA/AFE). Pausada por baixa aderência ao core ambiental/saneamento; usar apenas sob convite direto.', buyerReferences: [] },
  { id: 'plat-oracle', slug: 'oracle-supplier-portal', name: 'Oracle Supplier Portal', entryDomain: 'oracle.com', priority: 'P3', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Auditado em 07/12/2026: arquitetura multi-tenant isolada por comprador (pod Fusion Cloud + OCI IAM/IDCS OAuth 2.0/JWT). Sem diretório global; acesso humano obrigatório.', buyerReferences: [] }
]);

/**
 * Catálogo completo de 45 ALVOS PRIVADOS & INFRAESTRUTURA (V2 Seções 3 & 4).
 * IMPORTANTE: São ALVOS de prospecção/homologação, nunca oportunidades confirmadas!
 * URLs preenchidas APENAS quando referenciadas na V2 ou auditadas (zero URLs inventadas).
 */
export const CANONICAL_PRIVATE_TARGETS = Object.freeze([
  // Saneamento Privado & Concessionárias (11)
  { id: 'tgt-aegea', slug: 'aegea', tradeName: 'Aegea', legalName: 'Aegea Saneamento e Participações S.A.', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Nacional', uf: 'BR', units: ['Corporativo', 'Águas do Rio', 'Águas de Teresina', 'Ambiental Ceará'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto', 'srv-meio-ambiente'], notes: 'Validar portal vigente e requisitos por concessão.' },
  { id: 'tgt-brk', slug: 'brk-ambiental', tradeName: 'BRK Ambiental', legalName: 'BRK Ambiental Participações S.A.', economicGroup: 'Grupo BRK', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Recife / Nacional', uf: 'PE', units: ['Região Metropolitana do Recife (PE)', 'Maceió (AL)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://compradores.sertras.com/brk-ambiental/fornecedores-locais/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto', 'srv-meio-ambiente'], notes: '1ª onda V2 auditada em 30/11/2026: fornecedoresbrk.com.br redireciona (HTTP 200) para Sertras (fornecedores locais); confirmar escopo com comprador.' },
  { id: 'tgt-igua', slug: 'igua-saneamento', tradeName: 'Iguá Saneamento', legalName: 'Iguá Saneamento S.A.', economicGroup: 'Grupo Iguá', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Nacional', uf: 'BR', units: ['Operações Regionais'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://www.igua.com.br/fornecedores', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: '1ª onda V2 — homologação de fornecedor.' },
  { id: 'tgt-aguas-sertao', slug: 'aguas-do-sertao', tradeName: 'Águas do Sertão', legalName: 'Águas do Sertão S.A.', economicGroup: 'Conasa / Águas do Sertão', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Maceió / Agreste e Sertão', uf: 'AL', units: ['Alagoas'], platformId: 'plat-ariba', channelConfirmed: false, officialSiteUrl: 'https://www.aguasdosertao.com/', officialSupplierUrl: 'https://www.aguasdosertao.com/seja-nosso-fornecedor', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Auditado em 07/12/2026: portal oficial de cadastro em /seja-nosso-fornecedor (HTTP 200, referência SAP Ariba).' },
  { id: 'tgt-verde-alagoas', slug: 'verde-alagoas', tradeName: 'Verde Alagoas', legalName: 'Verde Alagoas Saneamento S.A.', economicGroup: 'Grupo Equatorial / Verde Alagoas', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Litoral e Zona da Mata', uf: 'AL', units: ['Alagoas'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Auditado em 07/12/2026: verdealagoas.com.br protegido por Cloudflare (HTTP 403 na sonda); confirmar canal de compras por acesso humano.' },
  { id: 'tgt-gs-inima', slug: 'gs-inima', tradeName: 'GS Inima Brasil', legalName: 'GS Inima Brasil Ltda.', economicGroup: 'GS Inima', segment: 'SANEAMENTO_PRIVADO', priority: 'P2', city: 'São Paulo / Nacional', uf: 'BR', units: ['Unidades Industriais & Concessões'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.gsinimabrasil.com.br/', officialSupplierUrl: 'https://www.gsinimabrasil.com.br/portal-do-fornecedor', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento'], notes: 'Auditado em 08/12/2026: Portal do Fornecedor (/portal-do-fornecedor e /quero-ser-fornecedor) confirmado (HTTP 200).' },
  { id: 'tgt-aguas-do-brasil', slug: 'aguas-do-brasil', tradeName: 'Águas do Brasil', legalName: 'SAAB — Grupo Águas do Brasil', economicGroup: 'Grupo Águas do Brasil', segment: 'SANEAMENTO_PRIVADO', priority: 'P2', city: 'Niterói / Nacional', uf: 'RJ', units: ['Concessões RJ', 'Concessões SP/MG'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.grupoaguasdobrasil.com.br/', officialSupplierUrl: null, companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Auditado em 08/12/2026: site oficial HTTP 200 (/fornecedores/ 404); confirmar canal Sym Supply/Flua por concessão.' },
  { id: 'tgt-ambiental-ceara', slug: 'ambiental-ceara', tradeName: 'Ambiental Ceará', legalName: 'Ambiental Ceará SPE S.A.', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', city: 'Fortaleza / RMF', uf: 'CE', units: ['Região Metropolitana de Fortaleza (CE)', 'Cariri (CE)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto', 'srv-meio-ambiente'], notes: 'Seção 3 — PPP de esgotamento sanitário P1 Nordeste (Grupo Aegea).' },
  { id: 'tgt-aguas-do-rio', slug: 'aguas-do-rio', tradeName: 'Águas do Rio', legalName: 'Águas do Rio 1 e 4 SPE S.A.', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P2', city: 'Rio de Janeiro', uf: 'RJ', units: ['Bloco 1 (RJ)', 'Bloco 4 (RJ)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Seção 3 — unidade do Grupo Aegea; confirmar canal centralizado.' },
  { id: 'tgt-aguas-de-teresina', slug: 'aguas-de-teresina', tradeName: 'Águas de Teresina', legalName: 'Águas de Teresina Saneamento SPE S.A.', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P2', city: 'Teresina', uf: 'PI', units: ['Teresina (PI)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Seção 3 — unidade Nordeste do Grupo Aegea.' },
  { id: 'tgt-aguas-de-manaus', slug: 'aguas-de-manaus', tradeName: 'Águas de Manaus', legalName: 'Águas de Manaus S.A.', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P3', city: 'Manaus', uf: 'AM', units: ['Manaus (AM)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Seção 3 — unidade do Grupo Aegea; confirmar requisitos regionais.' },

  // Energia & Gás (11)
  { id: 'tgt-transpetro', slug: 'transpetro', tradeName: 'Transpetro', legalName: 'Petrobras Transporte S.A.', economicGroup: 'Grupo Petrobras', segment: 'ENERGIA_GAS', priority: 'P1', city: 'Suape / Nacional', uf: 'PE', units: ['Terminal Suape (PE)', 'Nacional'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://transpetro.com.br/', officialSupplierUrl: 'https://transpetro.com.br/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Canal Petronect a confirmar conforme acesso autorizado.' },
  { id: 'tgt-neoenergia', slug: 'neoenergia', tradeName: 'Neoenergia', legalName: 'Neoenergia S.A.', economicGroup: 'Grupo Iberdrola', segment: 'ENERGIA_GAS', priority: 'P1', city: 'Recife / Salvador / Natal', uf: 'PE', units: ['Pernambuco', 'Bahia', 'Rio Grande do Norte'], platformId: 'plat-websupply', channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos'], notes: 'Auditado em 07/12/2026: ComprasNeo/Websupply (comprasneo.neoenergia.com/acesso/) + qualificação GoSupply (portal.mygosupply.com) + portal global Iberdrola/SAP Ariba.' },
  { id: 'tgt-termopernambuco', slug: 'termopernambuco', tradeName: 'Termopernambuco', legalName: 'Termopernambuco S.A.', economicGroup: 'Grupo Iberdrola / Neoenergia', segment: 'ENERGIA_GAS', priority: 'P1', city: 'Ipojuca (Suape)', uf: 'PE', units: ['Complexo de Suape (PE)'], platformId: 'plat-websupply', channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-nr13', 'srv-saneamento'], notes: 'Alvo estratégico Suape — emissões, ruído, NR-13 e efluentes. Canal Neoenergia auditado em 07/12/2026: ComprasNeo/Websupply + GoSupply.' },
  { id: 'tgt-copergas', slug: 'copergas', tradeName: 'Copergás', legalName: 'Companhia Pernambucana de Gás', economicGroup: 'Companhia Pernambucana de Gás', segment: 'ENERGIA_GAS', priority: 'P1', city: 'Recife', uf: 'PE', units: ['Pernambuco'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://copergas.com.br/', officialSupplierUrl: 'https://copergas.com.br/atendimento/fornecedores/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr20', 'srv-meio-ambiente'], notes: 'Auditado em 07/12/2026: página de fornecedores confirmada (HTTP 200) + cobertura automática Lei 13.303 via TCE-PE (UJ=801).' },
  { id: 'tgt-engie', slug: 'engie-brasil', tradeName: 'ENGIE Brasil', legalName: 'ENGIE Brasil Energia S.A.', economicGroup: 'Grupo ENGIE', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Nordeste / Nacional', uf: 'BR', units: ['Geração e Transmissão'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-nr13'], notes: 'Auditado em 07/12/2026: engie.com.br protegido por WAF (HTTP 403 na sonda); validar portal de fornecedores (ref. Oracle) via navegador humano.' },
  { id: 'tgt-tag', slug: 'tag-transportadora', tradeName: 'TAG — Transportadora Associada de Gás', legalName: 'Transportadora Associada de Gás S.A.', economicGroup: 'Grupo ENGIE / CDPQ', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Nordeste / Sudeste', uf: 'BR', units: ['Malha Nordeste'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr13', 'srv-nr20', 'srv-meio-ambiente'], notes: 'Auditado em 07/12/2026: ntag.com.br protegido por WAF (HTTP 403 na sonda); validar pré-cadastro de fornecedores via navegador humano.' },
  { id: 'tgt-axia-energia', slug: 'axia-energia', tradeName: 'AXIA Energia', legalName: 'AXIA Energia', economicGroup: 'AXIA Energia', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Nacional', uf: 'BR', units: ['Operações de Geração'], platformId: 'plat-ariba', channelConfirmed: false, officialSiteUrl: 'https://axia.com.br/', officialSupplierUrl: 'https://axia.com.br/negocios/fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-nr13', 'srv-nr20'], notes: 'Auditado em 08/12/2026: jornada de fornecedores confirmada (HTTP 200, referência SAP Ariba).' },
  { id: 'tgt-nts', slug: 'nts-gas', tradeName: 'NTS — Nova Transportadora do Sudeste', legalName: 'Nova Transportadora do Sudeste S.A.', economicGroup: 'Grupo NTS', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Rio de Janeiro / Sudeste', uf: 'RJ', units: ['Malha Sudeste'], platformId: 'plat-ariba', channelConfirmed: false, officialSiteUrl: 'https://www.ntsbrasil.com/', officialSupplierUrl: 'https://www.ntsbrasil.com/seja-nossoa-fornecedora/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr13', 'srv-nr20', 'srv-ruido', 'srv-meio-ambiente'], notes: 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com link direto SAP Ariba (realm=ntsbrasil).' },
  { id: 'tgt-tbg', slug: 'tbg-gas', tradeName: 'TBG — Gasoduto Bolívia-Brasil', legalName: 'Transportadora Brasileira Gasoduto Bolívia-Brasil S.A.', economicGroup: 'TBG / Grupo Petrobras', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Rio de Janeiro / Sul-Sudeste', uf: 'RJ', units: ['Estações de Compressão'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://comprastbg.com.br/', officialSupplierUrl: 'https://www.tbg.com.br/regras-de-contratacao-para-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr13', 'srv-nr20', 'srv-emissoes-atmosfericas'], notes: 'Auditado em 08/12/2026: página de regras + Portal de Compras TBG (comprastbg.com.br) confirmados (HTTP 200).' },
  { id: 'tgt-equatorial', slug: 'equatorial-energia', tradeName: 'Equatorial Energia', legalName: 'Equatorial Energia S.A.', economicGroup: 'Grupo Equatorial', segment: 'ENERGIA_GAS', priority: 'P2', city: 'Maceió / Teresina / São Luís', uf: 'AL', units: ['Alagoas', 'Piauí', 'Maranhão'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos', 'srv-saneamento'], notes: 'Auditado em 08/12/2026: portal centralizado SupplyLabs (equatorial.supplylabs.com.br/SEJA-FORNECEDOR) confirmado (HTTP 200).' },
  { id: 'tgt-energisa', slug: 'energisa', tradeName: 'Energisa', legalName: 'Energisa S.A.', economicGroup: 'Grupo Energisa', segment: 'ENERGIA_GAS', priority: 'P2', city: 'João Pessoa / Aracaju', uf: 'PB', units: ['Paraíba', 'Sergipe'], platformId: 'plat-websupply', channelConfirmed: false, officialSiteUrl: 'https://www.energisa.com.br/', officialSupplierUrl: 'https://www.energisa.com.br/fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos'], notes: 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com cadastro Websupply (energisa1.websupply.com.br) + SCData.' },

  // Indústria (12)
  { id: 'tgt-gerdau', slug: 'gerdau', tradeName: 'Gerdau', legalName: 'Gerdau S.A.', economicGroup: 'Grupo Gerdau', segment: 'INDUSTRIA', priority: 'P1', city: 'Recife / Nacional', uf: 'PE', units: ['Açonorte (Recife-PE)', 'Nacional'], platformId: 'plat-ariba', channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://www2.gerdau.com.br/fornecedores/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-dispersao', 'srv-nr13'], notes: 'Referência inicial SAP Ariba — confirmar vigência para serviços.' },
  { id: 'tgt-braskem', slug: 'braskem', tradeName: 'Braskem', legalName: 'Braskem S.A.', economicGroup: 'Grupo Braskem', segment: 'INDUSTRIA', priority: 'P1', city: 'Camaçari / Maceió', uf: 'BA', units: ['Camaçari (BA)', 'Maceió (AL)'], platformId: 'plat-coupa', channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://www.braskem.com.br/formulario-de-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-nr20', 'srv-saneamento'], notes: 'Referência inicial Coupa — confirmar vigência e escopo.' },
  { id: 'tgt-vale', slug: 'vale', tradeName: 'Vale', legalName: 'Vale S.A.', economicGroup: 'Vale S.A.', segment: 'INDUSTRIA', priority: 'P1', city: 'Nacional', uf: 'BR', units: ['Operações Norte / Sudeste'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://vale.com/pt/cadastro-de-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-qualidade-ar', 'srv-dispersao', 'srv-ruido', 'srv-meio-ambiente'], notes: 'Verificar requisitos rigorosos de homologação.' },
  { id: 'tgt-stellantis', slug: 'stellantis', tradeName: 'Stellantis (Polo Goiana)', legalName: 'Stellantis Automóveis Brasil Ltda.', economicGroup: 'Grupo Stellantis', segment: 'INDUSTRIA', priority: 'P1', city: 'Goiana', uf: 'PE', units: ['Goiana (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.stellantis.com/en/sustainability/engaging-our-stakeholders/suppliers-and-partners', officialSupplierUrl: 'https://esupplierconnect.com/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-residuos'], notes: 'Alvo estratégico em Pernambuco. Auditado em 07/12/2026: portal global eSupplierConnect (HTTP 200 → fcagroup.esupplierconnect.com).' },
  { id: 'tgt-ambev', slug: 'ambev', tradeName: 'Ambev', legalName: 'Ambev S.A.', economicGroup: 'AB InBev / Ambev', segment: 'INDUSTRIA', priority: 'P2', city: 'Itapissuma / Camaçari', uf: 'PE', units: ['Itapissuma (PE)', 'Camaçari (BA)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: 'https://connect.ambev.com.br/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-nr13'], notes: 'Alvo de caldeiras, emissões e ETEI. Auditado em 07/12/2026: portal Ambev One Connect (HTTP 200; cadastro mediante convite do comprador).' },
  { id: 'tgt-heineken', slug: 'heineken', tradeName: 'Heineken Brasil', legalName: 'Cervejarias Kaiser Brasil S.A. (HEINEKEN)', economicGroup: 'Grupo Heineken', segment: 'INDUSTRIA', priority: 'P2', city: 'Igarassu / Alagoinhas', uf: 'PE', units: ['Igarassu (PE)', 'Alagoinhas (BA)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.heinekenbrasil.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-nr13'], notes: 'Unidade estratégica em Pernambuco. Auditado em 07/12/2026: site oficial HTTP 200; sem portal aberto de autocadastro (onboarding via Suprimentos Corporativos).' },
  { id: 'tgt-suzano', slug: 'suzano', tradeName: 'Suzano', legalName: 'Suzano S.A.', economicGroup: 'Suzano S.A.', segment: 'INDUSTRIA', priority: 'P2', city: 'Mucuri / Imperatriz', uf: 'BA', units: ['Mucuri (BA)', 'Imperatriz (MA)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.suzano.com.br/', officialSupplierUrl: 'https://www.suzano.com.br/fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-dispersao'], notes: 'Auditado em 08/12/2026: página de fornecedores confirmada (HTTP 200) com acesso a portaldofornecedor.suzano.com.br.' },
  { id: 'tgt-votorantim-cimentos', slug: 'votorantim-cimentos', tradeName: 'Votorantim Cimentos', legalName: 'Votorantim Cimentos S.A.', economicGroup: 'Grupo Votorantim', segment: 'INDUSTRIA', priority: 'P2', city: 'Nordeste / Nacional', uf: 'PE', units: ['Unidades Nordeste'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-dispersao', 'srv-ruido'], notes: 'Auditado em 08/12/2026: votorantimcimentos.com.br protegido por Cloudflare (HTTP 403 na sonda); confirmar canal SAP Ariba/EZProc humanamente.' },
  { id: 'tgt-cimento-nacional', slug: 'cimento-nacional', tradeName: 'Cimento Nacional', legalName: 'Cimento Nacional (Brennand Cimentos)', economicGroup: 'Grupo Ricardo Brennand', segment: 'INDUSTRIA', priority: 'P2', city: 'Pitimbu / Nacional', uf: 'PB', units: ['Pitimbu (PB)', 'Sete Lagoas (MG)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://cimentonacional.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-meio-ambiente'], notes: 'Auditado em 08/12/2026: site oficial HTTP 200; sem portal aberto de autocadastro.' },
  { id: 'tgt-dexco', slug: 'dexco', tradeName: 'Dexco', legalName: 'Dexco S.A.', economicGroup: 'Itaúsa / Dexco', segment: 'INDUSTRIA', priority: 'P2', city: 'Cabo de Santo Agostinho', uf: 'PE', units: ['Cabo de Santo Agostinho (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.dex.co/', officialSupplierUrl: 'https://www.dex.co/fornecedores/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-saneamento'], notes: 'Auditado em 08/12/2026: Portal de Fornecedores Dexco confirmado (HTTP 200).' },
  { id: 'tgt-pepsico', slug: 'pepsico', tradeName: 'PepsiCo Brasil', legalName: 'PepsiCo do Brasil Ltda.', economicGroup: 'PepsiCo', segment: 'INDUSTRIA', priority: 'P2', city: 'Cabo de Santo Agostinho', uf: 'PE', units: ['Cabo de Santo Agostinho (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-saneamento', 'srv-emissoes-atmosfericas', 'srv-ruido'], notes: 'Auditado em 08/12/2026: pepsico.com.br protegido por WAF (HTTP 403 na sonda); validar canal de compras por contato humano.' },
  { id: 'tgt-grupo-petropolis', slug: 'grupo-petropolis', tradeName: 'Grupo Petrópolis', legalName: 'Cervejaria Petrópolis S.A.', economicGroup: 'Grupo Petrópolis', segment: 'INDUSTRIA', priority: 'P2', city: 'Itapissuma / Alagoinhas', uf: 'PE', units: ['Itapissuma (PE)', 'Alagoinhas (BA)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.grupopetropolis.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-saneamento', 'srv-emissoes-atmosfericas', 'srv-nr13'], notes: 'Auditado em 08/12/2026: site oficial HTTP 200; sem portal aberto de autocadastro.' },

  // Portos & Infraestrutura Privados / Concessionárias (3)
  { id: 'tgt-tecon-suape', slug: 'tecon-suape', tradeName: 'Tecon Suape', legalName: 'Tecon Suape S.A.', economicGroup: 'ICTSI / Tecon Suape', segment: 'PORTOS_INFRA', priority: 'P1', city: 'Ipojuca (Suape)', uf: 'PE', units: ['Porto de Suape (Ipojuca-PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.teconsuape.com/', officialSupplierUrl: 'https://www.teconsuape.com/portalservicos/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-saneamento', 'srv-residuos'], notes: 'Operador privado em Suape. Auditado em 07/12/2026: Portal de Serviços confirmado (HTTP 200).' },
  { id: 'tgt-aena', slug: 'aena-brasil', tradeName: 'Aena Brasil', legalName: 'Aena Desenvolvimento Internacional S.A.', economicGroup: 'Grupo Aena', segment: 'PORTOS_INFRA', priority: 'P1', city: 'Recife / Nordeste', uf: 'PE', units: ['Aeroporto do Recife', 'Maceió', 'João Pessoa', 'Aracaju'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.aenabrasil.com.br/pt/index.html', officialSupplierUrl: 'https://centralhub.aenabrasil.com.br/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-saneamento', 'srv-residuos', 'srv-meio-ambiente'], notes: 'Concessionária aeroportuária Nordeste. Auditado em 07/12/2026: Aena Central Hub confirmado (HTTP 200).' },
  { id: 'tgt-wilson-sons', slug: 'wilson-sons', tradeName: 'Wilson Sons', legalName: 'Wilson Sons S.A.', economicGroup: 'Grupo Wilson Sons', segment: 'PORTOS_INFRA', priority: 'P2', city: 'Salvador / Recife', uf: 'BA', units: ['Tecon Salvador (BA)'], platformId: null, channelConfirmed: false, officialSiteUrl: null, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos'], notes: 'Auditado em 08/12/2026: wilsonsons.com.br protegido por AWS WAF (HTTP 202 JS challenge); acessar humanamente (ref. Coupa + G-certifica).' },

  // Sucroenergia (8)
  { id: 'tgt-coruripe', slug: 'usina-coruripe', tradeName: 'Usina Coruripe', legalName: 'S.A. Usina Coruripe Açúcar e Álcool', economicGroup: 'Grupo Tércio Wanderley / Coruripe', segment: 'SUCROENERGIA', priority: 'P1', city: 'Coruripe', uf: 'AL', units: ['Coruripe (AL)', 'Minas Gerais'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.usinacoruripe.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Caldeiras, emissões atmosféricas, NR-13/20 e efluentes. Auditado em 07/12/2026: site oficial HTTP 200 (/contato HTTP 200); cadastro sob demanda do depto. de compras.' },
  { id: 'tgt-caete', slug: 'usina-caete', tradeName: 'Usina Caeté', legalName: 'Usina Caeté S.A.', economicGroup: 'Grupo Carlos Lyra', segment: 'SUCROENERGIA', priority: 'P1', city: 'São Miguel dos Campos', uf: 'AL', units: ['São Miguel dos Campos (AL)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://usinacaete.com/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Caldeiras, emissões e efluentes. Auditado em 07/12/2026: site Grupo Carlos Lyra HTTP 200 (publica Manual de Boas Práticas para Fornecedores); sem autocadastro aberto.' },
  { id: 'tgt-trapiche', slug: 'usina-trapiche', tradeName: 'Usina Trapiche', legalName: 'Usina Trapiche S.A.', economicGroup: 'Grupo Brennand / Trapiche', segment: 'SUCROENERGIA', priority: 'P1', city: 'Sirinhaém', uf: 'PE', units: ['Sirinhaém (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.usinaserragrande.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Usina localizada em Pernambuco. Auditado em 07/12/2026: portal conjunto Serra Grande / Trapiche HTTP 200 (compras via Departamento de Compras).' },
  { id: 'tgt-petribu', slug: 'usina-petribu', tradeName: 'Usina Petribu', legalName: 'Usina Petribu S.A.', economicGroup: 'Grupo Petribu', segment: 'SUCROENERGIA', priority: 'P1', city: 'Lagoa de Itaenga', uf: 'PE', units: ['Lagoa de Itaenga (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.petribu.com.br/', officialSupplierUrl: 'https://www.petribu.com.br/sejaumfornecedor', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Usina localizada em Pernambuco. Auditado em 07/12/2026: /sejaumfornecedor e /portaldofornecedor confirmados (HTTP 200).' },
  { id: 'tgt-raizen', slug: 'raizen', tradeName: 'Raízen', legalName: 'Raízen S.A.', economicGroup: 'Grupo Raízen (Cosan / Shell)', segment: 'SUCROENERGIA', priority: 'P2', city: 'Nacional', uf: 'BR', units: ['Bioparques & Terminais'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.raizen.com.br/', officialSupplierUrl: 'https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20'], notes: 'Auditado em 08/12/2026: Portal dos Fornecedores Raízen confirmado (HTTP 200) com cadastro via Linkana (/portais-e-sistemas).' },
  { id: 'tgt-sao-martinho', slug: 'sao-martinho', tradeName: 'São Martinho', legalName: 'São Martinho S.A.', economicGroup: 'Grupo São Martinho', segment: 'SUCROENERGIA', priority: 'P2', city: 'Pradópolis / Quirinópolis', uf: 'SP', units: ['Usina São Martinho (SP)', 'Boa Vista (GO)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.saomartinho.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Auditado em 08/12/2026: site oficial HTTP 200; portal público listado é de cana (serviços industriais/ambientais via Suprimentos, ref. Paradigma).' },
  { id: 'tgt-tercio-wanderley', slug: 'tercio-wanderley', tradeName: 'Grupo Tércio Wanderley', legalName: 'Grupo Tércio Wanderley (Unidades Sucroenergéticas)', economicGroup: 'Grupo Tércio Wanderley', segment: 'SUCROENERGIA', priority: 'P1', city: 'Coruripe', uf: 'AL', units: ['Coruripe (AL)', 'Unidades MG'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.usinacoruripe.com.br/', officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Seção 4 — controlador sucroenergético em Alagoas (Usina Coruripe). Auditado em 07/12/2026: site oficial HTTP 200.' },
  { id: 'tgt-usina-sao-jose', slug: 'usina-sao-jose', tradeName: 'Usina São José', legalName: 'Usina São José S.A.', economicGroup: 'Grupo Cavalcanti Petribú', segment: 'SUCROENERGIA', priority: 'P1', city: 'Igarassu', uf: 'PE', units: ['Igarassu (PE)'], platformId: null, channelConfirmed: false, officialSiteUrl: 'https://www.saojoseagroindustrial.com.br/', officialSupplierUrl: 'https://www.saojoseagroindustrial.com.br/portal-do-fornecedor', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Seção 4 — P1 Pernambuco (RMR Norte). Auditado em 07/12/2026: Portal do Fornecedor confirmado (HTTP 200).' }
]);

export function createDefaultPrivateCompanyHomologation(fallbackStatus = PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO) {
  const safe = fallbackStatus in PRIVATE_SUPPLIER_STATUS_META
    ? fallbackStatus
    : PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO;
  return {
    'excelencia-ambiental': safe,
    'veeluen-solutions': safe
  };
}

export function normalizePrivateCompanyHomologation(rawMap, fallbackStatus = PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO) {
  const base = createDefaultPrivateCompanyHomologation(fallbackStatus);
  if (rawMap && typeof rawMap === 'object') {
    for (const cid of VALID_COMPANY_IDS) {
      if (rawMap[cid] && rawMap[cid] in PRIVATE_SUPPLIER_STATUS_META) {
        base[cid] = rawMap[cid];
      }
    }
  }
  return base;
}

export function deriveConsolidatedPrivateStatus(byCompany, fallbackStatus = PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO) {
  const values = VALID_COMPANY_IDS.map((cid) => byCompany?.[cid]).filter(Boolean);
  if (values.includes(PRIVATE_SUPPLIER_STATUS.HOMOLOGADO)) return PRIVATE_SUPPLIER_STATUS.HOMOLOGADO;
  if (values.includes(PRIVATE_SUPPLIER_STATUS.HOMOLOGACAO_PENDENTE)) return PRIVATE_SUPPLIER_STATUS.HOMOLOGACAO_PENDENTE;
  if (values.includes(PRIVATE_SUPPLIER_STATUS.DOCUMENTOS_ENVIADOS)) return PRIVATE_SUPPLIER_STATUS.DOCUMENTOS_ENVIADOS;
  if (values.includes(PRIVATE_SUPPLIER_STATUS.CADASTRO_SOLICITADO)) return PRIVATE_SUPPLIER_STATUS.CADASTRO_SOLICITADO;
  if (values.includes(PRIVATE_SUPPLIER_STATUS.INTERVENCAO_NECESSARIA)) return PRIVATE_SUPPLIER_STATUS.INTERVENCAO_NECESSARIA;
  if (values.length > 0 && values.every((v) => v === PRIVATE_SUPPLIER_STATUS.NAO_APLICAVEL)) return PRIVATE_SUPPLIER_STATUS.NAO_APLICAVEL;
  if (values.length > 0 && values.every((v) => v === PRIVATE_SUPPLIER_STATUS.BLOQUEADO)) return PRIVATE_SUPPLIER_STATUS.BLOQUEADO;
  return fallbackStatus in PRIVATE_SUPPLIER_STATUS_META
    ? fallbackStatus
    : PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO;
}

function parseSafePositiveMoney(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : null;
  }
  const str = String(raw).replace(/[^\d,.-]/g, '').trim();
  if (!str) return null;
  const normalized = str.includes(',') ? str.replace(/\./g, '').replace(',', '.') : str;
  const num = Number(normalized);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function validateSafeOptionalUrl(rawUrl, fieldLabel = 'URL') {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  const check = validateExternalOfficialUrl(trimmed, { requireOfficialDomain: false });
  if (!check.valid) {
    throw new Error(`${fieldLabel} inválida ou bloqueada pela política de segurança: ${check.reason}`);
  }
  return trimmed;
}

function cloneDefaultTargets() {
  return CANONICAL_PRIVATE_TARGETS.map((t) => ({
    ...t,
    legalName: t.legalName || t.tradeName,
    city: t.city || '',
    cnpj: '',
    supplierStatus: PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO,
    supplierStatusByCompany: createDefaultPrivateCompanyHomologation(PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO),
    commercialOwner: '',
    nextAction: 'Confirmar canal de compras e requisitos de cadastro.',
    units: [...t.units],
    companyIds: [...t.companyIds],
    serviceIds: [...t.serviceIds],
    contactHistory: [],
    isTargetOnly: true
  }));
}

function cloneDefaultPlatforms() {
  return CANONICAL_PRIVATE_PLATFORMS.map((p) => ({
    ...p,
    automationAllowed: false,
    buyerReferences: [...(p.buyerReferences || [])]
  }));
}

/**
 * Remove linhas com potenciais segredos/credenciais e sanitiza parâmetros sensíveis em URLs
 * antes de processar ou salvar resumo de mensagem autorizada.
 */
export function redactSensitiveMessageLines(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const sensitiveLineRegex =
    /\b(senha|password|passwd|token|api[_-]?key|secret|authorization|bearer|cookie|cpf\s*:\s*\d|otp|c[oó]digo\s+de\s+verifica[cç][aã]o|verification\s+code|pin\s+de\s+acesso)\b/i;
  const sensitiveQueryRegex =
    /([?&])(token|access_token|id_token|auth|sig|signature|key|apikey|api_key|session|code|ticket|magic)=([^&\s]+)/gi;
  const jwtInlineRegex = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;

  const redactedLines = [];
  let redactedCount = 0;
  let redactedTokensCount = 0;

  for (const line of lines) {
    if (sensitiveLineRegex.test(line)) {
      redactedCount += 1;
      continue;
    }

    let cleaned = line;
    cleaned = cleaned.replace(sensitiveQueryRegex, (_m, sep, key) => {
      redactedTokensCount += 1;
      return `${sep}${key}=[REDACTED]`;
    });
    cleaned = cleaned.replace(jwtInlineRegex, () => {
      redactedTokensCount += 1;
      return '[JWT_REDACTED]';
    });

    redactedLines.push(cleaned);
  }

  return {
    sanitizedText: redactedLines.join('\n').trim(),
    redactedCount,
    redactedTokensCount
  };
}

/**
 * Extrai cabeçalhos mínimos (From, Subject, Date) e corpo textual de um arquivo .eml local.
 * Sem acesso externo, sem execução de scripts e com limite rígido de tamanho (512 KB).
 */
export function extractTextFromEml(rawEml, { maxBytes = MAX_AUTHORIZED_EMAIL_BYTES } = {}) {
  const source = String(rawEml || '');
  if (!source.trim()) {
    throw new Error('Conteúdo do arquivo .eml vazio.');
  }
  const approxBytes = new TextEncoder().encode(source).length;
  if (approxBytes > maxBytes) {
    throw new Error(`Arquivo .eml excede o limite seguro de ${Math.round(maxBytes / 1024)} KB.`);
  }

  const normalized = source.replace(/\r\n/g, '\n');
  const splitIdx = normalized.indexOf('\n\n');
  const headerBlock = splitIdx > 0 ? normalized.slice(0, splitIdx) : normalized;
  let bodyBlock = splitIdx > 0 ? normalized.slice(splitIdx + 2) : '';

  // Unfold RFC-2822 wrapped headers
  const unfoldedHeaders = headerBlock.replace(/\n[ \t]+/g, ' ');
  const fromMatch = unfoldedHeaders.match(/^From:\s*(.+)$/im);
  const subjectMatch = unfoldedHeaders.match(/^Subject:\s*(.+)$/im);
  const dateMatch = unfoldedHeaders.match(/^Date:\s*(.+)$/im);

  // Decodificação conservadora de quoted-printable
  bodyBlock = bodyBlock
    .replace(/=\n/g, '')
    .replace(/=3D/gi, '=')
    .replace(/=20/g, ' ');

  // Remove partes multipart base64/anexos binários e sanitiza HTML se presente
  const boundaryMatch = unfoldedHeaders.match(/boundary="?([^"\s;]+)"?/i);
  if (boundaryMatch) {
    const parts = bodyBlock.split(`--${boundaryMatch[1]}`);
    const textPart = parts.find((p) => /Content-Type:\s*text\/plain/i.test(p));
    const htmlPart = parts.find((p) => /Content-Type:\s*text\/html/i.test(p));
    const chosen = textPart || htmlPart || bodyBlock;
    const partBodyIdx = chosen.indexOf('\n\n');
    bodyBlock = partBodyIdx > 0 ? chosen.slice(partBodyIdx + 2) : chosen;
  }

  if (/<html|<body|<div|<p\b|<table/i.test(bodyBlock)) {
    bodyBlock = sanitizeUntrustedHtml(bodyBlock)
      .replace(/<\/(p|div|tr|li|h[1-6])>|<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }

  const lines = [];
  if (fromMatch) lines.push(`From: ${fromMatch[1].trim()}`);
  if (subjectMatch) lines.push(`Subject: ${subjectMatch[1].trim()}`);
  if (dateMatch) lines.push(`Date: ${dateMatch[1].trim()}`);
  if (bodyBlock.trim()) lines.push(bodyBlock.trim());

  return lines.join('\n');
}

/**
 * Interpreta uma mensagem/e-mail (.eml ou texto) de convite de cotação privada SOMENTE quando há
 * consentimento expresso (V2 Seção 5: escopo mínimo + consentimento + zero armazenamento de credenciais).
 */
export function parseAuthorizedInviteMessage(rawMessage, options = {}) {
  if (options.consentConfirmed !== true) {
    throw new Error(
      'Consentimento expresso obrigatório: confirme a autorização para importar apenas os dados mínimos deste convite.'
    );
  }

  const looksLikeEml =
    options.isEml === true ||
    (/^(MIME-Version|Return-Path|Delivered-To|Received):/im.test(String(rawMessage || '')) &&
      /^Subject:/im.test(String(rawMessage || '')));

  const preparedText = looksLikeEml ? extractTextFromEml(rawMessage) : String(rawMessage || '');
  const { sanitizedText, redactedCount, redactedTokensCount } = redactSensitiveMessageLines(preparedText);
  if (!sanitizedText || sanitizedText.length < 15) {
    throw new Error('Mensagem muito curta ou vazia após sanitização.');
  }

  // Extrai apenas campos mínimos (remetente/domínio, assunto, código RFQ/cotação, prazo, plataforma e objeto resumido)
  const fromMatch = sanitizedText.match(/(?:de|from)\s*:\s*[^\n<]*<?([a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,}))>?/i);
  const senderDomain = fromMatch ? fromMatch[2].toLowerCase() : null;

  const subjectMatch = sanitizedText.match(/(?:assunto|subject)\s*:\s*(.+)/i);
  const rfqMatch = sanitizedText.match(/\b(RFQ|RFP|RFI|COT|PED|REQ)[\s#:-]*([A-Z0-9./-]{3,24})\b/i);
  const dateBrMatch = sanitizedText.match(/\b(\d{2})\/(\d{2})\/(20\d{2})\b/);
  const dateIsoMatch = sanitizedText.match(/\b(20\d{2}-\d{2}-\d{2})\b/);

  let deadlineIso = null;
  if (dateIsoMatch) {
    deadlineIso = dateIsoMatch[1];
  } else if (dateBrMatch) {
    deadlineIso = `${dateBrMatch[3]}-${dateBrMatch[2]}-${dateBrMatch[1]}`;
  }

  const lower = sanitizedText.toLowerCase();
  let detectedPlatformId = null;
  if (lower.includes('ariba')) detectedPlatformId = 'plat-ariba';
  else if (lower.includes('mercado eletronico') || lower.includes('mercado eletrônico') || lower.includes('me.com.br')) detectedPlatformId = 'plat-me';
  else if (lower.includes('coupa')) detectedPlatformId = 'plat-coupa';
  else if (lower.includes('websupply')) detectedPlatformId = 'plat-websupply';
  else if (lower.includes('nimbi')) detectedPlatformId = 'plat-nimbi';
  else if (lower.includes('bionexo')) detectedPlatformId = 'plat-bionexo';
  else if (lower.includes('oracle')) detectedPlatformId = 'plat-oracle';

  const summaryObject = sanitizedText
    .replace(/^(de|from|para|to|assunto|subject|date)\s*:.*$/gim, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 420);

  const qual = qualifyOpportunitySync({
    id: 'private-import-preview',
    object: `${subjectMatch?.[1] || ''} ${summaryObject}`,
    state: 'PE',
    daysLeft: 10
  });

  const companyId =
    qual.matchedCompanies.length === 2
      ? 'ALL'
      : qual.matchedCompanies[0] || 'ALL';

  const serviceIds = Array.from(
    new Set([
      ...(qual.byCompany['excelencia-ambiental']?.service_ids || []),
      ...(qual.byCompany['veeluen-solutions']?.service_ids || [])
    ])
  );

  // Tenta sugerir alvo catalogado pelo domínio do remetente ou menção no assunto/texto
  let suggestedAccountId = null;
  if (Array.isArray(options.accounts) && options.accounts.length > 0) {
    const domainToken = senderDomain ? senderDomain.split('.')[0] : '';
    const matchAcc = options.accounts.find((acc) => {
      const slugToken = normalizeTextToken(acc.tradeName, 32);
      if (domainToken && domainToken.length >= 3 && (slugToken.includes(domainToken) || domainToken.includes(slugToken))) {
        return true;
      }
      return lower.includes((acc.tradeName || '').toLowerCase());
    });
    if (matchAcc) suggestedAccountId = matchAcc.id;
  }

  return {
    title: (subjectMatch?.[1] || summaryObject.slice(0, 90) || 'Convite de Cotação Privada').trim(),
    object: summaryObject || sanitizedText.slice(0, 420),
    externalRfqCode: rfqMatch ? `${rfqMatch[1].toUpperCase()}-${rfqMatch[2]}` : null,
    deadlineAt: deadlineIso,
    platformId: detectedPlatformId,
    senderDomain,
    suggestedAccountId,
    companyId,
    serviceIds,
    redactedLinesCount: redactedCount,
    redactedTokensCount,
    isEmlParsed: looksLikeEml,
    consentRecorded: true
  };
}

export class PrivateProcurementService {
  constructor() {
    this.platforms = this.loadLocalPlatforms();
    this.accounts = this.loadLocalAccounts();
    this.invitations = this.loadLocalInvitations();
    this.cloudMode = 'local_fallback'; // 'local_fallback' | 'migration_pending' | 'cloud_synced'
  }

  getCloudMode() {
    return this.cloudMode;
  }

  _mapPlatformFromCloud(row) {
    if (!row || !row.id) return null;
    const safeStatus = row.status in PRIVATE_PLATFORM_STATUS_META ? row.status : 'a_validar';
    return {
      id: row.id,
      slug: row.slug || row.id,
      name: row.name,
      entryDomain: row.entry_domain || '',
      priority: ['P1', 'P2', 'P3'].includes(row.priority) ? row.priority : 'P2',
      status: safeStatus,
      automationAllowed: false, // Política inegociável V2 Seção 5
      treatmentNotes: row.treatment_notes || '',
      buyerReferences: Array.isArray(row.buyer_references) ? row.buyer_references : []
    };
  }

  _mapPlatformToCloud(plat) {
    const safeStatus = plat.status in PRIVATE_PLATFORM_STATUS_META ? plat.status : 'a_validar';
    return {
      id: plat.id,
      slug: plat.slug,
      name: plat.name,
      entry_domain: plat.entryDomain,
      priority: ['P1', 'P2', 'P3'].includes(plat.priority) ? plat.priority : 'P2',
      status: safeStatus,
      automation_allowed: false,
      treatment_notes: plat.treatmentNotes || null,
      buyer_references: Array.isArray(plat.buyerReferences) ? plat.buyerReferences : []
    };
  }

  _mapAccountFromCloud(row) {
    if (!row || !row.id) return null;
    const baseStatus = row.supplier_status || PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO;
    const byCompany = normalizePrivateCompanyHomologation(row.supplier_status_by_company, baseStatus);
    return {
      id: row.id,
      slug: row.slug,
      tradeName: row.trade_name,
      legalName: row.legal_name || row.trade_name,
      cnpj: row.cnpj || '',
      economicGroup: row.economic_group || row.trade_name,
      segment: row.segment || 'INDUSTRIA',
      priority: row.priority || 'P2',
      city: row.city || '',
      uf: row.uf || 'BR',
      units: Array.isArray(row.units) ? row.units : [],
      platformId: row.platform_id || null,
      channelConfirmed: Boolean(row.channel_confirmed),
      officialSiteUrl: row.official_site_url || null,
      officialSupplierUrl: row.official_supplier_url || null,
      supplierStatus: deriveConsolidatedPrivateStatus(byCompany, baseStatus),
      supplierStatusByCompany: byCompany,
      companyIds: Array.isArray(row.company_ids) ? row.company_ids : [],
      serviceIds: Array.isArray(row.service_ids) ? row.service_ids : [],
      commercialOwner: row.commercial_owner || '',
      nextAction: row.next_action || '',
      contactHistory: Array.isArray(row.contact_history) ? row.contact_history : [],
      notes: row.notes || '',
      isTargetOnly: true,
      updatedAt: row.updated_at || new Date().toISOString()
    };
  }

  _mapAccountToCloud(acc) {
    const byCompany = normalizePrivateCompanyHomologation(acc.supplierStatusByCompany, acc.supplierStatus);
    return {
      id: acc.id,
      slug: acc.slug,
      trade_name: acc.tradeName,
      legal_name: acc.legalName || acc.tradeName,
      cnpj: acc.cnpj || null,
      economic_group: acc.economicGroup || acc.tradeName,
      segment: acc.segment || 'INDUSTRIA',
      priority: acc.priority || 'P2',
      city: acc.city || null,
      uf: acc.uf || 'BR',
      units: Array.isArray(acc.units) ? acc.units : [],
      platform_id: acc.platformId || null,
      channel_confirmed: Boolean(acc.channelConfirmed),
      official_site_url: acc.officialSiteUrl || null,
      official_supplier_url: acc.officialSupplierUrl || null,
      supplier_status: deriveConsolidatedPrivateStatus(byCompany, acc.supplierStatus),
      supplier_status_by_company: byCompany,
      company_ids: Array.isArray(acc.companyIds) ? acc.companyIds : [],
      service_ids: Array.isArray(acc.serviceIds) ? acc.serviceIds : [],
      commercial_owner: acc.commercialOwner || null,
      next_action: acc.nextAction || null,
      contact_history: Array.isArray(acc.contactHistory) ? acc.contactHistory : [],
      notes: acc.notes || null
    };
  }

  _mapInviteFromCloud(row) {
    if (!row || !row.id) return null;
    return {
      id: row.id,
      targetAccountId: row.target_account_id || null,
      buyerName: row.buyer_name,
      unitName: row.unit_name || null,
      platformId: row.platform_id || null,
      kind: row.kind || 'CONVITE',
      externalRfqCode: row.external_rfq_code || null,
      companyId: row.company_id || 'ALL',
      serviceIds: Array.isArray(row.service_ids) ? row.service_ids : [],
      title: row.title,
      object: row.object,
      receivedAt: row.received_at || new Date().toISOString(),
      deadlineAt: row.deadline_at || null,
      estimatedValue: row.estimated_value !== null && row.estimated_value !== undefined ? Number(row.estimated_value) : null,
      proposedValue: row.proposed_value !== null && row.proposed_value !== undefined ? Number(row.proposed_value) : null,
      valueStatus: row.value_status || VALUE_STATUS.NAO_INFORMADO,
      inviteStatus: row.invite_status || PRIVATE_INVITE_STATUS.CONVITE_RECEBIDO,
      importSource: row.import_source || 'manual',
      consentRecorded: Boolean(row.consent_recorded),
      consentActor: row.consent_actor || null,
      consentAt: row.consent_at || null,
      senderDomain: row.sender_domain || null,
      ownerName: row.owner_name || null,
      nextAction: row.next_action || '',
      notes: row.notes || '',
      updatedAt: row.updated_at || new Date().toISOString()
    };
  }

  _mapInviteToCloud(inv) {
    return {
      id: inv.id,
      target_account_id: inv.targetAccountId || null,
      buyer_name: inv.buyerName,
      unit_name: inv.unitName || null,
      platform_id: inv.platformId || null,
      kind: inv.kind || 'CONVITE',
      external_rfq_code: inv.externalRfqCode || null,
      company_id: inv.companyId || 'ALL',
      service_ids: Array.isArray(inv.serviceIds) ? inv.serviceIds : [],
      title: inv.title,
      object: inv.object,
      received_at: inv.receivedAt || new Date().toISOString(),
      deadline_at: inv.deadlineAt || null,
      estimated_value: inv.estimatedValue ?? null,
      proposed_value: inv.proposedValue ?? null,
      value_status: inv.valueStatus || VALUE_STATUS.NAO_INFORMADO,
      invite_status: inv.inviteStatus || PRIVATE_INVITE_STATUS.CONVITE_RECEBIDO,
      import_source: inv.importSource || 'manual',
      consent_recorded: Boolean(inv.consentRecorded),
      consent_actor: inv.consentActor || null,
      consent_at: inv.consentAt || null,
      sender_domain: inv.senderDomain || null,
      owner_name: inv.ownerName || null,
      next_action: inv.nextAction || null,
      notes: inv.notes || null
    };
  }

  async _persistPlatformToCloud(plat, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!plat || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      const res = await fetchImpl(`${client.config.url}/rest/v1/private_platforms`, {
        method: 'POST',
        headers: client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(this._mapPlatformToCloud(plat))
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async _persistAccountToCloud(acc, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!acc || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      const res = await fetchImpl(`${client.config.url}/rest/v1/private_target_accounts`, {
        method: 'POST',
        headers: client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(this._mapAccountToCloud(acc))
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async _persistInvitationToCloud(inv, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!inv || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      if (inv.targetAccountId) {
        const parentAccount = this.accounts.find((a) => a.id === inv.targetAccountId);
        if (parentAccount) {
          await this._persistAccountToCloud(parentAccount, { fetchImpl, client });
        }
      }
      const res = await fetchImpl(`${client.config.url}/rest/v1/private_invitations`, {
        method: 'POST',
        headers: client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(this._mapInviteToCloud(inv))
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async syncWithCloud({ fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!client?.isConfigured()) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode };
    }
    try {
      const headers = client.getHeaders();
      const [accRes, invRes, platRes] = await Promise.all([
        fetchImpl(`${client.config.url}/rest/v1/private_target_accounts?order=priority.asc,trade_name.asc`, { method: 'GET', headers }),
        fetchImpl(`${client.config.url}/rest/v1/private_invitations?order=updated_at.desc&limit=200`, { method: 'GET', headers }),
        fetchImpl(`${client.config.url}/rest/v1/private_platforms?order=priority.asc,name.asc`, { method: 'GET', headers }).catch(() => null)
      ]);

      if (accRes.status === 404 || invRes.status === 404) {
        this.cloudMode = 'migration_pending';
        return { synced: false, mode: this.cloudMode };
      }
      if (!accRes.ok || !invRes.ok) {
        this.cloudMode = 'local_fallback';
        return { synced: false, mode: this.cloudMode };
      }

      const [remoteAccsRaw, remoteInvsRaw] = await Promise.all([accRes.json(), invRes.json()]);
      const remoteAccs = Array.isArray(remoteAccsRaw) ? remoteAccsRaw.map((r) => this._mapAccountFromCloud(r)).filter(Boolean) : [];
      const remoteInvs = Array.isArray(remoteInvsRaw) ? remoteInvsRaw.map((r) => this._mapInviteFromCloud(r)).filter(Boolean) : [];

      this.cloudMode = 'cloud_synced';
      if (platRes?.ok) {
        try {
          const remotePlatsRaw = await platRes.json();
          const remotePlats = Array.isArray(remotePlatsRaw) ? remotePlatsRaw.map((r) => this._mapPlatformFromCloud(r)).filter(Boolean) : [];
          if (remotePlats.length > 0) {
            const pById = new Map(this.platforms.map((p) => [p.id, p]));
            for (const rp of remotePlats) pById.set(rp.id, rp);
            this.platforms = Array.from(pById.values());
            this.saveLocalPlatforms();
          }
        } catch {
          // Mantém catálogo local de plataformas
        }
      }
      if (remoteAccs.length > 0) {
        const byId = new Map(this.accounts.map((a) => [a.id, a]));
        for (const r of remoteAccs) byId.set(r.id, r);
        this.accounts = Array.from(byId.values());
        this.saveLocalAccounts();
      }
      if (remoteInvs.length > 0) {
        const byId = new Map(this.invitations.map((i) => [i.id, i]));
        for (const r of remoteInvs) byId.set(r.id, r);
        this.invitations = Array.from(byId.values());
        this.saveLocalInvitations();
      }

      return {
        synced: true,
        mode: this.cloudMode,
        platformsCount: this.platforms.length,
        accountsCount: this.accounts.length,
        invitationsCount: this.invitations.length
      };
    } catch (err) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }

  mergePlatformsWithSeed(existing) {
    const byId = new Map(
      existing.map((p) => [
        p.id,
        {
          ...p,
          automationAllowed: false,
          status: p.status in PRIVATE_PLATFORM_STATUS_META ? p.status : 'a_validar'
        }
      ])
    );

    for (const seed of cloneDefaultPlatforms()) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
        continue;
      }
      const cur = byId.get(seed.id);
      const seedAudited = String(seed.treatmentNotes || '').includes('Auditado ');
      const curAudited = String(cur.treatmentNotes || '').includes('Auditado ');
      const shouldPromote =
        !cur.userStatusOverride &&
        (
          (cur.status === 'a_validar' && seed.status !== 'a_validar') ||
          (seedAudited && !curAudited)
        );
      if (shouldPromote) {
        byId.set(seed.id, {
          ...cur,
          name: seed.name,
          entryDomain: seed.entryDomain || cur.entryDomain,
          priority: seed.priority || cur.priority,
          status: seed.status,
          automationAllowed: false,
          treatmentNotes: seed.treatmentNotes || cur.treatmentNotes,
          buyerReferences: Array.isArray(seed.buyerReferences) && seed.buyerReferences.length > 0
            ? [...seed.buyerReferences]
            : cur.buyerReferences || []
        });
      }
    }

    return Array.from(byId.values());
  }

  loadLocalPlatforms() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(PLATFORMS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const merged = this.mergePlatformsWithSeed(parsed);
            const serialized = JSON.stringify(merged);
            if (serialized !== raw) {
              try {
                window.localStorage.setItem(PLATFORMS_STORAGE_KEY, serialized);
              } catch { }
            }
            return merged;
          }
        }
      }
    } catch { }
    return cloneDefaultPlatforms();
  }

  saveLocalPlatforms() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PLATFORMS_STORAGE_KEY, JSON.stringify(this.platforms));
      }
    } catch { }
    EventBus.emit(V2_PRIVATE_UPDATED_EVENT, this.getSnapshot());
  }

  mergeAccountsWithSeed(existing) {
    const byId = new Map(
      existing.map((acc) => {
        const byCompany = normalizePrivateCompanyHomologation(acc.supplierStatusByCompany, acc.supplierStatus);
        return [
          acc.id,
          {
            ...acc,
            legalName: acc.legalName || acc.tradeName,
            city: acc.city || '',
            officialSiteUrl: acc.officialSiteUrl || null,
            supplierStatusByCompany: byCompany,
            supplierStatus: deriveConsolidatedPrivateStatus(byCompany, acc.supplierStatus),
            contactHistory: Array.isArray(acc.contactHistory) ? acc.contactHistory : [],
            units: Array.isArray(acc.units) ? acc.units : [],
            isTargetOnly: true
          }
        ];
      })
    );

    for (const seed of cloneDefaultTargets()) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
        continue;
      }
      const cur = byId.get(seed.id);
      const seedAudited = String(seed.notes || '').includes('Auditado em');
      const curAudited = String(cur.notes || '').includes('Auditado em');
      byId.set(seed.id, {
        ...cur,
        officialSupplierUrl: cur.officialSupplierUrl || seed.officialSupplierUrl || null,
        officialSiteUrl: cur.officialSiteUrl || seed.officialSiteUrl || null,
        platformId: cur.platformId || seed.platformId || null,
        channelConfirmed: Boolean(cur.channelConfirmed || seed.channelConfirmed),
        notes: !cur.userNotesEdited && seedAudited && !curAudited ? seed.notes : cur.notes
      });
    }
    return Array.from(byId.values());
  }

  loadLocalAccounts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const merged = this.mergeAccountsWithSeed(parsed);
            const serialized = JSON.stringify(merged);
            if (serialized !== raw) {
              try {
                window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, serialized);
              } catch { }
            }
            return merged;
          }
        }
      }
    } catch { }
    return cloneDefaultTargets();
  }

  saveLocalAccounts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(this.accounts));
      }
    } catch { }
    EventBus.emit(V2_PRIVATE_UPDATED_EVENT, this.getSnapshot());
  }

  loadLocalInvitations() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(INVITES_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch { }
    return []; // ZERO convites fictícios em produção!
  }

  saveLocalInvitations() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(INVITES_STORAGE_KEY, JSON.stringify(this.invitations));
      }
    } catch { }
    EventBus.emit(V2_PRIVATE_UPDATED_EVENT, this.getSnapshot());
  }

  listPlatforms() {
    return [...this.platforms];
  }

  listTargetAccounts() {
    return [...this.accounts];
  }

  listInvitations() {
    return [...this.invitations];
  }

  getAccountHomologationStatus(account, companyId = null) {
    if (!account) return PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO;
    if (companyId && VALID_COMPANY_IDS.includes(companyId)) {
      return (
        account.supplierStatusByCompany?.[companyId] ||
        account.supplierStatus ||
        PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO
      );
    }
    return account.supplierStatus || PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO;
  }

  getMetrics(companyScope = 'ALL') {
    const scopedAccounts =
      companyScope && companyScope !== 'ALL'
        ? this.accounts.filter((a) => !Array.isArray(a.companyIds) || a.companyIds.length === 0 || a.companyIds.includes(companyScope))
        : this.accounts;

    const scopedInvites =
      companyScope && companyScope !== 'ALL'
        ? this.invitations.filter((i) => !i.companyId || i.companyId === 'ALL' || i.companyId === companyScope)
        : this.invitations;

    const resolveStatus = (acc) =>
      companyScope && companyScope !== 'ALL'
        ? this.getAccountHomologationStatus(acc, companyScope)
        : acc.supplierStatus;

    const totalTargets = scopedAccounts.length;
    const homologatedCount = scopedAccounts.filter(
      (a) => resolveStatus(a) === PRIVATE_SUPPLIER_STATUS.HOMOLOGADO
    ).length;
    const homologatedExcelencia = this.accounts.filter(
      (a) => this.getAccountHomologationStatus(a, 'excelencia-ambiental') === PRIVATE_SUPPLIER_STATUS.HOMOLOGADO
    ).length;
    const homologatedVeeluen = this.accounts.filter(
      (a) => this.getAccountHomologationStatus(a, 'veeluen-solutions') === PRIVATE_SUPPLIER_STATUS.HOMOLOGADO
    ).length;
    const inHomologationCount = scopedAccounts.filter((a) =>
      [
        PRIVATE_SUPPLIER_STATUS.CADASTRO_SOLICITADO,
        PRIVATE_SUPPLIER_STATUS.DOCUMENTOS_ENVIADOS,
        PRIVATE_SUPPLIER_STATUS.HOMOLOGACAO_PENDENTE,
        PRIVATE_SUPPLIER_STATUS.INTERVENCAO_NECESSARIA
      ].includes(resolveStatus(a))
    ).length;
    const activeInvitesCount = scopedInvites.filter(
      (i) =>
        ![
          PRIVATE_INVITE_STATUS.GANHA,
          PRIVATE_INVITE_STATUS.PERDIDA,
          PRIVATE_INVITE_STATUS.DESISTIDA
        ].includes(i.inviteStatus)
    ).length;

    return {
      totalTargets,
      homologatedCount,
      homologatedExcelencia,
      homologatedVeeluen,
      inHomologationCount,
      totalInvitations: scopedInvites.length,
      activeInvitesCount,
      platformsCount: this.platforms.length
    };
  }

  getSnapshot() {
    return {
      platforms: this.listPlatforms(),
      accounts: this.listTargetAccounts(),
      invitations: this.listInvitations(),
      metrics: this.getMetrics()
    };
  }

  /**
   * Cadastra nova plataforma B2B privada (sempre automationAllowed = false e status != 'ativa').
   */
  createPlatform(payload, actor = null) {
    const name = String(payload?.name || '').trim();
    const entryDomain = String(payload?.entryDomain || '')
      .trim()
      .replace(/^https?:\/\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();

    if (!name || !entryDomain) {
      throw new Error('Nome e domínio principal da plataforma B2B são obrigatórios.');
    }
    if (payload?.automationAllowed === true) {
      throw new Error('Política de segurança V2 Seção 5: automação restrita é proibida em plataformas privadas.');
    }

    const requestedStatus = String(payload?.status || 'a_validar').trim();
    if (requestedStatus === 'ativa' || !(requestedStatus in PRIVATE_PLATFORM_STATUS_META)) {
      throw new Error('Plataformas privadas não podem ser ativadas para automação; use a_validar, disponivel_manualmente, intervencao_necessaria ou pausada.');
    }

    const baseSlug = normalizeTextToken(name, 36) || `plat-${Date.now()}`;
    const slug = this.platforms.some((p) => p.slug === baseSlug)
      ? `${baseSlug}-${Date.now().toString().slice(-4)}`
      : baseSlug;

    const refs = Array.isArray(payload?.buyerReferences)
      ? payload.buyerReferences.map((r) => String(r).trim()).filter(Boolean)
      : String(payload?.buyerReferences || '')
        .split(/[,;\n]+/)
        .map((r) => r.trim())
        .filter(Boolean);

    const created = {
      id: `plat-${slug}`,
      slug,
      name,
      entryDomain,
      priority: ['P1', 'P2', 'P3'].includes(payload?.priority) ? payload.priority : 'P2',
      status: requestedStatus,
      automationAllowed: false,
      treatmentNotes: String(payload?.treatmentNotes || 'Acesso humano obrigatório; proibido login automatizado ou envio automático de propostas.').trim(),
      buyerReferences: refs
    };

    this.platforms = [...this.platforms, created];
    this.saveLocalPlatforms();
    this._persistPlatformToCloud(created).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'PLATAFORMA_PRIVADA_CADASTRADA',
        object: `${created.name} (${created.entryDomain})`
      });
    }
    return created;
  }

  updatePlatformStatus(platformId, status, treatmentNotes = undefined, actor = null) {
    if (status === 'ativa' || !(status in PRIVATE_PLATFORM_STATUS_META)) {
      throw new Error(`Status de plataforma privada inválido: ${status}`);
    }
    const idx = this.platforms.findIndex((p) => p.id === platformId);
    if (idx === -1) throw new Error('Plataforma privada não encontrada.');

    const before = this.platforms[idx];
    const updated = {
      ...before,
      status,
      automationAllowed: false,
      userStatusOverride: true,
      treatmentNotes: treatmentNotes !== undefined ? String(treatmentNotes).trim() : before.treatmentNotes
    };

    this.platforms[idx] = updated;
    this.saveLocalPlatforms();
    this._persistPlatformToCloud(updated).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'PLATAFORMA_PRIVADA_ATUALIZADA',
        object: updated.name,
        diffBefore: { status: before.status },
        diffAfter: { status: updated.status }
      });
    }
    return updated;
  }

  createTargetAccount(payload, actor = null) {
    const tradeName = String(payload?.tradeName || '').trim();
    if (!tradeName) throw new Error('Nome da empresa-alvo é obrigatório.');

    const safeSupplierUrl = validateSafeOptionalUrl(payload?.officialSupplierUrl, 'URL de cadastro de fornecedores');
    const safeSiteUrl = validateSafeOptionalUrl(payload?.officialSiteUrl, 'Site oficial');

    const baseSlug = normalizeTextToken(tradeName, 40) || `alvo-${Date.now()}`;
    const slug = this.accounts.some((a) => a.slug === baseSlug)
      ? `${baseSlug}-${Date.now().toString().slice(-4)}`
      : baseSlug;

    const units = Array.isArray(payload?.units)
      ? payload.units.map((u) => String(u).trim()).filter(Boolean)
      : String(payload?.units || '')
        .split(/[,;\n]+/)
        .map((u) => u.trim())
        .filter(Boolean);

    const byCompany = normalizePrivateCompanyHomologation(
      payload?.supplierStatusByCompany,
      PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO
    );

    const created = {
      id: `tgt-${slug}`,
      slug,
      tradeName,
      legalName: String(payload?.legalName || tradeName).trim(),
      cnpj: String(payload?.cnpj || '').replace(/\D+/g, ''),
      economicGroup: String(payload?.economicGroup || tradeName).trim(),
      segment: payload?.segment in PRIVATE_SEGMENT_META ? payload.segment : 'INDUSTRIA',
      priority: ['P1', 'P2', 'P3'].includes(payload?.priority) ? payload.priority : 'P2',
      city: String(payload?.city || '').trim(),
      uf: String(payload?.uf || 'PE').toUpperCase().slice(0, 2),
      units: units.length > 0 ? units : ['Unidade Principal'],
      platformId: payload?.platformId || null,
      channelConfirmed: Boolean(payload?.channelConfirmed),
      officialSiteUrl: safeSiteUrl,
      officialSupplierUrl: safeSupplierUrl,
      supplierStatus: deriveConsolidatedPrivateStatus(byCompany),
      supplierStatusByCompany: byCompany,
      companyIds:
        Array.isArray(payload?.companyIds) && payload.companyIds.length > 0
          ? payload.companyIds
          : ['excelencia-ambiental', 'veeluen-solutions'],
      serviceIds: Array.isArray(payload?.serviceIds) ? payload.serviceIds : [],
      commercialOwner: String(payload?.commercialOwner || '').trim(),
      nextAction: String(payload?.nextAction || 'Confirmar canal de compras e iniciar cadastro.').trim(),
      contactHistory: [],
      notes: String(payload?.notes || '').trim(),
      isTargetOnly: true,
      updatedAt: new Date().toISOString()
    };

    this.accounts = [created, ...this.accounts];
    this.saveLocalAccounts();
    this._persistAccountToCloud(created).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'ALVO_PRIVADO_CADASTRADO',
        object: `${created.tradeName} (${created.economicGroup})`
      });
    }
    return created;
  }

  updateTargetAccount(accountId, patch = {}, actor = null) {
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');

    const before = this.accounts[idx];
    const safeSupplierUrl =
      patch.officialSupplierUrl !== undefined
        ? validateSafeOptionalUrl(patch.officialSupplierUrl, 'URL de cadastro de fornecedores')
        : before.officialSupplierUrl;
    const safeSiteUrl =
      patch.officialSiteUrl !== undefined
        ? validateSafeOptionalUrl(patch.officialSiteUrl, 'Site oficial')
        : before.officialSiteUrl;

    const nextByCompany = patch.supplierStatusByCompany
      ? normalizePrivateCompanyHomologation(patch.supplierStatusByCompany, before.supplierStatus)
      : before.supplierStatusByCompany || createDefaultPrivateCompanyHomologation(before.supplierStatus);

    const updated = {
      ...before,
      tradeName: patch.tradeName !== undefined ? String(patch.tradeName).trim() || before.tradeName : before.tradeName,
      legalName: patch.legalName !== undefined ? String(patch.legalName).trim() || before.tradeName : before.legalName,
      cnpj: patch.cnpj !== undefined ? String(patch.cnpj).replace(/\D+/g, '') : before.cnpj,
      economicGroup: patch.economicGroup !== undefined ? String(patch.economicGroup).trim() || before.economicGroup : before.economicGroup,
      segment: patch.segment && patch.segment in PRIVATE_SEGMENT_META ? patch.segment : before.segment,
      priority: patch.priority && ['P1', 'P2', 'P3'].includes(patch.priority) ? patch.priority : before.priority,
      city: patch.city !== undefined ? String(patch.city).trim() : before.city,
      uf: patch.uf !== undefined ? String(patch.uf).toUpperCase().slice(0, 2) || before.uf : before.uf,
      platformId: patch.platformId !== undefined ? patch.platformId || null : before.platformId,
      channelConfirmed: patch.channelConfirmed !== undefined ? Boolean(patch.channelConfirmed) : before.channelConfirmed,
      officialSiteUrl: safeSiteUrl,
      officialSupplierUrl: safeSupplierUrl,
      companyIds: Array.isArray(patch.companyIds) && patch.companyIds.length > 0 ? patch.companyIds : before.companyIds,
      serviceIds: Array.isArray(patch.serviceIds) ? patch.serviceIds : before.serviceIds,
      commercialOwner: patch.commercialOwner !== undefined ? String(patch.commercialOwner).trim() : before.commercialOwner,
      nextAction: patch.nextAction !== undefined ? String(patch.nextAction).trim() : before.nextAction,
      notes: patch.notes !== undefined ? String(patch.notes).trim() : before.notes,
      userNotesEdited: patch.notes !== undefined ? true : Boolean(before.userNotesEdited),
      supplierStatusByCompany: nextByCompany,
      supplierStatus: deriveConsolidatedPrivateStatus(nextByCompany, before.supplierStatus),
      isTargetOnly: true,
      updatedAt: new Date().toISOString()
    };

    this.accounts[idx] = updated;
    this.saveLocalAccounts();
    this._persistAccountToCloud(updated).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'ALVO_PRIVADO_EDITADO',
        object: updated.tradeName
      });
    }
    return updated;
  }

  /**
   * Atualiza status de homologação independente por empresa (Excelência Ambiental × Veeluen Solutions).
   */
  updateCompanyHomologation(accountId, companyId, supplierStatus, extra = {}, actor = null) {
    if (!VALID_COMPANY_IDS.includes(companyId)) {
      throw new Error(`Empresa inválida para homologação: ${companyId}`);
    }
    return this.updateHomologationStatus(accountId, supplierStatus, { ...extra, companyId }, actor);
  }

  updateHomologationStatus(accountId, supplierStatus, extra = {}, actor = null) {
    if (!(supplierStatus in PRIVATE_SUPPLIER_STATUS_META)) {
      throw new Error(`Status de homologação inválido: ${supplierStatus}`);
    }
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');

    const before = this.accounts[idx];
    const currentByCompany = normalizePrivateCompanyHomologation(before.supplierStatusByCompany, before.supplierStatus);
    const nextByCompany = { ...currentByCompany };

    if (extra.companyId && VALID_COMPANY_IDS.includes(extra.companyId)) {
      nextByCompany[extra.companyId] = supplierStatus;
    } else {
      for (const cid of VALID_COMPANY_IDS) {
        nextByCompany[cid] = supplierStatus;
      }
    }

    const consolidatedStatus = deriveConsolidatedPrivateStatus(nextByCompany, supplierStatus);

    const updated = {
      ...before,
      supplierStatus: consolidatedStatus,
      supplierStatusByCompany: nextByCompany,
      platformId: extra.platformId !== undefined ? extra.platformId : before.platformId,
      channelConfirmed:
        extra.channelConfirmed !== undefined ? Boolean(extra.channelConfirmed) : before.channelConfirmed,
      commercialOwner:
        extra.commercialOwner !== undefined ? String(extra.commercialOwner).trim() : before.commercialOwner,
      nextAction: extra.nextAction !== undefined ? String(extra.nextAction).trim() : before.nextAction,
      notes: extra.notes !== undefined ? String(extra.notes).trim() : before.notes,
      updatedAt: new Date().toISOString()
    };

    this.accounts[idx] = updated;
    this.saveLocalAccounts();
    this._persistAccountToCloud(updated).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'HOMOLOGACAO_PRIVADA_ATUALIZADA',
        object: extra.companyId ? `${updated.tradeName} (${extra.companyId})` : updated.tradeName,
        diffBefore: {
          supplierStatus: before.supplierStatus,
          supplierStatusByCompany: currentByCompany
        },
        diffAfter: {
          supplierStatus: updated.supplierStatus,
          supplierStatusByCompany: updated.supplierStatusByCompany,
          channelConfirmed: updated.channelConfirmed
        }
      });
    }
    return updated;
  }

  addTargetUnit(accountId, unitName, actor = null) {
    const clean = String(unitName || '').trim();
    if (!clean) throw new Error('Nome da unidade é obrigatório.');
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');

    const currentUnits = this.accounts[idx].units || [];
    if (!currentUnits.includes(clean)) {
      this.accounts[idx] = {
        ...this.accounts[idx],
        units: [...currentUnits, clean],
        updatedAt: new Date().toISOString()
      };
      this.saveLocalAccounts();
      this._persistAccountToCloud(this.accounts[idx]).catch(() => { });
      if (actor) {
        recordAuditEvent({
          userName: actor.name || actor,
          module: 'Compras Privadas V2',
          action: 'UNIDADE_ALVO_ADICIONADA',
          object: `${this.accounts[idx].tradeName} — ${clean}`
        });
      }
    }
    return this.accounts[idx];
  }

  removeTargetUnit(accountId, unitName, actor = null) {
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');
    const nextUnits = (this.accounts[idx].units || []).filter((u) => u !== unitName);
    this.accounts[idx] = {
      ...this.accounts[idx],
      units: nextUnits,
      updatedAt: new Date().toISOString()
    };
    this.saveLocalAccounts();
    this._persistAccountToCloud(this.accounts[idx]).catch(() => { });
    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'UNIDADE_ALVO_REMOVIDA',
        object: `${this.accounts[idx].tradeName} — ${unitName}`
      });
    }
    return this.accounts[idx];
  }

  addContactHistory(accountId, entry, actor = null) {
    const summary = String(entry?.summary || '').trim();
    if (!summary) throw new Error('Resumo do contato comercial é obrigatório.');
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');

    const actorName = typeof actor === 'string' ? actor : actor?.name || 'Operador';
    const record = {
      id: `CNT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      date: entry?.date || new Date().toISOString().slice(0, 10),
      channel: String(entry?.channel || 'E-mail').trim(),
      contactName: String(entry?.contactName || '').trim(),
      summary,
      actor: actorName,
      createdAt: new Date().toISOString()
    };

    const updated = {
      ...this.accounts[idx],
      contactHistory: [record, ...(this.accounts[idx].contactHistory || [])],
      nextAction: entry?.nextAction ? String(entry.nextAction).trim() : this.accounts[idx].nextAction,
      updatedAt: new Date().toISOString()
    };

    this.accounts[idx] = updated;
    this.saveLocalAccounts();
    this._persistAccountToCloud(updated).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actorName,
        module: 'Compras Privadas V2',
        action: 'CONTATO_COMERCIAL_PRIVADO_REGISTRADO',
        object: `${updated.tradeName} — ${record.channel}`
      });
    }
    return updated;
  }

  createManualInvite(payload, actor = null) {
    const buyerName = String(payload?.buyerName || '').trim();
    const objectText = String(payload?.object || '').trim();
    if (!buyerName || !objectText) {
      throw new Error('Comprador e descrição/objeto do convite são obrigatórios.');
    }

    const validEst = parseSafePositiveMoney(payload?.estimatedValue);

    const nowIso = new Date().toISOString();
    const actorName = typeof actor === 'string' ? actor : actor?.name || 'Operador';

    const invite = {
      id: `INV-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      targetAccountId: payload?.targetAccountId || null,
      buyerName,
      unitName: String(payload?.unitName || '').trim() || null,
      platformId: payload?.platformId || null,
      kind: payload?.kind === 'COTACAO' ? 'COTACAO' : 'CONVITE',
      externalRfqCode: String(payload?.externalRfqCode || '').trim() || null,
      companyId: payload?.companyId || 'ALL',
      serviceIds: Array.isArray(payload?.serviceIds) ? payload.serviceIds : [],
      title: String(payload?.title || objectText.slice(0, 90)).trim(),
      object: objectText,
      receivedAt: payload?.receivedAt || nowIso,
      deadlineAt: payload?.deadlineAt || null,
      estimatedValue: validEst,
      proposedValue: null,
      valueStatus: validEst !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      inviteStatus: PRIVATE_INVITE_STATUS.CONVITE_RECEBIDO,
      importSource: payload?.importSource === 'authorized_email_import' ? 'authorized_email_import' : 'manual',
      consentRecorded: payload?.importSource === 'authorized_email_import' ? Boolean(payload?.consentRecorded) : true,
      consentActor: actorName,
      consentAt: nowIso,
      senderDomain: payload?.senderDomain || null,
      ownerName: String(payload?.ownerName || actorName).trim(),
      nextAction: String(payload?.nextAction || 'Analisar escopo técnico e prazo de envio da proposta.').trim(),
      notes: String(payload?.notes || '').trim(),
      updatedAt: nowIso
    };

    this.invitations = [invite, ...this.invitations];
    this.saveLocalInvitations();
    this._persistInvitationToCloud(invite).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actorName,
        module: 'Compras Privadas V2',
        action: invite.importSource === 'authorized_email_import' ? 'CONVITE_IMPORTADO_COM_CONSENTIMENTO' : 'CONVITE_PRIVADO_REGISTRADO',
        object: `${invite.buyerName} — ${invite.title}`
      });
    }

    return invite;
  }

  importAuthorizedInviteMessage(
    { rawMessage, buyerName, targetAccountId = null, unitName = '', isEml = false, consentConfirmed = false },
    actor = null
  ) {
    const parsed = parseAuthorizedInviteMessage(rawMessage, {
      consentConfirmed,
      actor,
      isEml,
      accounts: this.accounts
    });

    const resolvedAccountId = targetAccountId || parsed.suggestedAccountId || null;
    const matchedAccount = resolvedAccountId ? this.accounts.find((a) => a.id === resolvedAccountId) : null;
    const resolvedBuyerName = String(buyerName || matchedAccount?.tradeName || parsed.senderDomain || 'Comprador Privado').trim();

    const notesParts = [];
    if (parsed.redactedLinesCount > 0) {
      notesParts.push(`${parsed.redactedLinesCount} linha(s) sensível(is) omitida(s)`);
    }
    if (parsed.redactedTokensCount > 0) {
      notesParts.push(`${parsed.redactedTokensCount} token(s)/parâmetro(s) redigido(s)`);
    }

    const importNote =
      notesParts.length > 0
        ? `Importado com consentimento expresso (${notesParts.join('; ')}).`
        : 'Importado com consentimento expresso (escopo mínimo).';

    return this.createManualInvite(
      {
        targetAccountId: resolvedAccountId,
        buyerName: resolvedBuyerName,
        unitName: String(unitName || matchedAccount?.units?.[0] || '').trim(),
        platformId: parsed.platformId || matchedAccount?.platformId || null,
        kind: 'COTACAO',
        externalRfqCode: parsed.externalRfqCode,
        companyId: parsed.companyId,
        serviceIds: parsed.serviceIds,
        title: parsed.title,
        object: parsed.object,
        deadlineAt: parsed.deadlineAt,
        importSource: 'authorized_email_import',
        consentRecorded: true,
        senderDomain: parsed.senderDomain,
        notes: importNote
      },
      actor
    );
  }

  updateInviteStage(inviteId, inviteStatus, extra = {}, actor = null) {
    if (!(inviteStatus in PRIVATE_INVITE_STATUS_META)) {
      throw new Error(`Status de convite inválido: ${inviteStatus}`);
    }
    const idx = this.invitations.findIndex((i) => i.id === inviteId);
    if (idx === -1) throw new Error('Convite/cotação não encontrado.');

    const before = this.invitations[idx];
    const parseMoney = (raw, fallback) => {
      if (raw === undefined) return fallback;
      if (raw === '' || raw === null) return null;
      const parsed = parseSafePositiveMoney(raw);
      return parsed !== null ? parsed : fallback;
    };

    const propVal = parseMoney(extra.proposedValue, before.proposedValue);
    const estVal = parseMoney(extra.estimatedValue, before.estimatedValue);

    let nextValueStatus = before.valueStatus;
    if (inviteStatus === PRIVATE_INVITE_STATUS.GANHA && propVal) {
      nextValueStatus = VALUE_STATUS.CONTRATADO;
    } else if (propVal) {
      nextValueStatus = VALUE_STATUS.PROPOSTO;
    } else if (estVal) {
      nextValueStatus = VALUE_STATUS.ESTIMADO;
    } else {
      nextValueStatus = VALUE_STATUS.NAO_INFORMADO;
    }

    const updated = {
      ...before,
      inviteStatus,
      estimatedValue: estVal,
      proposedValue: propVal,
      valueStatus: nextValueStatus,
      deadlineAt: extra.deadlineAt !== undefined ? extra.deadlineAt || null : before.deadlineAt,
      companyId: extra.companyId !== undefined ? extra.companyId : before.companyId,
      unitName: extra.unitName !== undefined ? String(extra.unitName).trim() || null : before.unitName,
      ownerName: extra.ownerName !== undefined ? String(extra.ownerName).trim() || before.ownerName : before.ownerName,
      nextAction: extra.nextAction !== undefined ? String(extra.nextAction).trim() : before.nextAction,
      notes: extra.notes !== undefined ? String(extra.notes).trim() : before.notes,
      updatedAt: new Date().toISOString()
    };

    this.invitations[idx] = updated;
    this.saveLocalInvitations();
    this._persistInvitationToCloud(updated).catch(() => { });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'CONVITE_ETAPA_ATUALIZADA',
        object: `${updated.buyerName} — ${updated.title}`,
        diffBefore: { inviteStatus: before.inviteStatus, proposedValue: before.proposedValue },
        diffAfter: { inviteStatus: updated.inviteStatus, proposedValue: updated.proposedValue }
      });
    }
    return updated;
  }
}

export const privateProcurementService = new PrivateProcurementService();
export default privateProcurementService;
