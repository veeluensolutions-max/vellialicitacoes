#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES — ROBÔ DE VARREDURA AUTOMÁTICA 24/7 (CLOUD SWEEP -> SUPABASE)
 * Executa em Node.js puro (GitHub Actions ou cron em servidor) sem depender do navegador aberto.
 *
 * Responsabilidades:
 * 1. Lê a base atual em public.opportunities no Supabase (preservando decisões GO/NO-GO, responsável, checklist e observações).
 * 2. Arquiva automaticamente editais cujo prazo de encerramento já venceu.
 * 3. Varre a API oficial do PNCP em tempo real para todos os serviços da Veeluen Solutions e Excelência Ambiental
 *    (incluindo Prefeituras/SAAEs e Companhias Estaduais de Saneamento).
 * 4. Atualiza public.opportunities e registra a última varredura em public.connected_portals.
 */

import { supabaseClient } from '../src/services/cloud/supabaseClient.js';
import { PncpService, REALTIME_SERVICE_SEARCH_QUERIES } from '../src/services/pncp/pncpService.js';
import { OpportunityService } from '../src/services/opportunityService.js';
import { OpportunityRepository } from '../src/services/opportunityRepository.js';

function configureSupabaseFromEnv() {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const envKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) {
    supabaseClient.saveConfig(envUrl, envKey);
  }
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

  console.log('[Vellia Cloud Sweep] Iniciando varredura automática 24/7...');
  const conn = await supabaseClient.testConnection();
  if (!conn.success) {
    console.error('[Vellia Cloud Sweep] Falha ao conectar no Supabase:', conn.message);
    process.exit(1);
  }
  console.log(`[Vellia Cloud Sweep] Supabase online (${conn.latencyMs}ms).`);

  // 1. Carrega registros atuais da nuvem
  const existingList = await supabaseClient.fetchOpportunities(500);
  const existingById = new Map();
  const existingByPncp = new Map();
  for (const item of existingList) {
    if (item?.id) existingById.set(item.id, item);
    if (item?.idPncp) existingByPncp.set(item.idPncp, item);
  }
  console.log(`[Vellia Cloud Sweep] Base atual no Supabase: ${existingList.length} registros.`);

  // 2. Arquiva editais anteriormente abertos que venceram + recalcula daysLeft dos abertos
  const nowIso = new Date().toISOString();
  const toUpsertMap = new Map();
  let newlyArchived = 0;

  for (const item of existingList) {
    if (!item?.id) continue;
    if (OpportunityRepository.isDemoItem(item, { includeExpired: false })) continue;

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

  // 3. Varredura em tempo real dos editais abertos no PNCP
  const maxPerQuery = Number(process.env.SWEEP_MAX_PER_QUERY || 8);
  const rawOpenItems = await PncpService.sweepCompanyServicesRealTime({
    queries: REALTIME_SERVICE_SEARCH_QUERIES,
    maxPerQuery
  });

  let newAdded = 0;
  let updatedExisting = 0;

  for (const raw of rawOpenItems) {
    if (!raw) continue;
    const enriched = OpportunityService.enrichOpportunity(raw, 'Robô Cloud 24/7 (PNCP)');
    if (!enriched) continue;
    if (OpportunityRepository.isDemoItem(enriched, { includeExpired: false })) continue;
    if (OpportunityRepository.isExpiredItem(enriched)) continue;

    const existing =
      existingById.get(enriched.id) ||
      (enriched.idPncp ? existingByPncp.get(enriched.idPncp) : null);

    if (existing) {
      updatedExisting++;
      const merged = mergePreservingHumanWork(existing, enriched);
      merged.isExpired = false;
      toUpsertMap.set(merged.id, merged);
    } else {
      newAdded++;
      enriched.isExpired = false;
      toUpsertMap.set(enriched.id, enriched);
    }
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
  const openFinal = finalList.filter((o) => !o.isExpired).length;
  const expiredFinal = finalList.filter((o) => o.isExpired).length;
  const durationSec = ((Date.now() - startedAt) / 1000).toFixed(1);

  console.log(
    JSON.stringify(
      {
        status: 'OK',
        durationSec: Number(durationSec),
        scannedOpenFromPncp: rawOpenItems.length,
        newAdded,
        updatedExisting,
        newlyArchived,
        upsertedBatch: toUpsert.length,
        supabaseOpenTotal: openFinal,
        supabaseExpiredTotal: expiredFinal,
        supabaseGrandTotal: finalList.length
      },
      null,
      2
    )
  );
}

runCloudSweep().catch((err) => {
  console.error('[Vellia Cloud Sweep] Erro fatal:', err);
  process.exit(1);
});
