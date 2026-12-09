/**
 * VELLIA LICITAÇÕES V2 — GERADOR DO PACOTE SQL CONSOLIDADO (001–007 + ROLLBACK 007–001)
 * Gera:
 *  - migrations/000_all_v2_migrations_bundle.sql
 *  - migrations/rollback/000_all_v2_migrations_rollback_bundle.sql
 *
 * 100% determinístico, idempotente, aditivo e seguro para colar diretamente no Supabase SQL Editor.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const UP_FILES = [
  '001_v2_foundation.sql',
  '002_v2_validated_public_sources.sql',
  '003_v2_qualification_taxonomy.sql',
  '004_v2_future_radar.sql',
  '005_v2_private_procurement.sql',
  '006_v2_commercial_pipeline.sql',
  '007_v2_security_rls_hardening.sql',
  '008_v2_wave1_source_evidence.sql',
  '009_v2_phase1_catalog_expansion.sql',
  '010_v2_wave2_source_evidence.sql',
  '011_v2_phase5_private_procurement_enhancements.sql',
  '013_v2_wave3_official_sources_and_b2b_audit.sql',
  '014_v2_wave4_tcm_ba_official_source.sql',
  '015_v2_wave5_querido_diario_official_source.sql',
  '016_v2_free_tier_optimization.sql'
];

const DOWN_FILES = [
  '016_v2_free_tier_optimization_down.sql',
  '015_v2_wave5_querido_diario_official_source_down.sql',
  '014_v2_wave4_tcm_ba_official_source_down.sql',
  '013_v2_wave3_official_sources_and_b2b_audit_down.sql',
  '011_v2_phase5_private_procurement_enhancements_down.sql',
  '010_v2_wave2_source_evidence_down.sql',
  '009_v2_phase1_catalog_expansion_down.sql',
  '008_v2_wave1_source_evidence_down.sql',
  '007_v2_security_rls_hardening_down.sql',
  '006_v2_commercial_pipeline_down.sql',
  '005_v2_private_procurement_down.sql',
  '004_v2_future_radar_down.sql',
  '003_v2_qualification_taxonomy_down.sql',
  '002_v2_validated_public_sources_down.sql',
  '001_v2_foundation_down.sql'
];

function stripTrailingVerificationSelect(sql) {
  // Remove o bloco SELECT de verificação ao final de cada migração individual
  // para substituir por um único resumo consolidado ao final do pacote.
  const lines = sql.replace(/\r\n/g, '\n').split('\n');
  let cutIndex = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim();
    if (/^SELECT\b/i.test(trimmed)) {
      cutIndex = i;
      if (i > 0 && /^--\s*Verificação final/i.test(lines[i - 1].trim())) {
        cutIndex = i - 1;
      }
      break;
    }
    // Se encontrar outro comando DDL/DML antes de um SELECT, não corta nada
    if (/^(CREATE|ALTER|DROP|INSERT|UPDATE|GRANT|DO)\b/i.test(trimmed)) {
      break;
    }
  }
  return lines.slice(0, cutIndex).join('\n').trim();
}

function hardenPhase1Backfill(sql) {
  // Substitui o UPDATE simples de canonical_key por um CTE com ROW_NUMBER()
  // garantindo zero erro 23505 caso existam dois registros legados com o mesmo id_pncp.
  const legacyUpdateRegex = /UPDATE public\.opportunities\s+SET\s+canonical_key = COALESCE\(canonical_key, NULLIF\(id_pncp, ''\), id\),[\s\S]*?WHERE canonical_key IS NULL;/;

  const safeBackfill = `WITH ranked_legacy AS (
  SELECT
    id,
    COALESCE(NULLIF(id_pncp, ''), id) AS base_key,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(NULLIF(id_pncp, ''), id)
      ORDER BY COALESCE(capture_date, last_updated, NOW()) ASC, id ASC
    ) AS rn
  FROM public.opportunities
  WHERE canonical_key IS NULL
)
UPDATE public.opportunities o
SET
  canonical_key = CASE
    WHEN r.rn = 1 AND NOT EXISTS (
      SELECT 1 FROM public.opportunities existing WHERE existing.canonical_key = r.base_key
    ) THEN r.base_key
    ELSE r.base_key || '::legacy-dup::' || o.id
  END,
  value_status = CASE
    WHEN COALESCE(o.estimated_value, '') ILIKE '%sigiloso%' THEN 'sigiloso'
    WHEN COALESCE(o.estimated_value, '') ~ '^R\\$\\s*[0-9]' THEN 'estimado'
    ELSE 'nao_informado'
  END
FROM ranked_legacy r
WHERE o.id = r.id
  AND o.canonical_key IS NULL;`;

  let patched = sql.replace(legacyUpdateRegex, safeBackfill);
  // Torna ALTER PUBLICATION tolerante a undefined_object além de duplicate_object
  patched = patched.replace(
    /EXCEPTION WHEN duplicate_object THEN NULL;/g,
    'EXCEPTION WHEN duplicate_object OR undefined_object THEN NULL;'
  );
  return patched;
}

function buildUpBundle() {
  const header = `-- ============================================================================
-- VELLIA LICITAÇÕES V2 — PACOTE SQL CONSOLIDADO ÚNICO (MIGRAÇÕES 001–011 + 013–016)
-- Nota: Migração 012 (cutover Auth/RBAC) permanece propositalmente separada
--       para execução pós-provisionamento de usuários em auth.users.
-- Empresas: Excelência Ambiental & Veeluen Solutions
--
-- COMO USAR NO SUPABASE SQL EDITOR:
--   1. Faça backup/snapshot prévio em Database -> Backups no painel do Supabase.
--   2. Cole todo o conteúdo deste arquivo em SQL Editor -> New Query e clique em RUN.
--   3. 100% ADITIVO E IDEMPOTENTE: seguro para reexecução; preserva 100% das tabelas
--      e registros legados (opportunities, access_users, audit_logs, document_vault,
--      connected_portals, internal_chat_messages).
--   4. Rollback único correspondente:
--      migrations/rollback/000_all_v2_migrations_rollback_bundle.sql
-- ============================================================================

BEGIN;
`;

  const sections = UP_FILES.map((fileName, idx) => {
    const raw = fs.readFileSync(path.join(ROOT, 'migrations', fileName), 'utf8');
    let body = stripTrailingVerificationSelect(raw);
    if (fileName === '001_v2_foundation.sql') {
      body = hardenPhase1Backfill(body);
    }
    return [
      `-- ############################################################################`,
      `-- PARTE ${idx + 1}/${UP_FILES.length} — ${fileName}`,
      `-- ############################################################################`,
      body
    ].join('\n');
  });

  const footer = `
COMMIT;

-- ============================================================================
-- VERIFICAÇÃO FINAL CONSOLIDADA (TODAS AS TABELAS V2 CRIADAS + BASE LEGADA)
-- ============================================================================
SELECT
  (SELECT COUNT(*) FROM public.opportunities) AS editais_legados_preservados,
  (SELECT COUNT(*) FROM public.sources) AS v2_fontes_total,
  (SELECT COUNT(*) FROM public.sources WHERE status = 'ativa') AS v2_fontes_ativas,
  (SELECT COUNT(*) FROM public.buyers) AS v2_compradores,
  (SELECT COUNT(*) FROM public.opportunity_sources) AS v2_proveniencias,
  (SELECT COUNT(*) FROM public.service_taxonomy) AS v2_servicos_taxonomia,
  (SELECT COUNT(*) FROM public.private_platforms) AS v2_plataformas_privadas,
  (SELECT COUNT(*) FROM public.private_target_accounts) AS v2_alvos_privados,
  (SELECT COUNT(*) FROM public.private_invitations) AS v2_convites_privados,
  (SELECT COUNT(*) FROM public.commercial_pipeline) AS v2_itens_funil,
  (SELECT COUNT(*) FROM public.data_retention_policies) AS v2_politicas_lgpd;
`;

  return `${header}\n${sections.join('\n\n')}\n${footer}`;
}

function buildDownBundle() {
  const header = `-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK CONSOLIDADO ÚNICO (ORDEM REVERSA: 016, 015, 014, 013, 011–001)
-- Remove EXCLUSIVAMENTE os objetos criados pelas migrações V2 (001–011 + 013–016).
-- Preserva 100% intactas todas as tabelas e registros legados originais.
-- ============================================================================

BEGIN;
`;

  const sections = DOWN_FILES.map((fileName, idx) => {
    const raw = fs.readFileSync(path.join(ROOT, 'migrations', 'rollback', fileName), 'utf8')
      .replace(/\r\n/g, '\n')
      .trim();
    return [
      `-- ############################################################################`,
      `-- ROLLBACK ${idx + 1}/${DOWN_FILES.length} — ${fileName}`,
      `-- ############################################################################`,
      raw
    ].join('\n');
  });

  const footer = `
COMMIT;

SELECT (SELECT COUNT(*) FROM public.opportunities) AS editais_legados_intactos;
`;

  return `${header}\n${sections.join('\n\n')}\n${footer}`;
}

const upOutPath = path.join(ROOT, 'migrations', '000_all_v2_migrations_bundle.sql');
const downOutPath = path.join(ROOT, 'migrations', 'rollback', '000_all_v2_migrations_rollback_bundle.sql');

const upSql = buildUpBundle();
const downSql = buildDownBundle();

fs.writeFileSync(upOutPath, upSql, 'utf8');
fs.writeFileSync(downOutPath, downSql, 'utf8');

console.log(
  JSON.stringify(
    {
      generatedUp: path.relative(ROOT, upOutPath),
      upLines: upSql.split('\n').length,
      generatedDown: path.relative(ROOT, downOutPath),
      downLines: downSql.split('\n').length
    },
    null,
    2
  )
);
