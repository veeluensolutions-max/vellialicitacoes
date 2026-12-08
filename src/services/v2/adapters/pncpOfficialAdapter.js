/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL PNCP CONSULTA V1 (FASE 2)
 * Documentação oficial validada em 2026-11-28:
 * - Swagger UI: https://pncp.gov.br/api/consulta/swagger-ui/index.html
 * - OpenAPI 3.1.0: https://pncp.gov.br/api/consulta/v3/api-docs
 * - Contratações por publicação: GET https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao
 * - Arquivos/anexos do edital:   GET https://pncp.gov.br/api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/arquivos
 *
 * Sem dados fictícios: trata 204 No Content como página vazia válida e nunca inventa valores.
 */

import {
  buildCanonicalKey,
  normalizeDigits,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const PNCP_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-pncp',
  consultaBaseUrl: 'https://pncp.gov.br/api/consulta/v1',
  arquivosBaseUrl: 'https://pncp.gov.br/api/pncp/v1',
  openApiUrl: 'https://pncp.gov.br/api/consulta/v3/api-docs',
  swaggerUrl: 'https://pncp.gov.br/api/consulta/swagger-ui/index.html',
  executionMode: 'browser_and_server',
  corsAllowed: true,
  maxPageSize: 50
});

export function formatPncpYmd(dateInput) {
  if (!dateInput) {
    const d = new Date();
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(dateInput).trim();
  if (/^\d{8}$/.test(s)) return s;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}${iso[2]}${iso[3]}`;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return formatPncpYmd(new Date());
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function formatCurrencyBrl(num) {
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) return null;
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
}

export function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function classifyPncpKind(raw) {
  const modId = Number(raw?.modalidadeId);
  const modNome = String(raw?.modalidadeNome || '').toLowerCase();
  if (modId === 8 || modNome.includes('dispensa')) return OPPORTUNITY_KIND.DISPENSA;
  return OPPORTUNITY_KIND.EDITAL;
}

function classifyPncpPortal(raw) {
  const link = String(raw?.linkSistemaOrigem || '').toLowerCase();
  const orgao = String(raw?.orgaoEntidade?.razaoSocial || '').toUpperCase();
  if (link.includes('comprasnet.ba')) return 'Comprasnet.BA';
  if (link.includes('comprasnet.se')) return 'ComprasNet.SE';
  if (link.includes('comprasnet') || link.includes('compras.gov') || link.includes('cnetmobile')) {
    return 'Compras.gov.br';
  }
  if (link.includes('portaldecompraspublicas')) return 'Portal de Compras Públicas';
  if (link.includes('bll')) return 'BLL Compras';
  if (link.includes('bnc')) return 'BNC Compras';
  if (link.includes('licitanet')) return 'Licitanet';
  if (link.includes('licitardigital')) return 'Licitar Digital';
  if (link.includes('licitacoes-e')) return 'Licitações-e (BB)';
  if (link.includes('peintegrado')) return 'PE-Integrado';
  if (link.includes('bbmnet')) return 'BBMNET';
  if (link.includes('comprasbr')) return 'Compras BR';
  if (link.includes('licitamaisbrasil')) return 'Licita Mais Brasil';
  if (link.includes('pregaobanrisul')) return 'Pregão Banrisul';
  if (link.includes('m2atecnologia')) return 'M2A Compras';
  if (link.includes('licitacoes.caixa')) return 'Licitações Caixa';
  if (link.includes('compras.rn.gov.br')) return 'Compras RN';
  if (link.includes('ce.gov.br')) return 'ComprasCE';
  if (link.includes('compras.ma.gov.br')) return 'Compras MA';
  if (link.includes('petronect') || orgao.includes('PETROBRAS') || orgao.includes('TRANSPETRO')) {
    return 'Petronect';
  }
  return 'PNCP';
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

export function parsePncpCursor(cursorInput) {
  if (!cursorInput) return null;
  if (typeof cursorInput === 'object') return cursorInput;
  try {
    return JSON.parse(String(cursorInput));
  } catch {
    return null;
  }
}

export function serializePncpCursor(cursorObj) {
  return JSON.stringify(cursorObj);
}

/**
 * Cria instância do adaptador oficial PNCP seguindo o contrato V2 (discover, fetchDetails, healthCheck).
 */
export function createPncpOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const consultaBaseUrl = options.consultaBaseUrl || PNCP_OFFICIAL_CONFIG.consultaBaseUrl;
  const arquivosBaseUrl = options.arquivosBaseUrl || PNCP_OFFICIAL_CONFIG.arquivosBaseUrl;
  const openApiUrl = options.openApiUrl || PNCP_OFFICIAL_CONFIG.openApiUrl;

  function normalize(rawItem) {
    if (!rawItem || typeof rawItem !== 'object') return null;

    const cnpj = normalizeDigits(rawItem.orgaoEntidade?.cnpj);
    const ano = String(rawItem.anoCompra || '');
    const seq = String(rawItem.sequencialCompra || '');
    const idPncp = String(rawItem.numeroControlePNCP || '').trim() || (cnpj && ano && seq ? `${cnpj}-1-${seq}/${ano}` : '');
    const objeto = String(rawItem.objetoCompra || '').trim();
    if (!idPncp || !objeto) return null;

    const uf = String(rawItem.unidadeOrgao?.ufSigla || rawItem.orgaoEntidade?.ufSigla || 'BR').toUpperCase().slice(0, 2);
    const city = String(rawItem.unidadeOrgao?.municipioNome || '').trim() || 'Nacional';
    const orgaoNome = String(rawItem.orgaoEntidade?.razaoSocial || 'Órgão Público').trim();
    const pncpUrl = cnpj && ano && seq ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}` : 'https://pncp.gov.br/app/editais';
    const officialUrl =
      rawItem.linkSistemaOrigem && String(rawItem.linkSistemaOrigem).startsWith('http')
        ? String(rawItem.linkSistemaOrigem).trim()
        : pncpUrl;

    const rawValue = typeof rawItem.valorTotalEstimado === 'number' ? rawItem.valorTotalEstimado : null;
    const formattedValue = formatCurrencyBrl(rawValue);
    const valueStatus = formattedValue ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO;

    const normalized = {
      id: `PNCP-${idPncp.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      externalId: idPncp,
      idPncp,
      sourceId: PNCP_OFFICIAL_CONFIG.sourceId,
      kind: classifyPncpKind(rawItem),
      number: rawItem.numeroCompra ? `${rawItem.numeroCompra}/${ano}` : idPncp,
      processNumber: rawItem.processo || null,
      portal: classifyPncpPortal(rawItem),
      client: orgaoNome,
      clientCnpj: cnpj,
      title: objeto.slice(0, 140),
      object: objeto,
      description: rawItem.informacaoComplementar
        ? `${objeto}\n\n${rawItem.informacaoComplementar}`
        : objeto,
      modality: rawItem.modalidadeNome || 'Pregão Eletrônico',
      disputeMode: rawItem.modoDisputaNome || null,
      legalBasis: rawItem.amparoLegal?.nome || null,
      srp: Boolean(rawItem.srp),
      situation: rawItem.situacaoCompraNome || 'Divulgada no PNCP',
      publishDate: formatDateBrFromIso(rawItem.dataPublicacaoPncp),
      endDate: formatDateBrFromIso(rawItem.dataEncerramentoProposta),
      publishedAt: parseToIsoTimestamp(rawItem.dataPublicacaoPncp),
      deadlineAt: parseToIsoTimestamp(rawItem.dataEncerramentoProposta),
      state: uf,
      city,
      location: `${city} - ${uf}`,
      esfera: String(rawItem.orgaoEntidade?.esferaId || ''),
      isMunicipal: String(rawItem.orgaoEntidade?.esferaId || '').toUpperCase() === 'M',
      estimatedValueNumber: rawValue,
      estimatedValue: formattedValue || 'Não informado no PNCP',
      valueStatus,
      url: officialUrl,
      pncpUrl,
      sourceOrigin: 'API Oficial PNCP Consulta v1',
      rawPayload: rawItem
    };

    normalized.canonicalKey = buildCanonicalKey(normalized);
    return normalized;
  }

  return {
    id: 'adapter-pncp-official-v1',
    sourceId: PNCP_OFFICIAL_CONFIG.sourceId,
    executionMode: PNCP_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const signal =
        ctx.signal || (fetchImpl === globalThis.fetch ? AbortSignal.timeout(ctx.timeoutMs || 20000) : undefined);
      const response = await fetchImpl(openApiUrl, {
        method: 'GET',
        signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        throw buildHttpError(response.status, `PNCP OpenAPI indisponível (${response.status})`, response);
      }
      const doc = await response.json();
      return {
        ok: Boolean(doc?.openapi),
        status: response.status,
        latencyMs: Date.now() - startedAt,
        version: doc?.info?.version || null,
        title: doc?.info?.title || 'API PNCP CONSULTA'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsedCursor = parsePncpCursor(cursorIn) || {};
      const endpointMode = ctx.endpointMode === 'proposta' || parsedCursor.endpointMode === 'proposta'
        ? 'proposta'
        : 'publicacao';
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const overlapDays = Math.max(0, Number(ctx.overlapDays ?? 0));
      const lookbackDays = Number(ctx.lookbackDays) || 3;
      const defaultEnd = formatPncpYmd(ctx.dataFinal || parsedCursor.dataFinal || now);
      const defaultStartDate = new Date(now.getTime() - (lookbackDays + overlapDays) * 86400000);
      const dataInicial = formatPncpYmd(ctx.dataInicial || parsedCursor.dataInicial || defaultStartDate);
      const dataFinal = defaultEnd;
      const modalidade = Number(ctx.codigoModalidadeContratacao ?? parsedCursor.modalidade ?? 6);
      const pagina = Math.max(1, Number(ctx.pagina ?? parsedCursor.pagina ?? 1));
      const tamanhoPagina = Math.min(
        PNCP_OFFICIAL_CONFIG.maxPageSize,
        Math.max(10, Number(ctx.tamanhoPagina ?? 10))
      );

      const params = new URLSearchParams({
        dataFinal,
        codigoModalidadeContratacao: String(modalidade),
        pagina: String(pagina),
        tamanhoPagina: String(tamanhoPagina)
      });

      if (endpointMode === 'publicacao') {
        params.set('dataInicial', dataInicial);
      }

      if (ctx.uf) params.set('uf', String(ctx.uf).toUpperCase());
      if (ctx.cnpj) params.set('cnpj', normalizeDigits(ctx.cnpj));

      const route = endpointMode === 'proposta' ? 'contratacoes/proposta' : 'contratacoes/publicacao';
      const url = `${consultaBaseUrl}/${route}?${params.toString()}`;
      const signal =
        ctx.signal || (fetchImpl === globalThis.fetch ? AbortSignal.timeout(ctx.timeoutMs || 20000) : undefined);
      const response = await fetchImpl(url, {
        method: 'GET',
        signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204) {
        const nextCursor = serializePncpCursor({
          endpointMode,
          dataInicial,
          dataFinal,
          modalidade,
          pagina: 1,
          hasMore: false
        });
        return {
          items: [],
          nextCursor,
          warnings: ['HTTP 204 No Content: nenhum registro para a janela/filtro consultado.'],
          stats: { totalRead: 0, rejectedCount: 0 },
          meta: { url, endpointMode, httpStatus: 204, totalRegistros: 0, totalPaginas: 0, paginasRestantes: 0 }
        };
      }

      if (!response.ok) {
        throw buildHttpError(
          response.status,
          `PNCP Consulta v1 retornou HTTP ${response.status} em ${url}`,
          response
        );
      }

      const payload = await response.json();
      const rawItems = Array.isArray(payload?.data) ? payload.data : [];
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
      const nextCursor = serializePncpCursor({
        endpointMode,
        dataInicial,
        dataFinal,
        modalidade,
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
          endpointMode,
          httpStatus: response.status,
          totalRegistros: Number(payload?.totalRegistros ?? rawItems.length),
          totalPaginas: Number(payload?.totalPaginas ?? 1),
          paginasRestantes
        }
      };
    },

    /**
     * Busca lista oficial de arquivos/anexos de uma contratação no PNCP v1.
     * Aceita objeto { cnpj, ano, sequencial } ou string numeroControlePNCP (ex.: 92854876000113-1-000093/2026).
     */
    async listAttachments(externalIdOrCoords, ctx = {}) {
      let cnpj = '';
      let ano = '';
      let seq = '';

      if (externalIdOrCoords && typeof externalIdOrCoords === 'object') {
        cnpj = normalizeDigits(externalIdOrCoords.cnpj || externalIdOrCoords.clientCnpj);
        ano = String(externalIdOrCoords.ano || externalIdOrCoords.anoCompra || '');
        seq = String(externalIdOrCoords.sequencial || externalIdOrCoords.sequencialCompra || '');
      } else {
        const match = String(externalIdOrCoords || '').match(/^(\d{14})-\d+-0*(\d+)\/(\d{4})$/);
        if (match) {
          cnpj = match[1];
          seq = match[2];
          ano = match[3];
        }
      }

      if (!cnpj || !ano || !seq) {
        throw new Error('Identificador PNCP inválido para consulta de anexos (esperado CNPJ-1-SEQ/ANO).');
      }

      const url = `${arquivosBaseUrl}/orgaos/${cnpj}/compras/${ano}/${seq}/arquivos`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204 || response.status === 404) {
        return [];
      }
      if (!response.ok) {
        throw buildHttpError(response.status, `PNCP Arquivos v1 retornou HTTP ${response.status}`, response);
      }

      const rows = await response.json();
      if (!Array.isArray(rows)) return [];

      return rows
        .filter((doc) => doc && doc.statusAtivo !== false && (doc.url || doc.uri))
        .map((doc) => ({
          sourceId: PNCP_OFFICIAL_CONFIG.sourceId,
          externalDocId: String(doc.sequencialDocumento ?? ''),
          title: doc.titulo || doc.tipoDocumentoNome || 'Anexo PNCP',
          docType: doc.tipoDocumentoNome || doc.tipoDocumentoDescricao || 'Documento',
          officialUrl: doc.url || doc.uri,
          publishedAt: parseToIsoTimestamp(doc.dataPublicacaoPncp)
        }));
    },

    /**
     * Consulta oficial da situação atual de uma contratação na fonte PNCP
     * (evita encerrar automaticamente editais ausentes de uma consulta paginada).
     */
    async verifyOpportunityStatus(externalIdOrCoords, ctx = {}) {
      let cnpj = '';
      let ano = '';
      let seq = '';
      if (externalIdOrCoords && typeof externalIdOrCoords === 'object') {
        cnpj = normalizeDigits(externalIdOrCoords.cnpj || externalIdOrCoords.clientCnpj);
        ano = String(externalIdOrCoords.ano || externalIdOrCoords.anoCompra || '');
        seq = String(externalIdOrCoords.sequencial || externalIdOrCoords.sequencialCompra || '');
      } else {
        const match = String(externalIdOrCoords || '').match(/^(\d{14})-\d+-0*(\d+)\/(\d{4})$/);
        if (match) {
          cnpj = match[1];
          seq = match[2];
          ano = match[3];
        }
      }
      if (!cnpj || !ano || !seq) {
        return { verified: false, reason: 'invalid_pncp_id' };
      }

      const url = `${consultaBaseUrl}/orgaos/${cnpj}/compras/${ano}/${seq}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 404 || response.status === 204) {
        return { verified: false, httpStatus: response.status, reason: 'not_found_mark_stale_only' };
      }
      if (!response.ok) {
        throw buildHttpError(response.status, `PNCP situação retornou HTTP ${response.status}`, response);
      }

      const raw = await response.json();
      const norm = normalize(raw);
      return {
        verified: true,
        httpStatus: response.status,
        situation: raw?.situacaoCompraNome || norm?.situation || null,
        deadlineAt: norm?.deadlineAt || null,
        canceled: /anulad|revogad|cancelad|suspens/i.test(String(raw?.situacaoCompraNome || '')),
        normalized: norm
      };
    },

    async fetchDetails(externalIdOrCoords, ctx = {}) {
      const attachments = await this.listAttachments(externalIdOrCoords, ctx);
      return {
        externalId: typeof externalIdOrCoords === 'string' ? externalIdOrCoords : null,
        sourceId: PNCP_OFFICIAL_CONFIG.sourceId,
        attachments
      };
    }
  };
}

export const pncpOfficialAdapter = createPncpOfficialAdapter();
export default pncpOfficialAdapter;
