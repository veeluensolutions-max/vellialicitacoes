import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Hash,
  Send,
  Search,
  Paperclip,
  FileText,
  X,
  RefreshCw,
  MessageSquare,
  Trash2,
  Users,
  ExternalLink
} from 'lucide-react';
import {
  internalChatService,
  STATIC_CHAT_CHANNELS,
  buildDmRoomId
} from '../services/internalChatService';
import { authAccessService, matchesCompanyScope } from '../services/authAccessService';
import { OpportunityService } from '../services/opportunityService';
import { OpportunityRepository } from '../services/opportunityRepository';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import {
  userPresenceService,
  PRESENCE_UPDATED_EVENT
} from '../services/userPresenceService';
import OpportunityDetailModal from './OpportunityDetailModal';
import './TeamChatView.css';

function getInitials(name = '') {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'VL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatTimeBr(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatDateHeading(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const sameDay = (a, b) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();

  if (sameDay(d, now)) return 'Hoje';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(d, yesterday)) return 'Ontem';
  return d.toLocaleDateString('pt-BR');
}

export default function TeamChatView({ currentUser, permissions = null }) {
  const lockedScope = permissions?.lockedCompanyScope || null;

  const availableChannels = useMemo(() => {
    return STATIC_CHAT_CHANNELS.filter((ch) => {
      if (!lockedScope || ch.scope === 'ALL') return true;
      return ch.scope === lockedScope;
    });
  }, [lockedScope]);

  const [users, setUsers] = useState(() => authAccessService.getUsers());
  const [presenceSnapshot, setPresenceSnapshot] = useState(() => userPresenceService.getSnapshot());
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [activeRoomId, setActiveRoomId] = useState(() => availableChannels[0]?.id || 'channel:geral');
  const [messagesTick, setMessagesTick] = useState(0);
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [messageSearch, setMessageSearch] = useState('');
  const [showMsgSearch, setShowMsgSearch] = useState(false);

  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [sendError, setSendError] = useState('');

  // Vínculo com edital aberto
  const [showOppPicker, setShowOppPicker] = useState(false);
  const [oppPickerQuery, setOppPickerQuery] = useState('');
  const [attachedOpp, setAttachedOpp] = useState(null);
  const [detailOppId, setDetailOppId] = useState(null);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);

  useEffect(() => {
    internalChatService.setActiveContext({
      userId: currentUser?.id || null,
      roomId: activeRoomId
    });
    if (currentUser?.id && activeRoomId) {
      internalChatService.markRoomAsRead(activeRoomId, currentUser.id);
    }
    return () => {
      internalChatService.setActiveContext({ roomId: null });
    };
  }, [activeRoomId, currentUser?.id]);

  useEffect(() => {
    const unsubChat = EventBus.subscribe('vellia-chat-updated', () => {
      setMessagesTick((t) => t + 1);
    });
    const unsubUnread = EventBus.subscribe('vellia-chat-unread-changed', () => {
      setMessagesTick((t) => t + 1);
    });
    const unsubUsers = EventBus.subscribe('vellia-access-users-updated', () => {
      setUsers(authAccessService.getUsers());
    });
    const unsubPresence = EventBus.subscribe(PRESENCE_UPDATED_EVENT, (snap) => {
      setPresenceSnapshot(snap || userPresenceService.getSnapshot());
    });
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, () => {
      setOpportunities(OpportunityService.listAll());
    });

    setPresenceSnapshot(userPresenceService.getSnapshot());
    internalChatService.syncWithCloud().catch(() => {});

    return () => {
      if (typeof unsubChat === 'function') unsubChat();
      if (typeof unsubUnread === 'function') unsubUnread();
      if (typeof unsubUsers === 'function') unsubUsers();
      if (typeof unsubPresence === 'function') unsubPresence();
      if (typeof unsubOpps === 'function') unsubOpps();
    };
  }, []);

  const onlineIdsSet = useMemo(() => {
    const ids = new Set(presenceSnapshot?.onlineUserIds || []);
    if (currentUser?.id) ids.add(String(currentUser.id));
    return ids;
  }, [presenceSnapshot, currentUser?.id]);

  const onlineUsersNow = useMemo(() => {
    const byId = new Map();
    for (const u of users) {
      if (u && u.status === 'ATIVO' && onlineIdsSet.has(String(u.id))) {
        byId.set(String(u.id), {
          id: String(u.id),
          name: u.name,
          roleLabel: u.roleLabel || u.role,
          isMe: Boolean(currentUser?.id && String(u.id) === String(currentUser.id))
        });
      }
    }
    for (const p of presenceSnapshot?.onlineUsers || []) {
      if (p?.userId && !byId.has(String(p.userId))) {
        byId.set(String(p.userId), {
          id: String(p.userId),
          name: p.name,
          roleLabel: p.roleLabel || p.role,
          isMe: Boolean(currentUser?.id && String(p.userId) === String(currentUser.id))
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => {
      if (a.isMe && !b.isMe) return -1;
      if (!a.isMe && b.isMe) return 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
    });
  }, [users, onlineIdsSet, presenceSnapshot, currentUser?.id]);

  const colleagues = useMemo(() => {
    return users
      .filter((u) => {
        if (!u || u.status !== 'ATIVO') return false;
        if (currentUser?.id && u.id === currentUser.id) return false;
        return true;
      })
      .sort((a, b) => {
        const aOn = onlineIdsSet.has(String(a.id)) ? 1 : 0;
        const bOn = onlineIdsSet.has(String(b.id)) ? 1 : 0;
        if (aOn !== bOn) return bOn - aOn;
        return String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
      });
  }, [users, currentUser?.id, onlineIdsSet]);

  const onlineColleaguesCount = useMemo(
    () => colleagues.filter((c) => onlineIdsSet.has(String(c.id))).length,
    [colleagues, onlineIdsSet]
  );

  const filteredChannels = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return availableChannels;
    return availableChannels.filter(
      (c) => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q)
    );
  }, [availableChannels, sidebarSearch]);

  const filteredColleagues = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase();
    if (!q) return colleagues;
    return colleagues.filter(
      (u) =>
        (u.name || '').toLowerCase().includes(q) ||
        (u.login || '').toLowerCase().includes(q) ||
        (u.department || '').toLowerCase().includes(q)
    );
  }, [colleagues, sidebarSearch]);

  const roomMeta = useMemo(() => {
    const ch = availableChannels.find((c) => c.id === activeRoomId);
    if (ch) {
      return {
        type: 'channel',
        title: `#${ch.slug}`,
        displayName: ch.name,
        subtitle: ch.description,
        recipientId: null
      };
    }
    if (activeRoomId.startsWith('dm:')) {
      const target = colleagues.find(
        (u) => buildDmRoomId(currentUser?.id, u.id) === activeRoomId
      );
      if (target) {
        return {
          type: 'dm',
          title: target.name,
          displayName: target.name,
          subtitle: `${target.roleLabel || target.role} • ${target.department || 'Equipe Vellia'}`,
          recipientId: target.id,
          user: target
        };
      }
    }
    return {
      type: 'channel',
      title: '#geral',
      displayName: 'Geral da Equipe',
      subtitle: 'Comunicação interna em tempo real',
      recipientId: null
    };
  }, [activeRoomId, availableChannels, colleagues, currentUser?.id]);

  const roomMessages = useMemo(() => {
    void messagesTick;
    const all = internalChatService.getMessagesForRoom(activeRoomId);
    if (!messageSearch.trim()) return all;
    const q = messageSearch.trim().toLowerCase();
    return all.filter(
      (m) =>
        (m.content || '').toLowerCase().includes(q) ||
        (m.senderName || '').toLowerCase().includes(q) ||
        (m.opportunityRef?.number || '').toLowerCase().includes(q) ||
        (m.opportunityRef?.client || '').toLowerCase().includes(q)
    );
  }, [activeRoomId, messageSearch, messagesTick]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeRoomId, roomMessages.length]);

  const scopedOpportunities = useMemo(() => {
    const active = opportunities.filter((o) => !OpportunityRepository.isDiscardedItem(o));
    const base = lockedScope
      ? active.filter((o) => matchesCompanyScope(o, lockedScope))
      : active;
    const q = oppPickerQuery.trim().toLowerCase();
    if (!q) return base.slice(0, 12);
    return base
      .filter(
        (o) =>
          (o.number || '').toLowerCase().includes(q) ||
          (o.client || '').toLowerCase().includes(q) ||
          (o.object || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [opportunities, lockedScope, oppPickerQuery]);

  const handleManualSync = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await internalChatService.syncWithCloud();
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSend = async (e) => {
    if (e) e.preventDefault();
    if (isSending || !draft.trim() || !currentUser) return;

    setSendError('');
    setIsSending(true);
    const textToSend = draft;
    const oppToAttach = attachedOpp;
    setDraft('');
    setAttachedOpp(null);
    setShowOppPicker(false);

    try {
      await internalChatService.sendMessage({
        roomId: activeRoomId,
        sender: currentUser,
        content: textToSend,
        recipientId: roomMeta.recipientId,
        opportunityRef: oppToAttach
      });
    } catch (err) {
      setDraft(textToSend);
      setAttachedOpp(oppToAttach);
      setSendError(err.message || 'Erro ao enviar mensagem.');
    } finally {
      setIsSending(false);
      textareaRef.current?.focus();
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleDeleteMessage = async (msgId) => {
    await internalChatService.deleteMessage(msgId);
  };

  return (
    <div className="v-page chat-page-root">
      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Chat da Equipe</h1>
          <p className="v-page-subtitle">
            Comunicação interna em tempo real entre usuários da Veeluen Solutions e Excelência Ambiental, com vínculo direto a editais.
          </p>
        </div>

        <div className="v-actions">
          <span
            className="chat-cloud-pill chat-online-pill"
            title={
              onlineUsersNow.length > 0
                ? `Online agora: ${onlineUsersNow.map((u) => (u.isMe ? `${u.name} (Você)` : u.name)).join(', ')}`
                : 'Nenhum usuário online detectado'
            }
          >
            <span className="chat-presence-pulse" />
            <span>
              {onlineUsersNow.length} {onlineUsersNow.length === 1 ? 'online agora' : 'online agora'}
            </span>
          </span>

          <span className="chat-cloud-pill" title="Sincronização em nuvem via Supabase Realtime">
            <span className="v-dot" style={{ background: 'var(--status-success)' }} />
            <span>Tempo real ativo</span>
          </span>

          <button
            type="button"
            className="v-btn v-btn-secondary v-btn-sm"
            onClick={handleManualSync}
            disabled={isRefreshing}
          >
            <RefreshCw size={13} strokeWidth={1.85} className={isRefreshing ? 'spinning' : ''} />
            <span>Sincronizar</span>
          </button>
        </div>
      </div>

      <div className="chat-workspace v-panel">
        {/* Coluna Esquerda: Canais + Mensagens Diretas */}
        <aside className="chat-sidebar">
          <div className="chat-sidebar-search">
            <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
            <input
              type="text"
              placeholder="Filtrar canal ou colega..."
              value={sidebarSearch}
              onChange={(e) => setSidebarSearch(e.target.value)}
            />
          </div>

          <div className="chat-sidebar-scroll">
            <div className="chat-group">
              <div className="chat-group-label">Canais da Equipe</div>
              {filteredChannels.map((ch) => {
                const isActive = activeRoomId === ch.id;
                const unread = internalChatService.getUnreadCountForRoom(ch.id, currentUser?.id);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    className={`chat-room-item ${isActive ? 'active' : ''}`}
                    onClick={() => setActiveRoomId(ch.id)}
                  >
                    <div className="chat-room-left">
                      <span className="chat-hash-box">
                        <Hash size={13} strokeWidth={2} />
                      </span>
                      <div className="chat-room-text">
                        <span className="chat-room-name">{ch.name}</span>
                        <span className="chat-room-sub">#{ch.slug}</span>
                      </div>
                    </div>
                    {unread > 0 && <span className="chat-unread-pill tabular">{unread}</span>}
                  </button>
                );
              })}
            </div>

            <div className="chat-group">
              <div className="chat-group-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span>Mensagens Diretas ({colleagues.length})</span>
                <span style={{ color: onlineColleaguesCount > 0 ? 'var(--status-success)' : 'var(--text-light)' }}>
                  {onlineColleaguesCount} online
                </span>
              </div>

              {filteredColleagues.length === 0 ? (
                <div className="chat-empty-dm">
                  <Users size={15} strokeWidth={1.7} />
                  <span>
                    {colleagues.length === 0
                      ? 'Cadastre colegas em Acessos & Logins para conversas diretas.'
                      : 'Nenhum colega encontrado.'}
                  </span>
                </div>
              ) : (
                filteredColleagues.map((colleague) => {
                  const dmRoomId = buildDmRoomId(currentUser?.id, colleague.id);
                  const isActive = activeRoomId === dmRoomId;
                  const unread = internalChatService.getUnreadCountForRoom(dmRoomId, currentUser?.id);
                  const lastMsg = internalChatService.getLastMessageForRoom(dmRoomId);
                  const isOnline = onlineIdsSet.has(String(colleague.id));

                  return (
                    <button
                      key={colleague.id}
                      type="button"
                      className={`chat-room-item ${isActive ? 'active' : ''}`}
                      onClick={() => setActiveRoomId(dmRoomId)}
                    >
                      <div className="chat-room-left">
                        <span className="chat-avatar-wrap" title={isOnline ? 'Online agora' : 'Offline'}>
                          <span className="chat-user-avatar">{getInitials(colleague.name)}</span>
                          <span className={`chat-presence-dot ${isOnline ? 'online' : 'offline'}`} />
                        </span>
                        <div className="chat-room-text">
                          <span className="chat-room-name-row">
                            <span className="chat-room-name">{colleague.name}</span>
                            {isOnline && <span className="chat-online-mini">Online</span>}
                          </span>
                          <span className="chat-room-sub">
                            {lastMsg
                              ? lastMsg.content.slice(0, 28)
                              : isOnline
                                ? `Online • ${colleague.roleLabel || colleague.role}`
                                : `Offline • ${colleague.roleLabel || colleague.role}`}
                          </span>
                        </div>
                      </div>
                      {unread > 0 ? (
                        <span className="chat-unread-pill tabular">{unread}</span>
                      ) : lastMsg ? (
                        <span className="chat-time-mini tabular">{formatTimeBr(lastMsg.createdAt)}</span>
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Coluna Direita: Conversa Ativa */}
        <section className="chat-main">
          <header className="chat-main-header">
            <div className="chat-main-title-wrap">
              {roomMeta.type === 'dm' ? (
                <span className="chat-avatar-wrap">
                  <span className="chat-user-avatar lg">{getInitials(roomMeta.displayName)}</span>
                  <span
                    className={`chat-presence-dot lg ${onlineIdsSet.has(String(roomMeta.recipientId)) ? 'online' : 'offline'}`}
                  />
                </span>
              ) : (
                <span className="chat-hash-box lg">
                  <Hash size={16} strokeWidth={2} />
                </span>
              )}
              <div style={{ minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 className="chat-main-title">{roomMeta.displayName}</h2>
                  {roomMeta.type === 'dm' && (
                    <span
                      className={`chat-header-presence ${onlineIdsSet.has(String(roomMeta.recipientId)) ? 'online' : 'offline'}`}
                    >
                      <span className="v-dot" />
                      {onlineIdsSet.has(String(roomMeta.recipientId)) ? 'Online agora' : 'Offline'}
                    </span>
                  )}
                </div>
                <p className="chat-main-sub">
                  {roomMeta.type === 'channel' && onlineUsersNow.length > 0 ? (
                    <span className="chat-online-strip">
                      <span className="chat-online-strip-label">Online agora:</span>
                      {onlineUsersNow.map((u) => (
                        <span key={u.id} className="chat-online-user-chip">
                          <span className="v-dot" />
                          {u.name}
                          {u.isMe ? ' (Você)' : ''}
                        </span>
                      ))}
                    </span>
                  ) : (
                    roomMeta.subtitle
                  )}
                </p>
              </div>
            </div>

            <div className="chat-main-actions">
              {showMsgSearch && (
                <div className="chat-inline-search">
                  <Search size={13} color="var(--text-light)" />
                  <input
                    type="text"
                    autoFocus
                    placeholder="Buscar na conversa..."
                    value={messageSearch}
                    onChange={(e) => setMessageSearch(e.target.value)}
                  />
                  {messageSearch && (
                    <button type="button" onClick={() => setMessageSearch('')} aria-label="Limpar busca">
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                className={`v-btn v-btn-ghost v-btn-sm v-btn-icon ${showMsgSearch ? 'active' : ''}`}
                onClick={() => {
                  setShowMsgSearch((prev) => !prev);
                  if (showMsgSearch) setMessageSearch('');
                }}
                title="Buscar mensagens nesta conversa"
              >
                <Search size={15} strokeWidth={1.8} />
              </button>
            </div>
          </header>

          {/* Feed de Mensagens */}
          <div className="chat-messages-feed">
            {roomMessages.length === 0 ? (
              <div className="chat-empty-feed">
                <div className="chat-empty-icon">
                  <MessageSquare size={22} strokeWidth={1.6} />
                </div>
                <h3>
                  {messageSearch
                    ? 'Nenhuma mensagem encontrada para sua busca'
                    : `Inicie a conversa em ${roomMeta.displayName}`}
                </h3>
                <p>
                  {messageSearch
                    ? 'Tente outro termo ou limpe o filtro de busca.'
                    : 'Envie uma mensagem para alinhar prazos, certidões ou vincule um edital aberto clicando em "Vincular edital".'}
                </p>
              </div>
            ) : (
              roomMessages.map((msg, idx) => {
                const isMe = currentUser?.id && msg.senderId === currentUser.id;
                const prev = idx > 0 ? roomMessages[idx - 1] : null;
                const dateLabel = formatDateHeading(msg.createdAt);
                const prevDateLabel = prev ? formatDateHeading(prev.createdAt) : '';
                const showDateDivider = dateLabel !== prevDateLabel;

                const isGrouped =
                  !showDateDivider &&
                  prev &&
                  prev.senderId === msg.senderId &&
                  new Date(msg.createdAt).getTime() - new Date(prev.createdAt).getTime() < 5 * 60 * 1000;

                const canDelete = isMe || permissions?.isAdmin;

                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="chat-date-divider">
                        <span>{dateLabel}</span>
                      </div>
                    )}

                    <div className={`chat-msg-row ${isMe ? 'is-me' : 'is-other'} ${isGrouped ? 'is-grouped' : ''}`}>
                      {!isMe && !isGrouped && (
                        <span
                          className="chat-avatar-wrap"
                          title={onlineIdsSet.has(String(msg.senderId)) ? `${msg.senderName} está online agora` : `${msg.senderName} está offline`}
                        >
                          <span className="chat-msg-avatar">{getInitials(msg.senderName)}</span>
                          <span
                            className={`chat-presence-dot ${onlineIdsSet.has(String(msg.senderId)) ? 'online' : 'offline'}`}
                          />
                        </span>
                      )}
                      {!isMe && isGrouped && <span className="chat-msg-avatar-spacer" />}

                      <div className="chat-msg-col">
                        {!isGrouped && (
                          <div className="chat-msg-meta">
                            <span className="chat-msg-sender">{isMe ? 'Você' : msg.senderName}</span>
                            {!isMe && msg.senderRole && (
                              <span className="chat-msg-role">{msg.senderRole}</span>
                            )}
                            <span className="chat-msg-time tabular">{formatTimeBr(msg.createdAt)}</span>
                          </div>
                        )}

                        <div className="chat-bubble-wrap">
                          <div className={`chat-bubble ${isMe ? 'me' : 'other'}`}>
                            <p className="chat-bubble-text">{msg.content}</p>

                            {msg.opportunityRef && (
                              <button
                                type="button"
                                className={`chat-opp-card ${isMe ? 'on-dark' : ''}`}
                                onClick={() => setDetailOppId(msg.opportunityRef.id)}
                                title="Abrir ficha lateral deste edital"
                              >
                                <FileText size={14} strokeWidth={1.85} style={{ flexShrink: 0 }} />
                                <div className="chat-opp-card-text">
                                  <span className="mono">#{msg.opportunityRef.number}</span>
                                  <span>{msg.opportunityRef.client}</span>
                                </div>
                                <ExternalLink size={12} strokeWidth={1.85} style={{ flexShrink: 0 }} />
                              </button>
                            )}
                          </div>

                          {canDelete && (
                            <button
                              type="button"
                              className="chat-msg-delete-btn"
                              onClick={() => handleDeleteMessage(msg.id)}
                              title="Remover mensagem"
                              aria-label="Remover mensagem"
                            >
                              <Trash2 size={13} strokeWidth={1.75} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Compositor de Mensagem */}
          <div className="chat-composer-area">
            {sendError && (
              <div className="v-banner v-banner-error" style={{ marginBottom: '8px', padding: '8px 12px' }}>
                <span>{sendError}</span>
              </div>
            )}

            {showOppPicker && (
              <div className="chat-opp-picker">
                <div className="chat-opp-picker-head">
                  <span className="chat-opp-picker-title">Vincular edital aberto à mensagem</span>
                  <button
                    type="button"
                    className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                    onClick={() => setShowOppPicker(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="chat-opp-picker-search">
                  <Search size={13} color="var(--text-light)" />
                  <input
                    type="text"
                    autoFocus
                    placeholder="Filtrar por número, órgão ou objeto..."
                    value={oppPickerQuery}
                    onChange={(e) => setOppPickerQuery(e.target.value)}
                  />
                </div>
                <div className="chat-opp-picker-list">
                  {scopedOpportunities.length === 0 ? (
                    <div className="chat-opp-picker-empty">Nenhum edital aberto encontrado.</div>
                  ) : (
                    scopedOpportunities.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        className="chat-opp-picker-item"
                        onClick={() => {
                          setAttachedOpp({ id: o.id, number: o.number, client: o.client });
                          setShowOppPicker(false);
                          setOppPickerQuery('');
                          textareaRef.current?.focus();
                        }}
                      >
                        <div className="chat-opp-picker-row">
                          <span className="mono" style={{ fontWeight: 600 }}>#{o.number}</span>
                          <span className="tabular" style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                            {o.endDate}
                          </span>
                        </div>
                        <div className="chat-opp-picker-client">{o.client}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {attachedOpp && (
              <div className="chat-attached-chip">
                <FileText size={13} color="var(--brand-accent)" />
                <span>
                  Edital vinculado: <strong className="mono">#{attachedOpp.number}</strong> — {attachedOpp.client}
                </span>
                <button
                  type="button"
                  onClick={() => setAttachedOpp(null)}
                  aria-label="Remover edital vinculado"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            <form onSubmit={handleSend} className="chat-composer-form">
              <button
                type="button"
                className={`v-btn v-btn-secondary v-btn-sm ${showOppPicker || attachedOpp ? 'active' : ''}`}
                onClick={() => setShowOppPicker((prev) => !prev)}
                title="Vincular um edital aberto a esta mensagem"
              >
                <Paperclip size={14} strokeWidth={1.8} />
                <span className="chat-attach-label">Vincular edital</span>
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                className="chat-composer-input"
                placeholder={`Escreva uma mensagem em ${roomMeta.displayName}... (Enter envia)`}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
              />

              <button
                type="submit"
                className="v-btn v-btn-primary v-btn-sm chat-send-btn"
                disabled={isSending || !draft.trim()}
              >
                <Send size={14} strokeWidth={1.9} />
                <span>Enviar</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      <OpportunityDetailModal
        opportunityId={detailOppId}
        isOpen={Boolean(detailOppId)}
        onClose={() => setDetailOppId(null)}
        permissions={permissions}
      />
    </div>
  );
}
