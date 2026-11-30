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
  createPncpPcaAdapter
} from '../src/services/v2/adapters/futureRadarAdapters.js';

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
