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
  Check
} from 'lucide-react';
import { OpportunityService } from '../services/opportunityService';
import './OpportunityDetailModal.css';

export default function OpportunityDetailModal({
  opportunityId,
  opportunity = null,
  isOpen,
  onClose,
  onUpdated,
  readOnly = false
}) {
  const [opp, setOpp] = useState(null);
  const [notes, setNotes] = useState('');
  const [responsible, setResponsible] = useState('');
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const found = opportunity || (opportunityId ? OpportunityService.getById(opportunityId) : null);
      setOpp(found || null);
      setNotes(found?.internalNotes || '');
      setResponsible(found?.responsiblePerson || '');
    }
  }, [isOpen, opportunityId, opportunity]);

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
  const isParticipating = opp.decision === 'GO' || opp.status === 'Participando' || opp.status === 'Interessante' || opp.status === 'Go';
  const isDiscarded = opp.decision === 'NO-GO' || opp.status === 'Descartada' || opp.status === 'No-Go';
  const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');

  const handleDecision = (decisionType) => {
    const updated = OpportunityService.recordDecision(opp.id, decisionType);
    setOpp(updated);
    if (onUpdated) onUpdated(updated);
  };

  const handleSaveNotes = (e) => {
    e.preventDefault();
    const updated = OpportunityService.assignResponsible(opp.id, {
      responsiblePerson: responsible,
      internalNotes: notes,
      internalDeadline: opp.internalDeadline || opp.endDate
    });
    setOpp(updated);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2000);
    if (onUpdated) onUpdated(updated);
  };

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
                  onClick={() => handleDecision('NO-GO')}
                  className={`v-btn v-btn-sm ${isDiscarded ? 'v-btn-danger-soft' : 'v-btn-ghost'}`}
                >
                  <XCircle size={13} strokeWidth={1.9} />
                  <span>Descartar</span>
                </button>
              </div>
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

        <div className="v-drawer-body">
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
              <span className="drawer-info-val tabular">{opp.estimatedValue || 'Ver no edital'}</span>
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
          </div>

          {!isExpired && (
            <div className="drawer-section-card">
              <h3 className="drawer-section-title">Acompanhamento interno</h3>
              <form onSubmit={handleSaveNotes} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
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
                      <Check size={14} /> Anotações salvas
                    </span>
                  )}
                  <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                    Salvar anotações
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
