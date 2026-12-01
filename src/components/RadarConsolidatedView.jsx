import React, { useState, useEffect } from 'react';
import {
  ArrowRight,
  ExternalLink,
  CheckCircle2,
  Clock,
  Globe2,
  Send,
  XCircle,
  RotateCcw,
  Sliders
} from 'lucide-react';
import { OpportunityService } from '../services/opportunityService';
import { OpportunityRepository } from '../services/opportunityRepository';
import { matchesCompanyScope } from '../services/authAccessService';
import { SERVICE_CATALOG } from '../services/semanticEngine';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import { isFeatureEnabled } from '../config/featureFlags';
import { taxonomyService, V2_TAXONOMY_UPDATED_EVENT } from '../services/v2/taxonomyService';
import { qualifyOpportunitySync } from '../services/v2/qualificationEngineV2';
import PncpIntegrationModal from './PncpIntegrationModal';
import OpportunityDetailModal from './OpportunityDetailModal';
import MorningDigestModal from './MorningDigestModal';
import TaxonomyManagerModal from './TaxonomyManagerModal';

export default function RadarConsolidatedView({
  onNavigateToOpportunities,
  selectedCompanyScope = 'ALL',
  searchQuery = '',
  permissions = null
}) {
  const qualificationV2Enabled = isFeatureEnabled('v2QualificationEngine');
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());
  const [isPncpModalOpen, setIsPncpModalOpen] = useState(false);
  const [isDigestModalOpen, setIsDigestModalOpen] = useState(false);
  const [isTaxonomyModalOpen, setIsTaxonomyModalOpen] = useState(false);
  const [taxonomyTick, setTaxonomyTick] = useState(0);
  const [selectedDetailId, setSelectedDetailId] = useState(null);
  const [lastDiscarded, setLastDiscarded] = useState(null);

  const lockedScope = permissions?.lockedCompanyScope || null;
  const effectiveScope = lockedScope || selectedCompanyScope;
  const canDecide = permissions ? permissions.canDecideOpportunities !== false : true;
  const canCreate = permissions ? permissions.canCreateOpportunity !== false : true;

  const reloadData = () => {
    setOpportunities(OpportunityService.listAll());
  };

  useEffect(() => {
    const unsub = EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, reloadData);
    const unsubTax = EventBus.subscribe(V2_TAXONOMY_UPDATED_EVENT, () => setTaxonomyTick((t) => t + 1));
    return () => {
      if (typeof unsub === 'function') unsub();
      if (typeof unsubTax === 'function') unsubTax();
    };
  }, []);

  void taxonomyTick;
  // Oculta editais descartados de todas as visões e contagens do Radar
  const nonDiscardedOpportunities = opportunities.filter(
    (o) => !OpportunityRepository.isDiscardedItem(o)
  );
  const scopedOpportunities = lockedScope
    ? nonDiscardedOpportunities.filter((o) => matchesCompanyScope(o, lockedScope))
    : nonDiscardedOpportunities;

  const v2EnabledServices = qualificationV2Enabled
    ? taxonomyService.listServices({ onlyEnabled: true })
    : [];

  const veeluenServices = qualificationV2Enabled
    ? v2EnabledServices
        .filter((s) => s.companyIds.includes('veeluen-solutions'))
        .map((s) => ({
          id: s.id,
          name: s.name,
          keywords: [...(s.terms || []), ...(s.synonyms || [])],
          technicalDescription: s.notes || `Termos: ${(s.terms || []).slice(0, 4).join(', ')}`
        }))
    : SERVICE_CATALOG.filter((s) => s.company === 'Veeluen Solutions');

  const excelenciaServices = qualificationV2Enabled
    ? v2EnabledServices
        .filter((s) => s.companyIds.includes('excelencia-ambiental'))
        .map((s) => ({
          id: s.id,
          name: s.name,
          keywords: [...(s.terms || []), ...(s.synonyms || [])],
          technicalDescription: s.notes || `Termos: ${(s.terms || []).slice(0, 4).join(', ')}`
        }))
    : SERVICE_CATALOG.filter((s) => s.company === 'Excelência Ambiental');

  const qualificationByOppId = new Map();
  if (qualificationV2Enabled) {
    for (const opp of scopedOpportunities) {
      qualificationByOppId.set(opp.id, qualifyOpportunitySync(opp));
    }
  }

  const matchesSearch = (opp) => {
    const q = (searchQuery || '').trim().toLowerCase();
    if (!q) return true;
    return (
      (opp.number || '').toLowerCase().includes(q) ||
      (opp.client || '').toLowerCase().includes(q) ||
      (opp.object || '').toLowerCase().includes(q) ||
      (opp.title || '').toLowerCase().includes(q) ||
      (opp.primaryService || '').toLowerCase().includes(q) ||
      (opp.location || '').toLowerCase().includes(q)
    );
  };

  const veeluenOpps = scopedOpportunities.filter((o) => {
    if (!matchesSearch(o)) return false;
    const qual = qualificationByOppId.get(o.id);
    if (qual?.matchedCompanies?.includes('veeluen-solutions')) return true;
    return (o.recommendedCompany || '').toLowerCase().includes('veeluen') || !o.recommendedCompany;
  });
  const excelenciaOpps = scopedOpportunities.filter((o) => {
    if (!matchesSearch(o)) return false;
    const qual = qualificationByOppId.get(o.id);
    if (qual?.matchedCompanies?.includes('excelencia-ambiental')) return true;
    return (o.recommendedCompany || '').toLowerCase().includes('excel');
  });

  const isParticipating = (opp) => {
    return opp.decision === 'GO' || opp.status === 'Participando' || opp.status === 'Interessante' || opp.status === 'Go';
  };

  const urgentCount = scopedOpportunities.filter(o => (o.daysLeft ?? 99) <= 5).length;
  const goTotalAll = scopedOpportunities.filter(isParticipating).length;

  const countByService = (companyOpps, service) => {
    const sName = service.name.toLowerCase();
    return companyOpps.filter((opp) => {
      if (qualificationV2Enabled) {
        const qual = qualificationByOppId.get(opp.id);
        if (qual) {
          const allMatchedIds = [
            ...(qual.byCompany?.['excelencia-ambiental']?.service_ids || []),
            ...(qual.byCompany?.['veeluen-solutions']?.service_ids || [])
          ];
          if (allMatchedIds.includes(service.id)) return true;
        }
      }
      const primary = (opp.primaryService || '').toLowerCase();
      const obj = (opp.object || '').toLowerCase();
      if (primary === sName || primary.includes(sName)) return true;
      return (service.keywords || []).some((kw) => obj.includes(kw.toLowerCase()));
    }).length;
  };

  const handleToggleConcorrer = (e, opp) => {
    e.stopPropagation();
    if (!canDecide) return;
    const nextDecision = isParticipating(opp) ? 'EM_ANALISE' : 'GO';
    OpportunityService.recordDecision(opp.id, nextDecision);
    reloadData();
  };

  const handleDiscardOpportunity = (e, opp) => {
    e.stopPropagation();
    if (!canDecide) return;
    OpportunityService.recordDecision(opp.id, 'NO-GO', 'Descartado pelo usuário (não interessante)');
    setLastDiscarded({ id: opp.id, number: opp.number, client: opp.client });
    reloadData();
  };

  const handleUndoDiscard = () => {
    if (!lastDiscarded) return;
    OpportunityService.recordDecision(lastDiscarded.id, 'EM_ANALISE');
    setLastDiscarded(null);
    reloadData();
  };

  const handleServiceClick = (companyName, serviceName) => {
    const isExcel = companyName.toLowerCase().includes('excel');
    const scope = isExcel ? 'excelencia-ambiental' : 'veeluen-solutions';
    if (onNavigateToOpportunities) {
      onNavigateToOpportunities({
        company: companyName,
        companyScope: scope,
        searchQuery: serviceName
      });
    }
  };

  const handleCompanyEditaisClick = (companyName) => {
    const isExcel = companyName.toLowerCase().includes('excel');
    const scope = isExcel ? 'excelencia-ambiental' : 'veeluen-solutions';
    if (onNavigateToOpportunities) {
      onNavigateToOpportunities({
        company: companyName,
        companyScope: scope,
        searchQuery: ''
      });
    }
  };

  const companiesToRender = [
    ...(effectiveScope === 'ALL' || effectiveScope === 'veeluen-solutions'
      ? [{
          id: 'veeluen-solutions',
          name: 'Veeluen Solutions',
          subtitle: 'Operação de ETE/ETA, Tratamento de Efluentes, NR-13, Caldeiras, Vasos de Pressão e SPDA',
          dotColor: 'var(--company-veeluen)',
          tagClass: 'v-tag-veeluen',
          services: veeluenServices,
          opps: veeluenOpps
        }]
      : []),
    ...(effectiveScope === 'ALL' || effectiveScope === 'excelencia-ambiental'
      ? [{
          id: 'excelencia-ambiental',
          name: 'Excelência Ambiental',
          subtitle: 'Emissões Atmosféricas, Amostragem Isocinética, Qualidade do Ar, Ruído e Licenciamento',
          dotColor: 'var(--company-excelencia)',
          tagClass: 'v-tag-excelencia',
          services: excelenciaServices,
          opps: excelenciaOpps
        }]
      : [])
  ];

  return (
    <div className="v-page">
      {lastDiscarded && (
        <div className="v-banner v-banner-info" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span>
            Edital <strong className="mono">#{lastDiscarded.number}</strong> ({lastDiscarded.client}) descartado — não aparecerá mais nas buscas.
          </span>
          <div style={{ display: 'inline-flex', gap: '8px', alignItems: 'center' }}>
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

      {/* Cabeçalho da Página */}
      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Radar de Serviços</h1>
          <p className="v-page-subtitle">
            {lockedScope
              ? `Visão consolidada de licitações abertas para ${permissions?.allowedCompanyName}.`
              : 'Visão consolidada de licitações abertas distribuídas pelo escopo técnico de cada empresa.'}
          </p>
        </div>

        <div className="v-actions">
          {qualificationV2Enabled && canDecide && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={() => setIsTaxonomyModalOpen(true)}
              title="Editar taxonomia de serviços, sinônimos, negativos contextuais e pesos por empresa"
            >
              <Sliders size={14} strokeWidth={1.8} />
              <span>Taxonomia &amp; Pesos</span>
            </button>
          )}
          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={() => setIsDigestModalOpen(true)}
            title="Visualizar, enviar ou configurar o Resumo Matinal (07h30) para Diretoria"
          >
            <Send size={14} strokeWidth={1.8} />
            <span>Resumo matinal</span>
          </button>

          {canCreate && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={() => setIsPncpModalOpen(true)}
            >
              <Globe2 size={15} strokeWidth={1.75} />
              <span>Consulta avançada PNCP</span>
            </button>
          )}
          <button
            type="button"
            className="v-btn v-btn-primary"
            onClick={() => onNavigateToOpportunities && onNavigateToOpportunities({ searchQuery: '' })}
          >
            <span>Ver todos os editais</span>
            <ArrowRight size={14} strokeWidth={1.9} />
          </button>
        </div>
      </div>

      {/* Faixa de KPIs Executivos */}
      <div className="v-kpi-grid">
        <div
          className="v-kpi-card clickable"
          onClick={() => onNavigateToOpportunities && onNavigateToOpportunities({ searchQuery: '' })}
        >
          <span className="v-kpi-label">Editais abertos</span>
          <span className="v-kpi-value">{scopedOpportunities.length}</span>
          <span className="v-kpi-sub">{lockedScope ? permissions?.allowedCompanyName : 'Alinhados às 2 empresas'}</span>
        </div>

        {(!lockedScope || lockedScope === 'veeluen-solutions') && (
          <div
            className="v-kpi-card clickable"
            onClick={() => handleCompanyEditaisClick('Veeluen Solutions')}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-veeluen)' }} />
              Veeluen Solutions
            </span>
            <span className="v-kpi-value">{veeluenOpps.length}</span>
            <span className="v-kpi-sub">ETE/ETA, efluentes, NR-13</span>
          </div>
        )}

        {(!lockedScope || lockedScope === 'excelencia-ambiental') && (
          <div
            className="v-kpi-card clickable"
            onClick={() => handleCompanyEditaisClick('Excelência Ambiental')}
          >
            <span className="v-kpi-label">
              <span className="v-dot" style={{ background: 'var(--company-excelencia)' }} />
              Excelência Ambiental
            </span>
            <span className="v-kpi-value">{excelenciaOpps.length}</span>
            <span className="v-kpi-sub">Monitoramento, emissões, ar</span>
          </div>
        )}

        <div className="v-kpi-card">
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: 'var(--status-success)' }} />
            Para concorrer / Urgentes
          </span>
          <span className="v-kpi-value">
            {goTotalAll}{' '}
            <span style={{ fontSize: '0.88rem', fontWeight: 500, color: urgentCount > 0 ? 'var(--status-danger)' : 'var(--text-muted)' }}>
              ({urgentCount} em até 5d)
            </span>
          </span>
          <span className="v-kpi-sub">Marcados pela equipe</span>
        </div>
      </div>

      {/* Painéis das Empresas */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: companiesToRender.length === 1 ? '1fr' : 'repeat(auto-fit, minmax(460px, 1fr))',
          gap: '18px'
        }}
      >
        {companiesToRender.map((comp) => {
          const topEditais = comp.opps.slice(0, 6);

          return (
            <section
              key={comp.id}
              className="v-panel"
              style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
            >
              {/* Cabeçalho do Painel */}
              <div
                style={{
                  padding: '18px 20px',
                  borderBottom: '1px solid var(--border-default)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: '12px'
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '3px' }}>
                    <span className="v-dot" style={{ width: '9px', height: '9px', background: comp.dotColor }} />
                    <h2 style={{ fontSize: '1.02rem', fontWeight: 700, margin: 0 }}>{comp.name}</h2>
                  </div>
                  <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
                    {comp.subtitle}
                  </p>
                </div>

                <button
                  type="button"
                  className="v-btn v-btn-ghost v-btn-sm"
                  onClick={() => handleCompanyEditaisClick(comp.name)}
                >
                  <span>Ver todos ({comp.opps.length})</span>
                  <ArrowRight size={13} />
                </button>
              </div>

              {/* Catálogo de Serviços Clicáveis */}
              <div
                style={{
                  padding: '14px 20px',
                  borderBottom: '1px solid var(--border-default)',
                  background: 'var(--bg-subtle)'
                }}
              >
                <div style={{ fontSize: '0.69rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)', marginBottom: '8px' }}>
                  Escopos monitorados
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {comp.services.map((srv) => {
                    const count = countByService(comp.opps, srv);
                    return (
                      <button
                        key={srv.id}
                        type="button"
                        onClick={() => handleServiceClick(comp.name, srv.name)}
                        className={`v-tag ${count > 0 ? comp.tagClass : ''}`}
                        style={{
                          cursor: 'pointer',
                          padding: '4px 9px',
                          fontSize: '0.74rem'
                        }}
                        title={srv.technicalDescription}
                      >
                        <span>{srv.name}</span>
                        <span className="tabular" style={{ opacity: count > 0 ? 1 : 0.6, fontWeight: 700 }}>
                          {count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Lista Limpa de Editais */}
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {topEditais.length === 0 ? (
                  <div className="v-empty" style={{ padding: '32px 20px' }}>
                    <span style={{ fontSize: '0.84rem' }}>Nenhum edital aberto encontrado com o filtro atual.</span>
                  </div>
                ) : (
                  topEditais.map((opp, idx) => {
                    const participating = isParticipating(opp);
                    return (
                      <div
                        key={opp.id}
                        onClick={() => setSelectedDetailId(opp.id)}
                        style={{
                          padding: '14px 20px',
                          borderBottom: idx === topEditais.length - 1 ? 'none' : '1px solid var(--border-default)',
                          cursor: 'pointer',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '7px',
                          background: participating ? 'var(--status-success-bg)' : 'transparent',
                          transition: 'background-color 140ms ease'
                        }}
                        onMouseEnter={(e) => {
                          if (!participating) e.currentTarget.style.background = 'var(--bg-hover)';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.background = participating ? 'var(--status-success-bg)' : 'transparent';
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <span className="mono" style={{ fontSize: '0.76rem', fontWeight: 700, color: 'var(--text-primary)' }}>
                              #{opp.number}
                            </span>
                            <span className="v-tag">{opp.portal}</span>
                            <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '240px' }}>
                              {opp.client}
                            </span>
                          </div>

                          <span
                            className="tabular"
                            style={{
                              fontSize: '0.75rem',
                              fontWeight: opp.daysLeft <= 3 ? 700 : 500,
                              color: opp.daysLeft <= 3 ? 'var(--status-danger)' : 'var(--text-muted)',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            <Clock size={12} strokeWidth={1.75} />
                            {opp.endDate} ({opp.daysLeft === 0 ? 'hoje' : `${opp.daysLeft}d`})
                          </span>
                        </div>

                        <div style={{ fontSize: '0.83rem', color: 'var(--text-primary)', fontWeight: 500, lineHeight: 1.42 }}>
                          {(opp.object || '').length > 155 ? `${opp.object.slice(0, 155)}...` : opp.object}
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '2px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                            <span>{opp.primaryService}</span>
                            <span>•</span>
                            <span className="tabular" style={{ fontWeight: 600, color: 'var(--text-secondary)' }}>
                              {opp.estimatedValue || 'Ver no edital'}
                            </span>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }} onClick={(e) => e.stopPropagation()}>
                            {canDecide ? (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => handleToggleConcorrer(e, opp)}
                                  className={`v-btn v-btn-sm ${participating ? 'v-btn-success-solid' : 'v-btn-secondary'}`}
                                >
                                  <CheckCircle2 size={12} strokeWidth={1.9} />
                                  <span>{participating ? 'Concorrendo' : 'Concorrer'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleDiscardOpportunity(e, opp)}
                                  className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                                  title="Descartar edital (ocultar das buscas)"
                                >
                                  <XCircle size={14} strokeWidth={1.75} />
                                </button>
                              </>
                            ) : participating ? (
                              <span className="v-tag v-tag-success">Concorrendo</span>
                            ) : null}

                            {opp.url && (
                              <a
                                href={opp.url}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="v-btn v-btn-ghost v-btn-sm"
                                title="Abrir edital no portal oficial"
                              >
                                <ExternalLink size={12} strokeWidth={1.8} />
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>

      {canCreate && (
        <PncpIntegrationModal
          isOpen={isPncpModalOpen}
          onClose={() => setIsPncpModalOpen(false)}
          onSuccess={() => reloadData()}
        />
      )}

      <OpportunityDetailModal
        opportunityId={selectedDetailId}
        isOpen={Boolean(selectedDetailId)}
        onClose={() => setSelectedDetailId(null)}
        onUpdated={() => reloadData()}
        permissions={permissions}
      />

      <MorningDigestModal
        isOpen={isDigestModalOpen}
        onClose={() => setIsDigestModalOpen(false)}
        opportunities={scopedOpportunities}
        companyScope={effectiveScope}
      />

      {qualificationV2Enabled && (
        <TaxonomyManagerModal
          isOpen={isTaxonomyModalOpen}
          onClose={() => setIsTaxonomyModalOpen(false)}
        />
      )}
    </div>
  );
}
