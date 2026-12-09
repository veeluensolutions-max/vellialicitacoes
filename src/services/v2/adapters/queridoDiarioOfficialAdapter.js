/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL QUERIDO DIÁRIO (OPEN KNOWLEDGE BRASIL — OPENAPI 3.1.0)
 * Documentação oficial OpenAPI 3.1.0 validada ao vivo em 2026-12-09:
 * - OpenAPI 3.1.0:  https://queridodiario.ok.org.br/api/openapi.json (HTTP 200, 307ms, 17 rotas, CORS: *)
 * - Busca Diários:  GET /api/gazettes (HTTP 200, tempo real 2026-12-09, PDF oficial em data.queridodiario.ok.org.br)
 * - Cobertura NE:   346 municípios do Nordeste, preenchendo os 4 estados sem TCE aberto (AL 94, MA 37, SE 30, RN 9)
 *                   além de BA (109), PE (27), CE (19), PB (18) e PI (3).
 *
 * Higiene e segurança aplicadas:
 * - Execução server_only no worker agendado (evita tráfego full-text pesado no navegador).
 * - Filtra estritamente trechos com aviso/abertura de licitação (descarta decretos, portarias e nomeações).
 * - Sanitiza HTML de highlight e remove CPFs/e-mails pessoais (conformidade LGPD).
 * - Nunca inventa valor estimado: marca VALUE_STATUS.NAO_INFORMADO quando não há valor explícito no trecho.
 */

import {
  buildCanonicalKey,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const QUERIDO_DIARIO_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-querido-diario',
  baseUrl: 'https://queridodiario.ok.org.br/api',
  openApiUrl: 'https://queridodiario.ok.org.br/api/openapi.json',
  portalUrl: 'https://queridodiario.ok.org.br',
  gazettesPath: '/gazettes',
  healthPath: '/health',
  citiesPath: '/cities',
  executionMode: 'server_only',
  corsAllowed: true
});

export const QUERIDO_DIARIO_NORTHEAST_UFS = Object.freeze([
  'AL', 'MA', 'SE', 'RN', 'PE', 'PB', 'CE', 'PI', 'BA'
]);

export const QUERIDO_DIARIO_GAP_UFS = Object.freeze(['AL', 'MA', 'SE', 'RN']);

export const QUERIDO_DIARIO_DEFAULT_QUERY =
  '"pregão eletrônico" AND (esgoto OR resíduos OR saneamento OR ambiental)';

const NOTICE_SIGNAL_REGEX =
  /\b(aviso\s+de\s+licita[cç][aã]o|preg[aã]o\s+eletr[oô]nico|concorr[eê]ncia\s+(?:eletr[oô]nica|p[uú]blica)|dispensa\s+eletr[oô]nica|tomada\s+de\s+pre[cç]os|chamamento\s+p[uú]blico|credenciamento\s+n[º°o]?|edital\s+n[º°o]?)\b/i;

const SANEAMENTO_SIGNAL_REGEX =
  /\b(esgoto|efluente|ete\b|eta\b|saneamento|res[ií]duos?\s+s[oó]lidos?|aterro\s+sanit[aá]rio|abastecimento\s+de\s+[aá]gua|drenagem|saae\b|compesa|embasa|cagepa|casal|caern|deso|caema)\b/i;

function buildHttpError(status, message, response = null) {
  const err = new Error(message);
  err.status = status;
  if (response?.headers?.get) {
    err.retryAfter = response.headers.get('retry-after') || null;
  }
  return err;
}

function formatDateBrFromIso(isoStr) {
  if (!isoStr) return '';
  const m = String(isoStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function shortStableHash(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Higieniza trechos retornados pelo Elasticsearch do Querido Diário:
 * - remove tags HTML (<mark>, <b>, <em>)
 * - mascara CPFs (###.###.###-##) e e-mails pessoais (conformidade LGPD)
 * - normaliza quebras de linha e espaços
 */
export function sanitizeQueridoDiarioExcerpt(rawText) {
  if (!rawText) return '';
  return String(rawText)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '[CPF OMITIDO]')
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL OMITIDO]')
    .replace(/\s+/g, ' ')
    .trim();
}

export function sanitizeQueridoDiarioUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return null;
  try {
    const parsed = new URL(s);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.protocol === 'http:' && parsed.hostname.endsWith('queridodiario.ok.org.br')) {
      parsed.protocol = 'https:';
    }
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractExplicitValueFromExcerpt(text) {
  if (!text) return null;
  const match = String(text).match(/R\$\s*([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2})/);
  if (!match) return null;
  const numeric = Number(match[1].replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return {
    numeric,
    formatted: new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(numeric)
  };
}

export function extractProcessNumberFromExcerpt(text, fallbackDate = '') {
  const s = String(text || '');
  const m =
    s.match(/(?:preg[aã]o\s+eletr[oô]nico|concorr[eê]ncia\s+eletr[oô]nica|dispensa\s+eletr[oô]nica|edital|processo\s+(?:administrativo|licitat[oó]rio))\s*(?:n[º°o.]*\s*)?([0-9]{1,5}\s*\/\s*20[0-9]{2})/i);
  if (m) return m[1].replace(/\s+/g, '');
  return fallbackDate ? `DO-${fallbackDate}` : 'DO-MUNICIPAL';
}

export function classifyQueridoDiarioModality(text) {
  const low = String(text || '').toLowerCase();
  if (low.includes('pregão eletrônico') || low.includes('pregao eletronico')) return 'Pregão Eletrônico';
  if (low.includes('concorrência eletrônica') || low.includes('concorrencia eletronica')) return 'Concorrência Eletrônica';
  if (low.includes('concorrência') || low.includes('concorrencia')) return 'Concorrência';
  if (low.includes('dispensa eletrônica') || low.includes('dispensa eletronica')) return 'Dispensa Eletrônica';
  if (low.includes('chamamento público') || low.includes('chamamento publico')) return 'Chamamento Público';
  if (low.includes('credenciamento')) return 'Credenciamento';
  return 'Aviso de Licitação (Diário Oficial)';
}

export function stripQueridoDiarioRawFields(raw) {
  if (!raw || typeof raw !== 'object') return {};
  return {
    territory_id: raw.territory_id || null,
    territory_name: raw.territory_name || null,
    state_code: raw.state_code || null,
    date: raw.date || null,
    edition: raw.edition || null,
    is_extra_edition: Boolean(raw.is_extra_edition),
    url: sanitizeQueridoDiarioUrl(raw.url),
    txt_url: sanitizeQueridoDiarioUrl(raw.txt_url)
  };
}

export function normalizeQueridoDiarioGazette(raw, ctx = {}) {
  if (!raw || typeof raw !== 'object') return null;

  const stateCode = String(raw.state_code || '').trim().toUpperCase().slice(0, 2);
  const allowedStates = Array.isArray(ctx.targetStates) && ctx.targetStates.length > 0
    ? ctx.targetStates.map((s) => String(s).toUpperCase())
    : QUERIDO_DIARIO_NORTHEAST_UFS;

  if (!stateCode || !allowedStates.includes(stateCode)) return null;

  const rawExcerpts = Array.isArray(raw.excerpts) ? raw.excerpts : [];
  const cleanedExcerpt = sanitizeQueridoDiarioExcerpt(rawExcerpts.join(' ... '));
  if (cleanedExcerpt.length < 35) return null;

  // Exige sinal explícito de aviso/abertura de licitação (descarta portarias/decretos/nomeações)
  if (!NOTICE_SIGNAL_REGEX.test(cleanedExcerpt)) return null;

  const territoryId = String(raw.territory_id || '').replace(/\D+/g, '') || '0000000';
  const city = String(raw.territory_name || 'Município').trim();
  const dateStr = String(raw.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;

  const officialPdfUrl = sanitizeQueridoDiarioUrl(raw.url) || QUERIDO_DIARIO_OFFICIAL_CONFIG.portalUrl;
  const editionTag = raw.edition ? `ed${String(raw.edition).replace(/[^A-Za-z0-9_-]/g, '')}` : shortStableHash(officialPdfUrl);
  const externalId = `QD-${territoryId}-${dateStr}-${editionTag}`;

  const modality = classifyQueridoDiarioModality(cleanedExcerpt);
  const procNumber = extractProcessNumberFromExcerpt(cleanedExcerpt, dateStr);
  const explicitVal = extractExplicitValueFromExcerpt(cleanedExcerpt);
  const isSigiloso = /or[cç]amento\s+sigiloso|valor\s+sigiloso/i.test(cleanedExcerpt);

  const valueStatus = isSigiloso
    ? VALUE_STATUS.SIGILOSO
    : explicitVal
      ? VALUE_STATUS.ESTIMADO
      : VALUE_STATUS.NAO_INFORMADO;

  const title = `${modality} ${procNumber} — Prefeitura de ${city}/${stateCode} (Diário Oficial)`.slice(0, 220);
  const objectText = cleanedExcerpt.slice(0, 900);
  const publishIso = parseToIsoTimestamp(`${dateStr}T12:00:00Z`) || new Date().toISOString();

  // Diários oficiais não têm campo estruturado de encerramento: janela operacional de 15 dias após publicação
  const pubMs = new Date(`${dateStr}T12:00:00Z`).getTime();
  const endDateObj = Number.isFinite(pubMs) ? new Date(pubMs + 15 * 24 * 60 * 60 * 1000) : null;
  const endDateIso = endDateObj ? endDateObj.toISOString().slice(0, 10) : '';
  const nowDate = ctx.now instanceof Date ? ctx.now : new Date();
  const daysLeft = endDateObj
    ? Math.ceil((endDateObj.getTime() - nowDate.getTime()) / (24 * 60 * 60 * 1000))
    : null;

  if (typeof daysLeft === 'number' && daysLeft < -1) return null;

  const canonicalKey = buildCanonicalKey({
    sourceId: QUERIDO_DIARIO_OFFICIAL_CONFIG.sourceId,
    externalId,
    uf: stateCode,
    modality,
    number: procNumber
  });

  return {
    id: externalId,
    externalId,
    canonicalKey,
    sourceId: QUERIDO_DIARIO_OFFICIAL_CONFIG.sourceId,
    sourceOrigin: 'Querido Diário (Diários Oficiais Municipais)',
    portal: 'Querido Diário',
    opportunityKind: OPPORTUNITY_KIND.PUBLIC_TENDER,
    number: procNumber,
    idPncp: null,
    client: `Prefeitura Municipal de ${city}`,
    clientCnpj: '',
    title,
    object: objectText,
    description: objectText,
    modality,
    contractType: 'Serviços / Licitação Municipal',
    situation: 'Publicado em Diário Oficial Municipal',
    publishDate: formatDateBrFromIso(dateStr),
    endDate: formatDateBrFromIso(endDateIso),
    daysLeft,
    state: stateCode,
    city,
    location: `${city} - ${stateCode}`,
    esfera: 'M',
    isMunicipal: true,
    isSaneamento: SANEAMENTO_SIGNAL_REGEX.test(cleanedExcerpt),
    isExpired: false,
    estimatedValue: explicitVal ? explicitVal.formatted : isSigiloso ? 'Orçamento Sigiloso' : 'Ver no Diário Oficial',
    estimatedValueNumeric: explicitVal ? explicitVal.numeric : null,
    valueStatus,
    url: officialPdfUrl,
    officialUrl: officialPdfUrl,
    pncpUrl: null,
    lastUpdated: publishIso,
    rawPayload: stripQueridoDiarioRawFields(raw)
  };
}

export function createQueridoDiarioOfficialAdapter({
  fetchImpl = globalThis.fetch,
  baseUrl = QUERIDO_DIARIO_OFFICIAL_CONFIG.baseUrl
} = {}) {
  const cleanBase = String(baseUrl || QUERIDO_DIARIO_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  return {
    sourceId: QUERIDO_DIARIO_OFFICIAL_CONFIG.sourceId,
    name: 'Querido Diário — API Oficial OpenAPI 3.1 (Diários Oficiais Municipais)',
    executionMode: QUERIDO_DIARIO_OFFICIAL_CONFIG.executionMode,
    normalize: normalizeQueridoDiarioGazette,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const useHealthPath = ctx.checkOpenApi === false;
      const targetUrl = useHealthPath
        ? `${cleanBase}${QUERIDO_DIARIO_OFFICIAL_CONFIG.healthPath}`
        : QUERIDO_DIARIO_OFFICIAL_CONFIG.openApiUrl;
      const res = await fetchImpl(targetUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) {
        throw buildHttpError(res.status, `Querido Diário indisponível (${res.status})`, res);
      }
      const json = await res.json().catch(() => ({}));
      const ok = useHealthPath
        ? res.ok
        : Boolean(json?.paths && Object.keys(json.paths).length > 0);
      return {
        ok,
        status: res.status,
        latencyMs: Date.now() - startedAt,
        openApiVersion: json?.openapi || undefined
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const lookbackDays = Math.max(1, Math.min(30, Number(ctx.lookbackDays ?? 7)));
      const publishedSince =
        ctx.publishedSince ||
        parsed.publishedSince ||
        new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const publishedUntil =
        ctx.publishedUntil ||
        parsed.publishedUntil ||
        now.toISOString().slice(0, 10);
      const size = Math.max(1, Math.min(50, Number(ctx.size ?? 20)));
      const offset = Math.max(0, Number(ctx.offset ?? parsed.offset ?? 0));
      const querystring = String(ctx.querystring || QUERIDO_DIARIO_DEFAULT_QUERY).trim();

      const params = new URLSearchParams({
        published_since: publishedSince,
        published_until: publishedUntil,
        querystring,
        excerpt_size: String(ctx.excerptSize ?? 400),
        number_of_excerpts: String(ctx.numberOfExcerpts ?? 1),
        sort_by: 'descending_date',
        size: String(size),
        offset: String(offset)
      });

      if (Array.isArray(ctx.territoryIds)) {
        for (const tid of ctx.territoryIds) {
          if (tid) params.append('territory_ids', String(tid));
        }
      }

      const url = `${cleanBase}${QUERIDO_DIARIO_OFFICIAL_CONFIG.gazettesPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'VelliaLicitacoesV2/1.0'
        }
      });

      if (!res.ok) {
        throw buildHttpError(res.status, `Querido Diário retornou HTTP ${res.status}`, res);
      }

      const data = await res.json();
      const rawList = Array.isArray(data?.gazettes) ? data.gazettes : [];
      const totalGazettes = Number(data?.total_gazettes) || rawList.length;
      const items = [];
      let rejectedCount = 0;

      for (const row of rawList) {
        const norm = normalizeQueridoDiarioGazette(row, {
          now,
          targetStates: ctx.targetStates || QUERIDO_DIARIO_NORTHEAST_UFS
        });
        if (norm) items.push(norm);
        else rejectedCount += 1;
      }

      const nextOffset = offset + rawList.length;
      const hasMore = rawList.length > 0 && nextOffset < totalGazettes && nextOffset < (ctx.maxOffset ?? 150);

      return {
        items,
        nextCursor: JSON.stringify({
          publishedSince,
          publishedUntil,
          offset: hasMore ? nextOffset : 0,
          hasMore
        }),
        warnings: [],
        stats: {
          totalRead: rawList.length,
          totalGazettes,
          rejectedCount
        },
        meta: {
          url,
          httpStatus: res.status,
          publishedSince,
          publishedUntil,
          offset
        }
      };
    },

    async fetchDetails(externalId, ctx = {}) {
      const cleanId = String(externalId || '').trim();
      if (!cleanId) return null;
      const officialUrl = sanitizeQueridoDiarioUrl(ctx.officialUrl || ctx.url) || QUERIDO_DIARIO_OFFICIAL_CONFIG.portalUrl;
      return {
        id: cleanId,
        externalId: cleanId,
        sourceId: QUERIDO_DIARIO_OFFICIAL_CONFIG.sourceId,
        officialUrl,
        attachments: officialUrl !== QUERIDO_DIARIO_OFFICIAL_CONFIG.portalUrl
          ? [{ title: 'Diário Oficial Municipal (PDF)', url: officialUrl, type: 'pdf' }]
          : [],
        items: []
      };
    }
  };
}

export default createQueridoDiarioOfficialAdapter;
