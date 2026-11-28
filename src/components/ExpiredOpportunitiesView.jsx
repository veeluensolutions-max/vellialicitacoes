import React, { useState, useEffect, useMemo } from 'react';
import {
  Archive,
  Search,
  RefreshCw,
  ExternalLink,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  Printer,
  Calendar,
  RotateCcw
} from 'lucide-react';
import { ExpiredOpportunitiesService } from '../services/expiredOpportunitiesService';
import { OpportunityRepository } from '../services/opportunityRepository';
import { matchesCompanyScope } from '../services/authAccessService';
import { ExportReportService } from '../services/exportReportService';
import { EventBus } from '../services/eventBus';
import {
  BRAZIL_STATES,
  BRAZIL_REGIONS,
  matchesStateFilter,
  buildStateCounts,
  getStateFilterLabel
} from '../utils/brazilStates';
import OpportunityDetailModal from './OpportunityDetailModal';
import './OpportunitiesView.css';

export default function ExpiredOpportunitiesView({
  selectedCompanyScope = 'ALL',
  onSelectCompanyScope,
  permissions = null
}) {
  const [expiredList, setExpiredList] = useState(() => ExpiredOpportunitiesService.listAll());
  const lockedScope = permissions?.lockedCompanyScope || null;
  const canSync = permissions ? permissions.canSyncPortals !== false : true;
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState(lockedScope || selectedCompanyScope || 'ALL');
  const [selectedPortalFilter, setSelectedPortalFilter] = useState('ALL');
  const [selectedStateFilter, setSelectedStateFilter] = useState('ALL');
  const [dateField, setDateField] = useState('endDate');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [selectedOpp, setSelectedOpp] = useState(null);

  const reloadData = () => {
    setExpiredList(ExpiredOpportunitiesService.listAll());
  };

  useEffect(() => {
    const unsub = EventBus.subscribe('vellia-expired-updated', reloadData);
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    const eff = lockedScope || selectedCompanyScope;
    if (eff) {
      setSelectedCompanyFilter(eff);
    }
  }, [selectedCompanyScope, lockedScope]);

  const handleSyncExpired = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setStatusMessage({ type: 'info', text: 'Consultando histórico de editais encerrados na API oficial do PNCP...' });

    try {
      const res = await ExpiredOpportunitiesService.sweepExpiredRealTime({ maxPerQuery: 8 });
      reloadData();
      setStatusMessage({
        type: 'success',
        text: `Histórico atualizado: ${res.added} novos editais encerrados catalogados (${res.total} no total).`
      });
      setTimeout(() => setStatusMessage(null), 4500);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: `Aviso ao consultar licitações encerradas: ${err.message}`
      });
      setTimeout(() => setStatusMessage(null), 4500);
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    if (expiredList.length === 0 && !isSyncing) {
      handleSyncExpired();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const scopedExpired = useMemo(() => {
    return lockedScope
      ? expiredList.filter((item) => matchesCompanyScope(item, lockedScope))
      : expiredList;
  }, [expiredList, lockedScope]);

  const filteredList = useMemo(() => {
    const fromTs = dateFrom ? OpportunityRepository.parseDateToTimestamp(dateFrom) : null;
    const toTs = dateTo ? OpportunityRepository.parseDateToTimestamp(dateTo) : null;

    return scopedExpired.filter(item => {
      if (selectedCompanyFilter === 'veeluen-solutions') {
        const isVeeluen = (item.recommendedCompany || '').toUpperCase().includes('VEELUEN') ||
                          item.companyScope === 'veeluen-solutions';
        if (!isVeeluen) return false;
      } else if (selectedCompanyFilter === 'excelencia-ambiental') {
        const isExcelencia = (item.recommendedCompany || '').toUpperCase().includes('EXCELÊNCIA') ||
                             (item.recommendedCompany || '').toUpperCase().includes('EXCELENCIA') ||
                             item.companyScope === 'excelencia-ambiental';
        if (!isExcelencia) return false;
      }

      if (selectedStateFilter !== 'ALL' && !matchesStateFilter(item, selectedStateFilter)) {
        return false;
      }

      if (selectedPortalFilter !== 'ALL') {
        const portalUpper = (item.portal || '').toUpperCase();
        if (selectedPortalFilter === 'PNCP' && !portalUpper.includes('PNCP')) return false;
        if (selectedPortalFilter === 'PETRONECT' && !portalUpper.includes('PETRONECT')) return false;
        if (selectedPortalFilter === 'COMPRASGOV' && !portalUpper.includes('COMPRAS.GOV')) return false;
        if (selectedPortalFilter === 'PREFEITURA' && !portalUpper.includes('PREFEITURA') && !item.isMunicipal) return false;
        if (selectedPortalFilter === 'SANEAMENTO' && !portalUpper.includes('SANEAMENTO')) return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const text = `${item.title || ''} ${item.number || ''} ${item.client || ''} ${item.object || ''} ${item.city || ''} ${item.state || ''} ${item.portal || ''}`.toLowerCase();
        if (!text.includes(q)) return false;
      }

      if (fromTs !== null || toTs !== null) {
        const rawDate = dateField === 'publishDate' ? item.publishDate : item.endDate;
        const itemTs = OpportunityRepository.parseDateToTimestamp(rawDate);
        if (itemTs === null) return false;
        if (fromTs !== null && itemTs < fromTs) return false;
        if (toTs !== null && itemTs > toTs) return false;
      }

      return true;
    });
  }, [scopedExpired, selectedCompanyFilter, selectedPortalFilter, selectedStateFilter, searchQuery, dateField, dateFrom, dateTo]);

  const stateCounts = useMemo(() => buildStateCounts(scopedExpired), [scopedExpired]);
  const statesWithItems = useMemo(
    () => BRAZIL_STATES.filter((s) => (stateCounts.byUf[s.uf] || 0) > 0),
    [stateCounts]
  );
  const statesWithoutItems = useMemo(
    () => BRAZIL_STATES.filter((s) => !(stateCounts.byUf[s.uf] || 0)),
    [stateCounts]
  );

  const veeluenCount = scopedExpired.filter(i =>
    (i.recommendedCompany || '').toUpperCase().includes('VEELUEN') || i.companyScope === 'veeluen-solutions'
  ).length;

  const excelenciaCount = scopedExpired.filter(i =>
    (i.recommendedCompany || '').toUpperCase().includes('EXCELÊNCIA') ||
    (i.recommendedCompany || '').toUpperCase().includes('EXCELENCIA') ||
    i.companyScope === 'excelencia-ambiental'
  ).length;

  return (
    <div className="v-page">
      {statusMessage && (
        <div className={`v-banner v-banner-${statusMessage.type}`}>
          {statusMessage.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{statusMessage.text}</span>
        </div>
      )}

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Licitações Vencidas & Histórico</h1>
          <p className="v-page-subtitle">
            Arquivo de editais cujo prazo de envio de propostas já encerrou. Útil para consulta de preços de referência e órgãos compradores.
          </p>
        </div>

        <div className="v-actions">
          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={() => ExportReportService.exportOpportunitiesToCsv(filteredList, { filenamePrefix: 'vellia-licitacoes-vencidas' })}
            disabled={filteredList.length === 0}
            title="Exportar histórico para Excel (CSV)"
          >
            <FileSpreadsheet size={14} strokeWidth={1.8} />
            <span>Excel</span>
          </button>

          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={() =>
              ExportReportService.exportOpportunitiesToPdf(filteredList, {
                title: 'Histórico de Licitações Encerradas',
                subtitle: lockedScope ? permissions?.allowedCompanyName : 'Veeluen Solutions & Excelência Ambiental',
                filterSummary: [
                  `${filteredList.length} editais encerrados para benchmark`,
                  selectedStateFilter !== 'ALL' ? `Estado: ${getStateFilterLabel(selectedStateFilter)}` : null
                ]
                  .filter(Boolean)
                  .join(' • ')
              })
            }
            disabled={filteredList.length === 0}
            title="Gerar PDF do histórico"
          >
            <Printer size={14} strokeWidth={1.8} />
            <span>PDF</span>
          </button>

          {canSync && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={handleSyncExpired}
              disabled={isSyncing}
            >
              <RefreshCw size={14} strokeWidth={1.8} className={isSyncing ? 'spinning' : ''} />
              <span>{isSyncing ? 'Consultando PNCP...' : 'Atualizar histórico'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="v-kpi-grid">
        <div
          className={`v-kpi-card clickable ${selectedCompanyFilter === 'ALL' ? 'active' : ''}`}
          onClick={() => {
            if (lockedScope) return;
            setSelectedCompanyFilter('ALL');
            if (onSelectCompanyScope) onSelectCompanyScope('ALL');
          }}
        >
          <span className="v-kpi-label">Editais encerrados</span>
          <span className="v-kpi-value">{scopedExpired.length}</span>
          <span className="v-kpi-sub">Catalogados para referência</span>
        </div>

        {(!lockedScope || lockedScope === 'veeluen-solutions') && (
          <div
            className={`v-kpi-card clickable ${selectedCompanyFilter === 'veeluen-solutions' ? 'active' : ''}`}
            onClick={() => {
              setSelectedCompanyFilter('veeluen-solutions');
              if (onSelectCompanyScope) onSelectCompanyScope('veeluen-solutions');
            }}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-veeluen)' }} />
              Veeluen Solutions
            </span>
            <span className="v-kpi-value">{veeluenCount}</span>
            <span className="v-kpi-sub">Efluentes, ETE/ETA, NR-13</span>
          </div>
        )}

        {(!lockedScope || lockedScope === 'excelencia-ambiental') && (
          <div
            className={`v-kpi-card clickable ${selectedCompanyFilter === 'excelencia-ambiental' ? 'active' : ''}`}
            onClick={() => {
              setSelectedCompanyFilter('excelencia-ambiental');
              if (onSelectCompanyScope) onSelectCompanyScope('excelencia-ambiental');
            }}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-excelencia)' }} />
              Excelência Ambiental
            </span>
            <span className="v-kpi-value">{excelenciaCount}</span>
            <span className="v-kpi-sub">Monitoramento, emissões, ar</span>
          </div>
        )}
      </div>

      <div className="v-toolbar v-toolbar-stacked">
        <div className="v-toolbar-row">
          <div className="v-search-field">
            <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
            <input
              type="text"
              placeholder="Buscar por número, órgão, objeto ou cidade..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="v-select v-select-inline"
            value={selectedStateFilter}
            onChange={(e) => setSelectedStateFilter(e.target.value)}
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
              <optgroup label="Estados com histórico">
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
            value={selectedPortalFilter}
            onChange={e => setSelectedPortalFilter(e.target.value)}
            aria-label="Filtrar por portal"
          >
            <option value="ALL">Todos os portais</option>
            <option value="SANEAMENTO">Companhias de Saneamento</option>
            <option value="PREFEITURA">Prefeituras / SAAE</option>
            <option value="COMPRASGOV">Compras.gov.br</option>
            <option value="PETRONECT">Petronect</option>
            <option value="PNCP">PNCP</option>
          </select>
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

            <div className="v-date-range-pair">
              <label className="v-date-input-wrap">
                <span className="v-date-input-prefix">De</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="Data inicial"
                />
              </label>

              <label className="v-date-input-wrap">
                <span className="v-date-input-prefix">Até</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Data final"
                />
              </label>
            </div>
          </div>

          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            {(searchQuery.trim() || selectedPortalFilter !== 'ALL' || selectedStateFilter !== 'ALL' || dateFrom || dateTo) && (
              <button
                type="button"
                className="v-btn v-btn-ghost v-btn-sm"
                onClick={() => {
                  setSearchQuery('');
                  setSelectedPortalFilter('ALL');
                  setSelectedStateFilter('ALL');
                  setDateFrom('');
                  setDateTo('');
                }}
              >
                <RotateCcw size={12} />
                <span>Limpar filtros</span>
              </button>
            )}

            <span className="v-toolbar-count tabular">
              {filteredList.length} de {scopedExpired.length}
            </span>
          </div>
        </div>
      </div>

      <div className="v-table-wrap">
        <div className="v-table-scroll">
          <table className="v-table">
            <thead>
              <tr>
                <th>Edital / Origem</th>
                <th>Órgão / Local</th>
                <th>Objeto</th>
                <th>Empresa</th>
                <th>Encerramento &amp; Valor</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {filteredList.length === 0 ? (
                <tr>
                  <td colSpan="6">
                    <div className="v-empty">
                      <Archive size={28} strokeWidth={1.5} color="var(--text-light)" />
                      <p style={{ fontSize: '0.86rem' }}>
                        Nenhum edital encerrado encontrado para os filtros atuais.
                      </p>
                      <button
                        type="button"
                        className="v-btn v-btn-secondary v-btn-sm"
                        onClick={handleSyncExpired}
                        disabled={isSyncing}
                      >
                        {isSyncing ? 'Consultando...' : 'Buscar editais encerrados no PNCP'}
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredList.map(opp => {
                  const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');

                  return (
                    <tr key={opp.id} className="clickable" onClick={() => setSelectedOpp(opp)}>
                      <td>
                        <div className="opp-cell-stack">
                          <span className="opp-number-text">#{opp.number}</span>
                          <span className="v-tag opp-portal-tag" title={opp.portal || 'PNCP'}>
                            {opp.portal || 'PNCP'}
                          </span>
                        </div>
                      </td>

                      <td>
                        <div className="opp-cell-stack">
                          <span className="opp-client-name" title={opp.client}>{opp.client}</span>
                          <span className="opp-client-loc" title={opp.location || `${opp.city} - ${opp.state}`}>
                            {opp.location || `${opp.city} - ${opp.state}`}
                          </span>
                        </div>
                      </td>

                      <td>
                        <p className="opp-object-text" title={opp.object || opp.description}>
                          {opp.object || opp.description}
                        </p>
                      </td>

                      <td>
                        <span
                          className={`v-tag ${isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'}`}
                          title={opp.recommendedCompany || 'Veeluen Solutions'}
                        >
                          <span
                            className="v-dot"
                            style={{ background: isExcel ? 'var(--company-excelencia)' : 'var(--company-veeluen)' }}
                          />
                          {isExcel ? 'Excelência' : 'Veeluen'}
                        </span>
                      </td>

                      <td>
                        <div className="opp-cell-stack">
                          <span className="opp-deadline-text expired tabular">
                            <Clock size={12} strokeWidth={1.75} />
                            {opp.endDate} {opp.daysAgo ? `(há ${opp.daysAgo}d)` : ''}
                          </span>
                          <span className="opp-value-text tabular">
                            {opp.estimatedValue || 'Ver no edital'}
                          </span>
                        </div>
                      </td>

                      <td style={{ textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                          {opp.url && (
                            <a
                              href={opp.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                              title="Abrir portal oficial"
                            >
                              <ExternalLink size={14} strokeWidth={1.75} />
                            </a>
                          )}
                          <button
                            type="button"
                            className="v-btn v-btn-secondary v-btn-sm"
                            onClick={() => setSelectedOpp(opp)}
                          >
                            Ficha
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

      <OpportunityDetailModal
        opportunity={selectedOpp}
        isOpen={Boolean(selectedOpp)}
        onClose={() => setSelectedOpp(null)}
        readOnly={true}
      />
    </div>
  );
}
