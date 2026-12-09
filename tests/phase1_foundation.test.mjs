/**
 * VELLIA LICITAÇÕES V2 — SUÍTE DE TESTES AUTOMATIZADOS DA FASE 1 (FUNDAÇÃO)
 * Executa com Node.js nativo (`npm test` -> `node --test tests/*.test.mjs`).
 * Regra de isolamento: utiliza apenas fixtures em memória, SEM gravar dados na produção.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CANONICAL_V2_SOURCES,
  CANONICAL_V2_BUYERS,
  SOURCE_STATUS,
  VALUE_STATUS
} from '../src/services/v2/v2CatalogModels.js';

import {
  buildCanonicalKey,
  computePayloadHash,
  detectValueStatus,
  buildOpportunitySourceRecord,
  deduplicateProvenanceBatch
} from '../src/services/v2/provenanceService.js';

import {
  validateAdapterContract,
  parseRetryAfterMs,
  computeBackoffDelayMs,
  executeAdapterRun
} from '../src/services/v2/ingestionRunnerContract.js';

import {
  DEFAULT_FEATURE_FLAGS,
  getFeatureFlags,
  isFeatureEnabled
} from '../src/config/featureFlags.js';

import {
  resolveItemUf,
  matchesStateFilter,
  buildStateCounts
} from '../src/utils/brazilStates.js';

import { getUserPermissions, matchesCompanyScope } from '../src/services/authAccessService.js';
import { OpportunityRepository } from '../src/services/opportunityRepository.js';
import { isAutomatedTestRuntime } from '../src/services/auditTrailCloudService.js';
import { SourceCatalogService } from '../src/services/v2/sourceCatalogService.js';
import { BuyerCatalogService } from '../src/services/v2/buyerCatalogService.js';

// ============================================================================
// 1. INTEGRIDADE DO CATÁLOGO V2 (HONESTIDADE TÉCNICA & SEPARAÇÃO FONTE x COMPRADOR)
// ============================================================================

test('Catálogo V2: somente fontes oficialmente validadas (PNCP, Compras.gov.br, Dados Abertos PB, TCE-PE, TCE-CE, TCE-PI, TCM-BA e Querido Diário) estão ativas; nenhum candidato é marcado ativo', () => {
  const activeSources = CANONICAL_V2_SOURCES.filter((s) => s.status === SOURCE_STATUS.ATIVA);
  const activeIds = activeSources.map((s) => s.id).sort();
  assert.deepEqual(activeIds, [
    'source-comprasgov',
    'source-pncp',
    'source-portal-estadual-pb',
    'source-querido-diario',
    'source-tce-ce',
    'source-tce-pe',
    'source-tce-pi',
    'source-tcm-ba'
  ]);

  // Todos os candidatos (Onda 1 auditados, Onda 2, demais Estaduais NE e Plataformas Privadas B2B)
  // devem permanecer a_validar ou disponivel_manualmente com isActive === false
  const nonValidated = CANONICAL_V2_SOURCES.filter(
    (s) =>
      s.id !== 'source-pncp' &&
      s.id !== 'source-comprasgov' &&
      s.id !== 'source-portal-estadual-pb' &&
      s.id !== 'source-tce-pe' &&
      s.id !== 'source-tce-ce' &&
      s.id !== 'source-tce-pi' &&
      s.id !== 'source-tcm-ba' &&
      s.id !== 'source-querido-diario'
  );
  assert.equal(CANONICAL_V2_SOURCES.length, 37);
  assert.equal(nonValidated.length, 29);
  for (const cand of nonValidated) {
    assert.notEqual(cand.status, SOURCE_STATUS.ATIVA, `Candidato não validado não pode ser ativo: ${cand.id}`);
    assert.equal(cand.isActive, false, `Candidato não validado não pode ter isActive=true: ${cand.id}`);
  }

  // As 4 plataformas privadas B2B auditadas em 07/12/2026: Websupply/Nimbi/Oracle em disponivel_manualmente, Bionexo pausada (0 fontes em a_validar)
  for (const sid of ['source-websupply', 'source-nimbi', 'source-oracle-supplier']) {
    const found = CANONICAL_V2_SOURCES.find((s) => s.id === sid);
    assert.ok(found, `Plataforma B2B ausente: ${sid}`);
    assert.equal(found.status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE, `Plataforma B2B auditada deve ser disponivel_manualmente: ${sid}`);
    assert.equal(found.isActive, false, `Plataforma B2B deve permanecer inativa: ${sid}`);
    assert.ok(found.termsCheckedAt, `Evidência termsCheckedAt ausente para ${sid}`);
  }
  const bionexo = CANONICAL_V2_SOURCES.find((s) => s.id === 'source-bionexo');
  assert.ok(bionexo, 'Plataforma B2B Bionexo ausente');
  assert.equal(bionexo.status, SOURCE_STATUS.PAUSADA, 'Bionexo deve ficar pausada por baixa aderência ao core ambiental');
  assert.equal(bionexo.isActive, false);
  assert.ok(bionexo.termsCheckedAt);
  assert.equal(
    CANONICAL_V2_SOURCES.filter((s) => s.status === SOURCE_STATUS.A_VALIDAR).length,
    0,
    'Nenhuma fonte canônica deve permanecer sem auditoria (a_validar)'
  );

  // As 14 fontes restantes da Onda 2 + Estaduais NE permanecem disponivel_manualmente com evidência
  const wave2AuditedSources = [
    'source-bbmnet', 'source-compras-br', 'source-licita-mais-brasil',
    'source-licitacoes-caixa', 'source-sistema-s', 'source-m2a-compras', 'source-pregao-banrisul',
    'source-portal-estadual-al', 'source-portal-estadual-rn',
    'source-portal-estadual-ce', 'source-portal-estadual-ba', 'source-portal-estadual-se',
    'source-portal-estadual-pi', 'source-portal-estadual-ma'
  ];
  for (const sid of wave2AuditedSources) {
    const found = CANONICAL_V2_SOURCES.find((s) => s.id === sid);
    assert.ok(found, `Fonte Onda 2/NE ausente: ${sid}`);
    assert.equal(found.status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE, `Fonte Onda 2 auditada deve ser disponivel_manualmente: ${sid}`);
    assert.equal(found.isActive, false, `Fonte Onda 2 auditada não pode ser ativa sem API oficial: ${sid}`);
    assert.ok(found.termsCheckedAt, `Evidência termsCheckedAt ausente para ${sid}`);
    assert.ok(found.baseUrl && found.baseUrl.startsWith('https://'), `URL oficial ausente para ${sid}`);
  }
});

test('Catálogo V2: plataformas municipais desmembradas e todos os 74 compradores estratégicos das Seções 3 e 4 presentes', () => {
  const sourceIds = new Set(CANONICAL_V2_SOURCES.map((s) => s.id));
  const buyerIds = new Set(CANONICAL_V2_BUYERS.map((b) => b.id));
  assert.equal(CANONICAL_V2_BUYERS.length, 74);

  // Desmembramento obrigatório de plataformas antes agrupadas
  for (const requiredSource of [
    'source-pncp',
    'source-comprasgov',
    'source-pe-integrado',
    'source-portal-compras-publicas',
    'source-bll-compras',
    'source-bnc-compras',
    'source-licitanet',
    'source-licitar-digital',
    'source-licitacoes-e-bb',
    'source-petronect',
    'source-ariba',
    'source-mercado-eletronico',
    'source-coupa',
    'source-websupply',
    'source-nimbi',
    'source-bionexo',
    'source-oracle-supplier',
    'source-bbmnet',
    'source-compras-br',
    'source-licitacoes-caixa'
  ]) {
    assert.ok(sourceIds.has(requiredSource), `Fonte obrigatória ausente: ${requiredSource}`);
  }

  // Compradores prioritários da 1ª onda + expansão completa Seções 3 e 4
  for (const requiredBuyer of [
    'buyer-compesa', 'buyer-embasa', 'buyer-cagece', 'buyer-agespisa', 'buyer-caema',
    'buyer-sanesul', 'buyer-cosanpa', 'buyer-aguas-de-manaus', 'buyer-aguas-do-brasil',
    'buyer-suape', 'buyer-porto-recife', 'buyer-dnit', 'buyer-infraero',
    'buyer-porto-maceio', 'buyer-porto-cabedelo', 'buyer-porto-pecem', 'buyer-portos-bahia',
    'buyer-transpetro', 'buyer-neoenergia', 'buyer-axia-energia', 'buyer-nts', 'buyer-tbg',
    'buyer-equatorial', 'buyer-energisa', 'buyer-aegea', 'buyer-brk', 'buyer-igua',
    'buyer-votorantim-cimentos', 'buyer-cimento-nacional', 'buyer-dexco', 'buyer-pepsico',
    'buyer-grupo-petropolis', 'buyer-sao-martinho', 'buyer-usina-sao-jose', 'buyer-prefeituras-saaes'
  ]) {
    assert.ok(buyerIds.has(requiredBuyer), `Comprador obrigatório ausente: ${requiredBuyer}`);
  }
});

test('Fase 1 Governança: createSource força status a_validar, bloqueia ativação não validada e protege auditoria em testes', async () => {
  assert.equal(isAutomatedTestRuntime(), true, 'Runner node --test deve ser detectado para bloquear escrita em produção');

  const svc = new SourceCatalogService();
  const created = await svc.createSource({
    name: 'Portal Municipal Teste',
    shortName: 'Portal Teste',
    status: SOURCE_STATUS.ATIVA, // tentativa de forçar ativo deve ser ignorada
    isActive: true,
    uf: 'PE',
    priority: 'P2'
  });

  assert.equal(created.status, SOURCE_STATUS.A_VALIDAR);
  assert.equal(created.isActive, false);

  await assert.rejects(
    () => svc.updateSourceStatus(created.id, SOURCE_STATUS.ATIVA),
    /não possui adaptador oficial validado/
  );

  const paused = await svc.updateSourceStatus(created.id, SOURCE_STATUS.DISPONIVEL_MANUALMENTE, 'Validado manualmente');
  assert.equal(paused.status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
  assert.equal(paused.isActive, false);
});

test('Fase 1 Compradores: homologação independente por empresa (Excelência x Veeluen), acompanhamento e histórico de contatos', async () => {
  const bSvc = new BuyerCatalogService();
  const updatedExc = await bSvc.updateCompanyHomologation('buyer-compesa', 'excelencia-ambiental', 'homologado');
  assert.equal(updatedExc.supplierStatusByCompany['excelencia-ambiental'], 'homologado');
  assert.equal(updatedExc.supplierStatusByCompany['veeluen-solutions'], 'alvo_identificado');

  const tracked = await bSvc.updateCommercialTracking('buyer-compesa', {
    commercialOwner: 'Equipe Comercial NE',
    nextAction: 'Renovar cadastro anual de fornecedores'
  });
  assert.equal(tracked.commercialOwner, 'Equipe Comercial NE');
  assert.equal(tracked.nextAction, 'Renovar cadastro anual de fornecedores');

  const contact = await bSvc.addContactHistoryEntry('buyer-compesa', {
    channel: 'E-mail',
    summary: 'Enviada documentação técnica e CATs da Excelência'
  }, 'Analista Teste');
  assert.ok(contact.id.startsWith('cnt-'));
  assert.equal(bSvc.getBuyerById('buyer-compesa').contactHistory.length, 1);
});

// ============================================================================
// 2. PROVENIÊNCIA, CHAVE CANÔNICA E HASH DETERMINÍSTICO
// ============================================================================

test('Proveniência: buildCanonicalKey prioriza ID PNCP, depois CNPJ+ano+modalidade+número', () => {
  const keyPncp = buildCanonicalKey({
    id: 'opp-1',
    idPncp: '10571982000125-1-000042/2026',
    clientCnpj: '10.571.982/0001-25',
    number: 'PE 042/2026'
  });
  assert.equal(keyPncp, 'pncp:10571982000125-1-000042/2026');

  const keyCnpj = buildCanonicalKey({
    id: 'opp-2',
    clientCnpj: '10.571.982/0001-25',
    modality: 'Pregão Eletrônico',
    number: 'PE-015/2026',
    publishDate: '12/11/2026'
  });
  assert.equal(keyCnpj, 'cnpj:10571982000125:2026:pregao-eletronico:pe-015-2026');

  const keyOrg = buildCanonicalKey({
    id: 'opp-3',
    client: 'COMPESA Pernambuco',
    state: 'PE',
    number: 'LI-99/2026',
    publishDate: '2026-11-20'
  });
  assert.equal(keyOrg, 'org:compesa-pernambuco:pe:2026:li-99-2026');
});

test('Proveniência: computePayloadHash gera SHA-256 idêntico independente da ordem das chaves', async () => {
  const h1 = await computePayloadHash({ b: 2, a: 'COMPESA', nested: { z: true, x: 1 } });
  const h2 = await computePayloadHash({ nested: { x: 1, z: true }, a: 'COMPESA', b: 2 });
  const h3 = await computePayloadHash({ nested: { x: 2, z: true }, a: 'COMPESA', b: 2 });

  assert.ok(h1.startsWith('sha256:'));
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('Proveniência: detectValueStatus nunca inventa valor e diferencia sigiloso / não informado / estimado', () => {
  assert.equal(detectValueStatus({ estimatedValue: 'Orçamento Sigiloso' }), VALUE_STATUS.SIGILOSO);
  assert.equal(detectValueStatus({ estimatedValue: 'Ver no Edital Oficial' }), VALUE_STATUS.NAO_INFORMADO);
  assert.equal(detectValueStatus({ estimatedValue: 'R$ 0,00' }), VALUE_STATUS.NAO_INFORMADO);
  assert.equal(detectValueStatus({ estimatedValue: 'R$ 485.000,00' }), VALUE_STATUS.ESTIMADO);
});

test('Proveniência: buildOpportunitySourceRecord + deduplicateProvenanceBatch eliminam duplicatas', async () => {
  const recV1 = await buildOpportunitySourceRecord(
    { id: 'opp-10', idPncp: 'PNCP-ABC', number: '01/2026', client: 'COMPESA', publishDate: '20/11/2026' },
    'source-pncp',
    { versionNumber: 1 }
  );
  const recV2 = await buildOpportunitySourceRecord(
    { id: 'opp-10', idPncp: 'PNCP-ABC', number: '01/2026', client: 'COMPESA', publishDate: '20/11/2026' },
    'source-pncp',
    { versionNumber: 2 }
  );

  const deduped = deduplicateProvenanceBatch([recV1, recV2]);
  assert.equal(deduped.length, 1);
  assert.equal(deduped[0].version_number, 2);
  assert.equal(deduped[0].published_at, '2026-11-20T00:00:00.000Z');
});

// ============================================================================
// 3. CONTRATO DE ADAPTADORES E RESILIÊNCIA (TIMEOUT, 429, 5XX, LOCK, VAZIO)
// ============================================================================

test('Contrato de adaptador rejeita objeto incompleto sem executar coleta', async () => {
  const check = validateAdapterContract({ sourceId: 'source-teste', discover: async () => [] });
  assert.equal(check.valid, false);
  assert.ok(check.errors.length >= 2);

  const run = await executeAdapterRun('source-teste', { sourceId: 'source-teste' });
  assert.equal(run.status, 'failed');
  assert.equal(run.errorCode, 'INVALID_ADAPTER_CONTRACT');
  assert.equal(run.attempts, 0);
});

test('Runner resiliente trata HTTP 429 respeitando Retry-After e conclui com sucesso na tentativa seguinte', async () => {
  let calls = 0;
  const sleeps = [];

  const mockAdapter = {
    sourceId: 'source-mock-429',
    healthCheck: async () => ({ ok: true }),
    fetchDetails: async (id) => ({ id }),
    discover: async () => {
      calls += 1;
      if (calls === 1) {
        const err = new Error('Too Many Requests');
        err.status = 429;
        err.headers = { 'Retry-After': '2' };
        throw err;
      }
      return {
        items: [{ externalId: 'A1' }, { externalId: 'A2' }],
        nextCursor: 'page-2',
        stats: { totalRead: 2, newCount: 2 }
      };
    }
  };

  const run = await executeAdapterRun('source-mock-429', mockAdapter, {
    triggerType: 'test',
    maxAttempts: 3,
    sleepFn: async (ms) => {
      sleeps.push(ms);
    }
  });

  assert.equal(run.status, 'success');
  assert.equal(run.attempts, 2);
  assert.deepEqual(sleeps, [2000]);
  assert.equal(run.totalRead, 2);
  assert.equal(run.cursorOut, 'page-2');
});

test('Runner resiliente aplica backoff em HTTP 500 e falha imediatamente em HTTP 403 (sem retry)', async () => {
  let calls500 = 0;
  const sleeps500 = [];
  const adapter500 = {
    sourceId: 'source-mock-500',
    healthCheck: async () => ({ ok: false }),
    fetchDetails: async () => null,
    discover: async () => {
      calls500 += 1;
      const err = new Error('Internal Server Error');
      err.status = 500;
      throw err;
    }
  };

  const run500 = await executeAdapterRun('source-mock-500', adapter500, {
    triggerType: 'test',
    maxAttempts: 3,
    baseDelayMs: 100,
    jitterFactor: 0,
    sleepFn: async (ms) => sleeps500.push(ms)
  });

  assert.equal(run500.status, 'failed');
  assert.equal(run500.attempts, 3);
  assert.equal(run500.errorCode, '500');
  assert.deepEqual(sleeps500, [100, 200]);

  let calls403 = 0;
  const adapter403 = {
    sourceId: 'source-mock-403',
    healthCheck: async () => ({ ok: false }),
    fetchDetails: async () => null,
    discover: async () => {
      calls403 += 1;
      const err = new Error('Forbidden');
      err.status = 403;
      throw err;
    }
  };

  const run403 = await executeAdapterRun('source-mock-403', adapter403, {
    triggerType: 'test',
    maxAttempts: 3,
    sleepFn: async () => { }
  });

  assert.equal(run403.status, 'failed');
  assert.equal(calls403, 1);
  assert.equal(run403.errorCode, '403');
});

test('Runner resiliente trata timeout, resposta vazia válida e contenção de lock por fonte', async () => {
  // 1. Timeout
  const slowAdapter = {
    sourceId: 'source-mock-timeout',
    healthCheck: async () => ({ ok: true }),
    fetchDetails: async () => null,
    discover: () => new Promise((resolve) => setTimeout(() => resolve([]), 300))
  };

  const timeoutRun = await executeAdapterRun('source-mock-timeout', slowAdapter, {
    triggerType: 'test',
    timeoutMs: 25,
    maxAttempts: 1
  });
  assert.equal(timeoutRun.status, 'failed');
  assert.equal(timeoutRun.errorCode, 'TIMEOUT');

  // 2. Resposta vazia válida
  const emptyAdapter = {
    sourceId: 'source-mock-empty',
    healthCheck: async () => ({ ok: true }),
    fetchDetails: async () => null,
    discover: async () => ({ items: [], nextCursor: '2026-11-28' })
  };

  const emptyRun = await executeAdapterRun('source-mock-empty', emptyAdapter, { triggerType: 'test' });
  assert.equal(emptyRun.status, 'success');
  assert.equal(emptyRun.totalRead, 0);
  assert.equal(emptyRun.cursorOut, '2026-11-28');

  // 3. Contenção de lock concorrente na mesma fonte
  let releaseFirst;
  const lockAdapter = {
    sourceId: 'source-mock-lock',
    healthCheck: async () => ({ ok: true }),
    fetchDetails: async () => null,
    discover: () => new Promise((resolve) => {
      releaseFirst = () => resolve({ items: [{ id: 1 }] });
    })
  };

  const firstPromise = executeAdapterRun('source-mock-lock', lockAdapter, { triggerType: 'test', timeoutMs: 2000 });
  const secondRun = await executeAdapterRun('source-mock-lock', lockAdapter, { triggerType: 'test', timeoutMs: 2000 });
  releaseFirst();
  const firstRun = await firstPromise;

  assert.equal(secondRun.status, 'skipped');
  assert.equal(secondRun.errorCode, 'LOCK_CONTENTION');
  assert.equal(firstRun.status, 'success');
});

test('Utilitários de Retry-After e backoff exponencial', () => {
  assert.equal(parseRetryAfterMs('5'), 5000);
  assert.equal(parseRetryAfterMs(null), null);
  assert.equal(computeBackoffDelayMs(1, { baseDelayMs: 200, jitterFactor: 0 }), 200);
  assert.equal(computeBackoffDelayMs(3, { baseDelayMs: 200, jitterFactor: 0 }), 800);
});

// ============================================================================
// 4. FEATURE FLAGS E REGRESSÃO DOS MÓDULOS EXISTENTES
// ============================================================================

test('Feature Flags: padrões seguros das Fases 1 a 6 (browserHeavyWorkers=false, v2CommercialPipeline=false, demais módulos V2=true)', () => {
  const flags = getFeatureFlags();
  assert.equal(DEFAULT_FEATURE_FLAGS.v2SourceCatalog, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.browserHeavyWorkers, false);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2DirectPublicAdapters, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2QualificationEngine, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2FutureRadar, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2PrivateProcurement, true);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2CommercialPipeline, false);
  assert.equal(DEFAULT_FEATURE_FLAGS.v2DocumentVault, false);
  assert.equal(flags.v2SourceCatalog, true);
  assert.equal(flags.browserHeavyWorkers, false);
  assert.equal(flags.v2CommercialPipeline, false);
  assert.equal(flags.v2DocumentVault, false);
  assert.equal(flags.v2SupabaseAuth, false);
  assert.equal(flags.v2SupabaseAuthStrict, false);
  assert.equal(isFeatureEnabled('v2DirectPublicAdapters'), true);
  assert.equal(isFeatureEnabled('v2QualificationEngine'), true);
  assert.equal(isFeatureEnabled('v2FutureRadar'), true);
  assert.equal(isFeatureEnabled('v2PrivateProcurement'), true);
  assert.equal(isFeatureEnabled('v2CommercialPipeline'), false);
  assert.equal(isFeatureEnabled('v2DocumentVault'), false);
  assert.equal(isFeatureEnabled('v2SupabaseAuth'), false);
  assert.equal(isFeatureEnabled('v2SupabaseAuthStrict'), false);
});

test('Regressão: Filtro por Estado (UF) e Região continua íntegro', () => {
  const sample = [
    { id: '1', state: 'PE', location: 'Recife - PE' },
    { id: '2', state: '', location: 'Salvador - BA' },
    { id: '3', state: 'SP', location: 'São Paulo - SP' }
  ];

  assert.equal(resolveItemUf(sample[0]), 'PE');
  assert.equal(resolveItemUf(sample[1]), 'BA');
  assert.equal(matchesStateFilter(sample[0], 'PE'), true);
  assert.equal(matchesStateFilter(sample[1], 'REGIAO:NORDESTE'), true);
  assert.equal(matchesStateFilter(sample[2], 'REGIAO:NORDESTE'), false);

  const counts = buildStateCounts(sample);
  assert.equal(counts.byUf.PE, 1);
  assert.equal(counts.byRegion.NORDESTE, 2);
  assert.equal(counts.byRegion.SUDESTE, 1);
});

test('Regressão: RBAC e segregação entre Excelência Ambiental e Veeluen Solutions permanecem íntegros', () => {
  const adminPerms = getUserPermissions({ role: 'ADMIN', companyScope: 'ALL' });
  assert.equal(adminPerms.canManageAccess, true);
  assert.equal(adminPerms.canViewAuditLogs, true);
  assert.equal(adminPerms.canManagePortals, true);

  const analistaExc = getUserPermissions({ role: 'ANALISTA', companyScope: 'excelencia-ambiental' });
  assert.equal(analistaExc.canManageAccess, false);
  assert.equal(analistaExc.canViewAuditLogs, false);
  assert.equal(analistaExc.lockedCompanyScope, 'excelencia-ambiental');
  assert.equal(analistaExc.canSwitchCompanyScope, false);

  const vis = getUserPermissions({ role: 'VISUALIZADOR', companyScope: 'veeluen-solutions' });
  assert.equal(vis.canDecideOpportunities, false);
  assert.equal(vis.canSyncPortals, false);

  assert.equal(
    matchesCompanyScope({ recommendedCompany: 'Excelência Ambiental' }, 'excelencia-ambiental'),
    true
  );
  assert.equal(
    matchesCompanyScope({ recommendedCompany: 'Veeluen Solutions' }, 'excelencia-ambiental'),
    false
  );
});

test('Regressão: Regra de descarte em OpportunityRepository preserva decisões humanas', () => {
  assert.equal(OpportunityRepository.isDiscardedItem({ decision: 'NO-GO' }), true);
  assert.equal(OpportunityRepository.isDiscardedItem({ status: 'Descartada' }), true);
  assert.equal(OpportunityRepository.isDiscardedItem({ status: 'No-Go' }), true);
  assert.equal(OpportunityRepository.isDiscardedItem({ canonicalStatus: 'CANCELLED' }), true);
  assert.equal(OpportunityRepository.isDiscardedItem({ status: 'Nova', decision: null }), false);
});

test('Migração localStorage Fontes V2: promove cache antigo (Ativos 4 / A validar 4 / sem TCE-PI, TCM-BA e Querido Diário) para catálogo auditado (8 ativas, 0 a_validar, 28 manuais, 1 pausada) preservando override manual', () => {
  const svc = new SourceCatalogService();
  // Simula cache antigo pré-Onda 3/4/5 (ainda sem source-tce-pi, source-tcm-ba e source-querido-diario)
  const staleCache = CANONICAL_V2_SOURCES.filter(
    (s) => !['source-tce-pi', 'source-tcm-ba', 'source-querido-diario'].includes(s.id)
  ).map((s) => {
    if (s.id === 'source-portal-estadual-pb') {
      // Simula navegador que já tinha promovido status/termsCheckedAt mas manteve sourceType antigo ('public_portal')
      return {
        ...s,
        sourceType: 'public_portal'
      };
    }
    if (s.id === 'source-tce-ce') {
      return {
        ...s,
        status: SOURCE_STATUS.DISPONIVEL_MANUALMENTE,
        isActive: false,
        termsCheckedAt: null,
        lastSuccessAt: '2026-12-06T12:00:00Z'
      };
    }
    if (['source-nimbi', 'source-websupply', 'source-bionexo', 'source-oracle-supplier'].includes(s.id)) {
      return {
        ...s,
        status: SOURCE_STATUS.A_VALIDAR,
        isActive: false,
        termsCheckedAt: null
      };
    }
    if (s.id === 'source-ariba') {
      // Simula override manual do gestor DEPOIS da auditoria
      return {
        ...s,
        status: SOURCE_STATUS.PAUSADA,
        isActive: false,
        updatedAt: '2026-12-20T10:00:00Z',
        metadata: { userStatusOverride: true }
      };
    }
    return { ...s };
  });

  const migrated = svc.mergeWithCanonicalSeed(staleCache);
  const byId = new Map(migrated.map((s) => [s.id, s]));

  assert.equal(byId.get('source-portal-estadual-pb').sourceType, 'public_api', 'Deve corrigir badge de Compras PB para API Pública Oficial');
  assert.equal(byId.get('source-tce-ce').status, SOURCE_STATUS.ATIVA);
  assert.equal(byId.get('source-tce-ce').isActive, true);
  assert.equal(byId.get('source-tce-ce').lastSuccessAt, '2026-12-06T12:00:00Z', 'Deve preservar histórico operacional');
  assert.equal(byId.get('source-tce-pi').status, SOURCE_STATUS.ATIVA, 'Nova fonte oficial TCE-PI deve ser adicionada automaticamente como ativa');
  assert.equal(byId.get('source-tce-pi').isActive, true);
  assert.equal(byId.get('source-tcm-ba').status, SOURCE_STATUS.ATIVA, 'Nova fonte oficial TCM-BA deve ser adicionada automaticamente como ativa');
  assert.equal(byId.get('source-tcm-ba').isActive, true);
  assert.equal(byId.get('source-querido-diario').status, SOURCE_STATUS.ATIVA, 'Nova fonte oficial Querido Diário deve ser adicionada automaticamente como ativa');
  assert.equal(byId.get('source-querido-diario').isActive, true);
  assert.equal(byId.get('source-nimbi').status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
  assert.equal(byId.get('source-websupply').status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
  assert.equal(byId.get('source-oracle-supplier').status, SOURCE_STATUS.DISPONIVEL_MANUALMENTE);
  assert.equal(byId.get('source-bionexo').status, SOURCE_STATUS.PAUSADA);
  assert.equal(byId.get('source-ariba').status, SOURCE_STATUS.PAUSADA, 'Override manual posterior à auditoria deve ser preservado');

  // Em cache antigo sem overrides manuais, contadores fecham exatamente em 8 / 0 / 28 / 1
  const cleanStale = staleCache.filter((s) => s.id !== 'source-ariba');
  svc.sources = svc.mergeWithCanonicalSeed(cleanStale);
  const cov = svc.getCoverageMetrics();
  assert.equal(cov.total, 37);
  assert.equal(cov.active, 8);
  assert.equal(cov.toValidate, 0);
  assert.equal(cov.manual, 28);
  assert.equal(cov.paused, 1);
});

test('Migração localStorage Compradores V2: enriquece URLs, vínculos de fontes e notas auditadas preservando homologação e edições humanas', () => {
  const svc = new BuyerCatalogService();
  const staleBuyers = CANONICAL_V2_BUYERS.map((b) => {
    if (b.id === 'buyer-petribu') {
      return {
        ...b,
        officialUrl: '',
        supplierPortalUrl: '',
        notes: 'Nota antiga pré-auditoria',
        supplierStatus: 'homologado',
        supplierStatusByCompany: {
          'excelencia-ambiental': 'homologado',
          'veeluen-solutions': 'documentos_enviados'
        },
        commercialOwner: 'Carlos Comercial',
        contactHistory: [{ id: 'c1', summary: 'Contato inicial feito' }]
      };
    }
    if (b.id === 'buyer-porto-pecem') {
      return {
        ...b,
        linkedSourceIds: ['source-pncp']
      };
    }
    if (b.id === 'buyer-raizen') {
      return {
        ...b,
        officialUrl: 'https://portal-custom.raizen.com.br/',
        supplierPortalUrl: 'https://portal-custom.raizen.com.br/',
        notes: 'Nota manual da equipe comercial',
        metadata: { userEditedPortalUrl: true, userEditedNotes: true }
      };
    }
    return { ...b };
  });

  const migrated = svc.mergeWithSeed(staleBuyers);
  const byId = new Map(migrated.map((b) => [b.id, b]));

  const petribu = byId.get('buyer-petribu');
  assert.equal(petribu.officialUrl, 'https://www.petribu.com.br/sejaumfornecedor');
  assert.equal(petribu.supplierPortalUrl, 'https://www.petribu.com.br/sejaumfornecedor');
  assert.match(petribu.notes, /Auditado em/i);
  assert.equal(petribu.supplierStatusByCompany['excelencia-ambiental'], 'homologado');
  assert.equal(petribu.commercialOwner, 'Carlos Comercial');
  assert.equal(petribu.contactHistory.length, 1);

  const pecem = byId.get('buyer-porto-pecem');
  assert.ok(pecem.linkedSourceIds.includes('source-tce-ce'), 'Deve incluir novos vínculos oficiais de fonte (TCE-CE)');
  assert.ok(pecem.linkedSourceIds.includes('source-pncp'), 'Deve preservar vínculos anteriores');

  const raizen = byId.get('buyer-raizen');
  assert.equal(raizen.supplierPortalUrl, 'https://portal-custom.raizen.com.br/', 'Deve preservar URL editada manualmente');
  assert.equal(raizen.notes, 'Nota manual da equipe comercial', 'Deve preservar nota editada manualmente');
});
