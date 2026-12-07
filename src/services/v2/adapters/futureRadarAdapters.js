/**
 * VELLIA LICITAÇÕES V2 — ADAPTADORES DE CONTRATAÇÕES FUTURAS (FASE 4)
 * Endpoints descobertos nos OpenAPIs oficiais 3.1.0 e validados ao vivo (2026-11-30 e 2026-12-07):
 *  - PNCP Contratos:           GET https://pncp.gov.br/api/consulta/v1/contratos                                  [200 OK, CORS *, tamanhoPagina >= 10]
 *  - PNCP Atas (ARP):          GET https://pncp.gov.br/api/consulta/v1/atas                                       [200 OK, CORS *, tamanhoPagina >= 10]
 *  - Compras.gov.br ARP:       GET https://dadosabertos.compras.gov.br/modulo-arp/1.2_consultarARP_FimVigencia    [200 OK, server-only, 48.160 atas em 07/12/2026]
 *  - Compras.gov.br Contratos: GET https://dadosabertos.compras.gov.br/modulo-contratos/1.2_consultarContratos_FimVigencia [200 OK com codigoOrgao*, server-only]
 *  - Compras.gov.br PGC/PCA:   GET https://dadosabertos.compras.gov.br/modulo-pgc/2_consultarPgcDetalheCatalogo   [200 OK com tipo=Servico + grupo CATSER, server-only]
 *                              GET https://dadosabertos.compras.gov.br/modulo-pgc/1_consultarPgcDetalhe           [200 OK com orgao=CNPJ 14 dígitos, server-only]
 *  - PNCP PCA:                 GET https://pncp.gov.br/api/consulta/v1/pca/atualizacao                            [OpenAPI oficial; instável -> fallback manual + PGC Compras.gov.br]
 *
 * Módulo legado (/modulo-legado/1_consultarLicitacao e 3_consultarPregoes) validado em 2026-12-07:
 * retorna HTTP 200 com totalRegistros=0 em 2026 (migração concluída para Lei 14.133) -> não ativado.
 */

import { normalizeDigits } from '../provenanceService.js';
import { formatPncpYmd } from './pncpOfficialAdapter.js';
import { formatIsoDateYmd } from './comprasGovOfficialAdapter.js';
import { VALUE_STATUS } from '../v2CatalogModels.js';

export const FUTURE_ENTITY_TYPE = Object.freeze({
  PCA: 'PCA',
  CONTRATO: 'CONTRATO',
  ATA: 'ATA'
});

export const FUTURE_LIFECYCLE = Object.freeze({
  PREVISTO: 'previsto',
  PUBLICADO: 'publicado',
  VINCULADO: 'vinculado',
  CANCELADO: 'cancelado',
  ENCERRADO: 'encerrado'
});

/**
 * Sanitiza datas vindas das APIs públicas.
 * Protege contra datas corrompidas reais já observadas no PNCP (ex.: "7203-07-27").
 * Retorna { isoDate: 'YYYY-MM-DD' | null, warning: string | null }.
 */
export function sanitizeValidIsoDate(rawDate) {
  if (!rawDate) return { isoDate: null, warning: null };
  const s = String(rawDate).trim();
  if (!s) return { isoDate: null, warning: null };

  let y;
  let m;
  let d;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);

  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else if (brMatch) {
    d = Number(brMatch[1]);
    m = Number(brMatch[2]);
    y = Number(brMatch[3]);
  } else {
    return { isoDate: null, warning: `Formato de data não reconhecido: "${s}"` };
  }

  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) {
    return {
      isoDate: null,
      warning: `Data fora do intervalo válido (2000-2100) ignorada: "${s}"`
    };
  }

  const check = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(check.getTime()) ||
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return { isoDate: null, warning: `Data calendário inválida ignorada: "${s}"` };
  }

  return {
    isoDate: `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
    warning: null
  };
}

function parsePositiveNumberOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const cleaned = value.replace(/[^\d,.-]/g, '').trim();
    if (!cleaned) return null;
    const normalized = cleaned.includes(',')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned;
    const num = Number(normalized);
    if (Number.isFinite(num) && num > 0) return num;
  }
  return null;
}

function buildHttpError(status, message, response) {
  const err = new Error(message);
  err.status = status;
  err.headers = { 'retry-after': response?.headers?.get?.('retry-after') || null };
  err.retryable = status === 429 || status === 408 || (status >= 500 && status <= 599);
  return err;
}

/**
 * Aplica um aditivo contratual (prorrogação de prazo e/ou acréscimo/supressão de valor)
 * preservando a vigência original e o histórico completo de aditivos.
 */
export function applyContractAmendment(contract, amendment = {}) {
  if (!contract || contract.entityType !== FUTURE_ENTITY_TYPE.CONTRATO) {
    throw new Error('Aditivos só podem ser aplicados a registros do tipo CONTRATO.');
  }

  const prevHistory = Array.isArray(contract.amendmentsHistory) ? contract.amendmentsHistory : [];
  const nextEndCheck = amendment.newEndDate ? sanitizeValidIsoDate(amendment.newEndDate) : { isoDate: null };
  const nextValue = parsePositiveNumberOrNull(amendment.newValue);
  const deltaValue =
    typeof amendment.deltaValue === 'number' && Number.isFinite(amendment.deltaValue)
      ? amendment.deltaValue
      : null;

  const baseCurrent = parsePositiveNumberOrNull(contract.currentValue ?? contract.initialValue);
  const computedCurrent =
    nextValue !== null
      ? nextValue
      : deltaValue !== null && baseCurrent !== null
        ? Math.max(0, Number((baseCurrent + deltaValue).toFixed(2)))
        : contract.currentValue ?? contract.initialValue ?? null;

  const entry = {
    number: amendment.number || `Aditivo #${prevHistory.length + 1}`,
    type: amendment.type || (nextEndCheck.isoDate ? 'PRORROGACAO_PRAZO' : 'ALTERACAO_VALOR'),
    signedAt: sanitizeValidIsoDate(amendment.signedAt).isoDate || new Date().toISOString().slice(0, 10),
    previousEndDate: contract.endDate || null,
    newEndDate: nextEndCheck.isoDate || contract.endDate || null,
    previousValue: baseCurrent,
    newValue: computedCurrent,
    notes: String(amendment.notes || '').trim()
  };

  return {
    ...contract,
    originalEndDate: contract.originalEndDate || contract.endDate || null,
    endDate: nextEndCheck.isoDate || contract.endDate || null,
    currentValue: computedCurrent,
    accumulatedValue: computedCurrent ?? contract.accumulatedValue ?? null,
    valueStatus: computedCurrent !== null ? VALUE_STATUS.CONTRATADO : contract.valueStatus,
    amendmentsCount: Math.max(Number(contract.amendmentsCount) || 0, prevHistory.length) + 1,
    amendmentsHistory: [...prevHistory, entry],
    lifecycleStatus:
      contract.lifecycleStatus === FUTURE_LIFECYCLE.ENCERRADO && nextEndCheck.isoDate
        ? FUTURE_LIFECYCLE.PREVISTO
        : contract.lifecycleStatus,
    updatedAt: new Date().toISOString()
  };
}

/**
 * 1. ADAPTADOR OFICIAL PNCP CONTRATOS (GET /api/consulta/v1/contratos) — VALIDADO 200 OK
 */
export function createPncpContractsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = options.baseUrl || 'https://pncp.gov.br/api/consulta/v1';

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const externalId = String(raw.numeroControlePNCP || '').trim();
    const objectText = String(raw.objetoContrato || '').trim();
    if (!externalId || !objectText) return null;

    const cnpj = normalizeDigits(raw.orgaoEntidade?.cnpj);
    const startCheck = sanitizeValidIsoDate(raw.dataVigenciaInicio || raw.dataAssinatura);
    const endCheck = sanitizeValidIsoDate(raw.dataVigenciaFim);
    const initialVal = parsePositiveNumberOrNull(raw.valorInicial);
    const globalVal = parsePositiveNumberOrNull(raw.valorGlobal);
    const accVal = parsePositiveNumberOrNull(raw.valorAcumulado);
    const currentVal = accVal ?? globalVal ?? initialVal;

    const warnings = [];
    if (startCheck.warning) warnings.push(startCheck.warning);
    if (endCheck.warning) warnings.push(endCheck.warning);

    const hasAmendmentHint =
      (Number(raw.numeroRetificacao) || 0) > 0 ||
      (accVal !== null && initialVal !== null && Math.abs(accVal - initialVal) > 0.01);

    const ano = raw.anoContrato || '';
    const seq = raw.sequencialContrato || '';
    const officialUrl =
      cnpj && ano && seq
        ? `https://pncp.gov.br/app/contratos/${cnpj}/${ano}/${seq}`
        : 'https://pncp.gov.br/app/contratos';

    return {
      id: `CTR-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: 'source-pncp',
      externalId,
      pncpPurchaseId: raw.numeroControlePncpCompra || null,
      pncpAtaId: raw.numeroControlePncpAta || null,
      buyerName: String(raw.orgaoEntidade?.razaoSocial || 'Órgão Público').trim(),
      buyerCnpj: cnpj,
      uf: String(raw.unidadeOrgao?.ufSigla || 'BR').toUpperCase().slice(0, 2),
      city: String(raw.unidadeOrgao?.municipioNome || 'Nacional').trim(),
      contractNumber: raw.numeroContratoEmpenho ? `${raw.numeroContratoEmpenho}/${ano}` : externalId,
      object: objectText,
      winnerSupplierName: raw.nomeRazaoSocialFornecedor || null,
      winnerSupplierNi: raw.niFornecedor || null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: initialVal,
      currentValue: currentVal,
      accumulatedValue: accVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: hasAmendmentHint ? Math.max(1, Number(raw.numeroRetificacao) || 1) : 0,
      amendmentsHistory: [],
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      warnings,
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-pncp-contracts-v1',
    sourceId: 'source-pncp',
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl('https://pncp.gov.br/api/consulta/v3/api-docs', {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const dataFinal = formatPncpYmd(ctx.dataFinal || parsed.dataFinal || now);
      const start = new Date(now.getTime() - (Number(ctx.lookbackDays) || 3) * 86400000);
      const dataInicial = formatPncpYmd(ctx.dataInicial || parsed.dataInicial || start);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(50, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      const params = new URLSearchParams({
        dataInicial,
        dataFinal,
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina)
      });
      if (ctx.cnpjOrgao) params.set('cnpjOrgao', normalizeDigits(ctx.cnpjOrgao));

      const url = `${baseUrl}/contratos?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dataInicial, dataFinal, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem contratos para o período.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) throw buildHttpError(res.status, `PNCP Contratos retornou HTTP ${res.status}`, res);

      const json = await res.json();
      const rawRows = Array.isArray(json?.data) ? json.data : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          dataInicial,
          dataFinal,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          totalPaginas: Number(json?.totalPaginas ?? 0),
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(json?.totalRegistros ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-pncp', entityType: FUTURE_ENTITY_TYPE.CONTRATO };
    }
  };
}

/**
 * 2. ADAPTADOR OFICIAL PNCP ATAS DE REGISTRO DE PREÇOS (GET /api/consulta/v1/atas) — VALIDADO 200 OK
 */
export function createPncpAtasAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = options.baseUrl || 'https://pncp.gov.br/api/consulta/v1';

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const externalId = String(raw.numeroControlePNCPAta || '').trim();
    const objectText = String(raw.objetoContratacao || '').trim();
    if (!externalId || !objectText) return null;

    const cnpj = normalizeDigits(raw.cnpjOrgao);
    const startCheck = sanitizeValidIsoDate(raw.vigenciaInicio || raw.dataAssinatura);
    const endCheck = sanitizeValidIsoDate(raw.vigenciaFim);
    const warnings = [];
    if (startCheck.warning) warnings.push(startCheck.warning);
    if (endCheck.warning) warnings.push(endCheck.warning);

    const canceled = raw.cancelado === true;
    return {
      id: `ATA-PNCP-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.ATA,
      sourceId: 'source-pncp',
      externalId,
      pncpPurchaseId: raw.numeroControlePNCPCompra || null,
      buyerName: String(raw.nomeOrgao || 'Órgão Público').trim(),
      buyerCnpj: cnpj,
      uf: 'BR',
      city: String(raw.nomeUnidadeOrgao || 'Nacional').trim(),
      ataNumber: raw.numeroAtaRegistroPreco || externalId,
      ataYear: Number(raw.anoAta) || null,
      object: objectText,
      supplierName: null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      totalValue: null,
      knownValue: null,
      valueStatus: VALUE_STATUS.NAO_INFORMADO,
      allowsAdhesion: typeof raw.possibilidadeAdesao === 'boolean' ? raw.possibilidadeAdesao : null,
      canceled,
      lifecycleStatus: canceled ? FUTURE_LIFECYCLE.CANCELADO : FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: 'https://pncp.gov.br/app/atas',
      warnings,
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-pncp-atas-v1',
    sourceId: 'source-pncp',
    entityType: FUTURE_ENTITY_TYPE.ATA,
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl('https://pncp.gov.br/api/consulta/v3/api-docs', {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const dataFinal = formatPncpYmd(ctx.dataFinal || parsed.dataFinal || now);
      const start = new Date(now.getTime() - (Number(ctx.lookbackDays) || 3) * 86400000);
      const dataInicial = formatPncpYmd(ctx.dataInicial || parsed.dataInicial || start);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(50, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      const params = new URLSearchParams({
        dataInicial,
        dataFinal,
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina)
      });

      const url = `${baseUrl}/atas?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dataInicial, dataFinal, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem atas para o período.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) throw buildHttpError(res.status, `PNCP Atas retornou HTTP ${res.status}`, res);

      const json = await res.json();
      const rawRows = Array.isArray(json?.data) ? json.data : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          dataInicial,
          dataFinal,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(json?.totalRegistros ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-pncp', entityType: FUTURE_ENTITY_TYPE.ATA };
    }
  };
}

/**
 * 3. ADAPTADOR OFICIAL COMPRAS.GOV.BR ARP FIM DE VIGÊNCIA (server-only) — VALIDADO 200 OK (248ms)
 */
export function createComprasGovArpAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = options.baseUrl || 'https://dadosabertos.compras.gov.br';

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.ataExcluido === true) return null;

    const externalId = String(raw.numeroControlePncpAta || raw.numeroAtaRegistroPreco || '').trim();
    const objectText = String(raw.objeto || '').trim();
    if (!externalId || !objectText) return null;

    const startCheck = sanitizeValidIsoDate(raw.dataVigenciaInicial || raw.dataAssinatura);
    const endCheck = sanitizeValidIsoDate(raw.dataVigenciaFinal);
    const totalVal = parsePositiveNumberOrNull(raw.valorTotal);

    return {
      id: `ATA-CGOV-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.ATA,
      sourceId: 'source-comprasgov',
      externalId,
      pncpPurchaseId: raw.numeroControlePncpCompra || null,
      buyerName: String(raw.nomeUnidadeGerenciadora || raw.nomeOrgao || 'Órgão Compras.gov.br').trim(),
      buyerCnpj: '',
      uf: 'BR',
      city: String(raw.nomeOrgao || 'Nacional').trim(),
      ataNumber: raw.numeroAtaRegistroPreco || externalId,
      ataYear: Number(raw.anoCompra) || null,
      object: objectText,
      supplierName: null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      totalValue: totalVal,
      knownValue: totalVal,
      valueStatus: totalVal !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      allowsAdhesion: null,
      canceled: false,
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: raw.linkAtaPNCP || raw.linkCompraPNCP || 'https://pncp.gov.br/app/atas',
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-comprasgov-arp-v1',
    sourceId: 'source-comprasgov',
    entityType: FUTURE_ENTITY_TYPE.ATA,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(`${baseUrl}/v3/api-docs`, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const minDate = formatIsoDateYmd(ctx.dataVigenciaFinalMin || parsed.dataVigenciaFinalMin || now);
      const future = new Date(now.getTime() + (Number(ctx.horizonDays) || 90) * 86400000);
      const maxDate = formatIsoDateYmd(ctx.dataVigenciaFinalMax || parsed.dataVigenciaFinalMax || future);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(500, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      const params = new URLSearchParams({
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina),
        dataVigenciaFinalMin: minDate,
        dataVigenciaFinalMax: maxDate
      });

      const url = `${baseUrl}/modulo-arp/1.2_consultarARP_FimVigencia?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dataVigenciaFinalMin: minDate, dataVigenciaFinalMax: maxDate, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem atas a vencer na janela.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) throw buildHttpError(res.status, `Compras.gov.br ARP retornou HTTP ${res.status}`, res);

      const json = await res.json();
      const rawRows = Array.isArray(json?.resultado) ? json.resultado : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          dataVigenciaFinalMin: minDate,
          dataVigenciaFinalMax: maxDate,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(json?.totalRegistros ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-comprasgov', entityType: FUTURE_ENTITY_TYPE.ATA };
    }
  };
}

/**
 * 4. ADAPTADOR OFICIAL PNCP PCA (GET /api/consulta/v1/pca/atualizacao)
 * Documentado no OpenAPI 3.1.0; instável/timeout em 2026-11-30 (usado com tolerância a falhas + fluxo manual).
 */
export function createPncpPcaAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = options.baseUrl || 'https://pncp.gov.br/api/consulta/v1';

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const externalId = String(raw.idPcaPncp || raw.numeroItem || raw.id || '').trim();
    const objectText = String(raw.descricaoItem || raw.objeto || raw.descricao || '').trim();
    if (!externalId || !objectText) return null;

    const plannedCheck = sanitizeValidIsoDate(raw.dataDesejada || raw.dataPrevista || raw.plannedDate);
    const estVal = parsePositiveNumberOrNull(raw.valorTotal ?? raw.valorEstimado);

    return {
      id: `PCA-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.PCA,
      sourceId: 'source-pncp',
      externalId,
      buyerName: String(raw.orgaoEntidadeRazaoSocial || raw.orgao || 'Órgão Público').trim(),
      buyerCnpj: normalizeDigits(raw.orgaoEntidadeCnpj || raw.cnpj),
      uf: String(raw.uf || 'BR').toUpperCase().slice(0, 2),
      city: String(raw.municipio || 'Nacional').trim(),
      pcaYear: Number(raw.anoPca) || null,
      itemNumber: raw.numeroItem ? String(raw.numeroItem) : null,
      object: objectText,
      plannedDate: plannedCheck.isoDate,
      endDate: plannedCheck.isoDate,
      estimatedValue: estVal,
      knownValue: estVal,
      valueStatus: estVal !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: raw.linkPca || 'https://pncp.gov.br/app/pca',
      warnings: [plannedCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-pncp-pca-v1',
    sourceId: 'source-pncp',
    entityType: FUTURE_ENTITY_TYPE.PCA,
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl('https://pncp.gov.br/api/consulta/v3/api-docs', {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const dataFim = formatPncpYmd(ctx.dataFim || parsed.dataFim || now);
      const start = new Date(now.getTime() - (Number(ctx.lookbackDays) || 1) * 86400000);
      const dataInicio = formatPncpYmd(ctx.dataInicio || parsed.dataInicio || start);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(50, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      const params = new URLSearchParams({
        dataInicio,
        dataFim,
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina)
      });
      if (ctx.cnpj) params.set('cnpj', normalizeDigits(ctx.cnpj));

      const url = `${baseUrl}/pca/atualizacao?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dataInicio, dataFim, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem itens de PCA para o período.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) throw buildHttpError(res.status, `PNCP PCA retornou HTTP ${res.status}`, res);

      const json = await res.json();
      const rawRows = Array.isArray(json?.data) ? json.data : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          dataInicio,
          dataFim,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-pncp', entityType: FUTURE_ENTITY_TYPE.PCA };
    }
  };
}

/**
 * Órgãos federais / Nordeste validados ao vivo em 2026-12-07 em
 * GET /modulo-contratos/1.2_consultarContratos_FimVigencia (HTTP 200, alta aderência ambiental/saneamento).
 */
export const COMPRASGOV_STRATEGIC_CONTRACT_ORGS = Object.freeze([
  { codigoOrgao: '39252', shortName: 'DNIT', uf: 'BR', priority: 'P1' },
  { codigoOrgao: '44205', shortName: 'ANA', uf: 'BR', priority: 'P1' },
  { codigoOrgao: '44207', shortName: 'ICMBio', uf: 'BR', priority: 'P1' },
  { codigoOrgao: '44000', shortName: 'MMA', uf: 'BR', priority: 'P1' },
  { codigoOrgao: '36211', shortName: 'FUNASA', uf: 'BR', priority: 'P1' },
  { codigoOrgao: '22204', shortName: 'DNOCS', uf: 'CE', priority: 'P1' },
  { codigoOrgao: '26242', shortName: 'UFPE', uf: 'PE', priority: 'P1' },
  { codigoOrgao: '26248', shortName: 'UFRPE', uf: 'PE', priority: 'P2' },
  { codigoOrgao: '26231', shortName: 'UFAL', uf: 'AL', priority: 'P2' },
  { codigoOrgao: '26240', shortName: 'UFPB', uf: 'PB', priority: 'P2' },
  { codigoOrgao: '26233', shortName: 'UFC', uf: 'CE', priority: 'P2' },
  { codigoOrgao: '26232', shortName: 'UFBA', uf: 'BA', priority: 'P2' },
  { codigoOrgao: '53000', shortName: 'MIDR', uf: 'BR', priority: 'P2' },
  { codigoOrgao: '44208', shortName: 'SFB', uf: 'BR', priority: 'P2' },
  { codigoOrgao: '26443', shortName: 'EBSERH', uf: 'BR', priority: 'P2' }
]);

/**
 * Grupos CATSER (tipo=Servico) validados ao vivo em 2026-12-07 em
 * GET /modulo-pgc/2_consultarPgcDetalheCatalogo (4.657 itens PCA 2026 no Brasil).
 */
export const COMPRASGOV_PCA_ENVIRONMENTAL_CATSER_GROUPS = Object.freeze([
  { code: 941, name: 'Serviços de esgoto', priority: 'P1' },
  { code: 942, name: 'Serviços de eliminação de rejeitos', priority: 'P1' },
  { code: 943, name: 'Serviços de saneamento e serviços similares', priority: 'P1' },
  { code: 949, name: 'Outros serviços de proteção ambiental n.c.p.', priority: 'P1' },
  { code: 835, name: 'Serviços científicos e outros serviços técnicos', priority: 'P1' },
  { code: 833, name: 'Serviços de engenharia', priority: 'P2' }
]);

/**
 * 5. ADAPTADOR OFICIAL COMPRAS.GOV.BR CONTRATOS VINCENDOS (server-only)
 * GET /modulo-contratos/1.2_consultarContratos_FimVigencia — VALIDADO 200 OK em 2026-12-07.
 * Requer `codigoOrgao` (ex.: '39252' DNIT, '44205' ANA, '26242' UFPE), `dataVigenciaFinalMin` e `dataVigenciaFinalMax`.
 */
export function createComprasGovContractsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || 'https://dadosabertos.compras.gov.br').replace(/\/+$/, '');

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.contratoExcluido === true || raw.dataHoraExclusao) return null;

    const pncpCtrl = String(raw.numeroControlePncpContrato || '').trim();
    const uasg = String(raw.codigoUnidadeGestora || raw.codigoUnidadeRealizadoraCompra || '').trim();
    const numeroContrato = String(raw.numeroContrato || '').trim();
    const externalId = pncpCtrl || (uasg && numeroContrato ? `CGOV-${uasg}-${numeroContrato}` : String(raw.idCompra || '').trim());
    const objectText = String(raw.objeto || '').trim();
    if (!externalId || !objectText) return null;

    const startCheck = sanitizeValidIsoDate(raw.dataVigenciaInicial);
    const endCheck = sanitizeValidIsoDate(raw.dataVigenciaFinal);
    const initialVal = parsePositiveNumberOrNull(raw.valorGlobal);
    const accVal = parsePositiveNumberOrNull(raw.valorAcumulado);
    const currentVal = accVal ?? initialVal;

    const hasAmendmentHint =
      accVal !== null && initialVal !== null && Math.abs(accVal - initialVal) > 0.01;

    const orgCode = String(raw.codigoOrgao || '').trim();
    const orgMeta = COMPRASGOV_STRATEGIC_CONTRACT_ORGS.find((o) => o.codigoOrgao === orgCode);
    const buyerName = String(raw.nomeOrgao || raw.nomeUnidadeGestora || 'Órgão Federal').trim();
    const supplierNi = normalizeDigits(raw.niFornecedor);

    const officialUrl = pncpCtrl
      ? `https://pncp.gov.br/app/contratos?q=${encodeURIComponent(pncpCtrl)}`
      : 'https://dadosabertos.compras.gov.br/swagger-ui/index.html';

    return {
      id: `CTR-CGOV-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: 'source-comprasgov',
      externalId,
      pncpPurchaseId: raw.numeroControlePncpCompra || null,
      pncpAtaId: null,
      codigoOrgao: orgCode || null,
      uasg: uasg || null,
      buyerName,
      buyerCnpj: null,
      uf: orgMeta?.uf || 'BR',
      city: String(raw.nomeUnidadeGestora || 'Nacional').trim(),
      contractNumber: numeroContrato || externalId,
      categoryName: raw.nomeCategoria ? String(raw.nomeCategoria).trim() : null,
      modalityName: raw.nomeModalidadeCompra ? String(raw.nomeModalidadeCompra).trim() : null,
      object: objectText,
      winnerSupplierName: raw.nomeRazaoSocialFornecedor ? String(raw.nomeRazaoSocialFornecedor).trim() : null,
      winnerSupplierNi: supplierNi || null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: initialVal,
      currentValue: currentVal,
      accumulatedValue: accVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: hasAmendmentHint ? 1 : 0,
      amendmentsHistory: [],
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-comprasgov-contracts-v1',
    sourceId: 'source-comprasgov',
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(`${baseUrl}/v3/api-docs`, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const codigoOrgao = String(ctx.codigoOrgao ?? parsed.codigoOrgao ?? '').trim();
      if (!codigoOrgao) {
        throw new Error('codigoOrgao obrigatório para consultar Contratos no Compras.gov.br (ex.: "39252").');
      }

      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const minDate = formatIsoDateYmd(ctx.dataVigenciaFinalMin || parsed.dataVigenciaFinalMin || now);
      const future = new Date(now.getTime() + (Number(ctx.horizonDays) || 180) * 86400000);
      const maxDate = formatIsoDateYmd(ctx.dataVigenciaFinalMax || parsed.dataVigenciaFinalMax || future);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(500, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      const params = new URLSearchParams({
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina),
        codigoOrgao,
        dataVigenciaFinalMin: minDate,
        dataVigenciaFinalMax: maxDate
      });
      if (ctx.codigoCategoria) params.set('codigoCategoria', String(ctx.codigoCategoria).trim());
      if (ctx.codigoUnidadeGestora) params.set('codigoUnidadeGestora', String(ctx.codigoUnidadeGestora).trim());

      const url = `${baseUrl}/modulo-contratos/1.2_consultarContratos_FimVigencia?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ codigoOrgao, dataVigenciaFinalMin: minDate, dataVigenciaFinalMax: maxDate, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem contratos a vencer para o órgão na janela.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `Compras.gov.br Contratos retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.resultado) ? json.resultado : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          codigoOrgao,
          dataVigenciaFinalMin: minDate,
          dataVigenciaFinalMax: maxDate,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(json?.totalRegistros ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-comprasgov', entityType: FUTURE_ENTITY_TYPE.CONTRATO };
    }
  };
}

/**
 * 6. ADAPTADOR OFICIAL COMPRAS.GOV.BR PGC / PCA (server-only)
 * Validado 200 OK em 2026-12-07 nos 2 endpoints oficiais:
 *  - mode='catalog' (padrão): GET /modulo-pgc/2_consultarPgcDetalheCatalogo (anoPcaProjetoCompra*, tipo='Servico'|'Material', codigo*=grupo CATSER)
 *  - mode='org':              GET /modulo-pgc/1_consultarPgcDetalhe (orgao*=CNPJ 14 dígitos, anoPcaProjetoCompra*)
 */
export function createComprasGovPgcAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || 'https://dadosabertos.compras.gov.br').replace(/\/+$/, '');

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const cnpj = normalizeDigits(raw.orgao);
    const uasg = String(raw.codigoUasg || '').trim();
    const ano = Number(raw.anoPcaProjetoCompra || raw.anoArtefato) || null;
    const artefato = String(raw.numeroArtefato ?? '').trim();
    const ordemDfd = String(raw.ordemDfd ?? '').trim();
    const itemPncp = String(raw.numeroItemPncp ?? raw.codigoItemCatalogo ?? '').trim();

    const objectText = String(
      raw.descricaoObjetoDfd ||
      raw.descricaoProjetoCompra ||
      raw.tituloProjetoCompra ||
      raw.descricaoItemCatalogo ||
      ''
    ).trim();

    if (!objectText || (!cnpj && !uasg)) return null;

    const externalId = [
      'CGOV-PCA',
      ano || 'NA',
      cnpj || 'NOCNPJ',
      uasg || 'NOUASG',
      artefato || '0',
      ordemDfd || '0',
      itemPncp || '0'
    ].join('-');

    const plannedCheck = sanitizeValidIsoDate(
      raw.dataPrevistaFormalizacaoDemanda || raw.dataFimProcessoCompra || raw.dataInicioProcessoCompra
    );
    const estVal = parsePositiveNumberOrNull(raw.valorTotalItem ?? raw.valorUnitarioItem);
    const buyerName = String(raw.nomeUasg || (cnpj ? `Órgão CNPJ ${cnpj}` : 'Órgão Federal')).trim();
    const groupName = raw.nomeGrupoServico ? String(raw.nomeGrupoServico).trim() : null;
    const officialUrl =
      cnpj && ano
        ? `https://pncp.gov.br/app/pca/${cnpj}/${ano}`
        : 'https://pncp.gov.br/app/pca';

    return {
      id: `PCA-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.PCA,
      sourceId: 'source-comprasgov',
      externalId,
      buyerName,
      buyerCnpj: cnpj || null,
      uasg: uasg || null,
      uf: 'BR',
      city: 'Nacional',
      pcaYear: ano,
      itemNumber: itemPncp || ordemDfd || null,
      itemType: raw.tipoItem || null,
      catserGroupCode: raw.codigoGrupoServico ?? null,
      catserGroupName: groupName,
      object: objectText,
      plannedDate: plannedCheck.isoDate,
      endDate: plannedCheck.isoDate,
      estimatedValue: estVal,
      knownValue: estVal,
      valueStatus: estVal !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      notes: groupName ? `Grupo CATSER ${raw.codigoGrupoServico || ''}: ${groupName}`.trim() : null,
      warnings: [plannedCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-comprasgov-pgc-v1',
    sourceId: 'source-comprasgov',
    entityType: FUTURE_ENTITY_TYPE.PCA,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(`${baseUrl}/v3/api-docs`, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const mode = ctx.orgaoCnpj || ctx.orgao || parsed.mode === 'org' ? 'org' : (ctx.mode || 'catalog');
      const ano = Number(ctx.anoPcaProjetoCompra ?? ctx.ano ?? parsed.ano ?? now.getUTCFullYear());
      const pagina = Math.max(1, Number(ctx.pagina ?? parsed.pagina ?? 1));
      const tamanhoPagina = Math.min(500, Math.max(10, Number(ctx.tamanhoPagina ?? 10)));

      let url;
      let cursorBase;

      if (mode === 'org') {
        const orgaoCnpj = normalizeDigits(ctx.orgaoCnpj || ctx.orgao || parsed.orgaoCnpj);
        if (orgaoCnpj.length !== 14) {
          throw new Error('PGC modo "org" exige CNPJ de 14 dígitos do órgão (ex.: "04892707000100").');
        }
        const params = new URLSearchParams({
          pagina: String(pagina),
          tamanhoPagina: String(tamanhoPagina),
          orgao: orgaoCnpj,
          anoPcaProjetoCompra: String(ano)
        });
        if (ctx.codigoUasg) params.set('codigoUasg', String(ctx.codigoUasg).trim());
        url = `${baseUrl}/modulo-pgc/1_consultarPgcDetalhe?${params.toString()}`;
        cursorBase = { mode: 'org', orgaoCnpj, ano };
      } else {
        const tipo = ctx.tipo === 'Material' ? 'Material' : 'Servico';
        const codigo = Number(ctx.codigo ?? ctx.catserGroupCode ?? parsed.codigo ?? 941);
        if (!Number.isFinite(codigo) || codigo <= 0) {
          throw new Error('PGC modo "catalog" exige código numérico de grupo CATSER/classe (ex.: 941).');
        }
        const params = new URLSearchParams({
          pagina: String(pagina),
          tamanhoPagina: String(tamanhoPagina),
          anoPcaProjetoCompra: String(ano),
          tipo,
          codigo: String(codigo)
        });
        url = `${baseUrl}/modulo-pgc/2_consultarPgcDetalheCatalogo?${params.toString()}`;
        cursorBase = { mode: 'catalog', tipo, codigo, ano };
      }

      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ ...cursorBase, pagina: 1, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem itens de PCA/PGC para o filtro consultado.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `Compras.gov.br PGC/PCA retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.resultado) ? json.resultado : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const paginasRestantes = Number(json?.paginasRestantes ?? 0);
      return {
        items,
        nextCursor: JSON.stringify({
          ...cursorBase,
          pagina: paginasRestantes > 0 ? pagina + 1 : 1,
          paginasRestantes,
          hasMore: paginasRestantes > 0
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(json?.totalRegistros ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return { externalId, sourceId: 'source-comprasgov', entityType: FUTURE_ENTITY_TYPE.PCA };
    }
  };
}
