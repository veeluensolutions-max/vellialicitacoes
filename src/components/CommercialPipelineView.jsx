import React, { useState, useEffect, useMemo } from 'react';
import {
  BarChart3,
  Bell,
  Plus,
  Search,
  Download,
  FileText,
  History,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  X,
  RefreshCw,
  Info,
  Check,
  CheckCheck,
  Trash2,
  SlidersHorizontal,
  FilterX
} from 'lucide-react';
import {
  commercialPipelineService,
  PIPELINE_STAGES,
  PIPELINE_STAGE_META,
  V2_PIPELINE_UPDATED_EVENT,
  computeCommercialIndicators,
  computeItemEstimatedMargin,
  computeItemRealizedMargin
} from '../services/v2/commercialPipelineService';
import {
  alertCenterV2Service,
  V2_ALERTS_UPDATED_EVENT,
  V2_ALERT_RULE_META
} from '../services/v2/alertCenterV2Service';
import { sourceCatalogService, V2_SOURCES_UPDATED_EVENT } from '../services/v2/sourceCatalogService';
import { futureRadarService } from '../services/v2/futureRadarService';
import { privateProcurementService, V2_PRIVATE_UPDATED_EVENT } from '../services/v2/privateProcurementService';
import { OpportunityService } from '../services/opportunityService';
import { ExportReportService } from '../services/exportReportService';
import { BRAZIL_STATES } from '../utils/brazilStates';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';

function formatCurrency(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 'Não informado';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

function formatPct(pct) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return 'Sem base';
  return `${pct.toFixed(1).replace('.', ',')}%`;
}

function formatDateTimeBr(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

const COMPANY_LABEL = {
  'excelencia-ambiental': 'Excelência Ambiental',
  'veeluen-solutions': 'Veeluen Solutions'
};

const PERIOD_OPTIONS = [
  { value: 'ALL', label: 'Todo período' },
  { value: '30', label: 'Últimos 30 dias' },
  { value: '90', label: 'Últimos 90 dias' },
  { value: '365', label: 'Últimos 12 meses' }
];

const CONFIGURABLE_RULE_TOGGLES = [
  { key: 'high_adherence_new', label: 'Novo edital de alta aderência' },
  { key: 'deadline_windows', label: 'Prazos críticos (janelas 7 / 3 / 1d)' },
  { key: 'opportunity_changed', label: 'Alteração / retificação de edital' },
  { key: 'future_contract_window', label: 'Contrato / PCA / Ata futuro' },
  { key: 'source_persistent_failure', label: 'Falha persistente de fonte' }
];

export default function CommercialPipelineView({
  selectedCompanyScope = 'ALL',
  permissions = null,
  currentUser = null
}) {
  const lockedScope = permissions?.lockedCompanyScope || null;
  const effectiveCompany = lockedScope || selectedCompanyScope;
  const canManage = permissions ? permissions.canDecideOpportunities !== false : true;
  const userId = currentUser?.id || 'default-user';
  const actor = currentUser || { id: userId, name: 'Operador' };

  const [subTab, setSubTab] = useState('funnel'); // funnel | kpis | alerts
  const [pipelineItems, setPipelineItems] = useState(() => commercialPipelineService.listAll());
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [sources, setSources] = useState(() => sourceCatalogService.listSources());
  const [sourceRuns, setSourceRuns] = useState(() => sourceCatalogService.listRuns(null, 200));
  const [privateInvites, setPrivateInvites] = useState(() => privateProcurementService.listInvitations());
  const [alerts, setAlerts] = useState(() => alertCenterV2Service.listAlerts(userId, effectiveCompany));
  const [alertPrefs, setAlertPrefs] = useState(() => alertCenterV2Service.getPreferences(userId));
  const [banner, setBanner] = useState(null);
  const [referenceNowMs] = useState(() => Date.now());

  // Filtros globais comerciais (aplicados ao funil, indicadores e exportações)
  const [searchText, setSearchText] = useState('');
  const [periodFilter, setPeriodFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [ufFilter, setUfFilter] = useState('ALL');
  const [ownerFilter, setOwnerFilter] = useState('ALL');
  const [stageFilter, setStageFilter] = useState('ALL');
  const [kindFilter, setKindFilter] = useState('ALL');

  // Filtros de alertas
  const [alertSeverityFilter, setAlertSeverityFilter] = useState('ALL');
  const [alertRuleFilter, setAlertRuleFilter] = useState('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);

  // Modais
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [transitionItem, setTransitionItem] = useState(null);
  const [historyItem, setHistoryItem] = useState(null);

  const [addForm, setAddForm] = useState({
    sourceType: 'opportunity', // opportunity | private_invite | manual
    selectedId: '',
    entityKind: 'EDITAL',
    companyId: effectiveCompany !== 'ALL' ? effectiveCompany : 'veeluen-solutions',
    title: '',
    buyerName: '',
    uf: 'PE',
    sourceId: 'source-pncp',
    stage: 'em_analise',
    estimatedCost: '',
    proposedValue: '',
    reason: 'Incluído para análise comercial no funil'
  });

  const [transitionForm, setTransitionForm] = useState({
    nextStage: 'qualificada',
    reason: '',
    ownerName: '',
    estimatedCost: '',
    proposedValue: '',
    wonValue: '',
    realizedCost: '',
    nextAction: ''
  });

  useEffect(() => {
    const unsubPipe = EventBus.subscribe(V2_PIPELINE_UPDATED_EVENT, () => {
      setPipelineItems(commercialPipelineService.listAll());
    });
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, () => {
      setOpportunities(OpportunityService.listAll());
    });
    const unsubSources = EventBus.subscribe(V2_SOURCES_UPDATED_EVENT, () => {
      setSources(sourceCatalogService.listSources());
      setSourceRuns(sourceCatalogService.listRuns(null, 200));
    });
    const unsubPriv = EventBus.subscribe(V2_PRIVATE_UPDATED_EVENT, () => {
      setPrivateInvites(privateProcurementService.listInvitations());
    });
    const unsubAlerts = EventBus.subscribe(V2_ALERTS_UPDATED_EVENT, () => {
      setAlerts(alertCenterV2Service.listAlerts(userId, effectiveCompany));
    });
    return () => {
      if (typeof unsubPipe === 'function') unsubPipe();
      if (typeof unsubOpps === 'function') unsubOpps();
      if (typeof unsubSources === 'function') unsubSources();
      if (typeof unsubPriv === 'function') unsubPriv();
      if (typeof unsubAlerts === 'function') unsubAlerts();
    };
  }, [userId, effectiveCompany]);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 5000);
  };

  const availableOwners = useMemo(() => {
    const set = new Set();
    for (const item of pipelineItems) {
      if (item.ownerName) set.add(item.ownerName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [pipelineItems]);

  const availableSourceOptions = useMemo(() => {
    const map = new Map();
    for (const s of sources) {
      if (s.isActive || s.status === 'ativa' || s.status === 'disponivel_manualmente') {
        map.set(s.id, s.shortName || s.name);
      }
    }
    for (const item of pipelineItems) {
      if (item.sourceId && !map.has(item.sourceId)) {
        map.set(item.sourceId, item.sourceId);
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  }, [sources, pipelineItems]);

  const activeFiltersObj = useMemo(
    () => ({
      periodDays: periodFilter !== 'ALL' ? Number(periodFilter) : null,
      sourceId: sourceFilter !== 'ALL' ? sourceFilter : null,
      uf: ufFilter !== 'ALL' ? ufFilter : null,
      ownerName: ownerFilter !== 'ALL' ? ownerFilter : null,
      entityKind: kindFilter !== 'ALL' ? kindFilter : null
    }),
    [periodFilter, sourceFilter, ufFilter, ownerFilter, kindFilter]
  );

  const hasActiveCommercialFilters = Boolean(
    searchText.trim() ||
    periodFilter !== 'ALL' ||
    sourceFilter !== 'ALL' ||
    ufFilter !== 'ALL' ||
    ownerFilter !== 'ALL' ||
    stageFilter !== 'ALL' ||
    kindFilter !== 'ALL'
  );

  const filterSummary = useMemo(() => {
    const parts = [];
    if (periodFilter !== 'ALL') {
      parts.push(PERIOD_OPTIONS.find((p) => p.value === periodFilter)?.label || `${periodFilter}d`);
    }
    if (sourceFilter !== 'ALL') parts.push(`Fonte: ${sourceFilter}`);
    if (ufFilter !== 'ALL') parts.push(`UF: ${ufFilter}`);
    if (ownerFilter !== 'ALL') parts.push(`Resp.: ${ownerFilter}`);
    if (kindFilter !== 'ALL') parts.push(`Tipo: ${kindFilter}`);
    if (stageFilter !== 'ALL') parts.push(`Etapa: ${PIPELINE_STAGE_META[stageFilter]?.label || stageFilter}`);
    return parts.join(' • ');
  }, [periodFilter, sourceFilter, ufFilter, ownerFilter, kindFilter, stageFilter]);

  const handleResetFilters = () => {
    setSearchText('');
    setPeriodFilter('ALL');
    setSourceFilter('ALL');
    setUfFilter('ALL');
    setOwnerFilter('ALL');
    setStageFilter('ALL');
    setKindFilter('ALL');
  };

  const scopedPipeline = useMemo(() => {
    if (!effectiveCompany || effectiveCompany === 'ALL') return pipelineItems;
    return pipelineItems.filter((i) => i.companyId === effectiveCompany);
  }, [pipelineItems, effectiveCompany]);

  const filteredPipeline = useMemo(() => {
    const cutoffMs = periodFilter !== 'ALL' ? referenceNowMs - Number(periodFilter) * 86400000 : null;
    return scopedPipeline.filter((item) => {
      if (stageFilter !== 'ALL' && item.stage !== stageFilter) return false;
      if (kindFilter !== 'ALL' && item.entityKind !== kindFilter) return false;
      if (ufFilter !== 'ALL' && String(item.uf || '').toUpperCase() !== ufFilter) return false;
      if (ownerFilter !== 'ALL' && String(item.ownerName || '') !== ownerFilter) return false;
      if (sourceFilter !== 'ALL') {
        const s = String(item.sourceId || '').toLowerCase();
        const f = sourceFilter.toLowerCase();
        if (s !== f && !s.includes(f.replace(/^source-/, ''))) return false;
      }
      if (cutoffMs !== null) {
        const ts = Date.parse(item.stageUpdatedAt || item.createdAt || '');
        if (!Number.isFinite(ts) || ts < cutoffMs) return false;
      }
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          (item.title || '').toLowerCase().includes(q) ||
          (item.buyerName || '').toLowerCase().includes(q) ||
          (item.ownerName || '').toLowerCase().includes(q) ||
          (item.sourceId || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedPipeline, stageFilter, kindFilter, ufFilter, ownerFilter, sourceFilter, periodFilter, searchText, referenceNowMs]);

  const indicators = useMemo(
    () =>
      computeCommercialIndicators({
        sources,
        sourceRuns,
        opportunities,
        pipelineItems,
        companyScope: effectiveCompany,
        filters: activeFiltersObj
      }),
    [sources, sourceRuns, opportunities, pipelineItems, effectiveCompany, activeFiltersObj]
  );

  const visibleAlerts = useMemo(() => {
    return alerts.filter((a) => {
      if (effectiveCompany !== 'ALL' && a.companyId !== 'ALL' && a.companyId !== effectiveCompany) return false;
      if (alertSeverityFilter !== 'ALL' && a.severity !== alertSeverityFilter) return false;
      if (alertRuleFilter !== 'ALL' && a.ruleId !== alertRuleFilter) return false;
      if (unreadOnly && a.deliveryStatus === 'read') return false;
      return true;
    });
  }, [alerts, effectiveCompany, alertSeverityFilter, alertRuleFilter, unreadOnly]);

  const unreadAlertsCount = useMemo(
    () => alerts.filter((a) => a.deliveryStatus !== 'read').length,
    [alerts]
  );

  const dailySummary = useMemo(
    () =>
      alertCenterV2Service.buildDailySummary({
        userId,
        companyScope: effectiveCompany,
        pipelineItems,
        alertsOverride: alerts
      }),
    [userId, effectiveCompany, pipelineItems, alerts]
  );

  const handleOpenAddModal = () => {
    setAddForm({
      sourceType: opportunities.length > 0 ? 'opportunity' : 'manual',
      selectedId: opportunities[0]?.id || '',
      entityKind: 'EDITAL',
      companyId: effectiveCompany !== 'ALL' ? effectiveCompany : 'veeluen-solutions',
      title: '',
      buyerName: '',
      uf: 'PE',
      sourceId: 'source-pncp',
      stage: 'em_analise',
      estimatedCost: '',
      proposedValue: '',
      reason: 'Incluído para acompanhamento comercial no funil'
    });
    setIsAddModalOpen(true);
  };

  const handleCreatePipelineItem = (e) => {
    e.preventDefault();
    try {
      if (addForm.sourceType === 'opportunity') {
        const opp = opportunities.find((o) => String(o.id) === String(addForm.selectedId));
        if (!opp) throw new Error('Selecione um edital aberto válido.');
        commercialPipelineService.upsertItem(
          {
            entityKind: 'EDITAL',
            entityId: String(opp.id),
            idPncp: opp.idPncp,
            clientCnpj: opp.clientCnpj,
            number: opp.number,
            publishDate: opp.publishDate,
            companyId: addForm.companyId,
            title: opp.title || opp.object || `Edital ${opp.number}`,
            buyerName: opp.client,
            sourceId: opp.portal || 'source-pncp',
            uf: opp.state || 'BR',
            stage: addForm.stage,
            estimatedCost: addForm.estimatedCost,
            proposedValue: addForm.proposedValue,
            reason: addForm.reason
          },
          actor
        );
      } else if (addForm.sourceType === 'private_invite') {
        const inv = privateInvites.find((i) => i.id === addForm.selectedId);
        if (!inv) throw new Error('Selecione um convite privado registrado.');
        commercialPipelineService.upsertItem(
          {
            entityKind: inv.kind === 'COTACAO' ? 'COTACAO' : 'CONVITE',
            entityId: inv.id,
            companyId: addForm.companyId,
            title: inv.title,
            buyerName: inv.buyerName,
            sourceId: inv.platformId || 'privado-manual',
            uf: 'BR',
            stage: addForm.stage,
            estimatedCost: addForm.estimatedCost,
            proposedValue: addForm.proposedValue || inv.proposedValue,
            reason: addForm.reason
          },
          actor
        );
      } else {
        commercialPipelineService.upsertItem(
          {
            entityKind: addForm.entityKind,
            entityId: `MANUAL-${Date.now().toString(36)}`,
            companyId: addForm.companyId,
            title: addForm.title,
            buyerName: addForm.buyerName,
            sourceId: addForm.sourceId || 'manual',
            uf: addForm.uf,
            stage: addForm.stage,
            estimatedCost: addForm.estimatedCost,
            proposedValue: addForm.proposedValue,
            reason: addForm.reason
          },
          actor
        );
      }
      setIsAddModalOpen(false);
      notify('success', 'Oportunidade incluída no funil comercial com histórico auditável.');
    } catch (err) {
      notify('error', err.message);
    }
  };

  const openTransitionModal = (item) => {
    setTransitionItem(item);
    setTransitionForm({
      nextStage: item.stage,
      reason: '',
      ownerName: item.ownerName || actor.name || '',
      estimatedCost: item.estimatedCost ?? '',
      proposedValue: item.proposedValue ?? '',
      wonValue: item.wonValue ?? '',
      realizedCost: item.realizedCost ?? '',
      nextAction: item.nextAction || ''
    });
  };

  const handleConfirmTransition = (e) => {
    e.preventDefault();
    if (!transitionItem) return;
    try {
      commercialPipelineService.transitionStage(
        transitionItem.id,
        transitionForm.nextStage,
        {
          reason: transitionForm.reason,
          ownerName: transitionForm.ownerName,
          estimatedCost: transitionForm.estimatedCost === '' ? null : transitionForm.estimatedCost,
          proposedValue: transitionForm.proposedValue === '' ? null : transitionForm.proposedValue,
          wonValue: transitionForm.wonValue === '' ? null : transitionForm.wonValue,
          realizedCost: transitionForm.realizedCost === '' ? null : transitionForm.realizedCost,
          nextAction: transitionForm.nextAction
        },
        actor
      );
      setTransitionItem(null);
      notify('success', 'Etapa e valores comerciais atualizados com registro de data, ator e motivo.');
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleEvaluateAlerts = () => {
    const res = alertCenterV2Service.evaluateAndDispatch({
      userId,
      companyScope: effectiveCompany,
      opportunities,
      futureItems: futureRadarService.listItems(),
      sourceRuns: sourceCatalogService.listRuns(null, 200),
      sources: sourceCatalogService.listSources()
    });
    setAlerts(alertCenterV2Service.listAlerts(userId, effectiveCompany));
    notify(
      'success',
      `Avaliação de alertas concluída: ${res.createdCount} novo(s), ${res.deduplicatedSkipped} duplicado(s) suprimido(s).`
    );
  };

  const handleMarkAllAlertsRead = () => {
    const count = alertCenterV2Service.markAllRead(userId, effectiveCompany);
    setAlerts(alertCenterV2Service.listAlerts(userId, effectiveCompany));
    notify('success', count > 0 ? `${count} alerta(s) marcado(s) como lido(s).` : 'Todos os alertas já estavam lidos.');
  };

  const handleToggleDeadlineWindow = (days) => {
    const current = Array.isArray(alertPrefs.deadlineWindowsDays) ? alertPrefs.deadlineWindowsDays : [7, 3, 1];
    const next = current.includes(days)
      ? current.filter((d) => d !== days)
      : [...current, days].sort((a, b) => b - a);
    setAlertPrefs({ ...alertPrefs, deadlineWindowsDays: next });
  };

  const handleToggleRule = (ruleKey, checked) => {
    setAlertPrefs({
      ...alertPrefs,
      enabledRules: {
        ...(alertPrefs.enabledRules || {}),
        [ruleKey]: checked
      }
    });
  };

  const handleSavePrefs = (e) => {
    e.preventDefault();
    const updated = alertCenterV2Service.updatePreferences(userId, alertPrefs);
    setAlertPrefs(updated);
    notify('success', 'Preferências de alertas, janelas e resumo diário atualizadas.');
  };

  const handleExportCsv = () => {
    const res = ExportReportService.exportCommercialPipelineToCsv(filteredPipeline, indicators, {
      filterSummary
    });
    notify('success', `CSV comercial exportado (${res.count} itens + 8 indicadores + desempenho das fontes).`);
  };

  const handleExportPdf = () => {
    ExportReportService.exportCommercialIndicatorsToPdf(filteredPipeline, indicators, {
      subtitle: effectiveCompany === 'ALL' ? 'Excelência Ambiental & Veeluen Solutions' : COMPANY_LABEL[effectiveCompany],
      filterSummary
    });
  };

  const handleExportDailyDigestPdf = () => {
    ExportReportService.exportDailyDigestToPdf(dailySummary, indicators, {
      subtitle: effectiveCompany === 'ALL' ? 'Excelência Ambiental & Veeluen Solutions' : COMPANY_LABEL[effectiveCompany]
    });
  };

  return (
    <div className="v-page">
      {banner && (
        <div className={`v-banner v-banner-${banner.type}`}>
          {banner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{banner.message}</span>
        </div>
      )}

      <div className="v-banner v-banner-info">
        <Info size={15} />
        <span>
          <strong>Métricas auditáveis (V2 Seção 11):</strong> todos os indicadores exibem numerador, denominador e fórmula explícitos sobre dados reais. Margem estimada (proposta) é mantida separada da margem realizada (contrato ganho). Zero resultados demonstrativos em produção.
        </span>
      </div>

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Funil Comercial, Propostas &amp; Indicadores</h1>
          <p className="v-page-subtitle">
            Controle de conversão ponta a ponta com histórico de transições (data, ator e motivo), desempenho real das fontes e central de alertas configuráveis.
          </p>
        </div>

        <div className="v-actions">
          <button type="button" className="v-btn v-btn-secondary" onClick={handleExportCsv}>
            <Download size={14} strokeWidth={1.8} />
            <span>Excel (CSV)</span>
          </button>

          <button type="button" className="v-btn v-btn-secondary" onClick={handleExportPdf}>
            <FileText size={14} strokeWidth={1.8} />
            <span>Dossiê PDF</span>
          </button>

          {canManage && (
            <button type="button" className="v-btn v-btn-primary" onClick={handleOpenAddModal}>
              <Plus size={15} strokeWidth={1.9} />
              <span>Incluir no Funil</span>
            </button>
          )}
        </div>
      </div>

      {/* Resumo Rápido dos 4 Principais Indicadores */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Conversão em proposta</span>
          <span className="v-kpi-value">{formatPct(indicators.proposalConversion.percent)}</span>
          <span className="v-kpi-sub">
            {indicators.proposalConversion.numerator} enviadas / {indicators.proposalConversion.denominator} qualificadas
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Taxa de vitória</span>
          <span className="v-kpi-value">{formatPct(indicators.winRate.percent)}</span>
          <span className="v-kpi-sub">
            {indicators.winRate.numerator} ganhas / {indicators.winRate.denominator} decididas (aguardando: {indicators.winRate.awaitingResultCount})
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Receita contratada</span>
          <span className="v-kpi-value" style={{ fontSize: '1.15rem' }}>
            {indicators.contractedRevenue.countedContracts > 0
              ? formatCurrency(indicators.contractedRevenue.total)
              : 'R$ 0,00'}
          </span>
          <span className="v-kpi-sub">
            {indicators.contractedRevenue.countedContracts} contrato(s) único(s) sem duplicação
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Margem Est. vs Realizada</span>
          <span className="v-kpi-value" style={{ fontSize: '1.1rem' }}>
            {formatPct(indicators.estimatedMargin.percent)} / {formatPct(indicators.realizedMargin.percent)}
          </span>
          <span className="v-kpi-sub">
            Est.: {indicators.estimatedMargin.sampleSize} prop. • Real.: {indicators.realizedMargin.sampleSize} ganho(s)
          </span>
        </div>
      </div>

      {/* Sub-abas e Filtros */}
      <div className="v-toolbar">
        <div className="v-segmented">
          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'funnel' ? 'active' : ''}`}
            onClick={() => setSubTab('funnel')}
          >
            <ArrowRight size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Funil &amp; Propostas ({filteredPipeline.length})
          </button>

          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'kpis' ? 'active' : ''}`}
            onClick={() => setSubTab('kpis')}
          >
            <BarChart3 size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Indicadores &amp; Fontes
          </button>

          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'alerts' ? 'active' : ''}`}
            onClick={() => setSubTab('alerts')}
          >
            <Bell size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Alertas &amp; Resumo ({unreadAlertsCount > 0 ? `${unreadAlertsCount} novo(s)` : visibleAlerts.length})
          </button>
        </div>

        {(subTab === 'funnel' || subTab === 'kpis') && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            {subTab === 'funnel' && (
              <div className="v-search-field" style={{ maxWidth: '210px' }}>
                <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
                <input
                  type="text"
                  placeholder="Filtrar título, órgão ou resp..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
            )}

            <select
              className="v-select v-select-inline"
              value={periodFilter}
              onChange={(e) => setPeriodFilter(e.target.value)}
              aria-label="Filtrar por período"
            >
              {PERIOD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>

            <select
              className="v-select v-select-inline"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              aria-label="Filtrar por fonte"
            >
              <option value="ALL">Todas as fontes</option>
              {availableSourceOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>{opt.label}</option>
              ))}
            </select>

            <select
              className="v-select v-select-inline"
              value={ufFilter}
              onChange={(e) => setUfFilter(e.target.value)}
              aria-label="Filtrar por UF"
            >
              <option value="ALL">Todas UFs</option>
              {BRAZIL_STATES.map((s) => (
                <option key={s.uf} value={s.uf}>{s.uf}</option>
              ))}
            </select>

            {availableOwners.length > 0 && (
              <select
                className="v-select v-select-inline"
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value)}
                aria-label="Filtrar por responsável"
              >
                <option value="ALL">Todos responsáveis</option>
                {availableOwners.map((owner) => (
                  <option key={owner} value={owner}>{owner}</option>
                ))}
              </select>
            )}

            <select
              className="v-select v-select-inline"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              aria-label="Filtrar por tipo"
            >
              <option value="ALL">Todos tipos</option>
              <option value="EDITAL">Edital</option>
              <option value="DISPENSA">Dispensa</option>
              <option value="CONVITE">Convite Privado</option>
              <option value="COTACAO">Cotação Privada</option>
              <option value="FUTURA">Contratação Futura</option>
            </select>

            {subTab === 'funnel' && (
              <select
                className="v-select v-select-inline"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                aria-label="Filtrar por etapa"
              >
                <option value="ALL">Todas as 10 etapas</option>
                {PIPELINE_STAGES.map((st) => (
                  <option key={st} value={st}>
                    {PIPELINE_STAGE_META[st].label} ({indicators.stageCounts[st] || 0})
                  </option>
                ))}
              </select>
            )}

            {hasActiveCommercialFilters && (
              <button
                type="button"
                className="v-btn v-btn-ghost v-btn-sm"
                onClick={handleResetFilters}
                title="Limpar filtros comerciais"
              >
                <FilterX size={13} />
                <span>Limpar</span>
              </button>
            )}
          </div>
        )}

        {subTab === 'alerts' && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <select
              className="v-select v-select-inline"
              value={alertRuleFilter}
              onChange={(e) => setAlertRuleFilter(e.target.value)}
            >
              <option value="ALL">Todas as regras</option>
              {Object.entries(V2_ALERT_RULE_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>

            <select
              className="v-select v-select-inline"
              value={alertSeverityFilter}
              onChange={(e) => setAlertSeverityFilter(e.target.value)}
            >
              <option value="ALL">Todas severidades</option>
              <option value="critical">Crítico</option>
              <option value="warning">Atenção</option>
              <option value="info">Informativo</option>
            </select>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.78rem', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => setUnreadOnly(e.target.checked)}
              />
              Somente não lidos
            </label>

            {unreadAlertsCount > 0 && (
              <button type="button" className="v-btn v-btn-secondary v-btn-sm" onClick={handleMarkAllAlertsRead}>
                <CheckCheck size={13} />
                <span>Marcar todos lidos</span>
              </button>
            )}

            <button type="button" className="v-btn v-btn-primary v-btn-sm" onClick={handleEvaluateAlerts}>
              <RefreshCw size={13} />
              <span>Avaliar alertas agora</span>
            </button>
          </div>
        )}
      </div>

      {/* ABA 1: FUNIL COMERCIAL & PROPOSTAS */}
      {subTab === 'funnel' && (
        <>
          <div
            style={{
              display: 'flex',
              gap: '6px',
              flexWrap: 'wrap',
              marginBottom: '12px'
            }}
          >
            {PIPELINE_STAGES.map((st) => {
              const count = indicators.stageCounts[st] || 0;
              const isSelected = stageFilter === st;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(isSelected ? 'ALL' : st)}
                  className={`v-tag ${isSelected ? 'v-tag-info' : PIPELINE_STAGE_META[st].tagClass}`}
                  style={{ cursor: 'pointer', border: isSelected ? '1px solid var(--brand-accent)' : undefined }}
                >
                  {PIPELINE_STAGE_META[st].label}: <strong>{count}</strong>
                </button>
              );
            })}
          </div>

          <div className="v-table-wrap">
            <div className="v-table-scroll">
              <table className="v-table">
                <thead>
                  <tr>
                    <th>Tipo / Origem</th>
                    <th>Comprador &amp; Oportunidade</th>
                    <th>Empresa / Responsável</th>
                    <th>Etapa Atual</th>
                    <th>Proposta / Custo Est.</th>
                    <th>Contratado / Margem</th>
                    <th style={{ textAlign: 'right' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPipeline.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--text-muted)' }}>
                        <BarChart3 size={22} style={{ opacity: 0.5, marginBottom: '8px' }} />
                        <div>
                          {scopedPipeline.length === 0
                            ? 'Nenhum item no funil comercial ainda.'
                            : 'Nenhum item encontrado com os filtros aplicados.'}
                        </div>
                        <div style={{ fontSize: '0.78rem', marginTop: '4px' }}>
                          O funil utiliza exclusivamente dados reais (zero negócios fictícios). Clique em <strong>Incluir no Funil</strong> para acompanhar editais reais ou convites privados.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredPipeline.map((item) => {
                      const stageMeta = PIPELINE_STAGE_META[item.stage] || { label: item.stage, tagClass: '' };
                      const estMargin = computeItemEstimatedMargin(item);
                      const realMargin = computeItemRealizedMargin(item);

                      return (
                        <tr key={item.id}>
                          <td>
                            <span className="v-tag">{item.entityKind}</span>
                            <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                              {item.sourceId} • {item.uf}
                            </div>
                          </td>

                          <td style={{ maxWidth: '300px' }}>
                            <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{item.buyerName}</div>
                            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                              {item.title}
                            </div>
                            {item.nextAction && (
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-light)', marginTop: '3px' }}>
                                Próx. ação: {item.nextAction}
                              </div>
                            )}
                          </td>

                          <td>
                            <span
                              className="v-tag"
                              style={{
                                fontSize: '0.7rem',
                                borderLeft: `3px solid ${
                                  item.companyId === 'excelencia-ambiental'
                                    ? 'var(--company-excelencia)'
                                    : 'var(--company-veeluen)'
                                }`
                              }}
                            >
                              {COMPANY_LABEL[item.companyId] || item.companyId}
                            </span>
                            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '4px' }}>
                              Resp.: {item.ownerName || '—'}
                            </div>
                          </td>

                          <td>
                            <span className={`v-tag ${stageMeta.tagClass}`}>{stageMeta.label}</span>
                            <div style={{ fontSize: '0.69rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                              {formatDateTimeBr(item.stageUpdatedAt)}
                            </div>
                          </td>

                          <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.79rem' }}>
                            <div>Prop.: {formatCurrency(item.proposedValue)}</div>
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                              Custo est.: {formatCurrency(item.estimatedCost)}
                            </div>
                          </td>

                          <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.79rem' }}>
                            <div>Ganho: {formatCurrency(item.wonValue)}</div>
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-muted)' }}>
                              Est.: {estMargin !== null ? `${(estMargin * 100).toFixed(1)}%` : '—'} • Real.:{' '}
                              {realMargin !== null ? `${(realMargin * 100).toFixed(1)}%` : '—'}
                            </div>
                          </td>

                          <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'inline-flex', gap: '6px' }}>
                              <button
                                type="button"
                                className="v-btn v-btn-ghost v-btn-sm"
                                onClick={() => setHistoryItem(item)}
                                title="Ver histórico imutável de etapas"
                              >
                                <History size={13} />
                                <span>{(item.history || []).length}</span>
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  className="v-btn v-btn-secondary v-btn-sm"
                                  onClick={() => openTransitionModal(item)}
                                >
                                  Atualizar etapa
                                </button>
                              )}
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
        </>
      )}

      {/* ABA 2: 8 INDICADORES REAIS + COMPARATIVO POR EMPRESA + DESEMPENHO DAS FONTES */}
      {subTab === 'kpis' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '12px'
            }}
          >
            {[
              {
                name: '1. Cobertura de Fontes',
                val: formatPct(indicators.coverage.percent),
                frac: `${indicators.coverage.numerator} / ${indicators.coverage.denominator} fontes habilitadas`,
                formula: indicators.coverage.formula
              },
              {
                name: '2. Oportunidades Únicas',
                val: String(indicators.uniqueOpportunities.count),
                frac: `${indicators.uniqueOpportunities.count} únicas de ${indicators.uniqueOpportunities.rawCount} lidas (${indicators.uniqueOpportunities.duplicatesRemoved} duplic. removidas)`,
                formula: indicators.uniqueOpportunities.formula
              },
              {
                name: '3. Taxa de Qualificação',
                val: formatPct(indicators.qualification.percent),
                frac: `${indicators.qualification.numerator} qualificadas / ${indicators.qualification.denominator} analisadas`,
                formula: indicators.qualification.formula
              },
              {
                name: '4. Conversão em Proposta',
                val: formatPct(indicators.proposalConversion.percent),
                frac: `${indicators.proposalConversion.numerator} propostas enviadas / ${indicators.proposalConversion.denominator} qualificadas no funil`,
                formula: indicators.proposalConversion.formula
              },
              {
                name: '5. Taxa de Vitória',
                val: formatPct(indicators.winRate.percent),
                frac: `${indicators.winRate.numerator} ganhas / ${indicators.winRate.denominator} decididas (exclui aguardando e desistidas)`,
                formula: indicators.winRate.formula
              },
              {
                name: '6. Receita Contratada',
                val:
                  indicators.contractedRevenue.countedContracts > 0
                    ? formatCurrency(indicators.contractedRevenue.total)
                    : 'R$ 0,00',
                frac: `${indicators.contractedRevenue.countedContracts} contrato(s) único(s) • ${indicators.contractedRevenue.wonWithoutValueCount} sem valor`,
                formula: indicators.contractedRevenue.formula
              },
              {
                name: '7A. Margem Estimada (Propostas)',
                val: formatPct(indicators.estimatedMargin.percent),
                frac: `Amostra: ${indicators.estimatedMargin.sampleSize} item(ns) com proposta + custo estimado`,
                formula: indicators.estimatedMargin.formula
              },
              {
                name: '7B. Margem Realizada (Contratos)',
                val: formatPct(indicators.realizedMargin.percent),
                frac: `Amostra: ${indicators.realizedMargin.sampleSize} contrato(s) ganho(s) com custo realizado`,
                formula: indicators.realizedMargin.formula
              }
            ].map((card) => (
              <div key={card.name} className="v-kpi-card" style={{ gap: '4px' }}>
                <span className="v-kpi-label">{card.name}</span>
                <span className="v-kpi-value" style={{ fontSize: '1.35rem' }}>{card.val}</span>
                <span className="v-kpi-sub" style={{ fontWeight: 600 }}>{card.frac}</span>
                <span style={{ fontSize: '0.7rem', color: 'var(--text-light)' }}>{card.formula}</span>
              </div>
            ))}
          </div>

          {/* Comparativo Real por Empresa quando visão é consolidada (ALL) */}
          {indicators.byCompany && (
            <div className="v-table-wrap">
              <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>Comparativo Comercial por Empresa</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                  Resultados reais segregados entre Excelência Ambiental e Veeluen Solutions (com os filtros ativos)
                </div>
              </div>
              <div className="v-table-scroll">
                <table className="v-table">
                  <thead>
                    <tr>
                      <th>Empresa</th>
                      <th>Itens Funil</th>
                      <th>Propostas / Qualif.</th>
                      <th>Vitórias / Decididas</th>
                      <th>Taxa Vitória</th>
                      <th>Receita Contratada</th>
                      <th>Margem Est. / Real.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {['excelencia-ambiental', 'veeluen-solutions'].map((cid) => {
                      const row = indicators.byCompany[cid];
                      return (
                        <tr key={cid}>
                          <td>
                            <span
                              className="v-tag"
                              style={{
                                borderLeft: `3px solid ${
                                  cid === 'excelencia-ambiental'
                                    ? 'var(--company-excelencia)'
                                    : 'var(--company-veeluen)'
                                }`
                              }}
                            >
                              {COMPANY_LABEL[cid]}
                            </span>
                          </td>
                          <td className="tabular">{row.totalPipelineItems}</td>
                          <td className="tabular">
                            {row.proposalsSent} / {row.qualifiedInFunnel} ({formatPct(row.proposalConversionPercent)})
                          </td>
                          <td className="tabular">
                            {row.wins} / {row.decided}
                          </td>
                          <td className="tabular" style={{ fontWeight: 600 }}>
                            {formatPct(row.winRatePercent)}
                          </td>
                          <td className="tabular">
                            {row.countedContracts > 0 ? formatCurrency(row.contractedRevenueTotal) : 'R$ 0,00'}
                          </td>
                          <td className="tabular">
                            {formatPct(row.estimatedMarginPercent)} / {formatPct(row.realizedMarginPercent)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Indicador 8: Desempenho & Valor Incremental da Fonte */}
          <div className="v-table-wrap">
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)' }}>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>8. Desempenho &amp; Valor Incremental por Fonte</div>
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                Método de atribuição explícito: <strong>{indicators.incrementalSourceValue.attributionMethod}</strong>
              </div>
            </div>
            <div className="v-table-scroll">
              <table className="v-table">
                <thead>
                  <tr>
                    <th>Fonte</th>
                    <th>Oportunidades</th>
                    <th>Exclusivas / Comp.</th>
                    <th>Propostas</th>
                    <th>Vitórias (First-Touch)</th>
                    <th>Taxa Vitória</th>
                    <th>Receita Atribuída</th>
                    <th>Runs OK / Falha</th>
                  </tr>
                </thead>
                <tbody>
                  {indicators.incrementalSourceValue.sources.length === 0 ? (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '24px', color: 'var(--text-muted)' }}>
                        Nenhuma oportunidade ou vitória registrada ainda para atribuição por fonte.
                      </td>
                    </tr>
                  ) : (
                    indicators.incrementalSourceValue.sources.map((src) => (
                      <tr key={src.sourceId}>
                        <td style={{ fontWeight: 600 }}>{src.sourceName}</td>
                        <td className="tabular">{src.totalOpportunitiesCount ?? 0}</td>
                        <td className="tabular">
                          {src.exclusiveRelevantCount} / {src.sharedRelevantCount}
                        </td>
                        <td className="tabular">{src.proposalsSentCount ?? 0}</td>
                        <td className="tabular">
                          {src.attributedWinsCount} / {src.decidedCount ?? 0}
                          {src.exclusiveWinsCount > 0 ? ` (${src.exclusiveWinsCount} excl.)` : ''}
                        </td>
                        <td className="tabular">{formatPct(src.winRatePercent)}</td>
                        <td className="tabular">
                          {src.attributedWonRevenue > 0 ? formatCurrency(src.attributedWonRevenue) : 'R$ 0,00'}
                        </td>
                        <td className="tabular" style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                          {src.runSuccessCount ?? 0} / {src.runFailureCount ?? 0}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ABA 3: ALERTAS DEDUPLICADOS & RESUMO DIÁRIO CONFIGURÁVEL */}
      {subTab === 'alerts' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(300px, 1fr)', gap: '16px', alignItems: 'start' }}>
          {/* Feed de Alertas Deduplicados */}
          <div className="v-table-wrap">
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--border-subtle)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>Feed de Alertas Deduplicados</div>
                <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                  Chave única por regra + entidade + usuário (reexecuções nunca geram alertas repetidos)
                </div>
              </div>
              <button
                type="button"
                className="v-btn v-btn-ghost v-btn-sm"
                onClick={handleExportDailyDigestPdf}
                title="Exportar resumo diário de alertas e movimentações em PDF"
              >
                <FileText size={13} />
                <span>Exportar Resumo PDF</span>
              </button>
            </div>

            <div className="v-table-scroll">
              <table className="v-table">
                <thead>
                  <tr>
                    <th>Regra / Severidade</th>
                    <th>Alerta</th>
                    <th>Enviado</th>
                    <th style={{ textAlign: 'right' }}>Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleAlerts.length === 0 ? (
                    <tr>
                      <td colSpan={4} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                        Nenhum alerta ativo. Clique em <strong>Avaliar alertas agora</strong> para varrer editais, prazos (7/3/1d), contratos futuros e falhas persistentes de fontes.
                      </td>
                    </tr>
                  ) : (
                    visibleAlerts.map((a) => (
                      <tr key={a.id} style={{ opacity: a.deliveryStatus === 'read' ? 0.72 : 1 }}>
                        <td>
                          <span
                            className={`v-tag ${
                              a.severity === 'critical'
                                ? 'v-tag-danger'
                                : a.severity === 'warning'
                                  ? 'v-tag-warning'
                                  : 'v-tag-info'
                            }`}
                          >
                            {V2_ALERT_RULE_META[a.ruleId]?.label || a.ruleId}
                          </span>
                        </td>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.81rem' }}>{a.title}</div>
                          <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {a.message}
                          </div>
                        </td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                          {formatDateTimeBr(a.sentAt)}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'inline-flex', gap: '4px' }}>
                            {a.deliveryStatus !== 'read' && (
                              <button
                                type="button"
                                className="v-btn v-btn-ghost v-btn-sm"
                                onClick={() => {
                                  alertCenterV2Service.markRead(a.id);
                                  setAlerts(alertCenterV2Service.listAlerts(userId, effectiveCompany));
                                }}
                                title="Marcar como lido"
                              >
                                <Check size={13} />
                              </button>
                            )}
                            <button
                              type="button"
                              className="v-btn v-btn-ghost v-btn-sm"
                              onClick={() => {
                                alertCenterV2Service.dismiss(a.id);
                                setAlerts(alertCenterV2Service.listAlerts(userId, effectiveCompany));
                              }}
                              title="Dispensar alerta"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Painel de Alertas Configuráveis & Resumo Diário */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div className="v-kpi-card" style={{ gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, fontSize: '0.9rem' }}>
                <SlidersHorizontal size={15} />
                <span>Regras &amp; Resumo Diário Configurável</span>
              </div>

              <form onSubmit={handleSavePrefs} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={alertPrefs.dailyDigestEnabled}
                    onChange={(e) => setAlertPrefs({ ...alertPrefs, dailyDigestEnabled: e.target.checked })}
                  />
                  Ativar resumo diário consolidado
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <div>
                    <label className="v-label">Horário (Brasília)</label>
                    <input
                      type="time"
                      className="v-input"
                      value={alertPrefs.dailyDigestHour}
                      onChange={(e) => setAlertPrefs({ ...alertPrefs, dailyDigestHour: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="v-label">Score alta aderência</label>
                    <input
                      type="number"
                      min={40}
                      max={100}
                      className="v-input"
                      value={alertPrefs.minHighAdherenceScore}
                      onChange={(e) => setAlertPrefs({ ...alertPrefs, minHighAdherenceScore: Number(e.target.value) })}
                    />
                  </div>
                </div>

                <div>
                  <label className="v-label">Janelas de alerta de prazo</label>
                  <div style={{ display: 'flex', gap: '12px', marginTop: '4px', fontSize: '0.78rem' }}>
                    {[7, 3, 1].map((d) => (
                      <label key={d} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={(alertPrefs.deadlineWindowsDays || [7, 3, 1]).includes(d)}
                          onChange={() => handleToggleDeadlineWindow(d)}
                        />
                        <span>{d}d</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                  <div>
                    <label className="v-label">Janela futuro (dias)</label>
                    <input
                      type="number"
                      min={15}
                      max={365}
                      className="v-input"
                      value={alertPrefs.futureWindowDays}
                      onChange={(e) => setAlertPrefs({ ...alertPrefs, futureWindowDays: Number(e.target.value) })}
                    />
                  </div>
                  <div>
                    <label className="v-label">Falhas seguidas fonte</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className="v-input"
                      value={alertPrefs.sourceFailureThreshold}
                      onChange={(e) => setAlertPrefs({ ...alertPrefs, sourceFailureThreshold: Number(e.target.value) })}
                    />
                  </div>
                </div>

                <div>
                  <label className="v-label">Regras ativas</label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginTop: '4px', fontSize: '0.76rem' }}>
                    {CONFIGURABLE_RULE_TOGGLES.map((r) => (
                      <label key={r.key} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={(alertPrefs.enabledRules || {})[r.key] !== false}
                          onChange={(e) => handleToggleRule(r.key, e.target.checked)}
                        />
                        <span>{r.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <button type="submit" className="v-btn v-btn-secondary v-btn-sm" style={{ marginTop: '4px' }}>
                  Salvar preferências
                </button>
              </form>
            </div>

            <div className="v-kpi-card" style={{ gap: '6px' }}>
              <span className="v-kpi-label">Prévia real do resumo ({dailySummary.scheduledHour})</span>
              <div style={{ fontSize: '0.78rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div>Alta aderência: <strong>{dailySummary.counts.highAdherence}</strong></div>
                <div>Prazos urgentes (7/3/1d): <strong>{dailySummary.counts.urgentDeadlines}</strong></div>
                <div>Editais alterados: <strong>{dailySummary.counts.opportunityChanges}</strong></div>
                <div>Contratos/PCAs futuros: <strong>{dailySummary.counts.futureContracts}</strong></div>
                <div>Fontes com falha persistente: <strong>{dailySummary.counts.failingSources}</strong></div>
                <div>Movimentações do funil (24h): <strong>{dailySummary.counts.pipelineMovesLast24h}</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: INCLUIR NO FUNIL */}
      {isAddModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Incluir Oportunidade no Funil Comercial</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreatePipelineItem} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label className="v-label">Origem do registro</label>
                <select
                  className="v-select"
                  value={addForm.sourceType}
                  onChange={(e) => setAddForm({ ...addForm, sourceType: e.target.value, selectedId: '' })}
                >
                  <option value="opportunity">Edital Aberto existente ({opportunities.length})</option>
                  <option value="private_invite">Convite / Cotação Privada ({privateInvites.length})</option>
                  <option value="manual">Cadastro manual no funil</option>
                </select>
              </div>

              {addForm.sourceType === 'opportunity' && (
                <div>
                  <label className="v-label">Selecione o Edital *</label>
                  <select
                    required
                    className="v-select"
                    value={addForm.selectedId}
                    onChange={(e) => setAddForm({ ...addForm, selectedId: e.target.value })}
                  >
                    <option value="">Escolha um edital real...</option>
                    {opportunities.slice(0, 120).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.number || o.id} — {o.client} ({o.state || 'BR'})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {addForm.sourceType === 'private_invite' && (
                <div>
                  <label className="v-label">Selecione o Convite Privado *</label>
                  <select
                    required
                    className="v-select"
                    value={addForm.selectedId}
                    onChange={(e) => setAddForm({ ...addForm, selectedId: e.target.value })}
                  >
                    <option value="">Escolha um convite registrado...</option>
                    {privateInvites.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.buyerName} — {inv.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {addForm.sourceType === 'manual' && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <label className="v-label">Comprador *</label>
                      <input
                        type="text"
                        required
                        className="v-input"
                        value={addForm.buyerName}
                        onChange={(e) => setAddForm({ ...addForm, buyerName: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="v-label">Tipo</label>
                      <select
                        className="v-select"
                        value={addForm.entityKind}
                        onChange={(e) => setAddForm({ ...addForm, entityKind: e.target.value })}
                      >
                        <option value="EDITAL">Edital</option>
                        <option value="DISPENSA">Dispensa</option>
                        <option value="CONVITE">Convite</option>
                        <option value="COTACAO">Cotação</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="v-label">Título / Objeto *</label>
                    <input
                      type="text"
                      required
                      className="v-input"
                      value={addForm.title}
                      onChange={(e) => setAddForm({ ...addForm, title: e.target.value })}
                    />
                  </div>
                </>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Empresa concorrente *</label>
                  <select
                    className="v-select"
                    disabled={Boolean(lockedScope)}
                    value={addForm.companyId}
                    onChange={(e) => setAddForm({ ...addForm, companyId: e.target.value })}
                  >
                    <option value="veeluen-solutions">Veeluen Solutions</option>
                    <option value="excelencia-ambiental">Excelência Ambiental</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">Etapa inicial</label>
                  <select
                    className="v-select"
                    value={addForm.stage}
                    onChange={(e) => setAddForm({ ...addForm, stage: e.target.value })}
                  >
                    {PIPELINE_STAGES.slice(0, 5).map((st) => (
                      <option key={st} value={st}>{PIPELINE_STAGE_META[st].label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Custo estimado em R$ (opcional)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: 120000,00"
                    value={addForm.estimatedCost}
                    onChange={(e) => setAddForm({ ...addForm, estimatedCost: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Valor proposto em R$ (opcional)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: 165000,00"
                    value={addForm.proposedValue}
                    onChange={(e) => setAddForm({ ...addForm, proposedValue: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Motivo / Justificativa inicial *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  value={addForm.reason}
                  onChange={(e) => setAddForm({ ...addForm, reason: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Adicionar ao Funil
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: ATUALIZAR ETAPA E VALORES COM HISTÓRICO OBRIGATÓRIO */}
      {transitionItem && (
        <div className="v-modal-backdrop" onClick={() => setTransitionItem(null)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Atualizar Etapa — {transitionItem.buyerName}</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setTransitionItem(null)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleConfirmTransition} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Nova etapa *</label>
                  <select
                    className="v-select"
                    value={transitionForm.nextStage}
                    onChange={(e) => setTransitionForm({ ...transitionForm, nextStage: e.target.value })}
                  >
                    {PIPELINE_STAGES.map((st) => (
                      <option key={st} value={st}>{PIPELINE_STAGE_META[st].label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">Responsável</label>
                  <input
                    type="text"
                    className="v-input"
                    value={transitionForm.ownerName}
                    onChange={(e) => setTransitionForm({ ...transitionForm, ownerName: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Motivo da alteração (obrigatório para auditoria) *</label>
                <textarea
                  rows={2}
                  required
                  minLength={3}
                  className="v-input"
                  placeholder="Explique a mudança de etapa, resultado ou motivo de perda/desistência..."
                  value={transitionForm.reason}
                  onChange={(e) => setTransitionForm({ ...transitionForm, reason: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Custo estimado (R$)</label>
                  <input
                    type="text"
                    className="v-input"
                    value={transitionForm.estimatedCost}
                    onChange={(e) => setTransitionForm({ ...transitionForm, estimatedCost: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Valor proposto (R$)</label>
                  <input
                    type="text"
                    className="v-input"
                    value={transitionForm.proposedValue}
                    onChange={(e) => setTransitionForm({ ...transitionForm, proposedValue: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Valor contratado / ganho (R$)</label>
                  <input
                    type="text"
                    className="v-input"
                    value={transitionForm.wonValue}
                    onChange={(e) => setTransitionForm({ ...transitionForm, wonValue: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Custo realizado (R$) — margem realizada</label>
                  <input
                    type="text"
                    className="v-input"
                    value={transitionForm.realizedCost}
                    onChange={(e) => setTransitionForm({ ...transitionForm, realizedCost: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Próxima ação</label>
                <input
                  type="text"
                  className="v-input"
                  value={transitionForm.nextAction}
                  onChange={(e) => setTransitionForm({ ...transitionForm, nextAction: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setTransitionItem(null)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Registrar mudança
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: HISTÓRICO DE TRANSIÇÕES (DATA, ATOR E MOTIVO) */}
      {historyItem && (
        <div className="v-modal-backdrop" onClick={() => setHistoryItem(null)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Histórico de Etapas — {historyItem.buyerName}</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setHistoryItem(null)}>
                <X size={18} />
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '380px', overflowY: 'auto' }}>
              {(historyItem.history || []).map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-subtle)'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', fontWeight: 600 }}>
                    <span>
                      {entry.fromStage ? `${PIPELINE_STAGE_META[entry.fromStage]?.label || entry.fromStage} → ` : 'Entrada: '}
                      {PIPELINE_STAGE_META[entry.toStage]?.label || entry.toStage}
                    </span>
                    <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>{formatDateTimeBr(entry.changedAt)}</span>
                  </div>
                  <div style={{ fontSize: '0.76rem', marginTop: '4px' }}>{entry.reason}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                    Ator: {entry.actorName}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
