import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  FolderLock,
  FileText,
  Plus,
  Search,
  Download,
  ExternalLink,
  RefreshCw,
  Edit3,
  Trash2,
  Eye,
  X,
  CheckCircle2,
  AlertTriangle,
  Clock,
  XCircle,
  ShieldCheck,
  Upload,
  Link as LinkIcon,
  Award,
  RotateCcw,
  FileSpreadsheet,
  Info,
  Building2,
  Tag
} from 'lucide-react';
import {
  documentVaultCloudService,
  VAULT_CATEGORIES,
  VAULT_SUBCATEGORY_SUGGESTIONS,
  VAULT_HEALTH,
  computeDocumentHealth,
  isPermanentDocument,
  isLegacySeedTemplate,
  formatDateBR,
  toIsoDateInput,
  computeFileSha256,
  formatFileSize,
  hasDownloadableAttachment,
  openOrDownloadDocument,
  exportVaultToCsv
} from '../services/documentVaultCloudService';
import { EventBus } from '../services/eventBus';
import './DocumentVaultView.css';

const MAX_INLINE_FILE_BYTES = 2.5 * 1024 * 1024; // 2,5 MB para armazenamento direto no banco

const CATEGORY_TABS = [
  { id: 'ALL', label: 'Todos' },
  { id: 'Fiscal', label: 'Certidões Fiscais' },
  { id: 'Jurídico', label: 'Jurídico' },
  { id: 'CAT', label: 'Atestados & CATs' },
  { id: 'Técnico', label: 'Técnico & SST' },
  { id: 'OUTROS_GROUP', label: 'Econômico & Equip.' }
];

function createEmptyForm(defaultCompanyId = 'veeluen-solutions') {
  return {
    companyId: defaultCompanyId,
    name: '',
    category: 'Fiscal',
    subCategory: '',
    documentNumber: '',
    issuer: '',
    issueDate: new Date().toISOString().slice(0, 10),
    expiryDate: '',
    noExpiry: false,
    version: 'v1.0',
    description: '',
    observations: '',
    fileUrl: '',
    fileName: '',
    fileSize: '',
    fileMimeType: '',
    fileDataUrl: '',
    hash: '',
    responsibleTechnical: '',
    creaRegistration: '',
    artNumber: '',
    catNumber: '',
    tagsText: ''
  };
}

export default function DocumentVaultView({
  selectedCompanyScope = 'ALL',
  onSelectCompanyScope,
  currentUser = null,
  permissions = null
}) {
  const lockedScope = permissions?.lockedCompanyScope || null;
  const canManage = permissions ? permissions.canManageVault !== false : true;
  const canDelete = permissions ? permissions.canDeleteVault === true : true;
  const effectiveScope = lockedScope || selectedCompanyScope || 'ALL';

  const [documents, setDocuments] = useState(() => documentVaultCloudService.getAll());
  const [isSyncing, setIsSyncing] = useState(true);
  const [activeCategoryTab, setActiveCategoryTab] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL'); // 'ALL' | 'REGULAR' | 'EXPIRING' | 'EXPIRED'
  const [searchQuery, setSearchQuery] = useState('');
  const [feedback, setFeedback] = useState(null);

  // Drawer de detalhes
  const [selectedDoc, setSelectedDoc] = useState(null);

  // Modal de criação / edição / renovação
  const [modalMode, setModalMode] = useState(null); // null | 'create' | 'edit' | 'renew'
  const [editingDoc, setEditingDoc] = useState(null);
  const [formData, setFormData] = useState(() =>
    createEmptyForm(lockedScope || (effectiveScope !== 'ALL' ? effectiveScope : 'veeluen-solutions'))
  );
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const fileInputRef = useRef(null);

  // Confirmações seguras (sem window.confirm)
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState(null);
  const [confirmPurgeSeeds, setConfirmPurgeSeeds] = useState(false);
  const [isPurging, setIsPurging] = useState(false);

  const showToast = (type, message) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4500);
  };

  useEffect(() => {
    let cancelled = false;
    const unsub = EventBus.subscribe('vellia-vault-updated', (payload) => {
      const nextList = payload?.documents || documentVaultCloudService.getAll();
      setDocuments(nextList);
      setSelectedDoc((prev) => (prev ? nextList.find((d) => d.id === prev.id) || null : null));
    });

    documentVaultCloudService
      .syncWithCloud()
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setIsSyncing(false);
      });

    return () => {
      cancelled = true;
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  const handleManualSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const res = await documentVaultCloudService.syncWithCloud();
      showToast('success', `Cofre atualizado em nuvem (${res.count} documentos sincronizados).`);
    } catch (err) {
      showToast('error', err.message || 'Não foi possível sincronizar o cofre.');
    } finally {
      setIsSyncing(false);
    }
  };

  // Escopo de empresa aplicado a toda a tela
  const scopedDocuments = useMemo(() => {
    return documents.filter((d) => {
      if (effectiveScope === 'ALL') return true;
      return d.companyId === effectiveScope;
    });
  }, [documents, effectiveScope]);

  const seedTemplatesCount = useMemo(() => {
    return scopedDocuments.filter((d) => isLegacySeedTemplate(d)).length;
  }, [scopedDocuments]);

  // Métricas reais calculadas contra a data de hoje
  const kpis = useMemo(() => {
    let valid = 0;
    let permanent = 0;
    let expiringSoon = 0;
    let critical = 0;
    let expired = 0;

    for (const d of scopedDocuments) {
      const h = computeDocumentHealth(d);
      if (h.code === VAULT_HEALTH.VENCIDO) expired++;
      else if (h.code === VAULT_HEALTH.CRITICO) {
        critical++;
        expiringSoon++;
      } else if (h.code === VAULT_HEALTH.ATENCAO) {
        expiringSoon++;
      } else if (h.code === VAULT_HEALTH.PERMANENTE) {
        permanent++;
      } else {
        valid++;
      }
    }

    return {
      total: scopedDocuments.length,
      regular: valid + permanent,
      valid,
      permanent,
      expiringSoon,
      critical,
      expired
    };
  }, [scopedDocuments]);

  // Lista filtrada e ordenada por urgência (vencidos -> críticos -> atenção -> válidos -> permanentes)
  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return scopedDocuments
      .map((doc) => ({ doc, health: computeDocumentHealth(doc) }))
      .filter(({ doc, health }) => {
        if (activeCategoryTab !== 'ALL') {
          if (activeCategoryTab === 'Técnico') {
            if (doc.category !== 'Técnico' && doc.category !== 'Trabalhista e SST') return false;
          } else if (activeCategoryTab === 'OUTROS_GROUP') {
            if (
              doc.category !== 'Econômico-financeiro' &&
              doc.category !== 'Equipamentos' &&
              doc.category !== 'Outros'
            ) {
              return false;
            }
          } else if (doc.category !== activeCategoryTab) {
            return false;
          }
        }

        if (statusFilter === 'EXPIRED' && health.code !== VAULT_HEALTH.VENCIDO) return false;
        if (
          statusFilter === 'EXPIRING' &&
          health.code !== VAULT_HEALTH.CRITICO &&
          health.code !== VAULT_HEALTH.ATENCAO
        ) {
          return false;
        }
        if (
          statusFilter === 'REGULAR' &&
          health.code !== VAULT_HEALTH.VALIDO &&
          health.code !== VAULT_HEALTH.PERMANENTE
        ) {
          return false;
        }

        if (q) {
          const hay = [
            doc.name,
            doc.documentNumber,
            doc.issuer,
            doc.category,
            doc.subCategory,
            doc.companyName,
            doc.description,
            doc.responsibleTechnical,
            doc.artNumber,
            doc.catNumber,
            ...(Array.isArray(doc.tags) ? doc.tags : [])
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (a.health.sortWeight !== b.health.sortWeight) {
          return a.health.sortWeight - b.health.sortWeight;
        }
        if (a.health.daysLeft !== null && b.health.daysLeft !== null) {
          return a.health.daysLeft - b.health.daysLeft;
        }
        return String(a.doc.name || '').localeCompare(String(b.doc.name || ''), 'pt-BR');
      });
  }, [scopedDocuments, activeCategoryTab, statusFilter, searchQuery]);

  // Abertura de modais
  const openCreateModal = () => {
    const defaultCompany =
      lockedScope || (effectiveScope !== 'ALL' ? effectiveScope : 'veeluen-solutions');
    setEditingDoc(null);
    setFormData(createEmptyForm(defaultCompany));
    setFormError('');
    setModalMode('create');
  };

  const openEditModal = (doc) => {
    const permanent = isPermanentDocument(doc);
    setEditingDoc(doc);
    setFormData({
      companyId: doc.companyId || 'veeluen-solutions',
      name: doc.name || '',
      category: doc.category || 'Fiscal',
      subCategory: doc.subCategory || '',
      documentNumber: doc.documentNumber || '',
      issuer: doc.issuer || '',
      issueDate: toIsoDateInput(doc.issueDate),
      expiryDate: permanent ? '' : toIsoDateInput(doc.expiryDate),
      noExpiry: permanent,
      version: doc.version || 'v1.0',
      description: doc.description || '',
      observations: doc.observations || '',
      fileUrl: /^https?:\/\//i.test(String(doc.fileUrl || '')) ? doc.fileUrl : '',
      fileName: doc.fileName || '',
      fileSize: doc.fileSize || '',
      fileMimeType: doc.fileMimeType || '',
      fileDataUrl: doc.fileDataUrl || '',
      hasEmbeddedFile: Boolean(doc.hasEmbeddedFile || doc.fileDataUrl),
      _removeEmbeddedFile: false,
      hash: doc.hash || '',
      responsibleTechnical: doc.responsibleTechnical || '',
      creaRegistration: doc.creaRegistration || '',
      artNumber: doc.artNumber || '',
      catNumber: doc.catNumber || '',
      tagsText: Array.isArray(doc.tags) ? doc.tags.join(', ') : ''
    });
    setFormError('');
    setModalMode('edit');
  };

  const openRenewModal = (doc) => {
    setEditingDoc(doc);
    setFormData({
      companyId: doc.companyId || 'veeluen-solutions',
      name: doc.name || '',
      category: doc.category || 'Fiscal',
      subCategory: doc.subCategory || '',
      documentNumber: doc.documentNumber || '',
      issuer: doc.issuer || '',
      issueDate: new Date().toISOString().slice(0, 10),
      expiryDate: '',
      noExpiry: false,
      version: doc.version || 'v1.0',
      description: doc.description || '',
      observations: doc.observations || '',
      fileUrl: /^https?:\/\//i.test(String(doc.fileUrl || '')) ? doc.fileUrl : '',
      fileName: '',
      fileSize: '',
      fileMimeType: '',
      fileDataUrl: '',
      hash: '',
      responsibleTechnical: doc.responsibleTechnical || '',
      creaRegistration: doc.creaRegistration || '',
      artNumber: doc.artNumber || '',
      catNumber: doc.catNumber || '',
      tagsText: Array.isArray(doc.tags) ? doc.tags.join(', ') : ''
    });
    setFormError('');
    setModalMode('renew');
  };

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > MAX_INLINE_FILE_BYTES) {
      setFormError(
        `O arquivo "${file.name}" tem ${formatFileSize(file.size)}. Para anexo direto o limite é 2,5 MB — para arquivos maiores, informe o link do Google Drive / SharePoint abaixo.`
      );
      e.target.value = '';
      return;
    }

    setFormError('');
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const sha = await computeFileSha256(file);
      setFormData((prev) => ({
        ...prev,
        name: prev.name.trim() ? prev.name : file.name,
        fileName: file.name,
        fileSize: formatFileSize(file.size),
        fileMimeType: file.type || 'application/pdf',
        fileDataUrl: dataUrl,
        hasEmbeddedFile: true,
        _removeEmbeddedFile: false,
        hash: sha || prev.hash
      }));
    };
    reader.readAsDataURL(file);
  };

  const handleSaveForm = async (e) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setFormError('Informe o nome ou título do documento.');
      return;
    }
    if (!formData.noExpiry && !formData.expiryDate && modalMode === 'renew') {
      setFormError('Informe a nova data de validade da certidão renovada.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    try {
      const saved = await documentVaultCloudService.saveDocument(
        {
          ...formData,
          companyId: lockedScope || formData.companyId
        },
        {
          existing: editingDoc,
          isRenewal: modalMode === 'renew',
          actor: currentUser
        }
      );

      setModalMode(null);
      setEditingDoc(null);
      if (selectedDoc && saved && selectedDoc.id === saved.id) {
        setSelectedDoc(saved);
      }
      showToast(
        'success',
        modalMode === 'renew'
          ? `Documento renovado para ${saved.version} e sincronizado em nuvem.`
          : editingDoc
            ? 'Documento atualizado e sincronizado em tempo real.'
            : 'Novo documento cadastrado no Cofre de Certidões.'
      );
    } catch (err) {
      setFormError(err.message || 'Erro ao salvar documento.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteDoc) return;
    try {
      await documentVaultCloudService.deleteDocument(confirmDeleteDoc.id, currentUser);
      if (selectedDoc?.id === confirmDeleteDoc.id) setSelectedDoc(null);
      showToast('success', `"${confirmDeleteDoc.name}" foi removido do cofre.`);
    } catch (err) {
      showToast('error', err.message || 'Erro ao excluir documento.');
    } finally {
      setConfirmDeleteDoc(null);
    }
  };

  const handleOpenOrDownload = async (doc) => {
    if (!doc) return;
    if (doc.fileDataUrl && String(doc.fileDataUrl).startsWith('data:')) {
      openOrDownloadDocument(doc);
      return;
    }
    if (doc.hasEmbeddedFile) {
      try {
        showToast('info', `Baixando "${doc.fileName || doc.name}"...`);
        const dataUrl = await documentVaultCloudService.loadDocumentFileData(doc);
        if (dataUrl) {
          openOrDownloadDocument({ ...doc, fileDataUrl: dataUrl });
          return;
        }
        showToast('error', 'Anexo não encontrado na nuvem para este documento.');
        return;
      } catch (err) {
        showToast('error', err.message || 'Falha ao baixar anexo do documento.');
        return;
      }
    }
    openOrDownloadDocument(doc);
  };

  const handlePurgeSeeds = async () => {
    setIsPurging(true);
    try {
      const removed = await documentVaultCloudService.purgeLegacySeedTemplates(currentUser);
      setSelectedDoc(null);
      showToast(
        'success',
        `${removed} registro(s) de modelo inicial removidos. Cofre pronto para seus documentos oficiais.`
      );
    } catch (err) {
      showToast('error', err.message || 'Erro ao limpar modelos iniciais.');
    } finally {
      setIsPurging(false);
      setConfirmPurgeSeeds(false);
    }
  };

  const renderHealthTag = (health) => {
    if (health.code === VAULT_HEALTH.VENCIDO) {
      return (
        <span className="v-tag v-tag-danger">
          <XCircle size={12} strokeWidth={2} />
          <span>{health.label}</span>
        </span>
      );
    }
    if (health.code === VAULT_HEALTH.CRITICO) {
      return (
        <span className="v-tag v-tag-danger">
          <AlertTriangle size={12} strokeWidth={2} />
          <span>{health.label}</span>
        </span>
      );
    }
    if (health.code === VAULT_HEALTH.ATENCAO) {
      return (
        <span className="v-tag v-tag-warning">
          <Clock size={12} strokeWidth={2} />
          <span>{health.label}</span>
        </span>
      );
    }
    if (health.code === VAULT_HEALTH.PERMANENTE) {
      return (
        <span className="v-tag v-tag-info">
          <ShieldCheck size={12} strokeWidth={2} />
          <span>{health.label}</span>
        </span>
      );
    }
    return (
      <span className="v-tag v-tag-success">
        <CheckCircle2 size={12} strokeWidth={2} />
        <span>{health.label}</span>
      </span>
    );
  };

  const subcategoryOptions = VAULT_SUBCATEGORY_SUGGESTIONS[formData.category] || [];
  const showTechnicalFields =
    formData.category === 'CAT' || formData.category === 'Técnico';

  return (
    <div className="v-page vault-page">
      {/* Cabeçalho Corporativo */}
      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Cofre de Certidões & Atestados</h1>
          <p className="v-page-subtitle">
            Controle centralizado de certidões fiscais, documentação jurídica, CATs/ARTs e prazos de renovação da Veeluen Solutions e Excelência Ambiental em tempo real.
          </p>
        </div>

        <div className="v-actions">
          <button
            type="button"
            className="v-btn v-btn-secondary v-btn-sm"
            onClick={() => exportVaultToCsv(filteredDocuments.map((x) => x.doc))}
            disabled={filteredDocuments.length === 0}
            title="Exportar lista filtrada para Excel (CSV PT-BR)"
          >
            <FileSpreadsheet size={14} strokeWidth={1.85} />
            <span>Excel</span>
          </button>

          <button
            type="button"
            className="v-btn v-btn-secondary v-btn-sm"
            onClick={handleManualSync}
            disabled={isSyncing}
            title="Sincronizar cofre com o Supabase"
          >
            <RefreshCw size={14} strokeWidth={1.85} className={isSyncing ? 'spinning' : ''} />
            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar'}</span>
          </button>

          {canManage && (
            <button
              type="button"
              className="v-btn v-btn-primary v-btn-sm"
              onClick={openCreateModal}
            >
              <Plus size={14} strokeWidth={2.1} />
              <span>Novo Documento</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`v-banner ${
            feedback.type === 'success'
              ? 'v-banner-success'
              : feedback.type === 'error'
                ? 'v-banner-error'
                : 'v-banner-info'
          }`}
          role="status"
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 size={16} />
          ) : feedback.type === 'error' ? (
            <AlertTriangle size={16} />
          ) : (
            <Info size={16} />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      {/* Aviso transparente quando há registros de modelo inicial da fase anterior */}
      {seedTemplatesCount > 0 && canDelete && (
        <div className="vault-template-notice">
          <div className="vault-template-notice-body">
            <Info size={16} strokeWidth={1.9} className="vault-notice-icon" />
            <div>
              <strong>{seedTemplatesCount} documento(s) de modelo inicial detectados no banco.</strong>
              <span>
                {' '}
                Você pode editar cada item com os dados oficiais e anexar o PDF real, ou limpar os modelos para começar um cofre zerado.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="v-btn v-btn-secondary v-btn-sm"
            onClick={() => setConfirmPurgeSeeds(true)}
          >
            <Trash2 size={13} strokeWidth={1.85} />
            <span>Limpar modelos iniciais</span>
          </button>
        </div>
      )}

      {/* KPIs clicáveis (funcionam como filtro rápido) */}
      <div className="v-kpi-grid">
        <button
          type="button"
          className={`v-kpi-card clickable vault-kpi-btn ${statusFilter === 'ALL' ? 'active' : ''}`}
          onClick={() => setStatusFilter('ALL')}
        >
          <span className="v-kpi-label">
            <FolderLock size={13} strokeWidth={1.9} />
            <span>Total no Cofre</span>
          </span>
          <span className="v-kpi-value">{kpis.total}</span>
          <span className="v-kpi-sub">
            {effectiveScope === 'ALL'
              ? 'Veeluen & Excelência'
              : effectiveScope === 'veeluen-solutions'
                ? 'Veeluen Solutions'
                : 'Excelência Ambiental'}
          </span>
        </button>

        <button
          type="button"
          className={`v-kpi-card clickable vault-kpi-btn ${statusFilter === 'REGULAR' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'REGULAR' ? 'ALL' : 'REGULAR')}
        >
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: 'var(--status-success)' }} />
            <span>Regulares & Acervo</span>
          </span>
          <span className="v-kpi-value">{kpis.regular}</span>
          <span className="v-kpi-sub">
            {kpis.valid} válidos • {kpis.permanent} permanentes
          </span>
        </button>

        <button
          type="button"
          className={`v-kpi-card clickable vault-kpi-btn ${statusFilter === 'EXPIRING' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'EXPIRING' ? 'ALL' : 'EXPIRING')}
        >
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: 'var(--status-warning)' }} />
            <span>Vencem ≤ 30 dias</span>
          </span>
          <span className="v-kpi-value" style={kpis.expiringSoon > 0 ? { color: 'var(--status-warning)' } : undefined}>
            {kpis.expiringSoon}
          </span>
          <span className="v-kpi-sub">
            {kpis.critical > 0 ? `${kpis.critical} críticos (≤ 15d)` : 'Monitoramento preventivo'}
          </span>
        </button>

        <button
          type="button"
          className={`v-kpi-card clickable vault-kpi-btn ${statusFilter === 'EXPIRED' ? 'active' : ''}`}
          onClick={() => setStatusFilter(statusFilter === 'EXPIRED' ? 'ALL' : 'EXPIRED')}
        >
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: 'var(--status-danger)' }} />
            <span>Vencidos</span>
          </span>
          <span className="v-kpi-value" style={kpis.expired > 0 ? { color: 'var(--status-danger)' } : undefined}>
            {kpis.expired}
          </span>
          <span className="v-kpi-sub">
            {kpis.expired > 0 ? 'Renovar antes do pregão' : 'Nenhuma pendência vencida'}
          </span>
        </button>
      </div>

      {/* Barra de Filtros */}
      <div className="v-toolbar vault-toolbar">
        <div className="v-segmented vault-cat-tabs" role="tablist" aria-label="Filtrar por categoria">
          {CATEGORY_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeCategoryTab === tab.id}
              className={`v-segmented-btn ${activeCategoryTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveCategoryTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="vault-toolbar-right">
          {!lockedScope && onSelectCompanyScope && (
            <select
              className="v-select v-select-inline"
              value={effectiveScope}
              onChange={(e) => onSelectCompanyScope(e.target.value)}
              aria-label="Filtrar por empresa"
            >
              <option value="ALL">Todas as empresas</option>
              <option value="veeluen-solutions">Veeluen Solutions</option>
              <option value="excelencia-ambiental">Excelência Ambiental</option>
            </select>
          )}

          <div className="v-search-field vault-search-field">
            <Search size={14} strokeWidth={1.85} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Buscar certidão, número, órgão ou tag..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="vault-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tabela Principal */}
      <div className="v-table-wrap">
        <div className="v-table-scroll">
          <table className="v-table vault-table">
            <thead>
              <tr>
                <th>Documento</th>
                <th>Empresa</th>
                <th>Categoria</th>
                <th>Órgão / Número</th>
                <th>Validade & Situação</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {filteredDocuments.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="v-empty">
                      <FolderLock size={28} strokeWidth={1.5} />
                      <div>
                        <strong>Nenhum documento encontrado</strong>
                        <p style={{ fontSize: '0.8rem', marginTop: 4 }}>
                          {scopedDocuments.length === 0
                            ? 'Cadastre certidões fiscais, contratos sociais e atestados técnicos para acompanhar vencimentos.'
                            : 'Ajuste os filtros de categoria, situação ou busca acima.'}
                        </p>
                      </div>
                      {canManage && scopedDocuments.length === 0 && (
                        <button
                          type="button"
                          className="v-btn v-btn-primary v-btn-sm"
                          onClick={openCreateModal}
                        >
                          <Plus size={14} />
                          <span>Cadastrar primeiro documento</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredDocuments.map(({ doc, health }) => {
                  const downloadable = hasDownloadableAttachment(doc);
                  const isTemplate = isLegacySeedTemplate(doc);
                  const isVeeluen = doc.companyId === 'veeluen-solutions';

                  return (
                    <tr
                      key={doc.id}
                      className="clickable"
                      onClick={() => setSelectedDoc(doc)}
                    >
                      <td>
                        <div className="vault-doc-cell">
                          <div className={`vault-doc-icon ${doc.category === 'CAT' ? 'is-cat' : ''}`}>
                            {doc.category === 'CAT' ? (
                              <Award size={15} strokeWidth={1.85} />
                            ) : (
                              <FileText size={15} strokeWidth={1.85} />
                            )}
                          </div>
                          <div className="vault-doc-meta">
                            <div className="vault-doc-name-row">
                              <span className="vault-doc-name">{doc.name}</span>
                              {doc.version && (
                                <span className="mono vault-ver-chip">{doc.version}</span>
                              )}
                              {isTemplate && (
                                <span className="vault-template-chip" title="Registro de modelo inicial">
                                  Modelo
                                </span>
                              )}
                            </div>
                            <div className="vault-doc-sub">
                              {doc.subCategory || doc.description?.slice(0, 68) || 'Sem subcategoria'}
                              {downloadable && (
                                <span className="vault-attached-pill">
                                  {doc.fileDataUrl || doc.hasEmbeddedFile ? 'PDF anexado' : 'Link anexado'}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td>
                        <span className={`v-tag ${isVeeluen ? 'v-tag-veeluen' : 'v-tag-excelencia'}`}>
                          <span
                            className="v-dot"
                            style={{
                              background: isVeeluen
                                ? 'var(--company-veeluen)'
                                : 'var(--company-excelencia)'
                            }}
                          />
                          <span>{isVeeluen ? 'Veeluen' : 'Excelência'}</span>
                        </span>
                      </td>

                      <td>
                        <span className="v-tag">{doc.category}</span>
                      </td>

                      <td>
                        <div className="vault-issuer-cell">
                          <span className="vault-issuer-name">{doc.issuer || '—'}</span>
                          {doc.documentNumber && (
                            <span className="mono vault-doc-num">{doc.documentNumber}</span>
                          )}
                        </div>
                      </td>

                      <td>
                        <div className="vault-validity-cell">
                          {renderHealthTag(health)}
                          <span className="tabular vault-date-caption">
                            {isPermanentDocument(doc)
                              ? doc.issueDate
                                ? `Emitido: ${formatDateBR(doc.issueDate)}`
                                : 'Acervo permanente'
                              : `Vence: ${formatDateBR(doc.expiryDate)}`}
                          </span>
                        </div>
                      </td>

                      <td onClick={(e) => e.stopPropagation()}>
                        <div className="vault-row-actions">
                          {downloadable && (
                            <button
                              type="button"
                              className="v-btn v-btn-ghost v-btn-icon"
                              onClick={() => handleOpenOrDownload(doc)}
                              title={doc.fileDataUrl || doc.hasEmbeddedFile ? 'Baixar arquivo anexado' : 'Abrir link do documento'}
                            >
                              {doc.fileDataUrl || doc.hasEmbeddedFile ? <Download size={14} /> : <ExternalLink size={14} />}
                            </button>
                          )}

                          {canManage && !isPermanentDocument(doc) && (
                            <button
                              type="button"
                              className="v-btn v-btn-secondary v-btn-sm"
                              onClick={() => openRenewModal(doc)}
                              title="Renovar certidão com nova data e arquivo"
                            >
                              <RotateCcw size={12} strokeWidth={2} />
                              <span>Renovar</span>
                            </button>
                          )}

                          {canManage && (
                            <button
                              type="button"
                              className="v-btn v-btn-ghost v-btn-icon"
                              onClick={() => openEditModal(doc)}
                              title="Editar documento"
                            >
                              <Edit3 size={14} />
                            </button>
                          )}

                          <button
                            type="button"
                            className="v-btn v-btn-secondary v-btn-sm"
                            onClick={() => setSelectedDoc(doc)}
                            title="Ver ficha completa"
                          >
                            <Eye size={13} />
                            <span>Ver</span>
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

      {/* Gaveta Lateral de Detalhes do Documento */}
      {selectedDoc && (
        <div className="v-drawer-backdrop" onClick={() => setSelectedDoc(null)}>
          <aside className="v-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="v-drawer-header">
              <div className="vault-drawer-top-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    className={`v-tag ${
                      selectedDoc.companyId === 'veeluen-solutions'
                        ? 'v-tag-veeluen'
                        : 'v-tag-excelencia'
                    }`}
                  >
                    <Building2 size={12} />
                    <span>{selectedDoc.companyName}</span>
                  </span>
                  <span className="v-tag">{selectedDoc.category}</span>
                  {selectedDoc.version && (
                    <span className="v-tag mono">{selectedDoc.version}</span>
                  )}
                </div>
                <button
                  type="button"
                  className="v-btn v-btn-ghost v-btn-icon"
                  onClick={() => setSelectedDoc(null)}
                  aria-label="Fechar ficha"
                >
                  <X size={17} />
                </button>
              </div>

              <h2 className="vault-drawer-title">{selectedDoc.name}</h2>
              {selectedDoc.subCategory && (
                <span className="vault-drawer-sub">{selectedDoc.subCategory}</span>
              )}

              <div className="vault-drawer-actions">
                {hasDownloadableAttachment(selectedDoc) ? (
                  <button
                    type="button"
                    className="v-btn v-btn-primary v-btn-sm"
                    onClick={() => handleOpenOrDownload(selectedDoc)}
                  >
                    {selectedDoc.fileDataUrl || selectedDoc.hasEmbeddedFile ? <Download size={14} /> : <ExternalLink size={14} />}
                    <span>{selectedDoc.fileDataUrl || selectedDoc.hasEmbeddedFile ? 'Baixar PDF Anexado' : 'Abrir Link Externo'}</span>
                  </button>
                ) : (
                  canManage && (
                    <button
                      type="button"
                      className="v-btn v-btn-primary v-btn-sm"
                      onClick={() => openEditModal(selectedDoc)}
                    >
                      <Upload size={14} />
                      <span>Anexar PDF / Link</span>
                    </button>
                  )
                )}

                {canManage && !isPermanentDocument(selectedDoc) && (
                  <button
                    type="button"
                    className="v-btn v-btn-secondary v-btn-sm"
                    onClick={() => openRenewModal(selectedDoc)}
                  >
                    <RotateCcw size={13} />
                    <span>Renovar Certidão</span>
                  </button>
                )}

                {canManage && (
                  <button
                    type="button"
                    className="v-btn v-btn-secondary v-btn-sm"
                    onClick={() => openEditModal(selectedDoc)}
                  >
                    <Edit3 size={13} />
                    <span>Editar</span>
                  </button>
                )}

                {canDelete && (
                  <button
                    type="button"
                    className="v-btn v-btn-danger-soft v-btn-sm"
                    onClick={() => setConfirmDeleteDoc(selectedDoc)}
                  >
                    <Trash2 size={13} />
                    <span>Excluir</span>
                  </button>
                )}
              </div>
            </div>

            <div className="v-drawer-body">
              {/* Bloco de Validade e Identificação */}
              <div className="v-panel vault-detail-card">
                <div className="vault-detail-grid">
                  <div>
                    <span className="vault-detail-label">Situação Atual</span>
                    <div style={{ marginTop: 4 }}>
                      {renderHealthTag(computeDocumentHealth(selectedDoc))}
                    </div>
                  </div>
                  <div>
                    <span className="vault-detail-label">Número / Protocolo</span>
                    <span className="vault-detail-val mono">
                      {selectedDoc.documentNumber || 'Não informado'}
                    </span>
                  </div>
                  <div>
                    <span className="vault-detail-label">Órgão Emissor / Contratante</span>
                    <span className="vault-detail-val">{selectedDoc.issuer || 'Não informado'}</span>
                  </div>
                  <div>
                    <span className="vault-detail-label">Data de Emissão</span>
                    <span className="vault-detail-val tabular">
                      {formatDateBR(selectedDoc.issueDate)}
                    </span>
                  </div>
                  <div>
                    <span className="vault-detail-label">Validade</span>
                    <span className="vault-detail-val tabular">
                      {isPermanentDocument(selectedDoc)
                        ? 'Sem validade / Acervo permanente'
                        : formatDateBR(selectedDoc.expiryDate)}
                    </span>
                  </div>
                  <div>
                    <span className="vault-detail-label">Última Atualização</span>
                    <span className="vault-detail-val tabular">
                      {formatDateBR(selectedDoc.updatedAt || selectedDoc.createdAt)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Descrição & Observações */}
              {(selectedDoc.description || selectedDoc.observations) && (
                <div className="v-panel vault-detail-card">
                  {selectedDoc.description && (
                    <div style={{ marginBottom: selectedDoc.observations ? 12 : 0 }}>
                      <span className="vault-detail-label">Descrição / Objeto</span>
                      <p className="vault-detail-paragraph">{selectedDoc.description}</p>
                    </div>
                  )}
                  {selectedDoc.observations && (
                    <div>
                      <span className="vault-detail-label">Observações Internas</span>
                      <p className="vault-detail-paragraph">{selectedDoc.observations}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Dados Técnicos (quando preenchidos) */}
              {(selectedDoc.responsibleTechnical ||
                selectedDoc.creaRegistration ||
                selectedDoc.artNumber ||
                selectedDoc.catNumber) && (
                <div className="v-panel vault-detail-card">
                  <span className="vault-detail-section-title">Dados de Acervo Técnico</span>
                  <div className="vault-detail-grid" style={{ marginTop: 10 }}>
                    {selectedDoc.responsibleTechnical && (
                      <div>
                        <span className="vault-detail-label">Responsável Técnico</span>
                        <span className="vault-detail-val">{selectedDoc.responsibleTechnical}</span>
                      </div>
                    )}
                    {selectedDoc.creaRegistration && (
                      <div>
                        <span className="vault-detail-label">Registro CREA / CRQ</span>
                        <span className="vault-detail-val mono">{selectedDoc.creaRegistration}</span>
                      </div>
                    )}
                    {selectedDoc.artNumber && (
                      <div>
                        <span className="vault-detail-label">ART</span>
                        <span className="vault-detail-val mono">{selectedDoc.artNumber}</span>
                      </div>
                    )}
                    {selectedDoc.catNumber && (
                      <div>
                        <span className="vault-detail-label">CAT</span>
                        <span className="vault-detail-val mono">{selectedDoc.catNumber}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Arquivo & Integridade */}
              <div className="v-panel vault-detail-card">
                <span className="vault-detail-section-title">Arquivo & Integridade</span>
                <div className="vault-file-meta-list">
                  <div>
                    <span className="vault-detail-label">Referência do Arquivo</span>
                    <span className="vault-detail-val mono">
                      {selectedDoc.fileName || selectedDoc.fileUrl || 'Nenhum arquivo anexado ainda'}
                      {selectedDoc.fileSize ? ` (${selectedDoc.fileSize})` : ''}
                    </span>
                  </div>
                  {selectedDoc.hash && (
                    <div>
                      <span className="vault-detail-label">Assinatura SHA-256</span>
                      <span className="vault-detail-val mono vault-hash-text">{selectedDoc.hash}</span>
                    </div>
                  )}
                  {selectedDoc.uploadedBy && (
                    <div>
                      <span className="vault-detail-label">Responsável pelo registro</span>
                      <span className="vault-detail-val">{selectedDoc.uploadedBy}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Tags */}
              {Array.isArray(selectedDoc.tags) && selectedDoc.tags.length > 0 && (
                <div className="v-panel vault-detail-card">
                  <span className="vault-detail-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <Tag size={12} />
                    <span>Palavras-chave / Tags</span>
                  </span>
                  <div className="vault-tags-row">
                    {selectedDoc.tags.map((tag, i) => (
                      <span key={`${tag}-${i}`} className="v-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Modal de Cadastro / Edição / Renovação */}
      {modalMode && (
        <div className="v-modal-backdrop" onClick={() => !isSaving && setModalMode(null)}>
          <div className="v-modal-card vault-form-modal" onClick={(e) => e.stopPropagation()}>
            <div className="vault-modal-header">
              <div>
                <h3>
                  {modalMode === 'renew'
                    ? 'Renovar Certidão / Documento'
                    : modalMode === 'edit'
                      ? 'Editar Documento do Cofre'
                      : 'Novo Documento no Cofre'}
                </h3>
                <p>
                  {modalMode === 'renew'
                    ? 'Informe a nova validade e anexe o PDF atualizado. A versão será incrementada automaticamente.'
                    : 'Os dados ficam sincronizados em tempo real no Supabase para toda a equipe autorizada.'}
                </p>
              </div>
              <button
                type="button"
                className="v-btn v-btn-ghost v-btn-icon"
                onClick={() => !isSaving && setModalMode(null)}
                aria-label="Fechar modal"
              >
                <X size={17} />
              </button>
            </div>

            {formError && (
              <div className="v-banner v-banner-error" style={{ marginBottom: 14 }}>
                <AlertTriangle size={15} />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSaveForm} className="vault-form-body">
              <div className="vault-form-grid-2">
                <div>
                  <label className="v-label">Empresa *</label>
                  <select
                    className="v-select"
                    value={lockedScope || formData.companyId}
                    disabled={Boolean(lockedScope)}
                    onChange={(e) => setFormData({ ...formData, companyId: e.target.value })}
                  >
                    <option value="veeluen-solutions">Veeluen Solutions</option>
                    <option value="excelencia-ambiental">Excelência Ambiental</option>
                  </select>
                </div>

                <div>
                  <label className="v-label">Categoria *</label>
                  <select
                    className="v-select"
                    value={formData.category}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setFormData((prev) => ({
                        ...prev,
                        category: nextCat,
                        noExpiry: nextCat === 'CAT' ? true : prev.noExpiry
                      }));
                    }}
                  >
                    {VAULT_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="vault-form-grid-2">
                <div>
                  <label className="v-label">Nome / Título do Documento *</label>
                  <input
                    type="text"
                    className="v-input"
                    required
                    placeholder="Ex.: CND Federal RFB/PGFN — Veeluen"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  />
                </div>

                <div>
                  <label className="v-label">Subcategoria</label>
                  <input
                    type="text"
                    className="v-input"
                    list="vault-subcat-suggestions"
                    placeholder="Ex.: Certidão Conjunta Federal"
                    value={formData.subCategory}
                    onChange={(e) => setFormData({ ...formData, subCategory: e.target.value })}
                  />
                  <datalist id="vault-subcat-suggestions">
                    {subcategoryOptions.map((opt) => (
                      <option key={opt} value={opt} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="vault-form-grid-2">
                <div>
                  <label className="v-label">Número / Protocolo / CNPJ</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex.: CND-2026-9910 ou NIRE"
                    value={formData.documentNumber}
                    onChange={(e) => setFormData({ ...formData, documentNumber: e.target.value })}
                  />
                </div>

                <div>
                  <label className="v-label">Órgão Emissor / Contratante</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex.: Receita Federal / SEFAZ / CREA-PE"
                    value={formData.issuer}
                    onChange={(e) => setFormData({ ...formData, issuer: e.target.value })}
                  />
                </div>
              </div>

              <div className="vault-form-grid-2">
                <div>
                  <label className="v-label">Data de Emissão</label>
                  <input
                    type="date"
                    className="v-input"
                    value={formData.issueDate}
                    onChange={(e) => setFormData({ ...formData, issueDate: e.target.value })}
                  />
                </div>

                <div>
                  <label className="v-label">Data de Validade</label>
                  <input
                    type="date"
                    className="v-input"
                    disabled={formData.noExpiry}
                    value={formData.noExpiry ? '' : formData.expiryDate}
                    onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
                  />
                  <label className="vault-checkbox-inline">
                    <input
                      type="checkbox"
                      checked={formData.noExpiry}
                      onChange={(e) =>
                        setFormData({
                          ...formData,
                          noExpiry: e.target.checked,
                          expiryDate: e.target.checked ? '' : formData.expiryDate
                        })
                      }
                    />
                    <span>Sem validade / Acervo permanente</span>
                  </label>
                </div>
              </div>

              {showTechnicalFields && (
                <div className="vault-form-grid-2">
                  <div>
                    <label className="v-label">Responsável Técnico</label>
                    <input
                      type="text"
                      className="v-input"
                      placeholder="Ex.: Eng. Nome Completo"
                      value={formData.responsibleTechnical}
                      onChange={(e) =>
                        setFormData({ ...formData, responsibleTechnical: e.target.value })
                      }
                    />
                  </div>
                  <div>
                    <label className="v-label">Registro CREA / CRQ / ART</label>
                    <input
                      type="text"
                      className="v-input"
                      placeholder="Ex.: CREA-PE 042891 / ART 2026..."
                      value={formData.creaRegistration}
                      onChange={(e) =>
                        setFormData({ ...formData, creaRegistration: e.target.value })
                      }
                    />
                  </div>
                </div>
              )}

              {/* Anexo Real (Upload PDF/Imagem ou Link Externo) */}
              <div className="vault-upload-box">
                <div className="vault-upload-row">
                  <div>
                    <span className="v-label" style={{ marginBottom: 2 }}>
                      Anexo do Documento (PDF, PNG ou JPG até 2,5 MB)
                    </span>
                    <span className="vault-upload-hint">
                      {formData.fileDataUrl || formData.hasEmbeddedFile
                        ? `Anexado: ${formData.fileName || 'documento'} (${formData.fileSize || 'em nuvem'})`
                        : 'O hash SHA-256 é calculado automaticamente ao selecionar o arquivo.'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,image/png,image/jpeg,image/webp"
                      style={{ display: 'none' }}
                      onChange={handleFileChange}
                    />
                    <button
                      type="button"
                      className="v-btn v-btn-secondary v-btn-sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      <span>{formData.fileDataUrl || formData.hasEmbeddedFile ? 'Trocar PDF' : 'Selecionar Arquivo'}</span>
                    </button>
                    {(formData.fileDataUrl || formData.hasEmbeddedFile) && (
                      <button
                        type="button"
                        className="v-btn v-btn-ghost v-btn-icon"
                        onClick={() =>
                          setFormData((prev) => ({
                            ...prev,
                            fileDataUrl: '',
                            hasEmbeddedFile: false,
                            _removeEmbeddedFile: true,
                            fileName: '',
                            fileSize: '',
                            fileMimeType: ''
                          }))
                        }
                        title="Remover anexo"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <div style={{ marginTop: 10 }}>
                  <label className="v-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <LinkIcon size={12} />
                    <span>Ou link externo (Google Drive / SharePoint / Receita)</span>
                  </label>
                  <input
                    type="url"
                    className="v-input"
                    placeholder="https://drive.google.com/..."
                    value={formData.fileUrl}
                    onChange={(e) => setFormData({ ...formData, fileUrl: e.target.value })}
                  />
                </div>
              </div>

              <div className="vault-form-grid-2">
                <div>
                  <label className="v-label">Descrição / Objeto</label>
                  <textarea
                    className="v-textarea"
                    rows={2}
                    placeholder="Resumo do escopo ou abrangência da certidão/atestado..."
                    value={formData.description}
                    onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  />
                </div>

                <div>
                  <label className="v-label">Tags (separadas por vírgula)</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex.: Federal, PGFN, ETE, NR-13"
                    value={formData.tagsText}
                    onChange={(e) => setFormData({ ...formData, tagsText: e.target.value })}
                  />
                  <label className="v-label" style={{ marginTop: 8 }}>
                    Observações Internas
                  </label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Notas para a equipe de habilitação..."
                    value={formData.observations}
                    onChange={(e) => setFormData({ ...formData, observations: e.target.value })}
                  />
                </div>
              </div>

              <div className="vault-modal-footer">
                <button
                  type="button"
                  className="v-btn v-btn-secondary"
                  disabled={isSaving}
                  onClick={() => setModalMode(null)}
                >
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary" disabled={isSaving}>
                  {isSaving ? (
                    <>
                      <RefreshCw size={14} className="spinning" />
                      <span>Salvando...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 size={14} />
                      <span>
                        {modalMode === 'renew'
                          ? 'Confirmar Renovação'
                          : editingDoc
                            ? 'Salvar Alterações'
                            : 'Cadastrar no Cofre'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Exclusão */}
      {confirmDeleteDoc && (
        <div className="v-modal-backdrop" onClick={() => setConfirmDeleteDoc(null)}>
          <div className="v-modal-card" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: '1.05rem', marginBottom: 8 }}>Excluir documento do cofre?</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              O registro <strong>{confirmDeleteDoc.name}</strong> ({confirmDeleteDoc.companyName}) será removido permanentemente do Supabase. Esta ação fica registrada na trilha de auditoria.
            </p>
            <div className="vault-modal-footer" style={{ marginTop: 18 }}>
              <button
                type="button"
                className="v-btn v-btn-secondary v-btn-sm"
                onClick={() => setConfirmDeleteDoc(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="v-btn v-btn-danger-soft v-btn-sm"
                onClick={handleConfirmDelete}
              >
                <Trash2 size={13} />
                <span>Confirmar Exclusão</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmação de Limpeza dos Modelos Iniciais */}
      {confirmPurgeSeeds && (
        <div className="v-modal-backdrop" onClick={() => !isPurging && setConfirmPurgeSeeds(false)}>
          <div className="v-modal-card" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ fontSize: '1.05rem', marginBottom: 8 }}>Limpar modelos iniciais do cofre?</h3>
            <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.5 }}>
              Serão removidos apenas os <strong>{seedTemplatesCount}</strong> registros de exemplo criados na configuração inicial (mantendo intacto qualquer documento real cadastrado por você).
            </p>
            <div className="vault-modal-footer" style={{ marginTop: 18 }}>
              <button
                type="button"
                className="v-btn v-btn-secondary v-btn-sm"
                disabled={isPurging}
                onClick={() => setConfirmPurgeSeeds(false)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="v-btn v-btn-danger-soft v-btn-sm"
                disabled={isPurging}
                onClick={handlePurgeSeeds}
              >
                {isPurging ? <RefreshCw size={13} className="spinning" /> : <Trash2 size={13} />}
                <span>{isPurging ? 'Limpando...' : 'Limpar Modelos'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
