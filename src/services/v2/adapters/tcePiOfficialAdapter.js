/**
 * VELLIA LICITAÇÕES V2 — ADAPTADOR OFICIAL TCE-PI DADOS ABERTOS (API MURALIC v3.0.0)
 * Documentação oficial Swagger 2.0 validada ao vivo em 2026-12-08:
 * - Swagger MURALIC: https://sistemas.tce.pi.gov.br/muralic/api/swagger.json (HTTP 200, 33ms)
 * - Licitações:      GET /muralic/api/licitacoes (expand, status, esfera, idug, codibge, dtAlteracao, dtAbertura, offset, limit)
 * - Detalhe:         GET /muralic/api/licitacoes/{idlic}
 * - Anexos:          GET /muralic/api/licitacoes/{idlic}/arquivos/{idarq}
 * - Unidades (UGs):  GET /muralic/api/ugs (999 unidades gestoras estaduais e municipais do Piauí)
 * - robots.txt:      Disallow apenas em /licitacoesweb/ (/muralic/api e /muralcon/api 100% liberados).
 *
 * Higiene e segurança aplicadas:
 * - Promove links http://sistemas.tce.pi.gov.br/... retornados pela API para https:// (HTTPS estrito).
 * - Remove proativamente campos pessoais de servidores (CPF, e-mail, telefone) em detalhes/rawPayload (LGPD).
 */

import {
  buildCanonicalKey,
  parseToIsoTimestamp
} from '../provenanceService.js';
import { OPPORTUNITY_KIND, VALUE_STATUS } from '../v2CatalogModels.js';

export const TCE_PI_OFFICIAL_CONFIG = Object.freeze({
  sourceId: 'source-tce-pi',
  baseUrl: 'https://sistemas.tce.pi.gov.br/muralic/api',
  contractsBaseUrl: 'https://sistemas.tce.pi.gov.br/muralcon/api',
  swaggerUrl: 'https://sistemas.tce.pi.gov.br/muralic/api/swagger.json',
  contractsSwaggerUrl: 'https://sistemas.tce.pi.gov.br/muralcon/api/swagger.json',
  portalUrl: 'https://sistemas.tce.pi.gov.br/muralic/',
  licitacoesPath: '/licitacoes',
  ugsPath: '/ugs',
  executionMode: 'server_only',
  corsAllowed: true
});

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
 * Garante URL oficial estritamente HTTPS no domínio TCE-PI (evita http:// inseguro ou SSRF).
 */
export function normalizeTcePiHttpsUrl(rawUrl) {
  if (!rawUrl) return null;
  const trimmed = String(rawUrl).trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    const isTcePiDomain =
      host === 'sistemas.tce.pi.gov.br' ||
      host.endsWith('.tce.pi.gov.br') ||
      host === 'tcepi.tc.br' ||
      host.endsWith('.tcepi.tc.br');
    if (!isTcePiDomain) return null;
    parsed.protocol = 'https:';
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Remove campos com dados pessoais de pessoas físicas (CPF, e-mail, telefone) para conformidade LGPD.
 */
export function stripTcePiPii(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const {
    cpfResponsavelProcesso: _c1,
    cpfResponsavelInformacao: _c2,
    emailResponsavelProcesso: _e1,
    emailResponsavelInformacao: _e2,
    telefone: _t1,
    telefoneResponsavelInformacao: _t2,
    responsaveis: _resp,
    ...rest
  } = raw;
  return rest;
}

function extractLicIdFromHref(href) {
  const m = String(href || '').match(/\/licitacoes\/(\d+)/i);
  return m ? m[1] : null;
}

function normalizeEsfera(rawEsfera) {
  const s = String(rawEsfera || '').trim().toLowerCase();
  if (s.startsWith('est')) return 'E';
  if (s.startsWith('mun')) return 'M';
  if (s.startsWith('fed')) return 'F';
  return 'M';
}

function classifyTcePiKind(raw) {
  const mod = String(raw?.modalidade || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (mod.includes('dispensa') || mod.includes('inexigib')) return OPPORTUNITY_KIND.DISPENSA;
  if (mod.includes('cota')) return OPPORTUNITY_KIND.COTACAO;
  return OPPORTUNITY_KIND.EDITAL;
}

export function isOpenTcePiStatus(rawStatus) {
  const s = String(rawStatus || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!s) return true;
  if (/(cancelad|suspens|finalizad|anulad|revogad|desert|fracassad|encerrad|homologad)/.test(s)) {
    return false;
  }
  return /(divulgad|abert|andamento|nao finalizad|publicad|recebendo)/.test(s);
}

function computeDaysLeftFromIso(isoStr, now = new Date()) {
  if (!isoStr) return 10;
  const target = new Date(isoStr);
  if (Number.isNaN(target.getTime())) return 10;
  return Math.ceil((target.getTime() - now.getTime()) / 86400000);
}

function buildHttpError(status, message, response = null) {
  const err = new Error(message || `TCE-PI MURALIC retornou HTTP ${status}`);
  err.status = status;
  err.retryable = status === 429 || status >= 500;
  if (response?.headers?.get) {
    err.retryAfter = response.headers.get('retry-after');
  }
  return err;
}

/**
 * Cria adaptador oficial TCE-PI (API MURALIC v3.0.0) no contrato V2.
 */
export function createTcePiOfficialAdapter(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const baseUrl = (options.baseUrl || TCE_PI_OFFICIAL_CONFIG.baseUrl).replace(/\/+$/, '');

  function normalize(raw, meta = {}) {
    if (!raw || typeof raw !== 'object') return null;

    const licId = extractLicIdFromHref(raw.href) || String(raw.id || raw.idLicitacao || '').trim();
    const procTce = String(raw.numProcessoTce || '').trim();
    const objectText = String(raw.descricaoObjeto || raw.objeto || '').trim();
    if ((!licId && !procTce) || !objectText) return null;

    const externalId = licId ? `TCEPI-${licId}` : `TCEPI-${procTce.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
    const safeToken = externalId.replace(/[^a-zA-Z0-9_-]+/g, '-');

    const buyerName = String(raw.orgao || 'Órgão Público (PI)').trim();
    const city = String(raw.municipio || 'Teresina').trim();
    const esfera = normalizeEsfera(raw.esfera);
    const modality = String(raw.modalidade || 'Licitação Pública').trim();
    const numProcedimento = String(raw.numProcedimento || procTce || licId).trim();
    const yearMatch = numProcedimento.match(/\/(20\d{2})\b/) || String(raw.dataCriacao || '').match(/^(20\d{2})/);
    const year = yearMatch ? Number(yearMatch[1]) : new Date().getUTCFullYear();

    const valueNum = parsePositiveNumber(raw.valorTotalPrevisto);
    const valueStatus = valueNum !== null ? VALUE_STATUS.ESTIMADO : VALUE_STATUS.NAO_INFORMADO;
    const estimatedValue = valueNum !== null ? formatCurrencyBrl(valueNum) : 'Ver no edital';

    const publishedIso = parseToIsoTimestamp(raw.dataCriacao || raw.dataUltimaAlteracao);
    const openingIso = parseToIsoTimestamp(raw.dataHoraAbertura);
    const nowRef = meta.now instanceof Date ? meta.now : new Date();
    const daysLeft = computeDaysLeftFromIso(openingIso, nowRef);
    const openStage = isOpenTcePiStatus(raw.status) && daysLeft >= -1;

    const officialUrl = normalizeTcePiHttpsUrl(raw.href) || TCE_PI_OFFICIAL_CONFIG.portalUrl;
    const isSaneamento = /(saneament|agua|esgot|efluent|agespisa|residu|ambiental)/i.test(
      `${buyerName} ${objectText}`
    );

    const safeRaw = stripTcePiPii(raw);
    const canonicalKey = buildCanonicalKey({
      sourceId: TCE_PI_OFFICIAL_CONFIG.sourceId,
      externalId,
      number: numProcedimento,
      year,
      modality,
      client: buyerName,
      uf: 'PI'
    });

    return {
      id: safeToken,
      externalId,
      canonicalKey,
      sourceId: TCE_PI_OFFICIAL_CONFIG.sourceId,
      idPncp: null,
      pncpUrl: null,
      portal: 'TCE-PI (MURALIC)',
      sourceOrigin: 'TCE-PI MURALIC v3.0 (API Oficial)',
      kind: classifyTcePiKind(raw),
      number: numProcedimento,
      processNumber: procTce || String(raw.numProcessoAdm || '').trim() || null,
      year,
      client: buyerName,
      clientCnpj: '',
      title: `${modality} ${numProcedimento} — ${buyerName}`,
      object: objectText,
      description: raw.especificacaoObjeto ? `${objectText}\n\n${raw.especificacaoObjeto}` : objectText,
      modality,
      judgmentCriteria: String(raw.tipoLicitacao || 'Menor Preço').trim(),
      srp: Boolean(raw.registroPreco),
      situation: String(raw.status || 'Divulgada').trim(),
      isOpenStage: openStage,
      publishDate: formatDateBrFromIso(publishedIso),
      endDate: formatDateBrFromIso(openingIso),
      publishedAt: publishedIso,
      deadlineAt: openingIso,
      closingAt: openingIso,
      daysLeft,
      city,
      state: 'PI',
      location: `${city} - PI`,
      esfera,
      isMunicipal: esfera === 'M',
      isSaneamento,
      estimatedValue,
      estimatedValueNumber: valueNum,
      valueStatus,
      url: officialUrl,
      officialUrl,
      tcePiId: licId || null,
      codIbgeMun: raw.codIbgeMun ? String(raw.codIbgeMun) : null,
      rawPayload: safeRaw
    };
  }

  return {
    id: 'adapter-tce-pi-muralic-v1',
    sourceId: TCE_PI_OFFICIAL_CONFIG.sourceId,
    name: 'TCE-PI — API Oficial MURALIC v3.0 (Licitações PI)',
    executionMode: TCE_PI_OFFICIAL_CONFIG.executionMode,
    normalize,

    async healthCheck(ctx = {}) {
      const startedAt = Date.now();
      const res = await fetchImpl(TCE_PI_OFFICIAL_CONFIG.swaggerUrl, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PI MURALIC indisponível (${res.status})`, res);
      }
      const json = await res.json();
      return {
        ok: Boolean(json?.paths && Object.keys(json.paths).length > 0),
        status: res.status,
        latencyMs: Date.now() - startedAt,
        version: json?.info?.version || '3.0.0'
      };
    },

    async discover(cursorIn = null, ctx = {}) {
      const parsed = cursorIn ? JSON.parse(String(cursorIn)) : {};
      const now = ctx.now instanceof Date ? ctx.now : new Date();
      const lookbackDays = Math.max(1, Number(ctx.lookbackDays ?? 7));
      const defaultFrom = new Date(now.getTime() - lookbackDays * 86400000);

      const dtAlteracao = formatIsoDateYmd(ctx.dtAlteracao || parsed.dtAlteracao || defaultFrom);
      // Nota validada ao vivo (2026-12-08): o Swagger documenta "divulgas" por erro de grafia, mas a API exige "divulgadas" (HTTP 200 vs HTTP 400).
      const rawStatus = String(ctx.status || parsed.status || 'divulgadas').trim();
      const status = rawStatus === 'divulgas' ? 'divulgadas' : rawStatus;
      const esfera = String(ctx.esfera || parsed.esfera || 'todas').trim();
      const offset = Math.max(0, Number(ctx.offset ?? parsed.offset ?? 0));
      const limit = Math.min(100, Math.max(1, Number(ctx.limit ?? 100)));

      const params = new URLSearchParams({
        expand: 'true',
        dtAlteracao,
        status,
        esfera,
        offset: String(offset),
        limit: String(limit)
      });
      if (ctx.idug) params.set('idug', String(ctx.idug).trim());
      if (ctx.codibge) params.set('codibge', String(ctx.codibge).trim());
      if (ctx.dtAbertura) params.set('dtAbertura', formatIsoDateYmd(ctx.dtAbertura));

      const url = `${baseUrl}${TCE_PI_OFFICIAL_CONFIG.licitacoesPath}?${params.toString()}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });

      if (res.status === 204) {
        return {
          items: [],
          nextCursor: JSON.stringify({ dtAlteracao, status, esfera, offset, hasMore: false }),
          warnings: ['HTTP 204 No Content: sem licitações TCE-PI no filtro consultado.'],
          stats: { totalRead: 0, rejectedCount: 0 }
        };
      }
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PI MURALIC retornou HTTP ${res.status}`, res);
      }

      const json = await res.json();
      const rawItems = Array.isArray(json?.items) ? json.items : [];
      const totalSize = Number(json?.size ?? rawItems.length);
      const items = [];
      let rejectedCount = 0;

      for (const row of rawItems) {
        const norm = normalize(row, { now });
        if (norm) items.push(norm);
        else rejectedCount += 1;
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
        warnings: [],
        stats: { totalRead: rawItems.length, rejectedCount },
        meta: {
          url,
          httpStatus: res.status,
          totalRegistros: totalSize
        }
      };
    },

    async fetchDetails(idlic, ctx = {}) {
      const cleanId = String(idlic || '').replace(/\D+/g, '');
      if (!cleanId) return null;

      const url = `${baseUrl}${TCE_PI_OFFICIAL_CONFIG.licitacoesPath}/${encodeURIComponent(cleanId)}`;
      const res = await fetchImpl(url, {
        method: 'GET',
        signal: ctx.signal,
        headers: { Accept: 'application/json' }
      });
      if (res.status === 404) return null;
      if (!res.ok) {
        throw buildHttpError(res.status, `TCE-PI detalhe retornou HTTP ${res.status}`, res);
      }

      const raw = await res.json();
      const normalized = normalize(raw);
      if (!normalized) return null;

      const rawFiles = Array.isArray(raw?.arquivos) ? raw.arquivos : [];
      const attachments = rawFiles
        .map((f) => {
          const fileId = f.id || f.idArquivo || f.idarq;
          const fileUrl =
            normalizeTcePiHttpsUrl(f.href || f.url) ||
            (fileId ? `${baseUrl}${TCE_PI_OFFICIAL_CONFIG.licitacoesPath}/${cleanId}/arquivos/${fileId}` : null);
          if (!fileUrl) return null;
          return {
            id: String(fileId || ''),
            title: String(f.nome || f.descricao || f.tipo || 'Anexo TCE-PI').trim(),
            type: String(f.tipo || 'Documento').trim(),
            url: fileUrl
          };
        })
        .filter(Boolean);

      const editalDoc = attachments.find((a) => /edital/i.test(a.title) || /edital/i.test(a.type)) || attachments[0];
      return {
        ...normalized,
        editalUrl: editalDoc?.url || null,
        attachments,
        items: Array.isArray(raw?.itens) ? raw.itens : []
      };
    }
  };
}
