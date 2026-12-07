/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL COMPRAS.GOV.BR DADOS ABERTOS (FASE 2)
 * Documentação oficial validada em 2026-11-28:
 * - Swagger UI: https://dadosabertos.compras.gov.br/swagger-ui/index.html
 * - OpenAPI 3.1.0: https://dadosabertos.compras.gov.br/v3/api-docs
 * - Contratações Lei 14.133: GET /modulo-contratacoes/1_consultarContratacoes_PNCP_14133
 * - Detalhe por ID:          GET /modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id
 * - Itens por ID:            GET /modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id
 *
 * IMPORTANTE (restrição técnica verificada em 2026-11-28):
 * dadosabertos.compras.gov.br NÃO retorna Access-Control-Allow-Origin.
 * Portanto este adaptador é server-side (Node.js / GitHub Actions), nunca chamado direto do navegador.
 */

import {
  buildCanonicalKey,
  normalizeDigits,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const COMPRASGOV_SIASG_MODALIDADES = Object.freeze({
  CONCORRENCIA_ELETRONICA: 3, // Validado ao vivo em 2026-12-07 (Concorrência - Eletrônica)
  PREGAO_ELETRONICO: 5,       // Validado ao vivo em 2026-12-07 (Pregão - Eletrônico)
  DISPENSA: 6,                // Validado ao vivo em 2026-12-07 (Dispensa)
  INEXIGIBILIDADE: 7          // Validado ao vivo em 2026-12-07 (Inexigibilidade)
});

export const COMPRASGOV_DEFAULT_ACTIVE_MODALIDADES = Object.freeze([
  COMPRASGOV_SIASG_MODALIDADES.PREGAO_ELETRONICO,
  COMPRASGOV_SIASG_MODALIDADES.CONCORRENCIA_ELETRONICA,
  COMPRASGOV_SIASG_MODALIDADES.DISPENSA
]);

export const COMPRASGOV_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-comprasgov',
  baseUrl: 'https://dadosabertos.compras.gov.br',
  openApiUrl: 'https://dadosabertos.compras.gov.br/v3/api-docs',
  swaggerUrl: 'https://dadosabertos.compras.gov.br/swagger-ui/index.html',
  listPath: '/modulo-contratacoes/1_consultarContratacoes_PNCP_14133',
  detailByIdPath: '/modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id',
  itemsByIdPath: '/modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id',
  arpEndDatePath: '/modulo-arp/1.2_consultarARP_FimVigencia',
  contractsEndDatePath: '/modulo-contratos/1.2_consultarContratos_FimVigencia',
  pgcByOrgPath: '/modulo-pgc/1_consultarPgcDetalhe',
  pgcByCatalogPath: '/modulo-pgc/2_consultarPgcDetalheCatalogo',
  executionMode: 'server_only',
  corsAllowed: false,
  maxPageSize: 500
});

export function formatIsoDateYmd(dateInput) {
  if (!dateInput) {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(dateInput).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return formatIsoDateYmd(new Date());
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function formatCurrencyBrl(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) return null;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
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

function classifyKind(raw) {
  const name = String(raw?.modalidadeNome || '').toLowerCase();
  if (name) {
    if (name.includes('dispensa')) return OPPORTUNITY_KIND.DISPENSA;
    if (name.includes('preg') || name.includes('concorr') || name.includes('leil') || name.includes('diálogo')) {
      return OPPORTUNITY_KIND.EDITAL;
    }
  }
  const pncpCode = Number(raw?.modalidadeIdPncp);
  const siasgCode = Number(raw?.codigoModalidade);
  if (pncpCode === 8 || siasgCode === COMPRASGOV_SIASG_MODALIDADES.DISPENSA) {
    return OPPORTUNITY_KIND.DISPENSA;
  }
  return OPPORTUNITY_KIND.EDITAL;
}

function resolveValueAndStatus(raw) {
  const sigCode = raw?.orcamentoSigilosoCodigo;
  const sigDesc = String(raw?.orcamentoSigilosoDescricao || '').toLowerCase();
  const isSigiloso =
    sigCode === 1 ||
    sigCode === '1' ||
    (sigDesc.includes('sigiloso') && !sigDesc.includes('não sigiloso') && !sigDesc.includes('nao sigiloso'));

  if (isSigiloso) {
    return {
      valueStatus: VALUE_STATUS.SIGILOSO,
      estimatedValueNumber: null,
      estimatedValue: 'Orçamento Sigiloso'
    };
  }

  const rawNum = typeof raw?.valorTotalEstimado === 'number' ? raw.valorTotalEstimado : null;
  const formatted = formatCurrencyBrl(rawNum);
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
    estimatedValue: 'Não informado no Compras.gov.br'
  };
}

/**
 * Cria instância do adaptador oficial Compras.gov.br Dados Abertos seguindo o contrato V2.
 */
export function createComprasGovOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = options.baseUrl || COMPRASGOV_OFFICIAL_CONFIG.baseUrl;
  const openApiUrl = options.openApiUrl || COMPRASGOV_OFFICIAL_CONFIG.openApiUrl;

  function normalize(rawItem) {
    if (!rawItem || typeof rawItem !== 'object') return null;
    if (rawItem.contratacaoExcluida === true) return null;

    const idCompra = String(rawItem.idCompra || '').trim();
    const idPncp = String(rawItem.numeroControlePNCP || '').trim() || null;
    const objeto = String(rawItem.objetoCompra || '').trim();
    if ((!idCompra && !idPncp) || !objeto) return null;

    const cnpj = normalizeDigits(rawItem.orgaoEntidadeCnpj);
    const ano = String(rawItem.anoCompraPncp || '');
    const seq = String(rawItem.sequencialCompraPncp || '');
    const uf = String(rawItem.unidadeOrgaoUfSigla || 'BR').toUpperCase().slice(0, 2);
    const city = String(rawItem.unidadeOrgaoMunicipioNome || '').trim() || 'Nacional';
    const orgaoNome = String(rawItem.orgaoEntidadeRazaoSocial || 'Órgão Público Compras.gov.br').trim();
    const pncpUrl =
      cnpj && ano && seq
        ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`
        : 'https://pncp.gov.br/app/editais';

    const valueInfo = resolveValueAndStatus(rawItem);

    const normalized = {
      id: idCompra ? `CGOV-${idCompra}` : `CGOV-${idPncp.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      externalId: idCompra || idPncp,
      idCompra: idCompra || null,
      idPncp,
      sourceId: COMPRASGOV_OFFICIAL_CONFIG.sourceId,
      kind: classifyKind(rawItem),
      number: rawItem.numeroCompra ? `${rawItem.numeroCompra}/${ano}` : idCompra || idPncp,
      processNumber: rawItem.processo || null,
      uasg: rawItem.unidadeOrgaoCodigoUnidade || null,
      portal: 'Compras.gov.br',
      client: orgaoNome,
      clientCnpj: cnpj,
      title: objeto.slice(0, 140),
      object: objeto,
      description: rawItem.informacaoComplementar
        ? `${objeto}\n\n${rawItem.informacaoComplementar}`
        : objeto,
      modality: rawItem.modalidadeNome || 'Pregão Eletrônico',
      disputeMode: rawItem.modoDisputaNomePncp || null,
      legalBasis: rawItem.amparoLegalNome || null,
      srp: Boolean(rawItem.srp),
      situation: rawItem.situacaoCompraNomePncp || 'Publicada no Compras.gov.br',
      publishDate: formatDateBrFromIso(rawItem.dataPublicacaoPncp),
      endDate: formatDateBrFromIso(rawItem.dataEncerramentoPropostaPncp),
      publishedAt: parseToIsoTimestamp(rawItem.dataPublicacaoPncp),
      deadlineAt: parseToIsoTimestamp(rawItem.dataEncerramentoPropostaPncp),
      state: uf,
      city,
      location: `${city} - ${uf}`,
      esfera: String(rawItem.orgaoEntidadeEsferaId || 'F'),
      isMunicipal: String(rawItem.orgaoEntidadeEsferaId || '').toUpperCase() === 'M',
      estimatedValueNumber: valueInfo.estimatedValueNumber,
      estimatedValue: valueInfo.estimatedValue,
      valueStatus: valueInfo.valueStatus,
      url: pncpUrl,
      pncpUrl,
      sourceOrigin: 'API Oficial Compras.gov.br Dados Abertos',
      rawPayload: rawItem
    };

    // Quando possui numeroControlePNCP, buildCanonicalKey gera 'pncp:<id>', permitindo deduplicação exata 1:1 com PNCP!
    normalized.canonicalKey = buildCanonicalKey(normalized);
    return normalized;
  }

  return {
    id: 'adapter-comprasgov-dados-abertos-v1',
    sourceId: COMPRASGOV_OFFICIAL_CONFIG.sourceId,
    executionMode: COMPRASGOV_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const response = await fetchImpl(openApiUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Compras.gov.br OpenAPI indisponível (${response.status})`,
          response
        );
      }
      const doc = await response.json();
      return {
        ok: Boolean(doc?.openapi),
        status: response.status,
        latencyMs: Date.now() - startedAt,
        version: doc?.info?.version || null,
        title: doc?.info?.title || 'API Compras.gov.br'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsedCursor = parseCursor(cursorIn) || {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const overlapDays = Math.max(0, Number(ctx.overlapDays ?? 0));
      const lookbackDays = Number(ctx.lookbackDays) || 3;
      const dataPublicacaoPncpFinal = formatIsoDateYmd(
        ctx.dataPublicacaoPncpFinal || parsedCursor.dataPublicacaoPncpFinal || now
      );
      const startDate = new Date(now.getTime() - (lookbackDays + overlapDays) * 86400000);
      const dataPublicacaoPncpInicial = formatIsoDateYmd(
        ctx.dataPublicacaoPncpInicial || parsedCursor.dataPublicacaoPncpInicial || startDate
      );
      const codigoModalidade = Number(ctx.codigoModalidade ?? parsedCursor.codigoModalidade ?? 6);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsedCursor.pagina ?? 1));
      const tamanhoPagina = Math.min(
        COMPRASGOV_OFFICIAL_CONFIG.maxPageSize,
        Math.max(10, Number(ctx.tamanhoPagina ?? 10))
      );

      const params = new URLSearchParams({
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina),
        dataPublicacaoPncpInicial,
        dataPublicacaoPncpFinal,
        codigoModalidade: String(codigoModalidade)
      });

      if (ctx.uf) params.set('unidadeOrgaoUfSigla', String(ctx.uf).toUpperCase());
      if (ctx.cnpj) params.set('orgaoEntidadeCnpj', normalizeDigits(ctx.cnpj));
      if (ctx.codigoOrgao) params.set('codigoOrgao', String(ctx.codigoOrgao).trim());
      if (ctx.objetoCompra) params.set('objetoCompra', String(ctx.objetoCompra).trim());
      if (typeof ctx.contratacaoExcluida === 'boolean') {
        params.set('contratacaoExcluida', String(ctx.contratacaoExcluida));
      }

      const url = `${baseUrl}${COMPRASGOV_OFFICIAL_CONFIG.listPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204) {
        const nextCursor = JSON.stringify({
          dataPublicacaoPncpInicial,
          dataPublicacaoPncpFinal,
          codigoModalidade,
          pagina: 1,
          hasMore: false
        });
        return {
          items: [],
          nextCursor,
          warnings: ['HTTP 204 No Content: sem registros para o filtro consultado.'],
          stats: { totalRead: 0, rejectedCount: 0 },
          meta: { url, httpStatus: 204, totalRegistros: 0, totalPaginas: 0, paginasRestantes: 0 }
        };
      }

      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Compras.gov.br Dados Abertos retornou HTTP ${response.status} em ${url}`,
          response
        );
      }

      const payload = await response.json();
      const rawItems = Array.isArray(payload?.resultado) ? payload.resultado : [];
      const normalizedItems = [];
      let rejectedCount = 0;

      for (const raw of rawItems) {
        const norm = normalize(raw);
        if (norm) {
          normalizedItems.push(norm);
        } else {
          rejectedCount += 1;
        }
      }

      const paginasRestantes = Number(payload?.paginasRestantes ?? 0);
      const hasMore = paginasRestantes > 0;
      const nextCursor = JSON.stringify({
        dataPublicacaoPncpInicial,
        dataPublicacaoPncpFinal,
        codigoModalidade,
        pagina: hasMore ? pagina + 1 : 1,
        totalPaginas: Number(payload?.totalPaginas ?? 0),
        paginasRestantes,
        hasMore
      });

      return {
        items: normalizedItems,
        nextCursor,
        warnings: [],
        stats: {
          totalRead: rawItems.length,
          rejectedCount
        },
        meta: {
          url,
          httpStatus: response.status,
          totalRegistros: Number(payload?.totalRegistros ?? rawItems.length),
          totalPaginas: Number(payload?.totalPaginas ?? 1),
          paginasRestantes
        }
      };
    },

    async fetchDetails(idCompra, ctx = {}) {
      const code = String(idCompra || '').trim();
      if (!code) throw new Error('idCompra obrigatório para consulta de detalhes no Compras.gov.br.');

      const params = new URLSearchParams({ tipo: 'idCompra', codigo: code });
      const url = `${baseUrl}${COMPRASGOV_OFFICIAL_CONFIG.detailByIdPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || response.status === 404) return null;
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Compras.gov.br detalhe retornou HTTP ${response.status}`,
          response
        );
      }

      const payload = await response.json();
      const first = Array.isArray(payload?.resultado) ? payload.resultado[0] : null;
      if (!first) return null;
      const normalized = normalize(first);
      if (normalized && ctx.includeItems) {
        try {
          normalized.items = await this.listItems(code, ctx);
        } catch {
          normalized.items = [];
        }
      }
      return normalized;
    },

    async listItems(idCompra, ctx = {}) {
      const code = String(idCompra || '').trim();
      if (!code) throw new Error('idCompra obrigatório para listar itens no Compras.gov.br.');

      const params = new URLSearchParams({ tipo: 'idCompra', codigo: code });
      const url = `${baseUrl}${COMPRASGOV_OFFICIAL_CONFIG.itemsByIdPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || response.status === 404) return [];
      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `Compras.gov.br itens retornou HTTP ${response.status}`,
          response
        );
      }

      const payload = await response.json();
      return Array.isArray(payload?.resultado) ? payload.resultado : [];
    }
  };
}

export const comprasGovOfficialAdapter = createComprasGovOfficialAdapter();
export default comprasGovOfficialAdapter;
