/**
 * VELLIA LICITAÇÕES — SERVIÇO WEBSOCKET REALTIME SUPABASE
 * Sincronização instantânea em sub-segundo entre múltiplos navegadores e usuários.
 * Implementação nativa via protocolo Phoenix Channels do Supabase sem dependências extras.
 */

import { supabaseClient } from './supabaseClient.js';
import { opportunityRepository, OpportunityRepository } from '../opportunityRepository.js';
import { sourceRepository } from '../sourceRepository.js';
import { authAccessService } from '../authAccessService.js';
import { EventBus, VELLIA_EVENTS } from '../eventBus.js';
import { logService, LogType } from '../logService.js';
import { isFeatureEnabled } from '../../config/featureFlags.js';

export const REALTIME_STATUS = {
  DISCONNECTED: 'DISCONNECTED',
  CONNECTING: 'CONNECTING',
  CONNECTED: 'CONNECTED',
  SUBSCRIBED: 'SUBSCRIBED',
  RECONNECTING: 'RECONNECTING',
  ERROR: 'ERROR'
};

class SupabaseRealtimeService {
  constructor() {
    this.socket = null;
    this.status = REALTIME_STATUS.DISCONNECTED;
    this.heartbeatInterval = null;
    this.reconnectTimeout = null;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 10;
    this.msgRef = 1;
    this.joinedTopic = 'realtime:public:vellia';
    this.listeners = new Set();
    this.lastEventTime = null;
    this.totalEventsReceived = 0;
    this.pendingPresencePayload = null;
    this.backoffUntilMs = 0;
  }

  pauseForBackoff(durationMs = 30 * 60 * 1000) {
    const safeMs = Math.max(60_000, Number(durationMs) || 30 * 60 * 1000);
    this.backoffUntilMs = Date.now() + safeMs;
    this.disconnect();
  }

  isInBackoff(nowMs = Date.now()) {
    return this.backoffUntilMs > nowMs;
  }

  /**
   * Converte URL HTTP(S) do Supabase em WebSocket WSS
   */
  getWebSocketUrl() {
    const config = supabaseClient.config;
    if (!config.url || !config.anonKey) return null;

    let wsBase = config.url.replace(/^http:\/\//, 'ws://').replace(/^https:\/\//, 'wss://');
    return `${wsBase}/realtime/v1/websocket?apikey=${encodeURIComponent(config.anonKey)}&vsn=1.0.0`;
  }

  /**
   * Inicia a conexão WebSocket em tempo real
   */
  connect() {
    if (!supabaseClient.isConfigured()) {
      this.status = REALTIME_STATUS.DISCONNECTED;
      this.emitStatus();
      return;
    }
    if (this.isInBackoff()) {
      return;
    }

    if (this.socket && (this.socket.readyState === WebSocket.OPEN || this.socket.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const wsUrl = this.getWebSocketUrl();
    if (!wsUrl) return;

    this.status = REALTIME_STATUS.CONNECTING;
    this.emitStatus();

    try {
      this.socket = new WebSocket(wsUrl);

      this.socket.onopen = () => {
        this.status = REALTIME_STATUS.CONNECTED;
        this.reconnectAttempts = 0;
        this.emitStatus();
        this.startHeartbeat();
        this.joinChannel();
        logService.addLog(LogType.SYNC, 'Supabase Realtime: Conexão WebSocket estabelecida com sucesso.');
      };

      this.socket.onmessage = (event) => {
        this.handleMessage(event.data);
      };

      this.socket.onclose = (event) => {
        this.stopHeartbeat();
        this.status = REALTIME_STATUS.DISCONNECTED;
        this.emitStatus();
        
        // Tenta reconectar se não foi encerramento voluntário
        if (event.code !== 1000) {
          this.scheduleReconnect();
        }
      };

      this.socket.onerror = (err) => {
        console.warn('[SupabaseRealtime] Erro no WebSocket:', err);
        this.status = REALTIME_STATUS.ERROR;
        this.emitStatus();
      };

    } catch (e) {
      console.warn('[SupabaseRealtime] Falha ao instanciar WebSocket:', e);
      this.status = REALTIME_STATUS.ERROR;
      this.emitStatus();
      this.scheduleReconnect();
    }
  }

  /**
   * Envia mensagem no formato Phoenix Channel
   */
  send(topic, event, payload = {}) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const ref = String(this.msgRef++);
    const msg = JSON.stringify({
      topic,
      event,
      payload,
      ref
    });
    this.socket.send(msg);
  }

  /**
   * Assina o canal de mudanças das tabelas opportunities, access_users e connected_portals
   */
  joinChannel() {
    const postgresChanges = [
      {
        event: '*',
        schema: 'public',
        table: 'opportunities'
      },
      {
        event: '*',
        schema: 'public',
        table: 'access_users'
      },
      {
        event: '*',
        schema: 'public',
        table: 'connected_portals'
      },
      {
        event: '*',
        schema: 'public',
        table: 'internal_chat_messages'
      }
    ];

    if (isFeatureEnabled('v2DocumentVault')) {
      postgresChanges.push({
        event: '*',
        schema: 'public',
        table: 'document_vault'
      });
    }

    this.send(this.joinedTopic, 'phx_join', {
      config: {
        broadcast: { ack: true, self: false },
        presence: { key: this.pendingPresencePayload?.userId || '' },
        postgres_changes: postgresChanges
      }
    });
    this.status = REALTIME_STATUS.SUBSCRIBED;
    this.emitStatus();
    if (this.pendingPresencePayload) {
      this.trackPresence(this.pendingPresencePayload);
    }
  }

  /**
   * Mantém o heartbeat do WebSocket
   */
  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatInterval = setInterval(() => {
      this.send('phoenix', 'heartbeat', {});
    }, 25000);
  }

  stopHeartbeat() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  /**
   * Agenda reconexão com backoff exponencial
   */
  scheduleReconnect() {
    if (this.reconnectTimeout || this.isInBackoff()) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.warn('[SupabaseRealtime] Limite de tentativas de reconexão atingido.');
      return;
    }

    this.reconnectAttempts++;
    this.status = REALTIME_STATUS.RECONNECTING;
    this.emitStatus();

    const delay = Math.min(1000 * Math.pow(1.5, this.reconnectAttempts), 30000);
    this.reconnectTimeout = setTimeout(() => {
      this.reconnectTimeout = null;
      this.connect();
    }, delay);
  }

  /**
   * Processa mensagens recebidas do Supabase
   */
  handleMessage(rawData) {
    try {
      const msg = JSON.parse(rawData);
      if (!msg) return;

      // Resposta ao heartbeat ou join
      if (msg.event === 'phx_reply' || msg.event === 'phx_close') return;

      // Mudanças de banco de dados PostgreSQL, Broadcast ou Presença online
      if (msg.event === 'postgres_changes') {
        this.handlePostgresChange(msg.payload);
      } else if (msg.event === 'broadcast') {
        this.handleBroadcast(msg.payload);
      } else if (msg.event === 'presence_state') {
        EventBus.emit('vellia-realtime-presence-state', msg.payload || {});
      } else if (msg.event === 'presence_diff') {
        EventBus.emit('vellia-realtime-presence-diff', msg.payload || {});
      }
    } catch (e) {
      console.warn('[SupabaseRealtime] Falha ao processar mensagem do socket:', e);
    }
  }

  /**
   * Processa eventos INSERT, UPDATE ou DELETE do PostgreSQL em todas as tabelas sincronizadas
   */
  handlePostgresChange(payload) {
    if (!payload || !payload.data) return;

    this.totalEventsReceived++;
    this.lastEventTime = new Date().toISOString();
    const { table, eventType, record, old_record } = payload.data;

    if (table === 'access_users') {
      authAccessService.applyRealtimeChange(eventType, record, old_record);
      logService.addLog(LogType.SYNC, `Realtime: Alteração de acesso recebida (${eventType}).`);
      this.emitStatus();
      return;
    }

    if (table === 'connected_portals') {
      sourceRepository.applyRealtimeChange(eventType, record, old_record);
      logService.addLog(LogType.SYNC, `Realtime: Atualização de portal conectado recebida (${eventType}).`);
      this.emitStatus();
      return;
    }

    if (table === 'internal_chat_messages') {
      EventBus.emit('vellia-chat-postgres-change', { eventType, record, oldRecord: old_record });
      this.emitStatus();
      return;
    }

    if (table === 'document_vault') {
      EventBus.emit('vellia-vault-postgres-change', { eventType, record, oldRecord: old_record });
      logService.addLog(LogType.SYNC, `Realtime: Atualização no Cofre de Certidões recebida (${eventType}).`);
      this.emitStatus();
      return;
    }

    if (eventType === 'INSERT' && record) {
      const mapped = supabaseClient.mapFromDb(record);
      if (OpportunityRepository.isDemoItem(mapped, { includeExpired: false })) return;
      if (OpportunityRepository.isExpiredItem(mapped)) {
        OpportunityRepository.archiveExpiredItems([mapped]);
        return;
      }
      const exists = opportunityRepository.getById(mapped.id) || opportunityRepository.getById(mapped.number);
      if (!exists) {
        opportunityRepository.add(mapped, true);
        logService.addLog(LogType.SYNC, `Realtime: Novo certame sincronizado na nuvem (${mapped.number}).`);
        EventBus.emit('vellia-realtime-opportunity-inserted', mapped);
      }
    } else if (eventType === 'UPDATE' && record) {
      const mapped = supabaseClient.mapFromDb(record);
      if (OpportunityRepository.isDemoItem(mapped, { includeExpired: false })) return;
      if (OpportunityRepository.isExpiredItem(mapped)) {
        OpportunityRepository.archiveExpiredItems([mapped]);
        opportunityRepository.remove(mapped.id, true);
        return;
      }
      const existing = opportunityRepository.getById(mapped.id);
      if (existing) {
        opportunityRepository.update(existing.id, mapped, true);
        logService.addLog(LogType.SYNC, `Realtime: Atualização recebida para o certame (${mapped.number}).`);
        EventBus.emit('vellia-realtime-opportunity-updated', mapped);
      } else {
        opportunityRepository.add(mapped, true);
      }
    } else if (eventType === 'DELETE' && old_record) {
      opportunityRepository.remove(old_record.id, true);
      EventBus.emit('vellia-realtime-opportunity-deleted', old_record.id);
    }

    this.emitStatus();
    EventBus.emit(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, {});
  }

  /**
   * Processa mensagens de broadcast colaborativo (ex: voto em Go/No-Go por outro colega)
   */
  handleBroadcast(payload) {
    if (!payload) return;
    EventBus.emit('vellia-realtime-broadcast-received', payload);
  }

  /**
   * Envia broadcast colaborativo instantâneo
   */
  sendBroadcast(eventName, data = {}) {
    if (this.status !== REALTIME_STATUS.SUBSCRIBED) return;
    this.send(this.joinedTopic, 'broadcast', {
      event: eventName,
      payload: {
        ...data,
        senderAt: new Date().toISOString()
      }
    });
  }

  /**
   * Publica estado de presença do usuário conectado no canal Realtime
   */
  trackPresence(userPayload = {}) {
    this.pendingPresencePayload = userPayload || null;
    if (this.status !== REALTIME_STATUS.SUBSCRIBED || !userPayload) return;
    this.send(this.joinedTopic, 'presence', {
      type: 'presence',
      event: 'track',
      payload: userPayload
    });
  }

  /**
   * Remove estado de presença ao desconectar ou sair da conta
   */
  untrackPresence() {
    this.pendingPresencePayload = null;
    if (this.status !== REALTIME_STATUS.SUBSCRIBED) return;
    this.send(this.joinedTopic, 'presence', {
      type: 'presence',
      event: 'untrack'
    });
  }

  /**
   * Desconecta
   */
  disconnect() {
    this.stopHeartbeat();
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    if (this.socket) {
      this.socket.close(1000, 'User initiated disconnect');
      this.socket = null;
    }
    this.status = REALTIME_STATUS.DISCONNECTED;
    this.emitStatus();
  }

  getState() {
    return {
      status: this.status,
      isSubscribed: this.status === REALTIME_STATUS.SUBSCRIBED,
      isConnected: this.status === REALTIME_STATUS.CONNECTED || this.status === REALTIME_STATUS.SUBSCRIBED,
      totalEventsReceived: this.totalEventsReceived,
      lastEventTime: this.lastEventTime,
      reconnectAttempts: this.reconnectAttempts
    };
  }

  emitStatus() {
    EventBus.emit('vellia-supabase-realtime-status-changed', this.getState());
  }
}

export const supabaseRealtimeService = new SupabaseRealtimeService();
export default supabaseRealtimeService;
