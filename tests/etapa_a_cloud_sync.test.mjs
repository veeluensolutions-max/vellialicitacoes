import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { FutureRadarService } from '../src/services/v2/futureRadarService.js';
import { FUTURE_ENTITY_TYPE } from '../src/services/v2/adapters/futureRadarAdapters.js';
import { PrivateProcurementService, PRIVATE_SUPPLIER_STATUS } from '../src/services/v2/privateProcurementService.js';
import { CommercialPipelineService } from '../src/services/v2/commercialPipelineService.js';
import { AlertCenterV2Service, V2_ALERT_RULES } from '../src/services/v2/alertCenterV2Service.js';

function createMockClient() {
  return {
    config: { url: 'https://mock-supabase.local' },
    isConfigured: () => true,
    getHeaders: (extra = {}) => ({
      apikey: 'mock-anon-key',
      Authorization: 'Bearer mock-anon-key',
      'Content-Type': 'application/json',
      ...extra
    })
  };
}

function makeJsonResponse(status, data) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async json() {
      return data;
    }
  };
}

test('FutureRadarService: fallback gracioso HTTP 404 -> migration_pending e hidratação + persistência HTTP 200 -> cloud_synced', async () => {
  const client = createMockClient();
  const svc = new FutureRadarService();
  svc.items = [];

  // 1) HTTP 404 (tabelas da Migração 004 ainda não aplicadas)
  const res404 = await svc.syncWithCloud({
    client,
    fetchImpl: async () => makeJsonResponse(404, { message: 'Not Found' })
  });
  assert.equal(res404.synced, false);
  assert.equal(res404.mode, 'migration_pending');
  assert.equal(svc.getCloudMode(), 'migration_pending');

  // 2) HTTP 200 (Migração 004 ativa)
  const calls = [];
  const res200 = await svc.syncWithCloud({
    client,
    fetchImpl: async (url, opts) => {
      calls.push({ url, method: opts.method });
      if (url.includes('/rest/v1/procurement_plans')) {
        return makeJsonResponse(200, [
          {
            id: 'PCA-2026-1',
            source_id: 'source-pncp',
            external_id: 'ext-pca-1',
            buyer_name: 'COMPESA',
            uf: 'PE',
            pca_year: 2026,
            object: 'Operação e manutenção de ETE',
            planned_date: '2026-12-20',
            estimated_value: 250000,
            value_status: 'estimado',
            lifecycle_status: 'previsto',
            company_ids: ['veeluen-solutions'],
            service_ids: ['srv-ete-operacao']
          }
        ]);
      }
      if (url.includes('/rest/v1/public_contracts')) {
        return makeJsonResponse(200, [
          {
            id: 'CTR-2026-1',
            source_id: 'source-pncp',
            external_id: 'ext-ctr-1',
            buyer_name: 'SUAPE',
            uf: 'PE',
            object: 'Monitoramento de emissões atmosféricas',
            end_date: '2027-02-15',
            current_value: 180000,
            value_status: 'contratado',
            lifecycle_status: 'previsto',
            company_ids: ['excelencia-ambiental'],
            service_ids: ['srv-isocinetica']
          }
        ]);
      }
      return makeJsonResponse(200, []);
    }
  });

  assert.equal(res200.synced, true);
  assert.equal(res200.mode, 'cloud_synced');
  assert.equal(svc.getCloudMode(), 'cloud_synced');
  assert.equal(svc.listItems().length, 2);

  // 3) Verifica _mapItemToCloud sanitizando sourceId='manual' -> source_id=null (FK segura)
  const manualMapped = svc._mapItemToCloud({
    id: 'MANUAL-PCA-1',
    entityType: FUTURE_ENTITY_TYPE.PCA,
    sourceId: 'manual',
    externalId: 'manual-1',
    buyerName: 'CAGECE',
    object: 'Monitoramento de ruído ambiental'
  });
  assert.equal(manualMapped.table, 'procurement_plans');
  assert.equal(manualMapped.row.source_id, null);

  // 4) Verifica _persistBatchToCloud agrupando por tabela
  const batchPosts = [];
  const batchOk = await svc._persistBatchToCloud(svc.listItems(), {
    client,
    fetchImpl: async (url, opts) => {
      batchPosts.push({ url, method: opts.method, prefer: opts.headers.Prefer, rows: JSON.parse(opts.body) });
      return makeJsonResponse(201, []);
    }
  });
  assert.equal(batchOk, true);
  assert.equal(batchPosts.length, 2);
  assert.ok(batchPosts.every((p) => p.prefer.includes('resolution=merge-duplicates')));
});

test('PrivateProcurementService: fallback HTTP 404 -> migration_pending e upsert ordenado conta pai -> convite no HTTP 200', async () => {
  const client = createMockClient();
  const svc = new PrivateProcurementService();
  const initialAccountsCount = svc.listTargetAccounts().length;
  assert.ok(initialAccountsCount > 0);

  // 1) HTTP 404
  const res404 = await svc.syncWithCloud({
    client,
    fetchImpl: async () => makeJsonResponse(404, { message: 'Not Found' })
  });
  assert.equal(res404.synced, false);
  assert.equal(res404.mode, 'migration_pending');
  assert.equal(svc.listTargetAccounts().length, initialAccountsCount);

  // 2) HTTP 200
  const res200 = await svc.syncWithCloud({
    client,
    fetchImpl: async (url) => {
      if (url.includes('/rest/v1/private_target_accounts')) {
        return makeJsonResponse(200, [
          {
            id: 'tgt-cloud-test',
            slug: 'cloud-test-corp',
            trade_name: 'Cloud Test Indústria',
            economic_group: 'Grupo Cloud',
            segment: 'INDUSTRIA',
            priority: 'P1',
            uf: 'PE',
            units: ['Planta Suape'],
            platform_id: 'plat-ariba',
            channel_confirmed: true,
            supplier_status: PRIVATE_SUPPLIER_STATUS.HOMOLOGADO,
            company_ids: ['excelencia-ambiental'],
            service_ids: ['srv-isocinetica']
          }
        ]);
      }
      return makeJsonResponse(200, [
        {
          id: 'INV-CLOUD-1',
          target_account_id: 'tgt-cloud-test',
          buyer_name: 'Cloud Test Indústria',
          platform_id: 'plat-ariba',
          kind: 'COTACAO',
          company_id: 'excelencia-ambiental',
          title: 'Amostragem Isocinética Chaminé 01',
          object: 'Serviço de amostragem isocinética em fonte fixa',
          invite_status: 'convite_recebido'
        }
      ]);
    }
  });
  assert.equal(res200.synced, true);
  assert.equal(res200.mode, 'cloud_synced');
  assert.ok(svc.listTargetAccounts().some((a) => a.id === 'tgt-cloud-test'));
  assert.ok(svc.listInvitations().some((i) => i.id === 'INV-CLOUD-1'));

  // 3) _persistInvitationToCloud garante upsert da conta pai ANTES do convite (FK target_account_id)
  const postOrder = [];
  const persisted = await svc._persistInvitationToCloud(svc.listInvitations()[0], {
    client,
    fetchImpl: async (url, opts) => {
      postOrder.push({ url, method: opts.method });
      return makeJsonResponse(201, []);
    }
  });
  assert.equal(persisted, true);
  assert.equal(postOrder.length, 2);
  assert.ok(postOrder[0].url.includes('/rest/v1/private_target_accounts'));
  assert.ok(postOrder[1].url.includes('/rest/v1/private_invitations'));
});

test('CommercialPipelineService: fallback HTTP 404, hidratação de histórico e ordem estrita FK pipeline -> history', async () => {
  const client = createMockClient();
  const svc = new CommercialPipelineService();
  svc.items = [];

  // 1) HTTP 404
  const res404 = await svc.syncWithCloud({
    client,
    fetchImpl: async () => makeJsonResponse(404, {})
  });
  assert.equal(res404.synced, false);
  assert.equal(res404.mode, 'migration_pending');

  // 2) HTTP 200 reconstruindo history[] ordenado
  const res200 = await svc.syncWithCloud({
    client,
    fetchImpl: async (url) => {
      if (url.includes('/rest/v1/commercial_pipeline_history')) {
        return makeJsonResponse(200, [
          {
            id: 'HIST-2',
            pipeline_id: 'PIPE-CLOUD-1',
            from_stage: 'captada',
            to_stage: 'qualificada',
            actor_name: 'Eng. Ana',
            reason: 'Aderência técnica validada',
            changed_at: '2026-12-01T10:00:00Z'
          },
          {
            id: 'HIST-1',
            pipeline_id: 'PIPE-CLOUD-1',
            from_stage: null,
            to_stage: 'captada',
            actor_name: 'Eng. Ana',
            reason: 'Entrada no funil',
            changed_at: '2026-12-01T08:00:00Z'
          }
        ]);
      }
      return makeJsonResponse(200, [
        {
          id: 'PIPE-CLOUD-1',
          entity_kind: 'EDITAL',
          entity_id: 'OPP-001',
          canonical_key: 'pncp:001',
          company_id: 'veeluen-solutions',
          title: 'Operação ETE Municipal',
          buyer_name: 'COMPESA',
          stage: 'qualificada',
          proposed_value: 500000,
          estimated_cost: 350000,
          value_status: 'proposto'
        }
      ]);
    }
  });
  assert.equal(res200.synced, true);
  assert.equal(res200.mode, 'cloud_synced');
  const hydrated = svc.getById('PIPE-CLOUD-1');
  assert.ok(hydrated);
  assert.equal(hydrated.history.length, 2);
  assert.equal(hydrated.history[0].id, 'HIST-1');
  assert.equal(hydrated.history[1].id, 'HIST-2');

  // 3) Ordem FK: POST commercial_pipeline ANTES de POST commercial_pipeline_history
  const postOrder = [];
  const ok = await svc._persistPipelineAndHistory(hydrated, hydrated.history[1], {
    client,
    fetchImpl: async (url, opts) => {
      postOrder.push({ url, method: opts.method, body: JSON.parse(opts.body) });
      return makeJsonResponse(201, []);
    }
  });
  assert.equal(ok, true);
  assert.equal(postOrder.length, 2);
  assert.ok(postOrder[0].url.endsWith('/rest/v1/commercial_pipeline'));
  assert.ok(postOrder[1].url.endsWith('/rest/v1/commercial_pipeline_history'));
  assert.equal(postOrder[1].body.pipeline_id, 'PIPE-CLOUD-1');

  // 4) Se commercial_pipeline falhar, NÃO chama commercial_pipeline_history
  const failCalls = [];
  const failed = await svc._persistPipelineAndHistory(hydrated, hydrated.history[1], {
    client,
    fetchImpl: async (url) => {
      failCalls.push(url);
      return makeJsonResponse(500, {});
    }
  });
  assert.equal(failed, false);
  assert.equal(failCalls.length, 1);
});

test('AlertCenterV2Service: fallback HTTP 404, deduplicação por dedupKey, prefs compatíveis com Migração 006 e PATCH status', async () => {
  const client = createMockClient();
  const svc = new AlertCenterV2Service();
  svc.alerts = [];
  svc.preferencesByUser = { 'usr-1': { futureWindowDays: 120 } };

  // 1) HTTP 404
  const res404 = await svc.syncWithCloud('usr-1', {
    client,
    fetchImpl: async () => makeJsonResponse(404, {})
  });
  assert.equal(res404.synced, false);
  assert.equal(res404.mode, 'migration_pending');

  // 2) HTTP 200
  const res200 = await svc.syncWithCloud('usr-1', {
    client,
    fetchImpl: async (url) => {
      if (url.includes('/rest/v1/v2_alert_preferences')) {
        return makeJsonResponse(200, [
          {
            user_id: 'usr-1',
            company_scope: 'ALL',
            daily_digest_enabled: true,
            daily_digest_hour: '08:00',
            min_high_adherence_score: 85,
            deadline_windows_days: [7, 3, 1],
            source_failure_threshold: 4
          }
        ]);
      }
      return makeJsonResponse(200, [
        {
          id: 'ALT-CLOUD-1',
          dedup_key: 'high_adherence_new::OPP-1::usr-1::high-adherence',
          user_id: 'usr-1',
          company_id: 'excelencia-ambiental',
          entity_kind: 'EDITAL',
          entity_id: 'OPP-1',
          rule_id: V2_ALERT_RULES.HIGH_ADHERENCE_NEW,
          severity: 'warning',
          channel: 'in_app',
          title: 'Alta aderência (88 pts)',
          message: 'Amostragem isocinética',
          delivery_status: 'sent',
          sent_at: '2026-12-01T09:00:00Z',
          metadata: { score: 88 }
        }
      ]);
    }
  });
  assert.equal(res200.synced, true);
  assert.equal(res200.mode, 'cloud_synced');
  assert.equal(svc.listAlerts('usr-1').length, 1);
  // Preserva futureWindowDays local e aplica remote dailyDigestHour
  const prefs = svc.getPreferences('usr-1');
  assert.equal(prefs.dailyDigestHour, '08:00');
  assert.equal(prefs.minHighAdherenceScore, 85);
  assert.equal(prefs.futureWindowDays, 120);

  // 3) _persistPreferencesToCloud NÃO envia future_window_days (inexistente na Migração 006)
  let sentPrefsBody = null;
  const prefsOk = await svc._persistPreferencesToCloud('usr-1', prefs, {
    client,
    fetchImpl: async (_url, opts) => {
      sentPrefsBody = JSON.parse(opts.body);
      return makeJsonResponse(201, []);
    }
  });
  assert.equal(prefsOk, true);
  assert.equal('future_window_days' in sentPrefsBody, false);
  assert.equal(sentPrefsBody.min_high_adherence_score, 85);

  // 4) _persistAlertsToCloud usa on_conflict=dedup_key + ignore-duplicates
  let alertPostReq = null;
  const alertsOk = await svc._persistAlertsToCloud(svc.listAlerts('usr-1'), {
    client,
    fetchImpl: async (url, opts) => {
      alertPostReq = { url, prefer: opts.headers.Prefer, body: JSON.parse(opts.body) };
      return makeJsonResponse(201, []);
    }
  });
  assert.equal(alertsOk, true);
  assert.ok(alertPostReq.url.includes('on_conflict=dedup_key'));
  assert.ok(alertPostReq.prefer.includes('resolution=ignore-duplicates'));

  // 5) _patchAlertStatusToCloud envia PATCH filtrando por id
  let patchReq = null;
  const patchOk = await svc._patchAlertStatusToCloud('ALT-CLOUD-1', { delivery_status: 'read' }, {
    client,
    fetchImpl: async (url, opts) => {
      patchReq = { url, method: opts.method, body: JSON.parse(opts.body) };
      return makeJsonResponse(204, null);
    }
  });
  assert.equal(patchOk, true);
  assert.equal(patchReq.method, 'PATCH');
  assert.ok(patchReq.url.includes('id=eq.ALT-CLOUD-1'));
  assert.equal(patchReq.body.delivery_status, 'read');
});

test('App.jsx conecta syncWithCloud dos 4 módulos V2 (Fases 4-6) sob suas feature flags', () => {
  const appPath = path.resolve(process.cwd(), 'src/App.jsx');
  const source = fs.readFileSync(appPath, 'utf8');
  assert.match(source, /isFeatureEnabled\(['"]v2FutureRadar['"]\)[\s\S]*futureRadarService\.syncWithCloud\(\)/);
  assert.match(source, /isFeatureEnabled\(['"]v2PrivateProcurement['"]\)[\s\S]*privateProcurementService\.syncWithCloud\(\)/);
  assert.match(source, /isFeatureEnabled\(['"]v2CommercialPipeline['"]\)[\s\S]*commercialPipelineService\.syncWithCloud\(\)/);
  assert.match(source, /isFeatureEnabled\(['"]v2CommercialPipeline['"]\)[\s\S]*alertCenterV2Service\.syncWithCloud\(currentUser\.id\)/);
});
