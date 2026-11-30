/**
 * VELLIA LICITAÇÕES V2 — TESTES AUTOMATIZADOS DA FASE 5 (COMPRAS PRIVADAS & HOMOLOGAÇÃO)
 * Executa isoladamente em memória (sem modificar produção).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRIVATE_SECURITY_POLICY,
  PRIVATE_SUPPLIER_STATUS,
  PRIVATE_INVITE_STATUS,
  CANONICAL_PRIVATE_PLATFORMS,
  CANONICAL_PRIVATE_TARGETS,
  redactSensitiveMessageLines,
  parseAuthorizedInviteMessage,
  PrivateProcurementService
} from '../src/services/v2/privateProcurementService.js';
import { VALUE_STATUS } from '../src/services/v2/v2CatalogModels.js';

test('Política de Segurança V2 Seção 5: bloqueia toda automação restrita em portais privados', () => {
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutomatedLogin, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowCaptchaOrMfaBypass, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutoBidOrProposal, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutoDocumentSubmission, false);
  assert.equal(PRIVATE_SECURITY_POLICY.requireExplicitConsentForMessageImport, true);

  assert.equal(CANONICAL_PRIVATE_PLATFORMS.length, 7);
  for (const plat of CANONICAL_PRIVATE_PLATFORMS) {
    assert.equal(plat.automationAllowed, false, `Plataforma ${plat.id} não pode permitir automação`);
    assert.notEqual(plat.status, 'ativa');
  }
});

test('Inicialização limpa: 27 alvos marcados estritamente como isTargetOnly e ZERO convites fictícios', () => {
  const svc = new PrivateProcurementService();
  const accounts = svc.listTargetAccounts();
  const invites = svc.listInvitations();

  assert.equal(CANONICAL_PRIVATE_TARGETS.length, 27);
  assert.equal(accounts.length, 27);
  assert.equal(invites.length, 0, 'Não pode haver convites fictícios na inicialização');

  for (const acc of accounts) {
    assert.equal(acc.isTargetOnly, true);
    assert.equal(acc.supplierStatus, PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO);
    assert.equal(acc.channelConfirmed, false);
  }

  // Verifica que alvos sem URL oficial na V2 mantêm officialSupplierUrl = null (zero URLs inventadas)
  const stellantis = accounts.find((a) => a.id === 'tgt-stellantis');
  assert.ok(stellantis);
  assert.equal(stellantis.officialSupplierUrl, null);
});

test('Separação rigorosa: status de homologação (fornecedor) vs etapa de convite/cotação', () => {
  const svc = new PrivateProcurementService();

  // 1. Cadastra alvo privado e adiciona unidade
  const acc = svc.createTargetAccount({
    tradeName: 'Usina Teste Industrial',
    economicGroup: 'Grupo Industrial Nordeste',
    segment: 'SUCROENERGIA',
    priority: 'P1',
    uf: 'PE',
    units: 'Unidade Ipojuca (PE)',
    platformId: 'plat-ariba'
  });
  assert.equal(acc.supplierStatus, PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO);
  assert.equal(acc.isTargetOnly, true);

  const withUnit = svc.addTargetUnit(acc.id, 'Unidade Escada (PE)');
  assert.deepEqual(withUnit.units, ['Unidade Ipojuca (PE)', 'Unidade Escada (PE)']);

  // 2. Evolui homologação (incluindo estado intervencao_necessaria)
  const needsHuman = svc.updateHomologationStatus(acc.id, PRIVATE_SUPPLIER_STATUS.INTERVENCAO_NECESSARIA, {
    nextAction: 'Validar certidão negativa manualmente no portal'
  });
  assert.equal(needsHuman.supplierStatus, 'intervencao_necessaria');

  const homologated = svc.updateHomologationStatus(acc.id, PRIVATE_SUPPLIER_STATUS.HOMOLOGADO, {
    channelConfirmed: true
  });
  assert.equal(homologated.supplierStatus, 'homologado');
  assert.equal(homologated.channelConfirmed, true);

  // 3. Registra convite manual e evolui etapa do convite sem alterar status de homologação
  const inv = svc.createManualInvite({
    targetAccountId: acc.id,
    buyerName: acc.tradeName,
    unitName: 'Unidade Ipojuca (PE)',
    platformId: 'plat-ariba',
    kind: 'COTACAO',
    externalRfqCode: 'RFQ-2026-881',
    companyId: 'excelencia-ambiental',
    object: 'Monitoramento de emissões atmosféricas em chaminés de caldeiras',
    deadlineAt: '2026-12-15',
    estimatedValue: '95.000,00'
  });
  assert.equal(inv.inviteStatus, PRIVATE_INVITE_STATUS.CONVITE_RECEBIDO);
  assert.equal(inv.valueStatus, VALUE_STATUS.ESTIMADO);
  assert.equal(inv.estimatedValue, 95000);

  const sent = svc.updateInviteStage(inv.id, PRIVATE_INVITE_STATUS.PROPOSTA_ENVIADA, {
    proposedValue: '91.500,00'
  });
  assert.equal(sent.inviteStatus, 'proposta_enviada');
  assert.equal(sent.proposedValue, 91500);
  assert.equal(sent.valueStatus, VALUE_STATUS.PROPOSTO);

  // Confirma que status da conta-alvo permanece independente
  const reloadedAcc = svc.listTargetAccounts().find((a) => a.id === acc.id);
  assert.equal(reloadedAcc.supplierStatus, 'homologado');

  const metrics = svc.getMetrics();
  assert.equal(metrics.homologatedCount, 1);
  assert.equal(metrics.totalInvitations, 1);
  assert.equal(metrics.activeInvitesCount, 1);
});

test('Importação de mensagem autorizada: exige consentimento expresso e redige linhas com credenciais/tokens', () => {
  const sampleEmail = [
    'De: compras@braskem.com.br',
    'Assunto: Convite Coupa RFQ-2026-5091 - Monitoramento de qualidade do ar e emissões',
    'Prezado fornecedor, convidamos para cotação de monitoramento de emissões atmosféricas e qualidade do ar em Camaçari.',
    'Prazo para envio da proposta: 20/12/2026.',
    'Senha temporária: S3nh4SuperSecreta!',
    'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.FAKE',
    'Cookie: session_id=abc123456',
    'Token de acesso: tok_live_99999'
  ].join('\n');

  // 1. Sem consentimento expresso deve recusar imediatamente
  assert.throws(
    () => parseAuthorizedInviteMessage(sampleEmail, { consentConfirmed: false }),
    /Consentimento expresso obrigatório/i
  );

  const svc = new PrivateProcurementService();
  assert.throws(
    () =>
      svc.importAuthorizedInviteMessage({
        rawMessage: sampleEmail,
        buyerName: 'Braskem',
        consentConfirmed: false
      }),
    /Consentimento expresso obrigatório/i
  );
  assert.equal(svc.listInvitations().length, 0);

  // 2. Sanitização remove 4 linhas sensíveis antes de extrair/salvar
  const { sanitizedText, redactedCount } = redactSensitiveMessageLines(sampleEmail);
  assert.equal(redactedCount, 4);
  assert.equal(sanitizedText.includes('S3nh4SuperSecreta'), false);
  assert.equal(sanitizedText.includes('Bearer'), false);
  assert.equal(sanitizedText.includes('session_id'), false);
  assert.equal(sanitizedText.includes('tok_live_99999'), false);

  // 3. Com consentimento expresso importa somente campos mínimos
  const imported = svc.importAuthorizedInviteMessage(
    {
      rawMessage: sampleEmail,
      buyerName: 'Braskem',
      targetAccountId: 'tgt-braskem',
      consentConfirmed: true
    },
    'Analista Comercial'
  );

  assert.equal(imported.importSource, 'authorized_email_import');
  assert.equal(imported.consentRecorded, true);
  assert.equal(imported.externalRfqCode, 'RFQ-2026-5091');
  assert.equal(imported.deadlineAt, '2026-12-20');
  assert.equal(imported.platformId, 'plat-coupa');
  assert.equal(imported.senderDomain, 'braskem.com.br');
  assert.equal(imported.object.includes('S3nh4SuperSecreta'), false);
  assert.equal(imported.object.includes('Bearer'), false);
  assert.match(imported.notes, /4 linha\(s\) sensível\(is\) omitida\(s\)/i);
});
