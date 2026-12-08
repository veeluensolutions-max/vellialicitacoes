/**
 * VELLIA LICITAÇÕES V2 — SUÍTE DE TESTES AUTOMATIZADOS DA FASE 4 (RADAR FUTURO)
 * Cobre: separação PCA/Contrato/Ata, sanitização de datas corrompidas ("7203-07-27"),
 * cenários sem valor e sem previsão, exclusão de valores desconhecidos da soma conhecida,
 * aditivos contratuais com recálculo de vigência, alertas configuráveis deduplicados
 * e vínculo revisável com edital aberto.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FUTURE_ENTITY_TYPE,
  FUTURE_LIFECYCLE,
  sanitizeValidIsoDate,
  applyContractAmendment,
  createPncpContractsAdapter,
  createPncpAtasAdapter,
  createComprasGovArpAdapter,
  createComprasGovContractsAdapter,
  createComprasGovPgcAdapter,
  COMPRASGOV_STRATEGIC_CONTRACT_ORGS,
  COMPRASGOV_PCA_ENVIRONMENTAL_CATSER_GROUPS,
  DADOS_PB_STRATEGIC_CONTRACT_ORGS,
  createDadosPbContractsAdapter,
  createDadosPbAtasAdapter,
  createDadosPbPcaAdapter,
  createTcePeInstrumentsAdapter,
  createTceCeContractsAdapter,
  TCE_CE_STRATEGIC_MUNICIPALITIES,
  createTcePiContractsAdapter,
  createPncpPcaAdapter
} from '../src/services/v2/adapters/futureRadarAdapters.js';
import { validateAdapterContract } from '../src/services/v2/ingestionRunnerContract.js';
import { matchesSourceFilter } from '../src/services/v2/commercialPipelineService.js';
import {
  createComprasGovOfficialAdapter,
  COMPRASGOV_SIASG_MODALIDADES,
  COMPRASGOV_DEFAULT_ACTIVE_MODALIDADES
} from '../src/services/v2/adapters/comprasGovOfficialAdapter.js';

import {
  FutureRadarService,
  enrichFutureRecordWithTaxonomy,
  generateFutureAlertSignals,
  suggestOpportunityLinks,
  computeFutureRadarMetrics
} from '../src/services/v2/futureRadarService.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'phase4_future_radar_fixtures.json'), 'utf8')
);

function mockResp(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: () => null },
    async json() {
      return body;
    }
  };
}

test('Sanitização de datas: rejeita data corrompida "7203-07-27" e aceita datas válidas ISO/BR', () => {
  const bad = sanitizeValidIsoDate('7203-07-27');
  assert.equal(bad.isoDate, null);
  assert.ok(bad.warning);

  assert.equal(sanitizeValidIsoDate('2027-03-15').isoDate, '2027-03-15');
  assert.equal(sanitizeValidIsoDate('15/03/2027').isoDate, '2027-03-15');
  assert.equal(sanitizeValidIsoDate(null).isoDate, null);
});

test('Adaptadores Fase 4: separam rigorosamente PCA, Contratos e Atas, e tratam sem valor / sem previsão / data suja', async () => {
  const contractsAdp = createPncpContractsAdapter({
    fetchImpl: async () => mockResp(200, fixtures.pncpContractsSample)
  });
  const atasAdp = createPncpAtasAdapter({
    fetchImpl: async () => mockResp(200, fixtures.pncpAtasSample)
  });
  const cgovArpAdp = createComprasGovArpAdapter({
    fetchImpl: async () => mockResp(200, fixtures.comprasGovArpSample)
  });
  const pcaAdp = createPncpPcaAdapter({
    fetchImpl: async () => mockResp(200, fixtures.pcaSample)
  });

  const [contractsRes, atasRes, cgovArpRes, pcaRes] = await Promise.all([
    contractsAdp.discover(null, { tamanhoPagina: 10 }),
    atasAdp.discover(null, { tamanhoPagina: 10 }),
    cgovArpAdp.discover(null, { tamanhoPagina: 10 }),
    pcaAdp.discover(null, { tamanhoPagina: 10 })
  ]);

  // Contratos
  assert.equal(contractsRes.items.length, 2);
  assert.equal(contractsRes.items[0].entityType, FUTURE_ENTITY_TYPE.CONTRATO);
  assert.equal(contractsRes.items[0].currentValue, 185000);
  // 2º contrato: sem valor e sem vigência (null -> não inventa!)
  assert.equal(contractsRes.items[1].endDate, null);
  assert.equal(contractsRes.items[1].knownValue, null);
  assert.equal(contractsRes.items[1].valueStatus, 'nao_informado');

  // Atas PNCP (nunca confundida com Contrato!)
  assert.equal(atasRes.items.length, 2);
  assert.equal(atasRes.items[0].entityType, FUTURE_ENTITY_TYPE.ATA);
  assert.equal(atasRes.items[0].endDate, null); // "7203-07-27" sanitizada para null!
  assert.ok(atasRes.items[0].warnings.length > 0);
  assert.equal(atasRes.items[1].lifecycleStatus, FUTURE_LIFECYCLE.CANCELADO);

  // ARP Compras.gov.br (server-only)
  assert.equal(cgovArpAdp.executionMode, 'server_only');
  assert.equal(cgovArpRes.items[0].entityType, FUTURE_ENTITY_TYPE.ATA);
  assert.equal(cgovArpRes.items[0].totalValue, 94000);

  // PCA (separado de edital aberto; trata sem valor e sem data)
  assert.equal(pcaRes.items.length, 2);
  assert.equal(pcaRes.items[0].entityType, FUTURE_ENTITY_TYPE.PCA);
  assert.equal(pcaRes.items[1].plannedDate, null);
  assert.equal(pcaRes.items[1].knownValue, null);

  // Soma de valor conhecido EXCLUI itens sem valor!
  const all = [
    ...contractsRes.items,
    ...atasRes.items,
    ...cgovArpRes.items,
    ...pcaRes.items
  ].map(enrichFutureRecordWithTaxonomy);

  const metrics = computeFutureRadarMetrics(all, {
    now: new Date('2026-11-30T12:00:00Z'),
    alertWindowsDays: [180, 120, 90, 60, 30]
  });

  // 185.000 (contrato 1) + 94.000 (ARP cgov) + 780.000 (PCA 1) = 1.059.000
  assert.equal(metrics.knownValueTotal, 1059000);
  assert.equal(metrics.knownValueItemsCount, 3);
  assert.equal(metrics.unknownValueItemsCount, 4);
  assert.equal(metrics.plannedPcaCount, 2);
  assert.equal(metrics.withoutForecastDateCount, 3); // contrato 2, ata 1 (7203 sanitizada), pca 2
});

test('Aditivos contratuais: atualizam vigência/valor preservando originalEndDate e recalculando janela de alerta', () => {
  const baseContract = enrichFutureRecordWithTaxonomy({
    id: 'CTR-ADITIVO-1',
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    buyerName: 'COMPESA',
    uf: 'PE',
    object: 'Monitoramento de emissões atmosféricas em chaminés.',
    endDate: '2027-01-29', // 60 dias após 2026-11-30
    originalEndDate: '2027-01-29',
    initialValue: 185000,
    currentValue: 185000,
    knownValue: 185000,
    amendmentsCount: 0,
    amendmentsHistory: []
  });

  const beforeSignals = generateFutureAlertSignals([baseContract], {
    now: new Date('2026-11-30T12:00:00Z'),
    alertWindowsDays: [180, 120, 90, 60, 30]
  });
  assert.equal(beforeSignals.length, 1);
  assert.equal(beforeSignals[0].alertWindowDays, 60);

  // Aditivo prorroga por 1 ano (para 2028-01-29) e reajusta valor para R$ 210.000
  const amended = applyContractAmendment(baseContract, {
    number: '1º Termo Aditivo',
    newEndDate: '2028-01-29',
    newValue: 210000,
    notes: 'Prorrogação 12 meses'
  });

  assert.equal(amended.originalEndDate, '2027-01-29');
  assert.equal(amended.endDate, '2028-01-29');
  assert.equal(amended.currentValue, 210000);
  assert.equal(amended.amendmentsCount, 1);
  assert.equal(amended.amendmentsHistory.length, 1);

  // Após prorrogação para > 180 dias, sai da janela imediata de vencimento!
  const afterSignals = generateFutureAlertSignals([amended], {
    now: new Date('2026-11-30T12:00:00Z'),
    alertWindowsDays: [180, 120, 90, 60, 30]
  });
  assert.equal(afterSignals.length, 0);
});

test('Vínculo revisável com edital aberto e serviço inicia vazio (zero dados fictícios em produção)', () => {
  const svc = new FutureRadarService();
  assert.equal(svc.listItems().length, 0, 'Produção nunca deve iniciar com exemplos fictícios');

  const created = svc.createManualRecord({
    entityType: FUTURE_ENTITY_TYPE.PCA,
    buyerName: 'COMPESA',
    buyerCnpj: '10571982000125',
    uf: 'PE',
    object: 'Operação e manutenção de estação de tratamento de esgoto (ETE) Recife',
    targetDate: '2027-03-15',
    value: null
  });

  const openOpps = [
    {
      id: 'OPP-REAL-1',
      number: 'PE-050/2026',
      client: 'COMPESA',
      clientCnpj: '10571982000125',
      object: 'Operação e manutenção de estação de tratamento de esgoto (ETE) Recife Metropolitana'
    }
  ];

  const suggestions = suggestOpportunityLinks(created, openOpps);
  assert.equal(suggestions.length, 1);
  assert.equal(suggestions[0].opportunityId, 'OPP-REAL-1');

  const linked = svc.confirmOpportunityLink(created.id, 'OPP-REAL-1', 'San Nascimento');
  assert.equal(linked.linkStatus, 'confirmed');
  assert.equal(linked.lifecycleStatus, FUTURE_LIFECYCLE.VINCULADO);

  const unlinked = svc.rejectOpportunityLink(created.id, 'San Nascimento');
  assert.equal(unlinked.linkStatus, 'rejected');
  assert.equal(unlinked.linkedOpportunityId, null);
});

test('Compras.gov.br Contratos (1.2_consultarContratos_FimVigencia): normaliza payload real, detecta aditivo e descarta excluídos', async () => {
  const seenUrls = [];
  const adapter = createComprasGovContractsAdapter({
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      if (String(url).includes('codigoOrgao=44000')) {
        return mockResp(204, null);
      }
      return mockResp(200, {
        totalRegistros: 2,
        paginasRestantes: 1,
        resultado: [
          {
            codigoOrgao: '39252',
            nomeOrgao: 'DEPTO. NAC. DE INFRA-ESTRUTURA DE TRANSPORTES',
            codigoUnidadeGestora: '393003',
            nomeUnidadeGestora: 'DEPART.NAC.INFRA ESTRUTURA TRANSPORTES.',
            numeroContrato: '00726/2013',
            nomeModalidadeCompra: 'Pregão',
            nomeCategoria: 'Serviços de Engenharia',
            niFornecedor: '92930643000152',
            nomeRazaoSocialFornecedor: 'ECOPLAN ENGENHARIA LTDA',
            objeto: 'Monitoramento ambiental e gestão de efluentes na BR-101/PE.',
            dataVigenciaInicial: '2022-08-22T00:00:00',
            dataVigenciaFinal: '2027-04-27T00:00:00',
            valorGlobal: 500000,
            valorAcumulado: 950000.5,
            numeroControlePncpContrato: null,
            idCompra: '39300305001752013',
            contratoExcluido: false
          },
          {
            codigoOrgao: '39252',
            codigoUnidadeGestora: '393003',
            numeroContrato: '00999/2020',
            objeto: 'Contrato excluído deve ser ignorado',
            contratoExcluido: true
          }
        ]
      });
    }
  });

  assert.equal(adapter.executionMode, 'server_only');
  assert.ok(COMPRASGOV_STRATEGIC_CONTRACT_ORGS.length >= 10);
  await assert.rejects(() => adapter.discover(null, {}), /codigoOrgao obrigatório/i);

  const res = await adapter.discover(null, { codigoOrgao: '39252', horizonDays: 180, tamanhoPagina: 20 });
  assert.equal(res.items.length, 1);
  assert.equal(res.stats.rejectedCount, 1);
  assert.equal(res.items[0].entityType, FUTURE_ENTITY_TYPE.CONTRATO);
  assert.equal(res.items[0].sourceId, 'source-comprasgov');
  assert.equal(res.items[0].externalId, 'CGOV-393003-00726/2013');
  assert.equal(res.items[0].initialValue, 500000);
  assert.equal(res.items[0].currentValue, 950000.5);
  assert.equal(res.items[0].amendmentsCount, 1);
  assert.equal(res.items[0].endDate, '2027-04-27');
  assert.ok(seenUrls[0].includes('/modulo-contratos/1.2_consultarContratos_FimVigencia'));
  assert.ok(seenUrls[0].includes('codigoOrgao=39252'));

  const empty204 = await adapter.discover(null, { codigoOrgao: '44000' });
  assert.equal(empty204.items.length, 0);
});

test('Compras.gov.br PGC/PCA: suporta modo catalog (CATSER tipo=Servico) e modo org (CNPJ 14 dígitos)', async () => {
  const seenUrls = [];
  const adapter = createComprasGovPgcAdapter({
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      return mockResp(200, {
        totalRegistros: 1,
        paginasRestantes: 0,
        resultado: [
          {
            codigoUasg: '393003',
            nomeUasg: 'DEPARTAMENTO NACIONAL INFRAEST.DE TRANSPORTES',
            orgao: '04892707000100',
            numeroArtefato: 517,
            anoArtefato: 2026,
            ordemDfd: 7,
            numeroItemPncp: 821,
            tipoItem: 'S',
            codigoGrupoServico: 941,
            nomeGrupoServico: 'SERVIÇOS DE ESGOTO',
            descricaoObjetoDfd: 'Prestação de serviços de operação e automonitoramento de estação de tratamento de esgoto.',
            dataPrevistaFormalizacaoDemanda: '2026-12-31T00:00:00',
            valorTotalItem: 420000,
            anoPcaProjetoCompra: 2026
          }
        ]
      });
    }
  });

  assert.ok(COMPRASGOV_PCA_ENVIRONMENTAL_CATSER_GROUPS.some((g) => g.code === 941));

  const catRes = await adapter.discover(null, { mode: 'catalog', anoPcaProjetoCompra: 2026, tipo: 'Servico', codigo: 941 });
  assert.equal(catRes.items.length, 1);
  assert.equal(catRes.items[0].entityType, FUTURE_ENTITY_TYPE.PCA);
  assert.equal(catRes.items[0].externalId, 'CGOV-PCA-2026-04892707000100-393003-517-7-821');
  assert.equal(catRes.items[0].estimatedValue, 420000);
  assert.equal(catRes.items[0].plannedDate, '2026-12-31');
  assert.ok(seenUrls[0].includes('/modulo-pgc/2_consultarPgcDetalheCatalogo'));
  assert.ok(seenUrls[0].includes('tipo=Servico'));
  assert.ok(seenUrls[0].includes('codigo=941'));

  const orgRes = await adapter.discover(null, { mode: 'org', orgaoCnpj: '04.892.707/0001-00', anoPcaProjetoCompra: 2026 });
  assert.equal(orgRes.items.length, 1);
  assert.ok(seenUrls[1].includes('/modulo-pgc/1_consultarPgcDetalhe'));
  assert.ok(seenUrls[1].includes('orgao=04892707000100'));

  await assert.rejects(
    () => adapter.discover(null, { mode: 'org', orgaoCnpj: '39252', anoPcaProjetoCompra: 2026 }),
    /CNPJ de 14 dígitos/i
  );
});

test('Compras.gov.br SIASG modalidades: diferencia mod=5 (Pregão), mod=3 (Concorrência) e mod=6 (Dispensa) + filtros oficiais', async () => {
  assert.equal(COMPRASGOV_SIASG_MODALIDADES.CONCORRENCIA_ELETRONICA, 3);
  assert.equal(COMPRASGOV_SIASG_MODALIDADES.PREGAO_ELETRONICO, 5);
  assert.equal(COMPRASGOV_SIASG_MODALIDADES.DISPENSA, 6);
  assert.deepEqual([...COMPRASGOV_DEFAULT_ACTIVE_MODALIDADES], [5, 3, 6]);

  let capturedUrl = '';
  const adp = createComprasGovOfficialAdapter({
    fetchImpl: async (url) => {
      capturedUrl = String(url);
      return mockResp(200, {
        totalRegistros: 2,
        paginasRestantes: 0,
        resultado: [
          {
            idCompra: '111',
            numeroControlePNCP: '04892707000100-1-000001/2026',
            orgaoEntidadeCnpj: '04892707000100',
            orgaoEntidadeRazaoSocial: 'DNIT',
            codigoModalidade: 5,
            modalidadeNome: 'Pregão - Eletrônico',
            objetoCompra: 'Monitoramento de ruído ambiental e qualidade do ar.',
            dataPublicacaoPncp: '2026-12-05T10:00:00',
            contratacaoExcluida: false
          },
          {
            idCompra: '222',
            numeroControlePNCP: '04892707000100-1-000002/2026',
            orgaoEntidadeCnpj: '04892707000100',
            orgaoEntidadeRazaoSocial: 'DNIT',
            codigoModalidade: 6,
            modalidadeNome: '',
            objetoCompra: 'Análise de efluentes laboratoriais.',
            dataPublicacaoPncp: '2026-12-05T10:00:00',
            contratacaoExcluida: false
          }
        ]
      });
    }
  });

  const res = await adp.discover(null, {
    dataPublicacaoPncpInicial: '2026-12-01',
    dataPublicacaoPncpFinal: '2026-12-07',
    codigoModalidade: 5,
    codigoOrgao: '39252',
    objetoCompra: 'saneamento',
    contratacaoExcluida: false
  });
  assert.ok(capturedUrl.includes('codigoModalidade=5'));
  assert.ok(capturedUrl.includes('codigoOrgao=39252'));
  assert.ok(capturedUrl.includes('objetoCompra=saneamento'));
  assert.ok(capturedUrl.includes('contratacaoExcluida=false'));
  assert.equal(res.items[0].kind, 'EDITAL');
  assert.equal(res.items[1].kind, 'DISPENSA');
});

test('Dados Abertos PB Radar Futuro: Contratos (CAGEPA, higiene LGPD), ARPs e PCA (categoriaItem=SERVICO)', async () => {
  assert.ok(DADOS_PB_STRATEGIC_CONTRACT_ORGS.some((o) => o.query === 'AGUA' && o.priority === 'P1'));
  assert.ok(DADOS_PB_STRATEGIC_CONTRACT_ORGS.some((o) => o.query === 'DOCAS' && o.priority === 'P1'));

  const mockJson = (status, body) => ({
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
    json: async () => body
  });

  // 1) Contratos PB (combina objetoComplemento + objeto, omite cpfGestor/nomeGestor)
  const ctrAdapter = createDadosPbContractsAdapter({
    fetchImpl: async () =>
      mockJson(200, {
        paginacao: { total: 282, pagina: 1, itens_por_pagina: 50, total_paginas: 6 },
        dados: [
          {
            anoInicioVigencia: 2026,
            registroCge: '26-01966-3',
            numeroContrato: '0340/2026',
            nomeOrgao: 'COMPANHIA DE ÁGUA E ESGOTOS DO ESTADO DA PARAÍBA',
            codigoOrgao: '310601',
            municipio: 'JOÃO PESSOA',
            objeto: 'SERVIÇOS DE ENGENHARIA',
            objetoComplemento: 'Operação de estação de tratamento de esgoto (ETE) e monitoramento de efluentes.',
            contratado: 'EMPRESA AMBIENTAL LTDA',
            cnpjCpf: '17.191.995/0001-18',
            dataInicioVigencia: '2026-12-04',
            dataTerminoVigencia: '2027-12-04',
            valorOriginal: 300000,
            valorAditivos: 50000,
            valorTotal: 350000,
            emergencial: 'NÃO',
            urlContrato: 'https://cge.pb.gov.br/contrato.pdf',
            aditivo: '[{"num":1},{"num":2}]',
            nomeGestor: 'FULANO DE TAL',
            cpfGestor: '***.076.874-**'
          }
        ]
      })
  });
  const ctrRes = await ctrAdapter.discover(null, { anoInicioVigencia: 2026, nomeOrgao: 'AGUA' });
  assert.equal(ctrRes.items.length, 1);
  assert.equal(ctrRes.items[0].sourceId, 'source-portal-estadual-pb');
  assert.equal(ctrRes.items[0].uf, 'PB');
  assert.equal(ctrRes.items[0].city, 'JOÃO PESSOA');
  assert.equal(ctrRes.items[0].amendmentsCount, 2);
  assert.equal(ctrRes.items[0].currentValue, 350000);
  assert.equal(ctrRes.items[0].winnerSupplierNi, '17191995000118');
  assert.ok(ctrRes.items[0].object.includes('monitoramento de efluentes'));
  assert.equal(ctrRes.items[0].rawPayload.cpfGestor, undefined);
  assert.equal(JSON.parse(ctrRes.nextCursor).hasMore, true);

  // 2) ARPs PB (inclui HTTP 404 JSON vazio)
  const arpAdapter = createDadosPbAtasAdapter({
    fetchImpl: async (url) => {
      if (url.includes('mes=13')) return mockJson(404, { message: 'Vazio' });
      return mockJson(200, {
        paginacao: { total: 1, pagina: 1, itens_por_pagina: 50, total_paginas: 1 },
        dados: [
          {
            ano: 2026,
            mes: 12,
            numeroProcesso: '20.000.2601559.2026',
            nomeOrgao: 'SEIRHMA',
            objeto: 'Serviços de hidrojateamento e limpeza de redes de esgoto',
            situacao: 'EM ANDAMENTO',
            dataCriacao: '2026-12-04',
            valorLicitado: 129333.6,
            linkDocumentoAta: ''
          }
        ]
      });
    }
  });
  const arpRes = await arpAdapter.discover(null, { ano: 2026 });
  assert.equal(arpRes.items.length, 1);
  assert.equal(arpRes.items[0].sourceId, 'source-portal-estadual-pb');
  assert.equal(arpRes.items[0].totalValue, 129333.6);
  const arpEmpty = await arpAdapter.discover(null, { ano: 2026, mes: 13 });
  assert.equal(arpEmpty.items.length, 0);

  // 3) PCA PB (categoriaItem=SERVICO)
  let pcaUrl = '';
  const pcaAdapter = createDadosPbPcaAdapter({
    fetchImpl: async (url) => {
      pcaUrl = url;
      return mockJson(200, {
        paginacao: { total: 4214, pagina: 1, itens_por_pagina: 100, total_paginas: 43 },
        dados: [
          {
            ano: 2026,
            cnpjOrgao: '02221962000104',
            nomeOrgao: 'SEIRHMA PB',
            unidade: '31103-SEIRHMA',
            idItemPca: '12',
            categoriaItem: 'SERVICO',
            classeGrupo: '33903905-SERVICOS TECNICOS PROFISSIONAIS',
            codigoItem: '99812',
            descricaoItem: 'Serviço de análise de efluentes e monitoramento de emissões atmosféricas.',
            valorTotal: 420000,
            dataDesejada: '2027-06-30',
            linkItemPca: 'https://pncp.gov.br/app/pca/02221962000104/2026/12'
          }
        ]
      });
    }
  });
  const pcaRes = await pcaAdapter.discover(null, { ano: 2026, categoriaItem: 'SERVICO', perPage: 100 });
  assert.ok(pcaUrl.includes('categoriaItem=SERVICO'));
  assert.equal(pcaRes.items.length, 1);
  assert.equal(pcaRes.items[0].sourceId, 'source-portal-estadual-pb');
  assert.equal(pcaRes.items[0].buyerCnpj, '02221962000104');
  assert.equal(pcaRes.items[0].plannedDate, '2027-06-30');
  assert.equal(pcaRes.items[0].estimatedValue, 420000);
});

test('TCE-PE Radar Futuro (Remessa_InstrumentoJuridico): separa Contratos e ARPs com decodificação ISO-8859-1 e CNPJ da UJ', async () => {
  const latin1Buffer = (str) => Uint8Array.from([...str].map((ch) => ch.charCodeAt(0) & 0xff)).buffer;
  const payload = JSON.stringify({
    resposta: {
      status: 'OK',
      tamanhoResultado: '2',
      conteudo: [
        {
          instrumentoJuridicoId: '991001',
          unidadeJurisdicionadaId: '802',
          unidadeJurisdicionadaCodigoTCE: '999026',
          unidadeJurisdicionadaNome: 'Companhia Pernambucana de Saneamento',
          Numero: '269002',
          Ano: '2026',
          tipoInstrumentoJuridicoNome: 'Contrato com PC / ARP',
          estagioInstrumentoJuridicoNome: 'Em execução',
          DataAssinatura: '2026-02-02',
          DataInicioVigencia: '2026-02-02',
          DataFimVigencia: '2027-02-02',
          ValorGlobalAtualizado: '1108000.0000',
          Objeto: 'REQUALIFICAÇÃO DA ETA E ETEF EM SÃO CAETANO PARA VAZÃO NOMINAL DE 90 L/s'
        },
        {
          instrumentoJuridicoId: '991002',
          unidadeJurisdicionadaId: '802',
          unidadeJurisdicionadaCodigoTCE: '999026',
          unidadeJurisdicionadaNome: 'Companhia Pernambucana de Saneamento',
          Numero: '001',
          Ano: '2025',
          tipoInstrumentoJuridicoNome: 'Ata de Registro de Preço - ARP (UG Gerenciadora)',
          estagioInstrumentoJuridicoNome: 'Em execução',
          DataInicioVigencia: '2025-01-06',
          DataFimVigencia: '2027-01-06',
          ValorGlobalAtualizado: '527228.0000',
          Objeto: 'REGISTRO DE PREÇOS PARA SERVIÇOS DE HIDROJATEAMENTO E LIMPEZA DE ESGOTO'
        }
      ]
    }
  });

  const adapter = createTcePeInstrumentsAdapter({
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/json;charset=ISO-8859-1' : null) },
      async arrayBuffer() {
        return latin1Buffer(payload);
      }
    })
  });

  const res = await adapter.discover(null, { Ano: 2026, unidadeJurisdicionadaId: '802' });
  assert.equal(res.items.length, 2);

  assert.equal(res.items[0].entityType, FUTURE_ENTITY_TYPE.CONTRATO);
  assert.equal(res.items[0].sourceId, 'source-tce-pe');
  assert.equal(res.items[0].buyerCnpj, '09769035000164');
  assert.equal(res.items[0].endDate, '2027-02-02');
  assert.equal(res.items[0].currentValue, 1108000);
  assert.ok(res.items[0].object.includes('REQUALIFICAÇÃO DA ETA'));

  assert.equal(res.items[1].entityType, FUTURE_ENTITY_TYPE.ATA);
  assert.equal(res.items[1].ataNumber, '001/2025');
  assert.equal(res.items[1].endDate, '2027-01-06');
  assert.equal(res.items[1].totalValue, 527228);
});

test('TCE-CE SIM 1.0 Radar Futuro: descarta cpf_gestor (LGPD), detecta aditivo PA, filtra vigência futura e trata resposta vazia', async () => {
  assert.ok(TCE_CE_STRATEGIC_MUNICIPALITIES.some((m) => m.simCode === '057' && m.name === 'Fortaleza'));
  assert.ok(TCE_CE_STRATEGIC_MUNICIPALITIES.some((m) => m.simCode === '157' && m.name === 'São Gonçalo do Amarante'));

  let requestedUrl = '';
  const adapter = createTceCeContractsAdapter({
    fetchImpl: async (url) => {
      requestedUrl = url;
      if (url.includes('municipios.json')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({ rsp: { _content: [{ codigo_municipio: '057', nome_municipio: 'FORTALEZA' }] } })
        };
      }
      if (url.includes('codigo_municipio=099')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({ rsp: { _content: [], stat: '[ ok ]' } })
        };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          rsp: {
            _content: [
              {
                codigo_municipio: '057',
                cpf_gestor: '00267365357',
                data_contrato: '2026-08-14 00:00:00',
                numero_contrato: '2026.08.14-04',
                tipo_contrato: 'O',
                modalidade_contrato: 'PA',
                numero_contrato_original: '2025.08.14-04',
                data_contrato_original: '2025-08-14 00:00:00',
                data_inicio_vigencia_contrato: '2026-08-14 00:00:00',
                data_fim_vigencia_contrato: '2027-08-14 00:00:00',
                descricao_objeto_contrato: 'SERVIÇOS DE LIMPEZA DE FOSSAS SÉPTICAS E REDE DE ESGOTO',
                valor_total_contrato: '258000.0000'
              },
              {
                codigo_municipio: '057',
                cpf_gestor: '99999999999',
                data_contrato: '2026-01-10 00:00:00',
                numero_contrato: '2026.01.10-01',
                tipo_contrato: 'O',
                modalidade_contrato: 'AA',
                data_inicio_vigencia_contrato: '2026-01-10 00:00:00',
                data_fim_vigencia_contrato: '2026-06-30 00:00:00',
                descricao_objeto_contrato: 'CONTRATO JÁ VENCIDO DE MONITORAMENTO AMBIENTAL',
                valor_total_contrato: '0.0000'
              }
            ]
          }
        })
      };
    }
  });

  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.municipiosCount, 1);

  const now = new Date('2026-12-07T12:00:00Z');
  const res = await adapter.discover(null, { codigoMunicipio: '057', now, onlyFutureVigencia: true, horizonDays: 365 });
  assert.ok(requestedUrl.includes('codigo_municipio=057'));
  assert.equal(res.items.length, 1); // filtrou o contrato vencido em 2026-06-30
  assert.equal(res.items[0].sourceId, 'source-tce-ce');
  assert.equal(res.items[0].uf, 'CE');
  assert.equal(res.items[0].city, 'Fortaleza');
  assert.equal(res.items[0].amendmentsCount, 1); // detectou modalidade_contrato === 'PA'
  assert.equal(res.items[0].currentValue, 258000);
  assert.equal(res.items[0].rawPayload.cpf_gestor, undefined); // higiene LGPD garantida

  // Valor 0.0000 -> NAO_INFORMADO (quando onlyFutureVigencia=false)
  const allRes = await adapter.discover(null, { codigoMunicipio: '057', now, onlyFutureVigencia: false });
  assert.equal(allRes.items.length, 2);
  assert.equal(allRes.items[1].currentValue, null);
  assert.equal(allRes.items[1].valueStatus, 'nao_informado');
  assert.equal(allRes.items[1].rawPayload.cpf_gestor, undefined);

  // Resposta vazia HTTP 200 _content: []
  const emptyRes = await adapter.discover(null, { codigoMunicipio: '099', now });
  assert.equal(emptyRes.items.length, 0);

  assert.equal(matchesSourceFilter('TCE-CE', 'source-tce-ce'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-tce-ce'), false);
});

test('TCE-PI MURALCON v3.0.1 Radar Futuro: preserva CNPJ 14 dígitos, descarta CPF 11 dígitos (LGPD), promove href para HTTPS e filtra vigência futura', async () => {
  let requestedUrl = '';
  const adapter = createTcePiContractsAdapter({
    fetchImpl: async (url) => {
      requestedUrl = url;
      if (url.includes('/swagger.json')) {
        return {
          status: 200,
          ok: true,
          json: async () => ({
            swagger: '2.0',
            info: { version: '3.0.1', title: 'MURALCON API' },
            paths: { '/contratos': { get: {} } }
          })
        };
      }
      return {
        status: 200,
        ok: true,
        json: async () => ({
          size: 3,
          items: [
            {
              href: 'http://sistemas.tce.pi.gov.br/muralcon/api/contratos/790101',
              orgao: 'AGESPISA - ÁGUAS E ESGOTOS DO PIAUÍ',
              municipio: 'Teresina',
              numContrato: '088/2026',
              numProcessoTce: '009876/2026',
              procedimentoOrigem: 'Pregão Eletrônico',
              objeto: 'SERVIÇOS CONTINUADOS DE MONITORAMENTO DE EFLUENTES E OPERAÇÃO DE ETE',
              nomeContratada: 'AMBIENTAL NORDESTE LTDA',
              docContratada: '12.345.678/0001-99',
              inicioVigenciaAtual: '2026-08-01',
              fimVigenciaAtual: '2027-07-31',
              valorContratado: 612400.75
            },
            {
              href: 'http://sistemas.tce.pi.gov.br/muralcon/api/contratos/790102',
              orgao: 'PREFEITURA MUNICIPAL DE PICOS',
              municipio: 'Picos',
              numContrato: '015/2026',
              objeto: 'CONSULTORIA AMBIENTAL E LICENCIAMENTO DE ATERRO SANITÁRIO',
              nomeContratada: 'PROFISSIONAL AUTÔNOMO PESSOA FÍSICA',
              docContratada: '123.456.789-01',
              inicioVigenciaAtual: '2026-09-01',
              fimVigenciaAtual: '2027-03-30',
              valorContratado: 88000
            },
            {
              href: 'http://sistemas.tce.pi.gov.br/muralcon/api/contratos/790103',
              orgao: 'PREFEITURA MUNICIPAL DE FLORIANO',
              municipio: 'Floriano',
              numContrato: '002/2025',
              objeto: 'CONTRATO VENCIDO DE COLETA DE RESÍDUOS',
              nomeContratada: 'EMPRESA ANTIGA LTDA',
              docContratada: '98.765.432/0001-10',
              inicioVigenciaAtual: '2025-01-10',
              fimVigenciaAtual: '2026-05-15',
              valorContratado: 150000
            }
          ]
        })
      };
    }
  });

  assert.equal(validateAdapterContract(adapter).valid, true);
  assert.equal(adapter.executionMode, 'server_only');

  const health = await adapter.healthCheck();
  assert.equal(health.ok, true);
  assert.equal(health.version, '3.0.1');

  const now = new Date('2026-12-08T12:00:00Z');
  const res = await adapter.discover(null, { now, onlyFutureVigencia: true, horizonDays: 365 });
  assert.ok(requestedUrl.includes('status=em_vigencia'));
  assert.ok(requestedUrl.includes('expand=true'));
  assert.equal(res.items.length, 2); // descartou contrato vencido em 2026-05-15

  // Registro 1: empresa (CNPJ 14 dígitos preservado, HTTPS aplicado)
  const pj = res.items[0];
  assert.equal(pj.id, 'CTR-TCEPI-790101');
  assert.equal(pj.sourceId, 'source-tce-pi');
  assert.equal(pj.uf, 'PI');
  assert.equal(pj.city, 'Teresina');
  assert.equal(pj.winnerSupplierNi, '12345678000199');
  assert.equal(pj.rawPayload.docContratada, '12345678000199');
  assert.equal(pj.currentValue, 612400.75);
  assert.equal(pj.officialUrl, 'https://sistemas.tce.pi.gov.br/muralcon/api/contratos/790101');

  // Registro 2: pessoa física (CPF 11 dígitos descartado em winnerSupplierNi e rawPayload — LGPD)
  const pf = res.items[1];
  assert.equal(pf.id, 'CTR-TCEPI-790102');
  assert.equal(pf.winnerSupplierNi, null);
  assert.equal(pf.rawPayload.docContratada, undefined);

  assert.equal(matchesSourceFilter('TCE-PI', 'source-tce-pi'), true);
  assert.equal(matchesSourceFilter('PNCP', 'source-tce-pi'), false);
});
