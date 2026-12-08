/**
 * VELLIA LICITAÇÕES V2 — MÓDULO CENTRAL DE SEGURANÇA, SSRF, ANEXOS, REDAÇÃO E RBAC (FASE 7)
 * Referência: Especificação V2 Seções 6 e 12.
 *
 * Controles implementados:
 * - Proteção SSRF + allowlist de domínios oficiais para coleta automatizada.
 * - Validação estrita de MIME, extensão e tamanho de anexos (isolamento de documentos).
 * - Sanitização de HTML não confiável (remove scripts, iframes, handlers e javascript:).
 * - Redação automática recursiva de segredos antes de gravar logs/auditoria.
 * - Matriz RBAC pura (4 perfis V2: ADMIN, GESTOR_EMPRESA/DIRETORIA, ANALISTA, VISUALIZADOR)
 *   + guarda de autorização e segregação de empresa no nível de serviço.
 */

export function computeRbacPermissions(user) {
  const role = String(user?.role || 'VISUALIZADOR').toUpperCase();
  const scope = user?.companyScope || 'ALL';
  const lockedCompanyScope =
    scope === 'veeluen-solutions' || scope === 'excelencia-ambiental' ? scope : null;

  const isAdmin = role === 'ADMIN';
  const isGestor = role === 'GESTOR_EMPRESA' || role === 'DIRETORIA';
  const isAnalista = role === 'ANALISTA';
  const isVisualizador = !isAdmin && !isGestor && !isAnalista;

  return {
    role,
    isAdmin,
    isDiretoria: isGestor,
    isGestorEmpresa: isGestor,
    isAnalista,
    isVisualizador,
    canManageAccess: isAdmin,
    canViewAuditLogs: isAdmin,
    canManagePortals: isAdmin || isGestor,
    canSyncPortals: isAdmin || isGestor || isAnalista,
    canDecideOpportunities: isAdmin || isGestor || isAnalista,
    canEditNotes: isAdmin || isGestor || isAnalista,
    canCreateOpportunity: isAdmin || isGestor || isAnalista,
    canManageVault: isAdmin || isGestor || isAnalista,
    canDeleteVault: isAdmin || isGestor,
    canExportReports: true,
    lockedCompanyScope,
    canSwitchCompanyScope: !lockedCompanyScope,
    allowedCompanyName:
      lockedCompanyScope === 'veeluen-solutions'
        ? 'Veeluen Solutions'
        : lockedCompanyScope === 'excelencia-ambiental'
          ? 'Excelência Ambiental'
          : null
  };
}

export const OFFICIAL_FETCH_DOMAIN_ALLOWLIST = Object.freeze([
  'pncp.gov.br',
  'dadosabertos.compras.gov.br',
  'compras.gov.br',
  'gov.br',
  'peintegrado.pe.gov.br',
  'compesa.com.br',
  'suape.pe.gov.br',
  'portodorecife.pe.gov.br',
  'sanepar.com.br',
  'embasa.ba.gov.br',
  'cagece.com.br',
  'petronect.com.br',
  'sistemas.tce.pi.gov.br',
  'portaltcm-api.tcm.ba.gov.br',
  'tcm.ba.gov.br'
]);

export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MB

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/zip',
  'application/x-zip-compressed'
]);

export const BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.sh',
  '.ps1',
  '.msi',
  '.dll',
  '.com',
  '.scr',
  '.js',
  '.mjs',
  '.cjs',
  '.html',
  '.htm',
  '.svg',
  '.vbs',
  '.jar',
  '.php',
  '.py'
]);

function isPrivateOrLoopbackHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:') ||
    host.startsWith('0:0:0:0:0:ffff:') ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    /^fe[89ab][0-9a-f]:/.test(host)
  ) {
    return true;
  }

  // IPv4 privado / loopback / link-local (inclui AWS/GCP/Azure IMDS 169.254.169.254)
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = [Number(ipv4[1]), Number(ipv4[2]), Number(ipv4[3]), Number(ipv4[4])];
    if (octets.some((o) => o > 255)) return true;
    const [a, b] = octets;
    if (a === 127) return true; // Loopback
    if (a === 10) return true; // RFC1918
    if (a === 0) return true; // Current network
    if (a === 169 && b === 254) return true; // Link-local / Cloud IMDS
    if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
    if (a === 192 && b === 168) return true; // RFC1918
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  }
  return false;
}

function matchesAllowlistedDomain(hostname, allowlist = OFFICIAL_FETCH_DOMAIN_ALLOWLIST) {
  const host = String(hostname || '').trim().toLowerCase();
  return allowlist.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/**
 * Valida URLs externas contra SSRF, esquemas inseguros e (opcionalmente) allowlist oficial.
 */
export function validateExternalOfficialUrl(rawUrl, { requireOfficialDomain = false, allowlist = OFFICIAL_FETCH_DOMAIN_ALLOWLIST } = {}) {
  const value = String(rawUrl || '').trim();
  if (!value) {
    return { valid: false, reason: 'URL vazia.' };
  }

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return { valid: false, reason: 'URL malformada.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, reason: `Esquema não permitido: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Credenciais embutidas na URL são proibidas.' };
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return { valid: false, reason: `Destino bloqueado por proteção SSRF: ${parsed.hostname}` };
  }

  if (requireOfficialDomain && !matchesAllowlistedDomain(parsed.hostname, allowlist)) {
    return {
      valid: false,
      reason: `Domínio fora da allowlist oficial de coleta: ${parsed.hostname}`
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    hostname: parsed.hostname.toLowerCase(),
    protocol: parsed.protocol
  };
}

/**
 * Valida anexos baixados ou enviados (extensão, MIME e tamanho máximo).
 */
export function validateAttachmentSafety({ fileName = '', mimeType = '', sizeBytes = 0 } = {}) {
  const cleanName = String(fileName || '').trim();
  const extMatch = cleanName.toLowerCase().match(/(\.[a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';

  if (ext && BLOCKED_ATTACHMENT_EXTENSIONS.has(ext)) {
    return { valid: false, reason: `Extensão de arquivo potencialmente executável/insegura bloqueada: ${ext}` };
  }

  const normalizedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (normalizedMime && !ALLOWED_ATTACHMENT_MIMES.has(normalizedMime)) {
    return { valid: false, reason: `Tipo MIME não permitido para anexos: ${normalizedMime}` };
  }

  const sizeNum = Number(sizeBytes);
  if (Number.isFinite(sizeNum) && sizeNum < 0) {
    return { valid: false, reason: 'Tamanho de arquivo inválido.' };
  }
  if (Number.isFinite(sizeNum) && sizeNum > MAX_ATTACHMENT_BYTES) {
    return {
      valid: false,
      reason: `Arquivo excede o limite máximo de ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB.`
    };
  }

  return { valid: true, extension: ext || null, mimeType: normalizedMime || null };
}

/**
 * Sanitiza HTML não confiável oriundo de editais ou fontes externas (remove scripts, iframes, handlers e URLs perigosas).
 * Executa passagens iterativas até ponto fixo para impedir bypass por tags aninhadas (<scr<script>ipt>) ou atributos sem espaço (<svg/onload=...>).
 */
export function sanitizeUntrustedHtml(rawHtml) {
  let out = String(rawHtml || '')
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 || code === 9 || code === 10 || code === 13;
    })
    .join('');
  let prev = '';
  let passes = 0;

  while (out !== prev && passes < 6) {
    prev = out;
    passes += 1;
    out = out.replace(/<\s*(script|iframe|object|embed|style|link|meta|base|svg)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
    out = out.replace(/<\s*(script|iframe|object|embed|style|link|meta|base|svg)\b[^>]*\/?>/gi, '');
    out = out.replace(/(?:[\s/]+)on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    out = out.replace(
      /(href|src|action|formaction)\s*=\s*(['"]?)\s*(?:(?:javascript|vbscript)|data\s*:\s*text\/html)\s*:/gi,
      '$1=$2blocked:'
    );
  }
  return out.trim();
}

/**
 * Neutraliza CSV Formula Injection (CWE-1236 / OWASP) antes de exportar para Excel.
 * Preserva números negativos simples (ex.: "-12,50" ou "-42") mas prefixa apóstrofo em fórmulas (=, +, @, -, \t, \r).
 */
export function neutralizeCsvFormula(rawValue) {
  const str = String(rawValue ?? '').replace(/\r?\n/g, ' ').trim();
  if (!str) return '';
  if (/^[=+@\t\r]/.test(str)) {
    return `'${str}`;
  }
  if (str.startsWith('-') && !/^-\d+(?:[.,]\d+)?$/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Valida se uma URL externa é segura para uso em atributos href (somente http: ou https:).
 */
export function isSafeHttpUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  if (!value) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const SENSITIVE_KEY_PATTERN = /(password|senha|passwd|secret|token|api[_-]?key|service[_-]?role|authorization|cookie|private[_-]?key|credential)/i;
const SENSITIVE_VALUE_PATTERN = /(Bearer\s+[A-Za-z0-9._-]{10,}|sb_secret_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/g;

/**
 * Remove/mascara recursivamente quaisquer segredos ou tokens antes de enviar dados a logs ou trilha de auditoria.
 */
export function redactSecretsFromObject(input, depth = 0) {
  if (depth > 8) return '[TRUNCATED]';
  if (input === null || input === undefined) return input;

  if (typeof input === 'string') {
    return input.replace(SENSITIVE_VALUE_PATTERN, '[REDACTED]');
  }
  if (typeof input !== 'object') return input;

  if (Array.isArray(input)) {
    return input.map((item) => redactSecretsFromObject(item, depth + 1));
  }

  const clean = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = redactSecretsFromObject(v, depth + 1);
    }
  }
  return clean;
}

/**
 * Guarda central de RBAC e isolamento de empresa (V2 Seção 12).
 * Lança erro explícito quando o perfil não tem permissão ou tenta acessar empresa fora do seu escopo.
 */
export function assertAuthorizedAction(user, capability, targetCompanyScope = null) {
  if (!user || user.status === 'INATIVO' || user.status === 'BLOQUEADO') {
    throw new Error('Acesso negado: sessão inválida ou usuário inativo.');
  }

  const perms = computeRbacPermissions(user);
  if (capability && perms[capability] !== true) {
    throw new Error(`Acesso negado: perfil "${perms.role}" não possui permissão "${capability}".`);
  }

  if (
    targetCompanyScope &&
    targetCompanyScope !== 'ALL' &&
    perms.lockedCompanyScope &&
    perms.lockedCompanyScope !== targetCompanyScope
  ) {
    throw new Error(
      `Isolamento de empresa violado: usuário restrito a "${perms.lockedCompanyScope}" não pode acessar "${targetCompanyScope}".`
    );
  }

  return perms;
}
