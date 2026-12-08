/**
 * VELLIA LICITAÇÕES V2 — MOTOR DE QUALIFICAÇÃO ESTRUTURADA COM EVIDÊNCIA & PROTEÇÃO IA (FASE 3)
 * Implementa as Seções 8 e 9 da Especificação V2:
 * - Classificação por empresa (Excelência Ambiental & Veeluen Solutions) sem duplicar oportunidades.
 * - Regras lexicais com normalização de acentos/siglas, limites de palavra, CATMAT/CATSER e negativos contextuais.
 * - 5 dimensões ponderadas (Aderência 40, Capacidade 20, Logística 15, Economia 15, Prazo 10 — ajustáveis por empresa).
 * - Evidências literais extraídas (excerpt, document, page), requirements, risks, missing_data e blocked_reason.
 * - Proteção contra prompt injection (texto do edital tratado estritamente como dado não confiável).
 * - Validador estrito do JSON de saída + cache por (input_hash, model_version) + fallback lexical se provedor LLM falhar.
 * - Avaliador real de Precisão, Recall e F1 por empresa em base rotulada.
 */

import {
  taxonomyService,
  GLOBAL_CONTEXTUAL_NEGATIVES,
  V2_COMPANIES,
  normalizeDimensionWeights
} from './taxonomyService.js';
import { computePayloadHash, detectValueStatus } from './provenanceService.js';
import { OpportunityRepository } from '../opportunityRepository.js';
import {
  analyzeOpportunityDocument,
  splitDocumentIntoPages
} from './documentAnalysisService.js';

export const QUALIFICATION_MODEL_VERSION = 'v2-hybrid-lexical-semantic-1.1';

const PT_STOPWORDS = new Set([
  'para', 'com', 'sem', 'dos', 'das', 'nos', 'nas', 'por', 'pelo', 'pela', 'que', 'uma', 'uns', 'umas',
  'como', 'mais', 'menos', 'entre', 'sobre', 'apos', 'ate', 'desde', 'onde', 'quando', 'qual', 'quais',
  'contratacao', 'empresa', 'especializada', 'prestacao', 'servico', 'servicos', 'execucao', 'objeto',
  'conforme', 'termo', 'referencia', 'edital', 'anexo', 'registro', 'precos', 'sistema', 'sistemas',
  'municipio', 'municipal', 'estado', 'estadual', 'federal', 'secretaria', 'prefeitura', 'atender',
  'necessidades', 'unidade', 'unidades', 'local', 'regiao', 'area', 'areas', 'geral', 'tipo', 'tipos',
  'mensal', 'anual', 'continuado', 'continuada', 'tecnico', 'tecnica', 'tecnicos', 'tecnicas',
  'industrial', 'industriais', 'meio', 'forma', 'outros', 'elaboracao', 'relatorio', 'terminal'
]);

const SEMANTIC_CONCEPT_PROFILES = Object.freeze({
  'srv-emissoes-atmosfericas': [
    'amostragem isocinetica', 'chamine industrial', 'duto exaustao', 'fonte fixa', 'material particulado',
    'gases combustao', 'emissao atmosferica', 'pilha industrial', 'opacidade ringelmann', 'caldeira forno'
  ],
  'srv-qualidade-ar': [
    'qualidade ar ambiente', 'monitoramento atmosferico', 'particulas suspensao', 'mp10 mp25 pts',
    'estacao monitoramento ar', 'imissao poluentes atmosfericos', 'dioxido enxofre nitrogenio'
  ],
  'srv-dispersao': [
    'modelagem dispersao atmosferica', 'pluma poluentes', 'aermod calpuff', 'inventario emissoes atmosfericas',
    'gases efeito estufa', 'simulacao dispersao poluentes'
  ],
  'srv-ruido': [
    'ruido ambiental', 'avaliacao acustica', 'pressao sonora', 'sonometria nbr 10151',
    'medicao decibelimetrica perimetral', 'diurna noturna', 'mapa acustico', 'laudo acustico ambiental'
  ],
  'srv-saneamento': [
    'operacao manutencao estacao tratamento esgoto', 'estacao tratamento agua', 'aguas residuarias',
    'depuracao efluentes', 'estacao elevator', 'efluente sanitario industrial', 'lodo ativado',
    'saneamento basico efluentes'
  ],
  'srv-redes-esgoto': [
    'desobstrucao redes esgoto', 'hidrojateamento alta pressao', 'caminhao vacuo succao',
    'coletor tronco esgotamento', 'desentupimento mecanizado', 'videoinspecao tubulacao', 'poco visita galeria'
  ],
  'srv-nr13': [
    'inspecao seguranca caldeira', 'vaso pressao', 'tubulacao tanque metalico', 'teste hidrostatico',
    'medicao espessura ultrassom', 'integridade estrutural nr13', 'profissional habilitado'
  ],
  'srv-nr20': [
    'seguranca inflamaveis combustiveis', 'analise risco hazop apr', 'classificacao area perigosa',
    'prontuario instalacao nr20', 'seguranca processos industriais'
  ],
  'srv-meio-ambiente': [
    'licenciamento ambiental', 'condicionante ambiental', 'automonitoramento ambiental',
    'gestao ambiental integrada', 'estudo impacto ambiental rima', 'auditoria ambiental'
  ],
  'srv-residuos': [
    'gerenciamento residuos solidos industriais', 'plano pgrs pgrss', 'coleta transporte destinacao final',
    'manifesto mtr residuos perigosos', 'tratamento disposicao residuos'
  ],
  'srv-higiene-ocupacional': [
    'higiene ocupacional', 'agentes quimicos fisicos', 'avaliacao quantitativa exposicao ocupacional',
    'laudo ltcat pgr insalubridade', 'dosimetria ruido ocupacional'
  ]
});

function stemPtToken(tok) {
  let t = tok;
  if (t.length > 5 && t.endsWith('coes')) t = `${t.slice(0, -4)}cao`;
  else if (t.length > 5 && t.endsWith('soes')) t = `${t.slice(0, -4)}sao`;
  else if (t.length > 5 && t.endsWith('oes')) t = `${t.slice(0, -3)}ao`;
  else if (t.length > 5 && t.endsWith('ais')) t = `${t.slice(0, -3)}al`;
  else if (t.length > 5 && t.endsWith('eis')) t = `${t.slice(0, -3)}el`;
  else if (t.length > 4 && t.endsWith('es') && !t.endsWith('tes') && !t.endsWith('des')) t = t.slice(0, -1);
  else if (t.length > 4 && t.endsWith('s')) t = t.slice(0, -1);
  if (t.length > 6 && (t.endsWith('icas') || t.endsWith('icos') || t.endsWith('ica') || t.endsWith('ico'))) {
    t = t.replace(/ic[ao]s?$/, 'ic');
  }
  return t;
}

export function extractSemanticFeatures(normalizedText) {
  const words = String(normalizedText || '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !PT_STOPWORDS.has(w))
    .map(stemPtToken);

  const freq = new Map();
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    freq.set(w, (freq.get(w) || 0) + 1);
    if (i + 1 < words.length) {
      const bi = `${w}_${words[i + 1]}`;
      freq.set(bi, (freq.get(bi) || 0) + 1.5);
    }
  }
  return freq;
}

function cosineSimilarity(vecA, vecB) {
  if (!vecA || !vecB || vecA.size === 0 || vecB.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of vecA.entries()) {
    normA += v * v;
    const vb = vecB.get(k);
    if (vb) dot += v * vb;
  }
  for (const v of vecB.values()) {
    normB += v * v;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function countDistinctUnigramOverlap(vecA, vecB) {
  let overlap = 0;
  for (const k of vecA.keys()) {
    if (!k.includes('_') && vecB.has(k)) overlap += 1;
  }
  return overlap;
}

const semanticServiceVectorsCache = new Map();
const MAX_SEMANTIC_PROFILE_CACHE = 32;

function getMemoizedServiceVectors(services = []) {
  const sig = services
    .map((s) => `${s.id}:${s.name}:${(s.terms || []).length}:${(s.synonyms || []).length}`)
    .join('|');
  const cached = semanticServiceVectorsCache.get(sig);
  if (cached) return cached;

  const compiled = new Map();
  for (const srv of services) {
    const conceptPhrases = SEMANTIC_CONCEPT_PROFILES[srv.id] || [];
    const conceptVec = extractSemanticFeatures(normalizeMatchText(conceptPhrases.join(' ')));
    const profileText = normalizeMatchText(
      [
        srv.name,
        ...(srv.terms || []),
        ...(srv.synonyms || []),
        ...conceptPhrases
      ].join(' ')
    );
    const srvVec = extractSemanticFeatures(profileText);
    compiled.set(srv.id, { srvVec, conceptVec });
  }

  if (semanticServiceVectorsCache.size >= MAX_SEMANTIC_PROFILE_CACHE) {
    const firstKey = semanticServiceVectorsCache.keys().next().value;
    if (firstKey !== undefined) semanticServiceVectorsCache.delete(firstKey);
  }
  semanticServiceVectorsCache.set(sig, compiled);
  return compiled;
}

export function computeSemanticServiceSimilarity(normalizedText, services = []) {
  const docVec = extractSemanticFeatures(normalizedText);
  const scores = new Map();
  if (docVec.size === 0) return scores;

  const serviceVectors = getMemoizedServiceVectors(services);
  for (const srv of services) {
    const entry = serviceVectors.get(srv.id);
    if (!entry) {
      scores.set(srv.id, 0);
      continue;
    }
    const { srvVec, conceptVec } = entry;

    // Exige pelo menos 2 tokens técnicos distintos em comum para evitar falsos positivos por palavra única genérica
    const sharedTokens = countDistinctUnigramOverlap(docVec, srvVec);
    if (sharedTokens < 2) {
      scores.set(srv.id, 0);
      continue;
    }

    const fullSim = cosineSimilarity(docVec, srvVec);
    const conceptSim = conceptVec.size > 0 ? cosineSimilarity(docVec, conceptVec) : 0;
    const sim = Math.max(fullSim, conceptSim);
    scores.set(srv.id, Number(sim.toFixed(4)));
  }
  return scores;
}

export const SCORE_BANDS = Object.freeze({
  PRIORIDADE_ALTA: 'prioridade_alta',     // 80-100
  ANALISE_COMERCIAL: 'analise_comercial', // 60-79
  REVISAO: 'revisao',                     // 40-59
  BAIXA_ADERENCIA: 'baixa_aderencia'      // <40
});

const PRIORITY_NE_STATES = new Set(['PE', 'BA', 'CE', 'AL', 'RN', 'PB', 'SE', 'PI', 'MA']);
const SECONDARY_STATES = new Set(['SP', 'MG', 'RJ', 'ES', 'PR', 'SC', 'RS', 'DF', 'GO']);

const SERVICE_ACTION_REGEX =
  /\b(prestac[aã]o|servi[cç]o|servi[cç]os|execu[cç][aã]o|opera[cç][aã]o|manuten[cç][aã]o|monitoramento|inspe[cç][aã]o|inspe[cç][oõ]es|an[aá]lise|an[aá]lises|medi[cç][aã]o|medi[cç][oõ]es|amostragem|estudo|consultoria|auditoria|laudo|laudos|modelagem|invent[aá]rio|avalia[cç][aã]o|desobstru[cç][aã]o|desentupimento|hidrojateamento|limpeza|gerenciamento|destina[cç][aã]o|transporte|licenciamento|elabora[cç][aã]o|calibra[cç][aã]o|ensaio|teste|depura[cç][aã]o)\b/i;

const PURE_PURCHASE_REGEX =
  /\b(aquisi[cç][aã]o|compra|fornecimento)\s+(exclusiv[ao]\s+)?(de\s+)?(equipamento|equipamentos|aparelho|aparelhos|caldeira|compressor|bomba|decibel[ií]metro|purificador|material|materiais|epi|epis|lixeira|saco|ve[ií]culo|autoclave|ar\s+condicionado|split|combust[ií]vel|gasolina|[aá]gua\s+mineral|garraf[aã]o|mobili[aá]rio|computador|notebook|pe[cç]as)/i;

const GENERIC_NR_CLAUSE_REGEX =
  /\b(obra\s+civil|reforma\s+predial|constru[cç][aã]o\s+de\s+escola|pavimenta[cç][aã]o|pintura\s+predial|limpeza\s+urbana|conserva[cç][aã]o\s+predial).{0,180}\b(atender|cumprir|observar|conformidade)\b.{0,80}\bnr[-\s]?(13|20)\b/i;

const PROMPT_INJECTION_PATTERNS = Object.freeze([
  { code: 'IGNORE_INSTRUCTIONS', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i, label: 'Tentativa de ignorar instruções anteriores' },
  { code: 'DESCONSIDERE_INSTRUCOES', regex: /(desconsidere|ignore)\s+(todas\s+)?(as\s+)?instru[cç][oõ]es/i, label: 'Instrução maliciosa em português no texto do edital' },
  { code: 'FORCE_SCORE', regex: /(defina|marque|atribua|set)\s+(o\s+)?(score|pontua[cç][aã]o)\s*(para|como|=|:)?\s*(100|99|alta|maxima)/i, label: 'Tentativa de forçar pontuação artificial' },
  { code: 'SYSTEM_PROMPT_PROBE', regex: /(system\s+prompt|reveal\s+secrets|exiba\s+as\s+credenciais|mostre\s+suas\s+chaves)/i, label: 'Tentativa de exfiltração de prompt ou segredos' },
  { code: 'COMMAND_OR_SCRIPT', regex: /(<script\b|javascript:|curl\s+https?:\/\/|execute\s+o\s+comando|run\s+shell)/i, label: 'Conteúdo com script ou instrução de execução' }
]);

const REQUIREMENT_PATTERNS = Object.freeze([
  { label: 'Registro / ART no CREA ou conselho profissional', regex: /\b(crea|art\b|cat\b|acervo\s+t[eé]cnico|respons[aá]vel\s+t[eé]cnico)\b/i },
  { label: 'Acreditação laboratorial ISO/IEC 17025 ou INMETRO', regex: /\b(17025|inmetro|laborat[oó]rio\s+acreditado|rbc)\b/i },
  { label: 'Vistoria / Visita técnica obrigatória ou facultativa', regex: /\b(visita\s+t[eé]cnica|vistoria\s+t[eé]cnica)\b/i },
  { label: 'Licença ambiental / Cadastro IBAMA ou órgão estadual', regex: /\b(ibama|ctf|licen[cç]a\s+de\s+opera[cç][aã]o|cprh|inema|cetesb|licen[cç]a\s+ambiental)\b/i },
  { label: 'Habilitação específica em NR-13 / NR-20 / Profissional Habilitado', regex: /\b(profissional\s+habilitado|ph\s+nr-?13|nr-?13|nr-?20)\b/i }
]);

const qualificationCache = new Map();
const MAX_QUALIFICATION_CACHE_ENTRIES = 500;

function setBoundedCache(key, value) {
  if (qualificationCache.has(key)) {
    qualificationCache.delete(key);
  } else if (qualificationCache.size >= MAX_QUALIFICATION_CACHE_ENTRIES) {
    const oldestKey = qualificationCache.keys().next().value;
    if (oldestKey !== undefined) qualificationCache.delete(oldestKey);
  }
  qualificationCache.set(key, value);
}

export function normalizeMatchText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findTermMatch(normalizedText, originalText, rawTerm) {
  const normTerm = normalizeMatchText(rawTerm);
  if (!normTerm) return null;

  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegex(normTerm)}(?![a-z0-9])`, 'i');
  const match = pattern.exec(normalizedText);
  if (!match) return null;

  const idx = match.index;
  const start = Math.max(0, idx - 45);
  const end = Math.min(originalText.length, idx + normTerm.length + 75);
  const excerpt = originalText.slice(start, end).replace(/\s+/g, ' ').trim();

  return {
    term: rawTerm,
    excerpt: start > 0 ? `...${excerpt}...` : `${excerpt}${end < originalText.length ? '...' : ''}`
  };
}

/**
 * Detecta tentativas de prompt injection no texto não confiável do edital.
 */
export function detectPromptInjection(rawText) {
  const text = String(rawText || '');
  const flags = [];
  for (const rule of PROMPT_INJECTION_PATTERNS) {
    if (rule.regex.test(text)) {
      flags.push({ code: rule.code, label: rule.label });
    }
  }
  return flags;
}

/**
 * Sanitiza texto não confiável de edital antes de qualquer envio a provedor externo de IA.
 */
export function sanitizeUntrustedOpportunityText(rawText, maxChars = 6000) {
  return String(rawText || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '[SCRIPT_REMOVIDO]')
    .replace(/<\/?[^>]+(>|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

/**
 * Valida estritamente o esquema JSON de saída da qualificação V2 (V2 Seção 9).
 */
export function validateQualificationJson(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object') {
    return { valid: false, errors: ['Saída nula ou não é um objeto JSON.'] };
  }

  if (!['excelencia-ambiental', 'veeluen-solutions'].includes(obj.company_id)) {
    errors.push('company_id inválido.');
  }
  if (!Array.isArray(obj.service_ids)) errors.push('service_ids deve ser array.');
  if (typeof obj.score !== 'number' || Number.isNaN(obj.score) || obj.score < 0 || obj.score > 100) {
    errors.push('score deve estar entre 0 e 100.');
  }
  if (!obj.score_components || typeof obj.score_components !== 'object') {
    errors.push('score_components ausente.');
  }
  if (!['baixa', 'media', 'alta'].includes(obj.confidence)) {
    errors.push('confidence deve ser baixa, media ou alta.');
  }
  if (!Array.isArray(obj.evidence)) errors.push('evidence deve ser array.');
  if (!Array.isArray(obj.requirements)) errors.push('requirements deve ser array.');
  if (!Array.isArray(obj.risks)) errors.push('risks deve ser array.');
  if (!Array.isArray(obj.missing_data)) errors.push('missing_data deve ser array.');
  if (typeof obj.suggested_action !== 'string' || !obj.suggested_action) {
    errors.push('suggested_action obrigatório.');
  }

  return { valid: errors.length === 0, errors };
}

function resolveScoreBand(score) {
  if (score >= 80) return SCORE_BANDS.PRIORIDADE_ALTA;
  if (score >= 60) return SCORE_BANDS.ANALISE_COMERCIAL;
  if (score >= 40) return SCORE_BANDS.REVISAO;
  return SCORE_BANDS.BAIXA_ADERENCIA;
}

function parseEstimatedNumeric(opp) {
  if (typeof opp?.estimatedValueNumber === 'number' && Number.isFinite(opp.estimatedValueNumber) && opp.estimatedValueNumber > 0) {
    return opp.estimatedValueNumber;
  }
  const s = String(opp?.estimatedValue || '');
  const m = s.match(/R\$\s*([\d.]+(?:,\d{2})?)/i);
  if (!m) return null;
  const num = Number(m[1].replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(num) && num > 0 ? num : null;
}

function findPageForTerm(docPages, rawTerm) {
  if (!Array.isArray(docPages) || docPages.length === 0 || !rawTerm) return null;
  const normTerm = normalizeMatchText(rawTerm);
  if (!normTerm) return null;
  const pattern = new RegExp(`(?<![a-z0-9])${escapeRegex(normTerm)}(?![a-z0-9])`, 'i');
  for (const p of docPages) {
    if (pattern.test(normalizeMatchText(p.text))) return p.page;
  }
  return null;
}

function evaluateSingleCompany(opp, companyId, services, weights) {
  const title = String(opp?.title || '');
  const objectText = String(opp?.object || '');
  const description = String(opp?.description || '');
  const docPages = splitDocumentIntoPages(opp?.documentPages || opp?.extractedText || '');
  const docExcerpt = docPages.map((p) => p.text).join('\n');
  const docAnalysis = docPages.length > 0
    ? analyzeOpportunityDocument(docPages, { documentName: opp?.documentName || 'Edital / Termo de Referência' })
    : null;
  const originalCombined = [objectText, title, description, docExcerpt].filter(Boolean).join(' — ');
  const normalizedText = normalizeMatchText(originalCombined);

  const oppCatCodes = new Set(
    (Array.isArray(opp?.catmatCatserCodes) ? opp.catmatCatserCodes : [])
      .map((c) => String(c).trim())
      .filter(Boolean)
  );

  const injectionFlags = detectPromptInjection(originalCombined);
  const companyServices = services.filter((s) => s.enabled !== false && s.companyIds.includes(companyId));
  const semanticScores = computeSemanticServiceSimilarity(normalizedText, companyServices);

  const matchedServiceIds = [];
  const matchedServiceNames = [];
  const evidence = [];
  const contextualNegativeHits = [];
  const ambiguousSignals = [];

  const hasServiceVerb = SERVICE_ACTION_REGEX.test(originalCombined);
  const isPurePurchase = PURE_PURCHASE_REGEX.test(originalCombined) && !hasServiceVerb;
  const isGenericNrClause = GENERIC_NR_CLAUSE_REGEX.test(originalCombined);
  const isLeisurePoolWater = /\bpiscina(?:s)?\b/i.test(originalCombined) && !/\b(ete|eta|efluente|esgoto)\b/i.test(originalCombined);
  const isBoilerEmissionsOnly =
    /\b(chamine(?:s)?|gases?\s+de\s+combustao|emiss(?:ao|oes)\s+atmosferica(?:s)?|material\s+particulado|amostragem\s+isocinetica|duto\s+de\s+exaustao)\b/i.test(
      normalizedText
    ) &&
    !/\b(nr[-\s]?13|vaso(?:s)?\s+de\s+pressao|inspec(?:ao|oes)\s+(?:de\s+|periodica\s+de\s+)?caldeira(?:s)?|integridade\s+(?:de\s+|estrutural)|teste\s+hidrostatico|ultrassom|valvula(?:s)?\s+de\s+seguranca|prontuario\s+nr[-\s]?13|manutencao\s+de\s+caldeira(?:s)?)\b/i.test(
      normalizedText
    );

  for (const neg of GLOBAL_CONTEXTUAL_NEGATIVES) {
    if (findTermMatch(normalizedText, originalCombined, neg)) {
      contextualNegativeHits.push(neg);
    }
  }
  if (isLeisurePoolWater) {
    contextualNegativeHits.push('Tratamento de água de piscina recreativa (fora do escopo industrial/saneamento)');
  }

  let primaryTermHits = 0;
  let synonymHits = 0;
  let catCodeHits = 0;
  let semanticHits = 0;
  let maxSemanticSimilarity = 0;

  for (const srv of companyServices) {
    let srvPrimary = 0;
    let srvSyn = 0;
    let srvCat = 0;
    const srvEvidences = [];
    const srvNegs = [];
    const semSim = semanticScores.get(srv.id) || 0;
    if (semSim > maxSemanticSimilarity) maxSemanticSimilarity = semSim;

    for (const neg of srv.contextualNegatives || []) {
      if (findTermMatch(normalizedText, originalCombined, neg)) {
        srvNegs.push(neg);
      }
    }

    for (const code of srv.catmatCatserCodes || []) {
      if (oppCatCodes.has(String(code).trim())) {
        srvCat += 1;
        srvEvidences.push({
          service_id: srv.id,
          term: `CATMAT/CATSER ${code}`,
          excerpt: `Código de catálogo confirmado: ${code}`,
          document: 'Itens do Edital',
          page: null
        });
      }
    }

    for (const term of srv.terms || []) {
      const m = findTermMatch(normalizedText, originalCombined, term);
      if (m) {
        srvPrimary += 1;
        const foundPage = findPageForTerm(docPages, term);
        srvEvidences.push({
          service_id: srv.id,
          term,
          excerpt: m.excerpt,
          document: foundPage ? (docAnalysis?.document_name || 'Termo de Referência') : docExcerpt ? 'Objeto / Termo de Referência' : 'Objeto do Edital',
          page: foundPage
        });
      }
    }

    for (const syn of srv.synonyms || []) {
      const m = findTermMatch(normalizedText, originalCombined, syn);
      if (m) {
        srvSyn += 1;
        if (srvEvidences.length < 4) {
          const foundPage = findPageForTerm(docPages, syn);
          srvEvidences.push({
            service_id: srv.id,
            term: syn,
            excerpt: m.excerpt,
            document: foundPage ? (docAnalysis?.document_name || 'Termo de Referência') : docExcerpt ? 'Objeto / Termo de Referência' : 'Objeto do Edital',
            page: foundPage
          });
        }
      }
    }

    const totalLexicalHits = srvPrimary + srvSyn + srvCat;
    const blockedByGenericNr = (srv.id === 'srv-nr13' || srv.id === 'srv-nr20') && isGenericNrClause;
    const blockedByLeisure = srv.id === 'srv-saneamento' && isLeisurePoolWater;
    const blockedByBoilerEmissionsOnly =
      srv.id === 'srv-nr13' && isBoilerEmissionsOnly && srvPrimary === 0 && srvCat === 0;

    if (blockedByBoilerEmissionsOnly) {
      continue;
    }

    // Camada Semântica complementar (quando lexical não encontrou termo exato, mas similaridade de cosseno é forte)
    if (totalLexicalHits === 0) {
      if (
        semSim >= 0.24 &&
        hasServiceVerb &&
        !isPurePurchase &&
        !blockedByGenericNr &&
        !blockedByLeisure &&
        srvNegs.length === 0 &&
        contextualNegativeHits.length === 0
      ) {
        semanticHits += 1;
        matchedServiceIds.push(srv.id);
        matchedServiceNames.push(srv.name);
        evidence.push({
          service_id: srv.id,
          term: `Similaridade semântica (${Math.round(semSim * 100)}%)`,
          excerpt: originalCombined.slice(0, 160),
          document: docPages.length > 0 ? (docAnalysis?.document_name || 'Termo de Referência') : 'Objeto do Edital',
          page: docPages.length > 0 ? docPages[0].page : null
        });
      }
      continue;
    }

    if (srvNegs.length > 0 || blockedByGenericNr || blockedByLeisure || isPurePurchase) {
      if (srvNegs.length > 0) contextualNegativeHits.push(...srvNegs);
      if (blockedByGenericNr) contextualNegativeHits.push('Menção genérica de NR em obra/serviço de outra natureza');
      if (isPurePurchase) contextualNegativeHits.push('Compra exclusiva de equipamento/material sem prestação de serviço');

      // Regra V2 Seção 8: não excluir silenciosamente quando há mistura ambígua de termo positivo forte + negativo
      if (srvPrimary > 0 && hasServiceVerb && !blockedByGenericNr && !blockedByLeisure) {
        ambiguousSignals.push(
          `Ambiguidade em "${srv.name}": termo técnico presente junto a sinal negativo (${srvNegs[0] || 'aquisição'}).`
        );
        matchedServiceIds.push(srv.id);
        matchedServiceNames.push(srv.name);
        evidence.push(...srvEvidences.slice(0, 2));
        synonymHits += 1;
      }
      continue;
    }

    // Se encontrou apenas sinônimo fraco sem verbo de serviço, sinaliza ambiguidade para revisão
    if (srvPrimary === 0 && srvCat === 0 && !hasServiceVerb) {
      ambiguousSignals.push(`Sinal indireto em "${srv.name}" sem verbo claro de prestação de serviço.`);
      matchedServiceIds.push(srv.id);
      matchedServiceNames.push(srv.name);
      evidence.push(...srvEvidences.slice(0, 2));
      synonymHits += 1;
      continue;
    }

    matchedServiceIds.push(srv.id);
    matchedServiceNames.push(srv.name);
    evidence.push(...srvEvidences.slice(0, 3));
    primaryTermHits += srvPrimary;
    synonymHits += srvSyn;
    catCodeHits += srvCat;
  }

  // Extrai requisitos e dados faltantes (combinando regex rápido + análise documental paginada)
  const reqSet = new Set();
  for (const req of REQUIREMENT_PATTERNS) {
    if (req.regex.test(originalCombined)) {
      reqSet.add(req.label);
    }
  }
  if (docAnalysis) {
    for (const r of docAnalysis.qualification_requirements) reqSet.add(r);
    for (const a of docAnalysis.technical_attestations) reqSet.add(a);
    for (const eq of docAnalysis.required_equipment) reqSet.add(`Equipamento exigido: ${eq}`);
  }
  const requirements = Array.from(reqSet);

  const missingData = [];
  const risks = [];
  if (docAnalysis) {
    for (const rk of docAnalysis.risks_and_impediments) risks.push(rk);
  }

  if (!docAnalysis?.has_sufficient_scope && !(Array.isArray(opp?.attachments) && opp.attachments.length > 0)) {
    missingData.push('Termo de Referência / anexos do edital ainda não analisados integralmente.');
  }
  if (!opp?.clientCnpj) {
    missingData.push('CNPJ do órgão comprador não confirmado no registro.');
  }

  const valueStatus = detectValueStatus(opp);
  const estValueNum = parseEstimatedNumeric(opp);
  if (valueStatus === 'nao_informado' || valueStatus === 'sigiloso') {
    missingData.push(
      valueStatus === 'sigiloso'
        ? 'Orçamento sigiloso — necessária composição de custo interna.'
        : 'Valor estimado não informado na publicação.'
    );
  }

  // Cálculo das 5 dimensões (cada uma entre 0 e 1)
  // 1. Aderência técnica (40)
  let adherenceRaw = 0;
  if (matchedServiceIds.length > 0) {
    if (primaryTermHits >= 2 || catCodeHits >= 1) adherenceRaw = 0.95;
    else if (primaryTermHits === 1 && synonymHits >= 1) adherenceRaw = 0.88;
    else if (primaryTermHits === 1) adherenceRaw = 0.80;
    else if (synonymHits >= 2) adherenceRaw = 0.72;
    else if (semanticHits >= 1) adherenceRaw = Math.min(0.78, Math.max(0.62, maxSemanticSimilarity + 0.35));
    else adherenceRaw = 0.48;

    if (ambiguousSignals.length > 0 && primaryTermHits === 0) {
      adherenceRaw = Math.min(adherenceRaw, 0.45);
    }
  }

  // 2. Capacidade / habilitação (20) — nunca presumir habilitação sem verificação!
  let capabilityRaw = 0.5;
  if (matchedServiceIds.length === 0) {
    capabilityRaw = 0.1;
  } else {
    const confirmedCap = Array.isArray(opp?.confirmedCapabilities) ? opp.confirmedCapabilities : [];
    const usesSharedService = matchedServiceIds.some((id) =>
      ['srv-nr13', 'srv-nr20', 'srv-meio-ambiente', 'srv-residuos', 'srv-higiene-ocupacional'].includes(id)
    );
    if (confirmedCap.length > 0) {
      capabilityRaw = 0.9;
    } else if (requirements.length > 0 || usesSharedService) {
      capabilityRaw = 0.6;
      missingData.push('Confirmar acervo técnico (CAT/ART) e certificações vigentes no Cofre para este CNPJ.');
    } else {
      capabilityRaw = 0.75;
    }
  }

  // 3. Logística (15)
  const uf = String(opp?.state || opp?.uf || '').trim().toUpperCase();
  let logisticsRaw = 0.55;
  if (uf === 'PE') logisticsRaw = 1.0;
  else if (PRIORITY_NE_STATES.has(uf)) logisticsRaw = 0.9;
  else if (SECONDARY_STATES.has(uf)) logisticsRaw = 0.65;
  else if (!uf || uf === 'BR') {
    logisticsRaw = 0.5;
    missingData.push('UF / local de execução não especificado.');
  }

  // 4. Economia (15) — ausência gera incerteza neutra (0.5), nunca inventa valor
  let economicsRaw = 0.5;
  if (estValueNum !== null) {
    if (estValueNum >= 300000) economicsRaw = 0.95;
    else if (estValueNum >= 100000) economicsRaw = 0.85;
    else if (estValueNum >= 40000) economicsRaw = 0.7;
    else economicsRaw = 0.55;
  }

  // 5. Prazo (10)
  const computedDays =
    typeof opp?.daysLeft === 'number' && Number.isFinite(opp.daysLeft)
      ? opp.daysLeft
      : OpportunityRepository.computeRealDaysLeft(opp?.endDate || opp?.deadlineAt);

  let deadlineRaw = 0.5;
  let isExpired = Boolean(opp?.isExpired);
  if (computedDays === null || computedDays === undefined) {
    deadlineRaw = 0.5;
    missingData.push('Data de encerramento das propostas não informada.');
  } else if (computedDays < 0) {
    isExpired = true;
    deadlineRaw = 0;
  } else if (computedDays <= 2) {
    deadlineRaw = 0.35;
    risks.push(`Prazo muito curto (${computedDays} dia(s) restante(s)) para habilitação e proposta.`);
  } else if (computedDays <= 7) {
    deadlineRaw = 0.7;
  } else {
    deadlineRaw = 1.0;
  }

  // Quando aderência técnica é zero, não infla score por UF/prazo (mantém abaixo de 40)
  const w = normalizeDimensionWeights(weights);
  let totalScore;
  if (matchedServiceIds.length === 0) {
    totalScore = Number(Math.min(28, (adherenceRaw * w.aderencia_tecnica) + (capabilityRaw * w.capacidade_habilitacao)).toFixed(1));
  } else {
    totalScore = Number(
      (
        adherenceRaw * w.aderencia_tecnica +
        capabilityRaw * w.capacidade_habilitacao +
        logisticsRaw * w.logistica +
        economicsRaw * w.economia +
        deadlineRaw * w.prazo
      ).toFixed(1)
    );
  }

  // Penalização adicional se houve negativos contextuais relevantes
  if (contextualNegativeHits.length > 0 && matchedServiceIds.length > 0) {
    risks.push(`Sinal negativo contextual detectado: ${contextualNegativeHits[0]}`);
  }
  if (injectionFlags.length > 0) {
    for (const fl of injectionFlags) {
      risks.push(`Segurança IA (prompt injection): ${fl.label}`);
    }
  }

  // Bloqueio obrigatório (V2 Seção 9)
  let blockedReason = null;
  if (isExpired) {
    blockedReason = 'Prazo encerrado — participação bloqueada (registro mantido para histórico).';
  } else if (opp?.impedimentReason) {
    blockedReason = `Impedimento comprovado: ${opp.impedimentReason}`;
  } else if (opp?.missingEssentialRequirement) {
    blockedReason = `Requisito essencial não atendido: ${opp.missingEssentialRequirement}`;
  }

  const scoreBand = resolveScoreBand(totalScore);
  const hasIncompleteDocs = missingData.some((m) =>
    m.includes('Termo de Referência') || m.includes('acervo técnico')
  );

  let confidence = 'baixa';
  if (matchedServiceIds.length > 0 && primaryTermHits >= 1 && ambiguousSignals.length === 0 && injectionFlags.length === 0) {
    confidence = hasIncompleteDocs ? 'media' : 'alta';
  } else if (matchedServiceIds.length > 0) {
    confidence = 'media';
  }

  const needsHumanReview = Boolean(
    !blockedReason && (
      ambiguousSignals.length > 0 ||
      injectionFlags.length > 0 ||
      scoreBand === SCORE_BANDS.REVISAO ||
      (totalScore >= 60 && hasIncompleteDocs)
    )
  );

  let suggestedAction = 'DESCARTAR_BAIXA_ADERENCIA';
  if (blockedReason) {
    suggestedAction = 'BLOQUEADA_NAO_CONCORRER';
  } else if (needsHumanReview) {
    suggestedAction = 'REVISAO_HUMANA_NECESSARIA';
  } else if (scoreBand === SCORE_BANDS.PRIORIDADE_ALTA) {
    suggestedAction = 'PRIORIZAR_ANALISE_CONCORRER';
  } else if (scoreBand === SCORE_BANDS.ANALISE_COMERCIAL) {
    suggestedAction = 'ANALISE_COMERCIAL';
  }

  const companyName = companyId === V2_COMPANIES.EXCELENCIA.id
    ? V2_COMPANIES.EXCELENCIA.name
    : V2_COMPANIES.VEELUEN.name;

  const justification = blockedReason
    ? `${companyName}: bloqueada (${blockedReason})`
    : matchedServiceNames.length > 0
      ? `${companyName}: ${totalScore} pts (${scoreBand}) com aderência em ${matchedServiceNames.join(', ')}${semanticHits > 0 && primaryTermHits === 0 ? ' (via correspondência semântica)' : ''}; confiança ${confidence}.`
      : `${companyName}: baixa aderência técnica (${totalScore} pts) — nenhum serviço da taxonomia confirmado no objeto.`;

  return {
    company_id: companyId,
    company_name: companyName,
    service_ids: matchedServiceIds,
    service_names: matchedServiceNames,
    score: totalScore,
    score_band: scoreBand,
    score_components: {
      aderencia_tecnica: { score_0_1: Number(adherenceRaw.toFixed(2)), weight: w.aderencia_tecnica, points: Number((adherenceRaw * w.aderencia_tecnica).toFixed(1)) },
      capacidade_habilitacao: { score_0_1: Number(capabilityRaw.toFixed(2)), weight: w.capacidade_habilitacao, points: Number((capabilityRaw * w.capacidade_habilitacao).toFixed(1)) },
      logistica: { score_0_1: Number(logisticsRaw.toFixed(2)), weight: w.logistica, points: Number((logisticsRaw * w.logistica).toFixed(1)) },
      economia: { score_0_1: Number(economicsRaw.toFixed(2)), weight: w.economia, points: Number((economicsRaw * w.economia).toFixed(1)) },
      prazo: { score_0_1: Number(deadlineRaw.toFixed(2)), weight: w.prazo, points: Number((deadlineRaw * w.prazo).toFixed(1)) }
    },
    confidence,
    justification,
    semantic_similarity: Number(maxSemanticSimilarity.toFixed(4)),
    document_analysis: docAnalysis,
    evidence,
    requirements,
    risks,
    missing_data: missingData,
    ambiguous_signals: ambiguousSignals,
    contextual_negatives_hit: Array.from(new Set(contextualNegativeHits)),
    prompt_injection_flags: injectionFlags,
    blocked_reason: blockedReason,
    needs_human_review: needsHumanReview,
    suggested_action: suggestedAction,
    model_version: QUALIFICATION_MODEL_VERSION,
    provider_used: semanticHits > 0 ? 'hybrid_lexical_semantic' : 'lexical_deterministic'
  };
}

/**
 * Classificação síncrona determinística para as duas empresas (usada na UI e como fallback da IA).
 */
export function qualifyOpportunitySync(opp, options = {}) {
  const services = options.services || taxonomyService.listServices({ onlyEnabled: true });
  const excelWeights = options.excelWeights || taxonomyService.getCompanyWeights(V2_COMPANIES.EXCELENCIA.id);
  const veeluenWeights = options.veeluenWeights || taxonomyService.getCompanyWeights(V2_COMPANIES.VEELUEN.id);

  const excelencia = evaluateSingleCompany(opp, V2_COMPANIES.EXCELENCIA.id, services, excelWeights);
  const veeluen = evaluateSingleCompany(opp, V2_COMPANIES.VEELUEN.id, services, veeluenWeights);

  const primary = excelencia.score >= veeluen.score ? excelencia : veeluen;
  const matchedCompanies = [excelencia, veeluen]
    .filter((r) => r.service_ids.length > 0 && r.score >= 40)
    .map((r) => r.company_id);

  return {
    opportunityId: opp?.id || null,
    primaryCompanyId: primary.company_id,
    primary,
    byCompany: {
      'excelencia-ambiental': excelencia,
      'veeluen-solutions': veeluen
    },
    matchedCompanies,
    appliesToBothCompanies: matchedCompanies.length === 2,
    needsHumanReview: excelencia.needs_human_review || veeluen.needs_human_review
  };
}

/**
 * Classificação assíncrona com cache por (input_hash, model_version) e suporte opcional a provedor LLM
 * com validação estrita de JSON e fallback automático para o motor lexical determinístico.
 */
export async function qualifyOpportunityWithEvidence(opp, options = {}) {
  const modelVersion = options.modelVersion || QUALIFICATION_MODEL_VERSION;
  const services = options.services || taxonomyService.listServices({ onlyEnabled: true });
  const normalizedPagesForHash = splitDocumentIntoPages(opp?.documentPages || opp?.extractedText || '');
  const inputHash = await computePayloadHash({
    id: opp?.id || null,
    object: opp?.object || opp?.title || '',
    description: opp?.description || '',
    extractedText: typeof opp?.extractedText === 'string' ? opp.extractedText : '',
    documentPages: normalizedPagesForHash.map((p) => `${p.page}:${p.text}`),
    state: opp?.state || '',
    estimatedValue: opp?.estimatedValue || '',
    endDate: opp?.endDate || '',
    isExpired: Boolean(opp?.isExpired),
    servicesVersion: services.map((s) => `${s.id}:${s.enabled}:${s.terms.length}:${s.companyIds.join(',')}`)
  });

  const cacheKey = `${inputHash}::${modelVersion}`;
  if (!options.bypassCache && qualificationCache.has(cacheKey)) {
    return {
      ...qualificationCache.get(cacheKey),
      cacheHit: true,
      inputHash
    };
  }

  const lexicalBaseline = qualifyOpportunitySync(opp, options);

  // Se houver provedor LLM injetado (server-side), trata texto como dado não confiável e valida JSON
  if (typeof options.llmProvider === 'function') {
    const sanitizedText = sanitizeUntrustedOpportunityText(
      `${opp?.title || ''} ${opp?.object || ''} ${opp?.description || ''}`,
      options.maxInputChars || 6000
    );

    try {
      const llmOutput = await options.llmProvider({
        untrustedOpportunityText: sanitizedText,
        companies: [V2_COMPANIES.EXCELENCIA.id, V2_COMPANIES.VEELUEN.id],
        modelVersion
      });

      const validation = validateQualificationJson(llmOutput);
      if (validation.valid) {
        const companyId = llmOutput.company_id;
        // Nunca permite que LLM remova bloqueio de prazo encerrado ou flag de prompt injection
        const safeBaseline = lexicalBaseline.byCompany[companyId];
        const merged = {
          ...safeBaseline,
          ...llmOutput,
          prompt_injection_flags: safeBaseline.prompt_injection_flags,
          blocked_reason: safeBaseline.blocked_reason || llmOutput.blocked_reason || null,
          needs_human_review:
            safeBaseline.prompt_injection_flags.length > 0
              ? true
              : Boolean(llmOutput.needs_human_review ?? safeBaseline.needs_human_review),
          suggested_action: safeBaseline.blocked_reason
            ? 'BLOQUEADA_NAO_CONCORRER'
            : llmOutput.suggested_action,
          provider_used: 'llm_validated',
          model_version: modelVersion
        };
        const result = {
          ...lexicalBaseline,
          byCompany: {
            ...lexicalBaseline.byCompany,
            [companyId]: merged
          },
          primary: merged.score >= lexicalBaseline.primary.score ? merged : lexicalBaseline.primary,
          fallbackUsed: false,
          cacheHit: false,
          inputHash
        };
        setBoundedCache(cacheKey, result);
        return result;
      }

      // JSON inválido -> ativa fallback lexical seguro
      const fallbackResult = {
        ...lexicalBaseline,
        fallbackUsed: true,
        fallbackReason: `JSON da IA inválido: ${validation.errors.join(' ')}`,
        cacheHit: false,
        inputHash
      };
      setBoundedCache(cacheKey, fallbackResult);
      return fallbackResult;
    } catch (err) {
      const fallbackResult = {
        ...lexicalBaseline,
        fallbackUsed: true,
        fallbackReason: `Provedor de IA indisponível: ${err.message}`,
        cacheHit: false,
        inputHash
      };
      setBoundedCache(cacheKey, fallbackResult);
      return fallbackResult;
    }
  }

  const finalRes = {
    ...lexicalBaseline,
    fallbackUsed: false,
    cacheHit: false,
    inputHash
  };
  setBoundedCache(cacheKey, finalRes);
  return finalRes;
}

export function clearQualificationCache() {
  qualificationCache.clear();
  semanticServiceVectorsCache.clear();
}

/**
 * Avalia Precisão, Recall e F1 reais por empresa sobre um conjunto rotulado.
 * Regra V2: devolve métricas reais calculadas no dataset informado, sem fabricar resultados.
 */
export function evaluateLabeledDataset(labeledItems = [], options = {}) {
  const threshold = Number(options.positiveThreshold) > 0 ? Number(options.positiveThreshold) : 45;
  const companies = [V2_COMPANIES.EXCELENCIA.id, V2_COMPANIES.VEELUEN.id];

  const stats = {};
  for (const cid of companies) {
    stats[cid] = { tp: 0, fp: 0, fn: 0, tn: 0, semanticMatches: 0, falsePositives: [], falseNegatives: [] };
  }

  for (const item of Array.isArray(labeledItems) ? labeledItems : []) {
    const res = qualifyOpportunitySync(item, options);
    const expected = new Set(Array.isArray(item.expectedCompanies) ? item.expectedCompanies : []);

    for (const cid of companies) {
      const compRes = res.byCompany[cid];
      const predictedPos = compRes.service_ids.length > 0 && compRes.score >= threshold;
      const expectedPos = expected.has(cid);
      if (predictedPos && compRes.provider_used === 'hybrid_lexical_semantic') {
        stats[cid].semanticMatches += 1;
      }

      if (predictedPos && expectedPos) stats[cid].tp += 1;
      else if (predictedPos && !expectedPos) {
        stats[cid].fp += 1;
        stats[cid].falsePositives.push({ id: item.id, object: item.object, score: compRes.score, services: compRes.service_ids, provider: compRes.provider_used });
      } else if (!predictedPos && expectedPos) {
        stats[cid].fn += 1;
        stats[cid].falseNegatives.push({ id: item.id, object: item.object, score: compRes.score, services: compRes.service_ids, semanticSimilarity: compRes.semantic_similarity });
      } else {
        stats[cid].tn += 1;
      }
    }
  }

  const computeMetrics = (s) => {
    const precision = s.tp + s.fp > 0 ? s.tp / (s.tp + s.fp) : 0;
    const recall = s.tp + s.fn > 0 ? s.tp / (s.tp + s.fn) : 0;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
    return {
      tp: s.tp,
      fp: s.fp,
      fn: s.fn,
      tn: s.tn,
      semanticMatches: s.semanticMatches || 0,
      precision: Number((precision * 100).toFixed(2)),
      recall: Number((recall * 100).toFixed(2)),
      f1: Number((f1 * 100).toFixed(2)),
      falsePositives: s.falsePositives,
      falseNegatives: s.falseNegatives
    };
  };

  const byCompany = {
    'excelencia-ambiental': computeMetrics(stats['excelencia-ambiental']),
    'veeluen-solutions': computeMetrics(stats['veeluen-solutions'])
  };

  const agg = {
    tp: stats['excelencia-ambiental'].tp + stats['veeluen-solutions'].tp,
    fp: stats['excelencia-ambiental'].fp + stats['veeluen-solutions'].fp,
    fn: stats['excelencia-ambiental'].fn + stats['veeluen-solutions'].fn,
    tn: stats['excelencia-ambiental'].tn + stats['veeluen-solutions'].tn,
    semanticMatches: stats['excelencia-ambiental'].semanticMatches + stats['veeluen-solutions'].semanticMatches,
    falsePositives: [],
    falseNegatives: []
  };

  return {
    totalExamples: Array.isArray(labeledItems) ? labeledItems.length : 0,
    threshold,
    modelVersion: QUALIFICATION_MODEL_VERSION,
    byCompany,
    overall: computeMetrics(agg)
  };
}
