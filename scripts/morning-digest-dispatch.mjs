#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES — DISPARADOR AUTOMÁTICO DO RESUMO MATINAL (07H30 BRT)
 * Lê os editais reais no Supabase e envia o resumo executivo para os canais configurados:
 * - E-mail corporativo via Resend API (RESEND_API_KEY + DIGEST_EMAIL_TO)
 * - Telegram Bot API (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID)
 * - WhatsApp / Webhook Corporativo (WHATSAPP_WEBHOOK_URL ou DIGEST_WEBHOOK_URL)
 *
 * Modo simulação segura: DRY_RUN=true npm run digest:send
 */

import { supabaseClient } from '../src/services/cloud/supabaseClient.js';
import { MorningDigestService } from '../src/services/notifications/morningDigestService.js';

function configureSupabaseFromEnv() {
  const envUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const envKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (envUrl && envKey) {
    supabaseClient.saveConfig(envUrl, envKey);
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

async function sendViaWebhook(digest) {
  const webhookUrl = (process.env.WHATSAPP_WEBHOOK_URL || process.env.DIGEST_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    return { channel: 'webhook_whatsapp', skipped: true, reason: 'WHATSAPP_WEBHOOK_URL / DIGEST_WEBHOOK_URL não configurado' };
  }

  const res = await MorningDigestService.sendToWebhook(webhookUrl, digest, {
    apiKey: (process.env.WHATSAPP_API_KEY || '').trim(),
    phone: (process.env.WHATSAPP_TARGET_PHONE || '').trim()
  });

  return { channel: 'webhook_whatsapp', sent: true, status: res.status };
}

async function runMorningDigest() {
  const dryRun = String(process.env.DRY_RUN || '').toLowerCase() === 'true';
  configureSupabaseFromEnv();

  console.log(`[Vellia Morning Digest] Iniciando geração do resumo matinal (dryRun=${dryRun})...`);
  const [allOpps, vaultDocs] = await Promise.all([
    supabaseClient.fetchOpportunities(500),
    supabaseClient.fetchDocumentVault().catch(() => [])
  ]);
  const digest = MorningDigestService.buildDigestData(allOpps, {
    companyScope: process.env.DIGEST_COMPANY_SCOPE || 'ALL',
    vaultDocuments: vaultDocs
  });

  const whatsText = MorningDigestService.buildWhatsAppText(digest);
  const emailHtml = MorningDigestService.buildEmailHtml(digest);

  if (dryRun) {
    console.log('\n--- PRÉVIA WHATSAPP / TEXTO ---\n');
    console.log(whatsText);
    console.log('\n--- MÉTRICAS CONSOLIDADAS ---\n');
    console.log(JSON.stringify({
      status: 'DRY_RUN_OK',
      subject: digest.subject,
      metrics: digest.metrics,
      whatsTextChars: whatsText.length,
      emailHtmlChars: emailHtml.length
    }, null, 2));
    return;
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

  // Registra na trilha de auditoria do Supabase
  try {
    await supabaseClient.insertAuditLog({
      userName: 'Robô Matinal 07h30',
      module: 'Resumo Matinal',
      action: sentCount > 0 ? 'RESUMO_MATINAL_ENVIADO' : 'RESUMO_MATINAL_GERADO_SEM_CANAL',
      object: digest.subject,
      diffAfter: { metrics: digest.metrics, results },
      result: results.some((r) => r.error) ? 'PARCIAL' : 'SUCESSO'
    });
  } catch {}

  console.log(JSON.stringify({
    status: 'OK',
    subject: digest.subject,
    metrics: digest.metrics,
    dispatchedChannels: sentCount,
    results
  }, null, 2));

  if (results.some((r) => r.error) && sentCount === 0) {
    process.exit(1);
  }
}

runMorningDigest().catch((err) => {
  console.error('[Vellia Morning Digest] Erro fatal:', err);
  process.exit(1);
});
