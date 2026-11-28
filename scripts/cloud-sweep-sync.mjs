#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES — ROBÔ DE VARREDURA MULTIFONTE 24/7 (CLOUD SWEEP -> SUPABASE)
 * Executa em Node.js puro (GitHub Actions ou cron em servidor) sem depender do navegador aberto.
 *
 * Responsabilidades:
 * 1. Lê a base atual em public.opportunities no Supabase (preservando decisões GO/NO-GO, descartes, responsável, checklist e observações).
 * 2. Arquiva automaticamente editais cujo prazo de encerramento já venceu.
 * 3. Varre as 3 fontes oficiais em tempo real com tolerância a falhas independentes:
 *    - PNCP Nacional (Prefeituras, SAAEs, Saneamento e órgãos públicos)
 *    - Compras.gov.br (Comprasnet / Governo Federal)
 *    - Petronect (Grupo Petrobras / Transpetro)
 * 4. Deduplica entre fontes (id, idPncp, número+órgão), persiste em public.opportunities,
 *    atualiza public.connected_portals e registra resumo em public.audit_logs.
 */

import { supabaseClient } from '../src/services/cloud/supabaseClient.js';
import { PncpService, REALTIME_SERVICE_SEARCH_QUERIES } from '../src/services/pncp/pncpService.js';
import { ComprasGovLiveCollectorService } from '../src/services/comprasgov/comprasGovLiveCollectorService.js';
import { ComprasGovAdapter } from '../src/services/multisource/comprasGovAdapter.js';
import { PetronectLiveCollectorService } from '../src/services/petronect/petronectLiveCollectorService.js';
import { PetronectAdapter } from '../src/services/petronect/petronectAdapter.js';
import { OpportunityService } from '../src/services/opportunityService.js';
import { OpportunityRepository } from '../src/services/opportunityRepository.js';
import { isFeatureEnabled } from '../src/config/featureFlags.js';
import {
  buildOpportunitySourceRecord,
  recordOpportunityProvenance
} from '../src/services/v2/provenanceService.js';
import { createComprasGovOfficialAdapter } from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';
import { executeAdapterRun } from '../src/services/v2/ingestionRunnerContract.js';
import { persistSourceCursor } from '../src/services/v2/publicIngestionPipeline.js';

function configureSupabaseFromEnv() {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const envKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) {
    supabaseClient.saveConfig(envUrl, envKey);
  }
}

function buildNumberClientKey(item) {
  const num = String(item?.number || '').trim().toLowerCase();
  const cli = String(item?.client || '').trim().toLowerCase().slice(0, 40);
  if (!num || !cli) return null;
  return `${num}::${cli}`;
}

function mergePreservingHumanWork(existing, incoming) {
  if (!existing) return incoming;

  const hasHumanDecision = Boolean(existing.decision);
  const preserveStatus =
    hasHumanDecision ||
    (existing.status && !['Nova', 'Não analisada'].includes(existing.status));

  return {
    ...incoming,
    id: existing.id,
    idPncp: existing.idPncp || incoming.idPncp || null,
    pncpUrl: existing.pncpUrl || incoming.pncpUrl || null,
    clientCnpj: existing.clientCnpj || incoming.clientCnpj || '',
    status: preserveStatus ? existing.status : incoming.status,
    canonicalStatus: existing.canonicalStatus || incoming.canonicalStatus,
    decision: existing.decision ?? incoming.decision ?? null,
    decisionReason: existing.decisionReason ?? incoming.decisionReason ?? null,
    responsiblePerson: existing.responsiblePerson || incoming.responsiblePerson || null,
    internalNotes: existing.internalNotes || incoming.internalNotes || '',
    internalDeadline: existing.internalDeadline || incoming.internalDeadline || '',
    checklist:
      Array.isArray(existing.checklist) && existing.checklist.length > 0
        ? existing.checklist
        : (incoming.checklist || []),
    history:
      Array.isArray(existing.history) && existing.history.length > 0
        ? existing.history
        : (incoming.history || []),
    lastUpdated: new Date().toISOString()
  };
}

async function runCloudSweep() {
  const startedAt = Date.now();
  configureSupabaseFromEnv();

  console.log('[Vellia Cloud Sweep] Iniciando varredura multifonte 24/7 (PNCP + Compras.gov.br + Petronect)...');
  const conn = await supabaseClient.testConnection();
  if (!conn.success) {
    console.error('[Vellia Cloud Sweep] Falha ao conectar no Supabase:', conn.message);
    process.exit(1);
  }
  console.log(`[Vellia Cloud Sweep] Supabase online (${conn.latencyMs}ms).`);

  // 1. Carrega registros atuais da nuvem para deduplicação e preservação de decisões humanas
  const existingList = await supabaseClient.fetchOpportunities(500);
  const existingById = new Map();
  const existingByPncp = new Map();
  const existingByNumClient = new Map();

  const indexRecord = (item) => {
    if (!item) return;
    if (item.id) existingById.set(item.id, item);
    if (item.idPncp) existingByPncp.set(item.idPncp, item);
    const nc = buildNumberClientKey(item);
    if (nc) existingByNumClient.set(nc, item);
  };

  for (const item of existingList) indexRecord(item);
  console.log(`[Vellia Cloud Sweep] Base atual no Supabase: ${existingList.length} registros.`);

  // 2. Arquiva editais anteriormente abertos que venceram + recalcula daysLeft dos abertos
  const nowIso = new Date().toISOString();
  const toUpsertMap = new Map();
  let newlyArchived = 0;

  for (const item of existingList) {
    if (!item?.id) continue;
    if (OpportunityRepository.isDemoItem(item, { includeExpired: false })) continue;
    if (OpportunityRepository.isDiscardedItem(item)) continue;

    if (!item.isExpired && OpportunityRepository.isExpiredItem(item)) {
      newlyArchived++;
      toUpsertMap.set(item.id, {
        ...item,
        isExpired: true,
        archivedAt: item.archivedAt || nowIso,
        daysLeft: 0,
        canonicalStatus: 'Vencida',
        lastUpdated: nowIso
      });
    } else if (!item.isExpired && item.endDate) {
      const freshDays = OpportunityService.calculateDaysLeft(item.endDate);
      if (freshDays !== item.daysLeft) {
        toUpsertMap.set(item.id, {
          ...item,
          daysLeft: freshDays,
          lastUpdated: nowIso
        });
      }
    }
  }

  let newAdded = 0;
  let updatedExisting = 0;
  let skippedDiscarded = 0;

  const ingestCandidate = (enriched) => {
    if (!enriched) return false;
    if (OpportunityRepository.isDemoItem(enriched, { includeExpired: false })) return false;
    if (OpportunityRepository.isExpiredItem(enriched)) return false;

    const ncKey = buildNumberClientKey(enriched);
    const existing =
      existingById.get(enriched.id) ||
      (enriched.idPncp ? existingByPncp.get(enriched.idPncp) : null) ||
      (ncKey ? existingByNumClient.get(ncKey) : null);

    if (existing) {
      // Nunca ressuscita nem sobrescreve editais descartados pelo usuário
      if (OpportunityRepository.isDiscardedItem(existing)) {
        skippedDiscarded++;
        return false;
      }
      updatedExisting++;
      const merged = mergePreservingHumanWork(existing, enriched);
      merged.isExpired = false;
      toUpsertMap.set(merged.id, merged);
      indexRecord(merged);
      return true;
    }

    newAdded++;
    enriched.isExpired = false;
    toUpsertMap.set(enriched.id, enriched);
    indexRecord(enriched);
    return true;
  };

  const sourceStats = {
    pncp: { scanned: 0, status: 'OK' },
    comprasGov: { scanned: 0, status: 'OK' },
    petronect: { scanned: 0, status: 'OK' }
  };

  // 3A. Varredura PNCP Nacional (Prefeituras, SAAEs, Saneamento e órgãos gerais)
  try {
    const maxPerQuery = Number(process.env.SWEEP_MAX_PER_QUERY || 8);
    const rawPncpItems = await PncpService.sweepCompanyServicesRealTime({
      queries: REALTIME_SERVICE_SEARCH_QUERIES,
      maxPerQuery
    });
    sourceStats.pncp.scanned = rawPncpItems.length;
    for (const raw of rawPncpItems) {
      if (!raw) continue;
      const enriched = OpportunityService.enrichOpportunity(raw, 'Robô Cloud 24/7 (PNCP)');
      ingestCandidate(enriched);
    }
  } catch (err) {
    sourceStats.pncp.status = `AVISO: ${err.message}`;
    console.warn('[Vellia Cloud Sweep] Aviso no coletor PNCP:', err.message);
  }

  // 3B. Varredura Compras.gov.br (API Oficial Dados Abertos MGI server-side + fallback)
  let cgovOfficialRun = null;
  const cgovProvenanceCandidates = [];
  if (isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const cgovOfficialAdapter = createComprasGovOfficialAdapter();
      cgovOfficialRun = await executeAdapterRun('source-comprasgov', cgovOfficialAdapter, {
        triggerType: 'scheduled',
        timeoutMs: 20000,
        maxAttempts: 3,
        context: {
          lookbackDays: Number(process.env.SWEEP_LOOKBACK_DAYS || 3),
          codigoModalidade: 6,
          pagina: 1,
          tamanhoPagina: 50
        }
      });

      if (cgovOfficialRun.status === 'success' || cgovOfficialRun.status === 'partial') {
        sourceStats.comprasGov.scanned += cgovOfficialRun.totalRead;
        for (const item of cgovOfficialRun.items) {
          const enriched = OpportunityService.enrichOpportunity(item, 'API Oficial Compras.gov.br Dados Abertos');
          if (enriched && Number(enriched.score || 0) >= 40) {
            if (ingestCandidate(enriched)) {
              cgovProvenanceCandidates.push({ opp: enriched, raw: item });
            }
          }
        }
      } else {
        sourceStats.comprasGov.status = `AVISO_OFICIAL: ${cgovOfficialRun.errorMessage || cgovOfficialRun.errorCode}`;
      }
    } catch (err) {
      sourceStats.comprasGov.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep] Aviso na API oficial Compras.gov.br:', err.message);
    }
  }

  try {
    const rawCgovItems = await ComprasGovLiveCollectorService.collectLiveOpportunities();
    sourceStats.comprasGov.scanned += rawCgovItems.length;
    for (const raw of rawCgovItems) {
      if (!raw) continue;
      const dto = ComprasGovAdapter.toDTO(raw);
      const entity = ComprasGovAdapter.toEntity(dto);
      if (!entity) continue;
      const enriched = OpportunityService.enrichOpportunity(entity, 'Robô Cloud 24/7 (Compras.gov.br)');
      ingestCandidate(enriched);
    }
  } catch (err) {
    sourceStats.comprasGov.status = `AVISO: ${err.message}`;
    console.warn('[Vellia Cloud Sweep] Aviso no coletor Compras.gov.br:', err.message);
  }

  // 3C. Varredura Petronect (Grupo Petrobras / Transpetro)
  try {
    const rawPetroItems = await PetronectLiveCollectorService.collectLiveOpportunities();
    sourceStats.petronect.scanned = rawPetroItems.length;
    for (const raw of rawPetroItems) {
      if (!raw) continue;
      const dto = PetronectAdapter.toDTO(raw);
      const entity = PetronectAdapter.toEntity(dto);
      if (!entity) continue;
      entity.sourceOrigin = 'Robô Cloud 24/7 (Petronect)';
      ingestCandidate(entity);
    }
  } catch (err) {
    sourceStats.petronect.status = `AVISO: ${err.message}`;
    console.warn('[Vellia Cloud Sweep] Aviso no coletor Petronect:', err.message);
  }

  // 4. Persiste lote consolidado em public.opportunities
  const toUpsert = Array.from(toUpsertMap.values());
  if (toUpsert.length > 0) {
    const chunkSize = 40;
    for (let i = 0; i < toUpsert.length; i += chunkSize) {
      const chunk = toUpsert.slice(i, i + chunkSize);
      await supabaseClient.bulkUpsert(chunk);
    }
  }

  // 5. Atualiza timestamp da última varredura nos portais ativos em public.connected_portals
  try {
    const portals = await supabaseClient.fetchConnectedPortals();
    if (Array.isArray(portals) && portals.length > 0) {
      const brTime = new Date().toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'America/Sao_Paulo'
      });
      const updatedPortals = portals.map((p) =>
        p.isActive !== false
          ? {
              ...p,
              status: 'Conectado',
              lastSync: `Automático às ${brTime}`,
              lastSuccess: nowIso
            }
          : p
      );
      await supabaseClient.bulkUpsertConnectedPortals(updatedPortals);
    }
  } catch (err) {
    console.warn('[Vellia Cloud Sweep] Aviso ao atualizar timestamp dos portais:', err.message);
  }

  const finalList = await supabaseClient.fetchOpportunities(500);
  const openFinal = finalList.filter((o) => !o.isExpired && !OpportunityRepository.isDiscardedItem(o)).length;
  const discardedFinal = finalList.filter((o) => OpportunityRepository.isDiscardedItem(o)).length;
  const expiredFinal = finalList.filter((o) => o.isExpired).length;
  const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  const summary = {
    status: 'OK',
    durationSec: Number(durationSec),
    sources: sourceStats,
    newAdded,
    updatedExisting,
    skippedDiscarded,
    newlyArchived,
    upsertedBatch: toUpsert.length,
    supabaseOpenActive: openFinal,
    supabaseDiscarded: discardedFinal,
    supabaseExpiredTotal: expiredFinal,
    supabaseGrandTotal: finalList.length
  };

  // 6. Registra telemetria V2 em public.source_runs e proveniência em public.opportunity_sources (se migração 001 já estiver aplicada)
  try {
    const provenanceRecords = [];
    for (const item of toUpsert.slice(0, 120)) {
      const rec = await buildOpportunitySourceRecord(item, 'source-pncp', {
        fetchedAt: nowIso
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of cgovProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-comprasgov', {
        externalId: entry.raw?.externalId || entry.raw?.idCompra || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.pncpUrl || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: entry.raw?.rawPayload || entry.raw
      });
      if (rec) provenanceRecords.push(rec);
    }

    const provResult = await recordOpportunityProvenance(provenanceRecords, {
      client: supabaseClient
    });

    if (cgovOfficialRun) {
      await fetch(`${supabaseClient.config.url}/rest/v1/source_runs`, {
        method: 'POST',
        headers: supabaseClient.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify({
          run_key: cgovOfficialRun.runKey,
          source_id: 'source-comprasgov',
          trigger_type: 'scheduled',
          started_at: cgovOfficialRun.startedAt,
          finished_at: cgovOfficialRun.finishedAt,
          duration_ms: cgovOfficialRun.durationMs,
          status: cgovOfficialRun.status,
          cursor_in: cgovOfficialRun.cursorIn,
          cursor_out: cgovOfficialRun.cursorOut,
          total_read: cgovOfficialRun.totalRead,
          new_count: cgovProvenanceCandidates.length,
          updated_count: 0,
          duplicate_count: Math.max(0, cgovOfficialRun.totalRead - cgovProvenanceCandidates.length),
          rejected_count: cgovOfficialRun.rejectedCount,
          error_code: cgovOfficialRun.errorCode,
          error_message: cgovOfficialRun.errorMessage,
          warnings: cgovOfficialRun.warnings
        })
      }).catch(() => {});

      await persistSourceCursor(
        {
          sourceId: 'source-comprasgov',
          scopeKey: 'cloud_sweep_mod6',
          cursorValue: cgovOfficialRun.cursorOut,
          lastRunKey: cgovOfficialRun.runKey,
          lastStatus: cgovOfficialRun.status,
          lastErrorCode: cgovOfficialRun.errorCode,
          lastErrorMessage: cgovOfficialRun.errorMessage
        },
        { client: supabaseClient }
      ).catch(() => {});
    }

    const runPayload = {
      run_key: `cloud-sweep:${startedAt}`,
      source_id: 'source-pncp',
      trigger_type: 'scheduled',
      started_at: new Date(startedAt).toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - startedAt,
      status:
        sourceStats.pncp.status === 'OK'
          ? 'success'
          : 'partial',
      total_read:
        sourceStats.pncp.scanned + sourceStats.comprasGov.scanned + sourceStats.petronect.scanned,
      new_count: newAdded,
      updated_count: updatedExisting,
      duplicate_count: updatedExisting,
      rejected_count: skippedDiscarded,
      error_code: sourceStats.pncp.status === 'OK' ? null : 'PARTIAL_SWEEP_WARNING',
      error_message: sourceStats.pncp.status === 'OK' ? null : sourceStats.pncp.status,
      metadata: {
        sources: sourceStats,
        provenancePersisted: provResult.persisted,
        provenanceCount: provResult.count
      }
    };

    const runRes = await fetch(`${supabaseClient.config.url}/rest/v1/source_runs`, {
      method: 'POST',
      headers: supabaseClient.getHeaders({
        Prefer: 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(runPayload)
    });

    if (runRes.ok) {
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-pncp`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({
          last_success_at: nowIso,
          last_error_message: null
        })
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[Vellia Cloud Sweep] Telemetria V2 opcional ignorada:', err.message);
  }

  // 7. Registra evento único resumido na Trilha de Auditoria (aba Robôs & Varreduras)
  await supabaseClient
    .insertAuditLog({
      userName: 'Vellia Agent Multifonte',
      module: 'Ingestão Multifonte',
      action: 'Varredura Cloud 24/7 Concluída',
      object: `PNCP (${sourceStats.pncp.scanned}) • Compras.gov (${sourceStats.comprasGov.scanned}) • Petronect (${sourceStats.petronect.scanned})`,
      diffAfter: summary,
      result: 'SUCESSO'
    })
    .catch(() => {});

  console.log(JSON.stringify(summary, null, 2));
}

runCloudSweep().catch((err) => {
  console.error('[Vellia Cloud Sweep] Erro fatal:', err);
  process.exit(1);
});
