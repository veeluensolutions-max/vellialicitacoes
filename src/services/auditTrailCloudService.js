/**
 * VELLIA LICITAÇÕES — SERVIÇO EM NUVEM DA TRILHA DE AUDITORIA IMUTÁVEL (ADMIN)
 * Consulta e registra eventos reais em public.audit_logs no Supabase.
 * - Exclui estritamente registros legados de INTERNAL_CHAT (privacidade de DMs).
 * - Separa ações humanas da equipe vs. varreduras automáticas dos robôs.
 */

import { supabaseClient } from './cloud/supabaseClient.js';
import { redactSecretsFromObject, neutralizeCsvFormula } from './v2/securityGuardService.js';

const SESSION_STORAGE_KEY = 'vellia_active_auth_session_v1';
const USERS_STORAGE_KEY = 'vellia_access_logins_v1';

export const AUDIT_MODULES = {
  ACESSOS_SEGURANCA: 'Acessos & Segurança',
  EDITAIS_DECISOES: 'Editais & Decisões',
  COFRE_DOCUMENTAL: 'Cofre de Certidões',
  PORTAIS_CONECTADOS: 'Portais Conectados',
  'Sincronização Nuvem': 'Sincronização Nuvem',
  'Ingestão PNCP': 'Robô PNCP',
  'Ingestão Multifonte': 'Robô Multifonte'
};

export const WORKER_MODULES = new Set(['Ingestão PNCP', 'Ingestão Multifonte']);

const ACTION_LABELS = {
  LOGIN_SUCESSO: 'Login realizado',
  LOGIN_FALHA: 'Tentativa de login negada',
  LOGOUT: 'Sessão encerrada',
  CRIAR_USUARIO: 'Novo login criado',
  EDITAR_USUARIO: 'Login atualizado',
  ALTERAR_STATUS_USUARIO: 'Status de login alterado',
  EXCLUIR_USUARIO: 'Login removido',
  DECISAO_GO: 'Marcou Concorrer (GO)',
  DECISAO_NOGO: 'Descartou edital (NO-GO)',
  DECISAO_ANALISE: 'Restaurou / Em análise',
  CRIAR_EDITAL_MANUAL: 'Cadastrou edital manual',
  ATUALIZAR_ACOMPANHAMENTO: 'Atualizou checklist / prazo',
  CRIAR_DOCUMENTO: 'Cadastrou documento no Cofre',
  ATUALIZAR_DOCUMENTO: 'Editou documento no Cofre',
  RENOVAR_DOCUMENTO: 'Renovou certidão no Cofre',
  EXCLUIR_DOCUMENTO: 'Excluiu documento do Cofre',
  LIMPAR_MODELOS_INICIAIS: 'Limpou modelos iniciais do Cofre',
  ADICIONAR_PORTAL: 'Conectou novo portal',
  ALTERAR_STATUS_PORTAL: 'Pausou / Ativou portal',
  REMOVER_PORTAL: 'Removeu portal customizado'
};

export function getModuleLabel(mod) {
  return AUDIT_MODULES[mod] || mod || 'Geral';
}

export function getActionLabel(action) {
  return ACTION_LABELS[action] || action || 'Evento registrado';
}

export function isWorkerLog(entry) {
  if (!entry) return false;
  if (WORKER_MODULES.has(entry.module)) return true;
  const u = String(entry.user_name || '').toLowerCase();
  return u.includes('worker') || u.includes('vellia agent');
}

/**
 * Resolve o nome do usuário atualmente autenticado sem criar dependência circular
 */
export function getActiveActorName() {
  try {
    if (typeof window === 'undefined') return 'Sistema';
    const rawSession =
      (window.localStorage && window.localStorage.getItem(SESSION_STORAGE_KEY)) ||
      (window.sessionStorage && window.sessionStorage.getItem(SESSION_STORAGE_KEY));
    if (!rawSession) return 'Sistema';
    const session = JSON.parse(rawSession);
    if (!session?.userId) return 'Sistema';
    const rawUsers = window.localStorage && window.localStorage.getItem(USERS_STORAGE_KEY);
    if (rawUsers) {
      const users = JSON.parse(rawUsers);
      const found = Array.isArray(users) ? users.find((u) => u.id === session.userId) : null;
      if (found?.name) return found.name;
      if (found?.login) return found.login;
    }
  } catch {}
  return 'Usuário Autenticado';
}

/**
 * Detecta execução sob testes automatizados (Node --test / NODE_ENV=test)
 * para impedir qualquer gravação de dados de teste na trilha de produção.
 */
export function isAutomatedTestRuntime() {
  try {
    if (typeof process !== 'undefined' && process) {
      if (process.env?.NODE_ENV === 'test' || process.env?.NODE_TEST_CONTEXT) return true;
      if (Array.isArray(process.execArgv) && process.execArgv.some((arg) => arg === '--test' || arg.startsWith('--test-'))) {
        return true;
      }
    }
  } catch {}
  return false;
}

/**
 * Grava evento real e imutável em public.audit_logs (não bloqueante)
 */
function capAuditDiffPayload(value, maxChars = 1024) {
  if (value === null || value === undefined) return null;
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length <= maxChars) return value;
    return { _truncated: true, preview: serialized.slice(0, maxChars) };
  } catch {
    return null;
  }
}

export function recordAuditEvent({
  userName = null,
  module = 'Geral',
  action = 'ACAO_EXECUTADA',
  object = '',
  diffBefore = null,
  diffAfter = null,
  result = 'SUCESSO'
}) {
  if (isAutomatedTestRuntime()) return;
  if (!supabaseClient.isConfigured()) return;
  const actor = userName || getActiveActorName();
  const safeBefore = diffBefore ? capAuditDiffPayload(redactSecretsFromObject(diffBefore)) : null;
  const safeAfter = diffAfter ? capAuditDiffPayload(redactSecretsFromObject(diffAfter)) : null;
  supabaseClient
    .insertAuditLog({
      userName: actor,
      module,
      action,
      object: String(redactSecretsFromObject(String(object || ''))).slice(0, 260),
      diffBefore: safeBefore,
      diffAfter: safeAfter,
      result
    })
    .catch(() => {});
}

async function queryAuditEndpoint(queryString) {
  const endpoint = `${supabaseClient.config.url}/rest/v1/audit_logs?${queryString}`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: supabaseClient.getHeaders()
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Erro ao consultar auditoria no Supabase (${response.status}): ${errText}`);
  }
  const rows = await response.json();
  return Array.isArray(rows) ? rows : [];
}

/**
 * Carrega trilha real do Supabase, separando ações da equipe e robôs (sempre excluindo INTERNAL_CHAT)
 */
export async function fetchAuditTrail({ mode = 'human', limit = 250 } = {}) {
  if (!supabaseClient.isConfigured()) {
    return { rows: [], humanCount: 0, workerCount: 0, lastWorkerTimestamp: null };
  }

  const selectCols = 'id,user_name,module,action,object,diff_before,diff_after,result,ip_address,user_agent,timestamp';

  // Sempre busca ações humanas separadamente para nunca ficarem ocultas atrás dos pings do robô PNCP
  const humanPromise = queryAuditEndpoint(
    `select=${selectCols}&module=not.in.(INTERNAL_CHAT,%22Ingest%C3%A3o%20PNCP%22,%22Ingest%C3%A3o%20Multifonte%22)&order=timestamp.desc&limit=${Math.min(limit, 300)}`
  );

  const workerLimit = mode === 'workers' ? Math.min(limit, 200) : mode === 'all' ? 80 : 1;
  const workerPromise = queryAuditEndpoint(
    `select=${selectCols}&module=in.(%22Ingest%C3%A3o%20PNCP%22,%22Ingest%C3%A3o%20Multifonte%22)&order=timestamp.desc&limit=${workerLimit}`
  );

  const [humanRows, workerRows] = await Promise.all([humanPromise, workerPromise]);
  const safeHuman = humanRows.filter((r) => r && r.module !== 'INTERNAL_CHAT');
  const safeWorkers = workerRows.filter((r) => r && r.module !== 'INTERNAL_CHAT');

  let rows = safeHuman;
  if (mode === 'workers') {
    rows = safeWorkers;
  } else if (mode === 'all') {
    rows = [...safeHuman, ...safeWorkers].sort(
      (a, b) => new Date(b.timestamp || 0).getTime() - new Date(a.timestamp || 0).getTime()
    );
  }

  return {
    rows,
    humanCount: safeHuman.length,
    workerCount: safeWorkers.length,
    lastWorkerTimestamp: safeWorkers[0]?.timestamp || null
  };
}

export function formatAuditDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })}`;
}

export function exportAuditTrailCsv(logs = []) {
  const esc = (v) => `"${neutralizeCsvFormula(v).replace(/"/g, '""')}"`;
  const headers = [
    'Data e Hora',
    'Usuário / Origem',
    'Módulo',
    'Ação',
    'Objeto / Alvo',
    'Resultado',
    'ID do Evento'
  ];

  const rows = logs.map((l) =>
    [
      formatAuditDateTime(l.timestamp),
      l.user_name || '',
      getModuleLabel(l.module),
      getActionLabel(l.action),
      l.object || '',
      l.result || 'SUCESSO',
      l.id || ''
    ]
      .map(esc)
      .join(';')
  );

  const csv = '\uFEFF' + [headers.map(esc).join(';'), ...rows].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Vellia_Auditoria_${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
