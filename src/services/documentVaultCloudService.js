/**
 * VELLIA LICITAÇÕES — SERVIÇO EM NUVEM DO COFRE DE CERTIDÕES & ATESTADOS
 * Sincronização bidirecional + WebSocket Realtime com public.document_vault no Supabase.
 * Zero dados fictícios auto-injetados; cálculo dinâmico de validade contra a data real.
 */

import { supabaseClient } from './cloud/supabaseClient.js';
import { EventBus } from './eventBus.js';

const STORAGE_KEY = 'vellia_document_vault_cloud_v2';

export const VAULT_CATEGORIES = [
  { id: 'Fiscal', label: 'Fiscal / Certidões' },
  { id: 'Jurídico', label: 'Jurídico' },
  { id: 'CAT', label: 'Atestados & CATs' },
  { id: 'Técnico', label: 'Técnico & CREA/CRQ' },
  { id: 'Trabalhista e SST', label: 'Trabalhista & SST' },
  { id: 'Econômico-financeiro', label: 'Econômico-Financeiro' },
  { id: 'Equipamentos', label: 'Equipamentos & RBC' },
  { id: 'Outros', label: 'Outros' }
];

export const VAULT_SUBCATEGORY_SUGGESTIONS = {
  Fiscal: [
    'Certidão Conjunta Federal (RFB/PGFN)',
    'Certidão Estadual (SEFAZ)',
    'Certidão Municipal (SEFIN)',
    'Certificado FGTS (CRF)',
    'Certidão Trabalhista (CNDT)',
    'Outras Certidões Fiscais'
  ],
  'Jurídico': [
    'Contrato Social Consolidado',
    'Alteração Contratual',
    'Cartão CNPJ',
    'Procuração / Representante Legal',
    'Declaração Formal'
  ],
  CAT: [
    'Atestado de Capacidade Técnica',
    'Certidão de Acervo Técnico (CAT)',
    'ART Vinculada'
  ],
  'Técnico': [
    'Registro da Empresa no CREA/CRQ',
    'Certidão de Quitação CREA/CRQ',
    'Licença / Autorização Ambiental',
    'Certificação ISO / Qualidade'
  ],
  'Trabalhista e SST': [
    'PGR — Programa de Gerenciamento de Riscos',
    'PCMSO',
    'LTCAT',
    'Certificado NR (NR-10 / NR-13 / NR-33 / NR-35)',
    'ASO / Documentação de Equipe'
  ],
  'Econômico-financeiro': [
    'Balanço Patrimonial & DRE',
    'Índices de Liquidez e Solvência',
    'Certidão Negativa de Falência',
    'Seguro-Garantia / Apólice'
  ],
  Equipamentos: [
    'Certificado de Calibração RBC/Inmetro',
    'Nota Fiscal de Equipamento',
    'Manual / Laudo de Conformidade'
  ],
  Outros: ['Documento Complementar']
};

export const VAULT_HEALTH = {
  VALIDO: 'VALIDO',
  ATENCAO: 'ATENCAO',
  CRITICO: 'CRITICO',
  VENCIDO: 'VENCIDO',
  PERMANENTE: 'PERMANENTE'
};

const LEGACY_SEED_IDS = new Set([
  'doc-jur-01',
  'doc-jur-02',
  'doc-jur-03',
  'doc-fisc-01',
  'doc-fisc-02',
  'doc-fisc-03',
  'doc-fisc-04',
  'doc-fisc-05',
  'doc-tec-01',
  'doc-veeluen-fisc-01',
  'doc-veeluen-jur-01',
  'atest-ea-01',
  'atest-ea-02',
  'atest-ea-03',
  'atest-vs-01'
]);

export function isLegacySeedTemplate(doc) {
  if (!doc?.id) return false;
  if (LEGACY_SEED_IDS.has(doc.id)) return true;
  if (String(doc.id).startsWith('cat-CAT_CREA_PE_')) return true;
  if (String(doc.documentNumber || '').trim() === '12.345.678/0001-90') return true;
  return false;
}

export function parseIsoOrBrDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }
  if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) {
    const [d, m, y] = s.slice(0, 10).split('/').map(Number);
    if (!y || !m || !d) return null;
    return new Date(y, m - 1, d);
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

export function formatDateBR(dateStr) {
  const dt = parseIsoOrBrDate(dateStr);
  if (!dt) return '—';
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
}

export function toIsoDateInput(dateStr) {
  const dt = parseIsoOrBrDate(dateStr);
  if (!dt) return '';
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function isPermanentDocument(doc) {
  if (!doc) return true;
  const cat = String(doc.category || '').toUpperCase();
  const sub = String(doc.subCategory || '').toLowerCase();
  if (cat === 'CAT' && !doc.hasExpiry) return true;
  if ((sub.includes('atestado') || sub.includes('acervo técnico')) && !doc.hasExpiry) return true;
  return !doc.expiryDate;
}

export function computeDocumentHealth(doc) {
  if (isPermanentDocument(doc)) {
    return {
      code: VAULT_HEALTH.PERMANENTE,
      label: doc?.category === 'CAT' ? 'Acervo Permanente' : 'Sem Validade',
      daysLeft: null,
      sortWeight: 4
    };
  }

  const expiry = parseIsoOrBrDate(doc.expiryDate);
  if (!expiry) {
    return {
      code: VAULT_HEALTH.PERMANENTE,
      label: 'Sem Validade',
      daysLeft: null,
      sortWeight: 4
    };
  }

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return {
      code: VAULT_HEALTH.VENCIDO,
      label: `Vencido há ${Math.abs(diffDays)}d`,
      daysLeft: diffDays,
      sortWeight: 0
    };
  }
  if (diffDays <= 15) {
    return {
      code: VAULT_HEALTH.CRITICO,
      label: diffDays === 0 ? 'Vence hoje' : `Vence em ${diffDays}d`,
      daysLeft: diffDays,
      sortWeight: 1
    };
  }
  if (diffDays <= 30) {
    return {
      code: VAULT_HEALTH.ATENCAO,
      label: `Vence em ${diffDays}d`,
      daysLeft: diffDays,
      sortWeight: 2
    };
  }
  return {
    code: VAULT_HEALTH.VALIDO,
    label: `Válido (${diffDays}d)`,
    daysLeft: diffDays,
    sortWeight: 3
  };
}

export function incrementVersion(currentVersion = 'v1.0') {
  const m = String(currentVersion || 'v1.0').match(/v?(\d+)(?:\.(\d+))?/i);
  if (!m) return 'v2.0';
  const major = Number(m[1]) || 1;
  return `v${major + 1}.0`;
}

export async function computeFileSha256(file) {
  try {
    if (!file || typeof crypto === 'undefined' || !crypto.subtle) return '';
    const buf = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buf);
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `sha256:${hex}`;
  } catch {
    return '';
  }
}

export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function hasDownloadableAttachment(doc) {
  if (!doc) return false;
  if (doc.fileDataUrl && String(doc.fileDataUrl).startsWith('data:')) return true;
  if (doc.hasEmbeddedFile === true) return true;
  if (doc.fileUrl && /^https?:\/\//i.test(String(doc.fileUrl).trim())) return true;
  return false;
}

export function openOrDownloadDocument(doc) {
  if (!doc) return false;
  if (doc.fileDataUrl && String(doc.fileDataUrl).startsWith('data:')) {
    const a = document.createElement('a');
    a.href = doc.fileDataUrl;
    a.download = doc.fileName || `${doc.name || 'documento'}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  }
  if (doc.fileUrl && /^https?:\/\//i.test(String(doc.fileUrl).trim())) {
    window.open(String(doc.fileUrl).trim(), '_blank', 'noopener,noreferrer');
    return true;
  }
  return false;
}

export function exportVaultToCsv(docs = []) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const headers = [
    'Empresa',
    'Documento',
    'Categoria',
    'Subcategoria',
    'Número / Protocolo',
    'Órgão Emissor / Contratante',
    'Emissão',
    'Validade',
    'Situação Atual',
    'Versão',
    'Arquivo / Link',
    'Tags'
  ];

  const rows = docs.map((d) => {
    const health = computeDocumentHealth(d);
    return [
      d.companyName,
      d.name,
      d.category,
      d.subCategory || '',
      d.documentNumber || '',
      d.issuer || '',
      formatDateBR(d.issueDate),
      isPermanentDocument(d) ? 'Permanente / Sem validade' : formatDateBR(d.expiryDate),
      health.label,
      d.version || 'v1.0',
      d.fileUrl || d.fileName || '',
      Array.isArray(d.tags) ? d.tags.join('; ') : ''
    ].map(esc).join(';');
  });

  const csvContent = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `Vellia_Cofre_Certidoes_${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

class DocumentVaultCloudService {
  constructor() {
    this.documents = this.loadLocal();
    this._fileDataCache = new Map(); // id -> { updatedAt, fileDataUrl }
    this.isSyncing = false;
    this.lastSyncedAt = null;

    EventBus.subscribe('vellia-vault-postgres-change', (payload) => {
      if (!payload) return;
      this.applyRealtimeChange(payload.eventType, payload.record, payload.oldRecord);
    });
  }

  loadLocal() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {}
    return [];
  }

  saveLocal(list) {
    this.documents = (Array.isArray(list) ? list : []).map((d) => {
      if (d?.id && d.fileDataUrl && String(d.fileDataUrl).startsWith('data:')) {
        this._fileDataCache.set(d.id, { updatedAt: d.updatedAt || '', fileDataUrl: d.fileDataUrl });
        return { ...d, hasEmbeddedFile: true };
      }
      return d;
    });
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        // Mantém localStorage compacto sem duplicar PDFs Base64 pesados
        const light = this.documents.map((d) => ({
          ...d,
          hasEmbeddedFile: Boolean(d.hasEmbeddedFile || (d.fileDataUrl && String(d.fileDataUrl).startsWith('data:'))),
          fileDataUrl: ''
        }));
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(light));
      }
    } catch (e) {
      console.warn('[DocumentVaultCloud] Cache local não gravado:', e?.message);
    }
    EventBus.emit('vellia-vault-updated', { documents: this.documents });
  }

  getAll() {
    return [...this.documents];
  }

  getAlertStats(companyScope = 'ALL') {
    const scoped = this.documents.filter((d) => {
      if (!companyScope || companyScope === 'ALL') return true;
      return d.companyId === companyScope;
    });
    let expired = 0;
    let critical = 0;
    let attention = 0;
    let valid = 0;
    let permanent = 0;
    for (const d of scoped) {
      const h = computeDocumentHealth(d);
      if (h.code === VAULT_HEALTH.VENCIDO) expired++;
      else if (h.code === VAULT_HEALTH.CRITICO) critical++;
      else if (h.code === VAULT_HEALTH.ATENCAO) attention++;
      else if (h.code === VAULT_HEALTH.PERMANENTE) permanent++;
      else valid++;
    }
    return {
      total: scoped.length,
      expired,
      critical,
      attention,
      expiringSoon: critical + attention,
      urgentAlerts: expired + critical,
      valid,
      permanent,
      regularTotal: valid + permanent
    };
  }

  async loadDocumentFileData(docOrId) {
    const id = typeof docOrId === 'string' ? docOrId : docOrId?.id;
    if (!id) return '';
    const existing = this.documents.find((d) => d.id === id) || (typeof docOrId === 'object' ? docOrId : null);
    if (existing?.fileDataUrl && String(existing.fileDataUrl).startsWith('data:')) {
      return existing.fileDataUrl;
    }
    const cached = this._fileDataCache.get(id);
    if (cached?.fileDataUrl && (!existing?.updatedAt || cached.updatedAt === existing.updatedAt)) {
      return cached.fileDataUrl;
    }
    if (!supabaseClient.isConfigured()) return '';
    const dataUrl = await supabaseClient.fetchDocumentFileData(id);
    if (dataUrl && dataUrl.startsWith('data:')) {
      this._fileDataCache.set(id, { updatedAt: existing?.updatedAt || '', fileDataUrl: dataUrl });
      const idx = this.documents.findIndex((d) => d.id === id);
      if (idx >= 0) {
        this.documents[idx] = { ...this.documents[idx], fileDataUrl: dataUrl, hasEmbeddedFile: true };
      }
      return dataUrl;
    }
    return '';
  }

  async syncWithCloud() {
    if (!supabaseClient.isConfigured() || this.isSyncing) {
      return { synced: false, count: this.documents.length };
    }
    this.isSyncing = true;
    try {
      // Projeção leve: nunca baixa PDFs Base64 na listagem (carregamento sob demanda no clique)
      const remoteDocs = await supabaseClient.fetchDocumentVault(null, { includeFileData: false });
      if (Array.isArray(remoteDocs)) {
        const hydrated = remoteDocs.map((d) => {
          const cached = this._fileDataCache.get(d.id);
          if (cached?.fileDataUrl && cached.updatedAt === (d.updatedAt || '')) {
            return { ...d, fileDataUrl: cached.fileDataUrl, hasEmbeddedFile: true };
          }
          return d;
        });
        this.saveLocal(hydrated);
        this.lastSyncedAt = new Date().toISOString();
        return { synced: true, count: hydrated.length };
      }
      return { synced: false, count: this.documents.length };
    } catch (err) {
      console.warn('[DocumentVaultCloud] Falha suave ao sincronizar cofre:', err.message);
      return { synced: false, error: err.message, count: this.documents.length };
    } finally {
      this.isSyncing = false;
    }
  }

  applyRealtimeChange(eventType, record, oldRecord) {
    if (eventType === 'DELETE' && oldRecord?.id) {
      const filtered = this.documents.filter((d) => d.id !== oldRecord.id);
      if (filtered.length !== this.documents.length) {
        this.saveLocal(filtered);
      }
      return;
    }
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && record) {
      const mapped = supabaseClient.mapDocumentFromDb(record);
      if (!mapped?.id) return;
      const idx = this.documents.findIndex((d) => d.id === mapped.id);
      const next = [...this.documents];
      if (idx >= 0) {
        next[idx] = mapped;
      } else {
        next.unshift(mapped);
      }
      this.saveLocal(next);
    }
  }

  _normalizePayload(input, existing = null, actor = null) {
    const companyId =
      input.companyId === 'excelencia-ambiental' ? 'excelencia-ambiental' : 'veeluen-solutions';
    const companyName =
      companyId === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions';

    const noExpiry = Boolean(input.noExpiry);
    const expiryDate = noExpiry ? null : toIsoDateInput(input.expiryDate) || null;
    const issueDate = toIsoDateInput(input.issueDate) || null;
    const tags = Array.isArray(input.tags)
      ? input.tags.filter(Boolean)
      : String(input.tagsText || '')
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

    const draft = {
      id: existing?.id || `doc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      companyId,
      companyName,
      name: String(input.name || '').trim(),
      category: String(input.category || 'Fiscal').trim(),
      subCategory: String(input.subCategory || '').trim(),
      documentNumber: String(input.documentNumber || '').trim(),
      issuer: String(input.issuer || '').trim(),
      description: String(input.description || '').trim(),
      observations: String(input.observations || '').trim(),
      issueDate,
      expiryDate,
      hasExpiry: !noExpiry && Boolean(expiryDate),
      version: String(input.version || existing?.version || 'v1.0').trim(),
      fileUrl: String(input.fileUrl || '').trim(),
      fileName: String(input.fileName || existing?.fileName || '').trim(),
      fileSize: String(input.fileSize || existing?.fileSize || '').trim(),
      fileMimeType: String(input.fileMimeType || existing?.fileMimeType || '').trim(),
      fileDataUrl: input.fileDataUrl !== undefined ? input.fileDataUrl : (existing?.fileDataUrl || ''),
      hash: String(input.hash || existing?.hash || '').trim(),
      responsibleTechnical: String(input.responsibleTechnical || '').trim(),
      creaRegistration: String(input.creaRegistration || '').trim(),
      artNumber: String(input.artNumber || '').trim(),
      catNumber: String(input.catNumber || '').trim(),
      tags,
      uploadedBy: actor?.name || existing?.uploadedBy || 'Equipe Vellia',
      renewedAt: input.renewedAt || existing?.renewedAt || null,
      updatedAt: new Date().toISOString()
    };

    const health = computeDocumentHealth(draft);
    draft.status =
      health.code === VAULT_HEALTH.VENCIDO
        ? 'VENCIDO'
        : health.code === VAULT_HEALTH.CRITICO || health.code === VAULT_HEALTH.ATENCAO
          ? 'A_VENCER'
          : 'VALIDO';

    return draft;
  }

  async saveDocument(input, { existing = null, isRenewal = false, actor = null } = {}) {
    if (!String(input?.name || '').trim()) {
      throw new Error('Informe o nome ou título do documento.');
    }

    let preservedFileDataUrl = input.fileDataUrl;
    if (
      existing?.id &&
      existing.hasEmbeddedFile &&
      !isRenewal &&
      input._removeEmbeddedFile !== true &&
      !preservedFileDataUrl
    ) {
      // Protege anexo PDF existente na nuvem ao editar apenas metadados sem ter baixado o Base64 antes
      preservedFileDataUrl = await this.loadDocumentFileData(existing);
    }
    if (input._removeEmbeddedFile === true && existing?.id) {
      this._fileDataCache.delete(existing.id);
    }

    const prepared = this._normalizePayload(
      {
        ...input,
        fileDataUrl: preservedFileDataUrl,
        version: isRenewal
          ? incrementVersion(existing?.version || 'v1.0')
          : (input.version || existing?.version || 'v1.0'),
        renewedAt: isRenewal ? new Date().toISOString() : existing?.renewedAt || null
      },
      existing,
      actor
    );

    const saved = supabaseClient.isConfigured()
      ? await supabaseClient.upsertDocumentVault(prepared)
      : prepared;

    const finalDoc = saved || prepared;
    const idx = this.documents.findIndex((d) => d.id === finalDoc.id);
    const next = [...this.documents];
    if (idx >= 0) next[idx] = finalDoc;
    else next.unshift(finalDoc);
    this.saveLocal(next);

    supabaseClient
      .insertAuditLog({
        userName: actor?.name || actor?.login || 'Equipe Vellia',
        module: 'COFRE_DOCUMENTAL',
        action: isRenewal
          ? 'RENOVAR_DOCUMENTO'
          : existing
            ? 'ATUALIZAR_DOCUMENTO'
            : 'CRIAR_DOCUMENTO',
        object: `${finalDoc.companyName} • ${finalDoc.name}`,
        diffAfter: {
          id: finalDoc.id,
          category: finalDoc.category,
          expiryDate: finalDoc.expiryDate,
          version: finalDoc.version
        },
        result: 'SUCESSO'
      })
      .catch(() => {});

    return finalDoc;
  }

  async deleteDocument(id, actor = null) {
    const target = this.documents.find((d) => d.id === id);
    if (!target) return false;

    if (supabaseClient.isConfigured()) {
      await supabaseClient.deleteDocumentVault(id);
    }

    this.saveLocal(this.documents.filter((d) => d.id !== id));

    supabaseClient
      .insertAuditLog({
        userName: actor?.name || actor?.login || 'Equipe Vellia',
        module: 'COFRE_DOCUMENTAL',
        action: 'EXCLUIR_DOCUMENTO',
        object: `${target.companyName} • ${target.name}`,
        diffBefore: { id: target.id, category: target.category },
        result: 'SUCESSO'
      })
      .catch(() => {});

    return true;
  }

  async purgeLegacySeedTemplates(actor = null) {
    const targets = this.documents.filter((d) => isLegacySeedTemplate(d));
    let removed = 0;
    for (const doc of targets) {
      try {
        if (supabaseClient.isConfigured()) {
          await supabaseClient.deleteDocumentVault(doc.id);
        }
        removed++;
      } catch (err) {
        console.warn('[DocumentVaultCloud] Falha ao remover modelo inicial:', doc.id, err.message);
      }
    }
    const remaining = this.documents.filter((d) => !isLegacySeedTemplate(d));
    this.saveLocal(remaining);

    if (removed > 0) {
      supabaseClient
        .insertAuditLog({
          userName: actor?.name || actor?.login || 'Administrador',
          module: 'COFRE_DOCUMENTAL',
          action: 'LIMPAR_MODELOS_INICIAIS',
          object: `${removed} registros de modelo removidos`,
          diffAfter: { removed },
          result: 'SUCESSO'
        })
        .catch(() => {});
    }

    return removed;
  }
}

export const documentVaultCloudService = new DocumentVaultCloudService();
export default documentVaultCloudService;
