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

  try {
    const res = await fetch(`${client.config.url}/rest/v1/source_cursors?on_conflict=source_id,scope_key`, {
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
    const cursorIn = task?.cursorIn ?? null;

    const rawRun = await executeAdapterRun(sourceId, adapter, {
      triggerType,
      cursorIn,
      timeoutMs: task?.timeoutMs ?? options.timeoutMs ?? 15000,
      maxAttempts: task?.maxAttempts ?? options.maxAttempts ?? 3,
      baseDelayMs: task?.baseDelayMs ?? options.baseDelayMs ?? 300,
      maxDelayMs: task?.maxDelayMs ?? options.maxDelayMs ?? 10000,
      jitterFactor: task?.jitterFactor ?? options.jitterFactor,
      sleepFn: task?.sleepFn ?? options.sleepFn,
      runKey: task?.runKey,
      context: task?.context || {}
    });

    let newCount = 0;
    let updatedCount = 0;
    let duplicateCount = 0;
    const sourceProvenance = [];

    if (rawRun.status === 'success' || rawRun.status === 'partial') {
      const seenInThisRun = new Set();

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
    }

    const dedupedSourceProvenance = deduplicateProvenanceBatch(sourceProvenance);
    allProvenance.push(...dedupedSourceProvenance);

    const finalizedRun = {
      ...rawRun,
      newCount,
      updatedCount,
      duplicateCount,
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
      await persistSourceCursor(cursorEntry, { client: options.client });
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
