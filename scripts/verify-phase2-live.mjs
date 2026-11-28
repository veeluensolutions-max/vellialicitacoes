#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — VERIFICAÇÃO LIVE PERMITIDA (FASE 2 — READ-ONLY)
 * Executa 1 consulta real de baixo impacto nas APIs oficiais validadas:
 *   1. PNCP Consulta v1 (OpenAPI healthCheck + 1 página de 10 pregões + anexos do 1º item)
 *   2. Compras.gov.br Dados Abertos MGI (OpenAPI healthCheck + 1 página de 10 pregões 14.133 + 1 detalhe por ID)
 *
 * MODO 100% READ-ONLY: NÃO grava nada no Supabase de produção.
 * Registra e imprime cursor, métricas, latência, erros (se houver) e registros de proveniência gerados.
 */

import { createPncpOfficialAdapter } from '../src/services/v2/adapters/pncpOfficialAdapter.js';
import { createComprasGovOfficialAdapter } from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';
import { runPublicIngestionPipeline } from '../src/services/v2/publicIngestionPipeline.js';

async function main() {
  const pncpAdapter = createPncpOfficialAdapter();
  const cgovAdapter = createComprasGovOfficialAdapter();

  // 1. Health checks oficiais via OpenAPI 3.1.0
  const [pncpHealth, cgovHealth] = await Promise.all([
    pncpAdapter.healthCheck(),
    cgovAdapter.healthCheck()
  ]);

  // Usa janela curta de 3 dias baseada na data atual do servidor/execução (baixo impacto)
  const now = new Date();

  // 2. Executa o pipeline oficial V2 em modo READ-ONLY (persistToCloud: false)
  const pipelineResult = await runPublicIngestionPipeline(
    [
      {
        sourceId: 'source-pncp',
        adapter: pncpAdapter,
        scopeKey: 'live_verify_mod6',
        cursorIn: null,
        context: { now, lookbackDays: 3, codigoModalidadeContratacao: 6, pagina: 1, tamanhoPagina: 10 }
      },
      {
        sourceId: 'source-comprasgov',
        adapter: cgovAdapter,
        scopeKey: 'live_verify_mod6',
        cursorIn: null,
        context: { now, lookbackDays: 3, codigoModalidade: 6, pagina: 1, tamanhoPagina: 10 }
      }
    ],
    {
      persistToCloud: false,
      triggerType: 'test',
      timeoutMs: 20000,
      maxAttempts: 2
    }
  );

  // 3. Consulta real de detalhe/anexo para 1 item de cada fonte (prova completa do contrato fetchDetails)
  const firstPncpOpp = pipelineResult.opportunities.find((o) => o.sources?.includes('source-pncp') && o.idPncp);
  const firstCgovOpp = pipelineResult.opportunities.find((o) => o.sources?.includes('source-comprasgov') && o.idCompra);

  let pncpAttachmentsSample = null;
  if (firstPncpOpp?.idPncp) {
    try {
      const det = await pncpAdapter.fetchDetails(firstPncpOpp.idPncp);
      pncpAttachmentsSample = {
        idPncp: firstPncpOpp.idPncp,
        attachmentsCount: det.attachments.length,
        firstAttachmentTitle: det.attachments[0]?.title || null
      };
    } catch (err) {
      pncpAttachmentsSample = { idPncp: firstPncpOpp.idPncp, error: err.message };
    }
  }

  let cgovDetailSample = null;
  if (firstCgovOpp?.idCompra) {
    try {
      const det = await cgovAdapter.fetchDetails(firstCgovOpp.idCompra);
      cgovDetailSample = {
        idCompra: firstCgovOpp.idCompra,
        idPncp: det?.idPncp || null,
        canonicalKey: det?.canonicalKey || null,
        valueStatus: det?.valueStatus || null
      };
    } catch (err) {
      cgovDetailSample = { idCompra: firstCgovOpp.idCompra, error: err.message };
    }
  }

  const output = {
    executedAt: new Date().toISOString(),
    persistToCloud: false,
    healthChecks: {
      pncp: pncpHealth,
      comprasGov: cgovHealth
    },
    runs: pipelineResult.runs.map((r) => ({
      sourceId: r.sourceId,
      status: r.status,
      durationMs: r.durationMs,
      attempts: r.attempts,
      totalRead: r.totalRead,
      newCount: r.newCount,
      updatedCount: r.updatedCount,
      duplicateCount: r.duplicateCount,
      rejectedCount: r.rejectedCount,
      provenanceCount: r.provenanceCount,
      cursorIn: r.cursorIn,
      cursorOut: r.cursorOut,
      errorCode: r.errorCode,
      errorMessage: r.errorMessage
    })),
    cursors: pipelineResult.cursors,
    summary: pipelineResult.summary,
    detailsVerification: {
      pncpAttachmentsSample,
      cgovDetailSample
    },
    provenancePreview: pipelineResult.provenance.slice(0, 4).map((p) => ({
      source_id: p.source_id,
      external_id: p.external_id,
      opportunity_id: p.opportunity_id,
      published_at: p.published_at,
      payload_hash: p.payload_hash
    }))
  };

  console.log(JSON.stringify(output, null, 2));

  if (pipelineResult.summary.succeededSources < 2) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[verify-phase2-live] Erro fatal:', err);
  process.exit(1);
});
