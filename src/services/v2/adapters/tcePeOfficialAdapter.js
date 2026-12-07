/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL TCE-PE DADOS ABERTOS (RemessaTCEPE)
 * Documentação oficial validada ao vivo em 2026-12-07:
 * - Catálogo oficial:  https://sistemas.tcepe.tc.br/DadosAbertos/
 * - Processos:         GET /Remessa_ProcessoContratacao!json (anoContratacao, unidadeJurisdicionadaId, estagioId, dataPublicacao)
 * - Documentos/Edital: GET /Remessa_ProcessoContratacaoDocumento!json (processoContratacaoId)
 * - Orçamento/Itens:   GET /Remessa_ProcessoContratacaoOrcamento!json (processoContratacaoId)
 * - Contratos/ARPs:    GET /Remessa_InstrumentoJuridico!json (unidadeJurisdicionadaId, Ano, estagioInstrumentoJuridicoId)
 * - Unidades/CNPJs:    GET /UnidadesJurisdicionadas!json
 *
 * IMPORTANTE (verificado ao vivo em 2026-12-07):
 * - sistemas.tcepe.tc.br NÃO envia Access-Control-Allow-Origin -> execução estritamente server_only.
 * - O servidor Tomcat retorna Content-Type: application/json;charset=ISO-8859-1.
 *   A leitura decodifica bytes ISO-8859-1/Windows-1252 corretamente para preservar acentuação em PT-BR.
 * - Cobre estatais P1 sob Lei 13.303/2016 fora do PNCP (COMPESA, SUAPE, Copergás, Porto do Recife)
 *   + órgãos estaduais ambientais (CPRH, SEMAS, SRHS) + 185 municípios pernambucanos.
 */

import {
  buildCanonicalKey,
  normalizeDigits,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const TCE_PE_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-tce-pe',
  baseUrl: 'https://sistemas.tcepe.tc.br/DadosAbertos',
  docsUrl: 'https://sistemas.tcepe.tc.br/DadosAbertos/',
  processosPath: '/Remessa_ProcessoContratacao!json',
  processoHtmlPath: '/Remessa_ProcessoContratacao!htmlFormatado',
  documentosPath: '/Remessa_ProcessoContratacaoDocumento!json',
  orcamentoPath: '/Remessa_ProcessoContratacaoOrcamento!json',
  instrumentosPath: '/Remessa_InstrumentoJuridico!json',
  instrumentoHtmlPath: '/Remessa_InstrumentoJuridico!htmlFormatado',
  unidadesPath: '/UnidadesJurisdicionadas!json',
  healthPath: '/SituacaoLicitacao!json',
  openProcessStageId: 2, // "Em andamento" validado ao vivo em 2026-12-07
  openInstrumentStageId: 2, // "Em execução" validado ao vivo em 2026-12-07
  executionMode: 'server_only',
  corsAllowed: false
});

/**
 * Unidades Jurisdicionadas estratégicas de Pernambuco validadas ao vivo em UnidadesJurisdicionadas!json (2026-12-07).
 */
export const TCE_PE_STRATEGIC_UNITS = Object.freeze([
  { ujId: '802', codigoTce: '999026', cnpj: '09769035000164', name: 'COMPESA — Companhia Pernambucana de Saneamento', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: true },
  { ujId: '1041', codigoTce: '999265', cnpj: '11448933000162', name: 'SUAPE — Complexo Industrial Portuário', city: 'Ipojuca', esfera: 'E', priority: 'P1', estatal13303: true },
  { ujId: '801', codigoTce: '999025', cnpj: '41025313000181', name: 'Copergás — Companhia Pernambucana de Gás', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: true },
  { ujId: '809', codigoTce: '999033', cnpj: '04417870000111', name: 'Porto do Recife S.A.', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: true },
  { ujId: '849', codigoTce: '999073', cnpj: '06052204000152', name: 'CPRH — Agência Estadual de Meio Ambiente', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: false },
  { ujId: '1971', codigoTce: '999350', cnpj: '13471612000104', name: 'SEMAS — Sec. de Meio Ambiente e Sustentabilidade de PE', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: false },
  { ujId: '1979', codigoTce: '999357', cnpj: '08662837000108', name: 'SRHS — Sec. de Recursos Hídricos e Saneamento de PE', city: 'Recife', esfera: 'E', priority: 'P1', estatal13303: false },
  { ujId: '523', codigoTce: '120031', cnpj: '10565000000192', name: 'SESAN — Secretaria de Saneamento do Recife', city: 'Recife', esfera: 'M', priority: 'P1', estatal13303: false },
  { ujId: '1655', codigoTce: '120131', cnpj: '11497013000134', name: 'EMLURB — Autarquia de Manutenção e Limpeza Urbana do Recife', city: 'Recife', esfera: 'M', priority: 'P1', estatal13303: false },
  { ujId: '1659', codigoTce: '120135', cnpj: '07757763000120', name: 'FMSAN — Fundo Municipal de Saneamento do Recife', city: 'Recife', esfera: 'M', priority: 'P1', estatal13303: false },
  { ujId: '293', codigoTce: '074001', cnpj: '', name: 'Prefeitura Municipal de Ipojuca', city: 'Ipojuca', esfera: 'M', priority: 'P2', estatal13303: false },
  { ujId: '115', codigoTce: '030001', cnpj: '', name: 'Prefeitura Municipal do Cabo de Santo Agostinho', city: 'Cabo de Santo Agostinho', esfera: 'M', priority: 'P2', estatal13303: false },
  { ujId: '253', codigoTce: '064001', cnpj: '', name: 'Prefeitura Municipal de Goiana', city: 'Goiana', esfera: 'M', priority: 'P2', estatal13303: false },
  { ujId: '471', codigoTce: '115001', cnpj: '', name: 'Prefeitura Municipal de Petrolina', city: 'Petrolina', esfera: 'M', priority: 'P2', estatal13303: false },
  { ujId: '172', codigoTce: '043001', cnpj: '', name: 'Prefeitura Municipal de Caruaru', city: 'Caruaru', esfera: 'M', priority: 'P2', estatal13303: false }
]);

const STRATEGIC_BY_UJ_ID = new Map(TCE_PE_STRATEGIC_UNITS.map((u) => [String(u.ujId), u]));

export function lookupTcePeUnitMeta(ujId) {
  return STRATEGIC_BY_UJ_ID.get(String(ujId || '').trim()) || null;
}

/**
 * Decodifica texto de resposta do TCE-PE respeitando ISO-8859-1 / Windows-1252.
 * Evita corrupção de acentos (ex.: "ESTAÇÃO DE TRATAMENTO DE ESGOTO" -> "ESTAO") em servidores Tomcat 7.
 */
export async function decodeTcePeResponseText(response) {
  if (!response) return '';
  if (typeof response.arrayBuffer === 'function') {
    const buf = await response.arrayBuffer();
    const ct = String(response.headers?.get?.('content-type') || '').toLowerCase();
    const wantsLatin1 = /iso-8859-1|latin1|windows-1252|cp1252/.test(ct);
    if (wantsLatin1) {
      return new TextDecoder('windows-1252').decode(buf);
    }
    const utf8 = new TextDecoder('utf-8').decode(buf);
    return utf8.includes('\uFFFD') ? new TextDecoder('windows-1252').decode(buf) : utf8;
  }
  if (typeof response.text === 'function') {
    return await response.text();
  }
  if (typeof response.json === 'function') {
    const obj = await response.json();
    return JSON.stringify(obj ?? {});
  }
  return '';
}

export async function parseTcePeJsonResponse(response) {
  const text = await decodeTcePeResponseText(response);
  if (!text || !text.trim()) return null;
  return JSON.parse(text);
}

function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function formatIsoDateYmd(dateInput) {
  if (!dateInput) {
    const d = new Date();
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const s = String(dateInput).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return formatIsoDateYmd(new Date());
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function parsePositiveNumber(rawVal) {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 0) return rawVal;
  if (typeof rawVal === 'string' && rawVal.trim()) {
    const n = Number(rawVal.trim().replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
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
  err.headers = { 'retry-after': response?.headers?.get?.('retry-after') || null };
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

function classifyTcePeKind(raw) {
  const mod = String(raw?.modalidadeNome || '').toLowerCase();
  if (mod.includes('dispensa')) return OPPORTUNITY_KIND.DISPENSA;
  if (mod.includes('cota')) return OPPORTUNITY_KIND.COTACAO;
  return OPPORTUNITY_KIND.EDITAL;
}

function resolveTcePeValue(raw) {
  const sigFlag = raw?.orcamentoSigiloso;
  const isSigiloso =
    sigFlag === 1 ||
    sigFlag === '1' ||
    sigFlag === true ||
    String(sigFlag || '').trim().toLowerCase() === 'sim';
  if (isSigiloso) {
    return {
      valueStatus: VALUE_STATUS.SIGILOSO,
      estimatedValueNumber: null,
      estimatedValue: 'Orçamento Sigiloso'
    };
  }

  const num = parsePositiveNumber(raw?.valorGlobal);
  const formatted = formatCurrencyBrl(num);
  if (formatted) {
    return {
      valueStatus: VALUE_STATUS.ESTIMADO,
      estimatedValueNumber: num,
      estimatedValue: formatted
    };
  }

  return {
    valueStatus: VALUE_STATUS.NAO_INFORMADO,
    estimatedValueNumber: null,
    estimatedValue: 'Não informado no TCE-PE'
  };
}

function inferEsferaAndCity(orgName, unitMeta) {
  if (unitMeta) {
    return { esfera: unitMeta.esfera || 'E', city: unitMeta.city || 'Pernambuco' };
  }
  const upper = String(orgName || '').toUpperCase();
  const isMun =
    upper.includes('PREFEITURA') ||
    upper.includes('MUNICIPIO') ||
    upper.includes('MUNICÍPIO') ||
    upper.includes('CÂMARA MUNICIPAL') ||
    upper.includes('CAMARA MUNICIPAL') ||
    upper.includes('FUNDO MUNICIPAL') ||
    upper.includes('AUTARQUIA MUNICIPAL');
  const mCity = upper.match(/(?:PREFEITURA|MUNIC[IÍ]PIO|C[AÂ]MARA)\s+(?:MUNICIPAL\s+)?(?:DE|DO|DA)\s+([A-ZÀ-Ú\s'-]{3,40})/);
  const city = mCity ? mCity[1].trim() : 'Pernambuco';
  return { esfera: isMun ? 'M' : 'E', city };
}

/**
 * Cria instância do adaptador oficial TCE-PE (RemessaTCEPE) seguindo o contrato V2.
 */
export function createTcePeOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCE_PE_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(rawItem) {
    if (!rawItem || typeof rawItem !== 'object') return null;

    const procId = String(rawItem.processoContratacaoId || '').trim();
    const objeto = String(rawItem.objeto || '').trim();
    if (!procId || !objeto) return null;

    const ujId = String(rawItem.unidadeJurisdicionadaId || '').trim();
    const unitMeta = lookupTcePeUnitMeta(ujId);
    const orgName = String(
      rawItem.unidadeJurisdicionadaNome || unitMeta?.name || 'Órgão Público de Pernambuco'
    ).trim();
    const subUnitName = String(rawItem.subunidadeJurisdicionadaNome || '').trim();
    const client =
      subUnitName && !orgName.toLowerCase().includes(subUnitName.toLowerCase())
        ? `${orgName} — ${subUnitName}`
        : orgName;

    const { esfera, city } = inferEsferaAndCity(orgName, unitMeta);
    const clientCnpj = normalizeDigits(rawItem.cnpj || unitMeta?.cnpj || '');
    const ano = String(rawItem.anoModalidade || rawItem.anoContratacao || '').trim();
    const numMod = String(rawItem.numeroModalidade || '').trim();
    const numProc = String(rawItem.numeroContratacao || '').trim();
    const displayNumber = numMod && ano ? `${numMod}/${ano}` : numProc && ano ? `${numProc}/${ano}` : procId;

    const valueInfo = resolveTcePeValue(rawItem);
    const estagioNome = String(rawItem.estagioNome || 'Registrada no TCE-PE').trim();
    const isOpenStage =
      String(rawItem.estagioId || '') === String(TCE_PE_OFFICIAL_CONFIG.openProcessStageId) ||
      /andamento/i.test(estagioNome);
    const isSrp = /registro de pre[cç]o/i.test(objeto);
    const officialUrl = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.processoHtmlPath}?processoContratacaoId=${encodeURIComponent(procId)}`;

    const normalized = {
      id: `TCEPE-${procId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`,
      externalId: procId,
      processoContratacaoId: procId,
      unidadeJurisdicionadaId: ujId || null,
      unidadeJurisdicionadaCodigoTCE: rawItem.unidadeJurisdicionadaCodigoTCE || unitMeta?.codigoTce || null,
      idPncp: null,
      sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
      kind: classifyTcePeKind(rawItem),
      number: displayNumber,
      processNumber: numProc || null,
      portal: 'TCE-PE',
      client,
      clientCnpj,
      title: objeto.slice(0, 140),
      object: objeto,
      description: objeto,
      modality: String(rawItem.modalidadeNome || 'Licitação PE').trim(),
      nature: rawItem.naturezaNome ? String(rawItem.naturezaNome).trim() : null,
      legalBasis: rawItem.regramentoNome ? String(rawItem.regramentoNome).trim() : null,
      isEstatal13303: /13\.303/i.test(String(rawItem.regramentoNome || '')) || Boolean(unitMeta?.estatal13303),
      srp: isSrp,
      situation: estagioNome,
      isOpenStage,
      publishDate: formatDateBrFromIso(rawItem.dataPublicacao),
      endDate: formatDateBrFromIso(rawItem.dataSessaoAbertura),
      publishedAt: parseToIsoTimestamp(rawItem.dataPublicacao),
      deadlineAt: parseToIsoTimestamp(rawItem.dataSessaoAbertura),
      state: 'PE',
      city,
      location: `${city} - PE`,
      esfera,
      isMunicipal: esfera === 'M',
      estimatedValueNumber: valueInfo.estimatedValueNumber,
      estimatedValue: valueInfo.estimatedValue,
      valueStatus: valueInfo.valueStatus,
      url: officialUrl,
      pncpUrl: null,
      sourceOrigin: 'API Oficial TCE-PE Dados Abertos (RemessaTCEPE)',
      rawPayload: rawItem
    };

    normalized.canonicalKey = buildCanonicalKey(normalized);
    return normalized;
  }

  return {
    id: 'adapter-tce-pe-remessa-v1',
    sourceId: TCE_PE_OFFICIAL_CONFIG.sourceId,
    executionMode: TCE_PE_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const url = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.healthPath}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        throw buildHttpError(response.status, `TCE-PE Dados Abertos indisponível (${response.status})`, response);
      }
      const doc = await parseTcePeJsonResponse(response);
      return {
        ok: doc?.resposta?.status === 'OK',
        status: response.status,
        latencyMs: Date.now() - startedAt,
        version: 'RemessaTCEPE',
        title: 'API Dados Abertos TCE-PE'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsedCursor = parseCursor(cursorIn) || {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const anoContratacao = Number(ctx.anoContratacao ?? ctx.ano ?? parsedCursor.anoContratacao ?? now.getUTCFullYear());

      const params = new URLSearchParams({
        anoContratacao: String(anoContratacao)
      });

      const ujId = ctx.unidadeJurisdicionadaId ?? parsedCursor.unidadeJurisdicionadaId ?? null;
      const dataPub = ctx.dataPublicacao ?? parsedCursor.dataPublicacao ?? null;
      const estagioId = ctx.estagioId ?? parsedCursor.estagioId ?? null;

      if (ujId !== null && ujId !== undefined && String(ujId).trim()) {
        params.set('unidadeJurisdicionadaId', String(ujId).trim());
      }
      if (dataPub) {
        params.set('dataPublicacao', formatIsoDateYmd(dataPub));
      }
      if (estagioId !== null && estagioId !== undefined && String(estagioId).trim()) {
        params.set('estagioId', String(estagioId).trim());
      }
      if (ctx.modalidadeId) {
        params.set('modalidadeId', String(ctx.modalidadeId).trim());
      }
      if (ctx.regramentoId) {
        params.set('regramentoId', String(ctx.regramentoId).trim());
      }

      const url = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.processosPath}?${params.toString()}`;
      const response = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (response.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ anoContratacao, dataPublicacao: dataPub || null, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem processos TCE-PE no filtro consultado.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!response.ok) {
        throw buildHttpError(response.status, `TCE-PE Remessa_ProcessoContratacao retornou HTTP ${response.status}`, response);
      }

      const json = await parseTcePeJsonResponse(response);
      if (json?.resposta?.status && json.resposta.status !== 'OK') {
        throw new Error(`TCE-PE respondeu status não-OK: ${json.resposta.status}`);
      }

      const rawRows = Array.isArray(json?.resposta?.conteudo) ? json.resposta.conteudo : [];
      const items = [];
      let rejectedCount = 0;

      for (const row of rawRows) {
        const norm = normalize(row);
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      return {
        items,
        nextCursor: JSON.stringify({
          anoContratacao,
          unidadeJurisdicionadaId: ujId ? String(ujId) : null,
          dataPublicacao: dataPub ? formatIsoDateYmd(dataPub) : null,
          estagioId: estagioId !== null && estagioId !== undefined ? Number(estagioId) : null,
          hasMore: false
        }),
        warnings: [],
        stats: { totalRead: rawRows.length, rejectedCount },
        meta: {
          url,
          httpStatus: response.status,
          totalRegistros: Number(json?.resposta?.tamanhoResultado ?? rawRows.length)
        }
      };
    },

    async fetchDetails(processoContratacaoId, ctx = {}) {
      const procId = String(processoContratacaoId || '').trim();
      if (!procId) return null;

      const procUrl = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.processosPath}?processoContratacaoId=${encodeURIComponent(procId)}`;
      const docsUrl = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.documentosPath}?processoContratacaoId=${encodeURIComponent(procId)}`;

      const [procRes, docsRes] = await Promise.all([
        fetchImpl(procUrl, { method: 'GET', signal: ctx.signal, headers: { Accept: 'application/json' } }),
        fetchImpl(docsUrl, { method: 'GET', signal: ctx.signal, headers: { Accept: 'application/json' } })
      ]);

      if (!procRes.ok) {
        throw buildHttpError(procRes.status, `TCE-PE detalhe retornou HTTP ${procRes.status}`, procRes);
      }
      const procJson = await parseTcePeJsonResponse(procRes);
      const rawProc = Array.isArray(procJson?.resposta?.conteudo) ? procJson.resposta.conteudo[0] : null;
      const normalized = rawProc ? normalize(rawProc) : null;
      if (!normalized) return null;

      let attachments = [];
      if (docsRes.ok) {
        const docsJson = await parseTcePeJsonResponse(docsRes);
        const rawDocs = Array.isArray(docsJson?.resposta?.conteudo) ? docsJson.resposta.conteudo : [];
        attachments = rawDocs
          .map((d) => {
            const url = sanitizeHttpUrl(d.LinkDownload);
            if (!url) return null;
            return {
              id: String(d.documentoContratacaoId || ''),
              title: String(d.nomeArquivo || d.descricaoDocumento || d.tipoDocumentoNome || 'Documento TCE-PE').trim(),
              type: String(d.tipoDocumentoNome || 'Documento').trim(),
              confidential: String(d.documentoSigiloso || '0') === '1',
              url
            };
          })
          .filter(Boolean);
      }

      let budgetItems = null;
      if (ctx.includeBudget === true) {
        const orcUrl = `${baseUrl}${TCE_PE_OFFICIAL_CONFIG.orcamentoPath}?processoContratacaoId=${encodeURIComponent(procId)}`;
        const orcRes = await fetchImpl(orcUrl, {
          method: 'GET',
          signal: ctx.signal,
          headers: { Accept: 'application/json' }
        });
        if (orcRes.ok) {
          const orcJson = await parseTcePeJsonResponse(orcRes);
          budgetItems = Array.isArray(orcJson?.resposta?.conteudo) ? orcJson.resposta.conteudo : [];
        }
      }

      const editalDoc = attachments.find((a) => /edital/i.test(a.type) || /edital/i.test(a.title)) || attachments[0];
      return {
        ...normalized,
        editalUrl: editalDoc?.url || null,
        attachments,
        ...(budgetItems !== null ? { budgetItems } : {})
      };
    }
  };
}
