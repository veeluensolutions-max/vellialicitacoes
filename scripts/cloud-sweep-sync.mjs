#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — ROBÔ DE VARREDURA SERVER-SIDE 24/7 (CLOUD SWEEP -> SUPABASE)
 * Executa em Node.js puro (GitHub Actions ou cron em servidor) sem depender do navegador.
 *
 * Evolução V2:
 * 1. Suporta DRY_RUN=true para simulação segura 100% read-only (zero gravação no Supabase).
 * 2. Coleta exclusivamente de APIs públicas oficiais validadas (PNCP + Compras.gov.br Dados Abertos server-only).
 *    (O filtro Petrobras/Transpetro opera via PNCP oficial, sem scraping proibido.)
 * 3. Aplica qualificação explicável V2 (Fase 3: negativos contextuais + anti-prompt injection) e
 *    deduplicação conservadora preservando integralmente decisões humanas (GO/NO-GO, responsável, checklist).
 * 4. Opcionalmente coleta Atas (ARP) oficiais no Compras.gov.br server-side (SWEEP_FUTURE_RADAR=true)
 *    para alimentar o Radar de Contratações Futuras (Fase 4) quando a migração 004 estiver aplicada.
 * 5. Registra telemetria em source_runs, cursores em source_cursors, proveniência em opportunity_sources
 *    e auditoria com redação automática de segredos (Fase 7) — degradando suavemente se tabelas V2
 *    ainda não tiverem sido migradas no Supabase.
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
  buildCanonicalKey,
  buildOpportunitySourceRecord,
  computePayloadHash,
  recordOpportunityProvenance
} from '../src/services/v2/provenanceService.js';
import { createPncpOfficialAdapter } from '../src/services/v2/adapters/pncpOfficialAdapter.js';
import {
  createComprasGovOfficialAdapter,
  COMPRASGOV_DEFAULT_ACTIVE_MODALIDADES
} from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';
import {
  createDadosPbOfficialAdapter,
  DADOS_PB_DEFAULT_SEARCH_TERMS,
  DADOS_PB_STRATEGIC_ORGS
} from '../src/services/v2/adapters/dadosPbOfficialAdapter.js';
import {
  createTcePeOfficialAdapter,
  TCE_PE_OFFICIAL_CONFIG,
  TCE_PE_STRATEGIC_UNITS
} from '../src/services/v2/adapters/tcePeOfficialAdapter.js';
import { createTcePiOfficialAdapter } from '../src/services/v2/adapters/tcePiOfficialAdapter.js';
import {
  createTcmBaOfficialAdapter,
  TCM_BA_STRATEGIC_UNITS
} from '../src/services/v2/adapters/tcmBaOfficialAdapter.js';
import {
  createQueridoDiarioOfficialAdapter,
  QUERIDO_DIARIO_NORTHEAST_UFS
} from '../src/services/v2/adapters/queridoDiarioOfficialAdapter.js';
import {
  createComprasGovArpAdapter,
  createComprasGovContractsAdapter,
  createComprasGovPgcAdapter,
  createDadosPbContractsAdapter,
  createDadosPbAtasAdapter,
  createDadosPbPcaAdapter,
  createTcePeInstrumentsAdapter,
  createTceCeContractsAdapter,
  createTcePiContractsAdapter,
  FUTURE_ENTITY_TYPE,
  COMPRASGOV_STRATEGIC_CONTRACT_ORGS,
  COMPRASGOV_PCA_ENVIRONMENTAL_CATSER_GROUPS,
  DADOS_PB_STRATEGIC_CONTRACT_ORGS,
  TCE_CE_STRATEGIC_MUNICIPALITIES
} from '../src/services/v2/adapters/futureRadarAdapters.js';
import {
  persistSourceCursor,
  loadSourceCursor,
  computeOverlappingWindow,
  runPublicIngestionPipeline
} from '../src/services/v2/publicIngestionPipeline.js';
import { qualifyOpportunitySync } from '../src/services/v2/qualificationEngineV2.js';

const NON_CONFORMING_SERVICES = new Set([
  'Serviço Não Conforme',
  'Serviço Não Identificado (Dados Insuficientes)'
]);

export function isQualifiedForRadar(enriched, minScore = 45) {
  if (!enriched) return false;
  const score = Number(enriched.score || 0);
  if (score < minScore) return false;
  const primaryService = String(enriched.primaryService || '').trim();
  if (!primaryService || NON_CONFORMING_SERVICES.has(primaryService)) return false;
  return true;
}
import { redactSecretsFromObject } from '../src/services/v2/securityGuardService.js';
import {
  isSupabaseQuotaBlocked,
  writeGithubStepSummary,
  buildQuotaBlockedSummary,
  emitGithubWarning
} from './lib/supabaseQuotaGuard.mjs';

function configureSupabaseFromEnv() {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || supabaseClient.config?.url;
  const envKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) {
    supabaseClient.saveConfig(envUrl, envKey, { persistToBrowser: false });
  }
}

export function buildNumberClientKey(item) {
  const num = String(item?.number || '').trim().toLowerCase();
  const cli = String(item?.client || '').trim().toLowerCase().slice(0, 40);
  if (!num || !cli) return null;
  return `${num}::${cli}`;
}

export function createConsecutiveFailureBreaker(maxConsecutiveFailures = 3) {
  const limit = Math.max(1, Number(maxConsecutiveFailures) || 3);
  let consecutiveFailures = 0;
  let totalFailures = 0;
  let opened = false;

  return {
    recordSuccess() {
      consecutiveFailures = 0;
    },
    recordFailure() {
      consecutiveFailures += 1;
      totalFailures += 1;
      if (consecutiveFailures >= limit) {
        opened = true;
      }
      return opened;
    },
    isOpen() {
      return opened;
    },
    getStats() {
      return {
        consecutiveFailures,
        totalFailures,
        maxConsecutiveFailures: limit,
        opened
      };
    }
  };
}

export function mergePreservingHumanWork(existing, incoming) {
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

/**
 * Aplica qualificação V2 explicável sem alterar decisões humanas existentes.
 */
export function attachV2QualificationMetadata(opp) {
  if (!opp) return { opp, qualification: null };
  try {
    const qualification = qualifyOpportunitySync({
      id: opp.id,
      object: `${opp.title || ''} ${opp.object || ''}`,
      client: opp.client,
      state: opp.state || 'BR',
      daysLeft: opp.daysLeft,
      estimatedValue: opp.estimatedValue,
      hasDocuments: Boolean(opp.pncpUrl || opp.url)
    });
    return {
      opp: {
        ...opp,
        canonicalKey: opp.canonicalKey || buildCanonicalKey(opp)
      },
      qualification
    };
  } catch {
    return { opp, qualification: null };
  }
}

async function postOptionalV2Table(table, rows, { onConflict = null } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return { ok: true, count: 0 };
  const qs = onConflict ? `?on_conflict=${encodeURIComponent(onConflict)}` : '';
  const res = await fetch(`${supabaseClient.config.url}/rest/v1/${table}${qs}`, {
    method: 'POST',
    headers: supabaseClient.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
    body: JSON.stringify(rows)
  });
  if (res.status === 404) {
    return { ok: false, migrationPending: true, count: 0 };
  }
  return { ok: res.ok, status: res.status, count: res.ok ? rows.length : 0 };
}

export async function runCloudSweep() {
  const startedAt = Date.now();
  const dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  const includeFutureArp = String(process.env.SWEEP_FUTURE_RADAR || 'true').toLowerCase() !== 'false';
  const includeFutureContracts =
    String(process.env.SWEEP_FUTURE_CONTRACTS ?? (includeFutureArp ? 'true' : 'false')).toLowerCase() !== 'false';
  const includeFuturePca =
    String(process.env.SWEEP_FUTURE_PCA ?? (includeFutureArp ? 'true' : 'false')).toLowerCase() !== 'false';
  const includeDadosPb = String(process.env.SWEEP_ENABLE_DADOS_PB || 'true').toLowerCase() !== 'false';
  const includeTcePe = String(process.env.SWEEP_ENABLE_TCE_PE || 'true').toLowerCase() !== 'false';
  const includeTceCe = String(process.env.SWEEP_ENABLE_TCE_CE || 'true').toLowerCase() !== 'false';
  const includeTcePi = String(process.env.SWEEP_ENABLE_TCE_PI || 'true').toLowerCase() !== 'false';
  const includeTcmBa = String(process.env.SWEEP_ENABLE_TCM_BA || 'true').toLowerCase() !== 'false';
  const includeQueridoDiario =
    String(process.env.SWEEP_ENABLE_QUERIDO_DIARIO || 'true').toLowerCase() !== 'false';
  configureSupabaseFromEnv();

  console.log(
    `[Vellia Cloud Sweep V2] Iniciando varredura oficial server-side (dryRun=${dryRun}, dadosPb=${includeDadosPb}, tcePe=${includeTcePe}, tceCe=${includeTceCe}, tcePi=${includeTcePi}, tcmBa=${includeTcmBa}, queridoDiario=${includeQueridoDiario}, futureArp=${includeFutureArp}, futureContracts=${includeFutureContracts}, futurePca=${includeFuturePca})...`
  );
  const conn = await supabaseClient.testConnection();
  let supabaseOfflineDryRun = false;
  if (!conn.success) {
    if (dryRun) {
      supabaseOfflineDryRun = true;
      console.warn(
        '[Vellia Cloud Sweep V2] Aviso (DRY_RUN): Supabase indisponível (' +
        conn.message +
        '). Prosseguindo com simulação das APIs oficiais sem base prévia.'
      );
    } else if (
      isSupabaseQuotaBlocked(conn) &&
      String(process.env.SWEEP_FAIL_ON_SUPABASE_QUOTA || '').toLowerCase() !== 'true'
    ) {
      console.warn(
        '[Vellia Cloud Sweep V2] Supabase bloqueado por cota (HTTP 402). Varredura adiada sem gravação para evitar falhas recorrentes.'
      );
      emitGithubWarning('Supabase HTTP 402', conn.message);
      writeGithubStepSummary(
        buildQuotaBlockedSummary({
          workflowLabel: 'Captura Automática Oficial 24/7 (8 APIs)',
          message: conn.message,
          extraLines: [
            '- APIs oficiais configuradas: PNCP, Compras.gov.br, Dados Abertos PB, TCE-PE, TCE-CE, TCE-PI, TCM-BA, Querido Diário'
          ]
        })
      );
      const out = {
        status: 'SKIPPED_SUPABASE_QUOTA',
        supabaseStatus: conn.status || 402,
        message: conn.message,
        durationSec: Number(((Date.now() - startedAt) / 1000).toFixed(2))
      };
      console.log(JSON.stringify(out, null, 2));
      return out;
    } else {
      console.error('[Vellia Cloud Sweep V2] Falha ao conectar no Supabase:', conn.message);
      process.exit(1);
    }
  } else {
    console.log(`[Vellia Cloud Sweep V2] Supabase online (${conn.latencyMs}ms).`);
  }

  // 1. Carrega apenas editais ativos atuais da nuvem para deduplicação e preservação de decisões humanas (economia Free-Tier)
  const existingList = supabaseOfflineDryRun
    ? []
    : await supabaseClient.fetchOpportunities(250, { onlyActive: true });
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
  console.log(`[Vellia Cloud Sweep V2] Base atual no Supabase: ${existingList.length} registros.`);

  // 2. Arquiva editais anteriormente abertos que venceram + recalcula daysLeft dos abertos
  const nowIso = new Date().toISOString();
  const toUpsertMap = new Map();
  const v2QualificationByOppId = new Map();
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
  let v2HighAdherenceCount = 0;

  const ingestCandidate = (enriched) => {
    if (!enriched) return false;
    if (OpportunityRepository.isDemoItem(enriched, { includeExpired: false })) return false;
    if (OpportunityRepository.isExpiredItem(enriched)) return false;

    const { opp: enrichedWithKey, qualification } = attachV2QualificationMetadata(enriched);
    const ncKey = buildNumberClientKey(enrichedWithKey);
    const existing =
      existingById.get(enrichedWithKey.id) ||
      (enrichedWithKey.idPncp ? existingByPncp.get(enrichedWithKey.idPncp) : null) ||
      (ncKey ? existingByNumClient.get(ncKey) : null);

    if (existing) {
      if (OpportunityRepository.isDiscardedItem(existing)) {
        skippedDiscarded++;
        return false;
      }
      updatedExisting++;
      const merged = mergePreservingHumanWork(existing, enrichedWithKey);
      merged.isExpired = false;
      toUpsertMap.set(merged.id, merged);
      if (qualification) v2QualificationByOppId.set(merged.id, qualification);
      indexRecord(merged);
      return true;
    }

    newAdded++;
    enrichedWithKey.isExpired = false;
    if ((qualification?.primary?.score || 0) >= 80) v2HighAdherenceCount++;
    toUpsertMap.set(enrichedWithKey.id, enrichedWithKey);
    if (qualification) v2QualificationByOppId.set(enrichedWithKey.id, qualification);
    indexRecord(enrichedWithKey);
    return true;
  };

  const sourceStats = {
    pncp: { scanned: 0, officialApiRead: 0, status: 'OK' },
    comprasGov: { scanned: 0, officialApiRead: 0, modalities: {}, termMatches: 0, status: 'OK' },
    dadosPb: {
      scanned: 0,
      officialApiRead: 0,
      withoutPncp: 0,
      termMatches: 0,
      orgMatches: 0,
      status: includeDadosPb ? 'OK' : 'SKIPPED'
    },
    tcePe: {
      scanned: 0,
      officialApiRead: 0,
      estatais13303Read: 0,
      dailyRead: 0,
      status: includeTcePe ? 'OK' : 'SKIPPED'
    },
    tcePi: {
      scanned: 0,
      officialApiRead: 0,
      status: includeTcePi ? 'OK' : 'SKIPPED'
    },
    tcmBa: {
      scanned: 0,
      officialApiRead: 0,
      unitsChecked: 0,
      status: includeTcmBa ? 'OK' : 'SKIPPED'
    },
    queridoDiario: {
      scanned: 0,
      officialApiRead: 0,
      status: includeQueridoDiario ? 'OK' : 'SKIPPED'
    },
    pncpPetrobrasFilter: { scanned: 0, status: 'OK' },
    futureArp: { scanned: 0, relevant: 0, pbScanned: 0, peScanned: 0, status: includeFutureArp ? 'OK' : 'SKIPPED' },
    futureContracts: { scanned: 0, relevant: 0, orgsChecked: 0, pbScanned: 0, peScanned: 0, ceScanned: 0, piScanned: 0, status: includeFutureContracts ? 'OK' : 'SKIPPED' },
    futurePca: { scanned: 0, relevant: 0, groupsChecked: 0, pbScanned: 0, status: includeFuturePca ? 'OK' : 'SKIPPED' }
  };
  const skipLegacySearch = String(process.env.SWEEP_SKIP_LEGACY_SEARCH || '').toLowerCase() === 'true';

  // 3A-0. API Oficial PNCP Consulta v1 (OpenAPI 3.1.0, janela sobreposta + paginação retomável)
  let pncpOfficialRun = null;
  const pncpProvenanceCandidates = [];
  const sweepLookbackDays = Number(process.env.SWEEP_LOOKBACK_DAYS || 3);
  const sweepOverlapDays = Number(process.env.SWEEP_OVERLAP_DAYS || 1);
  const sweepMaxPages = Math.max(1, Math.min(5, Number(process.env.SWEEP_MAX_PAGES || 2)));

  if (isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const pncpOfficialAdapter = createPncpOfficialAdapter();
      const prevPncpCursor = dryRun
        ? { found: false, cursorValue: null }
        : await loadSourceCursor('source-pncp', 'cloud_sweep_mod6');
      const pncpWindow = computeOverlappingWindow({
        lastCursor: prevPncpCursor.cursorValue,
        lookbackDays: sweepLookbackDays,
        overlapDays: sweepOverlapDays
      });

      const pncpPipe = await runPublicIngestionPipeline(
        [
          {
            sourceId: 'source-pncp',
            adapter: pncpOfficialAdapter,
            scopeKey: 'cloud_sweep_mod6',
            cursorIn: null,
            maxPages: sweepMaxPages,
            timeoutMs: 25000,
            maxAttempts: 2,
            context: {
              dataInicial: pncpWindow.startDate,
              dataFinal: pncpWindow.endDate,
              endpointMode: 'publicacao',
              codigoModalidadeContratacao: 6,
              pagina: 1,
              tamanhoPagina: 50
            }
          }
        ],
        { persistToCloud: false, triggerType: dryRun ? 'test' : 'scheduled' }
      );
      pncpOfficialRun = pncpPipe.runs[0] || null;
      if (pncpOfficialRun && (pncpOfficialRun.status === 'success' || pncpOfficialRun.status === 'partial')) {
        sourceStats.pncp.officialApiRead = pncpOfficialRun.totalRead;
        sourceStats.pncp.scanned += pncpOfficialRun.totalRead;
        for (const item of pncpPipe.opportunities) {
          const enriched = OpportunityService.enrichOpportunity(item, 'API Oficial PNCP Consulta v1');
          if (isQualifiedForRadar(enriched)) {
            if (ingestCandidate(enriched)) {
              pncpProvenanceCandidates.push({ opp: enriched, raw: item });
            }
          }
        }
      } else if (pncpOfficialRun) {
        sourceStats.pncp.status = `AVISO_OFICIAL: ${pncpOfficialRun.errorMessage || pncpOfficialRun.errorCode}`;
      }
    } catch (err) {
      sourceStats.pncp.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial PNCP v1:', err.message);
    }
  }

  // 3A. Varredura PNCP Nacional complementar por termos de serviço
  if (!skipLegacySearch) {
    try {
      const maxPerQuery = Number(process.env.SWEEP_MAX_PER_QUERY || 8);
      const rawPncpItems = await PncpService.sweepCompanyServicesRealTime({
        queries: REALTIME_SERVICE_SEARCH_QUERIES,
        maxPerQuery,
        maxConsecutiveErrors: Number(process.env.SWEEP_PNCP_MAX_CONSECUTIVE_ERRORS || 4),
        maxAttempts: Number(process.env.SWEEP_PNCP_MAX_ATTEMPTS || 2),
        timeoutMs: Number(process.env.SWEEP_PNCP_TIMEOUT_MS || 10000)
      });
      sourceStats.pncp.scanned += rawPncpItems.length;
      for (const raw of rawPncpItems) {
        if (!raw) continue;
        const enriched = OpportunityService.enrichOpportunity(raw, 'Robô Cloud V2 (PNCP Oficial)');
        if (ingestCandidate(enriched)) {
          pncpProvenanceCandidates.push({ opp: enriched, raw });
        }
      }
    } catch (err) {
      sourceStats.pncp.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no coletor PNCP:', err.message);
    }
  }

  // 3B. Varredura Compras.gov.br (API Oficial Dados Abertos MGI server-side — multi-modalidade SIASG 5/3/6 + busca objetoCompra)
  const cgovOfficialRuns = [];
  const cgovProvenanceCandidates = [];
  if (isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const cgovOfficialAdapter = createComprasGovOfficialAdapter();
      const rawModEnv = String(process.env.SWEEP_CGOV_MODALIDADES || '').trim();
      const parsedMods = rawModEnv
        ? rawModEnv
          .split(',')
          .map((v) => Number(v.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
        : [];
      const activeModalities = parsedMods.length > 0 ? parsedMods : [...COMPRASGOV_DEFAULT_ACTIVE_MODALIDADES];

      const tasks = [];
      for (const modCode of activeModalities) {
        const scopeKey = `cloud_sweep_mod${modCode}`;
        const prevCgovCursor = dryRun
          ? { found: false, cursorValue: null }
          : await loadSourceCursor('source-comprasgov', scopeKey);
        const cgovWindow = computeOverlappingWindow({
          lastCursor: prevCgovCursor.cursorValue,
          lookbackDays: sweepLookbackDays,
          overlapDays: sweepOverlapDays
        });
        tasks.push({
          sourceId: 'source-comprasgov',
          adapter: cgovOfficialAdapter,
          scopeKey,
          cursorIn: null,
          maxPages: sweepMaxPages,
          timeoutMs: 25000,
          maxAttempts: 2,
          context: {
            dataPublicacaoPncpInicial: cgovWindow.startDate,
            dataPublicacaoPncpFinal: cgovWindow.endDate,
            codigoModalidade: modCode,
            contratacaoExcluida: false,
            pagina: 1,
            tamanhoPagina: 50
          }
        });
      }

      const cgovPipe = await runPublicIngestionPipeline(tasks, {
        persistToCloud: false,
        triggerType: dryRun ? 'test' : 'scheduled'
      });

      const modWarnings = [];
      (cgovPipe.runs || []).forEach((run, idx) => {
        const modKey = run.scopeKey || tasks[idx]?.scopeKey || `cloud_sweep_idx${idx}`;
        cgovOfficialRuns.push({ ...run, scopeKey: modKey });
        sourceStats.comprasGov.modalities[modKey] = {
          status: run.status,
          read: run.totalRead || 0
        };
        if (run.status === 'success' || run.status === 'partial') {
          sourceStats.comprasGov.officialApiRead += run.totalRead || 0;
          sourceStats.comprasGov.scanned += run.totalRead || 0;
        } else {
          modWarnings.push(`${modKey}:${run.errorCode || run.errorMessage}`);
        }
      });

      for (const item of cgovPipe.opportunities || []) {
        const enriched = OpportunityService.enrichOpportunity(item, 'API Oficial Compras.gov.br Dados Abertos');
        if (enriched && Number(enriched.score || 0) >= 40) {
          if (ingestCandidate(enriched)) {
            cgovProvenanceCandidates.push({ opp: enriched, raw: item });
          }
        }
      }

      // Busca focalizada por objetoCompra no Compras.gov.br (amplia cobertura e garante resiliência se PNCP oscilar)
      const enableTermSearch = String(process.env.SWEEP_CGOV_TERM_SEARCH || 'true').toLowerCase() !== 'false';
      if (enableTermSearch) {
        const defaultTerms = ['saneamento', 'efluentes', 'hidrojateamento', 'esgoto', 'ruido', 'caldeira', 'emissoes'];
        const envTerms = String(process.env.SWEEP_CGOV_SEARCH_TERMS || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        const terms = envTerms.length > 0 ? envTerms : defaultTerms;
        const termLookbackDays = Math.max(sweepLookbackDays, Number(process.env.SWEEP_CGOV_TERM_LOOKBACK_DAYS || 14));
        const termWindow = computeOverlappingWindow({
          lastCursor: null,
          lookbackDays: termLookbackDays,
          overlapDays: 0
        });
        const termMods = activeModalities.includes(5) ? [5, ...(activeModalities.includes(3) ? [3] : [])] : [activeModalities[0]];

        for (const modCode of termMods) {
          for (const term of terms) {
            try {
              const res = await cgovOfficialAdapter.discover(null, {
                dataPublicacaoPncpInicial: termWindow.startDate,
                dataPublicacaoPncpFinal: termWindow.endDate,
                codigoModalidade: modCode,
                objetoCompra: term,
                contratacaoExcluida: false,
                pagina: 1,
                tamanhoPagina: 25,
                signal: AbortSignal.timeout(9000)
              });
              const rows = Array.isArray(res?.items) ? res.items : [];
              sourceStats.comprasGov.scanned += rows.length;
              for (const item of rows) {
                const enriched = OpportunityService.enrichOpportunity(
                  item,
                  `API Oficial Compras.gov.br (termo: ${term})`
                );
                if (isQualifiedForRadar(enriched)) {
                  if (ingestCandidate(enriched)) {
                    sourceStats.comprasGov.termMatches += 1;
                    cgovProvenanceCandidates.push({ opp: enriched, raw: item });
                  }
                }
              }
            } catch {
              // Timeout individual em termo amplo não interrompe as demais consultas
            }
          }
        }
      }

      if (modWarnings.length > 0 && sourceStats.comprasGov.officialApiRead === 0) {
        sourceStats.comprasGov.status = `AVISO_OFICIAL: ${modWarnings.join('; ')}`;
      }
    } catch (err) {
      sourceStats.comprasGov.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial Compras.gov.br:', err.message);
    }
  }

  // 3B-2. Varredura Dados Abertos PB / CODATA (Swagger 2.0 oficial, server-only, ~41% fora do PNCP)
  let dadosPbOfficialRun = null;
  const dadosPbProvenanceCandidates = [];
  if (includeDadosPb && isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const pbAdapter = createDadosPbOfficialAdapter();
      const pbYear = Number(process.env.SWEEP_PB_YEAR || new Date().getUTCFullYear());
      const pbMaxPages = Math.max(1, Math.min(3, Number(process.env.SWEEP_PB_MAX_PAGES || sweepMaxPages)));
      const pbSeenIds = new Set();
      const isPbClosedSituation = (sit) =>
        /(encerrad|cancelad|revogad|anulad|homologad|adjudicad|fracassad|desert)/i.test(String(sit || ''));

      const processPbItem = (item, originLabel, bucket = 'page') => {
        if (!item?.externalId || pbSeenIds.has(item.externalId)) return;
        pbSeenIds.add(item.externalId);
        if (!item.hasPncpLink) sourceStats.dadosPb.withoutPncp += 1;
        if (isPbClosedSituation(item.situation)) return;
        const enriched = OpportunityService.enrichOpportunity(item, originLabel);
        if (enriched && Number(enriched.score || 0) >= 40) {
          if (ingestCandidate(enriched)) {
            if (bucket === 'term') sourceStats.dadosPb.termMatches += 1;
            if (bucket === 'org') sourceStats.dadosPb.orgMatches += 1;
            dadosPbProvenanceCandidates.push({ opp: enriched, raw: item });
          }
        }
      };

      const pbPipe = await runPublicIngestionPipeline(
        [
          {
            sourceId: 'source-portal-estadual-pb',
            adapter: pbAdapter,
            scopeKey: 'cloud_sweep_pb_ano',
            cursorIn: null,
            maxPages: pbMaxPages,
            timeoutMs: 15000,
            maxAttempts: 2,
            context: { ano: pbYear, page: 1, perPage: 100 }
          }
        ],
        { persistToCloud: false, triggerType: dryRun ? 'test' : 'scheduled' }
      );
      dadosPbOfficialRun = pbPipe.runs[0] || null;
      if (dadosPbOfficialRun && (dadosPbOfficialRun.status === 'success' || dadosPbOfficialRun.status === 'partial')) {
        sourceStats.dadosPb.officialApiRead = dadosPbOfficialRun.totalRead || 0;
        sourceStats.dadosPb.scanned += dadosPbOfficialRun.totalRead || 0;
        for (const item of pbPipe.opportunities || []) {
          processPbItem(item, 'API Oficial Dados Abertos PB (CODATA)', 'page');
        }
      } else if (dadosPbOfficialRun) {
        sourceStats.dadosPb.status = `AVISO_OFICIAL: ${dadosPbOfficialRun.errorMessage || dadosPbOfficialRun.errorCode}`;
      }

      // Buscas focalizadas por termo (objeto) e órgãos P1 (DOCAS, AGUA, MEIO AMBIENTE, CAGEPA) — ~60ms cada
      for (const term of DADOS_PB_DEFAULT_SEARCH_TERMS) {
        try {
          const res = await pbAdapter.discover(null, {
            ano: pbYear,
            objeto: term,
            page: 1,
            perPage: 25,
            signal: AbortSignal.timeout(8000)
          });
          const rows = Array.isArray(res?.items) ? res.items : [];
          sourceStats.dadosPb.scanned += rows.length;
          for (const item of rows) {
            processPbItem(item, `API Oficial Dados Abertos PB (termo: ${term})`, 'term');
          }
        } catch {
          // Falha isolada em um termo não interrompe a varredura PB
        }
      }

      for (const orgQuery of DADOS_PB_STRATEGIC_ORGS) {
        try {
          const res = await pbAdapter.discover(null, {
            ano: pbYear,
            orgao: orgQuery,
            page: 1,
            perPage: 30,
            signal: AbortSignal.timeout(8000)
          });
          const rows = Array.isArray(res?.items) ? res.items : [];
          sourceStats.dadosPb.scanned += rows.length;
          for (const item of rows) {
            processPbItem(item, `API Oficial Dados Abertos PB (órgão: ${orgQuery})`, 'org');
          }
        } catch {
          // Falha isolada em um órgão não interrompe a varredura PB
        }
      }
    } catch (err) {
      sourceStats.dadosPb.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial Dados Abertos PB:', err.message);
    }
  }

  // 3B-3. Varredura TCE-PE RemessaTCEPE (ISO-8859-1, server-only — estatais Lei 13.303 + Estado/185 municípios PE)
  const tcePeOfficialRuns = [];
  const tcePeProvenanceCandidates = [];
  let tcePeHostHealthy = true;
  if (includeTcePe && isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const tcePeAdapter = createTcePeOfficialAdapter();
      try {
        const hc = await tcePeAdapter.healthCheck({ signal: AbortSignal.timeout(8000) });
        if (!hc?.ok) {
          tcePeHostHealthy = false;
          sourceStats.tcePe.status = `AVISO_OFICIAL: healthCheck HTTP ${hc?.status ?? 'indisponivel'}`;
        }
      } catch (hcErr) {
        tcePeHostHealthy = false;
        sourceStats.tcePe.status = `AVISO_OFICIAL: host_indisponivel (${hcErr.message})`;
        console.warn('[Vellia Cloud Sweep V2] TCE-PE indisponível no pre-flight healthCheck; circuit breaker acionado:', hcErr.message);
      }

      if (tcePeHostHealthy) {
      const peYear = Number(process.env.SWEEP_TCEPE_YEAR || new Date().getUTCFullYear());
      const peLookbackDays = Math.max(1, Math.min(5, sweepLookbackDays));
      const peSeenIds = new Set();

      const processTcePeItem = (item, originLabel) => {
        if (!item?.externalId || peSeenIds.has(item.externalId)) return;
        peSeenIds.add(item.externalId);
        if (item.isEstatal13303) sourceStats.tcePe.estatais13303Read += 1;
        if (!item.isOpenStage) return;
        const enriched = OpportunityService.enrichOpportunity(item, originLabel);
        if (enriched && Number(enriched.score || 0) >= 40) {
          if (ingestCandidate(enriched)) {
            tcePeProvenanceCandidates.push({ opp: enriched, raw: item });
          }
        }
      };

      // 1) Estatais P1 e órgãos ambientais/saneamento de PE em andamento (estagioId=2) via pipeline V2
      const p1Units = TCE_PE_STRATEGIC_UNITS.filter((u) => u.priority === 'P1');
      const peTasks = p1Units.map((unit) => ({
        sourceId: 'source-tce-pe',
        adapter: tcePeAdapter,
        scopeKey: `cloud_sweep_tcepe_uj${unit.ujId}`,
        cursorIn: null,
        maxPages: 1,
        timeoutMs: 12000,
        maxAttempts: 2,
        context: {
          anoContratacao: peYear,
          unidadeJurisdicionadaId: unit.ujId,
          estagioId: TCE_PE_OFFICIAL_CONFIG.openProcessStageId
        }
      }));

      const pePipe = await runPublicIngestionPipeline(peTasks, {
        persistToCloud: false,
        triggerType: dryRun ? 'test' : 'scheduled'
      });

      (pePipe.runs || []).forEach((run, idx) => {
        const scopeKey = run.scopeKey || peTasks[idx]?.scopeKey || `cloud_sweep_tcepe_${idx}`;
        tcePeOfficialRuns.push({ ...run, scopeKey });
        if (run.status === 'success' || run.status === 'partial') {
          sourceStats.tcePe.officialApiRead += run.totalRead || 0;
          sourceStats.tcePe.scanned += run.totalRead || 0;
        }
      });

      for (const item of pePipe.opportunities || []) {
        processTcePeItem(item, 'API Oficial TCE-PE (RemessaTCEPE — Órgãos P1 PE)');
      }

      // 2) Varredura diária de todo Pernambuco (Estado + 185 municípios) por dataPublicacao (~200ms/dia)
      const nowRef = new Date();
      for (let dOffset = 0; dOffset < peLookbackDays; dOffset += 1) {
        const dt = new Date(nowRef.getTime() - dOffset * 86400000);
        const ymd = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
        try {
          const dayRes = await tcePeAdapter.discover(null, {
            anoContratacao: dt.getUTCFullYear(),
            dataPublicacao: ymd,
            signal: AbortSignal.timeout(10000)
          });
          const rows = Array.isArray(dayRes?.items) ? dayRes.items : [];
          sourceStats.tcePe.dailyRead += rows.length;
          sourceStats.tcePe.scanned += rows.length;
          for (const item of rows) {
            processTcePeItem(item, `API Oficial TCE-PE (Publicação ${ymd})`);
          }
        } catch {
          // Falha em um dia isolado não interrompe a varredura estadual PE
        }
      }
      }
    } catch (err) {
      sourceStats.tcePe.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial TCE-PE:', err.message);
    }
  }

  // 3B-3. API Oficial TCE-PI MURALIC v3.0.0 (Editais abertos do Estado e 999 UGs do Piauí)
  const tcePiOfficialRuns = [];
  const tcePiProvenanceCandidates = [];
  if (includeTcePi && isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const tcePiAdapter = createTcePiOfficialAdapter();
      const piLookbackDays = Math.max(1, Number(process.env.SWEEP_TCEPI_LOOKBACK_DAYS || 7));
      const piMaxPages = Math.max(1, Math.min(4, Number(process.env.SWEEP_TCEPI_MAX_PAGES || 2)));
      const piSeenIds = new Set();

      const piPipe = await runPublicIngestionPipeline(
        [
          {
            sourceId: 'source-tce-pi',
            adapter: tcePiAdapter,
            scopeKey: 'cloud_sweep_tcepi_muralic',
            cursorIn: null,
            maxPages: piMaxPages,
            timeoutMs: 12000,
            maxAttempts: 2,
            context: {
              lookbackDays: piLookbackDays,
              status: 'divulgadas',
              esfera: 'todas',
              limit: 100
            }
          }
        ],
        {
          persistToCloud: false,
          triggerType: dryRun ? 'test' : 'scheduled'
        }
      );

      for (const run of piPipe.runs || []) {
        tcePiOfficialRuns.push({ ...run, scopeKey: 'cloud_sweep_tcepi_muralic' });
        if (run.status === 'success' || run.status === 'partial') {
          sourceStats.tcePi.officialApiRead += run.totalRead || 0;
          sourceStats.tcePi.scanned += run.totalRead || 0;
        } else {
          sourceStats.tcePi.status = `AVISO_OFICIAL: ${run.errorMessage || run.errorCode || run.status}`;
        }
      }

      for (const item of piPipe.opportunities || []) {
        if (!item?.externalId || piSeenIds.has(item.externalId)) continue;
        piSeenIds.add(item.externalId);
        if (!item.isOpenStage) continue;
        // Filtro estrito pelo motor V2 (100% F1) porque a listagem geral do MURALIC inclui obras/saúde/educação
        const v2PreCheck = qualifyOpportunitySync(item);
        const hasV2Match =
          Array.isArray(v2PreCheck?.matchedCompanies) &&
          v2PreCheck.matchedCompanies.length > 0 &&
          Number(v2PreCheck?.primary?.score || 0) >= 40;
        if (!hasV2Match) continue;
        const enriched = OpportunityService.enrichOpportunity(item, 'API Oficial TCE-PI (MURALIC v3.0)');
        if (enriched) {
          if (ingestCandidate(enriched)) {
            tcePiProvenanceCandidates.push({ opp: enriched, raw: item });
          }
        }
      }
    } catch (err) {
      sourceStats.tcePi.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial TCE-PI:', err.message);
    }
  }

  // 3B-4. API Oficial TCM-BA Portal TCM OpenAPI 3.1.0 (Editais municipais dos polos/SAAEs da Bahia)
  const tcmBaProvenanceCandidates = [];
  if (includeTcmBa && isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const tcmBaAdapter = createTcmBaOfficialAdapter();
      let tcmBaHealthy = true;
      try {
        const hc = await tcmBaAdapter.healthCheck({ signal: AbortSignal.timeout(10000) });
        if (!hc?.ok) {
          tcmBaHealthy = false;
          sourceStats.tcmBa.status = 'AVISO_OFICIAL: healthCheck_falhou';
        }
      } catch (hcErr) {
        tcmBaHealthy = false;
        sourceStats.tcmBa.status = `AVISO_OFICIAL: host_indisponivel (${hcErr.message})`;
        console.warn('[Vellia Cloud Sweep V2] TCM-BA indisponível no pre-flight healthCheck:', hcErr.message);
      }

      if (tcmBaHealthy) {
        const nowUtc = new Date();
        const currYear = nowUtc.getUTCFullYear();
        const currMonth = nowUtc.getUTCMonth() + 1;
        const prevMonth = currMonth === 1 ? 12 : currMonth - 1;
        const prevYear = currMonth === 1 ? currYear - 1 : currYear;
        const monthsToCheck = [
          { ano: currYear, mes: currMonth },
          { ano: prevYear, mes: prevMonth }
        ];

        const baSeenIds = new Set();
        const baBreaker = createConsecutiveFailureBreaker(4);
        const tasks = [];
        for (const unit of TCM_BA_STRATEGIC_UNITS) {
          for (const period of monthsToCheck) {
            tasks.push({ unit, ...period });
          }
        }

        for (let idx = 0; idx < tasks.length; idx += 4) {
          if (baBreaker.isOpen()) {
            sourceStats.tcmBa.status = 'AVISO_OFICIAL: circuit_breaker_aberto';
            break;
          }
          const batch = tasks.slice(idx, idx + 4);
          const batchResults = await Promise.all(
            batch.map(async (task) => {
              try {
                const res = await tcmBaAdapter.discover(null, {
                  entidadeId: task.unit.id,
                  unidadeName: task.unit.name,
                  city: task.unit.city,
                  ano: task.ano,
                  mes: task.mes,
                  signal: AbortSignal.timeout(12000)
                });
                return { ok: true, items: Array.isArray(res?.items) ? res.items : [] };
              } catch (callErr) {
                return { ok: false, error: callErr };
              }
            })
          );

          for (const result of batchResults) {
            if (!result.ok) {
              if (baBreaker.recordFailure()) {
                console.warn('[Vellia Cloud Sweep V2] Circuit breaker acionado em TCM-BA após 4 falhas consecutivas.');
              }
              continue;
            }
            baBreaker.recordSuccess();
            sourceStats.tcmBa.unitsChecked += 1;
            sourceStats.tcmBa.officialApiRead += result.items.length;
            sourceStats.tcmBa.scanned += result.items.length;

            for (const item of result.items) {
              if (!item?.externalId || baSeenIds.has(item.externalId)) continue;
              baSeenIds.add(item.externalId);
              if (!item.isOpenStage) continue;
              const v2PreCheck = qualifyOpportunitySync(item);
              const hasV2Match =
                Array.isArray(v2PreCheck?.matchedCompanies) &&
                v2PreCheck.matchedCompanies.length > 0 &&
                Number(v2PreCheck?.primary?.score || 0) >= 40;
              if (!hasV2Match) continue;
              const enriched = OpportunityService.enrichOpportunity(
                item,
                'API Oficial TCM-BA (Portal TCM OpenAPI 3.1)'
              );
              if (enriched && ingestCandidate(enriched)) {
                tcmBaProvenanceCandidates.push({ opp: enriched, raw: item });
              }
            }
          }
        }
      }
    } catch (err) {
      sourceStats.tcmBa.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial TCM-BA:', err.message);
    }
  }

  // 3B-5. API Oficial Querido Diário OpenAPI 3.1.0 (Diários Oficiais de 346 municípios NE, incl. AL/MA/SE/RN)
  const queridoDiarioProvenanceCandidates = [];
  if (includeQueridoDiario && isFeatureEnabled('v2DirectPublicAdapters')) {
    try {
      const qdAdapter = createQueridoDiarioOfficialAdapter();
      let qdHealthy = true;
      try {
        const hc = await qdAdapter.healthCheck({ signal: AbortSignal.timeout(15000) });
        if (!hc?.ok) {
          qdHealthy = false;
          sourceStats.queridoDiario.status = 'AVISO_OFICIAL: healthCheck_falhou';
        }
      } catch (hcErr) {
        qdHealthy = false;
        sourceStats.queridoDiario.status = `AVISO_OFICIAL: host_indisponivel (${hcErr.message})`;
        console.warn('[Vellia Cloud Sweep V2] Querido Diário indisponível no pre-flight healthCheck:', hcErr.message);
      }

      if (qdHealthy) {
        const qdLookbackDays = Math.max(Number(process.env.SWEEP_LOOKBACK_DAYS) || 3, 7);
        const res = await qdAdapter.discover(null, {
          lookbackDays: qdLookbackDays,
          size: 20,
          targetStates: QUERIDO_DIARIO_NORTHEAST_UFS,
          signal: AbortSignal.timeout(25000)
        });
        const items = Array.isArray(res?.items) ? res.items : [];
        sourceStats.queridoDiario.officialApiRead += Number(res?.stats?.totalRead || items.length);
        sourceStats.queridoDiario.scanned += items.length;
        for (const item of items) {
          const v2PreCheck = qualifyOpportunitySync(item);
          const hasV2Match =
            Array.isArray(v2PreCheck?.matchedCompanies) &&
            v2PreCheck.matchedCompanies.length > 0 &&
            Number(v2PreCheck?.primary?.score || 0) >= 40;
          if (!hasV2Match) continue;
          const enriched = OpportunityService.enrichOpportunity(
            item,
            'API Oficial Querido Diário (Diários Oficiais Municipais NE)'
          );
          if (enriched && ingestCandidate(enriched)) {
            queridoDiarioProvenanceCandidates.push({ opp: enriched, raw: item });
          }
        }
      }
    } catch (err) {
      sourceStats.queridoDiario.status = `AVISO_OFICIAL: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso na API oficial Querido Diário:', err.message);
    }
  }

  if (!skipLegacySearch) {
    try {
      const rawCgovItems = await ComprasGovLiveCollectorService.collectLiveOpportunities();
      sourceStats.comprasGov.scanned += rawCgovItems.length;
      for (const raw of rawCgovItems) {
        if (!raw) continue;
        const dto = ComprasGovAdapter.toDTO(raw);
        const entity = ComprasGovAdapter.toEntity(dto);
        if (!entity) continue;
        const enriched = OpportunityService.enrichOpportunity(entity, 'Robô Cloud V2 (Compras.gov.br via PNCP)');
        ingestCandidate(enriched);
      }
    } catch (err) {
      sourceStats.comprasGov.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no coletor auxiliar Compras.gov.br:', err.message);
    }

    // 3C. Filtro Petrobras / Transpetro via PNCP oficial (honesto: Petronect direto é disponivel_manualmente)
    try {
      const rawPetroItems = await PetronectLiveCollectorService.collectLiveOpportunities();
      sourceStats.pncpPetrobrasFilter.scanned = rawPetroItems.length;
      for (const raw of rawPetroItems) {
        if (!raw) continue;
        const dto = PetronectAdapter.toDTO(raw);
        const entity = PetronectAdapter.toEntity(dto);
        if (!entity) continue;
        entity.sourceOrigin = 'Robô Cloud V2 (PNCP filtro Petrobras/Transpetro)';
        ingestCandidate(entity);
      }
    } catch (err) {
      sourceStats.pncpPetrobrasFilter.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no filtro Petrobras/Transpetro:', err.message);
    }
  }

  // 3D. Radar de Contratações Futuras (Fase 4): Atas ARP no Compras.gov.br (server-only, 200 OK ~400ms)
  const relevantArps = [];
  if (includeFutureArp && isFeatureEnabled('v2FutureRadar')) {
    try {
      const arpAdapter = createComprasGovArpAdapter();
      const arpResult = await arpAdapter.discover(null, {
        horizonDays: Number(process.env.FUTURE_ARP_HORIZON_DAYS || 120),
        pagina: 1,
        tamanhoPagina: 50,
        signal: AbortSignal.timeout(12000)
      });
      const arpItems = Array.isArray(arpResult?.items) ? arpResult.items : [];
      sourceStats.futureArp.scanned = arpItems.length;
      for (const ata of arpItems) {
        const qual = qualifyOpportunitySync({
          id: ata.id,
          object: ata.object || '',
          client: ata.buyerName || '',
          state: ata.uf || 'BR',
          daysLeft: 90
        });
        const topScore = qual?.primary?.score || 0;
        const arpServiceIds = Array.from(
          new Set([
            ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
            ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
          ])
        );
        if (topScore >= 45 && qual.matchedCompanies.length > 0) {
          relevantArps.push({
            id: ata.id,
            source_id: 'source-comprasgov',
            external_id: ata.externalId || ata.id,
            buyer_name: ata.buyerName || 'Órgão Público',
            buyer_cnpj: ata.buyerCnpj || null,
            uf: ata.uf || 'BR',
            ata_number: ata.ataNumber || null,
            object: ata.object || '',
            supplier_name: ata.winnerSupplierName || null,
            start_date: ata.startDate || null,
            end_date: ata.endDate || null,
            total_value: ata.totalValue ?? null,
            value_status: ata.valueStatus || 'nao_informado',
            lifecycle_status: 'previsto',
            company_ids: qual.matchedCompanies,
            service_ids: arpServiceIds,
            confidence: topScore >= 70 ? 'alta' : 'media',
            official_url: ata.officialUrl || null
          });
        }
      }
      sourceStats.futureArp.relevant = relevantArps.length;
    } catch (err) {
      sourceStats.futureArp.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro ARP (Compras.gov.br):', err.message);
    }

    if (includeDadosPb) {
      try {
        const pbArpAdapter = createDadosPbAtasAdapter();
        const pbYear = Number(process.env.SWEEP_PB_YEAR || new Date().getUTCFullYear());
        const pbArpRes = await pbArpAdapter.discover(null, {
          ano: pbYear,
          page: 1,
          perPage: 50,
          signal: AbortSignal.timeout(10000)
        });
        const pbArpItems = Array.isArray(pbArpRes?.items) ? pbArpRes.items : [];
        sourceStats.futureArp.pbScanned = pbArpItems.length;
        sourceStats.futureArp.scanned += pbArpItems.length;
        for (const ata of pbArpItems) {
          if (ata.canceled) continue;
          const qual = qualifyOpportunitySync({
            id: ata.id,
            object: ata.object || '',
            client: ata.buyerName || '',
            state: 'PB',
            daysLeft: 90
          });
          const topScore = qual?.primary?.score || 0;
          const arpServiceIds = Array.from(
            new Set([
              ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
              ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
            ])
          );
          if (topScore >= 45 && qual.matchedCompanies.length > 0) {
            relevantArps.push({
              id: ata.id,
              source_id: 'source-portal-estadual-pb',
              external_id: ata.externalId || ata.id,
              buyer_name: ata.buyerName || 'Órgão Estadual da Paraíba',
              buyer_cnpj: null,
              uf: 'PB',
              ata_number: ata.ataNumber || null,
              object: ata.object || '',
              supplier_name: null,
              start_date: ata.startDate || null,
              end_date: ata.endDate || null,
              total_value: ata.totalValue ?? null,
              value_status: ata.valueStatus || 'nao_informado',
              lifecycle_status: 'previsto',
              company_ids: qual.matchedCompanies,
              service_ids: arpServiceIds,
              confidence: topScore >= 70 ? 'alta' : 'media',
              official_url: ata.officialUrl || null
            });
          }
        }
        sourceStats.futureArp.relevant = relevantArps.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro ARP (Dados Abertos PB):', err.message);
      }
    }
  }

  // 3E. Radar Futuro (Fase 4): Contratos vincendos no Compras.gov.br (1.2_consultarContratos_FimVigencia)
  const relevantContracts = [];
  if (includeFutureContracts && isFeatureEnabled('v2FutureRadar')) {
    try {
      const contractsAdapter = createComprasGovContractsAdapter();
      const rawOrgEnv = String(process.env.FUTURE_CONTRACTS_ORGS || '').trim();
      const targetOrgs = rawOrgEnv
        ? rawOrgEnv
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
        : COMPRASGOV_STRATEGIC_CONTRACT_ORGS.filter((o) => o.priority === 'P1').map((o) => o.codigoOrgao);
      const horizonDays = Number(process.env.FUTURE_CONTRACTS_HORIZON_DAYS || 180);
      const seenContractKeys = new Set();
      const contractsBreaker = createConsecutiveFailureBreaker(
        Number(process.env.FUTURE_CONTRACTS_MAX_CONSECUTIVE_FAILURES || 3)
      );

      for (const codigoOrgao of targetOrgs) {
        if (contractsBreaker.isOpen()) {
          sourceStats.futureContracts.cgovCircuitBreakerOpened = true;
          console.warn(
            `[Vellia Cloud Sweep V2] Circuit breaker acionado em Contratos Compras.gov.br após ${contractsBreaker.getStats().consecutiveFailures} falhas/timeouts consecutivos; pulando órgãos federais restantes.`
          );
          break;
        }
        try {
          const res = await contractsAdapter.discover(null, {
            codigoOrgao,
            horizonDays,
            pagina: 1,
            tamanhoPagina: 50,
            signal: AbortSignal.timeout(12000)
          });
          contractsBreaker.recordSuccess();
          sourceStats.futureContracts.orgsChecked += 1;
          const rows = Array.isArray(res?.items) ? res.items : [];
          sourceStats.futureContracts.scanned += rows.length;

          for (const ctr of rows) {
            if (!ctr?.externalId || seenContractKeys.has(ctr.externalId)) continue;
            seenContractKeys.add(ctr.externalId);
            const qual = qualifyOpportunitySync({
              id: ctr.id,
              object: ctr.object || '',
              client: ctr.buyerName || '',
              state: ctr.uf || 'BR',
              daysLeft: 90
            });
            const topScore = qual?.primary?.score || 0;
            const ctrServiceIds = Array.from(
              new Set([
                ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
              ])
            );
            if (topScore >= 45 && qual.matchedCompanies.length > 0) {
              relevantContracts.push({
                id: ctr.id,
                source_id: 'source-comprasgov',
                external_id: ctr.externalId,
                pncp_purchase_id: ctr.pncpPurchaseId || null,
                buyer_name: ctr.buyerName || 'Órgão Federal',
                buyer_cnpj: ctr.buyerCnpj || null,
                uf: ctr.uf || 'BR',
                city: ctr.city || 'Nacional',
                contract_number: ctr.contractNumber || null,
                object: ctr.object || '',
                winner_supplier_name: ctr.winnerSupplierName || null,
                winner_supplier_ni: ctr.winnerSupplierNi || null,
                start_date: ctr.startDate || null,
                end_date: ctr.endDate || null,
                original_end_date: ctr.originalEndDate || ctr.endDate || null,
                initial_value: ctr.initialValue ?? null,
                current_value: ctr.currentValue ?? null,
                accumulated_value: ctr.accumulatedValue ?? null,
                amendments_count: Number(ctr.amendmentsCount) || 0,
                value_status: ctr.valueStatus || 'nao_informado',
                lifecycle_status: 'previsto',
                company_ids: qual.matchedCompanies,
                service_ids: ctrServiceIds,
                confidence: topScore >= 70 ? 'alta' : 'media',
                official_url: ctr.officialUrl || null
              });
            }
          }
        } catch (orgErr) {
          contractsBreaker.recordFailure();
          console.warn(`[Vellia Cloud Sweep V2] Aviso em Contratos órgão ${codigoOrgao}:`, orgErr.message);
        }
      }
      sourceStats.futureContracts.relevant = relevantContracts.length;
    } catch (err) {
      sourceStats.futureContracts.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro Contratos (Compras.gov.br):', err.message);
    }

    if (includeDadosPb) {
      try {
        const pbContractsAdapter = createDadosPbContractsAdapter();
        const pbYear = Number(process.env.SWEEP_PB_YEAR || new Date().getUTCFullYear());
        const pbTargetOrgs = DADOS_PB_STRATEGIC_CONTRACT_ORGS.filter((o) => o.priority === 'P1');
        const seenPbContracts = new Set();

        for (const orgCfg of pbTargetOrgs) {
          try {
            const res = await pbContractsAdapter.discover(null, {
              anoInicioVigencia: pbYear,
              nomeOrgao: orgCfg.query,
              page: 1,
              perPage: 50,
              signal: AbortSignal.timeout(10000)
            });
            sourceStats.futureContracts.orgsChecked += 1;
            const rows = Array.isArray(res?.items) ? res.items : [];
            sourceStats.futureContracts.pbScanned += rows.length;
            sourceStats.futureContracts.scanned += rows.length;

            for (const ctr of rows) {
              if (!ctr?.externalId || seenPbContracts.has(ctr.externalId)) continue;
              seenPbContracts.add(ctr.externalId);
              const qual = qualifyOpportunitySync({
                id: ctr.id,
                object: ctr.object || '',
                client: ctr.buyerName || '',
                state: 'PB',
                daysLeft: 90
              });
              const topScore = qual?.primary?.score || 0;
              const ctrServiceIds = Array.from(
                new Set([
                  ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                  ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
                ])
              );
              if (topScore >= 45 && qual.matchedCompanies.length > 0) {
                relevantContracts.push({
                  id: ctr.id,
                  source_id: 'source-portal-estadual-pb',
                  external_id: ctr.externalId,
                  pncp_purchase_id: null,
                  buyer_name: ctr.buyerName || 'Órgão Estadual da Paraíba',
                  buyer_cnpj: null,
                  uf: 'PB',
                  city: ctr.city || 'Paraíba',
                  contract_number: ctr.contractNumber || null,
                  object: ctr.object || '',
                  winner_supplier_name: ctr.winnerSupplierName || null,
                  winner_supplier_ni: ctr.winnerSupplierNi || null,
                  start_date: ctr.startDate || null,
                  end_date: ctr.endDate || null,
                  original_end_date: ctr.originalEndDate || ctr.endDate || null,
                  initial_value: ctr.initialValue ?? null,
                  current_value: ctr.currentValue ?? null,
                  accumulated_value: ctr.accumulatedValue ?? null,
                  amendments_count: Number(ctr.amendmentsCount) || 0,
                  value_status: ctr.valueStatus || 'nao_informado',
                  lifecycle_status: 'previsto',
                  company_ids: qual.matchedCompanies,
                  service_ids: ctrServiceIds,
                  confidence: topScore >= 70 ? 'alta' : 'media',
                  official_url: ctr.officialUrl || null
                });
              }
            }
          } catch (orgErr) {
            console.warn(`[Vellia Cloud Sweep V2] Aviso em Contratos PB (${orgCfg.query}):`, orgErr.message);
          }
        }
        sourceStats.futureContracts.relevant = relevantContracts.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro Contratos (Dados Abertos PB):', err.message);
      }
    }

    if (includeTcePe && tcePeHostHealthy) {
      try {
        const peInstAdapter = createTcePeInstrumentsAdapter();
        const peYear = Number(process.env.SWEEP_TCEPE_YEAR || new Date().getUTCFullYear());
        const peYears = [peYear, peYear - 1];
        const peFutureUnits = TCE_PE_STRATEGIC_UNITS.filter(
          (u) => u.priority === 'P1' && (u.estatal13303 || ['849', '1979'].includes(u.ujId))
        );
        const seenPeInst = new Set();

        for (const unit of peFutureUnits) {
          sourceStats.futureContracts.orgsChecked += 1;
          for (const yr of peYears) {
            try {
              const res = await peInstAdapter.discover(null, {
                Ano: yr,
                unidadeJurisdicionadaId: unit.ujId,
                estagioInstrumentoJuridicoId: TCE_PE_OFFICIAL_CONFIG.openInstrumentStageId,
                signal: AbortSignal.timeout(12000)
              });
              const rows = Array.isArray(res?.items) ? res.items : [];
              for (const inst of rows) {
                if (!inst?.externalId || seenPeInst.has(inst.externalId)) continue;
                seenPeInst.add(inst.externalId);

                const isAta = inst.entityType === FUTURE_ENTITY_TYPE.ATA;
                if (isAta) {
                  sourceStats.futureArp.peScanned += 1;
                  sourceStats.futureArp.scanned += 1;
                } else {
                  sourceStats.futureContracts.peScanned += 1;
                  sourceStats.futureContracts.scanned += 1;
                }

                const qual = qualifyOpportunitySync({
                  id: inst.id,
                  object: inst.object || '',
                  client: inst.buyerName || '',
                  state: 'PE',
                  daysLeft: 90
                });
                const topScore = qual?.primary?.score || 0;
                const instServiceIds = Array.from(
                  new Set([
                    ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                    ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
                  ])
                );
                if (topScore >= 45 && qual.matchedCompanies.length > 0) {
                  if (isAta && includeFutureArp) {
                    relevantArps.push({
                      id: inst.id,
                      source_id: 'source-tce-pe',
                      external_id: inst.externalId,
                      buyer_name: inst.buyerName || 'Órgão Público PE',
                      buyer_cnpj: inst.buyerCnpj || null,
                      uf: 'PE',
                      ata_number: inst.ataNumber || null,
                      object: inst.object || '',
                      supplier_name: null,
                      start_date: inst.startDate || null,
                      end_date: inst.endDate || null,
                      total_value: inst.totalValue ?? null,
                      value_status: inst.valueStatus || 'nao_informado',
                      lifecycle_status: 'previsto',
                      company_ids: qual.matchedCompanies,
                      service_ids: instServiceIds,
                      confidence: topScore >= 70 ? 'alta' : 'media',
                      official_url: inst.officialUrl || null
                    });
                  } else if (!isAta) {
                    relevantContracts.push({
                      id: inst.id,
                      source_id: 'source-tce-pe',
                      external_id: inst.externalId,
                      pncp_purchase_id: null,
                      buyer_name: inst.buyerName || 'Órgão Público PE',
                      buyer_cnpj: inst.buyerCnpj || null,
                      uf: 'PE',
                      city: inst.city || 'Pernambuco',
                      contract_number: inst.contractNumber || null,
                      object: inst.object || '',
                      winner_supplier_name: null,
                      winner_supplier_ni: null,
                      start_date: inst.startDate || null,
                      end_date: inst.endDate || null,
                      original_end_date: inst.originalEndDate || inst.endDate || null,
                      initial_value: inst.initialValue ?? null,
                      current_value: inst.currentValue ?? null,
                      accumulated_value: inst.accumulatedValue ?? null,
                      amendments_count: 0,
                      value_status: inst.valueStatus || 'nao_informado',
                      lifecycle_status: 'previsto',
                      company_ids: qual.matchedCompanies,
                      service_ids: instServiceIds,
                      confidence: topScore >= 70 ? 'alta' : 'media',
                      official_url: inst.officialUrl || null
                    });
                  }
                }
              }
            } catch (yrErr) {
              console.warn(`[Vellia Cloud Sweep V2] Aviso em Instrumentos TCE-PE (${unit.ujId}/${yr}):`, yrErr.message);
            }
          }
        }
        sourceStats.futureArp.relevant = relevantArps.length;
        sourceStats.futureContracts.relevant = relevantContracts.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro Instrumentos (TCE-PE):', err.message);
      }
    }

    if (includeTceCe) {
      try {
        const ceContractsAdapter = createTceCeContractsAdapter();
        const ceTargets = TCE_CE_STRATEGIC_MUNICIPALITIES.filter((m) => m.priority === 'P1');
        const seenCeContracts = new Set();

        for (let idx = 0; idx < ceTargets.length; idx += 1) {
          const mun = ceTargets[idx];
          if (idx > 0) {
            await new Promise((resolve) => setTimeout(resolve, 600));
          }
          try {
            const discoverCe = () =>
              ceContractsAdapter.discover(null, {
                codigoMunicipio: mun.simCode,
                cityName: mun.name,
                lookbackDays: Number(process.env.FUTURE_TCECE_LOOKBACK_DAYS || 240),
                onlyFutureVigencia: true,
                horizonDays: Number(process.env.FUTURE_TCECE_HORIZON_DAYS || 365),
                signal: AbortSignal.timeout(15000)
              });
            let res;
            try {
              res = await discoverCe();
            } catch (firstErr) {
              if (Number(firstErr?.status) >= 500 || firstErr?.retryable) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
                res = await discoverCe();
              } else {
                throw firstErr;
              }
            }
            sourceStats.futureContracts.orgsChecked += 1;
            const rows = Array.isArray(res?.items) ? res.items : [];
            sourceStats.futureContracts.ceScanned += rows.length;
            sourceStats.futureContracts.scanned += rows.length;

            for (const ctr of rows) {
              if (!ctr?.externalId || seenCeContracts.has(ctr.externalId)) continue;
              seenCeContracts.add(ctr.externalId);
              const qual = qualifyOpportunitySync({
                id: ctr.id,
                object: ctr.object || '',
                client: ctr.buyerName || '',
                state: 'CE',
                daysLeft: 90
              });
              const topScore = qual?.primary?.score || 0;
              const ctrServiceIds = Array.from(
                new Set([
                  ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                  ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
                ])
              );
              if (topScore >= 45 && qual.matchedCompanies.length > 0) {
                relevantContracts.push({
                  id: ctr.id,
                  source_id: 'source-tce-ce',
                  external_id: ctr.externalId,
                  pncp_purchase_id: null,
                  buyer_name: ctr.buyerName || `Prefeitura Municipal de ${mun.name} (CE)`,
                  buyer_cnpj: null,
                  uf: 'CE',
                  city: ctr.city || mun.name,
                  contract_number: ctr.contractNumber || null,
                  object: ctr.object || '',
                  winner_supplier_name: null,
                  winner_supplier_ni: null,
                  start_date: ctr.startDate || null,
                  end_date: ctr.endDate || null,
                  original_end_date: ctr.originalEndDate || ctr.endDate || null,
                  initial_value: ctr.initialValue ?? null,
                  current_value: ctr.currentValue ?? null,
                  accumulated_value: ctr.accumulatedValue ?? null,
                  amendments_count: Number(ctr.amendmentsCount) || 0,
                  value_status: ctr.valueStatus || 'nao_informado',
                  lifecycle_status: 'previsto',
                  company_ids: qual.matchedCompanies,
                  service_ids: ctrServiceIds,
                  confidence: topScore >= 70 ? 'alta' : 'media',
                  official_url: ctr.officialUrl || null
                });
              }
            }
          } catch (munErr) {
            console.warn(`[Vellia Cloud Sweep V2] Aviso em Contratos TCE-CE (${mun.name}/${mun.simCode}):`, munErr.message);
          }
        }
        sourceStats.futureContracts.relevant = relevantContracts.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro Contratos (TCE-CE):', err.message);
      }
    }

    if (includeTcePi) {
      try {
        const piContractsAdapter = createTcePiContractsAdapter();
        const piContractsMaxPages = Math.max(1, Math.min(3, Number(process.env.FUTURE_TCEPI_MAX_PAGES || 2)));
        const piContractsLookback = Math.max(1, Number(process.env.FUTURE_TCEPI_LOOKBACK_DAYS || 14));
        const piContractsLimit = Math.max(10, Math.min(100, Number(process.env.FUTURE_TCEPI_LIMIT || 50)));
        const piContractsTimeoutMs = Math.max(8000, Number(process.env.FUTURE_TCEPI_TIMEOUT_MS || 20000));
        const seenPiContracts = new Set();
        let piCursor = null;

        for (let pageIdx = 0; pageIdx < piContractsMaxPages; pageIdx += 1) {
          try {
            const res = await piContractsAdapter.discover(piCursor, {
              lookbackDays: piContractsLookback,
              status: 'em_vigencia',
              esfera: 'todas',
              onlyFutureVigencia: true,
              horizonDays: Number(process.env.FUTURE_TCEPI_HORIZON_DAYS || 365),
              limit: piContractsLimit,
              signal: AbortSignal.timeout(piContractsTimeoutMs)
            });
            sourceStats.futureContracts.orgsChecked += 1;
            const rows = Array.isArray(res?.items) ? res.items : [];
            sourceStats.futureContracts.piScanned += rows.length;
            sourceStats.futureContracts.scanned += rows.length;

            for (const ctr of rows) {
              if (!ctr?.externalId || seenPiContracts.has(ctr.externalId)) continue;
              seenPiContracts.add(ctr.externalId);
              const qual = qualifyOpportunitySync({
                id: ctr.id,
                object: ctr.object || '',
                client: ctr.buyerName || '',
                state: 'PI',
                daysLeft: 90
              });
              const topScore = qual?.primary?.score || 0;
              const ctrServiceIds = Array.from(
                new Set([
                  ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                  ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
                ])
              );
              if (topScore >= 45 && qual.matchedCompanies.length > 0) {
                relevantContracts.push({
                  id: ctr.id,
                  source_id: 'source-tce-pi',
                  external_id: ctr.externalId,
                  pncp_purchase_id: null,
                  buyer_name: ctr.buyerName || 'Órgão Público (PI)',
                  buyer_cnpj: null,
                  uf: 'PI',
                  city: ctr.city || 'Teresina',
                  contract_number: ctr.contractNumber || null,
                  object: ctr.object || '',
                  winner_supplier_name: ctr.winnerSupplierName || null,
                  winner_supplier_ni: ctr.winnerSupplierNi || null,
                  start_date: ctr.startDate || null,
                  end_date: ctr.endDate || null,
                  original_end_date: ctr.originalEndDate || ctr.endDate || null,
                  initial_value: ctr.initialValue ?? null,
                  current_value: ctr.currentValue ?? null,
                  accumulated_value: ctr.accumulatedValue ?? null,
                  amendments_count: Number(ctr.amendmentsCount) || 0,
                  value_status: ctr.valueStatus || 'nao_informado',
                  lifecycle_status: 'previsto',
                  company_ids: qual.matchedCompanies,
                  service_ids: ctrServiceIds,
                  confidence: topScore >= 70 ? 'alta' : 'media',
                  official_url: ctr.officialUrl || null
                });
              }
            }

            const nextParsed = res?.nextCursor ? JSON.parse(res.nextCursor) : null;
            if (!nextParsed?.hasMore) break;
            piCursor = res.nextCursor;
          } catch (piPageErr) {
            console.warn(`[Vellia Cloud Sweep V2] Aviso em Contratos TCE-PI pág ${pageIdx + 1}:`, piPageErr.message);
            break;
          }
        }
        sourceStats.futureContracts.relevant = relevantContracts.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro Contratos (TCE-PI):', err.message);
      }
    }
  }

  // 3F. Radar Futuro (Fase 4): PCA / PGC por grupo CATSER no Compras.gov.br (2_consultarPgcDetalheCatalogo)
  const relevantPcas = [];
  if (includeFuturePca && isFeatureEnabled('v2FutureRadar')) {
    try {
      const pgcAdapter = createComprasGovPgcAdapter();
      const rawGroupEnv = String(process.env.FUTURE_PCA_GROUPS || '').trim();
      const targetGroups = rawGroupEnv
        ? rawGroupEnv
          .split(',')
          .map((g) => Number(g.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
        : COMPRASGOV_PCA_ENVIRONMENTAL_CATSER_GROUPS.filter((g) => g.priority === 'P1').map((g) => g.code);
      const pcaYear = Number(process.env.FUTURE_PCA_YEAR || new Date().getUTCFullYear());
      const seenPcaKeys = new Set();
      const pcaBreaker = createConsecutiveFailureBreaker(
        Number(process.env.FUTURE_PCA_MAX_CONSECUTIVE_FAILURES || 3)
      );

      for (const groupCode of targetGroups) {
        if (pcaBreaker.isOpen()) {
          sourceStats.futurePca.cgovCircuitBreakerOpened = true;
          console.warn(
            `[Vellia Cloud Sweep V2] Circuit breaker acionado em PGC/PCA Compras.gov.br após ${pcaBreaker.getStats().consecutiveFailures} falhas/timeouts consecutivos; pulando grupos restantes.`
          );
          break;
        }
        try {
          const res = await pgcAdapter.discover(null, {
            mode: 'catalog',
            anoPcaProjetoCompra: pcaYear,
            tipo: 'Servico',
            codigo: groupCode,
            pagina: 1,
            tamanhoPagina: 50,
            signal: AbortSignal.timeout(12000)
          });
          pcaBreaker.recordSuccess();
          sourceStats.futurePca.groupsChecked += 1;
          const rows = Array.isArray(res?.items) ? res.items : [];
          sourceStats.futurePca.scanned += rows.length;

          for (const pca of rows) {
            if (!pca?.externalId || seenPcaKeys.has(pca.externalId)) continue;
            seenPcaKeys.add(pca.externalId);
            const qual = qualifyOpportunitySync({
              id: pca.id,
              object: pca.object || '',
              client: pca.buyerName || '',
              state: pca.uf || 'BR',
              daysLeft: 120
            });
            const topScore = qual?.primary?.score || 0;
            const pcaServiceIds = Array.from(
              new Set([
                ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
              ])
            );
            if (topScore >= 45 && qual.matchedCompanies.length > 0) {
              relevantPcas.push({
                id: pca.id,
                source_id: 'source-comprasgov',
                external_id: pca.externalId,
                buyer_name: pca.buyerName || 'Órgão Federal',
                buyer_cnpj: pca.buyerCnpj || null,
                uf: pca.uf || 'BR',
                city: pca.city || 'Nacional',
                pca_year: pca.pcaYear || pcaYear,
                item_number: pca.itemNumber || null,
                object: pca.object || '',
                planned_date: pca.plannedDate || null,
                estimated_value: pca.estimatedValue ?? null,
                value_status: pca.valueStatus || 'nao_informado',
                lifecycle_status: 'previsto',
                company_ids: qual.matchedCompanies,
                service_ids: pcaServiceIds,
                confidence: topScore >= 70 ? 'alta' : 'media',
                official_url: pca.officialUrl || null,
                notes: pca.notes || null
              });
            }
          }
        } catch (grpErr) {
          pcaBreaker.recordFailure();
          console.warn(`[Vellia Cloud Sweep V2] Aviso em PGC/PCA grupo CATSER ${groupCode}:`, grpErr.message);
        }
      }
      sourceStats.futurePca.relevant = relevantPcas.length;
    } catch (err) {
      sourceStats.futurePca.status = `AVISO: ${err.message}`;
      console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro PGC/PCA (Compras.gov.br):', err.message);
    }

    if (includeDadosPb) {
      try {
        const pbPcaAdapter = createDadosPbPcaAdapter();
        const pbPcaYear = Number(process.env.FUTURE_PCA_YEAR || process.env.SWEEP_PB_YEAR || new Date().getUTCFullYear());
        const pbPcaQueries = [
          { nomeOrgao: 'MEIO AMBIENTE', categoriaItem: 'SERVICO' },
          { nomeOrgao: 'AGUA', categoriaItem: 'SERVICO' },
          { categoriaItem: 'SERVICO' }
        ];
        const seenPbPcas = new Set();

        for (const q of pbPcaQueries) {
          try {
            const res = await pbPcaAdapter.discover(null, {
              ano: pbPcaYear,
              ...q,
              page: 1,
              perPage: 100,
              signal: AbortSignal.timeout(10000)
            });
            const rows = Array.isArray(res?.items) ? res.items : [];
            sourceStats.futurePca.pbScanned += rows.length;
            sourceStats.futurePca.scanned += rows.length;

            for (const pca of rows) {
              if (!pca?.externalId || seenPbPcas.has(pca.externalId)) continue;
              seenPbPcas.add(pca.externalId);
              const qual = qualifyOpportunitySync({
                id: pca.id,
                object: pca.object || '',
                client: pca.buyerName || '',
                state: 'PB',
                daysLeft: 120
              });
              const topScore = qual?.primary?.score || 0;
              const pcaServiceIds = Array.from(
                new Set([
                  ...(qual?.byCompany?.['excelencia-ambiental']?.service_ids || []),
                  ...(qual?.byCompany?.['veeluen-solutions']?.service_ids || [])
                ])
              );
              if (topScore >= 45 && qual.matchedCompanies.length > 0) {
                relevantPcas.push({
                  id: pca.id,
                  source_id: 'source-portal-estadual-pb',
                  external_id: pca.externalId,
                  buyer_name: pca.buyerName || 'Órgão Estadual da Paraíba',
                  buyer_cnpj: pca.buyerCnpj || null,
                  uf: 'PB',
                  city: 'Paraíba',
                  pca_year: pca.pcaYear || pbPcaYear,
                  item_number: pca.itemNumber || null,
                  object: pca.object || '',
                  planned_date: pca.plannedDate || null,
                  estimated_value: pca.estimatedValue ?? null,
                  value_status: pca.valueStatus || 'nao_informado',
                  lifecycle_status: 'previsto',
                  company_ids: qual.matchedCompanies,
                  service_ids: pcaServiceIds,
                  confidence: topScore >= 70 ? 'alta' : 'media',
                  official_url: pca.officialUrl || null,
                  notes: pca.notes || null
                });
              }
            }
          } catch (pcaErr) {
            console.warn(`[Vellia Cloud Sweep V2] Aviso em PCA PB (${q.nomeOrgao || 'geral'}):`, pcaErr.message);
          }
        }
        sourceStats.futurePca.relevant = relevantPcas.length;
      } catch (err) {
        console.warn('[Vellia Cloud Sweep V2] Aviso no Radar Futuro PCA (Dados Abertos PB):', err.message);
      }
    }
  }

  const toUpsert = Array.from(toUpsertMap.values());
  const durationSec = Number(((Date.now() - startedAt) / 1000).toFixed(1));

  if (dryRun) {
    const drySummary = {
      status: 'DRY_RUN_OK',
      supabaseOfflineDryRun,
      durationSec,
      sources: sourceStats,
      newAdded,
      updatedExisting,
      skippedDiscarded,
      newlyArchived,
      v2HighAdherenceCount,
      wouldUpsertBatch: toUpsert.length,
      wouldUpsertFutureArps: relevantArps.length,
      wouldUpsertFutureContracts: relevantContracts.length,
      wouldUpsertFuturePcas: relevantPcas.length,
      supabaseExistingCount: existingList.length
    };
    console.log(JSON.stringify(drySummary, null, 2));
    return drySummary;
  }

  // 4. Persiste lote consolidado em public.opportunities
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
    console.warn('[Vellia Cloud Sweep V2] Aviso ao atualizar timestamp dos portais:', err.message);
  }

  // Calcula totais em memória sem re-baixar toda a tabela `opportunities` (corta 50% do egress do worker)
  const mergedFinalMap = new Map(existingById);
  for (const item of toUpsert) {
    if (item?.id) mergedFinalMap.set(item.id, item);
  }
  const finalList = Array.from(mergedFinalMap.values());
  const openFinal = finalList.filter((o) => !o.isExpired && !OpportunityRepository.isDiscardedItem(o)).length;
  const discardedFinal = finalList.filter((o) => OpportunityRepository.isDiscardedItem(o)).length;
  const expiredFinal = finalList.filter((o) => o.isExpired).length;

  const summary = {
    status: 'OK',
    durationSec: Number(((Date.now() - startedAt) / 1000).toFixed(1)),
    sources: sourceStats,
    newAdded,
    updatedExisting,
    skippedDiscarded,
    newlyArchived,
    v2HighAdherenceCount,
    upsertedBatch: toUpsert.length,
    futureArpsMatched: relevantArps.length,
    futureContractsMatched: relevantContracts.length,
    futurePcasMatched: relevantPcas.length,
    supabaseOpenActive: openFinal,
    supabaseDiscarded: discardedFinal,
    supabaseExpiredTotal: expiredFinal,
    supabaseGrandTotal: finalList.length
  };

  // 6. Telemetria V2 (degrada suavemente se o pacote SQL 001–011 ainda não tiver sido aplicado)
  try {
    const provenanceRecords = [];
    for (const entry of pncpProvenanceCandidates.slice(0, 120)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-pncp', {
        externalId: entry.raw?.externalId || entry.raw?.idPncp || entry.opp.idPncp || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.pncpUrl || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of cgovProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-comprasgov', {
        externalId: entry.raw?.externalId || entry.raw?.idCompra || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.pncpUrl || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of dadosPbProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-portal-estadual-pb', {
        externalId: entry.raw?.externalId || entry.raw?.cadastroCge || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.url || entry.opp.pncpUrl,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of tcePeProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-tce-pe', {
        externalId: entry.raw?.externalId || entry.raw?.processoContratacaoId || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of tcePiProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-tce-pi', {
        externalId: entry.raw?.externalId || entry.raw?.tcePiId || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of tcmBaProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-tcm-ba', {
        externalId: entry.raw?.externalId || entry.raw?.tcmBaId || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.url,
        publishedAt: entry.raw?.publishedAt || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }
    for (const entry of queridoDiarioProvenanceCandidates.slice(0, 60)) {
      const rec = await buildOpportunitySourceRecord(entry.opp, 'source-querido-diario', {
        externalId: entry.raw?.externalId || entry.opp.id,
        officialUrl: entry.raw?.url || entry.opp.url,
        publishedAt: entry.raw?.lastUpdated || entry.opp.publishDate,
        fetchedAt: nowIso,
        rawPayload: {}
      });
      if (rec) provenanceRecords.push(rec);
    }

    const validOppIdsForFk = new Set([
      ...Array.from(toUpsertMap.keys()),
      ...Array.from(existingById.keys())
    ]);
    const safeProvenanceRecords = provenanceRecords.filter(
      (rec) => rec && rec.opportunity_id && validOppIdsForFk.has(String(rec.opportunity_id))
    );
    const provResult = await recordOpportunityProvenance(safeProvenanceRecords, { client: supabaseClient });

    // Persiste qualificações estruturadas V2 em public.opportunity_matches (Fase 3)
    if (v2QualificationByOppId.size > 0) {
      const matchRows = [];
      for (const [oppId, qual] of Array.from(v2QualificationByOppId.entries()).slice(0, 120)) {
        const oppObj = toUpsertMap.get(oppId);
        const inputHash = await computePayloadHash({
          id: oppId,
          object: oppObj?.object || oppObj?.title || '',
          state: oppObj?.state || ''
        });
        for (const companyId of ['excelencia-ambiental', 'veeluen-solutions']) {
          const comp = qual?.byCompany?.[companyId];
          if (!comp) continue;
          matchRows.push({
            opportunity_id: oppId,
            company_id: companyId,
            model_version: comp.model_version || 'v2-hybrid-lexical-semantic-1.1',
            input_hash: inputHash,
            service_ids: comp.service_ids || [],
            score: Number(comp.score) || 0,
            score_band: comp.score_band || 'baixa_aderencia',
            score_components: comp.score_components || {},
            confidence: comp.confidence || 'baixa',
            evidence: comp.evidence || [],
            requirements: comp.requirements || [],
            risks: comp.risks || [],
            missing_data: comp.missing_data || [],
            suggested_action: comp.suggested_action || 'REVISAO_HUMANA_NECESSARIA',
            blocked_reason: comp.blocked_reason || null,
            needs_human_review: Boolean(comp.needs_human_review),
            prompt_injection_flags: comp.prompt_injection_flags || [],
            provider_used: comp.provider_used || 'lexical_deterministic'
          });
        }
      }
      if (matchRows.length > 0) {
        await postOptionalV2Table('opportunity_matches', matchRows, {
          onConflict: 'opportunity_id,company_id,model_version'
        }).catch(() => { });
      }
    }

    if (relevantArps.length > 0) {
      await postOptionalV2Table('price_registration_atas', relevantArps, {
        onConflict: 'source_id,external_id'
      }).catch(() => { });
    }

    if (relevantContracts.length > 0) {
      for (let i = 0; i < relevantContracts.length; i += 40) {
        await postOptionalV2Table('public_contracts', relevantContracts.slice(i, i + 40), {
          onConflict: 'source_id,external_id'
        }).catch(() => { });
      }
    }

    if (relevantPcas.length > 0) {
      for (let i = 0; i < relevantPcas.length; i += 40) {
        await postOptionalV2Table('procurement_plans', relevantPcas.slice(i, i + 40), {
          onConflict: 'source_id,external_id'
        }).catch(() => { });
      }
    }

    if (cgovOfficialRuns.length > 0) {
      const cgovRunRows = cgovOfficialRuns.map((run) => ({
        run_key: run.runKey,
        source_id: 'source-comprasgov',
        trigger_type: 'scheduled',
        started_at: run.startedAt,
        finished_at: run.finishedAt,
        duration_ms: run.durationMs,
        status: run.status,
        cursor_in: run.cursorIn,
        cursor_out: run.cursorOut,
        total_read: run.totalRead,
        new_count: cgovProvenanceCandidates.length,
        updated_count: 0,
        duplicate_count: Math.max(0, (run.totalRead || 0) - cgovProvenanceCandidates.length),
        rejected_count: run.rejectedCount,
        error_code: run.errorCode,
        error_message: run.errorMessage,
        warnings: run.warnings,
        metadata: { scopeKey: run.scopeKey || null }
      }));
      await postOptionalV2Table('source_runs', cgovRunRows, { onConflict: 'run_key' }).catch(() => { });

      const anyCgovOk = cgovOfficialRuns.some((r) => r.status === 'success' || r.status === 'partial');
      if (anyCgovOk) {
        await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-comprasgov`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
        }).catch(() => { });
      }

      for (const run of cgovOfficialRuns) {
        await persistSourceCursor(
          {
            sourceId: 'source-comprasgov',
            scopeKey: run.scopeKey || 'cloud_sweep_mod5',
            cursorValue: run.cursorOut,
            lastRunKey: run.runKey,
            lastStatus: run.status,
            lastErrorCode: run.errorCode,
            lastErrorMessage: run.errorMessage
          },
          { client: supabaseClient }
        ).catch(() => { });
      }
    }

    if (dadosPbOfficialRun) {
      const pbRunRow = {
        run_key: dadosPbOfficialRun.runKey,
        source_id: 'source-portal-estadual-pb',
        trigger_type: 'scheduled',
        started_at: dadosPbOfficialRun.startedAt,
        finished_at: dadosPbOfficialRun.finishedAt,
        duration_ms: dadosPbOfficialRun.durationMs,
        status: dadosPbOfficialRun.status,
        cursor_in: dadosPbOfficialRun.cursorIn,
        cursor_out: dadosPbOfficialRun.cursorOut,
        total_read: sourceStats.dadosPb.scanned,
        new_count: dadosPbProvenanceCandidates.length,
        updated_count: 0,
        duplicate_count: Math.max(0, sourceStats.dadosPb.scanned - dadosPbProvenanceCandidates.length),
        rejected_count: dadosPbOfficialRun.rejectedCount,
        error_code: dadosPbOfficialRun.errorCode,
        error_message: dadosPbOfficialRun.errorMessage,
        warnings: dadosPbOfficialRun.warnings,
        metadata: {
          scopeKey: 'cloud_sweep_pb_ano',
          withoutPncp: sourceStats.dadosPb.withoutPncp,
          termMatches: sourceStats.dadosPb.termMatches,
          orgMatches: sourceStats.dadosPb.orgMatches
        }
      };
      await postOptionalV2Table('source_runs', [pbRunRow], { onConflict: 'run_key' }).catch(() => { });

      if (dadosPbOfficialRun.status === 'success' || dadosPbOfficialRun.status === 'partial') {
        await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-portal-estadual-pb`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
        }).catch(() => { });
      }

      if (dadosPbOfficialRun.cursorOut) {
        await persistSourceCursor(
          {
            sourceId: 'source-portal-estadual-pb',
            scopeKey: 'cloud_sweep_pb_ano',
            cursorValue: dadosPbOfficialRun.cursorOut,
            lastRunKey: dadosPbOfficialRun.runKey,
            lastStatus: dadosPbOfficialRun.status,
            lastErrorCode: dadosPbOfficialRun.errorCode,
            lastErrorMessage: dadosPbOfficialRun.errorMessage
          },
          { client: supabaseClient }
        ).catch(() => { });
      }
    }

    if (tcePeOfficialRuns.length > 0) {
      const peRunRows = tcePeOfficialRuns.map((run) => ({
        run_key: run.runKey,
        source_id: 'source-tce-pe',
        trigger_type: 'scheduled',
        started_at: run.startedAt,
        finished_at: run.finishedAt,
        duration_ms: run.durationMs,
        status: run.status,
        cursor_in: run.cursorIn,
        cursor_out: run.cursorOut,
        total_read: run.totalRead,
        new_count: tcePeProvenanceCandidates.length,
        updated_count: 0,
        duplicate_count: Math.max(0, (run.totalRead || 0) - tcePeProvenanceCandidates.length),
        rejected_count: run.rejectedCount,
        error_code: run.errorCode,
        error_message: run.errorMessage,
        warnings: run.warnings,
        metadata: { scopeKey: run.scopeKey || null }
      }));
      await postOptionalV2Table('source_runs', peRunRows, { onConflict: 'run_key' }).catch(() => { });

      const anyPeOk = tcePeOfficialRuns.some((r) => r.status === 'success' || r.status === 'partial');
      if (anyPeOk) {
        await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-tce-pe`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
        }).catch(() => { });
      }

      const lastPeRun = tcePeOfficialRuns[tcePeOfficialRuns.length - 1];
      if (lastPeRun?.cursorOut) {
        await persistSourceCursor(
          {
            sourceId: 'source-tce-pe',
            scopeKey: 'cloud_sweep_tcepe_remessa',
            cursorValue: lastPeRun.cursorOut,
            lastRunKey: lastPeRun.runKey,
            lastStatus: anyPeOk ? 'success' : lastPeRun.status,
            lastErrorCode: lastPeRun.errorCode,
            lastErrorMessage: lastPeRun.errorMessage
          },
          { client: supabaseClient }
        ).catch(() => { });
      }
    }

    if (includeTceCe && includeFutureContracts && sourceStats.futureContracts.ceScanned > 0) {
      const ceMatchedCount = relevantContracts.filter((c) => c.source_id === 'source-tce-ce').length;
      const ceRunRow = {
        run_key: `tce-ce-contracts:${startedAt}`,
        source_id: 'source-tce-ce',
        trigger_type: 'scheduled',
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startedAt,
        status: 'success',
        total_read: sourceStats.futureContracts.ceScanned,
        new_count: ceMatchedCount,
        updated_count: 0,
        duplicate_count: 0,
        rejected_count: 0,
        error_code: null,
        error_message: null,
        warnings: [],
        metadata: { scopeKey: 'cloud_sweep_tcece_contracts' }
      };
      await postOptionalV2Table('source_runs', [ceRunRow], { onConflict: 'run_key' }).catch(() => { });
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-tce-ce`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
      }).catch(() => { });
    }

    if (includeTcePi && (tcePiOfficialRuns.length > 0 || sourceStats.futureContracts.piScanned > 0)) {
      const piContractsMatched = relevantContracts.filter((c) => c.source_id === 'source-tce-pi').length;
      const piRunRow = {
        run_key: `tce-pi-muralic:${startedAt}`,
        source_id: 'source-tce-pi',
        trigger_type: 'scheduled',
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startedAt,
        status: sourceStats.tcePi.status === 'OK' ? 'success' : 'partial',
        total_read: sourceStats.tcePi.scanned + sourceStats.futureContracts.piScanned,
        new_count: tcePiProvenanceCandidates.length + piContractsMatched,
        updated_count: 0,
        duplicate_count: 0,
        rejected_count: 0,
        error_code: null,
        error_message: sourceStats.tcePi.status === 'OK' ? null : sourceStats.tcePi.status,
        warnings: [],
        metadata: { scopeKey: 'cloud_sweep_tcepi_muralic_muralcon' }
      };
      await postOptionalV2Table('source_runs', [piRunRow], { onConflict: 'run_key' }).catch(() => { });
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-tce-pi`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
      }).catch(() => { });
    }

    if (includeTcmBa && sourceStats.tcmBa.unitsChecked > 0) {
      const baRunRow = {
        run_key: `tcm-ba-portal:${startedAt}`,
        source_id: 'source-tcm-ba',
        trigger_type: 'scheduled',
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startedAt,
        status: sourceStats.tcmBa.status === 'OK' ? 'success' : 'partial',
        total_read: sourceStats.tcmBa.scanned,
        new_count: tcmBaProvenanceCandidates.length,
        updated_count: 0,
        duplicate_count: 0,
        rejected_count: 0,
        error_code: null,
        error_message: sourceStats.tcmBa.status === 'OK' ? null : sourceStats.tcmBa.status,
        warnings: [],
        metadata: {
          scopeKey: 'cloud_sweep_tcmba_editais',
          unitsChecked: sourceStats.tcmBa.unitsChecked
        }
      };
      await postOptionalV2Table('source_runs', [baRunRow], { onConflict: 'run_key' }).catch(() => { });
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-tcm-ba`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
      }).catch(() => { });
    }

    if (includeQueridoDiario && sourceStats.queridoDiario.officialApiRead > 0) {
      const qdRunRow = {
        run_key: `querido-diario:${startedAt}`,
        source_id: 'source-querido-diario',
        trigger_type: 'scheduled',
        started_at: new Date(startedAt).toISOString(),
        finished_at: new Date().toISOString(),
        duration_ms: Date.now() - startedAt,
        status: sourceStats.queridoDiario.status === 'OK' ? 'success' : 'partial',
        total_read: sourceStats.queridoDiario.officialApiRead,
        new_count: queridoDiarioProvenanceCandidates.length,
        updated_count: 0,
        duplicate_count: 0,
        rejected_count: 0,
        error_code: null,
        error_message: sourceStats.queridoDiario.status === 'OK' ? null : sourceStats.queridoDiario.status,
        warnings: [],
        metadata: { scopeKey: 'cloud_sweep_querido_diario_ne' }
      };
      await postOptionalV2Table('source_runs', [qdRunRow], { onConflict: 'run_key' }).catch(() => { });
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-querido-diario`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
      }).catch(() => { });
    }

    const runPayload = {
      run_key: `cloud-sweep:${startedAt}`,
      source_id: 'source-pncp',
      trigger_type: 'scheduled',
      started_at: new Date(startedAt).toISOString(),
      finished_at: new Date().toISOString(),
      duration_ms: Date.now() - startedAt,
      status: sourceStats.pncp.status === 'OK' ? 'success' : 'partial',
      total_read:
        sourceStats.pncp.scanned +
        sourceStats.comprasGov.scanned +
        sourceStats.dadosPb.scanned +
        sourceStats.tcePe.scanned +
        sourceStats.tcePi.scanned +
        sourceStats.tcmBa.scanned +
        sourceStats.queridoDiario.scanned +
        sourceStats.pncpPetrobrasFilter.scanned,
      new_count: newAdded,
      updated_count: updatedExisting,
      duplicate_count: updatedExisting,
      rejected_count: skippedDiscarded,
      error_code: sourceStats.pncp.status === 'OK' ? null : 'PARTIAL_SWEEP_WARNING',
      error_message: sourceStats.pncp.status === 'OK' ? null : sourceStats.pncp.status,
      metadata: {
        sources: sourceStats,
        provenancePersisted: provResult.persisted,
        provenanceCount: provResult.count,
        v2HighAdherenceCount
      }
    };

    const runRes = await postOptionalV2Table('source_runs', [runPayload], { onConflict: 'run_key' });
    if (runRes.ok) {
      if (pncpOfficialRun?.cursorOut) {
        await persistSourceCursor(
          {
            sourceId: 'source-pncp',
            scopeKey: 'cloud_sweep_mod6',
            cursorValue: pncpOfficialRun.cursorOut,
            lastRunKey: pncpOfficialRun.runKey,
            lastStatus: pncpOfficialRun.status,
            lastErrorCode: pncpOfficialRun.errorCode,
            lastErrorMessage: pncpOfficialRun.errorMessage
          },
          { client: supabaseClient }
        ).catch(() => { });
      }
      await fetch(`${supabaseClient.config.url}/rest/v1/sources?id=eq.source-pncp`, {
        method: 'PATCH',
        headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ last_success_at: nowIso, last_error_message: null })
      }).catch(() => { });
    }
  } catch (err) {
    console.warn('[Vellia Cloud Sweep V2] Telemetria V2 opcional ignorada:', err.message);
  }

  // 7. Registra evento resumido sanitizado na Trilha de Auditoria
  await supabaseClient
    .insertAuditLog({
      userName: 'Vellia Agent V2',
      module: 'Ingestão Multifonte',
      action: 'Varredura Cloud V2 Concluída',
      object: `PNCP (${sourceStats.pncp.scanned}) • Compras.gov API (${sourceStats.comprasGov.officialApiRead}) • Compras PB (${sourceStats.dadosPb.scanned}) • TCE-PE (${sourceStats.tcePe.scanned}) • TCE-CE (${sourceStats.futureContracts.ceScanned}) • ARP (${sourceStats.futureArp.relevant})`,
      diffAfter: redactSecretsFromObject(summary),
      result: 'SUCESSO'
    })
    .catch(() => { });

  console.log(JSON.stringify(summary, null, 2));
  return summary;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('cloud-sweep-sync.mjs')) {
  runCloudSweep().catch((err) => {
    console.error('[Vellia Cloud Sweep V2] Erro fatal:', err);
    process.exit(1);
  });
}
