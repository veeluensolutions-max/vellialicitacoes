#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — VERIFICAÇÃO LIVE PERMITIDA (FASE 2 — READ-ONLY)
 * Executa consultas reais de baixo impacto nas APIs oficiais validadas:
 *   1. PNCP Consulta v1 (OpenAPI healthCheck + paginação multi-página em /publicacao + /proposta + status + anexos)
 *   2. Compras.gov.br Dados Abertos MGI (OpenAPI healthCheck + paginação multi-página 14.133 + detalhe + itens CATSER)
 *   3. Prova de idempotência ao vivo (2ª passada sobre os mesmos dados = 0 duplicatas e 0 novos registros falsos)
 *   4. Plano de agendamento por fonte (buildSourceSchedulePlan)
 *
 * MODO 100% READ-ONLY: NÃO grava nada no Supabase de produção.
 */

import { CANONICAL_V2_SOURCES } from '../src/services/v2/v2CatalogModels.js';
import { createPncpOfficialAdapter } from '../src/services/v2/adapters/pncpOfficialAdapter.js';
import { createComprasGovOfficialAdapter } from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';
import {
  runPublicIngestionPipeline,
  buildSourceSchedulePlan,
  computeOverlappingWindow
} from '../src/services/v2/publicIngestionPipeline.js';

async function safeCheck(fn) {
  try {
    return await fn();
  } catch (err) {
    return { ok: false, status: err.status || null, error: err.message };
  }
}

async function main() {
  const pncpAdapter = createPncpOfficialAdapter();
  const cgovAdapter = createComprasGovOfficialAdapter();

  // 1. Health checks oficiais via OpenAPI 3.1.0 (com tolerância a lentidão temporária)
  const [pncpHealth, cgovHealth] = await Promise.all([
    safeCheck(() => pncpAdapter.healthCheck({ signal: AbortSignal.timeout(20000) })),
    safeCheck(() => cgovAdapter.healthCheck({ signal: AbortSignal.timeout(20000) }))
  ]);

  const now = new Date();
  const overlapWindow = computeOverlappingWindow({ lastCursor: null, lookbackDays: 2, overlapDays: 1, now });

  // 2. Executa o pipeline oficial V2 com paginação multi-página (maxPages: 2) em modo READ-ONLY
  const pipelineResult = await runPublicIngestionPipeline(
    [
      {
        sourceId: 'source-pncp',
        adapter: pncpAdapter,
        scopeKey: 'live_verify_mod6_publicacao',
        cursorIn: null,
        maxPages: 2,
        context: {
          now,
          lookbackDays: 2,
          overlapDays: 1,
          endpointMode: 'publicacao',
          codigoModalidadeContratacao: 6,
          pagina: 1,
          tamanhoPagina: 10
        }
      },
      {
        sourceId: 'source-comprasgov',
        adapter: cgovAdapter,
        scopeKey: 'live_verify_mod6_14133',
        cursorIn: null,
        maxPages: 2,
        context: {
          now,
          lookbackDays: 2,
          overlapDays: 1,
          codigoModalidade: 6,
          pagina: 1,
          tamanhoPagina: 10
        }
      }
    ],
    {
      persistToCloud: false,
      triggerType: 'test',
      timeoutMs: 25000,
      maxAttempts: 2
    }
  );

  // 3. Prova da rota oficial PNCP /contratacoes/proposta (propostas em aberto)
  const pncpPropostaSample = await safeCheck(async () => {
    const res = await pncpAdapter.discover(null, {
      now,
      endpointMode: 'proposta',
      codigoModalidadeContratacao: 6,
      pagina: 1,
      tamanhoPagina: 10,
      signal: AbortSignal.timeout(25000)
    });
    return {
      ok: true,
      httpStatus: res.meta?.httpStatus,
      totalRegistros: res.meta?.totalRegistros ?? 0,
      itemsRead: res.items.length,
      warnings: res.warnings
    };
  });

  // 4. Consulta real de detalhe/anexo/status e itens CATSER para 1 item de cada fonte
  const firstPncpOpp = pipelineResult.opportunities.find((o) => o.sources?.includes('source-pncp') && o.idPncp);
  const firstCgovOpp = pipelineResult.opportunities.find((o) => o.sources?.includes('source-comprasgov') && o.idCompra);

  let pncpDetailsSample = null;
  if (firstPncpOpp?.idPncp) {
    pncpDetailsSample = await safeCheck(async () => {
      const [det, statusCheck] = await Promise.all([
        pncpAdapter.fetchDetails(firstPncpOpp.idPncp, { signal: AbortSignal.timeout(15000) }),
        pncpAdapter.verifyOpportunityStatus(firstPncpOpp.idPncp, { signal: AbortSignal.timeout(15000) })
      ]);
      return {
        idPncp: firstPncpOpp.idPncp,
        attachmentsCount: det.attachments.length,
        firstAttachmentTitle: det.attachments[0]?.title || null,
        sourceStatusVerified: statusCheck.verified,
        sourceSituation: statusCheck.situation || null
      };
    });
  }

  let cgovDetailSample = null;
  if (firstCgovOpp?.idCompra) {
    cgovDetailSample = await safeCheck(async () => {
      const det = await cgovAdapter.fetchDetails(firstCgovOpp.idCompra, {
        includeItems: true,
        signal: AbortSignal.timeout(20000)
      });
      return {
        idCompra: firstCgovOpp.idCompra,
        idPncp: det?.idPncp || null,
        canonicalKey: det?.canonicalKey || null,
        valueStatus: det?.valueStatus || null,
        itemsCount: Array.isArray(det?.items) ? det.items.length : 0,
        firstItemDesc: det?.items?.[0]?.descricaoResumida || det?.items?.[0]?.materialOuServicoNome || null
      };
    });
  }

  // 5. Prova de idempotência ao vivo (reexecuta 1 página sobre existingOpportunities -> 0 duplicatas)
  const idempotencyCheck = await runPublicIngestionPipeline(
    [
      {
        sourceId: 'source-comprasgov',
        adapter: {
          sourceId: 'source-comprasgov',
          healthCheck: async () => ({ ok: true }),
          fetchDetails: async () => null,
          discover: async () => ({
            items: pipelineResult.opportunities.filter((o) => o.sources?.includes('source-comprasgov')).slice(0, 5),
            nextCursor: JSON.stringify({ hasMore: false }),
            stats: { totalRead: Math.min(5, pipelineResult.opportunities.length), rejectedCount: 0 }
          })
        },
        scopeKey: 'idempotency_replay'
      }
    ],
    {
      persistToCloud: false,
      existingOpportunities: pipelineResult.opportunities
    }
  );

  const schedulePlan = buildSourceSchedulePlan(CANONICAL_V2_SOURCES, pipelineResult.runs, now);

  const output = {
    executedAt: new Date().toISOString(),
    persistToCloud: false,
    overlapWindow: {
      startDate: overlapWindow.startDate.toISOString(),
      endDate: overlapWindow.endDate.toISOString(),
      overlapDays: overlapWindow.overlapDays
    },
    healthChecks: {
      pncp: pncpHealth,
      comprasGov: cgovHealth
    },
    runs: pipelineResult.runs.map((r) => ({
      sourceId: r.sourceId,
      status: r.status,
      pagesFetched: r.pagesFetched,
      durationMs: r.durationMs,
      attempts: r.attempts,
      totalRead: r.totalRead,
      newCount: r.newCount,
      updatedCount: r.updatedCount,
      duplicateCount: r.duplicateCount,
      rejectedCount: r.rejectedCount,
      provenanceCount: r.provenanceCount,
      cursorOut: r.cursorOut,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage
    })),
    pncpPropostaSample,
    detailsVerification: {
      pncpDetailsSample,
      cgovDetailSample
    },
    idempotencyReplay: {
      totalRead: idempotencyCheck.summary.totalRead,
      totalNewOnReplay: idempotencyCheck.summary.totalNew,
      totalMergedOnReplay: idempotencyCheck.summary.totalCrossSourceMerged,
      uniqueOpportunitiesUnchanged:
        idempotencyCheck.summary.uniqueOpportunities === pipelineResult.summary.uniqueOpportunities
    },
    schedulePlanSummary: {
      activeScheduled: schedulePlan.filter((s) => s.status === 'ativa'),
      onDemandOnlyCount: schedulePlan.filter((s) => s.mode === 'on_demand_only').length
    },
    summary: pipelineResult.summary,
    provenancePreview: pipelineResult.provenance.slice(0, 4).map((p) => ({
      source_id: p.source_id,
      external_id: p.external_id,
      opportunity_id: p.opportunity_id,
      published_at: p.published_at,
      payload_hash: p.payload_hash
    }))
  };

  console.log(JSON.stringify(output, null, 2));

  if (pipelineResult.summary.succeededSources < 1) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[verify-phase2-live] Erro fatal:', err);
  process.exit(1);
});
