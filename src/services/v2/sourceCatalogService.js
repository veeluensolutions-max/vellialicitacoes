/**
 * VELLIA LICITAÇÕES V2 — CATÁLOGO DE FONTES/CONECTORES E EXECUÇÕES (FASE 1)
 * Persistência cloud-first em public.sources e public.source_runs com fallback seguro
 * para o catálogo canônico local quando a migração SQL 001 ainda não foi aplicada na nuvem.
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { EventBus } from '../eventBus.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';
import { CANONICAL_V2_SOURCES, SOURCE_STATUS, VALIDATED_PUBLIC_SOURCE_IDS } from './v2CatalogModels.js';
import { normalizeTextToken } from './provenanceService.js';

const SOURCES_STORAGE_KEY = 'vellia_v2_sources_catalog_v1';
const RUNS_STORAGE_KEY = 'vellia_v2_source_runs_v1';
const MAX_LOCAL_RUNS = 80;

export const V2_SOURCES_UPDATED_EVENT = 'vellia-v2-sources-updated';
export const V2_RUNS_UPDATED_EVENT = 'vellia-v2-runs-updated';

function cloneSeedSources() {
  return CANONICAL_V2_SOURCES.map((s) => ({
    ...s,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastErrorMessage: null,
    termsCheckedAt: s.termsCheckedAt || null,
    credentialRef: null,
    metadata: {}
  }));
}

function mapSourceFromDb(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    shortName: row.short_name || row.name,
    sourceType: row.source_type || 'public_portal',
    category: row.category || 'PLATAFORMA_PUBLICA',
    baseUrl: row.base_url || '',
    docsUrl: row.docs_url || null,
    method: row.method || 'a_validar',
    status: row.status || SOURCE_STATUS.A_VALIDAR,
    priority: row.priority || 'P2',
    uf: row.uf || 'BR',
    esfera: row.esfera || 'ALL',
    scheduleCron: row.schedule_cron || null,
    scheduleIntervalMinutes: row.schedule_interval_minutes ?? null,
    lastSuccessAt: row.last_success_at || null,
    lastErrorAt: row.last_error_at || null,
    lastErrorMessage: row.last_error_message || null,
    termsCheckedAt: row.terms_checked_at || null,
    termsNotes: row.terms_notes || '',
    credentialRef: row.credential_ref || null,
    isActive: Boolean(row.is_active),
    executionMode: row.metadata?.executionMode || null,
    corsAllowed: row.metadata?.corsAllowed ?? null,
    openApiUrl: row.metadata?.openApiUrl || null,
    metadata: row.metadata || {},
    updatedAt: row.updated_at || null
  };
}

function mapSourceToDb(source) {
  return {
    id: String(source.id),
    slug: String(source.slug || source.id),
    name: source.name,
    short_name: source.shortName || source.name,
    source_type: source.sourceType || 'public_portal',
    category: source.category || 'PLATAFORMA_PUBLICA',
    base_url: source.baseUrl || null,
    docs_url: source.docsUrl || null,
    method: source.method || 'a_validar',
    status: source.status || SOURCE_STATUS.A_VALIDAR,
    priority: source.priority || 'P2',
    uf: (source.uf || 'BR').slice(0, 2).toUpperCase(),
    esfera: source.esfera || 'ALL',
    schedule_cron: source.scheduleCron || null,
    schedule_interval_minutes: source.scheduleIntervalMinutes ?? null,
    last_success_at: source.lastSuccessAt || null,
    last_error_at: source.lastErrorAt || null,
    last_error_message: source.lastErrorMessage || null,
    terms_checked_at: source.termsCheckedAt || null,
    terms_notes: source.termsNotes || null,
    credential_ref: source.credentialRef || null,
    is_active: source.status === SOURCE_STATUS.ATIVA && source.isActive !== false,
    metadata: source.metadata || {}
  };
}

function mapRunFromDb(row) {
  if (!row) return null;
  return {
    id: row.id,
    runKey: row.run_key || String(row.id),
    sourceId: row.source_id,
    triggerType: row.trigger_type || 'scheduled',
    startedAt: row.started_at,
    finishedAt: row.finished_at || null,
    durationMs: row.duration_ms ?? 0,
    status: row.status || 'success',
    cursorIn: row.cursor_in || null,
    cursorOut: row.cursor_out || null,
    totalRead: Number(row.total_read) || 0,
    newCount: Number(row.new_count) || 0,
    updatedCount: Number(row.updated_count) || 0,
    duplicateCount: Number(row.duplicate_count) || 0,
    rejectedCount: Number(row.rejected_count) || 0,
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    metadata: row.metadata || {}
  };
}

function mapRunToDb(run) {
  return {
    run_key: run.runKey || `${run.sourceId}:${Date.now()}`,
    source_id: String(run.sourceId),
    trigger_type: ['scheduled', 'manual', 'test'].includes(run.triggerType)
      ? run.triggerType
      : 'scheduled',
    started_at: run.startedAt || new Date().toISOString(),
    finished_at: run.finishedAt || new Date().toISOString(),
    duration_ms: Number(run.durationMs) || 0,
    status: ['running', 'success', 'partial', 'failed', 'skipped'].includes(run.status)
      ? run.status
      : 'success',
    cursor_in: run.cursorIn ?? null,
    cursor_out: run.cursorOut ?? null,
    total_read: Number(run.totalRead) || 0,
    new_count: Number(run.newCount) || 0,
    updated_count: Number(run.updatedCount) || 0,
    duplicate_count: Number(run.duplicateCount) || 0,
    rejected_count: Number(run.rejectedCount) || 0,
    error_code: run.errorCode || null,
    error_message: run.errorMessage || null,
    warnings: Array.isArray(run.warnings) ? run.warnings : [],
    metadata: run.metadata || {}
  };
}

export class SourceCatalogService {
  constructor() {
    this.sources = this.loadLocalSources();
    this.runs = this.loadLocalRuns();
    this.cloudMode = 'local_fallback'; // 'cloud_synced' | 'migration_pending' | 'local_fallback'
  }

  loadLocalSources() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(SOURCES_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const merged = this.mergeWithCanonicalSeed(parsed);
            const serialized = JSON.stringify(merged);
            if (serialized !== raw) {
              try {
                window.localStorage.setItem(SOURCES_STORAGE_KEY, serialized);
              } catch { }
            }
            return merged;
          }
        }
      }
    } catch { }
    return cloneSeedSources();
  }

  mergeWithCanonicalSeed(existing) {
    const byId = new Map(existing.map((s) => [s.id, s]));
    for (const seed of cloneSeedSources()) {
      if (!byId.has(seed.id)) {
        byId.set(seed.id, seed);
        continue;
      }

      const cur = byId.get(seed.id);
      const seedCheckedTs = seed.termsCheckedAt ? Date.parse(seed.termsCheckedAt) : 0;
      const curCheckedTs = cur.termsCheckedAt ? Date.parse(cur.termsCheckedAt) : 0;
      const curUpdatedTs = cur.updatedAt ? Date.parse(cur.updatedAt) : 0;
      const hasUserOverride = Boolean(cur.metadata?.userStatusOverride);
      const userOverrodeAfterAudit = hasUserOverride && curUpdatedTs > seedCheckedTs;

      const shouldPromoteCanonical =
        !userOverrodeAfterAudit &&
        (
          (seedCheckedTs > 0 && seedCheckedTs > curCheckedTs) ||
          (cur.status === SOURCE_STATUS.A_VALIDAR && seed.status !== SOURCE_STATUS.A_VALIDAR) ||
          (seed.status === SOURCE_STATUS.ATIVA && cur.status !== SOURCE_STATUS.ATIVA && !hasUserOverride) ||
          cur.sourceType !== seed.sourceType ||
          cur.category !== seed.category
        );

      if (shouldPromoteCanonical) {
        byId.set(seed.id, {
          ...cur,
          name: seed.name,
          shortName: seed.shortName,
          sourceType: seed.sourceType || cur.sourceType,
          category: seed.category || cur.category,
          baseUrl: seed.baseUrl || cur.baseUrl,
          docsUrl: seed.docsUrl ?? cur.docsUrl ?? null,
          method: seed.method || cur.method,
          status: seed.status,
          isActive: seed.status === SOURCE_STATUS.ATIVA && seed.isActive !== false,
          priority: seed.priority || cur.priority,
          scheduleCron: seed.scheduleCron ?? cur.scheduleCron ?? null,
          scheduleIntervalMinutes: seed.scheduleIntervalMinutes ?? cur.scheduleIntervalMinutes ?? null,
          termsCheckedAt: seed.termsCheckedAt || cur.termsCheckedAt || null,
          termsNotes: seed.termsNotes || cur.termsNotes || '',
          executionMode: seed.executionMode ?? cur.executionMode ?? null,
          corsAllowed: seed.corsAllowed ?? cur.corsAllowed ?? null,
          openApiUrl: seed.openApiUrl ?? cur.openApiUrl ?? null,
          lastSuccessAt: cur.lastSuccessAt || null,
          lastErrorAt: cur.lastErrorAt || null,
          lastErrorMessage: cur.lastErrorMessage || null,
          credentialRef: cur.credentialRef || null,
          metadata: cur.metadata || {}
        });
      } else {
        byId.set(seed.id, {
          ...cur,
          docsUrl: cur.docsUrl ?? seed.docsUrl ?? null,
          executionMode: cur.executionMode ?? seed.executionMode ?? null,
          corsAllowed: cur.corsAllowed ?? seed.corsAllowed ?? null,
          openApiUrl: cur.openApiUrl ?? seed.openApiUrl ?? null
        });
      }
    }
    return Array.from(byId.values());
  }

  saveLocalSources() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(this.sources));
      }
    } catch { }
  }

  loadLocalRuns() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(RUNS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.slice(0, MAX_LOCAL_RUNS);
        }
      }
    } catch { }
    return [];
  }

  saveLocalRuns() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(
          RUNS_STORAGE_KEY,
          JSON.stringify(this.runs.slice(0, MAX_LOCAL_RUNS))
        );
      }
    } catch { }
  }

  getMigrationStatus() {
    return this.cloudMode;
  }

  listSources() {
    return [...this.sources];
  }

  getSourceById(id) {
    return this.sources.find((s) => s.id === id) || null;
  }

  listRuns(sourceId = null, limit = 50) {
    const filtered = sourceId
      ? this.runs.filter((r) => r.sourceId === sourceId)
      : this.runs;
    return filtered.slice(0, limit);
  }

  getLatestRunBySource() {
    const map = new Map();
    for (const run of this.runs) {
      if (!map.has(run.sourceId)) {
        map.set(run.sourceId, run);
      }
    }
    return map;
  }

  getCoverageMetrics() {
    const total = this.sources.length;
    const active = this.sources.filter((s) => s.status === SOURCE_STATUS.ATIVA).length;
    const toValidate = this.sources.filter((s) => s.status === SOURCE_STATUS.A_VALIDAR).length;
    const manual = this.sources.filter(
      (s) => s.status === SOURCE_STATUS.DISPONIVEL_MANUALMENTE
    ).length;
    const paused = this.sources.filter((s) => s.status === SOURCE_STATUS.PAUSADA).length;
    const degradedOrBlocked = this.sources.filter(
      (s) => s.status === SOURCE_STATUS.DEGRADADA || s.status === SOURCE_STATUS.BLOQUEADA
    ).length;

    return {
      total,
      active,
      toValidate,
      manual,
      paused,
      degradedOrBlocked,
      coverageRatio: total > 0 ? Number(((active / total) * 100).toFixed(1)) : 0
    };
  }

  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode };
    }

    try {
      const sourceSelect = encodeURIComponent(
        'id,slug,name,short_name,source_type,category,base_url,docs_url,method,status,priority,uf,esfera,schedule_cron,schedule_interval_minutes,last_success_at,last_error_at,last_error_message,terms_checked_at,terms_notes,credential_ref,is_active,metadata,updated_at'
      );
      const sourcesUrl = `${supabaseClient.config.url}/rest/v1/sources?select=${sourceSelect}&order=priority.asc,name.asc`;
      const res = await fetch(sourcesUrl, {
        method: 'GET',
        headers: supabaseClient.getHeaders()
      });

      if (res.status === 404) {
        this.cloudMode = 'migration_pending';
        EventBus.emit(V2_SOURCES_UPDATED_EVENT, this.listSources());
        return { synced: false, mode: this.cloudMode };
      }

      if (!res.ok) {
        return { synced: false, mode: this.cloudMode, status: res.status };
      }

      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        this.sources = this.mergeWithCanonicalSeed(rows.map(mapSourceFromDb).filter(Boolean));
        this.saveLocalSources();
      }

      this.cloudMode = 'cloud_synced';

      const runSelect = encodeURIComponent(
        'id,run_key,source_id,trigger_type,started_at,finished_at,duration_ms,status,cursor_in,cursor_out,total_read,new_count,updated_count,duplicate_count,rejected_count,error_code,error_message,warnings,metadata'
      );
      const runsUrl = `${supabaseClient.config.url}/rest/v1/source_runs?select=${runSelect}&order=started_at.desc&limit=50`;
      const runsRes = await fetch(runsUrl, {
        method: 'GET',
        headers: supabaseClient.getHeaders()
      });
      if (runsRes.ok) {
        const runRows = await runsRes.json();
        if (Array.isArray(runRows)) {
          this.runs = runRows.map(mapRunFromDb).filter(Boolean);
          this.saveLocalRuns();
        }
      }

      EventBus.emit(V2_SOURCES_UPDATED_EVENT, this.listSources());
      EventBus.emit(V2_RUNS_UPDATED_EVENT, this.listRuns());
      return { synced: true, mode: this.cloudMode, sourcesCount: this.sources.length };
    } catch (err) {
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }

  async createSource(payload, actor = null) {
    const name = String(payload?.name || '').trim();
    if (!name) {
      throw new Error('Nome da fonte/plataforma é obrigatório.');
    }
    const shortName = String(payload?.shortName || name).trim().slice(0, 48);
    const baseSlug = normalizeTextToken(shortName || name, 40) || `fonte-${Date.now()}`;
    const slugExists = this.sources.some((s) => s.slug === baseSlug);
    const slug = slugExists ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const allowedTypes = ['public_api', 'public_portal', 'private_platform', 'manual'];
    const sourceType = allowedTypes.includes(payload?.sourceType) ? payload.sourceType : 'public_portal';

    // REGRA INEGOCIÁVEL V2 (FASE 1): toda nova fonte nasce obrigatoriamente como 'a_validar' e inativa
    const created = {
      id: `source-${slug}`,
      slug,
      name,
      shortName,
      sourceType,
      category: String(payload?.category || (sourceType === 'private_platform' ? 'PLATAFORMA_PRIVADA' : 'PLATAFORMA_DISPUTA')).trim(),
      baseUrl: String(payload?.baseUrl || '').trim(),
      docsUrl: String(payload?.docsUrl || '').trim() || null,
      method: String(payload?.method || 'Candidato recém-cadastrado — validar documentação, termos e permissão de coleta').trim(),
      status: SOURCE_STATUS.A_VALIDAR,
      priority: ['P1', 'P2', 'P3'].includes(payload?.priority) ? payload.priority : 'P2',
      uf: String(payload?.uf || 'BR').toUpperCase().slice(0, 2),
      esfera: ['ALL', 'F', 'E', 'M', 'PRIV'].includes(payload?.esfera) ? payload.esfera : 'ALL',
      scheduleCron: null,
      scheduleIntervalMinutes: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      termsCheckedAt: null,
      termsNotes: String(payload?.termsNotes || 'Cadastrada como a_validar na Fase 1; aguarda verificação técnica e de termos.').trim(),
      credentialRef: null,
      isActive: false,
      metadata: payload?.metadata && typeof payload.metadata === 'object' ? payload.metadata : {},
      updatedAt: new Date().toISOString()
    };

    this.sources = [...this.sources, created];
    this.saveLocalSources();
    EventBus.emit(V2_SOURCES_UPDATED_EVENT, this.listSources());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/sources`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify(mapSourceToDb(created))
        });
      } catch { }
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Fontes V2',
        action: 'FONTE_CADASTRADA_A_VALIDAR',
        object: `${created.name} (${created.uf})`,
        diffAfter: { id: created.id, status: created.status, sourceType: created.sourceType, priority: created.priority }
      });
    }

    return created;
  }

  async updateSourceStatus(id, status, notes = null, actor = null) {
    if (!Object.values(SOURCE_STATUS).includes(status)) {
      throw new Error(`Status de fonte inválido: ${status}`);
    }
    const idx = this.sources.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    // Impede marcar como 'ativa' fonte sem adaptador oficial validado
    if (status === SOURCE_STATUS.ATIVA && !VALIDATED_PUBLIC_SOURCE_IDS.includes(id)) {
      throw new Error(
        `A fonte "${this.sources[idx].shortName}" não possui adaptador oficial validado; utilize "a_validar", "disponivel_manualmente", "autorizada" ou "em_teste".`
      );
    }

    const before = this.sources[idx];
    const updated = {
      ...before,
      status,
      isActive: status === SOURCE_STATUS.ATIVA,
      termsNotes: notes !== null ? notes : before.termsNotes,
      metadata: { ...(before.metadata || {}), userStatusOverride: true },
      updatedAt: new Date().toISOString()
    };

    this.sources[idx] = updated;
    this.saveLocalSources();
    EventBus.emit(V2_SOURCES_UPDATED_EVENT, this.listSources());

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/sources`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify(mapSourceToDb(updated))
        });
      } catch { }
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Catálogo de Fontes V2',
        action: 'FONTE_STATUS_ALTERADO',
        object: updated.name,
        diffBefore: { status: before.status, isActive: before.isActive },
        diffAfter: { status: updated.status, isActive: updated.isActive }
      });
    }

    return updated;
  }

  async recordSourceRun(run) {
    if (!run || !run.sourceId) return null;

    const normalized = {
      id: run.id || `local-run-${Date.now()}`,
      runKey: run.runKey || `${run.sourceId}:${Date.now()}`,
      sourceId: String(run.sourceId),
      triggerType: ['scheduled', 'manual', 'test'].includes(run.triggerType)
        ? run.triggerType
        : 'scheduled',
      startedAt: run.startedAt || new Date().toISOString(),
      finishedAt: run.finishedAt || new Date().toISOString(),
      durationMs: Number(run.durationMs) || 0,
      status: ['running', 'success', 'partial', 'failed', 'skipped'].includes(run.status)
        ? run.status
        : 'success',
      cursorIn: run.cursorIn ?? null,
      cursorOut: run.cursorOut ?? null,
      totalRead: Number(run.totalRead) || 0,
      newCount: Number(run.newCount) || 0,
      updatedCount: Number(run.updatedCount) || 0,
      duplicateCount: Number(run.duplicateCount) || 0,
      rejectedCount: Number(run.rejectedCount) || 0,
      errorCode: run.errorCode || null,
      errorMessage: run.errorMessage || null,
      warnings: Array.isArray(run.warnings) ? run.warnings : [],
      metadata: run.metadata || {}
    };

    this.runs = [normalized, ...this.runs.filter((r) => r.runKey !== normalized.runKey)].slice(
      0,
      MAX_LOCAL_RUNS
    );
    this.saveLocalRuns();

    const srcIdx = this.sources.findIndex((s) => s.id === normalized.sourceId);
    if (srcIdx !== -1) {
      if (normalized.status === 'success' || normalized.status === 'partial') {
        this.sources[srcIdx] = {
          ...this.sources[srcIdx],
          lastSuccessAt: normalized.finishedAt,
          lastErrorMessage: null
        };
      } else if (normalized.status === 'failed') {
        this.sources[srcIdx] = {
          ...this.sources[srcIdx],
          lastErrorAt: normalized.finishedAt,
          lastErrorMessage: normalized.errorMessage || normalized.errorCode
        };
      }
      this.saveLocalSources();
      EventBus.emit(V2_SOURCES_UPDATED_EVENT, this.listSources());
    }

    EventBus.emit(V2_RUNS_UPDATED_EVENT, this.listRuns());

    if (supabaseClient.isConfigured() && this.cloudMode === 'cloud_synced' && !isAutomatedTestRuntime()) {
      try {
        const res = await fetch(`${supabaseClient.config.url}/rest/v1/source_runs?on_conflict=run_key`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({
            Prefer: 'resolution=merge-duplicates, return=minimal'
          }),
          body: JSON.stringify(mapRunToDb(normalized))
        });

        if (res.status === 404) {
          this.cloudMode = 'migration_pending';
        } else if (res.ok && srcIdx !== -1) {
          this.cloudMode = 'cloud_synced';
          await fetch(
            `${supabaseClient.config.url}/rest/v1/sources?id=eq.${encodeURIComponent(normalized.sourceId)}`,
            {
              method: 'PATCH',
              headers: supabaseClient.getHeaders({ Prefer: 'return=minimal' }),
              body: JSON.stringify(
                normalized.status === 'failed'
                  ? {
                    last_error_at: normalized.finishedAt,
                    last_error_message: normalized.errorMessage || normalized.errorCode
                  }
                  : {
                    last_success_at: normalized.finishedAt,
                    last_error_message: null
                  }
              )
            }
          ).catch(() => { });
        }
      } catch { }
    }

    return normalized;
  }
}

export const sourceCatalogService = new SourceCatalogService();
export default sourceCatalogService;
