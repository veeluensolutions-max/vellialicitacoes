/**
 * VELLIA LICITAÇÕES V2 — CATÁLOGO DE COMPRADORES & ALVOS (FASE 1)
 * Separa definitivamente entidades compradoras (COMPESA, EMBASA, SUAPE, Aegea, BRK,
 * Prefeituras/SAAEs etc.) dos conectores/plataformas (public.sources).
 * Cloud-first em public.buyers + public.buyer_sources com fallback seguro quando SQL 001
 * ainda não foi aplicada no Supabase.
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { EventBus } from '../eventBus.js';
import { recordAuditEvent } from '../auditTrailCloudService.js';
import { CANONICAL_V2_BUYERS, SUPPLIER_STATUS_META } from './v2CatalogModels.js';
import { normalizeTextToken } from './provenanceService.js';

const BUYERS_STORAGE_KEY = 'vellia_v2_buyers_catalog_v1';
export const V2_BUYERS_UPDATED_EVENT = 'vellia-v2-buyers-updated';

function cloneSeedBuyers() {
  return CANONICAL_V2_BUYERS.map((b) => ({
    ...b,
    cnpj: b.cnpj || '',
    companyAffinity: [...(b.companyAffinity || [])],
    linkedSourceIds: [...(b.linkedSourceIds || [])],
    contactInfo: {},
    metadata: {}
  }));
}

function mapBuyerFromDb(row, linksByBuyer = new Map()) {
  if (!row) return null;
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
    supplierStatus: row.supplier_status || 'alvo_identificado',
    companyAffinity: Array.isArray(row.company_affinity) ? row.company_affinity : [],
    linkedSourceIds: linksByBuyer.get(row.id) || [],
    contactInfo: row.contact_info || {},
    notes: row.notes || '',
    metadata: row.metadata || {},
    updatedAt: row.updated_at || null
  };
}

function mapBuyerToDb(buyer) {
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
    supplier_status:
      buyer.supplierStatus && buyer.supplierStatus in SUPPLIER_STATUS_META
        ? buyer.supplierStatus
        : 'alvo_identificado',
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
            return this.mergeWithSeed(parsed);
          }
        }
      }
    } catch {}
    return cloneSeedBuyers();
  }

  mergeWithSeed(existing) {
    const byId = new Map(existing.map((b) => [b.id, b]));
    for (const seed of cloneSeedBuyers()) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
      }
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
      const buyersRes = await fetch(
        `${supabaseClient.config.url}/rest/v1/buyers?order=priority.asc,trade_name.asc`,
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

      const linksRes = await fetch(`${supabaseClient.config.url}/rest/v1/buyer_sources?select=*`, {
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
        this.buyers = buyerRows.map((row) => mapBuyerFromDb(row, linksByBuyer)).filter(Boolean);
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
      supplierStatus: payload?.supplierStatus || 'alvo_identificado',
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

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/buyers`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify(mapBuyerToDb(created))
        });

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
    const updated = {
      ...before,
      supplierStatus,
      notes: notes !== null ? notes : before.notes,
      updatedAt: new Date().toISOString()
    };

    this.buyers[idx] = updated;
    this.saveLocalBuyers();
    EventBus.emit(V2_BUYERS_UPDATED_EVENT, this.listBuyers());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured()) {
      try {
        await fetch(
          `${supabaseClient.config.url}/rest/v1/buyers?id=eq.${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
            body: JSON.stringify({
              supplier_status: updated.supplierStatus,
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

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured()) {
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
