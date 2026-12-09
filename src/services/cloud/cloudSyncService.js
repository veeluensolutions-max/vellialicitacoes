/**
 * VELLIA LICITAÇÕES — SERVIÇO DE SINCRONIZAÇÃO EM NUVEM (CLOUD SYNC SERVICE)
 * Garante sincronização bidirecional em tempo real entre o repositório local e o Supabase.
 * Multi-usuário: atualizações feitas pela Diretoria refletem na equipe e vice-versa.
 */

import { supabaseClient } from './supabaseClient.js';
import { supabaseRealtimeService } from './supabaseRealtimeService.js';
import { opportunityRepository, OpportunityRepository } from '../opportunityRepository.js';
import { sourceRepository } from '../sourceRepository.js';
import { authAccessService } from '../authAccessService.js';
import { documentVaultCloudService } from '../documentVaultCloudService.js';
import { isFeatureEnabled } from '../../config/featureFlags.js';
import { EventBus, VELLIA_EVENTS } from '../eventBus.js';
import { GeneralAuditService } from '../admin/generalAuditService.js';
import { logService, LogType } from '../logService.js';

export const CLOUD_SYNC_STATUS = {
  UNCONFIGURED: 'UNCONFIGURED',
  CONNECTED: 'CONNECTED',
  SYNCING: 'SYNCING',
  OFFLINE: 'OFFLINE',
  ERROR: 'ERROR'
};

const STORAGE_KEY_STATE = 'vellia_cloud_sync_state_v1';
const DEFAULT_POLL_INTERVAL_SECONDS = 600; // 10 min (Free-Tier: evita excesso de Log Ingestion/Egress)
const REALTIME_FALLBACK_INTERVAL_SECONDS = 900; // 15 min de segurança quando Realtime está SUBSCRIBED
const QUOTA_BACKOFF_MS = 30 * 60 * 1000; // 30 min em HTTP 402 (exceed_egress_quota)
const RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1000; // 5 min em HTTP 429

function extractHttpStatus(err) {
  if (Number.isInteger(err?.status)) return err.status;
  const m = String(err?.message || '').match(/\((\d{3})\)/);
  return m ? Number(m[1]) : null;
}

class CloudSyncService {
  constructor() {
    this.status = CLOUD_SYNC_STATUS.UNCONFIGURED;
    this.timerId = null;
    this.visibilityHandler = null;
    this.pollIntervalSeconds = DEFAULT_POLL_INTERVAL_SECONDS;
    this.lastSyncedAt = null;
    this.lastPullTimestampMs = 0;
    this.lastAuxPullTimestampMs = 0;
    this.lastOpportunityWatermark = null;
    this.backoffUntilMs = 0;
    this.lastLatencyMs = 0;
    this.totalSyncedCount = 0;
    this.lastError = null;
    this.isSyncing = false;

    this.loadState();
  }

  loadState() {
    try {
      if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.getItem === 'function') {
        const stored = window.localStorage.getItem(STORAGE_KEY_STATE);
        if (stored) {
          const parsed = JSON.parse(stored);
          this.lastSyncedAt = parsed.lastSyncedAt || null;
          this.totalSyncedCount = parsed.totalSyncedCount || 0;
          this.lastLatencyMs = parsed.lastLatencyMs || 0;
        }
      }
    } catch { }

    if (supabaseClient.isConfigured()) {
      this.status = CLOUD_SYNC_STATUS.CONNECTED;
    } else {
      this.status = CLOUD_SYNC_STATUS.UNCONFIGURED;
    }
  }

  saveState() {
    try {
      if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.setItem === 'function') {
        window.localStorage.setItem(STORAGE_KEY_STATE, JSON.stringify({
          lastSyncedAt: this.lastSyncedAt,
          totalSyncedCount: this.totalSyncedCount,
          lastLatencyMs: this.lastLatencyMs
        }));
      }
    } catch { }
  }

  getState() {
    return {
      status: this.status,
      isConfigured: supabaseClient.isConfigured(),
      lastSyncedAt: this.lastSyncedAt,
      lastLatencyMs: this.lastLatencyMs,
      totalSyncedCount: this.totalSyncedCount,
      lastError: this.lastError,
      pollIntervalSeconds: this.pollIntervalSeconds,
      backoffUntil: this.backoffUntilMs > Date.now() ? new Date(this.backoffUntilMs).toISOString() : null,
      realtime: supabaseRealtimeService.getState(),
      config: {
        url: supabaseClient.config.url,
        hasKey: Boolean(supabaseClient.config.anonKey)
      }
    };
  }

  emitStatus() {
    EventBus.emit('vellia-cloud-sync-status-changed', this.getState());
  }

  /**
   * Verifica se o circuit breaker está ativo (ex.: HTTP 402 quota excedida ou HTTP 429)
   */
  isInBackoff(nowMs = Date.now()) {
    return this.backoffUntilMs > nowMs;
  }

  _registerErrorBackoff(err) {
    const code = extractHttpStatus(err);
    const msg = String(err?.message || '');
    if (code === 402 || /exceed_egress_quota/i.test(msg)) {
      this.backoffUntilMs = Date.now() + QUOTA_BACKOFF_MS;
      supabaseRealtimeService.pauseForBackoff(QUOTA_BACKOFF_MS);
      return 402;
    }
    if (code === 429) {
      this.backoffUntilMs = Date.now() + RATE_LIMIT_BACKOFF_MS;
      return 429;
    }
    return code;
  }

  _isTabHidden() {
    try {
      return typeof document !== 'undefined' && document.hidden === true;
    } catch {
      return false;
    }
  }

  _runScheduledFallbackTick() {
    if (this._isTabHidden() || this.isInBackoff()) return;

    const nowMs = Date.now();
    const realtimeSubscribed = Boolean(supabaseRealtimeService.getState()?.isSubscribed);
    const effectiveIntervalMs = realtimeSubscribed
      ? Math.max(this.pollIntervalSeconds, REALTIME_FALLBACK_INTERVAL_SECONDS) * 1000
      : Math.max(this.pollIntervalSeconds, 60) * 1000;

    if (nowMs - this.lastPullTimestampMs < effectiveIntervalMs) return;

    // Pull incremental de editais (traz apenas last_updated > watermark)
    this.pullRemoteChanges({ forceFull: false }).catch((e) =>
      console.warn('[CloudSync] Erro no polling incremental:', e.message)
    );

    // Tabelas auxiliares já recebem updates via WebSocket Realtime; só re-sincronizam no fallback se Realtime estiver fora
    if (!realtimeSubscribed && nowMs - this.lastAuxPullTimestampMs >= effectiveIntervalMs) {
      this.lastAuxPullTimestampMs = nowMs;
      sourceRepository.syncWithCloud().catch(() => {});
      authAccessService.syncWithCloud().catch(() => {});
    }
  }

  /**
   * Inicia o monitor de sincronização periódica com a nuvem (baixo egress: Realtime + fallback incremental)
   */
  start(intervalSeconds = DEFAULT_POLL_INTERVAL_SECONDS) {
    this.pollIntervalSeconds = Math.max(60, Number(intervalSeconds) || DEFAULT_POLL_INTERVAL_SECONDS);
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }

    if (!supabaseClient.isConfigured()) {
      this.status = CLOUD_SYNC_STATUS.UNCONFIGURED;
      this.emitStatus();
      return;
    }

    this.status = CLOUD_SYNC_STATUS.CONNECTED;
    this.emitStatus();

    // Inicia o canal WebSocket Realtime para escuta instantânea de eventos
    supabaseRealtimeService.connect();

    // Carga inicial única (com projeção leve sem raw_payload e sem PDFs Base64)
    this.lastAuxPullTimestampMs = Date.now();
    this.pullRemoteChanges({ forceFull: true })
      .then(() => {
        if (this.isInBackoff()) return;
        sourceRepository.syncWithCloud().catch(() => {});
        authAccessService.syncWithCloud().catch(() => {});
        if (isFeatureEnabled('v2DocumentVault')) {
          documentVaultCloudService.syncWithCloud().catch(() => {});
        }
      })
      .catch((err) => {
        console.warn('[CloudSync] Falha suave na sincronização inicial:', err.message);
      });

    // Checagem leve a cada 60s; respeita aba oculta, Realtime ativo (15 min) e circuit breaker (402/429)
    this.timerId = setInterval(() => {
      this._runScheduledFallbackTick();
    }, 60_000);

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.visibilityHandler = () => {
        if (!document.hidden) {
          this._runScheduledFallbackTick();
        }
      };
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  stop() {
    supabaseRealtimeService.disconnect();
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.visibilityHandler && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
  }

  /**
   * Salva novas credenciais e reestabelece conexão
   */
  async updateCredentials(url, anonKey) {
    supabaseClient.saveConfig(url, anonKey);
    const testRes = await supabaseClient.testConnection();

    supabaseRealtimeService.disconnect();
    if (testRes.success) {
      this.status = CLOUD_SYNC_STATUS.CONNECTED;
      this.lastLatencyMs = testRes.latencyMs;
      this.lastError = null;
      this.start(this.pollIntervalSeconds);
    } else {
      this.status = CLOUD_SYNC_STATUS.ERROR;
      this.lastError = testRes.message;
    }

    this.emitStatus();
    return testRes;
  }

  /**
   * Envia uma oportunidade individual para o Supabase (chamado após add/update local)
   */
  async pushLocalOpportunity(opp) {
    if (!supabaseClient.isConfigured()) return null;

    try {
      const res = await supabaseClient.upsertOpportunity(opp);
      this.totalSyncedCount += 1;
      this.lastSyncedAt = new Date().toISOString();
      this.saveState();
      this.emitStatus();
      return res;
    } catch (err) {
      console.warn('[CloudSync] Falha ao enviar oportunidade para a nuvem:', err.message);
      this.lastError = err.message;
      this.status = CLOUD_SYNC_STATUS.ERROR;
      this.emitStatus();
      return null;
    }
  }

  /**
   * Busca alterações da nuvem feitas por outros usuários (Pull incremental por padrão após carga inicial)
   */
  async pullRemoteChanges({ forceFull = false } = {}) {
    if (!supabaseClient.isConfigured() || this.isSyncing) return { updated: 0, newAdded: 0 };
    if (!forceFull && this.isInBackoff()) return { updated: 0, newAdded: 0, skippedBackoff: true };

    this.isSyncing = true;
    this.status = CLOUD_SYNC_STATUS.SYNCING;
    this.emitStatus();

    try {
      const startTime = Date.now();
      const updatedAfter = !forceFull ? this.lastOpportunityWatermark : null;
      const remoteOpps = await supabaseClient.fetchOpportunities(200, {
        updatedAfter,
        onlyActive: !updatedAfter
      });
      const latencyMs = Date.now() - startTime;
      this.lastLatencyMs = latencyMs;
      this.lastPullTimestampMs = Date.now();
      this.backoffUntilMs = 0;

      let updatedCount = 0;
      let newCount = 0;
      let maxRemoteIso = this.lastOpportunityWatermark;
      let maxRemoteMs = maxRemoteIso ? new Date(maxRemoteIso).getTime() : 0;

      if (Array.isArray(remoteOpps) && remoteOpps.length > 0) {
        const currentLocals = opportunityRepository.getAll();

        for (const remote of remoteOpps) {
          const rMs = remote?.lastUpdated ? new Date(remote.lastUpdated).getTime() : 0;
          if (Number.isFinite(rMs) && rMs > maxRemoteMs) {
            maxRemoteMs = rMs;
            maxRemoteIso = remote.lastUpdated;
          }
          if (OpportunityRepository.isDemoItem(remote, { includeExpired: false })) continue;
          if (OpportunityRepository.isExpiredItem(remote)) {
            OpportunityRepository.archiveExpiredItems([remote]);
            continue;
          }
          const matchIndex = currentLocals.findIndex(l => l.id === remote.id || l.number === remote.number);

          if (matchIndex === -1) {
            // Nova oportunidade que outra pessoa cadastrou na nuvem
            opportunityRepository.add(remote, true);
            newCount++;
          } else {
            const local = currentLocals[matchIndex];
            // Resolução por timestamp (Last-Write-Wins)
            const localTime = new Date(local.lastUpdated || 0).getTime();
            const remoteTime = new Date(remote.lastUpdated || 0).getTime();

            if (remoteTime > localTime) {
              opportunityRepository.update(local.id, remote, true);
              updatedCount++;
            }
          }
        }
      }

      if (maxRemoteIso) {
        this.lastOpportunityWatermark = maxRemoteIso;
      } else if (forceFull) {
        this.lastOpportunityWatermark = new Date().toISOString();
      }

      this.status = CLOUD_SYNC_STATUS.CONNECTED;
      this.lastSyncedAt = new Date().toISOString();
      this.lastError = null;
      this.saveState();
      this.emitStatus();

      if (newCount > 0 || updatedCount > 0) {
        logService.addLog(LogType.SYNC, `Sincronização em Nuvem: +${newCount} novos, ${updatedCount} atualizados via Supabase.`);
      }

      return { updated: updatedCount, newAdded: newCount, latencyMs, incremental: Boolean(updatedAfter) };
    } catch (err) {
      this._registerErrorBackoff(err);
      this.lastPullTimestampMs = Date.now();
      this.status = CLOUD_SYNC_STATUS.ERROR;
      this.lastError = err.message;
      this.emitStatus();
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Upload Inicial Completo da Base Local para o Supabase
   */
  async fullSyncUpload() {
    if (!supabaseClient.isConfigured()) {
      throw new Error('Supabase não configurado. Insira a URL e Chave nas configurações.');
    }

    this.isSyncing = true;
    this.status = CLOUD_SYNC_STATUS.SYNCING;
    this.emitStatus();

    try {
      const allLocal = opportunityRepository.getAll();
      const res = await supabaseClient.bulkUpsert(allLocal);

      this.lastSyncedAt = new Date().toISOString();
      this.totalSyncedCount += res.count;
      this.status = CLOUD_SYNC_STATUS.CONNECTED;
      this.lastError = null;
      this.saveState();
      this.emitStatus();

      GeneralAuditService.logAction({
        user: 'Diretoria / Usuário Atual',
        module: 'Sincronização Nuvem',
        action: 'Upload Completo para Supabase',
        object: 'Tabela public.opportunities',
        diffBefore: null,
        diffAfter: { count: res.count },
        result: 'SUCESSO'
      });

      return { success: true, count: res.count };
    } catch (err) {
      this.status = CLOUD_SYNC_STATUS.ERROR;
      this.lastError = err.message;
      this.emitStatus();
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Baixar Toda a Base da Nuvem para a Máquina Local
   */
  async fullSyncDownload() {
    if (!supabaseClient.isConfigured()) {
      throw new Error('Supabase não configurado.');
    }

    this.isSyncing = true;
    this.status = CLOUD_SYNC_STATUS.SYNCING;
    this.emitStatus();

    try {
      const remoteOpps = await supabaseClient.fetchOpportunities(500);

      if (Array.isArray(remoteOpps) && remoteOpps.length > 0) {
        opportunityRepository.save(remoteOpps);
        this.lastSyncedAt = new Date().toISOString();
        this.status = CLOUD_SYNC_STATUS.CONNECTED;
        this.lastError = null;
        this.saveState();
        this.emitStatus();

        EventBus.emit(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, { count: remoteOpps.length });

        return { success: true, count: remoteOpps.length };
      }

      return { success: true, count: 0 };
    } catch (err) {
      this.status = CLOUD_SYNC_STATUS.ERROR;
      this.lastError = err.message;
      this.emitStatus();
      throw err;
    } finally {
      this.isSyncing = false;
    }
  }
}

export const cloudSyncService = new CloudSyncService();
export default cloudSyncService;
