#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — SEED IDEMPOTENTE DE FONTES, COMPRADORES E VÍNCULOS (FASES 1 & 2)
 *
 * Modos de uso:
 *   node scripts/seed-v2-catalog.mjs --dry-run                   (padrão seguro: apenas valida e exibe plano)
 *   node scripts/seed-v2-catalog.mjs --dry-run --all-to-validate (seed inicial conservador: todas as fontes em a_validar/manual)
 *   node scripts/seed-v2-catalog.mjs --apply                     (aplica upsert idempotente no Supabase após migração 001/002)
 *
 * Regra absoluta: NUNCA marca fontes candidatas como ativas e NUNCA apaga registros existentes.
 */

import { supabaseClient } from '../src/services/cloud/supabaseClient.js';
import { buildIdempotentCatalogSeed, SOURCE_STATUS } from '../src/services/v2/v2CatalogModels.js';

const args = new Set(process.argv.slice(2));
const apply = args.has('--apply');
const allToValidate = args.has('--all-to-validate');

function configureSupabaseFromEnv() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || supabaseClient.config?.url;
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY;
  if (url && key) supabaseClient.saveConfig(url, key, { persistToBrowser: false });
}

async function postIdempotent(table, rows, conflictColumns = null) {
  const query = conflictColumns ? `?on_conflict=${encodeURIComponent(conflictColumns)}` : '';
  const url = `${supabaseClient.config.url}/rest/v1/${table}${query}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: supabaseClient.getHeaders({
      // Preserva edições humanas existentes (equivalente a ON CONFLICT DO NOTHING)
      Prefer: 'resolution=ignore-duplicates, return=minimal'
    }),
    body: JSON.stringify(rows)
  });

  if (res.status === 404) {
    throw new Error(`Tabela public.${table} não encontrada (HTTP 404). Aplique migrations/001_v2_foundation.sql primeiro.`);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Falha ao aplicar seed em public.${table} (HTTP ${res.status}): ${errText}`);
  }
  return rows.length;
}

async function main() {
  const seed = buildIdempotentCatalogSeed({ allToValidate });

  const sourceRows = seed.sources.map((s) => ({
    id: s.id,
    slug: s.slug,
    name: s.name,
    short_name: s.shortName,
    source_type: s.sourceType,
    category: s.category,
    base_url: s.baseUrl || null,
    docs_url: s.docsUrl || null,
    method: s.method,
    status: s.status,
    priority: s.priority,
    uf: s.uf || 'BR',
    esfera: s.esfera || 'ALL',
    schedule_cron: s.scheduleCron || null,
    schedule_interval_minutes: s.scheduleIntervalMinutes ?? null,
    terms_checked_at: s.termsCheckedAt || null,
    terms_notes: s.termsNotes || null,
    is_active: s.status === SOURCE_STATUS.ATIVA && s.isActive === true,
    metadata: {
      executionMode: s.executionMode || 'candidate',
      corsAllowed: s.corsAllowed ?? null,
      openApiUrl: s.openApiUrl || null
    }
  }));

  const buyerRows = seed.buyers.map((b) => ({
    id: b.id,
    slug: b.slug,
    legal_name: b.legalName,
    trade_name: b.tradeName,
    group_name: b.groupName || null,
    segment: b.segment,
    city: b.city || null,
    uf: b.uf || 'BR',
    esfera: b.esfera || 'ALL',
    priority: b.priority,
    official_url: b.officialUrl || null,
    supplier_status: b.supplierStatus,
    company_affinity: b.companyAffinity,
    notes: b.notes || null
  }));

  const activeIds = sourceRows.filter((s) => s.status === SOURCE_STATUS.ATIVA).map((s) => s.id);
  const toValidateIds = sourceRows.filter((s) => s.status === SOURCE_STATUS.A_VALIDAR).map((s) => s.id);
  const manualIds = sourceRows.filter((s) => s.status === SOURCE_STATUS.DISPONIVEL_MANUALMENTE).map((s) => s.id);
  const pausedIds = sourceRows.filter((s) => s.status === SOURCE_STATUS.PAUSADA).map((s) => s.id);

  const report = {
    mode: apply ? 'APPLY' : 'DRY_RUN',
    allToValidate,
    counts: {
      sources: sourceRows.length,
      sourcesActive: activeIds.length,
      sourcesToValidate: toValidateIds.length,
      sourcesManual: manualIds.length,
      sourcesPaused: pausedIds.length,
      buyers: buyerRows.length,
      buyerSources: seed.buyerSources.length
    },
    activeIds,
    toValidateIds,
    manualIds,
    pausedIds
  };

  if (!apply) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  configureSupabaseFromEnv();
  await postIdempotent('sources', sourceRows, 'id');
  await postIdempotent('buyers', buyerRows, 'id');
  await postIdempotent('buyer_sources', seed.buyerSources, 'buyer_id,source_id');

  console.log(JSON.stringify({ ...report, applied: true }, null, 2));
}

main().catch((err) => {
  console.error('[seed-v2-catalog] Erro:', err.message);
  process.exit(1);
});
