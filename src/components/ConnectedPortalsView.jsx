import React, { useState, useEffect } from 'react';
import {
  Plus,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  PauseCircle,
  Trash2,
  MapPin,
  FileText,
  X,
  Search,
  AlertCircle
} from 'lucide-react';
import { sourceRepository, QUICK_PREFEITURA_SUGGESTIONS } from '../services/sourceRepository';
import { OpportunityService } from '../services/opportunityService';
import { PncpService } from '../services/pncp/pncpService';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';

const UF_LIST = [
  'BR', 'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ',
  'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
];

const CATEGORY_LABEL = {
  SANEAMENTO: { label: 'Saneamento Estadual', tagClass: 'v-tag-info' },
  PREFEITURA: { label: 'Prefeitura / SAAE', tagClass: 'v-tag-success' },
  PLATAFORMA_MUNICIPAL: { label: 'Plataforma Municipal', tagClass: 'v-tag-info' },
  NACIONAL: { label: 'Portal Nacional', tagClass: '' },
  FEDERAL: { label: 'Governo Federal', tagClass: '' },
  ESTATAL: { label: 'Portal Estatal', tagClass: 'v-tag-warning' }
};

export default function ConnectedPortalsView({
  onNavigateToOpportunities,
  onRefreshAll,
  isGlobalSyncing = false,
  permissions = null
}) {
  const canManagePortals = permissions ? permissions.canManagePortals === true : true;
  const canSyncPortals = permissions ? permissions.canSyncPortals !== false : true;
  const [sources, setSources] = useState(() => sourceRepository.getAll());
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [syncingPortalId, setSyncingPortalId] = useState(null);
  const [feedbackBanner, setFeedbackBanner] = useState(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);

  const [newPortalForm, setNewPortalForm] = useState({
    name: '',
    category: 'PREFEITURA',
    uf: 'PE',
    city: '',
    baseUrl: '',
    searchFilter: '',
    description: '',
    syncImmediately: true
  });

  const reloadAll = () => {
    setSources(sourceRepository.getAll());
    setOpportunities(OpportunityService.listAll());
  };

  useEffect(() => {
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, reloadAll);
    const unsubSources = EventBus.subscribe('vellia-sources-updated', reloadAll);
    return () => {
      if (typeof unsubOpps === 'function') unsubOpps();
      if (typeof unsubSources === 'function') unsubSources();
    };
  }, []);

  const showFeedback = (type, message) => {
    setFeedbackBanner({ type, message });
    setTimeout(() => setFeedbackBanner(null), 4500);
  };

  const countEditaisForPortal = (portal) => {
    if (!portal) return 0;
    const id = portal.id;

    if (id === 'source-pncp') return opportunities.length;
    if (id === 'source-comprasgov') {
      return opportunities.filter(o => (o.portal || '').toLowerCase().includes('compras.gov')).length;
    }
    if (id === 'source-petronect') {
      return opportunities.filter(o =>
        (o.portal || '').toLowerCase().includes('petronect') ||
        (o.client || '').toLowerCase().includes('petrobras') ||
        (o.client || '').toLowerCase().includes('transpetro')
      ).length;
    }
    if (id === 'source-prefeituras-br') {
      return opportunities.filter(o => {
        const clientUp = (o.client || '').toUpperCase();
        const portalUp = (o.portal || '').toUpperCase();
        return (
          o.isMunicipal === true ||
          o.esfera === 'M' ||
          portalUp.includes('PREFEITURA') ||
          clientUp.includes('MUNICIPIO') ||
          clientUp.includes('PREFEITURA') ||
          clientUp.includes('SAAE') ||
          clientUp.includes('SANEAR') ||
          clientUp.includes('AUTONOMO DE AGUA')
        );
      }).length;
    }
    if (id === 'source-portal-compras-publicas') {
      return opportunities.filter(o =>
        (o.portal || '').toLowerCase().includes('compras públicas') ||
        (o.url || '').toLowerCase().includes('portaldecompraspublicas')
      ).length;
    }
    if (id === 'source-bll-compras' || id === 'source-licitanet-bnc' || id === 'source-bll-licitanet') {
      return opportunities.filter(o => {
        const u = (o.url || '').toLowerCase();
        const p = (o.portal || '').toLowerCase();
        return p.includes('bll') || p.includes('licitanet') || u.includes('bll') || u.includes('licitanet') || u.includes('bnc');
      }).length;
    }
    if (id === 'source-licitacoes-e-bb') {
      return opportunities.filter(o => {
        const u = (o.url || '').toLowerCase();
        const p = (o.portal || '').toLowerCase();
        const c = (o.client || '').toUpperCase();
        return p.includes('licitações-e') || u.includes('licitacoes-e') || c.includes('SANEAMENTO') || c.includes('SAAE') || c.includes('SANEAR');
      }).length;
    }
    if (id === 'source-saneamento-nordeste') {
      return opportunities.filter(o => {
        const c = (o.client || '').toUpperCase();
        const p = (o.portal || '').toUpperCase();
        return c.includes('COMPESA') || c.includes('EMBASA') || p.includes('COMPESA') || p.includes('EMBASA');
      }).length;
    }
    if (id === 'source-saneamento-cagece-caern') {
      return opportunities.filter(o => {
        const c = (o.client || '').toUpperCase();
        const p = (o.portal || '').toUpperCase();
        return c.includes('CAGECE') || c.includes('CAERN') || c.includes('CAGEPA') || c.includes('CASAL') || c.includes('DESO') ||
               p.includes('CAGECE') || p.includes('CAERN') || p.includes('CAGEPA') || p.includes('CASAL') || p.includes('DESO');
      }).length;
    }
    if (id === 'source-saneamento-sudeste') {
      return opportunities.filter(o => {
        const c = (o.client || '').toUpperCase();
        const p = (o.portal || '').toUpperCase();
        return c.includes('SABESP') || c.includes('COPASA') || c.includes('CESAN') || c.includes('CEDAE') ||
               p.includes('SABESP') || p.includes('COPASA') || p.includes('CESAN') || p.includes('CEDAE');
      }).length;
    }
    if (id === 'source-saneamento-sul-centro') {
      return opportunities.filter(o => {
        const c = (o.client || '').toUpperCase();
        const p = (o.portal || '').toUpperCase();
        return c.includes('SANEPAR') || c.includes('CASAN') || c.includes('CORSAN') || c.includes('SANEAGO') || c.includes('CAESB') ||
               p.includes('SANEPAR') || p.includes('CASAN') || p.includes('CORSAN') || p.includes('SANEAGO') || p.includes('CAESB');
      }).length;
    }

    const cityKey = (portal.city || portal.searchFilter || '').trim().toLowerCase();
    const nameKey = (portal.shortName || portal.name || '').trim().toLowerCase();
    return opportunities.filter(o => {
      const loc = (o.location || '').toLowerCase();
      const cli = (o.client || '').toLowerCase();
      const prt = (o.portal || '').toLowerCase();
      if (cityKey && cityKey !== 'nacional' && (loc.includes(cityKey) || cli.includes(cityKey))) return true;
      if (nameKey && (prt.includes(nameKey) || cli.includes(nameKey))) return true;
      return false;
    }).length;
  };

  const handleSyncSinglePortal = async (portal) => {
    if (syncingPortalId) return;
    setSyncingPortalId(portal.id);
    showFeedback('info', `Sincronizando editais abertos em "${portal.name}"...`);

    try {
      const res = await PncpService.syncPortalOrPrefeituraRealTime(portal);
      const nowStr = `Hoje às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
      sourceRepository.update(portal.id, {
        status: 'Conectado',
        isActive: true,
        lastSync: nowStr,
        lastSuccess: new Date().toISOString()
      });
      reloadAll();
      showFeedback(
        'success',
        `Sincronização concluída com "${portal.shortName || portal.name}": ${res.scanned} verificados (${res.added} novos).`
      );
    } catch (err) {
      showFeedback('error', `Aviso ao consultar "${portal.name}": ${err.message}`);
    } finally {
      setSyncingPortalId(null);
    }
  };

  const handleTogglePortal = (portal) => {
    const updated = sourceRepository.toggleActive(portal.id);
    reloadAll();
    showFeedback(
      'info',
      updated?.isActive ? `Portal "${portal.name}" ativado.` : `Portal "${portal.name}" pausado.`
    );
  };

  const handleRemovePortal = (portal) => {
    if (portal.isCore) return;
    sourceRepository.removeSource(portal.id);
    reloadAll();
    showFeedback('info', `Portal "${portal.name}" removido.`);
  };

  const handleQuickAddSuggestion = async (suggestion) => {
    const created = sourceRepository.addSource(suggestion);
    reloadAll();
    showFeedback('success', `"${created.name}" conectado. Buscando editais abertos...`);
    await handleSyncSinglePortal(created);
  };

  const handleCreateCustomPortal = async (e) => {
    e.preventDefault();
    if (!newPortalForm.name.trim()) return;

    const cityClean = newPortalForm.city.trim() || newPortalForm.name.replace(/prefeitura( municipal)?( de| do| da)?/i, '').trim();
    const created = sourceRepository.addSource({
      name: newPortalForm.name.trim(),
      shortName: newPortalForm.name.trim(),
      category: newPortalForm.category,
      type:
        newPortalForm.category === 'PREFEITURA'
          ? `Portal Oficial de Licitações — ${cityClean} (${newPortalForm.uf})`
          : 'Plataforma / Portal de Licitações de Serviços',
      uf: newPortalForm.uf,
      city: cityClean || 'Município',
      baseUrl: newPortalForm.baseUrl.trim() || 'https://pncp.gov.br/app/editais',
      searchFilter: newPortalForm.searchFilter.trim() || cityClean,
      description:
        newPortalForm.description.trim() ||
        `Monitoramento automático de licitações de serviços em ${cityClean} - ${newPortalForm.uf}.`
    });

    const shouldSync = newPortalForm.syncImmediately;
    setNewPortalForm({
      name: '',
      category: 'PREFEITURA',
      uf: 'PE',
      city: '',
      baseUrl: '',
      searchFilter: '',
      description: '',
      syncImmediately: true
    });
    setIsAddModalOpen(false);
    reloadAll();

    if (shouldSync) {
      await handleSyncSinglePortal(created);
    } else {
      showFeedback('success', `Portal "${created.name}" conectado com sucesso.`);
    }
  };

  const filteredSources = sources.filter(s => {
    if (categoryFilter === 'SANEAMENTO' && s.category !== 'SANEAMENTO') return false;
    if (categoryFilter === 'PREFEITURAS' && s.category !== 'PREFEITURA' && s.category !== 'PLATAFORMA_MUNICIPAL') return false;
    if (categoryFilter === 'NACIONAIS' && s.category !== 'NACIONAL' && s.category !== 'FEDERAL' && s.category !== 'ESTATAL') return false;
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      return (
        (s.name || '').toLowerCase().includes(q) ||
        (s.city || '').toLowerCase().includes(q) ||
        (s.uf || '').toLowerCase().includes(q) ||
        (s.type || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeCount = sources.filter(s => s.isActive !== false).length;
  const saneamentoCount = sources.filter(s => s.category === 'SANEAMENTO').length;
  const municipalCount = sources.filter(s => s.category === 'PREFEITURA' || s.category === 'PLATAFORMA_MUNICIPAL').length;
  const availableSuggestions = QUICK_PREFEITURA_SUGGESTIONS.filter(
    sug => !sources.some(s => s.name.toLowerCase() === sug.name.toLowerCase())
  );

  return (
    <div className="v-page">
      {feedbackBanner && (
        <div className={`v-banner v-banner-${feedbackBanner.type}`}>
          {feedbackBanner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{feedbackBanner.message}</span>
        </div>
      )}

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Portais Conectados</h1>
          <p className="v-page-subtitle">
            Fontes oficiais integradas ao Vellia Licitações: PNCP, Companhias Estaduais de Saneamento, Prefeituras e plataformas municipais.
          </p>
        </div>

        <div className="v-actions">
          {canSyncPortals && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={() => onRefreshAll && onRefreshAll()}
              disabled={isGlobalSyncing}
            >
              <RefreshCw size={14} strokeWidth={1.8} className={isGlobalSyncing ? 'spinning' : ''} />
              <span>{isGlobalSyncing ? 'Sincronizando...' : 'Sincronizar todos'}</span>
            </button>
          )}

          {canManagePortals && (
            <button
              type="button"
              className="v-btn v-btn-primary"
              onClick={() => setIsAddModalOpen(true)}
            >
              <Plus size={15} strokeWidth={1.9} />
              <span>Conectar portal / prefeitura</span>
            </button>
          )}
        </div>
      </div>

      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Fontes ativas</span>
          <span className="v-kpi-value">{activeCount}</span>
          <span className="v-kpi-sub">de {sources.length} conectores configurados</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Companhias de saneamento</span>
          <span className="v-kpi-value">{saneamentoCount}</span>
          <span className="v-kpi-sub">Grupos estaduais integrados</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Prefeituras & SAAEs</span>
          <span className="v-kpi-value">{municipalCount}</span>
          <span className="v-kpi-sub">Conectores municipais ativos</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Editais abertos no radar</span>
          <span className="v-kpi-value">{opportunities.length}</span>
          <span className="v-kpi-sub">Sincronizados em tempo real</span>
        </div>
      </div>

      <div className="v-toolbar">
        <div className="v-segmented">
          {[
            { id: 'ALL', label: `Todos (${sources.length})` },
            { id: 'SANEAMENTO', label: `Saneamento (${saneamentoCount})` },
            { id: 'PREFEITURAS', label: `Prefeituras (${municipalCount})` },
            { id: 'NACIONAIS', label: 'Nacionais & Estatais' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              className={`v-segmented-btn ${categoryFilter === tab.id ? 'active' : ''}`}
              onClick={() => setCategoryFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="v-search-field" style={{ maxWidth: '320px' }}>
          <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
          <input
            type="text"
            placeholder="Filtrar portal, estado ou município..."
            value={searchText}
            onChange={e => setSearchText(e.target.value)}
          />
        </div>
      </div>

      {/* Grid de Portais */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '14px' }}>
        {filteredSources.map(portal => {
          const catMeta = CATEGORY_LABEL[portal.category] || CATEGORY_LABEL.PREFEITURA;
          const editalCount = countEditaisForPortal(portal);
          const isSyncingThis = syncingPortalId === portal.id;
          const isActive = portal.isActive !== false;

          return (
            <article
              key={portal.id}
              className="v-panel"
              style={{
                padding: '18px 20px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: '14px',
                opacity: isActive ? 1 : 0.62
              }}
            >
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                  <span className={`v-tag ${catMeta.tagClass}`}>{catMeta.label}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '0.74rem', fontWeight: 600, color: isActive ? 'var(--status-success)' : 'var(--text-muted)' }}>
                    <span className="v-dot" style={{ background: isActive ? 'var(--status-success)' : 'var(--text-light)' }} />
                    {isActive ? 'Conectado' : 'Pausado'}
                  </span>
                </div>

                <h3 style={{ fontSize: '0.96rem', fontWeight: 700, margin: '0 0 6px 0', lineHeight: 1.35 }}>
                  {portal.name}
                </h3>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: '8px', flexWrap: 'wrap' }}>
                  <MapPin size={12} strokeWidth={1.75} />
                  <span>{portal.city}{portal.uf && portal.uf !== 'BR' ? ` • ${portal.uf}` : ''}</span>
                </div>

                <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.48, margin: 0 }}>
                  {portal.description}
                </p>
              </div>

              <div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '9px 12px',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-default)',
                    marginBottom: '12px',
                    fontSize: '0.78rem'
                  }}
                >
                  <div>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>Editais abertos</span>
                    <strong className="tabular" style={{ color: editalCount > 0 ? 'var(--status-success)' : 'var(--text-secondary)' }}>
                      {editalCount} {editalCount === 1 ? 'edital' : 'editais'}
                    </strong>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>Verificação</span>
                    <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{portal.lastSync || 'Tempo real'}</span>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {canSyncPortals && (
                      <button
                        type="button"
                        className="v-btn v-btn-secondary v-btn-sm"
                        onClick={() => handleSyncSinglePortal(portal)}
                        disabled={Boolean(syncingPortalId)}
                      >
                        <RefreshCw size={12} className={isSyncingThis ? 'spinning' : ''} />
                        <span>{isSyncingThis ? 'Buscando...' : 'Sincronizar'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="v-btn v-btn-ghost v-btn-sm"
                      onClick={() => {
                        if (onNavigateToOpportunities) {
                          const q =
                            portal.id === 'source-pncp'
                              ? ''
                              : portal.id === 'source-prefeituras-br'
                              ? 'MUNICIPIO'
                              : portal.city && portal.city !== 'Nacional' && !portal.city.includes('Municípios')
                              ? portal.city
                              : portal.shortName || '';
                          onNavigateToOpportunities({ searchQuery: q });
                        }
                      }}
                    >
                      <FileText size={12} />
                      <span>Editais</span>
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    {portal.baseUrl && (
                      <a
                        href={portal.baseUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                        title="Abrir site oficial"
                      >
                        <ExternalLink size={14} strokeWidth={1.75} />
                      </a>
                    )}
                    {canManagePortals && (
                      <>
                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                          onClick={() => handleTogglePortal(portal)}
                          title={isActive ? 'Pausar conector' : 'Ativar conector'}
                        >
                          {isActive ? <CheckCircle2 size={14} color="var(--status-success)" /> : <PauseCircle size={14} />}
                        </button>
                        {!portal.isCore && (
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                            onClick={() => handleRemovePortal(portal)}
                            title="Remover portal"
                          >
                            <Trash2 size={14} color="var(--status-danger)" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Conexão rápida por estado */}
      {canManagePortals && availableSuggestions.length > 0 && (
        <section className="v-panel" style={{ padding: '18px 20px' }}>
          <h3 style={{ fontSize: '0.92rem', margin: '0 0 4px 0' }}>Conexão rápida por estado</h3>
          <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 12px 0' }}>
            Adicione conectores regionais de prefeituras ou utilize o botão acima para cadastrar qualquer município.
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            {availableSuggestions.map((sug, index) => (
              <button
                key={index}
                type="button"
                className="v-btn v-btn-secondary v-btn-sm"
                onClick={() => handleQuickAddSuggestion(sug)}
              >
                <Plus size={13} />
                <span>{sug.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Modal Conectar Nova Prefeitura / Portal */}
      {isAddModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
          <div className="v-modal-card" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Conectar Prefeitura ou Portal</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateCustomPortal} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label className="v-label">Nome da Prefeitura, SAAE ou Portal *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Ex: Prefeitura Municipal de Caruaru ou SAAE de Alagoinhas"
                  value={newPortalForm.name}
                  onChange={e => setNewPortalForm({ ...newPortalForm, name: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Categoria</label>
                  <select
                    className="v-select"
                    value={newPortalForm.category}
                    onChange={e => setNewPortalForm({ ...newPortalForm, category: e.target.value })}
                  >
                    <option value="PREFEITURA">Prefeitura / SAAE</option>
                    <option value="SANEAMENTO">Companhia de Saneamento</option>
                    <option value="PLATAFORMA_MUNICIPAL">Plataforma Municipal</option>
                    <option value="ESTATAL">Estatal / Companhia</option>
                  </select>
                </div>

                <div>
                  <label className="v-label">UF</label>
                  <select
                    className="v-select"
                    value={newPortalForm.uf}
                    onChange={e => setNewPortalForm({ ...newPortalForm, uf: e.target.value })}
                  >
                    {UF_LIST.map(uf => <option key={uf} value={uf}>{uf}</option>)}
                  </select>
                </div>

                <div>
                  <label className="v-label">Município</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Caruaru"
                    value={newPortalForm.city}
                    onChange={e => setNewPortalForm({ ...newPortalForm, city: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">URL do portal de licitações</label>
                <input
                  type="url"
                  className="v-input"
                  placeholder="https://..."
                  value={newPortalForm.baseUrl}
                  onChange={e => setNewPortalForm({ ...newPortalForm, baseUrl: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Termo de busca ou CNPJ do órgão</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Nome do município, sigla ou CNPJ"
                  value={newPortalForm.searchFilter}
                  onChange={e => setNewPortalForm({ ...newPortalForm, searchFilter: e.target.value })}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={newPortalForm.syncImmediately}
                  onChange={e => setNewPortalForm({ ...newPortalForm, syncImmediately: e.target.checked })}
                />
                <span>Buscar imediatamente editais abertos ao salvar</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Conectar portal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
