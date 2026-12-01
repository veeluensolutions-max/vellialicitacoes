import React, { useState, useEffect, useMemo } from 'react';
import {
  TrendingUp,
  RefreshCw,
  Plus,
  Bell,
  Link2,
  ExternalLink,
  Search,
  CheckCircle2,
  AlertCircle,
  X,
  FilePlus2,
  Info
} from 'lucide-react';
import {
  futureRadarService,
  V2_FUTURE_RADAR_UPDATED_EVENT,
  computeDaysUntilIsoDate,
  computeFutureRadarMetrics,
  suggestOpportunityLinks
} from '../services/v2/futureRadarService';
import { FUTURE_ENTITY_TYPE } from '../services/v2/adapters/futureRadarAdapters';
import { isSafeHttpUrl } from '../services/v2/securityGuardService';
import { OpportunityService } from '../services/opportunityService';
import { BRAZIL_STATES } from '../utils/brazilStates';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';

const ENTITY_META = {
  PCA: { label: 'PCA (Planejamento)', tagClass: 'v-tag-info' },
  CONTRATO: { label: 'Contrato Vigente', tagClass: 'v-tag-warning' },
  ATA: { label: 'Ata (ARP)', tagClass: 'v-tag-success' }
};

const LIFECYCLE_META = {
  previsto: { label: 'Previsto', tagClass: '' },
  publicado: { label: 'Publicado', tagClass: 'v-tag-info' },
  vinculado: { label: 'Vinculado a edital', tagClass: 'v-tag-success' },
  cancelado: { label: 'Cancelado', tagClass: 'v-tag-danger' },
  encerrado: { label: 'Encerrado', tagClass: '' }
};

function formatCurrency(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 'Não informado';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

function formatIsoToBr(iso) {
  if (!iso) return 'Sem previsão';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

export default function FutureRadarView({
  selectedCompanyScope = 'ALL',
  permissions = null,
  currentUser = null
}) {
  const lockedScope = permissions?.lockedCompanyScope || null;
  const canManage = permissions ? permissions.canDecideOpportunities !== false : true;

  const [items, setItems] = useState(() => futureRadarService.listItems());
  const [alertWindows, setAlertWindows] = useState(() => futureRadarService.getAlertWindows());
  const [openOpps, setOpenOpps] = useState(() => OpportunityService.listAll());

  const [filterType, setFilterType] = useState('ALL');
  const [filterUf, setFilterUf] = useState('ALL');
  const [filterConfidence, setFilterConfidence] = useState('ALL');
  const [filterWindow, setFilterWindow] = useState('ALL');
  const [searchText, setSearchText] = useState('');

  const [isSyncing, setIsSyncing] = useState(false);
  const [banner, setBanner] = useState(null);

  // Modais
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAlertsModalOpen, setIsAlertsModalOpen] = useState(false);
  const [windowsInput, setWindowsInput] = useState(() => futureRadarService.getAlertWindows().join(', '));
  const [linkingItem, setLinkingItem] = useState(null);
  const [amendmentItem, setAmendmentItem] = useState(null);

  const [manualForm, setManualForm] = useState({
    entityType: FUTURE_ENTITY_TYPE.PCA,
    buyerName: '',
    buyerCnpj: '',
    uf: 'PE',
    city: '',
    object: '',
    winnerSupplierName: '',
    targetDate: '',
    value: '',
    officialUrl: '',
    notes: ''
  });

  const [amendmentForm, setAmendmentForm] = useState({
    number: '',
    newEndDate: '',
    newValue: '',
    notes: ''
  });

  useEffect(() => {
    const unsubFuture = EventBus.subscribe(V2_FUTURE_RADAR_UPDATED_EVENT, () => {
      setItems(futureRadarService.listItems());
      setAlertWindows(futureRadarService.getAlertWindows());
    });
    const unsubOpps = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, () => {
      setOpenOpps(OpportunityService.listAll());
    });
    return () => {
      if (typeof unsubFuture === 'function') unsubFuture();
      if (typeof unsubOpps === 'function') unsubOpps();
    };
  }, []);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 5000);
  };

  const effectiveCompany = lockedScope || selectedCompanyScope;

  const scopedItems = useMemo(() => {
    return items.filter((item) => {
      if (!item) return false;
      if (effectiveCompany && effectiveCompany !== 'ALL') {
        if (Array.isArray(item.companyIds) && item.companyIds.length > 0 && !item.companyIds.includes(effectiveCompany)) {
          return false;
        }
      }
      return true;
    });
  }, [items, effectiveCompany]);

  const metrics = useMemo(
    () => computeFutureRadarMetrics(scopedItems, { alertWindowsDays: alertWindows }),
    [scopedItems, alertWindows]
  );

  const filteredItems = useMemo(() => {
    return scopedItems.filter((item) => {
      if (filterType !== 'ALL' && item.entityType !== filterType) return false;
      if (filterUf !== 'ALL' && String(item.uf || '').toUpperCase() !== filterUf) return false;
      if (filterConfidence !== 'ALL' && (item.confidence || 'media') !== filterConfidence) return false;

      const refDate = item.entityType === FUTURE_ENTITY_TYPE.PCA ? item.plannedDate || item.endDate : item.endDate;
      const days = computeDaysUntilIsoDate(refDate);

      if (filterWindow === 'NO_DATE' && days !== null) return false;
      if (filterWindow !== 'ALL' && filterWindow !== 'NO_DATE') {
        const maxD = Number(filterWindow);
        if (days === null || days < 0 || days > maxD) return false;
      }

      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          (item.buyerName || '').toLowerCase().includes(q) ||
          (item.object || '').toLowerCase().includes(q) ||
          (item.winnerSupplierName || '').toLowerCase().includes(q) ||
          (item.uf || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedItems, filterType, filterUf, filterConfidence, filterWindow, searchText]);

  const handleSyncPncp = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    notify('info', 'Consultando Contratos e Atas reais publicados no PNCP oficial...');
    try {
      const res = await futureRadarService.syncRealPncpContractsAndAtas({ lookbackDays: 5, maxPages: 1 });
      notify(
        'success',
        `Consulta PNCP concluída: ${res.scannedContracts} contratos e ${res.scannedAtas} atas lidos (${res.relevantMatched} aderentes às 2 empresas).`
      );
    } catch (err) {
      notify('error', `Falha ao consultar PNCP: ${err.message}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSaveManual = (e) => {
    e.preventDefault();
    try {
      const created = futureRadarService.createManualRecord(manualForm, currentUser?.name || 'Operador');
      setIsAddModalOpen(false);
      setManualForm({
        entityType: FUTURE_ENTITY_TYPE.PCA,
        buyerName: '',
        buyerCnpj: '',
        uf: 'PE',
        city: '',
        object: '',
        winnerSupplierName: '',
        targetDate: '',
        value: '',
        officialUrl: '',
        notes: ''
      });
      notify('success', `${ENTITY_META[created.entityType]?.label || created.entityType} registrado com sucesso.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleSaveAlertWindows = (e) => {
    e.preventDefault();
    try {
      const parsed = windowsInput.split(/[,\s;/]+/).filter(Boolean).map(Number);
      const saved = futureRadarService.setAlertWindows(parsed, currentUser?.name || 'Operador');
      setAlertWindows(saved);
      setWindowsInput(saved.join(', '));
      setIsAlertsModalOpen(false);
      notify('success', `Janelas de alerta atualizadas: ${saved.join(' / ')} dias.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleConfirmLink = (oppId) => {
    if (!linkingItem) return;
    futureRadarService.confirmOpportunityLink(linkingItem.id, oppId, currentUser?.name || 'Operador');
    setLinkingItem(null);
    notify('success', 'Vínculo entre registro futuro e edital aberto confirmado.');
  };

  const handleSubmitAmendment = (e) => {
    e.preventDefault();
    if (!amendmentItem) return;
    try {
      futureRadarService.registerContractAmendment(
        amendmentItem.id,
        {
          number: amendmentForm.number,
          newEndDate: amendmentForm.newEndDate || null,
          newValue: amendmentForm.newValue || null,
          notes: amendmentForm.notes
        },
        currentUser?.name || 'Operador'
      );
      setAmendmentItem(null);
      setAmendmentForm({ number: '', newEndDate: '', newValue: '', notes: '' });
      notify('success', 'Aditivo contratual registrado e vigência recalculada.');
    } catch (err) {
      notify('error', err.message);
    }
  };

  const linkSuggestions = useMemo(
    () => (linkingItem ? suggestOpportunityLinks(linkingItem, openOpps) : []),
    [linkingItem, openOpps]
  );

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
          <strong>Radar de Antecipação (separado de Editais Abertos):</strong> PCA, contratos vigentes e atas (ARP) são sinais de planejamento/renovação — não representam edital publicado nem certeza de nova licitação.
        </span>
      </div>

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Radar de Contratações Futuras</h1>
          <p className="v-page-subtitle">
            Antecipação comercial por PCA, contratos vigentes com aditivos e atas de registro de preços para Excelência Ambiental e Veeluen Solutions.
          </p>
        </div>

        <div className="v-actions">
          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={() => setIsAlertsModalOpen(true)}
            title="Configurar janelas de alerta de vencimento"
          >
            <Bell size={14} strokeWidth={1.8} />
            <span>Alertas ({alertWindows.join('/')}d)</span>
          </button>

          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={handleSyncPncp}
            disabled={isSyncing}
          >
            <RefreshCw size={14} strokeWidth={1.8} className={isSyncing ? 'spinning' : ''} />
            <span>{isSyncing ? 'Consultando PNCP...' : 'Buscar Contratos & Atas (PNCP)'}</span>
          </button>

          {canManage && (
            <button
              type="button"
              className="v-btn v-btn-primary"
              onClick={() => setIsAddModalOpen(true)}
            >
              <Plus size={15} strokeWidth={1.9} />
              <span>Registrar PCA / Contrato / Ata</span>
            </button>
          )}
        </div>
      </div>

      {/* 4 KPIs Honesto-by-Design (V2 Seção 10) */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Itens previstos (PCA)</span>
          <span className="v-kpi-value">{metrics.plannedPcaCount}</span>
          <span className="v-kpi-sub">Separados de editais abertos</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Contratos a vencer</span>
          <span className="v-kpi-value">{metrics.expiringContractsCount}</span>
          <span className="v-kpi-sub">
            Atas vigentes separadas: {metrics.activeAtasCount}
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Valor conhecido</span>
          <span className="v-kpi-value" style={{ fontSize: '1.15rem' }}>
            {metrics.knownValueItemsCount > 0 ? formatCurrency(metrics.knownValueTotal) : 'R$ 0,00'}
          </span>
          <span className="v-kpi-sub">
            {metrics.knownValueItemsCount} com valor • {metrics.unknownValueItemsCount} sem valor (excluídos)
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Sinais priorizados</span>
          <span className="v-kpi-value">{metrics.prioritizedSignalsCount}</span>
          <span className="v-kpi-sub">
            Sem data prevista: {metrics.withoutForecastDateCount}
          </span>
        </div>
      </div>

      {/* Filtros */}
      <div className="v-toolbar">
        <div className="v-search-field" style={{ maxWidth: '300px' }}>
          <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
          <input
            type="text"
            placeholder="Filtrar órgão, objeto ou fornecedor..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <select className="v-select v-select-inline" value={filterType} onChange={(e) => setFilterType(e.target.value)}>
            <option value="ALL">Todos os tipos ({scopedItems.length})</option>
            <option value="PCA">Somente PCA</option>
            <option value="CONTRATO">Somente Contratos</option>
            <option value="ATA">Somente Atas (ARP)</option>
          </select>

          <select className="v-select v-select-inline" value={filterUf} onChange={(e) => setFilterUf(e.target.value)}>
            <option value="ALL">Todas as UFs</option>
            {BRAZIL_STATES.map((s) => (
              <option key={s.uf} value={s.uf}>{s.uf} — {s.name}</option>
            ))}
          </select>

          <select className="v-select v-select-inline" value={filterWindow} onChange={(e) => setFilterWindow(e.target.value)}>
            <option value="ALL">Qualquer prazo</option>
            {alertWindows.map((w) => (
              <option key={w} value={String(w)}>Até {w} dias</option>
            ))}
            <option value="NO_DATE">Sem previsão / data ausente</option>
          </select>

          <select className="v-select v-select-inline" value={filterConfidence} onChange={(e) => setFilterConfidence(e.target.value)}>
            <option value="ALL">Qualquer confiança</option>
            <option value="alta">Confiança alta</option>
            <option value="media">Confiança média</option>
            <option value="baixa">Confiança baixa</option>
          </select>
        </div>
      </div>

      {/* Tabela de Contratações Futuras */}
      <div className="v-table-wrap">
        <div className="v-table-scroll">
          <table className="v-table">
            <thead>
              <tr>
                <th>Tipo</th>
                <th>Comprador / UF</th>
                <th>Objeto / Fornecedor</th>
                <th>Previsão / Vigência</th>
                <th>Valor</th>
                <th>Confiança</th>
                <th>Linha do tempo</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--text-muted)' }}>
                    <TrendingUp size={22} style={{ opacity: 0.5, marginBottom: '8px' }} />
                    <div>Nenhum registro real no Radar de Contratações Futuras ainda.</div>
                    <div style={{ fontSize: '0.77rem', marginTop: '4px' }}>
                      Clique em <strong>Buscar Contratos &amp; Atas (PNCP)</strong> ou cadastre um item de PCA/Contrato real via botão acima (dados fictícios nunca são inseridos em produção).
                    </div>
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const typeMeta = ENTITY_META[item.entityType] || ENTITY_META.PCA;
                  const stageMeta = LIFECYCLE_META[item.lifecycleStatus] || LIFECYCLE_META.previsto;
                  const refDate = item.entityType === FUTURE_ENTITY_TYPE.PCA ? item.plannedDate || item.endDate : item.endDate;
                  const daysUntil = computeDaysUntilIsoDate(refDate);
                  const displayVal = item.knownValue ?? item.currentValue ?? item.estimatedValue ?? item.totalValue;

                  return (
                    <tr key={item.id}>
                      <td>
                        <span className={`v-tag ${typeMeta.tagClass}`}>{typeMeta.label}</span>
                        {item.amendmentsCount > 0 && (
                          <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                            {item.amendmentsCount} aditivo(s)
                          </div>
                        )}
                      </td>

                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>{item.buyerName}</div>
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                          {item.city}{item.uf && item.uf !== 'BR' ? ` • ${item.uf}` : ''}
                        </div>
                      </td>

                      <td style={{ maxWidth: '340px' }}>
                        <div style={{ fontSize: '0.8rem', lineHeight: 1.4 }}>{item.object}</div>
                        {item.winnerSupplierName && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                            Fornecedor atual: <strong>{item.winnerSupplierName}</strong>
                          </div>
                        )}
                      </td>

                      <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                        <div>{formatIsoToBr(refDate)}</div>
                        <div style={{ fontSize: '0.71rem', color: daysUntil !== null && daysUntil <= 60 ? 'var(--status-warning)' : 'var(--text-muted)' }}>
                          {daysUntil === null
                            ? 'Sem data válida'
                            : daysUntil < 0
                              ? `Vencido há ${Math.abs(daysUntil)}d`
                              : `Em ${daysUntil} dia(s)`}
                        </div>
                      </td>

                      <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                        {formatCurrency(displayVal)}
                      </td>

                      <td>
                        <span className={`v-tag ${item.confidence === 'alta' ? 'v-tag-success' : item.confidence === 'media' ? 'v-tag-warning' : ''}`}>
                          {item.confidence || 'media'}
                        </span>
                      </td>

                      <td>
                        <span className={`v-tag ${stageMeta.tagClass}`}>{stageMeta.label}</span>
                        {item.linkedOpportunityId && (
                          <div className="mono" style={{ fontSize: '0.68rem', color: 'var(--brand-accent)', marginTop: '3px' }}>
                            Vínculo: {item.linkedOpportunityId.slice(0, 18)}
                          </div>
                        )}
                      </td>

                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <div style={{ display: 'inline-flex', gap: '5px', alignItems: 'center' }}>
                          {canManage && item.entityType === FUTURE_ENTITY_TYPE.CONTRATO && (
                            <button
                              type="button"
                              className="v-btn v-btn-ghost v-btn-sm"
                              onClick={() => setAmendmentItem(item)}
                              title="Registrar aditivo de prazo ou valor"
                            >
                              <FilePlus2 size={13} />
                              <span>Aditivo</span>
                            </button>
                          )}

                          {canManage && (
                            <button
                              type="button"
                              className="v-btn v-btn-secondary v-btn-sm"
                              onClick={() => setLinkingItem(item)}
                              title="Revisar ou vincular a edital aberto"
                            >
                              <Link2 size={12} />
                              <span>Vincular</span>
                            </button>
                          )}

                          {isSafeHttpUrl(item.officialUrl) && (
                            <a
                              href={item.officialUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                              title="Abrir fonte oficial"
                            >
                              <ExternalLink size={13} />
                            </a>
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

      {/* Modal Cadastro Manual de PCA / Contrato / Ata */}
      {isAddModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Registrar PCA, Contrato Vigente ou Ata</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveManual} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '10px' }}>
                <div>
                  <label className="v-label">Tipo *</label>
                  <select
                    className="v-select"
                    value={manualForm.entityType}
                    onChange={(e) => setManualForm({ ...manualForm, entityType: e.target.value })}
                  >
                    <option value="PCA">PCA — Plano de Contratações Anual</option>
                    <option value="CONTRATO">Contrato Vigente</option>
                    <option value="ATA">Ata de Registro de Preços (ARP)</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">UF</label>
                  <select
                    className="v-select"
                    value={manualForm.uf}
                    onChange={(e) => setManualForm({ ...manualForm, uf: e.target.value })}
                  >
                    {BRAZIL_STATES.map((s) => <option key={s.uf} value={s.uf}>{s.uf}</option>)}
                  </select>
                </div>
              </div>

              <div>
                <label className="v-label">Órgão / Comprador *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Ex: COMPESA, SUAPE, Prefeitura..."
                  value={manualForm.buyerName}
                  onChange={(e) => setManualForm({ ...manualForm, buyerName: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Objeto *</label>
                <textarea
                  rows={2}
                  required
                  className="v-input"
                  placeholder="Descreva o objeto real conforme publicação oficial..."
                  value={manualForm.object}
                  onChange={(e) => setManualForm({ ...manualForm, object: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Data prevista / Fim de vigência (opcional)</label>
                  <input
                    type="date"
                    className="v-input"
                    value={manualForm.targetDate}
                    onChange={(e) => setManualForm({ ...manualForm, targetDate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Valor conhecido em R$ (deixe vazio se desconhecido)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: 185000,00"
                    value={manualForm.value}
                    onChange={(e) => setManualForm({ ...manualForm, value: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">URL oficial da fonte</label>
                <input
                  type="url"
                  className="v-input"
                  placeholder="https://pncp.gov.br/..."
                  value={manualForm.officialUrl}
                  onChange={(e) => setManualForm({ ...manualForm, officialUrl: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddModalOpen(false)}>Cancelar</button>
                <button type="submit" className="v-btn v-btn-primary">Salvar registro</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Configurar Janelas de Alerta */}
      {isAlertsModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAlertsModalOpen(false)}>
          <div className="v-modal-card" style={{ maxWidth: '460px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Configurar Janelas de Alerta</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAlertsModalOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveAlertWindows} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="v-label">Dias antes do vencimento/previsão (separados por vírgula)</label>
                <input
                  type="text"
                  className="v-input"
                  value={windowsInput}
                  onChange={(e) => setWindowsInput(e.target.value)}
                  placeholder="180, 120, 90, 60, 30"
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAlertsModalOpen(false)}>Cancelar</button>
                <button type="submit" className="v-btn v-btn-primary">Salvar janelas</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Vínculo Revisável com Edital Aberto */}
      {linkingItem && (
        <div className="v-modal-backdrop" onClick={() => setLinkingItem(null)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Vincular a Edital Aberto (Revisão Humana)</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setLinkingItem(null)}>
                <X size={18} />
              </button>
            </div>
            <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 0 }}>
              <strong>{linkingItem.buyerName}:</strong> {linkingItem.object}
            </p>
            {linkSuggestions.length === 0 ? (
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', padding: '12px', background: 'var(--bg-subtle)', borderRadius: 'var(--radius-md)' }}>
                Nenhuma sugestão automática encontrada entre os editais abertos atuais.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {linkSuggestions.map((sug) => (
                  <div
                    key={sug.opportunityId}
                    className="v-panel"
                    style={{ padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}
                  >
                    <div>
                      <div style={{ fontWeight: 600, fontSize: '0.82rem' }}>
                        #{sug.opportunityNumber} — {sug.opportunityClient}
                      </div>
                      <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        {sug.reason} • Confiança: {sug.confidence}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="v-btn v-btn-primary v-btn-sm"
                      onClick={() => handleConfirmLink(sug.opportunityId)}
                    >
                      Confirmar vínculo
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Registrar Aditivo de Contrato */}
      {amendmentItem && (
        <div className="v-modal-backdrop" onClick={() => setAmendmentItem(null)}>
          <div className="v-modal-card" style={{ maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Registrar Aditivo de Contrato</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setAmendmentItem(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSubmitAmendment} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label className="v-label">Identificação do Aditivo</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: 1º Termo Aditivo"
                  value={amendmentForm.number}
                  onChange={(e) => setAmendmentForm({ ...amendmentForm, number: e.target.value })}
                />
              </div>
              <div>
                <label className="v-label">Nova data de fim de vigência (opcional)</label>
                <input
                  type="date"
                  className="v-input"
                  value={amendmentForm.newEndDate}
                  onChange={(e) => setAmendmentForm({ ...amendmentForm, newEndDate: e.target.value })}
                />
              </div>
              <div>
                <label className="v-label">Novo valor global em R$ (opcional)</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: 215000,00"
                  value={amendmentForm.newValue}
                  onChange={(e) => setAmendmentForm({ ...amendmentForm, newValue: e.target.value })}
                />
              </div>
              <div>
                <label className="v-label">Observações</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Prorrogação de 12 meses / reajuste IPCA"
                  value={amendmentForm.notes}
                  onChange={(e) => setAmendmentForm({ ...amendmentForm, notes: e.target.value })}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setAmendmentItem(null)}>Cancelar</button>
                <button type="submit" className="v-btn v-btn-primary">Salvar aditivo</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
