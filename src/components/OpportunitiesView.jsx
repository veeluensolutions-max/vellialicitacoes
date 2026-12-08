import React, { useState, useEffect } from 'react';
import {
  Search,
  Plus,
  Clock,
  RotateCcw,
  CheckCircle2,
  ExternalLink,
  Globe2,
  XCircle,
  FileSpreadsheet,
  Printer,
  Calendar,
  Sliders
} from 'lucide-react';
import { OpportunityService } from '../services/opportunityService';
import { OpportunityRepository } from '../services/opportunityRepository';
import { matchesCompanyScope } from '../services/authAccessService';
import { ExportReportService } from '../services/exportReportService';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import { isFeatureEnabled } from '../config/featureFlags';
import { qualifyOpportunitySync, SCORE_BANDS } from '../services/v2/qualificationEngineV2';
import { taxonomyService, V2_TAXONOMY_UPDATED_EVENT } from '../services/v2/taxonomyService';
import {
  reviewQueueService,
  V2_REVIEW_QUEUE_UPDATED_EVENT
} from '../services/v2/reviewQueueService';
import {
  BRAZIL_STATES,
  BRAZIL_REGIONS,
  matchesStateFilter,
  buildStateCounts,
  getStateFilterLabel
} from '../utils/brazilStates';
import NewOpportunityModal from './NewOpportunityModal';
import PncpIntegrationModal from './PncpIntegrationModal';
import OpportunityDetailModal from './OpportunityDetailModal';
import TaxonomyManagerModal from './TaxonomyManagerModal';
import './OpportunitiesView.css';

function toIsoDateStr(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysIso(daysOffset) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + daysOffset);
  return toIsoDateStr(d);
}

export default function OpportunitiesView({
  selectedCompanyScope = 'ALL',
  externalSearchQuery = '',
  onSelectCompanyScope,
  permissions = null,
  currentUser = null
}) {
  const qualificationV2Enabled = isFeatureEnabled('v2QualificationEngine');
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isPncpModalOpen, setIsPncpModalOpen] = useState(false);
  const [isTaxonomyModalOpen, setIsTaxonomyModalOpen] = useState(false);
  const [selectedDetailId, setSelectedDetailId] = useState(null);
  const [v2RevisionTick, setV2RevisionTick] = useState(0);

  const lockedScope = permissions?.lockedCompanyScope || null;
  const canDecide = permissions ? permissions.canDecideOpportunities !== false : true;
  const canCreate = permissions ? permissions.canCreateOpportunity !== false : true;

  const effectiveCompanyScope = lockedScope || selectedCompanyScope;
  const resolveCompanyFilterLabel = (scope) => {
    if (scope === 'veeluen-solutions') return 'Veeluen Solutions';
    if (scope === 'excelencia-ambiental') return 'Excelência Ambiental';
    return 'ALL';
  };

  const [searchQuery, setSearchQuery] = useState(externalSearchQuery || '');
  const [filterPortal, setFilterPortal] = useState('ALL');
  const [filterState, setFilterState] = useState('ALL');
  const [filterCompany, setFilterCompany] = useState(() => resolveCompanyFilterLabel(effectiveCompanyScope));
  const [decisionFilter, setDecisionFilter] = useState('ALL');
  const [filterService, setFilterService] = useState('ALL');
  const [filterScoreBand, setFilterScoreBand] = useState('ALL');
  const [filterKind, setFilterKind] = useState('ALL');
  const [dateField, setDateField] = useState('endDate'); // 'endDate' | 'publishDate'
  const [datePreset, setDatePreset] = useState('ALL'); // 'ALL' | 'TODAY' | 'NEXT_7' | 'NEXT_15' | 'NEXT_30' | 'LAST_7' | 'CUSTOM'
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [lastDiscarded, setLastDiscarded] = useState(null);

  const [prevExternalSearch, setPrevExternalSearch] = useState(externalSearchQuery);
  if (externalSearchQuery !== prevExternalSearch) {
    setPrevExternalSearch(externalSearchQuery);
    if (externalSearchQuery !== undefined) {
      setSearchQuery(externalSearchQuery);
    }
  }

  const [prevCompanyScope, setPrevCompanyScope] = useState(effectiveCompanyScope);
  if (effectiveCompanyScope !== prevCompanyScope) {
    setPrevCompanyScope(effectiveCompanyScope);
    setFilterCompany(resolveCompanyFilterLabel(effectiveCompanyScope));
  }

  useEffect(() => {
    const handleFilterFromRadar = (data) => {
      const payload = data?.detail || data;
      if (payload?.reset) {
        setFilterCompany('ALL');
        setFilterPortal('ALL');
        setFilterState('ALL');
        setDecisionFilter('ALL');
        setSearchQuery('');
      }
      if (payload?.company) setFilterCompany(payload.company);
      if (payload?.portal) setFilterPortal(payload.portal);
      if (payload?.state) setFilterState(payload.state);
      if (payload?.decisionFilter) setDecisionFilter(payload.decisionFilter);
      if (payload?.searchQuery !== undefined) setSearchQuery(payload.searchQuery);
    };

    const unsub = EventBus.subscribe('vellia-filter-opportunities', handleFilterFromRadar);
    window.addEventListener('vellia-filter-opportunities', handleFilterFromRadar);

    return () => {
      if (typeof unsub === 'function') unsub();
      window.removeEventListener('vellia-filter-opportunities', handleFilterFromRadar);
    };
  }, []);

  const reloadData = () => {
    setOpportunities(OpportunityService.listAll());
  };

  useEffect(() => {
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, reloadData);
    const unsubTax = EventBus.subscribe(V2_TAXONOMY_UPDATED_EVENT, () => setV2RevisionTick((t) => t + 1));
    const unsubRev = EventBus.subscribe(V2_REVIEW_QUEUE_UPDATED_EVENT, () => setV2RevisionTick((t) => t + 1));
    return () => {
      if (typeof unsubOpps === 'function') unsubOpps();
      if (typeof unsubTax === 'function') unsubTax();
      if (typeof unsubRev === 'function') unsubRev();
    };
  }, []);

  const isParticipating = (opp) => {
    return opp.decision === 'GO' || opp.status === 'Participando' || opp.status === 'Interessante' || opp.status === 'Go';
  };

  const isDiscarded = (opp) => {
    return OpportunityRepository.isDiscardedItem(opp);
  };

  const handleQuickDecision = (e, opp, decisionType) => {
    e.stopPropagation();
    if (!canDecide) return;
    if (decisionType === 'NO-GO') {
      OpportunityService.recordDecision(opp.id, 'NO-GO', 'Descartado pelo usuário (não interessante)');
      setLastDiscarded({ id: opp.id, number: opp.number, client: opp.client });
    } else {
      OpportunityService.recordDecision(opp.id, decisionType);
      if (lastDiscarded?.id === opp.id) setLastDiscarded(null);
    }
    reloadData();
  };

  const handleUndoDiscard = () => {
    if (!lastDiscarded) return;
    OpportunityService.recordDecision(lastDiscarded.id, 'EM_ANALISE');
    setLastDiscarded(null);
    reloadData();
  };

  const handleDatePresetChange = (preset) => {
    setDatePreset(preset);
    if (preset === 'ALL') {
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'TODAY') {
      const today = addDaysIso(0);
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === 'NEXT_7') {
      setDateField('endDate');
      setDateFrom(addDaysIso(0));
      setDateTo(addDaysIso(7));
    } else if (preset === 'NEXT_15') {
      setDateField('endDate');
      setDateFrom(addDaysIso(0));
      setDateTo(addDaysIso(15));
    } else if (preset === 'NEXT_30') {
      setDateField('endDate');
      setDateFrom(addDaysIso(0));
      setDateTo(addDaysIso(30));
    } else if (preset === 'LAST_7') {
      setDateField('publishDate');
      setDateFrom(addDaysIso(-7));
      setDateTo(addDaysIso(0));
    }
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setFilterPortal('ALL');
    setFilterState('ALL');
    setDecisionFilter('ALL');
    setFilterService('ALL');
    setFilterScoreBand('ALL');
    setFilterKind('ALL');
    setDatePreset('ALL');
    setDateFrom('');
    setDateTo('');
    if (lockedScope) {
      setFilterCompany(
        lockedScope === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions'
      );
    } else {
      setFilterCompany('ALL');
      if (onSelectCompanyScope) onSelectCompanyScope('ALL');
    }
  };

  const scopedOpportunities = lockedScope
    ? opportunities.filter((item) => matchesCompanyScope(item, lockedScope))
    : opportunities;

  // Editais descartados ficam ocultos de todas as buscas padrão e contagens ativas
  const activeScopedOpportunities = scopedOpportunities.filter((item) => !isDiscarded(item));
  const discardedCount = scopedOpportunities.length - activeScopedOpportunities.length;

  void v2RevisionTick;
  const v2TaxonomyServices = qualificationV2Enabled
    ? taxonomyService.listServices({ onlyEnabled: true })
    : [];
  const qualificationById = new Map();
  if (qualificationV2Enabled) {
    for (const item of scopedOpportunities) {
      qualificationById.set(item.id, qualifyOpportunitySync(item));
    }
  }

  const fromTs = dateFrom ? OpportunityRepository.parseDateToTimestamp(dateFrom) : null;
  const toTs = dateTo ? OpportunityRepository.parseDateToTimestamp(dateTo) : null;

  const filteredList = scopedOpportunities.filter((item) => {
    const discarded = isDiscarded(item);

    // Por padrão, editais descartados nunca aparecem nas buscas (somente quando o filtro "Descartados" for escolhido)
    if (decisionFilter === 'DESCARTADOS') {
      if (!discarded) return false;
    } else {
      if (discarded) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const match =
        item.number?.toLowerCase().includes(q) ||
        item.client?.toLowerCase().includes(q) ||
        item.object?.toLowerCase().includes(q) ||
        item.title?.toLowerCase().includes(q) ||
        item.primaryService?.toLowerCase().includes(q) ||
        item.recommendedCompany?.toLowerCase().includes(q) ||
        item.location?.toLowerCase().includes(q);
      if (!match) return false;
    }

    if (filterPortal !== 'ALL') {
      const p = (item.portal || '').toUpperCase();
      const c = (item.client || '').toUpperCase();
      if (filterPortal === 'SANEAMENTO') {
        if (!item.isSaneamento && !p.includes('SANEAMENTO') && !c.includes('SANEAMENTO') && !c.includes('SAAE')) return false;
      } else if (filterPortal === 'PREFEITURA') {
        if (!item.isMunicipal && !p.includes('PREFEITURA') && !c.includes('MUNICIPIO') && !c.includes('PREFEITURA')) return false;
      } else if (filterPortal === 'PLATAFORMAS_MUNICIPAIS') {
        if (!p.includes('COMPRAS PÚBLICAS') && !p.includes('BLL') && !p.includes('LICITANET') && !p.includes('LICITAÇÕES-E')) return false;
      } else if (filterPortal === 'Petronect') {
        if (!p.includes('PETRONECT') && !c.includes('PETROBRAS') && !c.includes('TRANSPETRO')) return false;
      } else if (filterPortal === 'Compras.gov.br') {
        if (!p.includes('COMPRAS.GOV')) return false;
      } else if (filterPortal === 'PNCP') {
        if (p !== 'PNCP') return false;
      } else if (item.portal !== filterPortal) {
        return false;
      }
    }

    if (filterState !== 'ALL' && !matchesStateFilter(item, filterState)) {
      return false;
    }

    if (filterCompany !== 'ALL') {
      const comp = (item.recommendedCompany || '').toLowerCase();
      if (filterCompany === 'Veeluen Solutions' && !comp.includes('veeluen')) return false;
      if (filterCompany === 'Excelência Ambiental' && !comp.includes('excel')) return false;
    }

    if (decisionFilter === 'CONCORRER' && !isParticipating(item)) return false;
    if (decisionFilter === 'ANALISE' && isParticipating(item)) return false;
    if (decisionFilter === 'URGENTES' && (typeof item.daysLeft !== 'number' || item.daysLeft > 3)) return false;
    if (decisionFilter === 'REVISAO' && qualificationV2Enabled) {
      const reviewRecord = reviewQueueService.getReview(item.id);
      if (reviewRecord && reviewRecord.status !== 'pending') return false;
      const qual = qualificationById.get(item.id) || qualifyOpportunitySync(item);
      if (!qual.needsHumanReview) return false;
    }

    if (qualificationV2Enabled && filterService !== 'ALL') {
      const qual = qualificationById.get(item.id) || qualifyOpportunitySync(item);
      const matchedIds = [
        ...(qual.byCompany?.['excelencia-ambiental']?.service_ids || []),
        ...(qual.byCompany?.['veeluen-solutions']?.service_ids || [])
      ];
      if (!matchedIds.includes(filterService)) return false;
    }

    if (qualificationV2Enabled && filterScoreBand !== 'ALL') {
      const qual = qualificationById.get(item.id) || qualifyOpportunitySync(item);
      if (qual.primary?.score_band !== filterScoreBand) return false;
    }

    if (filterKind !== 'ALL') {
      const itemKind = String(item.kind || (String(item.modality || '').toLowerCase().includes('dispensa') ? 'DISPENSA' : 'EDITAL')).toUpperCase();
      if (itemKind !== filterKind) return false;
    }

    // Filtro por intervalo de datas (Encerramento ou Publicação)
    if (fromTs !== null || toTs !== null) {
      const rawDate = dateField === 'publishDate' ? item.publishDate : item.endDate;
      const itemTs = OpportunityRepository.parseDateToTimestamp(rawDate);
      if (itemTs === null) return false;
      if (fromTs !== null && itemTs < fromTs) return false;
      if (toTs !== null && itemTs > toTs) return false;
    }

    return true;
  });

  const totalCount = activeScopedOpportunities.length;
  const veeluenCount = activeScopedOpportunities.filter(o => (o.recommendedCompany || '').toLowerCase().includes('veeluen') || !o.recommendedCompany).length;
  const excelenciaCount = activeScopedOpportunities.filter(o => (o.recommendedCompany || '').toLowerCase().includes('excel')).length;
  const participatingCount = activeScopedOpportunities.filter(isParticipating).length;
  const urgent72hCount = activeScopedOpportunities.filter(o => typeof o.daysLeft === 'number' && o.daysLeft <= 3).length;
  const pendingReviewCount = qualificationV2Enabled
    ? (() => {
        void v2RevisionTick;
        return activeScopedOpportunities.filter((item) => {
          const rev = reviewQueueService.getReview(item.id);
          if (rev && rev.status !== 'pending') return false;
          return qualifyOpportunitySync(item).needsHumanReview;
        }).length;
      })()
    : 0;
  const stateCounts = buildStateCounts(activeScopedOpportunities);
  const statesWithItems = BRAZIL_STATES.filter((s) => (stateCounts.byUf[s.uf] || 0) > 0);
  const statesWithoutItems = BRAZIL_STATES.filter((s) => !(stateCounts.byUf[s.uf] || 0));
  const hasActiveFilters =
    filterPortal !== 'ALL' ||
    filterState !== 'ALL' ||
    (!lockedScope && filterCompany !== 'ALL') ||
    decisionFilter !== 'ALL' ||
    Boolean(searchQuery.trim()) ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const handleExportCsv = () => {
    ExportReportService.exportOpportunitiesToCsv(filteredList, {
      filenamePrefix: decisionFilter === 'CONCORRER' ? 'vellia-para-concorrer' : 'vellia-editais-abertos'
    });
  };

  const handleExportPdf = () => {
    const filterParts = [];
    if (filterCompany !== 'ALL') filterParts.push(filterCompany);
    if (filterState !== 'ALL') filterParts.push(`Estado: ${getStateFilterLabel(filterState)}`);
    if (filterPortal !== 'ALL') filterParts.push(`Portal: ${filterPortal}`);
    if (decisionFilter === 'CONCORRER') filterParts.push('Para Concorrer');
    else if (decisionFilter === 'ANALISE') filterParts.push('Em Análise');
    else if (decisionFilter === 'DESCARTADOS') filterParts.push('Descartados');
    if (searchQuery.trim()) filterParts.push(`Busca: "${searchQuery.trim()}"`);

    ExportReportService.exportOpportunitiesToPdf(filteredList, {
      title: decisionFilter === 'CONCORRER' ? 'Editais Selecionados para Concorrer' : 'Relatório de Editais Abertos',
      subtitle: filterCompany !== 'ALL' ? filterCompany : 'Veeluen Solutions & Excelência Ambiental',
      filterSummary: filterParts.length > 0 ? filterParts.join(' • ') : 'Todos os editais abertos'
    });
  };

  return (
    <div className="v-page">
      {lastDiscarded && (
        <div className="v-banner v-banner-info" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            Edital <strong className="mono">#{lastDiscarded.number}</strong> ({lastDiscarded.client}) descartado — não aparecerá mais nas buscas.
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <button type="button" className="v-btn v-btn-secondary v-btn-sm" onClick={handleUndoDiscard}>
              <RotateCcw size={12} />
              <span>Desfazer</span>
            </button>
            <button type="button" className="v-btn v-btn-ghost v-btn-sm" onClick={() => setLastDiscarded(null)}>
              Fechar
            </button>
          </div>
        </div>
      )}

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Editais Abertos</h1>
          <p className="v-page-subtitle">
            {lockedScope
              ? `Licitações ativas de ${permissions?.allowedCompanyName}. Clique em qualquer linha para abrir a ficha lateral.`
              : 'Licitações com recebimento de propostas ativo. Clique em qualquer linha para abrir a ficha lateral.'}
          </p>
        </div>

        <div className="v-actions">
          {qualificationV2Enabled && canDecide && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={() => setIsTaxonomyModalOpen(true)}
              title="Editar taxonomia de serviços, negativos contextuais e pesos por empresa"
            >
              <Sliders size={15} strokeWidth={1.75} />
              <span>Taxonomia &amp; Pesos</span>
            </button>
          )}

          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={handleExportCsv}
            disabled={filteredList.length === 0}
            title={`Exportar ${filteredList.length} editais filtrados para Excel (CSV)`}
          >
            <FileSpreadsheet size={15} strokeWidth={1.75} />
            <span>Excel</span>
          </button>

          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={handleExportPdf}
            disabled={filteredList.length === 0}
            title={`Gerar dossiê executivo em PDF (${filteredList.length} editais)`}
          >
            <Printer size={15} strokeWidth={1.75} />
            <span>PDF</span>
          </button>

          {canCreate && (
            <>
              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => setIsPncpModalOpen(true)}
              >
                <Globe2 size={15} strokeWidth={1.75} />
                <span>Buscar no PNCP</span>
              </button>

              <button
                type="button"
                className="v-btn v-btn-primary"
                onClick={() => setIsNewModalOpen(true)}
              >
                <Plus size={15} strokeWidth={1.9} />
                <span>Cadastrar edital</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPIs clicáveis */}
      <div className="v-kpi-grid">
        <div
          className={`v-kpi-card clickable ${(lockedScope || filterCompany === 'ALL') && decisionFilter === 'ALL' ? 'active' : ''}`}
          onClick={handleResetFilters}
        >
          <span className="v-kpi-label">Total abertos</span>
          <span className="v-kpi-value">{totalCount}</span>
          <span className="v-kpi-sub">Capturados nos portais oficiais</span>
        </div>

        {(!lockedScope || lockedScope === 'veeluen-solutions') && (
          <div
            className={`v-kpi-card clickable ${filterCompany === 'Veeluen Solutions' ? 'active' : ''}`}
            onClick={() => {
              setFilterCompany('Veeluen Solutions');
              setDecisionFilter('ALL');
              if (onSelectCompanyScope) onSelectCompanyScope('veeluen-solutions');
            }}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-veeluen)' }} />
              Veeluen Solutions
            </span>
            <span className="v-kpi-value">{veeluenCount}</span>
            <span className="v-kpi-sub">ETE/ETA, efluentes, NR-13</span>
          </div>
        )}

        {(!lockedScope || lockedScope === 'excelencia-ambiental') && (
          <div
            className={`v-kpi-card clickable ${filterCompany === 'Excelência Ambiental' ? 'active' : ''}`}
            onClick={() => {
              setFilterCompany('Excelência Ambiental');
              setDecisionFilter('ALL');
              if (onSelectCompanyScope) onSelectCompanyScope('excelencia-ambiental');
            }}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-excelencia)' }} />
              Excelência Ambiental
            </span>
            <span className="v-kpi-value">{excelenciaCount}</span>
            <span className="v-kpi-sub">Emissões, qualidade do ar, ruído</span>
          </div>
        )}

        <div
          className={`v-kpi-card clickable ${decisionFilter === 'CONCORRER' ? 'active' : ''}`}
          onClick={() => setDecisionFilter(decisionFilter === 'CONCORRER' ? 'ALL' : 'CONCORRER')}
        >
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: 'var(--status-success)' }} />
            Para concorrer
          </span>
          <span className="v-kpi-value">{participatingCount}</span>
          <span className="v-kpi-sub">Selecionados para participação</span>
        </div>
      </div>

      {/* Barra de Filtros + Filtro por Datas */}
      <div className="v-toolbar v-toolbar-stacked">
        <div className="v-toolbar-row">
          <div className="v-search-field">
            <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
            <input
              type="text"
              placeholder="Filtrar por número, órgão, objeto, serviço ou cidade..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="v-btn-ghost"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar texto"
              >
                <RotateCcw size={13} />
              </button>
            )}
          </div>

          <select
            className="v-select v-select-inline"
            value={filterState}
            onChange={(e) => setFilterState(e.target.value)}
            aria-label="Filtrar por estado"
          >
            <option value="ALL">Todos os estados (UF)</option>
            <optgroup label="Regiões">
              {BRAZIL_REGIONS.map((reg) => (
                <option key={reg.id} value={reg.id}>
                  {reg.label} ({stateCounts.byRegion[reg.key] || 0})
                </option>
              ))}
            </optgroup>
            {statesWithItems.length > 0 && (
              <optgroup label="Estados com editais abertos">
                {statesWithItems.map((st) => (
                  <option key={st.uf} value={st.uf}>
                    {st.uf} — {st.name} ({stateCounts.byUf[st.uf]})
                  </option>
                ))}
              </optgroup>
            )}
            {statesWithoutItems.length > 0 && (
              <optgroup label="Demais estados">
                {statesWithoutItems.map((st) => (
                  <option key={st.uf} value={st.uf}>
                    {st.uf} — {st.name} (0)
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          <select
            className="v-select v-select-inline"
            value={filterPortal}
            onChange={(e) => setFilterPortal(e.target.value)}
            aria-label="Filtrar por portal"
          >
            <option value="ALL">Todos os portais</option>
            <option value="SANEAMENTO">Companhias de Saneamento</option>
            <option value="PREFEITURA">Prefeituras &amp; SAAEs</option>
            <option value="PLATAFORMAS_MUNICIPAIS">Portal Compras Públicas / BLL / BB</option>
            <option value="Compras.gov.br">Compras.gov.br</option>
            <option value="Petronect">Petronect (Petrobras)</option>
            <option value="PNCP">PNCP Direto</option>
          </select>

          <select
            className="v-select v-select-inline"
            value={decisionFilter}
            onChange={(e) => setDecisionFilter(e.target.value)}
            aria-label="Filtrar por decisão"
          >
            <option value="ALL">Ativos nas buscas ({totalCount})</option>
            <option value="CONCORRER">Para concorrer ({participatingCount})</option>
            {qualificationV2Enabled && (
              <option value="REVISAO">Fila de revisão humana ({pendingReviewCount})</option>
            )}
            <option value="URGENTES">Urgentes ≤ 72h ({urgent72hCount})</option>
            <option value="ANALISE">Em análise</option>
            <option value="DESCARTADOS">Descartados / Ocultos ({discardedCount})</option>
          </select>

          {qualificationV2Enabled && (
            <>
              <select
                className="v-select v-select-inline"
                value={filterService}
                onChange={(e) => setFilterService(e.target.value)}
                aria-label="Filtrar por serviço da taxonomia V2"
              >
                <option value="ALL">Todos os serviços (V2)</option>
                {v2TaxonomyServices.map((srv) => (
                  <option key={srv.id} value={srv.id}>
                    {srv.name}
                  </option>
                ))}
              </select>

              <select
                className="v-select v-select-inline"
                value={filterScoreBand}
                onChange={(e) => setFilterScoreBand(e.target.value)}
                aria-label="Filtrar por faixa de score V2"
              >
                <option value="ALL">Todas as faixas de score</option>
                <option value={SCORE_BANDS.PRIORIDADE_ALTA}>Prioridade alta (80–100)</option>
                <option value={SCORE_BANDS.ANALISE_COMERCIAL}>Análise comercial (60–79)</option>
                <option value={SCORE_BANDS.REVISAO}>Revisão necessária (40–59)</option>
                <option value={SCORE_BANDS.BAIXA_ADERENCIA}>Baixa aderência (&lt;40)</option>
              </select>

              <select
                className="v-select v-select-inline"
                value={filterKind}
                onChange={(e) => setFilterKind(e.target.value)}
                aria-label="Filtrar por tipo de contratação"
              >
                <option value="ALL">Todos os tipos</option>
                <option value="EDITAL">Edital / Pregão</option>
                <option value="DISPENSA">Dispensa</option>
              </select>
            </>
          )}
        </div>

        <div className="v-date-filter-row">
          <div className="v-date-controls">
            <span className="v-date-label">
              <Calendar size={13} strokeWidth={1.85} />
              <span>Filtrar por data:</span>
            </span>

            <select
              className="v-select v-select-inline v-select-date"
              value={dateField}
              onChange={(e) => setDateField(e.target.value)}
              aria-label="Tipo de data"
            >
              <option value="endDate">Data de encerramento</option>
              <option value="publishDate">Data de publicação</option>
            </select>

            <select
              className="v-select v-select-inline v-select-date"
              value={datePreset}
              onChange={(e) => handleDatePresetChange(e.target.value)}
              aria-label="Período rápido"
            >
              <option value="ALL">Qualquer período</option>
              <option value="TODAY">Hoje</option>
              <option value="NEXT_7">Próximos 7 dias</option>
              <option value="NEXT_15">Próximos 15 dias</option>
              <option value="NEXT_30">Próximos 30 dias</option>
              <option value="LAST_7">Publicados (últimos 7d)</option>
              <option value="CUSTOM">Período personalizado</option>
            </select>

            <div className="v-date-range-pair">
              <label className="v-date-input-wrap">
                <span className="v-date-input-prefix">De</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => {
                    setDateFrom(e.target.value);
                    setDatePreset(e.target.value || dateTo ? 'CUSTOM' : 'ALL');
                  }}
                  aria-label="Data inicial"
                />
              </label>

              <label className="v-date-input-wrap">
                <span className="v-date-input-prefix">Até</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => {
                    setDateTo(e.target.value);
                    setDatePreset(dateFrom || e.target.value ? 'CUSTOM' : 'ALL');
                  }}
                  aria-label="Data final"
                />
              </label>
            </div>
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {hasActiveFilters && (
              <button type="button" className="v-btn v-btn-ghost v-btn-sm" onClick={handleResetFilters}>
                <RotateCcw size={12} />
                <span>Limpar filtros</span>
              </button>
            )}

            <span className="v-toolbar-count tabular">
              {filteredList.length} de {decisionFilter === 'DESCARTADOS' ? discardedCount : totalCount}
            </span>
          </div>
        </div>
      </div>

      {/* Tabela Principal */}
      <div className="v-table-wrap">
        <div className="v-table-scroll">
          <table className="v-table">
            <thead>
              <tr>
                <th>Edital / Origem</th>
                <th>Órgão / Local</th>
                <th>Objeto da Licitação</th>
                <th>Empresa &amp; Serviço</th>
                <th>Prazo &amp; Valor</th>
                <th>Participação</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan="7">
                    <div className="v-empty">
                      <p style={{ fontSize: '0.86rem' }}>Nenhum edital encontrado com os filtros aplicados.</p>
                      <button type="button" className="v-btn v-btn-secondary v-btn-sm" onClick={handleResetFilters}>
                        Mostrar todos os editais ({totalCount})
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredList.map((opp) => {
                  const participating = isParticipating(opp);
                  const discarded = isDiscarded(opp);
                  const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');

                  return (
                    <tr
                      key={opp.id}
                      className={`clickable ${participating ? 'opp-row-participating' : ''} ${discarded ? 'opp-row-discarded' : ''}`}
                      onClick={() => setSelectedDetailId(opp.id)}
                    >
                      <td>
                        <div className="opp-cell-stack">
                          <span className="opp-number-text">#{opp.number}</span>
                          <span className="v-tag opp-portal-tag" title={opp.portal}>
                            {opp.portal}
                          </span>
                        </div>
                      </td>

                      <td>
                        <div className="opp-cell-stack">
                          <span className="opp-client-name" title={opp.client}>{opp.client}</span>
                          <span className="opp-client-loc" title={opp.location}>{opp.location}</span>
                        </div>
                      </td>

                      <td>
                        <p className="opp-object-text" title={opp.object}>{opp.object}</p>
                      </td>

                      <td>
                        <div className="opp-cell-stack">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <span
                              className={`v-tag ${isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'}`}
                              style={{ width: 'fit-content' }}
                              title={opp.recommendedCompany || 'Veeluen Solutions'}
                            >
                              <span
                                className="v-dot"
                                style={{ background: isExcel ? 'var(--company-excelencia)' : 'var(--company-veeluen)' }}
                              />
                              {isExcel ? 'Excelência' : 'Veeluen'}
                            </span>
                            {qualificationV2Enabled && (() => {
                              const qual = qualificationById.get(opp.id);
                              if (!qual) return null;
                              const sc = qual.primary?.score ?? 0;
                              const bandCls = sc >= 80 ? 'v-tag-success' : sc >= 60 ? 'v-tag-info' : sc >= 40 ? 'v-tag-warning' : '';
                              return (
                                <>
                                  <span
                                    className={`v-tag ${bandCls} tabular`}
                                    style={{ fontSize: '0.67rem' }}
                                    title={qual.primary?.justification || `Score V2: ${sc}/100`}
                                  >
                                    {sc} pts
                                  </span>
                                  {qual.appliesToBothCompanies && (
                                    <span className="v-tag v-tag-info" style={{ fontSize: '0.66rem' }}>
                                      Ambas
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                          <span className="opp-service-sub" title={opp.primaryService}>{opp.primaryService}</span>
                        </div>
                      </td>

                      <td>
                        <div className="opp-cell-stack">
                          <span className={`opp-deadline-text tabular ${opp.daysLeft <= 3 ? 'urgent' : ''}`}>
                            <Clock size={12} strokeWidth={1.75} />
                            {opp.endDate} ({opp.daysLeft === 0 ? 'hoje' : `${opp.daysLeft}d`})
                          </span>
                          <span className="opp-value-text tabular">{opp.estimatedValue || 'Ver no edital'}</span>
                          {(opp.internalDeadline || (Array.isArray(opp.checklist) && opp.checklist.length > 0)) && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap', marginTop: '2px' }}>
                              {Array.isArray(opp.checklist) && opp.checklist.length > 0 && (
                                <span className="v-tag v-tag-success tabular" style={{ fontSize: '0.67rem' }}>
                                  Checklist {opp.checklist.filter((c) => c.done).length}/{opp.checklist.length}
                                </span>
                              )}
                              {opp.internalDeadline && (
                                <span className="v-tag tabular" style={{ fontSize: '0.67rem' }}>
                                  Interno: {opp.internalDeadline}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      <td onClick={(e) => e.stopPropagation()}>
                        {canDecide ? (
                          discarded ? (
                            <button
                              type="button"
                              onClick={(e) => handleQuickDecision(e, opp, 'EM_ANALISE')}
                              className="v-btn v-btn-secondary v-btn-sm"
                              title="Restaurar este edital para voltar a aparecer nas buscas"
                            >
                              <RotateCcw size={12} strokeWidth={1.9} />
                              <span>Restaurar</span>
                            </button>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                              <button
                                type="button"
                                onClick={(e) => handleQuickDecision(e, opp, participating ? 'EM_ANALISE' : 'GO')}
                                className={`v-btn v-btn-sm ${participating ? 'v-btn-success-solid' : 'v-btn-secondary'}`}
                                title="Marcar edital para concorrer"
                              >
                                <CheckCircle2 size={12} strokeWidth={1.9} />
                                <span>{participating ? 'Concorrendo' : 'Concorrer'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={(e) => handleQuickDecision(e, opp, 'NO-GO')}
                                className="v-btn v-btn-sm v-btn-icon v-btn-ghost"
                                title="Descartar edital — não aparecerá mais nas buscas"
                              >
                                <XCircle size={14} strokeWidth={1.75} />
                              </button>
                            </div>
                          )
                        ) : (
                          <span
                            className={`v-tag ${participating ? 'v-tag-success' : discarded ? 'v-tag-warning' : ''}`}
                          >
                            {participating ? 'Concorrendo' : discarded ? 'Descartado' : 'Em análise'}
                          </span>
                        )}
                      </td>

                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          {opp.url && (
                            <a
                              href={opp.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                              title="Abrir portal oficial"
                            >
                              <ExternalLink size={14} strokeWidth={1.75} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="v-btn v-btn-secondary v-btn-sm"
                            onClick={() => setSelectedDetailId(opp.id)}
                          >
                            Detalhes
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {canCreate && (
        <>
          <NewOpportunityModal
            isOpen={isNewModalOpen}
            onClose={() => setIsNewModalOpen(false)}
            onSuccess={() => reloadData()}
          />

          <PncpIntegrationModal
            isOpen={isPncpModalOpen}
            onClose={() => setIsPncpModalOpen(false)}
            onSuccess={() => reloadData()}
          />
        </>
      )}

      <OpportunityDetailModal
        opportunityId={selectedDetailId}
        isOpen={Boolean(selectedDetailId)}
        onClose={() => setSelectedDetailId(null)}
        onUpdated={() => reloadData()}
        permissions={permissions}
        currentUser={currentUser}
      />

      {qualificationV2Enabled && (
        <TaxonomyManagerModal
          isOpen={isTaxonomyModalOpen}
          onClose={() => setIsTaxonomyModalOpen(false)}
          currentUser={currentUser}
        />
      )}
    </div>
  );
}
