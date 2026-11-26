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
  Printer
} from 'lucide-react';
import { ExpiredOpportunitiesService } from '../services/expiredOpportunitiesService';
import { matchesCompanyScope } from '../services/authAccessService';
import { ExportReportService } from '../services/exportReportService';
import { EventBus } from '../services/eventBus';
import OpportunityDetailModal from './OpportunityDetailModal';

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

      return true;
    });
  }, [scopedExpired, selectedCompanyFilter, selectedPortalFilter, searchQuery]);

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
                filterSummary: `${filteredList.length} editais encerrados para benchmark`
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
        <div className="v-kpi-card">
          <span className="v-kpi-label">Editais encerrados</span>
          <span className="v-kpi-value">{scopedExpired.length}</span>
          <span className="v-kpi-sub">Catalogados para referência</span>
        </div>

        {(!lockedScope || lockedScope === 'veeluen-solutions') && (
          <div className="v-kpi-card">
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-veeluen)' }} />
              Veeluen Solutions
            </span>
            <span className="v-kpi-value">{veeluenCount}</span>
            <span className="v-kpi-sub">Efluentes, ETE/ETA, NR-13</span>
          </div>
        )}

        {(!lockedScope || lockedScope === 'excelencia-ambiental') && (
          <div className="v-kpi-card">
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-excelencia)' }} />
              Excelência Ambiental
            </span>
            <span className="v-kpi-value">{excelenciaCount}</span>
            <span className="v-kpi-sub">Monitoramento, emissões, ar</span>
          </div>
        )}
      </div>

      <div className="v-toolbar">
        {!lockedScope && (
          <div className="v-segmented">
            {[
              { id: 'ALL', label: 'Todas' },
              { id: 'veeluen-solutions', label: 'Veeluen' },
              { id: 'excelencia-ambiental', label: 'Excelência' }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                className={`v-segmented-btn ${selectedCompanyFilter === tab.id ? 'active' : ''}`}
                onClick={() => {
                  setSelectedCompanyFilter(tab.id);
                  if (onSelectCompanyScope) onSelectCompanyScope(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}

        <select
          className="v-select v-select-inline"
          value={selectedPortalFilter}
          onChange={e => setSelectedPortalFilter(e.target.value)}
        >
          <option value="ALL">Todos os portais</option>
          <option value="SANEAMENTO">Companhias de Saneamento</option>
          <option value="PREFEITURA">Prefeituras / SAAE</option>
          <option value="COMPRASGOV">Compras.gov.br</option>
          <option value="PETRONECT">Petronect</option>
          <option value="PNCP">PNCP</option>
        </select>

        <div className="v-search-field">
          <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
          <input
            type="text"
            placeholder="Buscar por número, órgão, objeto ou cidade..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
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
                <th>Encerramento & Valor</th>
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
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <span className="mono" style={{ fontWeight: 700, fontSize: '0.8rem' }}>
                            #{opp.number}
                          </span>
                          <span className="v-tag" style={{ width: 'fit-content' }}>
                            {opp.portal || 'PNCP'}
                          </span>
                        </div>
                      </td>

                      <td style={{ minWidth: '185px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{ fontWeight: 600, fontSize: '0.8125rem' }}>{opp.client}</span>
                          <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            {opp.location || `${opp.city} - ${opp.state}`}
                          </span>
                        </div>
                      </td>

                      <td style={{ maxWidth: '380px' }}>
                        <p
                          style={{
                            fontSize: '0.8rem',
                            color: 'var(--text-secondary)',
                            lineHeight: 1.42,
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden'
                          }}
                          title={opp.object}
                        >
                          {opp.object || opp.description}
                        </p>
                      </td>

                      <td>
                        <span className={`v-tag ${isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'}`}>
                          <span
                            className="v-dot"
                            style={{ background: isExcel ? 'var(--company-excelencia)' : 'var(--company-veeluen)' }}
                          />
                          {opp.recommendedCompany || 'Veeluen Solutions'}
                        </span>
                      </td>

                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                          <span className="tabular" style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--status-warning)', display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                            <Clock size={12} strokeWidth={1.75} />
                            {opp.endDate} {opp.daysAgo ? `(há ${opp.daysAgo}d)` : ''}
                          </span>
                          <span className="tabular" style={{ fontSize: '0.74rem', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                            {opp.estimatedValue || 'Ver no edital'}
                          </span>
                        </div>
                      </td>

                      <td style={{ textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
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
                            Ver ficha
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
