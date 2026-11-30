/**
 * VELLIA LICITAÇÕES V2 — CENTRAL DE ALERTAS DEDUPLICADOS E RESUMO DIÁRIO (FASE 6)
 * Referência: Especificação V2 Seções 7 e 11.
 *
 * Regras oficiais de alerta:
 * 1. Novo edital de alta aderência (`high_adherence_new`)
 * 2. Prazo em 7, 3 e 1 dia (`deadline_7d`, `deadline_3d`, `deadline_1d`)
 * 3. Alteração de edital (`opportunity_changed`)
 * 4. Contrato / PCA / Ata futuro na janela de antecipação (`future_contract_window`)
 * 5. Falha persistente de fonte (`source_persistent_failure`)
 *
 * Deduplicação obrigatória por evento, usuário e regra (`dedupKey`).
 */

import { EventBus } from '../eventBus.js';
import { computeDaysUntilIsoDate } from './futureRadarService.js';
import { normalizeCompanyId } from './commercialPipelineService.js';

const ALERTS_STORAGE_KEY = 'vellia_v2_alerts_v1';
const PREFS_STORAGE_KEY = 'vellia_v2_alert_prefs_v1';

export const V2_ALERTS_UPDATED_EVENT = 'vellia-v2-alerts-updated';

export const V2_ALERT_RULES = Object.freeze({
  HIGH_ADHERENCE_NEW: 'high_adherence_new',
  DEADLINE_7D: 'deadline_7d',
  DEADLINE_3D: 'deadline_3d',
  DEADLINE_1D: 'deadline_1d',
  OPPORTUNITY_CHANGED: 'opportunity_changed',
  FUTURE_CONTRACT_WINDOW: 'future_contract_window',
  SOURCE_PERSISTENT_FAILURE: 'source_persistent_failure'
});

export const V2_ALERT_RULE_META = Object.freeze({
  high_adherence_new: { label: 'Alta aderência', severity: 'info' },
  deadline_7d: { label: 'Prazo ≤ 7 dias', severity: 'info' },
  deadline_3d: { label: 'Prazo ≤ 3 dias', severity: 'warning' },
  deadline_1d: { label: 'Prazo ≤ 1 dia', severity: 'critical' },
  opportunity_changed: { label: 'Edital alterado', severity: 'warning' },
  future_contract_window: { label: 'Contrato/PCA futuro', severity: 'info' },
  source_persistent_failure: { label: 'Falha persistente de fonte', severity: 'critical' }
});

export const DEFAULT_ALERT_PREFERENCES = Object.freeze({
  dailyDigestEnabled: true,
  dailyDigestHour: '07:30',
  minHighAdherenceScore: 80,
  deadlineWindowsDays: [7, 3, 1],
  futureWindowDays: 90,
  sourceFailureThreshold: 3
});

export function buildAlertDedupKey({ ruleId, entityId, userId, eventToken = 'v1' }) {
  return `${String(ruleId)}::${String(entityId)}::${String(userId)}::${String(eventToken)}`;
}

/**
 * Avalia todas as 5 regras oficiais da V2 Seção 11 e retorna candidatos com dedupKey determinística.
 * Função pura para testes unitários e auditoria.
 */
export function evaluateV2AlertCandidates({
  userId = 'default-user',
  companyScope = 'ALL',
  opportunities = [],
  futureItems = [],
  sourceRuns = [],
  sources = [],
  preferences = DEFAULT_ALERT_PREFERENCES
} = {}) {
  const prefs = { ...DEFAULT_ALERT_PREFERENCES, ...(preferences || {}) };
  const scopeFilter = companyScope && companyScope !== 'ALL' ? companyScope : null;
  const candidates = [];

  // Regras 1, 2 e 3 sobre Editais Abertos
  for (const opp of opportunities) {
    if (!opp || opp.isExpired || opp.decision === 'NO-GO' || opp.status === 'Descartada') continue;
    const oppCompany = normalizeCompanyId(opp.companyId || opp.recommendedCompany);
    if (scopeFilter && oppCompany !== scopeFilter) continue;

    const entityId = String(opp.canonicalKey || opp.id);
    const score = typeof opp.v2Score === 'number' ? opp.v2Score : Number(opp.adherence) || 0;

    // Regra 1: Novo edital de alta aderência
    if (score >= prefs.minHighAdherenceScore) {
      candidates.push({
        dedupKey: buildAlertDedupKey({
          ruleId: V2_ALERT_RULES.HIGH_ADHERENCE_NEW,
          entityId,
          userId,
          eventToken: 'high-adherence'
        }),
        userId,
        companyId: oppCompany,
        entityKind: 'EDITAL',
        entityId,
        ruleId: V2_ALERT_RULES.HIGH_ADHERENCE_NEW,
        severity: score >= 90 ? 'critical' : 'warning',
        channel: 'in_app',
        title: `Alta aderência (${score} pts): ${opp.client || opp.number || entityId}`,
        message: `${opp.object || opp.title || 'Oportunidade aderente'} — Empresa: ${oppCompany === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions'}.`,
        metadata: { score, number: opp.number || null }
      });
    }

    // Regra 2: Prazo em 7, 3 e 1 dia (emite a faixa mais urgente alcançada)
    const daysLeft = typeof opp.daysLeft === 'number' ? opp.daysLeft : null;
    if (daysLeft !== null && daysLeft >= 0) {
      const windows = Array.isArray(prefs.deadlineWindowsDays) ? prefs.deadlineWindowsDays : [7, 3, 1];
      let matchedRule = null;
      if (daysLeft <= 1 && windows.includes(1)) matchedRule = V2_ALERT_RULES.DEADLINE_1D;
      else if (daysLeft <= 3 && windows.includes(3)) matchedRule = V2_ALERT_RULES.DEADLINE_3D;
      else if (daysLeft <= 7 && windows.includes(7)) matchedRule = V2_ALERT_RULES.DEADLINE_7D;

      if (matchedRule) {
        candidates.push({
          dedupKey: buildAlertDedupKey({
            ruleId: matchedRule,
            entityId,
            userId,
            eventToken: opp.endDate || 'deadline'
          }),
          userId,
          companyId: oppCompany,
          entityKind: 'EDITAL',
          entityId,
          ruleId: matchedRule,
          severity: V2_ALERT_RULE_META[matchedRule].severity,
          channel: 'in_app',
          title: `Prazo crítico (${daysLeft === 0 ? 'encerra hoje' : `${daysLeft} dia(s)`}): ${opp.number || opp.client}`,
          message: `Encerramento previsto em ${opp.endDate || 'breve'} — ${opp.client || 'Órgão público'}.`,
          metadata: { daysLeft, endDate: opp.endDate || null }
        });
      }
    }

    // Regra 3: Alteração de edital (versão > 1 ou retificação/hash alterado)
    const versionNum = Number(opp.versionNumber || opp.version || 1);
    const hasAmendmentFlag = Boolean(opp.hasRectification || opp.lastChangeSummary || versionNum > 1);
    if (hasAmendmentFlag) {
      const changeToken = opp.payloadHash || `v${versionNum}`;
      candidates.push({
        dedupKey: buildAlertDedupKey({
          ruleId: V2_ALERT_RULES.OPPORTUNITY_CHANGED,
          entityId,
          userId,
          eventToken: changeToken
        }),
        userId,
        companyId: oppCompany,
        entityKind: 'EDITAL',
        entityId,
        ruleId: V2_ALERT_RULES.OPPORTUNITY_CHANGED,
        severity: 'warning',
        channel: 'in_app',
        title: `Alteração detectada no edital ${opp.number || entityId}`,
        message: opp.lastChangeSummary || `Nova versão (v${versionNum}) identificada na fonte oficial.`,
        metadata: { versionNumber: versionNum, payloadHash: opp.payloadHash || null }
      });
    }
  }

  // Regra 4: Contrato / PCA / Ata futuro dentro da janela de antecipação
  const futureWindow = Number(prefs.futureWindowDays) || 90;
  for (const item of futureItems) {
    if (!item || item.lifecycleStatus === 'cancelado' || item.lifecycleStatus === 'encerrado') continue;
    if (
      scopeFilter &&
      Array.isArray(item.companyIds) &&
      item.companyIds.length > 0 &&
      !item.companyIds.includes(scopeFilter)
    ) {
      continue;
    }
    const targetDate = item.entityType === 'PCA' ? item.plannedDate || item.endDate : item.endDate;
    const daysUntil = computeDaysUntilIsoDate(targetDate);
    if (daysUntil !== null && daysUntil >= 0 && daysUntil <= futureWindow) {
      const bucket = daysUntil <= 30 ? '30d' : daysUntil <= 60 ? '60d' : '90d';
      candidates.push({
        dedupKey: buildAlertDedupKey({
          ruleId: V2_ALERT_RULES.FUTURE_CONTRACT_WINDOW,
          entityId: item.id,
          userId,
          eventToken: `${targetDate}:${bucket}`
        }),
        userId,
        companyId: scopeFilter || (item.companyIds?.length === 1 ? item.companyIds[0] : 'ALL'),
        entityKind: item.entityType || 'CONTRATO',
        entityId: item.id,
        ruleId: V2_ALERT_RULES.FUTURE_CONTRACT_WINDOW,
        severity: daysUntil <= 30 ? 'warning' : 'info',
        channel: 'in_app',
        title: `${item.entityType} futuro em ${daysUntil} dia(s): ${item.buyerName}`,
        message: `${(item.object || '').slice(0, 180)} (previsão/vigência: ${targetDate}).`,
        metadata: { daysUntil, targetDate }
      });
    }
  }

  // Regra 5: Falha persistente de fonte (>= N falhas consecutivas recentes por fonte)
  const threshold = Math.max(1, Number(prefs.sourceFailureThreshold) || 3);
  const runsBySource = new Map();
  for (const run of sourceRuns) {
    if (!run?.sourceId) continue;
    if (!runsBySource.has(run.sourceId)) runsBySource.set(run.sourceId, []);
    runsBySource.get(run.sourceId).push(run);
  }

  for (const [sourceId, runs] of runsBySource.entries()) {
    const sorted = runs
      .slice()
      .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')));
    let consecutiveFailures = 0;
    for (const r of sorted) {
      if (r.status === 'failed') consecutiveFailures += 1;
      else break;
    }
    if (consecutiveFailures >= threshold) {
      const latestRun = sorted[0];
      const srcMeta = sources.find((s) => s.id === sourceId);
      const sourceName = srcMeta?.shortName || srcMeta?.name || sourceId;
      candidates.push({
        dedupKey: buildAlertDedupKey({
          ruleId: V2_ALERT_RULES.SOURCE_PERSISTENT_FAILURE,
          entityId: sourceId,
          userId,
          eventToken: `${consecutiveFailures}:${latestRun?.startedAt?.slice(0, 10) || 'today'}`
        }),
        userId,
        companyId: 'ALL',
        entityKind: 'SOURCE',
        entityId: sourceId,
        ruleId: V2_ALERT_RULES.SOURCE_PERSISTENT_FAILURE,
        severity: 'critical',
        channel: 'in_app',
        title: `Falha persistente na fonte ${sourceName} (${consecutiveFailures}x seguidas)`,
        message: `Último código de erro: ${latestRun?.errorCode || 'DESCONHECIDO'} — ${latestRun?.errorMessage || 'Verifique o console técnico de Portais Conectados.'}`,
        metadata: { consecutiveFailures, errorCode: latestRun?.errorCode || null }
      });
    }
  }

  return candidates;
}

export class AlertCenterV2Service {
  constructor() {
    this.alerts = this.loadAlerts();
    this.preferencesByUser = this.loadPreferences();
  }

  loadAlerts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(ALERTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed;
        }
      }
    } catch {}
    return [];
  }

  saveAlerts() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(this.alerts));
      }
    } catch {}
    EventBus.emit(V2_ALERTS_UPDATED_EVENT, this.alerts);
  }

  loadPreferences() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch {}
    return {};
  }

  savePreferences() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(this.preferencesByUser));
      }
    } catch {}
  }

  getPreferences(userId = 'default-user') {
    return {
      ...DEFAULT_ALERT_PREFERENCES,
      ...(this.preferencesByUser[userId] || {})
    };
  }

  updatePreferences(userId = 'default-user', patch = {}) {
    const current = this.getPreferences(userId);
    const next = {
      ...current,
      dailyDigestEnabled:
        patch.dailyDigestEnabled !== undefined ? Boolean(patch.dailyDigestEnabled) : current.dailyDigestEnabled,
      dailyDigestHour:
        typeof patch.dailyDigestHour === 'string' && /^\d{2}:\d{2}$/.test(patch.dailyDigestHour)
          ? patch.dailyDigestHour
          : current.dailyDigestHour,
      minHighAdherenceScore:
        patch.minHighAdherenceScore !== undefined
          ? Math.max(40, Math.min(100, Number(patch.minHighAdherenceScore) || 80))
          : current.minHighAdherenceScore,
      futureWindowDays:
        patch.futureWindowDays !== undefined
          ? Math.max(15, Math.min(365, Number(patch.futureWindowDays) || 90))
          : current.futureWindowDays,
      sourceFailureThreshold:
        patch.sourceFailureThreshold !== undefined
          ? Math.max(1, Math.min(20, Number(patch.sourceFailureThreshold) || 3))
          : current.sourceFailureThreshold,
      deadlineWindowsDays: Array.isArray(patch.deadlineWindowsDays)
        ? patch.deadlineWindowsDays.map(Number).filter((n) => n > 0)
        : current.deadlineWindowsDays
    };
    this.preferencesByUser[userId] = next;
    this.savePreferences();
    return next;
  }

  listAlerts(userId = null, companyScope = 'ALL') {
    return this.alerts.filter((a) => {
      if (userId && a.userId !== userId) return false;
      if (companyScope && companyScope !== 'ALL' && a.companyId !== 'ALL' && a.companyId !== companyScope) {
        return false;
      }
      return a.deliveryStatus !== 'dismissed';
    });
  }

  /**
   * Avalia e persiste alertas de forma estritamente idempotente (dedupKey única por evento, usuário e regra).
   */
  evaluateAndDispatch({
    userId = 'default-user',
    companyScope = 'ALL',
    opportunities = [],
    futureItems = [],
    sourceRuns = [],
    sources = []
  } = {}) {
    const preferences = this.getPreferences(userId);
    const candidates = evaluateV2AlertCandidates({
      userId,
      companyScope,
      opportunities,
      futureItems,
      sourceRuns,
      sources,
      preferences
    });

    const existingKeys = new Set(this.alerts.map((a) => a.dedupKey));
    const created = [];
    let deduplicatedSkipped = 0;
    const nowIso = new Date().toISOString();

    for (const cand of candidates) {
      if (existingKeys.has(cand.dedupKey)) {
        deduplicatedSkipped += 1;
        continue;
      }
      existingKeys.add(cand.dedupKey);
      const record = {
        id: `ALT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        ...cand,
        deliveryStatus: 'sent',
        sentAt: nowIso,
        readAt: null
      };
      created.push(record);
    }

    if (created.length > 0) {
      this.alerts = [...created, ...this.alerts].slice(0, 500);
      this.saveAlerts();
    }

    return {
      evaluatedCandidates: candidates.length,
      createdCount: created.length,
      deduplicatedSkipped,
      created
    };
  }

  markRead(alertId) {
    const idx = this.alerts.findIndex((a) => a.id === alertId);
    if (idx === -1) return null;
    this.alerts[idx] = {
      ...this.alerts[idx],
      deliveryStatus: 'read',
      readAt: new Date().toISOString()
    };
    this.saveAlerts();
    return this.alerts[idx];
  }

  dismiss(alertId) {
    const idx = this.alerts.findIndex((a) => a.id === alertId);
    if (idx === -1) return null;
    this.alerts[idx] = {
      ...this.alerts[idx],
      deliveryStatus: 'dismissed'
    };
    this.saveAlerts();
    return this.alerts[idx];
  }

  /**
   * Gera resumo diário real (zero dados fictícios) com base nos alertas ativos e movimentações do funil.
   */
  buildDailySummary({ userId = 'default-user', companyScope = 'ALL', pipelineItems = [], alertsOverride = null } = {}) {
    const prefs = this.getPreferences(userId);
    const activeAlerts = Array.isArray(alertsOverride)
      ? alertsOverride
      : this.listAlerts(userId, companyScope);
    const since24h = Date.now() - 24 * 60 * 60 * 1000;

    const recentTransitions = [];
    for (const item of pipelineItems) {
      if (companyScope !== 'ALL' && item.companyId !== companyScope) continue;
      for (const h of item.history || []) {
        const ts = Date.parse(h.changedAt || '');
        if (Number.isFinite(ts) && ts >= since24h) {
          recentTransitions.push({
            title: item.title,
            companyId: item.companyId,
            fromStage: h.fromStage,
            toStage: h.toStage,
            actorName: h.actorName,
            reason: h.reason,
            changedAt: h.changedAt
          });
        }
      }
    }

    return {
      generatedAt: new Date().toISOString(),
      scheduledHour: prefs.dailyDigestHour,
      enabled: prefs.dailyDigestEnabled,
      companyScope,
      counts: {
        highAdherence: activeAlerts.filter((a) => a.ruleId === V2_ALERT_RULES.HIGH_ADHERENCE_NEW).length,
        urgentDeadlines: activeAlerts.filter((a) =>
          [V2_ALERT_RULES.DEADLINE_1D, V2_ALERT_RULES.DEADLINE_3D, V2_ALERT_RULES.DEADLINE_7D].includes(a.ruleId)
        ).length,
        opportunityChanges: activeAlerts.filter((a) => a.ruleId === V2_ALERT_RULES.OPPORTUNITY_CHANGED).length,
        futureContracts: activeAlerts.filter((a) => a.ruleId === V2_ALERT_RULES.FUTURE_CONTRACT_WINDOW).length,
        failingSources: activeAlerts.filter((a) => a.ruleId === V2_ALERT_RULES.SOURCE_PERSISTENT_FAILURE).length,
        pipelineMovesLast24h: recentTransitions.length
      },
      topAlerts: activeAlerts.slice(0, 10),
      recentTransitions: recentTransitions.slice(0, 10)
    };
  }
}

export const alertCenterV2Service = new AlertCenterV2Service();
export default alertCenterV2Service;
