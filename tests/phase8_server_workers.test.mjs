/**
 * VELLIA LICITAÇÕES V2 — TESTES DOS WORKERS SERVER-SIDE & GITHUB ACTIONS
 * Valida proteção de trabalho humano, qualificação V2, bloqueio SSRF em webhooks
 * e conformidade de segurança dos workflows .github/workflows/*.yml.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  mergePreservingHumanWork,
  attachV2QualificationMetadata,
  buildNumberClientKey,
  createConsecutiveFailureBreaker
} from '../scripts/cloud-sweep-sync.mjs';
import { sendViaWebhook } from '../scripts/morning-digest-dispatch.mjs';
import {
  isSupabaseQuotaBlocked,
  writeGithubStepSummary,
  buildQuotaBlockedSummary
} from '../scripts/lib/supabaseQuotaGuard.mjs';
import { PncpService } from '../src/services/pncp/pncpService.js';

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

test('PncpService: searchRealOpenEditaisByQuery respeita maxAttempts=2 padrão e não faz retry em HTTP 404', async () => {
  const originalFetch = globalThis.fetch;
  try {
    let calls500 = 0;
    globalThis.fetch = async () => {
      calls500 += 1;
      return { ok: false, status: 503, statusText: 'Service Unavailable' };
    };
    await assert.rejects(
      () => PncpService.searchRealOpenEditaisByQuery('tratamento de efluentes', { backoffBaseMs: 0 }),
      /503/
    );
    assert.equal(calls500, 2, 'Erro transitório 5xx deve limitar-se a 2 tentativas por padrão');

    let calls404 = 0;
    globalThis.fetch = async () => {
      calls404 += 1;
      return { ok: false, status: 404, statusText: 'Not Found' };
    };
    await assert.rejects(
      () => PncpService.searchRealOpenEditaisByQuery('termo inexistente', { backoffBaseMs: 0 }),
      /404/
    );
    assert.equal(calls404, 1, 'HTTP 404 não deve sofrer retry');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('PncpService: sweepCompanyServicesRealTime abre circuit breaker após falhas consecutivas e reseta em sucesso', async () => {
  const originalFetch = globalThis.fetch;
  try {
    const calledQueries = [];
    globalThis.fetch = async (url) => {
      const q = new URL(url).searchParams.get('q');
      calledQueries.push(q);
      // 1ª falha, 2ª sucesso (zera contador), 3ª/4ª/5ª falham consecutivamente -> abre breaker antes da 6ª
      if (q === 'q2') {
        return { ok: true, status: 200, json: async () => ({ items: [] }) };
      }
      throw new Error('fetch failed');
    };

    const items = await PncpService.sweepCompanyServicesRealTime({
      queries: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6', 'q7'],
      maxPerQuery: 4,
      maxConsecutiveErrors: 3,
      maxAttempts: 1,
      backoffBaseMs: 0,
      delayBetweenMs: 0
    });

    assert.deepEqual(items, []);
    assert.deepEqual(
      calledQueries,
      ['q1', 'q2', 'q3', 'q4', 'q5'],
      'Sucesso em q2 deve zerar falhas consecutivas e breaker deve abrir após 3 falhas seguidas (q3..q5), poupando q6 e q7'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cloud Sweep V2: createConsecutiveFailureBreaker abre no limite, reseta em sucesso e workflows fixam timeout-minutes: 15', () => {
  const breaker = createConsecutiveFailureBreaker(3);
  assert.equal(breaker.isOpen(), false);
  assert.equal(breaker.recordFailure(), false);
  assert.equal(breaker.recordFailure(), false);
  breaker.recordSuccess();
  assert.equal(breaker.getStats().consecutiveFailures, 0);
  assert.equal(breaker.isOpen(), false);

  assert.equal(breaker.recordFailure(), false);
  assert.equal(breaker.recordFailure(), false);
  assert.equal(breaker.recordFailure(), true);
  assert.equal(breaker.isOpen(), true);
  assert.equal(breaker.getStats().totalFailures, 5);

  for (const wf of ['cloud-sync-portals.yml', 'morning-digest.yml']) {
    const content = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
    assert.ok(content.includes('timeout-minutes: 15'), `${wf} deve configurar timeout-minutes: 15`);
  }
});

test('Supabase Quota Guard (HTTP 402): detecta bloqueio de cota sem mascarar erros reais e grava GITHUB_STEP_SUMMARY', () => {
  assert.equal(isSupabaseQuotaBlocked({ success: false, status: 402, message: 'x' }), true);
  assert.equal(isSupabaseQuotaBlocked({ message: 'Service restricted: exceed_egress_quota' }), true);
  assert.equal(isSupabaseQuotaBlocked({ status: 500, message: 'Falha HTTP (500): boom' }), false);
  assert.equal(isSupabaseQuotaBlocked({ message: 'Erro de rede ou CORS: fetch failed' }), false);
  assert.equal(isSupabaseQuotaBlocked(null), false);

  const prevSummary = process.env.GITHUB_STEP_SUMMARY;
  const tmpFile = path.join(os.tmpdir(), `vellia_summary_test_${Date.now()}.md`);
  try {
    delete process.env.GITHUB_STEP_SUMMARY;
    assert.equal(writeGithubStepSummary('sem destino'), false);

    process.env.GITHUB_STEP_SUMMARY = tmpFile;
    const md = buildQuotaBlockedSummary({
      workflowLabel: 'Teste Workflow',
      message: 'Falha HTTP (402): exceed_egress_quota'
    });
    assert.equal(writeGithubStepSummary(md), true);
    const written = fs.readFileSync(tmpFile, 'utf8');
    assert.ok(written.includes('HTTP 402'));
    assert.ok(written.includes('settings/billing/usage'));
  } finally {
    if (prevSummary === undefined) delete process.env.GITHUB_STEP_SUMMARY;
    else process.env.GITHUB_STEP_SUMMARY = prevSummary;
    try {
      fs.unlinkSync(tmpFile);
    } catch { }
  }
});

test('Workflows agendados: saída graciosa em HTTP 402 e morning-digest.yml alinhado às 8 APIs oficiais', () => {
  const sweepSrc = fs.readFileSync(path.join(ROOT, 'scripts/cloud-sweep-sync.mjs'), 'utf8');
  const digestSrc = fs.readFileSync(path.join(ROOT, 'scripts/morning-digest-dispatch.mjs'), 'utf8');
  assert.ok(sweepSrc.includes('SKIPPED_SUPABASE_QUOTA') && sweepSrc.includes('isSupabaseQuotaBlocked'));
  assert.ok(digestSrc.includes('SKIPPED_SUPABASE_QUOTA') && digestSrc.includes('isSupabaseQuotaBlocked'));

  const morningWf = fs.readFileSync(path.join(ROOT, '.github/workflows/morning-digest.yml'), 'utf8');
  assert.ok(morningWf.includes('SWEEP_ENABLE_TCM_BA'));
  assert.ok(morningWf.includes('SWEEP_ENABLE_TCE_PI'));
  assert.ok(morningWf.includes('SWEEP_ENABLE_QUERIDO_DIARIO'));
  for (const wf of ['cloud-sync-portals.yml', 'morning-digest.yml']) {
    const content = fs.readFileSync(path.join(ROOT, '.github/workflows', wf), 'utf8');
    assert.equal(content.includes('sb_secret_'), false, `${wf} não deve conter sb_secret_`);
    assert.ok(content.includes('DATABASE_URL: ${{ secrets.DATABASE_URL }}'), `${wf} deve suportar Neon DATABASE_URL`);
    assert.ok(content.includes('scripts/neon-run-sweep.mjs'), `${wf} deve acionar bridge Neon quando DATABASE_URL estiver presente`);
  }

  const realtimeSrc = fs.readFileSync(path.join(ROOT, 'src/services/cloud/supabaseRealtimeService.js'), 'utf8');
  assert.ok(realtimeSrc.includes('.supabase\\.co'), 'Realtime WebSocket deve ser desativado quando o backend for Neon/Vercel');
});

test('Neon API Auth & Security: JWT HS256 válido/inválido, bloqueio 401 sem token e remoção de password_hash em access_users', async () => {
  const { signVelliaJwt, verifyVelliaJwt } = await import('../api/_lib/authToken.js');
  const { handleRestRequest } = await import('../api/rest/v1/[table].js');

  const secret = 'test-secret-key-vellia-jwt-2026';
  const signed = signVelliaJwt({ sub: 'usr-1', role: 'ADMIN' }, { secret, ttlSeconds: 600 });
  assert.ok(signed.token && signed.token.split('.').length === 3);
  assert.equal(verifyVelliaJwt(signed.token, { secret }).valid, true);
  assert.equal(verifyVelliaJwt(signed.token, { secret: 'wrong-secret' }).valid, false);

  const prevSecret = process.env.VELLIA_JWT_SECRET;
  process.env.VELLIA_JWT_SECRET = secret;
  try {
    const fakePool = {
      query: async () => ({
        rows: [{ id: 'usr-1', login: 'admin@vellia.com.br', password_hash: 'pbkdf2$secret$hash', role: 'ADMIN' }]
      })
    };
    const runReq = async (req) => {
      let code = 200;
      let body = null;
      const res = {
        setHeader: () => {},
        status: (c) => {
          code = c;
          return res;
        },
        json: (b) => {
          body = b;
        },
        end: () => {}
      };
      await handleRestRequest(req, res, { pool: fakePool });
      return { code, body };
    };

    // Sem token -> HTTP 401
    const unauth = await runReq({ method: 'GET', headers: {}, query: { table: 'opportunities' } });
    assert.equal(unauth.code, 401);

    // Com JWT válido em access_users -> HTTP 200 SEM password_hash
    const authed = await runReq({
      method: 'GET',
      headers: { authorization: `Bearer ${signed.token}` },
      query: { table: 'access_users' }
    });
    assert.equal(authed.code, 200);
    assert.equal(authed.body[0].login, 'admin@vellia.com.br');
    assert.equal('password_hash' in authed.body[0], false, 'password_hash nunca deve ser exposto na API');

    // Login server-side (/api/auth/login): rejeita senha inválida com HTTP 401 e aceita senha válida com JWT
    const { handleLoginRequest } = await import('../api/auth/login.js');
    const { hashPassword } = await import('../src/services/passwordCrypto.js');
    const realHash = await hashPassword('SenhaTeste@2026');
    const loginPool = {
      query: async (sql) => {
        if (sql.includes('SELECT id, name')) {
          return {
            rows: [
              {
                id: 'usr-test-1',
                name: 'Admin Teste',
                login: 'admin@vellia.com.br',
                password_hash: realHash,
                role: 'ADMIN',
                status: 'ATIVO',
                company_scope: 'ALL',
                is_master: true
              }
            ]
          };
        }
        return { rows: [] };
      }
    };
    const runLogin = async (password) => {
      let code = 200;
      let body = null;
      const res = {
        setHeader: () => {},
        status: (c) => { code = c; return res; },
        json: (b) => { body = b; return res; },
        end: () => {}
      };
      await handleLoginRequest(
        { method: 'POST', body: { login: 'admin@vellia.com.br', password } },
        res,
        { pool: loginPool, jwtSecret: secret }
      );
      return { code, body };
    };
    const badLogin = await runLogin('senha-errada');
    assert.equal(badLogin.code, 401, 'Senha incorreta deve retornar HTTP 401');
    assert.equal(badLogin.body.ok, false);

    const okLogin = await runLogin('SenhaTeste@2026');
    assert.equal(okLogin.code, 200, 'Senha válida deve retornar HTTP 200');
    assert.equal(okLogin.body.ok, true);
    assert.ok(okLogin.body.token);
    assert.equal('password_hash' in okLogin.body.user, false);
  } finally {
    if (prevSecret === undefined) delete process.env.VELLIA_JWT_SECRET;
    else process.env.VELLIA_JWT_SECRET = prevSecret;
  }
});
