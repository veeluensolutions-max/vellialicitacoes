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
  Send,
  FileEdit,
  Upload,
  MessageSquarePlus,
  Eye,
  ArrowUpRight
} from 'lucide-react';
import {
  privateProcurementService,
  parseAuthorizedInviteMessage,
  PRIVATE_SUPPLIER_STATUS_META,
  PRIVATE_INVITE_STATUS_META,
  PRIVATE_PLATFORM_STATUS_META,
  PRIVATE_SEGMENT_META,
  MAX_AUTHORIZED_EMAIL_BYTES,
  V2_PRIVATE_UPDATED_EVENT
} from '../services/v2/privateProcurementService';
import { taxonomyService } from '../services/v2/taxonomyService';
import { commercialPipelineService } from '../services/v2/commercialPipelineService';
import { isFeatureEnabled } from '../config/featureFlags';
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

function getTodayIsoDate() {
  return new Date().toISOString().slice(0, 10);
}

const COMPANY_LABELS = {
  'excelencia-ambiental': 'Excelência',
  'veeluen-solutions': 'Veeluen',
  ALL: 'Ambas'
};

const COMPANY_ENTRIES = [
  { id: 'excelencia-ambiental', short: 'Excelência', color: 'var(--company-excelencia)' },
  { id: 'veeluen-solutions', short: 'Veeluen', color: 'var(--company-veeluen)' }
];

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

  const taxonomyServices = useMemo(() => taxonomyService.listServices({ onlyEnabled: true }), []);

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
  const [detailTargetId, setDetailTargetId] = useState(null);
  const [detailForm, setDetailForm] = useState(null);
  const [contactForm, setContactForm] = useState(() => ({
    date: getTodayIsoDate(),
    channel: 'E-mail',
    contactName: '',
    summary: '',
    nextAction: ''
  }));

  const [isNewInviteOpen, setIsNewInviteOpen] = useState(false);
  const [editingInvite, setEditingInvite] = useState(null);
  const [editInviteForm, setEditInviteForm] = useState(null);

  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importPreview, setImportPreview] = useState(null);

  const [isNewPlatformOpen, setIsNewPlatformOpen] = useState(false);
  const [platformForm, setPlatformForm] = useState({
    name: '',
    entryDomain: '',
    priority: 'P2',
    status: 'a_validar',
    buyerReferences: '',
    treatmentNotes: 'Acesso humano obrigatório; proibido login automatizado ou envio automático de propostas.'
  });

  const [targetForm, setTargetForm] = useState({
    tradeName: '',
    legalName: '',
    cnpj: '',
    economicGroup: '',
    segment: 'INDUSTRIA',
    priority: 'P2',
    city: '',
    uf: 'PE',
    units: '',
    platformId: '',
    channelConfirmed: false,
    officialSiteUrl: '',
    officialSupplierUrl: '',
    commercialOwner: '',
    nextAction: '',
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
    unitName: '',
    rawMessage: '',
    isEml: false,
    fileName: '',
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
    setTimeout(() => setBanner(null), 5500);
  };

  const platformsMap = useMemo(() => {
    const map = new Map();
    for (const p of snapshot.platforms) map.set(p.id, p);
    return map;
  }, [snapshot.platforms]);

  const accountsCountByPlatform = useMemo(() => {
    const map = new Map();
    for (const acc of snapshot.accounts) {
      if (acc.platformId) {
        map.set(acc.platformId, (map.get(acc.platformId) || 0) + 1);
      }
    }
    return map;
  }, [snapshot.accounts]);

  const detailAccount = useMemo(
    () => (detailTargetId ? snapshot.accounts.find((a) => a.id === detailTargetId) || null : null),
    [detailTargetId, snapshot.accounts]
  );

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
    const resolveSt = (acc) =>
      effectiveCompany && effectiveCompany !== 'ALL'
        ? privateProcurementService.getAccountHomologationStatus(acc, effectiveCompany)
        : acc.supplierStatus;

    const homologatedCount = scopedAccounts.filter((a) => resolveSt(a) === 'homologado').length;
    const homologatedExcelencia = scopedAccounts.filter(
      (a) => privateProcurementService.getAccountHomologationStatus(a, 'excelencia-ambiental') === 'homologado'
    ).length;
    const homologatedVeeluen = scopedAccounts.filter(
      (a) => privateProcurementService.getAccountHomologationStatus(a, 'veeluen-solutions') === 'homologado'
    ).length;
    const inHomologationCount = scopedAccounts.filter((a) =>
      ['cadastro_solicitado', 'documentos_enviados', 'homologacao_pendente', 'intervencao_necessaria'].includes(
        resolveSt(a)
      )
    ).length;
    const activeInvitesCount = scopedInvitations.filter(
      (i) => !['ganha', 'perdida', 'desistida'].includes(i.inviteStatus)
    ).length;

    return {
      totalTargets: scopedAccounts.length,
      homologatedCount,
      homologatedExcelencia,
      homologatedVeeluen,
      inHomologationCount,
      totalInvitations: scopedInvitations.length,
      activeInvitesCount
    };
  }, [scopedAccounts, scopedInvitations, effectiveCompany]);

  const filteredAccounts = useMemo(() => {
    return scopedAccounts.filter((acc) => {
      if (segmentFilter !== 'ALL' && acc.segment !== segmentFilter) return false;
      if (priorityFilter !== 'ALL' && acc.priority !== priorityFilter) return false;
      if (homologationFilter !== 'ALL') {
        if (effectiveCompany && effectiveCompany !== 'ALL') {
          if (privateProcurementService.getAccountHomologationStatus(acc, effectiveCompany) !== homologationFilter) {
            return false;
          }
        } else {
          const stEx = privateProcurementService.getAccountHomologationStatus(acc, 'excelencia-ambiental');
          const stVe = privateProcurementService.getAccountHomologationStatus(acc, 'veeluen-solutions');
          if (acc.supplierStatus !== homologationFilter && stEx !== homologationFilter && stVe !== homologationFilter) {
            return false;
          }
        }
      }
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          (acc.tradeName || '').toLowerCase().includes(q) ||
          (acc.legalName || '').toLowerCase().includes(q) ||
          (acc.cnpj || '').toLowerCase().includes(q) ||
          (acc.economicGroup || '').toLowerCase().includes(q) ||
          (acc.city || '').toLowerCase().includes(q) ||
          (acc.uf || '').toLowerCase().includes(q) ||
          (acc.commercialOwner || '').toLowerCase().includes(q) ||
          (acc.units || []).some((u) => u.toLowerCase().includes(q)) ||
          (acc.notes || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [scopedAccounts, segmentFilter, priorityFilter, homologationFilter, searchText, effectiveCompany]);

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

  const openTargetDetail = (acc) => {
    setDetailTargetId(acc.id);
    setDetailForm({
      tradeName: acc.tradeName || '',
      legalName: acc.legalName || acc.tradeName || '',
      cnpj: acc.cnpj || '',
      economicGroup: acc.economicGroup || '',
      segment: acc.segment || 'INDUSTRIA',
      priority: acc.priority || 'P2',
      city: acc.city || '',
      uf: acc.uf || 'PE',
      platformId: acc.platformId || '',
      channelConfirmed: Boolean(acc.channelConfirmed),
      officialSiteUrl: acc.officialSiteUrl || '',
      officialSupplierUrl: acc.officialSupplierUrl || '',
      commercialOwner: acc.commercialOwner || '',
      nextAction: acc.nextAction || '',
      serviceIds: [...(acc.serviceIds || [])],
      excelencia: (acc.companyIds || []).includes('excelencia-ambiental'),
      veeluen: (acc.companyIds || []).includes('veeluen-solutions'),
      notes: acc.notes || ''
    });
    setContactForm({
      date: getTodayIsoDate(),
      channel: 'E-mail',
      contactName: '',
      summary: '',
      nextAction: ''
    });
  };

  const handleSaveTargetDetail = (e) => {
    e.preventDefault();
    if (!detailTargetId || !detailForm) return;
    try {
      const companyIds = [];
      if (detailForm.excelencia) companyIds.push('excelencia-ambiental');
      if (detailForm.veeluen) companyIds.push('veeluen-solutions');

      const updated = privateProcurementService.updateTargetAccount(
        detailTargetId,
        {
          tradeName: detailForm.tradeName,
          legalName: detailForm.legalName,
          cnpj: detailForm.cnpj,
          economicGroup: detailForm.economicGroup,
          segment: detailForm.segment,
          priority: detailForm.priority,
          city: detailForm.city,
          uf: detailForm.uf,
          platformId: detailForm.platformId || null,
          channelConfirmed: detailForm.channelConfirmed,
          officialSiteUrl: detailForm.officialSiteUrl,
          officialSupplierUrl: detailForm.officialSupplierUrl,
          commercialOwner: detailForm.commercialOwner,
          nextAction: detailForm.nextAction,
          serviceIds: detailForm.serviceIds,
          companyIds: companyIds.length > 0 ? companyIds : ['excelencia-ambiental', 'veeluen-solutions'],
          notes: detailForm.notes
        },
        actorName
      );
      notify('success', `Ficha comercial de "${updated.tradeName}" atualizada.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleAddContact = (e) => {
    e.preventDefault();
    if (!detailTargetId) return;
    try {
      const updated = privateProcurementService.addContactHistory(detailTargetId, contactForm, actorName);
      setContactForm({
        date: new Date().toISOString().slice(0, 10),
        channel: 'E-mail',
        contactName: '',
        summary: '',
        nextAction: ''
      });
      if (contactForm.nextAction && detailForm) {
        setDetailForm((prev) => ({ ...prev, nextAction: contactForm.nextAction }));
      }
      notify('success', `Contato registrado no histórico de "${updated.tradeName}".`);
    } catch (err) {
      notify('error', err.message);
    }
  };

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

  const openEditInvite = (inv) => {
    setEditingInvite(inv);
    setEditInviteForm({
      inviteStatus: inv.inviteStatus,
      estimatedValue: inv.estimatedValue ? String(inv.estimatedValue).replace('.', ',') : '',
      proposedValue: inv.proposedValue ? String(inv.proposedValue).replace('.', ',') : '',
      deadlineAt: inv.deadlineAt ? String(inv.deadlineAt).slice(0, 10) : '',
      ownerName: inv.ownerName || actorName,
      nextAction: inv.nextAction || '',
      notes: inv.notes || ''
    });
  };

  const handleSaveEditInvite = (e) => {
    e.preventDefault();
    if (!editingInvite || !editInviteForm) return;
    try {
      const updated = privateProcurementService.updateInviteStage(
        editingInvite.id,
        editInviteForm.inviteStatus,
        {
          estimatedValue: editInviteForm.estimatedValue,
          proposedValue: editInviteForm.proposedValue,
          deadlineAt: editInviteForm.deadlineAt || null,
          ownerName: editInviteForm.ownerName,
          nextAction: editInviteForm.nextAction,
          notes: editInviteForm.notes
        },
        actorName
      );
      setEditingInvite(null);
      setEditInviteForm(null);
      notify('success', `Convite/cotação "${updated.title}" atualizado.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleSendInviteToPipeline = (inv) => {
    try {
      const companyId =
        inv.companyId && inv.companyId !== 'ALL'
          ? inv.companyId
          : effectiveCompany !== 'ALL'
            ? effectiveCompany
            : 'excelencia-ambiental';
      commercialPipelineService.upsertFromEntity(
        {
          entityKind: inv.kind === 'COTACAO' ? 'COTACAO' : 'CONVITE',
          entityId: inv.id,
          canonicalKey: `private:${inv.id}`,
          companyId,
          title: inv.title,
          buyerName: inv.buyerName,
          serviceIds: inv.serviceIds || [],
          sourceId: inv.platformId || 'manual',
          proposedValue: inv.proposedValue || inv.estimatedValue || null,
          ownerName: inv.ownerName || actorName,
          nextAction: inv.nextAction || 'Preparar proposta técnica e comercial privada.'
        },
        actorName
      );
      notify('success', `Convite "${inv.title}" enviado para o Funil Comercial (${COMPANY_LABELS[companyId] || companyId}).`);
    } catch (err) {
      notify('error', err.message);
    }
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
          legalName: targetForm.legalName || targetForm.tradeName,
          cnpj: targetForm.cnpj,
          economicGroup: targetForm.economicGroup || targetForm.tradeName,
          segment: targetForm.segment,
          priority: targetForm.priority,
          city: targetForm.city,
          uf: targetForm.uf,
          units: targetForm.units,
          platformId: targetForm.platformId || null,
          channelConfirmed: targetForm.channelConfirmed,
          officialSiteUrl: targetForm.officialSiteUrl,
          officialSupplierUrl: targetForm.officialSupplierUrl,
          commercialOwner: targetForm.commercialOwner,
          nextAction: targetForm.nextAction,
          companyIds: companyIds.length > 0 ? companyIds : ['excelencia-ambiental', 'veeluen-solutions'],
          notes: targetForm.notes
        },
        actorName
      );
      setIsNewTargetOpen(false);
      setTargetForm({
        tradeName: '',
        legalName: '',
        cnpj: '',
        economicGroup: '',
        segment: 'INDUSTRIA',
        priority: 'P2',
        city: '',
        uf: 'PE',
        units: '',
        platformId: '',
        channelConfirmed: false,
        officialSiteUrl: '',
        officialSupplierUrl: '',
        commercialOwner: '',
        nextAction: '',
        excelencia: true,
        veeluen: true,
        notes: ''
      });
      notify('success', `Alvo privado "${created.tradeName}" catalogado para prospecção e homologação.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleUpdateCompanyHomologation = (accountId, companyId, nextStatus) => {
    try {
      const updated = privateProcurementService.updateCompanyHomologation(
        accountId,
        companyId,
        nextStatus,
        {},
        actorName
      );
      notify(
        'success',
        `Homologação (${COMPANY_LABELS[companyId]}) em "${updated.tradeName}" atualizada para ${PRIVATE_SUPPLIER_STATUS_META[nextStatus]?.label || nextStatus}.`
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

  const handleRemoveUnit = (accountId, unitName) => {
    try {
      privateProcurementService.removeTargetUnit(accountId, unitName, actorName);
      notify('success', `Unidade "${unitName}" removida.`);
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

  const handleEmlFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/\.(eml|txt)$/i.test(file.name)) {
      notify('error', 'Formato não suportado. Selecione um arquivo .eml ou .txt exportado do e-mail.');
      return;
    }
    if (file.size > MAX_AUTHORIZED_EMAIL_BYTES) {
      notify('error', `Arquivo muito grande (${Math.round(file.size / 1024)} KB). Limite seguro: 512 KB.`);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setImportForm((prev) => ({
        ...prev,
        rawMessage: content,
        isEml: /\.eml$/i.test(file.name),
        fileName: file.name
      }));
      setImportPreview(null);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handlePreviewAuthorizedImport = () => {
    try {
      const parsed = parseAuthorizedInviteMessage(importForm.rawMessage, {
        consentConfirmed: importForm.consentConfirmed,
        isEml: importForm.isEml,
        accounts: snapshot.accounts
      });
      setImportPreview(parsed);
      if (parsed.suggestedAccountId && !importForm.targetAccountId) {
        const acc = snapshot.accounts.find((a) => a.id === parsed.suggestedAccountId);
        if (acc) {
          setImportForm((prev) => ({
            ...prev,
            targetAccountId: acc.id,
            buyerName: prev.buyerName || acc.tradeName,
            unitName: prev.unitName || acc.units?.[0] || ''
          }));
        }
      }
    } catch (err) {
      setImportPreview(null);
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
          unitName: importForm.unitName,
          rawMessage: importForm.rawMessage,
          isEml: importForm.isEml,
          consentConfirmed: importForm.consentConfirmed
        },
        actorName
      );
      setIsImportModalOpen(false);
      setImportPreview(null);
      setImportForm({
        targetAccountId: '',
        buyerName: '',
        unitName: '',
        rawMessage: '',
        isEml: false,
        fileName: '',
        consentConfirmed: false
      });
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

  const handleCreatePlatform = (e) => {
    e.preventDefault();
    try {
      const created = privateProcurementService.createPlatform(platformForm, actorName);
      setIsNewPlatformOpen(false);
      setPlatformForm({
        name: '',
        entryDomain: '',
        priority: 'P2',
        status: 'a_validar',
        buyerReferences: '',
        treatmentNotes: 'Acesso humano obrigatório; proibido login automatizado ou envio automático de propostas.'
      });
      notify('success', `Plataforma B2B "${created.name}" catalogada (acesso humano / sem automação restrita).`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleUpdatePlatformStatus = (platformId, nextStatus) => {
    try {
      const updated = privateProcurementService.updatePlatformStatus(platformId, nextStatus, undefined, actorName);
      notify(
        'success',
        `Status da plataforma "${updated.name}" atualizado para ${PRIVATE_PLATFORM_STATUS_META[nextStatus]?.label || nextStatus}.`
      );
    } catch (err) {
      notify('error', err.message);
    }
  };

  const visibleCompanies =
    effectiveCompany && effectiveCompany !== 'ALL'
      ? COMPANY_ENTRIES.filter((c) => c.id === effectiveCompany)
      : COMPANY_ENTRIES;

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
            Gestão separada de compradores estratégicos (grupos econômicos e unidades), homologação independente por empresa (Excelência Ambiental × Veeluen Solutions) e convites/cotações recebidos.
          </p>
        </div>

        <div className="v-actions">
          {canManage && (
            <>
              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => {
                  setImportPreview(null);
                  setIsImportModalOpen(true);
                }}
                title="Importar dados mínimos de convite (.eml ou texto) com consentimento expresso"
              >
                <Mail size={14} strokeWidth={1.8} />
                <span>Importar e-mail autorizado</span>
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

      {/* 4 KPIs Separando Alvos/Homologação por Empresa de Convites */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Contas-alvo catalogadas</span>
          <span className="v-kpi-value">{metrics.totalTargets}</span>
          <span className="v-kpi-sub">Alvos de prospecção (não são editais)</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Homologados por empresa</span>
          <span className="v-kpi-value">{metrics.homologatedCount}</span>
          <span className="v-kpi-sub">
            Excelência: {metrics.homologatedExcelencia} • Veeluen: {metrics.homologatedVeeluen}
          </span>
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
                placeholder="Buscar empresa, CNPJ, grupo, unidade..."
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

        {subTab === 'platforms' && canManage && (
          <button
            type="button"
            className="v-btn v-btn-secondary"
            onClick={() => setIsNewPlatformOpen(true)}
          >
            <Plus size={14} />
            <span>Nova plataforma B2B</span>
          </button>
        )}
      </div>

      {/* ABA 1: ALVOS, GRUPOS & HOMOLOGAÇÃO POR EMPRESA */}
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
                  <th>Homologação por Empresa</th>
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', padding: '32px', color: 'var(--text-muted)' }}>
                      Nenhuma conta-alvo encontrada com os filtros selecionados.
                    </td>
                  </tr>
                ) : (
                  filteredAccounts.map((acc) => {
                    const segMeta = PRIVATE_SEGMENT_META[acc.segment] || { label: acc.segment, tagClass: '' };
                    const plat = acc.platformId ? platformsMap.get(acc.platformId) : null;
                    const contactsCount = Array.isArray(acc.contactHistory) ? acc.contactHistory.length : 0;

                    return (
                      <tr key={acc.id}>
                        <td>
                          <div style={{ fontWeight: 600, fontSize: '0.84rem', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <span>{acc.tradeName}</span>
                            <span className={`v-tag ${acc.priority === 'P1' ? 'v-tag-warning' : ''}`}>
                              {acc.priority}
                            </span>
                            {contactsCount > 0 && (
                              <span className="v-tag v-tag-info" style={{ fontSize: '0.67rem' }}>
                                {contactsCount} contato{contactsCount > 1 ? 's' : ''}
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                            {acc.economicGroup} • {acc.city ? `${acc.city} / ` : ''}{acc.uf || 'BR'}
                            {acc.cnpj ? ` • CNPJ ${acc.cnpj}` : ''}
                          </div>
                          {(acc.commercialOwner || acc.nextAction) && (
                            <div style={{ fontSize: '0.71rem', color: 'var(--text-light)', marginTop: '3px', maxWidth: '280px' }}>
                              {acc.commercialOwner ? `Resp.: ${acc.commercialOwner}` : ''}
                              {acc.commercialOwner && acc.nextAction ? ' • ' : ''}
                              {acc.nextAction}
                            </div>
                          )}
                        </td>

                        <td>
                          <span className={`v-tag ${segMeta.tagClass}`}>{segMeta.label}</span>
                        </td>

                        <td style={{ maxWidth: '210px' }}>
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
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', minWidth: '215px' }}>
                            {visibleCompanies.map((comp) => {
                              const st = privateProcurementService.getAccountHomologationStatus(acc, comp.id);
                              const stMeta = PRIVATE_SUPPLIER_STATUS_META[st] || { label: st, tagClass: '' };
                              return (
                                <div
                                  key={comp.id}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    borderLeft: `3px solid ${comp.color}`,
                                    paddingLeft: '6px'
                                  }}
                                >
                                  <span style={{ fontSize: '0.71rem', fontWeight: 600, minWidth: '58px' }}>
                                    {comp.short}
                                  </span>
                                  {canManage ? (
                                    <select
                                      className="v-select v-select-inline"
                                      style={{ fontSize: '0.74rem', padding: '2px 6px', flex: 1 }}
                                      value={st}
                                      onChange={(e) =>
                                        handleUpdateCompanyHomologation(acc.id, comp.id, e.target.value)
                                      }
                                      aria-label={`Homologação ${comp.short} em ${acc.tradeName}`}
                                    >
                                      {Object.entries(PRIVATE_SUPPLIER_STATUS_META).map(([key, meta]) => (
                                        <option key={key} value={key}>{meta.label}</option>
                                      ))}
                                    </select>
                                  ) : (
                                    <span className={`v-tag ${stMeta.tagClass}`} style={{ fontSize: '0.7rem' }}>
                                      {stMeta.label}
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </td>

                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className="v-btn v-btn-ghost v-btn-sm"
                              onClick={() => openTargetDetail(acc)}
                              title="Abrir ficha completa, CNPJ, serviços compatíveis e histórico de contatos"
                            >
                              <FileEdit size={12} />
                              <span>Ficha</span>
                            </button>
                            {canManage && (
                              <button
                                type="button"
                                className="v-btn v-btn-secondary v-btn-sm"
                                onClick={() => openNewInviteForAccount(acc)}
                                title="Registrar convite ou cotação real recebida deste comprador"
                              >
                                <Send size={12} />
                                <span>Convite</span>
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
                  <th style={{ textAlign: 'right' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvitations.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: '40px 16px', color: 'var(--text-muted)' }}>
                      <Briefcase size={22} style={{ opacity: 0.5, marginBottom: '8px' }} />
                      <div>Nenhum convite ou cotação privada registrada ainda.</div>
                      <div style={{ fontSize: '0.78rem', marginTop: '5px' }}>
                        A base inicia limpa (zero convites fictícios). Use <strong>Registrar convite manual</strong> ou <strong>Importar e-mail autorizado</strong> ao receber uma RFQ real.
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

                        <td style={{ maxWidth: '300px' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.81rem' }}>{inv.title}</div>
                          <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {inv.object}
                          </div>
                          <div style={{ marginTop: '4px', display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                            <span className="v-tag" style={{ fontSize: '0.7rem' }}>
                              Empresa: {COMPANY_LABELS[inv.companyId] || inv.companyId}
                            </span>
                            {inv.ownerName && (
                              <span className="v-tag" style={{ fontSize: '0.7rem' }}>
                                Resp.: {inv.ownerName}
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="tabular" style={{ whiteSpace: 'nowrap', fontSize: '0.8rem' }}>
                          <div>Prazo: {formatDateBr(inv.deadlineAt)}</div>
                          <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            {inv.proposedValue ? 'Proposta: ' : ''}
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

                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {canManage && (
                            <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                              <button
                                type="button"
                                className="v-btn v-btn-ghost v-btn-sm"
                                onClick={() => openEditInvite(inv)}
                                title="Registrar valor proposto, próxima ação e resultado"
                              >
                                <FileEdit size={12} />
                                <span>Editar</span>
                              </button>
                              {isFeatureEnabled('v2CommercialPipeline') && (
                                <button
                                  type="button"
                                  className="v-btn v-btn-secondary v-btn-sm"
                                  onClick={() => handleSendInviteToPipeline(inv)}
                                  title="Enviar para o Funil Comercial V2"
                                >
                                  <ArrowUpRight size={12} />
                                  <span>Funil</span>
                                </button>
                              )}
                            </div>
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
                  <th>Alvos vinculados</th>
                  <th>Status Operacional</th>
                  <th>Política de Acesso</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.platforms.map((plat) => {
                  const pStatusMeta = PRIVATE_PLATFORM_STATUS_META[plat.status] || {
                    label: plat.status,
                    tagClass: 'v-tag-warning'
                  };
                  const linkedCount = accountsCountByPlatform.get(plat.id) || 0;

                  return (
                    <tr key={plat.id}>
                      <td>
                        <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{plat.name}</div>
                        {plat.buyerReferences && plat.buyerReferences.length > 0 && (
                          <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: '2px' }}>
                            Ref.: {plat.buyerReferences.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="mono" style={{ fontSize: '0.77rem' }}>{plat.entryDomain}</td>
                      <td>
                        <span className={`v-tag ${plat.priority === 'P1' ? 'v-tag-warning' : ''}`}>
                          {plat.priority}
                        </span>
                      </td>
                      <td className="tabular" style={{ fontSize: '0.8rem' }}>
                        {linkedCount} conta{linkedCount === 1 ? '' : 's'}
                      </td>
                      <td>
                        {canManage ? (
                          <select
                            className="v-select v-select-inline"
                            value={plat.status}
                            onChange={(e) => handleUpdatePlatformStatus(plat.id, e.target.value)}
                            aria-label={`Status da plataforma ${plat.name}`}
                          >
                            {Object.entries(PRIVATE_PLATFORM_STATUS_META).map(([key, meta]) => (
                              <option key={key} value={key}>{meta.label}</option>
                            ))}
                          </select>
                        ) : (
                          <span className={`v-tag ${pStatusMeta.tagClass}`}>{pStatusMeta.label}</span>
                        )}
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
                  );
                })}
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
                  <label className="v-label">Nome Fantasia / Empresa-alvo *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="Ex: Indústria Química Suape"
                    value={targetForm.tradeName}
                    onChange={(e) => setTargetForm({ ...targetForm, tradeName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Razão Social</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Opcional"
                    value={targetForm.legalName}
                    onChange={(e) => setTargetForm({ ...targetForm, legalName: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Grupo Econômico</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Grupo Industrial NE"
                    value={targetForm.economicGroup}
                    onChange={(e) => setTargetForm({ ...targetForm, economicGroup: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">CNPJ (quando confirmado)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Somente se confirmado"
                    value={targetForm.cnpj}
                    onChange={(e) => setTargetForm({ ...targetForm, cnpj: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 80px 80px', gap: '10px' }}>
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
                  <label className="v-label">Cidade</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Ipojuca"
                    value={targetForm.city}
                    onChange={(e) => setTargetForm({ ...targetForm, city: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Prior.</label>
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
                  <label className="v-label">Canal de cadastro de fornecedores (URL)</label>
                  <input
                    type="url"
                    className="v-input"
                    placeholder="https://..."
                    value={targetForm.officialSupplierUrl}
                    onChange={(e) => setTargetForm({ ...targetForm, officialSupplierUrl: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Responsável comercial</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Nome do responsável"
                    value={targetForm.commercialOwner}
                    onChange={(e) => setTargetForm({ ...targetForm, commercialOwner: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Próxima ação comercial</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Solicitar acesso ao portal de fornecedores"
                    value={targetForm.nextAction}
                    onChange={(e) => setTargetForm({ ...targetForm, nextAction: e.target.value })}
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

      {/* MODAL 4: IMPORTAR E-MAIL / MENSAGEM AUTORIZADA (.eml ou texto + pré-visualização) */}
      {isImportModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsImportModalOpen(false)}>
          <div className="v-modal-card" style={{ maxWidth: '640px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.05rem', margin: 0 }}>Importar E-mail / Mensagem de Convite Autorizada</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsImportModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="v-banner v-banner-info" style={{ marginBottom: '12px' }}>
              <Lock size={15} />
              <span style={{ fontSize: '0.77rem' }}>
                <strong>Escopo mínimo e privacidade:</strong> o processamento ocorre localmente (sem login IMAP/SMTP automático). Extraímos apenas domínio remetente, assunto, código RFQ, prazo, plataforma e resumo do objeto. Senhas, tokens, JWTs, cookies, OTP e links mágicos são redigidos automaticamente antes de gravar.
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
                        buyerName: acc ? acc.tradeName : importForm.buyerName,
                        unitName: acc?.units?.[0] || importForm.unitName
                      });
                    }}
                  >
                    <option value="">Detectar automaticamente ou selecionar...</option>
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

              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <label className="v-btn v-btn-secondary v-btn-sm" style={{ cursor: 'pointer' }}>
                  <Upload size={13} />
                  <span>Carregar arquivo .eml / .txt (máx. 512 KB)</span>
                  <input
                    type="file"
                    accept=".eml,.txt,message/rfc822,text/plain"
                    style={{ display: 'none' }}
                    onChange={handleEmlFileUpload}
                  />
                </label>
                {importForm.fileName && (
                  <span className="v-tag v-tag-info" style={{ fontSize: '0.73rem' }}>
                    Arquivo: {importForm.fileName}
                  </span>
                )}
              </div>

              <div>
                <label className="v-label">Conteúdo do e-mail / notificação de convite *</label>
                <textarea
                  rows={5}
                  required
                  className="v-input"
                  placeholder="Cole aqui o texto do convite autorizado (ex.: De:, Assunto:, código RFQ, prazo e escopo do serviço) ou carregue um arquivo .eml..."
                  value={importForm.rawMessage}
                  onChange={(e) => {
                    setImportForm({ ...importForm, rawMessage: e.target.value });
                    setImportPreview(null);
                  }}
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

              {importPreview && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '8px',
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-subtle)',
                    fontSize: '0.76rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '4px'
                  }}
                >
                  <div style={{ fontWeight: 600 }}>Pré-visualização dos campos mínimos extraídos:</div>
                  <div><strong>Título:</strong> {importPreview.title}</div>
                  <div>
                    <strong>RFQ:</strong> {importPreview.externalRfqCode || 'Não identificado'} •{' '}
                    <strong>Prazo:</strong> {formatDateBr(importPreview.deadlineAt)} •{' '}
                    <strong>Plataforma:</strong> {importPreview.platformId ? (platformsMap.get(importPreview.platformId)?.name || importPreview.platformId) : 'Canal direto'}
                  </div>
                  <div>
                    <strong>Remetente:</strong> {importPreview.senderDomain ? `@${importPreview.senderDomain}` : 'Não informado'} •{' '}
                    <strong>Empresa sugerida:</strong> {COMPANY_LABELS[importPreview.companyId] || importPreview.companyId}
                  </div>
                  {(importPreview.redactedLinesCount > 0 || importPreview.redactedTokensCount > 0) && (
                    <div style={{ color: 'var(--status-warning, #b45309)', fontWeight: 600 }}>
                      Proteção ativa: {importPreview.redactedLinesCount} linha(s) sensível(is) e {importPreview.redactedTokensCount} token(s)/parâmetro(s) de URL redigidos automaticamente.
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                <button
                  type="button"
                  className="v-btn v-btn-ghost"
                  disabled={!importForm.consentConfirmed || importForm.rawMessage.trim().length < 15}
                  onClick={handlePreviewAuthorizedImport}
                >
                  <Eye size={14} />
                  <span>Pré-visualizar extração</span>
                </button>

                <div style={{ display: 'flex', gap: '8px' }}>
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
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: FICHA COMPLETA DO ALVO PRIVADO & HISTÓRICO DE CONTATOS */}
      {detailAccount && detailForm && (
        <div className="v-modal-backdrop" onClick={() => setDetailTargetId(null)}>
          <div
            className="v-modal-card"
            style={{ maxWidth: '720px', maxHeight: '90vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <div>
                <h2 style={{ fontSize: '1.05rem', margin: 0 }}>{detailAccount.tradeName} — Ficha do Comprador Estratégico</h2>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                  Alvo de prospecção/homologação (separado de convites e editais)
                </span>
              </div>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setDetailTargetId(null)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveTargetDetail} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Nome Fantasia *</label>
                  <input
                    type="text"
                    required
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.tradeName}
                    onChange={(e) => setDetailForm({ ...detailForm, tradeName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Razão Social</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.legalName}
                    onChange={(e) => setDetailForm({ ...detailForm, legalName: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 75px', gap: '10px' }}>
                <div>
                  <label className="v-label">CNPJ (confirmado)</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    placeholder="00.000.000/0000-00"
                    value={detailForm.cnpj}
                    onChange={(e) => setDetailForm({ ...detailForm, cnpj: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Grupo Econômico</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.economicGroup}
                    onChange={(e) => setDetailForm({ ...detailForm, economicGroup: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Cidade</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.city}
                    onChange={(e) => setDetailForm({ ...detailForm, city: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">UF</label>
                  <select
                    disabled={!canManage}
                    className="v-select"
                    value={detailForm.uf}
                    onChange={(e) => setDetailForm({ ...detailForm, uf: e.target.value })}
                  >
                    <option value="BR">BR</option>
                    {BRAZIL_STATES.map((s) => (
                      <option key={s.uf} value={s.uf}>{s.uf}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Site oficial (URL)</label>
                  <input
                    type="url"
                    disabled={!canManage}
                    className="v-input"
                    placeholder="https://..."
                    value={detailForm.officialSiteUrl}
                    onChange={(e) => setDetailForm({ ...detailForm, officialSiteUrl: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Portal / Cadastro de Fornecedores (URL)</label>
                  <input
                    type="url"
                    disabled={!canManage}
                    className="v-input"
                    placeholder="https://..."
                    value={detailForm.officialSupplierUrl}
                    onChange={(e) => setDetailForm({ ...detailForm, officialSupplierUrl: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Plataforma B2B</label>
                  <select
                    disabled={!canManage}
                    className="v-select"
                    value={detailForm.platformId}
                    onChange={(e) => setDetailForm({ ...detailForm, platformId: e.target.value })}
                  >
                    <option value="">Canal direto / a confirmar</option>
                    {snapshot.platforms.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">Responsável comercial</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.commercialOwner}
                    onChange={(e) => setDetailForm({ ...detailForm, commercialOwner: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Próxima ação</label>
                  <input
                    type="text"
                    disabled={!canManage}
                    className="v-input"
                    value={detailForm.nextAction}
                    onChange={(e) => setDetailForm({ ...detailForm, nextAction: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Unidades operacionais ({(detailAccount.units || []).length})</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '4px' }}>
                  {(detailAccount.units || []).map((u) => (
                    <span key={u} className="v-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <span>{u}</span>
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => handleRemoveUnit(detailAccount.id, u)}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }}
                          title={`Remover unidade ${u}`}
                        >
                          <X size={11} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <label className="v-label">Serviços compatíveis (Taxonomia V2)</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '4px', fontSize: '0.76rem' }}>
                  {taxonomyServices.map((srv) => {
                    const checked = detailForm.serviceIds.includes(srv.id);
                    return (
                      <label key={srv.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          disabled={!canManage}
                          checked={checked}
                          onChange={(e) => {
                            const next = e.target.checked
                              ? [...detailForm.serviceIds, srv.id]
                              : detailForm.serviceIds.filter((id) => id !== srv.id);
                            setDetailForm({ ...detailForm, serviceIds: next });
                          }}
                        />
                        <span>{srv.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '0.8rem' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={detailForm.excelencia}
                    onChange={(e) => setDetailForm({ ...detailForm, excelencia: e.target.checked })}
                  />
                  Excelência Ambiental
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={detailForm.veeluen}
                    onChange={(e) => setDetailForm({ ...detailForm, veeluen: e.target.checked })}
                  />
                  Veeluen Solutions
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={detailForm.channelConfirmed}
                    onChange={(e) => setDetailForm({ ...detailForm, channelConfirmed: e.target.checked })}
                  />
                  Canal de compras confirmado
                </label>
              </div>

              <div>
                <label className="v-label">Observações</label>
                <textarea
                  rows={2}
                  disabled={!canManage}
                  className="v-input"
                  value={detailForm.notes}
                  onChange={(e) => setDetailForm({ ...detailForm, notes: e.target.value })}
                />
              </div>

              {canManage && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                    Salvar dados da ficha
                  </button>
                </div>
              )}
            </form>

            {/* Seção: Histórico de Contatos */}
            <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid var(--border-subtle)' }}>
              <h3 style={{ fontSize: '0.9rem', margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <MessageSquarePlus size={15} />
                <span>Histórico de Contatos Comerciais ({(detailAccount.contactHistory || []).length})</span>
              </h3>

              {canManage && (
                <form onSubmit={handleAddContact} style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: '130px 120px 1fr', gap: '8px' }}>
                    <input
                      type="date"
                      className="v-input"
                      value={contactForm.date}
                      onChange={(e) => setContactForm({ ...contactForm, date: e.target.value })}
                    />
                    <select
                      className="v-select"
                      value={contactForm.channel}
                      onChange={(e) => setContactForm({ ...contactForm, channel: e.target.value })}
                    >
                      <option value="E-mail">E-mail</option>
                      <option value="Portal">Portal B2B</option>
                      <option value="Telefone">Telefone</option>
                      <option value="Reunião">Reunião</option>
                    </select>
                    <input
                      type="text"
                      className="v-input"
                      placeholder="Nome do comprador / interlocutor"
                      value={contactForm.contactName}
                      onChange={(e) => setContactForm({ ...contactForm, contactName: e.target.value })}
                    />
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <input
                      type="text"
                      required
                      className="v-input"
                      style={{ flex: 1 }}
                      placeholder="Resumo do contato (ex.: enviado cartão CNPJ e certidões para homologação)"
                      value={contactForm.summary}
                      onChange={(e) => setContactForm({ ...contactForm, summary: e.target.value })}
                    />
                    <button type="submit" className="v-btn v-btn-secondary v-btn-sm">
                      Registrar contato
                    </button>
                  </div>
                </form>
              )}

              {(detailAccount.contactHistory || []).length === 0 ? (
                <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                  Nenhum contato comercial registrado ainda para esta conta-alvo.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {(detailAccount.contactHistory || []).map((c) => (
                    <div
                      key={c.id}
                      style={{
                        padding: '8px 10px',
                        borderRadius: '6px',
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-subtle)',
                        fontSize: '0.77rem'
                      }}
                    >
                      <div style={{ fontWeight: 600 }}>
                        {formatDateBr(c.date)} • {c.channel}
                        {c.contactName ? ` • ${c.contactName}` : ''}
                        <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}> (por {c.actor})</span>
                      </div>
                      <div style={{ marginTop: '2px' }}>{c.summary}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 6: EDITAR CONVITE / PROPOSTA / RESULTADO */}
      {editingInvite && editInviteForm && (
        <div className="v-modal-backdrop" onClick={() => setEditingInvite(null)}>
          <div className="v-modal-card" style={{ maxWidth: '520px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1rem', margin: 0 }}>Atualizar Cotação / Proposta — {editingInvite.buyerName}</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setEditingInvite(null)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveEditInvite} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Etapa do convite</label>
                  <select
                    className="v-select"
                    value={editInviteForm.inviteStatus}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, inviteStatus: e.target.value })}
                  >
                    {Object.entries(PRIVATE_INVITE_STATUS_META).map(([key, meta]) => (
                      <option key={key} value={key}>{meta.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">Prazo de resposta</label>
                  <input
                    type="date"
                    className="v-input"
                    value={editInviteForm.deadlineAt}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, deadlineAt: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Valor estimado (R$)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Deixe vazio se desconhecido"
                    value={editInviteForm.estimatedValue}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, estimatedValue: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Valor proposto (R$)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: 91.500,00"
                    value={editInviteForm.proposedValue}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, proposedValue: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Responsável</label>
                  <input
                    type="text"
                    className="v-input"
                    value={editInviteForm.ownerName}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, ownerName: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Próxima ação</label>
                  <input
                    type="text"
                    className="v-input"
                    value={editInviteForm.nextAction}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, nextAction: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">Observações / Resultado</label>
                <textarea
                  rows={2}
                  className="v-input"
                  value={editInviteForm.notes}
                  onChange={(e) => setEditInviteForm({ ...editInviteForm, notes: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setEditingInvite(null)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Salvar alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 7: NOVA PLATAFORMA B2B PRIVADA */}
      {isNewPlatformOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsNewPlatformOpen(false)}>
          <div className="v-modal-card" style={{ maxWidth: '500px' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.02rem', margin: 0 }}>Cadastrar Plataforma B2B Privada</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsNewPlatformOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="v-banner v-banner-info" style={{ marginBottom: '10px', fontSize: '0.76rem' }}>
              <Lock size={14} />
              <span>Novas plataformas B2B são sempre cadastradas sem automação de login, lances ou envio de propostas.</span>
            </div>

            <form onSubmit={handleCreatePlatform} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label className="v-label">Nome da plataforma *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Ex: Sertras / Paradigma / Linkana"
                  value={platformForm.name}
                  onChange={(e) => setPlatformForm({ ...platformForm, name: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Domínio principal *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="Ex: sertras.com"
                    value={platformForm.entryDomain}
                    onChange={(e) => setPlatformForm({ ...platformForm, entryDomain: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Prior.</label>
                  <select
                    className="v-select"
                    value={platformForm.priority}
                    onChange={(e) => setPlatformForm({ ...platformForm, priority: e.target.value })}
                  >
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                  </select>
                </div>
                <div>
                  <label className="v-label">Status inicial</label>
                  <select
                    className="v-select"
                    value={platformForm.status}
                    onChange={(e) => setPlatformForm({ ...platformForm, status: e.target.value })}
                  >
                    {Object.entries(PRIVATE_PLATFORM_STATUS_META).map(([key, meta]) => (
                      <option key={key} value={key}>{meta.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="v-label">Referências de compradores (separadas por vírgula)</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: BRK Ambiental (confirmar escopo)"
                  value={platformForm.buyerReferences}
                  onChange={(e) => setPlatformForm({ ...platformForm, buyerReferences: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Notas de tratamento / política</label>
                <textarea
                  rows={2}
                  className="v-input"
                  value={platformForm.treatmentNotes}
                  onChange={(e) => setPlatformForm({ ...platformForm, treatmentNotes: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '4px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsNewPlatformOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Cadastrar plataforma
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
