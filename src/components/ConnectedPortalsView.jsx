import React, { useState, useEffect, useCallback } from 'react';
import {
  Plus,
  RefreshCw,
  ExternalLink,
  CheckCircle2,
  PauseCircle,
  Trash2,
  MapPin,
  FileText,
  X,
  Search,
  AlertCircle,
  Activity,
  Building2,
  Plug,
  Clock,
  ShieldCheck,
  Info
} from 'lucide-react';
import { sourceRepository, QUICK_PREFEITURA_SUGGESTIONS } from '../services/sourceRepository';
import { OpportunityService } from '../services/opportunityService';
import { PncpService } from '../services/pncp/pncpService';
import { EventBus, VELLIA_EVENTS } from '../services/eventBus';
import { isFeatureEnabled } from '../config/featureFlags';
import {
  SOURCE_STATUS,
  SOURCE_STATUS_META,
  SOURCE_TYPE_META,
  BUYER_SEGMENT_META,
  SUPPLIER_STATUS_META,
  CONSOLE_EDITABLE_SOURCE_STATUSES,
  VALIDATED_PUBLIC_SOURCE_IDS
} from '../services/v2/v2CatalogModels';
import {
  sourceCatalogService,
  V2_SOURCES_UPDATED_EVENT,
  V2_RUNS_UPDATED_EVENT
} from '../services/v2/sourceCatalogService';
import {
  buyerCatalogService,
  V2_BUYERS_UPDATED_EVENT
} from '../services/v2/buyerCatalogService';

const UF_LIST = [
  'BR', 'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO',
  'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ',
  'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'
];

const LEGACY_CATEGORY_LABEL = {
  SANEAMENTO: { label: 'Saneamento Estadual', tagClass: 'v-tag-info' },
  PREFEITURA: { label: 'Prefeitura / SAAE', tagClass: 'v-tag-success' },
  PLATAFORMA_MUNICIPAL: { label: 'Plataforma Municipal', tagClass: 'v-tag-info' },
  NACIONAL: { label: 'Portal Nacional', tagClass: '' },
  FEDERAL: { label: 'Governo Federal', tagClass: '' },
  ESTATAL: { label: 'Portal Estatal', tagClass: 'v-tag-warning' }
};

const RUN_STATUS_META = {
  success: { label: 'Sucesso', tagClass: 'v-tag-success' },
  partial: { label: 'Parcial', tagClass: 'v-tag-warning' },
  failed: { label: 'Falha', tagClass: 'v-tag-danger' },
  skipped: { label: 'Ignorada (Lock)', tagClass: '' },
  running: { label: 'Em execução', tagClass: 'v-tag-info' }
};

function formatDateTimeBr(isoStr) {
  if (!isoStr) return 'Ainda não executado';
  try {
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(isoStr);
  }
}

async function executeActiveSourceSync(source, actorName) {
  const startedAtMs = Date.now();
  try {
    const res = await PncpService.syncPortalOrPrefeituraRealTime({
      id: source.id,
      name: source.name,
      shortName: source.shortName,
      uf: source.uf,
      city: 'Nacional',
      searchFilter: ''
    });

    const finishedIso = new Date().toISOString();
    await sourceCatalogService.recordSourceRun({
      runKey: `manual:${source.id}:${startedAtMs}`,
      sourceId: source.id,
      triggerType: 'manual',
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: finishedIso,
      durationMs: Date.now() - startedAtMs,
      status: 'success',
      totalRead: Number(res?.scanned) || 0,
      newCount: Number(res?.added) || 0,
      updatedCount: 0,
      duplicateCount: Math.max(0, (Number(res?.scanned) || 0) - (Number(res?.added) || 0)),
      rejectedCount: 0,
      metadata: { actor: actorName || 'Operador' }
    });
    return { ok: true, res };
  } catch (err) {
    await sourceCatalogService.recordSourceRun({
      runKey: `manual-err:${source.id}:${startedAtMs}`,
      sourceId: source.id,
      triggerType: 'manual',
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: 'failed',
      errorCode: 'MANUAL_SYNC_ERROR',
      errorMessage: err.message
    });
    return { ok: false, error: err };
  }
}

async function executeBuyerPncpSync(buyer) {
  const startedAtMs = Date.now();
  const res = await PncpService.syncPortalOrPrefeituraRealTime({
    id: buyer.id,
    name: buyer.tradeName,
    shortName: buyer.tradeName,
    uf: buyer.uf,
    city: buyer.city,
    searchFilter: buyer.cnpj || buyer.tradeName
  });

  await sourceCatalogService.recordSourceRun({
    runKey: `manual-buyer:${buyer.id}:${startedAtMs}`,
    sourceId: 'source-pncp',
    triggerType: 'manual',
    startedAt: new Date(startedAtMs).toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAtMs,
    status: 'success',
    totalRead: Number(res?.scanned) || 0,
    newCount: Number(res?.added) || 0,
    duplicateCount: Math.max(0, (Number(res?.scanned) || 0) - (Number(res?.added) || 0)),
    metadata: { buyerId: buyer.id, buyerName: buyer.tradeName }
  });
  return res;
}

async function executeLegacyPortalSync(portal) {
  const res = await PncpService.syncPortalOrPrefeituraRealTime(portal);
  const nowStr = `Hoje às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  sourceRepository.update(portal.id, {
    status: 'Conectado',
    isActive: true,
    lastSync: nowStr,
    lastSuccess: new Date().toISOString()
  });
  return res;
}

export default function ConnectedPortalsView({
  onNavigateToOpportunities,
  onRefreshAll,
  isGlobalSyncing = false,
  permissions = null,
  currentUser = null
}) {
  const v2Enabled = isFeatureEnabled('v2SourceCatalog');
  const canManagePortals = permissions ? permissions.canManagePortals === true : true;
  const canSyncPortals = permissions ? permissions.canSyncPortals !== false : true;

  // Estado legado (mantido para rollback imediato via feature flag e compatibilidade)
  const [legacySources, setLegacySources] = useState(() => sourceRepository.getAll());
  const [opportunities, setOpportunities] = useState(() => OpportunityService.listAll());

  // Estado V2 Fase 1 (Fontes separadas x Compradores x Execuções)
  const [v2Tab, setV2Tab] = useState('sources'); // 'sources' | 'buyers' | 'runs'
  const [v2Sources, setV2Sources] = useState(() => sourceCatalogService.listSources());
  const [v2Buyers, setV2Buyers] = useState(() => buyerCatalogService.listBuyers());
  const [v2Runs, setV2Runs] = useState(() => sourceCatalogService.listRuns(null, 50));
  const [migrationMode, setMigrationMode] = useState(() => sourceCatalogService.getMigrationStatus());

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [buyerSegmentFilter, setBuyerSegmentFilter] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [syncingId, setSyncingId] = useState(null);
  const [feedbackBanner, setFeedbackBanner] = useState(null);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isAddSourceModalOpen, setIsAddSourceModalOpen] = useState(false);
  const [expandedBuyerId, setExpandedBuyerId] = useState(null);
  const [buyerTrackingDraft, setBuyerTrackingDraft] = useState({
    commercialOwner: '',
    nextAction: '',
    supplierPortalUrl: '',
    contactChannel: 'Portal / E-mail',
    contactName: '',
    contactSummary: ''
  });

  const [newSourceForm, setNewSourceForm] = useState({
    name: '',
    shortName: '',
    sourceType: 'public_portal',
    uf: 'BR',
    priority: 'P2',
    esfera: 'ALL',
    baseUrl: '',
    method: '',
    termsNotes: ''
  });

  const [newBuyerForm, setNewBuyerForm] = useState({
    name: '',
    segment: 'PREFEITURA_SAAE',
    uf: 'PE',
    city: '',
    cnpj: '',
    priority: 'P2',
    officialUrl: '',
    notes: '',
    syncImmediately: true
  });

  const [newLegacyForm, setNewLegacyForm] = useState({
    name: '',
    category: 'PREFEITURA',
    uf: 'PE',
    city: '',
    baseUrl: '',
    searchFilter: '',
    description: '',
    syncImmediately: true
  });

  const reloadAll = useCallback(() => {
    setLegacySources(sourceRepository.getAll());
    setOpportunities(OpportunityService.listAll());
    setV2Sources(sourceCatalogService.listSources());
    setV2Buyers(buyerCatalogService.listBuyers());
    setV2Runs(sourceCatalogService.listRuns(null, 50));
    setMigrationMode(sourceCatalogService.getMigrationStatus());
  }, []);

  useEffect(() => {
    if (v2Enabled) {
      sourceCatalogService.syncWithCloud().then(reloadAll).catch(() => {});
      buyerCatalogService.syncWithCloud().then(reloadAll).catch(() => {});
    }
    const unsubs = [
      EventBus.subscribe(VELLIA_EVENTS.OPPORTUNITIES_UPDATED, reloadAll),
      EventBus.subscribe('vellia-sources-updated', reloadAll),
      EventBus.subscribe(V2_SOURCES_UPDATED_EVENT, reloadAll),
      EventBus.subscribe(V2_RUNS_UPDATED_EVENT, reloadAll),
      EventBus.subscribe(V2_BUYERS_UPDATED_EVENT, reloadAll)
    ];
    return () => {
      for (const unsub of unsubs) {
        if (typeof unsub === 'function') unsub();
      }
    };
  }, [v2Enabled, reloadAll]);

  const showFeedback = (type, message) => {
    setFeedbackBanner({ type, message });
    setTimeout(() => setFeedbackBanner(null), 5000);
  };

  const countOpportunitiesForSource = (source) => {
    if (!source) return 0;
    const id = source.id;
    if (id === 'source-pncp') return opportunities.length;
    if (id === 'source-comprasgov') {
      return opportunities.filter((o) => (o.portal || '').toLowerCase().includes('compras.gov')).length;
    }
    if (id === 'source-petronect') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('petronect') ||
          (o.client || '').toLowerCase().includes('petrobras') ||
          (o.client || '').toLowerCase().includes('transpetro')
      ).length;
    }
    if (id === 'source-portal-compras-publicas') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('compras públicas') ||
          (o.url || '').toLowerCase().includes('portaldecompraspublicas')
      ).length;
    }
    if (id === 'source-bll-compras') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('bll') ||
          (o.url || '').toLowerCase().includes('bll')
      ).length;
    }
    if (id === 'source-bnc-compras') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('bnc') ||
          (o.url || '').toLowerCase().includes('bnc')
      ).length;
    }
    if (id === 'source-licitanet') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('licitanet') ||
          (o.url || '').toLowerCase().includes('licitanet')
      ).length;
    }
    if (id === 'source-licitar-digital') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('licitar') ||
          (o.url || '').toLowerCase().includes('licitardigital')
      ).length;
    }
    if (id === 'source-licitacoes-e-bb') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('licitações-e') ||
          (o.url || '').toLowerCase().includes('licitacoes-e')
      ).length;
    }
    if (id === 'source-pe-integrado') {
      return opportunities.filter(
        (o) =>
          (o.portal || '').toLowerCase().includes('pe-integrado') ||
          (o.url || '').toLowerCase().includes('peintegrado')
      ).length;
    }
    if (id === 'source-portal-estadual-pb') {
      return opportunities.filter(
        (o) =>
          o.sourceId === 'source-portal-estadual-pb' ||
          (o.portal || '').toLowerCase().includes('compras pb') ||
          (o.url || '').toLowerCase().includes('centraldecompras.pb.gov')
      ).length;
    }
    if (id === 'source-tce-pe') {
      return opportunities.filter(
        (o) =>
          o.sourceId === 'source-tce-pe' ||
          (o.portal || '').toLowerCase().includes('tce-pe') ||
          (o.url || '').toLowerCase().includes('tcepe.tc.br')
      ).length;
    }
    if (id === 'source-tce-ce') {
      return opportunities.filter(
        (o) =>
          o.sourceId === 'source-tce-ce' ||
          (o.portal || '').toLowerCase().includes('tce-ce') ||
          (o.url || '').toLowerCase().includes('tce.ce.gov.br')
      ).length;
    }
    if (id === 'source-tce-pi') {
      return opportunities.filter(
        (o) =>
          o.sourceId === 'source-tce-pi' ||
          (o.portal || '').toLowerCase().includes('tce-pi') ||
          (o.url || '').toLowerCase().includes('tce.pi.gov.br')
      ).length;
    }
    if (id === 'source-tcm-ba') {
      return opportunities.filter(
        (o) =>
          o.sourceId === 'source-tcm-ba' ||
          (o.portal || '').toLowerCase().includes('tcm-ba') ||
          (o.url || '').toLowerCase().includes('tcm.ba.gov.br')
      ).length;
    }
    return 0;
  };

  const countOpportunitiesForBuyer = (buyer) => {
    if (!buyer) return 0;
    if (buyer.id === 'buyer-prefeituras-saaes') {
      return opportunities.filter((o) => {
        const c = (o.client || '').toUpperCase();
        return (
          o.isMunicipal === true ||
          o.esfera === 'M' ||
          c.includes('PREFEITURA') ||
          c.includes('MUNICIPIO') ||
          c.includes('SAAE') ||
          c.includes('SANEAR')
        );
      }).length;
    }
    const trade = (buyer.tradeName || '').trim().toLowerCase();
    const legal = (buyer.legalName || '').trim().toLowerCase();
    const city = (buyer.city || '').trim().toLowerCase();
    return opportunities.filter((o) => {
      const cli = (o.client || '').toLowerCase();
      const loc = (o.location || '').toLowerCase();
      if (trade && trade.length >= 3 && cli.includes(trade)) return true;
      if (legal && legal.length >= 6 && cli.includes(legal.slice(0, 18))) return true;
      if (buyer.segment === 'PREFEITURA_SAAE' && city && city !== 'nacional' && loc.includes(city)) {
        return true;
      }
      return false;
    }).length;
  };

  const handleSyncAllActive = async () => {
    if (isGlobalSyncing || syncingId) return;
    if (onRefreshAll) {
      await onRefreshAll();
      reloadAll();
      showFeedback(
        'success',
        'Sincronização executada e registrada em Execuções & Logs (APIs server-side PB, TCE-PE, TCE-CE, TCE-PI e TCM-BA rodam automaticamente no robô 24/7).'
      );
    }
  };

  const handleSyncActiveSource = async (source) => {
    if (syncingId) return;
    if (source.status !== SOURCE_STATUS.ATIVA) {
      showFeedback(
        'info',
        `"${source.shortName}" está em status "${SOURCE_STATUS_META[source.status]?.label || source.status}". Conectores diretos serão validados na Fase 2/5.`
      );
      return;
    }

    if (source.executionMode === 'server_only' || source.corsAllowed === false) {
      showFeedback(
        'info',
        `"${source.shortName}" opera exclusivamente via robô server-side 24/7 (ausência de CORS na API oficial). Use "Atualizar Editais" no topo para carregar os registros já sincronizados na nuvem.`
      );
      return;
    }

    setSyncingId(source.id);
    showFeedback('info', `Sincronizando conector ativo "${source.shortName}"...`);

    try {
      const outcome = await executeActiveSourceSync(source, currentUser?.name);
      reloadAll();
      if (outcome.ok) {
        showFeedback(
          'success',
          `Conector "${source.shortName}" sincronizado: ${outcome.res.scanned} verificados (${outcome.res.added} novos).`
        );
      } else {
        showFeedback('error', `Falha ao sincronizar "${source.shortName}": ${outcome.error.message}`);
      }
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncBuyerViaPncp = async (buyer) => {
    if (syncingId) return;
    setSyncingId(buyer.id);
    showFeedback('info', `Buscando editais abertos de "${buyer.tradeName}" via PNCP oficial...`);

    try {
      const res = await executeBuyerPncpSync(buyer);
      reloadAll();
      showFeedback(
        'success',
        `Consulta PNCP para "${buyer.tradeName}": ${res.scanned} verificados (${res.added} novos).`
      );
    } catch (err) {
      showFeedback('error', `Aviso ao consultar "${buyer.tradeName}": ${err.message}`);
    } finally {
      setSyncingId(null);
    }
  };

  const handleUpdateCompanyHomologation = async (buyer, companyId, nextStatus) => {
    try {
      await buyerCatalogService.updateCompanyHomologation(
        buyer.id,
        companyId,
        nextStatus,
        currentUser?.name || 'Operador'
      );
      reloadAll();
      const companyLabel = companyId === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions';
      showFeedback(
        'success',
        `Homologação (${companyLabel}) em "${buyer.tradeName}" atualizada para "${SUPPLIER_STATUS_META[nextStatus]?.label || nextStatus}".`
      );
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleToggleBuyerTracking = (buyer) => {
    if (expandedBuyerId === buyer.id) {
      setExpandedBuyerId(null);
      return;
    }
    setExpandedBuyerId(buyer.id);
    setBuyerTrackingDraft({
      commercialOwner: buyer.commercialOwner || '',
      nextAction: buyer.nextAction || '',
      supplierPortalUrl: buyer.supplierPortalUrl || buyer.officialUrl || '',
      contactChannel: 'Portal / E-mail',
      contactName: '',
      contactSummary: ''
    });
  };

  const handleSaveBuyerTracking = async (buyer) => {
    try {
      await buyerCatalogService.updateCommercialTracking(
        buyer.id,
        {
          commercialOwner: buyerTrackingDraft.commercialOwner,
          nextAction: buyerTrackingDraft.nextAction,
          supplierPortalUrl: buyerTrackingDraft.supplierPortalUrl
        },
        currentUser?.name || 'Operador'
      );
      reloadAll();
      showFeedback('success', `Acompanhamento comercial de "${buyer.tradeName}" salvo.`);
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleAddBuyerContact = async (buyer) => {
    if (!buyerTrackingDraft.contactSummary.trim()) return;
    try {
      await buyerCatalogService.addContactHistoryEntry(
        buyer.id,
        {
          channel: buyerTrackingDraft.contactChannel,
          contactName: buyerTrackingDraft.contactName,
          summary: buyerTrackingDraft.contactSummary
        },
        currentUser?.name || 'Operador'
      );
      setBuyerTrackingDraft((prev) => ({ ...prev, contactName: '', contactSummary: '' }));
      reloadAll();
      showFeedback('success', `Contato registrado no histórico de "${buyer.tradeName}".`);
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleUpdateSourceStatus = async (source, nextStatus) => {
    try {
      await sourceCatalogService.updateSourceStatus(
        source.id,
        nextStatus,
        null,
        currentUser?.name || 'Operador'
      );
      reloadAll();
      showFeedback(
        'success',
        `Estado de "${source.shortName}" alterado para "${SOURCE_STATUS_META[nextStatus]?.label || nextStatus}".`
      );
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleCreateSource = async (e) => {
    e.preventDefault();
    if (!newSourceForm.name.trim()) return;
    try {
      const created = await sourceCatalogService.createSource(
        {
          name: newSourceForm.name.trim(),
          shortName: newSourceForm.shortName.trim() || newSourceForm.name.trim(),
          sourceType: newSourceForm.sourceType,
          uf: newSourceForm.uf,
          priority: newSourceForm.priority,
          esfera: newSourceForm.sourceType === 'private_platform' ? 'PRIV' : newSourceForm.esfera,
          baseUrl: newSourceForm.baseUrl.trim(),
          method: newSourceForm.method.trim() || undefined,
          termsNotes: newSourceForm.termsNotes.trim() || undefined
        },
        currentUser?.name || 'Operador'
      );
      setNewSourceForm({
        name: '',
        shortName: '',
        sourceType: 'public_portal',
        uf: 'BR',
        priority: 'P2',
        esfera: 'ALL',
        baseUrl: '',
        method: '',
        termsNotes: ''
      });
      setIsAddSourceModalOpen(false);
      setV2Tab('sources');
      setCategoryFilter('TO_VALIDATE');
      reloadAll();
      showFeedback(
        'success',
        `Fonte "${created.shortName}" cadastrada obrigatoriamente como "A validar" (inativa até verificação técnica).`
      );
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleCreateBuyer = async (e) => {
    e.preventDefault();
    if (!newBuyerForm.name.trim()) return;

    try {
      const cityClean =
        newBuyerForm.city.trim() ||
        newBuyerForm.name.replace(/prefeitura( municipal)?( de| do| da)?/i, '').trim();

      const created = await buyerCatalogService.createBuyer(
        {
          tradeName: newBuyerForm.name.trim(),
          legalName: newBuyerForm.name.trim(),
          segment: newBuyerForm.segment,
          uf: newBuyerForm.uf,
          city: cityClean || 'Nacional',
          cnpj: newBuyerForm.cnpj.trim(),
          priority: newBuyerForm.priority,
          officialUrl: newBuyerForm.officialUrl.trim(),
          notes: newBuyerForm.notes.trim(),
          esfera:
            newBuyerForm.segment === 'SANEAMENTO_PRIVADO' ||
            newBuyerForm.segment === 'INDUSTRIA' ||
            newBuyerForm.segment === 'SUCROENERGIA'
              ? 'PRIV'
              : newBuyerForm.segment === 'PREFEITURA_SAAE'
                ? 'M'
                : 'E',
          linkedSourceIds:
            newBuyerForm.segment === 'SANEAMENTO_PRIVADO' || newBuyerForm.segment === 'INDUSTRIA'
              ? []
              : ['source-pncp']
        },
        currentUser?.name || 'Operador'
      );

      // Mantém espelho no repositório legado para compatibilidade reversa se a flag for desligada
      if (newBuyerForm.segment === 'PREFEITURA_SAAE' || newBuyerForm.segment === 'SANEAMENTO_PUBLICO') {
        sourceRepository.addSource({
          name: created.tradeName,
          shortName: created.tradeName,
          category: newBuyerForm.segment === 'SANEAMENTO_PUBLICO' ? 'SANEAMENTO' : 'PREFEITURA',
          uf: created.uf,
          city: created.city,
          baseUrl: created.officialUrl || 'https://pncp.gov.br/app/editais',
          searchFilter: created.cnpj || created.city || created.tradeName,
          description: created.notes || `Monitoramento de editais de ${created.tradeName} (${created.uf}).`
        });
      }

      const shouldSync = newBuyerForm.syncImmediately && created.esfera !== 'PRIV';
      setNewBuyerForm({
        name: '',
        segment: 'PREFEITURA_SAAE',
        uf: 'PE',
        city: '',
        cnpj: '',
        priority: 'P2',
        officialUrl: '',
        notes: '',
        syncImmediately: true
      });
      setIsAddModalOpen(false);
      setV2Tab('buyers');
      reloadAll();

      if (shouldSync) {
        await handleSyncBuyerViaPncp(created);
      } else {
        showFeedback('success', `Comprador "${created.tradeName}" cadastrado com sucesso.`);
      }
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  const handleQuickAddPrefeituraBuyer = async (suggestion) => {
    try {
      const created = await buyerCatalogService.createBuyer(
        {
          tradeName: suggestion.name,
          legalName: suggestion.name,
          segment: 'PREFEITURA_SAAE',
          uf: suggestion.uf || 'BR',
          city: suggestion.city || suggestion.name,
          priority: 'P1',
          officialUrl: suggestion.baseUrl || '',
          notes: suggestion.description || '',
          esfera: 'M',
          linkedSourceIds: ['source-pncp']
        },
        currentUser?.name || 'Operador'
      );
      sourceRepository.addSource(suggestion);
      reloadAll();
      showFeedback('success', `"${created.tradeName}" adicionado ao catálogo de compradores.`);
      await handleSyncBuyerViaPncp(created);
    } catch (err) {
      showFeedback('error', err.message);
    }
  };

  // =========================================================================
  // MODO LEGADO (ROLLBACK IMEDIATO QUANDO v2SourceCatalog === false)
  // =========================================================================
  if (!v2Enabled) {
    const handleSyncLegacyPortal = async (portal) => {
      if (syncingId) return;
      setSyncingId(portal.id);
      showFeedback('info', `Sincronizando editais abertos em "${portal.name}"...`);
      try {
        const res = await executeLegacyPortalSync(portal);
        reloadAll();
        showFeedback(
          'success',
          `Sincronização concluída com "${portal.shortName || portal.name}": ${res.scanned} verificados (${res.added} novos).`
        );
      } catch (err) {
        showFeedback('error', `Aviso ao consultar "${portal.name}": ${err.message}`);
      } finally {
        setSyncingId(null);
      }
    };

    const handleCreateLegacyPortal = async (e) => {
      e.preventDefault();
      if (!newLegacyForm.name.trim()) return;
      const cityClean =
        newLegacyForm.city.trim() ||
        newLegacyForm.name.replace(/prefeitura( municipal)?( de| do| da)?/i, '').trim();
      const created = sourceRepository.addSource({
        name: newLegacyForm.name.trim(),
        shortName: newLegacyForm.name.trim(),
        category: newLegacyForm.category,
        type:
          newLegacyForm.category === 'PREFEITURA'
            ? `Portal Oficial de Licitações — ${cityClean} (${newLegacyForm.uf})`
            : 'Plataforma / Portal de Licitações de Serviços',
        uf: newLegacyForm.uf,
        city: cityClean || 'Município',
        baseUrl: newLegacyForm.baseUrl.trim() || 'https://pncp.gov.br/app/editais',
        searchFilter: newLegacyForm.searchFilter.trim() || cityClean,
        description:
          newLegacyForm.description.trim() ||
          `Monitoramento automático de licitações de serviços em ${cityClean} - ${newLegacyForm.uf}.`
      });
      const shouldSync = newLegacyForm.syncImmediately;
      setNewLegacyForm({
        name: '',
        category: 'PREFEITURA',
        uf: 'PE',
        city: '',
        baseUrl: '',
        searchFilter: '',
        description: '',
        syncImmediately: true
      });
      setIsAddModalOpen(false);
      reloadAll();
      if (shouldSync) {
        await handleSyncLegacyPortal(created);
      } else {
        showFeedback('success', `Portal "${created.name}" conectado com sucesso.`);
      }
    };

    const filteredLegacy = legacySources.filter((s) => {
      if (categoryFilter === 'SANEAMENTO' && s.category !== 'SANEAMENTO') return false;
      if (categoryFilter === 'PREFEITURAS' && s.category !== 'PREFEITURA' && s.category !== 'PLATAFORMA_MUNICIPAL') {
        return false;
      }
      if (categoryFilter === 'NACIONAIS' && s.category !== 'NACIONAL' && s.category !== 'FEDERAL' && s.category !== 'ESTATAL') {
        return false;
      }
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        return (
          (s.name || '').toLowerCase().includes(q) ||
          (s.city || '').toLowerCase().includes(q) ||
          (s.uf || '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    return (
      <div className="v-page">
        {feedbackBanner && (
          <div className={`v-banner v-banner-${feedbackBanner.type}`}>
            {feedbackBanner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
            <span>{feedbackBanner.message}</span>
          </div>
        )}

        <div className="v-page-header">
          <div>
            <h1 className="v-page-title">Portais Conectados</h1>
            <p className="v-page-subtitle">
              Modo clássico ativo (feature flag v2SourceCatalog desligada).
            </p>
          </div>
          <div className="v-actions">
            {canSyncPortals && (
              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => onRefreshAll && onRefreshAll()}
                disabled={isGlobalSyncing}
              >
                <RefreshCw size={14} strokeWidth={1.8} className={isGlobalSyncing ? 'spinning' : ''} />
                <span>{isGlobalSyncing ? 'Sincronizando...' : 'Sincronizar todos'}</span>
              </button>
            )}
            {canManagePortals && (
              <button type="button" className="v-btn v-btn-primary" onClick={() => setIsAddModalOpen(true)}>
                <Plus size={15} strokeWidth={1.9} />
                <span>Conectar portal / prefeitura</span>
              </button>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '14px' }}>
          {filteredLegacy.map((portal) => {
            const catMeta = LEGACY_CATEGORY_LABEL[portal.category] || LEGACY_CATEGORY_LABEL.PREFEITURA;
            const isActive = portal.isActive !== false;
            return (
              <article key={portal.id} className="v-panel" style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '14px', opacity: isActive ? 1 : 0.62 }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                    <span className={`v-tag ${catMeta.tagClass}`}>{catMeta.label}</span>
                    <span style={{ fontSize: '0.74rem', fontWeight: 600, color: isActive ? 'var(--status-success)' : 'var(--text-muted)' }}>
                      {isActive ? 'Conectado' : 'Pausado'}
                    </span>
                  </div>
                  <h3 style={{ fontSize: '0.96rem', fontWeight: 700, margin: '0 0 6px 0' }}>{portal.name}</h3>
                  <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', margin: 0 }}>{portal.description}</p>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  {canSyncPortals && (
                    <button
                      type="button"
                      className="v-btn v-btn-secondary v-btn-sm"
                      onClick={() => handleSyncLegacyPortal(portal)}
                      disabled={Boolean(syncingId)}
                    >
                      <RefreshCw size={12} className={syncingId === portal.id ? 'spinning' : ''} />
                      <span>Sincronizar</span>
                    </button>
                  )}
                  <div style={{ display: 'flex', gap: '4px' }}>
                    {canManagePortals && (
                      <>
                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                          onClick={() => {
                            sourceRepository.toggleActive(portal.id);
                            reloadAll();
                          }}
                          title={isActive ? 'Pausar' : 'Ativar'}
                        >
                          {isActive ? <CheckCircle2 size={14} color="var(--status-success)" /> : <PauseCircle size={14} />}
                        </button>
                        {!portal.isCore && (
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                            onClick={() => {
                              sourceRepository.removeSource(portal.id);
                              reloadAll();
                            }}
                            title="Remover"
                          >
                            <Trash2 size={14} color="var(--status-danger)" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        {isAddModalOpen && (
          <div className="v-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
            <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Conectar Prefeitura ou Portal</h2>
                <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddModalOpen(false)}>
                  <X size={18} />
                </button>
              </div>
              <form onSubmit={handleCreateLegacyPortal} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Nome da Prefeitura, SAAE ou Portal"
                  value={newLegacyForm.name}
                  onChange={(e) => setNewLegacyForm({ ...newLegacyForm, name: e.target.value })}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                  <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddModalOpen(false)}>Cancelar</button>
                  <button type="submit" className="v-btn v-btn-primary">Salvar</button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // MODO V2 FASE 1 — FONTES/CONECTORES x COMPRADORES & ALVOS x EXECUÇÕES
  // =========================================================================
  const coverage = sourceCatalogService.getCoverageMetrics();
  const buyerMetrics = buyerCatalogService.getBuyerMetrics();
  const latestRunBySource = sourceCatalogService.getLatestRunBySource();
  const sourceNameById = new Map(v2Sources.map((s) => [s.id, s.shortName]));

  const filteredV2Sources = v2Sources.filter((s) => {
    if (categoryFilter === 'ACTIVE' && s.status !== SOURCE_STATUS.ATIVA) return false;
    if (categoryFilter === 'TO_VALIDATE' && s.status !== SOURCE_STATUS.A_VALIDAR) return false;
    if (categoryFilter === 'MANUAL' && s.status !== SOURCE_STATUS.DISPONIVEL_MANUALMENTE) return false;
    if (categoryFilter === 'PAUSED' && s.status !== SOURCE_STATUS.PAUSADA) return false;
    if (categoryFilter === 'PRIVATE' && s.sourceType !== 'private_platform') return false;
    if (categoryFilter === 'ESTADUAL_NE' && s.category !== 'PORTAL_ESTADUAL') return false;
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      return (
        (s.name || '').toLowerCase().includes(q) ||
        (s.shortName || '').toLowerCase().includes(q) ||
        (s.method || '').toLowerCase().includes(q) ||
        (s.uf || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const filteredV2Buyers = v2Buyers.filter((b) => {
    if (buyerSegmentFilter === 'SANEAMENTO' && !b.segment.startsWith('SANEAMENTO')) return false;
    if (buyerSegmentFilter === 'ENERGIA_GAS' && b.segment !== 'ENERGIA_GAS') return false;
    if (buyerSegmentFilter === 'INDUSTRIA' && b.segment !== 'INDUSTRIA') return false;
    if (buyerSegmentFilter === 'PORTOS_INFRA' && b.segment !== 'PORTOS_INFRA') return false;
    if (buyerSegmentFilter === 'SUCROENERGIA' && b.segment !== 'SUCROENERGIA') return false;
    if (buyerSegmentFilter === 'MUNICIPAL' && b.segment !== 'PREFEITURA_SAAE') return false;
    if (buyerSegmentFilter === 'PRIVADO' && b.esfera !== 'PRIV') return false;
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      return (
        (b.tradeName || '').toLowerCase().includes(q) ||
        (b.legalName || '').toLowerCase().includes(q) ||
        (b.city || '').toLowerCase().includes(q) ||
        (b.uf || '').toLowerCase().includes(q) ||
        (b.groupName || '').toLowerCase().includes(q) ||
        (b.commercialOwner || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const availableSuggestions = QUICK_PREFEITURA_SUGGESTIONS.filter(
    (sug) => !v2Buyers.some((b) => b.tradeName.toLowerCase() === sug.name.toLowerCase())
  );

  return (
    <div className="v-page">
      {feedbackBanner && (
        <div className={`v-banner v-banner-${feedbackBanner.type}`}>
          {feedbackBanner.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{feedbackBanner.message}</span>
        </div>
      )}

      {migrationMode === 'migration_pending' && (
        <div className="v-banner v-banner-info">
          <Info size={15} />
          <span>
            Catálogo V2 em modo local compatível: aplique <code>migrations/000_all_v2_migrations_bundle.sql</code> no Supabase para ativar persistência em nuvem de fontes, compradores, homologações por empresa e logs de execução.
          </span>
        </div>
      )}

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Fontes, Compradores & Execuções</h1>
          <p className="v-page-subtitle">
            Arquitetura V2 separando conectores técnicos, compradores-alvo e telemetria real de coleta (sem falsos positivos de integração).
          </p>
        </div>

        <div className="v-actions">
          {canSyncPortals && (
            <button
              type="button"
              className="v-btn v-btn-secondary"
              onClick={handleSyncAllActive}
              disabled={isGlobalSyncing}
            >
              <RefreshCw size={14} strokeWidth={1.8} className={isGlobalSyncing ? 'spinning' : ''} />
              <span>{isGlobalSyncing ? 'Sincronizando...' : 'Sincronizar ativos'}</span>
            </button>
          )}

          {canManagePortals && (
            <>
              <button
                type="button"
                className="v-btn v-btn-secondary"
                onClick={() => setIsAddSourceModalOpen(true)}
              >
                <Plug size={14} strokeWidth={1.8} />
                <span>Nova fonte (a validar)</span>
              </button>
              <button
                type="button"
                className="v-btn v-btn-primary"
                onClick={() => setIsAddModalOpen(true)}
              >
                <Plus size={15} strokeWidth={1.9} />
                <span>Cadastrar comprador / prefeitura</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPIs Honesto-by-Design */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Conectores ativos validados</span>
          <span className="v-kpi-value">{coverage.active} / {coverage.total}</span>
          <span className="v-kpi-sub">
            {coverage.toValidate} a validar • {coverage.manual} fluxo manual
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Compradores & alvos</span>
          <span className="v-kpi-value">{buyerMetrics.total}</span>
          <span className="v-kpi-sub">
            {buyerMetrics.p1} prioridade P1 • {buyerMetrics.saneamento} saneamento
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Editais abertos no radar</span>
          <span className="v-kpi-value">{opportunities.length}</span>
          <span className="v-kpi-sub">Base consolidada em produção</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Execuções registradas</span>
          <span className="v-kpi-value">{v2Runs.length}</span>
          <span className="v-kpi-sub">
            {v2Runs[0] ? `Última: ${formatDateTimeBr(v2Runs[0].startedAt)}` : 'Aguardando próximo ciclo'}
          </span>
        </div>
      </div>

      {/* Navegação Principal das 3 Abas V2 */}
      <div className="v-toolbar">
        <div className="v-segmented">
          <button
            type="button"
            className={`v-segmented-btn ${v2Tab === 'sources' ? 'active' : ''}`}
            onClick={() => {
              setV2Tab('sources');
              setSearchText('');
            }}
          >
            <Plug size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Conectores & Plataformas ({v2Sources.length})
          </button>
          <button
            type="button"
            className={`v-segmented-btn ${v2Tab === 'buyers' ? 'active' : ''}`}
            onClick={() => {
              setV2Tab('buyers');
              setSearchText('');
            }}
          >
            <Building2 size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Compradores & Alvos ({v2Buyers.length})
          </button>
          <button
            type="button"
            className={`v-segmented-btn ${v2Tab === 'runs' ? 'active' : ''}`}
            onClick={() => {
              setV2Tab('runs');
              setSearchText('');
            }}
          >
            <Activity size={13} style={{ marginRight: '5px', verticalAlign: '-2px' }} />
            Execuções & Logs ({v2Runs.length})
          </button>
        </div>

        {v2Tab !== 'runs' && (
          <div className="v-search-field" style={{ maxWidth: '320px' }}>
            <Search size={14} strokeWidth={1.75} color="var(--text-light)" />
            <input
              type="text"
              placeholder={
                v2Tab === 'sources'
                  ? 'Filtrar conector, método ou UF...'
                  : 'Filtrar comprador, estado, cidade ou grupo...'
              }
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>
        )}
      </div>

      {/* ==================== ABA 1: CONECTORES & PLATAFORMAS ==================== */}
      {v2Tab === 'sources' && (
        <>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
            {[
              { id: 'ALL', label: `Todos (${v2Sources.length})` },
              { id: 'ACTIVE', label: `Ativos (${coverage.active})` },
              { id: 'TO_VALIDATE', label: `A validar (${coverage.toValidate})` },
              { id: 'MANUAL', label: `Fluxo manual (${coverage.manual})` },
              ...(coverage.paused > 0 ? [{ id: 'PAUSED', label: `Pausadas (${coverage.paused})` }] : []),
              { id: 'PRIVATE', label: `Privados B2B (${v2Sources.filter((s) => s.sourceType === 'private_platform').length})` },
              { id: 'ESTADUAL_NE', label: `Estaduais (${v2Sources.filter((s) => s.category === 'PORTAL_ESTADUAL').length})` }
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`v-btn v-btn-sm ${categoryFilter === f.id ? 'v-btn-primary' : 'v-btn-secondary'}`}
                onClick={() => setCategoryFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '14px' }}>
            {filteredV2Sources.map((source) => {
              const statusMeta = SOURCE_STATUS_META[source.status] || SOURCE_STATUS_META.a_validar;
              const typeMeta = SOURCE_TYPE_META[source.sourceType] || SOURCE_TYPE_META.public_portal;
              const oppCount = countOpportunitiesForSource(source);
              const lastRun = latestRunBySource.get(source.id);
              const isSyncingThis = syncingId === source.id;
              const isValidatedActive = source.status === SOURCE_STATUS.ATIVA;

              return (
                <article
                  key={source.id}
                  className="v-panel"
                  style={{
                    padding: '18px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '14px'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '10px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className={`v-tag ${typeMeta.tagClass}`}>{typeMeta.label}</span>
                        <span className="v-tag">{source.priority}</span>
                        {source.executionMode === 'server_only' && (
                          <span className="v-tag v-tag-info" title="API oficial sem CORS: coleta exclusiva via robô server-side">
                            Server-side
                          </span>
                        )}
                      </div>
                      <span className={`v-tag ${statusMeta.tagClass}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <span className="v-dot" style={{ background: statusMeta.dotColor }} />
                        {statusMeta.label}
                      </span>
                    </div>

                    <h3 style={{ fontSize: '0.96rem', fontWeight: 700, margin: '0 0 6px 0', lineHeight: 1.35 }}>
                      {source.name}
                    </h3>

                    <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: '8px' }}>
                      <strong>Método:</strong> {source.method}
                    </div>

                    <p style={{ fontSize: '0.79rem', color: 'var(--text-secondary)', lineHeight: 1.46, margin: 0 }}>
                      {source.termsNotes}
                    </p>
                  </div>

                  <div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '9px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-default)',
                        marginBottom: '12px',
                        fontSize: '0.78rem'
                      }}
                    >
                      <div>
                        <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>
                          {isValidatedActive ? 'Editais no radar' : 'Mencionados via PNCP'}
                        </span>
                        <strong className="tabular" style={{ color: oppCount > 0 ? 'var(--status-success)' : 'var(--text-secondary)' }}>
                          {oppCount} {oppCount === 1 ? 'edital' : 'editais'}
                        </strong>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>Última execução</span>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>
                          {lastRun
                            ? `${formatDateTimeBr(lastRun.startedAt)} (${lastRun.totalRead} lidos)`
                            : formatDateTimeBr(source.lastSuccessAt)}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {isValidatedActive && source.executionMode === 'server_only' ? (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '0.74rem',
                              color: 'var(--status-info)',
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-sm)',
                              background: 'var(--bg-subtle)'
                            }}
                          >
                            <ShieldCheck size={12} />
                            API oficial via robô 24/7 (CORS restrito)
                          </span>
                        ) : isValidatedActive && canSyncPortals ? (
                          <button
                            type="button"
                            className="v-btn v-btn-secondary v-btn-sm"
                            onClick={() => handleSyncActiveSource(source)}
                            disabled={Boolean(syncingId)}
                          >
                            <RefreshCw size={12} className={isSyncingThis ? 'spinning' : ''} />
                            <span>{isSyncingThis ? 'Buscando...' : 'Sincronizar agora'}</span>
                          </button>
                        ) : (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              fontSize: '0.74rem',
                              color: 'var(--text-muted)',
                              padding: '4px 8px',
                              borderRadius: 'var(--radius-sm)',
                              background: 'var(--bg-subtle)'
                            }}
                          >
                            <ShieldCheck size={12} />
                            {source.status === SOURCE_STATUS.DISPONIVEL_MANUALMENTE
                              ? 'Gestão manual / convites'
                              : 'Candidato — a validar'}
                          </span>
                        )}

                        {oppCount > 0 && (
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm"
                            onClick={() => {
                              if (onNavigateToOpportunities) {
                                onNavigateToOpportunities({
                                  searchQuery: source.id === 'source-pncp' ? '' : source.shortName
                                });
                              }
                            }}
                          >
                            <FileText size={12} />
                            <span>Editais</span>
                          </button>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                        {canManagePortals && (
                          <select
                            aria-label={`Estado de integração de ${source.shortName}`}
                            className="v-select"
                            style={{ width: 'auto', fontSize: '0.72rem', padding: '3px 6px' }}
                            value={source.status}
                            onChange={(e) => handleUpdateSourceStatus(source, e.target.value)}
                          >
                            {(VALIDATED_PUBLIC_SOURCE_IDS.includes(source.id)
                              ? [SOURCE_STATUS.ATIVA, ...CONSOLE_EDITABLE_SOURCE_STATUSES]
                              : CONSOLE_EDITABLE_SOURCE_STATUSES
                            ).map((st) => (
                              <option key={st} value={st}>
                                {SOURCE_STATUS_META[st]?.label || st}
                              </option>
                            ))}
                          </select>
                        )}
                        {source.docsUrl && (
                          <a
                            href={source.docsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="v-btn v-btn-ghost v-btn-sm"
                            title="Documentação oficial"
                          >
                            Docs
                          </a>
                        )}
                        {source.baseUrl && (
                          <a
                            href={source.baseUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                            title="Abrir portal oficial"
                          >
                            <ExternalLink size={14} strokeWidth={1.75} />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* ==================== ABA 2: COMPRADORES & ALVOS ==================== */}
      {v2Tab === 'buyers' && (
        <>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
            {[
              { id: 'ALL', label: `Todos (${v2Buyers.length})` },
              { id: 'SANEAMENTO', label: `Saneamento (${buyerMetrics.saneamento})` },
              { id: 'ENERGIA_GAS', label: `Energia & Gás (${v2Buyers.filter((b) => b.segment === 'ENERGIA_GAS').length})` },
              { id: 'INDUSTRIA', label: `Indústria (${v2Buyers.filter((b) => b.segment === 'INDUSTRIA').length})` },
              { id: 'PORTOS_INFRA', label: `Portos & Infra (${v2Buyers.filter((b) => b.segment === 'PORTOS_INFRA').length})` },
              { id: 'SUCROENERGIA', label: `Sucroenergia (${v2Buyers.filter((b) => b.segment === 'SUCROENERGIA').length})` },
              { id: 'MUNICIPAL', label: 'Prefeituras & SAAEs' },
              { id: 'PRIVADO', label: `Privados (${buyerMetrics.privados})` }
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                className={`v-btn v-btn-sm ${buyerSegmentFilter === f.id ? 'v-btn-primary' : 'v-btn-secondary'}`}
                onClick={() => setBuyerSegmentFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))', gap: '14px' }}>
            {filteredV2Buyers.map((buyer) => {
              const segMeta = BUYER_SEGMENT_META[buyer.segment] || BUYER_SEGMENT_META.ORGAO_PUBLICO;
              const supMeta = SUPPLIER_STATUS_META[buyer.supplierStatus] || SUPPLIER_STATUS_META.alvo_identificado;
              const editalCount = countOpportunitiesForBuyer(buyer);
              const isSyncingThis = syncingId === buyer.id;

              return (
                <article
                  key={buyer.id}
                  className="v-panel"
                  style={{
                    padding: '18px 20px',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '12px'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '10px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        <span className={`v-tag ${segMeta.tagClass}`}>{segMeta.label}</span>
                        <span className="v-tag">{buyer.priority}</span>
                      </div>
                      <span className={`v-tag ${supMeta.tagClass}`}>{supMeta.label}</span>
                    </div>

                    <h3 style={{ fontSize: '0.96rem', fontWeight: 700, margin: '0 0 4px 0', lineHeight: 1.35 }}>
                      {buyer.tradeName}
                    </h3>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: '8px', flexWrap: 'wrap' }}>
                      <MapPin size={12} strokeWidth={1.75} />
                      <span>
                        {buyer.city || 'Nacional'}
                        {buyer.uf && buyer.uf !== 'BR' ? ` • ${buyer.uf}` : ''}
                      </span>
                      {buyer.groupName && <span>• {buyer.groupName}</span>}
                    </div>

                    {buyer.notes && (
                      <p style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', lineHeight: 1.45, margin: '0 0 8px 0' }}>
                        {buyer.notes}
                      </p>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginTop: '6px' }}>
                      {(buyer.linkedSourceIds || []).length > 0 ? (
                        buyer.linkedSourceIds.map((sid) => (
                          <span key={sid} className="v-tag" style={{ fontSize: '0.69rem' }}>
                            {sourceNameById.get(sid) || sid}
                          </span>
                        ))
                      ) : (
                        <span className="v-tag" style={{ fontSize: '0.69rem' }}>
                          Portal próprio / homologação direta
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--bg-subtle)',
                        border: '1px solid var(--border-default)',
                        marginBottom: '10px',
                        fontSize: '0.78rem'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                        <div>
                          <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>Editais no radar</span>
                          <strong className="tabular" style={{ color: editalCount > 0 ? 'var(--status-success)' : 'var(--text-secondary)' }}>
                            {editalCount} {editalCount === 1 ? 'edital' : 'editais'}
                          </strong>
                        </div>
                        {buyer.commercialOwner && (
                          <div style={{ textAlign: 'right' }}>
                            <span style={{ color: 'var(--text-muted)', display: 'block', fontSize: '0.69rem' }}>Responsável</span>
                            <span style={{ fontSize: '0.74rem', fontWeight: 600 }}>{buyer.commercialOwner}</span>
                          </div>
                        )}
                      </div>

                      {/* Homologação separada por empresa (Excelência Ambiental x Veeluen Solutions) */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                        {[
                          { cid: 'excelencia-ambiental', label: 'Excelência Amb.' },
                          { cid: 'veeluen-solutions', label: 'Veeluen Sol.' }
                        ].map(({ cid, label }) => {
                          const compStatus = buyer.supplierStatusByCompany?.[cid] || buyer.supplierStatus || 'alvo_identificado';
                          return (
                            <div key={cid}>
                              <span style={{ display: 'block', fontSize: '0.67rem', color: 'var(--text-muted)', marginBottom: '2px' }}>
                                {label}
                              </span>
                              {canManagePortals ? (
                                <select
                                  aria-label={`Homologação ${label} em ${buyer.tradeName}`}
                                  className="v-select"
                                  style={{ width: '100%', fontSize: '0.71rem', padding: '3px 6px' }}
                                  value={compStatus}
                                  onChange={(e) => handleUpdateCompanyHomologation(buyer, cid, e.target.value)}
                                >
                                  {Object.entries(SUPPLIER_STATUS_META).map(([key, meta]) => (
                                    <option key={key} value={key}>
                                      {meta.label}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                                  {SUPPLIER_STATUS_META[compStatus]?.label || compStatus}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {buyer.nextAction && (
                        <div style={{ fontSize: '0.73rem', color: 'var(--text-secondary)', borderTop: '1px solid var(--border-default)', paddingTop: '6px' }}>
                          <strong>Próxima ação:</strong> {buyer.nextAction}
                        </div>
                      )}
                    </div>

                    {expandedBuyerId === buyer.id && canManagePortals && (
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--radius-md)',
                          border: '1px solid var(--border-default)',
                          background: 'var(--bg-surface)',
                          marginBottom: '10px',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: '8px',
                          fontSize: '0.76rem'
                        }}
                      >
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
                          <div>
                            <label className="v-label" style={{ fontSize: '0.69rem' }}>Responsável comercial</label>
                            <input
                              type="text"
                              className="v-input"
                              style={{ fontSize: '0.76rem', padding: '5px 8px' }}
                              placeholder="Ex: Equipe Comercial PE"
                              value={buyerTrackingDraft.commercialOwner}
                              onChange={(e) =>
                                setBuyerTrackingDraft((prev) => ({ ...prev, commercialOwner: e.target.value }))
                              }
                            />
                          </div>
                          <div>
                            <label className="v-label" style={{ fontSize: '0.69rem' }}>Portal de fornecedores</label>
                            <input
                              type="url"
                              className="v-input"
                              style={{ fontSize: '0.76rem', padding: '5px 8px' }}
                              placeholder="https://..."
                              value={buyerTrackingDraft.supplierPortalUrl}
                              onChange={(e) =>
                                setBuyerTrackingDraft((prev) => ({ ...prev, supplierPortalUrl: e.target.value }))
                              }
                            />
                          </div>
                        </div>
                        <div>
                          <label className="v-label" style={{ fontSize: '0.69rem' }}>Próxima ação comercial</label>
                          <input
                            type="text"
                            className="v-input"
                            style={{ fontSize: '0.76rem', padding: '5px 8px' }}
                            placeholder="Ex: Solicitar cadastro de fornecedor e enviar CATs"
                            value={buyerTrackingDraft.nextAction}
                            onChange={(e) =>
                              setBuyerTrackingDraft((prev) => ({ ...prev, nextAction: e.target.value }))
                            }
                          />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            type="button"
                            className="v-btn v-btn-primary v-btn-sm"
                            onClick={() => handleSaveBuyerTracking(buyer)}
                          >
                            Salvar acompanhamento
                          </button>
                        </div>

                        <div style={{ borderTop: '1px solid var(--border-default)', paddingTop: '8px' }}>
                          <div style={{ fontWeight: 600, fontSize: '0.72rem', marginBottom: '5px' }}>
                            Histórico de contatos ({(buyer.contactHistory || []).length})
                          </div>
                          <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                            <input
                              type="text"
                              className="v-input"
                              style={{ fontSize: '0.74rem', padding: '4px 7px', flex: 1 }}
                              placeholder="Registrar contato / retorno..."
                              value={buyerTrackingDraft.contactSummary}
                              onChange={(e) =>
                                setBuyerTrackingDraft((prev) => ({ ...prev, contactSummary: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              className="v-btn v-btn-secondary v-btn-sm"
                              onClick={() => handleAddBuyerContact(buyer)}
                              disabled={!buyerTrackingDraft.contactSummary.trim()}
                            >
                              Registrar
                            </button>
                          </div>
                          {(buyer.contactHistory || []).slice(0, 3).map((c) => (
                            <div key={c.id} style={{ fontSize: '0.71rem', color: 'var(--text-muted)', marginBottom: '3px' }}>
                              <strong>{formatDateTimeBr(c.date)}</strong> • {c.summary} ({c.actor})
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        {canSyncPortals && buyer.esfera !== 'PRIV' && (
                          <button
                            type="button"
                            className="v-btn v-btn-secondary v-btn-sm"
                            onClick={() => handleSyncBuyerViaPncp(buyer)}
                            disabled={Boolean(syncingId)}
                          >
                            <RefreshCw size={12} className={isSyncingThis ? 'spinning' : ''} />
                            <span>{isSyncingThis ? 'Buscando...' : 'Buscar PNCP'}</span>
                          </button>
                        )}

                        {canManagePortals && (
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm"
                            onClick={() => handleToggleBuyerTracking(buyer)}
                          >
                            <span>{expandedBuyerId === buyer.id ? 'Fechar gestão' : 'Gestão comercial'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm"
                          onClick={() => {
                            if (onNavigateToOpportunities) {
                              const q =
                                buyer.id === 'buyer-prefeituras-saaes'
                                  ? 'MUNICIPIO'
                                  : buyer.tradeName || '';
                              onNavigateToOpportunities({ searchQuery: q });
                            }
                          }}
                        >
                          <FileText size={12} />
                          <span>Editais</span>
                        </button>
                      </div>

                      {(buyer.supplierPortalUrl || buyer.officialUrl) && (
                        <a
                          href={buyer.supplierPortalUrl || buyer.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                          title="Abrir página oficial do comprador"
                        >
                          <ExternalLink size={14} strokeWidth={1.75} />
                        </a>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {canManagePortals && availableSuggestions.length > 0 && (
            <section className="v-panel" style={{ padding: '18px 20px', marginTop: '16px' }}>
              <h3 style={{ fontSize: '0.92rem', margin: '0 0 4px 0' }}>Cadastro rápido de Prefeituras / SAAEs</h3>
              <p style={{ fontSize: '0.8rem', color: 'var(--text-muted)', margin: '0 0 12px 0' }}>
                Adicione rapidamente compradores municipais ao catálogo V2 vinculados ao PNCP oficial.
              </p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {availableSuggestions.map((sug, index) => (
                  <button
                    key={index}
                    type="button"
                    className="v-btn v-btn-secondary v-btn-sm"
                    onClick={() => handleQuickAddPrefeituraBuyer(sug)}
                  >
                    <Plus size={13} />
                    <span>{sug.name}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {/* ==================== ABA 3: EXECUÇÕES & LOGS ==================== */}
      {v2Tab === 'runs' && (
        <section className="v-panel" style={{ padding: '18px 20px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
            <div>
              <h3 style={{ fontSize: '0.95rem', margin: '0 0 3px 0' }}>Histórico de Execuções por Fonte (`source_runs`)</h3>
              <p style={{ fontSize: '0.78rem', color: 'var(--text-muted)', margin: 0 }}>
                Telemetria dedicada de ingestão, separada da trilha de auditoria administrativa para preservar desempenho e legibilidade.
              </p>
            </div>
            <button
              type="button"
              className="v-btn v-btn-secondary v-btn-sm"
              onClick={() => sourceCatalogService.syncWithCloud().then(reloadAll)}
            >
              <RefreshCw size={12} />
              <span>Atualizar logs</span>
            </button>
          </div>

          {v2Runs.length === 0 ? (
            <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.84rem' }}>
              <Clock size={22} style={{ marginBottom: '8px', opacity: 0.6 }} />
              <div>Nenhuma execução registrada nesta sessão ainda.</div>
              <div style={{ fontSize: '0.76rem', marginTop: '4px' }}>
                Use "Sincronizar agora" no conector PNCP ou aguarde o próximo ciclo do robô 24/7.
              </div>
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="v-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid var(--border-default)' }}>
                    <th style={{ padding: '8px 10px' }}>Início</th>
                    <th style={{ padding: '8px 10px' }}>Fonte</th>
                    <th style={{ padding: '8px 10px' }}>Gatilho</th>
                    <th style={{ padding: '8px 10px' }}>Status</th>
                    <th style={{ padding: '8px 10px' }}>Duração</th>
                    <th style={{ padding: '8px 10px' }}>Lidos / Novos / Dup.</th>
                    <th style={{ padding: '8px 10px' }}>Observação / Erro</th>
                  </tr>
                </thead>
                <tbody>
                  {v2Runs.map((run) => {
                    const meta = RUN_STATUS_META[run.status] || RUN_STATUS_META.success;
                    return (
                      <tr key={run.runKey || run.id} style={{ borderBottom: '1px solid var(--border-default)' }}>
                        <td className="tabular" style={{ padding: '9px 10px', whiteSpace: 'nowrap' }}>
                          {formatDateTimeBr(run.startedAt)}
                        </td>
                        <td style={{ padding: '9px 10px', fontWeight: 600 }}>
                          {sourceNameById.get(run.sourceId) || run.sourceId}
                        </td>
                        <td style={{ padding: '9px 10px' }}>{run.triggerType}</td>
                        <td style={{ padding: '9px 10px' }}>
                          <span className={`v-tag ${meta.tagClass}`}>{meta.label}</span>
                        </td>
                        <td className="tabular" style={{ padding: '9px 10px' }}>
                          {run.durationMs ? `${(run.durationMs / 1000).toFixed(1)}s` : '—'}
                        </td>
                        <td className="tabular" style={{ padding: '9px 10px' }}>
                          {run.totalRead} / <strong>{run.newCount}</strong> / {run.duplicateCount}
                        </td>
                        <td style={{ padding: '9px 10px', color: run.errorMessage ? 'var(--status-danger)' : 'var(--text-muted)' }}>
                          {run.errorMessage || run.metadata?.buyerName || 'Execução concluída'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Modal Cadastrar Novo Comprador / Prefeitura */}
      {isAddModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAddModalOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Cadastrar Comprador ou Prefeitura</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateBuyer} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="v-label">Nome da Prefeitura, SAAE, Estatal ou Empresa-Alvo *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Ex: Prefeitura Municipal de Caruaru, SAAE Alagoinhas ou Usina Coruripe"
                  value={newBuyerForm.name}
                  onChange={(e) => setNewBuyerForm({ ...newBuyerForm, name: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 86px 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Segmento</label>
                  <select
                    className="v-select"
                    value={newBuyerForm.segment}
                    onChange={(e) => setNewBuyerForm({ ...newBuyerForm, segment: e.target.value })}
                  >
                    {Object.entries(BUYER_SEGMENT_META).map(([key, meta]) => (
                      <option key={key} value={key}>{meta.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="v-label">UF</label>
                  <select
                    className="v-select"
                    value={newBuyerForm.uf}
                    onChange={(e) => setNewBuyerForm({ ...newBuyerForm, uf: e.target.value })}
                  >
                    {UF_LIST.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
                  </select>
                </div>

                <div>
                  <label className="v-label">Prioridade</label>
                  <select
                    className="v-select"
                    value={newBuyerForm.priority}
                    onChange={(e) => setNewBuyerForm({ ...newBuyerForm, priority: e.target.value })}
                  >
                    <option value="P1">P1 — Alta</option>
                    <option value="P2">P2 — Média</option>
                    <option value="P3">P3 — Monitorar</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Município</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Caruaru"
                    value={newBuyerForm.city}
                    onChange={(e) => setNewBuyerForm({ ...newBuyerForm, city: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">CNPJ (opcional)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="00.000.000/0001-00"
                    value={newBuyerForm.cnpj}
                    onChange={(e) => setNewBuyerForm({ ...newBuyerForm, cnpj: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <label className="v-label">URL oficial de licitações ou portal de fornecedores</label>
                <input
                  type="url"
                  className="v-input"
                  placeholder="https://..."
                  value={newBuyerForm.officialUrl}
                  onChange={(e) => setNewBuyerForm({ ...newBuyerForm, officialUrl: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Observações operacionais</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: Publica no PNCP e PE-Integrado; exige cadastro anual"
                  value={newBuyerForm.notes}
                  onChange={(e) => setNewBuyerForm({ ...newBuyerForm, notes: e.target.value })}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={newBuyerForm.syncImmediately}
                  onChange={(e) => setNewBuyerForm({ ...newBuyerForm, syncImmediately: e.target.checked })}
                />
                <span>Consultar editais abertos no PNCP ao salvar (para compradores públicos)</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Cadastrar comprador
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Cadastrar Nova Fonte / Plataforma (nasce obrigatoriamente como A VALIDAR) */}
      {isAddSourceModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsAddSourceModalOpen(false)}>
          <div className="v-modal-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Cadastrar Nova Fonte / Plataforma</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsAddSourceModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="v-banner v-banner-info" style={{ marginBottom: '12px', fontSize: '0.78rem' }}>
              <Info size={14} />
              <span>
                Regra V2 Fase 1: toda nova fonte nasce obrigatoriamente no estado <strong>A validar</strong> (inativa) até validação técnica de API/termos.
              </span>
            </div>

            <form onSubmit={handleCreateSource} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Nome oficial da fonte ou plataforma *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="Ex: Comprasnet Bahia"
                    value={newSourceForm.name}
                    onChange={(e) => setNewSourceForm({ ...newSourceForm, name: e.target.value })}
                  />
                </div>
                <div>
                  <label className="v-label">Nome curto</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Comprasnet BA"
                    value={newSourceForm.shortName}
                    onChange={(e) => setNewSourceForm({ ...newSourceForm, shortName: e.target.value })}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 86px 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Tipo</label>
                  <select
                    className="v-select"
                    value={newSourceForm.sourceType}
                    onChange={(e) => setNewSourceForm({ ...newSourceForm, sourceType: e.target.value })}
                  >
                    {Object.entries(SOURCE_TYPE_META).map(([key, meta]) => (
                      <option key={key} value={key}>{meta.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="v-label">UF</label>
                  <select
                    className="v-select"
                    value={newSourceForm.uf}
                    onChange={(e) => setNewSourceForm({ ...newSourceForm, uf: e.target.value })}
                  >
                    {UF_LIST.map((uf) => <option key={uf} value={uf}>{uf}</option>)}
                  </select>
                </div>
                <div>
                  <label className="v-label">Prioridade</label>
                  <select
                    className="v-select"
                    value={newSourceForm.priority}
                    onChange={(e) => setNewSourceForm({ ...newSourceForm, priority: e.target.value })}
                  >
                    <option value="P1">P1 — 1ª Onda</option>
                    <option value="P2">P2 — 2ª Onda</option>
                    <option value="P3">P3 — Expansão</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="v-label">URL inicial (deixe vazio se ainda a localizar)</label>
                <input
                  type="url"
                  className="v-input"
                  placeholder="https://..."
                  value={newSourceForm.baseUrl}
                  onChange={(e) => setNewSourceForm({ ...newSourceForm, baseUrl: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">Método candidato / notas de validação</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: Verificar se publica no PNCP e consultar robots.txt"
                  value={newSourceForm.termsNotes}
                  onChange={(e) => setNewSourceForm({ ...newSourceForm, termsNotes: e.target.value })}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsAddSourceModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Cadastrar como A validar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
