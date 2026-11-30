/**
 * VELLIA LICITAÇÕES V2 — DEDUPLICAÇÃO CONSERVADORA (FASE 3)
 * Implementa estritamente a diretriz da Especificação V2 Seção 7:
 * 1. Fusão automática SOMENTE com chave forte:
 *      - Mesmo identificador PNCP (idPncp)
 *      - Mesmo CNPJ (14 dígitos) + ano + número + modalidade/processo
 * 2. Semelhança textual de objeto + datas / órgão NUNCA funde automaticamente:
 *      - Gera apenas uma sugestão revisável ('SUGGEST_MERGE') para decisão humana.
 * 3. Preserva todos os links de origem e histórico sem sobrescrever evidências.
 */

import {
  normalizeDigits,
  normalizeTextToken,
  extractYearFromOpportunity
} from './provenanceService.js';

export const DEDUP_DECISION = Object.freeze({
  AUTO_MERGE: 'AUTO_MERGE',
  SUGGEST_MERGE: 'SUGGEST_MERGE',
  DISTINCT: 'DISTINCT'
});

const STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'para', 'com', 'sem', 'por', 'que', 'uma', 'uns', 'umas',
  'contratacao', 'servicos', 'servico', 'empresa', 'especializada', 'prestacao', 'objeto',
  'edital', 'pregao', 'eletronico', 'licitacao', 'conforme', 'termo', 'referencia', 'anexo'
]);

export function tokenizeForSimilarity(text) {
  const clean = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ');

  const tokens = new Set();
  for (const word of clean.split(/\s+/)) {
    if (word.length >= 3 && !STOPWORDS.has(word)) {
      tokens.add(word);
    }
  }
  return tokens;
}

export function computeJaccardSimilarity(textA, textB) {
  const setA = tokenizeForSimilarity(textA);
  const setB = tokenizeForSimilarity(textB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? Number((intersection / union).toFixed(3)) : 0;
}

function normalizeProcessOrNumber(opp) {
  return normalizeTextToken(opp?.number || opp?.numero || '', 32);
}

function normalizeProcessCode(opp) {
  return normalizeTextToken(opp?.processNumber || opp?.processo || '', 32);
}

function normalizeDateDay(dateStr) {
  if (!dateStr) return '';
  const s = String(dateStr).trim();
  const iso = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return '';
}

/**
 * Compara duas oportunidades de forma conservadora.
 * Nunca retorna AUTO_MERGE apenas por texto semelhante!
 */
export function evaluateConservativeDedup(oppA, oppB) {
  if (!oppA || !oppB) {
    return { decision: DEDUP_DECISION.DISTINCT, confidence: 0, reason: 'missing_record', signals: [] };
  }

  // Regra 1: Identificador oficial PNCP idêntico -> AUTO_MERGE seguro
  const pncpA = String(oppA.idPncp || oppA.id_pncp || '').trim().toLowerCase();
  const pncpB = String(oppB.idPncp || oppB.id_pncp || '').trim().toLowerCase();
  if (pncpA && pncpB && pncpA === pncpB) {
    return {
      decision: DEDUP_DECISION.AUTO_MERGE,
      confidence: 1,
      reason: 'exact_pncp_id',
      signals: [`Mesmo ID oficial PNCP (${pncpA})`]
    };
  }

  // Regra 2: Mesmo CNPJ (14 dígitos) + mesmo ano + mesmo número ou processo + mesma modalidade -> AUTO_MERGE seguro
  const cnpjA = normalizeDigits(oppA.clientCnpj || oppA.client_cnpj);
  const cnpjB = normalizeDigits(oppB.clientCnpj || oppB.client_cnpj);
  const yearA = extractYearFromOpportunity(oppA);
  const yearB = extractYearFromOpportunity(oppB);
  const numA = normalizeProcessOrNumber(oppA);
  const numB = normalizeProcessOrNumber(oppB);
  const procA = normalizeProcessCode(oppA);
  const procB = normalizeProcessCode(oppB);
  const modA = normalizeTextToken(oppA.modality || oppA.modalidade || '', 24);
  const modB = normalizeTextToken(oppB.modality || oppB.modalidade || '', 24);

  const sameCnpj = cnpjA.length === 14 && cnpjB.length === 14 && cnpjA === cnpjB;
  const sameYear = Boolean(yearA && yearB && yearA === yearB);
  const sameNumber = Boolean(numA && numB && numA === numB);
  const sameProcess = Boolean(procA && procB && procA === procB);
  const sameModality = !modA || !modB || modA === modB;

  if (sameCnpj && sameYear && sameModality && (sameNumber || sameProcess)) {
    return {
      decision: DEDUP_DECISION.AUTO_MERGE,
      confidence: 0.96,
      reason: 'exact_cnpj_year_number_modality',
      signals: [
        `Mesmo CNPJ (${cnpjA})`,
        `Ano ${yearA}`,
        sameNumber ? `Mesmo número (${numA})` : `Mesmo processo (${procA})`
      ]
    };
  }

  // Regra 3: Semelhança textual + órgão/UF/datas -> SOMENTE SUGESTÃO DE FUSÃO (nunca auto-merge!)
  const signals = [];
  const ufA = String(oppA.state || oppA.uf || '').trim().toUpperCase();
  const ufB = String(oppB.state || oppB.uf || '').trim().toUpperCase();
  const sameUf = Boolean(ufA && ufB && ufA === ufB);

  const clientSim = computeJaccardSimilarity(oppA.client || '', oppB.client || '');
  const objectSim = computeJaccardSimilarity(
    oppA.object || oppA.title || '',
    oppB.object || oppB.title || ''
  );

  const endA = normalizeDateDay(oppA.endDate || oppA.deadlineAt);
  const endB = normalizeDateDay(oppB.endDate || oppB.deadlineAt);
  const sameEndDate = Boolean(endA && endB && endA === endB);

  if (sameCnpj) signals.push(`Mesmo CNPJ (${cnpjA})`);
  else if (clientSim >= 0.5) signals.push(`Órgão semelhante (${Math.round(clientSim * 100)}%)`);
  if (sameUf) signals.push(`Mesma UF (${ufA})`);
  if (sameEndDate) signals.push(`Mesma data de encerramento (${endA})`);
  if (objectSim >= 0.55) signals.push(`Objeto semelhante (${Math.round(objectSim * 100)}%)`);

  const sameBuyerHint = sameCnpj || (sameUf && clientSim >= 0.5);
  if (sameBuyerHint && objectSim >= 0.65) {
    return {
      decision: DEDUP_DECISION.SUGGEST_MERGE,
      confidence: Number(Math.min(0.89, (objectSim * 0.7 + (sameEndDate ? 0.2 : 0) + (sameCnpj ? 0.1 : 0))).toFixed(3)),
      reason: 'similar_object_and_buyer_requires_review',
      signals
    };
  }

  if (sameBuyerHint && sameEndDate && objectSim >= 0.48) {
    return {
      decision: DEDUP_DECISION.SUGGEST_MERGE,
      confidence: Number(Math.min(0.82, objectSim * 0.65 + 0.2).toFixed(3)),
      reason: 'similar_object_same_deadline_requires_review',
      signals
    };
  }

  return {
    decision: DEDUP_DECISION.DISTINCT,
    confidence: objectSim,
    reason: 'distinct_opportunities',
    signals: []
  };
}

/**
 * Varre um conjunto de oportunidades e separa:
 * - autoMergedPairs: pares que podem ser consolidados automaticamente (chave forte)
 * - mergeSuggestions: pares candidatos para confirmação humana (nunca fundidos automaticamente!)
 */
export function scanConservativeDuplicates(opportunities = []) {
  const list = Array.isArray(opportunities) ? opportunities : [];
  const autoMergedPairs = [];
  const mergeSuggestions = [];

  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      const a = list[i];
      const b = list[j];
      if (!a || !b || (a.id && b.id && a.id === b.id)) continue;

      const evalRes = evaluateConservativeDedup(a, b);
      if (evalRes.decision === DEDUP_DECISION.AUTO_MERGE) {
        autoMergedPairs.push({
          opportunityIdA: a.id,
          opportunityIdB: b.id,
          ...evalRes
        });
      } else if (evalRes.decision === DEDUP_DECISION.SUGGEST_MERGE) {
        mergeSuggestions.push({
          opportunityIdA: a.id,
          opportunityIdB: b.id,
          similarityScore: evalRes.confidence,
          reason: evalRes.reason,
          signals: evalRes.signals,
          status: 'pending'
        });
      }
    }
  }

  return { autoMergedPairs, mergeSuggestions };
}
