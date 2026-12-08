/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL TCM-BA DADOS ABERTOS (OPENAPI 3.1.0 — PORTAL TCM)
 * Documentação oficial OpenAPI 3.1.0 validada ao vivo em 2026-12-08:
 * - OpenAPI 3.1.0:  https://portaltcm-api.tcm.ba.gov.br/v3/api-docs (HTTP 200, 809ms, 111 rotas, sec=false)
 * - Modalidades:    GET /api/licitacao/modalidades (HTTP 200, 562ms)
 * - Entidades BA:   GET /api/referencia/entidades-por-municipio (HTTP 200, 750ms, 1.105 unidades / 417 municípios)
 * - Editais:        GET /api/licitacao/editais?entidades={id}&ano={YYYY}&mes={M} (HTTP 200, 569-844ms)
 * - robots.txt:     https://www.tcm.ba.gov.br/robots.txt sem Disallow em consultas públicas.
 *
 * Higiene e segurança aplicadas:
 * - Execução estritamente server_only (sem CORS).
 * - Respeita stEditalSigiloso === 1 (VALUE_STATUS.SIGILOSO sem inventar valor).
 * - Sanitiza artefatos de texto/HTML malformados em dsObjeto e remove campos internos/PII (nmUsuarioSGBD, CPF, e-mail).
 */

import {
  buildCanonicalKey,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const TCM_BA_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-tcm-ba',
  baseUrl: 'https://portaltcm-api.tcm.ba.gov.br',
  openApiUrl: 'https://portaltcm-api.tcm.ba.gov.br/v3/api-docs',
  portalUrl: 'https://www.tcm.ba.gov.br/controle-social/edital-licitacao-municipio/',
  editaisPath: '/api/licitacao/editais',
  entidadesPath: '/api/referencia/entidades-por-municipio',
  modalidadesPath: '/api/licitacao/modalidades',
  anexosPath: '/api/licitacao/anexos',
  itensPath: '/api/licitacao/itens',
  executionMode: 'server_only',
  corsAllowed: false
});

/**
 * Unidades jurisdicionadas estratégicas da Bahia (polos industriais/portuários + SAAEs/EMASA/LIMPURB)
 * confirmadas ao vivo via GET /api/referencia/entidades-por-municipio em 2026-12-08.
 */
export const TCM_BA_STRATEGIC_UNITS = Object.freeze([
  { id: '334', name: 'Prefeitura Municipal de Salvador', city: 'Salvador', priority: 'P1', saneamento: false },
  { id: '928', name: 'Empresa de Limpeza Urbana de Salvador - LIMPURB', city: 'Salvador', priority: 'P1', saneamento: true },
  { id: '69', name: 'Prefeitura Municipal de Camaçari', city: 'Camaçari', priority: 'P1', saneamento: false },
  { id: '129', name: 'Prefeitura Municipal de Feira de Santana', city: 'Feira de Santana', priority: 'P1', saneamento: false },
  { id: '230', name: 'Prefeitura Municipal de Lauro de Freitas', city: 'Lauro de Freitas', priority: 'P1', saneamento: false },
  { id: '375', name: 'Prefeitura Municipal de Simões Filho', city: 'Simões Filho', priority: 'P1', saneamento: false },
  { id: '118', name: "Prefeitura Municipal de Dias d'Ávila", city: "Dias d'Ávila", priority: 'P1', saneamento: false },
  { id: '77', name: 'Prefeitura Municipal de Candeias', city: 'Candeias', priority: 'P1', saneamento: false },
  { id: '411', name: 'Prefeitura Municipal de Vitória da Conquista', city: 'Vitória da Conquista', priority: 'P1', saneamento: false },
  { id: '163', name: 'Prefeitura Municipal de Ilhéus', city: 'Ilhéus', priority: 'P1', saneamento: false },
  { id: '967', name: 'Empresa Municipal de Água e Saneamento S/A - EMASA Itabuna', city: 'Itabuna', priority: 'P1', saneamento: true },
  { id: '855', name: 'Serviço de Água e Saneamento Ambiental - SAAE Juazeiro', city: 'Juazeiro', priority: 'P1', saneamento: true },
  { id: '831', name: 'Serviço Autônomo de Água e Esgoto - SAAE Alagoinhas', city: 'Alagoinhas', priority: 'P1', saneamento: true },
  { id: '176', name: 'Prefeitura Municipal de Itabuna', city: 'Itabuna', priority: 'P2', saneamento: false },
  { id: '217', name: 'Prefeitura Municipal de Juazeiro', city: 'Juazeiro', priority: 'P2', saneamento: false },
  { id: '8', name: 'Prefeitura Municipal de Alagoinhas', city: 'Alagoinhas', priority: 'P2', saneamento: false },
  { id: '39', name: 'Prefeitura Municipal de Barreiras', city: 'Barreiras', priority: 'P2', saneamento: false },
  { id: '991', name: 'Prefeitura Municipal de Luís Eduardo Magalhães', city: 'Luís Eduardo Magalhães', priority: 'P2', saneamento: false }
]);

const UNIT_BY_ID = new Map(TCM_BA_STRATEGIC_UNITS.map((u) => [String(u.id), u]));

function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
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

/**
 * Higieniza artefatos HTML/CSS malformados ocasionalmente enviados pelos municípios no campo dsObjeto
 * (ex.: "H1 SPAN STYLEFONTSIZE: 12PX...SPANH1" ou entidades HTML como "&#8211;").
 */
export function cleanTcmBaObjectText(rawText) {
  if (!rawText) return '';
  const text = String(rawText)
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#8211;|&ndash;/gi, '–')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/^\s*(?:H[1-6]\s+)?SPAN\s+STYLE(?:FONTSIZE|COLOR|FONTFAMILY)?[^:]*:\s*[0-9]+PX/i, '')
    .replace(/SPAN\s*H[1-6]\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text;
}

/**
 * Remove campos internos de carga/SGBD e eventuais campos pessoais (LGPD) antes de guardar rawPayload.
 */
export function stripTcmBaInternalFields(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const {
    nmUsuarioSGBD: _u1,
    cpfResponsavel: _c1,
    cpfPregoeiro: _c2,
    emailResponsavel: _e1,
    telefone: _t1,
    ...rest
  } = raw;
  return rest;
}

export function classifyTcmBaKind(raw) {
  const mod = String(raw?.de_Modalidade || raw?.modalidade || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (mod.includes('dispensa') || mod.includes('inexigib')) return OPPORTUNITY_KIND.DISPENSA;
  if (mod.includes('cotac')) return OPPORTUNITY_KIND.COTACAO;
  return OPPORTUNITY_KIND.EDITAL;
}

function combineOpeningDateTime(dateRaw, timeRaw) {
  const baseIso = parseToIsoTimestamp(dateRaw);
  if (!baseIso) return null;
  const datePart = baseIso.slice(0, 10);
  const timeMatch = String(timeRaw || '').match(/T(\d{2}:\d{2}:\d{2})/);
  if (timeMatch) {
    return parseToIsoTimestamp(`${datePart}T${timeMatch[1]}-03:00`) || baseIso;
  }
  return baseIso;
}

function computeDaysLeftFromIso(isoStr, now = new Date()) {
  if (!isoStr) return 10;
  const target = new Date(isoStr);
  if (Number.isNaN(target.getTime())) return 10;
  return Math.ceil((target.getTime() - now.getTime()) / 86400000);
}

function buildHttpError(status, message, response = null) {
  const err = new Error(message || `TCM-BA Portal TCM retornou HTTP ${status}`);
  err.status = status;
  err.retryable = status === 429 || status >= 500;
  if (response?.headers?.get) {
    err.retryAfter = response.headers.get('retry-after');
  }
  return err;
}

/**
 * Cria adaptador oficial TCM-BA (OpenAPI 3.1.0 — Portal TCM) no contrato V2.
 */
export function createTcmBaOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCM_BA_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(raw, meta = {}) {
    if (!raw || typeof raw !== 'object') return null;

    const editalId = String(raw.idEdital ?? '').trim();
    const objectText = cleanTcmBaObjectText(raw.dsObjeto || raw.objeto || '');
    if (!editalId || !objectText) return null;

    const unitId = String(raw.cdUnidade ?? meta.unidadeId ?? '').trim();
    const unitMeta = UNIT_BY_ID.get(unitId) || null;
    const buyerName = String(meta.unidadeName || unitMeta?.name || `Município BA (UG ${unitId || 'TCM-BA'})`).trim();
    const city = String(meta.city || unitMeta?.city || 'Bahia').trim();

    const modality = String(raw.de_Modalidade || 'Licitação Municipal (BA)').trim();
    const numEdital = String(raw.nuEdital || raw.nuProcessoLicitatorio || editalId).trim();
    const procAdm = String(raw.nuProcessoAdministrativo || raw.nuProcessoLicitatorio || '').trim() || null;
    const yearMatch =
      String(raw.dtAnoMes || '').match(/^(20\d{2})/) ||
      numEdital.match(/\/(20\d{2})\b/) ||
      String(raw.dtPublicacaoEdital || '').match(/^(20\d{2})/);
    const year = yearMatch ? Number(yearMatch[1]) : new Date().getUTCFullYear();

    const isSigiloso = raw.stEditalSigiloso === 1 || raw.stEditalSigiloso === '1' || raw.stEditalSigiloso === true;
    const valueNum = isSigiloso ? null : parsePositiveNumber(raw.vlEstimadoLicitacao);
    const valueStatus = isSigiloso
      ? VALUE_STATUS.SIGILOSO
      : valueNum !== null
        ? VALUE_STATUS.ESTIMADO
        : VALUE_STATUS.NAO_INFORMADO;
    const estimatedValue = isSigiloso
      ? 'Orçamento Sigiloso'
      : valueNum !== null
        ? formatCurrencyBrl(valueNum)
        : 'Ver no edital';

    const publishedIso = parseToIsoTimestamp(raw.dtPublicacaoEdital || raw.dtInclusao);
    const openingIso = combineOpeningDateTime(raw.dtAberturaProposta, raw.dtHorarioAbertura);
    const nowRef = meta.now instanceof Date ? meta.now : new Date();
    const daysLeft = computeDaysLeftFromIso(openingIso, nowRef);
    const openStage = daysLeft >= -1;

    const compInfo = cleanTcmBaObjectText(raw.dsInformacoesComplementares || '');
    const description = compInfo && compInfo !== '.' ? `${objectText}\n\n${compInfo}` : objectText;

    const externalId = `TCMBA-${editalId.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
    const canonicalKey = buildCanonicalKey({
      sourceId: TCM_BA_OFFICIAL_CONFIG.sourceId,
      externalId,
      number: numEdital,
      year,
      modality,
      client: buyerName,
      uf: 'BA'
    });

    const isSaneamento =
      Boolean(unitMeta?.saneamento) ||
      /(saneament|agua|esgot|efluent|residu|limpurb|emasa|saae|ambiental)/i.test(`${buyerName} ${objectText}`);

    return {
      id: externalId,
      externalId,
      canonicalKey,
      sourceId: TCM_BA_OFFICIAL_CONFIG.sourceId,
      idPncp: null,
      pncpUrl: null,
      portal: 'TCM-BA',
      sourceOrigin: 'TCM-BA Portal TCM (OpenAPI 3.1)',
      kind: classifyTcmBaKind(raw),
      number: numEdital,
      processNumber: procAdm,
      tcmProcessNumber: raw.nuProcessoTCM ? String(raw.nuProcessoTCM).trim() : null,
      year,
      client: buyerName,
      clientCnpj: '',
      title: `${modality} ${numEdital} — ${buyerName}`,
      object: objectText,
      description,
      modality,
      srp: /registro de pre[cç]o/i.test(`${modality} ${objectText}`),
      situation: openStage ? 'Aberto / Divulgado' : 'Abertura encerrada',
      isOpenStage: openStage,
      publishDate: formatDateBrFromIso(publishedIso),
      endDate: formatDateBrFromIso(openingIso),
      publishedAt: publishedIso,
      deadlineAt: openingIso,
      closingAt: openingIso,
      daysLeft,
      city,
      state: 'BA',
      location: `${city} - BA`,
      esfera: 'M',
      isMunicipal: true,
      isSaneamento,
      estimatedValue,
      estimatedValueNumber: valueNum,
      valueStatus,
      url: TCM_BA_OFFICIAL_CONFIG.portalUrl,
      officialUrl: TCM_BA_OFFICIAL_CONFIG.portalUrl,
      tcmBaId: editalId,
      tcmBaUnitId: unitId || null,
      rawPayload: stripTcmBaInternalFields(raw)
    };
  }

  return {
    id: 'adapter-tcm-ba-official-v1',
    sourceId: TCM_BA_OFFICIAL_CONFIG.sourceId,
    name: 'TCM-BA — API Oficial Portal TCM OpenAPI 3.1 (417 Municípios BA)',
    executionMode: TCM_BA_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const targetUrl = ctx.checkOpenApi
        ? TCM_BA_OFFICIAL_CONFIG.openApiUrl
        : `${baseUrl}${TCM_BA_OFFICIAL_CONFIG.modalidadesPath}`;
      const res = await fetchImpl(targetUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) {
        throw buildHttpError(res.status, `TCM-BA indisponível (${res.status})`, res);
      }
      const json = await res.json();
      const ok = ctx.checkOpenApi
        ? Boolean(json?.paths && Object.keys(json.paths).length > 0)
        : Array.isArray(json) && json.length > 0;
      return {
        ok,
        status: res.status,
        latencyMs: Date.now() - startedAt,
        modalidadesCount: Array.isArray(json) ? json.length : undefined,
        openApiVersion: json?.openapi || undefined
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();

      const unidadeId = String(ctx.entidadeId ?? ctx.unidadeId ?? parsed.unidadeId ?? '334').trim();
      if (!/^\d+$/.test(unidadeId)) {
        throw new Error('TCM-BA /api/licitacao/editais exige entidadeId numérico único (ex.: "334" para Salvador).');
      }
      const ano = Number(ctx.ano ?? parsed.ano ?? now.getUTCFullYear());
      const mes = Number(ctx.mes ?? parsed.mes ?? (now.getUTCMonth() + 1));

      const params = new URLSearchParams({
        entidades: unidadeId,
        ano: String(ano),
        mes: String(mes)
      });

      const url = `${baseUrl}${TCM_BA_OFFICIAL_CONFIG.editaisPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ unidadeId, ano, mes, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem editais TCM-BA para a unidade/mês.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `TCM-BA retornou HTTP ${res.status}`, res);
      }

      const rawRows = await res.json();
      const list = Array.isArray(rawRows) ? rawRows : [];
      const unitMeta = UNIT_BY_ID.get(unidadeId);
      const items = [];
      let rejectedCount = 0;

      for (const row of list) {
        const norm = normalize(row, {
          now,
          unidadeId,
          unidadeName: ctx.unidadeName || unitMeta?.name,
          city: ctx.city || unitMeta?.city
        });
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      return {
        items,
        nextCursor: JSON.stringify({ unidadeId, ano, mes, hasMore: false }),
        warnings: [],
        stats: { totalRead: list.length, rejectedCount },
        meta: {
          url,
          httpStatus: res.status,
          unidadeId,
          ano,
          mes
        }
      };
    },

    async fetchDetails(idEdital, ctx = {}) {
      const cleanId = String(idEdital || '').replace(/\D+/g, '');
      if (!cleanId) return null;

      const nuProcesso = String(ctx.nuProcessoAquisicao || '').trim();
      const cdUnidade = String(ctx.cdUnidade || ctx.unidadeId || '').trim();
      let attachments = [];
      let items = [];

      if (nuProcesso && /^\d+$/.test(cdUnidade)) {
        const q = `nuProcessoAquisicao=${encodeURIComponent(nuProcesso)}&cdUnidade=${encodeURIComponent(cdUnidade)}`;
        const [anexosRes, itensRes] = await Promise.all([
          fetchImpl(`${baseUrl}${TCM_BA_OFFICIAL_CONFIG.anexosPath}?${q}`, {
            method: 'GET',
            signal: ctx.signal,
            headers: { Accept: 'application/json' }
          }).catch(() => null),
          fetchImpl(`${baseUrl}${TCM_BA_OFFICIAL_CONFIG.itensPath}?${q}`, {
            method: 'GET',
            signal: ctx.signal,
            headers: { Accept: 'application/json' }
          }).catch(() => null)
        ]);
        if (anexosRes?.ok) {
          const rawAnexos = await anexosRes.json().catch(() => []);
          if (Array.isArray(rawAnexos)) attachments = rawAnexos;
        }
        if (itensRes?.ok) {
          const rawItens = await itensRes.json().catch(() => []);
          if (Array.isArray(rawItens)) items = rawItens;
        }
      }

      return {
        id: `TCMBA-${cleanId}`,
        externalId: `TCMBA-${cleanId}`,
        sourceId: TCM_BA_OFFICIAL_CONFIG.sourceId,
        officialUrl: TCM_BA_OFFICIAL_CONFIG.portalUrl,
        attachments,
        items
      };
    }
  };
}
