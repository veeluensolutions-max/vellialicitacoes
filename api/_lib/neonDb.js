/**
 * VELLIA LICITAÇÕES V2 — POOL DE CONEXÃO NEON (LAKEBASE POSTGRES) PARA VERCEL
 * Usa DATABASE_URL (pooled -pooler) reutilizando o Pool entre invocações serverless.
 */

import pg from 'pg';

const { Pool } = pg;

let sharedPool = null;

export function getNeonPool() {
  if (sharedPool) return sharedPool;

  const connectionString = (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || '').trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL do Neon não configurada no ambiente do servidor.');
  }

  sharedPool = new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 10_000,
    ssl: { rejectUnauthorized: true }
  });

  return sharedPool;
}

export default getNeonPool;
