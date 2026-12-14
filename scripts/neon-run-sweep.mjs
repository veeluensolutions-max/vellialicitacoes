/**
 * VELLIA LICITAÇÕES V2 — EXECUTOR DA VARREDURA OFICIAL GRAVANDO DIRETO NO NEON POSTGRES
 *
 * Sobe um bridge HTTP local efêmero (127.0.0.1:0) servindo api/rest/v1/[table].js
 * conectado ao DATABASE_URL do Neon e executa runCloudSweep() gravando tudo direto no Neon.
 *
 * Uso:
 *   node --env-file=.env.local scripts/neon-run-sweep.mjs
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleRestRequest } from '../api/rest/v1/[table].js';
import { getNeonPool } from '../api/_lib/neonDb.js';
import { runCloudSweep } from './cloud-sweep-sync.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function loadEnvFileIntoProcess(fileName) {
  const fullPath = path.join(ROOT, fileName);
  if (!fs.existsSync(fullPath)) return;
  const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function startLocalNeonBridge(pool) {
  const server = http.createServer(async (req, res) => {
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const m = parsedUrl.pathname.match(/^\/rest\/v1\/([a-zA-Z0-9_]+)$/);
      if (!m) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ message: 'Rota não encontrada.' }));
        return;
      }

      const query = { table: m[1] };
      for (const [k, v] of parsedUrl.searchParams.entries()) {
        if (k in query) {
          query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
        } else {
          query[k] = v;
        }
      }

      const rawBody = req.method === 'POST' || req.method === 'PATCH' ? await readRawBody(req) : '';
      const vercelReq = {
        method: req.method,
        headers: req.headers,
        query,
        body: rawBody
      };

      const vercelRes = {
        setHeader(k, v) {
          res.setHeader(k, v);
        },
        status(code) {
          res.statusCode = code;
          return vercelRes;
        },
        json(obj) {
          if (!res.getHeader('Content-Type')) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
          }
          res.end(JSON.stringify(obj));
        },
        end(payload) {
          res.end(payload);
        }
      };

      await handleRestRequest(vercelReq, vercelRes, { pool });
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ message: err.message }));
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function run() {
  loadEnvFileIntoProcess('.env.local');
  loadEnvFileIntoProcess('.env');

  const pool = getNeonPool();
  const { server, baseUrl } = await startLocalNeonBridge(pool);

  try {
    const isDigestMode = process.argv.includes('--digest');
    process.env.SUPABASE_URL = baseUrl;
    process.env.SUPABASE_ANON_KEY = process.env.VELLIA_API_KEY || 'neon-local-bridge';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
    process.env.DRY_RUN = process.env.DRY_RUN || 'false';

    if (isDigestMode) {
      console.log('[Vellia Neon Digest] Bridge local Neon ativo. Iniciando Resumo Matinal sobre o Neon...');
      const { runMorningDigest } = await import('./morning-digest-dispatch.mjs');
      await runMorningDigest();
      return;
    }

    console.log('[Vellia Neon Sweep] Bridge local Neon ativo. Iniciando varredura oficial gravando no Neon...');
    await runCloudSweep();

    const summary = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM public.opportunities)::int AS opportunities,
        (SELECT COUNT(*) FROM public.opportunities WHERE is_expired = false)::int AS opportunities_open,
        (SELECT COUNT(*) FROM public.opportunity_sources)::int AS opportunity_sources,
        (SELECT COUNT(*) FROM public.source_runs)::int AS source_runs,
        (SELECT COUNT(*) FROM public.public_contracts)::int AS public_contracts,
        (SELECT COUNT(*) FROM public.procurement_plans)::int AS procurement_plans,
        (SELECT COUNT(*) FROM public.price_registration_atas)::int AS price_registration_atas,
        pg_size_pretty(pg_database_size(current_database())) AS db_size
    `);

    console.log('[Vellia Neon Sweep] CONTAGENS REAIS NO NEON APÓS CARGA:');
    console.log(JSON.stringify(summary.rows[0], null, 2));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

run().catch((err) => {
  console.error('[Vellia Neon Sweep] Erro fatal:', err.message);
  process.exit(1);
});
