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
import { supabaseClient } from '../cloud/supabaseClient.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';
import { qualifyOpportunitySync } from './qualificationEngineV2.js';
import { computeJaccardSimilarity } from './conservativeDedupService.js';
import { validateExternalOfficialUrl } from './securityGuardService.js';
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
    this.cloudMode = 'local_fallback'; // 'local_fallback' | 'migration_pending' | 'cloud_synced'
  }

  getCloudMode() {
    return this.cloudMode;
  }

  _mapRowFromCloud(entityType, row) {
    if (!row || !row.id) return null;
    const knownVal =
      entityType === FUTURE_ENTITY_TYPE.PCA
        ? Number(row.estimated_value) || null
        : entityType === FUTURE_ENTITY_TYPE.CONTRATO
          ? Number(row.current_value ?? row.initial_value) || null
          : Number(row.total_value) || null;
    return {
      id: row.id,
      entityType,
      sourceId: row.source_id || 'manual',
      externalId: row.external_id || row.id,
      pncpPurchaseId: row.pncp_purchase_id || null,
      buyerName: row.buyer_name || 'Órgão Público',
      buyerCnpj: row.buyer_cnpj || '',
      uf: row.uf || 'BR',
      city: row.city || 'Nacional',
      pcaYear: row.pca_year || null,
      contractNumber: row.contract_number || null,
      ataNumber: row.ata_number || null,
      object: row.object || '',
      winnerSupplierName: row.winner_supplier_name || row.supplier_name || null,
      plannedDate: row.planned_date || null,
      startDate: row.start_date || null,
      endDate: row.end_date || row.planned_date || null,
      originalEndDate: row.original_end_date || row.end_date || null,
      estimatedValue: entityType === FUTURE_ENTITY_TYPE.PCA ? knownVal : null,
      currentValue: entityType === FUTURE_ENTITY_TYPE.CONTRATO ? knownVal : null,
      totalValue: entityType === FUTURE_ENTITY_TYPE.ATA ? knownVal : null,
      knownValue: knownVal,
      amendmentsCount: Number(row.amendments_count) || 0,
      amendmentsHistory: Array.isArray(row.amendments_history) ? row.amendments_history : [],
      valueStatus: row.value_status || VALUE_STATUS.NAO_INFORMADO,
      canceled: Boolean(row.canceled),
      lifecycleStatus: row.lifecycle_status || FUTURE_LIFECYCLE.PREVISTO,
      companyIds: Array.isArray(row.company_ids) ? row.company_ids : [],
      serviceIds: Array.isArray(row.service_ids) ? row.service_ids : [],
      confidence: row.confidence || 'media',
      officialUrl: row.official_url || null,
      linkedOpportunityId: row.linked_opportunity_id || null,
      linkStatus: row.link_status || 'unlinked',
      evidence: Array.isArray(row.evidence) ? row.evidence : [],
      notes: row.notes || ''
    };
  }

  _mapItemToCloud(item) {
    const safeSourceId = item?.sourceId && String(item.sourceId).startsWith('source-') ? item.sourceId : null;
    const base = {
      id: item.id,
      source_id: safeSourceId,
      external_id: item.externalId || item.id,
      buyer_name: item.buyerName || 'Órgão Público',
      buyer_cnpj: item.buyerCnpj || null,
      uf: item.uf || 'BR',
      city: item.city || null,
      object: item.object || '',
      value_status: item.valueStatus || VALUE_STATUS.NAO_INFORMADO,
      lifecycle_status: item.lifecycleStatus || FUTURE_LIFECYCLE.PREVISTO,
      company_ids: Array.isArray(item.companyIds) ? item.companyIds : [],
      service_ids: Array.isArray(item.serviceIds) ? item.serviceIds : [],
      confidence: item.confidence || 'media',
      official_url: item.officialUrl || null,
      linked_opportunity_id: item.linkedOpportunityId || null,
      link_status: item.linkStatus || 'unlinked',
      evidence: Array.isArray(item.evidence) ? item.evidence : []
    };

    if (item.entityType === FUTURE_ENTITY_TYPE.PCA) {
      return {
        table: 'procurement_plans',
        row: {
          ...base,
          pca_year: item.pcaYear || null,
          planned_date: item.plannedDate || null,
          estimated_value: item.estimatedValue ?? item.knownValue ?? null,
          notes: item.notes || null
        }
      };
    }
    if (item.entityType === FUTURE_ENTITY_TYPE.CONTRATO) {
      return {
        table: 'public_contracts',
        row: {
          ...base,
          pncp_purchase_id: item.pncpPurchaseId || null,
          contract_number: item.contractNumber || null,
          winner_supplier_name: item.winnerSupplierName || null,
          start_date: item.startDate || null,
          end_date: item.endDate || null,
          original_end_date: item.originalEndDate || item.endDate || null,
          initial_value: item.initialValue ?? item.currentValue ?? item.knownValue ?? null,
          current_value: item.currentValue ?? item.knownValue ?? null,
          amendments_count: Number(item.amendmentsCount) || 0,
          amendments_history: Array.isArray(item.amendmentsHistory) ? item.amendmentsHistory : []
        }
      };
    }
    return {
      table: 'price_registration_atas',
      row: {
        ...base,
        pncp_purchase_id: item.pncpPurchaseId || null,
        ata_number: item.ataNumber || null,
        supplier_name: item.winnerSupplierName || null,
        start_date: item.startDate || null,
        end_date: item.endDate || null,
        total_value: item.totalValue ?? item.knownValue ?? null,
        canceled: Boolean(item.canceled)
      }
    };
  }

  async _persistItemToCloud(item, { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!item || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) return false;
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      const { table, row } = this._mapItemToCloud(item);
      const res = await fetchImpl(`${client.config.url}/rest/v1/${table}`, {
        method: 'POST',
        headers: client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(row)
      });
      return Boolean(res?.ok);
    } catch {
      return false;
    }
  }

  async _persistBatchToCloud(items = [], { fetchImpl = globalThis.fetch, client = supabaseClient } = {}) {
    if (!Array.isArray(items) || items.length === 0 || this.cloudMode !== 'cloud_synced' || !client?.isConfigured()) {
      return false;
    }
    if (fetchImpl === globalThis.fetch && isAutomatedTestRuntime()) return false;
    try {
      const byTable = new Map();
      for (const item of items) {
        const { table, row } = this._mapItemToCloud(item);
        if (!byTable.has(table)) byTable.set(table, []);
        byTable.get(table).push(row);
      }
      const headers = client.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' });
      const results = await Promise.all(
        Array.from(byTable.entries()).map(([table, rows]) =>
          fetchImpl(`${client.config.url}/rest/v1/${table}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(rows)
          })
        )
      );
      return results.every((res) => Boolean(res?.ok));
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
      const pcaSelect = encodeURIComponent(
        'id,source_id,external_id,buyer_name,buyer_cnpj,uf,city,pca_year,object,planned_date,estimated_value,value_status,lifecycle_status,company_ids,service_ids,confidence,official_url,linked_opportunity_id,link_status,evidence,notes'
      );
      const contractSelect = encodeURIComponent(
        'id,source_id,external_id,buyer_name,buyer_cnpj,uf,city,contract_number,object,winner_supplier_name,start_date,end_date,original_end_date,current_value,amendments_count,amendments_history,value_status,lifecycle_status,company_ids,service_ids,confidence,official_url,linked_opportunity_id,link_status,evidence'
      );
      const ataSelect = encodeURIComponent(
        'id,source_id,external_id,buyer_name,buyer_cnpj,uf,city,ata_number,object,supplier_name,start_date,end_date,total_value,value_status,canceled,lifecycle_status,company_ids,service_ids,confidence,official_url,linked_opportunity_id,link_status,evidence'
      );
      const [pcaRes, contrRes, ataRes] = await Promise.all([
        fetchImpl(`${client.config.url}/rest/v1/procurement_plans?select=${pcaSelect}&order=updated_at.desc&limit=150`, { method: 'GET', headers }),
        fetchImpl(`${client.config.url}/rest/v1/public_contracts?select=${contractSelect}&order=updated_at.desc&limit=150`, { method: 'GET', headers }),
        fetchImpl(`${client.config.url}/rest/v1/price_registration_atas?select=${ataSelect}&order=updated_at.desc&limit=150`, { method: 'GET', headers })
      ]);

      if (pcaRes.status === 404 || contrRes.status === 404 || ataRes.status === 404) {
        this.cloudMode = 'migration_pending';
        return { synced: false, mode: this.cloudMode, count: this.items.length };
      }
      if (!pcaRes.ok || !contrRes.ok || !ataRes.ok) {
        this.cloudMode = 'local_fallback';
        return { synced: false, mode: this.cloudMode, count: this.items.length };
      }

      const [pcas, contracts, atas] = await Promise.all([pcaRes.json(), contrRes.json(), ataRes.json()]);
      const remoteItems = [
        ...(Array.isArray(pcas) ? pcas.map((r) => this._mapRowFromCloud(FUTURE_ENTITY_TYPE.PCA, r)) : []),
        ...(Array.isArray(contracts) ? contracts.map((r) => this._mapRowFromCloud(FUTURE_ENTITY_TYPE.CONTRATO, r)) : []),
        ...(Array.isArray(atas) ? atas.map((r) => this._mapRowFromCloud(FUTURE_ENTITY_TYPE.ATA, r)) : [])
      ].filter(Boolean);

      this.cloudMode = 'cloud_synced';
      if (remoteItems.length > 0) {
        const byId = new Map(this.items.map((it) => [it.id, it]));
        for (const r of remoteItems) byId.set(r.id, r);
        this.items = Array.from(byId.values());
        this.saveLocalItems();
      }
      return { synced: true, mode: this.cloudMode, count: this.items.length, remoteCount: remoteItems.length };
    } catch (err) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode, error: err.message, count: this.items.length };
    }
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
    const changed = [];
    let added = 0;
    let updated = 0;

    for (const raw of Array.isArray(incomingList) ? incomingList : []) {
      const enriched = enrichFutureRecordWithTaxonomy(raw);
      if (!enriched || !enriched.id) continue;
      const existing = byId.get(enriched.id);
      if (existing) {
        const merged = {
          ...enriched,
          // Preserva trabalho humano (vínculo confirmado e aditivos manuais)
          linkedOpportunityId: existing.linkedOpportunityId || enriched.linkedOpportunityId,
          linkStatus: existing.linkStatus !== 'unlinked' ? existing.linkStatus : enriched.linkStatus,
          amendmentsHistory:
            existing.amendmentsHistory?.length > 0 ? existing.amendmentsHistory : enriched.amendmentsHistory
        };
        byId.set(enriched.id, merged);
        changed.push(merged);
        updated += 1;
      } else {
        byId.set(enriched.id, enriched);
        changed.push(enriched);
        added += 1;
      }
    }

    this.items = Array.from(byId.values());
    this.saveLocalItems();
    if (changed.length > 0) {
      this._persistBatchToCloud(changed).catch(() => {});
    }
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
    let validVal = null;
    if (typeof payload?.value === 'number' && Number.isFinite(payload.value) && payload.value > 0) {
      validVal = payload.value;
    } else if (typeof payload?.value === 'string' && payload.value.trim()) {
      const cleanedVal = payload.value.replace(/[^\d,.-]/g, '').trim();
      const normalizedVal = cleanedVal.includes(',')
        ? cleanedVal.replace(/\./g, '').replace(',', '.')
        : cleanedVal;
      const parsedVal = Number(normalizedVal);
      if (Number.isFinite(parsedVal) && parsedVal > 0) validVal = parsedVal;
    }

    const rawOfficialUrl = String(payload?.officialUrl || '').trim();
    let safeOfficialUrl = null;
    if (rawOfficialUrl) {
      const urlCheck = validateExternalOfficialUrl(rawOfficialUrl, { requireOfficialDomain: false });
      if (!urlCheck.valid) {
        throw new Error(`URL oficial inválida ou bloqueada por segurança: ${urlCheck.reason}`);
      }
      safeOfficialUrl = urlCheck.normalizedUrl;
    }

    const uidSuffix = Math.random().toString(36).slice(2, 6);
    const record = enrichFutureRecordWithTaxonomy({
      id: `MANUAL-${entityType}-${Date.now().toString(36)}-${uidSuffix}`,
      entityType,
      sourceId: 'manual',
      externalId: payload?.externalId || `manual-${Date.now()}-${uidSuffix}`,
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
      officialUrl: safeOfficialUrl,
      notes: String(payload?.notes || '').trim()
    });

    this.items = [record, ...this.items];
    this.saveLocalItems();
    this._persistItemToCloud(record).catch(() => {});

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
    this._persistItemToCloud(updated).catch(() => {});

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
    this._persistItemToCloud(updated).catch(() => {});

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
    this._persistItemToCloud(updated).catch(() => {});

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
