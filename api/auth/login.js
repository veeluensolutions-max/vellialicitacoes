/**
 * VELLIA LICITAÇÕES V2 — ENDPOINT DE LOGIN SERVER-SIDE (NEON POSTGRES + PBKDF2-SHA256 + JWT HS256)
 * Valida credenciais exclusivamente no servidor sem nunca trafegar password_hash para o navegador.
 */

import { getNeonPool } from '../_lib/neonDb.js';
import { signVelliaJwt, getJwtSecret } from '../_lib/authToken.js';
import { verifyPassword } from '../../src/services/passwordCrypto.js';

function normalizeBody(body) {
  if (typeof body === 'string') {
    return body.trim() ? JSON.parse(body) : {};
  }
  return body && typeof body === 'object' ? body : {};
}

export async function handleLoginRequest(req, res, { pool = null, jwtSecret = null } = {}) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, apikey');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Método não permitido. Use POST.' });
    return;
  }

  try {
    const body = normalizeBody(req.body);
    const cleanLogin = String(body.login || body.email || '').trim().toLowerCase();
    const cleanPassword = String(body.password || '');

    if (!cleanLogin || !cleanPassword) {
      res.status(400).json({ ok: false, message: 'Informe login e senha.' });
      return;
    }

    const db = pool || getNeonPool();
    const result = await db.query(
      `SELECT id, name, login, password_hash, role, role_label, company_scope, company_scope_label,
              department, status, is_master, created_at, last_login
       FROM public.access_users
       WHERE LOWER(login) = $1
       LIMIT 1`,
      [cleanLogin]
    );

    const row = result.rows[0];
    if (!row) {
      res.status(401).json({ ok: false, message: 'Login ou senha inválidos.' });
      return;
    }

    if (String(row.status || '').toUpperCase() !== 'ATIVO') {
      res.status(403).json({ ok: false, message: 'Este acesso está inativo. Contate o Administrador.' });
      return;
    }

    const verification = await verifyPassword(cleanPassword, row.password_hash);
    if (!verification || verification.valid !== true) {
      res.status(401).json({ ok: false, message: 'Login ou senha inválidos.' });
      return;
    }

    const nowIso = new Date().toISOString();
    await db
      .query('UPDATE public.access_users SET last_login = $1, updated_at = $1 WHERE id = $2', [nowIso, row.id])
      .catch(() => {});

    const safeUser = {
      id: row.id,
      name: row.name,
      login: row.login,
      role: row.role || 'ANALISTA',
      roleLabel: row.role_label || 'Analista de Licitações',
      companyScope: row.company_scope || 'ALL',
      companyScopeLabel: row.company_scope_label || 'Ambas as Empresas (Veeluen & Excelência)',
      department: row.department || 'Licitações & Comercial',
      status: row.status || 'ATIVO',
      isMaster: Boolean(row.is_master),
      createdAt: row.created_at,
      lastLogin: nowIso
    };

    const secret = jwtSecret !== null ? jwtSecret : getJwtSecret();
    const signed = secret
      ? signVelliaJwt(
          {
            sub: safeUser.id,
            login: safeUser.login,
            role: safeUser.role,
            companyScope: safeUser.companyScope
          },
          { secret }
        )
      : { token: null, expiresAt: null };

    res.status(200).json({
      ok: true,
      token: signed.token,
      expiresAt: signed.expiresAt,
      user: safeUser
    });
  } catch (err) {
    console.error('[Neon Auth Login] Erro:', err.message);
    res.status(500).json({ ok: false, message: 'Erro interno ao autenticar usuário.' });
  }
}

export default async function handler(req, res) {
  return handleLoginRequest(req, res);
}
