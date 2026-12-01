/**
 * VELLIA LICITAÇÕES V2 — SUÍTE DE TESTES DA FASE 2 COM FIXTURES OFICIAIS
 * Executa 100% offline via `npm test` (`node --test tests/*.test.mjs`).
 * Cobre:
 *  - Seed idempotente (nenhum candidato marcado ativo; modo allToValidate conservador)
 *  - Adaptador oficial PNCP Consulta v1 (OpenAPI healthCheck, discover, paginação/cursor, 204 vazio, anexos, 429/400)
 *  - Adaptador oficial Compras.gov.br Dados Abertos (OpenAPI healthCheck, discover, orçamento sigiloso, exclusão, detalhe por ID)
 *  - Pipeline unificado: deduplicação cross-source 1:1 PNCP + Compras.gov.br gerando 2 proveniências SHA-256,
 *    avanço de cursor, contadores de métricas e registro de erro sem derrubar as demais fontes.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  buildIdempotentCatalogSeed,
  SOURCE_STATUS,
  VALUE_STATUS
} from '../src/services/v2/v2CatalogModels.js';
import { validateAdapterContract } from '../src/services/v2/ingestionRunnerContract.js';
import {
  createPncpOfficialAdapter,
  formatPncpYmd
} from '../src/services/v2/adapters/pncpOfficialAdapter.js';
import {
  createComprasGovOfficialAdapter,
  formatIsoDateYmd
} from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';
import { runPublicIngestionPipeline } from '../src/services/v2/publicIngestionPipeline.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pncpFixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'pncp_publicacao_sample.json'), 'utf8')
);
const cgovFixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'comprasgov_14133_sample.json'), 'utf8')
);

function createMockResponse({ status = 200, jsonBody = null, headers = {} } = {}) {
  const normalizedHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: {
      get: (name) => normalizedHeaders.get(String(name).toLowerCase()) ?? null
    },
    async json() {
      return jsonBody;
    },
    async text() {
      return jsonBody === null ? '' : JSON.stringify(jsonBody);
    }
  };
}

// ============================================================================
// 1. SEED IDEMPOTENTE (STATUS A_VALIDAR E NENHUM CANDIDATO ATIVO)
// ============================================================================

test('Seed idempotente: modo allToValidate coloca todas as fontes em a_validar/manual (0 ativas)', () => {
  const seedA = buildIdempotentCatalogSeed({ allToValidate: true });
  const seedB = buildIdempotentCatalogSeed({ allToValidate: true });

  assert.deepEqual(seedA, seedB, 'Seed deve ser 100% determinístico e idempotente');
  assert.equal(seedA.sources.length, 32);
  assert.equal(seedA.buyers.length, 74);
  assert.equal(
    seedA.sources.filter((s) => s.status === SOURCE_STATUS.ATIVA || s.isActive).length,
    0
  );
  assert.ok(seedA.buyerSources.every((link) => link.verified === false));
});

test('Seed idempotente pós-auditoria Onda 1: apenas PNCP e Compras.gov.br ativas; auditados em disponivel_manualmente e Websupply em a_validar', () => {
  const seed = buildIdempotentCatalogSeed({ allToValidate: false });
  const active = seed.sources.filter((s) => s.status === SOURCE_STATUS.ATIVA).map((s) => s.id).sort();
  assert.deepEqual(active, ['source-comprasgov', 'source-pncp']);

  const auditedManualIds = [
    'source-pe-integrado',
    'source-portal-compras-publicas',
    'source-bll-compras',
    'source-bnc-compras',
    'source-licitanet',
    'source-licitar-digital',
    'source-licitacoes-e-bb',
    'source-petronect'
  ];
  for (const cid of auditedManualIds) {
    const src = seed.sources.find((s) => s.id === cid);
    assert.ok(src, `Fonte auditada ausente: ${cid}`);
    assert.equal(src.status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
    assert.equal(src.isActive, false);
    assert.ok(src.termsCheckedAt, `Evidência termsCheckedAt ausente para ${cid}`);
  }

  const websupply = seed.sources.find((s) => s.id === 'source-websupply');
  assert.equal(websupply.status, SOURCE_STATUS.A_VALIDAR);
  assert.equal(websupply.isActive, false);
});

// ============================================================================
// 2. ADAPTADOR OFICIAL PNCP CONSULTA V1 (FIXTURES)
// ============================================================================

test('PNCP Official Adapter: cumpre contrato V2, normaliza fixture, avança cursor e lista anexos', async () => {
  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    if (url.includes('/v3/api-docs')) {
      return createMockResponse({
        status: 200,
        jsonBody: { openapi: '3.1.0', info: { title: 'API PNCP CONSULTA', version: '1.0' } }
      });
    }
    if (url.includes('/contratacoes/publicacao')) {
      return createMockResponse({ status: 200, jsonBody: pncpFixture });
    }
    if (url.includes('/arquivos')) {
      return createMockResponse({
        status: 200,
        jsonBody: [
          {
            sequencialDocumento: 1,
            titulo: 'EDITAL-093/2026.pdf',
            tipoDocumentoNome: 'Edital',
            statusAtivo: true,
            url: 'https://pncp.gov.br/pncp-api/v1/orgaos/10571982000125/compras/2026/93/arquivos/1',
            dataPublicacaoPncp: '2026-11-27T11:00:00'
          }
        ]
      });
    }
    return createMockResponse({ status: 404 });
  };

  const adapter = createPncpOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.version, '1.0');

  const res = await adapter.discover(null, {
    dataInicial: '2026-11-25',
    dataFinal: '2026-11-28',
    codigoModalidadeContratacao: 6,
    pagina: 1,
    tamanhoPagina: 10
  });

  assert.equal(res.stats.totalRead, 3);
  assert.equal(res.stats.rejectedCount, 1); // 3º item inválido na fixture
  assert.equal(res.items.length, 2);

  // 1º item: valor estimado explícito
  assert.equal(res.items[0].canonicalKey, 'pncp:00394502000144-1-017466/2026');
  assert.equal(res.items[0].valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(res.items[0].portal, 'Compras.gov.br');

  // 2º item: valor null nunca inventa cifra
  assert.equal(res.items[1].valueStatus, VALUE_STATUS.NAO_INFORMADO);
  assert.equal(res.items[1].estimatedValue, 'Não informado no PNCP');

  // Cursor avançou para página 2 pois paginasRestantes === 4
  const nextCursor = JSON.parse(res.nextCursor);
  assert.equal(nextCursor.pagina, 2);
  assert.equal(nextCursor.hasMore, true);
  assert.equal(nextCursor.dataInicial, '20261125');
  assert.equal(nextCursor.dataFinal, '20261128');

  // Detalhes / anexos oficiais
  const details = await adapter.fetchDetails('10571982000125-1-000093/2026');
  assert.equal(details.attachments.length, 1);
  assert.equal(details.attachments[0].title, 'EDITAL-093/2026.pdf');
  assert.ok(requestedUrls.some((u) => u.includes('/orgaos/10571982000125/compras/2026/93/arquivos')));
});

test('PNCP Official Adapter: trata HTTP 204 No Content como página vazia válida sem erro', async () => {
  const adapter = createPncpOfficialAdapter({
    fetchImpl: async () => createMockResponse({ status: 204 })
  });

  const res = await adapter.discover(null, {
    dataInicial: formatPncpYmd('2026-11-28'),
    dataFinal: formatPncpYmd('2026-11-28')
  });

  assert.deepEqual(res.items, []);
  assert.equal(res.stats.totalRead, 0);
  assert.equal(res.meta.httpStatus, 204);
  assert.equal(JSON.parse(res.nextCursor).hasMore, false);
});

// ============================================================================
// 3. ADAPTADOR OFICIAL COMPRAS.GOV.BR DADOS ABERTOS (FIXTURES)
// ============================================================================

test('Compras.gov.br Official Adapter: cumpre contrato V2, respeita orçamento sigiloso e rejeita excluídas', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('/v3/api-docs')) {
      return createMockResponse({
        status: 200,
        jsonBody: { openapi: '3.1.0', info: { title: 'API Compras.gov.br', version: '1.0.0' } }
      });
    }
    if (url.includes('1_consultarContratacoes_PNCP_14133')) {
      return createMockResponse({ status: 200, jsonBody: cgovFixture });
    }
    if (url.includes('1.1_consultarContratacoes_PNCP_14133_Id')) {
      return createMockResponse({
        status: 200,
        jsonBody: { resultado: [cgovFixture.resultado[0]] }
      });
    }
    return createMockResponse({ status: 404 });
  };

  const adapter = createComprasGovOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);

  const res = await adapter.discover(null, {
    dataPublicacaoPncpInicial: formatIsoDateYmd('20261125'),
    dataPublicacaoPncpFinal: formatIsoDateYmd('20261128'),
    codigoModalidade: 6
  });

  assert.equal(res.stats.totalRead, 3);
  assert.equal(res.stats.rejectedCount, 1); // contratacaoExcluida: true rejeitada
  assert.equal(res.items.length, 2);

  // Mesmo canonicalKey do PNCP para deduplicação 1:1
  assert.equal(res.items[0].canonicalKey, 'pncp:00394502000144-1-017466/2026');
  assert.equal(res.items[0].valueStatus, VALUE_STATUS.ESTIMADO);

  // Orçamento sigiloso respeitado sem fabricar cifra
  assert.equal(res.items[1].valueStatus, VALUE_STATUS.SIGILOSO);
  assert.equal(res.items[1].estimatedValue, 'Orçamento Sigiloso');
  assert.equal(res.items[1].estimatedValueNumber, null);

  // Cursor avançou para página 2 pois paginasRestantes === 1
  const nextCursor = JSON.parse(res.nextCursor);
  assert.equal(nextCursor.pagina, 2);
  assert.equal(nextCursor.hasMore, true);

  // Detalhe por idCompra
  const det = await adapter.fetchDetails('79531006000602026');
  assert.equal(det.idCompra, '79531006000602026');
  assert.equal(det.uasg, '795310');
});

// ============================================================================
// 4. PIPELINE CROSS-SOURCE: CURSOR, MÉTRICAS, ERRO E PROVENIÊNCIA DUPLA
// ============================================================================

test('Pipeline V2: deduplica PNCP + Compras.gov.br preservando 2 proveniências, cursores e tolerância a erro', async () => {
  const pncpAdapter = createPncpOfficialAdapter({
    fetchImpl: async () => createMockResponse({ status: 200, jsonBody: pncpFixture })
  });
  const cgovAdapter = createComprasGovOfficialAdapter({
    fetchImpl: async () => createMockResponse({ status: 200, jsonBody: cgovFixture })
  });
  const failingAdapter = createPncpOfficialAdapter({
    fetchImpl: async () => createMockResponse({ status: 400, jsonBody: { message: 'Parametro invalido' } })
  });
  failingAdapter.sourceId = 'source-pncp-failing-test';

  const result = await runPublicIngestionPipeline(
    [
      {
        sourceId: 'source-pncp',
        adapter: pncpAdapter,
        scopeKey: 'mod6',
        cursorIn: JSON.stringify({ dataInicial: '20261125', dataFinal: '20261128', modalidade: 6, pagina: 1 })
      },
      {
        sourceId: 'source-comprasgov',
        adapter: cgovAdapter,
        scopeKey: 'mod6',
        cursorIn: JSON.stringify({ dataPublicacaoPncpInicial: '2026-11-25', dataPublicacaoPncpFinal: '2026-11-28', codigoModalidade: 6, pagina: 1 })
      },
      {
        sourceId: 'source-pncp-failing-test',
        adapter: failingAdapter,
        scopeKey: 'error_case',
        cursorIn: '{"pagina":1}'
      }
    ],
    {
      persistToCloud: false,
      triggerType: 'test',
      maxAttempts: 2,
      sleepFn: async () => {}
    }
  );

  // 2 itens válidos do PNCP + 2 itens válidos do Compras.gov.br com 1 em comum => 3 oportunidades únicas!
  assert.equal(result.summary.uniqueOpportunities, 3);
  assert.equal(result.summary.totalCrossSourceMerged, 1);
  assert.equal(result.summary.totalRejected, 2); // 1 PNCP inválido + 1 Compras.gov excluído
  assert.equal(result.summary.succeededSources, 2);
  assert.equal(result.summary.failedSources, 1);

  // Oportunidade compartilhada preservou ambas as fontes e descrição mais rica
  const shared = result.opportunities.find(
    (o) => o.canonicalKey === 'pncp:00394502000144-1-017466/2026'
  );
  assert.ok(shared);
  assert.deepEqual(shared.sources.sort(), ['source-comprasgov', 'source-pncp']);
  assert.ok(shared.description.includes('NBR 10151'));

  // Proveniência: 4 registros distintos (2 do PNCP + 2 do Compras.gov.br), incluindo 2 apontando para o mesmo opportunity_id
  assert.equal(result.provenance.length, 4);
  const sharedProv = result.provenance.filter((p) => p.opportunity_id === shared.id);
  assert.equal(sharedProv.length, 2);
  assert.deepEqual(sharedProv.map((p) => p.source_id).sort(), ['source-comprasgov', 'source-pncp']);
  assert.ok(sharedProv.every((p) => p.payload_hash.startsWith('sha256:')));

  // Cursores & erro registrados corretamente
  const pncpCursor = result.cursors.find((c) => c.sourceId === 'source-pncp');
  const cgovCursor = result.cursors.find((c) => c.sourceId === 'source-comprasgov');
  const failCursor = result.cursors.find((c) => c.sourceId === 'source-pncp-failing-test');

  assert.equal(JSON.parse(pncpCursor.cursorValue).pagina, 2);
  assert.equal(JSON.parse(cgovCursor.cursorValue).pagina, 2);
  assert.equal(failCursor.lastStatus, 'failed');
  assert.equal(failCursor.lastErrorCode, '400');
  assert.equal(failCursor.cursorValue, '{"pagina":1}'); // Erro não corrompe nem avança cursor!
});
