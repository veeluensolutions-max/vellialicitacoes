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
 *  - Dados Abertos PB (CODATA): GET https://api.dados.pb.gov.br/api/v1/compras/contratos                            [200 OK, Swagger 2.0, server-only, 282 contratos CAGEPA em 2026]
 *                               GET https://api.dados.pb.gov.br/api/v1/compras/ata_registro_preco                   [200 OK, server-only, 2.387 ARPs em 2026]
 *                               GET https://api.dados.pb.gov.br/api/v1/compras/plano_anual_contratacao              [200 OK, server-only, 4.214 itens SERVICO em 2026]
 *  - TCE-PE (RemessaTCEPE):     GET https://sistemas.tcepe.tc.br/DadosAbertos/Remessa_InstrumentoJuridico!json      [200 OK, ISO-8859-1, server-only, 381 instrumentos 2026 + 223 de 2025 na COMPESA]
 *  - TCE-CE (SIM 1.0):          GET https://api.tce.ce.gov.br/index.php/sim/1_0/contratos.json                      [200 OK, robots.txt aberto, server-only, 184 municípios CE; descarta cpf_gestor]
 *
 * Módulo legado (/modulo-legado/1_consultarLicitacao e 3_consultarPregoes) validado em 2026-12-07:
 * retorna HTTP 200 com totalRegistros=0 em 2026 (migração concluída para Lei 14.133) -> não ativado.
 */

import { normalizeDigits } from '../provenanceService.js';
import { formatPncpYmd } from './pncpOfficialAdapter.js';
import { formatIsoDateYmd } from './comprasGovOfficialAdapter.js';
import {
  DADOS_PB_OFFICIAL_CONFIG,
  isDadosPbEmptyNotFoundResponse,
  parsePbJsonListField
} from './dadosPbOfficialAdapter.js';
import {
  TCE_PE_OFFICIAL_CONFIG,
  lookupTcePeUnitMeta,
  parseTcePeJsonResponse
} from './tcePeOfficialAdapter.js';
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

/**
 * Órgãos estratégicos da Paraíba (CODATA / Swagger 2.0) validados ao vivo em 2026-12-07.
 */
export const DADOS_PB_STRATEGIC_CONTRACT_ORGS = Object.freeze([
  { query: 'AGUA', name: 'CAGEPA / AESA (Água e Esgotos PB)', priority: 'P1' },
  { query: 'DOCAS', name: 'Companhia Docas da Paraíba (Porto de Cabedelo)', priority: 'P1' },
  { query: 'MEIO AMBIENTE', name: 'SEIRHMA / Meio Ambiente PB', priority: 'P1' },
  { query: 'SAUDE', name: 'SES / PB Saúde', priority: 'P2' }
]);

function sanitizeFutureHttpUrl(rawUrl, fallbackUrl) {
  if (!rawUrl) return fallbackUrl;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return fallbackUrl;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : fallbackUrl;
  } catch {
    return fallbackUrl;
  }
}

/**
 * 7. ADAPTADOR OFICIAL DADOS ABERTOS PB — CONTRATOS (server-only, Swagger 2.0)
 * Validado 200 OK em 2026-12-07: GET /api/v1/compras/contratos (ex.: 282 contratos CAGEPA em 2026).
 */
export function createDadosPbContractsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || DADOS_PB_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');
  const swaggerUrl = options.swaggerUrl || DADOS_PB_OFFICIAL_CONFIG.swaggerUrl;

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const regCge = String(raw.registroCge || '').trim();
    const numContrato = String(raw.numeroContrato || '').trim();
    const codOrgao = String(raw.codigoOrgao || '').trim();
    const ano = String(raw.anoInicioVigencia || '').trim();
    const externalId = regCge || (numContrato ? `PB-${codOrgao || 'ORG'}-${numContrato}-${ano}` : '');

    const complemento = String(raw.objetoComplemento || '').trim();
    const categoria = String(raw.objeto || '').trim();
    const objectText =
      complemento && categoria && !complemento.toLowerCase().includes(categoria.toLowerCase())
        ? `${complemento} (${categoria})`
        : complemento || categoria;

    if (!externalId || !objectText) return null;

    const startCheck = sanitizeValidIsoDate(raw.dataInicioVigencia || raw.dataAssinatura);
    const endCheck = sanitizeValidIsoDate(raw.dataTerminoVigencia);
    const initialVal = parsePositiveNumberOrNull(raw.valorOriginal);
    const totalVal = parsePositiveNumberOrNull(raw.valorTotal);
    const aditivosVal = parsePositiveNumberOrNull(raw.valorAditivos);
    const currentVal = totalVal ?? initialVal;
    const aditivosList = parsePbJsonListField(raw.aditivo);
    const amendmentsCount =
      aditivosList.length > 0
        ? aditivosList.length
        : aditivosVal !== null
          ? 1
          : 0;

    const supplierNi = normalizeDigits(raw.cnpjCpf);
    const officialUrl = sanitizeFutureHttpUrl(raw.urlContrato, DADOS_PB_OFFICIAL_CONFIG.swaggerUiUrl);
    const safeToken = externalId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    // Higiene LGPD: não replicar cpfGestor no objeto normalizado/payload compacto
    const { cpfGestor: _cpf, matriculaGestor: _mat, nomeGestor: _gestor, aditivo: _ad, ...safeRaw } = raw;

    return {
      id: `CTR-PB-${safeToken}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
      externalId,
      pncpPurchaseId: null,
      pncpAtaId: null,
      codigoOrgao: codOrgao || null,
      buyerName: String(raw.nomeOrgao || raw.siglaOrgao || 'Órgão Estadual da Paraíba').trim(),
      buyerCnpj: null,
      uf: 'PB',
      city: String(raw.municipio || 'Paraíba').trim(),
      contractNumber: numContrato || externalId,
      categoryName: categoria || null,
      object: objectText,
      winnerSupplierName: raw.contratado ? String(raw.contratado).trim() : null,
      winnerSupplierNi: supplierNi || null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: initialVal,
      currentValue: currentVal,
      accumulatedValue: totalVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount,
      amendmentsHistory: [],
      isEmergency: String(raw.emergencial || '').trim().toUpperCase().startsWith('S'),
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: safeRaw
    };
  }

  return {
    id: 'adapter-dados-pb-contracts-v1',
    sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const anoInicioVigencia = Number(
        ctx.anoInicioVigencia ?? ctx.ano ?? parsed.anoInicioVigencia ?? now.getUTCFullYear()
      );
      const page = Math.max(1, Number(ctx.page ?? ctx.pagina ?? parsed.page ?? 1));
      const perPage = Math.min(
        DADOS_PB_OFFICIAL_CONFIG.maxPageSize,
        Math.max(1, Number(ctx.perPage ?? ctx.per_page ?? ctx.tamanhoPagina ?? 50))
      );

      const params = new URLSearchParams({
        anoInicioVigencia: String(anoInicioVigencia),
        page: String(page),
        per_page: String(perPage)
      });
      if (ctx.nomeOrgao) params.set('nomeOrgao', String(ctx.nomeOrgao).trim());
      if (ctx.municipio) params.set('municipio', String(ctx.municipio).trim());
      if (ctx.contratado) params.set('contratado', String(ctx.contratado).trim());
      if (ctx.numeroContrato) params.set('numeroContrato', String(ctx.numeroContrato).trim());

      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.contratosPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204 || isDadosPbEmptyNotFoundResponse(res)) {
        return {
          items: [],
          nextCursor: JSON.stringify({ anoInicioVigencia, page: 1, hasMore: false }),
          warnings: [`HTTP ${res.status}: sem contratos PB para o filtro consultado.`],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `Dados Abertos PB Contratos retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.dados) ? json.dados : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const pag = json?.paginacao || {};
      const totalPaginas = Number(pag.total_paginas ?? (rawRows.length > 0 ? page : 0));
      const hasMore = page < totalPaginas;

      return {
        items,
        nextCursor: JSON.stringify({
          anoInicioVigencia,
          page: hasMore ? page + 1 : 1,
          totalPaginas,
          hasMore
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(pag.total ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.CONTRATO
      };
    }
  };
}

/**
 * 8. ADAPTADOR OFICIAL DADOS ABERTOS PB — ATAS DE REGISTRO DE PREÇOS (server-only)
 * Validado 200 OK em 2026-12-07: GET /api/v1/compras/ata_registro_preco (2.387 ARPs em 2026).
 */
export function createDadosPbAtasAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || DADOS_PB_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');
  const swaggerUrl = options.swaggerUrl || DADOS_PB_OFFICIAL_CONFIG.swaggerUrl;

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const proc = String(raw.numeroProcesso || '').trim();
    const ano = Number(raw.ano) || null;
    const mes = raw.mes ? String(raw.mes).padStart(2, '0') : '00';
    const objectText = String(raw.objeto || '').trim();
    if (!proc || !objectText) return null;

    const externalId = `PB-ARP-${ano || 'NA'}-${mes}-${proc}`;
    const createdCheck = sanitizeValidIsoDate(raw.dataCriacao);
    const totalVal = parsePositiveNumberOrNull(raw.valorLicitado);
    const sit = String(raw.situacao || '').toLowerCase();
    const canceled = sit.includes('cancel') || sit.includes('revog') || sit.includes('anulad');
    const officialUrl = sanitizeFutureHttpUrl(raw.linkDocumentoAta, DADOS_PB_OFFICIAL_CONFIG.portalUrl);

    return {
      id: `ATA-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.ATA,
      sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
      externalId,
      pncpPurchaseId: null,
      buyerName: String(raw.nomeOrgao || 'Órgão Estadual da Paraíba').trim(),
      buyerCnpj: null,
      uf: 'PB',
      city: 'Paraíba',
      ataNumber: proc,
      ataYear: ano,
      object: objectText,
      supplierName: null,
      winnerSupplierName: null,
      startDate: createdCheck.isoDate,
      endDate: null,
      totalValue: totalVal,
      knownValue: totalVal,
      valueStatus: totalVal !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      allowsAdhesion: null,
      canceled,
      lifecycleStatus: canceled ? FUTURE_LIFECYCLE.CANCELADO : FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      warnings: [createdCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-dados-pb-atas-v1',
    sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.ATA,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.ano ?? parsed.ano ?? now.getUTCFullYear());
      const page = Math.max(1, Number(ctx.page ?? ctx.pagina ?? parsed.page ?? 1));
      const perPage = Math.min(
        DADOS_PB_OFFICIAL_CONFIG.maxPageSize,
        Math.max(1, Number(ctx.perPage ?? ctx.per_page ?? ctx.tamanhoPagina ?? 50))
      );

      const params = new URLSearchParams({
        ano: String(ano),
        page: String(page),
        per_page: String(perPage)
      });
      if (ctx.mes) params.set('mes', String(ctx.mes));
      if (ctx.nomeOrgao) params.set('nomeOrgao', String(ctx.nomeOrgao).trim());
      if (ctx.situacao) params.set('situacao', String(ctx.situacao).trim());
      if (ctx.modalidade) params.set('modalidade', String(ctx.modalidade).trim());

      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.atasPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204 || isDadosPbEmptyNotFoundResponse(res)) {
        return {
          items: [],
          nextCursor: JSON.stringify({ ano, page: 1, hasMore: false }),
          warnings: [`HTTP ${res.status}: sem ARPs PB para o filtro consultado.`],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `Dados Abertos PB ARPs retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.dados) ? json.dados : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const pag = json?.paginacao || {};
      const totalPaginas = Number(pag.total_paginas ?? (rawRows.length > 0 ? page : 0));
      const hasMore = page < totalPaginas;

      return {
        items,
        nextCursor: JSON.stringify({
          ano,
          page: hasMore ? page + 1 : 1,
          totalPaginas,
          hasMore
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(pag.total ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.ATA
      };
    }
  };
}

/**
 * 9. ADAPTADOR OFICIAL DADOS ABERTOS PB — PLANO ANUAL DE CONTRATAÇÃO / PCA (server-only)
 * Validado 200 OK em 2026-12-07: GET /api/v1/compras/plano_anual_contratacao (categoriaItem=SERVICO -> 4.214 itens em 2026).
 */
export function createDadosPbPcaAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || DADOS_PB_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');
  const swaggerUrl = options.swaggerUrl || DADOS_PB_OFFICIAL_CONFIG.swaggerUrl;

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const cnpj = normalizeDigits(raw.cnpjOrgao);
    const ano = Number(raw.ano) || null;
    const itemId = String(raw.idItemPca ?? '').trim();
    const codItem = String(raw.codigoItem ?? '').trim();
    const unidadeCode = String(raw.unidade || '').split('-')[0].trim();
    const objectText = String(raw.descricaoItem || '').trim();
    if (!objectText || (!cnpj && !itemId)) return null;

    const externalId = [
      'PB-PCA',
      ano || 'NA',
      cnpj || 'NOCNPJ',
      unidadeCode || 'NOUNI',
      itemId || '0',
      codItem || '0'
    ].join('-');

    const plannedCheck = sanitizeValidIsoDate(raw.dataDesejada);
    const estVal = parsePositiveNumberOrNull(raw.valorTotal ?? raw.valorOrcamentoExercicio ?? raw.valorUnitario);
    const officialUrl = sanitizeFutureHttpUrl(
      raw.linkItemPca || raw.linkPca,
      cnpj && ano ? `https://pncp.gov.br/app/pca/${cnpj}/${ano}` : DADOS_PB_OFFICIAL_CONFIG.swaggerUiUrl
    );
    const classe = raw.classeGrupo ? String(raw.classeGrupo).trim() : null;

    return {
      id: `PCA-${externalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      entityType: FUTURE_ENTITY_TYPE.PCA,
      sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
      externalId,
      buyerName: String(raw.nomeOrgao || (cnpj ? `Órgão PB CNPJ ${cnpj}` : 'Órgão Estadual da Paraíba')).trim(),
      buyerCnpj: cnpj || null,
      uf: 'PB',
      city: 'Paraíba',
      pcaYear: ano,
      itemNumber: itemId || codItem || null,
      itemType: raw.categoriaItem ? String(raw.categoriaItem).trim() : null,
      object: objectText,
      plannedDate: plannedCheck.isoDate,
      endDate: plannedCheck.isoDate,
      estimatedValue: estVal,
      knownValue: estVal,
      valueStatus: estVal !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO,
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      notes: classe ? `Classe/Grupo PB: ${classe}` : null,
      warnings: [plannedCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-dados-pb-pca-v1',
    sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.PCA,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.ano ?? parsed.ano ?? now.getUTCFullYear());
      const page = Math.max(1, Number(ctx.page ?? ctx.pagina ?? parsed.page ?? 1));
      const perPage = Math.min(
        DADOS_PB_OFFICIAL_CONFIG.maxPageSize,
        Math.max(1, Number(ctx.perPage ?? ctx.per_page ?? ctx.tamanhoPagina ?? 50))
      );

      const params = new URLSearchParams({
        ano: String(ano),
        page: String(page),
        per_page: String(perPage)
      });
      if (ctx.categoriaItem) params.set('categoriaItem', String(ctx.categoriaItem).trim());
      if (ctx.cnpjOrgao) params.set('cnpjOrgao', normalizeDigits(ctx.cnpjOrgao));
      if (ctx.nomeOrgao) params.set('nomeOrgao', String(ctx.nomeOrgao).trim());

      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.pcaPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204 || isDadosPbEmptyNotFoundResponse(res)) {
        return {
          items: [],
          nextCursor: JSON.stringify({ ano, page: 1, hasMore: false }),
          warnings: [`HTTP ${res.status}: sem itens de PCA PB para o filtro consultado.`],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `Dados Abertos PB PCA retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.dados) ? json.dados : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const pag = json?.paginacao || {};
      const totalPaginas = Number(pag.total_paginas ?? (rawRows.length > 0 ? page : 0));
      const hasMore = page < totalPaginas;

      return {
        items,
        nextCursor: JSON.stringify({
          ano,
          page: hasMore ? page + 1 : 1,
          totalPaginas,
          hasMore
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: Number(pag.total ?? rawRows.length) }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.PCA
      };
    }
  };
}

/**
 * 10. ADAPTADOR OFICIAL TCE-PE — INSTRUMENTOS JURÍDICOS / CONTRATOS E ARPs (server-only, ISO-8859-1)
 * Validado 200 OK em 2026-12-07: GET /Remessa_InstrumentoJuridico!json
 * - Separa automaticamente ARPs (tipoInstrumentoJuridicoNome com "Ata"/"ARP") de Contratos.
 * - DataFimVigencia e ValorGlobalAtualizado já refletem aditivos/termos registrados no TCE-PE.
 */
export function createTcePeInstrumentsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCE_PE_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const ijId = String(raw.instrumentoJuridicoId || '').trim();
    const objectText = String(raw.Objeto || '').trim();
    if (!ijId || !objectText) return null;

    const ujId = String(raw.unidadeJurisdicionadaId || '').trim();
    const unitMeta = lookupTcePeUnitMeta(ujId);
    const buyerName = String(
      raw.unidadeJurisdicionadaNome || unitMeta?.name || 'Órgão Público de Pernambuco'
    ).trim();
    const buyerCnpj = normalizeDigits(unitMeta?.cnpj || '') || null;
    const city = unitMeta?.city || 'Pernambuco';

    const tipoNome = String(raw.tipoInstrumentoJuridicoNome || '').trim();
    const isAta =
      !/^contrato\b/i.test(tipoNome) &&
      (/\bata\b|registro de pre[cç]o/i.test(tipoNome) || /\barp\b/i.test(tipoNome));
    const startCheck = sanitizeValidIsoDate(raw.DataInicioVigencia || raw.DataAssinatura);
    const endCheck = sanitizeValidIsoDate(raw.DataFimVigencia);
    const currentVal = parsePositiveNumberOrNull(raw.ValorGlobalAtualizado);
    const ano = Number(raw.Ano) || null;
    const num = String(raw.Numero || '').trim();
    const displayNum = num && ano ? `${num}/${ano}` : num || ijId;
    const estagio = String(raw.estagioInstrumentoJuridicoNome || '').toLowerCase();
    const canceled = estagio.includes('rescind') || estagio.includes('anul') || estagio.includes('cancel');
    const ended = estagio.includes('conclu') || estagio.includes('fim de vig');
    const officialUrl = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.instrumentoHtmlPath}?instrumentoJuridicoId=${encodeURIComponent(ijId)}`;
    const safeToken = ijId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    if (isAta) {
      return {
        id: `ATA-TCEPE-${safeToken}`,
        entityType: FUTURE_ENTITY_TYPE.ATA,
        sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
        externalId: `TCEPE-IJ-${ijId}`,
        pncpPurchaseId: null,
        buyerName,
        buyerCnpj,
        uf: 'PE',
        city,
        ataNumber: displayNum,
        ataYear: ano,
        object: objectText,
        supplierName: null,
        winnerSupplierName: null,
        startDate: startCheck.isoDate,
        endDate: endCheck.isoDate,
        totalValue: currentVal,
        knownValue: currentVal,
        valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
        allowsAdhesion: null,
        canceled,
        lifecycleStatus: canceled
          ? FUTURE_LIFECYCLE.CANCELADO
          : ended
            ? FUTURE_LIFECYCLE.ENCERRADO
            : FUTURE_LIFECYCLE.PREVISTO,
        officialUrl,
        warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
        rawPayload: raw
      };
    }

    return {
      id: `CTR-TCEPE-${safeToken}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
      externalId: `TCEPE-IJ-${ijId}`,
      pncpPurchaseId: null,
      pncpAtaId: null,
      codigoOrgao: raw.unidadeJurisdicionadaCodigoTCE || unitMeta?.codigoTce || null,
      buyerName,
      buyerCnpj,
      uf: 'PE',
      city,
      contractNumber: displayNum,
      categoryName: tipoNome || null,
      object: objectText,
      winnerSupplierName: null,
      winnerSupplierNi: null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: currentVal,
      currentValue: currentVal,
      accumulatedValue: currentVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: 0,
      amendmentsHistory: [],
      lifecycleStatus: canceled
        ? FUTURE_LIFECYCLE.CANCELADO
        : ended
          ? FUTURE_LIFECYCLE.ENCERRADO
          : FUTURE_LIFECYCLE.PREVISTO,
      officialUrl,
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: raw
    };
  }

  return {
    id: 'adapter-tce-pe-instruments-v1',
    sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const res = await fetchImpl(`${baseUrl}${TCE_PE_OFFICIAL_CONFIG.healthPath}`, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      return { ok: res.ok, status: res.status };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.Ano ?? ctx.ano ?? parsed.ano ?? now.getUTCFullYear());
      const ujId = String(ctx.unidadeJurisdicionadaId ?? parsed.unidadeJurisdicionadaId ?? '').trim();
      const estagioId =
        ctx.estagioInstrumentoJuridicoId !== undefined
          ? ctx.estagioInstrumentoJuridicoId
          : TCE_PE_OFFICIAL_CONFIG.openInstrumentStageId;

      const params = new URLSearchParams({ Ano: String(ano) });
      if (ujId) params.set('unidadeJurisdicionadaId', ujId);
      if (estagioId !== null && estagioId !== undefined && String(estagioId).trim()) {
        params.set('estagioInstrumentoJuridicoId', String(estagioId).trim());
      }

      const url = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.instrumentosPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ ano, unidadeJurisdicionadaId: ujId || null, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem instrumentos jurídicos TCE-PE para o filtro.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PE Remessa_InstrumentoJuridico retornou HTTP ${res.status}`, res);
      }

      const json = await parseTcePeJsonResponse(res);
      const rawRows = Array.isArray(json?.resposta?.conteudo) ? json.resposta.conteudo : [];
      const items = [];
      let rejectedCount = 0;
      for (const r of rawRows) {
        const norm = normalize(r);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      return {
        items,
        nextCursor: JSON.stringify({
          ano,
          unidadeJurisdicionadaId: ujId || null,
          estagioInstrumentoJuridicoId: estagioId,
          hasMore: false
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: {
          url,
          httpStatus: res.status,
          totalRegistros: Number(json?.resposta?.tamanhoResultado ?? rawRows.length)
        }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.CONTRATO
      };
    }
  };
}

/**
 * Configuração oficial TCE-CE (SIM 1.0) — validada ao vivo em 2026-12-07.
 */
export const TCE_CE_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-tce-ce',
  baseUrl: 'https://api.tce.ce.gov.br/index.php/sim/1_0',
  portalUrl: 'https://municipios-licitacoes.tce.ce.gov.br',
  contractsPath: '/contratos.json',
  municipiosPath: '/municipios.json',
  executionMode: 'server_only',
  corsAllowed: false
});

/**
 * Municípios estratégicos do Ceará validados ao vivo em municipios.json (2026-12-07).
 * Atenção: código SIM de 3 dígitos é diferente do código IBGE (ex.: Fortaleza = "057", IBGE 2304400).
 */
export const TCE_CE_STRATEGIC_MUNICIPALITIES = Object.freeze([
  { simCode: '057', ibge: '2304400', name: 'Fortaleza', priority: 'P1' },
  { simCode: '157', ibge: '2312403', name: 'São Gonçalo do Amarante', priority: 'P1' },
  { simCode: '099', ibge: '2307650', name: 'Maracanaú', priority: 'P1' },
  { simCode: '043', ibge: '2303709', name: 'Caucaia', priority: 'P1' },
  { simCode: '162', ibge: '2312908', name: 'Sobral', priority: 'P1' },
  { simCode: '094', ibge: '2307304', name: 'Juazeiro do Norte', priority: 'P2' },
  { simCode: '068', ibge: '2305233', name: 'Horizonte', priority: 'P2' },
  { simCode: '054', ibge: '2304285', name: 'Eusébio', priority: 'P2' }
]);

const TCE_CE_MUN_BY_CODE = new Map(TCE_CE_STRATEGIC_MUNICIPALITIES.map((m) => [m.simCode, m]));

/**
 * 11. ADAPTADOR OFICIAL TCE-CE — CONTRATOS MUNICIPAIS (SIM 1.0, server-only)
 * Validado 200 OK em 2026-12-07: GET /index.php/sim/1_0/contratos.json?codigo_municipio=<3d>&data_contrato=<min>_<max>
 * - Higiene LGPD: remove cpf_gestor antes de montar o objeto normalizado e o rawPayload.
 * - Ideal para Radar Futuro (renovações de contratos municipais de saneamento/meio ambiente no Ceará).
 */
export function createTceCeContractsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCE_CE_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(raw, meta = {}) {
    if (!raw || typeof raw !== 'object') return null;

    const codMun = String(raw.codigo_municipio || meta.simCode || '').trim().padStart(3, '0');
    const numContrato = String(raw.numero_contrato || raw.numero_contrato_original || '').trim();
    const objectText = String(raw.descricao_objeto_contrato || '').trim();
    if (!codMun || !numContrato || !objectText) return null;

    const munMeta = TCE_CE_MUN_BY_CODE.get(codMun);
    const cityName = String(meta.cityName || munMeta?.name || `Município CE (${codMun})`).trim();

    const signedCheck = sanitizeValidIsoDate(raw.data_contrato);
    const startCheck = sanitizeValidIsoDate(raw.data_inicio_vigencia_contrato || raw.data_contrato);
    const endCheck = sanitizeValidIsoDate(raw.data_fim_vigencia_contrato);
    const origCheck = sanitizeValidIsoDate(raw.data_contrato_original);
    const currentVal = parsePositiveNumberOrNull(raw.valor_total_contrato);

    const modCode = String(raw.modalidade_contrato || '').trim().toUpperCase();
    const hasAmendment =
      modCode === 'PA' ||
      modCode === 'AD' ||
      (Boolean(origCheck.isoDate) && Boolean(signedCheck.isoDate) && origCheck.isoDate !== signedCheck.isoDate);

    const dateSuffix = signedCheck.isoDate || 'nd';
    const externalId = `TCECE-${codMun}-${numContrato}-${dateSuffix}`;
    const safeToken = externalId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    // Higiene LGPD: nunca persistir cpf_gestor em texto puro
    const { cpf_gestor: _cpfGestor, ...safeRaw } = raw;

    return {
      id: `CTR-${safeToken}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: TCE_CE_OFFICIAL_CONFIG.sourceId,
      externalId,
      pncpPurchaseId: null,
      pncpAtaId: null,
      codigoOrgao: codMun,
      buyerName: `Prefeitura Municipal de ${cityName} (CE)`,
      buyerCnpj: null,
      uf: 'CE',
      city: cityName,
      contractNumber: numContrato,
      categoryName: raw.tipo_contrato ? `SIM ${raw.tipo_contrato}/${modCode || '-'}` : null,
      object: objectText,
      winnerSupplierName: null,
      winnerSupplierNi: null,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: currentVal,
      currentValue: currentVal,
      accumulatedValue: currentVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: hasAmendment ? 1 : 0,
      amendmentsHistory: [],
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: TCE_CE_OFFICIAL_CONFIG.portalUrl,
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: safeRaw
    };
  }

  return {
    id: 'adapter-tce-ce-contracts-v1',
    sourceId: TCE_CE_OFFICIAL_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const res = await fetchImpl(`${baseUrl}${TCE_CE_OFFICIAL_CONFIG.municipiosPath}`, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-CE SIM indisponível (${res.status})`, res);
      }
      const json = await res.json();
      const rows = Array.isArray(json?.rsp?._content) ? json.rsp._content : [];
      return {
        ok: rows.length > 0,
        status: res.status,
        latencyMs: Date.now() - startedAt,
        municipiosCount: rows.length
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const simCode = String(ctx.codigoMunicipio ?? ctx.simCode ?? parsed.simCode ?? '').trim().padStart(3, '0');
      if (!/^\d{3}$/.test(simCode)) {
        throw new Error('TCE-CE SIM exige codigoMunicipio (3 dígitos, ex.: "057" para Fortaleza).');
      }

      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const lookbackDays = Math.max(1, Number(ctx.lookbackDays ?? 210));
      const maxDate = formatIsoDateYmd(ctx.dataFinal || parsed.dataFinal || now);
      const minDefault = new Date(now.getTime() - lookbackDays * 86400000);
      const minDate = formatIsoDateYmd(ctx.dataInicial || parsed.dataInicial || minDefault);
      const onlyFutureVigencia = ctx.onlyFutureVigencia !== false;
      const horizonDays = Number(ctx.horizonDays ?? 365);
      const todayIso = formatIsoDateYmd(now);
      const horizonIso =
        Number.isFinite(horizonDays) && horizonDays > 0
          ? formatIsoDateYmd(new Date(now.getTime() + horizonDays * 86400000))
          : null;

      const params = new URLSearchParams({
        codigo_municipio: simCode,
        data_contrato: `${minDate}_${maxDate}`
      });
      const url = `${baseUrl}${TCE_CE_OFFICIAL_CONFIG.contractsPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ simCode, dataInicial: minDate, dataFinal: maxDate, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem contratos TCE-CE para o período.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-CE SIM Contratos retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawRows = Array.isArray(json?.rsp?._content) ? json.rsp._content : [];
      const items = [];
      let rejectedCount = 0;
      const cityName = ctx.cityName || TCE_CE_MUN_BY_CODE.get(simCode)?.name;

      for (const r of rawRows) {
        const norm = normalize(r, { simCode, cityName });
        if (!norm) {
          rejectedCount += 1;
          continue;
        }
        if (onlyFutureVigencia) {
          if (!norm.endDate || norm.endDate < todayIso) continue;
          if (horizonIso && norm.endDate > horizonIso) continue;
        }
        items.push(norm);
      }

      return {
        items,
        nextCursor: JSON.stringify({
          simCode,
          dataInicial: minDate,
          dataFinal: maxDate,
          hasMore: false
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: rawRows.length }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: TCE_CE_OFFICIAL_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.CONTRATO
      };
    }
  };
}

/**
 * Configuração oficial TCE-PI MURALCON v3.0.1 — validada ao vivo em 2026-12-08.
 */
export const TCE_PI_CONTRACTS_CONFIG = Object.freeze({
  sourceId: 'source-tce-pi',
  baseUrl: 'https://sistemas.tce.pi.gov.br/muralcon/api',
  swaggerUrl: 'https://sistemas.tce.pi.gov.br/muralcon/api/swagger.json',
  portalUrl: 'https://sistemas.tce.pi.gov.br/muralcon/',
  contractsPath: '/contratos',
  executionMode: 'server_only',
  corsAllowed: true
});

function normalizeTcePiContractHref(rawHref) {
  if (!rawHref) return TCE_PI_CONTRACTS_CONFIG.portalUrl;
  try {
    const parsed = new URL(String(rawHref).trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return TCE_PI_CONTRACTS_CONFIG.portalUrl;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'sistemas.tce.pi.gov.br' && !host.endsWith('.tce.pi.gov.br')) {
      return TCE_PI_CONTRACTS_CONFIG.portalUrl;
    }
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return TCE_PI_CONTRACTS_CONFIG.portalUrl;
  }
}

/**
 * 12. ADAPTADOR OFICIAL TCE-PI — CONTRATOS VIGENTES (MURALCON v3.0.1, server-only)
 * Validado 200 OK em 2026-12-08: GET /muralcon/api/contratos?expand=true&status=em_vigencia&dtAlteracao=...
 * - Higiene LGPD: mantém docContratada somente quando for CNPJ (14 dígitos); descarta CPF (11 dígitos)
 *   antes de montar o registro normalizado e o rawPayload.
 */
export function createTcePiContractsAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCE_PI_CONTRACTS_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(raw) {
    if (!raw || typeof raw !== 'object') return null;

    const hrefMatch = String(raw.href || '').match(/\/contratos\/(\d+)/i);
    const contractId = hrefMatch ? hrefMatch[1] : String(raw.id || '').trim();
    const numProcTce = String(raw.numProcessoTce || '').trim();
    const numContrato = String(raw.numContrato || numProcTce || contractId).trim();
    const objectText = String(raw.objeto || '').trim();
    if ((!contractId && !numProcTce) || !objectText) return null;

    const buyerName = String(raw.orgao || 'Órgão Público (PI)').trim();
    const city = String(raw.municipio || 'Teresina').trim();
    const startCheck = sanitizeValidIsoDate(raw.inicioVigenciaAtual || raw.dataCriacao);
    const endCheck = sanitizeValidIsoDate(raw.fimVigenciaAtual);
    const currentVal = parsePositiveNumberOrNull(raw.valorContratado);

    // Higiene LGPD: aceitar apenas CNPJ (14 dígitos); nunca persistir CPF (11 dígitos) em texto puro
    const rawDocDigits = String(raw.docContratada || '').replace(/\D+/g, '');
    const safeSupplierCnpj = rawDocDigits.length === 14 ? rawDocDigits : null;
    const { docContratada: _rawDocContratada, ...safeRawBase } = raw;
    const safeRaw = safeSupplierCnpj ? { ...safeRawBase, docContratada: safeSupplierCnpj } : safeRawBase;

    const externalId = contractId ? `TCEPI-${contractId}` : `TCEPI-${numProcTce.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
    const safeToken = externalId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    return {
      id: `CTR-${safeToken}`,
      entityType: FUTURE_ENTITY_TYPE.CONTRATO,
      sourceId: TCE_PI_CONTRACTS_CONFIG.sourceId,
      externalId,
      pncpPurchaseId: null,
      pncpAtaId: null,
      codigoOrgao: raw.idOrgaoOuUg ? String(raw.idOrgaoOuUg) : null,
      buyerName,
      buyerCnpj: null,
      uf: 'PI',
      city,
      contractNumber: numContrato,
      categoryName: raw.procedimentoOrigem ? String(raw.procedimentoOrigem).trim() : null,
      object: objectText,
      winnerSupplierName: raw.nomeContratada ? String(raw.nomeContratada).trim() : null,
      winnerSupplierNi: safeSupplierCnpj,
      startDate: startCheck.isoDate,
      endDate: endCheck.isoDate,
      originalEndDate: endCheck.isoDate,
      initialValue: currentVal,
      currentValue: currentVal,
      accumulatedValue: currentVal,
      knownValue: currentVal,
      valueStatus: currentVal !== null ? VALUE_STATUS.CONTRATADO : VALUE_STATUS.NAO_INFORMADO,
      amendmentsCount: 0,
      amendmentsHistory: [],
      lifecycleStatus: FUTURE_LIFECYCLE.PREVISTO,
      officialUrl: normalizeTcePiContractHref(raw.href),
      warnings: [startCheck.warning, endCheck.warning].filter(Boolean),
      rawPayload: safeRaw
    };
  }

  return {
    id: 'adapter-tce-pi-contracts-v1',
    sourceId: TCE_PI_CONTRACTS_CONFIG.sourceId,
    entityType: FUTURE_ENTITY_TYPE.CONTRATO,
    executionMode: 'server_only',
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const res = await fetchImpl(TCE_PI_CONTRACTS_CONFIG.swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PI MURALCON indisponível (${res.status})`, res);
      }
      const json = await res.json();
      return {
        ok: Boolean(json?.paths && Object.keys(json.paths).length > 0),
        status: res.status,
        latencyMs: Date.now() - startedAt,
        version: json?.info?.version || '3.0.1'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const lookbackDays = Math.max(1, Number(ctx.lookbackDays ?? 30));
      const defaultFrom = new Date(now.getTime() - lookbackDays * 86400000);
      const dtAlteracao = formatIsoDateYmd(ctx.dtAlteracao || parsed.dtAlteracao || defaultFrom);
      const status = String(ctx.status || parsed.status || 'em_vigencia').trim();
      const esfera = String(ctx.esfera || parsed.esfera || 'todas').trim();
      const offset = Math.max(0, Number(ctx.offset ?? parsed.offset ?? 0));
      const limit = Math.min(100, Math.max(1, Number(ctx.limit ?? 100)));

      const onlyFutureVigencia = ctx.onlyFutureVigencia !== false;
      const horizonDays = Number(ctx.horizonDays ?? 365);
      const todayIso = formatIsoDateYmd(now);
      const horizonIso =
        Number.isFinite(horizonDays) && horizonDays > 0
          ? formatIsoDateYmd(new Date(now.getTime() + horizonDays * 86400000))
          : null;

      const params = new URLSearchParams({
        expand: 'true',
        status,
        esfera,
        dtAlteracao,
        offset: String(offset),
        limit: String(limit)
      });
      if (ctx.idug) params.set('idug', String(ctx.idug).trim());
      if (ctx.codibge) params.set('codibge', String(ctx.codibge).trim());
      if (ctx.vigencia) params.set('vigencia', String(ctx.vigencia).trim());

      const url = `${baseUrl}${TCE_PI_CONTRACTS_CONFIG.contractsPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dtAlteracao, status, esfera, offset, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem contratos TCE-PI para o período.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PI MURALCON retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawItems = Array.isArray(json?.items) ? json.items : [];
      const totalSize = Number(json?.size ?? rawItems.length);
      const items = [];
      let rejectedCount = 0;

      for (const row of rawItems) {
        const norm = normalize(row);
        if (!norm) {
          rejectedCount += 1;
          continue;
        }
        if (onlyFutureVigencia) {
          if (!norm.endDate || norm.endDate < todayIso) continue;
          if (horizonIso && norm.endDate > horizonIso) continue;
        }
        items.push(norm);
      }

      const nextOffset = offset + rawItems.length;
      const hasMore = rawItems.length > 0 && nextOffset < totalSize && Boolean(json?.next);

      return {
        items,
        nextCursor: JSON.stringify({
          dtAlteracao,
          status,
          esfera,
          offset: hasMore ? nextOffset : 0,
          hasMore
        }),
        warnings: items.flatMap((i) => i.warnings || []),
        stats: { totalRead: rawItems.length, rejectedCount },
        meta: { url, httpStatus: res.status, totalRegistros: totalSize }
      };
    },

    async fetchDetails(externalId) {
      return {
        externalId,
        sourceId: TCE_PI_CONTRACTS_CONFIG.sourceId,
        entityType: FUTURE_ENTITY_TYPE.CONTRATO
      };
    }
  };
}
