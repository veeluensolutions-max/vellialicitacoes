/**
 * VELLIA LICITAÇÕES V2 — FILA DE REVISÃO HUMANA & JUSTIFICATIVAS (FASE 3)
 * Permite aprovar, ajustar empresa/serviços ou rejeitar classificações com justificativa auditável.
 * Cloud-first em public.opportunity_review_queue com fallback local seguro (HTTP 404).
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { EventBus } from '../eventBus.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';

const REVIEW_STORAGE_KEY = 'vellia_v2_review_queue_v1';
export const V2_REVIEW_QUEUE_UPDATED_EVENT = 'vellia-v2-review-queue-updated';

export const REVIEW_STATUS = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  ADJUSTED: 'adjusted',
  REJECTED: 'rejected'
});

export class ReviewQueueService {
  constructor() {
    this.reviewsByOppId = this.loadLocal();
    this.cloudMode = 'local_fallback';
  }

  loadLocal() {
    const map = new Map();
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(REVIEW_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            for (const row of parsed) {
              if (row?.opportunityId) map.set(String(row.opportunityId), row);
            }
          }
        }
      }
    } catch {}
    return map;
  }

  saveLocal() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(
          REVIEW_STORAGE_KEY,
          JSON.stringify(Array.from(this.reviewsByOppId.values()))
        );
      }
    } catch {}
  }

  getReview(opportunityId) {
    if (!opportunityId) return null;
    return this.reviewsByOppId.get(String(opportunityId)) || null;
  }

  listReviews({ status = null } = {}) {
    const all = Array.from(this.reviewsByOppId.values());
    return status ? all.filter((r) => r.status === status) : all;
  }

  async recordDecision({
    opportunityId,
    companyId = 'ALL',
    status,
    justification = '',
    reasonCode = null,
    adjustedCompanyId = null,
    adjustedServiceIds = [],
    reviewer = 'Operador'
  }) {
    if (!opportunityId) throw new Error('opportunityId é obrigatório para registrar revisão.');
    if (!Object.values(REVIEW_STATUS).includes(status)) {
      throw new Error(`Status de revisão inválido: ${status}`);
    }
    const cleanJustification = String(justification || '').trim();
    if ((status === REVIEW_STATUS.REJECTED || status === REVIEW_STATUS.ADJUSTED) && cleanJustification.length < 5) {
      throw new Error('Informe uma justificativa clara (mínimo 5 caracteres) ao ajustar ou rejeitar.');
    }

    const nowIso = new Date().toISOString();
    const reviewerName = typeof reviewer === 'string' ? reviewer : reviewer?.name || 'Operador';
    const previous = this.reviewsByOppId.get(String(opportunityId)) || null;

    const record = {
      opportunityId: String(opportunityId),
      companyId,
      status,
      reasonCode: reasonCode || null,
      justification: cleanJustification,
      adjustedCompanyId: adjustedCompanyId || null,
      adjustedServiceIds: Array.isArray(adjustedServiceIds) ? adjustedServiceIds : [],
      reviewerName,
      reviewedAt: nowIso,
      updatedAt: nowIso
    };

    this.reviewsByOppId.set(record.opportunityId, record);
    this.saveLocal();
    EventBus.emit(V2_REVIEW_QUEUE_UPDATED_EVENT, this.listReviews());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        const res = await fetch(
          `${supabaseClient.config.url}/rest/v1/opportunity_review_queue?on_conflict=opportunity_id`,
          {
            method: 'POST',
            headers: supabaseClient.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
            body: JSON.stringify({
              opportunity_id: record.opportunityId,
              company_id: record.companyId,
              status: record.status,
              reason_code: record.reasonCode,
              justification: record.justification,
              adjusted_company_id: record.adjustedCompanyId,
              adjusted_service_ids: record.adjustedServiceIds,
              reviewer_name: record.reviewerName,
              reviewed_at: record.reviewedAt
            })
          }
        );
        if (res.status === 404) this.cloudMode = 'migration_pending';
        else if (res.ok) this.cloudMode = 'cloud_synced';
      } catch {}
    }

    recordAuditEvent({
      userName: reviewerName,
      module: 'Revisão Humana V2',
      action: `REVISAO_${status.toUpperCase()}`,
      object: record.opportunityId,
      diffBefore: previous ? { status: previous.status, justification: previous.justification } : null,
      diffAfter: {
        status: record.status,
        justification: record.justification,
        adjustedCompanyId: record.adjustedCompanyId,
        adjustedServiceIds: record.adjustedServiceIds
      }
    });

    return record;
  }

  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) return { synced: false, mode: 'local_fallback' };
    try {
      const reviewSelect = encodeURIComponent(
        'opportunity_id,company_id,status,reason_code,justification,adjusted_company_id,adjusted_service_ids,reviewer_name,reviewed_at,updated_at'
      );
      const res = await fetch(
        `${supabaseClient.config.url}/rest/v1/opportunity_review_queue?select=${reviewSelect}&order=updated_at.desc&limit=200`,
        { method: 'GET', headers: supabaseClient.getHeaders() }
      );
      if (res.status === 404) {
        this.cloudMode = 'migration_pending';
        return { synced: false, mode: this.cloudMode };
      }
      if (!res.ok) return { synced: false, mode: this.cloudMode };
      const rows = await res.json();
      for (const r of Array.isArray(rows) ? rows : []) {
        if (!r?.opportunity_id) continue;
        this.reviewsByOppId.set(String(r.opportunity_id), {
          opportunityId: String(r.opportunity_id),
          companyId: r.company_id || 'ALL',
          status: r.status || REVIEW_STATUS.PENDING,
          reasonCode: r.reason_code || null,
          justification: r.justification || '',
          adjustedCompanyId: r.adjusted_company_id || null,
          adjustedServiceIds: Array.isArray(r.adjusted_service_ids) ? r.adjusted_service_ids : [],
          reviewerName: r.reviewer_name || '',
          reviewedAt: r.reviewed_at || null,
          updatedAt: r.updated_at || null
        });
      }
      this.saveLocal();
      this.cloudMode = 'cloud_synced';
      EventBus.emit(V2_REVIEW_QUEUE_UPDATED_EVENT, this.listReviews());
      return { synced: true, mode: this.cloudMode, count: this.reviewsByOppId.size };
    } catch (err) {
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }
}

export const reviewQueueService = new ReviewQueueService();
export default reviewQueueService;
