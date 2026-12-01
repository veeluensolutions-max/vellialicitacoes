/**
 * VELLIA LICITAÇÕES V2 — COMPRAS PRIVADAS, HOMOLOGAÇÃO E CONVITES (FASE 5)
 * Implementa as Seções 3, 4 e 5 da Especificação V2:
 * - Catálogo de 7 plataformas B2B privadas (ZERO automação de login, lances ou propostas).
 * - Contas-alvo, grupos econômicos, unidades e matriz de aderência (claramente ALVOS, não oportunidades).
 * - Separação rigorosa entre status de homologação (supplierStatus) e status de convite/cotação (inviteStatus).
 * - Cadastro manual de convites e importação de mensagens SOMENTE com consentimento expresso e escopo mínimo
 *   (com redação automática de linhas contendo credenciais/senhas/tokens).
 */

import { EventBus } from '../eventBus.js';
import { supabaseClient } from '../cloud/supabaseClient.js';
import { recordAuditEvent } from '../auditTrailCloudService.js';
import { normalizeTextToken } from './provenanceService.js';
import { qualifyOpportunitySync } from './qualificationEngineV2.js';
import { VALUE_STATUS } from './v2CatalogModels.js';

const ACCOUNTS_STORAGE_KEY = 'vellia_v2_private_targets_v1';
const INVITES_STORAGE_KEY = 'vellia_v2_private_invites_v1';

export const V2_PRIVATE_UPDATED_EVENT = 'vellia-v2-private-updated';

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

export const PRIVATE_SUPPLIER_STATUS = Object.freeze({
  ALVO_IDENTIFICADO: 'alvo_identificado',
  CADASTRO_SOLICITADO: 'cadastro_solicitado',
  DOCUMENTOS_ENVIADOS: 'documentos_enviados',
  HOMOLOGACAO_PENDENTE: 'homologacao_pendente',
  HOMOLOGADO: 'homologado',
  INTERVENCAO_NECESSARIA: 'intervencao_necessaria',
  BLOQUEADO: 'bloqueado'
});

export const PRIVATE_SUPPLIER_STATUS_META = Object.freeze({
  alvo_identificado: { label: 'Alvo identificado', tagClass: '' },
  cadastro_solicitado: { label: 'Cadastro solicitado', tagClass: 'v-tag-info' },
  documentos_enviados: { label: 'Documentos enviados', tagClass: 'v-tag-info' },
  homologacao_pendente: { label: 'Homologação pendente', tagClass: 'v-tag-warning' },
  homologado: { label: 'Homologado', tagClass: 'v-tag-success' },
  intervencao_necessaria: { label: 'Intervenção necessária (humano)', tagClass: 'v-tag-warning' },
  bloqueado: { label: 'Bloqueado / Restrito', tagClass: 'v-tag-danger' }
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
  { id: 'plat-ariba', slug: 'sap-ariba', name: 'SAP Business Network / Ariba', entryDomain: 'ariba.com', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Conta fornecedor / relacionamento comprador. Proibido login automatizado.', buyerReferences: ['Gerdau (confirmar vigência)'] },
  { id: 'plat-me', slug: 'mercado-eletronico', name: 'Mercado Eletrônico', entryDomain: 'me.com.br', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Cadastro de fornecedor e convites autorizados.', buyerReferences: [] },
  { id: 'plat-coupa', slug: 'coupa', name: 'Coupa Supplier Portal', entryDomain: 'supplier.coupa.com', priority: 'P1', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Convite do comprador / relacionamento.', buyerReferences: ['Braskem (confirmar vigência)'] },
  { id: 'plat-websupply', slug: 'websupply', name: 'Websupply', entryDomain: 'websupply.com.br', priority: 'P2', status: 'a_validar', automationAllowed: false, treatmentNotes: 'Confirmar canal atual vigente com o comprador.', buyerReferences: ['Neoenergia (confirmar vigência)'] },
  { id: 'plat-nimbi', slug: 'nimbi', name: 'Nimbi', entryDomain: 'nimbi.com.br', priority: 'P2', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Cadastro manual de fornecedor.', buyerReferences: [] },
  { id: 'plat-bionexo', slug: 'bionexo', name: 'Bionexo', entryDomain: 'bionexo.com', priority: 'P3', status: 'a_validar', automationAllowed: false, treatmentNotes: 'Avaliar aderência a serviços de saúde/infraestrutura.', buyerReferences: [] },
  { id: 'plat-oracle', slug: 'oracle-supplier-portal', name: 'Oracle Supplier Portal', entryDomain: 'oracle.com', priority: 'P3', status: 'disponivel_manualmente', automationAllowed: false, treatmentNotes: 'Instância específica por comprador; acesso humano obrigatório.', buyerReferences: [] }
]);

/**
 * Catálogo inicial de ALVOS PRIVADOS & INFRAESTRUTURA (V2 Seções 3 & 4).
 * IMPORTANTE: São ALVOS de prospecção/homologação, nunca oportunidades confirmadas!
 * URLs preenchidas APENAS quando referenciadas na V2 (zero URLs inventadas).
 */
export const CANONICAL_PRIVATE_TARGETS = Object.freeze([
  // Saneamento Privado (P1/P2)
  { id: 'tgt-aegea', slug: 'aegea', tradeName: 'Aegea', economicGroup: 'Grupo Aegea', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', uf: 'BR', units: ['Corporativo', 'Águas do Rio', 'Águas de Teresina', 'Ambiental Ceará'], platformId: null, channelConfirmed: false, officialSupplierUrl: 'https://fornecedores.aegea.com.br/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto', 'srv-meio-ambiente'], notes: 'Validar portal vigente e requisitos por concessão.' },
  { id: 'tgt-brk', slug: 'brk-ambiental', tradeName: 'BRK Ambiental', economicGroup: 'Grupo BRK', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', uf: 'PE', units: ['Região Metropolitana do Recife (PE)', 'Maceió (AL)'], platformId: null, channelConfirmed: false, officialSupplierUrl: 'https://compradores.sertras.com/brk-ambiental/fornecedores-locais/', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto', 'srv-meio-ambiente'], notes: '1ª onda V2 auditada em 30/11/2026: fornecedoresbrk.com.br redireciona (HTTP 200) para Sertras (fornecedores locais); confirmar escopo com comprador.' },
  { id: 'tgt-igua', slug: 'igua-saneamento', tradeName: 'Iguá Saneamento', economicGroup: 'Grupo Iguá', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', uf: 'BR', units: ['Operações Regionais'], platformId: null, channelConfirmed: false, officialSupplierUrl: 'https://www.igua.com.br/fornecedores', companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: '1ª onda V2 — homologação de fornecedor.' },
  { id: 'tgt-aguas-sertao', slug: 'aguas-do-sertao', tradeName: 'Águas do Sertão', economicGroup: 'Conasa / Águas do Sertão', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', uf: 'AL', units: ['Alagoas'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['veeluen-solutions'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Localizar canal oficial de cadastro de fornecedores.' },
  { id: 'tgt-verde-alagoas', slug: 'verde-alagoas', tradeName: 'Verde Alagoas', economicGroup: 'Grupo Equatorial / Verde Alagoas', segment: 'SANEAMENTO_PRIVADO', priority: 'P1', uf: 'AL', units: ['Alagoas'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['veeluen-solutions'], serviceIds: ['srv-saneamento', 'srv-redes-esgoto'], notes: 'Localizar canal oficial de compras.' },
  { id: 'tgt-gs-inima', slug: 'gs-inima', tradeName: 'GS Inima Brasil', economicGroup: 'GS Inima', segment: 'SANEAMENTO_PRIVADO', priority: 'P2', uf: 'BR', units: ['Unidades Industriais & Concessões'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['veeluen-solutions', 'excelencia-ambiental'], serviceIds: ['srv-saneamento'], notes: 'Mapear compras por unidade.' },

  // Energia & Gás
  { id: 'tgt-transpetro', slug: 'transpetro', tradeName: 'Transpetro', economicGroup: 'Grupo Petrobras', segment: 'ENERGIA_GAS', priority: 'P1', uf: 'PE', units: ['Terminal Suape (PE)', 'Nacional'], platformId: null, channelConfirmed: false, officialSupplierUrl: 'https://transpetro.com.br/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Canal Petronect a confirmar conforme acesso autorizado.' },
  { id: 'tgt-neoenergia', slug: 'neoenergia', tradeName: 'Neoenergia', economicGroup: 'Grupo Iberdrola', segment: 'ENERGIA_GAS', priority: 'P1', uf: 'PE', units: ['Pernambuco', 'Bahia', 'Rio Grande do Norte'], platformId: 'plat-websupply', channelConfirmed: false, officialSupplierUrl: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos'], notes: 'Referência inicial Websupply — confirmar vigência atual.' },
  { id: 'tgt-termopernambuco', slug: 'termopernambuco', tradeName: 'Termopernambuco', economicGroup: 'Grupo Iberdrola / Neoenergia', segment: 'ENERGIA_GAS', priority: 'P1', uf: 'PE', units: ['Complexo de Suape (PE)'], platformId: 'plat-websupply', channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-nr13', 'srv-saneamento'], notes: 'Alvo estratégico Suape — emissões, ruído, NR-13 e efluentes.' },
  { id: 'tgt-copergas', slug: 'copergas', tradeName: 'Copergás', economicGroup: 'Companhia Pernambucana de Gás', segment: 'ENERGIA_GAS', priority: 'P1', uf: 'PE', units: ['Pernambuco'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr20', 'srv-meio-ambiente'], notes: 'Verificar canal oficial de licitações e cadastro.' },
  { id: 'tgt-engie', slug: 'engie-brasil', tradeName: 'ENGIE Brasil', economicGroup: 'Grupo ENGIE', segment: 'ENERGIA_GAS', priority: 'P2', uf: 'BR', units: ['Geração e Transmissão'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-ruido', 'srv-nr13'], notes: 'Confirmar portal de fornecedores vigente.' },
  { id: 'tgt-tag', slug: 'tag-transportadora', tradeName: 'TAG — Transportadora Associada de Gás', economicGroup: 'Grupo ENGIE / CDPQ', segment: 'ENERGIA_GAS', priority: 'P2', uf: 'BR', units: ['Malha Nordeste'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-nr13', 'srv-nr20', 'srv-meio-ambiente'], notes: 'Alvo de gasodutos e estações de compressão.' },

  // Indústria
  { id: 'tgt-gerdau', slug: 'gerdau', tradeName: 'Gerdau', economicGroup: 'Grupo Gerdau', segment: 'INDUSTRIA', priority: 'P1', uf: 'PE', units: ['Açonorte (Recife-PE)', 'Nacional'], platformId: 'plat-ariba', channelConfirmed: false, officialSupplierUrl: 'https://www2.gerdau.com.br/fornecedores/', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-dispersao', 'srv-nr13'], notes: 'Referência inicial SAP Ariba — confirmar vigência para serviços.' },
  { id: 'tgt-braskem', slug: 'braskem', tradeName: 'Braskem', economicGroup: 'Grupo Braskem', segment: 'INDUSTRIA', priority: 'P1', uf: 'BA', units: ['Camaçari (BA)', 'Maceió (AL)'], platformId: 'plat-coupa', channelConfirmed: false, officialSupplierUrl: 'https://www.braskem.com.br/formulario-de-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-nr20', 'srv-saneamento'], notes: 'Referência inicial Coupa — confirmar vigência e escopo.' },
  { id: 'tgt-vale', slug: 'vale', tradeName: 'Vale', economicGroup: 'Vale S.A.', segment: 'INDUSTRIA', priority: 'P1', uf: 'BR', units: ['Operações Norte / Sudeste'], platformId: null, channelConfirmed: false, officialSupplierUrl: 'https://vale.com/pt/cadastro-de-fornecedores', companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-qualidade-ar', 'srv-dispersao', 'srv-ruido', 'srv-meio-ambiente'], notes: 'Verificar requisitos rigorosos de homologação.' },
  { id: 'tgt-stellantis', slug: 'stellantis', tradeName: 'Stellantis (Polo Goiana)', economicGroup: 'Grupo Stellantis', segment: 'INDUSTRIA', priority: 'P1', uf: 'PE', units: ['Goiana (PE)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-residuos'], notes: 'Alvo estratégico em Pernambuco.' },
  { id: 'tgt-ambev', slug: 'ambev', tradeName: 'Ambev', economicGroup: 'AB InBev / Ambev', segment: 'INDUSTRIA', priority: 'P2', uf: 'PE', units: ['Itapissuma (PE)', 'Camaçari (BA)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-nr13'], notes: 'Alvo de caldeiras, emissões e ETEI.' },
  { id: 'tgt-heineken', slug: 'heineken', tradeName: 'Heineken Brasil', economicGroup: 'Grupo Heineken', segment: 'INDUSTRIA', priority: 'P2', uf: 'PE', units: ['Igarassu (PE)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-saneamento', 'srv-nr13'], notes: 'Unidade estratégica em Pernambuco.' },
  { id: 'tgt-suzano', slug: 'suzano', tradeName: 'Suzano', economicGroup: 'Suzano S.A.', segment: 'INDUSTRIA', priority: 'P2', uf: 'BA', units: ['Mucuri (BA)', 'Imperatriz (MA)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-qualidade-ar', 'srv-dispersao'], notes: 'Confirmar portal de cadastro de fornecedores.' },

  // Portos & Infraestrutura
  { id: 'tgt-tecon-suape', slug: 'tecon-suape', tradeName: 'Tecon Suape', economicGroup: 'ICTSI / Tecon Suape', segment: 'PORTOS_INFRA', priority: 'P1', uf: 'PE', units: ['Porto de Suape (Ipojuca-PE)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-saneamento', 'srv-residuos'], notes: 'Operador privado em Suape.' },
  { id: 'tgt-aena', slug: 'aena-brasil', tradeName: 'Aena Brasil', economicGroup: 'Grupo Aena', segment: 'PORTOS_INFRA', priority: 'P1', uf: 'PE', units: ['Aeroporto do Recife', 'Maceió', 'João Pessoa', 'Aracaju'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-saneamento', 'srv-residuos', 'srv-meio-ambiente'], notes: 'Concessionária aeroportuária Nordeste.' },
  { id: 'tgt-wilson-sons', slug: 'wilson-sons', tradeName: 'Wilson Sons', economicGroup: 'Grupo Wilson Sons', segment: 'PORTOS_INFRA', priority: 'P2', uf: 'BA', units: ['Tecon Salvador (BA)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-ruido', 'srv-meio-ambiente', 'srv-residuos'], notes: 'Mapear canal de compras.' },

  // Sucroenergia
  { id: 'tgt-coruripe', slug: 'usina-coruripe', tradeName: 'Usina Coruripe', economicGroup: 'Grupo Tércio Wanderley / Coruripe', segment: 'SUCROENERGIA', priority: 'P1', uf: 'AL', units: ['Coruripe (AL)', 'Minas Gerais'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20', 'srv-saneamento'], notes: 'Caldeiras, emissões atmosféricas, NR-13/20 e efluentes.' },
  { id: 'tgt-caete', slug: 'usina-caete', tradeName: 'Usina Caeté', economicGroup: 'Grupo Carlos Lyra', segment: 'SUCROENERGIA', priority: 'P1', uf: 'AL', units: ['São Miguel dos Campos (AL)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Caldeiras, emissões e efluentes.' },
  { id: 'tgt-trapiche', slug: 'usina-trapiche', tradeName: 'Usina Trapiche', economicGroup: 'Grupo Trapiche', segment: 'SUCROENERGIA', priority: 'P1', uf: 'PE', units: ['Sirinhaém (PE)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Usina localizada em Pernambuco.' },
  { id: 'tgt-petribu', slug: 'usina-petribu', tradeName: 'Usina Petribu', economicGroup: 'Grupo Petribu', segment: 'SUCROENERGIA', priority: 'P1', uf: 'PE', units: ['Lagoa de Itaenga (PE)'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-saneamento'], notes: 'Usina localizada em Pernambuco.' },
  { id: 'tgt-raizen', slug: 'raizen', tradeName: 'Raízen', economicGroup: 'Grupo Raízen', segment: 'SUCROENERGIA', priority: 'P2', uf: 'BR', units: ['Bioparques & Terminais'], platformId: null, channelConfirmed: false, officialSupplierUrl: null, companyIds: ['excelencia-ambiental', 'veeluen-solutions'], serviceIds: ['srv-emissoes-atmosfericas', 'srv-nr13', 'srv-nr20'], notes: 'Mapear plataforma de fornecedores vigente.' }
]);

function cloneDefaultTargets() {
  return CANONICAL_PRIVATE_TARGETS.map((t) => ({
    ...t,
    cnpj: '',
    supplierStatus: PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO,
    commercialOwner: '',
    nextAction: 'Confirmar canal de compras e requisitos de cadastro.',
    units: [...t.units],
    companyIds: [...t.companyIds],
    serviceIds: [...t.serviceIds],
    contactHistory: [],
    isTargetOnly: true
  }));
}

/**
 * Remove linhas com potenciais segredos/credenciais antes de processar ou salvar resumo de mensagem autorizada.
 */
export function redactSensitiveMessageLines(rawText) {
  const lines = String(rawText || '').split(/\r?\n/);
  const sensitiveRegex = /\b(senha|password|passwd|token|api[_-]?key|secret|authorization|bearer|cookie|cpf\s*:\s*\d)\b/i;
  const redactedLines = [];
  let redactedCount = 0;

  for (const line of lines) {
    if (sensitiveRegex.test(line)) {
      redactedCount += 1;
      continue;
    }
    redactedLines.push(line);
  }

  return {
    sanitizedText: redactedLines.join('\n').trim(),
    redactedCount
  };
}

/**
 * Interpreta uma mensagem/e-mail de convite de cotação privada SOMENTE quando há consentimento expresso
 * (V2 Seção 5: escopo mínimo + consentimento + zero armazenamento de credenciais).
 */
export function parseAuthorizedInviteMessage(rawMessage, options = {}) {
  if (options.consentConfirmed !== true) {
    throw new Error(
      'Consentimento expresso obrigatório: confirme a autorização para importar apenas os dados mínimos deste convite.'
    );
  }

  const { sanitizedText, redactedCount } = redactSensitiveMessageLines(rawMessage);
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
    .replace(/^(de|from|para|to|assunto|subject)\s*:.*$/gim, '')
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

  return {
    title: (subjectMatch?.[1] || summaryObject.slice(0, 90) || 'Convite de Cotação Privada').trim(),
    object: summaryObject || sanitizedText.slice(0, 420),
    externalRfqCode: rfqMatch ? `${rfqMatch[1].toUpperCase()}-${rfqMatch[2]}` : null,
    deadlineAt: deadlineIso,
    platformId: detectedPlatformId,
    senderDomain,
    companyId,
    serviceIds,
    redactedLinesCount: redactedCount,
    consentRecorded: true
  };
}

export class PrivateProcurementService {
  constructor() {
    this.platforms = [...CANONICAL_PRIVATE_PLATFORMS];
    this.accounts = this.loadLocalAccounts();
    this.invitations = this.loadLocalInvitations();
    this.cloudMode = 'local_fallback'; // 'local_fallback' | 'migration_pending' | 'cloud_synced'
  }

  getCloudMode() {
    return this.cloudMode;
  }

  _mapAccountFromCloud(row) {
    if (!row || !row.id) return null;
    return {
      id: row.id,
      slug: row.slug,
      tradeName: row.trade_name,
      legalName: row.legal_name || row.trade_name,
      cnpj: row.cnpj || '',
      economicGroup: row.economic_group || row.trade_name,
      segment: row.segment || 'INDUSTRIA',
      priority: row.priority || 'P2',
      uf: row.uf || 'BR',
      units: Array.isArray(row.units) ? row.units : [],
      platformId: row.platform_id || null,
      channelConfirmed: Boolean(row.channel_confirmed),
      officialSupplierUrl: row.official_supplier_url || null,
      supplierStatus: row.supplier_status || PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO,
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
    return {
      id: acc.id,
      slug: acc.slug,
      trade_name: acc.tradeName,
      legal_name: acc.legalName || acc.tradeName,
      cnpj: acc.cnpj || null,
      economic_group: acc.economicGroup || acc.tradeName,
      segment: acc.segment || 'INDUSTRIA',
      priority: acc.priority || 'P2',
      uf: acc.uf || 'BR',
      units: Array.isArray(acc.units) ? acc.units : [],
      platform_id: acc.platformId || null,
      channel_confirmed: Boolean(acc.channelConfirmed),
      official_supplier_url: acc.officialSupplierUrl || null,
      supplier_status: acc.supplierStatus || PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO,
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

  async _persistAccountToCloud(acc, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!acc || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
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
      const [accRes, invRes] = await Promise.all([
        fetchImpl(`${client.config.url}/rest/v1/private_target_accounts?order=priority.asc,trade_name.asc`, { method: 'GET', headers }),
        fetchImpl(`${client.config.url}/rest/v1/private_invitations?order=updated_at.desc&limit=200`, { method: 'GET', headers })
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
        accountsCount: this.accounts.length,
        invitationsCount: this.invitations.length
      };
    } catch (err) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }

  loadLocalAccounts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(ACCOUNTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch {}
    return cloneDefaultTargets();
  }

  saveLocalAccounts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(ACCOUNTS_STORAGE_KEY, JSON.stringify(this.accounts));
      }
    } catch {}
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
    } catch {}
    return []; // ZERO convites fictícios em produção!
  }

  saveLocalInvitations() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(INVITES_STORAGE_KEY, JSON.stringify(this.invitations));
      }
    } catch {}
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

  getMetrics() {
    const totalTargets = this.accounts.length;
    const homologatedCount = this.accounts.filter(
      (a) => a.supplierStatus === PRIVATE_SUPPLIER_STATUS.HOMOLOGADO
    ).length;
    const inHomologationCount = this.accounts.filter((a) =>
      [
        PRIVATE_SUPPLIER_STATUS.CADASTRO_SOLICITADO,
        PRIVATE_SUPPLIER_STATUS.DOCUMENTOS_ENVIADOS,
        PRIVATE_SUPPLIER_STATUS.HOMOLOGACAO_PENDENTE,
        PRIVATE_SUPPLIER_STATUS.INTERVENCAO_NECESSARIA
      ].includes(a.supplierStatus)
    ).length;
    const activeInvitesCount = this.invitations.filter(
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
      inHomologationCount,
      totalInvitations: this.invitations.length,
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

  createTargetAccount(payload, actor = null) {
    const tradeName = String(payload?.tradeName || '').trim();
    if (!tradeName) throw new Error('Nome da empresa-alvo é obrigatório.');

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

    const created = {
      id: `tgt-${slug}`,
      slug,
      tradeName,
      legalName: String(payload?.legalName || tradeName).trim(),
      cnpj: String(payload?.cnpj || '').replace(/\D+/g, ''),
      economicGroup: String(payload?.economicGroup || tradeName).trim(),
      segment: payload?.segment in PRIVATE_SEGMENT_META ? payload.segment : 'INDUSTRIA',
      priority: ['P1', 'P2', 'P3'].includes(payload?.priority) ? payload.priority : 'P2',
      uf: String(payload?.uf || 'PE').toUpperCase().slice(0, 2),
      units: units.length > 0 ? units : ['Unidade Principal'],
      platformId: payload?.platformId || null,
      channelConfirmed: Boolean(payload?.channelConfirmed),
      officialSupplierUrl: String(payload?.officialSupplierUrl || '').trim() || null,
      supplierStatus: PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO,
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
    this._persistAccountToCloud(created).catch(() => {});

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

  updateHomologationStatus(accountId, supplierStatus, extra = {}, actor = null) {
    if (!(supplierStatus in PRIVATE_SUPPLIER_STATUS_META)) {
      throw new Error(`Status de homologação inválido: ${supplierStatus}`);
    }
    const idx = this.accounts.findIndex((a) => a.id === accountId);
    if (idx === -1) throw new Error('Conta-alvo não encontrada.');

    const before = this.accounts[idx];
    const updated = {
      ...before,
      supplierStatus,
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
    this._persistAccountToCloud(updated).catch(() => {});

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'HOMOLOGACAO_PRIVADA_ATUALIZADA',
        object: updated.tradeName,
        diffBefore: { supplierStatus: before.supplierStatus },
        diffAfter: { supplierStatus: updated.supplierStatus, channelConfirmed: updated.channelConfirmed }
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
      this._persistAccountToCloud(this.accounts[idx]).catch(() => {});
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

  createManualInvite(payload, actor = null) {
    const buyerName = String(payload?.buyerName || '').trim();
    const objectText = String(payload?.object || '').trim();
    if (!buyerName || !objectText) {
      throw new Error('Comprador e descrição/objeto do convite são obrigatórios.');
    }

    const valNum =
      typeof payload?.estimatedValue === 'number' && payload.estimatedValue > 0
        ? payload.estimatedValue
        : Number(String(payload?.estimatedValue || '').replace(/\./g, '').replace(',', '.')) || null;
    const validEst = valNum && Number.isFinite(valNum) && valNum > 0 ? valNum : null;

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
    this._persistInvitationToCloud(invite).catch(() => {});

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

  importAuthorizedInviteMessage({ rawMessage, buyerName, targetAccountId = null, consentConfirmed = false }, actor = null) {
    const parsed = parseAuthorizedInviteMessage(rawMessage, { consentConfirmed, actor });
    return this.createManualInvite(
      {
        targetAccountId,
        buyerName: String(buyerName || parsed.senderDomain || 'Comprador Privado').trim(),
        platformId: parsed.platformId,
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
        notes:
          parsed.redactedLinesCount > 0
            ? `Importado com consentimento expresso (${parsed.redactedLinesCount} linha(s) sensível(is) omitida(s)).`
            : 'Importado com consentimento expresso (escopo mínimo).'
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
    const propVal =
      extra.proposedValue !== undefined && extra.proposedValue !== ''
        ? Number(String(extra.proposedValue).replace(/\./g, '').replace(',', '.')) || before.proposedValue
        : before.proposedValue;

    const updated = {
      ...before,
      inviteStatus,
      proposedValue: propVal,
      valueStatus: propVal ? VALUE_STATUS.PROPOSTO : before.valueStatus,
      nextAction: extra.nextAction !== undefined ? String(extra.nextAction).trim() : before.nextAction,
      notes: extra.notes !== undefined ? String(extra.notes).trim() : before.notes,
      updatedAt: new Date().toISOString()
    };

    this.invitations[idx] = updated;
    this.saveLocalInvitations();
    this._persistInvitationToCloud(updated).catch(() => {});

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Compras Privadas V2',
        action: 'CONVITE_ETAPA_ATUALIZADA',
        object: `${updated.buyerName} — ${updated.title}`,
        diffBefore: { inviteStatus: before.inviteStatus },
        diffAfter: { inviteStatus: updated.inviteStatus }
      });
    }
    return updated;
  }
}

export const privateProcurementService = new PrivateProcurementService();
export default privateProcurementService;
