import React, { useEffect, useRef } from 'react';
import { Search, Menu, RefreshCw, X, Lock, Eye } from 'lucide-react';
import './Header.css';

const TAB_TITLES = {
  radar: 'Radar de Serviços',
  oportunidades: 'Editais Abertos',
  futuras: 'Radar de Contratações Futuras',
  privadas: 'Compras Privadas & Homologação',
  funil: 'Funil Comercial & Indicadores',
  agenda: 'Agenda de Pregões & Prazos',
  vencidas: 'Licitações Vencidas',
  cofre: 'Cofre de Certidões',
  chat: 'Chat da Equipe',
  portais: 'Portais Conectados',
  acessos: 'Acessos & Logins',
  auditoria: 'Trilha de Auditoria'
};

export default function Header({
  activeTab = 'radar',
  searchQuery = '',
  setSearchQuery,
  onToggleMobile,
  lastUpdatedText,
  onRefresh,
  isSyncing = false,
  selectedCompanyScope = 'ALL',
  onSelectCompanyScope,
  onSearchSubmit,
  permissions = null
}) {
  const inputRef = useRef(null);
  const lockedScope = permissions?.lockedCompanyScope || null;
  const canSync = permissions ? permissions.canSyncPortals !== false : true;

  useEffect(() => {
    const handleShortcut = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, []);

  const handleManualRefresh = () => {
    if (canSync && onRefresh && !isSyncing) onRefresh();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && onSearchSubmit) {
      onSearchSubmit(searchQuery);
    }
  };

  return (
    <header className="app-header">
      <div className="header-left">
        <button
          type="button"
          className="mobile-menu-trigger"
          onClick={onToggleMobile}
          aria-label="Abrir menu"
        >
          <Menu size={18} strokeWidth={1.75} />
        </button>
        <span className="header-title">{TAB_TITLES[activeTab] || 'Vellia Licitações'}</span>
      </div>

      <div className="header-center">
        {lockedScope ? (
          <div
            className="company-scope-selector"
            role="status"
            title={`Acesso restrito a ${permissions?.allowedCompanyName}`}
          >
            <span className="scope-btn active" style={{ cursor: 'default' }}>
              <Lock size={12} strokeWidth={1.9} />
              <span
                className="v-dot"
                style={{
                  background:
                    lockedScope === 'excelencia-ambiental'
                      ? 'var(--company-excelencia)'
                      : 'var(--company-veeluen)'
                }}
              />
              <span>{permissions?.allowedCompanyName}</span>
            </span>
          </div>
        ) : (
          <div className="company-scope-selector" role="group" aria-label="Filtrar por empresa">
            <button
              type="button"
              className={`scope-btn ${selectedCompanyScope === 'ALL' ? 'active' : ''}`}
              onClick={() => onSelectCompanyScope && onSelectCompanyScope('ALL')}
            >
              Todas
            </button>
            <button
              type="button"
              className={`scope-btn ${selectedCompanyScope === 'veeluen-solutions' ? 'active' : ''}`}
              onClick={() => onSelectCompanyScope && onSelectCompanyScope('veeluen-solutions')}
              title="Veeluen Solutions"
            >
              <span className="v-dot" style={{ background: 'var(--company-veeluen)' }} />
              <span>Veeluen<span className="scope-suffix"> Solutions</span></span>
            </button>
            <button
              type="button"
              className={`scope-btn ${selectedCompanyScope === 'excelencia-ambiental' ? 'active' : ''}`}
              onClick={() => onSelectCompanyScope && onSelectCompanyScope('excelencia-ambiental')}
              title="Excelência Ambiental"
            >
              <span className="v-dot" style={{ background: 'var(--company-excelencia)' }} />
              <span>Excelência<span className="scope-suffix"> Ambiental</span></span>
            </button>
          </div>
        )}

        <div className="header-search-wrapper">
          <Search size={14} strokeWidth={1.75} className="search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="header-search-input"
            placeholder="Buscar edital, órgão ou cidade..."
            value={searchQuery}
            onChange={(e) => setSearchQuery && setSearchQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          {searchQuery ? (
            <button
              type="button"
              className="header-search-clear"
              onClick={() => setSearchQuery && setSearchQuery('')}
              aria-label="Limpar busca"
            >
              <X size={13} strokeWidth={1.75} />
            </button>
          ) : (
            <span className="header-search-kbd">Ctrl K</span>
          )}
        </div>
      </div>

      <div className="header-right">
        <span className="header-sync-meta" title="Dados em tempo real da API oficial do PNCP">
          <span
            className="v-dot"
            style={{ background: isSyncing ? 'var(--brand-accent)' : 'var(--status-success)' }}
          />
          <span>{isSyncing ? 'Sincronizando...' : (lastUpdatedText || 'Tempo real')}</span>
        </span>

        {canSync ? (
          <button
            type="button"
            className="v-btn v-btn-primary v-btn-sm"
            onClick={handleManualRefresh}
            disabled={isSyncing}
            title="Buscar novos editais nos portais oficiais"
          >
            <RefreshCw size={13} strokeWidth={1.9} className={isSyncing ? 'spinning' : ''} />
            <span>{isSyncing ? 'Atualizando...' : 'Atualizar'}</span>
          </button>
        ) : (
          <span className="v-tag" title="Perfil em modo somente consulta">
            <Eye size={12} strokeWidth={1.8} />
            <span>Somente leitura</span>
          </span>
        )}
      </div>
    </header>
  );
}
