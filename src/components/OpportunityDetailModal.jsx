import React, { useState, useEffect } from 'react';
import {
  X,
  ExternalLink,
  Building2,
  MapPin,
  Calendar,
  DollarSign,
  CheckCircle2,
  Clock,
  ShieldCheck,
  XCircle,
  Check,
  FileText,
  Download,
  Package,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Scale,
  AlertCircle,
  Printer,
  ListChecks,
  AlertTriangle
} from 'lucide-react';
import { OpportunityService, cloneDefaultChecklist } from '../services/opportunityService';
import { PncpService } from '../services/pncp/pncpService';
import { ExportReportService } from '../services/exportReportService';
import './OpportunityDetailModal.css';

function toInputDate(str) {
  if (!str) return '';
  const s = String(str).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return '';
}

function formatBrDate(isoOrBr) {
  if (!isoOrBr) return '';
  const s = String(isoOrBr).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  return s;
}

export default function OpportunityDetailModal({
  opportunityId,
  opportunity = null,
  isOpen,
  onClose,
  onUpdated,
  readOnly = false,
  permissions = null
}) {
  const [opp, setOpp] = useState(null);
  const [notes, setNotes] = useState('');
  const [responsible, setResponsible] = useState('');
  const [internalDeadline, setInternalDeadline] = useState('');
  const [checklist, setChecklist] = useState([]);
  const [savedFeedback, setSavedFeedback] = useState(false);

  // Estado dos anexos oficiais (PDF/TR) e itens do PNCP
  const [officialDetails, setOfficialDetails] = useState(null);
  const [loadingOfficial, setLoadingOfficial] = useState(false);
  const [officialError, setOfficialError] = useState('');
  const [showAllItems, setShowAllItems] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const found = opportunity || (opportunityId ? OpportunityService.getById(opportunityId) : null);
      setOpp(found || null);
      setNotes(found?.internalNotes || '');
      setResponsible(found?.responsiblePerson || '');
      setInternalDeadline(toInputDate(found?.internalDeadline || ''));
      setChecklist(
        Array.isArray(found?.checklist) && found.checklist.length > 0
          ? found.checklist
          : cloneDefaultChecklist()
      );
      setShowAllItems(false);
    }
  }, [isOpen, opportunityId, opportunity]);

  const loadOfficialData = async (targetOpp, forceRefresh = false) => {
    if (!targetOpp) return;
    const hasCoords = Boolean(PncpService.parsePncpCoordinates(targetOpp));
    if (!hasCoords) {
      setOfficialDetails({ available: false, attachments: [], items: [], officialMeta: null });
      setLoadingOfficial(false);
      setOfficialError('');
      return;
    }

    setLoadingOfficial(true);
    setOfficialError('');
    try {
      const data = await PncpService.fetchOpportunityOfficialDetails(targetOpp, { forceRefresh });
      setOfficialDetails(data);
      if (data.allFailed) {
        setOfficialError('O servidor do PNCP demorou para responder. Tente atualizar novamente.');
      }
    } catch (err) {
      setOfficialError(err.message || 'Não foi possível carregar os anexos do PNCP.');
    } finally {
      setLoadingOfficial(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    if (!isOpen || !opp) return;

    const hasCoords = Boolean(PncpService.parsePncpCoordinates(opp));
    if (!hasCoords) {
      setOfficialDetails({ available: false, attachments: [], items: [], officialMeta: null });
      setLoadingOfficial(false);
      setOfficialError('');
      return;
    }

    setOfficialDetails(null);
    setLoadingOfficial(true);
    setOfficialError('');

    PncpService.fetchOpportunityOfficialDetails(opp)
      .then((data) => {
        if (cancelled) return;
        setOfficialDetails(data);
        if (data.allFailed) {
          setOfficialError('O servidor do PNCP demorou para responder. Tente atualizar novamente.');
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setOfficialError(err.message || 'Não foi possível carregar os anexos do PNCP.');
      })
      .finally(() => {
        if (!cancelled) setLoadingOfficial(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, opp?.id]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  if (!isOpen || !opp) return null;

  const isExpired = Boolean(readOnly || opp.isExpired || opp.canonicalStatus === 'Vencida');
  const canDecide = !isExpired && (permissions ? permissions.canDecideOpportunities !== false : true);
  const canEditNotes = !isExpired && (permissions ? permissions.canEditNotes !== false : true);
  const isParticipating = opp.decision === 'GO' || opp.status === 'Participando' || opp.status === 'Interessante' || opp.status === 'Go';
  const isDiscarded = opp.decision === 'NO-GO' || opp.status === 'Descartada' || opp.status === 'No-Go';
  const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');

  const needsValueEnrichment =
    !opp.estimatedValue ||
    String(opp.estimatedValue).toLowerCase().includes('ver no edital') ||
    String(opp.estimatedValue).toLowerCase().includes('sigiloso');

  const displayEstimatedValue =
    (!needsValueEnrichment && opp.estimatedValue) ||
    officialDetails?.officialMeta?.valorTotalEstimadoFormatted ||
    (officialDetails?.officialMeta?.hasSecretBudget ? 'Orçamento sigiloso' : opp.estimatedValue || 'Ver no edital');

  const pncpPageUrl = officialDetails?.officialMeta?.pncpPageUrl || opp.pncpUrl || null;
  const showSeparatePncpLink = Boolean(pncpPageUrl && opp.url && pncpPageUrl !== opp.url);
  const attachments = officialDetails?.attachments || [];
  const items = officialDetails?.items || [];
  const visibleItems = showAllItems ? items : items.slice(0, 6);

  const handleDecision = (decisionType) => {
    const updated = OpportunityService.recordDecision(
      opp.id,
      decisionType,
      decisionType === 'NO-GO' ? 'Descartado pelo usuário (não interessante)' : null
    );
    setOpp(updated);
    if (Array.isArray(updated?.checklist) && updated.checklist.length > 0) {
      setChecklist(updated.checklist);
    }
    if (onUpdated) onUpdated(updated);
    if (decisionType === 'NO-GO' && onClose) {
      onClose();
    }
  };

  const handleToggleChecklistItem = (itemId) => {
    if (!canEditNotes) return;
    const nextList = checklist.map((item) =>
      item.id === itemId ? { ...item, done: !item.done } : item
    );
    setChecklist(nextList);
    const updated = OpportunityService.updateChecklist(opp.id, nextList);
    if (updated) {
      setOpp(updated);
      if (onUpdated) onUpdated(updated);
    }
  };

  const handleSaveNotes = (e) => {
    e.preventDefault();
    const updated = OpportunityService.assignResponsible(opp.id, {
      responsiblePerson: responsible,
      internalNotes: notes,
      internalDeadline: internalDeadline ? formatBrDate(internalDeadline) : '',
      checklist
    });
    setOpp(updated);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
    if (onUpdated) onUpdated(updated);
  };

  const checklistDoneCount = checklist.filter((c) => c.done).length;
  const checklistPct = checklist.length > 0 ? Math.round((checklistDoneCount / checklist.length) * 100) : 0;
  const isUrgent72h = !isExpired && typeof opp.daysLeft === 'number' && opp.daysLeft <= 3;

  return (
    <div className="v-drawer-backdrop" onClick={onClose}>
      <aside className="v-drawer" onClick={(e) => e.stopPropagation()} aria-label="Detalhes do edital">
        <div className="v-drawer-header">
          <div className="drawer-meta-row">
            <div className="drawer-badges">
              <span className="v-tag mono">#{opp.number}</span>
              <span className="v-tag">{opp.portal || 'PNCP'}</span>
              <span className={`v-tag ${isExcel ? 'v-tag-excelencia' : 'v-tag-veeluen'}`}>
                <span
                  className="v-dot"
                  style={{ background: isExcel ? 'var(--company-excelencia)' : 'var(--company-veeluen)' }}
                />
                {opp.recommendedCompany || 'Veeluen Solutions'}
              </span>
            </div>

            <button
              type="button"
              className="v-btn v-btn-ghost v-btn-icon"
              onClick={onClose}
              aria-label="Fechar painel"
              title="Fechar (Esc)"
            >
              <X size={18} strokeWidth={1.75} />
            </button>
          </div>

          <div>
            <h2 className="drawer-title">{opp.title}</h2>
            <p className="drawer-client">
              {opp.client} • {opp.location}
            </p>
          </div>

          <div className="drawer-action-bar">
            {isExpired ? (
              <span className="v-tag v-tag-warning">
                <Clock size={12} strokeWidth={1.9} />
                Edital encerrado ({opp.daysAgo ? `há ${opp.daysAgo}d` : opp.endDate})
              </span>
            ) : !canDecide ? (
              <span className={`v-tag ${isParticipating ? 'v-tag-success' : isDiscarded ? 'v-tag-warning' : ''}`}>
                {isParticipating ? 'Selecionado para concorrer' : isDiscarded ? 'Descartado' : 'Em análise (somente leitura)'}
              </span>
            ) : (
              <div className="drawer-decision-group">
                <button
                  type="button"
                  onClick={() => handleDecision('GO')}
                  className={`v-btn v-btn-sm ${isParticipating ? 'v-btn-success-solid' : 'v-btn-success-soft'}`}
                >
                  <CheckCircle2 size={13} strokeWidth={1.9} />
                  <span>{isParticipating ? 'Selecionado para concorrer' : 'Concorrer'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDecision('EM_ANALISE')}
                  className={`v-btn v-btn-sm ${!isParticipating && !isDiscarded ? 'v-btn-secondary' : 'v-btn-ghost'}`}
                >
                  Em análise
                </button>

                <button
                  type="button"
                  onClick={() => handleDecision(isDiscarded ? 'EM_ANALISE' : 'NO-GO')}
                  className={`v-btn v-btn-sm ${isDiscarded ? 'v-btn-danger-soft' : 'v-btn-ghost'}`}
                  title={isDiscarded ? 'Restaurar edital para voltar às buscas' : 'Descartar edital para não aparecer mais nas buscas'}
                >
                  <XCircle size={13} strokeWidth={1.9} />
                  <span>{isDiscarded ? 'Restaurar às buscas' : 'Descartar'}</span>
                </button>
              </div>
            )}

            <div className="drawer-link-group">
              <button
                type="button"
                className="v-btn v-btn-secondary v-btn-sm"
                onClick={() => ExportReportService.exportSingleOpportunityToPdf(opp, officialDetails)}
                title="Gerar ficha técnica deste edital em PDF"
              >
                <Printer size={12} strokeWidth={1.9} />
                <span>Ficha PDF</span>
              </button>

              {showSeparatePncpLink && (
                <a
                  href={pncpPageUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="v-btn v-btn-secondary v-btn-sm"
                  title="Ver publicação oficial no PNCP"
                >
                  <span>Ver no PNCP</span>
                  <ExternalLink size={12} strokeWidth={1.9} />
                </a>
              )}

              {opp.url && (
                <a
                  href={opp.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="v-btn v-btn-primary v-btn-sm"
                >
                  <span>Abrir portal oficial</span>
                  <ExternalLink size={12} strokeWidth={1.9} />
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="v-drawer-body">
          {isUrgent72h && (
            <div className="drawer-urgency-alert" role="alert">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                <AlertTriangle size={15} strokeWidth={2} />
                <span>
                  Atenção de prazo: encerramento em{' '}
                  {opp.daysLeft === 0 ? 'HOJE' : `${opp.daysLeft} ${opp.daysLeft === 1 ? 'dia' : 'dias'}`} ({opp.endDate}).
                </span>
              </span>
              {isParticipating && (
                <span className="v-tag v-tag-success tabular">
                  Checklist {checklistDoneCount}/{checklist.length}
                </span>
              )}
            </div>
          )}

          <div className="drawer-info-grid">
            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <Building2 size={12} strokeWidth={1.75} /> Serviço alinhado
              </span>
              <span className="drawer-info-val">{opp.primaryService || 'Serviços técnicos'}</span>
            </div>

            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <Clock size={12} strokeWidth={1.75} /> Encerramento
              </span>
              <span
                className="drawer-info-val tabular"
                style={{ color: isExpired || opp.daysLeft <= 3 ? 'var(--status-danger)' : 'var(--text-primary)' }}
              >
                {isExpired
                  ? `${opp.endDate} (encerrado)`
                  : `${opp.endDate} (${opp.daysLeft === 0 ? 'hoje' : `${opp.daysLeft}d`})`}
              </span>
            </div>

            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <DollarSign size={12} strokeWidth={1.75} /> Valor estimado
              </span>
              <span className="drawer-info-val tabular">{displayEstimatedValue}</span>
            </div>

            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <ShieldCheck size={12} strokeWidth={1.75} /> Modalidade
              </span>
              <span className="drawer-info-val">{opp.modality || 'Pregão Eletrônico'}</span>
            </div>

            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <MapPin size={12} strokeWidth={1.75} /> Localidade
              </span>
              <span className="drawer-info-val">{opp.location}</span>
            </div>

            <div className="drawer-info-item">
              <span className="drawer-info-label">
                <Calendar size={12} strokeWidth={1.75} /> Publicação
              </span>
              <span className="drawer-info-val tabular">{opp.publishDate}</span>
            </div>
          </div>

          <div className="drawer-section-card">
            <h3 className="drawer-section-title">Objeto e escopo do edital</h3>
            <p className="drawer-body-text">{opp.object}</p>
            {opp.description && opp.description !== opp.object && (
              <p className="drawer-body-text" style={{ color: 'var(--text-muted)', paddingTop: '8px', borderTop: '1px solid var(--border-default)' }}>
                {opp.description}
              </p>
            )}
            {officialDetails?.officialMeta?.informacaoComplementar && (
              <p className="drawer-body-text" style={{ color: 'var(--text-muted)', paddingTop: '8px', borderTop: '1px solid var(--border-default)' }}>
                <strong>Informações complementares (PNCP):</strong> {officialDetails.officialMeta.informacaoComplementar}
              </p>
            )}
            {officialDetails?.officialMeta?.amparoLegal && (
              <div className="drawer-legal-note">
                <Scale size={14} strokeWidth={1.75} style={{ flexShrink: 0, marginTop: '2px' }} />
                <span><strong>Enquadramento legal:</strong> {officialDetails.officialMeta.amparoLegal}</span>
              </div>
            )}
          </div>

          {/* Documentos Oficiais do Edital (PDF / Termo de Referência / Anexos PNCP) */}
          <div className="drawer-section-card">
            <div className="drawer-section-header">
              <div className="drawer-section-title-group">
                <FileText size={15} strokeWidth={1.85} color="var(--brand-accent)" />
                <h3 className="drawer-section-title">Documentos oficiais do edital</h3>
                {!loadingOfficial && officialDetails?.available && (
                  <span className="drawer-count-pill tabular">
                    {attachments.length} {attachments.length === 1 ? 'arquivo' : 'arquivos'}
                  </span>
                )}
              </div>

              {officialDetails?.available && (
                <button
                  type="button"
                  className="v-btn v-btn-ghost v-btn-sm"
                  onClick={() => loadOfficialData(opp, true)}
                  disabled={loadingOfficial}
                  title="Recarregar anexos do PNCP"
                >
                  <RefreshCw size={12} strokeWidth={1.8} className={loadingOfficial ? 'spinning' : ''} />
                  <span>Atualizar</span>
                </button>
              )}
            </div>

            {loadingOfficial ? (
              <div className="drawer-official-loading">
                <RefreshCw size={14} strokeWidth={1.8} className="spinning" />
                <span>Consultando anexos oficiais (Edital PDF, Termo de Referência) na API do PNCP...</span>
              </div>
            ) : officialError ? (
              <div className="drawer-official-error">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <AlertCircle size={14} /> {officialError}
                </span>
                <button
                  type="button"
                  className="v-btn v-btn-secondary v-btn-sm"
                  onClick={() => loadOfficialData(opp, true)}
                >
                  Tentar novamente
                </button>
              </div>
            ) : !officialDetails?.available ? (
              <p className="drawer-official-empty">
                Este edital não possui identificador PNCP vinculado para download direto de anexos. Utilize o botão <strong>Abrir portal oficial</strong> acima para baixar o edital na plataforma de origem.
              </p>
            ) : attachments.length === 0 ? (
              <p className="drawer-official-empty">
                O órgão ainda não publicou anexos PDF neste registro do PNCP. Verifique diretamente pelo botão <strong>Abrir portal oficial</strong>.
              </p>
            ) : (
              <div className="drawer-attachments-list">
                {attachments.map((doc) => (
                  <div key={doc.id} className="drawer-attachment-row">
                    <div className="drawer-attachment-info">
                      <div className="drawer-attachment-icon">
                        <FileText size={15} strokeWidth={1.8} />
                      </div>
                      <div className="drawer-attachment-text">
                        <span className="drawer-attachment-title">{doc.title}</span>
                        <div className="drawer-attachment-meta">
                          <span className="v-tag">{doc.typeName}</span>
                          {doc.publishedAt && <span className="tabular">Publicado em {doc.publishedAt}</span>}
                        </div>
                      </div>
                    </div>

                    <a
                      href={doc.downloadUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="v-btn v-btn-secondary v-btn-sm"
                      title={`Baixar ${doc.title}`}
                    >
                      <Download size={13} strokeWidth={1.85} />
                      <span>Baixar</span>
                    </a>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Itens / Lotes da Licitação */}
          {officialDetails?.available && (loadingOfficial || items.length > 0) && (
            <div className="drawer-section-card">
              <div className="drawer-section-header">
                <div className="drawer-section-title-group">
                  <Package size={15} strokeWidth={1.85} color="var(--brand-accent)" />
                  <h3 className="drawer-section-title">Itens e lotes da licitação</h3>
                  {!loadingOfficial && (
                    <span className="drawer-count-pill tabular">
                      {items.length} {items.length === 1 ? 'item' : 'itens'}
                    </span>
                  )}
                </div>
                {!loadingOfficial && officialDetails?.officialMeta?.valorTotalEstimadoFormatted && (
                  <span className="v-tag mono" title="Soma estimada na publicação PNCP">
                    Total: {officialDetails.officialMeta.valorTotalEstimadoFormatted}
                  </span>
                )}
              </div>

              {loadingOfficial ? (
                <div className="drawer-official-loading">
                  <RefreshCw size={14} strokeWidth={1.8} className="spinning" />
                  <span>Carregando relação de itens e valores estimados...</span>
                </div>
              ) : (
                <>
                  <div className="drawer-items-list">
                    {visibleItems.map((it) => (
                      <div key={`item-${it.numeroItem}`} className="drawer-item-card">
                        <div className="drawer-item-top">
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span className="drawer-item-num mono">Item #{it.numeroItem}</span>
                            <span className="v-tag">{it.materialOuServico}</span>
                          </div>
                          {it.sigiloso ? (
                            <span className="v-tag v-tag-warning">Orçamento sigiloso</span>
                          ) : it.valorTotalFormatted ? (
                            <span className="drawer-item-price tabular">{it.valorTotalFormatted}</span>
                          ) : (
                            <span className="v-tag">Valor no edital</span>
                          )}
                        </div>
                        <p className="drawer-item-desc">{it.descricao}</p>
                        <div className="drawer-item-meta tabular">
                          {it.quantidade !== null && (
                            <span>
                              Qtd: <strong>{it.quantidade.toLocaleString('pt-BR')}</strong> {it.unidadeMedida}
                            </span>
                          )}
                          {!it.sigiloso && it.valorUnitarioFormatted && (
                            <span>Unitário: <strong>{it.valorUnitarioFormatted}</strong></span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  {items.length > 6 && (
                    <button
                      type="button"
                      className="v-btn v-btn-ghost v-btn-sm"
                      style={{ alignSelf: 'flex-start' }}
                      onClick={() => setShowAllItems((prev) => !prev)}
                    >
                      {showAllItems ? (
                        <>
                          <ChevronUp size={14} />
                          <span>Recolher itens</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown size={14} />
                          <span>Ver todos os {items.length} itens</span>
                        </>
                      )}
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {!isExpired && (
            <>
              <div className="drawer-section-card">
                <div className="drawer-section-header">
                  <div className="drawer-section-title-group">
                    <ListChecks size={15} strokeWidth={1.85} color="var(--status-success)" />
                    <h3 className="drawer-section-title">Checklist de habilitação e proposta</h3>
                  </div>
                  <span className="drawer-count-pill tabular">
                    {checklistDoneCount}/{checklist.length} concluídos ({checklistPct}%)
                  </span>
                </div>

                <div className="drawer-checklist-progress">
                  <div className="drawer-progress-track">
                    <div className="drawer-progress-fill" style={{ width: `${checklistPct}%` }} />
                  </div>
                </div>

                <div className="drawer-checklist-items">
                  {checklist.map((item) => (
                    <label
                      key={item.id}
                      className={`drawer-checklist-row ${item.done ? 'is-done' : ''}`}
                      style={!canEditNotes ? { cursor: 'default' } : undefined}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(item.done)}
                        disabled={!canEditNotes}
                        onChange={() => handleToggleChecklistItem(item.id)}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="drawer-section-card">
                <h3 className="drawer-section-title">Acompanhamento interno & prazos</h3>
                {canEditNotes ? (
                  <form onSubmit={handleSaveNotes} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div className="drawer-form-grid">
                      <div>
                        <label className="v-label">Responsável pelo edital</label>
                        <input
                          type="text"
                          value={responsible}
                          onChange={(e) => setResponsible(e.target.value)}
                          placeholder="Nome do responsável técnico ou comercial"
                          className="v-input"
                        />
                      </div>
                      <div>
                        <label className="v-label">Prazo interno da equipe</label>
                        <input
                          type="date"
                          value={internalDeadline}
                          onChange={(e) => setInternalDeadline(e.target.value)}
                          className="v-input tabular"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="v-label">Observações para proposta / habilitação</label>
                      <textarea
                        rows={3}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Documentação, visita técnica, atestados ou precificação..."
                        className="v-textarea"
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px' }}>
                      {savedFeedback && (
                        <span style={{ fontSize: '0.78rem', color: 'var(--status-success)', display: 'inline-flex', alignItems: 'center', gap: '4px', fontWeight: 600 }}>
                          <Check size={14} /> Acompanhamento salvo no Supabase
                        </span>
                      )}
                      <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                        Salvar acompanhamento
                      </button>
                    </div>
                  </form>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <div>
                      <strong>Responsável:</strong> {responsible || 'Não atribuído'}
                    </div>
                    <div>
                      <strong>Prazo interno:</strong> {internalDeadline ? formatBrDate(internalDeadline) : 'Não definido'}
                    </div>
                    <div>
                      <strong>Observações:</strong> {notes || 'Nenhuma observação registrada.'}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
