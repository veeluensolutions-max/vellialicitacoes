#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — DISPARADOR AUTOMÁTICO DO RESUMO MATINAL (07H30 BRT)
 * Lê os editais reais no Supabase, avalia alertas deduplicados V2 (5 regras) + indicadores reais
 * com denominadores explícitos e envia o resumo executivo para os canais configurados:
 * - E-mail corporativo via Resend API (RESEND_API_KEY + DIGEST_EMAIL_TO)
 * - Telegram Bot API (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)
 * - WhatsApp / Webhook Corporativo (WHATSAPP_WEBHOOK_URL ou DIGEST_WEBHOOK_URL — com proteção SSRF)
 *
 * Modo simulação segura: DRY_RUN=true npm run digest:send
 */

import { supabaseClient } from '../src/services/cloud/supabaseClient.js';
import { MorningDigestService } from '../src/services/notifications/morningDigestService.js';
import { evaluateV2AlertCandidates } from '../src/services/v2/alertCenterV2Service.js';
import { computeCommercialIndicators } from '../src/services/v2/commercialPipelineService.js';
import { CANONICAL_V2_SOURCES } from '../src/services/v2/v2CatalogModels.js';
import {
  validateExternalOfficialUrl,
  redactSecretsFromObject
} from '../src/services/v2/securityGuardService.js';
import {
  isSupabaseQuotaBlocked,
  writeGithubStepSummary,
  buildQuotaBlockedSummary,
  emitGithubWarning
} from './lib/supabaseQuotaGuard.mjs';

function configureSupabaseFromEnv() {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || supabaseClient.config?.url;
  const envKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) {
    supabaseClient.saveConfig(envUrl, envKey, { persistToBrowser: false });
  }
}

const DIGEST_SOURCES_SELECT = 'id,name,short_name,status,is_active,last_success_at';
const DIGEST_RUNS_SELECT = 'source_id,status,error_code,error_message,started_at';
const DIGEST_PCA_SELECT = 'id,buyer_name,object,planned_date,company_ids,lifecycle_status';
const DIGEST_CONTRACTS_SELECT = 'id,buyer_name,object,end_date,company_ids,lifecycle_status';
const DIGEST_ATAS_SELECT = 'id,buyer_name,object,end_date,company_ids,lifecycle_status';
const DIGEST_PIPELINE_SELECT = 'id,entity_kind,entity_id,canonical_key,company_id,source_id,stage,estimated_cost,proposed_value,won_value,realized_cost';

async function fetchOptionalV2Rows(table, query = 'select=id&limit=200') {
  try {
    const res = await fetch(`${supabaseClient.config.url}/rest/v1/${table}?${query}`, {
      method: 'GET',
      headers: supabaseClient.getHeaders()
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

async function persistDeduplicatedV2Alerts(candidates = []) {
  if (!Array.isArray(candidates) || candidates.length === 0) return { persisted: false, count: 0 };
  const payload = candidates.slice(0, 100).map((c, idx) => ({
    id: `ALT-${Date.now().toString(36)}-${idx}`,
    dedup_key: c.dedupKey,
    user_id: c.userId,
    company_id: c.companyId || 'ALL',
    entity_kind: c.entityKind || 'EDITAL',
    entity_id: c.entityId,
    rule_id: c.ruleId,
    severity: c.severity || 'info',
    channel: 'daily_digest',
    title: c.title,
    message: c.message,
    delivery_status: 'sent',
    metadata: c.metadata || {}
  }));
  try {
    const res = await fetch(`${supabaseClient.config.url}/rest/v1/v2_alerts?on_conflict=dedup_key`, {
      method: 'POST',
      headers: supabaseClient.getHeaders({ Prefer: 'resolution=ignore-duplicates, return=minimal' }),
      body: JSON.stringify(payload)
    });
    return { persisted: res.ok, status: res.status, count: res.ok ? payload.length : 0 };
  } catch {
    return { persisted: false, count: 0 };
  }
}

async function sendViaResend(digest) {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const rawTo = (process.env.DIGEST_EMAIL_TO || '').trim();
  if (!apiKey || !rawTo) {
    return { channel: 'email_resend', skipped: true, reason: 'RESEND_API_KEY ou DIGEST_EMAIL_TO não configurados' };
  }

  const recipients = rawTo.split(/[,;\s]+/).map((e) => e.trim()).filter(Boolean);
  const from = (process.env.DIGEST_EMAIL_FROM || 'Vellia Licitações <onboarding@resend.dev>').trim();

  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject: digest.subject,
      html: MorningDigestService.buildEmailHtml(digest),
      text: MorningDigestService.buildWhatsAppText(digest)
    })
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Resend HTTP ${resp.status}: ${errText}`);
  }

  const data = await resp.json();
  return { channel: 'email_resend', sent: true, id: data?.id, recipients: recipients.length };
}

async function sendViaTelegram(digest) {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) {
    return { channel: 'telegram', skipped: true, reason: 'TELEGRAM_BOT_TOKEN ou TELEGRAM_CHAT_ID não configurados' };
  }

  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: MorningDigestService.buildTelegramHtml(digest),
      parse_mode: 'HTML',
      disable_web_page_preview: true
    })
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Telegram HTTP ${resp.status}: ${errText}`);
  }

  return { channel: 'telegram', sent: true };
}

export async function sendViaWebhook(digest) {
  const webhookUrl = (process.env.WHATSAPP_WEBHOOK_URL || process.env.DIGEST_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    return { channel: 'webhook_whatsapp', skipped: true, reason: 'WHATSAPP_WEBHOOK_URL / DIGEST_WEBHOOK_URL não configurado' };
  }

  // Proteção SSRF (Fase 7): impede envio para localhost, IPs privados ou IMDS cloud
  const urlCheck = validateExternalOfficialUrl(webhookUrl, { requireOfficialDomain: false });
  if (!urlCheck.valid) {
    throw new Error(`Webhook bloqueado por segurança SSRF: ${urlCheck.reason}`);
  }

  const res = await MorningDigestService.sendToWebhook(urlCheck.normalizedUrl, digest, {
    apiKey: (process.env.WHATSAPP_API_KEY || '').trim(),
    phone: (process.env.WHATSAPP_TARGET_PHONE || '').trim()
  });

  return { channel: 'webhook_whatsapp', sent: true, status: res.status };
}

export async function runMorningDigest() {
  const dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  const companyScope = process.env.DIGEST_COMPANY_SCOPE || 'ALL';
  configureSupabaseFromEnv();

  console.log(`[Vellia Morning Digest V2] Iniciando geração do resumo matinal (dryRun=${dryRun}, scope=${companyScope})...`);
  const conn = await supabaseClient.testConnection();
  if (
    !conn.success &&
    isSupabaseQuotaBlocked(conn) &&
    String(process.env.DIGEST_FAIL_ON_SUPABASE_QUOTA || '').toLowerCase() !== 'true'
  ) {
    console.warn('[Vellia Morning Digest V2] Supabase bloqueado por cota (HTTP 402). Resumo matinal adiado sem disparar mensagens.');
    emitGithubWarning('Supabase HTTP 402', conn.message);
    writeGithubStepSummary(
      buildQuotaBlockedSummary({
        workflowLabel: 'Resumo Matinal & Alertas (07h30)',
        message: conn.message
      })
    );
    const out = {
      status: dryRun ? 'DRY_RUN_SKIPPED_SUPABASE_QUOTA' : 'SKIPPED_SUPABASE_QUOTA',
      supabaseStatus: conn.status || 402,
      message: conn.message
    };
    console.log(JSON.stringify(out, null, 2));
    return out;
  }

  const includeVault = String(process.env.DIGEST_INCLUDE_VAULT || '').toLowerCase() === 'true';

  const [allOpps, vaultDocs, v2Sources, v2Runs, v2Pcas, v2Contracts, v2Atas, v2Pipeline] = await Promise.all([
    supabaseClient.fetchOpportunities(500),
    includeVault ? supabaseClient.fetchDocumentVault().catch(() => []) : Promise.resolve([]),
    fetchOptionalV2Rows('sources', `select=${encodeURIComponent(DIGEST_SOURCES_SELECT)}&limit=100`),
    fetchOptionalV2Rows('source_runs', `select=${encodeURIComponent(DIGEST_RUNS_SELECT)}&order=started_at.desc&limit=100`),
    fetchOptionalV2Rows('procurement_plans', `select=${encodeURIComponent(DIGEST_PCA_SELECT)}&order=updated_at.desc&limit=100`),
    fetchOptionalV2Rows('public_contracts', `select=${encodeURIComponent(DIGEST_CONTRACTS_SELECT)}&order=updated_at.desc&limit=100`),
    fetchOptionalV2Rows('price_registration_atas', `select=${encodeURIComponent(DIGEST_ATAS_SELECT)}&order=updated_at.desc&limit=100`),
    fetchOptionalV2Rows('commercial_pipeline', `select=${encodeURIComponent(DIGEST_PIPELINE_SELECT)}&limit=200`)
  ]);

  const effectiveSources = v2Sources.length > 0
    ? v2Sources.map((s) => ({
        id: s.id,
        shortName: s.short_name || s.name,
        status: s.status,
        isActive: s.is_active,
        lastSuccessAt: s.last_success_at
      }))
    : CANONICAL_V2_SOURCES;

  const normalizedRuns = v2Runs.map((r) => ({
    sourceId: r.source_id,
    status: r.status,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    startedAt: r.started_at
  }));

  const futureItems = [
    ...v2Pcas.map((p) => ({
      id: p.id,
      entityType: 'PCA',
      buyerName: p.buyer_name,
      object: p.object,
      plannedDate: p.planned_date,
      endDate: p.planned_date,
      companyIds: p.company_ids || [],
      lifecycleStatus: p.lifecycle_status
    })),
    ...v2Contracts.map((c) => ({
      id: c.id,
      entityType: 'CONTRATO',
      buyerName: c.buyer_name,
      object: c.object,
      endDate: c.end_date,
      companyIds: c.company_ids || [],
      lifecycleStatus: c.lifecycle_status
    })),
    ...v2Atas.map((a) => ({
      id: a.id,
      entityType: 'ATA',
      buyerName: a.buyer_name,
      object: a.object,
      endDate: a.end_date,
      companyIds: a.company_ids || [],
      lifecycleStatus: a.lifecycle_status
    }))
  ];

  const normalizedPipeline = v2Pipeline.map((p) => ({
    id: p.id,
    entityKind: p.entity_kind,
    entityId: p.entity_id,
    canonicalKey: p.canonical_key,
    companyId: p.company_id,
    sourceId: p.source_id,
    stage: p.stage,
    estimatedCost: p.estimated_cost,
    proposedValue: p.proposed_value,
    wonValue: p.won_value,
    realizedCost: p.realized_cost
  }));

  const v2Alerts = evaluateV2AlertCandidates({
    userId: 'morning-digest-bot',
    companyScope,
    opportunities: allOpps,
    futureItems,
    sourceRuns: normalizedRuns,
    sources: effectiveSources
  });

  const v2Indicators = computeCommercialIndicators({
    sources: effectiveSources,
    sourceRuns: normalizedRuns,
    opportunities: allOpps,
    pipelineItems: normalizedPipeline,
    companyScope
  });

  const digest = MorningDigestService.buildDigestData(allOpps, {
    companyScope,
    vaultDocuments: vaultDocs
  });

  const whatsText = MorningDigestService.buildWhatsAppText(digest);
  const emailHtml = MorningDigestService.buildEmailHtml(digest);

  const v2SummaryBlock = {
    v2AlertsEvaluated: v2Alerts.length,
    v2AlertsByRule: v2Alerts.reduce((acc, a) => {
      acc[a.ruleId] = (acc[a.ruleId] || 0) + 1;
      return acc;
    }, {}),
    v2Indicators: {
      coverage: `${v2Indicators.coverage.numerator}/${v2Indicators.coverage.denominator}`,
      uniqueOpportunities: v2Indicators.uniqueOpportunities.count,
      duplicatesRemoved: v2Indicators.uniqueOpportunities.duplicatesRemoved,
      qualification: `${v2Indicators.qualification.numerator}/${v2Indicators.qualification.denominator}`,
      proposalConversion: `${v2Indicators.proposalConversion.numerator}/${v2Indicators.proposalConversion.denominator}`,
      winRate: `${v2Indicators.winRate.numerator}/${v2Indicators.winRate.denominator}`
    }
  };

  if (dryRun) {
    console.log('\n--- PRÉVIA WHATSAPP / TEXTO ---\n');
    console.log(whatsText);
    console.log('\n--- MÉTRICAS CONSOLIDADAS V2 ---\n');
    const out = {
      status: 'DRY_RUN_OK',
      subject: digest.subject,
      metrics: digest.metrics,
      ...v2SummaryBlock,
      whatsTextChars: whatsText.length,
      emailHtmlChars: emailHtml.length
    };
    console.log(JSON.stringify(out, null, 2));
    return out;
  }

  const results = [];
  for (const runner of [sendViaResend, sendViaTelegram, sendViaWebhook]) {
    try {
      results.push(await runner(digest));
    } catch (err) {
      results.push({ channel: runner.name, sent: false, error: err.message });
    }
  }

  const sentCount = results.filter((r) => r.sent).length;
  const alertPersist = await persistDeduplicatedV2Alerts(v2Alerts);

  // Registra na trilha de auditoria do Supabase (com redação automática de segredos)
  try {
    await supabaseClient.insertAuditLog({
      userName: 'Robô Matinal V2 07h30',
      module: 'Resumo Matinal',
      action: sentCount > 0 ? 'RESUMO_MATINAL_ENVIADO' : 'RESUMO_MATINAL_GERADO_SEM_CANAL',
      object: digest.subject,
      diffAfter: redactSecretsFromObject({
        metrics: digest.metrics,
        ...v2SummaryBlock,
        v2AlertsPersisted: alertPersist.persisted,
        results
      }),
      result: results.some((r) => r.error) ? 'PARCIAL' : 'SUCESSO'
    });
  } catch {}

  const finalOut = {
    status: 'OK',
    subject: digest.subject,
    metrics: digest.metrics,
    ...v2SummaryBlock,
    v2AlertsPersisted: alertPersist.persisted,
    dispatchedChannels: sentCount,
    results
  };
  console.log(JSON.stringify(finalOut, null, 2));

  if (results.some((r) => r.error) && sentCount === 0) {
    process.exit(1);
  }
  return finalOut;
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('morning-digest-dispatch.mjs')) {
  runMorningDigest().catch((err) => {
    console.error('[Vellia Morning Digest V2] Erro fatal:', err);
    process.exit(1);
  });
}
