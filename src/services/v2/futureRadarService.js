/**
 * VELLIA LICITAÇÕES V2 — SERVIÇO DO RADAR DE CONTRATAÇÕES FUTURAS (FASE 4)
 * Gerencia PCA, Contratos Vigentes (com aditivos) e Atas de Registro de Preços
 * estritamente separados de editais abertos (opportunities).
 *
 * Regras da Especificação V2 Seção 10:
 * - ZERO exemplos fictícios inseridos em produção (inicia vazio até sincronizar dados reais ou cadastro manual).
 * - Nunca apresentar PCA como edital aberto nem vencimento de contrato/ata como certeza de nova contratação.
 * - Soma de valor conhecido EXCLUI explicitamente registros com valor desconhecido/nulo.
 * - Alertas configuráveis (180/120/90/60/30 dias) deduplicados por (entityType, entityId, alertWindowDays).
 * - Vínculo revisável entre item futuro e edital aberto (sugerido -> confirmado ou rejeitado por humano).
 */

import { EventBus } from '../eventBus.js';
import { recordAuditEvent } from '../auditTrailCloudService.js';
import { qualifyOpportunitySync } from './qualificationEngineV2.js';
import { computeJaccardSimilarity } from './conservativeDedupService.js';
import {
  FUTURE_ENTITY_TYPE,
  FUTURE_LIFECYCLE,
  sanitizeValidIsoDate,
  applyContractAmendment,
  createPncpContractsAdapter,
  createPncpAtasAdapter
} from './adapters/futureRadarAdapters.js';
import { VALUE_STATUS } from './v2CatalogModels.js';

const ITEMS_STORAGE_KEY = 'vellia_v2_future_radar_items_v1';
const ALERT_WINDOWS_STORAGE_KEY = 'vellia_v2_future_alert_windows_v1';

export const V2_FUTURE_RADAR_UPDATED_EVENT = 'vellia-v2-future-radar-updated';
export const DEFAULT_ALERT_WINDOWS_DAYS = Object.freeze([180, 120, 90, 60, 30]);

export function computeDaysUntilIsoDate(isoDate, nowDate = new Date()) {
  const checked = sanitizeValidIsoDate(isoDate);
  if (!checked.isoDate) return null;
  const target = new Date(`${checked.isoDate}T00:00:00Z`);
  const todayUtc = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), nowDate.getUTCDate());
  return Math.round((target.getTime() - todayUtc) / 86400000);
}

/**
 * Classifica um registro futuro (PCA/Contrato/Ata) usando a taxonomia da Fase 3 para preencher
 * empresas afins, serviços e confiança sem nunca tratá-lo como edital aberto.
 */
export function enrichFutureRecordWithTaxonomy(record) {
  if (!record) return null;
  const qual = qualifyOpportunitySync({
    id: record.id,
    object: record.object,
    state: record.uf,
    daysLeft: 30,
    estimatedValueNumber: record.knownValue ?? record.currentValue ?? record.estimatedValue ?? record.totalValue ?? null
  });

  const companyIds = qual.matchedCompanies.length > 0
    ? qual.matchedCompanies
    : record.companyIds || [];

  const serviceIds = Array.from(
    new Set([
      ...(qual.byCompany['excelencia-ambiental']?.service_ids || []),
      ...(qual.byCompany['veeluen-solutions']?.service_ids || [])
    ])
  );

  const evidence = [
    ...(qual.byCompany['excelencia-ambiental']?.evidence || []),
    ...(qual.byCompany['veeluen-solutions']?.evidence || [])
  ].slice(0, 4);

  const hasValidDate = Boolean(sanitizeValidIsoDate(record.endDate || record.plannedDate).isoDate);
  const confidence =
    record.confidence ||
    (serviceIds.length > 0 && hasValidDate ? 'alta' : serviceIds.length > 0 ? 'media' : 'baixa');

  return {
    ...record,
    companyIds,
    serviceIds,
    evidence,
    confidence,
    linkStatus: record.linkStatus || 'unlinked',
    linkedOpportunityId: record.linkedOpportunityId || null,
    lifecycleStatus: record.lifecycleStatus || FUTURE_LIFECYCLE.PREVISTO
  };
}

/**
 * Gera sinais comerciais deduplicados para as janelas configuráveis (ex.: 180, 120, 90, 60, 30 dias).
 * Itens sem previsão (data nula) ou cancelados não geram falso alerta de vencimento!
 */
export function generateFutureAlertSignals(items = [], options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const windows = (Array.isArray(options.alertWindowsDays) && options.alertWindowsDays.length > 0
    ? options.alertWindowsDays
    : DEFAULT_ALERT_WINDOWS_DAYS
  )
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => a - b); // Ex.: [30, 60, 90, 120, 180]

  const signals = [];
  const seenKeys = new Set();

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.canceled || item.lifecycleStatus === FUTURE_LIFECYCLE.CANCELADO || item.lifecycleStatus === FUTURE_LIFECYCLE.ENCERRADO) {
      continue;
    }

    const refDate = item.entityType === FUTURE_ENTITY_TYPE.PCA ? item.plannedDate || item.endDate : item.endDate;
    const daysUntil = computeDaysUntilIsoDate(refDate, now);
    if (daysUntil === null || daysUntil < 0) continue;

    // Encontra a menor janela aplicável (ex.: 45 dias -> janela de 60 dias)
    const matchedWindow = windows.find((w) => daysUntil <= w);
    if (!matchedWindow) continue;

    const dedupKey = `${item.entityType}::${item.id}::${matchedWindow}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const reason =
      item.entityType === FUTURE_ENTITY_TYPE.PCA
        ? `Item previsto em PCA para daqui a ${daysUntil} dia(s) (janela ${matchedWindow}d) — sinal de planejamento, não é edital publicado.`
        : item.entityType === FUTURE_ENTITY_TYPE.CONTRATO
          ? `Contrato vigente vence em ${daysUntil} dia(s) (janela ${matchedWindow}d) — avaliar possível renovação ou nova licitação.`
          : `Ata de Registro de Preços vence em ${daysUntil} dia(s) (janela ${matchedWindow}d) — monitorar eventual nova licitação.`;

    signals.push({
      id: `SIG-${item.entityType}-${item.id}-${matchedWindow}d`,
      entityType: item.entityType,
      entityId: item.id,
      buyerName: item.buyerName,
      object: item.object,
      uf: item.uf,
      daysUntil,
      alertWindowDays: matchedWindow,
      confidence: item.confidence || 'media',
      reason,
      nextAction:
        item.entityType === FUTURE_ENTITY_TYPE.PCA
          ? 'Acompanhar publicação do edital e mapear termo de referência.'
          : 'Confirmar se haverá aditivo de prorrogação ou abertura de novo certame.',
      lifecycleStage: item.lifecycleStatus || FUTURE_LIFECYCLE.PREVISTO,
      linkedOpportunityId: item.linkedOpportunityId || null,
      sourceUrl: item.officialUrl || null
    });
  }

  return signals.sort((a, b) => a.daysUntil - b.daysUntil);
}

/**
 * Sugere vínculos revisáveis entre um item futuro (PCA/Contrato/Ata) e editais abertos.
 * Prioriza identificador oficial (pncpPurchaseId === opp.idPncp) e depois CNPJ + objeto semelhante.
 */
export function suggestOpportunityLinks(futureItem, openOpportunities = []) {
  if (!futureItem || !Array.isArray(openOpportunities)) return [];
  const suggestions = [];

  const targetPurchaseId = String(futureItem.pncpPurchaseId || '').trim().toLowerCase();
  const targetCnpj = String(futureItem.buyerCnpj || '').replace(/\D+/g, '');

  for (const opp of openOpportunities) {
    if (!opp?.id) continue;
    const oppPncp = String(opp.idPncp || '').trim().toLowerCase();

    if (targetPurchaseId && oppPncp && targetPurchaseId === oppPncp) {
      suggestions.push({
        opportunityId: opp.id,
        opportunityNumber: opp.number,
        opportunityClient: opp.client,
        confidence: 'alta',
        reason: `Mesmo identificador oficial PNCP (${opp.idPncp})`,
        similarity: 1
      });
      continue;
    }

    const oppCnpj = String(opp.clientCnpj || '').replace(/\D+/g, '');
    const sameCnpj = Boolean(targetCnpj.length === 14 && oppCnpj.length === 14 && targetCnpj === oppCnpj);
    const sim = computeJaccardSimilarity(futureItem.object || '', opp.object || opp.title || '');

    if ((sameCnpj && sim >= 0.4) || sim >= 0.6) {
      suggestions.push({
        opportunityId: opp.id,
        opportunityNumber: opp.number,
        opportunityClient: opp.client,
        confidence: sameCnpj && sim >= 0.55 ? 'alta' : 'media',
        reason: sameCnpj
          ? `Mesmo CNPJ comprador e objeto semelhante (${Math.round(sim * 100)}%)`
          : `Objeto semelhante (${Math.round(sim * 100)}%) — requer confirmação humana`,
        similarity: sim
      });
    }
  }

  return suggestions.sort((a, b) => b.similarity - a.similarity).slice(0, 5);
}

/**
 * Calcula KPIs do Radar Futuro excluindo explicitamente valores desconhecidos da soma de valor conhecido!
 */
export function computeFutureRadarMetrics(items = [], options = {}) {
  const list = Array.isArray(items) ? items : [];
  const signals = generateFutureAlertSignals(list, options);
  const now = options.now instanceof Date ? options.now : new Date();
  const maxWindow = Math.max(
    ...(Array.isArray(options.alertWindowsDays) && options.alertWindowsDays.length > 0
      ? options.alertWindowsDays
      : DEFAULT_ALERT_WINDOWS_DAYS)
  );

  let plannedPcaCount = 0;
  let expiringContractsCount = 0;
  let activeAtasCount = 0;
  let knownValueTotal = 0;
  let knownValueItemsCount = 0;
  let unknownValueItemsCount = 0;
  let withoutForecastDateCount = 0;

  for (const item of list) {
    if (!item) continue;
    if (item.entityType === FUTURE_ENTITY_TYPE.PCA) plannedPcaCount += 1;

    const refDate = item.entityType === FUTURE_ENTITY_TYPE.PCA ? item.plannedDate || item.endDate : item.endDate;
    const days = computeDaysUntilIsoDate(refDate, now);
    if (days === null) withoutForecastDateCount += 1;

    if (
      item.entityType === FUTURE_ENTITY_TYPE.CONTRATO &&
      days !== null &&
      days >= 0 &&
      days <= maxWindow &&
      item.lifecycleStatus !== FUTURE_LIFECYCLE.CANCELADO
    ) {
      expiringContractsCount += 1;
    }

    if (item.entityType === FUTURE_ENTITY_TYPE.ATA && !item.canceled && item.lifecycleStatus !== FUTURE_LIFECYCLE.CANCELADO) {
      activeAtasCount += 1;
    }

    const val = item.knownValue ?? item.currentValue ?? item.estimatedValue ?? item.totalValue ?? null;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0 && item.valueStatus !== VALUE_STATUS.SIGILOSO) {
      knownValueTotal += val;
      knownValueItemsCount += 1;
    } else {
      unknownValueItemsCount += 1;
    }
  }

  return {
    totalItems: list.length,
    plannedPcaCount,
    expiringContractsCount,
    activeAtasCount,
    knownValueTotal: Number(knownValueTotal.toFixed(2)),
    knownValueItemsCount,
    unknownValueItemsCount,
    withoutForecastDateCount,
    prioritizedSignalsCount: signals.length,
    signals
  };
}

export class FutureRadarService {
  constructor() {
    this.items = this.loadLocalItems();
    this.alertWindowsDays = this.loadAlertWindows();
  }

  loadLocalItems() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(ITEMS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {}
    return []; // ZERO dados fictícios em produção!
  }

  saveLocalItems() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(ITEMS_STORAGE_KEY, JSON.stringify(this.items));
      }
    } catch {}
    EventBus.emit(V2_FUTURE_RADAR_UPDATED_EVENT, this.listItems());
  }

  loadAlertWindows() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(ALERT_WINDOWS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch {}
    return [...DEFAULT_ALERT_WINDOWS_DAYS];
  }

  setAlertWindows(windows = [], actor = null) {
    const clean = Array.from(
      new Set(
        (Array.isArray(windows) ? windows : [])
          .map((n) => Math.round(Number(n)))
          .filter((n) => Number.isFinite(n) && n > 0 && n <= 730)
      )
    ).sort((a, b) => b - a);

    if (clean.length === 0) throw new Error('Informe ao menos uma janela de alerta válida (em dias).');
    this.alertWindowsDays = clean;

    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(ALERT_WINDOWS_STORAGE_KEY, JSON.stringify(clean));
      }
    } catch {}
    EventBus.emit(V2_FUTURE_RADAR_UPDATED_EVENT, this.listItems());

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Radar Futuro V2',
        action: 'JANELAS_ALERTA_CONFIGURADAS',
        object: clean.join('/') + ' dias',
        diffAfter: { alertWindowsDays: clean }
      });
    }
    return [...this.alertWindowsDays];
  }

  getAlertWindows() {
    return [...this.alertWindowsDays];
  }

  listItems() {
    return [...this.items];
  }

  upsertItems(incomingList = []) {
    const byId = new Map(this.items.map((it) => [it.id, it]));
    let added = 0;
    let updated = 0;

    for (const raw of Array.isArray(incomingList) ? incomingList : []) {
      const enriched = enrichFutureRecordWithTaxonomy(raw);
      if (!enriched || !enriched.id) continue;
      const existing = byId.get(enriched.id);
      if (existing) {
        byId.set(enriched.id, {
          ...enriched,
          // Preserva trabalho humano (vínculo confirmado e aditivos manuais)
          linkedOpportunityId: existing.linkedOpportunityId || enriched.linkedOpportunityId,
          linkStatus: existing.linkStatus !== 'unlinked' ? existing.linkStatus : enriched.linkStatus,
          amendmentsHistory:
            existing.amendmentsHistory?.length > 0 ? existing.amendmentsHistory : enriched.amendmentsHistory
        });
        updated += 1;
      } else {
        byId.set(enriched.id, enriched);
        added += 1;
      }
    }

    this.items = Array.from(byId.values());
    this.saveLocalItems();
    return { added, updated, total: this.items.length };
  }

  createManualRecord(payload, actor = null) {
    const entityType = Object.values(FUTURE_ENTITY_TYPE).includes(payload?.entityType)
      ? payload.entityType
      : FUTURE_ENTITY_TYPE.PCA;
    const buyerName = String(payload?.buyerName || '').trim();
    const objectText = String(payload?.object || '').trim();
    if (!buyerName || !objectText) {
      throw new Error('Comprador/órgão e objeto são obrigatórios.');
    }

    const dateCheck = sanitizeValidIsoDate(payload?.targetDate || payload?.plannedDate || payload?.endDate);
    const valNum =
      typeof payload?.value === 'number' && payload.value > 0
        ? payload.value
        : Number(String(payload?.value || '').replace(/\./g, '').replace(',', '.')) || null;
    const validVal = valNum && Number.isFinite(valNum) && valNum > 0 ? valNum : null;

    const record = enrichFutureRecordWithTaxonomy({
      id: `MANUAL-${entityType}-${Date.now().toString(36)}`,
      entityType,
      sourceId: 'manual',
      externalId: payload?.externalId || `manual-${Date.now()}`,
      buyerName,
      buyerCnpj: String(payload?.buyerCnpj || '').replace(/\D+/g, ''),
      uf: String(payload?.uf || 'PE').toUpperCase().slice(0, 2),
      city: String(payload?.city || '').trim() || 'Nacional',
      pcaYear: entityType === FUTURE_ENTITY_TYPE.PCA ? Number(payload?.pcaYear) || new Date().getFullYear() : null,
      object: objectText,
      winnerSupplierName: payload?.winnerSupplierName || null,
      plannedDate: entityType === FUTURE_ENTITY_TYPE.PCA ? dateCheck.isoDate : null,
      endDate: dateCheck.isoDate,
      originalEndDate: dateCheck.isoDate,
      estimatedValue: entityType === FUTURE_ENTITY_TYPE.PCA ? validVal : null,
      currentValue: entityType === FUTURE_ENTITY_TYPE.CONTRATO ? validVal : null,
      totalValue: entityType === FUTURE_ENTITY_TYPE.ATA ? validVal : null,
      knownValue: validVal,
      valueStatus:
        validVal !== null
          ? entityType === FUTURE_ENTITY_TYPE.CONTRATO
            ? VALUE_STATUS.CONTRATADO
            : VALUE_STATUS.ESTIMADO
          : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: 0,
      amendmentsHistory: [],
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: String(payload?.officialUrl || '').trim() || null,
      notes: String(payload?.notes || '').trim()
    });

    this.items = [record, ...this.items];
    this.saveLocalItems();

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Radar Futuro V2',
        action: `REGISTRO_MANUAL_${entityType}`,
        object: `${buyerName} — ${objectText.slice(0, 80)}`
      });
    }

    return record;
  }

  registerContractAmendment(contractId, amendment, actor = null) {
    const idx = this.items.findIndex((i) => i.id === contractId);
    if (idx === -1) throw new Error('Contrato não encontrado.');
    const updated = applyContractAmendment(this.items[idx], amendment);
    this.items[idx] = updated;
    this.saveLocalItems();

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Radar Futuro V2',
        action: 'ADITIVO_CONTRATO_REGISTRADO',
        object: updated.buyerName,
        diffAfter: { endDate: updated.endDate, currentValue: updated.currentValue, amendmentsCount: updated.amendmentsCount }
      });
    }
    return updated;
  }

  confirmOpportunityLink(itemId, opportunityId, actor = null) {
    const idx = this.items.findIndex((i) => i.id === itemId);
    if (idx === -1) throw new Error('Registro futuro não encontrado.');
    const updated = {
      ...this.items[idx],
      linkedOpportunityId: String(opportunityId),
      linkStatus: 'confirmed',
      lifecycleStatus: FUTURE_LIFECYCLE.VINCULADO,
      linkConfirmedBy: actor?.name || (typeof actor === 'string' ? actor : 'Operador'),
      linkConfirmedAt: new Date().toISOString()
    };
    this.items[idx] = updated;
    this.saveLocalItems();

    if (actor) {
      recordAuditEvent({
        userName: updated.linkConfirmedBy,
        module: 'Radar Futuro V2',
        action: 'VINCULO_EDITAL_CONFIRMADO',
        object: `${updated.entityType} ${updated.id} -> ${opportunityId}`
      });
    }
    return updated;
  }

  rejectOpportunityLink(itemId, actor = null) {
    const idx = this.items.findIndex((i) => i.id === itemId);
    if (idx === -1) return null;
    const updated = {
      ...this.items[idx],
      linkedOpportunityId: null,
      linkStatus: 'rejected',
      lifecycleStatus:
        this.items[idx].lifecycleStatus === FUTURE_LIFECYCLE.VINCULADO
          ? FUTURE_LIFECYCLE.PREVISTO
          : this.items[idx].lifecycleStatus
    };
    this.items[idx] = updated;
    this.saveLocalItems();

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Radar Futuro V2',
        action: 'VINCULO_EDITAL_REJEITADO',
        object: `${updated.entityType} ${updated.id}`
      });
    }
    return updated;
  }

  /**
   * Sincroniza contratos e atas reais da API pública oficial PNCP (CORS *) filtrando apenas itens
   * aderentes aos serviços da Excelência Ambiental e Veeluen Solutions (score >= 45).
   */
  async syncRealPncpContractsAndAtas({ lookbackDays = 5, maxPages = 1 } = {}) {
    const contractsAdapter = createPncpContractsAdapter();
    const atasAdapter = createPncpAtasAdapter();
    const collected = [];
    const warnings = [];
    let scannedContracts = 0;
    let scannedAtas = 0;

    for (let p = 1; p <= maxPages; p += 1) {
      try {
        const res = await contractsAdapter.discover(null, { lookbackDays, pagina: p, tamanhoPagina: 25 });
        scannedContracts += res.stats.totalRead;
        for (const item of res.items) {
          const enriched = enrichFutureRecordWithTaxonomy(item);
          if (enriched.serviceIds.length > 0) collected.push(enriched);
        }
      } catch (err) {
        warnings.push(`PNCP Contratos pág ${p}: ${err.message}`);
      }

      try {
        const res = await atasAdapter.discover(null, { lookbackDays, pagina: p, tamanhoPagina: 25 });
        scannedAtas += res.stats.totalRead;
        for (const item of res.items) {
          const enriched = enrichFutureRecordWithTaxonomy(item);
          if (enriched.serviceIds.length > 0) collected.push(enriched);
        }
      } catch (err) {
        warnings.push(`PNCP Atas pág ${p}: ${err.message}`);
      }
    }

    const persistRes = this.upsertItems(collected);
    return {
      scannedContracts,
      scannedAtas,
      relevantMatched: collected.length,
      ...persistRes,
      warnings
    };
  }
}

export const futureRadarService = new FutureRadarService();
export default futureRadarService;
