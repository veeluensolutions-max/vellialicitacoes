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
  CANONICAL_V2_SOURCES,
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
import {
  createDadosPbOfficialAdapter,
  parsePncpEditaisUrl
} from '../src/services/v2/adapters/dadosPbOfficialAdapter.js';
import {
  createTcePeOfficialAdapter,
  decodeTcePeResponseText,
  TCE_PE_STRATEGIC_UNITS
} from '../src/services/v2/adapters/tcePeOfficialAdapter.js';
import {
  createTcePiOfficialAdapter,
  normalizeTcePiHttpsUrl,
  stripTcePiPii,
  isOpenTcePiStatus
} from '../src/services/v2/adapters/tcePiOfficialAdapter.js';
import {
  createTcmBaOfficialAdapter,
  cleanTcmBaObjectText,
  stripTcmBaInternalFields,
  TCM_BA_STRATEGIC_UNITS
} from '../src/services/v2/adapters/tcmBaOfficialAdapter.js';
import { matchesSourceFilter } from '../src/services/v2/commercialPipelineService.js';
import {
  runPublicIngestionPipeline,
  computeOverlappingWindow,
  buildSourceSchedulePlan,
  loadSourceCursor
} from '../src/services/v2/publicIngestionPipeline.js';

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
  assert.equal(seedA.sources.length, 37);
  assert.equal(seedA.buyers.length, 74);
  assert.equal(
    seedA.sources.filter((s) => s.status === SOURCE_STATUS.ATIVA || s.isActive).length,
    0
  );
  assert.ok(seedA.buyerSources.every((link) => link.verified === false));
});

test('Seed idempotente pós-auditoria: apenas PNCP, Compras.gov.br, Dados Abertos PB, TCE-PE, TCE-CE, TCE-PI, TCM-BA e Querido Diário ativas; 28 manuais, Bionexo pausada e 0 a_validar', () => {
  const seed = buildIdempotentCatalogSeed({ allToValidate: false });
  const active = seed.sources.filter((s) => s.status === SOURCE_STATUS.ATIVA).map((s) => s.id).sort();
  assert.deepEqual(active, [
    'source-comprasgov',
    'source-pncp',
    'source-portal-estadual-pb',
    'source-querido-diario',
    'source-tce-ce',
    'source-tce-pe',
    'source-tce-pi',
    'source-tcm-ba'
  ]);

  const auditedManualIds = [
    'source-pe-integrado',
    'source-portal-compras-publicas',
    'source-bll-compras',
    'source-bnc-compras',
    'source-licitanet',
    'source-licitar-digital',
    'source-licitacoes-e-bb',
    'source-petronect',
    'source-websupply',
    'source-nimbi',
    'source-oracle-supplier'
  ];
  for (const cid of auditedManualIds) {
    const src = seed.sources.find((s) => s.id === cid);
    assert.ok(src, `Fonte auditada ausente: ${cid}`);
    assert.equal(src.status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
    assert.equal(src.isActive, false);
    assert.ok(src.termsCheckedAt, `Evidência termsCheckedAt ausente para ${cid}`);
  }

  const bionexo = seed.sources.find((s) => s.id === 'source-bionexo');
  assert.equal(bionexo.status, SOURCE_STATUS.PAUSADA);
  assert.equal(bionexo.isActive, false);
  assert.ok(bionexo.termsCheckedAt);

  assert.equal(seed.sources.filter((s) => s.status === SOURCE_STATUS.A_VALIDAR).length, 0);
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
      sleepFn: async () => { }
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

test('PNCP Fase 2: suporta endpoint /contratacoes/proposta, reconhece portais Onda 2 e verifica status na fonte sem encerramento cego', async () => {
  const seenUrls = [];
  const adapter = createPncpOfficialAdapter({
    fetchImpl: async (url) => {
      seenUrls.push(url);
      if (url.includes('/contratacoes/proposta')) {
        return createMockResponse({
          status: 200,
          jsonBody: {
            data: [
              {
                numeroControlePNCP: '11222333000144-1-000012/2026',
                anoCompra: 2026,
                sequencialCompra: 12,
                numeroCompra: '012',
                objetoCompra: 'Operação e manutenção de ETE municipal',
                modalidadeId: 6,
                modalidadeNome: 'Pregão - Eletrônico',
                linkSistemaOrigem: 'https://bbmnet.com.br/edital/123',
                orgaoEntidade: { cnpj: '11222333000144', razaoSocial: 'SAAE Teste', esferaId: 'M' },
                unidadeOrgao: { ufSigla: 'PE', municipioNome: 'Caruaru' }
              }
            ],
            totalRegistros: 1,
            totalPaginas: 1,
            paginasRestantes: 0
          }
        });
      }
      if (url.includes('/orgaos/11222333000144/compras/2026/12')) {
        return createMockResponse({
          status: 200,
          jsonBody: {
            numeroControlePNCP: '11222333000144-1-000012/2026',
            anoCompra: 2026,
            sequencialCompra: 12,
            objetoCompra: 'Operação e manutenção de ETE municipal',
            situacaoCompraNome: 'Divulgada no PNCP',
            orgaoEntidade: { cnpj: '11222333000144', razaoSocial: 'SAAE Teste' }
          }
        });
      }
      return createMockResponse({ status: 404, jsonBody: null });
    }
  });

  const propRes = await adapter.discover(null, {
    endpointMode: 'proposta',
    dataFinal: '20261201',
    codigoModalidadeContratacao: 6
  });
  assert.ok(seenUrls[0].includes('/contratacoes/proposta?'));
  assert.equal(seenUrls[0].includes('dataInicial='), false);
  assert.equal(propRes.items.length, 1);
  assert.equal(propRes.items[0].portal, 'BBMNET');

  const statusOk = await adapter.verifyOpportunityStatus('11222333000144-1-000012/2026');
  assert.equal(statusOk.verified, true);
  assert.equal(statusOk.canceled, false);

  const statusMissing = await adapter.verifyOpportunityStatus('99999999000199-1-000001/2026');
  assert.equal(statusMissing.verified, false);
  assert.equal(statusMissing.reason, 'not_found_mark_stale_only');
});

test('Compras.gov.br Fase 2: fetchDetails com includeItems carrega itens CATSER/CATMAT', async () => {
  const adapter = createComprasGovOfficialAdapter({
    fetchImpl: async (url) => {
      if (url.includes('1.1_consultarContratacoes')) {
        return createMockResponse({
          status: 200,
          jsonBody: { resultado: [cgovFixture.resultado[0]] }
        });
      }
      if (url.includes('2.1_consultarItensContratacoes')) {
        return createMockResponse({
          status: 200,
          jsonBody: {
            resultado: [
              { numeroItem: 1, codigoItemCatalogo: 25135, descricaoResumida: 'Amostragem isocinética em chaminés' }
            ]
          }
        });
      }
      return createMockResponse({ status: 404, jsonBody: null });
    }
  });

  const detail = await adapter.fetchDetails(cgovFixture.resultado[0].idCompra, { includeItems: true });
  assert.ok(detail);
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0].codigoItemCatalogo, 25135);
});

test('Pipeline Fase 2: paginação multi-página retomável, falha parcial preserva cursor e reexecução é 100% idempotente', async () => {
  const pageCalls = [];
  const multiPageAdapter = {
    sourceId: 'source-pncp',
    healthCheck: async () => ({ ok: true }),
    fetchDetails: async () => null,
    discover: async (cursorIn) => {
      const parsed = cursorIn ? JSON.parse(cursorIn) : { pagina: 1 };
      pageCalls.push(parsed.pagina);
      if (parsed.pagina === 1) {
        return {
          items: [{ id: 'P-1', externalId: 'E-1', idPncp: 'PNCP-1', canonicalKey: 'pncp:1', object: 'ETE 1', url: 'https://pncp.gov.br/1' }],
          nextCursor: JSON.stringify({ pagina: 2, hasMore: true }),
          stats: { totalRead: 1, rejectedCount: 0 }
        };
      }
      if (parsed.pagina === 2) {
        return {
          items: [{ id: 'P-2', externalId: 'E-2', idPncp: 'PNCP-2', canonicalKey: 'pncp:2', object: 'ETE 2', url: 'https://pncp.gov.br/2' }],
          nextCursor: JSON.stringify({ pagina: 3, hasMore: true }),
          stats: { totalRead: 1, rejectedCount: 0 }
        };
      }
      const err = new Error('Server overloaded on page 3');
      err.status = 503;
      err.retryable = false;
      throw err;
    }
  };

  // Execução 1: busca páginas 1, 2 e falha na página 3 => status='partial', cursor confirmado = página 3 (após pág 2)
  const run1 = await runPublicIngestionPipeline(
    [{ sourceId: 'source-pncp', adapter: multiPageAdapter, maxPages: 3, scopeKey: 'multi' }],
    { persistToCloud: false, maxAttempts: 1, sleepFn: async () => { } }
  );

  assert.deepEqual(pageCalls, [1, 2, 3]);
  assert.equal(run1.runs[0].status, 'partial');
  assert.equal(run1.runs[0].pagesFetched, 2);
  assert.equal(run1.summary.uniqueOpportunities, 2);
  assert.equal(JSON.parse(run1.cursors[0].cursorValue).pagina, 3);

  // Reexecução idempotente sobre as 2 primeiras páginas: ZERO novos registros duplicados!
  const run2 = await runPublicIngestionPipeline(
    [{ sourceId: 'source-pncp', adapter: multiPageAdapter, maxPages: 2, scopeKey: 'multi' }],
    { persistToCloud: false, existingOpportunities: run1.opportunities, maxAttempts: 1, sleepFn: async () => { } }
  );
  assert.equal(run2.summary.totalNew, 0);
  assert.equal(run2.summary.uniqueOpportunities, 2);
});

test('Agendamento, janela sobreposta e loadSourceCursor (404/200) funcionam de forma determinística', async () => {
  const now = new Date('2026-12-01T15:00:00Z');
  const win = computeOverlappingWindow({
    lastCursor: JSON.stringify({ dataFinal: '20261201' }),
    lookbackDays: 3,
    overlapDays: 2,
    now
  });
  assert.equal(win.overlapApplied, true);
  assert.equal(win.startDate.toISOString().slice(0, 10), '2026-11-29');

  const plan = buildSourceSchedulePlan(
    CANONICAL_V2_SOURCES,
    [{ sourceId: 'source-pncp', finishedAt: '2026-12-01T14:30:00Z' }],
    now
  );
  const pncpPlan = plan.find((p) => p.sourceId === 'source-pncp');
  const cgovPlan = plan.find((p) => p.sourceId === 'source-comprasgov');
  const manualPlans = plan.filter((p) => p.mode === 'on_demand_only');

  assert.equal(pncpPlan.due, false); // rodou há 30 min (< 300 min)
  assert.equal(cgovPlan.due, true); // sem run recente -> pronto para rodar
  assert.equal(manualPlans.length, 29); // nenhuma fonte manual ou a_validar é agendada automaticamente

  const mockClient = {
    config: { url: 'https://mock-supabase.local' },
    isConfigured: () => true,
    getHeaders: () => ({ apikey: 'k' })
  };
  const notMigrated = await loadSourceCursor('source-pncp', 'default', {
    client: mockClient,
    fetchImpl: async () => createMockResponse({ status: 404, jsonBody: null })
  });
  assert.equal(notMigrated.found, false);
  assert.equal(notMigrated.reason, 'table_not_migrated');

  const loaded = await loadSourceCursor('source-pncp', 'default', {
    client: mockClient,
    fetchImpl: async () =>
      createMockResponse({
        status: 200,
        jsonBody: [{ cursor_value: '{"pagina":4}', cursor_state: { pagina: 4 }, last_status: 'success' }]
      })
  });
  assert.equal(loaded.found, true);
  assert.equal(loaded.cursorValue, '{"pagina":4}');
});

test('Dados Abertos PB (CODATA): contrato V2, Swagger 2.0, dedup 1:1 via urlPncp, itens fora do PNCP, 404 JSON vazio vs HTML erro e sanitização de URLs', async () => {
  const parsedPncp = parsePncpEditaisUrl('https://pncp.gov.br/app/editais/09186982000122/2026/17');
  assert.equal(parsedPncp.idPncp, '09186982000122-1-000017/2026');
  assert.equal(parsePncpEditaisUrl('javascript:alert(1)'), null);
  assert.equal(parsePncpEditaisUrl(''), null);

  const requestedUrls = [];
  const fetchImpl = async (url) => {
    requestedUrls.push(url);
    if (url.includes('/swagger.json')) {
      return createMockResponse({
        status: 200,
        jsonBody: { swagger: '2.0', info: { title: 'Portal de Dados Abertos API', version: '2.0.0' } },
        headers: { 'content-type': 'application/json' }
      });
    }
    if (url.includes('objeto=inexistente')) {
      return createMockResponse({
        status: 404,
        jsonBody: { message: 'Nenhum registro encontrado.' },
        headers: { 'content-type': 'application/json' }
      });
    }
    if (url.includes('objeto=quebrado')) {
      return createMockResponse({
        status: 404,
        jsonBody: null,
        headers: { 'content-type': 'text/html' }
      });
    }
    if (url.includes('cadastroCge=26-00136-9')) {
      return createMockResponse({
        status: 200,
        headers: { 'content-type': 'application/json' },
        jsonBody: {
          paginacao: { total: 1, pagina: 1, itens_por_pagina: 1, total_paginas: 1 },
          dados: [
            {
              cadastroCge: '26-00136-9',
              numeroProcesso: '25.510.000030.2026',
              numeroLicitacao: '030/2026',
              nomeOrgao: 'SES/PB SAUDE',
              objeto: 'OPERAÇÃO E MANUTENÇÃO DE ETE HOSPITALAR',
              modalidade: 'SELEÇÃO DE FORNECEDORES',
              situacao: 'EM ANDAMENTO',
              dataCriacao: '2026-01-21',
              dataAbertura: '2026-12-20',
              valorEstimado: 389721.12,
              urlPncp: '',
              urlContratacao: 'https://centraldecompras.pb.gov.br/edital/30',
              documentos: JSON.stringify([
                { documento: 'EDITAL', url: 'https://centraldecompras.pb.gov.br/edital.pdf', situacao: 'Ativo' },
                { documento: 'MALICIOSO', url: 'javascript:alert(1)', situacao: 'Ativo' }
              ])
            }
          ]
        }
      });
    }
    return createMockResponse({
      status: 200,
      headers: { 'content-type': 'application/json' },
      jsonBody: {
        paginacao: { total: 2, pagina: 1, itens_por_pagina: 50, total_paginas: 1 },
        dados: [
          {
            cadastroCge: '26-01823-5',
            numeroProcesso: '27.201.000442.2026',
            numeroLicitacao: '145/2026',
            nomeOrgao: 'SEIRHMA PB',
            objeto: 'MONITORAMENTO DE QUALIDADE DO AR E RUÍDO AMBIENTAL',
            modalidade: 'PREGÃO ELETRÔNICO',
            situacao: 'EM ANDAMENTO',
            dataCriacao: '2026-11-20',
            dataAbertura: '2026-12-18',
            valorEstimado: 2782878,
            registroPreco: 'S',
            urlPncp: 'https://pncp.gov.br/app/editais/09186982000122/2026/17',
            urlContratacao: 'https://centraldecompras.pb.gov.br/edital/145',
            documentos: '[]'
          },
          {
            cadastroCge: '26-02282-6',
            numeroProcesso: '31.203.000075.2026',
            numeroLicitacao: '008/2026',
            nomeOrgao: 'SEIE/COMPANHIA DOCAS DA PARAÍBA',
            objeto: 'DISPENSA PARA ANÁLISE DE EFLUENTES NO PORTO DE CABEDELO',
            modalidade: 'DISPENSA DE LICITAÇÃO',
            situacao: 'EM ANDAMENTO',
            dataCriacao: '2026-11-12',
            dataAbertura: '2026-12-11',
            valorEstimado: 0,
            registroPreco: 'N',
            amparoLegal: 'Lei 13.303/2016, Art. 28',
            urlPncp: '',
            urlContratacao: 'https://centraldecompras.pb.gov.br/edital/008',
            documentos: JSON.stringify([
              { documento: 'EDITAL', url: 'http://centraldecompras.pb.gov.br/edital.pdf', situacao: 'Ativo' },
              { documento: 'XSS', url: 'data:text/html,boom', situacao: 'Ativo' }
            ])
          }
        ]
      }
    });
  };

  const adapter = createDadosPbOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.version, '2.0.0');

  const res = await adapter.discover(null, { ano: 2026, perPage: 50 });
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].canonicalKey, 'pncp:09186982000122-1-000017/2026');
  assert.equal(res.items[0].clientCnpj, '09186982000122');
  assert.equal(res.items[0].hasPncpLink, true);
  assert.equal(res.items[0].srp, true);
  assert.equal(res.items[0].valueStatus, VALUE_STATUS.ESTIMADO);

  assert.equal(res.items[1].hasPncpLink, false);
  assert.equal(res.items[1].idPncp, null);
  assert.equal(res.items[1].kind, 'DISPENSA');
  assert.equal(res.items[1].valueStatus, VALUE_STATUS.NAO_INFORMADO);
  assert.equal(res.items[1].attachments.length, 1); // bloqueou data:text/html
  assert.ok(res.items[1].canonicalKey.startsWith('org:'));

  // HTTP 404 JSON documentado -> lista vazia (sem erro)
  const emptyRes = await adapter.discover(null, { ano: 2026, objeto: 'inexistente' });
  assert.equal(emptyRes.items.length, 0);
  assert.equal(emptyRes.meta.httpStatus, 404);

  // HTTP 404 HTML -> rota quebrada (deve lançar erro)
  await assert.rejects(() => adapter.discover(null, { ano: 2026, objeto: 'quebrado' }), /HTTP 404/);

  // fetchDetails sanitiza javascript: em documentos
  const detail = await adapter.fetchDetails('26-00136-9', { ano: 2026 });
  assert.equal(detail.id, 'PB-26-00136-9');
  assert.equal(detail.attachments.length, 1);

  // Filtro comercial reconhece rótulos PB
  assert.equal(matchesSourceFilter('Compras PB', 'source-portal-estadual-pb'), true);
  assert.equal(matchesSourceFilter('API Oficial Dados Abertos PB (CODATA)', 'source-portal-estadual-pb'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-portal-estadual-pb'), false);
});

test('TCE-PE (RemessaTCEPE): contrato V2, decodificação ISO-8859-1, COMPESA/SUAPE Lei 13.303, orçamento sigiloso e sanitização de documentos', async () => {
  assert.ok(TCE_PE_STRATEGIC_UNITS.some((u) => u.ujId === '802' && u.cnpj === '09769035000164'));
  assert.ok(TCE_PE_STRATEGIC_UNITS.some((u) => u.ujId === '1041' && u.cnpj === '11448933000162'));

  // Simula resposta binária ISO-8859-1 real do Tomcat do TCE-PE (bytes Latin-1 com Ç, Ã, Ó, º)
  const latin1Buffer = (str) => Uint8Array.from([...str].map((ch) => ch.charCodeAt(0) & 0xff)).buffer;
  const mockLatin1Res = (obj, status = 200) => {
    const raw = JSON.stringify(obj);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json;charset=ISO-8859-1' : null) },
      async arrayBuffer() {
        return latin1Buffer(raw);
      },
      async text() {
        return raw;
      }
    };
  };

  const decoded = await decodeTcePeResponseText(
    mockLatin1Res({ msg: 'ESTAÇÃO DE TRATAMENTO DE ESGOTO - Lei nº 13.303' })
  );
  assert.ok(decoded.includes('ESTAÇÃO DE TRATAMENTO DE ESGOTO - Lei nº 13.303'));

  const fetchImpl = async (url) => {
    if (url.includes('SituacaoLicitacao!json')) {
      return mockLatin1Res({ resposta: { status: 'OK', conteudo: [{ Codigo: '1', Nome: 'Ativa' }] } });
    }
    if (url.includes('Remessa_ProcessoContratacaoDocumento!json')) {
      return mockLatin1Res({
        resposta: {
          status: 'OK',
          conteudo: [
            {
              documentoContratacaoId: '60388601',
              tipoDocumentoNome: 'Edital',
              nomeArquivo: 'EDITAL_ETE.pdf',
              documentoSigiloso: '0',
              LinkDownload: 'http://sistemas.tce.pe.gov.br/audinArquivos/licon/remessaTCEPE/edital.pdf'
            },
            {
              documentoContratacaoId: '999',
              tipoDocumentoNome: 'XSS',
              nomeArquivo: 'evil.html',
              LinkDownload: 'javascript:alert(1)'
            }
          ]
        }
      });
    }
    if (url.includes('processoContratacaoId=60119694')) {
      return mockLatin1Res({
        resposta: {
          status: 'OK',
          conteudo: [
            {
              processoContratacaoId: '60119694',
              unidadeJurisdicionadaId: '1041',
              unidadeJurisdicionadaNome: 'Suape - Complexo Industrial Portuário',
              numeroContratacao: '025',
              anoContratacao: '2026',
              numeroModalidade: '012',
              anoModalidade: '2026',
              modalidadeNome: 'Procedimento de Licitação Próprio - Eletrônico',
              regramentoNome: 'Lei Federal nº 13.303/2016 (Estatais)',
              estagioId: '2',
              estagioNome: 'Em andamento',
              objeto: 'OPERAÇÃO E MANUTENÇÃO DA ESTAÇÃO DE TRATAMENTO DE ESGOTO (ETE) DE SUAPE',
              dataPublicacao: '2026-12-03',
              dataSessaoAbertura: '2026-12-22',
              orcamentoSigiloso: '1',
              valorGlobal: null
            }
          ]
        }
      });
    }
    return mockLatin1Res({
      resposta: {
        status: 'OK',
        tamanhoResultado: '2',
        conteudo: [
          {
            processoContratacaoId: '60114263',
            unidadeJurisdicionadaId: '802',
            unidadeJurisdicionadaNome: 'Companhia Pernambucana de Saneamento',
            numeroContratacao: '4025',
            anoContratacao: '2026',
            numeroModalidade: '036',
            anoModalidade: '2026',
            modalidadeNome: 'Procedimento de Licitação Próprio - Eletrônico',
            regramentoNome: 'Lei Federal nº 13.303/2016 (Estatais)',
            estagioId: '2',
            estagioNome: 'Em andamento',
            objeto: 'ADEQUAÇÕES CIVIS E MONITORAMENTO DE EFLUENTES EM ESTAÇÃO DE TRATAMENTO',
            dataPublicacao: '2026-12-04',
            dataSessaoAbertura: '2026-12-20',
            orcamentoSigiloso: '0',
            valorGlobal: '1611625.1700'
          },
          {
            processoContratacaoId: '60119694',
            unidadeJurisdicionadaId: '1041',
            unidadeJurisdicionadaNome: 'Suape - Complexo Industrial Portuário',
            numeroContratacao: '025',
            anoContratacao: '2026',
            numeroModalidade: '012',
            anoModalidade: '2026',
            modalidadeNome: 'Dispensa de Licitação - Eletrônica',
            regramentoNome: 'Lei Federal nº 13.303/2016 (Estatais)',
            estagioId: '2',
            estagioNome: 'Em andamento',
            objeto: 'MONITORAMENTO DE RUÍDO AMBIENTAL E QUALIDADE DO AR EM SUAPE',
            dataPublicacao: '2026-12-03',
            dataSessaoAbertura: '2026-12-22',
            orcamentoSigiloso: '1',
            valorGlobal: null
          }
        ]
      }
    });
  };

  const adapter = createTcePeOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);

  const res = await adapter.discover(null, { anoContratacao: 2026, unidadeJurisdicionadaId: '802', estagioId: 2 });
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].sourceId, 'source-tce-pe');
  assert.equal(res.items[0].clientCnpj, '09769035000164');
  assert.equal(res.items[0].isEstatal13303, true);
  assert.equal(res.items[0].valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(res.items[0].estimatedValueNumber, 1611625.17);
  assert.ok(res.items[0].object.includes('ESTAÇÃO DE TRATAMENTO'));
  assert.ok(res.items[0].canonicalKey.startsWith('cnpj:09769035000164:2026:'));

  assert.equal(res.items[1].kind, 'DISPENSA');
  assert.equal(res.items[1].valueStatus, VALUE_STATUS.SIGILOSO);
  assert.equal(res.items[1].estimatedValue, 'Orçamento Sigiloso');
  assert.equal(res.items[1].city, 'Ipojuca');

  const detail = await adapter.fetchDetails('60119694');
  assert.equal(detail.attachments.length, 1); // bloqueou javascript:alert(1)
  assert.ok(detail.editalUrl.includes('edital.pdf'));

  assert.equal(matchesSourceFilter('TCE-PE', 'source-tce-pe'), true);
  assert.equal(matchesSourceFilter('API Oficial TCE-PE Dados Abertos (RemessaTCEPE)', 'source-tce-pe'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-tce-pe'), false);
});

test('TCE-PI (MURALIC v3.0): contrato V2, HTTPS estrito, paginação offset/limit, filtro de status aberto, fetchDetails com anexos e higiene LGPD', async () => {
  // 1. Validação de helpers HTTPS (bloqueia domínios externos/javascript: e promove http:// TCE-PI -> https://)
  assert.equal(
    normalizeTcePiHttpsUrl('http://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104'),
    'https://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104'
  );
  assert.equal(normalizeTcePiHttpsUrl('https://evil.example.com/phish'), null);
  assert.equal(normalizeTcePiHttpsUrl('javascript:alert(1)'), null);

  // 2. Validação de status aberto vs encerrado/suspenso
  assert.equal(isOpenTcePiStatus('Divulgada'), true);
  assert.equal(isOpenTcePiStatus('Aberta'), true);
  assert.equal(isOpenTcePiStatus('Finalizada'), false);
  assert.equal(isOpenTcePiStatus('Suspensa'), false);
  assert.equal(isOpenTcePiStatus('Cancelada'), false);

  // 3. Higiene LGPD stripTcePiPii
  const sanitized = stripTcePiPii({
    orgao: 'AGESPISA',
    cpfResponsavelProcesso: '12345678901',
    cpfResponsavelInformacao: '98765432100',
    emailResponsavelProcesso: 'pregoeiro@pi.gov.br',
    telefone: '(86) 99999-0000',
    responsaveis: [{ cpf: '12345678901' }]
  });
  assert.equal(sanitized.orgao, 'AGESPISA');
  assert.equal(sanitized.cpfResponsavelProcesso, undefined);
  assert.equal(sanitized.cpfResponsavelInformacao, undefined);
  assert.equal(sanitized.emailResponsavelProcesso, undefined);
  assert.equal(sanitized.telefone, undefined);
  assert.equal(sanitized.responsaveis, undefined);

  let lastUrl = '';
  const fetchImpl = async (url) => {
    lastUrl = url;
    if (url.includes('/swagger.json')) {
      return createMockResponse({
        status: 200,
        jsonBody: {
          swagger: '2.0',
          info: { version: '3.0.0', title: 'MURALIC API' },
          paths: { '/licitacoes': { get: {} } }
        }
      });
    }
    if (url.endsWith('/licitacoes/511104')) {
      return createMockResponse({
        status: 200,
        jsonBody: {
          href: 'http://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104',
          orgao: 'PREFEITURA MUNICIPAL DE TERESINA - SEMAM',
          municipio: 'Teresina',
          esfera: 'Municipal',
          modalidade: 'Pregão Eletrônico',
          numProcedimento: '045/2026',
          numProcessoTce: '012345/2026',
          descricaoObjeto: 'CONTRATAÇÃO DE SERVIÇOS DE MONITORAMENTO DE EFLUENTES E ESTAÇÃO DE TRATAMENTO DE ESGOTO (ETE)',
          valorTotalPrevisto: 845200.5,
          status: 'Divulgada',
          dataCriacao: '2026-12-05T10:00:00Z',
          dataHoraAbertura: '2026-12-22T09:00:00Z',
          cpfResponsavelProcesso: '11122233344',
          emailResponsavelProcesso: 'servidor@teresina.pi.gov.br',
          telefone: '8632150000',
          arquivos: [
            {
              id: 901,
              nome: 'Edital_045_2026_ETE.pdf',
              tipo: 'Edital',
              href: 'http://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104/arquivos/901'
            },
            {
              id: 902,
              nome: 'Invasor.html',
              tipo: 'Outro',
              href: 'https://malicioso.invalid/x.html'
            }
          ],
          itens: [{ item: 1, descricao: 'Análise físico-química de efluentes' }]
        }
      });
    }
    return createMockResponse({
      status: 200,
      jsonBody: {
        size: 125,
        next: 'http://sistemas.tce.pi.gov.br/muralic/api/licitacoes?offset=2&limit=2',
        items: [
          {
            href: 'http://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104',
            orgao: 'AGESPISA - ÁGUAS E ESGOTOS DO PIAUÍ',
            municipio: 'Teresina',
            esfera: 'Estadual',
            modalidade: 'Pregão Eletrônico',
            numProcedimento: '045/2026',
            numProcessoTce: '012345/2026',
            descricaoObjeto: 'OPERAÇÃO E MONITORAMENTO DE ESTAÇÃO DE TRATAMENTO DE ESGOTO (ETE)',
            valorTotalPrevisto: 845200.5,
            registroPreco: true,
            status: 'Divulgada',
            dataCriacao: '2026-12-05T10:00:00Z',
            dataHoraAbertura: '2026-12-22T09:00:00Z',
            cpfResponsavelProcesso: '11122233344'
          },
          {
            href: 'http://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511105',
            orgao: 'PREFEITURA MUNICIPAL DE PARNAÍBA',
            municipio: 'Parnaíba',
            esfera: 'Municipal',
            modalidade: 'Dispensa de Licitação',
            numProcedimento: '019/2026',
            descricaoObjeto: 'DISPENSA PARA COLETA E TRANSPORTE DE RESÍDUOS SÓLIDOS',
            valorTotalPrevisto: 0,
            status: 'Suspensa',
            dataCriacao: '2026-12-04T08:00:00Z',
            dataHoraAbertura: '2026-12-20T09:00:00Z'
          }
        ]
      }
    });
  };

  const adapter = createTcePiOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.version, '3.0.0');

  const now = new Date('2026-12-08T12:00:00Z');
  const res = await adapter.discover(null, { now, lookbackDays: 7, limit: 2 });
  assert.ok(lastUrl.includes('expand=true'));
  assert.ok(lastUrl.includes('status=divulgadas'));
  assert.ok(lastUrl.includes('dtAlteracao=2026-12-01'));
  assert.equal(res.items.length, 2);

  const first = res.items[0];
  assert.equal(first.id, 'TCEPI-511104');
  assert.equal(first.sourceId, 'source-tce-pi');
  assert.equal(first.state, 'PI');
  assert.equal(first.esfera, 'E');
  assert.equal(first.kind, 'EDITAL');
  assert.equal(first.isOpenStage, true);
  assert.equal(first.srp, true);
  assert.equal(first.valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(first.estimatedValueNumber, 845200.5);
  assert.equal(first.url, 'https://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104');
  assert.equal(first.rawPayload.cpfResponsavelProcesso, undefined);

  const second = res.items[1];
  assert.equal(second.kind, 'DISPENSA');
  assert.equal(second.isOpenStage, false); // Suspensa
  assert.equal(second.valueStatus, VALUE_STATUS.NAO_INFORMADO);

  const nextCursor = JSON.parse(res.nextCursor);
  assert.equal(nextCursor.hasMore, true);
  assert.equal(nextCursor.offset, 2);

  // fetchDetails: normaliza anexos para https://, bloqueia domínio externo e remove PII
  const detail = await adapter.fetchDetails('511104');
  assert.equal(detail.id, 'TCEPI-511104');
  assert.equal(detail.rawPayload.cpfResponsavelProcesso, undefined);
  assert.equal(detail.rawPayload.emailResponsavelProcesso, undefined);
  assert.equal(detail.rawPayload.telefone, undefined);
  assert.equal(detail.attachments.length, 2);
  assert.equal(
    detail.editalUrl,
    'https://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104/arquivos/901'
  );
  // Anexo com domínio malicioso faz fallback seguro para endpoint oficial /arquivos/902
  assert.equal(
    detail.attachments[1].url,
    'https://sistemas.tce.pi.gov.br/muralic/api/licitacoes/511104/arquivos/902'
  );
  assert.equal(detail.items.length, 1);

  assert.equal(matchesSourceFilter('TCE-PI (MURALIC)', 'source-tce-pi'), true);
  assert.equal(matchesSourceFilter('API Oficial TCE-PI (MURALIC v3.0)', 'source-tce-pi'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-tce-pi'), false);
});

test('TCM-BA (Portal TCM OpenAPI 3.1): contrato V2, limpeza HTML/CSS em dsObjeto, orçamento sigiloso, higiene nmUsuarioSGBD e validação de entidade única', async () => {
  // 1. Limpeza de artefatos HTML/CSS e entidades
  const cleaned = cleanTcmBaObjectText(
    'H1 SPAN STYLEFONTSIZE: 12PXAQUISICAO DE ENERGIA ELETRICA DA AUTARQUIASPANH1'
  );
  assert.ok(cleaned.startsWith('AQUISICAO') && cleaned.endsWith('AUTARQUIA'));
  assert.equal(cleanTcmBaObjectText('INEXIGIBILIDADE &#8211; SERVIÇO'), 'INEXIGIBILIDADE – SERVIÇO');

  // 2. Higiene de campos internos/PII
  const stripped = stripTcmBaInternalFields({ nmUsuarioSGBD: 'login_carga', dsObjeto: 'Coleta de resíduos' });
  assert.equal('nmUsuarioSGBD' in stripped, false);
  assert.equal(stripped.dsObjeto, 'Coleta de resíduos');

  // 3. Unidades estratégicas incluem Salvador (334)
  assert.ok(TCM_BA_STRATEGIC_UNITS.some((u) => u.id === '334'));

  let lastUrl = '';
  const fetchImpl = async (url) => {
    lastUrl = url;
    if (url.includes('/api/licitacao/modalidades')) {
      return createMockResponse({
        status: 200,
        jsonBody: [
          { cd_Modalidade: 33, de_Modalidade: '(Lei 14133/21) Pregão Eletrônico' },
          { cd_Modalidade: 31, de_Modalidade: '(Lei 14133/21) Inexigibilidade' }
        ]
      });
    }
    return createMockResponse({
      status: 200,
      jsonBody: [
        {
          idEdital: 291272,
          cdUnidade: 334,
          nuEdital: 'PE-088/2026',
          nuProcessoAdministrativo: '256184/2026',
          dtPublicacaoEdital: '2026-12-02T00:00:00.000-03:00',
          dtAberturaProposta: '2026-12-23T00:00:00.000-03:00',
          dtHorarioAbertura: '1970-01-01T09:00:00.000-03:00',
          dtAnoMes: 202612,
          dsObjeto: 'Contratação de empresa especializada para coleta, transporte e tratamento de resíduos sólidos',
          vlEstimadoLicitacao: 1694770,
          stEditalSigiloso: 0,
          de_Modalidade: '(Lei 14133/21) Pregão Eletrônico',
          nmUsuarioSGBD: 'login_carga'
        },
        {
          idEdital: 291273,
          cdUnidade: 334,
          nuEdital: 'PE-089/2026',
          dtPublicacaoEdital: '2026-12-03T00:00:00.000-03:00',
          dtAberturaProposta: '2026-12-20T00:00:00.000-03:00',
          dtAnoMes: 202612,
          dsObjeto: 'Operação e monitoramento de estação de tratamento de efluentes',
          vlEstimadoLicitacao: 950000,
          stEditalSigiloso: 1,
          de_Modalidade: '(Lei 14133/21) Pregão Eletrônico',
          nmUsuarioSGBD: 'TCM\\user_Agent'
        },
        {
          idEdital: 290100,
          cdUnidade: 334,
          nuEdital: 'INEX-010/2026',
          dtPublicacaoEdital: '2026-10-20T00:00:00.000-03:00',
          dtAberturaProposta: '2026-11-01T00:00:00.000-03:00',
          dtAnoMes: 202611,
          dsObjeto: 'Consultoria ambiental especializada encerrada',
          vlEstimadoLicitacao: 0,
          stEditalSigiloso: 0,
          de_Modalidade: '(Lei 14133/21) Inexigibilidade'
        }
      ]
    });
  };

  const adapter = createTcmBaOfficialAdapter({ fetchImpl });
  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const hc = await adapter.healthCheck();
  assert.equal(hc.ok, true);

  const now = new Date('2026-12-08T12:00:00Z');
  const res = await adapter.discover(null, { entidadeId: '334', ano: 2026, mes: 12, now });
  assert.ok(lastUrl.includes('entidades=334&ano=2026&mes=12'));
  assert.equal(res.items.length, 3);

  const item0 = res.items[0];
  assert.equal(item0.id, 'TCMBA-291272');
  assert.equal(item0.state, 'BA');
  assert.equal(item0.city, 'Salvador');
  assert.equal(item0.sourceId, 'source-tcm-ba');
  assert.equal(item0.valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(item0.estimatedValueNumber, 1694770);
  assert.equal(item0.isOpenStage, true);
  assert.ok(String(item0.deadlineAt).startsWith('2026-12-23'));
  assert.equal(item0.rawPayload.nmUsuarioSGBD, undefined);

  const item1 = res.items[1];
  assert.equal(item1.valueStatus, VALUE_STATUS.SIGILOSO);
  assert.equal(item1.estimatedValue, 'Orçamento Sigiloso');
  assert.equal(item1.estimatedValueNumber, null);

  const item2 = res.items[2];
  assert.equal(item2.kind, 'DISPENSA');
  assert.equal(item2.isOpenStage, false);

  await assert.rejects(() => adapter.discover(null, { entidadeId: '334,69' }));

  assert.equal(matchesSourceFilter('TCM-BA', 'source-tcm-ba'), true);
  assert.equal(matchesSourceFilter('API Oficial TCM-BA (Portal TCM OpenAPI 3.1)', 'source-tcm-ba'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-tcm-ba'), false);
});

test('Querido Diário (OpenAPI 3.1): contrato V2, filtro de aviso de licitação NE, rejeição de portaria/fora NE, higiene LGPD e valor explícito vs não informado', async () => {
  const {
    createQueridoDiarioOfficialAdapter,
    sanitizeQueridoDiarioExcerpt
  } = await import('../src/services/v2/adapters/queridoDiarioOfficialAdapter.js');

  assert.equal(
    sanitizeQueridoDiarioExcerpt('<b>Pregão</b> CPF 123.456.789-00 contato@pref.gov.br'),
    'Pregão CPF [CPF OMITIDO] [EMAIL OMITIDO]'
  );

  const mockFetch = async (url) => {
    if (String(url).includes('/openapi.json')) {
      return { ok: true, status: 200, headers: new Headers(), json: async () => ({ openapi: '3.1.0', paths: { '/gazettes': {} } }) };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers(),
      json: async () => ({
        total_gazettes: 3,
        gazettes: [
          {
            territory_id: '2704302',
            territory_name: 'Maceió',
            state_code: 'AL',
            date: '2026-12-08',
            edition: '7012',
            url: 'https://data.queridodiario.ok.org.br/2704302/2026-12-08/abc123.pdf',
            excerpts: [
              '<b>AVISO DE LICITAÇÃO</b> Pregão Eletrônico nº 45/2026 — Contratação de operação de estação de tratamento de esgoto e resíduos sólidos. Valor estimado R$ 480.000,00. Pregoeiro CPF 111.222.333-44.'
            ]
          },
          {
            territory_id: '2111300',
            territory_name: 'São Luís',
            state_code: 'MA',
            date: '2026-12-08',
            edition: '551',
            url: 'https://data.queridodiario.ok.org.br/2111300/2026-12-08/def456.pdf',
            excerpts: [
              'DECRETO MUNICIPAL nº 10/2026 — Nomeia comissão interna de avaliação ambiental sem processo licitatório.'
            ]
          },
          {
            territory_id: '3550308',
            territory_name: 'São Paulo',
            state_code: 'SP',
            date: '2026-12-08',
            edition: '99',
            url: 'https://data.queridodiario.ok.org.br/3550308/2026-12-08/sp999.pdf',
            excerpts: [
              'AVISO DE LICITAÇÃO Pregão Eletrônico nº 12/2026 — Serviços de saneamento básico.'
            ]
          }
        ]
      })
    };
  };

  const adapter = createQueridoDiarioOfficialAdapter({ fetchImpl: mockFetch });
  const contract = validateAdapterContract(adapter);
  assert.equal(contract.valid, true, `Contrato V2 Querido Diário inválido: ${contract.errors?.join('; ')}`);

  const hc = await adapter.healthCheck();
  assert.equal(hc.ok, true);

  const res = await adapter.discover(null, { now: new Date('2026-12-09T12:00:00Z') });
  assert.equal(res.items.length, 1, 'Deve aceitar apenas aviso de licitação em estado NE (AL), descartando decreto (MA) e fora NE (SP)');
  assert.equal(res.stats.rejectedCount, 2);

  const item = res.items[0];
  assert.equal(item.sourceId, 'source-querido-diario');
  assert.equal(item.state, 'AL');
  assert.equal(item.city, 'Maceió');
  assert.equal(item.number, '45/2026');
  assert.equal(item.valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(item.estimatedValueNumeric, 480000);
  assert.equal(item.isSaneamento, true);
  assert.equal(item.object.includes('111.222.333-44'), false, 'CPF deve ser omitido por LGPD');
  assert.ok(item.url.startsWith('https://data.queridodiario.ok.org.br/'));

  assert.equal(matchesSourceFilter('Querido Diário', 'source-querido-diario'), true);
  assert.equal(matchesSourceFilter('API Oficial Querido Diário (Diários Oficiais Municipais NE)', 'source-querido-diario'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-querido-diario'), false);
});
