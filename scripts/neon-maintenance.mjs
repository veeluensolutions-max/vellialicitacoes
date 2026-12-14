/**
 * VELLIA LICITAÇÕES V2 — MANUTENÇÃO AUTOMÁTICA DO NEON POSTGRES (FREE TIER)
 * Compacta payloads brutos antigos (sem excluir oportunidades) e aplica retenção de logs
 * para manter o banco leve (< 50 MB) dentro da cota gratuita de 1 GB do Neon.
 *
 * Uso:
 *   node scripts/neon-maintenance.mjs [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getNeonPool } from '../api/_lib/neonDb.js';

function loadLocalEnv() {
  for (const filename of ['.env.local', '.env']) {
    const filePath = path.resolve(process.cwd(), filename);
    if (!fs.existsSync(filePath)) continue;
    const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

export async function runNeonMaintenance({ pool = null, dryRun = false, retentionDays = 30, payloadDays = 60 } = {}) {
  const db = pool || getNeonPool();

  const sizeBeforeRes = await db.query(
    `SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
            pg_database_size(current_database())::bigint AS db_bytes`
  );
  const sizeBefore = sizeBeforeRes.rows[0] || { db_size: 'n/a', db_bytes: 0 };

  const summary = {
    dryRun,
    sizeBefore: sizeBefore.db_size,
    bytesBefore: Number(sizeBefore.db_bytes || 0),
    compactedPayloads: 0,
    prunedSourceRuns: 0,
    prunedAuditLogs: 0,
    prunedAlertEvents: 0,
    sizeAfter: sizeBefore.db_size,
    bytesAfter: Number(sizeBefore.db_bytes || 0)
  };

  if (!dryRun) {
    // 1. Compacta raw_payload de oportunidades antigas ou encerradas (nunca deleta oportunidades)
    const compactRes = await db.query(
      `UPDATE public.opportunities
       SET raw_payload = NULL
       WHERE raw_payload IS NOT NULL
         AND (
           updated_at < NOW() - ($1::int * INTERVAL '1 day')
           OR (status IN ('ENCERRADA', 'REVOGADA', 'ANULADA', 'SUSPENSA') AND updated_at < NOW() - INTERVAL '15 days')
         )`,
      [payloadDays]
    );
    summary.compactedPayloads = compactRes.rowCount || 0;

    // 2. Retenção de telemetria de execuções (mantém últimos N dias)
    const runsRes = await db.query(
      `DELETE FROM public.source_runs
       WHERE started_at < NOW() - ($1::int * INTERVAL '1 day')`,
      [retentionDays]
    );
    summary.prunedSourceRuns = runsRes.rowCount || 0;

    // 3. Retenção de logs de auditoria operacionais antigos (> 90 dias)
    const auditRes = await db.query(
      `DELETE FROM public.audit_logs
       WHERE created_at < NOW() - INTERVAL '90 days'`
    ).catch(() => ({ rowCount: 0 }));
    summary.prunedAuditLogs = auditRes.rowCount || 0;

    // 4. Retenção de alertas já lidos/dispensados antigos
    const alertsRes = await db.query(
      `DELETE FROM public.alert_events
       WHERE status IN ('READ', 'DISMISSED', 'lido', 'dispensado')
         AND created_at < NOW() - ($1::int * INTERVAL '1 day')`,
      [retentionDays]
    ).catch(() => ({ rowCount: 0 }));
    summary.prunedAlertEvents = alertsRes.rowCount || 0;

    const sizeAfterRes = await db.query(
      `SELECT pg_size_pretty(pg_database_size(current_database())) AS db_size,
              pg_database_size(current_database())::bigint AS db_bytes`
    );
    const sizeAfter = sizeAfterRes.rows[0] || sizeBefore;
    summary.sizeAfter = sizeAfter.db_size;
    summary.bytesAfter = Number(sizeAfter.db_bytes || 0);
  }

  return summary;
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  loadLocalEnv();
  const dryRun = process.argv.includes('--dry-run');
  runNeonMaintenance({ dryRun })
    .then((res) => {
      console.log('=== NEON MAINTENANCE SUMMARY ===');
      console.log(JSON.stringify(res, null, 2));
      if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(
          process.env.GITHUB_STEP_SUMMARY,
          `### Manutenção Neon Postgres\n- Tamanho antes: **${res.sizeBefore}** | depois: **${res.sizeAfter}**\n- Payloads compactados: **${res.compactedPayloads}**\n- Logs podados: source_runs=${res.prunedSourceRuns}, audit_logs=${res.prunedAuditLogs}, alert_events=${res.prunedAlertEvents}\n`
        );
      }
      return getNeonPool().end();
    })
    .catch(async (err) => {
      console.error('[Neon Maintenance] Falha:', err.message);
      await getNeonPool().end().catch(() => {});
      process.exit(1);
    });
}
