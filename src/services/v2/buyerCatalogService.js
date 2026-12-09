/**
 * VELLIA LICITAÇÕES V2 — CATÁLOGO DE COMPRADORES & ALVOS (FASE 1)
 * Separa definitivamente entidades compradoras (COMPESA, EMBASA, SUAPE, Aegea, BRK,
 * Prefeituras/SAAEs etc.) dos conectores/plataformas (public.sources).
 * Cloud-first em public.buyers + public.buyer_sources com fallback seguro quando SQL 001
 * ainda não foi aplicada no Supabase.
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { EventBus } from '../eventBus.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';
import {
  CANONICAL_V2_BUYERS,
  SUPPLIER_STATUS_META,
  createDefaultCompanyHomologation
} from './v2CatalogModels.js';
import { normalizeTextToken } from './provenanceService.js';

const BUYERS_STORAGE_KEY = 'vellia_v2_buyers_catalog_v1';
export const V2_BUYERS_UPDATED_EVENT = 'vellia-v2-buyers-updated';
const VALID_COMPANY_IDS = ['excelencia-ambiental', 'veeluen-solutions'];

function normalizeCompanyHomologation(rawMap, fallbackStatus = 'alvo_identificado') {
  const base = createDefaultCompanyHomologation(fallbackStatus);
  if (rawMap && typeof rawMap === 'object') {
    for (const cid of VALID_COMPANY_IDS) {
      if (rawMap[cid] && rawMap[cid] in SUPPLIER_STATUS_META) {
        base[cid] = rawMap[cid];
      }
    }
  }
  return base;
}

function deriveConsolidatedSupplierStatus(byCompany, currentFallback = 'alvo_identificado') {
  const values = Object.values(byCompany || {});
  if (values.includes('homologado')) return 'homologado';
  if (values.includes('homologacao_pendente')) return 'homologacao_pendente';
  if (values.includes('documentos_enviados')) return 'documentos_enviados';
  if (values.includes('cadastro_solicitado')) return 'cadastro_solicitado';
  if (values.every((v) => v === 'nao_aplicavel')) return 'nao_aplicavel';
  if (values.every((v) => v === 'bloqueado')) return 'bloqueado';
  return currentFallback in SUPPLIER_STATUS_META ? currentFallback : 'alvo_identificado';
}

function cloneSeedBuyers() {
  return CANONICAL_V2_BUYERS.map((b) => ({
    ...b,
    cnpj: b.cnpj || '',
    units: Array.isArray(b.units) ? [...b.units] : [],
    supplierPortalUrl: b.supplierPortalUrl || b.officialUrl || '',
    supplierStatusByCompany: normalizeCompanyHomologation(b.supplierStatusByCompany, b.supplierStatus),
    serviceIds: Array.isArray(b.serviceIds) ? [...b.serviceIds] : [],
    commercialOwner: b.commercialOwner || '',
    nextAction: b.nextAction || '',
    contactHistory: Array.isArray(b.contactHistory) ? [...b.contactHistory] : [],
    companyAffinity: [...(b.companyAffinity || [])],
    linkedSourceIds: [...(b.linkedSourceIds || [])],
    contactInfo: {},
    metadata: {}
  }));
}

function mapBuyerFromDb(row, linksByBuyer = new Map()) {
  if (!row) return null;
  const baseStatus = row.supplier_status || 'alvo_identificado';
  return {
    id: row.id,
    slug: row.slug,
    legalName: row.legal_name,
    tradeName: row.trade_name || row.legal_name,
    cnpj: row.cnpj || '',
    groupName: row.group_name || '',
    segment: row.segment || 'ORGAO_PUBLICO',
    city: row.city || '',
    uf: row.uf || 'BR',
    esfera: row.esfera || 'ALL',
    priority: row.priority || 'P2',
    officialUrl: row.official_url || '',
    supplierPortalUrl: row.supplier_portal_url || row.official_url || '',
    units: Array.isArray(row.units) ? row.units : [],
    supplierStatus: baseStatus,
    supplierStatusByCompany: normalizeCompanyHomologation(row.supplier_status_by_company, baseStatus),
    serviceIds: Array.isArray(row.service_ids) ? row.service_ids : [],
    commercialOwner: row.commercial_owner || '',
    nextAction: row.next_action || '',
    contactHistory: Array.isArray(row.contact_history) ? row.contact_history : [],
    companyAffinity: Array.isArray(row.company_affinity) ? row.company_affinity : [],
    linkedSourceIds: linksByBuyer.get(row.id) || [],
    contactInfo: row.contact_info || {},
    notes: row.notes || '',
    metadata: row.metadata || {},
    updatedAt: row.updated_at || null
  };
}

function mapBuyerToDb(buyer) {
  const byCompany = normalizeCompanyHomologation(buyer.supplierStatusByCompany, buyer.supplierStatus);
  return {
    id: String(buyer.id),
    slug: String(buyer.slug || normalizeTextToken(buyer.tradeName || buyer.legalName, 48)),
    legal_name: buyer.legalName || buyer.tradeName,
    trade_name: buyer.tradeName || buyer.legalName,
    cnpj: buyer.cnpj || null,
    group_name: buyer.groupName || null,
    segment: buyer.segment || 'ORGAO_PUBLICO',
    city: buyer.city || null,
    uf: (buyer.uf || 'BR').slice(0, 2).toUpperCase(),
    esfera: buyer.esfera || 'ALL',
    priority: ['P1', 'P2', 'P3'].includes(buyer.priority) ? buyer.priority : 'P2',
    official_url: buyer.officialUrl || null,
    supplier_portal_url: buyer.supplierPortalUrl || buyer.officialUrl || null,
    units: Array.isArray(buyer.units) ? buyer.units : [],
    supplier_status:
      buyer.supplierStatus && buyer.supplierStatus in SUPPLIER_STATUS_META
        ? buyer.supplierStatus
        : 'alvo_identificado',
    supplier_status_by_company: byCompany,
    service_ids: Array.isArray(buyer.serviceIds) ? buyer.serviceIds : [],
    commercial_owner: buyer.commercialOwner || null,
    next_action: buyer.nextAction || null,
    contact_history: Array.isArray(buyer.contactHistory) ? buyer.contactHistory : [],
    company_affinity: Array.isArray(buyer.companyAffinity) ? buyer.companyAffinity : [],
    contact_info: buyer.contactInfo || {},
    notes: buyer.notes || null,
    metadata: buyer.metadata || {}
  };
}

export class BuyerCatalogService {
  constructor() {
    this.buyers = this.loadLocalBuyers();
    this.cloudMode = 'local_fallback';
  }

  loadLocalBuyers() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(BUYERS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const merged = this.mergeWithSeed(parsed);
            const serialized = JSON.stringify(merged);
            if (serialized !== raw) {
              try {
                window.localStorage.setItem(BUYERS_STORAGE_KEY, serialized);
              } catch {}
            }
            return merged;
          }
        }
      }
    } catch {}
    return cloneSeedBuyers();
  }

  mergeWithSeed(existing) {
    const byId = new Map(
      existing.map((b) => [
        b.id,
        {
          ...b,
          units: Array.isArray(b.units) ? b.units : [],
          supplierPortalUrl: b.supplierPortalUrl || b.officialUrl || '',
          supplierStatusByCompany: normalizeCompanyHomologation(b.supplierStatusByCompany, b.supplierStatus),
          serviceIds: Array.isArray(b.serviceIds) ? b.serviceIds : [],
          commercialOwner: b.commercialOwner || '',
          nextAction: b.nextAction || '',
          contactHistory: Array.isArray(b.contactHistory) ? b.contactHistory : [],
          linkedSourceIds: Array.isArray(b.linkedSourceIds) ? b.linkedSourceIds : [],
          metadata: b.metadata && typeof b.metadata === 'object' ? b.metadata : {}
        }
      ])
    );
    const auditPattern = /(?:auditado\s+(?:ao\s+vivo\s+)?em|HTTP\s+200)/i;
    for (const seed of cloneSeedBuyers()) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
        continue;
      }
      const cur = byId.get(seed.id);
      const seedAudited = auditPattern.test(String(seed.notes || ''));
      const curAudited = auditPattern.test(String(cur.notes || ''));
      const nextOfficialUrl = cur.officialUrl || seed.officialUrl || '';
      const nextSupplierPortalUrl =
        !cur.metadata?.userEditedPortalUrl && !cur.supplierPortalUrl
          ? (seed.supplierPortalUrl || seed.officialUrl || '')
          : (cur.supplierPortalUrl || nextOfficialUrl);
      const mergedLinks = Array.from(
        new Set([...(cur.linkedSourceIds || []), ...(seed.linkedSourceIds || [])])
      );
      byId.set(seed.id, {
        ...cur,
        officialUrl: nextOfficialUrl,
        supplierPortalUrl: nextSupplierPortalUrl,
        linkedSourceIds: mergedLinks,
        notes: !cur.metadata?.userEditedNotes && seedAudited && !curAudited ? seed.notes : (cur.notes || '')
      });
    }
    return Array.from(byId.values());
  }

  saveLocalBuyers() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(BUYERS_STORAGE_KEY, JSON.stringify(this.buyers));
      }
    } catch {}
  }

  getMigrationStatus() {
    return this.cloudMode;
  }

  listBuyers() {
    return [...this.buyers];
  }

  getBuyerById(id) {
    return this.buyers.find((b) => b.id === id) || null;
  }

  getBuyerMetrics() {
    const total = this.buyers.length;
    const p1 = this.buyers.filter((b) => b.priority === 'P1').length;
    const saneamento = this.buyers.filter(
      (b) => b.segment === 'SANEAMENTO_PUBLICO' || b.segment === 'SANEAMENTO_PRIVADO'
    ).length;
    const privados = this.buyers.filter((b) => b.esfera === 'PRIV').length;
    const homologados = this.buyers.filter((b) => b.supplierStatus === 'homologado').length;

    return { total, p1, saneamento, privados, homologados };
  }

  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode };
    }

    try {
      const buyerSelect = encodeURIComponent(
        'id,slug,legal_name,trade_name,cnpj,group_name,segment,city,uf,esfera,priority,official_url,supplier_portal_url,units,supplier_status,supplier_status_by_company,service_ids,commercial_owner,next_action,contact_history,company_affinity,contact_info,notes,metadata,updated_at'
      );
      const buyersRes = await fetch(
        `${supabaseClient.config.url}/rest/v1/buyers?select=${buyerSelect}&order=priority.asc,trade_name.asc`,
        {
          method: 'GET',
          headers: supabaseClient.getHeaders()
        }
      );

      if (buyersRes.status === 404) {
        this.cloudMode = 'migration_pending';
        EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());
        return { synced: false, mode: this.cloudMode };
      }

      if (!buyersRes.ok) {
        return { synced: false, mode: this.cloudMode, status: buyersRes.status };
      }

      const buyerRows = await buyersRes.json();
      const linksByBuyer = new Map();

      const linksRes = await fetch(`${supabaseClient.config.url}/rest/v1/buyer_sources?select=buyer_id,source_id`, {
        method: 'GET',
        headers: supabaseClient.getHeaders()
      });

      if (linksRes.ok) {
        const linkRows = await linksRes.json();
        for (const row of Array.isArray(linkRows) ? linkRows : []) {
          if (!linksByBuyer.has(row.buyer_id)) linksByBuyer.set(row.buyer_id, []);
          linksByBuyer.get(row.buyer_id).push(row.source_id);
        }
      }

      if (Array.isArray(buyerRows) && buyerRows.length > 0) {
        this.buyers = this.mergeWithSeed(
          buyerRows.map((row) => mapBuyerFromDb(row, linksByBuyer)).filter(Boolean)
        );
        this.saveLocalBuyers();
      }

      this.cloudMode = 'cloud_synced';
      EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());
      return { synced: true, mode: this.cloudMode, buyersCount: this.buyers.length };
    } catch (err) {
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }

  async createBuyer(payload, actor = null) {
    const tradeName = String(payload?.tradeName || payload?.name || '').trim();
    const legalName = String(payload?.legalName || tradeName).trim();
    if (!tradeName) {
      throw new Error('Nome do comprador é obrigatório.');
    }

    const baseSlug = normalizeTextToken(tradeName, 40) || `comprador-${Date.now()}`;
    const existsSlug = this.buyers.some((b) => b.slug === baseSlug);
    const slug = existsSlug ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const baseStatus = payload?.supplierStatus || 'alvo_identificado';
    const created = {
      id: `buyer-${slug}`,
      slug,
      legalName,
      tradeName,
      cnpj: String(payload?.cnpj || '').trim(),
      groupName: String(payload?.groupName || '').trim(),
      segment: payload?.segment || 'PREFEITURA_SAAE',
      city: String(payload?.city || '').trim(),
      uf: String(payload?.uf || 'BR').toUpperCase().slice(0, 2),
      esfera: payload?.esfera || (payload?.segment === 'SANEAMENTO_PRIVADO' ? 'PRIV' : 'M'),
      priority: ['P1', 'P2', 'P3'].includes(payload?.priority) ? payload.priority : 'P2',
      officialUrl: String(payload?.officialUrl || '').trim(),
      supplierPortalUrl: String(payload?.supplierPortalUrl || payload?.officialUrl || '').trim(),
      units: Array.isArray(payload?.units) ? payload.units : [],
      supplierStatus: baseStatus,
      supplierStatusByCompany: normalizeCompanyHomologation(payload?.supplierStatusByCompany, baseStatus),
      serviceIds: Array.isArray(payload?.serviceIds) ? payload.serviceIds : [],
      commercialOwner: String(payload?.commercialOwner || '').trim(),
      nextAction: String(payload?.nextAction || '').trim(),
      contactHistory: Array.isArray(payload?.contactHistory) ? payload.contactHistory : [],
      companyAffinity:
        Array.isArray(payload?.companyAffinity) && payload.companyAffinity.length > 0
          ? payload.companyAffinity
          : ['veeluen-solutions', 'excelencia-ambiental'],
      linkedSourceIds: Array.isArray(payload?.linkedSourceIds) ? payload.linkedSourceIds : ['source-pncp'],
      contactInfo: payload?.contactInfo || {},
      notes: String(payload?.notes || '').trim(),
      metadata: payload?.metadata || {},
      updatedAt: new Date().toISOString()
    };

    this.buyers.push(created);
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        const res = await fetch(`${supabaseClient.config.url}/rest/v1/buyers`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify(mapBuyerToDb(created))
        });
        if (!res.ok) {
          console.warn(`[BuyerCatalogService] Falha ao persistir comprador na nuvem (HTTP ${res.status}).`);
        }

        for (const sourceId of created.linkedSourceIds) {
          await this.linkBuyerSource(created.id, sourceId, { relationType: 'candidate_channel' });
        }
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Compradores',
        action: 'COMPRADOR_CRIADO',
        object: `${created.tradeName} (${created.uf})`,
        diffAfter: {
          id: created.id,
          segment: created.segment,
          priority: created.priority,
          linkedSourceIds: created.linkedSourceIds
        }
      });
    }

    return created;
  }

  async updateSupplierStatus(id, supplierStatus, notes = null, actor = null) {
    if (!(supplierStatus in SUPPLIER_STATUS_META)) {
      throw new Error(`Status de homologação inválido: ${supplierStatus}`);
    }
    const idx = this.buyers.findIndex((b) => b.id === id);
    if (idx === -1) return null;

    const before = this.buyers[idx];
    const nextByCompany = createDefaultCompanyHomologation(supplierStatus);
    const updated = {
      ...before,
      supplierStatus,
      supplierStatusByCompany: nextByCompany,
      notes: notes !== null ? notes : before.notes,
      updatedAt: new Date().toISOString()
    };

    this.buyers[idx] = updated;
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(
          `${supabaseClient.config.url}/rest/v1/buyers?id=eq.${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
            body: JSON.stringify({
              supplier_status: updated.supplierStatus,
              supplier_status_by_company: updated.supplierStatusByCompany,
              notes: updated.notes || null
            })
          }
        );
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Compradores',
        action: 'HOMOLOGACAO_ATUALIZADA',
        object: updated.tradeName,
        diffBefore: { supplierStatus: before.supplierStatus },
        diffAfter: { supplierStatus: updated.supplierStatus }
      });
    }

    return updated;
  }

  /**
   * Atualiza o status de homologação de forma independente por empresa
   * ('excelencia-ambiental' vs 'veeluen-solutions').
   */
  async updateCompanyHomologation(id, companyId, supplierStatus, actor = null) {
    if (!VALID_COMPANY_IDS.includes(companyId)) {
      throw new Error(`Empresa inválida para homologação: ${companyId}`);
    }
    if (!(supplierStatus in SUPPLIER_STATUS_META)) {
      throw new Error(`Status de homologação inválido: ${supplierStatus}`);
    }
    const idx = this.buyers.findIndex((b) => b.id === id);
    if (idx === -1) return null;

    const before = this.buyers[idx];
    const currentMap = normalizeCompanyHomologation(before.supplierStatusByCompany, before.supplierStatus);
    const nextMap = { ...currentMap, [companyId]: supplierStatus };
    const consolidated = deriveConsolidatedSupplierStatus(nextMap, before.supplierStatus);

    const updated = {
      ...before,
      supplierStatus: consolidated,
      supplierStatusByCompany: nextMap,
      updatedAt: new Date().toISOString()
    };

    this.buyers[idx] = updated;
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/buyers?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({
            supplier_status: updated.supplierStatus,
            supplier_status_by_company: updated.supplierStatusByCompany
          })
        });
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Compradores',
        action: 'HOMOLOGACAO_EMPRESA_ATUALIZADA',
        object: `${updated.tradeName} (${companyId})`,
        diffBefore: { [companyId]: currentMap[companyId] },
        diffAfter: { [companyId]: supplierStatus, consolidated }
      });
    }

    return updated;
  }

  async updateCommercialTracking(id, patch = {}, actor = null) {
    const idx = this.buyers.findIndex((b) => b.id === id);
    if (idx === -1) return null;

    const before = this.buyers[idx];
    const updated = {
      ...before,
      commercialOwner:
        patch.commercialOwner !== undefined ? String(patch.commercialOwner).trim() : before.commercialOwner || '',
      nextAction:
        patch.nextAction !== undefined ? String(patch.nextAction).trim() : before.nextAction || '',
      supplierPortalUrl:
        patch.supplierPortalUrl !== undefined ? String(patch.supplierPortalUrl).trim() : before.supplierPortalUrl || '',
      units: Array.isArray(patch.units) ? patch.units.map((u) => String(u).trim()).filter(Boolean) : before.units || [],
      notes: patch.notes !== undefined ? String(patch.notes).trim() : before.notes || '',
      metadata: {
        ...(before.metadata || {}),
        userEditedPortalUrl:
          patch.supplierPortalUrl !== undefined ? true : Boolean(before.metadata?.userEditedPortalUrl),
        userEditedNotes: patch.notes !== undefined ? true : Boolean(before.metadata?.userEditedNotes)
      },
      updatedAt: new Date().toISOString()
    };

    this.buyers[idx] = updated;
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/buyers?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({
            commercial_owner: updated.commercialOwner || null,
            next_action: updated.nextAction || null,
            supplier_portal_url: updated.supplierPortalUrl || null,
            units: updated.units,
            notes: updated.notes || null
          })
        });
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Compradores',
        action: 'ACOMPANHAMENTO_COMPRADOR_ATUALIZADO',
        object: updated.tradeName,
        diffAfter: {
          commercialOwner: updated.commercialOwner,
          nextAction: updated.nextAction
        }
      });
    }

    return updated;
  }

  async addContactHistoryEntry(id, entry = {}, actor = null) {
    const summary = String(entry?.summary || '').trim();
    if (!summary) {
      throw new Error('Descrição do contato é obrigatória.');
    }
    const idx = this.buyers.findIndex((b) => b.id === id);
    if (idx === -1) return null;

    const before = this.buyers[idx];
    const actorName = typeof actor === 'string' ? actor : actor?.name || 'Operador';
    const record = {
      id: `cnt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      date: entry.date || new Date().toISOString(),
      channel: String(entry.channel || 'Portal / E-mail').trim(),
      contactName: String(entry.contactName || '').trim(),
      summary,
      actor: actorName
    };
    const nextHistory = [record, ...(Array.isArray(before.contactHistory) ? before.contactHistory : [])].slice(0, 50);

    const updated = {
      ...before,
      contactHistory: nextHistory,
      updatedAt: new Date().toISOString()
    };

    this.buyers[idx] = updated;
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/buyers?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
          body: JSON.stringify({ contact_history: nextHistory })
        });
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actorName,
        module: 'Catálogo de Compradores',
        action: 'CONTATO_COMPRADOR_REGISTRADO',
        object: updated.tradeName,
        diffAfter: { channel: record.channel, summary: record.summary.slice(0, 120) }
      });
    }

    return record;
  }

  async linkBuyerSource(buyerId, sourceId, options = {}) {
    const idx = this.buyers.findIndex((b) => b.id === buyerId);
    if (idx !== -1 && !this.buyers[idx].linkedSourceIds.includes(sourceId)) {
      this.buyers[idx] = {
        ...this.buyers[idx],
        linkedSourceIds: [...this.buyers[idx].linkedSourceIds, sourceId]
      };
      this.saveLocalBuyers();
      EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());
    }

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/buyer_sources`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify({
            buyer_id: buyerId,
            source_id: sourceId,
            relation_type: options.relationType || 'candidate_channel',
            verified: Boolean(options.verified),
            notes: options.notes || null
          })
        });
      } catch {}
    }
  }
}

export const buyerCatalogService = new BuyerCatalogService();
export default buyerCatalogService;
