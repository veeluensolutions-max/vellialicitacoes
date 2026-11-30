/**
 * VELLIA LICITAÇÕES V2 — TESTES AUTOMATIZADOS DA FASE 6
 * Funil Comercial (10 etapas + histórico obrigatório), 8 Indicadores com Denominadores Explícitos,
 * Alertas Deduplicados (5 regras) e Exportações CSV/PDF.
 * Executa isoladamente em memória (sem alterar produção).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PIPELINE_STAGES,
  CommercialPipelineService,
  computeCommercialIndicators,
  computeItemEstimatedMargin,
  computeItemRealizedMargin
} from '../src/services/v2/commercialPipelineService.js';
import {
  AlertCenterV2Service,
  V2_ALERT_RULES
} from '../src/services/v2/alertCenterV2Service.js';
import { ExportReportService } from '../src/services/exportReportService.js';
import { SOURCE_STATUS } from '../src/services/v2/v2CatalogModels.js';

test('Funil Comercial: inicia vazio (zero dados fictícios), tem 10 etapas oficiais e exige motivo com data e ator', () => {
  assert.equal(PIPELINE_STAGES.length, 10);
  const svc = new CommercialPipelineService();
  assert.equal(svc.listAll().length, 0, 'Funil não pode iniciar com negócios fictícios');

  const item = svc.upsertItem(
    {
      entityKind: 'EDITAL',
      entityId: 'OPP-100',
      idPncp: '10571982000125-1-000100/2026',
      companyId: 'veeluen-solutions',
      title: 'Operação e manutenção de ETE',
      buyerName: 'COMPESA',
      sourceId: 'source-pncp',
      uf: 'PE',
      stage: 'captada'
    },
    { id: 'u1', name: 'Ana Comercial' }
  );

  assert.equal(item.history.length, 1);
  assert.equal(item.history[0].toStage, 'captada');
  assert.equal(item.history[0].actorName, 'Ana Comercial');

  // Rejeita transição sem motivo explícito
  assert.throws(
    () => svc.transitionStage(item.id, 'qualificada', { reason: '' }, 'Ana Comercial'),
    /Motivo da mudança de etapa é obrigatório/i
  );

  // Transita para proposta enviada com custo estimado e proposta (margem estimada = 25%)
  const sent = svc.transitionStage(
    item.id,
    'enviada',
    {
      reason: 'Proposta protocolada no portal oficial',
      estimatedCost: '150.000,00',
      proposedValue: '200.000,00'
    },
    'Ana Comercial'
  );
  assert.equal(sent.stage, 'enviada');
  assert.equal(sent.history.length, 2);
  assert.equal(computeItemEstimatedMargin(sent), 0.25);
  assert.equal(computeItemRealizedMargin(sent), null, 'Item não ganho não pode ter margem realizada');

  // Transita para ganha com valor contratado e custo realizado distinto (margem realizada = 20%)
  const won = svc.transitionStage(
    item.id,
    'ganha',
    {
      reason: 'Homologação publicada no DOU',
      wonValue: '190.000,00',
      realizedCost: '152.000,00'
    },
    'Diretor Comercial'
  );
  assert.equal(won.stage, 'ganha');
  assert.equal(won.history.length, 3);
  assert.equal(won.history[2].actorName, 'Diretor Comercial');
  assert.equal(computeItemRealizedMargin(won), 0.2);
});

test('8 Indicadores V2: denominadores explícitos, sem divisão por zero inventada, sem dupla contagem e margens separadas', () => {
  // 1. Base vazia retorna ratio=null (nunca fabrica percentual)
  const emptyInd = computeCommercialIndicators({});
  assert.equal(emptyInd.coverage.ratio, null);
  assert.equal(emptyInd.qualification.ratio, null);
  assert.equal(emptyInd.proposalConversion.ratio, null);
  assert.equal(emptyInd.winRate.ratio, null);
  assert.equal(emptyInd.estimatedMargin.ratio, null);
  assert.equal(emptyInd.realizedMargin.ratio, null);
  assert.equal(emptyInd.contractedRevenue.total, 0);

  // 2. Base controlada com 2 fontes, duplicata de oportunidade, 2 empresas ganhando mesma chave canônica (sem duplicar receita!)
  const sources = [
    { id: 'source-pncp', shortName: 'PNCP', status: SOURCE_STATUS.ATIVA, isActive: true },
    { id: 'source-comprasgov', shortName: 'Compras.gov.br', status: SOURCE_STATUS.ATIVA, isActive: true },
    { id: 'source-bll', shortName: 'BLL', status: SOURCE_STATUS.A_VALIDAR, isActive: false }
  ];
  const sourceRuns = [{ sourceId: 'source-pncp', status: 'success', startedAt: '2026-11-30T08:00:00Z' }];

  const opportunities = [
    { id: 'o1', canonicalKey: 'pncp:KEY-1', client: 'COMPESA', recommendedCompany: 'Veeluen Solutions', v2Score: 88, sourceId: 'source-pncp' },
    { id: 'o1-dup', canonicalKey: 'pncp:KEY-1', client: 'COMPESA', recommendedCompany: 'Veeluen Solutions', v2Score: 88, sourceId: 'source-comprasgov' },
    { id: 'o2', canonicalKey: 'pncp:KEY-2', client: 'SUAPE', recommendedCompany: 'Excelência Ambiental', v2Score: 82, sourceId: 'source-comprasgov' },
    { id: 'o3', canonicalKey: 'pncp:KEY-3', client: 'Prefeitura X', recommendedCompany: 'Veeluen Solutions', v2Score: 35, sourceId: 'source-pncp' }
  ];

  const provenanceRecords = [
    { canonicalKey: 'pncp:KEY-1', sourceId: 'source-pncp', fetchedAt: '2026-11-29T10:00:00Z' },
    { canonicalKey: 'pncp:KEY-1', sourceId: 'source-comprasgov', fetchedAt: '2026-11-29T11:00:00Z' },
    { canonicalKey: 'pncp:KEY-2', sourceId: 'source-comprasgov', fetchedAt: '2026-11-29T09:00:00Z' }
  ];

  const pipelineItems = [
    // Ganha (chave pncp:KEY-1)
    {
      id: 'p1',
      entityKind: 'EDITAL',
      entityId: 'o1',
      canonicalKey: 'pncp:KEY-1',
      companyId: 'veeluen-solutions',
      sourceId: 'source-pncp',
      stage: 'ganha',
      estimatedCost: 150000,
      proposedValue: 200000,
      wonValue: 180000,
      realizedCost: 144000
    },
    // Segunda empresa na mesma chave canônica também ganha: receita contratada NÃO pode ser somada em dobro!
    {
      id: 'p1-b',
      entityKind: 'EDITAL',
      entityId: 'o1',
      canonicalKey: 'pncp:KEY-1',
      companyId: 'excelencia-ambiental',
      sourceId: 'source-pncp',
      stage: 'ganha',
      estimatedCost: 50000,
      proposedValue: 100000,
      wonValue: 180000,
      realizedCost: 90000
    },
    // Perdida (entra no denominador da taxa de vitória)
    {
      id: 'p2',
      entityKind: 'EDITAL',
      entityId: 'o2',
      canonicalKey: 'pncp:KEY-2',
      companyId: 'excelencia-ambiental',
      sourceId: 'source-comprasgov',
      stage: 'perdida',
      estimatedCost: 80000,
      proposedValue: 100000,
      wonValue: null,
      realizedCost: null
    },
    // Aguardando resultado (entra em propostas enviadas, MAS NÃO no denominador da taxa de vitória!)
    {
      id: 'p3',
      entityKind: 'CONVITE',
      entityId: 'inv-1',
      canonicalKey: 'priv:INV-1',
      companyId: 'excelencia-ambiental',
      sourceId: 'privado-manual',
      stage: 'aguardando_resultado',
      estimatedCost: null,
      proposedValue: 120000,
      wonValue: null,
      realizedCost: null
    },
    // Desistida (qualificada, mas NÃO é proposta enviada nem entra na taxa de vitória)
    {
      id: 'p4',
      entityKind: 'EDITAL',
      entityId: 'o4',
      canonicalKey: 'pncp:KEY-4',
      companyId: 'veeluen-solutions',
      sourceId: 'source-pncp',
      stage: 'desistida',
      estimatedCost: null,
      proposedValue: null,
      wonValue: null,
      realizedCost: null
    }
  ];

  const ind = computeCommercialIndicators({
    sources,
    sourceRuns,
    opportunities,
    pipelineItems,
    provenanceRecords
  });

  // 1. Cobertura: 1 sucesso / 2 ativas (BLL a_validar não entra no denominador)
  assert.equal(ind.coverage.numerator, 1);
  assert.equal(ind.coverage.denominator, 2);
  assert.equal(ind.coverage.percent, 50);

  // 2. Oportunidades únicas: 3 chaves distintas de 4 lidas
  assert.equal(ind.uniqueOpportunities.count, 3);
  assert.equal(ind.uniqueOpportunities.duplicatesRemoved, 1);

  // 4. Conversão em proposta: 4 enviadas (p1, p1-b, p2, p3) / 5 qualificadas no funil
  assert.equal(ind.proposalConversion.numerator, 4);
  assert.equal(ind.proposalConversion.denominator, 5);
  assert.equal(ind.proposalConversion.percent, 80);

  // 5. Taxa de vitória: 2 ganhas / 3 com resultado conhecido (p1, p1-b, p2; exclui p3 aguardando e p4 desistida)
  assert.equal(ind.winRate.numerator, 2);
  assert.equal(ind.winRate.denominator, 3);
  assert.equal(ind.winRate.awaitingResultCount, 1);
  assert.equal(ind.winRate.withdrawnCount, 1);

  // 6. Receita contratada deduplicada por canonicalKey: 180.000 (1 duplicata ignorada)
  assert.equal(ind.contractedRevenue.total, 180000);
  assert.equal(ind.contractedRevenue.countedContracts, 1);
  assert.equal(ind.contractedRevenue.duplicateContractedSkipped, 1);

  // 7A vs 7B: Margem estimada != Margem realizada
  // Est: proposta total = 200k + 100k + 100k = 400k; custo est = 150k + 50k + 80k = 280k -> 30%
  assert.equal(ind.estimatedMargin.sampleSize, 3);
  assert.equal(ind.estimatedMargin.percent, 30);
  // Real: ganho total = 180k + 180k = 360k; custo real = 144k + 90k = 234k -> 35%
  assert.equal(ind.realizedMargin.sampleSize, 2);
  assert.equal(ind.realizedMargin.percent, 35);

  // 8. Valor incremental por fonte: pncp:KEY-2 é exclusiva de source-comprasgov; vitória de pncp:KEY-1 vai para first-touch source-pncp
  const comprasRow = ind.incrementalSourceValue.sources.find((s) => s.sourceId === 'source-comprasgov');
  const pncpRow = ind.incrementalSourceValue.sources.find((s) => s.sourceId === 'source-pncp');
  assert.ok(comprasRow && pncpRow);
  assert.equal(comprasRow.exclusiveRelevantCount, 1);
  assert.equal(pncpRow.attributedWinsCount, 1);
  assert.equal(pncpRow.attributedWonRevenue, 180000);
});

test('Alertas V2: cobre as 5 regras oficiais e deduplica estritamente em reexecuções', () => {
  const alertSvc = new AlertCenterV2Service();
  const futureDateIso = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);

  const payload = {
    userId: 'user-ana',
    companyScope: 'ALL',
    opportunities: [
      {
        id: 'opp-high',
        canonicalKey: 'pncp:OPP-HIGH',
        number: 'PE-09/2026',
        client: 'COMPESA',
        recommendedCompany: 'Veeluen Solutions',
        v2Score: 92,
        daysLeft: 1,
        endDate: '2026-12-01',
        versionNumber: 2,
        payloadHash: 'sha256:abc123',
        lastChangeSummary: 'Prazo prorrogado em 48h'
      }
    ],
    futureItems: [
      {
        id: 'fut-1',
        entityType: 'CONTRATO',
        buyerName: 'SUAPE',
        object: 'Monitoramento ambiental portuário',
        endDate: futureDateIso,
        companyIds: ['excelencia-ambiental'],
        lifecycleStatus: 'previsto'
      }
    ],
    sources: [{ id: 'source-pncp', shortName: 'PNCP' }],
    sourceRuns: [
      { sourceId: 'source-pncp', status: 'failed', errorCode: '503', startedAt: '2026-11-30T10:00:00Z' },
      { sourceId: 'source-pncp', status: 'failed', errorCode: '503', startedAt: '2026-11-30T09:00:00Z' },
      { sourceId: 'source-pncp', status: 'failed', errorCode: '503', startedAt: '2026-11-30T08:00:00Z' }
    ]
  };

  // 1ª execução gera exatamente 5 alertas (1 de cada categoria)
  const firstRun = alertSvc.evaluateAndDispatch(payload);
  assert.equal(firstRun.createdCount, 5);
  assert.equal(firstRun.deduplicatedSkipped, 0);

  const ruleIds = new Set(firstRun.created.map((a) => a.ruleId));
  assert.ok(ruleIds.has(V2_ALERT_RULES.HIGH_ADHERENCE_NEW));
  assert.ok(ruleIds.has(V2_ALERT_RULES.DEADLINE_1D));
  assert.ok(ruleIds.has(V2_ALERT_RULES.OPPORTUNITY_CHANGED));
  assert.ok(ruleIds.has(V2_ALERT_RULES.FUTURE_CONTRACT_WINDOW));
  assert.ok(ruleIds.has(V2_ALERT_RULES.SOURCE_PERSISTENT_FAILURE));

  // 2ª execução idêntica cria ZERO duplicatas
  const secondRun = alertSvc.evaluateAndDispatch(payload);
  assert.equal(secondRun.createdCount, 0);
  assert.equal(secondRun.deduplicatedSkipped, 5);

  // Resumo diário configurável reflete contagens reais
  alertSvc.updatePreferences('user-ana', { dailyDigestHour: '06:45', dailyDigestEnabled: true });
  const summary = alertSvc.buildDailySummary({ userId: 'user-ana', companyScope: 'ALL', pipelineItems: [] });
  assert.equal(summary.scheduledHour, '06:45');
  assert.equal(summary.counts.highAdherence, 1);
  assert.equal(summary.counts.urgentDeadlines, 1);
  assert.equal(summary.counts.failingSources, 1);
});

test('Exportações Fase 6: gera CSV (UTF-8 BOM) e HTML/PDF com denominadores explícitos', () => {
  const ind = computeCommercialIndicators({});
  const csv = ExportReportService.buildCommercialPipelineCsv([], ind);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('INDICADOR COMERCIAL V2'));
  assert.ok(csv.includes('Margem estimada (propostas)'));
  assert.ok(csv.includes('Margem realizada (contratos ganhos)'));

  const html = ExportReportService.buildCommercialIndicatorsPdfHtml([], ind);
  assert.ok(html.includes('Denominadores explícitos'));
  assert.ok(html.includes('Margem estimada'));
  assert.ok(html.includes('Margem realizada'));
});
