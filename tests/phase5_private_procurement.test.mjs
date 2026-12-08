/**
 * VELLIA LICITAÇÕES V2 — TESTES AUTOMATIZADOS DA FASE 5 (COMPRAS PRIVADAS & HOMOLOGAÇÃO POR EMPRESA)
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
  MAX_AUTHORIZED_EMAIL_BYTES,
  redactSensitiveMessageLines,
  extractTextFromEml,
  parseAuthorizedInviteMessage,
  PrivateProcurementService
} from '../src/services/v2/privateProcurementService.js';
import { VALUE_STATUS } from '../src/services/v2/v2CatalogModels.js';

test('Política de Segurança V2 Seção 5: bloqueia toda automação restrita em portais privados e valida URLs (anti-SSRF)', () => {
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutomatedLogin, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowCaptchaOrMfaBypass, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutoBidOrProposal, false);
  assert.equal(PRIVATE_SECURITY_POLICY.allowAutoDocumentSubmission, false);
  assert.equal(PRIVATE_SECURITY_POLICY.requireExplicitConsentForMessageImport, true);

  assert.equal(CANONICAL_PRIVATE_PLATFORMS.length, 7);
  for (const plat of CANONICAL_PRIVATE_PLATFORMS) {
    assert.equal(plat.automationAllowed, false, `Plataforma ${plat.id} não pode permitir automação`);
    assert.notEqual(plat.status, 'ativa');
    assert.notEqual(plat.status, 'a_validar', `Plataforma ${plat.id} já foi auditada e não deve permanecer a_validar`);
  }
  assert.equal(CANONICAL_PRIVATE_PLATFORMS.find((p) => p.id === 'plat-websupply')?.status, 'disponivel_manualmente');
  assert.equal(CANONICAL_PRIVATE_PLATFORMS.find((p) => p.id === 'plat-bionexo')?.status, 'pausada');

  const svc = new PrivateProcurementService();

  // Proíbe criar ou atualizar plataforma privada com automação ou status 'ativa'
  assert.throws(
    () => svc.createPlatform({ name: 'Portal Teste', entryDomain: 'teste.com.br', automationAllowed: true }),
    /automação restrita é proibida/i
  );
  assert.throws(
    () => svc.createPlatform({ name: 'Portal Teste', entryDomain: 'teste.com.br', status: 'ativa' }),
    /não podem ser ativadas/i
  );
  assert.throws(
    () => svc.updatePlatformStatus('plat-ariba', 'ativa'),
    /inválido/i
  );

  // Cadastro válido de nova plataforma B2B (sempre automationAllowed = false)
  const sertras = svc.createPlatform(
    {
      name: 'Sertras Fornecedores',
      entryDomain: 'https://compradores.sertras.com/brk-ambiental',
      priority: 'P1',
      status: 'disponivel_manualmente',
      buyerReferences: 'BRK Ambiental'
    },
    'Analista Comercial'
  );
  assert.equal(sertras.automationAllowed, false);
  assert.equal(sertras.entryDomain, 'compradores.sertras.com');
  assert.equal(svc.listPlatforms().length, 8);

  // Bloqueia URLs inseguras (SSRF/XSS) em cadastro de conta-alvo
  assert.throws(
    () => svc.createTargetAccount({ tradeName: 'Alvo SSRF', officialSupplierUrl: 'http://127.0.0.1:8080/login' }),
    /política de segurança/i
  );
  assert.throws(
    () => svc.createTargetAccount({ tradeName: 'Alvo XSS', officialSiteUrl: 'javascript:alert(1)' }),
    /política de segurança/i
  );
});

test('Inicialização limpa: 45 alvos estratégicos (Seções 3 e 4) marcados como isTargetOnly e ZERO convites fictícios', () => {
  const svc = new PrivateProcurementService();
  const accounts = svc.listTargetAccounts();
  const invites = svc.listInvitations();

  assert.equal(CANONICAL_PRIVATE_TARGETS.length, 45);
  assert.equal(accounts.length, 45);
  assert.equal(invites.length, 0, 'Não pode haver convites fictícios na inicialização');

  // Verifica cobertura dos novos compradores estratégicos privados/industriais da Spec V2
  const mustExistIds = [
    'tgt-aguas-do-brasil',
    'tgt-ambiental-ceara',
    'tgt-aguas-do-rio',
    'tgt-aguas-de-teresina',
    'tgt-aguas-de-manaus',
    'tgt-axia-energia',
    'tgt-nts',
    'tgt-tbg',
    'tgt-equatorial',
    'tgt-energisa',
    'tgt-votorantim-cimentos',
    'tgt-cimento-nacional',
    'tgt-dexco',
    'tgt-pepsico',
    'tgt-grupo-petropolis',
    'tgt-sao-martinho',
    'tgt-tercio-wanderley',
    'tgt-usina-sao-jose'
  ];
  for (const id of mustExistIds) {
    assert.ok(accounts.some((a) => a.id === id), `Comprador estratégico ausente: ${id}`);
  }

  for (const acc of accounts) {
    assert.equal(acc.isTargetOnly, true);
    assert.equal(acc.supplierStatus, PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO);
    assert.equal(acc.supplierStatusByCompany['excelencia-ambiental'], PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO);
    assert.equal(acc.supplierStatusByCompany['veeluen-solutions'], PRIVATE_SUPPLIER_STATUS.ALVO_IDENTIFICADO);
    assert.equal(acc.channelConfirmed, false);
  }

  // Verifica portais de fornecedores auditados ao vivo em 07/12/2026 e que alvos sem portal aberto/WAF mantêm officialSupplierUrl = null
  const verifiedSupplierTargets = [
    ['tgt-aguas-sertao', 'https://www.aguasdosertao.com/seja-nosso-fornecedor'],
    ['tgt-copergas', 'https://copergas.com.br/atendimento/fornecedores/'],
    ['tgt-stellantis', 'https://esupplierconnect.com/'],
    ['tgt-ambev', 'https://connect.ambev.com.br/'],
    ['tgt-tecon-suape', 'https://www.teconsuape.com/portalservicos/'],
    ['tgt-aena', 'https://centralhub.aenabrasil.com.br/'],
    ['tgt-petribu', 'https://www.petribu.com.br/sejaumfornecedor'],
    ['tgt-usina-sao-jose', 'https://www.saojoseagroindustrial.com.br/portal-do-fornecedor'],
    ['tgt-gs-inima', 'https://www.gsinimabrasil.com.br/portal-do-fornecedor'],
    ['tgt-axia-energia', 'https://axia.com.br/negocios/fornecedores'],
    ['tgt-nts', 'https://www.ntsbrasil.com/seja-nossoa-fornecedora/'],
    ['tgt-tbg', 'https://www.tbg.com.br/regras-de-contratacao-para-fornecedores'],
    ['tgt-equatorial', 'https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR'],
    ['tgt-energisa', 'https://www.energisa.com.br/fornecedores'],
    ['tgt-suzano', 'https://www.suzano.com.br/fornecedores'],
    ['tgt-dexco', 'https://www.dex.co/fornecedores/'],
    ['tgt-raizen', 'https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores']
  ];
  for (const [id, expectedUrl] of verifiedSupplierTargets) {
    const acc = accounts.find((a) => a.id === id);
    assert.ok(acc, `Alvo auditado ausente: ${id}`);
    assert.equal(acc.officialSupplierUrl, expectedUrl);
  }

  // Alvos sem portal aberto de autocadastro ou protegidos por WAF mantêm officialSupplierUrl = null (zero URLs inventadas)
  for (const nullId of ['tgt-pepsico', 'tgt-verde-alagoas', 'tgt-heineken', 'tgt-coruripe', 'tgt-votorantim-cimentos', 'tgt-wilson-sons']) {
    const acc = accounts.find((a) => a.id === nullId);
    assert.ok(acc);
    assert.equal(acc.officialSupplierUrl, null, `${nullId} deve manter officialSupplierUrl=null sem portal público confirmado`);
  }
});

test('Homologação independente por empresa (Excelência × Veeluen), ficha completa, unidades e histórico de contatos', () => {
  const svc = new PrivateProcurementService();

  // Evolui Excelência para homologado na Braskem e Veeluen para documentos_enviados (totalmente independentes!)
  svc.updateCompanyHomologation('tgt-braskem', 'excelencia-ambiental', PRIVATE_SUPPLIER_STATUS.HOMOLOGADO, {
    channelConfirmed: true
  });
  const braskem = svc.updateCompanyHomologation('tgt-braskem', 'veeluen-solutions', PRIVATE_SUPPLIER_STATUS.DOCUMENTOS_ENVIADOS);

  assert.equal(braskem.supplierStatusByCompany['excelencia-ambiental'], 'homologado');
  assert.equal(braskem.supplierStatusByCompany['veeluen-solutions'], 'documentos_enviados');
  assert.equal(braskem.supplierStatus, 'homologado');
  assert.equal(braskem.channelConfirmed, true);

  // Métricas por escopo de empresa refletem a separação real
  assert.equal(svc.getMetrics('excelencia-ambiental').homologatedCount, 1);
  assert.equal(svc.getMetrics('veeluen-solutions').homologatedCount, 0);
  assert.equal(svc.getMetrics('veeluen-solutions').inHomologationCount, 1);

  // Atualiza ficha completa, adiciona/remove unidade e registra histórico de contatos
  const edited = svc.updateTargetAccount(
    'tgt-braskem',
    {
      cnpj: '42.150.391/0001-70',
      commercialOwner: 'Ana Comercial',
      nextAction: 'Aguardar aprovação técnica da Veeluen no Coupa'
    },
    'Ana Comercial'
  );
  assert.equal(edited.cnpj, '42150391000170');
  assert.equal(edited.commercialOwner, 'Ana Comercial');

  svc.addTargetUnit('tgt-braskem', 'Unidade Triunfo (RS)');
  assert.ok(svc.listTargetAccounts().find((a) => a.id === 'tgt-braskem').units.includes('Unidade Triunfo (RS)'));
  svc.removeTargetUnit('tgt-braskem', 'Unidade Triunfo (RS)');
  assert.equal(svc.listTargetAccounts().find((a) => a.id === 'tgt-braskem').units.includes('Unidade Triunfo (RS)'), false);

  const withContact = svc.addContactHistory(
    'tgt-braskem',
    {
      date: '2026-12-01',
      channel: 'Portal',
      contactName: 'Suprimentos Camaçari',
      summary: 'Documentação ISO 17025 e certidões negativas da Excelência aprovadas.'
    },
    'Ana Comercial'
  );
  assert.equal(withContact.contactHistory.length, 1);
  assert.equal(withContact.contactHistory[0].channel, 'Portal');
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

  const won = svc.updateInviteStage(inv.id, PRIVATE_INVITE_STATUS.GANHA);
  assert.equal(won.valueStatus, VALUE_STATUS.CONTRATADO);

  // Confirma que status da conta-alvo permanece independente
  const reloadedAcc = svc.listTargetAccounts().find((a) => a.id === acc.id);
  assert.equal(reloadedAcc.supplierStatus, 'homologado');

  const metrics = svc.getMetrics();
  assert.equal(metrics.homologatedCount, 1);
  assert.equal(metrics.totalInvitations, 1);
  assert.equal(metrics.activeInvitesCount, 0);
});

test('Importação de e-mail autorizado (.eml e texto): exige consentimento, neutraliza HTML/XSS e redige credenciais e tokens de URL', () => {
  const sampleEmail = [
    'De: compras@braskem.com.br',
    'Assunto: Convite Coupa RFQ-2026-5091 - Monitoramento de qualidade do ar e emissões',
    'Prezado fornecedor, convidamos para cotação de monitoramento de emissões atmosféricas e qualidade do ar em Camaçari.',
    'Link do evento: https://supplier.coupa.com/event/5091?access_token=SECRET_MAGIC_999&sig=ABCDEF123',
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

  // 2. Sanitização remove 4 linhas sensíveis e redige query-string tokens de links mágicos
  const { sanitizedText, redactedCount, redactedTokensCount } = redactSensitiveMessageLines(sampleEmail);
  assert.equal(redactedCount, 4);
  assert.equal(redactedTokensCount, 2);
  assert.equal(sanitizedText.includes('S3nh4SuperSecreta'), false);
  assert.equal(sanitizedText.includes('Bearer'), false);
  assert.equal(sanitizedText.includes('session_id'), false);
  assert.equal(sanitizedText.includes('tok_live_99999'), false);
  assert.equal(sanitizedText.includes('SECRET_MAGIC_999'), false);
  assert.equal(sanitizedText.includes('ABCDEF123'), false);

  // 3. Com consentimento expresso importa somente campos mínimos e auto-sugere conta Braskem
  const imported = svc.importAuthorizedInviteMessage(
    {
      rawMessage: sampleEmail,
      consentConfirmed: true
    },
    'Analista Comercial'
  );

  assert.equal(imported.importSource, 'authorized_email_import');
  assert.equal(imported.consentRecorded, true);
  assert.equal(imported.targetAccountId, 'tgt-braskem');
  assert.equal(imported.buyerName, 'Braskem');
  assert.equal(imported.externalRfqCode, 'RFQ-2026-5091');
  assert.equal(imported.deadlineAt, '2026-12-20');
  assert.equal(imported.platformId, 'plat-coupa');
  assert.equal(imported.senderDomain, 'braskem.com.br');
  assert.equal(imported.object.includes('S3nh4SuperSecreta'), false);
  assert.equal(imported.object.includes('SECRET_MAGIC_999'), false);
  assert.match(imported.notes, /4 linha\(s\) sensível\(is\) omitida\(s\)/i);

  // 4. Parse de arquivo .eml MIME com HTML e tentativa de script XSS
  const rawEml = [
    'MIME-Version: 1.0',
    'From: Suprimentos Gerdau <suprimentos@gerdau.com.br>',
    'Subject: Convite SAP Ariba RFP-2026-774 - Amostragem Isocinetica Aconorte',
    'Content-Type: text/html; charset=UTF-8',
    '',
    '<html><body><script>alert("xss")</script><p>Convidamos para cotacao de amostragem isocinetica em chamines industriais. Prazo: 2026-12-28.</p><p>Codigo de verificacao: 998877</p></body></html>'
  ].join('\r\n');

  const extracted = extractTextFromEml(rawEml);
  assert.equal(extracted.includes('<script>'), false);

  const importedEml = svc.importAuthorizedInviteMessage(
    {
      rawMessage: rawEml,
      isEml: true,
      consentConfirmed: true
    },
    'Analista Comercial'
  );
  assert.equal(importedEml.targetAccountId, 'tgt-gerdau');
  assert.equal(importedEml.platformId, 'plat-ariba');
  assert.equal(importedEml.externalRfqCode, 'RFP-2026-774');
  assert.equal(importedEml.deadlineAt, '2026-12-28');
  assert.equal(importedEml.object.includes('alert'), false);

  // 5. Rejeita arquivo .eml acima do limite seguro (512 KB)
  assert.throws(
    () => extractTextFromEml('x'.repeat(MAX_AUTHORIZED_EMAIL_BYTES + 100)),
    /excede o limite seguro/i
  );
});

test('Migração localStorage Compras Privadas: promove plataformas auditadas e enriquece URLs dos alvos preservando homologação humana', () => {
  const svc = new PrivateProcurementService();

  // 1. Cache antigo de plataformas B2B ainda em a_validar
  const stalePlatforms = svc.listPlatforms().map((p) => {
    if (['plat-websupply', 'plat-nimbi', 'plat-bionexo', 'plat-oracle'].includes(p.id)) {
      return { ...p, status: 'a_validar', treatmentNotes: 'Placeholder antigo' };
    }
    return { ...p };
  });

  const migratedPlats = svc.mergePlatformsWithSeed(stalePlatforms);
  const platById = new Map(migratedPlats.map((p) => [p.id, p]));
  assert.equal(platById.get('plat-websupply').status, 'disponivel_manualmente');
  assert.equal(platById.get('plat-nimbi').status, 'disponivel_manualmente');
  assert.equal(platById.get('plat-oracle').status, 'disponivel_manualmente');
  assert.equal(platById.get('plat-bionexo').status, 'pausada');

  // 2. Cache antigo de contas-alvo sem URLs auditadas, mas com homologação humana registrada
  const staleAccounts = svc.listTargetAccounts().map((a) => {
    if (a.id === 'tgt-neoenergia') {
      return {
        ...a,
        officialSupplierUrl: null,
        officialSiteUrl: null,
        platformId: null,
        notes: 'Nota inicial antiga',
        supplierStatus: 'homologado',
        supplierStatusByCompany: {
          'excelencia-ambiental': 'homologado',
          'veeluen-solutions': 'cadastro_solicitado'
        },
        commercialOwner: 'Maria Comercial'
      };
    }
    return { ...a };
  });

  const migratedAccs = svc.mergeAccountsWithSeed(staleAccounts);
  const neoenergia = migratedAccs.find((a) => a.id === 'tgt-neoenergia');
  assert.ok(neoenergia.officialSupplierUrl && neoenergia.officialSupplierUrl.includes('neoenergia.com'), 'Deve enriquecer URL oficial auditada');
  assert.equal(neoenergia.platformId, 'plat-websupply');
  assert.equal(neoenergia.supplierStatusByCompany['excelencia-ambiental'], 'homologado', 'Deve preservar homologação humana');
  assert.equal(neoenergia.commercialOwner, 'Maria Comercial', 'Deve preservar responsável comercial');
});
