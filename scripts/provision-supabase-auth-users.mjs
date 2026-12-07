#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — PROVISIONAMENTO & CUTOVER SUPABASE AUTH + RBAC (FASE 7)
 *
 * Sincroniza usuários ativos de `public.access_users` para:
 *   1. Supabase Auth (`auth.users` via Admin API server-side)
 *   2. `public.user_profiles_rbac` (fonte autoritativa de papel e escopo para RLS)
 *
 * Segurança (Supabase Best Practices):
 *   - Executa EXCLUSIVAMENTE server-side com `SUPABASE_SERVICE_ROLE_KEY` (nunca expor em `VITE_*`).
 *   - Armazena metadados de auditoria apenas em `app_metadata` (NUNCA confia em `user_metadata` para RBAC).
 *   - Gera senha inicial criptográfica aleatória por usuário criado (nunca hardcoded, nunca impressa em log)
 *     e suporta disparo de link de redefinição (`--send-recovery`).
 *   - Modo padrão é `--dry-run` (100% read-only). Exige `--apply` explícito para gravar.
 *
 * Uso:
 *   node scripts/provision-supabase-auth-users.mjs --dry-run
 *   node scripts/provision-supabase-auth-users.mjs --apply
 *   node scripts/provision-supabase-auth-users.mjs --apply --send-recovery
 */

import crypto from 'node:crypto';

export const ALLOWED_RBAC_ROLES = Object.freeze([
  'ADMIN',
  'GESTOR_EMPRESA',
  'DIRETORIA',
  'ANALISTA',
  'VISUALIZADOR'
]);

export const ALLOWED_COMPANY_SCOPES = Object.freeze([
  'ALL',
  'excelencia-ambiental',
  'veeluen-solutions'
]);

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeRbacRole(rawRole) {
  const clean = String(rawRole || '').trim().toUpperCase();
  return ALLOWED_RBAC_ROLES.includes(clean) ? clean : 'VISUALIZADOR';
}

export function normalizeCompanyScope(rawScope, role = 'VISUALIZADOR') {
  const clean = String(rawScope || '').trim();
  if (ALLOWED_COMPANY_SCOPES.includes(clean)) return clean;
  // Princípio fail-safe: apenas ADMIN herda 'ALL' quando escopo vier vazio
  return role === 'ADMIN' ? 'ALL' : null;
}

export function isValidCorporateEmail(rawEmail) {
  const clean = String(rawEmail || '').trim().toLowerCase();
  return EMAIL_REGEX.test(clean);
}

/**
 * Monta linha compatível com `public.user_profiles_rbac` (Migração 007).
 */
export function buildRbacProfileRow(legacyUser, authUserId = null) {
  const email = String(legacyUser?.login || legacyUser?.email || '').trim().toLowerCase();
  const role = normalizeRbacRole(legacyUser?.role);
  const scope = normalizeCompanyScope(legacyUser?.companyScope ?? legacyUser?.company_scope, role);
  const active = String(legacyUser?.status || 'ATIVO').toUpperCase() === 'ATIVO' && legacyUser?.active !== false;

  if (!isValidCorporateEmail(email) || !scope) {
    return null;
  }

  const legacyId = String(legacyUser?.id || legacyUser?.legacy_user_id || '').trim() || null;
  const profileId = legacyId ? `rbac-${legacyId}` : `rbac-${email.replace(/[^a-z0-9]+/g, '-')}`;

  return {
    id: profileId,
    auth_user_id: authUserId || null,
    legacy_user_id: legacyId,
    email,
    full_name: String(legacyUser?.name || legacyUser?.full_name || email).trim(),
    role,
    company_scope: scope,
    active
  };
}

/**
 * Avalia prontidão real para executar `migrations/012_v2_auth_rbac_cutover.sql`.
 */
export function evaluateCutoverReadiness(rbacProfiles = [], pendingCreateCount = 0) {
  const list = Array.isArray(rbacProfiles) ? rbacProfiles : [];
  const activeProfiles = list.filter((p) => p && p.active === true);
  const linkedActiveProfiles = activeProfiles.filter((p) => Boolean(p.auth_user_id));
  const activeAdminsLinked = linkedActiveProfiles.filter((p) => p.role === 'ADMIN');

  const blockers = [];
  if (activeAdminsLinked.length === 0) {
    blockers.push('Nenhum ADMIN ativo vinculado a auth.users em public.user_profiles_rbac (risco de lockout).');
  }
  if (pendingCreateCount > 0) {
    blockers.push(`${pendingCreateCount} usuário(s) ativo(s) ainda não existem em auth.users.`);
  }
  const unlinkedActive = activeProfiles.length - linkedActiveProfiles.length;
  if (unlinkedActive > 0) {
    blockers.push(`${unlinkedActive} perfil(is) ativo(s) em user_profiles_rbac ainda sem auth_user_id.`);
  }

  return {
    totalProfiles: list.length,
    activeProfilesCount: activeProfiles.length,
    linkedActiveProfilesCount: linkedActiveProfiles.length,
    activeAdminsLinkedCount: activeAdminsLinked.length,
    readyForMigration012: blockers.length === 0,
    blockers
  };
}

/**
 * Gera plano determinístico e idempotente de migração de `access_users` -> `auth.users` + `user_profiles_rbac`.
 */
export function buildAuthProvisioningPlan(
  legacyUsers = [],
  existingAuthUsers = [],
  existingRbacProfiles = []
) {
  const authByEmail = new Map();
  for (const au of Array.isArray(existingAuthUsers) ? existingAuthUsers : []) {
    const email = String(au?.email || '').trim().toLowerCase();
    if (email && au?.id) authByEmail.set(email, au);
  }

  const rbacByEmail = new Map();
  for (const rp of Array.isArray(existingRbacProfiles) ? existingRbacProfiles : []) {
    const email = String(rp?.email || '').trim().toLowerCase();
    if (email) rbacByEmail.set(email, rp);
  }

  const toCreateInAuth = [];
  const toLinkExistingAuth = [];
  const toUpsertRbac = [];
  const skippedInvalid = [];
  const inactiveUsers = [];

  for (const user of Array.isArray(legacyUsers) ? legacyUsers : []) {
    const email = String(user?.login || user?.email || '').trim().toLowerCase();
    const isActive = String(user?.status || 'ATIVO').toUpperCase() === 'ATIVO';

    if (!isValidCorporateEmail(email)) {
      skippedInvalid.push({ id: user?.id || null, login: email || null, reason: 'invalid_email' });
      continue;
    }

    const role = normalizeRbacRole(user?.role);
    const scope = normalizeCompanyScope(user?.companyScope ?? user?.company_scope, role);
    if (!scope) {
      skippedInvalid.push({ id: user?.id || null, login: email, reason: 'invalid_company_scope' });
      continue;
    }

    const existingAuth = authByEmail.get(email) || null;
    const row = buildRbacProfileRow(user, existingAuth?.id || null);
    if (!row) continue;

    if (!isActive) {
      inactiveUsers.push({ email, legacyId: row.legacy_user_id, existingAuthId: existingAuth?.id || null });
      if (existingAuth || rbacByEmail.has(email)) {
        toUpsertRbac.push({ ...row, active: false });
      }
      continue;
    }

    if (!existingAuth) {
      toCreateInAuth.push({
        email,
        fullName: row.full_name,
        role: row.role,
        companyScope: row.company_scope,
        legacyUserId: row.legacy_user_id
      });
    } else {
      toLinkExistingAuth.push({
        email,
        authUserId: existingAuth.id,
        role: row.role,
        companyScope: row.company_scope
      });
    }

    const currentRbac = rbacByEmail.get(email);
    const unchanged =
      currentRbac &&
      currentRbac.auth_user_id === row.auth_user_id &&
      currentRbac.role === row.role &&
      currentRbac.company_scope === row.company_scope &&
      currentRbac.active === row.active &&
      currentRbac.full_name === row.full_name;

    if (!unchanged) {
      toUpsertRbac.push(row);
    }
  }

  // Simula estado resultante dos perfis atuais (sem fingir auth_user_id ainda não criado)
  const projectedProfiles = new Map(rbacByEmail);
  for (const row of toUpsertRbac) {
    projectedProfiles.set(row.email, row);
  }

  const readiness = evaluateCutoverReadiness(
    Array.from(projectedProfiles.values()),
    toCreateInAuth.length
  );

  return {
    toCreateInAuth,
    toLinkExistingAuth,
    toUpsertRbac,
    skippedInvalid,
    inactiveUsers,
    readiness
  };
}

function buildAdminHeaders(serviceKey, extra = {}) {
  const isOpaqueSecret = /^sb_secret_/i.test(serviceKey);
  const headers = {
    apikey: serviceKey,
    'Content-Type': 'application/json',
    ...extra
  };
  if (!isOpaqueSecret) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
}

async function fetchJsonOrThrow(url, init, label) {
  const res = await fetch(url, init);
  if (!res.ok) {
    const body = await res.text().catch(() => res.statusText);
    const err = new Error(`${label} retornou HTTP ${res.status}: ${body.slice(0, 240)}`);
    err.status = res.status;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

async function listAllAuthUsers(baseUrl, serviceKey) {
  const all = [];
  for (let page = 1; page <= 20; page += 1) {
    const data = await fetchJsonOrThrow(
      `${baseUrl}/auth/v1/admin/users?page=${page}&per_page=100`,
      { method: 'GET', headers: buildAdminHeaders(serviceKey) },
      'Auth Admin listUsers'
    );
    const batch = Array.isArray(data?.users) ? data.users : Array.isArray(data) ? data : [];
    all.push(...batch);
    if (batch.length < 100) break;
  }
  return all;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  const sendRecovery = args.has('--send-recovery');

  const baseUrl = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!baseUrl || !serviceKey) {
    console.error(
      '[Vellia Auth Provisioner] Defina SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente (nunca em VITE_*).'
    );
    process.exit(1);
  }

  const headers = buildAdminHeaders(serviceKey);
  const legacyUsers = await fetchJsonOrThrow(
    `${baseUrl}/rest/v1/access_users?select=id,name,login,role,company_scope,status`,
    { method: 'GET', headers },
    'PostgREST access_users'
  );

  const existingAuthUsers = await listAllAuthUsers(baseUrl, serviceKey);

  let existingRbacProfiles = [];
  let rbacTableMissing = false;
  try {
    existingRbacProfiles = await fetchJsonOrThrow(
      `${baseUrl}/rest/v1/user_profiles_rbac?select=id,auth_user_id,legacy_user_id,email,full_name,role,company_scope,active`,
      { method: 'GET', headers },
      'PostgREST user_profiles_rbac'
    );
  } catch (err) {
    if (err.status === 404) {
      rbacTableMissing = true;
    } else {
      throw err;
    }
  }

  const plan = buildAuthProvisioningPlan(legacyUsers, existingAuthUsers, existingRbacProfiles);

  if (!apply) {
    console.log(
      JSON.stringify(
        {
          mode: 'DRY_RUN',
          rbacTableMissing,
          counts: {
            legacyUsers: legacyUsers.length,
            existingAuthUsers: existingAuthUsers.length,
            existingRbacProfiles: existingRbacProfiles.length,
            toCreateInAuth: plan.toCreateInAuth.length,
            toLinkExistingAuth: plan.toLinkExistingAuth.length,
            toUpsertRbac: plan.toUpsertRbac.length,
            skippedInvalid: plan.skippedInvalid.length,
            inactiveUsers: plan.inactiveUsers.length
          },
          plan,
          nextStep: rbacTableMissing
            ? 'Aplique migrations/000_all_v2_migrations_bundle.sql (001–011) antes de executar --apply.'
            : plan.readiness.readyForMigration012
              ? 'Pronto para habilitar VITE_FF_V2_SUPABASE_AUTH=true e aplicar migrations/012_v2_auth_rbac_cutover.sql.'
              : 'Execute com --apply para provisionar os usuários pendentes e sincronizar user_profiles_rbac.'
        },
        null,
        2
      )
    );
    return;
  }

  if (rbacTableMissing) {
    console.error(
      '[Vellia Auth Provisioner] Tabela public.user_profiles_rbac ausente (404). Aplique migrations/000_all_v2_migrations_bundle.sql primeiro.'
    );
    process.exit(1);
  }

  const createdAuthIdsByEmail = new Map();
  for (const item of plan.toCreateInAuth) {
    const randomInitialPassword = crypto.randomBytes(24).toString('base64url');
    const created = await fetchJsonOrThrow(
      `${baseUrl}/auth/v1/admin/users`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: item.email,
          password: randomInitialPassword,
          email_confirm: true,
          app_metadata: {
            vellia_role: item.role,
            company_scope: item.companyScope,
            legacy_user_id: item.legacyUserId
          },
          user_metadata: {
            full_name: item.fullName
          }
        })
      },
      `Auth Admin createUser (${item.email})`
    );
    if (created?.id) {
      createdAuthIdsByEmail.set(item.email, created.id);
    }

    if (sendRecovery) {
      await fetch(`${baseUrl}/auth/v1/recover`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ email: item.email })
      }).catch(() => {});
    }
  }

  const finalUpsertRows = plan.toUpsertRbac.map((row) => ({
    ...row,
    auth_user_id: row.auth_user_id || createdAuthIdsByEmail.get(row.email) || null
  }));

  if (finalUpsertRows.length > 0) {
    await fetchJsonOrThrow(
      `${baseUrl}/rest/v1/user_profiles_rbac?on_conflict=email`,
      {
        method: 'POST',
        headers: buildAdminHeaders(serviceKey, { Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(finalUpsertRows)
      },
      'PostgREST upsert user_profiles_rbac'
    );
  }

  const refreshedRbac = await fetchJsonOrThrow(
    `${baseUrl}/rest/v1/user_profiles_rbac?select=id,auth_user_id,legacy_user_id,email,full_name,role,company_scope,active`,
    { method: 'GET', headers },
    'PostgREST verify user_profiles_rbac'
  );
  const postReadiness = evaluateCutoverReadiness(refreshedRbac, 0);

  console.log(
    JSON.stringify(
      {
        mode: 'APPLY',
        createdInAuth: createdAuthIdsByEmail.size,
        upsertedRbacProfiles: finalUpsertRows.length,
        recoveryEmailsDispatched: sendRecovery ? createdAuthIdsByEmail.size : 0,
        readiness: postReadiness
      },
      null,
      2
    )
  );
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` ||
  process.argv[1]?.endsWith('provision-supabase-auth-users.mjs')
) {
  main().catch((err) => {
    console.error('[Vellia Auth Provisioner] Erro:', err.message);
    process.exit(1);
  });
}
