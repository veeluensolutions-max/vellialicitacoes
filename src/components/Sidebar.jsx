import React, { useState, useEffect } from 'react';
import {
  Compass,
  FileText,
  Globe,
  KeyRound,
  Archive,
  LogOut,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  CheckCircle2,
  Sun,
  Moon,
  MessageSquare,
  FolderLock,
  History,
  CalendarDays,
  TrendingUp,
  Briefcase,
  BarChart3
} from 'lucide-react';
import { isFeatureEnabled } from '../config/featureFlags';
import { OpportunityService } from '../services/opportunityService';
import { OpportunityRepository } from '../services/opportunityRepository';
import { ExpiredOpportunitiesService } from '../services/expiredOpportunitiesService';
import { sourceRepository } from '../services/sourceRepository';
import {
  sourceCatalogService,
  V2_SOURCES_UPDATED_EVENT
} from '../services/v2/sourceCatalogService';
import {
  alertCenterV2Service,
  V2_ALERTS_UPDATED_EVENT
} from '../services/v2/alertCenterV2Service';
import { authAccessService, matchesCompanyScope } from '../services/authAccessService';
import { internalChatService } from '../services/internalChatService';
import { documentVaultCloudService } from '../services/documentVaultCloudService';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import './Sidebar.css';

export default function Sidebar({
  activeTab,
  setActiveTab,
  mobileOpen,
  setMobileOpen,
  isCollapsed = false,
  setIsCollapsed,
  onSelectCompanyScope,
  currentUser,
  permissions = null,
  onLogout,
  theme = 'light',
  onToggleTheme
}) {
  const [localCollapsed, setLocalCollapsed] = useState(false);
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [expiredList, setExpiredList] = useState(() => ExpiredOpportunitiesService.listAll());
  const resolveActivePortalsCount = () =>
    isFeatureEnabled('v2SourceCatalog')
      ? sourceCatalogService.getCoverageMetrics().active
      : sourceRepository.getActive().length;

  const [activePortalsCount, setActivePortalsCount] = useState(resolveActivePortalsCount);
  const [loginsCount, setLoginsCount] = useState(() => authAccessService.getUsers().length);
  const [chatUnreadTick, setChatUnreadTick] = useState(0);
  const [vaultTick, setVaultTick] = useState(0);
  const [alertsTick, setAlertsTick] = useState(0);

  useEffect(() => {
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, () => {
      setOpportunities(OpportunityService.listAll());
    });
    const unsubExpired = EventBus.subscribe('vellia-expired-updated', () => {
      setExpiredList(ExpiredOpportunitiesService.listAll());
    });
    const unsubSources = EventBus.subscribe('vellia-sources-updated', () => {
      setActivePortalsCount(resolveActivePortalsCount());
    });
    const unsubV2Sources = EventBus.subscribe(V2_SOURCES_UPDATED_EVENT, () => {
      setActivePortalsCount(resolveActivePortalsCount());
    });
    const unsubUsers = EventBus.subscribe('vellia-access-users-updated', () => {
      setLoginsCount(authAccessService.getUsers().length);
    });
    const unsubChat = EventBus.subscribe('vellia-chat-updated', () => {
      setChatUnreadTick((t) => t + 1);
    });
    const unsubUnread = EventBus.subscribe('vellia-chat-unread-changed', () => {
      setChatUnreadTick((t) => t + 1);
    });
    const unsubVault = EventBus.subscribe('vellia-vault-updated', () => {
      setVaultTick((t) => t + 1);
    });
    const unsubV2Alerts = EventBus.subscribe(V2_ALERTS_UPDATED_EVENT, () => {
      setAlertsTick((t) => t + 1);
    });
    return () => {
      if (typeof unsubOpps === 'function') unsubOpps();
      if (typeof unsubExpired === 'function') unsubExpired();
      if (typeof unsubSources === 'function') unsubSources();
      if (typeof unsubV2Sources === 'function') unsubV2Sources();
      if (typeof unsubUsers === 'function') unsubUsers();
      if (typeof unsubChat === 'function') unsubChat();
      if (typeof unsubUnread === 'function') unsubUnread();
      if (typeof unsubVault === 'function') unsubVault();
      if (typeof unsubV2Alerts === 'function') unsubV2Alerts();
    };
  }, []);

  const collapsed = typeof isCollapsed === 'boolean' ? isCollapsed : localCollapsed;
  const toggleCollapsed = () => {
    if (setIsCollapsed) {
      setIsCollapsed(!collapsed);
    } else {
      setLocalCollapsed(!localCollapsed);
    }
  };

  const lockedScope = permissions?.lockedCompanyScope || null;
  const activeNonDiscarded = opportunities.filter(
    (o) => !OpportunityRepository.isDiscardedItem(o)
  );
  const visibleOpportunities = lockedScope
    ? activeNonDiscarded.filter((o) => matchesCompanyScope(o, lockedScope))
    : activeNonDiscarded;
  const expiredCount = lockedScope
    ? expiredList.filter((o) => matchesCompanyScope(o, lockedScope)).length
    : expiredList.length;

  const totalEditais = visibleOpportunities.length;
  const goCount = visibleOpportunities.filter(
    (o) => o.decision === 'GO' || o.status === 'Participando' || o.status === 'Interessante' || o.status === 'Go'
  ).length;

  void chatUnreadTick;
  void vaultTick;
  void alertsTick;
  const unreadV2AlertsCount = isFeatureEnabled('v2CommercialPipeline')
    ? alertCenterV2Service.getUnreadCount(currentUser?.id || 'default-user', lockedScope || 'ALL')
    : 0;
  const chatUnreadCount = currentUser?.id
    ? internalChatService.getTotalUnreadCount(currentUser.id, lockedScope)
    : 0;
  const vaultEnabled = isFeatureEnabled('v2DocumentVault');
  const vaultStats = vaultEnabled
    ? documentVaultCloudService.getAlertStats(lockedScope || 'ALL')
    : { total: 0, expired: 0, critical: 0 };
  const urgentAgenda7dCount =
    visibleOpportunities.filter((o) => typeof o.daysLeft === 'number' && o.daysLeft >= 0 && o.daysLeft <= 7).length +
    vaultStats.critical;

  const primaryNav = [
    { id: 'radar', label: 'Radar de Serviços', icon: Compass },
    { id: 'oportunidades', label: 'Editais Abertos', icon: FileText, badge: String(totalEditais) },
    ...(isFeatureEnabled('v2FutureRadar')
      ? [{ id: 'futuras', label: 'Contratações Futuras', icon: TrendingUp }]
      : []),
    ...(isFeatureEnabled('v2PrivateProcurement')
      ? [{ id: 'privadas', label: 'Compras Privadas', icon: Briefcase }]
      : []),
    ...(isFeatureEnabled('v2CommercialPipeline')
      ? [{
          id: 'funil',
          label: 'Funil & Indicadores',
          icon: BarChart3,
          badge: unreadV2AlertsCount > 0 ? String(unreadV2AlertsCount) : undefined,
          badgeTone: unreadV2AlertsCount > 0 ? 'warning' : undefined
        }]
      : []),
    {
      id: 'agenda',
      label: 'Agenda de Prazos',
      icon: CalendarDays,
      badge: urgentAgenda7dCount > 0 ? String(urgentAgenda7dCount) : undefined,
      badgeTone: urgentAgenda7dCount > 0 ? 'warning' : undefined
    },
    { id: 'vencidas', label: 'Licitações Vencidas', icon: Archive, badge: String(expiredCount) },
    ...(vaultEnabled
      ? [{
          id: 'cofre',
          label: 'Cofre de Certidões',
          icon: FolderLock,
          badge: vaultStats.expired > 0 ? `${vaultStats.expired}!` : String(vaultStats.total),
          badgeTone: vaultStats.expired > 0 ? 'danger' : vaultStats.critical > 0 ? 'warning' : undefined
        }]
      : []),
    {
      id: 'chat',
      label: 'Chat da Equipe',
      icon: MessageSquare,
      badge: chatUnreadCount > 0 ? String(chatUnreadCount) : undefined
    }
  ];

  const canManageAccess = permissions ? permissions.canManageAccess === true : true;
  const canViewAuditLogs = permissions ? permissions.canViewAuditLogs === true : false;
  const managementNav = [
    { id: 'portais', label: 'Portais Conectados', icon: Globe, badge: String(activePortalsCount) },
    ...(canManageAccess
      ? [{ id: 'acessos', label: 'Acessos & Logins', icon: KeyRound, badge: String(loginsCount) }]
      : []),
    ...(canViewAuditLogs
      ? [{ id: 'auditoria', label: 'Auditoria', icon: History }]
      : [])
  ];

  const handleSelect = (id) => {
    setActiveTab(id);
    if (setMobileOpen) setMobileOpen(false);
  };

  const renderItem = (item) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => handleSelect(item.id)}
          className={`nav-link ${isActive ? 'active' : ''}`}
          title={collapsed ? item.label : undefined}
        >
          <div className="nav-link-content">
            <Icon size={17} strokeWidth={1.75} className="nav-icon" />
            {!collapsed && <span className="nav-text">{item.label}</span>}
          </div>
          {!collapsed && item.badge !== undefined && (
            <span className={`nav-badge ${item.badgeTone ? `nav-badge-${item.badgeTone}` : ''}`}>
              {item.badge}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <>
      {mobileOpen && (
        <div className="sidebar-backdrop" onClick={() => setMobileOpen(false)} />
      )}
      <aside className={`sidebar-container ${mobileOpen ? 'mobile-open' : ''} ${collapsed ? 'collapsed' : ''}`}>
        {/* Marca */}
        <div className="sidebar-header">
          <div className="brand-wrapper" onClick={() => handleSelect('radar')} title="Vellia Licitações">
            <div className="brand-logo-box">
              <img src="/favicon.png" alt="Vellia Licitações" />
            </div>
            {!collapsed && (
              <div className="brand-text-block">
                <div className="brand-title-row">
                  <span className="brand-title-main">VELLIA</span>
                  <span className="brand-tag">LICITAÇÕES</span>
                </div>
                <span className="brand-subtitle">Veeluen & Excelência</span>
              </div>
            )}
          </div>

          <button
            type="button"
            className="sidebar-close-btn"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>

        {/* Navegação */}
        <nav className="sidebar-nav">
          <div className="nav-section-group">
            {!collapsed && <div className="nav-group-label">Monitoramento</div>}
            <ul className="nav-list">
              {primaryNav.map(renderItem)}
              {goCount > 0 && !collapsed && (
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      if (onSelectCompanyScope) onSelectCompanyScope(lockedScope || 'ALL');
                      handleSelect('oportunidades');
                      setTimeout(() => {
                        window.dispatchEvent(new CustomEvent('vellia-filter-opportunities', {
                          detail: { decisionFilter: 'CONCORRER' }
                        }));
                      }, 50);
                    }}
                    className="nav-link"
                  >
                    <div className="nav-link-content">
                      <CheckCircle2 size={17} strokeWidth={1.75} className="nav-icon" style={{ color: '#34D399' }} />
                      <span className="nav-text">Para Concorrer</span>
                    </div>
                    <span className="nav-badge">{goCount}</span>
                  </button>
                </li>
              )}
            </ul>
          </div>

          <div className="nav-section-group">
            {!collapsed && <div className="nav-group-label">Configuração</div>}
            <ul className="nav-list">
              {managementNav.map(renderItem)}
            </ul>
          </div>
        </nav>

        {/* Rodapé */}
        <div className="sidebar-footer">
          {onToggleTheme && (
            <button
              type="button"
              className="sidebar-theme-btn"
              onClick={onToggleTheme}
              title={theme === 'dark' ? 'Mudar para Claro Corporativo' : 'Mudar para Escuro Sóbrio'}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                {theme === 'dark' ? <Sun size={15} strokeWidth={1.75} /> : <Moon size={15} strokeWidth={1.75} />}
                {!collapsed && <span>{theme === 'dark' ? 'Tema Claro' : 'Tema Escuro'}</span>}
              </span>
            </button>
          )}

          {!collapsed ? (
            <div className="sidebar-user-card">
              <div className="user-avatar-circle">
                <span>{(currentUser?.name || 'VL').slice(0, 2).toUpperCase()}</span>
              </div>
              <div className="user-info-text">
                <span className="user-name">{currentUser?.name || 'Administrador'}</span>
                <span className="user-role">{currentUser?.roleLabel || 'Vellia Licitações'}</span>
              </div>
              {onLogout && (
                <button
                  type="button"
                  className="sidebar-icon-btn danger"
                  onClick={onLogout}
                  title="Sair / Bloquear sessão"
                  aria-label="Sair"
                >
                  <LogOut size={15} strokeWidth={1.75} />
                </button>
              )}
              <button
                type="button"
                className="sidebar-icon-btn desktop-collapse-btn"
                onClick={toggleCollapsed}
                title="Recolher menu"
                aria-label="Recolher menu"
              >
                <PanelLeftClose size={15} strokeWidth={1.75} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="sidebar-icon-btn desktop-collapse-btn"
              style={{ width: '100%' }}
              onClick={toggleCollapsed}
              title="Expandir menu"
              aria-label="Expandir menu"
            >
              <PanelLeftOpen size={16} strokeWidth={1.75} />
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
