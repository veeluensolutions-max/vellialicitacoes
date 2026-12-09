/**
 * VELLIA LICITAÇÕES V2 — FUNIL COMERCIAL, PROPOSTAS E INDICADORES REAIS (FASE 6)
 * Referência: Especificação V2 Seções 7 e 11.
 *
 * Princípios inegociáveis:
 * - 10 etapas oficiais do funil com histórico obrigatório (data, ator e motivo).
 * - ZERO dados fictícios ou resultados inventados em produção (inicia vazio).
 * - Todos os 8 indicadores exibem numerador, denominador e fórmula explícitos;
 *   denominador 0 retorna ratio = null (nunca fabrica percentual inexistente).
 * - Receita contratada deduplicada por canonicalKey (sem dupla contagem).
 * - Margem estimada estritamente separada de margem realizada.
 * - Valor incremental por fonte com método de atribuição explícito.
 */

import { EventBus } from '../eventBus.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';
import { supabaseClient } from '../cloud/supabaseClient.js';
import { buildCanonicalKey } from './provenanceService.js';
import { SOURCE_STATUS, VALUE_STATUS } from './v2CatalogModels.js';

const PIPELINE_STORAGE_KEY = 'vellia_v2_commercial_pipeline_v1';
export const V2_PIPELINE_UPDATED_EVENT = 'vellia-v2-pipeline-updated';

export const PIPELINE_STAGES = Object.freeze([
  'captada',
  'em_analise',
  'qualificada',
  'decisao_concorrer',
  'proposta_em_preparacao',
  'enviada',
  'aguardando_resultado',
  'ganha',
  'perdida',
  'desistida'
]);

export const PIPELINE_STAGE_META = Object.freeze({
  captada: { label: 'Captada', order: 1, tagClass: '', group: 'triagem' },
  em_analise: { label: 'Em análise', order: 2, tagClass: 'v-tag-info', group: 'triagem' },
  qualificada: { label: 'Qualificada', order: 3, tagClass: 'v-tag-info', group: 'qualificacao' },
  decisao_concorrer: { label: 'Decisão concorrer', order: 4, tagClass: 'v-tag-warning', group: 'qualificacao' },
  proposta_em_preparacao: { label: 'Proposta em preparação', order: 5, tagClass: 'v-tag-warning', group: 'proposta' },
  enviada: { label: 'Enviada', order: 6, tagClass: 'v-tag-info', group: 'proposta' },
  aguardando_resultado: { label: 'Aguardando resultado', order: 7, tagClass: 'v-tag-warning', group: 'proposta' },
  ganha: { label: 'Ganha', order: 8, tagClass: 'v-tag-success', group: 'fechamento' },
  perdida: { label: 'Perdida', order: 9, tagClass: 'v-tag-danger', group: 'fechamento' },
  desistida: { label: 'Desistida', order: 10, tagClass: '', group: 'fechamento' }
});

const QUALIFIED_OR_BEYOND = new Set([
  'qualificada',
  'decisao_concorrer',
  'proposta_em_preparacao',
  'enviada',
  'aguardando_resultado',
  'ganha',
  'perdida',
  'desistida'
]);

const PROPOSAL_SENT_OR_BEYOND = new Set([
  'enviada',
  'aguardando_resultado',
  'ganha',
  'perdida'
]);

const KNOWN_RESULT_STAGES = new Set(['ganha', 'perdida']);

export function parseNullableNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null;
  }
  const str = String(raw).replace(/[^\d,.-]/g, '').trim();
  if (!str) return null;
  const normalized = str.includes(',') ? str.replace(/\./g, '').replace(',', '.') : str;
  const num = Number(normalized);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function normalizeCompanyId(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'excelencia-ambiental' || s.includes('excel')) return 'excelencia-ambiental';
  if (s === 'veeluen-solutions' || s.includes('veeluen')) return 'veeluen-solutions';
  return 'veeluen-solutions';
}

export function computeItemEstimatedMargin(item) {
  const proposed = parseNullableNumber(item?.proposedValue);
  const cost = parseNullableNumber(item?.estimatedCost);
  if (!proposed || proposed <= 0 || cost === null) return null;
  return (proposed - cost) / proposed;
}

export function computeItemRealizedMargin(item) {
  if (item?.stage !== 'ganha') return null;
  const won = parseNullableNumber(item?.wonValue);
  const realizedCost = parseNullableNumber(item?.realizedCost);
  if (!won || won <= 0 || realizedCost === null) return null;
  return (won - realizedCost) / won;
}

function roundPct(ratio) {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return null;
  return Math.round(ratio * 10000) / 100; // percentual com 2 casas (ex: 75.5)
}

function parseDateTimestamp(raw) {
  if (!raw) return null;
  const str = String(raw).trim();
  if (!str) return null;
  const br = str.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) {
    const t = Date.parse(`${br[3]}-${br[2]}-${br[1]}T12:00:00Z`);
    return Number.isFinite(t) ? t : null;
  }
  const t = Date.parse(str);
  return Number.isFinite(t) ? t : null;
}

function matchesDateRange(rawDate, { periodDays = null, dateFrom = null, dateTo = null } = {}) {
  const hasRange = Boolean((Number(periodDays) > 0) || dateFrom || dateTo);
  if (!hasRange) return true;
  const ts = parseDateTimestamp(rawDate);
  if (ts === null) return false;
  if (Number(periodDays) > 0) {
    const cutoff = Date.now() - Number(periodDays) * 86400000;
    if (ts < cutoff) return false;
  }
  if (dateFrom) {
    const fromTs = Date.parse(`${String(dateFrom).slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(fromTs) && ts < fromTs) return false;
  }
  if (dateTo) {
    const toTs = Date.parse(`${String(dateTo).slice(0, 10)}T23:59:59.999Z`);
    if (Number.isFinite(toTs) && ts > toTs) return false;
  }
  return true;
}

export function matchesSourceFilter(rawSource, filterSource) {
  if (!filterSource || filterSource === 'ALL') return true;
  const a = String(rawSource || '').trim().toLowerCase();
  const b = String(filterSource).trim().toLowerCase();
  if (!a) return false;
  if (a === b) return true;
  if (b === 'source-pncp' && a.includes('pncp')) return true;
  if (b === 'source-comprasgov' && (a.includes('compras.gov') || a.includes('comprasgov'))) return true;
  if (
    b === 'source-portal-estadual-pb' &&
    (a.includes('compras pb') || a.includes('dados abertos pb') || a.includes('dados.pb.gov') || a.includes('codata'))
  ) {
    return true;
  }
  if (
    b === 'source-tce-pe' &&
    (a.includes('tce-pe') || a.includes('tcepe') || a.includes('remessatcepe') || a.includes('tome conta'))
  ) {
    return true;
  }
  if (
    b === 'source-tce-ce' &&
    (a.includes('tce-ce') || a.includes('tcece') || a.includes('tce.ce.gov'))
  ) {
    return true;
  }
  if (
    b === 'source-tce-pi' &&
    (a.includes('tce-pi') || a.includes('tcepi') || a.includes('muralic') || a.includes('muralcon') || a.includes('tce.pi.gov'))
  ) {
    return true;
  }
  if (
    b === 'source-tcm-ba' &&
    (a.includes('tcm-ba') || a.includes('tcmba') || a.includes('portal tcm') || a.includes('tcm.ba.gov'))
  ) {
    return true;
  }
  if (
    b === 'source-querido-diario' &&
    (a.includes('querido diario') || a.includes('querido diário') || a.includes('querido-diario') || a.includes('queridodiario'))
  ) {
    return true;
  }
  return a.includes(b.replace(/^source-/, ''));
}

/**
 * Calcula TODOS os 8 indicadores comerciais da Especificação V2 Seção 11
 * com numerador, denominador, fórmula, filtros reais, desempenho de fontes e comparativo por empresa.
 * Função pura para testes unitários e auditoria determinística.
 */
export function computeCommercialIndicators({
  sources = [],
  sourceRuns = [],
  opportunities = [],
  pipelineItems = [],
  provenanceRecords = [],
  companyScope = 'ALL',
  filters = {},
  includeCompanyBreakdown = true
} = {}) {
  const scopeFilter = companyScope && companyScope !== 'ALL' ? companyScope : null;
  const activeFilters = {
    periodDays: Number(filters?.periodDays) > 0 ? Number(filters.periodDays) : null,
    dateFrom: filters?.dateFrom || null,
    dateTo: filters?.dateTo || null,
    sourceId: filters?.sourceId && filters.sourceId !== 'ALL' ? filters.sourceId : null,
    uf: filters?.uf && filters.uf !== 'ALL' ? String(filters.uf).toUpperCase() : null,
    ownerName: filters?.ownerName && filters.ownerName !== 'ALL' ? String(filters.ownerName).trim() : null,
    entityKind: filters?.entityKind && filters.entityKind !== 'ALL' ? filters.entityKind : null
  };

  const scopedPipeline = pipelineItems.filter((p) => {
    if (!p) return false;
    if (scopeFilter && p.companyId !== scopeFilter) return false;
    if (activeFilters.entityKind && p.entityKind !== activeFilters.entityKind) return false;
    if (activeFilters.uf && String(p.uf || '').toUpperCase() !== activeFilters.uf) return false;
    if (activeFilters.ownerName && String(p.ownerName || '').trim().toLowerCase() !== activeFilters.ownerName.toLowerCase()) {
      return false;
    }
    if (!matchesSourceFilter(p.sourceId, activeFilters.sourceId)) return false;
    if (!matchesDateRange(p.stageUpdatedAt || p.createdAt, activeFilters)) return false;
    return true;
  });

  const scopedOpps = opportunities.filter((o) => {
    if (!o) return false;
    if (activeFilters.entityKind) {
      const oppKind = String(o.kind || (/dispensa/i.test(String(o.modality || '')) ? 'DISPENSA' : 'EDITAL')).toUpperCase();
      if (oppKind !== activeFilters.entityKind) return false;
    }
    if (scopeFilter && normalizeCompanyId(o.companyId || o.recommendedCompany) !== scopeFilter) return false;
    if (activeFilters.uf && String(o.state || o.uf || '').toUpperCase() !== activeFilters.uf) return false;
    if (!matchesSourceFilter(o.sourceId || o.portal, activeFilters.sourceId)) return false;
    if (!matchesDateRange(o.capturedAt || o.publishDate || o.lastUpdated, activeFilters)) return false;
    return true;
  });

  // 1. COBERTURA = fontes ativas com execução bem-sucedida / fontes habilitadas
  const enabledSources = sources.filter(
    (s) => s && (s.isActive === true || s.status === SOURCE_STATUS.ATIVA)
  );
  const successfulSourceIds = new Set(
    sourceRuns
      .filter((r) => r && r.status === 'success' && r.sourceId)
      .map((r) => r.sourceId)
  );
  // Também considera fontes ativas que registraram lastSuccessAt mesmo sem run recente em memória
  const coveredSources = enabledSources.filter(
    (s) => successfulSourceIds.has(s.id) || Boolean(s.lastSuccessAt)
  );
  const coverageRatio = enabledSources.length > 0 ? coveredSources.length / enabledSources.length : null;

  // 2. OPORTUNIDADES ÚNICAS = contagem de chaves canônicas distintas após deduplicação
  const oppKeyMap = new Map();
  for (const opp of scopedOpps) {
    const key = opp.canonicalKey || buildCanonicalKey(opp);
    if (!oppKeyMap.has(key)) oppKeyMap.set(key, opp);
  }
  const uniqueOpportunitiesCount = oppKeyMap.size;
  const rawOpportunitiesCount = scopedOpps.length;

  // 3. QUALIFICAÇÃO = oportunidades qualificadas / oportunidades analisadas
  // Base analisada: itens no funil em etapa >= em_analise (ou todos do funil se captados e avaliados)
  // + oportunidades do radar com decisão humana ou score V2 calculado que não estejam duplicadas no funil.
  const pipelineKeys = new Set(scopedPipeline.map((p) => p.canonicalKey || `${p.entityKind}:${p.entityId}`));
  const analyzedFromPipeline = scopedPipeline.filter((p) => p.stage !== 'captada');
  const qualifiedFromPipeline = scopedPipeline.filter((p) => QUALIFIED_OR_BEYOND.has(p.stage));

  const extraAnalyzedOpps = [];
  const extraQualifiedOpps = [];
  for (const [key, opp] of oppKeyMap.entries()) {
    if (pipelineKeys.has(key) || pipelineKeys.has(`EDITAL:${opp.id}`)) continue;
    const hasDecision = Boolean(opp.decision) || (opp.status && opp.status !== 'Nova');
    const hasScore = typeof opp.v2Score === 'number' || typeof opp.adherence === 'number';
    if (hasDecision || hasScore) {
      extraAnalyzedOpps.push(opp);
      const isQual =
        opp.decision === 'GO' ||
        opp.status === 'Participando' ||
        opp.status === 'Interessante' ||
        (typeof opp.v2Score === 'number' && opp.v2Score >= 60);
      if (isQual) extraQualifiedOpps.push(opp);
    }
  }

  const analyzedCount = analyzedFromPipeline.length + extraAnalyzedOpps.length;
  const qualifiedCount = qualifiedFromPipeline.length + extraQualifiedOpps.length;
  const qualificationRatio = analyzedCount > 0 ? qualifiedCount / analyzedCount : null;

  // 4. CONVERSÃO EM PROPOSTA = propostas enviadas / oportunidades qualificadas (no funil comercial)
  const funnelQualifiedCount = qualifiedFromPipeline.length;
  const proposalsSentCount = scopedPipeline.filter((p) => PROPOSAL_SENT_OR_BEYOND.has(p.stage)).length;
  const proposalConversionRatio =
    funnelQualifiedCount > 0 ? proposalsSentCount / funnelQualifiedCount : null;

  // 5. TAXA DE VITÓRIA = vitórias / propostas com resultado conhecido (ganha + perdida)
  const wonItems = scopedPipeline.filter((p) => p.stage === 'ganha');
  const knownResultItems = scopedPipeline.filter((p) => KNOWN_RESULT_STAGES.has(p.stage));
  const winRateRatio = knownResultItems.length > 0 ? wonItems.length / knownResultItems.length : null;

  // 6. RECEITA CONTRATADA = soma de valores efetivamente contratados (ganha), SEM DUPLICAÇÃO por canonicalKey
  const contractedByKey = new Map();
  let wonWithoutValueCount = 0;
  let duplicateContractedSkipped = 0;

  for (const item of wonItems) {
    const val = parseNullableNumber(item.wonValue);
    if (!val || val <= 0) {
      wonWithoutValueCount += 1;
      continue;
    }
    const dedupKey = item.canonicalKey || `${item.entityKind}:${item.entityId}`;
    if (contractedByKey.has(dedupKey)) {
      duplicateContractedSkipped += 1;
      continue;
    }
    contractedByKey.set(dedupKey, val);
  }
  const contractedRevenueTotal = Array.from(contractedByKey.values()).reduce((acc, v) => acc + v, 0);

  // 7A. MARGEM ESTIMADA = (Receita proposta - Custo estimado) / Receita proposta
  const estMarginItems = scopedPipeline.filter((p) => {
    const prop = parseNullableNumber(p.proposedValue);
    const cost = parseNullableNumber(p.estimatedCost);
    return prop !== null && prop > 0 && cost !== null;
  });
  const totalProposedForMargin = estMarginItems.reduce((acc, p) => acc + parseNullableNumber(p.proposedValue), 0);
  const totalEstimatedCostForMargin = estMarginItems.reduce((acc, p) => acc + parseNullableNumber(p.estimatedCost), 0);
  const estimatedMarginRatio =
    totalProposedForMargin > 0
      ? (totalProposedForMargin - totalEstimatedCostForMargin) / totalProposedForMargin
      : null;

  // 7B. MARGEM REALIZADA = (Receita contratada - Custo realizado) / Receita contratada (somente GANHA)
  const realMarginItems = wonItems.filter((p) => {
    const won = parseNullableNumber(p.wonValue);
    const rCost = parseNullableNumber(p.realizedCost);
    return won !== null && won > 0 && rCost !== null;
  });
  const totalWonForMargin = realMarginItems.reduce((acc, p) => acc + parseNullableNumber(p.wonValue), 0);
  const totalRealizedCostForMargin = realMarginItems.reduce((acc, p) => acc + parseNullableNumber(p.realizedCost), 0);
  const realizedMarginRatio =
    totalWonForMargin > 0
      ? (totalWonForMargin - totalRealizedCostForMargin) / totalWonForMargin
      : null;

  // 8. VALOR INCREMENTAL DA FONTE (método explícito: exclusividade por proveniência + first-touch em vitórias)
  const sourcesByOppKey = new Map(); // canonicalKey -> [{ sourceId, fetchedAt }]
  for (const prov of provenanceRecords) {
    if (!prov?.sourceId) continue;
    const key = prov.canonicalKey || prov.opportunityId;
    if (!key) continue;
    if (!sourcesByOppKey.has(key)) sourcesByOppKey.set(key, []);
    sourcesByOppKey.get(key).push({
      sourceId: prov.sourceId,
      fetchedAt: prov.fetchedAt || prov.fetched_at || ''
    });
  }

  // Fallback: se não houver registros explícitos em provenanceRecords para uma oportunidade, usa sourceId/portal dela
  for (const [key, opp] of oppKeyMap.entries()) {
    if (!sourcesByOppKey.has(key)) {
      const sid = opp.sourceId || opp.portal || 'desconhecida';
      sourcesByOppKey.set(key, [{ sourceId: sid, fetchedAt: opp.capturedAt || '' }]);
    }
  }
  for (const item of scopedPipeline) {
    const key = item.canonicalKey || `${item.entityKind}:${item.entityId}`;
    if (!sourcesByOppKey.has(key) && item.sourceId) {
      sourcesByOppKey.set(key, [{ sourceId: item.sourceId, fetchedAt: item.createdAt || '' }]);
    }
  }

  const incrementalMap = new Map();
  const runsStatsBySource = new Map();
  for (const run of sourceRuns) {
    if (!run?.sourceId) continue;
    if (!runsStatsBySource.has(run.sourceId)) {
      runsStatsBySource.set(run.sourceId, { success: 0, failed: 0, lastSuccessAt: null });
    }
    const rs = runsStatsBySource.get(run.sourceId);
    if (run.status === 'success') {
      rs.success += 1;
      if (run.startedAt && (!rs.lastSuccessAt || String(run.startedAt) > String(rs.lastSuccessAt))) {
        rs.lastSuccessAt = run.startedAt;
      }
    } else if (run.status === 'failed') {
      rs.failed += 1;
    }
  }

  const ensureSourceBucket = (sourceId) => {
    if (!incrementalMap.has(sourceId)) {
      const srcMeta = sources.find((s) => s.id === sourceId || s.shortName === sourceId || s.name === sourceId);
      const runStat = runsStatsBySource.get(srcMeta?.id || sourceId) || { success: 0, failed: 0, lastSuccessAt: null };
      incrementalMap.set(sourceId, {
        sourceId,
        sourceName: srcMeta?.shortName || srcMeta?.name || sourceId,
        sourceStatus: srcMeta?.status || null,
        lastSuccessAt: srcMeta?.lastSuccessAt || runStat.lastSuccessAt || null,
        runSuccessCount: runStat.success,
        runFailureCount: runStat.failed,
        totalOpportunitiesCount: 0,
        exclusiveRelevantCount: 0,
        sharedRelevantCount: 0,
        proposalsSentCount: 0,
        decidedCount: 0,
        attributedWinsCount: 0,
        exclusiveWinsCount: 0,
        winRatePercent: null,
        attributedWonRevenue: 0
      });
    }
    return incrementalMap.get(sourceId);
  };

  // Volume único por fonte (desempenho de captação)
  for (const [key] of oppKeyMap.entries()) {
    const entries = sourcesByOppKey.get(key) || [];
    const distinctSources = Array.from(new Set(entries.map((e) => e.sourceId)));
    for (const sid of distinctSources) {
      ensureSourceBucket(sid).totalOpportunitiesCount += 1;
    }
  }

  // Oportunidades relevantes (qualificadas no funil ou radar com alta aderência)
  const relevantKeys = new Set([
    ...qualifiedFromPipeline.map((p) => p.canonicalKey || `${p.entityKind}:${p.entityId}`),
    ...extraQualifiedOpps.map((o) => o.canonicalKey || buildCanonicalKey(o))
  ]);

  for (const key of relevantKeys) {
    const entries = sourcesByOppKey.get(key) || [];
    const distinctSources = Array.from(new Set(entries.map((e) => e.sourceId)));
    if (distinctSources.length === 1) {
      ensureSourceBucket(distinctSources[0]).exclusiveRelevantCount += 1;
    } else {
      for (const sid of distinctSources) {
        ensureSourceBucket(sid).sharedRelevantCount += 1;
      }
    }
  }

  // Propostas enviadas e decisões (ganha + perdida) atribuídas por First-Touch para taxa de vitória por fonte
  const resolveFirstTouchSource = (item) => {
    const key = item.canonicalKey || `${item.entityKind}:${item.entityId}`;
    const entries = (sourcesByOppKey.get(key) || []).slice().sort((a, b) =>
      String(a.fetchedAt || '').localeCompare(String(b.fetchedAt || ''))
    );
    const distinctSources = Array.from(new Set(entries.map((e) => e.sourceId)));
    return {
      key,
      distinctSources,
      firstSource: distinctSources[0] || item.sourceId || 'desconhecida'
    };
  };

  const seenProposalKeys = new Set();
  const seenDecidedKeys = new Set();
  for (const item of scopedPipeline) {
    const { key, firstSource } = resolveFirstTouchSource(item);
    if (PROPOSAL_SENT_OR_BEYOND.has(item.stage) && !seenProposalKeys.has(key)) {
      seenProposalKeys.add(key);
      ensureSourceBucket(firstSource).proposalsSentCount += 1;
    }
    if (KNOWN_RESULT_STAGES.has(item.stage) && !seenDecidedKeys.has(key)) {
      seenDecidedKeys.add(key);
      ensureSourceBucket(firstSource).decidedCount += 1;
    }
  }

  // Vitórias atribuídas por First-Touch (primeira fonte que descobriu a chave canônica)
  const seenWonAttributionKeys = new Set();
  for (const win of wonItems) {
    const { key, distinctSources, firstSource } = resolveFirstTouchSource(win);
    if (seenWonAttributionKeys.has(key)) continue;
    seenWonAttributionKeys.add(key);

    const bucket = ensureSourceBucket(firstSource);
    bucket.attributedWinsCount += 1;
    if (distinctSources.length <= 1) {
      bucket.exclusiveWinsCount += 1;
    }
    const val = parseNullableNumber(win.wonValue);
    if (val && val > 0) bucket.attributedWonRevenue += val;
  }

  // Calcula taxa de vitória por fonte com denominador explícito (nunca divide por zero)
  for (const bucket of incrementalMap.values()) {
    bucket.winRatePercent =
      bucket.decidedCount > 0 ? roundPct(bucket.attributedWinsCount / bucket.decidedCount) : null;
  }

  // Comparativo real por empresa quando escopo é ALL
  let byCompany = null;
  if (!scopeFilter && includeCompanyBreakdown) {
    byCompany = {};
    for (const cid of ['excelencia-ambiental', 'veeluen-solutions']) {
      const sub = computeCommercialIndicators({
        sources,
        sourceRuns,
        opportunities,
        pipelineItems,
        provenanceRecords,
        companyScope: cid,
        filters,
        includeCompanyBreakdown: false
      });
      byCompany[cid] = {
        totalPipelineItems: sub.totalPipelineItems,
        uniqueOpportunitiesCount: sub.uniqueOpportunities.count,
        proposalsSent: sub.proposalConversion.numerator,
        qualifiedInFunnel: sub.proposalConversion.denominator,
        proposalConversionPercent: sub.proposalConversion.percent,
        wins: sub.winRate.numerator,
        decided: sub.winRate.denominator,
        winRatePercent: sub.winRate.percent,
        contractedRevenueTotal: sub.contractedRevenue.total,
        countedContracts: sub.contractedRevenue.countedContracts,
        estimatedMarginPercent: sub.estimatedMargin.percent,
        realizedMarginPercent: sub.realizedMargin.percent
      };
    }
  }

  // Contagem por etapa do funil
  const stageCounts = {};
  for (const st of PIPELINE_STAGES) {
    stageCounts[st] = scopedPipeline.filter((p) => p.stage === st).length;
  }

  return {
    companyScope: scopeFilter || 'ALL',
    appliedFilters: activeFilters,
    generatedAt: new Date().toISOString(),
    stageCounts,
    totalPipelineItems: scopedPipeline.length,
    byCompany,
    coverage: {
      numerator: coveredSources.length,
      denominator: enabledSources.length,
      ratio: coverageRatio,
      percent: roundPct(coverageRatio),
      formula: 'Fontes ativas com execução bem-sucedida / Fontes habilitadas'
    },
    uniqueOpportunities: {
      count: uniqueOpportunitiesCount,
      rawCount: rawOpportunitiesCount,
      duplicatesRemoved: Math.max(0, rawOpportunitiesCount - uniqueOpportunitiesCount),
      formula: 'Chaves canônicas distintas após deduplicação'
    },
    qualification: {
      numerator: qualifiedCount,
      denominator: analyzedCount,
      ratio: qualificationRatio,
      percent: roundPct(qualificationRatio),
      formula: 'Oportunidades qualificadas / Oportunidades analisadas'
    },
    proposalConversion: {
      numerator: proposalsSentCount,
      denominator: funnelQualifiedCount,
      ratio: proposalConversionRatio,
      percent: roundPct(proposalConversionRatio),
      formula: 'Propostas enviadas / Oportunidades qualificadas no funil'
    },
    winRate: {
      numerator: wonItems.length,
      denominator: knownResultItems.length,
      ratio: winRateRatio,
      percent: roundPct(winRateRatio),
      awaitingResultCount: scopedPipeline.filter((p) => p.stage === 'aguardando_resultado').length,
      withdrawnCount: scopedPipeline.filter((p) => p.stage === 'desistida').length,
      formula: 'Vitórias (ganha) / Propostas com resultado conhecido (ganha + perdida)'
    },
    contractedRevenue: {
      total: contractedRevenueTotal,
      countedContracts: contractedByKey.size,
      wonWithoutValueCount,
      duplicateContractedSkipped,
      formula: 'Soma de valores contratados (ganha) deduplicados por chave canônica'
    },
    estimatedMargin: {
      ratio: estimatedMarginRatio,
      percent: roundPct(estimatedMarginRatio),
      totalProposed: totalProposedForMargin,
      totalEstimatedCost: totalEstimatedCostForMargin,
      sampleSize: estMarginItems.length,
      formula: '(Receita proposta − Custo estimado) / Receita proposta'
    },
    realizedMargin: {
      ratio: realizedMarginRatio,
      percent: roundPct(realizedMarginRatio),
      totalWon: totalWonForMargin,
      totalRealizedCost: totalRealizedCostForMargin,
      sampleSize: realMarginItems.length,
      formula: '(Receita contratada − Custo realizado) / Receita contratada'
    },
    incrementalSourceValue: {
      attributionMethod: 'Exclusividade por proveniência (oportunidades únicas na fonte) + First-Touch para vitórias',
      sources: Array.from(incrementalMap.values()).sort(
        (a, b) => b.attributedWonRevenue - a.attributedWonRevenue || b.exclusiveRelevantCount - a.exclusiveRelevantCount
      )
    }
  };
}

export class CommercialPipelineService {
  constructor() {
    this.items = this.loadLocal();
    this.cloudMode = 'local_fallback'; // 'local_fallback' | 'migration_pending' | 'cloud_synced'
  }

  getCloudMode() {
    return this.cloudMode;
  }

  _mapHistoryFromCloud(row) {
    if (!row || !row.id) return null;
    return {
      id: row.id,
      fromStage: row.from_stage || null,
      toStage: row.to_stage,
      actorId: row.actor_id || null,
      actorName: row.actor_name || 'Operador',
      reason: row.reason || '',
      changedAt: row.changed_at || new Date().toISOString()
    };
  }

  _mapHistoryToCloud(pipelineId, entry) {
    return {
      id: entry.id,
      pipeline_id: pipelineId,
      from_stage: entry.fromStage || null,
      to_stage: entry.toStage,
      actor_id: entry.actorId || null,
      actor_name: entry.actorName || 'Operador',
      reason: entry.reason || 'Alteração registrada no funil',
      metadata: entry.metadata || {},
      changed_at: entry.changedAt || new Date().toISOString()
    };
  }

  _mapPipelineFromCloud(row, historyRows = []) {
    if (!row || !row.id) return null;
    return {
      id: row.id,
      entityKind: row.entity_kind || 'EDITAL',
      entityId: row.entity_id,
      canonicalKey: row.canonical_key || null,
      companyId: normalizeCompanyId(row.company_id),
      title: row.title || '',
      buyerName: row.buyer_name || 'Comprador não informado',
      sourceId: row.source_id || 'manual',
      uf: row.uf || 'BR',
      ownerId: row.owner_id || null,
      ownerName: row.owner_name || 'Operador',
      stage: PIPELINE_STAGES.includes(row.stage) ? row.stage : 'captada',
      estimatedCost: row.estimated_cost !== null && row.estimated_cost !== undefined ? Number(row.estimated_cost) : null,
      proposedValue: row.proposed_value !== null && row.proposed_value !== undefined ? Number(row.proposed_value) : null,
      wonValue: row.won_value !== null && row.won_value !== undefined ? Number(row.won_value) : null,
      realizedCost: row.realized_cost !== null && row.realized_cost !== undefined ? Number(row.realized_cost) : null,
      valueStatus: row.value_status || VALUE_STATUS.NAO_INFORMADO,
      nextAction: row.next_action || '',
      lossOrWithdrawReason: row.loss_or_withdraw_reason || null,
      stageUpdatedAt: row.stage_updated_at || row.updated_at || new Date().toISOString(),
      createdAt: row.created_at || new Date().toISOString(),
      updatedAt: row.updated_at || new Date().toISOString(),
      history: historyRows
        .map((h) => this._mapHistoryFromCloud(h))
        .filter(Boolean)
        .sort((a, b) => String(a.changedAt).localeCompare(String(b.changedAt)))
    };
  }

  _mapPipelineToCloud(item) {
    return {
      id: item.id,
      entity_kind: item.entityKind || 'EDITAL',
      entity_id: item.entityId,
      canonical_key: item.canonicalKey || null,
      company_id: normalizeCompanyId(item.companyId),
      title: item.title,
      buyer_name: item.buyerName || null,
      source_id: item.sourceId || null,
      uf: item.uf || 'BR',
      owner_id: item.ownerId || null,
      owner_name: item.ownerName || null,
      stage: item.stage || 'captada',
      estimated_cost: item.estimatedCost ?? null,
      proposed_value: item.proposedValue ?? null,
      won_value: item.wonValue ?? null,
      realized_cost: item.realizedCost ?? null,
      value_status: item.valueStatus || VALUE_STATUS.NAO_INFORMADO,
      next_action: item.nextAction || null,
      loss_or_withdraw_reason: item.lossOrWithdrawReason || null,
      stage_updated_at: item.stageUpdatedAt || new Date().toISOString()
    };
  }

  async _persistPipelineAndHistory(item, historyEntry = null, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!item || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      const headers = client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' });
      const pipeRes = await fetchImpl(`${client.config.url}/rest/v1/commercial_pipeline`, {
        method: 'POST',
        headers,
        body: JSON.stringify(this._mapPipelineToCloud(item))
      });
      if (!pipeRes?.ok) return false;

      if (historyEntry) {
        const histRes = await fetchImpl(`${client.config.url}/rest/v1/commercial_pipeline_history`, {
          method: 'POST',
          headers,
          body: JSON.stringify(this._mapHistoryToCloud(item.id, historyEntry))
        });
        return Boolean(histRes?.ok);
      }
      return true;
    } catch {
      return false;
    }
  }

  async syncWithCloud({ fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!client?.isConfigured()) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode, count: this.items.length };
    }
    try {
      const headers = client.getHeaders();
      const [pipeRes, histRes] = await Promise.all([
        fetchImpl(`${client.config.url}/rest/v1/commercial_pipeline?order=stage_updated_at.desc&limit=200`, {
          method: 'GET',
          headers
        }),
        fetchImpl(`${client.config.url}/rest/v1/commercial_pipeline_history?order=changed_at.asc&limit=500`, {
          method: 'GET',
          headers
        })
      ]);

      if (pipeRes.status === 404 || histRes.status === 404) {
        this.cloudMode = 'migration_pending';
        return { synced: false, mode: this.cloudMode, count: this.items.length };
      }
      if (!pipeRes.ok || !histRes.ok) {
        this.cloudMode = 'local_fallback';
        return { synced: false, mode: this.cloudMode, count: this.items.length };
      }

      const [pipeRows, histRows] = await Promise.all([pipeRes.json(), histRes.json()]);
      const historyByPipeline = new Map();
      for (const h of Array.isArray(histRows) ? histRows : []) {
        if (!h?.pipeline_id) continue;
        if (!historyByPipeline.has(h.pipeline_id)) historyByPipeline.set(h.pipeline_id, []);
        historyByPipeline.get(h.pipeline_id).push(h);
      }

      const remoteItems = (Array.isArray(pipeRows) ? pipeRows : [])
        .map((row) => this._mapPipelineFromCloud(row, historyByPipeline.get(row.id) || []))
        .filter(Boolean);

      this.cloudMode = 'cloud_synced';
      if (remoteItems.length > 0) {
        const byId = new Map(this.items.map((it) => [it.id, it]));
        for (const r of remoteItems) byId.set(r.id, r);
        this.items = Array.from(byId.values());
        this.saveLocal();
      }
      return { synced: true, mode: this.cloudMode, count: this.items.length, remoteCount: remoteItems.length };
    } catch (err) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode, error: err.message, count: this.items.length };
    }
  }

  loadLocal() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(PIPELINE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {}
    return []; // ZERO registros fictícios em produção
  }

  saveLocal() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PIPELINE_STORAGE_KEY, JSON.stringify(this.items));
      }
    } catch {}
    EventBus.emit(V2_PIPELINE_UPDATED_EVENT, this.listAll());
  }

  listAll(companyScope = 'ALL') {
    if (!companyScope || companyScope === 'ALL') return [...this.items];
    return this.items.filter((i) => i.companyId === companyScope);
  }

  getById(id) {
    return this.items.find((i) => i.id === id) || null;
  }

  /**
   * Alias semântico usado por outros módulos (Compras Privadas, Editais Abertos, Radar Futuro)
   * para promover uma oportunidade real ao funil comercial sem duplicar.
   */
  upsertFromEntity(payload, actor = null) {
    return this.upsertItem(payload, actor);
  }

  /**
   * Inclui uma oportunidade real (pública, privada ou futura) no funil comercial sem duplicar (entityKind + entityId + companyId).
   */
  upsertItem(payload, actor = null) {
    const entityKind = ['EDITAL', 'DISPENSA', 'CONVITE', 'COTACAO', 'FUTURA'].includes(payload?.entityKind)
      ? payload.entityKind
      : 'EDITAL';
    const entityId = String(payload?.entityId || '').trim();
    const title = String(payload?.title || '').trim();
    if (!entityId || !title) {
      throw new Error('Identificador da oportunidade (entityId) e título são obrigatórios no funil.');
    }

    const companyId = normalizeCompanyId(payload?.companyId || payload?.recommendedCompany);
    const initialStage = PIPELINE_STAGES.includes(payload?.stage) ? payload.stage : 'captada';
    const actorName = typeof actor === 'string' ? actor : actor?.name || 'Operador';
    const actorId = typeof actor === 'object' ? actor?.id || null : null;
    const nowIso = new Date().toISOString();

    const existingIdx = this.items.findIndex(
      (i) => i.entityKind === entityKind && i.entityId === entityId && i.companyId === companyId
    );
    if (existingIdx !== -1) {
      return this.items[existingIdx];
    }

    const canonicalKey =
      payload?.canonicalKey ||
      buildCanonicalKey({
        id: entityId,
        idPncp: payload?.idPncp,
        clientCnpj: payload?.clientCnpj,
        client: payload?.buyerName,
        state: payload?.uf,
        number: payload?.number,
        publishDate: payload?.publishDate
      });

    const estimatedCost = parseNullableNumber(payload?.estimatedCost);
    const proposedValue = parseNullableNumber(payload?.proposedValue);
    const wonValue = parseNullableNumber(payload?.wonValue);
    const realizedCost = parseNullableNumber(payload?.realizedCost);

    const valueStatus = wonValue
      ? VALUE_STATUS.CONTRATADO
      : proposedValue
        ? VALUE_STATUS.PROPOSTO
        : payload?.valueStatus || VALUE_STATUS.NAO_INFORMADO;

    const companyCode = companyId === 'excelencia-ambiental' ? 'EX' : 'VL';
    const safeEntityToken = entityId.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 64) || Date.now().toString(36);
    const deterministicId = `PIPE-${entityKind}-${companyCode}-${safeEntityToken}`;

    const created = {
      id: deterministicId,
      entityKind,
      entityId,
      canonicalKey,
      companyId,
      title,
      buyerName: String(payload?.buyerName || '').trim() || 'Comprador não informado',
      sourceId: String(payload?.sourceId || payload?.portal || 'manual').trim(),
      uf: String(payload?.uf || 'BR').toUpperCase().slice(0, 2),
      ownerId: payload?.ownerId || actorId,
      ownerName: String(payload?.ownerName || actorName).trim(),
      stage: initialStage,
      estimatedCost,
      proposedValue,
      wonValue,
      realizedCost,
      valueStatus,
      nextAction: String(payload?.nextAction || 'Realizar análise técnica e levantar custos estimados.').trim(),
      lossOrWithdrawReason: null,
      stageUpdatedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          id: `HIST-${Date.now().toString(36)}-0`,
          fromStage: null,
          toStage: initialStage,
          actorId,
          actorName,
          reason: String(payload?.reason || 'Entrada no funil comercial').trim(),
          changedAt: nowIso
        }
      ]
    };

    this.items = [created, ...this.items];
    this.saveLocal();
    this._persistPipelineAndHistory(created, created.history[0]).catch(() => {});

    if (actor) {
      recordAuditEvent({
        userName: actorName,
        module: 'Funil Comercial V2',
        action: 'FUNIL_ITEM_INCLUIDO',
        object: `${created.title} (${created.companyId})`,
        diffAfter: { stage: created.stage, canonicalKey: created.canonicalKey }
      });
    }

    return created;
  }

  /**
   * Avança ou altera etapa no funil registrando obrigatoriamente data, ator e motivo (V2 Seção 11).
   */
  transitionStage(pipelineId, nextStage, details = {}, actor = null) {
    if (!PIPELINE_STAGES.includes(nextStage)) {
      throw new Error(`Etapa de funil inválida: ${nextStage}`);
    }
    const idx = this.items.findIndex((i) => i.id === pipelineId);
    if (idx === -1) throw new Error('Item do funil comercial não encontrado.');

    const reason = String(details?.reason || '').trim();
    if (!reason || reason.length < 3) {
      throw new Error('Motivo da mudança de etapa é obrigatório (mínimo 3 caracteres).');
    }

    const before = this.items[idx];
    const actorName = typeof actor === 'string' ? actor : actor?.name || 'Operador';
    const actorId = typeof actor === 'object' ? actor?.id || null : null;
    const nowIso = new Date().toISOString();

    const estimatedCost =
      details.estimatedCost !== undefined ? parseNullableNumber(details.estimatedCost) : before.estimatedCost;
    const proposedValue =
      details.proposedValue !== undefined ? parseNullableNumber(details.proposedValue) : before.proposedValue;
    const wonValue =
      details.wonValue !== undefined ? parseNullableNumber(details.wonValue) : before.wonValue;
    const realizedCost =
      details.realizedCost !== undefined ? parseNullableNumber(details.realizedCost) : before.realizedCost;

    let nextValueStatus = before.valueStatus;
    if (nextStage === 'ganha' && wonValue) nextValueStatus = VALUE_STATUS.CONTRATADO;
    else if (proposedValue) nextValueStatus = VALUE_STATUS.PROPOSTO;

    const historyEntry = {
      id: `HIST-${Date.now().toString(36)}-${(before.history?.length || 0) + 1}`,
      fromStage: before.stage,
      toStage: nextStage,
      actorId,
      actorName,
      reason,
      changedAt: nowIso
    };

    const updated = {
      ...before,
      stage: nextStage,
      ownerName: details.ownerName !== undefined ? String(details.ownerName).trim() || before.ownerName : before.ownerName,
      estimatedCost,
      proposedValue,
      wonValue,
      realizedCost,
      valueStatus: nextValueStatus,
      nextAction: details.nextAction !== undefined ? String(details.nextAction).trim() : before.nextAction,
      lossOrWithdrawReason:
        nextStage === 'perdida' || nextStage === 'desistida' ? reason : before.lossOrWithdrawReason,
      stageUpdatedAt: nowIso,
      updatedAt: nowIso,
      history: [...(before.history || []), historyEntry]
    };

    this.items[idx] = updated;
    this.saveLocal();
    this._persistPipelineAndHistory(updated, historyEntry).catch(() => {});

    if (actor) {
      recordAuditEvent({
        userName: actorName,
        module: 'Funil Comercial V2',
        action: 'FUNIL_ETAPA_ALTERADA',
        object: `${updated.title} (${updated.companyId})`,
        diffBefore: { stage: before.stage, proposedValue: before.proposedValue, wonValue: before.wonValue },
        diffAfter: { stage: updated.stage, proposedValue: updated.proposedValue, wonValue: updated.wonValue, reason }
      });
    }

    return updated;
  }
}

export const commercialPipelineService = new CommercialPipelineService();
export default commercialPipelineService;
