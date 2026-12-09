/**
 * VELLIA LICITAÇÕES V2 — SUÍTE DE SEGURANÇA, ISOLAMENTO, ACESSIBILIDADE E REGRESSÃO (FASE 7)
 * Cobre integralmente a matriz de critérios de aceite da Especificação V2 Seção 12:
 * - Proteção SSRF + allowlist de domínios oficiais
 * - Validação de anexos (MIME, extensão executável e tamanho máximo)
 * - Sanitização de HTML não confiável e redação recursiva de segredos em logs
 * - RBAC 4 perfis (ADMIN, GESTOR_EMPRESA/DIRETORIA, ANALISTA, VISUALIZADOR) + isolamento entre empresas
 * - Ausência de senha em texto puro hardcoded + verificação PBKDF2
 * - Auditoria estática de acessibilidade e higiene de segurança na UI
 * - Integridade das 7 migrações SQL (001–007) e seus 7 scripts de rollback correspondentes
 * - Regressão das exportações legadas (CSV + PDF)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  validateExternalOfficialUrl,
  validateAttachmentSafety,
  sanitizeUntrustedHtml,
  neutralizeCsvFormula,
  isSafeHttpUrl,
  redactSecretsFromObject,
  assertAuthorizedAction,
  computeRbacPermissions,
  MAX_ATTACHMENT_BYTES
} from '../src/services/v2/securityGuardService.js';
import { hashPassword, verifyPassword, isPasswordHash } from '../src/services/passwordCrypto.js';
import { ExportReportService } from '../src/services/exportReportService.js';
import {
  CommercialPipelineService,
  computeCommercialIndicators,
  matchesSourceFilter
} from '../src/services/v2/commercialPipelineService.js';
import {
  PrivateProcurementService,
  PRIVATE_SUPPLIER_STATUS,
  CANONICAL_PRIVATE_TARGETS
} from '../src/services/v2/privateProcurementService.js';
import {
  CANONICAL_V2_SOURCES,
  CANONICAL_V2_BUYERS,
  buildIdempotentCatalogSeed
} from '../src/services/v2/v2CatalogModels.js';
import { FutureRadarService } from '../src/services/v2/futureRadarService.js';
import { applyContractAmendment, FUTURE_ENTITY_TYPE } from '../src/services/v2/adapters/futureRadarAdapters.js';
import { AlertCenterV2Service } from '../src/services/v2/alertCenterV2Service.js';
import {
  evaluateLabeledDataset,
  qualifyOpportunityWithEvidence,
  clearQualificationCache
} from '../src/services/v2/qualificationEngineV2.js';
import {
  SupabaseClient,
  OPPORTUNITY_LIGHT_SELECT,
  DOCUMENT_VAULT_LIGHT_SELECT
} from '../src/services/cloud/supabaseClient.js';
import { hasDownloadableAttachment } from '../src/services/documentVaultCloudService.js';
import { authAccessService, AuthAccessService, matchesCompanyScope } from '../src/services/authAccessService.js';
import {
  buildRbacProfileRow,
  buildAuthProvisioningPlan,
  evaluateCutoverReadiness
} from '../scripts/provision-supabase-auth-users.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

test('Segurança SSRF & Allowlist: bloqueia localhost, IPs privados, IMDS e esquemas perigosos; aceita APIs oficiais', () => {
  const blockedUrls = [
    'http://localhost:3000/api',
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/internal',
    'http://192.168.1.10/router',
    'http://172.16.0.1/secret',
    'http://[::1]:8080/',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'https://user:pass@pncp.gov.br/api'
  ];

  for (const url of blockedUrls) {
    const res = validateExternalOfficialUrl(url, { requireOfficialDomain: true });
    assert.equal(res.valid, false, `URL insegura deveria ser bloqueada: ${url}`);
  }

  // Domínio externo não oficial bloqueado quando requireOfficialDomain=true
  const nonOfficial = validateExternalOfficialUrl('https://evil-collector.example.com/edital', {
    requireOfficialDomain: true
  });
  assert.equal(nonOfficial.valid, false);

  // APIs oficiais validadas passam
  const pncpOk = validateExternalOfficialUrl(
    'https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao',
    { requireOfficialDomain: true }
  );
  assert.equal(pncpOk.valid, true);

  const comprasOk = validateExternalOfficialUrl(
    'https://dadosabertos.compras.gov.br/modulo-contratacoes/1_consultarContratacoes_PNCP_14133',
    { requireOfficialDomain: true }
  );
  assert.equal(comprasOk.valid, true);
});

test('Segurança Anexos & HTML: bloqueia executáveis/MIME inseguro/oversize e neutraliza XSS', () => {
  assert.equal(
    validateAttachmentSafety({ fileName: 'edital_042.pdf', mimeType: 'application/pdf', sizeBytes: 1024 * 500 }).valid,
    true
  );
  assert.equal(
    validateAttachmentSafety({ fileName: 'planilha.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', sizeBytes: 50000 }).valid,
    true
  );
  assert.equal(
    validateAttachmentSafety({ fileName: 'payload.exe', mimeType: 'application/octet-stream', sizeBytes: 1024 }).valid,
    false
  );
  assert.equal(
    validateAttachmentSafety({ fileName: 'vetor.svg', mimeType: 'image/svg+xml', sizeBytes: 1024 }).valid,
    false
  );
  assert.equal(
    validateAttachmentSafety({ fileName: 'gigante.pdf', mimeType: 'application/pdf', sizeBytes: MAX_ATTACHMENT_BYTES + 1 }).valid,
    false
  );

  const dirty = '<div onclick="evil()">Edital <script>alert(1)</script><iframe src="https://x"></iframe><a href="javascript:steal()">link</a></div>';
  const clean = sanitizeUntrustedHtml(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('<iframe'), false);
  assert.equal(clean.includes('onclick='), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.ok(clean.includes('Edital'));
});

test('Redação de Segredos: mascara recursivamente senhas, tokens, Bearer e JWT antes de gravar auditoria', () => {
  const payload = {
    actor: 'Ana',
    password: 'MySecretPassword',
    nested: {
      service_role_key: 'sb_secret_1234567890abcdef',
      header: 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload12345.sig',
      safeField: 'COMPESA - PE'
    }
  };
  const redacted = redactSecretsFromObject(payload);
  assert.equal(redacted.password, '[REDACTED]');
  assert.equal(redacted.nested.service_role_key, '[REDACTED]');
  assert.equal(redacted.nested.header.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(redacted.nested.safeField, 'COMPESA - PE');
});

test('RBAC 4 perfis e isolamento rigoroso entre Excelência Ambiental e Veeluen Solutions', () => {
  const admin = { id: '1', role: 'ADMIN', companyScope: 'ALL', status: 'ATIVO' };
  const gestorExc = { id: '2', role: 'GESTOR_EMPRESA', companyScope: 'excelencia-ambiental', status: 'ATIVO' };
  const analistaVee = { id: '3', role: 'ANALISTA', companyScope: 'veeluen-solutions', status: 'ATIVO' };
  const visualizador = { id: '4', role: 'VISUALIZADOR', companyScope: 'excelencia-ambiental', status: 'ATIVO' };

  assert.equal(computeRbacPermissions(admin).canViewAuditLogs, true);
  assert.equal(computeRbacPermissions(gestorExc).isGestorEmpresa, true);
  assert.equal(computeRbacPermissions(gestorExc).canManagePortals, true);
  assert.equal(computeRbacPermissions(gestorExc).canManageAccess, false);
  assert.equal(computeRbacPermissions(gestorExc).canViewAuditLogs, false);

  // Admin pode operar em ambas as empresas
  assert.doesNotThrow(() => assertAuthorizedAction(admin, 'canManageAccess', 'excelencia-ambiental'));
  assert.doesNotThrow(() => assertAuthorizedAction(admin, 'canManageAccess', 'veeluen-solutions'));

  // Gestor da Excelência pode operar na Excelência, MAS é bloqueado em Veeluen e em rotas admin
  assert.doesNotThrow(() => assertAuthorizedAction(gestorExc, 'canDecideOpportunities', 'excelencia-ambiental'));
  assert.throws(
    () => assertAuthorizedAction(gestorExc, 'canDecideOpportunities', 'veeluen-solutions'),
    /Isolamento de empresa violado/i
  );
  assert.throws(
    () => assertAuthorizedAction(gestorExc, 'canViewAuditLogs', 'excelencia-ambiental'),
    /Acesso negado/i
  );

  // Analista da Veeluen não acessa Excelência nem gestão de acessos
  assert.throws(
    () => assertAuthorizedAction(analistaVee, 'canDecideOpportunities', 'excelencia-ambiental'),
    /Isolamento de empresa violado/i
  );

  // Visualizador não pode decidir oportunidades nem sincronizar portais
  assert.throws(
    () => assertAuthorizedAction(visualizador, 'canDecideOpportunities', 'excelencia-ambiental'),
    /Acesso negado/i
  );
  assert.throws(
    () => assertAuthorizedAction(visualizador, 'canSyncPortals', 'excelencia-ambiental'),
    /Acesso negado/i
  );
});

test('Hardening de Credenciais: zero senha em texto puro hardcoded em authAccessService e PBKDF2 íntegro', async () => {
  const authSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/authAccessService.js'), 'utf8');
  assert.equal(authSrc.includes('Vellia@2026'), false, 'Senha padrão hardcoded deve permanecer removida');

  const hash = await hashPassword('SenhaForte#2026');
  assert.equal(isPasswordHash(hash), true);
  const ok = await verifyPassword('SenhaForte#2026', hash);
  const bad = await verifyPassword('SenhaErrada', hash);
  assert.equal(ok.valid, true);
  assert.equal(bad.valid, false);
});

test('Auditoria de Acessibilidade, Responsividade e Segurança de Interface: todos os 16 componentes ativos, zero dangerouslySetInnerHTML/eval, links seguros e media queries', () => {
  const uiFiles = [
    'src/App.jsx',
    'src/components/Sidebar.jsx',
    'src/components/Header.jsx',
    'src/components/LoginView.jsx',
    'src/components/RadarConsolidatedView.jsx',
    'src/components/OpportunitiesView.jsx',
    'src/components/OpportunityDetailModal.jsx',
    'src/components/ExpiredOpportunitiesView.jsx',
    'src/components/IntegratedCalendarView.jsx',
    'src/components/DocumentVaultView.jsx',
    'src/components/TeamChatView.jsx',
    'src/components/AccessManagementView.jsx',
    'src/components/AuditLogsView.jsx',
    'src/components/ConnectedPortalsView.jsx',
    'src/components/FutureRadarView.jsx',
    'src/components/PrivateProcurementView.jsx',
    'src/components/CommercialPipelineView.jsx'
  ];

  for (const rel of uiFiles) {
    const content = fs.readFileSync(path.join(ROOT_DIR, rel), 'utf8');
    assert.equal(
      content.includes('dangerouslySetInnerHTML'),
      false,
      `Uso proibido de dangerouslySetInnerHTML encontrado em ${rel}`
    );
    assert.equal(
      /\beval\s*\(|new\s+Function\s*\(/.test(content),
      false,
      `Uso inseguro de eval/new Function encontrado em ${rel}`
    );

    // Todo target="_blank" deve trazer rel="noopener noreferrer" próximo
    const blankMatches = [...content.matchAll(/target="_blank"[\s\S]{0,160}/g)];
    for (const m of blankMatches) {
      assert.ok(
        m[0].includes('noopener') && m[0].includes('noreferrer'),
        `Link target="_blank" sem rel="noopener noreferrer" em ${rel}`
      );
    }
  }

  // Landmarks semânticos essenciais, lang pt-BR, viewport e CSS responsivo
  const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Header.jsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Sidebar.jsx'), 'utf8');
  const appCss = fs.readFileSync(path.join(ROOT_DIR, 'src/App.css'), 'utf8');
  const sidebarCss = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Sidebar.css'), 'utf8');

  assert.ok(indexHtml.includes('lang="pt-BR"'));
  assert.ok(indexHtml.includes('name="viewport"'));
  assert.ok(appSrc.includes('<main'));
  assert.ok(headerSrc.includes('<header'));
  assert.ok(sidebarSrc.includes('<aside') && sidebarSrc.includes('<nav'));
  assert.ok(appCss.includes('@media') && sidebarCss.includes('@media'), 'CSS responsivo @media obrigatório para mobile');
});

test('Auditoria de Segredos e Configuração Segura: zero chaves privadas hardcoded e TLS ativo no Vite', () => {
  const viteCfg = fs.readFileSync(path.join(ROOT_DIR, 'vite.config.js'), 'utf8');
  assert.equal(viteCfg.includes('secure: false'), false, 'vite.config.js não deve desabilitar verificação TLS');

  const scanDirs = [path.join(ROOT_DIR, 'src'), path.join(ROOT_DIR, 'scripts')];
  const secretPatterns = [
    /sb_secret_[A-Za-z0-9_-]{12,}/,
    /sk-[A-Za-z0-9]{20,}/,
    /ghp_[A-Za-z0-9]{20,}/,
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/
  ];

  const walkFiles = (dir) => {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkFiles(full));
      else if (/\.(js|jsx|mjs|ts|tsx)$/.test(entry.name)) out.push(full);
    }
    return out;
  };

  for (const dir of scanDirs) {
    for (const file of walkFiles(dir)) {
      const src = fs.readFileSync(file, 'utf8');
      for (const rx of secretPatterns) {
        assert.equal(rx.test(src), false, `Possível segredo hardcoded encontrado em ${path.relative(ROOT_DIR, file)}`);
      }
    }
  }
});

test('Isolamento Multi-Módulo entre Empresas: Excelência Ambiental e Veeluen Solutions permanecem segregadas no Funil, Privadas e Alertas', () => {
  // 1. Funil Comercial
  const pipe = new CommercialPipelineService();
  pipe.upsertItem({ entityKind: 'EDITAL', entityId: 'ISO-EX-1', companyId: 'excelencia-ambiental', title: 'Amostragem Isocinética', buyerName: 'SUAPE', stage: 'qualificada' });
  pipe.upsertItem({ entityKind: 'EDITAL', entityId: 'ISO-VE-1', companyId: 'veeluen-solutions', title: 'Operação de ETE', buyerName: 'COMPESA', stage: 'qualificada' });

  const onlyExcPipe = pipe.listAll('excelencia-ambiental');
  const onlyVeePipe = pipe.listAll('veeluen-solutions');
  assert.equal(onlyExcPipe.length, 1);
  assert.equal(onlyExcPipe[0].entityId, 'ISO-EX-1');
  assert.equal(onlyVeePipe.length, 1);
  assert.equal(onlyVeePipe[0].entityId, 'ISO-VE-1');

  // 2. Compras Privadas (homologação independente por empresa)
  const priv = new PrivateProcurementService();
  priv.updateCompanyHomologation('tgt-gerdau', 'excelencia-ambiental', PRIVATE_SUPPLIER_STATUS.HOMOLOGADO);
  assert.equal(priv.getMetrics('excelencia-ambiental').homologatedCount, 1);
  assert.equal(priv.getMetrics('veeluen-solutions').homologatedCount, 0);

  // 3. Central de Alertas
  const alerts = new AlertCenterV2Service();
  alerts.evaluateAndDispatch({
    userId: 'usr-iso',
    companyScope: 'ALL',
    opportunities: [
      { id: 'op-ex', canonicalKey: 'pncp:ex', client: 'SUAPE', recommendedCompany: 'Excelência Ambiental', v2Score: 90, daysLeft: 2 },
      { id: 'op-ve', canonicalKey: 'pncp:ve', client: 'COMPESA', recommendedCompany: 'Veeluen Solutions', v2Score: 90, daysLeft: 2 }
    ]
  });
  const excAlerts = alerts.listAlerts('usr-iso', 'excelencia-ambiental');
  const veeAlerts = alerts.listAlerts('usr-iso', 'veeluen-solutions');
  assert.ok(excAlerts.length > 0 && excAlerts.every((a) => a.companyId === 'excelencia-ambiental' || a.companyId === 'ALL'));
  assert.ok(veeAlerts.length > 0 && veeAlerts.every((a) => a.companyId === 'veeluen-solutions' || a.companyId === 'ALL'));
  assert.equal(excAlerts.some((a) => a.companyId === 'veeluen-solutions'), false);
  assert.equal(veeAlerts.some((a) => a.companyId === 'excelencia-ambiental'), false);
});

test('Desempenho Real (SLA): qualificação de 120 exemplos, 8 indicadores sobre 500 itens, alertas e exportações dentro do orçamento de latência', () => {
  const fixture = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'tests/fixtures/labeled_opportunities_100.json'), 'utf8')
  );

  // 1. Qualificação híbrida lexical+semântica (120 itens)
  const t0 = performance.now();
  const bench = evaluateLabeledDataset(fixture.items, { positiveThreshold: 45 });
  const qualMs = performance.now() - t0;
  assert.equal(bench.totalExamples, 120);
  assert.ok(qualMs < 3000, `Qualificação de 120 itens excedeu 3000ms (${qualMs.toFixed(1)}ms)`);

  // 2. Cálculo de 8 indicadores + desempenho de fontes sobre 500 itens sintéticos em memória
  const syntheticPipeline = Array.from({ length: 500 }, (_, i) => ({
    id: `PIPE-PERF-${i}`,
    entityKind: i % 3 === 0 ? 'CONVITE' : 'EDITAL',
    entityId: `E-${i}`,
    canonicalKey: `perf:KEY-${i}`,
    companyId: i % 2 === 0 ? 'excelencia-ambiental' : 'veeluen-solutions',
    buyerName: `Comprador ${i}`,
    title: `Serviço Técnico ${i}`,
    sourceId: i % 2 === 0 ? 'source-pncp' : 'source-comprasgov',
    uf: 'PE',
    stage: i % 5 === 0 ? 'ganha' : i % 4 === 0 ? 'perdida' : 'enviada',
    proposedValue: 150000,
    estimatedCost: 105000,
    wonValue: i % 5 === 0 ? 145000 : null,
    realizedCost: i % 5 === 0 ? 102000 : null,
    stageUpdatedAt: '2026-12-01T10:00:00Z'
  }));

  const t1 = performance.now();
  const ind = computeCommercialIndicators({
    sources: [
      { id: 'source-pncp', shortName: 'PNCP', status: 'ativa', isActive: true, lastSuccessAt: '2026-12-01T08:00:00Z' },
      { id: 'source-comprasgov', shortName: 'Compras.gov.br', status: 'ativa', isActive: true, lastSuccessAt: '2026-12-01T08:00:00Z' }
    ],
    pipelineItems: syntheticPipeline
  });
  const indMs = performance.now() - t1;
  assert.equal(ind.totalPipelineItems, 500);
  assert.ok(indMs < 500, `Cálculo de indicadores (500 itens) excedeu 500ms (${indMs.toFixed(1)}ms)`);

  // 3. Exportação CSV + PDF sobre 200 itens
  const t2 = performance.now();
  const csv = ExportReportService.buildCommercialPipelineCsv(syntheticPipeline.slice(0, 200), ind);
  const pdfHtml = ExportReportService.buildCommercialIndicatorsPdfHtml(syntheticPipeline.slice(0, 200), ind);
  const expMs = performance.now() - t2;
  assert.ok(csv.length > 5000 && pdfHtml.length > 5000);
  assert.ok(expMs < 500, `Exportação CSV+PDF (200 itens) excedeu 500ms (${expMs.toFixed(1)}ms)`);
});

test('Integridade de Migrações (001–011 + 013–016): cada migração aditiva possui rollback correspondente e nunca apaga tabelas legadas', () => {
  const expectedPairs = [
    ['001_v2_foundation.sql', '001_v2_foundation_down.sql'],
    ['002_v2_validated_public_sources.sql', '002_v2_validated_public_sources_down.sql'],
    ['003_v2_qualification_taxonomy.sql', '003_v2_qualification_taxonomy_down.sql'],
    ['004_v2_future_radar.sql', '004_v2_future_radar_down.sql'],
    ['005_v2_private_procurement.sql', '005_v2_private_procurement_down.sql'],
    ['006_v2_commercial_pipeline.sql', '006_v2_commercial_pipeline_down.sql'],
    ['007_v2_security_rls_hardening.sql', '007_v2_security_rls_hardening_down.sql'],
    ['008_v2_wave1_source_evidence.sql', '008_v2_wave1_source_evidence_down.sql'],
    ['009_v2_phase1_catalog_expansion.sql', '009_v2_phase1_catalog_expansion_down.sql'],
    ['010_v2_wave2_source_evidence.sql', '010_v2_wave2_source_evidence_down.sql'],
    ['011_v2_phase5_private_procurement_enhancements.sql', '011_v2_phase5_private_procurement_enhancements_down.sql'],
    ['013_v2_wave3_official_sources_and_b2b_audit.sql', '013_v2_wave3_official_sources_and_b2b_audit_down.sql'],
    ['014_v2_wave4_tcm_ba_official_source.sql', '014_v2_wave4_tcm_ba_official_source_down.sql'],
    ['015_v2_wave5_querido_diario_official_source.sql', '015_v2_wave5_querido_diario_official_source_down.sql'],
    ['016_v2_free_tier_optimization.sql', '016_v2_free_tier_optimization_down.sql']
  ];

  const legacyTables = ['opportunities', 'access_users', 'audit_logs', 'document_vault', 'internal_chat'];

  for (const [upFile, downFile] of expectedPairs) {
    const upPath = path.join(ROOT_DIR, 'migrations', upFile);
    const downPath = path.join(ROOT_DIR, 'migrations', 'rollback', downFile);
    assert.ok(fs.existsSync(upPath), `Migração ausente: ${upFile}`);
    assert.ok(fs.existsSync(downPath), `Rollback ausente: ${downFile}`);

    const upSql = fs.readFileSync(upPath, 'utf8').toLowerCase();
    for (const legacy of legacyTables) {
      assert.equal(
        upSql.includes(`drop table if exists public.${legacy}`) || upSql.includes(`drop table public.${legacy}`),
        false,
        `Migração ${upFile} não pode destruir tabela legada ${legacy}`
      );
    }
  }

  // Valida também o pacote SQL consolidado único (001–007) e o rollback consolidado (007–001)
  const bundleUpPath = path.join(ROOT_DIR, 'migrations', '000_all_v2_migrations_bundle.sql');
  const bundleDownPath = path.join(ROOT_DIR, 'migrations', 'rollback', '000_all_v2_migrations_rollback_bundle.sql');
  assert.ok(fs.existsSync(bundleUpPath), 'Pacote SQL consolidado 000_all_v2_migrations_bundle.sql ausente');
  assert.ok(fs.existsSync(bundleDownPath), 'Rollback SQL consolidado ausente');

  const bundleUp = fs.readFileSync(bundleUpPath, 'utf8');
  const bundleDown = fs.readFileSync(bundleDownPath, 'utf8');
  assert.ok(bundleUp.includes('BEGIN;') && bundleUp.includes('COMMIT;'));
  assert.ok(bundleUp.includes('ROW_NUMBER() OVER'));
  assert.ok(bundleDown.includes('BEGIN;') && bundleDown.includes('COMMIT;'));

  let prevIdx = -1;
  for (const [upFile] of expectedPairs) {
    const idx = bundleUp.indexOf(upFile);
    assert.ok(idx > prevIdx, `Pacote consolidado fora de ordem ou sem ${upFile}`);
    prevIdx = idx;
  }

  let prevDownIdx = -1;
  for (const [, downFile] of [...expectedPairs].reverse()) {
    const idx = bundleDown.indexOf(downFile);
    assert.ok(idx > prevDownIdx, `Rollback consolidado fora de ordem ou sem ${downFile}`);
    prevDownIdx = idx;
  }

  const bundleUpLower = bundleUp.toLowerCase();
  const bundleDownLower = bundleDown.toLowerCase();
  for (const legacy of legacyTables) {
    assert.equal(bundleUpLower.includes(`drop table if exists public.${legacy}`), false);
    assert.equal(bundleDownLower.includes(`drop table if exists public.${legacy}`), false);
    assert.equal(bundleUpLower.includes(`truncate table public.${legacy}`), false);
    assert.equal(bundleDownLower.includes(`truncate table public.${legacy}`), false);
  }
  assert.equal(bundleUpLower.includes('delete from public.opportunities'), false);
  assert.equal(bundleDownLower.includes('delete from public.opportunities'), false);

  // Valida hardening RLS e LGPD da Migração 007
  const mig007 = fs.readFileSync(path.join(ROOT_DIR, 'migrations/007_v2_security_rls_hardening.sql'), 'utf8');
  assert.ok(mig007.includes('(SELECT auth.uid())'), 'RLS 007 deve usar (SELECT auth.uid()) para initPlan caching');
  assert.ok(mig007.includes("SET search_path = ''"), 'Funções SECURITY DEFINER devem fixar search_path vazio');
  assert.ok(mig007.includes('WHEN (SELECT auth.uid()) IS NULL THEN false'), 'vellia_can_access_company deve ser fail-closed');
  assert.equal(mig007.includes('WHEN (SELECT auth.uid()) IS NULL THEN true'), false, 'Não pode haver fail-open em vellia_can_access_company');
  assert.ok(mig007.includes('REVOKE EXECUTE ON FUNCTION public.vellia_prune_old_alerts(INTEGER) FROM PUBLIC, anon;'), 'RPC de expurgo deve revogar PUBLIC e anon');
  assert.ok(mig007.includes('DROP POLICY IF EXISTS "vellia_commercial_pipeline_all"'), 'Deve remover política permissiva antiga TO anon, authenticated');
  assert.ok(mig007.includes('vellia_commercial_pipeline_history_tenant_auth'), 'Histórico do funil deve ter isolamento tenant-aware');
  assert.ok(mig007.includes('vellia_v2_alert_preferences_tenant_auth'), 'Preferências de alertas devem ter política tenant-aware');
  assert.ok(mig007.includes('data_retention_policies'), 'Migração 007 deve incluir políticas de retenção LGPD');
});

test('Regressão de Exportações Legadas: CSV e PDF de editais abertos permanecem íntegros', () => {
  const sampleOpps = [
    {
      id: 'opp-reg-1',
      number: 'PE-010/2026',
      portal: 'PNCP',
      client: 'COMPESA',
      location: 'Recife - PE',
      recommendedCompany: 'Veeluen Solutions',
      primaryService: 'Operação de ETE',
      decision: 'GO',
      endDate: '20/12/2026',
      daysLeft: 10,
      estimatedValue: 'R$ 350.000,00',
      object: 'Operação e manutenção de estação de tratamento de esgoto'
    }
  ];

  const csv = ExportReportService.buildOpportunitiesCsv(sampleOpps);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('PE-010/2026'));
  assert.ok(csv.includes('COMPESA'));

  const pdfHtml = ExportReportService.buildExecutivePdfHtml(sampleOpps);
  assert.ok(pdfHtml.includes('PE-010/2026'));
  assert.ok(pdfHtml.includes('Para Concorrer'));

  const singleHtml = ExportReportService.buildSingleOpportunityPdfHtml(sampleOpps[0]);
  assert.ok(singleHtml.includes('FICHA TÉCNICA DO EDITAL #PE-010/2026'));
});

test('Code Review Hardening — SSRF IPv4-mapped IPv6, XSS iterativo e CSV Formula Injection (CWE-1236)', () => {
  // SSRF IPv4-mapped IPv6
  assert.equal(validateExternalOfficialUrl('http://[::ffff:169.254.169.254]/latest/meta-data/').valid, false);
  assert.equal(validateExternalOfficialUrl('http://[::ffff:127.0.0.1]/admin').valid, false);

  // XSS sem espaço e tags aninhadas
  const svgPayload = sanitizeUntrustedHtml('<svg/onload=alert(1)>Texto seguro');
  assert.equal(/onload|svg/i.test(svgPayload), false);
  assert.ok(svgPayload.includes('Texto seguro'));

  const nestedScript = sanitizeUntrustedHtml('<scr<script>ipt>alert(1)</scr</script>ipt>Limpo');
  assert.equal(/<script/i.test(nestedScript), false);
  assert.ok(nestedScript.includes('Limpo'));

  // CSV Formula Injection
  assert.equal(neutralizeCsvFormula('=HYPERLINK("http://evil.com","click")'), `'=HYPERLINK("http://evil.com","click")`);
  assert.equal(neutralizeCsvFormula('+cmd|/C calc'), `'+cmd|/C calc`);
  assert.equal(neutralizeCsvFormula('@SUM(1+1)'), `'@SUM(1+1)`);
  assert.equal(neutralizeCsvFormula('-1+1'), `'-1+1`);
  assert.equal(neutralizeCsvFormula('-12,50'), '-12,50'); // número negativo legítimo preservado

  // PDF bloqueia links javascript: em anexos
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('https://pncp.gov.br/edital.pdf'), true);
  const singleWithEvilLink = ExportReportService.buildSingleOpportunityPdfHtml(
    { id: '1', number: '1/2026', title: 'Teste', client: 'Org', location: 'PE', endDate: '31/12/2026' },
    { attachments: [{ typeName: 'Edital', title: 'Malicioso', downloadUrl: 'javascript:alert(1)' }] }
  );
  assert.equal(singleWithEvilLink.includes('href="javascript:'), false);
});

test('Code Review Hardening — SupabaseClient JWT, RBAC em authAccessService e simetria de matchesCompanyScope', () => {
  const client = new SupabaseClient();
  client.saveConfig('https://example.supabase.co', 'anon-key-public', { persistToBrowser: false });
  assert.equal(client.getHeaders().Authorization, 'Bearer anon-key-public');

  client.setAccessToken('jwt.session.token');
  assert.equal(client.hasAuthenticatedJwt(), true);
  assert.equal(client.getHeaders().Authorization, 'Bearer jwt.session.token');
  assert.equal(client.getHeaders().apikey, 'anon-key-public');

  client.clearAccessToken();
  assert.equal(client.hasAuthenticatedJwt(), false);
  assert.equal(client.getHeaders().Authorization, 'Bearer anon-key-public');

  // Nova Secret API Key do Supabase (sb_secret_*) deve trafegar apenas em apikey (sem Authorization Bearer)
  client.saveConfig('https://example.supabase.co', 'sb_secret_test_only_not_a_jwt', { persistToBrowser: false });
  const secretHeaders = client.getHeaders();
  assert.equal(secretHeaders.apikey, 'sb_secret_test_only_not_a_jwt');
  assert.equal('Authorization' in secretHeaders, false);

  // Chave service_role JWT legada (eyJ...) continua enviando apikey + Authorization Bearer
  client.saveConfig('https://example.supabase.co', 'eyJhbGciOiJIUzI1NiJ9.payload.sig', { persistToBrowser: false });
  const legacyHeaders = client.getHeaders();
  assert.equal(legacyHeaders.apikey, 'eyJhbGciOiJIUzI1NiJ9.payload.sig');
  assert.equal(legacyHeaders.Authorization, 'Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');

  // Simetria de matchesCompanyScope para oportunidade sem empresa atribuída
  assert.equal(matchesCompanyScope({ recommendedCompany: '' }, 'veeluen-solutions'), false);
  assert.equal(matchesCompanyScope({ recommendedCompany: '' }, 'excelencia-ambiental'), false);
  assert.equal(matchesCompanyScope({ recommendedCompany: '' }, 'ALL'), true);

  // RBAC enforcement em authAccessService
  const viewerActor = { id: 'v1', role: 'VISUALIZADOR', companyScope: 'ALL', status: 'ATIVO' };
  assert.throws(
    () => authAccessService.createUser({ name: 'X', login: 'x@x.com', password: '1234' }, viewerActor),
    /Acesso negado/
  );
  assert.throws(
    () => authAccessService.deleteUser('usr-master-admin', viewerActor),
    /Acesso negado/
  );
});

test('Code Review Hardening — Parse monetário sem erro de 100x em Compras Privadas e Radar Futuro + URL segura', () => {
  const privSvc = new PrivateProcurementService();
  const invDot = privSvc.createManualInvite({
    buyerName: 'Gerdau',
    object: 'Amostragem isocinética de chaminé',
    estimatedValue: '185000.50'
  });
  assert.equal(invDot.estimatedValue, 185000.5);

  const invBr = privSvc.createManualInvite({
    buyerName: 'Braskem',
    object: 'Monitoramento de qualidade do ar',
    estimatedValue: 'R$ 185.000,50'
  });
  assert.equal(invBr.estimatedValue, 185000.5);

  const updatedInv = privSvc.updateInviteStage(invDot.id, 'proposta_enviada', {
    proposedValue: '172500.75'
  });
  assert.equal(updatedInv.proposedValue, 172500.75);

  const futureSvc = new FutureRadarService();
  const ctr = futureSvc.createManualRecord({
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    buyerName: 'COMPESA',
    object: 'Operação de estação de tratamento de esgoto',
    value: '250000.25',
    officialUrl: 'https://pncp.gov.br/app/contratos/1'
  });
  assert.equal(ctr.currentValue, 250000.25);

  const amended = applyContractAmendment(ctr, { newValue: '310000.80' });
  assert.equal(amended.currentValue, 310000.8);

  assert.throws(
    () =>
      futureSvc.createManualRecord({
        entityType: FUTURE_ENTITY_TYPE.PCA,
        buyerName: 'Teste',
        object: 'Objeto qualquer',
        officialUrl: 'javascript:alert(1)'
      }),
    /URL oficial inválida/
  );
});

test('Code Review Hardening — matchesSourceFilter Compras.gov.br, filtro entityKind, ID determinístico e markAllRead em lote', async () => {
  assert.equal(matchesSourceFilter('Compras.gov.br', 'source-comprasgov'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-pncp'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-comprasgov'), false);

  // Filtro entityKind = CONVITE não deve vazar editais públicos em uniqueOpportunities
  const indInviteOnly = computeCommercialIndicators({
    opportunities: [
      { id: 'opp-1', portal: 'PNCP', state: 'PE', recommendedCompany: 'Veeluen Solutions', v2Score: 85 }
    ],
    pipelineItems: [
      {
        id: 'PIPE-CONVITE-VL-INV1',
        entityKind: 'CONVITE',
        entityId: 'INV1',
        companyId: 'veeluen-solutions',
        stage: 'qualificada',
        uf: 'PE',
        sourceId: 'plat-ariba'
      }
    ],
    filters: { entityKind: 'CONVITE' }
  });
  assert.equal(indInviteOnly.uniqueOpportunities.count, 0);
  assert.equal(indInviteOnly.totalPipelineItems, 1);

  // ID determinístico em duas instâncias independentes
  const svcA = new CommercialPipelineService();
  const svcB = new CommercialPipelineService();
  const itemA = svcA.upsertItem({
    entityKind: 'EDITAL',
    entityId: 'PNCP-2026-999',
    companyId: 'excelencia-ambiental',
    title: 'Monitoramento atmosférico'
  });
  const itemB = svcB.upsertItem({
    entityKind: 'EDITAL',
    entityId: 'PNCP-2026-999',
    companyId: 'excelencia-ambiental',
    title: 'Monitoramento atmosférico'
  });
  assert.equal(itemA.id, itemB.id);

  // AlertCenterV2Service._patchAlertsBatchToCloud usa 1 único PATCH em lote (id=in.(...))
  const alertSvc = new AlertCenterV2Service();
  alertSvc.cloudMode = 'cloud_synced';
  const patchCalls = [];
  const fakeClient = {
    config: { url: 'https://fake.supabase.co' },
    isConfigured: () => true,
    getHeaders: (h = {}) => h
  };
  const okBatch = await alertSvc._patchAlertsBatchToCloud(
    ['ALT-1', 'ALT-2', 'ALT-3'],
    { delivery_status: 'read' },
    {
      client: fakeClient,
      fetchImpl: async (url, opts) => {
        patchCalls.push({ url, method: opts.method });
        return { ok: true, status: 204 };
      }
    }
  );
  assert.equal(okBatch, true);
  assert.equal(patchCalls.length, 1);
  assert.equal(patchCalls[0].method, 'PATCH');
  assert.ok(patchCalls[0].url.includes('id=in.('));
});

test('Code Review Hardening — Cache bounded + inputHash completo no motor V2 e ChunkErrorBoundary no App.jsx', async () => {
  clearQualificationCache();
  const prefix = 'A'.repeat(2100);
  const res1 = await qualifyOpportunityWithEvidence({
    id: 'TR-HASH-1',
    object: 'Contratação de serviço técnico',
    extractedText: `${prefix} amostragem isocinetica de chamines`,
    state: 'PE'
  });
  const res2 = await qualifyOpportunityWithEvidence({
    id: 'TR-HASH-1',
    object: 'Contratação de serviço técnico',
    extractedText: `${prefix} operacao de estacao de tratamento de esgoto`,
    state: 'PE'
  });
  assert.notEqual(res1.inputHash, res2.inputHash, 'Texto após 2000 chars deve alterar inputHash');
  assert.equal(res2.cacheHit, false);

  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  assert.ok(appSrc.includes('ChunkErrorBoundary'), 'App.jsx deve proteger <Suspense> com ChunkErrorBoundary');
  assert.equal(
    appSrc.includes("import { petronectContinuousIngestionWorker }"),
    false,
    'App.jsx não deve importar estaticamente workers pesados desabilitados por padrão'
  );
});

test('Otimização de Egress Supabase: projeções leves sem raw_payload/fileDataUrl, pull incremental, return=minimal e backoff 402', async () => {
  assert.equal(OPPORTUNITY_LIGHT_SELECT.includes('raw_payload'), false);
  assert.equal(DOCUMENT_VAULT_LIGHT_SELECT.includes('fileDataUrl'), false);

  const client = new SupabaseClient();
  client.saveConfig('https://example.supabase.co', 'sb_publishable_test', { persistToBrowser: false });

  const calls = [];
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('/rest/v1/document_vault') && init?.method === 'GET') {
        if (String(url).includes('fileDataUrl')) {
          return { ok: true, status: 200, async json() { return [{ id: 'doc-1', fileDataUrl: 'data:application/pdf;base64,JVBERi0=' }]; } };
        }
        return {
          ok: true,
          status: 200,
          async json() {
            return [{
              id: 'doc-1',
              name: 'CND Federal',
              category: 'Fiscal',
              company_name: 'Excelência Ambiental',
              fileName: 'cnd.pdf',
              fileSize: '420 KB',
              fileMimeType: 'application/pdf',
              hasEmbeddedFile: true
            }];
          }
        };
      }
      return { ok: true, status: 201, async json() { return []; }, async text() { return ''; } };
    };

    // 1. fetchOpportunities com projeção leve + pull incremental
    await client.fetchOpportunities(100, { updatedAfter: '2026-12-07T10:00:00Z' });
    assert.ok(calls[0].url.includes('select='));
    assert.equal(decodeURIComponent(calls[0].url).includes('raw_payload'), false);
    assert.ok(decodeURIComponent(calls[0].url).includes('last_updated=gt.2026-12-07T10:00:00Z'));

    // 2. fetchDocumentVault omite fileDataUrl mas marca hasEmbeddedFile=true para download sob demanda
    const docs = await client.fetchDocumentVault();
    assert.equal(decodeURIComponent(calls[1].url).includes('fileDataUrl'), false);
    assert.equal(docs[0].fileDataUrl, '');
    assert.equal(docs[0].hasEmbeddedFile, true);
    assert.equal(hasDownloadableAttachment(docs[0]), true);

    // 3. fetchDocumentFileData baixa apenas 1 anexo sob demanda
    const dataUrl = await client.fetchDocumentFileData('doc-1');
    assert.equal(dataUrl, 'data:application/pdf;base64,JVBERi0=');
    assert.ok(decodeURIComponent(calls[2].url).includes('id=eq.doc-1'));

    // 4. upsertDocumentVault usa return=minimal (não devolve PDF Base64 na resposta HTTP)
    await client.upsertDocumentVault({ id: 'doc-1', name: 'CND Federal', fileDataUrl: dataUrl });
    assert.ok(String(calls[3].init?.headers?.Prefer || '').includes('return=minimal'));
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. App.jsx não deve fazer polling agressivo de 20s
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  assert.equal(appSrc.includes('cloudSyncService.start(20)'), false);
  assert.ok(appSrc.includes('cloudSyncService.start(300)'));

  // 6. cloudSyncService ativa circuit breaker em HTTP 402 (exceed_egress_quota)
  const syncSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/cloud/cloudSyncService.js'), 'utf8');
  assert.ok(syncSrc.includes('exceed_egress_quota') && syncSrc.includes('document.hidden'));
});

test('Cutover Supabase Auth + RBAC (Migração 012 + Rollback): trava anti-lockout, zero anon_transition, fail-closed e preservação de tabelas legadas', () => {
  const mig012Path = path.join(ROOT_DIR, 'migrations/012_v2_auth_rbac_cutover.sql');
  const down012Path = path.join(ROOT_DIR, 'migrations/rollback/012_v2_auth_rbac_cutover_down.sql');
  const runbookPath = path.join(ROOT_DIR, 'docs/RUNBOOK_CUTOVER_AUTH_RBAC.md');

  assert.ok(fs.existsSync(mig012Path), 'Migração 012 ausente');
  assert.ok(fs.existsSync(down012Path), 'Rollback 012 ausente');
  assert.ok(fs.existsSync(runbookPath), 'Runbook de cutover ausente');

  const upSql = fs.readFileSync(mig012Path, 'utf8');
  const downSql = fs.readFileSync(down012Path, 'utf8');
  const bundleUp = fs.readFileSync(path.join(ROOT_DIR, 'migrations/000_all_v2_migrations_bundle.sql'), 'utf8');

  // 012 é cutover pós-provisionamento: NÃO deve estar no pacote inicial 001-011
  assert.equal(bundleUp.includes('012_v2_auth_rbac_cutover.sql'), false);

  // Pre-flight anti-lockout exige ADMIN ativo em user_profiles_rbac vinculado a auth.users
  assert.ok(upSql.includes('JOIN auth.users au ON au.id = p.auth_user_id'));
  assert.ok(upSql.includes("AND p.role = 'ADMIN'"));
  assert.ok(upSql.includes('IF v_active_admins < 1 THEN'));

  // Remove todas as 5 políticas *_anon_transition da Migração 007
  for (const pol of [
    'vellia_commercial_pipeline_anon_transition',
    'vellia_commercial_pipeline_history_anon_transition',
    'vellia_private_invites_anon_transition',
    'vellia_v2_alerts_anon_transition',
    'vellia_v2_alert_preferences_anon_transition'
  ]) {
    assert.ok(upSql.includes(`DROP POLICY IF EXISTS "${pol}"`), `012 deve remover ${pol}`);
    assert.ok(downSql.includes(`CREATE POLICY "${pol}"`), `Rollback 012 deve restaurar ${pol}`);
  }

  // Boas práticas Supabase/Postgres sobre SQL executável (ignorando comentários --)
  const executableSql = upSql.replace(/--.*$/gm, '');
  assert.equal(executableSql.includes('auth.role()'), false, 'auth.role() é depreciado e proibido');
  assert.equal(executableSql.includes('user_metadata'), false, 'Nunca usar user_metadata em decisões RLS');
  assert.equal(/TO authenticated[\s\S]{0,80}USING\s*\(\s*true\s*\)/i.test(executableSql), false, 'TO authenticated não pode usar USING (true) sem checar perfil ativo');
  assert.ok(upSql.includes('vellia_is_active_user()'));
  assert.ok(upSql.includes('vellia_can_access_company_list(JSONB)'));
  assert.ok(upSql.includes("THEN 'NONE'"));
  assert.ok(upSql.includes('REVOKE EXECUTE ON FUNCTION public.vellia_is_active_user() FROM PUBLIC, anon;'));
  assert.ok(upSql.includes('REVOKE ALL ON TABLE') && upSql.includes('FROM anon;'));

  // Nunca destrói tabelas legadas
  const upLower = upSql.toLowerCase();
  for (const legacy of ['opportunities', 'access_users', 'audit_logs', 'document_vault', 'internal_chat']) {
    assert.equal(upLower.includes(`drop table if exists public.${legacy}`), false);
    assert.equal(upLower.includes(`truncate table public.${legacy}`), false);
  }
});

test('Cutover Supabase Auth Frontend: login JWT resolve RBAC apenas via user_profiles_rbac (ignora user_metadata) e aplica fail-closed + strict mode', async () => {
  const prevAuthFlag = process.env.VITE_FF_V2_SUPABASE_AUTH;
  const prevStrictFlag = process.env.VITE_FF_V2_SUPABASE_AUTH_STRICT;

  try {
    process.env.VITE_FF_V2_SUPABASE_AUTH = 'true';
    process.env.VITE_FF_V2_SUPABASE_AUTH_STRICT = 'true';

    const client = new SupabaseClient();
    client.saveConfig('https://example.supabase.co', 'sb_publishable_test_key', { persistToBrowser: false });
    const svc = new AuthAccessService({ client });

    // 1) Login bem-sucedido: GoTrue retorna user_metadata adulterado (ADMIN), mas user_profiles_rbac retorna ANALISTA/excelencia-ambiental
    const calls = [];
    const mockFetchOk = async (url, init) => {
      calls.push({ url: String(url), method: init?.method, headers: init?.headers || {} });
      if (String(url).includes('/auth/v1/token?grant_type=password')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              access_token: 'jwt.real.session.token',
              refresh_token: 'refresh.real.token',
              expires_in: 3600,
              user: {
                id: '11111111-1111-1111-1111-111111111111',
                email: 'analista@excelencia.com.br',
                user_metadata: { role: 'ADMIN', company_scope: 'ALL' } // Tentativa de escalonamento deve ser ignorada!
              }
            };
          }
        };
      }
      if (String(url).includes('/rest/v1/user_profiles_rbac')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return [{
              id: 'rbac-usr-1',
              auth_user_id: '11111111-1111-1111-1111-111111111111',
              legacy_user_id: 'usr-1',
              email: 'analista@excelencia.com.br',
              full_name: 'Analista Excelência',
              role: 'ANALISTA',
              company_scope: 'excelencia-ambiental',
              active: true
            }];
          }
        };
      }
      return { ok: true, status: 204, async json() { return {}; } };
    };

    const resOk = await svc.authenticateAsync('analista@excelencia.com.br', 'SenhaValida#2026', {
      rememberMe: false,
      fetchImpl: mockFetchOk
    });
    assert.equal(resOk.success, true);
    assert.equal(resOk.authProvider, 'supabase_jwt');
    assert.equal(resOk.user.role, 'ANALISTA', 'Nunca deve confiar em user_metadata para papel RBAC');
    assert.equal(resOk.user.companyScope, 'excelencia-ambiental');
    assert.equal(client.hasAuthenticatedJwt(), true);
    assert.equal(calls[1].headers.Authorization, 'Bearer jwt.real.session.token');

    // 2) Fail-closed: autenticado no GoTrue, mas ausente/inativo em user_profiles_rbac -> revoga via /auth/v1/logout
    let logoutCalled = false;
    const mockFetchNoProfile = async (url) => {
      if (String(url).includes('/auth/v1/token?grant_type=password')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              access_token: 'jwt.orphan.token',
              refresh_token: 'refresh.orphan.token',
              expires_in: 3600,
              user: { id: '22222222-2222-2222-2222-222222222222', email: 'orfao@empresa.com.br' }
            };
          }
        };
      }
      if (String(url).includes('/rest/v1/user_profiles_rbac')) {
        return { ok: true, status: 200, async json() { return []; } };
      }
      if (String(url).includes('/auth/v1/logout')) {
        logoutCalled = true;
        return { ok: true, status: 204, async json() { return {}; } };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    };

    const resDenied = await svc.authenticateAsync('orfao@empresa.com.br', 'SenhaQualquer', {
      fetchImpl: mockFetchNoProfile
    });
    assert.equal(resDenied.success, false);
    assert.equal(logoutCalled, true, 'Deve revogar sessão GoTrue server-side quando perfil RBAC está ausente');
    assert.equal(client.hasAuthenticatedJwt(), false);

    // 3) Modo estrito rejeita credenciais inválidas sem cair no fallback PBKDF2 legado
    const mockFetchBadPass = async () => ({
      ok: false,
      status: 400,
      async json() {
        return { error_code: 'invalid_credentials', msg: 'Invalid login credentials' };
      }
    });
    const resStrictFail = await svc.authenticateAsync('admin@vellia.com.br', 'SenhaErrada', {
      fetchImpl: mockFetchBadPass
    });
    assert.equal(resStrictFail.success, false);
  } finally {
    if (prevAuthFlag === undefined) delete process.env.VITE_FF_V2_SUPABASE_AUTH;
    else process.env.VITE_FF_V2_SUPABASE_AUTH = prevAuthFlag;
    if (prevStrictFlag === undefined) delete process.env.VITE_FF_V2_SUPABASE_AUTH_STRICT;
    else process.env.VITE_FF_V2_SUPABASE_AUTH_STRICT = prevStrictFlag;
  }
});

test('Provisionador Supabase Auth + RBAC: gera plano idempotente, bloqueia cutover sem ADMIN e aprova quando vinculado', () => {
  const legacyUsers = [
    { id: 'u1', name: 'Admin Vellia', login: 'admin@vellia.com.br', role: 'ADMIN', company_scope: 'ALL', status: 'ATIVO' },
    { id: 'u2', name: 'Analista Exc', login: 'ana@excelencia.com.br', role: 'ANALISTA', company_scope: 'excelencia-ambiental', status: 'ATIVO' },
    { id: 'u3', name: 'Inativo', login: 'old@vellia.com.br', role: 'VISUALIZADOR', company_scope: 'ALL', status: 'BLOQUEADO' },
    { id: 'u4', name: 'Sem Email', login: 'usuario_sem_arroba', role: 'ANALISTA', company_scope: 'ALL', status: 'ATIVO' }
  ];

  // Cenário 1: ainda sem contas em auth.users -> bloqueia cutover 012
  const planBefore = buildAuthProvisioningPlan(legacyUsers, [], []);
  assert.equal(planBefore.toCreateInAuth.length, 2);
  assert.equal(planBefore.skippedInvalid.length, 1);
  assert.equal(planBefore.inactiveUsers.length, 1);
  assert.equal(planBefore.readiness.readyForMigration012, false);
  assert.ok(planBefore.readiness.blockers.some((b) => b.includes('ADMIN')));

  // Cenário 2: contas já criadas em auth.users e sincronizadas em user_profiles_rbac -> idempotente e pronto
  const existingAuth = [
    { id: 'aaaa-1111', email: 'admin@vellia.com.br' },
    { id: 'bbbb-2222', email: 'ana@excelencia.com.br' }
  ];
  const existingRbac = [
    buildRbacProfileRow(legacyUsers[0], 'aaaa-1111'),
    buildRbacProfileRow(legacyUsers[1], 'bbbb-2222')
  ];
  const planReady = buildAuthProvisioningPlan(legacyUsers, existingAuth, existingRbac);
  assert.equal(planReady.toCreateInAuth.length, 0);
  assert.equal(planReady.toUpsertRbac.length, 0, 'Reexecução sincronizada deve ser 100% idempotente (0 upserts)');
  assert.equal(planReady.readiness.readyForMigration012, true);
  assert.equal(planReady.readiness.activeAdminsLinkedCount, 1);

  // Readiness falha se houver apenas ANALISTA vinculado (sem ADMIN)
  const noAdminCheck = evaluateCutoverReadiness([buildRbacProfileRow(legacyUsers[1], 'bbbb-2222')], 0);
  assert.equal(noAdminCheck.readyForMigration012, false);
});

test('Paridade Catálogo V2 vs Pacote SQL 000 (Migrações 013–015): todas as 37 fontes, 74 compradores, vínculos buyer_sources e portais privados auditados presentes no bundle de Go-Live', () => {
  const bundleUp = fs.readFileSync(path.join(ROOT_DIR, 'migrations/000_all_v2_migrations_bundle.sql'), 'utf8');
  const mig013 = fs.readFileSync(
    path.join(ROOT_DIR, 'migrations/013_v2_wave3_official_sources_and_b2b_audit.sql'),
    'utf8'
  );
  const seed = buildIdempotentCatalogSeed({ allToValidate: false });

  // 1) Todas as 37 fontes canônicas presentes no bundle SQL consolidado
  const missingSources = CANONICAL_V2_SOURCES.filter((s) => !bundleUp.includes(`'${s.id}'`));
  assert.deepEqual(missingSources.map((s) => s.id), [], 'Todas as 37 fontes canônicas devem existir no bundle SQL');

  // 2) Todos os 74 compradores presentes (e URLs oficiais preenchidas)
  const missingBuyers = CANONICAL_V2_BUYERS.filter((b) => !bundleUp.includes(`'${b.id}'`));
  assert.deepEqual(missingBuyers.map((b) => b.id), [], 'Todos os 74 compradores canônicos devem existir no bundle SQL');
  const missingBuyerUrls = CANONICAL_V2_BUYERS.filter((b) => b.officialUrl && !bundleUp.includes(b.officialUrl));
  assert.deepEqual(
    missingBuyerUrls.map((b) => `${b.id}:${b.officialUrl}`),
    [],
    'Todas as URLs oficiais de compradores canônicos devem existir no bundle SQL'
  );

  // 3) Todos os vínculos buyer_sources presentes
  const missingLinks = seed.buyerSources.filter(
    (l) => !bundleUp.includes(`'${l.buyer_id}', '${l.source_id}'`)
  );
  assert.deepEqual(
    missingLinks.map((l) => `${l.buyer_id}->${l.source_id}`),
    [],
    'Todos os vínculos oficiais buyer_sources devem existir no bundle SQL'
  );

  // 4) Todas as URLs auditadas de fornecedores em CANONICAL_PRIVATE_TARGETS presentes
  const missingTargetUrls = CANONICAL_PRIVATE_TARGETS.filter(
    (t) => t.officialSupplierUrl && !bundleUp.includes(t.officialSupplierUrl)
  );
  assert.deepEqual(
    missingTargetUrls.map((t) => `${t.id}:${t.officialSupplierUrl}`),
    [],
    'Todos os portais oficiais auditados de alvos privados devem existir no bundle SQL'
  );

  // 5) Migração 013 promove PB/TCE-PE/TCE-CE/TCE-PI e encerra status a_validar das 4 plataformas B2B
  for (const id of ['source-tce-pe', 'source-tce-ce', 'source-tce-pi', 'source-portal-estadual-pb']) {
    assert.ok(mig013.includes(`'${id}'`), `Migração 013 deve configurar ${id}`);
  }
  assert.ok(mig013.includes("status = 'pausada'") && mig013.includes("WHERE id = 'source-bionexo'"));
  assert.ok(mig013.includes("WHERE id = 'plat-bionexo'"));
  assert.equal(mig013.includes('supplier_status ='), false, 'Migração 013 não deve sobrescrever homologações humanas');
  assert.equal(bundleUp.includes('012_v2_auth_rbac_cutover.sql'), false, 'Migração 012 deve permanecer fora do bundle 000');
});

test('Egress Guard V2: chat incremental (sem polling 12s), Realtime com backoff 402, zero select=* no digest e projeções explícitas', () => {
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  const chatSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/internalChatService.js'), 'utf8');
  const realtimeSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/cloud/supabaseRealtimeService.js'), 'utf8');
  const syncSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/cloud/cloudSyncService.js'), 'utf8');
  const activationSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/system/realDataActivationService.js'), 'utf8');
  const digestSrc = fs.readFileSync(path.join(ROOT_DIR, 'scripts/morning-digest-dispatch.mjs'), 'utf8');
  const buyerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/v2/buyerCatalogService.js'), 'utf8');
  const futureSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/v2/futureRadarService.js'), 'utf8');
  const sourceSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/v2/sourceCatalogService.js'), 'utf8');
  const reviewSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/v2/reviewQueueService.js'), 'utf8');

  // 1. Chat interno não faz mais polling agressivo de 12s e usa pull incremental + backoff 402/429
  assert.equal(appSrc.includes('internalChatService.startPolling(12)'), false);
  assert.ok(appSrc.includes('internalChatService.startPolling(120)'));
  assert.ok(chatSrc.includes('CHAT_MESSAGE_LIGHT_SELECT'));
  assert.ok(chatSrc.includes('created_at=gt.'));
  assert.ok(chatSrc.includes('document.hidden'));
  assert.ok(chatSrc.includes('CHAT_QUOTA_BACKOFF_MS'));

  // 2. Realtime econômico Free-Tier (sem opportunities/document_vault, heartbeat 55s, backoff 402) + Presença 120s com pausa em aba oculta
  const presenceSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/services/userPresenceService.js'), 'utf8');
  const mig016 = fs.readFileSync(path.join(ROOT_DIR, 'migrations/016_v2_free_tier_optimization.sql'), 'utf8');
  assert.equal(realtimeSrc.includes("table: 'opportunities'"), false, 'Realtime não deve assinar tabela pesada opportunities');
  assert.equal(realtimeSrc.includes("table: 'document_vault'"), false, 'Realtime não deve assinar tabela pesada document_vault');
  assert.ok(realtimeSrc.includes('55000'));
  assert.ok(realtimeSrc.includes('pauseForBackoff('));
  assert.ok(syncSrc.includes('supabaseRealtimeService.pauseForBackoff('));
  assert.ok(syncSrc.includes('onlyActive:'));
  assert.ok(presenceSrc.includes('HEARTBEAT_INTERVAL_MS = 120_000') && presenceSrc.includes('document.hidden'));
  assert.ok(mig016.includes('vellia_free_tier_maintenance') && mig016.includes("SET search_path = ''"));
  assert.equal(activationSrc.includes('cloudSyncService.start(30)'), false);

  // 3. Zero select=* no worker de resumo matinal e no catálogo de compradores
  assert.equal(digestSrc.includes('select=*'), false, 'morning-digest-dispatch.mjs não deve usar select=*');
  assert.ok(digestSrc.includes('DIGEST_INCLUDE_VAULT'));
  assert.equal(buyerSrc.includes('buyer_sources?select=*'), false, 'buyerCatalogService não deve usar select=*');
  assert.ok(buyerSrc.includes('buyer_sources?select=buyer_id,source_id'));

  // 4. Projeções explícitas nos catálogos V2
  assert.ok(futureSrc.includes('procurement_plans?select='));
  assert.ok(futureSrc.includes('public_contracts?select='));
  assert.ok(futureSrc.includes('price_registration_atas?select='));
  assert.ok(sourceSrc.includes('sources?select='));
  assert.ok(sourceSrc.includes('source_runs?select='));
  assert.ok(reviewSrc.includes('opportunity_review_queue?select='));
});
