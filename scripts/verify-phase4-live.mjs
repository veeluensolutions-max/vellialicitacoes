#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — VERIFICAÇÃO LIVE READ-ONLY DA FASE 4 (CONTRATOS & ATAS OFICIAIS)
 * Executa 1 consulta real permitida de baixo impacto (tamanhoPagina=10) em:
 *  - PNCP Contratos (/api/consulta/v1/contratos)
 *  - PNCP Atas (/api/consulta/v1/atas)
 *  - Compras.gov.br ARP Fim de Vigência (/modulo-arp/1.2_consultarARP_FimVigencia)
 * MODO 100% READ-ONLY (ZERO escrita no Supabase).
 */

import {
  createPncpContractsAdapter,
  createPncpAtasAdapter,
  createComprasGovArpAdapter
} from '../src/services/v2/adapters/futureRadarAdapters.js';
import { executeAdapterRun } from '../src/services/v2/ingestionRunnerContract.js';

async function main() {
  const now = new Date();
  const contractsAdp = createPncpContractsAdapter();
  const atasAdp = createPncpAtasAdapter();
  const cgovArpAdp = createComprasGovArpAdapter();

  // Executa consultas ao PNCP sequencialmente (evita sobrecarga concorrente no servidor governamental)
  const contractsRun = await executeAdapterRun('source-pncp-contracts', contractsAdp, {
    triggerType: 'test',
    timeoutMs: 25000,
    maxAttempts: 2,
    context: { now, lookbackDays: 2, pagina: 1, tamanhoPagina: 10 }
  });
  const atasRun = await executeAdapterRun('source-pncp-atas', atasAdp, {
    triggerType: 'test',
    timeoutMs: 25000,
    maxAttempts: 2,
    context: { now, lookbackDays: 1, pagina: 1, tamanhoPagina: 10 }
  });
  const cgovArpRun = await executeAdapterRun('source-comprasgov-arp', cgovArpAdp, {
    triggerType: 'test',
    timeoutMs: 20000,
    maxAttempts: 2,
    context: { now, horizonDays: 90, pagina: 1, tamanhoPagina: 10 }
  });

  const summarize = (r) => ({
    sourceId: r.sourceId,
    status: r.status,
    durationMs: r.durationMs,
    totalRead: r.totalRead,
    rejectedCount: r.rejectedCount,
    warningsCount: r.warnings.length,
    cursorOut: r.cursorOut,
    errorCode: r.errorCode,
    sampleEntityType: r.items[0]?.entityType || null,
    sampleEndDate: r.items[0]?.endDate ?? null,
    sampleKnownValue: r.items[0]?.knownValue ?? null
  });

  const out = {
    executedAt: new Date().toISOString(),
    persistToCloud: false,
    runs: [summarize(contractsRun), summarize(atasRun), summarize(cgovArpRun)]
  };

  console.log(JSON.stringify(out, null, 2));
  if (out.runs.filter((r) => r.status === 'success').length < 3) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[verify-phase4-live] Erro fatal:', err);
  process.exit(1);
});
