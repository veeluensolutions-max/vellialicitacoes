import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  CheckCircle2,
  FolderLock,
  FileText,
  Download,
  List,
  LayoutGrid,
  AlertTriangle,
  ExternalLink,
  Flag,
  Building2,
  X
} from 'lucide-react';
import { OpportunityService } from '../services/opportunityService';
import { OpportunityRepository } from '../services/opportunityRepository';
import {
  documentVaultCloudService,
  isPermanentDocument,
  parseIsoOrBrDate
} from '../services/documentVaultCloudService';
import { matchesCompanyScope } from '../services/authAccessService';
import { isFeatureEnabled } from '../config/featureFlags';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import {
  BRAZIL_STATES,
  BRAZIL_REGIONS,
  matchesStateFilter,
  buildStateCounts
} from '../utils/brazilStates';
import OpportunityDetailModal from './OpportunityDetailModal';
import './IntegratedCalendarView.css';

const WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro'
];

function toDateKey(date) {
  if (!date || Number.isNaN(date.getTime())) return null;
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDateKeyBr(dateKey) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return '—';
  const [y, m, d] = dateKey.split('-');
  return `${d}/${m}/${y}`;
}

function isParticipating(opp) {
  return (
    opp?.decision === 'GO' ||
    opp?.status === 'Participando' ||
    opp?.status === 'Interessante' ||
    opp?.status === 'Go'
  );
}

function diffDaysFromToday(dateObj) {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const target = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function escapeIcsText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function exportEventsToIcs(events = []) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Vellia Licitacoes//Agenda de Pregoes e Prazos//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Vellia Licitações — Agenda de Prazos'
  ];

  for (const ev of events) {
    if (!ev?.dateKey) continue;
    const ymd = ev.dateKey.replace(/-/g, '');
    const nextDate = new Date(ev.dateObj.getFullYear(), ev.dateObj.getMonth(), ev.dateObj.getDate() + 1);
    const nextYmd = toDateKey(nextDate).replace(/-/g, '');

    lines.push(
      'BEGIN:VEVENT',
      `UID:${escapeIcsText(ev.id)}@vellialicitacoes`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd}`,
      `DTEND;VALUE=DATE:${nextYmd}`,
      `SUMMARY:${escapeIcsText(ev.icsSummary)}`,
      `DESCRIPTION:${escapeIcsText(ev.icsDescription)}`,
      ...(ev.url ? [`URL:${ev.url}`] : []),
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Vellia_Agenda_Prazos_${new Date().toISOString().slice(0, 10)}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export default function IntegratedCalendarView({
  selectedCompanyScope = 'ALL',
  onSelectCompanyScope,
  permissions = null
}) {
  const lockedScope = permissions?.lockedCompanyScope || null;
  const effectiveScope = lockedScope || selectedCompanyScope || 'ALL';

  const [now] = useState(() => new Date());
  const todayKey = toDateKey(now);

  const vaultEnabled = isFeatureEnabled('v2DocumentVault');
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [vaultDocs, setVaultDocs] = useState(() => (vaultEnabled ? documentVaultCloudService.getAll() : []));
  const [viewMode, setViewMode] = useState('month'); // 'month' | 'timeline'
  const [typeFilter, setTypeFilter] = useState('ALL'); // 'ALL' | 'GO' | 'EDITAIS' | 'INTERNAL' | 'VAULT'
  const [stateFilter, setStateFilter] = useState('ALL');
  const [currentMonthDate, setCurrentMonthDate] = useState(
    () => new Date(now.getFullYear(), now.getMonth(), 1)
  );
  const [selectedDayKey, setSelectedDayKey] = useState(null);
  const [selectedDetailId, setSelectedDetailId] = useState(null);

  const reloadData = useCallback(() => {
    setOpportunities(OpportunityService.listAll());
    setVaultDocs(documentVaultCloudService.getAll());
  }, []);

  useEffect(() => {
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, () => {
      setOpportunities(OpportunityService.listAll());
    });
    const unsubVault = EventBus.subscribe('vellia-vault-updated', (payload) => {
      setVaultDocs(payload?.documents || documentVaultCloudService.getAll());
    });
    return () => {
      if (typeof unsubOpps === 'function') unsubOpps();
      if (typeof unsubVault === 'function') unsubVault();
    };
  }, []);

  // Constrói todos os eventos reais (Editais abertos + Prazos Internos + Certidões do Cofre)
  const allEvents = useMemo(() => {
    const list = [];

    // 1. Editais abertos + Prazos internos
    for (const opp of opportunities) {
      if (!opp || opp.isExpired || opp.canonicalStatus === 'Vencida') continue;
      if (OpportunityRepository.isDiscardedItem(opp)) continue;
      if (!matchesCompanyScope(opp, effectiveScope)) continue;
      if (stateFilter !== 'ALL' && !matchesStateFilter(opp, stateFilter)) continue;

      const participating = isParticipating(opp);
      const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');
      const companyShort = isExcel ? 'Excelência' : 'Veeluen';
      const endDateObj = parseIsoOrBrDate(opp.endDate);

      if (endDateObj) {
        const dKey = toDateKey(endDateObj);
        const daysLeft = diffDaysFromToday(endDateObj);
        list.push({
          id: `opp-end-${opp.id}`,
          kind: participating ? 'GO' : 'EDITAL',
          dateObj: endDateObj,
          dateKey: dKey,
          daysLeft,
          isUrgent: daysLeft >= 0 && daysLeft <= 3,
          isOverdue: daysLeft < 0,
          title: `#${opp.number} — ${opp.client}`,
          shortLabel: `#${opp.number} ${opp.client}`,
          subtitle: opp.object || opp.title || '',
          badgeText: participating ? 'Concorrer' : 'Encerramento',
          companyShort,
          isExcel,
          portal: opp.portal || 'PNCP',
          value: opp.estimatedValue || 'Ver no edital',
          opportunityId: opp.id,
          url: opp.pncpUrl || opp.url || '',
          icsSummary: `${participating ? '[CONCORRER] ' : '[EDITAL] '}#${opp.number} — ${opp.client}`,
          icsDescription: `Empresa: ${opp.recommendedCompany || companyShort}\nPortal: ${opp.portal || 'PNCP'}\nValor: ${opp.estimatedValue || 'Ver no edital'}\nObjeto: ${(opp.object || '').slice(0, 220)}`
        });
      }

      if (opp.internalDeadline) {
        const intObj = parseIsoOrBrDate(opp.internalDeadline);
        if (intObj) {
          const dKey = toDateKey(intObj);
          const daysLeft = diffDaysFromToday(intObj);
          list.push({
            id: `opp-int-${opp.id}`,
            kind: 'INTERNAL',
            dateObj: intObj,
            dateKey: dKey,
            daysLeft,
            isUrgent: daysLeft >= 0 && daysLeft <= 2,
            isOverdue: daysLeft < 0,
            title: `Prazo interno: #${opp.number} — ${opp.client}`,
            shortLabel: `Interno #${opp.number}`,
            subtitle: opp.responsiblePerson
              ? `Responsável: ${opp.responsiblePerson} • Encerramento oficial: ${opp.endDate || '—'}`
              : `Encerramento oficial: ${opp.endDate || '—'}`,
            badgeText: 'Prazo Interno',
            companyShort,
            isExcel,
            portal: opp.portal || 'PNCP',
            value: opp.estimatedValue || '',
            opportunityId: opp.id,
            url: opp.pncpUrl || opp.url || '',
            icsSummary: `[PRAZO INTERNO] #${opp.number} — ${opp.client}`,
            icsDescription: `Preparação interna para o edital #${opp.number} (${opp.client}).\nEncerramento oficial: ${opp.endDate || '—'}.`
          });
        }
      }
    }

    // 2. Vencimentos de Certidões do Cofre (somente se v2DocumentVault estiver ativo)
    if (vaultEnabled) {
    for (const doc of vaultDocs) {
      if (!doc || isPermanentDocument(doc)) continue;
      if (effectiveScope !== 'ALL' && doc.companyId !== effectiveScope) continue;
      const expObj = parseIsoOrBrDate(doc.expiryDate);
      if (!expObj) continue;

      const dKey = toDateKey(expObj);
      const daysLeft = diffDaysFromToday(expObj);
      const isExcel = doc.companyId === 'excelencia-ambiental';
      const companyShort = isExcel ? 'Excelência' : 'Veeluen';

      list.push({
        id: `vault-${doc.id}`,
        kind: 'VAULT',
        dateObj: expObj,
        dateKey: dKey,
        daysLeft,
        isUrgent: daysLeft >= 0 && daysLeft <= 15,
        isOverdue: daysLeft < 0,
        title: `Certidão: ${doc.name}`,
        shortLabel: `Cert.: ${doc.name}`,
        subtitle: `${doc.category}${doc.issuer ? ` • ${doc.issuer}` : ''}`,
        badgeText: daysLeft < 0 ? 'Certidão Vencida' : 'Venc. Certidão',
        companyShort,
        isExcel,
        portal: 'Cofre Documental',
        value: doc.documentNumber || '',
        vaultDocId: doc.id,
        url: '',
        icsSummary: `[COFRE] Vencimento: ${doc.name} (${doc.companyName})`,
        icsDescription: `Renovar documento ${doc.name} (${doc.category}) da ${doc.companyName}.\nÓrgão: ${doc.issuer || '—'}\nProtocolo: ${doc.documentNumber || '—'}`
      });
    }
    }

    return list.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());
  }, [opportunities, vaultDocs, vaultEnabled, effectiveScope, stateFilter]);

  const calendarStateCounts = useMemo(() => {
    const openScoped = opportunities.filter(
      (o) =>
        o &&
        !o.isExpired &&
        o.canonicalStatus !== 'Vencida' &&
        !OpportunityRepository.isDiscardedItem(o) &&
        matchesCompanyScope(o, effectiveScope)
    );
    return buildStateCounts(openScoped);
  }, [opportunities, effectiveScope]);
  const calendarStatesWithItems = useMemo(
    () => BRAZIL_STATES.filter((s) => (calendarStateCounts.byUf[s.uf] || 0) > 0),
    [calendarStateCounts]
  );

  // Filtro por tipo
  const filteredEvents = useMemo(() => {
    return allEvents.filter((ev) => {
      if (typeFilter === 'GO') return ev.kind === 'GO';
      if (typeFilter === 'EDITAIS') return ev.kind === 'GO' || ev.kind === 'EDITAL';
      if (typeFilter === 'INTERNAL') return ev.kind === 'INTERNAL';
      if (typeFilter === 'VAULT') return ev.kind === 'VAULT';
      return true;
    });
  }, [allEvents, typeFilter]);

  // KPIs
  const kpis = useMemo(() => {
    const next7 = allEvents.filter((e) => e.daysLeft >= 0 && e.daysLeft <= 7).length;
    const goTotal = allEvents.filter((e) => e.kind === 'GO').length;
    const internalTotal = allEvents.filter((e) => e.kind === 'INTERNAL').length;
    const vaultExpiring = allEvents.filter((e) => e.kind === 'VAULT' && e.daysLeft <= 30).length;
    return { next7, goTotal, internalTotal, vaultExpiring };
  }, [allEvents]);

  // Mapa de eventos por YYYY-MM-DD
  const eventsByDay = useMemo(() => {
    const map = new Map();
    for (const ev of filteredEvents) {
      if (!ev.dateKey) continue;
      if (!map.has(ev.dateKey)) map.set(ev.dateKey, []);
      map.get(ev.dateKey).push(ev);
    }
    return map;
  }, [filteredEvents]);

  // Grade mensal (42 células = 6 semanas)
  const calendarCells = useMemo(() => {
    const year = currentMonthDate.getFullYear();
    const month = currentMonthDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay(); // 0 = Domingo
    const gridStart = new Date(year, month, 1 - startOffset);

    const cells = [];
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = toDateKey(d);
      cells.push({
        dateObj: d,
        dateKey: key,
        dayNum: d.getDate(),
        inCurrentMonth: d.getMonth() === month,
        isToday: key === todayKey,
        events: eventsByDay.get(key) || []
      });
    }
    return cells;
  }, [currentMonthDate, todayKey, eventsByDay]);

  // Eventos exibidos no painel lateral (dia selecionado ou próximos 14 dias)
  const sidePanelEvents = useMemo(() => {
    if (selectedDayKey) {
      return eventsByDay.get(selectedDayKey) || [];
    }
    return filteredEvents.filter((e) => e.daysLeft >= -7 && e.daysLeft <= 14).slice(0, 18);
  }, [selectedDayKey, eventsByDay, filteredEvents]);

  // Grupos cronológicos para modo Linha do Tempo
  const timelineGroups = useMemo(() => {
    const map = new Map();
    for (const ev of filteredEvents) {
      if (!map.has(ev.dateKey)) map.set(ev.dateKey, []);
      map.get(ev.dateKey).push(ev);
    }
    return Array.from(map.entries()).map(([dateKey, items]) => ({
      dateKey,
      labelBr: formatDateKeyBr(dateKey),
      daysLeft: items[0]?.daysLeft ?? 0,
      items
    }));
  }, [filteredEvents]);

  const goPrevMonth = () => {
    setCurrentMonthDate((prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1));
  };

  const goNextMonth = () => {
    setCurrentMonthDate((prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1));
  };

  const goToday = () => {
    const d = new Date();
    setCurrentMonthDate(new Date(d.getFullYear(), d.getMonth(), 1));
    setSelectedDayKey(toDateKey(d));
  };

  const handleOpenEvent = (ev) => {
    if (ev.opportunityId) {
      setSelectedDetailId(ev.opportunityId);
    } else if (ev.vaultDocId && vaultEnabled) {
      window.dispatchEvent(new CustomEvent('vellia-navigate-tab', { detail: { tab: 'cofre' } }));
    }
  };

  const getPillClass = (ev) => {
    if (ev.kind === 'VAULT') return ev.isOverdue ? 'cal-pill-danger' : 'cal-pill-warning';
    if (ev.kind === 'INTERNAL') return 'cal-pill-internal';
    if (ev.kind === 'GO') return 'cal-pill-go';
    if (ev.isUrgent) return 'cal-pill-danger';
    return 'cal-pill-edital';
  };

  const formatCountdown = (daysLeft) => {
    if (daysLeft < 0) return `Há ${Math.abs(daysLeft)}d`;
    if (daysLeft === 0) return 'Hoje';
    if (daysLeft === 1) return 'Amanhã';
    return `Em ${daysLeft}d`;
  };

  return (
    <div className="v-page cal-page">
      {/* Cabeçalho */}
      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Agenda de Pregões & Prazos</h1>
          <p className="v-page-subtitle">
            {vaultEnabled
              ? 'Visão unificada dos encerramentos de licitações abertas, prazos internos da equipe e vencimentos de certidões do Cofre.'
              : 'Visão unificada dos encerramentos de licitações abertas e prazos internos da equipe.'}
          </p>
        </div>

        <div className="v-actions">
          <div className="v-segmented">
            <button
              type="button"
              className={`v-segmented-btn ${viewMode === 'month' ? 'active' : ''}`}
              onClick={() => setViewMode('month')}
            >
              <span className="cal-btn-inline">
                <LayoutGrid size={13} />
                <span>Calendário</span>
              </span>
            </button>
            <button
              type="button"
              className={`v-segmented-btn ${viewMode === 'timeline' ? 'active' : ''}`}
              onClick={() => setViewMode('timeline')}
            >
              <span className="cal-btn-inline">
                <List size={13} />
                <span>Linha do Tempo</span>
              </span>
            </button>
          </div>

          <button
            type="button"
            className="v-btn v-btn-primary v-btn-sm"
            onClick={() => exportEventsToIcs(filteredEvents)}
            disabled={filteredEvents.length === 0}
            title="Exportar prazos para Google Calendar, Outlook ou Apple Calendar (.ics)"
          >
            <Download size={14} strokeWidth={1.9} />
            <span>Exportar Agenda (.ics)</span>
          </button>
        </div>
      </div>

      {/* KPIs clicáveis */}
      <div className="v-kpi-grid">
        <button
          type="button"
          className={`v-kpi-card clickable cal-kpi-btn ${typeFilter === 'ALL' ? 'active' : ''}`}
          onClick={() => setTypeFilter('ALL')}
        >
          <span className="v-kpi-label">
            <Clock size={13} strokeWidth={1.9} />
            <span>Próximos 7 Dias</span>
          </span>
          <span
            className="v-kpi-value"
            style={kpis.next7 > 0 ? { color: 'var(--status-danger)' } : undefined}
          >
            {kpis.next7}
          </span>
          <span className="v-kpi-sub">
            {vaultEnabled ? 'Prazos e certidões na semana' : 'Editais e prazos internos na semana'}
          </span>
        </button>

        <button
          type="button"
          className={`v-kpi-card clickable cal-kpi-btn ${typeFilter === 'GO' ? 'active' : ''}`}
          onClick={() => setTypeFilter(typeFilter === 'GO' ? 'ALL' : 'GO')}
        >
          <span className="v-kpi-label">
            <CheckCircle2 size={13} strokeWidth={1.9} color="var(--status-success)" />
            <span>Para Concorrer (GO)</span>
          </span>
          <span className="v-kpi-value" style={{ color: 'var(--status-success)' }}>
            {kpis.goTotal}
          </span>
          <span className="v-kpi-sub">Pregões selecionados pela equipe</span>
        </button>

        <button
          type="button"
          className={`v-kpi-card clickable cal-kpi-btn ${typeFilter === 'INTERNAL' ? 'active' : ''}`}
          onClick={() => setTypeFilter(typeFilter === 'INTERNAL' ? 'ALL' : 'INTERNAL')}
        >
          <span className="v-kpi-label">
            <Flag size={13} strokeWidth={1.9} color="var(--brand-accent)" />
            <span>Prazos Internos</span>
          </span>
          <span className="v-kpi-value">{kpis.internalTotal}</span>
          <span className="v-kpi-sub">Metas de habilitação/proposta</span>
        </button>

        {vaultEnabled && (
          <button
            type="button"
            className={`v-kpi-card clickable cal-kpi-btn ${typeFilter === 'VAULT' ? 'active' : ''}`}
            onClick={() => setTypeFilter(typeFilter === 'VAULT' ? 'ALL' : 'VAULT')}
          >
            <span className="v-kpi-label">
              <FolderLock size={13} strokeWidth={1.9} color="var(--status-warning)" />
              <span>Certidões ≤ 30d</span>
            </span>
            <span
              className="v-kpi-value"
              style={kpis.vaultExpiring > 0 ? { color: 'var(--status-warning)' } : undefined}
            >
              {kpis.vaultExpiring}
            </span>
            <span className="v-kpi-sub">Renovações e vencidas no Cofre</span>
          </button>
        )}
      </div>

      {/* Barra de Filtros & Navegação de Mês */}
      <div className="v-toolbar cal-toolbar">
        <div className="v-segmented" role="tablist" aria-label="Filtrar eventos da agenda">
          <button
            type="button"
            className={`v-segmented-btn ${typeFilter === 'ALL' ? 'active' : ''}`}
            onClick={() => setTypeFilter('ALL')}
          >
            Todos ({allEvents.length})
          </button>
          <button
            type="button"
            className={`v-segmented-btn ${typeFilter === 'EDITAIS' ? 'active' : ''}`}
            onClick={() => setTypeFilter('EDITAIS')}
          >
            Editais
          </button>
          <button
            type="button"
            className={`v-segmented-btn ${typeFilter === 'GO' ? 'active' : ''}`}
            onClick={() => setTypeFilter('GO')}
          >
            Para Concorrer
          </button>
          <button
            type="button"
            className={`v-segmented-btn ${typeFilter === 'INTERNAL' ? 'active' : ''}`}
            onClick={() => setTypeFilter('INTERNAL')}
          >
            Prazos Internos
          </button>
          {vaultEnabled && (
            <button
              type="button"
              className={`v-segmented-btn ${typeFilter === 'VAULT' ? 'active' : ''}`}
              onClick={() => setTypeFilter('VAULT')}
            >
              Certidões
            </button>
          )}
        </div>

        <div className="cal-toolbar-right">
          <select
            className="v-select v-select-inline"
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            aria-label="Filtrar agenda por estado"
          >
            <option value="ALL">Todos os estados (UF)</option>
            <optgroup label="Regiões">
              {BRAZIL_REGIONS.map((reg) => (
                <option key={reg.id} value={reg.id}>
                  {reg.label} ({calendarStateCounts.byRegion[reg.key] || 0})
                </option>
              ))}
            </optgroup>
            {calendarStatesWithItems.length > 0 && (
              <optgroup label="Estados com prazos">
                {calendarStatesWithItems.map((st) => (
                  <option key={st.uf} value={st.uf}>
                    {st.uf} — {st.name} ({calendarStateCounts.byUf[st.uf]})
                  </option>
                ))}
              </optgroup>
            )}
          </select>

          {!lockedScope && onSelectCompanyScope && (
            <select
              className="v-select v-select-inline"
              value={effectiveScope}
              onChange={(e) => onSelectCompanyScope(e.target.value)}
              aria-label="Filtrar agenda por empresa"
            >
              <option value="ALL">Todas as empresas</option>
              <option value="veeluen-solutions">Veeluen Solutions</option>
              <option value="excelencia-ambiental">Excelência Ambiental</option>
            </select>
          )}

          {viewMode === 'month' && (
            <div className="cal-month-nav">
              <button
                type="button"
                className="v-btn v-btn-secondary v-btn-icon"
                onClick={goPrevMonth}
                aria-label="Mês anterior"
              >
                <ChevronLeft size={15} />
              </button>
              <span className="cal-month-label">
                {MONTHS_PT[currentMonthDate.getMonth()]} {currentMonthDate.getFullYear()}
              </span>
              <button
                type="button"
                className="v-btn v-btn-secondary v-btn-icon"
                onClick={goNextMonth}
                aria-label="Próximo mês"
              >
                <ChevronRight size={15} />
              </button>
              <button type="button" className="v-btn v-btn-secondary v-btn-sm" onClick={goToday}>
                Hoje
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Legenda discreta */}
      <div className="cal-legend-row">
        <span className="cal-legend-item">
          <span className="cal-legend-dot dot-go" /> Para Concorrer (GO)
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-dot dot-edital" /> Encerramento de Edital
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-dot dot-internal" /> Prazo Interno
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-dot dot-warning" /> Vencimento de Certidão
        </span>
        <span className="cal-legend-item">
          <span className="cal-legend-dot dot-danger" /> Crítico / Vencido
        </span>
      </div>

      {/* MODO 1: GRADE MENSAL + PAINEL LATERAL DO DIA */}
      {viewMode === 'month' ? (
        <div className="cal-layout-split">
          <div className="v-panel cal-grid-panel">
            <div className="cal-weekdays-row">
              {WEEKDAYS_PT.map((wd) => (
                <div key={wd} className="cal-weekday-cell">
                  {wd}
                </div>
              ))}
            </div>

            <div className="cal-days-grid">
              {calendarCells.map((cell) => {
                const isSelected = selectedDayKey === cell.dateKey;
                return (
                  <div
                    key={cell.dateKey}
                    role="button"
                    tabIndex={0}
                    className={`cal-day-cell ${cell.inCurrentMonth ? '' : 'is-outside'} ${
                      cell.isToday ? 'is-today' : ''
                    } ${isSelected ? 'is-selected' : ''}`}
                    onClick={() =>
                      setSelectedDayKey(isSelected ? null : cell.dateKey)
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedDayKey(isSelected ? null : cell.dateKey);
                      }
                    }}
                  >
                    <div className="cal-day-head">
                      <span className="cal-day-num tabular">{cell.dayNum}</span>
                      {cell.events.length > 0 && (
                        <span className="cal-day-count tabular">{cell.events.length}</span>
                      )}
                    </div>

                    <div className="cal-day-pills">
                      {cell.events.slice(0, 3).map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          className={`cal-event-pill ${getPillClass(ev)}`}
                          title={`${ev.title} (${ev.badgeText})`}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenEvent(ev);
                          }}
                        >
                          {ev.shortLabel}
                        </button>
                      ))}
                      {cell.events.length > 3 && (
                        <span className="cal-more-chip">+{cell.events.length - 3} mais</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Painel lateral de detalhes do dia ou próximos 14 dias */}
          <aside className="v-panel cal-side-panel">
            <div className="cal-side-header">
              <div>
                <h3>
                  {selectedDayKey
                    ? `Eventos de ${formatDateKeyBr(selectedDayKey)}`
                    : 'Próximos 14 Dias'}
                </h3>
                <p>
                  {sidePanelEvents.length} compromisso(s) real(is) encontrado(s)
                </p>
              </div>
              {selectedDayKey && (
                <button
                  type="button"
                  className="v-btn v-btn-ghost v-btn-icon"
                  onClick={() => setSelectedDayKey(null)}
                  title="Voltar para próximos 14 dias"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div className="cal-side-list">
              {sidePanelEvents.length === 0 ? (
                <div className="v-empty" style={{ padding: '32px 14px' }}>
                  <CalendarDays size={24} strokeWidth={1.5} />
                  <span style={{ fontSize: '0.82rem' }}>
                    {selectedDayKey
                      ? 'Nenhum encerramento ou vencimento nesta data.'
                      : 'Nenhum prazo nos próximos 14 dias para este filtro.'}
                  </span>
                </div>
              ) : (
                sidePanelEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    className={`cal-side-card ${getPillClass(ev)}`}
                    onClick={() => handleOpenEvent(ev)}
                  >
                    <div className="cal-side-card-top">
                      <span className="cal-side-badge">{ev.badgeText}</span>
                      <span className="tabular cal-side-date">
                        {formatDateKeyBr(ev.dateKey)} • {formatCountdown(ev.daysLeft)}
                      </span>
                    </div>
                    <strong className="cal-side-title">{ev.title}</strong>
                    {ev.subtitle && <p className="cal-side-sub">{ev.subtitle}</p>}
                    <div className="cal-side-meta">
                      <span className={`v-tag ${ev.isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'}`}>
                        <Building2 size={10} />
                        <span>{ev.companyShort}</span>
                      </span>
                      <span className="cal-side-portal">{ev.portal}</span>
                      {ev.value && <span className="tabular cal-side-val">{ev.value}</span>}
                    </div>
                  </button>
                ))
              )}
            </div>
          </aside>
        </div>
      ) : (
        /* MODO 2: LINHA DO TEMPO CRONOLÓGICA */
        <div className="cal-timeline-wrap">
          {timelineGroups.length === 0 ? (
            <div className="v-panel v-empty">
              <CalendarDays size={28} strokeWidth={1.5} />
              <strong>Nenhum prazo encontrado para o filtro selecionado.</strong>
            </div>
          ) : (
            timelineGroups.map((group) => (
              <div key={group.dateKey} className="v-panel cal-tl-group">
                <div className="cal-tl-group-head">
                  <div className="cal-tl-date-box">
                    <CalendarDays size={15} strokeWidth={1.9} />
                    <strong className="tabular">{group.labelBr}</strong>
                    <span
                      className={`v-tag ${
                        group.daysLeft < 0 || group.daysLeft <= 3
                          ? 'v-tag-danger'
                          : group.daysLeft <= 7
                            ? 'v-tag-warning'
                            : 'v-tag-info'
                      }`}
                    >
                      {formatCountdown(group.daysLeft)}
                    </span>
                  </div>
                  <span className="cal-tl-count">{group.items.length} evento(s)</span>
                </div>

                <div className="cal-tl-items">
                  {group.items.map((ev) => (
                    <div
                      key={ev.id}
                      className="cal-tl-row clickable"
                      onClick={() => handleOpenEvent(ev)}
                    >
                      <div className={`cal-tl-indicator ${getPillClass(ev)}`} />
                      <div className="cal-tl-content">
                        <div className="cal-tl-title-row">
                          <span className="cal-side-badge">{ev.badgeText}</span>
                          <span
                            className={`v-tag ${
                              ev.isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'
                            }`}
                          >
                            {ev.companyShort}
                          </span>
                          <span className="v-tag">{ev.portal}</span>
                          {ev.isUrgent && !ev.isOverdue && (
                            <span className="v-tag v-tag-danger">
                              <AlertTriangle size={11} /> Urgente
                            </span>
                          )}
                        </div>
                        <strong className="cal-tl-title">{ev.title}</strong>
                        {ev.subtitle && <p className="cal-tl-sub">{ev.subtitle}</p>}
                      </div>
                      <div className="cal-tl-right">
                        {ev.value && <span className="tabular cal-tl-val">{ev.value}</span>}
                        <span className="v-btn v-btn-secondary v-btn-sm">
                          {ev.opportunityId ? <FileText size={13} /> : <FolderLock size={13} />}
                          <span>{ev.opportunityId ? 'Abrir Edital' : 'Abrir Cofre'}</span>
                          <ExternalLink size={11} />
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Modal oficial de detalhes do edital ao clicar em qualquer evento de licitação */}
      <OpportunityDetailModal
        opportunityId={selectedDetailId}
        isOpen={Boolean(selectedDetailId)}
        onClose={() => setSelectedDetailId(null)}
        onUpdated={reloadData}
        permissions={permissions}
      />
    </div>
  );
}
