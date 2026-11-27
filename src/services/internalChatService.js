/**
 * VELLIA LICITAÇÕES — SERVIÇO DE CHAT INTERNO EM TEMPO REAL ENTRE USUÁRIOS
 *
 * Arquitetura híbrida com zero atrito:
 * 1. Usa a tabela dedicada public.internal_chat_messages no Supabase quando disponível.
 * 2. Se a migração SQL ainda não tiver sido aplicada, opera automaticamente em nuvem
 *    via public.audit_logs (module = 'INTERNAL_CHAT') + WebSocket Broadcast em sub-segundo,
 *    garantindo funcionamento imediato entre diferentes computadores sem bloqueio!
 */

import { supabaseClient } from './cloud/supabaseClient.js';
import { supabaseRealtimeService } from './cloud/supabaseRealtimeService.js';
import { EventBus } from './eventBus.js';

const MESSAGES_STORAGE_KEY = 'vellia_internal_chat_messages_v1';
const LAST_READ_STORAGE_KEY = 'vellia_internal_chat_last_read_v1';
const AUDIT_CHAT_MODULE = 'INTERNAL_CHAT';
const AUDIT_CHAT_ACTION = 'CHAT_MESSAGE';
const BROADCAST_EVENT = 'internal-chat-message';
const BROADCAST_DELETE_EVENT = 'internal-chat-delete';

export const STATIC_CHAT_CHANNELS = [
  {
    id: 'channel:geral',
    name: 'Geral da Equipe',
    slug: 'geral',
    description: 'Avisos corporativos e alinhamento geral entre Veeluen e Excelência.',
    scope: 'ALL'
  },
  {
    id: 'channel:prazos',
    name: 'Prazos & Propostas',
    slug: 'prazos-editais',
    description: 'Coordenação de habilitação, certidões, visitas técnicas e envio de propostas.',
    scope: 'ALL'
  },
  {
    id: 'channel:veeluen',
    name: 'Veeluen Solutions',
    slug: 'veeluen',
    description: 'Operação de ETE/ETA, tratamento de efluentes, NR-13, caldeiras e SPDA.',
    scope: 'veeluen-solutions'
  },
  {
    id: 'channel:excelencia',
    name: 'Excelência Ambiental',
    slug: 'excelencia',
    description: 'Emissões atmosféricas, qualidade do ar, amostragem isocinética e ruído.',
    scope: 'excelencia-ambiental'
  }
];

export function buildDmRoomId(userIdA, userIdB) {
  const sorted = [String(userIdA || '').trim(), String(userIdB || '').trim()].sort();
  return `dm:${sorted[0]}__${sorted[1]}`;
}

export function isUserParticipantInRoom(roomId, userId, lockedCompanyScope = null) {
  if (!roomId) return false;
  if (roomId.startsWith('dm:')) {
    if (!userId) return false;
    const parts = roomId.slice(3).split('__');
    return parts.includes(String(userId));
  }
  const ch = STATIC_CHAT_CHANNELS.find((c) => c.id === roomId);
  if (!ch) return true;
  if (!lockedCompanyScope || ch.scope === 'ALL') return true;
  return ch.scope === lockedCompanyScope;
}

class InternalChatService {
  constructor() {
    this.messages = this.loadLocalMessages();
    this.lastReadByRoom = this.loadLastReadMap();
    this.storageMode = 'auto'; // 'dedicated' | 'fallback_cloud' | 'local'
    this.pollTimer = null;
    this.isSyncing = false;
    this.activeUserId = null;
    this.activeRoomId = null;

    // Escuta broadcasts WebSocket em sub-segundo
    EventBus.subscribe('vellia-realtime-broadcast-received', (payload) => {
      if (!payload) return;
      const evt = payload.event;
      const data = payload.payload;
      if (evt === BROADCAST_EVENT && data?.id) {
        this.mergeIncomingMessages([data], { emitNotification: true });
      } else if (evt === BROADCAST_DELETE_EVENT && data?.id) {
        this.removeLocalMessage(data.id);
      }
    });

    // Escuta eventos postgres_changes da tabela dedicada public.internal_chat_messages
    EventBus.subscribe('vellia-chat-postgres-change', (payload) => {
      if (!payload) return;
      this.applyRealtimeChange(payload.eventType, payload.record, payload.oldRecord);
    });
  }

  loadLocalMessages() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(MESSAGES_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {}
    return [];
  }

  saveLocalMessages(list) {
    // Mantém ordenado cronologicamente (mais antigas -> mais recentes) limitado às 400 últimas
    const sorted = [...list]
      .filter((m) => m && m.id && m.roomId)
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
      .slice(-400);

    this.messages = sorted;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(MESSAGES_STORAGE_KEY, JSON.stringify(sorted));
      }
    } catch {}
    EventBus.emit('vellia-chat-updated', { messages: this.messages });
  }

  loadLastReadMap() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(LAST_READ_STORAGE_KEY);
        if (raw) return JSON.parse(raw) || {};
      }
    } catch {}
    return {};
  }

  saveLastReadMap(map) {
    this.lastReadByRoom = map;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(LAST_READ_STORAGE_KEY, JSON.stringify(map));
      }
    } catch {}
    EventBus.emit('vellia-chat-unread-changed', {});
  }

  setActiveContext({ userId = null, roomId = null } = {}) {
    if (userId !== undefined) this.activeUserId = userId;
    if (roomId !== undefined) this.activeRoomId = roomId;
  }

  markRoomAsRead(roomId, userId = this.activeUserId) {
    if (!roomId || !userId) return;
    const key = `${userId}::${roomId}`;
    const next = { ...this.lastReadByRoom, [key]: new Date().toISOString() };
    this.saveLastReadMap(next);
  }

  getUnreadCountForRoom(roomId, userId = this.activeUserId) {
    if (!roomId || !userId) return 0;
    const key = `${userId}::${roomId}`;
    const lastReadIso = this.lastReadByRoom[key];
    const lastReadTs = lastReadIso ? new Date(lastReadIso).getTime() : 0;

    return this.messages.filter((m) => {
      if (m.roomId !== roomId) return false;
      if (m.senderId === userId) return false;
      const msgTs = new Date(m.createdAt).getTime();
      return msgTs > lastReadTs;
    }).length;
  }

  getTotalUnreadCount(userId = this.activeUserId, lockedCompanyScope = null) {
    if (!userId) return 0;
    const seenRooms = new Set();
    let total = 0;
    for (const m of this.messages) {
      if (!m?.roomId || seenRooms.has(m.roomId)) continue;
      if (!isUserParticipantInRoom(m.roomId, userId, lockedCompanyScope)) continue;
      seenRooms.add(m.roomId);
      total += this.getUnreadCountForRoom(m.roomId, userId);
    }
    return total;
  }

  getMessagesForRoom(roomId) {
    if (!roomId) return [];
    return this.messages.filter((m) => m.roomId === roomId);
  }

  getLastMessageForRoom(roomId) {
    const list = this.getMessagesForRoom(roomId);
    return list.length > 0 ? list[list.length - 1] : null;
  }

  mapDedicatedRow(row) {
    if (!row) return null;
    return {
      id: row.id,
      roomId: row.room_id,
      roomType: row.room_type || (String(row.room_id || '').startsWith('dm:') ? 'dm' : 'channel'),
      senderId: row.sender_id,
      senderName: row.sender_name,
      senderRole: row.sender_role || 'Equipe',
      recipientId: row.recipient_id || null,
      content: row.content || '',
      opportunityRef: row.opportunity_id
        ? {
            id: row.opportunity_id,
            number: row.opportunity_number || '',
            client: row.opportunity_client || ''
          }
        : null,
      createdAt: row.created_at || new Date().toISOString()
    };
  }

  mapAuditFallbackRow(row) {
    if (!row || row.module !== AUDIT_CHAT_MODULE || row.action !== AUDIT_CHAT_ACTION) return null;
    const data = row.diff_after;
    if (!data || !data.id || !data.roomId) return null;
    return {
      id: data.id,
      roomId: data.roomId,
      roomType: data.roomType || (String(data.roomId).startsWith('dm:') ? 'dm' : 'channel'),
      senderId: data.senderId,
      senderName: data.senderName || row.user_name || 'Usuário',
      senderRole: data.senderRole || 'Equipe',
      recipientId: data.recipientId || null,
      content: data.content || '',
      opportunityRef: data.opportunityRef || null,
      createdAt: data.createdAt || row.timestamp || new Date().toISOString()
    };
  }

  mergeIncomingMessages(incomingList, { emitNotification = false } = {}) {
    if (!Array.isArray(incomingList) || incomingList.length === 0) return 0;
    const map = new Map(this.messages.map((m) => [m.id, m]));
    let added = 0;
    for (const msg of incomingList) {
      if (!msg?.id || !msg?.roomId) continue;
      if (!map.has(msg.id)) {
        added++;
      }
      map.set(msg.id, msg);
    }
    if (added > 0 || incomingList.length > 0) {
      this.saveLocalMessages(Array.from(map.values()));
      if (this.activeRoomId && this.activeUserId) {
        const hasInActive = incomingList.some((m) => m.roomId === this.activeRoomId);
        if (hasInActive) {
          this.markRoomAsRead(this.activeRoomId, this.activeUserId);
        }
      }
      if (emitNotification && added > 0) {
        EventBus.emit('vellia-chat-unread-changed', {});
      }
    }
    return added;
  }

  removeLocalMessage(id) {
    if (!id) return;
    const filtered = this.messages.filter((m) => m.id !== id);
    if (filtered.length !== this.messages.length) {
      this.saveLocalMessages(filtered);
    }
  }

  /**
   * Aplica evento postgres_changes da tabela dedicada public.internal_chat_messages
   */
  applyRealtimeChange(eventType, record, oldRecord) {
    if (eventType === 'DELETE' && oldRecord?.id) {
      this.removeLocalMessage(oldRecord.id);
      return;
    }
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && record) {
      const mapped = this.mapDedicatedRow(record);
      if (mapped) {
        this.mergeIncomingMessages([mapped], { emitNotification: true });
      }
    }
  }

  /**
   * Busca mensagens da nuvem (tenta tabela dedicada; se ainda não existir, usa fallback nuvem audit_logs)
   */
  async syncWithCloud() {
    if (!supabaseClient.isConfigured() || this.isSyncing) {
      return { synced: false, mode: this.storageMode, count: this.messages.length };
    }

    this.isSyncing = true;
    try {
      // 1. Tenta tabela dedicada public.internal_chat_messages
      if (this.storageMode !== 'fallback_cloud') {
        const dedicatedUrl = `${supabaseClient.config.url}/rest/v1/internal_chat_messages?order=created_at.desc&limit=250`;
        const resp = await fetch(dedicatedUrl, {
          method: 'GET',
          headers: supabaseClient.getHeaders()
        });

        if (resp.ok) {
          this.storageMode = 'dedicated';
          const rows = await resp.json();
          const mapped = (rows || []).map((r) => this.mapDedicatedRow(r)).filter(Boolean);
          this.mergeIncomingMessages(mapped);
          return { synced: true, mode: 'dedicated', count: this.messages.length };
        }

        // 404 / PGRST205: tabela dedicada ainda não criada -> ativa fallback transparente em nuvem
        if (resp.status === 404 || resp.status === 400) {
          this.storageMode = 'fallback_cloud';
        }
      }

      // 2. Fallback em nuvem via public.audit_logs (já existente e ativa no Supabase!)
      const fallbackUrl = `${supabaseClient.config.url}/rest/v1/audit_logs?module=eq.${AUDIT_CHAT_MODULE}&action=eq.${AUDIT_CHAT_ACTION}&order=timestamp.desc&limit=250`;
      const fbResp = await fetch(fallbackUrl, {
        method: 'GET',
        headers: supabaseClient.getHeaders()
      });

      if (fbResp.ok) {
        this.storageMode = 'fallback_cloud';
        const rows = await fbResp.json();
        const mapped = (rows || []).map((r) => this.mapAuditFallbackRow(r)).filter(Boolean);
        this.mergeIncomingMessages(mapped);
        return { synced: true, mode: 'fallback_cloud', count: this.messages.length };
      }

      return { synced: false, mode: 'local', count: this.messages.length };
    } catch (err) {
      console.warn('[InternalChat] Falha suave ao sincronizar chat:', err.message);
      return { synced: false, mode: this.storageMode, error: err.message };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Envia mensagem com atualização otimista + persistência no Supabase + Broadcast WebSocket instantâneo
   */
  async sendMessage({ roomId, sender, content, recipientId = null, opportunityRef = null }) {
    const cleanText = String(content || '').trim();
    if (!cleanText) throw new Error('Digite uma mensagem antes de enviar.');
    if (!roomId || !sender?.id) throw new Error('Sessão ou sala inválida.');

    const msg = {
      id: `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      roomId,
      roomType: roomId.startsWith('dm:') ? 'dm' : 'channel',
      senderId: sender.id,
      senderName: sender.name || sender.login || 'Usuário',
      senderRole: sender.roleLabel || sender.role || 'Equipe',
      recipientId: recipientId || null,
      content: cleanText,
      opportunityRef: opportunityRef
        ? {
            id: opportunityRef.id,
            number: opportunityRef.number || '',
            client: opportunityRef.client || ''
          }
        : null,
      createdAt: new Date().toISOString()
    };

    // 1. Atualiza UI imediatamente (otimista) e marca sala como lida para o remetente
    this.mergeIncomingMessages([msg]);
    this.markRoomAsRead(roomId, sender.id);

    // 2. Broadcast instantâneo via WebSocket Realtime para colegas conectados
    try {
      supabaseRealtimeService.sendBroadcast(BROADCAST_EVENT, msg);
    } catch {}

    // 3. Persiste no Supabase
    if (supabaseClient.isConfigured()) {
      try {
        if (this.storageMode !== 'fallback_cloud') {
          const row = {
            id: msg.id,
            room_id: msg.roomId,
            room_type: msg.roomType,
            sender_id: msg.senderId,
            sender_name: msg.senderName,
            sender_role: msg.senderRole,
            recipient_id: msg.recipientId,
            content: msg.content,
            opportunity_id: msg.opportunityRef?.id || null,
            opportunity_number: msg.opportunityRef?.number || null,
            opportunity_client: msg.opportunityRef?.client || null,
            created_at: msg.createdAt
          };
          const resp = await fetch(`${supabaseClient.config.url}/rest/v1/internal_chat_messages`, {
            method: 'POST',
            headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
            body: JSON.stringify(row)
          });

          if (resp.ok) {
            this.storageMode = 'dedicated';
            return { message: msg, persisted: true, mode: 'dedicated' };
          }
          if (resp.status === 404 || resp.status === 400) {
            this.storageMode = 'fallback_cloud';
          }
        }

        // Persistência via fallback nuvem (public.audit_logs)
        const ok = await supabaseClient.insertAuditLog({
          userName: msg.senderName,
          module: AUDIT_CHAT_MODULE,
          action: AUDIT_CHAT_ACTION,
          object: msg.roomId,
          diffAfter: msg,
          result: 'SUCESSO',
          timestamp: msg.createdAt
        });
        return { message: msg, persisted: Boolean(ok), mode: 'fallback_cloud' };
      } catch (err) {
        console.warn('[InternalChat] Erro ao persistir mensagem na nuvem:', err.message);
      }
    }

    return { message: msg, persisted: false, mode: 'local' };
  }

  /**
   * Remove mensagem (quando tabela dedicada está ativa ou localmente)
   */
  async deleteMessage(messageId) {
    if (!messageId) return false;
    this.removeLocalMessage(messageId);
    try {
      supabaseRealtimeService.sendBroadcast(BROADCAST_DELETE_EVENT, { id: messageId });
    } catch {}

    if (supabaseClient.isConfigured() && this.storageMode === 'dedicated') {
      try {
        await fetch(
          `${supabaseClient.config.url}/rest/v1/internal_chat_messages?id=eq.${encodeURIComponent(messageId)}`,
          {
            method: 'DELETE',
            headers: supabaseClient.getHeaders()
          }
        );
      } catch {}
    }
    return true;
  }

  startPolling(intervalSeconds = 12) {
    this.stopPolling();
    this.syncWithCloud().catch(() => {});
    this.pollTimer = setInterval(() => {
      this.syncWithCloud().catch(() => {});
    }, Math.max(intervalSeconds * 1000, 6000));
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

export const internalChatService = new InternalChatService();
export default internalChatService;
