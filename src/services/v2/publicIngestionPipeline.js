/**
 * VELLIA LICITAÇÕES V2 — PIPELINE DE INGESTÃO PÚBLICA COM CURSOR, MÉTRICAS, ERRO E PROVENIÊNCIA (FASE 2)
 * Conecta o runner resiliente (ingestionRunnerContract) aos adaptadores oficiais validados
 * (PNCP Consulta v1 e Compras.gov.br Dados Abertos), executa deduplicação cross-source
 * por canonicalKey preservando múltiplas proveniências em opportunity_sources, e registra
 * cursor + métricas + erro em source_runs e source_cursors (ou em memória em modo dry-run/teste).
 */

import { executeAdapterRun } from './ingestionRunnerContract.js';
import {
  buildCanonicalKey,
  buildOpportunitySourceRecord,
  deduplicateProvenanceBatch,
  recordOpportunityProvenance
} from './provenanceService.js';
import { supabaseClient } from '../cloud/supabaseClient.js';
import { SOURCE_STATUS } from './v2CatalogModels.js';

/**
 * Calcula janela temporal com sobreposição configurável (V2 Seção 6) para capturar
 * retificações e publicações tardias sem deixar lacunas entre execuções.
 */
export function computeOverlappingWindow({
  lastCursor = null,
  lookbackDays = 3,
  overlapDays = 1,
  now = new Date()
} = {}) {
  const refNow = now instanceof Date ? now : new Date(now);
  const safeLookback = Math.max(1, Number(lookbackDays) || 3);
  const safeOverlap = Math.max(0, Number(overlapDays) || 0);

  let parsed = null;
  if (lastCursor && typeof lastCursor === 'string') {
    try {
      parsed = JSON.parse(lastCursor);
    } catch {
      parsed = null;
    }
  } else if (lastCursor && typeof lastCursor === 'object') {
    parsed = lastCursor;
  }

  let baseStart = new Date(refNow.getTime() - safeLookback * 86400000);
  let overlapApplied = false;

  const prevFinalRaw = parsed?.dataFinal || parsed?.dataPublicacaoPncpFinal || null;
  if (prevFinalRaw) {
    const cleanIso = /^\d{8}$/.test(String(prevFinalRaw))
      ? `${String(prevFinalRaw).slice(0, 4)}-${String(prevFinalRaw).slice(4, 6)}-${String(prevFinalRaw).slice(6, 8)}T00:00:00Z`
      : String(prevFinalRaw);
    const prevDate = new Date(cleanIso);
    if (!Number.isNaN(prevDate.getTime())) {
      baseStart = new Date(prevDate.getTime() - safeOverlap * 86400000);
      overlapApplied = safeOverlap > 0;
    }
  }

  if (baseStart.getTime() > refNow.getTime()) {
    baseStart = new Date(refNow.getTime() - safeLookback * 86400000);
  }

  return {
    startDate: baseStart,
    endDate: refNow,
    overlapDays: safeOverlap,
    overlapApplied
  };
}

/**
 * Gera plano de agendamento por fonte (V2 Seção 6):
 * - APIs oficiais ativas: frequência configurável (padrão 300 min = 5h, faixa 4-6h).
 * - Fontes manuais ou a_validar: nunca agendadas automaticamente (on_demand_only).
 */
export function buildSourceSchedulePlan(sources = [], runs = [], now = new Date()) {
  const nowMs = (now instanceof Date ? now : new Date(now)).getTime();
  const latestBySource = new Map();

  for (const run of Array.isArray(runs) ? runs : []) {
    if (!run?.sourceId) continue;
    const ts = Date.parse(run.finishedAt || run.startedAt || '');
    if (!Number.isFinite(ts)) continue;
    const prev = latestBySource.get(run.sourceId);
    if (!prev || ts > prev.ts) {
      latestBySource.set(run.sourceId, { ts, run });
    }
  }

  return (Array.isArray(sources) ? sources : []).map((src) => {
    if (!src || src.status !== SOURCE_STATUS.ATIVA || src.isActive === false) {
      return {
        sourceId: src?.id || 'unknown',
        shortName: src?.shortName || src?.name || 'Fonte',
        status: src?.status || SOURCE_STATUS.A_VALIDAR,
        mode: 'on_demand_only',
        intervalMinutes: null,
        lastRunAt: null,
        nextDueAt: null,
        due: false
      };
    }

    const intervalMinutes = Math.max(60, Number(src.scheduleIntervalMinutes) || 300);
    const latestRunTs = latestBySource.get(src.id)?.ts || Date.parse(src.lastSuccessAt || '') || null;
    const nextDueMs = latestRunTs ? latestRunTs + intervalMinutes * 60000 : nowMs;
    const due = !latestRunTs || nowMs >= nextDueMs;

    return {
      sourceId: src.id,
      shortName: src.shortName || src.name,
      status: src.status,
      mode: src.executionMode || 'scheduled',
      intervalMinutes,
      scheduleCron: src.scheduleCron || '0 10,15,20 * * *',
      lastRunAt: latestRunTs ? new Date(latestRunTs).toISOString() : null,
      nextDueAt: new Date(nextDueMs).toISOString(),
      due
    };
  });
}

/**
 * Carrega último cursor salvo em public.source_cursors (tolera HTTP 404 caso migração 002 não esteja aplicada).
 */
export async function loadSourceCursor(sourceId, scopeKey = 'default', options = {}) {
  if (!sourceId) return { found: false, cursorValue: null, reason: 'invalid_source' };
  const client = options.client || supabaseClient;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (!client || typeof client.isConfigured !== 'function' || !client.isConfigured()) {
    return { found: false, cursorValue: null, reason: 'not_configured' };
  }

  try {
    const url = `${client.config.url}/rest/v1/source_cursors?source_id=eq.${encodeURIComponent(String(sourceId))}&scope_key=eq.${encodeURIComponent(String(scopeKey))}&limit=1`;
    const res = await fetchImpl(url, { method: 'GET', headers: client.getHeaders() });
    if (res.status === 404) return { found: false, cursorValue: null, reason: 'table_not_migrated' };
    if (!res.ok) return { found: false, cursorValue: null, reason: `http_${res.status}` };
    const rows = await res.json();
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) return { found: false, cursorValue: null, reason: 'empty' };
    return {
      found: true,
      cursorValue: row.cursor_value || null,
      cursorState: row.cursor_state || {},
      lastStatus: row.last_status || null,
      updatedAt: row.updated_at || null
    };
  } catch (err) {
    return { found: false, cursorValue: null, reason: 'network_error', error: err.message };
  }
}

/**
 * Mescla dois registros normalizados da mesma oportunidade (mesmo canonicalKey) vindos de fontes diferentes
 * (ex.: PNCP + Compras.gov.br), preservando os dados mais completos sem sobrescrever informações válidas.
 */
export function mergeNormalizedOpportunities(existing, incoming) {
  if (!existing) return incoming;
  if (!incoming) return existing;

  const sourcesSet = new Set([
    ...(Array.isArray(existing.sources) ? existing.sources : [existing.sourceId].filter(Boolean)),
    ...(Array.isArray(incoming.sources) ? incoming.sources : [incoming.sourceId].filter(Boolean))
  ]);

  const keepEstimated =
    existing.valueStatus === 'estimado'
      ? {
          estimatedValue: existing.estimatedValue,
          estimatedValueNumber: existing.estimatedValueNumber,
          valueStatus: existing.valueStatus
        }
      : incoming.valueStatus === 'estimado' || incoming.valueStatus === 'sigiloso'
        ? {
            estimatedValue: incoming.estimatedValue,
            estimatedValueNumber: incoming.estimatedValueNumber,
            valueStatus: incoming.valueStatus
          }
        : {
            estimatedValue: existing.estimatedValue,
            estimatedValueNumber: existing.estimatedValueNumber,
            valueStatus: existing.valueStatus
          };

  return {
    ...existing,
    ...keepEstimated,
    idPncp: existing.idPncp || incoming.idPncp || null,
    idCompra: existing.idCompra || incoming.idCompra || null,
    uasg: existing.uasg || incoming.uasg || null,
    processNumber: existing.processNumber || incoming.processNumber || null,
    pncpUrl: existing.pncpUrl || incoming.pncpUrl || null,
    url: existing.url || incoming.url || '',
    deadlineAt: existing.deadlineAt || incoming.deadlineAt || null,
    endDate: existing.endDate || incoming.endDate || '',
    description:
      (incoming.description || '').length > (existing.description || '').length
        ? incoming.description
        : existing.description,
    sources: Array.from(sourcesSet)
  };
}

/**
 * Persiste cursor de uma fonte em public.source_cursors (tolera HTTP 404 caso migração 002 não esteja aplicada).
 */
export async function persistSourceCursor(cursorEntry, options = {}) {
  if (!cursorEntry || !cursorEntry.sourceId) {
    return { persisted: false, reason: 'invalid_cursor' };
  }
  const client = options.client || supabaseClient;
  if (!client || typeof client.isConfigured !== 'function' || !client.isConfigured()) {
    return { persisted: false, reason: 'not_configured' };
  }

  let parsedState = {};
  if (cursorEntry.cursorValue) {
    try {
      parsedState = JSON.parse(cursorEntry.cursorValue);
    } catch {
      parsedState = { raw: cursorEntry.cursorValue };
    }
  }

  const row = {
    source_id: String(cursorEntry.sourceId),
    scope_key: String(cursorEntry.scopeKey || 'default'),
    cursor_value: cursorEntry.cursorValue ?? null,
    cursor_state: parsedState,
    last_run_key: cursorEntry.lastRunKey || null,
    last_status: cursorEntry.lastStatus || 'success',
    last_error_code: cursorEntry.lastErrorCode || null,
    last_error_message: cursorEntry.lastErrorMessage || null
  };

  const fetchImpl = options.fetchImpl || globalThis.fetch;
  try {
    const res = await fetchImpl(`${client.config.url}/rest/v1/source_cursors?on_conflict=source_id,scope_key`, {
      method: 'POST',
      headers: client.getHeaders({
        Prefer: 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(row)
    });

    if (res.status === 404) {
      return { persisted: false, reason: 'table_not_migrated' };
    }
    if (!res.ok) {
      return { persisted: false, reason: `http_${res.status}` };
    }
    return { persisted: true };
  } catch (err) {
    return { persisted: false, reason: 'network_error', error: err.message };
  }
}

/**
 * Executa ingestão de uma lista de adaptadores oficiais com deduplicação cross-source,
 * geração de proveniência (SHA-256 por fonte), métricas de execução e atualização de cursor.
 * Em modo `persistToCloud: false` (padrão para testes/dry-run), NÃO grava nada no Supabase.
 */
export async function runPublicIngestionPipeline(adapterTasks = [], options = {}) {
  const persistToCloud = options.persistToCloud === true;
  const triggerType = options.triggerType || 'manual';
  const existingCanonicalMap = new Map();

  for (const existing of Array.isArray(options.existingOpportunities) ? options.existingOpportunities : []) {
    const key = existing?.canonicalKey || buildCanonicalKey(existing);
    if (key) existingCanonicalMap.set(key, existing);
  }

  const consolidatedByCanonical = new Map(existingCanonicalMap);
  const allProvenance = [];
  const runs = [];
  const cursors = [];

  for (const task of Array.isArray(adapterTasks) ? adapterTasks : []) {
    const adapter = task?.adapter;
    const sourceId = task?.sourceId || adapter?.sourceId || 'unknown';
    const scopeKey = task?.scopeKey || 'default';
    const initialCursorIn = task?.cursorIn ?? null;
    const maxPages = Math.max(1, Number(task?.maxPages ?? options.maxPages ?? 1));

    let currentCursor = initialCursorIn;
    let lastConfirmedCursor = initialCursorIn;
    let pagesFetched = 0;
    let totalReadAcc = 0;
    let rejectedAcc = 0;
    let totalAttempts = 0;
    let totalDurationMs = 0;
    let newCount = 0;
    let updatedCount = 0;
    let duplicateCount = 0;
    let finalStatus = 'success';
    let lastErrorCode = null;
    let lastErrorMessage = null;
    const mergedWarnings = [];
    const sourceProvenance = [];
    const seenInThisRun = new Set();
    const taskStartedAt = new Date().toISOString();
    let lastRunKey = task?.runKey || `${sourceId}:${Date.now()}`;
    let lastFinishedAt = taskStartedAt;

    for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
      const pageContext = { ...(task?.context || {}) };
      if (pageIdx > 0) {
        delete pageContext.pagina;
      }

      const rawRun = await executeAdapterRun(sourceId, adapter, {
        triggerType,
        cursorIn: currentCursor,
        timeoutMs: task?.timeoutMs ?? options.timeoutMs ?? 15000,
        maxAttempts: task?.maxAttempts ?? options.maxAttempts ?? 3,
        baseDelayMs: task?.baseDelayMs ?? options.baseDelayMs ?? 300,
        maxDelayMs: task?.maxDelayMs ?? options.maxDelayMs ?? 10000,
        jitterFactor: task?.jitterFactor ?? options.jitterFactor,
        sleepFn: task?.sleepFn ?? options.sleepFn,
        runKey: maxPages > 1 ? `${task?.runKey || sourceId}:p${pageIdx + 1}:${Date.now()}` : task?.runKey,
        context: pageContext
      });

      totalAttempts += Number(rawRun.attempts) || 0;
      totalDurationMs += Number(rawRun.durationMs) || 0;
      lastRunKey = rawRun.runKey;
      lastFinishedAt = rawRun.finishedAt;
      if (Array.isArray(rawRun.warnings) && rawRun.warnings.length > 0) {
        mergedWarnings.push(...rawRun.warnings);
      }

      if (rawRun.status === 'failed') {
        lastErrorCode = rawRun.errorCode;
        lastErrorMessage = rawRun.errorMessage;
        finalStatus = pagesFetched > 0 ? 'partial' : 'failed';
        break;
      }

      pagesFetched += 1;
      totalReadAcc += Number(rawRun.totalRead) || 0;
      rejectedAcc += Number(rawRun.rejectedCount) || 0;

      for (const item of rawRun.items) {
        const canonicalKey = item.canonicalKey || buildCanonicalKey(item);
        if (!canonicalKey) continue;

        if (seenInThisRun.has(canonicalKey)) {
          duplicateCount += 1;
          continue;
        }
        seenInThisRun.add(canonicalKey);

        const prev = consolidatedByCanonical.get(canonicalKey);
        let finalOpp;
        if (prev) {
          finalOpp = mergeNormalizedOpportunities(prev, item);
          consolidatedByCanonical.set(canonicalKey, finalOpp);
          updatedCount += 1;
          duplicateCount += 1;
        } else {
          finalOpp = {
            ...item,
            canonicalKey,
            sources: [sourceId]
          };
          consolidatedByCanonical.set(canonicalKey, finalOpp);
          newCount += 1;
        }

        const provRecord = await buildOpportunitySourceRecord(finalOpp, sourceId, {
          externalId: item.externalId || item.idCompra || item.idPncp || finalOpp.id,
          officialUrl: item.url || item.pncpUrl || finalOpp.url,
          publishedAt: item.publishedAt || item.publishDate,
          fetchedAt: rawRun.finishedAt,
          rawPayload: item.rawPayload || item
        });
        if (provRecord) {
          sourceProvenance.push(provRecord);
        }
      }

      // Cursor só é confirmado após o lote da página ser processado com sucesso
      lastConfirmedCursor = rawRun.cursorOut ?? lastConfirmedCursor;
      currentCursor = rawRun.cursorOut;

      let hasMore = false;
      if (rawRun.cursorOut) {
        try {
          const parsedOut = JSON.parse(rawRun.cursorOut);
          hasMore = parsedOut?.hasMore === true;
        } catch {
          hasMore = false;
        }
      }
      if (!hasMore || rawRun.items.length === 0) {
        break;
      }
    }

    const dedupedSourceProvenance = deduplicateProvenanceBatch(sourceProvenance);
    allProvenance.push(...dedupedSourceProvenance);

    const finalizedRun = {
      runKey: lastRunKey,
      sourceId,
      triggerType,
      startedAt: taskStartedAt,
      finishedAt: lastFinishedAt,
      durationMs: totalDurationMs,
      status: finalStatus,
      attempts: totalAttempts,
      pagesFetched,
      cursorIn: initialCursorIn,
      cursorOut: lastConfirmedCursor,
      totalRead: totalReadAcc,
      newCount,
      updatedCount,
      duplicateCount,
      rejectedCount: rejectedAcc,
      errorCode: lastErrorCode,
      errorMessage: lastErrorMessage,
      warnings: mergedWarnings,
      provenanceCount: dedupedSourceProvenance.length
    };
    runs.push(finalizedRun);

    const cursorEntry = {
      sourceId,
      scopeKey,
      cursorIn: finalizedRun.cursorIn,
      cursorValue: finalizedRun.cursorOut,
      lastRunKey: finalizedRun.runKey,
      lastStatus: finalizedRun.status,
      lastErrorCode: finalizedRun.errorCode,
      lastErrorMessage: finalizedRun.errorMessage
    };
    cursors.push(cursorEntry);

    if (persistToCloud) {
      await recordOpportunityProvenance(dedupedSourceProvenance, { client: options.client });
      await persistSourceCursor(cursorEntry, { client: options.client, fetchImpl: options.fetchImpl });
    }
  }

  const finalOpportunities = Array.from(consolidatedByCanonical.values());
  const dedupedAllProvenance = deduplicateProvenanceBatch(allProvenance);

  return {
    runs,
    cursors,
    opportunities: finalOpportunities,
    provenance: dedupedAllProvenance,
    summary: {
      totalSourcesExecuted: runs.length,
      succeededSources: runs.filter((r) => r.status === 'success' || r.status === 'partial').length,
      failedSources: runs.filter((r) => r.status === 'failed').length,
      totalRead: runs.reduce((acc, r) => acc + r.totalRead, 0),
      totalNew: runs.reduce((acc, r) => acc + r.newCount, 0),
      totalCrossSourceMerged: runs.reduce((acc, r) => acc + r.updatedCount, 0),
      totalRejected: runs.reduce((acc, r) => acc + r.rejectedCount, 0),
      uniqueOpportunities: finalOpportunities.length,
      provenanceRecords: dedupedAllProvenance.length
    }
  };
}
