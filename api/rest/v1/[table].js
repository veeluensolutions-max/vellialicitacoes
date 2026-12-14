/**
 * VELLIA LICITAÇÕES V2 — GATEWAY REST COMPATÍVEL COM POSTGREST SOBRE NEON POSTGRES
 * Rota: /api/rest/v1/[table] (com rewrite /rest/v1/:table -> /api/rest/v1/:table no vercel.json)
 *
 * Segurança:
 * - Allowlist estrita de tabelas Vellia (bloqueia qualquer outra tabela/schema)
 * - Validação rigorosa de identificadores SQL (/^[a-z_][a-z0-9_]*$/i)
 * - 100% dos valores parametrizados ($1, $2, ...) — zero SQL Injection
 * - DELETE exige obrigatoriamente ao menos 1 filtro WHERE
 * - Suporte opcional a chave de API (VELLIA_API_KEY) via header apikey ou Authorization: Bearer
 */

import { getNeonPool } from '../../_lib/neonDb.js';
import { verifyVelliaJwt, getJwtSecret } from '../../_lib/authToken.js';

export const ALLOWED_TABLES = Object.freeze(
  new Set([
    'opportunities',
    'access_users',
    'connected_portals',
    'internal_chat_messages',
    'audit_logs',
    'document_vault',
    'sources',
    'source_runs',
    'source_cursors',
    'buyers',
    'buyer_sources',
    'opportunity_sources',
    'service_taxonomy',
    'opportunity_matches',
    'opportunity_review_queue',
    'procurement_plans',
    'public_contracts',
    'price_registration_atas',
    'private_platforms',
    'private_target_accounts',
    'private_invitations',
    'commercial_pipeline',
    'commercial_pipeline_history',
    'v2_alerts',
    'v2_alert_preferences'
  ])
);

const DEFAULT_CONFLICT_COLUMNS = Object.freeze({
  buyer_sources: ['buyer_id', 'source_id'],
  source_cursors: ['source_id', 'scope_key'],
  opportunity_sources: ['source_id', 'external_id'],
  opportunity_review_queue: ['opportunity_id'],
  v2_alerts: ['dedup_key'],
  v2_alert_preferences: ['user_id'],
  source_runs: ['run_key']
});

const IDENT_RE = /^[a-z_][a-z0-9_]*$/i;
const RESERVED_QUERY_KEYS = new Set(['table', 'select', 'order', 'limit', 'offset', 'on_conflict']);

function assertIdent(name) {
  const s = String(name || '').trim();
  if (!IDENT_RE.test(s)) {
    throw new Error(`Identificador SQL inválido: ${s}`);
  }
  return `"${s}"`;
}

function parseSelectClause(rawSelect) {
  const clean = String(rawSelect || '').trim();
  if (!clean || clean === '*') return '*';
  const parts = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const cols = [];
  for (const part of parts) {
    // Suporta projeção simples "col" ou extração JSONB "alias:col->>key" / "alias:col->key"
    const jsonMatch = part.match(/^([a-z_][a-z0-9_]*):([a-z_][a-z0-9_]*)(->>|->)([a-z_][a-z0-9_]*)$/i);
    if (jsonMatch) {
      const [, alias, col, op, key] = jsonMatch;
      cols.push(`${assertIdent(col)}${op}'${key}' AS ${assertIdent(alias)}`);
      continue;
    }
    cols.push(assertIdent(part));
  }
  return cols.length > 0 ? cols.join(', ') : '*';
}

function parseOrderClause(rawOrder) {
  const clean = String(rawOrder || '').trim();
  if (!clean) return '';
  const items = clean.split(',').map((p) => p.trim()).filter(Boolean);
  const clauses = [];
  for (const item of items) {
    const [col, dirRaw] = item.split('.');
    const dir = String(dirRaw || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';
    clauses.push(`${assertIdent(col)} ${dir}`);
  }
  return clauses.length > 0 ? `ORDER BY ${clauses.join(', ')}` : '';
}

function coerceFilterValue(rawVal) {
  if (rawVal === 'true') return true;
  if (rawVal === 'false') return false;
  if (rawVal === 'null') return null;
  return rawVal;
}

function buildWhereClause(queryObj, params) {
  const conditions = [];
  for (const [key, rawVal] of Object.entries(queryObj || {})) {
    if (RESERVED_QUERY_KEYS.has(key)) continue;
    const values = Array.isArray(rawVal) ? rawVal : [rawVal];
    for (const valItem of values) {
      const strVal = String(valItem ?? '');
      const colSql = assertIdent(key);

      if (strVal.startsWith('eq.')) {
        const v = coerceFilterValue(strVal.slice(3));
        if (v === null) {
          conditions.push(`${colSql} IS NULL`);
        } else {
          params.push(v);
          conditions.push(`${colSql} = $${params.length}`);
        }
      } else if (strVal.startsWith('neq.')) {
        const v = coerceFilterValue(strVal.slice(4));
        if (v === null) {
          conditions.push(`${colSql} IS NOT NULL`);
        } else {
          params.push(v);
          conditions.push(`${colSql} <> $${params.length}`);
        }
      } else if (strVal.startsWith('gt.')) {
        params.push(strVal.slice(3));
        conditions.push(`${colSql} > $${params.length}`);
      } else if (strVal.startsWith('gte.')) {
        params.push(strVal.slice(4));
        conditions.push(`${colSql} >= $${params.length}`);
      } else if (strVal.startsWith('lt.')) {
        params.push(strVal.slice(3));
        conditions.push(`${colSql} < $${params.length}`);
      } else if (strVal.startsWith('lte.')) {
        params.push(strVal.slice(4));
        conditions.push(`${colSql} <= $${params.length}`);
      } else if (strVal.startsWith('is.')) {
        const target = strVal.slice(3).toLowerCase();
        if (target === 'null') conditions.push(`${colSql} IS NULL`);
        else if (target === 'true') conditions.push(`${colSql} IS TRUE`);
        else if (target === 'false') conditions.push(`${colSql} IS FALSE`);
      } else if (strVal.startsWith('in.(') && strVal.endsWith(')')) {
        const inner = strVal.slice(4, -1);
        const list = inner
          .split(',')
          .map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
          .filter((s) => s.length > 0);
        if (list.length === 0) {
          conditions.push('FALSE');
        } else {
          params.push(list);
          conditions.push(`${colSql} = ANY($${params.length})`);
        }
      }
    }
  }
  return conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
}

function checkApiAuthorization(req) {
  const expectedApiKey = (process.env.VELLIA_API_KEY || '').trim();
  const jwtSecret = getJwtSecret();
  if (!expectedApiKey && !jwtSecret) return true;

  const headerKey = String(req.headers?.apikey || '').trim();
  const authHeader = String(req.headers?.authorization || '').trim();
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';

  if (expectedApiKey && (headerKey === expectedApiKey || bearer === expectedApiKey)) {
    return true;
  }
  if (jwtSecret && bearer) {
    const verified = verifyVelliaJwt(bearer, { secret: jwtSecret });
    if (verified.valid) return true;
  }
  return false;
}

function normalizeJsonBody(body) {
  if (typeof body === 'string') {
    return body.trim() ? JSON.parse(body) : null;
  }
  return body;
}

function serializeParamValue(v) {
  if (v === undefined) return null;
  if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
    return JSON.stringify(v);
  }
  return v;
}

export async function handleRestRequest(req, res, { pool = null } = {}) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey, Prefer');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (!checkApiAuthorization(req)) {
    res.status(401).json({ message: 'Chave de API inválida ou ausente.' });
    return;
  }

  const rawTable = String(req.query?.table || '').trim();
  if (!ALLOWED_TABLES.has(rawTable)) {
    res.status(404).json({ message: `Tabela não permitida ou inexistente: ${rawTable}` });
    return;
  }

  const tableSql = `public.${assertIdent(rawTable)}`;
  const prefer = String(req.headers?.prefer || '').toLowerCase();
  const returnMinimal = prefer.includes('return=minimal');
  const db = pool || getNeonPool();

  try {
    if (req.method === 'GET') {
      const params = [];
      const selectSql = parseSelectClause(req.query?.select);
      const whereSql = buildWhereClause(req.query, params);
      const orderSql = parseOrderClause(req.query?.order);
      const limitNum = req.query?.limit !== undefined ? Math.max(1, Math.min(1000, Number(req.query.limit) || 100)) : 500;
      const offsetNum = req.query?.offset !== undefined ? Math.max(0, Number(req.query.offset) || 0) : 0;

      params.push(limitNum);
      const limitIdx = params.length;
      params.push(offsetNum);
      const offsetIdx = params.length;

      const sql = `SELECT ${selectSql} FROM ${tableSql} ${whereSql} ${orderSql} LIMIT $${limitIdx} OFFSET $${offsetIdx}`;
      const result = await db.query(sql, params);

      if (prefer.includes('count=exact')) {
        const countParams = params.slice(0, params.length - 2);
        const countRes = await db.query(`SELECT COUNT(*)::int AS total FROM ${tableSql} ${whereSql}`, countParams);
        const total = countRes.rows[0]?.total ?? result.rows.length;
        res.setHeader('Content-Range', `0-${Math.max(0, result.rows.length - 1)}/${total}`);
      }

      const rowsOut =
        rawTable === 'access_users'
          ? result.rows.map((r) => {
              if (!r || typeof r !== 'object') return r;
              const { password_hash: _ph, ...safeRow } = r;
              return safeRow;
            })
          : result.rows;

      res.status(200).json(rowsOut);
      return;
    }

    if (req.method === 'POST') {
      const body = normalizeJsonBody(req.body);
      const rows = Array.isArray(body) ? body : body ? [body] : [];
      if (rows.length === 0) {
        res.status(201).json([]);
        return;
      }

      // Coleta união das colunas mantendo ordem estável
      const colSet = new Set();
      for (const r of rows) {
        if (r && typeof r === 'object') {
          for (const k of Object.keys(r)) {
            if (r[k] !== undefined) colSet.add(k);
          }
        }
      }
      const columns = Array.from(colSet);
      if (columns.length === 0) {
        res.status(400).json({ message: 'Payload vazio.' });
        return;
      }

      const colSqlList = columns.map(assertIdent).join(', ');
      const params = [];
      const valueTuples = [];

      for (const row of rows) {
        const placeholders = [];
        for (const col of columns) {
          params.push(serializeParamValue(row[col]));
          placeholders.push(`$${params.length}`);
        }
        valueTuples.push(`(${placeholders.join(', ')})`);
      }

      const isMerge = prefer.includes('resolution=merge-duplicates');
      const isIgnore = prefer.includes('resolution=ignore-duplicates');
      let conflictSql = '';

      if (isMerge || isIgnore) {
        const onConflictRaw = String(req.query?.on_conflict || '').trim();
        const conflictCols = onConflictRaw
          ? onConflictRaw.split(',').map((c) => c.trim()).filter(Boolean)
          : DEFAULT_CONFLICT_COLUMNS[rawTable] || ['id'];
        const conflictTarget = conflictCols.map(assertIdent).join(', ');

        if (isIgnore) {
          conflictSql = ` ON CONFLICT (${conflictTarget}) DO NOTHING`;
        } else {
          const updateCols = columns.filter((c) => !conflictCols.includes(c));
          if (updateCols.length > 0) {
            const setClause = updateCols.map((c) => `${assertIdent(c)} = EXCLUDED.${assertIdent(c)}`).join(', ');
            conflictSql = ` ON CONFLICT (${conflictTarget}) DO UPDATE SET ${setClause}`;
          } else {
            conflictSql = ` ON CONFLICT (${conflictTarget}) DO NOTHING`;
          }
        }
      }

      const returningSql = returnMinimal ? '' : ' RETURNING *';
      const sql = `INSERT INTO ${tableSql} (${colSqlList}) VALUES ${valueTuples.join(', ')}${conflictSql}${returningSql}`;
      const result = await db.query(sql, params);

      if (returnMinimal) {
        res.status(201).end();
      } else {
        res.status(201).json(result.rows);
      }
      return;
    }

    if (req.method === 'PATCH') {
      const body = normalizeJsonBody(req.body);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        res.status(400).json({ message: 'PATCH requer objeto JSON.' });
        return;
      }

      const entries = Object.entries(body).filter(([, v]) => v !== undefined);
      if (entries.length === 0) {
        res.status(204).end();
        return;
      }

      const params = [];
      const setClauses = [];
      for (const [k, v] of entries) {
        params.push(serializeParamValue(v));
        setClauses.push(`${assertIdent(k)} = $${params.length}`);
      }

      const whereSql = buildWhereClause(req.query, params);
      if (!whereSql) {
        res.status(400).json({ message: 'PATCH exige pelo menos um filtro WHERE.' });
        return;
      }

      const returningSql = returnMinimal ? '' : ' RETURNING *';
      const sql = `UPDATE ${tableSql} SET ${setClauses.join(', ')} ${whereSql}${returningSql}`;
      const result = await db.query(sql, params);

      if (returnMinimal) {
        res.status(204).end();
      } else {
        res.status(200).json(result.rows);
      }
      return;
    }

    if (req.method === 'DELETE') {
      const params = [];
      const whereSql = buildWhereClause(req.query, params);
      if (!whereSql) {
        res.status(400).json({ message: 'DELETE exige pelo menos um filtro WHERE.' });
        return;
      }

      await db.query(`DELETE FROM ${tableSql} ${whereSql}`, params);
      res.status(204).end();
      return;
    }

    res.status(405).json({ message: `Método não permitido: ${req.method}` });
  } catch (err) {
    console.error(`[Neon REST API] Erro em ${req.method} ${rawTable}:`, err.message);
    res.status(500).json({ message: err.message || 'Erro interno ao consultar o Neon Postgres.' });
  }
}

export default async function handler(req, res) {
  return handleRestRequest(req, res);
}
