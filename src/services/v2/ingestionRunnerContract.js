/**
 * VELLIA LICITAÇÕES V2 — CONTRATO DE ADAPTADORES E EXECUTOR RESILIENTE (FASE 1)
 * Implementa a especificação V2 Seção 6 & 7:
 * - Validação estrita do contrato mínimo de adaptador (discover, fetchDetails, healthCheck)
 * - Timeout explícito por chamada via AbortController
 * - Backoff exponencial com jitter e respeito a Retry-After (HTTP 429 / 5xx)
 * - Lock por fonte impedindo execuções simultâneas duplicadas
 * - Chave de execução idempotente (runKey) e registro estruturado compatível com public.source_runs
 */

const activeSourceLocks = new Set();

export const REQUIRED_ADAPTER_METHODS = Object.freeze([
  'discover',
  'fetchDetails',
  'healthCheck'
]);

/**
 * Valida se um objeto cumpre o contrato V2 de adaptador de fonte.
 */
export function validateAdapterContract(adapter) {
  const errors = [];

  if (!adapter || typeof adapter !== 'object') {
    return { valid: false, errors: ['Adaptador inválido ou nulo.'] };
  }

  if (!adapter.sourceId || typeof adapter.sourceId !== 'string') {
    errors.push('Propriedade obrigatória "sourceId" ausente ou inválida.');
  }

  for (const method of REQUIRED_ADAPTER_METHODS) {
    if (typeof adapter[method] !== 'function') {
      errors.push(`Método obrigatório "${method}()" ausente no adaptador.`);
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}

/**
 * Interpreta o cabeçalho HTTP Retry-After (segundos ou HTTP-date) em milissegundos.
 */
export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (headerValue === undefined || headerValue === null || headerValue === '') return null;

  const asNumber = Number(headerValue);
  if (Number.isFinite(asNumber) && asNumber >= 0) {
    return Math.round(asNumber * 1000);
  }

  const parsedDate = Date.parse(String(headerValue));
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }

  return null;
}

/**
 * Calcula atraso de backoff exponencial com jitter limitado.
 */
export function computeBackoffDelayMs(attempt, options = {}) {
  const baseDelayMs = Number(options.baseDelayMs) > 0 ? Number(options.baseDelayMs) : 500;
  const maxDelayMs = Number(options.maxDelayMs) > 0 ? Number(options.maxDelayMs) : 30000;
  const jitterFactor =
    typeof options.jitterFactor === 'number' ? Math.min(Math.max(options.jitterFactor, 0), 1) : 0.2;
  const randomFn = typeof options.randomFn === 'function' ? options.randomFn : Math.random;

  const exp = baseDelayMs * Math.pow(2, Math.max(0, attempt - 1));
  const capped = Math.min(exp, maxDelayMs);
  const jitter = Math.round(capped * jitterFactor * randomFn());
  return Math.min(capped + jitter, maxDelayMs);
}

/**
 * Decide se um erro merece nova tentativa (429, 5xx, timeout, rede) ou falha imediata (400/401/403/404).
 */
export function isTransientError(err) {
  if (!err) return false;
  if (err.retryable === false) return false;
  if (err.retryable === true) return true;

  const status = Number(err.status || err.statusCode || 0);
  if (status === 429 || status === 408 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;

  const code = String(err.code || err.name || '').toUpperCase();
  if (['ABORT_ERR', 'ABORTERROR', 'TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND'].includes(code)) {
    return true;
  }

  return false;
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runWithTimeout(fn, timeoutMs) {
  const controller = new AbortController();
  let timerId = null;

  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      const timeoutErr = new Error(`Timeout após ${timeoutMs}ms`);
      timeoutErr.code = 'TIMEOUT';
      timeoutErr.retryable = true;
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(() => fn(controller.signal)), timeoutPromise]);
  } finally {
    if (timerId) clearTimeout(timerId);
  }
}

export function isSourceLocked(sourceId) {
  return activeSourceLocks.has(String(sourceId || ''));
}

/**
 * Executa um ciclo completo do adaptador com lock por fonte, timeout, retries e telemetria.
 */
export async function executeAdapterRun(sourceId, adapter, options = {}) {
  const sid = String(sourceId || adapter?.sourceId || '').trim();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  const triggerType = ['scheduled', 'manual', 'test'].includes(options.triggerType)
    ? options.triggerType
    : 'scheduled';
  const cursorIn = options.cursorIn ?? null;
  const runKey = options.runKey || `${sid}:${triggerType}:${startedAtMs}`;

  const contractCheck = validateAdapterContract(adapter);
  if (!contractCheck.valid) {
    const failedRun = {
      runKey,
      sourceId: sid || 'unknown',
      triggerType,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: 'failed',
      cursorIn,
      cursorOut: cursorIn,
      totalRead: 0,
      newCount: 0,
      updatedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errorCode: 'INVALID_ADAPTER_CONTRACT',
      errorMessage: contractCheck.errors.join(' '),
      warnings: [],
      attempts: 0,
      items: []
    };
    if (typeof options.onRecordRun === 'function') await options.onRecordRun(failedRun);
    return failedRun;
  }

  if (activeSourceLocks.has(sid)) {
    const skippedRun = {
      runKey,
      sourceId: sid,
      triggerType,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: 'skipped',
      cursorIn,
      cursorOut: cursorIn,
      totalRead: 0,
      newCount: 0,
      updatedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errorCode: 'LOCK_CONTENTION',
      errorMessage: `Fonte "${sid}" já possui execução em andamento.`,
      warnings: ['Execução ignorada por lock ativo para evitar concorrência duplicada.'],
      attempts: 0,
      items: []
    };
    if (typeof options.onRecordRun === 'function') await options.onRecordRun(skippedRun);
    return skippedRun;
  }

  activeSourceLocks.add(sid);

  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
  const maxAttempts = Number(options.maxAttempts) > 0 ? Number(options.maxAttempts) : 3;
  const sleepFn = typeof options.sleepFn === 'function' ? options.sleepFn : defaultSleep;
  const warnings = [];
  const retryDelaysMs = [];

  let attempts = 0;
  let lastError = null;

  try {
    while (attempts < maxAttempts) {
      attempts += 1;
      try {
        const result = await runWithTimeout(
          (signal) =>
            adapter.discover(cursorIn, {
              signal,
              attempt: attempts,
              sourceId: sid,
              triggerType,
              ...options.context
            }),
          timeoutMs
        );

        const items = Array.isArray(result?.items)
          ? result.items
          : Array.isArray(result)
            ? result
            : [];
        const cursorOut =
          result && !Array.isArray(result) && 'nextCursor' in result
            ? result.nextCursor
            : cursorIn;
        const resultWarnings =
          result && !Array.isArray(result) && Array.isArray(result.warnings) ? result.warnings : [];

        const stats = result && !Array.isArray(result) && result.stats ? result.stats : {};
        const totalRead = Number(stats.totalRead ?? items.length) || 0;
        const newCount = Number(stats.newCount ?? 0) || 0;
        const updatedCount = Number(stats.updatedCount ?? 0) || 0;
        const duplicateCount = Number(stats.duplicateCount ?? 0) || 0;
        const rejectedCount = Number(stats.rejectedCount ?? 0) || 0;

        const hasPartialWarnings =
          result?.partial === true || (rejectedCount > 0 && rejectedCount < totalRead);

        const finishedRun = {
          runKey,
          sourceId: sid,
          triggerType,
          startedAt,
          finishedAt: new Date().toISOString(),
          durationMs: Date.now() - startedAtMs,
          status: hasPartialWarnings ? 'partial' : 'success',
          cursorIn,
          cursorOut,
          totalRead,
          newCount,
          updatedCount,
          duplicateCount,
          rejectedCount,
          errorCode: null,
          errorMessage: null,
          warnings: [...warnings, ...resultWarnings],
          attempts,
          retryDelaysMs,
          items
        };

        if (typeof options.onRecordRun === 'function') await options.onRecordRun(finishedRun);
        return finishedRun;
      } catch (err) {
        lastError = err;
        const transient = isTransientError(err);
        if (!transient || attempts >= maxAttempts) {
          break;
        }

        const retryAfterHeader =
          err.retryAfter ??
          err.headers?.['retry-after'] ??
          err.headers?.['Retry-After'] ??
          null;
        const parsedRetryAfter = parseRetryAfterMs(retryAfterHeader);
        const waitMs =
          parsedRetryAfter !== null
            ? Math.min(parsedRetryAfter, Number(options.maxDelayMs) || 30000)
            : computeBackoffDelayMs(attempts, options);

        retryDelaysMs.push(waitMs);
        warnings.push(
          `Tentativa ${attempts}/${maxAttempts} falhou (${err.status || err.code || 'ERR'}): aguardando ${waitMs}ms.`
        );
        await sleepFn(waitMs);
      }
    }

    const failedRun = {
      runKey,
      sourceId: sid,
      triggerType,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - startedAtMs,
      status: 'failed',
      cursorIn,
      cursorOut: cursorIn,
      totalRead: 0,
      newCount: 0,
      updatedCount: 0,
      duplicateCount: 0,
      rejectedCount: 0,
      errorCode: String(lastError?.status || lastError?.code || 'ADAPTER_ERROR'),
      errorMessage: lastError?.message || 'Falha desconhecida ao executar adaptador.',
      warnings,
      attempts,
      retryDelaysMs,
      items: []
    };

    if (typeof options.onRecordRun === 'function') await options.onRecordRun(failedRun);
    return failedRun;
  } finally {
    activeSourceLocks.delete(sid);
  }
}
