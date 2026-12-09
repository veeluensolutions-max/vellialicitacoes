/**
 * VELLIA LICITAÇÕES V2 — PROVISIONAMENTO SEGURO DE LOGINS & SENHAS NO NEON
 *
 * Grava usuários em public.access_users usando hash PBKDF2-SHA256 idêntico ao
 * frontend (src/services/passwordCrypto.js). Nunca grava nem imprime senhas em texto puro.
 *
 * Formas de uso:
 *   1) Usuário único via flags:
 *      node scripts/neon-seed-users.mjs --login admin@vellia.com.br --name "Administrador Vellia" --role ADMIN --scope ALL --password-env VELLIA_ADMIN_PASS
 *   2) Lote via arquivo JSON local (nunca commitar o arquivo!):
 *      node scripts/neon-seed-users.mjs --file ./users.local.json
 *      Formato JSON: [{ "id": "usr-1", "name": "...", "login": "...", "password": "...", "role": "ADMIN", "companyScope": "ALL", "department": "Diretoria", "isMaster": true }]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPassword, isPasswordHash } from '../src/services/passwordCrypto.js';

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const ROLE_LABELS = {
  ADMIN: 'Administrador Total',
  GESTOR_EMPRESA: 'Gestor de Empresa',
  DIRETORIA: 'Diretoria / Gestão',
  ANALISTA: 'Analista de Licitações',
  VISUALIZADOR: 'Visualizador'
};

const SCOPE_LABELS = {
  ALL: 'Ambas as Empresas (Veeluen & Excelência)',
  'veeluen-solutions': 'Apenas Veeluen Solutions',
  'excelencia-ambiental': 'Apenas Excelência Ambiental'
};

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

function parseCliArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        args[key] = true;
      } else {
        args[key] = next;
        i += 1;
      }
    }
  }
  return args;
}

async function run() {
  loadEnvFileIntoProcess('.env.local');
  loadEnvFileIntoProcess('.env');

  const args = parseCliArgs(process.argv.slice(2));
  const usersToUpsert = [];

  if (args.file) {
    const abs = path.resolve(process.cwd(), String(args.file));
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('O arquivo JSON deve conter um array de usuários.');
    usersToUpsert.push(...parsed);
  } else if (process.env.VELLIA_USERS_JSON) {
    const parsed = JSON.parse(process.env.VELLIA_USERS_JSON);
    if (Array.isArray(parsed)) usersToUpsert.push(...parsed);
  } else if (args.login) {
    const rawPass = args['password-env']
      ? process.env[String(args['password-env'])]
      : process.env.VELLIA_USER_PASSWORD || args.password;
    if (!rawPass) {
      throw new Error('Informe a senha via variável de ambiente (--password-env NOME_VAR ou VELLIA_USER_PASSWORD).');
    }
    usersToUpsert.push({
      id: args.id || undefined,
      name: args.name || String(args.login).split('@')[0],
      login: String(args.login),
      password: String(rawPass),
      role: String(args.role || 'ANALISTA').toUpperCase(),
      companyScope: String(args.scope || 'ALL'),
      department: String(args.department || 'Licitações & Comercial'),
      isMaster: Boolean(args.master || String(args.role || '').toUpperCase() === 'ADMIN')
    });
  } else {
    console.log('Uso: node scripts/neon-seed-users.mjs --file ./users.local.json');
    console.log('  ou: node scripts/neon-seed-users.mjs --login email@dominio.com --name "Nome" --role ADMIN --scope ALL --password-env VELLIA_ADMIN_PASS');
    process.exit(0);
  }

  const connectionString = (process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || '').trim();
  if (!connectionString) {
    throw new Error('DATABASE_URL_UNPOOLED / DATABASE_URL não encontrada no ambiente ou .env.local.');
  }

  const client = new Client({
    connectionString,
    ssl: { rejectUnauthorized: true }
  });

  await client.connect();
  try {
    const results = [];
    for (const u of usersToUpsert) {
      const login = String(u.login || '').trim().toLowerCase();
      const rawPassword = String(u.passwordHash || u.password_hash || u.password || '');
      if (!login || !rawPassword) {
        throw new Error(`Usuário inválido (login ou senha ausentes): ${login || '(vazio)'}`);
      }
      const passwordHash = isPasswordHash(rawPassword) ? rawPassword : await hashPassword(rawPassword);
      const role = String(u.role || 'ANALISTA').toUpperCase();
      const companyScope = String(u.companyScope || u.company_scope || 'ALL');
      const id = String(
        u.id ||
        (login === 'admin@vellia.com.br' ? 'usr-master-admin' : `usr-${login.replace(/[^a-z0-9]+/g, '-')}`)
      );

      await client.query(
        `
        INSERT INTO public.access_users (
          id, name, login, password_hash, role, role_label,
          company_scope, company_scope_label, department, status, is_master, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW())
        ON CONFLICT (login) DO UPDATE SET
          name = EXCLUDED.name,
          password_hash = EXCLUDED.password_hash,
          role = EXCLUDED.role,
          role_label = EXCLUDED.role_label,
          company_scope = EXCLUDED.company_scope,
          company_scope_label = EXCLUDED.company_scope_label,
          department = EXCLUDED.department,
          status = EXCLUDED.status,
          is_master = EXCLUDED.is_master,
          updated_at = NOW()
        `,
        [
          id,
          String(u.name || login),
          login,
          passwordHash,
          role,
          u.roleLabel || ROLE_LABELS[role] || 'Analista de Licitações',
          companyScope,
          u.companyScopeLabel || SCOPE_LABELS[companyScope] || SCOPE_LABELS.ALL,
          String(u.department || 'Licitações & Comercial'),
          String(u.status || 'ATIVO').toUpperCase(),
          Boolean(u.isMaster || u.is_master)
        ]
      );
      results.push({ id, login, role, companyScope, status: 'OK' });
    }

    const totalRes = await client.query('SELECT COUNT(*)::int AS total FROM public.access_users');
    console.log(JSON.stringify({ upserted: results, totalAccessUsers: totalRes.rows[0].total }, null, 2));
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('[Neon Seed Users] Erro:', err.message);
  process.exit(1);
});
