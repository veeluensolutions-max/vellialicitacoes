import fs from 'node:fs';

export const SUPABASE_BILLING_URL =
  'https://supabase.com/dashboard/project/ffgidusykmmvbhtyzmlf/settings/billing/usage';

/**
 * Identifica exclusivamente bloqueio de cota/faturamento no Supabase (HTTP 402 / exceed_egress_quota).
 * Erros reais (401, 403, 404, 500, timeout, rede) retornam false para continuar falhando com exit 1.
 */
export function isSupabaseQuotaBlocked(input) {
  if (!input) return false;
  const status = Number(input.status ?? input.httpStatus ?? 0);
  const msg = String(input.message ?? input ?? '').toLowerCase();
  return status === 402 || msg.includes('exceed_egress_quota') || msg.includes('(402)');
}

/**
 * Anexa resumo Markdown ao GITHUB_STEP_SUMMARY quando executado no GitHub Actions.
 */
export function writeGithubStepSummary(markdown) {
  const target = process.env.GITHUB_STEP_SUMMARY;
  if (!target) return false;
  try {
    fs.appendFileSync(target, `${markdown}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * Emite anotação de aviso (amarelo) no GitHub Actions sem derrubar o workflow.
 */
export function emitGithubWarning(title, message) {
  const cleanTitle = String(title || 'Aviso').replace(/\r?\n/g, ' ');
  const cleanMsg = String(message || '').replace(/\r?\n/g, ' ');
  console.log(`::warning title=${cleanTitle}::${cleanMsg}`);
}

/**
 * Monta relatório Markdown limpo (sem segredos) para o GITHUB_STEP_SUMMARY quando o Supabase retorna HTTP 402.
 */
export function buildQuotaBlockedSummary({ workflowLabel, message, extraLines = [] }) {
  const lines = [
    `## ⚠️ ${workflowLabel} — execução adiada (Supabase HTTP 402)`,
    '',
    `- **Motivo:** ${String(message || 'HTTP 402 — exceed_egress_quota').replace(/\r?\n/g, ' ')}`,
    `- **Regularizar cota / billing:** ${SUPABASE_BILLING_URL}`,
    ...extraLines,
    '',
    'Nenhuma gravação ou disparo externo foi realizado nesta execução. Assim que a cota de egresso do Supabase for liberada, a próxima execução agendada voltará a sincronizar automaticamente.'
  ];
  return lines.join('\n');
}
