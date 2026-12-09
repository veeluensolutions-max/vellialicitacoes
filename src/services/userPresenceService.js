/**
 * VELLIA LICITAÇÕES — SERVIÇO DE PRESENÇA ONLINE EM TEMPO REAL
 * Exibe quais usuários estão online no momento em Acessos & Logins e no Chat da Equipe.
 *
 * Arquitetura resiliente em 3 camadas (sem exigir nova tabela no banco):
 * 1. Supabase Realtime Presence nativo (presence_state / presence_diff — detecta até fechamento abrupto da aba).
 * 2. Supabase Realtime Broadcast (heartbeat a cada 18s + who-is-online + leave imediato no logout/fechamento).
 * 3. BroadcastChannel local do navegador (sincroniza múltiplas abas abertas na mesma máquina em tempo real).
 */

import { supabaseRealtimeService, REALTIME_STATUS } from './cloud/supabaseRealtimeService.js';
import { EventBus } from './eventBus.js';

export const PRESENCE_UPDATED_EVENT = 'vellia-presence-updated';
export const PRESENCE_HEARTBEAT_EVENT = 'user-presence-heartbeat';
export const PRESENCE_WHO_EVENT = 'user-presence-who';
export const PRESENCE_LEAVE_EVENT = 'user-presence-leave';

export const DEFAULT_PRESENCE_TTL_MS = 260_000;
const HEARTBEAT_INTERVAL_MS = 120_000; // 2 min (economia Free-Tier: corta ~85% das mensagens Realtime)
const PRUNE_INTERVAL_MS = 30_000;
const LOCAL_BC_NAME = 'vellia_user_presence_v1';

function buildPresencePayload(user, sessionId, nowIso = new Date().toISOString()) {
  if (!user || !user.id) return null;
  return {
    userId: String(user.id),
    sessionId: String(sessionId),
    name: user.name || user.login || 'Usuário',
    login: user.login || '',
    role: user.role || 'ANALISTA',
    roleLabel: user.roleLabel || user.role || 'Equipe',
    department: user.department || 'Licitações & Comercial',
    companyScope: user.companyScope || 'ALL',
    onlineAt: nowIso,
    lastSeenAt: nowIso
  };
}

export class UserPresenceService {
  constructor(options = {}) {
    this.ttlMs = Number(options.ttlMs) > 0 ? Number(options.ttlMs) : DEFAULT_PRESENCE_TTL_MS;
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.currentUser = null;
    this.sessionId = `sess-${Math.random().toString(36).slice(2, 10)}`;
    this.startedAtIso = null;

    // Map<userId, { userId, name, login, role, roleLabel, department, companyScope, onlineAt, lastSeenAt, lastSeenMs, sessions: Set<string>, source: string }>
    this.onlineByUserId = new Map();
    this.lastSeenHistory = new Map();

    this.heartbeatTimer = null;
    this.pruneTimer = null;
    this.broadcastChannel = null;
    this.unsubscribers = [];
    this.boundBeforeUnload = null;
    this.boundVisibilityChange = null;
    this.isRunning = false;
  }

  /**
   * Inicia o rastreamento de presença para o usuário autenticado.
   */
  start(user) {
    if (!user || !user.id) return;

    const sameUser = this.isRunning && this.currentUser?.id === user.id;
    this.currentUser = user;
    if (!this.startedAtIso || !sameUser) {
      this.startedAtIso = new Date(this.nowFn()).toISOString();
    }

    // Registra o próprio usuário imediatamente como online
    this.markUserSeen(
      buildPresencePayload(user, this.sessionId, this.startedAtIso),
      'self'
    );

    if (sameUser) {
      this.announceOnline({ requestPeers: true });
      this.emitUpdate();
      return;
    }

    this.cleanupListeners();
    this.isRunning = true;

    // 1. Escuta eventos Broadcast e Presence do Supabase Realtime
    this.unsubscribers.push(
      EventBus.subscribe('vellia-realtime-broadcast-received', (msg) => {
        if (!msg) return;
        this.handleBroadcastMessage(msg.event, msg.payload);
      }),
      EventBus.subscribe('vellia-realtime-presence-state', (state) => {
        this.applyPresenceState(state);
      }),
      EventBus.subscribe('vellia-realtime-presence-diff', (diff) => {
        this.applyPresenceDiff(diff);
      }),
      EventBus.subscribe('vellia-supabase-realtime-status-changed', (rtState) => {
        if (rtState?.status === REALTIME_STATUS.SUBSCRIBED && this.currentUser) {
          this.announceOnline({ requestPeers: true });
        }
      })
    );

    // 2. Canal entre abas do mesmo navegador
    this.setupLocalBroadcastChannel();

    // 3. Eventos de visibilidade e fechamento da aba
    if (typeof window !== 'undefined') {
      this.boundBeforeUnload = () => {
        this.sendLeaveSignal();
      };
      this.boundVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'visible' && this.currentUser) {
          this.announceOnline({ requestPeers: true });
        }
      };
      window.addEventListener('beforeunload', this.boundBeforeUnload);
      window.addEventListener('pagehide', this.boundBeforeUnload);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.boundVisibilityChange);
      }
    }

    // 4. Anuncia presença imediatamente e pergunta quem mais está online
    this.announceOnline({ requestPeers: true });

    // 5. Timers periódicos (heartbeat econômico de 2 min com pausa em aba oculta + expiração TTL)
    this.heartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (this.currentUser) {
        this.announceOnline({ requestPeers: false });
      }
    }, HEARTBEAT_INTERVAL_MS);

    this.pruneTimer = setInterval(() => {
      this.pruneExpiredUsers();
    }, PRUNE_INTERVAL_MS);

    this.emitUpdate();
  }

  /**
   * Encerra o rastreamento (chamado no logout ou desmontagem da sessão).
   */
  stop() {
    if (this.currentUser) {
      this.sendLeaveSignal();
      this.removeUserSession(this.currentUser.id, this.sessionId);
    }

    this.isRunning = false;
    this.currentUser = null;
    this.startedAtIso = null;
    this.cleanupListeners();
    this.emitUpdate();
  }

  cleanupListeners() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer);
      this.pruneTimer = null;
    }
    for (const unsub of this.unsubscribers) {
      if (typeof unsub === 'function') unsub();
    }
    this.unsubscribers = [];

    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.close();
      } catch {}
      this.broadcastChannel = null;
    }

    if (typeof window !== 'undefined' && this.boundBeforeUnload) {
      window.removeEventListener('beforeunload', this.boundBeforeUnload);
      window.removeEventListener('pagehide', this.boundBeforeUnload);
      this.boundBeforeUnload = null;
    }
    if (typeof document !== 'undefined' && this.boundVisibilityChange) {
      document.removeEventListener('visibilitychange', this.boundVisibilityChange);
      this.boundVisibilityChange = null;
    }
  }

  setupLocalBroadcastChannel() {
    try {
      if (typeof BroadcastChannel === 'undefined') return;
      this.broadcastChannel = new BroadcastChannel(LOCAL_BC_NAME);
      this.broadcastChannel.onmessage = (event) => {
        const msg = event?.data;
        if (!msg || !msg.event) return;
        this.handleBroadcastMessage(msg.event, msg.payload);
      };
    } catch {}
  }

  postLocalMessage(event, payload) {
    try {
      if (this.broadcastChannel) {
        this.broadcastChannel.postMessage({ event, payload });
      }
    } catch {}
  }

  announceOnline({ requestPeers = false } = {}) {
    if (!this.currentUser?.id) return;
    const nowIso = new Date(this.nowFn()).toISOString();
    const payload = buildPresencePayload(this.currentUser, this.sessionId, this.startedAtIso || nowIso);
    payload.lastSeenAt = nowIso;

    this.markUserSeen(payload, 'self');

    try {
      supabaseRealtimeService.trackPresence(payload);
      supabaseRealtimeService.sendBroadcast(PRESENCE_HEARTBEAT_EVENT, payload);
      if (requestPeers) {
        supabaseRealtimeService.sendBroadcast(PRESENCE_WHO_EVENT, {
          requesterId: payload.userId,
          sessionId: this.sessionId
        });
      }
    } catch {}

    this.postLocalMessage(PRESENCE_HEARTBEAT_EVENT, payload);
    if (requestPeers) {
      this.postLocalMessage(PRESENCE_WHO_EVENT, {
        requesterId: payload.userId,
        sessionId: this.sessionId
      });
    }
  }

  sendLeaveSignal() {
    if (!this.currentUser?.id) return;
    const payload = {
      userId: String(this.currentUser.id),
      sessionId: this.sessionId,
      leftAt: new Date(this.nowFn()).toISOString()
    };
    try {
      supabaseRealtimeService.untrackPresence();
      supabaseRealtimeService.sendBroadcast(PRESENCE_LEAVE_EVENT, payload);
    } catch {}
    this.postLocalMessage(PRESENCE_LEAVE_EVENT, payload);
  }

  markUserSeen(payload, source = 'broadcast') {
    if (!payload || !payload.userId) return false;
    const uid = String(payload.userId);
    const nowMs = this.nowFn();
    const nowIso = payload.lastSeenAt || new Date(nowMs).toISOString();
    const existing = this.onlineByUserId.get(uid);
    const sessions = existing?.sessions ? new Set(existing.sessions) : new Set();
    if (payload.sessionId) sessions.add(String(payload.sessionId));

    const entry = {
      userId: uid,
      name: payload.name || existing?.name || 'Usuário',
      login: payload.login || existing?.login || '',
      role: payload.role || existing?.role || 'ANALISTA',
      roleLabel: payload.roleLabel || existing?.roleLabel || 'Equipe',
      department: payload.department || existing?.department || '',
      companyScope: payload.companyScope || existing?.companyScope || 'ALL',
      onlineAt: existing?.onlineAt || payload.onlineAt || nowIso,
      lastSeenAt: nowIso,
      lastSeenMs: nowMs,
      sessions,
      source
    };

    const changed = !existing || existing.name !== entry.name || existing.sessions.size !== sessions.size;
    this.onlineByUserId.set(uid, entry);
    this.lastSeenHistory.set(uid, nowIso);
    return changed;
  }

  removeUserSession(userId, sessionId = null) {
    if (!userId) return false;
    const uid = String(userId);
    const existing = this.onlineByUserId.get(uid);
    if (!existing) return false;

    if (sessionId && existing.sessions && existing.sessions.size > 1) {
      existing.sessions.delete(String(sessionId));
      if (existing.sessions.size > 0) {
        return false;
      }
    }

    this.onlineByUserId.delete(uid);
    return true;
  }

  handleBroadcastMessage(eventName, payload) {
    if (!eventName || !payload) return;

    if (eventName === PRESENCE_HEARTBEAT_EVENT && payload.userId) {
      const changed = this.markUserSeen(payload, 'broadcast');
      if (changed) this.emitUpdate();
      return;
    }

    if (eventName === PRESENCE_WHO_EVENT) {
      // Outro colega acabou de entrar e perguntou quem está online -> responde imediatamente!
      if (this.currentUser?.id && payload.sessionId !== this.sessionId) {
        this.announceOnline({ requestPeers: false });
      }
      return;
    }

    if (eventName === PRESENCE_LEAVE_EVENT && payload.userId) {
      if (this.currentUser?.id && String(payload.userId) === String(this.currentUser.id) && payload.sessionId === this.sessionId) {
        return;
      }
      const removed = this.removeUserSession(payload.userId, payload.sessionId);
      if (removed) this.emitUpdate();
    }
  }

  /**
   * Processa snapshot completo `presence_state` do Supabase Realtime Phoenix Channel
   */
  applyPresenceState(stateObj) {
    if (!stateObj || typeof stateObj !== 'object') return;
    let changed = false;

    for (const [key, bucket] of Object.entries(stateObj)) {
      const metas = Array.isArray(bucket?.metas) ? bucket.metas : [];
      for (const meta of metas) {
        const uid = meta?.userId || key;
        if (!uid) continue;
        const c = this.markUserSeen(
          {
            ...meta,
            userId: String(uid),
            sessionId: meta?.sessionId || meta?.phx_ref || key
          },
          'presence'
        );
        if (c) changed = true;
      }
    }

    if (changed) this.emitUpdate();
  }

  /**
   * Processa delta `presence_diff` ({ joins, leaves }) do Supabase Realtime
   */
  applyPresenceDiff(diffObj) {
    if (!diffObj || typeof diffObj !== 'object') return;
    let changed = false;

    if (diffObj.joins && typeof diffObj.joins === 'object') {
      for (const [key, bucket] of Object.entries(diffObj.joins)) {
        const metas = Array.isArray(bucket?.metas) ? bucket.metas : [];
        for (const meta of metas) {
          const uid = meta?.userId || key;
          if (!uid) continue;
          const c = this.markUserSeen(
            {
              ...meta,
              userId: String(uid),
              sessionId: meta?.sessionId || meta?.phx_ref || key
            },
            'presence'
          );
          if (c) changed = true;
        }
      }
    }

    if (diffObj.leaves && typeof diffObj.leaves === 'object') {
      for (const [key, bucket] of Object.entries(diffObj.leaves)) {
        const metas = Array.isArray(bucket?.metas) ? bucket.metas : [];
        if (metas.length === 0) {
          if (this.currentUser?.id !== key && this.removeUserSession(key, null)) {
            changed = true;
          }
          continue;
        }
        for (const meta of metas) {
          const uid = String(meta?.userId || key);
          if (this.currentUser?.id && uid === String(this.currentUser.id)) continue;
          const removed = this.removeUserSession(uid, meta?.sessionId || meta?.phx_ref || null);
          if (removed) changed = true;
        }
      }
    }

    if (changed) this.emitUpdate();
  }

  /**
   * Remove usuários cujo último sinal ultrapassou o TTL (sem desconectar o próprio usuário logado).
   */
  pruneExpiredUsers() {
    const nowMs = this.nowFn();
    let changed = false;

    for (const [uid, entry] of this.onlineByUserId.entries()) {
      if (this.currentUser?.id && uid === String(this.currentUser.id)) {
        entry.lastSeenMs = nowMs;
        continue;
      }
      if (nowMs - (entry.lastSeenMs || 0) > this.ttlMs) {
        this.onlineByUserId.delete(uid);
        changed = true;
      }
    }

    if (changed) this.emitUpdate();
    return changed;
  }

  isUserOnline(userId) {
    if (!userId) return false;
    const uid = String(userId);
    if (this.currentUser?.id && uid === String(this.currentUser.id)) return true;
    const entry = this.onlineByUserId.get(uid);
    if (!entry) return false;
    return this.nowFn() - (entry.lastSeenMs || 0) <= this.ttlMs;
  }

  getOnlineUserIds() {
    this.pruneExpiredUsers();
    const ids = new Set();
    for (const [uid] of this.onlineByUserId.entries()) {
      if (this.isUserOnline(uid)) ids.add(uid);
    }
    if (this.currentUser?.id) ids.add(String(this.currentUser.id));
    return ids;
  }

  getOnlineUsers() {
    this.pruneExpiredUsers();
    const list = [];
    for (const [uid, entry] of this.onlineByUserId.entries()) {
      if (!this.isUserOnline(uid)) continue;
      list.push({
        userId: entry.userId,
        name: entry.name,
        login: entry.login,
        role: entry.role,
        roleLabel: entry.roleLabel,
        department: entry.department,
        companyScope: entry.companyScope,
        onlineAt: entry.onlineAt,
        lastSeenAt: entry.lastSeenAt,
        isCurrentUser: Boolean(this.currentUser?.id && entry.userId === String(this.currentUser.id))
      });
    }
    return list.sort((a, b) => {
      if (a.isCurrentUser && !b.isCurrentUser) return -1;
      if (!a.isCurrentUser && b.isCurrentUser) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
    });
  }

  getLastSeen(userId) {
    if (!userId) return null;
    return this.lastSeenHistory.get(String(userId)) || null;
  }

  getSnapshot() {
    const onlineUsers = this.getOnlineUsers();
    return {
      onlineUsers,
      onlineUserIds: onlineUsers.map((u) => u.userId),
      onlineCount: onlineUsers.length
    };
  }

  emitUpdate() {
    EventBus.emit(PRESENCE_UPDATED_EVENT, this.getSnapshot());
  }
}

export const userPresenceService = new UserPresenceService();
export default userPresenceService;
