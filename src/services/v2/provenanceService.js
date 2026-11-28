/**
 * VELLIA LICITAÇÕES V2 — PROVENIÊNCIA, CHAVE CANÔNICA E HASH DE PAYLOAD (FASE 1)
 * Garante rastreabilidade por fonte em public.opportunity_sources, detecção honesta de
 * value_status (sem inventar valores) e deduplicação determinística antes de persistir.
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { VALUE_STATUS } from './v2CatalogModels.js';

export function normalizeTextToken(value, maxLen = 48) {
  if (value === undefined || value === null) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

export function normalizeDigits(value) {
  return String(value || '').replace(/\D+/g, '');
}

export function extractYearFromOpportunity(opp) {
  if (!opp) return '';
  const candidates = [opp.publishDate, opp.publishedAt, opp.number, opp.idPncp];
  for (const raw of candidates) {
    if (!raw) continue;
    const match = String(raw).match(/(20\d{2})/);
    if (match) return match[1];
  }
  return '';
}

/**
 * Constrói chave canônica determinística para deduplicação multifonte (V2 Seção 8).
 * Prioridade:
 * 1. ID oficial PNCP (pncp:<id>)
 * 2. CNPJ do órgão (14 dígitos) + ano + modalidade + número do processo
 * 3. Nome normalizado do comprador + UF + número do processo
 */
export function buildCanonicalKey(opp) {
  if (!opp || typeof opp !== 'object') return null;

  const pncpId = String(opp.idPncp || opp.id_pncp || '').trim();
  if (pncpId) {
    return `pncp:${pncpId.toLowerCase()}`;
  }

  const cnpj = normalizeDigits(opp.clientCnpj || opp.client_cnpj || opp.cnpj);
  const numberToken = normalizeTextToken(opp.number || opp.numero || opp.externalId, 40);
  const modalityToken = normalizeTextToken(opp.modality || opp.modalidade || 'processo', 24);
  const year = extractYearFromOpportunity(opp) || 'na';

  if (cnpj.length === 14 && numberToken) {
    return `cnpj:${cnpj}:${year}:${modalityToken}:${numberToken}`;
  }

  const clientToken = normalizeTextToken(opp.client || opp.orgao || '', 36);
  const ufToken = normalizeTextToken(opp.state || opp.uf || 'br', 4) || 'br';

  if (clientToken && numberToken) {
    return `org:${clientToken}:${ufToken}:${year}:${numberToken}`;
  }

  const fallbackId = normalizeTextToken(opp.id || '', 48);
  return fallbackId ? `id:${fallbackId}` : null;
}

/**
 * Serialização JSON estável com chaves ordenadas recursivamente para hashing determinístico.
 */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  const pairs = keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`);
  return `{${pairs.join(',')}}`;
}

function fallbackDeterministicHash(input) {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fnv:${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(16, '0')}`;
}

/**
 * Calcula SHA-256 estável de um payload (suporta Browser e Node 22 via Web Crypto API).
 */
export async function computePayloadHash(payload) {
  const serialized = stableStringify(payload ?? {});
  try {
    if (globalThis.crypto?.subtle && typeof TextEncoder !== 'undefined') {
      const bytes = new TextEncoder().encode(serialized);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      const hex = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return `sha256:${hex}`;
    }
  } catch {}
  return fallbackDeterministicHash(serialized);
}

/**
 * Classifica o status do valor estimado de forma honesta, sem nunca fabricar cifras.
 */
export function detectValueStatus(opp) {
  if (!opp) return VALUE_STATUS.NAO_INFORMADO;
  if (opp.valueStatus && Object.values(VALUE_STATUS).includes(opp.valueStatus)) {
    return opp.valueStatus;
  }

  const raw = String(opp.estimatedValue ?? opp.valorEstimado ?? '').trim().toLowerCase();
  if (!raw) return VALUE_STATUS.NAO_INFORMADO;
  if (raw.includes('sigilos') || raw.includes('reservad')) return VALUE_STATUS.SIGILOSO;
  if (raw.includes('contratad') || opp.kind === 'CONTRATO') return VALUE_STATUS.CONTRATADO;
  if (raw.includes('propost')) return VALUE_STATUS.PROPOSTO;

  const hasCurrencyNumber = /r\$\s*\d|\d+[.,]\d{2}/.test(raw) && !/^r\$\s*0([.,]00)?$/.test(raw);
  if (hasCurrencyNumber) return VALUE_STATUS.ESTIMADO;

  return VALUE_STATUS.NAO_INFORMADO;
}

/**
 * Converte data ISO ou BR (DD/MM/YYYY) para timestamp ISO ou null (nunca inventa data).
 */
export function parseToIsoTimestamp(dateValue) {
  if (!dateValue) return null;
  const s = String(dateValue).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s}T00:00:00.000Z`;
  }
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) {
    return `${br[3]}-${br[2]}-${br[1]}T00:00:00.000Z`;
  }
  return null;
}

/**
 * Monta registro normalizado para public.opportunity_sources.
 */
export async function buildOpportunitySourceRecord(opp, sourceId = 'source-pncp', options = {}) {
  if (!opp || !opp.id) return null;
  const externalId = String(
    options.externalId || opp.idPncp || opp.id_pncp || opp.number || opp.id
  ).trim();
  const officialUrl = String(options.officialUrl || opp.pncpUrl || opp.url || '').trim() || null;

  const excerpt = {
    number: opp.number || null,
    idPncp: opp.idPncp || null,
    portal: opp.portal || null,
    client: opp.client || null,
    estimatedValue: opp.estimatedValue || null,
    publishDate: opp.publishDate || null,
    endDate: opp.endDate || null,
    situation: opp.situation || null
  };

  const payloadHash =
    options.payloadHash || (await computePayloadHash(options.rawPayload || excerpt));

  return {
    opportunity_id: String(opp.id),
    source_id: String(sourceId || 'source-pncp'),
    external_id: externalId,
    official_url: officialUrl,
    published_at: parseToIsoTimestamp(options.publishedAt || opp.publishedAt || opp.publishDate),
    fetched_at: options.fetchedAt || new Date().toISOString(),
    version_number: Number(options.versionNumber) > 0 ? Number(options.versionNumber) : 1,
    payload_hash: payloadHash,
    raw_excerpt: excerpt
  };
}

/**
 * Deduplica lote de registros de proveniência pela chave composta única (source_id, external_id).
 */
export function deduplicateProvenanceBatch(records = []) {
  const byKey = new Map();
  for (const rec of Array.isArray(records) ? records : []) {
    if (!rec || !rec.opportunity_id || !rec.source_id || !rec.external_id) continue;
    const key = `${rec.source_id}::${rec.external_id}`;
    const prev = byKey.get(key);
    if (!prev || (rec.version_number || 1) >= (prev.version_number || 1)) {
      byKey.set(key, rec);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Persiste registros de proveniência em public.opportunity_sources (idempotente).
 * Se a migração 001 ainda não estiver aplicada no Supabase (HTTP 404), falha silenciosamente
 * sem afetar a operação existente.
 */
export async function recordOpportunityProvenance(records = [], options = {}) {
  const clean = deduplicateProvenanceBatch(records);
  if (clean.length === 0) {
    return { persisted: false, count: 0, reason: 'empty_batch' };
  }

  const client = options.client || supabaseClient;
  if (!client || typeof client.isConfigured !== 'function' || !client.isConfigured()) {
    return { persisted: false, count: 0, reason: 'not_configured' };
  }

  const endpoint = `${client.config.url}/rest/v1/opportunity_sources?on_conflict=source_id,external_id`;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: client.getHeaders({
        Prefer: 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(clean)
    });

    if (response.status === 404) {
      return { persisted: false, count: 0, reason: 'table_not_migrated' };
    }

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      return {
        persisted: false,
        count: 0,
        reason: `http_${response.status}`,
        error: errText
      };
    }

    return { persisted: true, count: clean.length };
  } catch (err) {
    return { persisted: false, count: 0, reason: 'network_error', error: err.message };
  }
}
