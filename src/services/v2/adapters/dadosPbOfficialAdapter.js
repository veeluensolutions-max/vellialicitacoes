/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL DADOS ABERTOS PARAÍBA / CODATA
 * Documentação oficial Swagger 2.0 (v2.0.0, 39 rotas) validada ao vivo em 2026-12-07:
 * - Swagger UI:   https://api.dados.pb.gov.br/swagger/
 * - Swagger JSON: https://api.dados.pb.gov.br/api/v1/swagger.json
 * - Contratações: GET /api/v1/compras/contratacoes (ano*, orgao, objeto, modalidade, situacao, page, per_page)
 * - Itens:        GET /api/v1/compras/itens_contratacoes (ano*, nuProcesso, descricao, page, per_page)
 * - Contratos:    GET /api/v1/compras/contratos (anoInicioVigencia*, nomeOrgao, municipio, page, per_page)
 * - Atas (ARP):   GET /api/v1/compras/ata_registro_preco (ano*, mes, nomeOrgao, situacao, page, per_page)
 * - PCA:          GET /api/v1/compras/plano_anual_contratacao (ano*, cnpjOrgao, nomeOrgao, categoriaItem, page, per_page)
 *
 * IMPORTANTE (verificado ao vivo em 2026-12-07):
 * - api.dados.pb.gov.br NÃO envia Access-Control-Allow-Origin -> execução estritamente server_only.
 * - Filtros sem resultado retornam HTTP 404 com payload JSON (ProblemDetails), tratado como lista vazia.
 * - Quando urlPncp está presente, gera idPncp no padrão oficial (<cnpj>-1-<seq6>/<ano>) para deduplicação 1:1 com PNCP.
 * - ~41% das contratações (incl. estatais Lei 13.303 como Porto de Cabedelo / DOCAS) não possuem urlPncp (cobertura nova!).
 */

import {
  buildCanonicalKey,
  normalizeDigits,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const DADOS_PB_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-portal-estadual-pb',
  baseUrl: 'https://api.dados.pb.gov.br/api/v1',
  swaggerUrl: 'https://api.dados.pb.gov.br/api/v1/swagger.json',
  swaggerUiUrl: 'https://api.dados.pb.gov.br/swagger/',
  portalUrl: 'https://centraldecompras.pb.gov.br/',
  contratacoesPath: '/compras/contratacoes',
  itensPath: '/compras/itens_contratacoes',
  contratosPath: '/compras/contratos',
  atasPath: '/compras/ata_registro_preco',
  pcaPath: '/compras/plano_anual_contratacao',
  executionMode: 'server_only',
  corsAllowed: false,
  maxPageSize: 100
});

export const DADOS_PB_DEFAULT_SEARCH_TERMS = Object.freeze([
  'esgoto',
  'saneamento',
  'efluente',
  'ambiental',
  'residuo',
  'hidrojateamento',
  'ruido',
  'caldeira'
]);

export const DADOS_PB_STRATEGIC_ORGS = Object.freeze([
  'DOCAS',
  'AGUA',
  'MEIO AMBIENTE',
  'CAGEPA'
]);

function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function formatCurrencyBrl(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) return null;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
}

function sanitizeHttpUrl(rawUrl) {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function buildHttpError(status, message, response) {
  const err = new Error(message);
  err.status = status;
  err.headers = {
    'retry-after': response?.headers?.get?.('retry-after') || null
  };
  err.retryable = status === 429 || status === 408 || (status >= 500 && status <= 599);
  return err;
}

function parseCursor(cursorIn) {
  if (!cursorIn) return null;
  if (typeof cursorIn === 'object') return cursorIn;
  try {
    return JSON.parse(String(cursorIn));
  } catch {
    return null;
  }
}

/**
 * Detecta se um HTTP 404 da API CODATA/PB representa resultado vazio documentado (ProblemDetails JSON)
 * em vez de rota quebrada (HTML 404).
 */
export function isDadosPbEmptyNotFoundResponse(response) {
  if (!response || response.status !== 404) return false;
  const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
  return ct === '' || ct.includes('json');
}

/**
 * Extrai CNPJ, ano, sequencial e numeroControlePNCP canônico (<cnpj>-1-<seq6>/<ano>)
 * a partir do campo urlPncp devolvido pela API da Paraíba.
 * Ex.: "https://pncp.gov.br/app/editais/09186982000122/2026/17" -> "09186982000122-1-000017/2026"
 */
export function parsePncpEditaisUrl(urlPncp) {
  const safeUrl = sanitizeHttpUrl(urlPncp);
  if (!safeUrl) return null;
  const match = safeUrl.match(
    /^https?:\/\/(?:www\.)?pncp\.gov\.br\/app\/editais\/(\d{14})\/(\d{4})\/(\d+)(?:[/?#]|$)/i
  );
  if (!match) return null;
  const [, cnpj, ano, seqRaw] = match;
  const seqNum = String(Number(seqRaw));
  const seqPadded = seqNum.padStart(6, '0');
  return {
    cnpj,
    ano,
    sequencial: seqNum,
    idPncp: `${cnpj}-1-${seqPadded}/${ano}`,
    pncpUrl: `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seqNum}`
  };
}

/**
 * Faz parse seguro de campos JSON-stringificados da API PB (`documentos`, `aditivo`).
 */
export function parsePbJsonListField(rawField) {
  if (Array.isArray(rawField)) return rawField;
  if (typeof rawField !== 'string') return [];
  const trimmed = rawField.trim();
  if (!trimmed || trimmed === '[]') return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizePbDocuments(rawDocs) {
  return parsePbJsonListField(rawDocs)
    .map((doc) => {
      if (!doc || typeof doc !== 'object') return null;
      const url = sanitizeHttpUrl(doc.url);
      if (!url) return null;
      return {
        title: String(doc.documento || 'Documento oficial PB').trim(),
        status: String(doc.situacao || 'Ativo').trim(),
        updatedAt: parseToIsoTimestamp(doc.data_atualizacao),
        url
      };
    })
    .filter(Boolean);
}

function classifyPbKind(raw) {
  const mod = String(raw?.modalidade || '').toLowerCase();
  if (mod.includes('dispensa')) return OPPORTUNITY_KIND.DISPENSA;
  if (mod.includes('cota')) return OPPORTUNITY_KIND.COTACAO;
  return OPPORTUNITY_KIND.EDITAL;
}

function resolvePbValue(raw) {
  const rawNum =
    typeof raw?.valorEstimado === 'number'
      ? raw.valorEstimado
      : Number(raw?.valorEstimado);
  const formatted = Number.isFinite(rawNum) && rawNum > 0 ? formatCurrencyBrl(rawNum) : null;
  if (formatted) {
    return {
      valueStatus: VALUE_STATUS.ESTIMADO,
      estimatedValueNumber: rawNum,
      estimatedValue: formatted
    };
  }
  return {
    valueStatus: VALUE_STATUS.NAO_INFORMADO,
    estimatedValueNumber: null,
    estimatedValue: 'Não informado no Compras PB'
  };
}

function compactRawPayload(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') return rawItem;
  const { documentos: _docs, participantes: _parts, ...rest } = rawItem;
  return {
    ...rest,
    documentosCount: parsePbJsonListField(rawItem.documentos).length
  };
}

/**
 * Cria instância do adaptador oficial Dados Abertos PB (CODATA) seguindo o contrato V2.
 */
export function createDadosPbOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || DADOS_PB_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');
  const swaggerUrl = options.swaggerUrl || DADOS_PB_OFFICIAL_CONFIG.swaggerUrl;

  function normalize(rawItem) {
    if (!rawItem || typeof rawItem !== 'object') return null;

    const objeto = String(rawItem.objeto || '').trim();
    const cadastroCge = String(rawItem.cadastroCge || '').trim();
    const numeroProcesso = String(rawItem.numeroProcesso || '').trim();
    const numeroLicitacao = String(rawItem.numeroLicitacao || '').trim();
    const externalId = cadastroCge || numeroProcesso || numeroLicitacao;
    if (!externalId || !objeto) return null;

    const pncpMeta = parsePncpEditaisUrl(rawItem.urlPncp);
    const idPncp = pncpMeta?.idPncp || null;
    const pncpUrl = pncpMeta?.pncpUrl || null;
    const clientCnpj = pncpMeta?.cnpj || normalizeDigits(rawItem.cnpjOrgao) || '';

    const contratacaoUrl = sanitizeHttpUrl(rawItem.urlContratacao);
    const editalUrl = sanitizeHttpUrl(rawItem.urlEdital);
    const officialUrl = contratacaoUrl || pncpUrl || editalUrl || DADOS_PB_OFFICIAL_CONFIG.portalUrl;

    const orgaoNome = String(rawItem.nomeOrgao || 'Órgão Estadual da Paraíba').trim();
    const valueInfo = resolvePbValue(rawItem);
    const docs = normalizePbDocuments(rawItem.documentos);
    const isSrp = String(rawItem.registroPreco || '').trim().toUpperCase() === 'S';
    const safeIdToken = externalId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    const normalized = {
      id: `PB-${safeIdToken}`,
      externalId,
      cadastroCge: cadastroCge || null,
      idPncp,
      sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
      kind: classifyPbKind(rawItem),
      number: numeroLicitacao || numeroProcesso || externalId,
      processNumber: numeroProcesso || null,
      portal: 'Compras PB',
      client: orgaoNome,
      clientCnpj,
      title: objeto.slice(0, 140),
      object: objeto,
      description: objeto,
      modality: String(rawItem.modalidade || 'Licitação Estadual').trim(),
      disputeMode: rawItem.tipoLicitacao ? String(rawItem.tipoLicitacao).trim() : null,
      judgmentCriteria: rawItem.criterioClassificacao ? String(rawItem.criterioClassificacao).trim() : null,
      legalBasis: rawItem.amparoLegal ? String(rawItem.amparoLegal).trim() : null,
      srp: isSrp,
      situation: String(rawItem.situacao || 'Publicada no Compras PB').trim(),
      publishDate: formatDateBrFromIso(rawItem.dataCriacao),
      endDate: formatDateBrFromIso(rawItem.dataAbertura),
      publishedAt: parseToIsoTimestamp(rawItem.dataCriacao),
      deadlineAt: parseToIsoTimestamp(rawItem.dataAbertura),
      state: 'PB',
      city: 'Paraíba',
      location: 'Paraíba - PB',
      esfera: 'E',
      isMunicipal: false,
      estimatedValueNumber: valueInfo.estimatedValueNumber,
      estimatedValue: valueInfo.estimatedValue,
      valueStatus: valueInfo.valueStatus,
      url: officialUrl,
      pncpUrl,
      editalUrl,
      hasPncpLink: Boolean(idPncp),
      attachments: docs,
      sourceOrigin: 'API Oficial Dados Abertos PB (CODATA)',
      rawPayload: compactRawPayload(rawItem)
    };

    // Com urlPncp -> canonicalKey = 'pncp:<cnpj>-1-<seq6>/<ano>' (dedup 1:1 com PNCP).
    // Sem urlPncp (~41%, ex.: estatais Lei 13.303) -> canonicalKey = 'org:<orgao>:pb:<ano>:<numero>'.
    normalized.canonicalKey = buildCanonicalKey(normalized);
    return normalized;
  }

  return {
    id: 'adapter-dados-pb-codata-v1',
    sourceId: DADOS_PB_OFFICIAL_CONFIG.sourceId,
    executionMode: DADOS_PB_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const response = await fetchImpl(swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Dados Abertos PB Swagger indisponível (${response.status})`,
          response
        );
      }
      const doc = await response.json();
      return {
        ok: Boolean(doc?.swagger || doc?.openapi),
        status: response.status,
        latencyMs: Date.now() - startedAt,
        version: doc?.info?.version || null,
        title: doc?.info?.title || 'Portal de Dados Abertos API (PB)'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsedCursor = parseCursor(cursorIn) || {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.ano ?? parsedCursor.ano ?? now.getUTCFullYear());
      const page = Math.max(1, Number(ctx.page ?? ctx.pagina ?? parsedCursor.page ?? 1));
      const perPage = Math.min(
        DADOS_PB_OFFICIAL_CONFIG.maxPageSize,
        Math.max(1, Number(ctx.perPage ?? ctx.per_page ?? ctx.tamanhoPagina ?? 50))
      );

      const params = new URLSearchParams({
        ano: String(ano),
        page: String(page),
        per_page: String(perPage)
      });

      if (ctx.orgao) params.set('orgao', String(ctx.orgao).trim());
      if (ctx.objeto) params.set('objeto', String(ctx.objeto).trim());
      if (ctx.modalidade) params.set('modalidade', String(ctx.modalidade).trim());
      if (ctx.situacao) params.set('situacao', String(ctx.situacao).trim());
      if (ctx.numeroProcesso) params.set('numeroProcesso', String(ctx.numeroProcesso).trim());
      if (ctx.numeroLicitacao) params.set('numeroLicitacao', String(ctx.numeroLicitacao).trim());
      if (ctx.cadastroCge) params.set('cadastroCge', String(ctx.cadastroCge).trim());

      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.contratacoesPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || isDadosPbEmptyNotFoundResponse(response)) {
        return {
          items: [],
          nextCursor: JSON.stringify({
            ano,
            page: 1,
            totalPaginas: 0,
            hasMore: false
          }),
          warnings: [`HTTP ${response.status}: sem contratações para o filtro consultado em Dados Abertos PB.`],
          stats: { totalRead: 0, rejectedCount: 0 },
          meta: { url, httpStatus: response.status, totalRegistros: 0 }
        };
      }

      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Dados Abertos PB retornou HTTP ${response.status}`,
          response
        );
      }

      const json = await response.json();
      const rawRows = Array.isArray(json?.dados) ? json.dados : [];
      const items = [];
      let rejectedCount = 0;

      for (const row of rawRows) {
        const norm = normalize(row);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const pag = json?.paginacao || {};
      const totalPaginas = Number(pag.total_paginas ?? (rawRows.length > 0 ? page : 0));
      const totalRegistros = Number(pag.total ?? rawRows.length);
      const hasMore = page < totalPaginas;

      return {
        items,
        nextCursor: JSON.stringify({
          ano,
          page: hasMore ? page + 1 : 1,
          totalPaginas,
          totalRegistros,
          hasMore
        }),
        warnings: [],
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: { url, httpStatus: response.status, totalRegistros, totalPaginas, page }
      };
    },

    async fetchDetails(externalId, ctx = {}) {
      const idToken = String(externalId || '').trim();
      if (!idToken) return null;
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.ano ?? now.getUTCFullYear());
      const params = new URLSearchParams({ ano: String(ano), page: '1', per_page: '1' });

      if (/^\d{2}-\d+-\d+$/.test(idToken)) {
        params.set('cadastroCge', idToken);
      } else {
        params.set('numeroProcesso', idToken);
      }

      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.contratacoesPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || isDadosPbEmptyNotFoundResponse(response)) {
        return null;
      }
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Dados Abertos PB detalhe retornou HTTP ${response.status}`,
          response
        );
      }

      const json = await response.json();
      const raw = Array.isArray(json?.dados) ? json.dados[0] : null;
      if (!raw) return null;
      return normalize(raw);
    },

    async fetchItems(numeroProcesso, ctx = {}) {
      const proc = String(numeroProcesso || '').trim();
      if (!proc) return [];
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const ano = Number(ctx.ano ?? now.getUTCFullYear());
      const page = Math.max(1, Number(ctx.page ?? 1));
      const perPage = Math.min(
        DADOS_PB_OFFICIAL_CONFIG.maxPageSize,
        Math.max(1, Number(ctx.perPage ?? 50))
      );

      const params = new URLSearchParams({
        ano: String(ano),
        nuProcesso: proc,
        page: String(page),
        per_page: String(perPage)
      });
      const url = `${baseUrl}${DADOS_PB_OFFICIAL_CONFIG.itensPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || isDadosPbEmptyNotFoundResponse(response)) return [];
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Dados Abertos PB itens retornou HTTP ${response.status}`,
          response
        );
      }
      const json = await response.json();
      return Array.isArray(json?.dados) ? json.dados : [];
    }
  };
}
