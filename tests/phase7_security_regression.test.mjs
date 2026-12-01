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
  redactSecretsFromObject,
  assertAuthorizedAction,
  computeRbacPermissions,
  MAX_ATTACHMENT_BYTES
} from '../src/services/v2/securityGuardService.js';
import { hashPassword, verifyPassword, isPasswordHash } from '../src/services/passwordCrypto.js';
import { ExportReportService } from '../src/services/exportReportService.js';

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

test('Auditoria de Acessibilidade e Segurança de Interface: zero dangerouslySetInnerHTML, links seguros e landmarks', () => {
  const uiFiles = [
    'src/App.jsx',
    'src/components/Sidebar.jsx',
    'src/components/Header.jsx',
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

    // Todo target="_blank" deve trazer rel="noopener noreferrer" próximo
    const blankMatches = [...content.matchAll(/target="_blank"[\s\S]{0,160}/g)];
    for (const m of blankMatches) {
      assert.ok(
        m[0].includes('noopener') && m[0].includes('noreferrer'),
        `Link target="_blank" sem rel="noopener noreferrer" em ${rel}`
      );
    }
  }

  // Landmarks semânticos essenciais
  const appSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/App.jsx'), 'utf8');
  const headerSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Header.jsx'), 'utf8');
  const sidebarSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/components/Sidebar.jsx'), 'utf8');
  assert.ok(appSrc.includes('<main'));
  assert.ok(headerSrc.includes('<header'));
  assert.ok(sidebarSrc.includes('<aside') && sidebarSrc.includes('<nav'));
});

test('Integridade de Migrações (001–011): cada migração aditiva possui rollback correspondente e nunca apaga tabelas legadas', () => {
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
    ['011_v2_phase5_private_procurement_enhancements.sql', '011_v2_phase5_private_procurement_enhancements_down.sql']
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
  }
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
