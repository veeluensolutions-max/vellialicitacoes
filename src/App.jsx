import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import LoginView from './components/LoginView';
import ChunkErrorBoundary from './components/ChunkErrorBoundary';

const RadarConsolidatedView = lazy(() => import('./components/RadarConsolidatedView'));
const OpportunitiesView = lazy(() => import('./components/OpportunitiesView'));
const ExpiredOpportunitiesView = lazy(() => import('./components/ExpiredOpportunitiesView'));
const ConnectedPortalsView = lazy(() => import('./components/ConnectedPortalsView'));
const AccessManagementView = lazy(() => import('./components/AccessManagementView'));
const AuditLogsView = lazy(() => import('./components/AuditLogsView'));
const TeamChatView = lazy(() => import('./components/TeamChatView'));
const DocumentVaultView = lazy(() => import('./components/DocumentVaultView'));
const IntegratedCalendarView = lazy(() => import('./components/IntegratedCalendarView'));
const FutureRadarView = lazy(() => import('./components/FutureRadarView'));
const PrivateProcurementView = lazy(() => import('./components/PrivateProcurementView'));
const CommercialPipelineView = lazy(() => import('./components/CommercialPipelineView'));
import { authAccessService, getUserPermissions } from './services/authAccessService';
import { internalChatService } from './services/internalChatService';
import { userPresenceService } from './services/userPresenceService';
import { OpportunityService } from './services/opportunityService';
import { opportunityRepository } from './services/opportunityRepository';
import { EventBus, VELLIA_EVENTS } from './services/eventBus';
import { cloudSyncService } from './services/cloud/cloudSyncService';
import { isFeatureEnabled } from './config/featureFlags';
import { CheckCircle2, AlertCircle, RefreshCw } from 'lucide-react';
import './App.css';

export default function App() {
  const [activeTab, setActiveTab] = useState('radar');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('vellia_ui_theme_v1') || 'light';
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('vellia_ui_theme_v1', theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  };
  const [lastSyncText, setLastSyncText] = useState(() => {
    const d = new Date();
    return `Hoje às ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncToast, setSyncToast] = useState(null);
  const [selectedCompanyScope, setSelectedCompanyScope] = useState(() => {
    return localStorage.getItem('vellia_selected_company_scope') || 'ALL';
  });
  const [currentUser, setCurrentUser] = useState(() => authAccessService.getCurrentSession());
  const permissions = getUserPermissions(currentUser);
  const effectiveCompanyScope = permissions.lockedCompanyScope || selectedCompanyScope;
  const resolvedActiveTab =
    (activeTab === 'acessos' && !permissions.canManageAccess) ||
    (activeTab === 'auditoria' && !permissions.canViewAuditLogs) ||
    (activeTab === 'funil' && !isFeatureEnabled('v2CommercialPipeline')) ||
    (activeTab === 'cofre' && !isFeatureEnabled('v2DocumentVault'))
      ? 'radar'
      : activeTab;

  useEffect(() => {
    const unsubSession = EventBus.subscribe('vellia-auth-session-changed', (payload) => {
      if (payload && 'user' in payload) {
        setCurrentUser((prev) => {
          const next = payload.user;
          if (
            prev &&
            next &&
            prev.id === next.id &&
            prev.role === next.role &&
            prev.status === next.status &&
            prev.companyScope === next.companyScope &&
            prev.name === next.name
          ) {
            return prev;
          }
          return next;
        });
      }
    });
    if (isFeatureEnabled('v2SupabaseAuth')) {
      authAccessService.restoreSupabaseSessionIfNeeded().catch(() => {});
    }
    return () => {
      if (typeof unsubSession === 'function') unsubSession();
    };
  }, []);

  useEffect(() => {
    if (!currentUser) return;
    if (permissions.lockedCompanyScope) {
      localStorage.setItem('vellia_selected_company_scope', permissions.lockedCompanyScope);
    }
  }, [currentUser, permissions.lockedCompanyScope]);

  const handleSelectCompanyScope = useCallback((scope) => {
    const nextScope = permissions.lockedCompanyScope || scope;
    setSelectedCompanyScope(nextScope);
    localStorage.setItem('vellia_selected_company_scope', nextScope);
    EventBus.emit('vellia-company-scope-changed', { scope: nextScope });
  }, [permissions.lockedCompanyScope]);

  const handleSetActiveTab = useCallback((tab) => {
    if (tab === 'acessos' && !permissions.canManageAccess) {
      setActiveTab('radar');
      return;
    }
    if (tab === 'auditoria' && !permissions.canViewAuditLogs) {
      setActiveTab('radar');
      return;
    }
    if (tab === 'funil' && !isFeatureEnabled('v2CommercialPipeline')) {
      setActiveTab('radar');
      return;
    }
    if (tab === 'cofre' && !isFeatureEnabled('v2DocumentVault')) {
      setActiveTab('radar');
      return;
    }
    setActiveTab(tab);
  }, [permissions.canManageAccess, permissions.canViewAuditLogs]);

  const handleLogout = () => {
    userPresenceService.stop();
    authAccessService.logout();
    setCurrentUser(null);
    setActiveTab('radar');
  };

  const handleLoginSuccess = (loggedUser) => {
    setCurrentUser(loggedUser);
    const nextPerms = getUserPermissions(loggedUser);
    if (nextPerms.lockedCompanyScope) {
      setSelectedCompanyScope(nextPerms.lockedCompanyScope);
      localStorage.setItem('vellia_selected_company_scope', nextPerms.lockedCompanyScope);
    }
    if ((!nextPerms.canManageAccess && activeTab === 'acessos') || (!nextPerms.canViewAuditLogs && activeTab === 'auditoria')) {
      setActiveTab('radar');
    }
  };

  const currentUserId = currentUser?.id || null;

  // Sincronização em nuvem + chat interno; workers pesados no navegador ficam sob feature flag (V2 Seção 6)
  useEffect(() => {
    if (!currentUserId) return;
    const activeUser = authAccessService.getCurrentSession() || { id: currentUserId };
    opportunityRepository.purgeDemoData();
    cloudSyncService.start(300);

    if (isFeatureEnabled('v2SourceCatalog')) {
      import('./services/v2/sourceCatalogService')
        .then(({ sourceCatalogService }) => sourceCatalogService.syncWithCloud())
        .catch(() => {});
      import('./services/v2/buyerCatalogService')
        .then(({ buyerCatalogService }) => buyerCatalogService.syncWithCloud())
        .catch(() => {});
    }

    if (isFeatureEnabled('v2QualificationEngine')) {
      import('./services/v2/taxonomyService')
        .then(({ taxonomyService }) => taxonomyService.syncWithCloud())
        .catch(() => {});
      import('./services/v2/reviewQueueService')
        .then(({ reviewQueueService }) => reviewQueueService.syncWithCloud())
        .catch(() => {});
    }

    if (isFeatureEnabled('v2FutureRadar')) {
      import('./services/v2/futureRadarService')
        .then(({ futureRadarService }) => futureRadarService.syncWithCloud())
        .catch(() => {});
    }

    if (isFeatureEnabled('v2PrivateProcurement')) {
      import('./services/v2/privateProcurementService')
        .then(({ privateProcurementService }) => privateProcurementService.syncWithCloud())
        .catch(() => {});
    }

    if (isFeatureEnabled('v2CommercialPipeline')) {
      import('./services/v2/commercialPipelineService')
        .then(({ commercialPipelineService }) => commercialPipelineService.syncWithCloud())
        .catch(() => {});
      import('./services/v2/alertCenterV2Service')
        .then(({ alertCenterV2Service }) => alertCenterV2Service.syncWithCloud(currentUser.id))
        .catch(() => {});
    }

    const runBrowserWorkers = isFeatureEnabled('browserHeavyWorkers');
    let activeWorkers = [];
    let cancelled = false;
    if (runBrowserWorkers) {
      Promise.all([
        import('./services/pncp/pncpContinuousIngestionWorker'),
        import('./services/comprasgov/comprasGovContinuousIngestionWorker'),
        import('./services/petronect/petronectContinuousIngestionWorker')
      ])
        .then(([pncpMod, cgovMod, petroMod]) => {
          if (cancelled) return;
          pncpMod.pncpContinuousIngestionWorker.start(10);
          cgovMod.comprasGovContinuousIngestionWorker.start(15, { initialDelayMs: 15000 });
          petroMod.petronectContinuousIngestionWorker.start(20, { initialDelayMs: 30000 });
          activeWorkers = [
            pncpMod.pncpContinuousIngestionWorker,
            cgovMod.comprasGovContinuousIngestionWorker,
            petroMod.petronectContinuousIngestionWorker
          ];
        })
        .catch(() => {});
    }

    internalChatService.setActiveContext({ userId: currentUserId });
    internalChatService.startPolling(120);
    userPresenceService.start(activeUser);

    return () => {
      cancelled = true;
      for (const worker of activeWorkers) {
        try {
          worker.pause();
        } catch {}
      }
      userPresenceService.stop();
      cloudSyncService.stop();
      internalChatService.stopPolling();
    };
  }, [currentUserId, currentUser?.id]);

  // Listener para navegação contextual entre Radar e Editais (sempre aplicando RBAC e escopo travado)
  useEffect(() => {
    const ALLOWED_TABS = new Set([
      'radar',
      'oportunidades',
      'futuras',
      'privadas',
      'funil',
      'agenda',
      'vencidas',
      'cofre',
      'chat',
      'portais',
      'acessos',
      'auditoria'
    ]);
    const handleNavigateTab = (e) => {
      const { tab, companyScope, company, searchQuery: nextSearch, decisionFilter } = e.detail || {};
      if (companyScope) {
        handleSelectCompanyScope(companyScope);
      }
      if (nextSearch !== undefined) {
        setSearchQuery(nextSearch);
      }
      if (tab) {
        handleSetActiveTab(ALLOWED_TABS.has(tab) ? tab : 'radar');
      }
      if (company || nextSearch !== undefined || decisionFilter) {
        setTimeout(() => {
          EventBus.emit('vellia-filter-opportunities', { company, searchQuery: nextSearch, decisionFilter });
          window.dispatchEvent(new CustomEvent('vellia-filter-opportunities', {
            detail: { company, searchQuery: nextSearch, decisionFilter }
          }));
        }, 50);
      }
    };
    window.addEventListener('vellia-navigate-tab', handleNavigateTab);
    return () => window.removeEventListener('vellia-navigate-tab', handleNavigateTab);
  }, [handleSelectCompanyScope, handleSetActiveTab]);

  // Sincronização e Varredura Multi-fonte (carrega o gerenciador sob demanda para manter o bundle inicial leve)
  const handleRefresh = async (options = {}) => {
    if (isSyncing) return null;
    setIsSyncing(true);
    const startedAtMs = Date.now();
    const isReset = options?.reset === true;
    setSyncToast({
      type: 'info',
      message: 'Sincronizando editais nas fontes públicas ativas...'
    });

    try {
      const [{ MultiSourceSyncManager }, { sourceCatalogService }] = await Promise.all([
        import('./services/multisource/multiSourceSyncManager'),
        import('./services/v2/sourceCatalogService')
      ]);
      const summary = isReset
        ? await MultiSourceSyncManager.resetAndActivateRealData()
        : await MultiSourceSyncManager.runFullMultiSourceSweep();

      const pncpPart = summary?.sources?.PNCP || null;
      const pncpFailed = pncpPart?.status === 'FAILED';
      const scannedCount =
        Number(pncpPart?.totalIngested ?? summary?.totalOpportunities ?? summary?.totalNew ?? 0) || 0;
      const addedCount = Number(pncpPart?.newCount ?? summary?.totalNew ?? 0) || 0;
      const updatedCount = Number(pncpPart?.updatedCount ?? summary?.totalUpdated ?? 0) || 0;

      await sourceCatalogService.recordSourceRun({
        runKey: `browser-sync:source-pncp:${startedAtMs}`,
        sourceId: 'source-pncp',
        triggerType: 'manual',
        startedAt: new Date(startedAtMs).toISOString(),
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAtMs,
        status: pncpFailed ? 'partial' : 'success',
        totalRead: scannedCount,
        newCount: addedCount,
        updatedCount,
        duplicateCount: Math.max(0, scannedCount - addedCount),
        rejectedCount: 0,
        errorMessage: pncpFailed ? pncpPart.error : null,
        metadata: {
          actor: currentUser?.name || 'Operador',
          origin: isReset ? 'reset_real_data' : 'global_sync'
        }
      });

      const now = new Date();
      const timeStr = `Hoje às ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      setLastSyncText(timeStr);
      EventBus.emit(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, OpportunityService.listAll());

      const totalNew = summary.totalOpportunities || summary.totalNew || 0;
      setSyncToast({
        type: 'success',
        message: `Busca concluída! ${totalNew} editais sincronizados para as duas empresas.`
      });
      setTimeout(() => setSyncToast(null), 4000);
      return summary;
    } catch (err) {
      console.error('Erro na sincronização multi-fonte:', err);
      try {
        const { sourceCatalogService } = await import('./services/v2/sourceCatalogService');
        await sourceCatalogService.recordSourceRun({
          runKey: `browser-sync-err:source-pncp:${startedAtMs}`,
          sourceId: 'source-pncp',
          triggerType: 'manual',
          startedAt: new Date(startedAtMs).toISOString(),
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs,
          status: 'failed',
          errorCode: 'BROWSER_SYNC_ERROR',
          errorMessage: err.message || 'Falha de conexão externa',
          metadata: { actor: currentUser?.name || 'Operador', origin: 'global_sync' }
        });
      } catch {
        // fallback silencioso
      }
      setSyncToast({
        type: 'error',
        message: `Aviso na busca: ${err.message || 'Falha de conexão externa'}. Dados mantidos.`
      });
      setTimeout(() => setSyncToast(null), 4000);
      return null;
    } finally {
      setIsSyncing(false);
    }
  };

  if (!currentUser) {
    return <LoginView onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="app-container">
      {/* Toast discreto de sincronização */}
      {syncToast && (
        <div className={`app-toast toast-${syncToast.type || 'info'}`} role="status">
          {syncToast.type === 'success' ? (
            <CheckCircle2 size={16} strokeWidth={1.9} color="#34D399" />
          ) : syncToast.type === 'error' ? (
            <AlertCircle size={16} strokeWidth={1.9} color="#F87171" />
          ) : (
            <RefreshCw size={15} strokeWidth={1.9} color="#38BDF8" className="spinning" />
          )}
          <span>{syncToast.message}</span>
        </div>
      )}

      {/* Menu Lateral Corporativo */}
      <Sidebar
        activeTab={resolvedActiveTab}
        setActiveTab={handleSetActiveTab}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
        selectedCompanyScope={effectiveCompanyScope}
        onSelectCompanyScope={handleSelectCompanyScope}
        currentUser={currentUser}
        permissions={permissions}
        onLogout={handleLogout}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      {/* Área Principal */}
      <div className="main-wrapper">
        <Header
          activeTab={resolvedActiveTab}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          onToggleMobile={() => setMobileOpen(!mobileOpen)}
          lastUpdatedText={lastSyncText}
          onRefresh={handleRefresh}
          isSyncing={isSyncing}
          selectedCompanyScope={effectiveCompanyScope}
          onSelectCompanyScope={handleSelectCompanyScope}
          onSearchSubmit={() => handleSetActiveTab('oportunidades')}
          permissions={permissions}
        />

        <main className="content-area" aria-label="Conteúdo principal">
          <ChunkErrorBoundary key={resolvedActiveTab}>
          <Suspense
            fallback={
              <div className="v-page" role="status" aria-live="polite" style={{ padding: '40px 24px', color: 'var(--text-muted)', fontSize: '0.88rem' }}>
                Carregando módulo...
              </div>
            }
          >
          {resolvedActiveTab === 'oportunidades' ? (
            <OpportunitiesView
              selectedCompanyScope={effectiveCompanyScope}
              externalSearchQuery={searchQuery}
              onSelectCompanyScope={handleSelectCompanyScope}
              permissions={permissions}
              currentUser={currentUser}
            />
          ) : resolvedActiveTab === 'futuras' && isFeatureEnabled('v2FutureRadar') ? (
            <FutureRadarView
              selectedCompanyScope={effectiveCompanyScope}
              permissions={permissions}
              currentUser={currentUser}
            />
          ) : resolvedActiveTab === 'privadas' && isFeatureEnabled('v2PrivateProcurement') ? (
            <PrivateProcurementView
              selectedCompanyScope={effectiveCompanyScope}
              permissions={permissions}
              currentUser={currentUser}
            />
          ) : resolvedActiveTab === 'funil' && isFeatureEnabled('v2CommercialPipeline') ? (
            <CommercialPipelineView
              selectedCompanyScope={effectiveCompanyScope}
              permissions={permissions}
              currentUser={currentUser}
            />
          ) : resolvedActiveTab === 'agenda' ? (
            <IntegratedCalendarView
              selectedCompanyScope={effectiveCompanyScope}
              onSelectCompanyScope={handleSelectCompanyScope}
              permissions={permissions}
            />
          ) : resolvedActiveTab === 'vencidas' ? (
            <ExpiredOpportunitiesView
              selectedCompanyScope={effectiveCompanyScope}
              onSelectCompanyScope={handleSelectCompanyScope}
              permissions={permissions}
            />
          ) : resolvedActiveTab === 'cofre' && isFeatureEnabled('v2DocumentVault') ? (
            <DocumentVaultView
              selectedCompanyScope={effectiveCompanyScope}
              onSelectCompanyScope={handleSelectCompanyScope}
              currentUser={currentUser}
              permissions={permissions}
            />
          ) : resolvedActiveTab === 'chat' ? (
            <TeamChatView
              currentUser={currentUser}
              permissions={permissions}
            />
          ) : resolvedActiveTab === 'portais' ? (
            <ConnectedPortalsView
              onRefreshAll={handleRefresh}
              isGlobalSyncing={isSyncing}
              permissions={permissions}
              currentUser={currentUser}
              onNavigateToOpportunities={(filters) => {
                if (filters?.companyScope) {
                  handleSelectCompanyScope(filters.companyScope);
                }
                if (filters?.searchQuery !== undefined) {
                  setSearchQuery(filters.searchQuery);
                }
                handleSetActiveTab('oportunidades');
                if (filters?.company || filters?.searchQuery !== undefined) {
                  setTimeout(() => {
                    EventBus.emit('vellia-filter-opportunities', {
                      company: filters.company,
                      searchQuery: filters.searchQuery
                    });
                    window.dispatchEvent(new CustomEvent('vellia-filter-opportunities', {
                      detail: { company: filters.company, searchQuery: filters.searchQuery }
                    }));
                  }, 50);
                }
              }}
            />
          ) : resolvedActiveTab === 'acessos' && permissions.canManageAccess ? (
            <AccessManagementView
              currentUser={currentUser}
              onLogout={handleLogout}
            />
          ) : resolvedActiveTab === 'auditoria' && permissions.canViewAuditLogs ? (
            <AuditLogsView />
          ) : (
            <RadarConsolidatedView
              selectedCompanyScope={effectiveCompanyScope}
              searchQuery={searchQuery}
              setSearchQuery={setSearchQuery}
              onRefresh={handleRefresh}
              isSyncing={isSyncing}
              permissions={permissions}
              onNavigateToOpportunities={(filters) => {
                if (filters?.companyScope) {
                  handleSelectCompanyScope(filters.companyScope);
                }
                if (filters?.searchQuery !== undefined) {
                  setSearchQuery(filters.searchQuery);
                }
                handleSetActiveTab('oportunidades');
                if (filters?.company || filters?.searchQuery !== undefined) {
                  setTimeout(() => {
                    EventBus.emit('vellia-filter-opportunities', {
                      company: filters.company,
                      searchQuery: filters.searchQuery
                    });
                    window.dispatchEvent(new CustomEvent('vellia-filter-opportunities', {
                      detail: { company: filters.company, searchQuery: filters.searchQuery }
                    }));
                  }, 50);
                }
              }}
            />
          )}
          </Suspense>
          </ChunkErrorBoundary>
        </main>

        {/* Rodapé Simples */}
        <footer className="app-footer">
          <div className="footer-content">
            <span className="footer-brand">
              <strong>Vellia Licitações</strong> • Radar de Serviços & Editais para Concorrer
            </span>
            <div className="footer-meta">
              <span>APIs ativas: PNCP & Compras.gov.br • Catálogo V2 de Fontes & Compradores</span>
              <span>•</span>
              <span>Veeluen Solutions & Excelência Ambiental</span>
            </div>
          </div>
        </footer>
      </div>
    </div>
  );
}
