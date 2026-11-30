import React, { useState, useEffect, useMemo } from 'react';
import {
  Briefcase,
  Building2,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  X,
  Lock,
  Layers,
  Send
} from 'lucide-react';
import {
  privateProcurementService,
  PRIVATE_SUPPLIER_STATUS_META,
  PRIVATE_INVITE_STATUS_META,
  PRIVATE_SEGMENT_META,
  V2_PRIVATE_UPDATED_EVENT
} from '../services/v2/privateProcurementService';
import { BRAZIL_STATES } from '../utils/brazilStates';
import { EventBus } from '../services/eventBus';

function formatCurrency(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) return 'Não informado';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val);
}

function formatDateBr(iso) {
  if (!iso) return 'Sem prazo';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

const COMPANY_LABELS = {
  'excelencia-ambiental': 'Excelência',
  'veeluen-solutions': 'Veeluen',
  ALL: 'Ambas'
};

export default function PrivateProcurementView({
  selectedCompanyScope = 'ALL',
  permissions = null,
  currentUser = null
}) {
  const lockedScope = permissions?.lockedCompanyScope || null;
  const effectiveCompany = lockedScope || selectedCompanyScope;
  const canManage = permissions ? permissions.canDecideOpportunities !== false : true;
  const actorName = currentUser?.name || 'Operador';

  const [subTab, setSubTab] = useState('accounts'); // accounts | invites | platforms
  const [snapshot, setSnapshot] = useState(() => privateProcurementService.getSnapshot());
  const [banner, setBanner] = useState(null);

  // Filtros — Alvos
  const [searchText, setSearchText] = useState('');
  const [segmentFilter, setSegmentFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [homologationFilter, setHomologationFilter] = useState('ALL');

  // Filtros — Convites
  const [inviteSearch, setInviteSearch] = useState('');
  const [inviteStatusFilter, setInviteStatusFilter] = useState('ALL');

  // Modais
  const [isNewTargetOpen, setIsNewTargetOpen] = useState(false);
  const [unitTarget, setUnitTarget] = useState(null);
  const [unitNameInput, setUnitNameInput] = useState('');
  const [isNewInviteOpen, setIsNewInviteOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);

  const [targetForm, setTargetForm] = useState({
    tradeName: '',
    economicGroup: '',
    segment: 'INDUSTRIA',
    priority: 'P2',
    uf: 'PE',
    units: '',
    platformId: '',
    channelConfirmed: false,
    officialSupplierUrl: '',
    excelencia: true,
    veeluen: true,
    notes: ''
  });

  const [inviteForm, setInviteForm] = useState({
    targetAccountId: '',
    buyerName: '',
    unitName: '',
    platformId: '',
    kind: 'CONVITE',
    externalRfqCode: '',
    companyId: 'ALL',
    title: '',
    object: '',
    deadlineAt: '',
    estimatedValue: '',
    notes: ''
  });

  const [importForm, setImportForm] = useState({
    targetAccountId: '',
    buyerName: '',
    rawMessage: '',
    consentConfirmed: false
  });

  useEffect(() => {
    const unsub = EventBus.subscribe(V2_PRIVATE_UPDATED_EVENT, (nextSnap) => {
      setSnapshot(nextSnap || privateProcurementService.getSnapshot());
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  const notify = (type, message) => {
    setBanner({ type, message });
    setTimeout(() => setBanner(null), 5000);
  };

  const platformsMap = useMemo(() => {
    const map = new Map();
    for (const p of snapshot.platforms) map.set(p.id, p);
    return map;
  }, [snapshot.platforms]);

  const scopedAccounts = useMemo(() => {
    return snapshot.accounts.filter((acc) => {
      if (effectiveCompany && effectiveCompany !== 'ALL') {
        if (Array.isArray(acc.companyIds) && acc.companyIds.length > 0 && !acc.companyIds.includes(effectiveCompany)) {
          return false;
        }
      }
      return true;
    });
  }, [snapshot.accounts, effectiveCompany]);

  const scopedInvitations = useMemo(() => {
    return snapshot.invitations.filter((inv) => {
      if (effectiveCompany && effectiveCompany !== 'ALL') {
        if (inv.companyId && inv.companyId !== 'ALL' && inv.companyId !== effectiveCompany) {
          return false;
        }
      }
      return true;
    });
  }, [snapshot.invitations, effectiveCompany]);

  const metrics = useMemo(() => {
    const homologatedCount = scopedAccounts.filter((a) => a.supplierStatus === 'homologado').length;
    const inHomologationCount = scopedAccounts.filter((a) =>
      ['cadastro_solicitado', 'documentos_enviados', 'homologacao_pendente', 'intervencao_necessaria'].includes(
        a.supplierStatus
      )
    ).length;
    const activeInvitesCount = scopedInvitations.filter(
      (i) => !['ganha', 'perdida', 'desistida'].includes(i.inviteStatus)
    ).length;

    return {
      totalTargets: scopedAccounts.length,
      homologatedCount,
      inHomologationCount,
      totalInvitations: scopedInvitations.length,
      activeInvitesCount
    };
  }, [scopedAccounts, scopedInvitations]);

  const filteredAccounts = useMemo(() => {
    return scopedAccounts.filter((acc) => {
      if (segmentFilter !== 'ALL' && acc.segment !== segmentFilter) return false;
      if (priorityFilter !== 'ALL' && acc.priority !== priorityFilter) return false;
      if (homologationFilter !== 'ALL' && acc.supplierStatus !== homologationFilter) return false;
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          (acc.tradeName || '').toLowerCase().includes(q) ||
          (acc.economicGroup || '').toLowerCase().includes(q) ||
          (acc.uf || '').toLowerCase().includes(q) ||
          (acc.units || []).some((u) => u.toLowerCase().includes(q)) ||
          (acc.notes || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedAccounts, segmentFilter, priorityFilter, homologationFilter, searchText]);

  const filteredInvitations = useMemo(() => {
    return scopedInvitations.filter((inv) => {
      if (inviteStatusFilter !== 'ALL' && inv.inviteStatus !== inviteStatusFilter) return false;
      if (inviteSearch.trim()) {
        const q = inviteSearch.trim().toLowerCase();
        return (
          (inv.buyerName || '').toLowerCase().includes(q) ||
          (inv.title || '').toLowerCase().includes(q) ||
          (inv.object || '').toLowerCase().includes(q) ||
          (inv.externalRfqCode || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedInvitations, inviteStatusFilter, inviteSearch]);

  const openNewInviteForAccount = (account) => {
    setInviteForm({
      targetAccountId: account?.id || '',
      buyerName: account?.tradeName || '',
      unitName: account?.units?.[0] || '',
      platformId: account?.platformId || '',
      kind: 'CONVITE',
      externalRfqCode: '',
      companyId:
        effectiveCompany !== 'ALL'
          ? effectiveCompany
          : account?.companyIds?.length === 1
            ? account.companyIds[0]
            : 'ALL',
      title: '',
      object: '',
      deadlineAt: '',
      estimatedValue: '',
      notes: ''
    });
    setIsNewInviteOpen(true);
  };

  const handleCreateTarget = (e) => {
    e.preventDefault();
    try {
      const companyIds = [];
      if (targetForm.excelencia) companyIds.push('excelencia-ambiental');
      if (targetForm.veeluen) companyIds.push('veeluen-solutions');

      const created = privateProcurementService.createTargetAccount(
        {
          tradeName: targetForm.tradeName,
          economicGroup: targetForm.economicGroup || targetForm.tradeName,
          segment: targetForm.segment,
          priority: targetForm.priority,
          uf: targetForm.uf,
          units: targetForm.units,
          platformId: targetForm.platformId || null,
          channelConfirmed: targetForm.channelConfirmed,
          officialSupplierUrl: targetForm.officialSupplierUrl,
          companyIds: companyIds.length > 0 ? companyIds : ['excelencia-ambiental', 'veeluen-solutions'],
          notes: targetForm.notes
        },
        actorName
      );
      setIsNewTargetOpen(false);
      setTargetForm({
        tradeName: '',
        economicGroup: '',
        segment: 'INDUSTRIA',
        priority: 'P2',
        uf: 'PE',
        units: '',
        platformId: '',
        channelConfirmed: false,
        officialSupplierUrl: '',
        excelencia: true,
        veeluen: true,
        notes: ''
      });
      notify('success', `Alvo privado "${created.tradeName}" catalogado para prospecção e homologação.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleUpdateHomologation = (accountId, nextStatus) => {
    try {
      const updated = privateProcurementService.updateHomologationStatus(accountId, nextStatus, {}, actorName);
      notify(
        'success',
        `Status de homologação de "${updated.tradeName}" atualizado para ${PRIVATE_SUPPLIER_STATUS_META[nextStatus]?.label || nextStatus}.`
      );
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleAddUnit = (e) => {
    e.preventDefault();
    if (!unitTarget) return;
    try {
      privateProcurementService.addTargetUnit(unitTarget.id, unitNameInput, actorName);
      notify('success', `Unidade "${unitNameInput.trim()}" vinculada a ${unitTarget.tradeName}.`);
      setUnitTarget(null);
      setUnitNameInput('');
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleCreateManualInvite = (e) => {
    e.preventDefault();
    try {
      const created = privateProcurementService.createManualInvite(
        {
          targetAccountId: inviteForm.targetAccountId || null,
          buyerName: inviteForm.buyerName,
          unitName: inviteForm.unitName,
          platformId: inviteForm.platformId || null,
          kind: inviteForm.kind,
          externalRfqCode: inviteForm.externalRfqCode,
          companyId: inviteForm.companyId,
          title: inviteForm.title || inviteForm.object.slice(0, 90),
          object: inviteForm.object,
          deadlineAt: inviteForm.deadlineAt || null,
          estimatedValue: inviteForm.estimatedValue,
          notes: inviteForm.notes
        },
        actorName
      );
      setIsNewInviteOpen(false);
      setSubTab('invites');
      notify('success', `Convite/cotação "${created.title}" registrado manualmente.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleImportAuthorized = (e) => {
    e.preventDefault();
    try {
      const created = privateProcurementService.importAuthorizedInviteMessage(
        {
          targetAccountId: importForm.targetAccountId || null,
          buyerName: importForm.buyerName,
          rawMessage: importForm.rawMessage,
          consentConfirmed: importForm.consentConfirmed
        },
        actorName
      );
      setIsImportModalOpen(false);
      setImportForm({ targetAccountId: '', buyerName: '', rawMessage: '', consentConfirmed: false });
      setSubTab('invites');
      notify('success', `Convite importado com consentimento expresso: "${created.title}".`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleUpdateInviteStage = (inviteId, nextStatus) => {
    try {
      const updated = privateProcurementService.updateInviteStage(inviteId, nextStatus, {}, actorName);
      notify(
        'success',
        `Etapa do convite "${updated.title}" atualizada para ${PRIVATE_INVITE_STATUS_META[nextStatus]?.label || nextStatus}.`
      );
    } catch (err) {
      notify('error', err.message);
    }
  };

  return (
    <div className="v-page">
      {banner && (
        <div className={`v-banner v-banner-${banner.type}`}>
          {banner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{banner.message}</span>
        </div>
      )}

      {/* Aviso Permanente de Segurança e Governança (V2 Seção 5) */}
      <div className="v-banner v-banner-info">
        <ShieldCheck size={16} />
        <span>
          <strong>Governança de Compras Privadas:</strong> empresas listadas em <em>Alvos &amp; Homologação</em> são contas de prospecção/cadastro — <strong>não são oportunidades confirmadas</strong>. É proibido login automatizado, contorno de CAPTCHA/MFA, envio automático de documentos, lances ou propostas em plataformas B2B privadas.
        </span>
      </div>

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Compras Privadas, Homologação &amp; Convites</h1>
          <p className="v-page-subtitle">
            Gestão separada de contas-alvo por grupo econômico/unidade, status de homologação de fornecedor e convites/cotações recebidos para Excelência Ambiental e Veeluen Solutions.
          </p>
        </div>

        <div className="v-actions">
          {canManage && (
            <>
              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => setIsImportModalOpen(true)}
                title="Importar dados mínimos de convite com consentimento expresso"
              >
                <Mail size={14} strokeWidth={1.8} />
                <span>Importar mensagem autorizada</span>
              </button>

              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => openNewInviteForAccount(null)}
              >
                <Send size={14} strokeWidth={1.8} />
                <span>Registrar convite manual</span>
              </button>

              <button
                type="button"
                className="v-btn v-btn-primary"
                onClick={() => setIsNewTargetOpen(true)}
              >
                <Plus size={15} strokeWidth={1.9} />
                <span>Novo alvo privado</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* 4 KPIs Separando Alvos/Homologação de Convites */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Contas-alvo catalogadas</span>
          <span className="v-kpi-value">{metrics.totalTargets}</span>
          <span className="v-kpi-sub">Prospecção e cadastro (não são editais)</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Fornecedores homologados</span>
          <span className="v-kpi-value">{metrics.homologatedCount}</span>
          <span className="v-kpi-sub">Separado de convites e cotações</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Em homologação / Intervenção</span>
          <span className="v-kpi-value">{metrics.inHomologationCount}</span>
          <span className="v-kpi-sub">Cadastro, documentos ou ação humana</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Convites &amp; cotações ativas</span>
          <span className="v-kpi-value">{metrics.activeInvitesCount}</span>
          <span className="v-kpi-sub">Total registrado: {metrics.totalInvitations}</span>
        </div>
      </div>

      {/* Sub-abas */}
      <div className="v-toolbar">
        <div className="v-segmented">
          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'accounts' ? 'active' : ''}`}
            onClick={() => setSubTab('accounts')}
          >
            <Building2 size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Alvos, Grupos &amp; Homologação ({scopedAccounts.length})
          </button>

          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'invites' ? 'active' : ''}`}
            onClick={() => setSubTab('invites')}
          >
            <Mail size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Convites &amp; Cotações ({scopedInvitations.length})
          </button>

          <button
            type="button"
            className={`v-segmented-btn ${subTab === 'platforms' ? 'active' : ''}`}
            onClick={() => setSubTab('platforms')}
          >
            <Layers size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Plataformas Privadas ({snapshot.platforms.length})
          </button>
        </div>

        {subTab === 'accounts' && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="v-search-field" style={{ maxWidth: '240px' }}>
              <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
              <input
                type="text"
                placeholder="Buscar empresa, grupo ou unidade..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>

            <select
              className="v-select v-select-inline"
              value={segmentFilter}
              onChange={(e) => setSegmentFilter(e.target.value)}
            >
              <option value="ALL">Todos segmentos</option>
              {Object.entries(PRIVATE_SEGMENT_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>

            <select
              className="v-select v-select-inline"
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
            >
              <option value="ALL">Todas prioridades</option>
              <option value="P1">P1 — Alta</option>
              <option value="P2">P2 — Média</option>
              <option value="P3">P3 — Exploratória</option>
            </select>

            <select
              className="v-select v-select-inline"
              value={homologationFilter}
              onChange={(e) => setHomologationFilter(e.target.value)}
            >
              <option value="ALL">Todos status de homologação</option>
              {Object.entries(PRIVATE_SUPPLIER_STATUS_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>
          </div>
        )}

        {subTab === 'invites' && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="v-search-field" style={{ maxWidth: '250px' }}>
              <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
              <input
                type="text"
                placeholder="Buscar comprador, RFQ ou objeto..."
                value={inviteSearch}
                onChange={(e) => setInviteSearch(e.target.value)}
              />
            </div>

            <select
              className="v-select v-select-inline"
              value={inviteStatusFilter}
              onChange={(e) => setInviteStatusFilter(e.target.value)}
            >
              <option value="ALL">Todas etapas do convite</option>
              {Object.entries(PRIVATE_INVITE_STATUS_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* ABA 1: ALVOS, GRUPOS & HOMOLOGAÇÃO */}
      {subTab === 'accounts' && (
        <div className="v-table-wrap">
          <div className="v-table-scroll">
            <table className="v-table">
              <thead>
                <tr>
                  <th>Alvo / Grupo Econômico</th>
                  <th>Segmento</th>
                  <th>Unidades</th>
                  <th>Canal / Plataforma</th>
                  <th>Empresas</th>
                  <th>Homologação (Fornecedor)</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                      Nenhuma conta-alvo encontrada com os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  filteredAccounts.map((acc) => {
                    const segMeta = PRIVATE_SEGMENT_META[acc.segment] || { label: acc.segment, tagClass: '' };
                    const statusMeta = PRIVATE_SUPPLIER_STATUS_META[acc.supplierStatus] || {
                      label: acc.supplierStatus,
                      tagClass: ''
                    };
                    const plat = acc.platformId ? platformsMap.get(acc.platformId) : null;

                    return (
                      <tr key={acc.id}>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>{acc.tradeName}</span>
                            <span className={`v-tag ${acc.priority === 'P1' ? 'v-tag-warning' : ''}`}>
                              {acc.priority}
                            </span>
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            {acc.economicGroup} • UF: {acc.uf || 'BR'}
                          </div>
                          {acc.notes && (
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-light)', marginTop: '3px', maxWidth: '260px' }}>
                              {acc.notes}
                            </div>
                          )}
                        </td>

                        <td>
                          <span className={`v-tag ${segMeta.tagClass}`}>{segMeta.label}</span>
                        </td>

                        <td style={{ maxWidth: '220px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                            {(acc.units || []).map((u) => (
                              <span key={u} className="v-tag" style={{ fontSize: '0.7rem' }}>
                                {u}
                              </span>
                            ))}
                            {canManage && (
                              <button
                                type="button"
                                className="v-btn v-btn-ghost"
                                style={{ padding: '2px 6px', fontSize: '0.7rem', height: 'auto' }}
                                onClick={() => {
                                  setUnitTarget(acc);
                                  setUnitNameInput('');
                                }}
                                title="Adicionar unidade ou planta"
                              >
                                + Unidade
                              </button>
                            )}
                          </div>
                        </td>

                        <td>
                          <div style={{ fontSize: '0.79rem', fontWeight: 500 }}>
                            {plat ? plat.name : 'Canal direto / a mapear'}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px', flexWrap: 'wrap' }}>
                            <span className={`v-tag ${acc.channelConfirmed ? 'v-tag-success' : 'v-tag-warning'}`}>
                              {acc.channelConfirmed ? 'Canal confirmado' : 'Canal a confirmar'}
                            </span>
                            {acc.officialSupplierUrl && (
                              <a
                                href={acc.officialSupplierUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="v-btn v-btn-ghost"
                                style={{ padding: '1px 5px', fontSize: '0.7rem', height: 'auto' }}
                                title="Abrir página oficial de fornecedores"
                              >
                                <ExternalLink size={11} />
                                <span>Portal</span>
                              </a>
                            )}
                          </div>
                        </td>

                        <td>
                          <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            {(acc.companyIds || []).map((cid) => (
                              <span
                                key={cid}
                                className="v-tag"
                                style={{
                                  fontSize: '0.7rem',
                                  borderLeft: `3px solid ${
                                    cid === 'excelencia-ambiental'
                                      ? 'var(--company-excelencia)'
                                      : 'var(--company-veeluen)'
                                  }`
                                }}
                              >
                                {COMPANY_LABELS[cid] || cid}
                              </span>
                            ))}
                          </div>
                        </td>

                        <td>
                          {canManage ? (
                            <select
                              className="v-select v-select-inline"
                              value={acc.supplierStatus}
                              onChange={(e) => handleUpdateHomologation(acc.id, e.target.value)}
                              aria-label={`Status de homologação de ${acc.tradeName}`}
                            >
                              {Object.entries(PRIVATE_SUPPLIER_STATUS_META).map(([key, meta]) => (
                                <option key={key} value={key}>{meta.label}</option>
                              ))}
                            </select>
                          ) : (
                            <span className={`v-tag ${statusMeta.tagClass}`}>{statusMeta.label}</span>
                          )}
                        </td>

                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {canManage && (
                            <button
                              type="button"
                              className="v-btn v-btn-secondary v-btn-sm"
                              onClick={() => openNewInviteForAccount(acc)}
                              title="Registrar convite ou cotação real recebida deste comprador"
                            >
                              <Send size={12} />
                              <span>Registrar convite</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA 2: CONVITES & COTAÇÕES (SEPARADO DE HOMOLOGAÇÃO) */}
      {subTab === 'invites' && (
        <div className="v-table-wrap">
          <div className="v-table-scroll">
            <table className="v-table">
              <thead>
                <tr>
                  <th>Comprador / Unidade</th>
                  <th>Tipo / Código</th>
                  <th>Objeto &amp; Aderência</th>
                  <th>Prazo / Valor</th>
                  <th>Origem &amp; Consentimento</th>
                  <th>Etapa do Convite</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvitations.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--text-muted)' }}>
                      <Briefcase size={22} style={{ opacity: 0.5, marginBottom: '8px' }} />
                      <div>Nenhum convite ou cotação privada registrada ainda.</div>
                      <div style={{ fontSize: '0.78rem', marginTop: '5px' }}>
                        A base inicia limpa (zero convites fictícios). Use <strong>Registrar convite manual</strong> ou <strong>Importar mensagem autorizada</strong> ao receber uma RFQ real.
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredInvitations.map((inv) => {
                    const invMeta = PRIVATE_INVITE_STATUS_META[inv.inviteStatus] || {
                      label: inv.inviteStatus,
                      tagClass: ''
                    };
                    const plat = inv.platformId ? platformsMap.get(inv.platformId) : null;
                    const displayVal = inv.proposedValue || inv.estimatedValue;

                    return (
                      <tr key={inv.id}>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.83rem' }}>{inv.buyerName}</div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            {inv.unitName ? `${inv.unitName} • ` : ''}
                            {plat ? plat.name : 'Canal direto'}
                          </div>
                        </td>

                        <td>
                          <span className="v-tag v-tag-info">{inv.kind}</span>
                          {inv.externalRfqCode && (
                            <div className="mono" style={{ fontSize: '0.72rem', marginTop: '3px' }}>
                              {inv.externalRfqCode}
                            </div>
                          )}
                        </td>

                        <td style={{ maxWidth: '330px' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.81rem' }}>{inv.title}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {inv.object}
                          </div>
                          <div style={{ marginTop: '4px' }}>
                            <span className="v-tag" style={{ fontSize: '0.7rem' }}>
                              Empresa: {COMPANY_LABELS[inv.companyId] || inv.companyId}
                            </span>
                          </div>
                        </td>

                        <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                          <div>Prazo: {formatDateBr(inv.deadlineAt)}</div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {formatCurrency(displayVal)}
                          </div>
                        </td>

                        <td>
                          <span className={`v-tag ${inv.importSource === 'authorized_email_import' ? 'v-tag-success' : ''}`}>
                            {inv.importSource === 'authorized_email_import' ? 'Importação autorizada' : 'Cadastro manual'}
                          </span>
                          <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: '3px' }}>
                            Por {inv.consentActor || inv.ownerName}
                            {inv.senderDomain ? ` • @${inv.senderDomain}` : ''}
                          </div>
                        </td>

                        <td>
                          {canManage ? (
                            <select
                              className="v-select v-select-inline"
                              value={inv.inviteStatus}
                              onChange={(e) => handleUpdateInviteStage(inv.id, e.target.value)}
                              aria-label={`Etapa do convite ${inv.title}`}
                            >
                              {Object.entries(PRIVATE_INVITE_STATUS_META).map(([key, meta]) => (
                                <option key={key} value={key}>{meta.label}</option>
                              ))}
                            </select>
                          ) : (
                            <span className={`v-tag ${invMeta.tagClass}`}>{invMeta.label}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABA 3: PLATAFORMAS PRIVADAS B2B */}
      {subTab === 'platforms' && (
        <div className="v-table-wrap">
          <div className="v-table-scroll">
            <table className="v-table">
              <thead>
                <tr>
                  <th>Plataforma B2B</th>
                  <th>Domínio</th>
                  <th>Prioridade</th>
                  <th>Status Operacional</th>
                  <th>Referências de Compradores</th>
                  <th>Política de Acesso</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.platforms.map((plat) => (
                  <tr key={plat.id}>
                    <td style={{ fontWeight: 600, fontSize: '0.84rem' }}>{plat.name}</td>
                    <td className="mono" style={{ fontSize: '0.77rem' }}>{plat.entryDomain}</td>
                    <td>
                      <span className={`v-tag ${plat.priority === 'P1' ? 'v-tag-warning' : ''}`}>
                        {plat.priority}
                      </span>
                    </td>
                    <td>
                      <span className={`v-tag ${plat.status === 'disponivel_manualmente' ? 'v-tag-info' : 'v-tag-warning'}`}>
                        {plat.status === 'disponivel_manualmente' ? 'Disponível manualmente' : 'A validar'}
                      </span>
                    </td>
                    <td style={{ fontSize: '0.77rem', color: 'var(--text-muted)' }}>
                      {plat.buyerReferences && plat.buyerReferences.length > 0
                        ? plat.buyerReferences.join(', ')
                        : 'Confirmar por comprador'}
                    </td>
                    <td>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <span className="v-tag v-tag-danger" style={{ width: 'fit-content' }}>
                          <Lock size={11} style={{ marginRight: '4px' }} />
                          Sem automação restrita
                        </span>
                        <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                          {plat.treatmentNotes}
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: NOVO ALVO PRIVADO */}
      {isNewTargetOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsNewTargetOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Cadastrar Alvo Privado / Grupo Econômico</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsNewTargetOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateTarget} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Empresa-alvo *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="Ex: Usina São José"
                    value={targetForm.tradeName}
                    onChange={(e) => setTargetForm({ ...targetForm, tradeName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Grupo Econômico</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Grupo Cavalcanti Petribu"
                    value={targetForm.economicGroup}
                    onChange={(e) => setTargetForm({ ...targetForm, economicGroup: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 85px', gap: '10px' }}>
                <div>
                  <label className="v-label">Segmento</label>
                  <select
                    className="v-select"
                    value={targetForm.segment}
                    onChange={(e) => setTargetForm({ ...targetForm, segment: e.target.value })}
                  >
                    {Object.entries(PRIVATE_SEGMENT_META).map(([key, meta]) => (
                      <option key={key} value={key}>{meta.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">Prioridade</label>
                  <select
                    className="v-select"
                    value={targetForm.priority}
                    onChange={(e) => setTargetForm({ ...targetForm, priority: e.target.value })}
                  >
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">UF</label>
                  <select
                    className="v-select"
                    value={targetForm.uf}
                    onChange={(e) => setTargetForm({ ...targetForm, uf: e.target.value })}
                  >
                    <option value="BR">BR</option>
                    {BRAZIL_STATES.map((s) => (
                      <option key={s.uf} value={s.uf}>{s.uf}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="v-label">Unidades / Plantas (separadas por vírgula)</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: Suape (PE), Camaçari (BA)"
                  value={targetForm.units}
                  onChange={(e) => setTargetForm({ ...targetForm, units: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Plataforma B2B candidata</label>
                  <select
                    className="v-select"
                    value={targetForm.platformId}
                    onChange={(e) => setTargetForm({ ...targetForm, platformId: e.target.value })}
                  >
                    <option value="">Canal direto / a confirmar</option>
                    {snapshot.platforms.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">URL oficial de fornecedores (opcional)</label>
                  <input
                    type="url"
                    className="v-input"
                    placeholder="https://..."
                    value={targetForm.officialSupplierUrl}
                    onChange={(e) => setTargetForm({ ...targetForm, officialSupplierUrl: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '0.82rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={targetForm.excelencia}
                    onChange={(e) => setTargetForm({ ...targetForm, excelencia: e.target.checked })}
                  />
                  Excelência Ambiental
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={targetForm.veeluen}
                    onChange={(e) => setTargetForm({ ...targetForm, veeluen: e.target.checked })}
                  />
                  Veeluen Solutions
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={targetForm.channelConfirmed}
                    onChange={(e) => setTargetForm({ ...targetForm, channelConfirmed: e.target.checked })}
                  />
                  Canal confirmado com o comprador
                </label>
              </div>

              <div>
                <label className="v-label">Observações</label>
                <textarea
                  rows={2}
                  className="v-input"
                  placeholder="Requisitos de homologação, contato comercial ou próximo passo..."
                  value={targetForm.notes}
                  onChange={(e) => setTargetForm({ ...targetForm, notes: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsNewTargetOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Salvar alvo privado
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: ADICIONAR UNIDADE */}
      {unitTarget && (
        <div className="v-modal-backdrop" onClick={() => setUnitTarget(null)}>
          <div className="v-modal-card" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1rem', margin: 0 }}>Adicionar unidade — {unitTarget.tradeName}</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setUnitTarget(null)}>
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleAddUnit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label className="v-label">Nome da planta / unidade / concessão *</label>
                <input
                  type="text"
                  required
                  autoFocus
                  className="v-input"
                  placeholder="Ex: Planta Cabo de Santo Agostinho (PE)"
                  value={unitNameInput}
                  onChange={(e) => setUnitNameInput(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setUnitTarget(null)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Adicionar unidade
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: REGISTRAR CONVITE MANUAL */}
      {isNewInviteOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsNewInviteOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Registrar Convite ou Cotação Privada (Manual)</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsNewInviteOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateManualInvite} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Comprador *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="Ex: Gerdau Açonorte"
                    value={inviteForm.buyerName}
                    onChange={(e) => setInviteForm({ ...inviteForm, buyerName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Unidade / Planta</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Recife (PE)"
                    value={inviteForm.unitName}
                    onChange={(e) => setInviteForm({ ...inviteForm, unitName: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Tipo</label>
                  <select
                    className="v-select"
                    value={inviteForm.kind}
                    onChange={(e) => setInviteForm({ ...inviteForm, kind: e.target.value })}
                  >
                    <option value="CONVITE">Convite</option>
                    <option value="COTACAO">Cotação / RFQ</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">Código RFQ / Evento</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: RFQ-2026-0142"
                    value={inviteForm.externalRfqCode}
                    onChange={(e) => setInviteForm({ ...inviteForm, externalRfqCode: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Plataforma</label>
                  <select
                    className="v-select"
                    value={inviteForm.platformId}
                    onChange={(e) => setInviteForm({ ...inviteForm, platformId: e.target.value })}
                  >
                    <option value="">Canal direto / e-mail</option>
                    {snapshot.platforms.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="v-label">Título resumido</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: Monitoramento de emissões atmosféricas em caldeiras"
                  value={inviteForm.title}
                  onChange={(e) => setInviteForm({ ...inviteForm, title: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Objeto / Escopo do convite *</label>
                <textarea
                  rows={2}
                  required
                  className="v-input"
                  placeholder="Descreva o escopo real solicitado pelo comprador..."
                  value={inviteForm.object}
                  onChange={(e) => setInviteForm({ ...inviteForm, object: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Empresa aderente</label>
                  <select
                    className="v-select"
                    value={inviteForm.companyId}
                    onChange={(e) => setInviteForm({ ...inviteForm, companyId: e.target.value })}
                  >
                    <option value="ALL">Ambas</option>
                    <option value="excelencia-ambiental">Excelência Ambiental</option>
                    <option value="veeluen-solutions">Veeluen Solutions</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">Prazo de resposta</label>
                  <input
                    type="date"
                    className="v-input"
                    value={inviteForm.deadlineAt}
                    onChange={(e) => setInviteForm({ ...inviteForm, deadlineAt: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Valor estimado (opcional)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Deixe vazio se desconhecido"
                    value={inviteForm.estimatedValue}
                    onChange={(e) => setInviteForm({ ...inviteForm, estimatedValue: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsNewInviteOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Registrar convite
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: IMPORTAR MENSAGEM AUTORIZADA (COM CONSENTIMENTO EXPRESSO) */}
      {isImportModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsImportModalOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Importar Mensagem de Convite Autorizada</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsImportModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="v-banner v-banner-info" style={{ marginBottom: '12px' }}>
              <Lock size={15} />
              <span style={{ fontSize: '0.77rem' }}>
                <strong>Escopo mínimo e privacidade:</strong> extraímos apenas domínio do remetente, assunto, código RFQ, prazo, plataforma e resumo do objeto. Linhas contendo senhas, tokens, cookies ou segredos são removidas automaticamente antes de gravar.
              </span>
            </div>

            <form onSubmit={handleImportAuthorized} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Vincular a alvo catalogado (opcional)</label>
                  <select
                    className="v-select"
                    value={importForm.targetAccountId}
                    onChange={(e) => {
                      const acc = snapshot.accounts.find((a) => a.id === e.target.value);
                      setImportForm({
                        ...importForm,
                        targetAccountId: e.target.value,
                        buyerName: acc ? acc.tradeName : importForm.buyerName
                      });
                    }}
                  >
                    <option value="">Selecionar alvo...</option>
                    {snapshot.accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.tradeName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">Comprador</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Braskem, BRK Ambiental..."
                    value={importForm.buyerName}
                    onChange={(e) => setImportForm({ ...importForm, buyerName: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Conteúdo do e-mail / notificação de convite *</label>
                <textarea
                  rows={5}
                  required
                  className="v-input"
                  placeholder="Cole aqui o texto do convite autorizado (ex.: De:, Assunto:, código RFQ, prazo e escopo do serviço)..."
                  value={importForm.rawMessage}
                  onChange={(e) => setImportForm({ ...importForm, rawMessage: e.target.value })}
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px',
                  fontSize: '0.8rem',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-subtle)',
                  cursor: 'pointer'
                }}
              >
                <input
                  type="checkbox"
                  checked={importForm.consentConfirmed}
                  onChange={(e) => setImportForm({ ...importForm, consentConfirmed: e.target.checked })}
                  style={{ marginTop: '2px' }}
                />
                <span>
                  Confirmo consentimento expresso para importar <strong>somente os campos mínimos</strong> deste convite de cotação, sem armazenar credenciais de acesso e sem executar ações automatizadas no portal do comprador.
                </span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsImportModalOpen(false)}>
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="v-btn v-btn-primary"
                  disabled={!importForm.consentConfirmed || importForm.rawMessage.trim().length < 15}
                >
                  Extrair e importar convite
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
