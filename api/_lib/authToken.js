/**
 * VELLIA LICITAÇÕES V2 — ASSINATURA E VERIFICAÇÃO JWT HS256 (100% NATIVO node:crypto)
 * Sem dependências externas; usa timingSafeEqual para comparação de assinatura.
 */

import crypto from 'node:crypto';

const DEFAULT_TTL_SECONDS = 12 * 60 * 60; // 12 horas

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function getJwtSecret() {
  return (process.env.VELLIA_JWT_SECRET || '').trim();
}

export function signVelliaJwt(payload, { secret = getJwtSecret(), ttlSeconds = DEFAULT_TTL_SECONDS } = {}) {
  if (!secret) {
    throw new Error('VELLIA_JWT_SECRET não configurado no servidor.');
  }
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + Math.max(300, Number(ttlSeconds) || DEFAULT_TTL_SECONDS);
  const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payloadB64 = base64UrlEncode(JSON.stringify({ ...payload, iat: nowSec, exp }));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.createHmac('sha256', secret).update(signingInput).digest();
  const sigB64 = base64UrlEncode(sig);
  return { token: `${signingInput}.${sigB64}`, expiresAt: exp };
}

export function verifyVelliaJwt(token, { secret = getJwtSecret() } = {}) {
  if (!secret || !token || typeof token !== 'string') return { valid: false, reason: 'missing_token_or_secret' };
  const parts = token.trim().split('.');
  if (parts.length !== 3) return { valid: false, reason: 'malformed_jwt' };
  const [headerB64, payloadB64, sigB64] = parts;
  const signingInput = `${headerB64}.${payloadB64}`;
  const expectedSig = base64UrlEncode(crypto.createHmac('sha256', secret).update(signingInput).digest());

  const a = Buffer.from(sigB64, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp && nowSec >= Number(payload.exp)) {
      return { valid: false, reason: 'token_expired' };
    }
    return { valid: true, payload };
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }
}
