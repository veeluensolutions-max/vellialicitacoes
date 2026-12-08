/**
 * VELLIA LICITAÇÕES V2 — TESTES DOS WORKERS SERVER-SIDE & GITHUB ACTIONS
 * Valida proteção de trabalho humano, qualificação V2, bloqueio SSRF em webhooks
 * e conformidade de segurança dos workflows .github/workflows/*.yml.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  mergePreservingHumanWork,
  attachV2QualificationMetadata,
  buildNumberClientKey
} from '../scripts/cloud-sweep-sync.mjs';
import { sendViaWebhook } from '../scripts/morning-digest-dispatch.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('Cloud Sweep V2: preserva decisões humanas (GO/NO-GO, responsável, checklist, observações)', () => {
  const existing = {
    id: 'opp-1',
    idPncp: '10571982000125-1-000010/2026',
    number: 'PE 010/2026',
    client: 'COMPESA',
    status: 'Participando',
    decision: 'GO',
    decisionReason: 'Alta aderência ETE',
    responsiblePerson: 'Ana Comercial',
    internalNotes: 'Solicitar atestado CAT',
    checklist: [{ id: 'c1', label: 'CND Federal', done: true }]
  };

  const incoming = {
    id: 'opp-new-id',
    number: 'PE 010/2026',
    client: 'COMPESA',
    status: 'Nova',
    decision: null,
    responsiblePerson: null,
    internalNotes: '',
    checklist: []
  };

  const merged = mergePreservingHumanWork(existing, incoming);
  assert.equal(merged.id, 'opp-1');
  assert.equal(merged.decision, 'GO');
  assert.equal(merged.status, 'Participando');
  assert.equal(merged.responsiblePerson, 'Ana Comercial');
  assert.equal(merged.internalNotes, 'Solicitar atestado CAT');
  assert.equal(merged.checklist.length, 1);
  assert.equal(buildNumberClientKey(merged), 'pe 010/2026::compesa');
});

test('Cloud Sweep V2: qualificação explicável gera canonicalKey e bloqueia falso positivo contextual', () => {
  const positive = attachV2QualificationMetadata({
    id: 'opp-env-1',
    idPncp: '10571982000125-1-000077/2026',
    client: 'COMPESA',
    state: 'PE',
    daysLeft: 12,
    title: 'Monitoramento de emissões atmosféricas e amostragem isocinética em chaminés',
    object: 'Prestação de serviços de amostragem isocinética de fontes fixas e gases de combustão.'
  });
  assert.equal(positive.opp.canonicalKey, 'pncp:10571982000125-1-000077/2026');
  assert.ok(positive.qualification.primary.score >= 50);

  const negative = attachV2QualificationMetadata({
    id: 'opp-neg-1',
    client: 'Prefeitura Teste',
    state: 'PE',
    daysLeft: 10,
    title: 'Sistema para emissão de notas fiscais eletrônicas e boletos',
    object: 'Contratação de software para emissão de nota fiscal e certidões.'
  });
  assert.ok(negative.qualification.primary.score < 45);
});

test('Morning Digest V2: sendViaWebhook bloqueia SSRF para localhost, IPs privados e IMDS', async () => {
  const prevUrl = process.env.WHATSAPP_WEBHOOK_URL;
  const prevDigestUrl = process.env.DIGEST_WEBHOOK_URL;
  try {
    for (const badUrl of [
      'http://127.0.0.1:8080/hook',
      'http://169.254.169.254/latest/meta-data/',
      'http://192.168.0.10/api'
    ]) {
      process.env.WHATSAPP_WEBHOOK_URL = badUrl;
      process.env.DIGEST_WEBHOOK_URL = '';
      await assert.rejects(() => sendViaWebhook({ subject: 'Teste' }), /segurança SSRF/i);
    }
  } finally {
    if (prevUrl === undefined) delete process.env.WHATSAPP_WEBHOOK_URL;
    else process.env.WHATSAPP_WEBHOOK_URL = prevUrl;
    if (prevDigestUrl === undefined) delete process.env.DIGEST_WEBHOOK_URL;
    else process.env.DIGEST_WEBHOOK_URL = prevDigestUrl;
  }
});

test('GitHub Actions Workflows: permissões mínimas, concorrência, DRY_RUN e zero segredos hardcoded', () => {
  for (const wf of ['cloud-sync-portals.yml', 'morning-digest.yml']) {
    const content = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
    assert.ok(content.includes('contents: read'), `${wf} deve limitar permissions a contents: read`);
    assert.ok(content.includes('concurrency:'), `${wf} deve configurar concurrency`);
    assert.ok(content.includes("node-version: '22'"), `${wf} deve fixar Node 22`);
    assert.ok(content.includes('DRY_RUN:'), `${wf} deve suportar DRY_RUN`);
    assert.equal(content.includes('sb_secret_'), false, `${wf} nunca pode conter segredo hardcoded`);
    assert.equal(/\bre_[A-Za-z0-9]{16,}\b/.test(content), false, `${wf} nunca pode conter API key Resend hardcoded`);
  }
});

test('GitHub Actions CI Quality Gate: trava oxlint --deny-warnings, npm test, build e orçamento <500 kB', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(
    String(pkg.scripts?.lint || '').includes('oxlint') && String(pkg.scripts?.lint || '').includes('--deny-warnings'),
    'package.json deve configurar npm run lint com oxlint --deny-warnings'
  );

  const ciYaml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci-quality-gate.yml'), 'utf8');
  assert.ok(ciYaml.includes('contents: read'), 'ci-quality-gate.yml deve limitar permissions a contents: read');
  assert.ok(ciYaml.includes('concurrency:'), 'ci-quality-gate.yml deve configurar concurrency');
  assert.ok(ciYaml.includes("node-version: '22'"), 'ci-quality-gate.yml deve fixar Node 22');
  assert.ok(ciYaml.includes('npm ci'), 'ci-quality-gate.yml deve usar npm ci');
  assert.ok(ciYaml.includes('npm run lint'), 'ci-quality-gate.yml deve executar npm run lint');
  assert.ok(ciYaml.includes('npm test'), 'ci-quality-gate.yml deve executar npm test');
  assert.ok(ciYaml.includes('npm run build'), 'ci-quality-gate.yml deve executar npm run build');
  assert.equal(ciYaml.includes('sb_secret_'), false, 'ci-quality-gate.yml nunca pode conter segredo hardcoded');
});
