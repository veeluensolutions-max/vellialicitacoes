/**
 * VELLIA LICITAÇÕES V2 — APLICADOR DE MIGRAÇÕES PARA NEON (LAKEBASE POSTGRES 18)
 *
 * Usa DATABASE_URL_UNPOOLED (conexão direta recomendada pela Neon para DDL/migrações)
 * carregada do ambiente ou de .env.local (nunca imprime credenciais).
 *
 * Aplica de forma 100% idempotente:
 *   1. migrations/neon/000_neon_base_tables.sql (6 tabelas base)
 *   2. Migrações V2 001–006, 008–011, 013–016 adaptadas para PostgreSQL 18 padrão
 *      (sem roles/policies/publicação exclusivas do Supabase).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function loadEnvFileIntoProcess(fileName) {
  const fullPath = path.join(ROOT, fileName);
  if (!fs.existsSync(fullPath)) return;
  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

/**
 * Remove declarações exclusivas do Supabase (roles anon/authenticated/service_role,
 * CREATE/DROP POLICY usando auth.uid(), e ALTER PUBLICATION supabase_realtime)
 * preservando 100% das tabelas, índices, constraints, funções utilitárias e seeds.
 */
function adaptSupabaseMigrationForNeon(sql) {
  let out = sql.replace(/\r\n/g, '\n');

  // Remove blocos DO $$ que manipulam apenas supabase_realtime
  out = out.replace(/DO \$\$[\s\S]*?supabase_realtime[\s\S]*?END \$\$;/gi, '-- [neon] publicação supabase_realtime omitida');

  // Remove GRANT/REVOKE que referenciam roles exclusivas do Supabase (anon, authenticated, service_role)
  out = out.replace(/^\s*(?:GRANT|REVOKE)\b[^;]*\b(?:anon|authenticated|service_role)\b[^;]*;/gmi, '-- [neon] grant/revoke supabase omitido');

  // Remove ENABLE ROW LEVEL SECURITY e CREATE/DROP POLICY (no Neon a autorização fica na API server-side)
  out = out.replace(/^\s*ALTER\s+TABLE\b[^;]*\bENABLE\s+ROW\s+LEVEL\s+SECURITY\s*;/gmi, '-- [neon] RLS omitido');
  out = out.replace(/^\s*DROP\s+POLICY\b[^;]*;/gmi, '-- [neon] drop policy omitido');
  out = out.replace(/^\s*CREATE\s+POLICY\b[\s\S]*?;/gmi, '-- [neon] create policy omitido');

  return out;
}

const V2_MIGRATION_FILES = [
  '001_v2_foundation.sql',
  '002_v2_validated_public_sources.sql',
  '003_v2_qualification_taxonomy.sql',
  '004_v2_future_radar.sql',
  '005_v2_private_procurement.sql',
  '006_v2_commercial_pipeline.sql',
  '008_v2_wave1_source_evidence.sql',
  '009_v2_phase1_catalog_expansion.sql',
  '010_v2_wave2_source_evidence.sql',
  '011_v2_phase5_private_procurement_enhancements.sql',
  '013_v2_wave3_official_sources_and_b2b_audit.sql',
  '014_v2_wave4_tcm_ba_official_source.sql',
  '015_v2_wave5_querido_diario_official_source.sql',
  '016_v2_free_tier_optimization.sql'
];

async function run() {
  loadEnvFileIntoProcess('.env.local');
  loadEnvFileIntoProcess('.env');

  // Preferir conexão direta (unpooled) para DDL/migrações
  const connectionString = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    console.error('[Neon Migrate] DATABASE_URL_UNPOOLED / DATABASE_URL não encontrada no ambiente ou .env.local.');
    process.exit(1);
  }

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: true }
  });

  await client.connect();
  console.log('[Neon Migrate] Conectado ao Neon (Lakebase Postgres). Aplicando esquema completo...');

  try {
    // 1. Base tables
    const baseSql = fs.readFileSync(path.join(ROOT, 'migrations/neon/000_neon_base_tables.sql'), 'utf8');
    await client.query(baseSql);
    console.log('[Neon Migrate] ✓ 000_neon_base_tables.sql aplicado.');

    // 2. V2 migrations
    for (const fileName of V2_MIGRATION_FILES) {
      const raw = fs.readFileSync(path.join(ROOT, 'migrations', fileName), 'utf8');
      const adapted = adaptSupabaseMigrationForNeon(raw);
      await client.query(adapted);
      console.log(`[Neon Migrate] ✓ ${fileName} aplicado.`);
    }

    // 3. Verificação final real
    const summaryRes = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM public.opportunities)::int AS opportunities,
        (SELECT COUNT(*) FROM public.access_users)::int AS access_users,
        (SELECT COUNT(*) FROM public.sources)::int AS sources_total,
        (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa')::int AS sources_ativas,
        (SELECT COUNT(*) FROM public.buyers)::int AS buyers,
        (SELECT COUNT(*) FROM public.buyer_sources)::int AS buyer_sources,
        (SELECT COUNT(*) FROM public.service_taxonomy)::int AS service_taxonomy,
        (SELECT COUNT(*) FROM public.private_platforms)::int AS private_platforms,
        (SELECT COUNT(*) FROM public.private_target_accounts)::int AS private_target_accounts,
        (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE')::int AS total_tables,
        pg_size_pretty(pg_database_size(current_database())) AS db_size
    `);

    console.log('[Neon Migrate] RESUMO FINAL:');
    console.log(JSON.stringify(summaryRes.rows[0], null, 2));
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('[Neon Migrate] Falha na migração:', err.message);
  process.exit(1);
});
