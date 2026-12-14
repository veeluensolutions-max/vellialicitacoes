/**
 * VELLIA LICITAÇÕES — SERVIÇO DE CRIAÇÃO E GESTÃO DE LOGINS DE ACESSO (NUVEM + LOCAL)
 * Sincroniza logins em tempo real com public.access_users no Supabase e exige login na abertura.
 */

import { EventBus } from './eventBus.js';
import { supabaseClient } from './cloud/supabaseClient.js';
import { hashPassword, verifyPassword, isPasswordHash } from './passwordCrypto.js';
import { recordAuditEvent } from './auditTrailCloudService.js';
import { computeRbacPermissions, assertAuthorizedAction } from './v2/securityGuardService.js';
import { isFeatureEnabled } from '../config/featureFlags.js';

const USERS_STORAGE_KEY = 'vellia_access_logins_v1';
const SESSION_STORAGE_KEY = 'vellia_active_auth_session_v1';
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 60 * 1000;

export const ACCESS_ROLES = [
  {
    id: 'ADMIN',
    label: 'Administrador Total',
    description: 'Acesso completo ao Radar, Editais, Portais Conectados, Auditoria e Criação de Logins.'
  },
  {
    id: 'GESTOR_EMPRESA',
    label: 'Gestor de Empresa',
    description: 'Gestão comercial, aprovações, funil, compras privadas e portais no escopo da empresa.'
  },
  {
    id: 'DIRETORIA',
    label: 'Diretoria / Gestão',
    description: 'Decisões de Concorrer/Descartar, Radar de Serviços, Editais e Portais.'
  },
  {
    id: 'ANALISTA',
    label: 'Analista de Licitações',
    description: 'Operação do Radar, análise de editais, anotações técnicas e acompanhamento.'
  },
  {
    id: 'VISUALIZADOR',
    label: 'Visualizador',
    description: 'Consulta ao Radar de Serviços e visualização dos editais abertos.'
  }
];

export const COMPANY_ACCESS_SCOPES = [
  { id: 'ALL', label: 'Ambas as Empresas (Veeluen & Excelência)' },
  { id: 'veeluen-solutions', label: 'Apenas Veeluen Solutions' },
  { id: 'excelencia-ambiental', label: 'Apenas Excelência Ambiental' }
];

/**
 * Matriz central de permissões reais (RBAC) por perfil e escopo de empresa
 */
export function getUserPermissions(user) {
  return computeRbacPermissions(user);
}

export function matchesCompanyScope(opportunity, scope) {
  if (!scope || scope === 'ALL') return true;
  const comp = (opportunity?.recommendedCompany || '').toLowerCase().trim();
  const explicitScope = opportunity?.companyScope || null;
  if (scope === 'veeluen-solutions') {
    return comp.includes('veeluen') || explicitScope === 'veeluen-solutions';
  }
  if (scope === 'excelencia-ambiental') {
    return comp.includes('excel') || explicitScope === 'excelencia-ambiental';
  }
  return false;
}

/**
 * Hardening Fase 7 (CWE-798): Nenhuma senha em texto puro hardcoded no código-fonte.
 * Em produção, os usuários autenticam contra public.access_users (hashes PBKDF2-SHA256).
 * Em ambiente isolado sem nuvem, exige provisão explícita via variável de ambiente de bootstrap.
 */
function resolveBootstrapAdminPassword() {
  try {
    if (typeof import.meta !== 'undefined' && import.meta.env?.VITE_BOOTSTRAP_ADMIN_PASSWORD) {
      return String(import.meta.env.VITE_BOOTSTRAP_ADMIN_PASSWORD);
    }
    if (typeof process !== 'undefined' && process.env?.VITE_BOOTSTRAP_ADMIN_PASSWORD) {
      return String(process.env.VITE_BOOTSTRAP_ADMIN_PASSWORD);
    }
  } catch { }
  return null;
}

const INITIAL_ADMIN_USER = {
  id: 'usr-master-admin',
  name: 'Administrador Vellia',
  login: 'admin@vellia.com.br',
  password: resolveBootstrapAdminPassword(),
  role: 'ADMIN',
  roleLabel: 'Administrador Total',
  companyScope: 'ALL',
  companyScopeLabel: 'Ambas as Empresas (Veeluen & Excelência)',
  department: 'Diretoria / Administração',
  status: 'ATIVO',
  isMaster: true,
  createdAt: '2026-10-30T12:00:00.000Z',
  lastLogin: null
};

export class AuthAccessService {
  constructor(options = {}) {
    this.client = options.client || supabaseClient;
    this.users = this.loadUsers();
    this.cloudSynced = false;
    this.failedAttempts = new Map();
  }

  _checkThrottle(loginKey) {
    const entry = this.failedAttempts.get(loginKey);
    if (!entry) return { blocked: false };
    if (entry.blockedUntil && Date.now() < entry.blockedUntil) {
      const waitSec = Math.ceil((entry.blockedUntil - Date.now()) / 1000);
      return {
        blocked: true,
        message: `Muitas tentativas falhas seguidas. Aguarde ${waitSec}s antes de tentar novamente.`
      };
    }
    if (entry.blockedUntil && Date.now() >= entry.blockedUntil) {
      this.failedAttempts.delete(loginKey);
    }
    return { blocked: false };
  }

  _registerFailedAttempt(loginKey) {
    const entry = this.failedAttempts.get(loginKey) || { count: 0, blockedUntil: null };
    const nextCount = entry.count + 1;
    const blockedUntil = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS ? Date.now() + LOGIN_LOCKOUT_MS : null;
    this.failedAttempts.set(loginKey, { count: nextCount, blockedUntil });
  }

  _clearFailedAttempts(loginKey) {
    this.failedAttempts.delete(loginKey);
  }

  loadUsers() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(USERS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
        window.localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify([INITIAL_ADMIN_USER]));
      }
    } catch (e) {
      console.warn('Erro ao carregar logins de acesso:', e);
    }
    return [INITIAL_ADMIN_USER];
  }

  saveUsers(users) {
    this.users = users;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(USERS_STORAGE_KEY, JSON.stringify(users));
      }
      EventBus.emit('vellia-access-users-updated', { users: this.users });
    } catch (e) {
      console.warn('Erro ao salvar logins de acesso:', e);
    }
  }

  getUsers() {
    return [...this.users];
  }

  _mapRbacProfileToSessionUser(profile, fallbackEmail = '') {
    if (!profile || profile.active === false) return null;
    const roleMeta = ACCESS_ROLES.find((r) => r.id === profile.role) || ACCESS_ROLES[4];
    const scopeMeta = COMPANY_ACCESS_SCOPES.find((s) => s.id === profile.company_scope) || COMPANY_ACCESS_SCOPES[0];
    const email = String(profile.email || fallbackEmail || '').trim().toLowerCase();
    return {
      id: profile.legacy_user_id || profile.id || profile.auth_user_id,
      rbacProfileId: profile.id || null,
      authUserId: profile.auth_user_id || null,
      name: String(profile.full_name || email || 'Usuário Vellia').trim(),
      login: email,
      role: roleMeta.id,
      roleLabel: roleMeta.label,
      companyScope: scopeMeta.id,
      companyScopeLabel: scopeMeta.label,
      department: 'Sessão Supabase Auth (RBAC)',
      status: 'ATIVO',
      isMaster: roleMeta.id === 'ADMIN',
      authProvider: 'supabase_jwt',
      lastLogin: new Date().toISOString()
    };
  }

  _persistJwtSession(sessionUser, { rememberMe = true } = {}) {
    try {
      if (typeof window !== 'undefined') {
        const sessionPayload = JSON.stringify({
          userId: sessionUser.id,
          authUserId: sessionUser.authUserId,
          authProvider: 'supabase_jwt',
          loginAt: sessionUser.lastLogin,
          userSnapshot: {
            id: sessionUser.id,
            rbacProfileId: sessionUser.rbacProfileId,
            authUserId: sessionUser.authUserId,
            name: sessionUser.name,
            login: sessionUser.login,
            role: sessionUser.role,
            roleLabel: sessionUser.roleLabel,
            companyScope: sessionUser.companyScope,
            companyScopeLabel: sessionUser.companyScopeLabel,
            department: sessionUser.department,
            status: 'ATIVO',
            isMaster: sessionUser.isMaster,
            authProvider: 'supabase_jwt',
            lastLogin: sessionUser.lastLogin
          }
        });
        if (rememberMe && window.localStorage) {
          window.localStorage.setItem(SESSION_STORAGE_KEY, sessionPayload);
          if (window.sessionStorage) window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
        } else if (window.sessionStorage) {
          window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionPayload);
          if (window.localStorage) window.localStorage.removeItem(SESSION_STORAGE_KEY);
        }
      }
    } catch {}

    EventBus.emit('vellia-auth-session-changed', { user: sessionUser });
    recordAuditEvent({
      userName: sessionUser.name,
      module: 'ACESSOS_SEGURANCA',
      action: 'LOGIN_SUCESSO',
      object: `${sessionUser.login} (${sessionUser.roleLabel}) [Auth JWT]`,
      diffAfter: {
        role: sessionUser.role,
        companyScope: sessionUser.companyScope,
        authProvider: 'supabase_jwt'
      },
      result: 'SUCESSO'
    });
    return { success: true, user: sessionUser, authProvider: 'supabase_jwt' };
  }

  /**
   * Lê a sessão ativa (exige login na abertura se não houver sessão salva)
   */
  getCurrentSession() {
    try {
      if (typeof window !== 'undefined') {
        const raw =
          (window.localStorage && window.localStorage.getItem(SESSION_STORAGE_KEY)) ||
          (window.sessionStorage && window.sessionStorage.getItem(SESSION_STORAGE_KEY));

        if (raw) {
          const session = JSON.parse(raw);
          if (
            session &&
            (session.authProvider === 'supabase_jwt' || session.authProvider === 'neon_jwt') &&
            session.userSnapshot
          ) {
            const authMeta = this.client.getAuthSessionMeta();
            if (authMeta.hasJwt || authMeta.hasRefreshToken) {
              return session.userSnapshot;
            }
            return null;
          }
          if (session && session.userId) {
            const existing = this.users.find(u => u.id === session.userId && u.status === 'ATIVO');
            if (existing) return existing;
          }
        }
      }
    } catch { }
    return null;
  }

  /**
   * Restaura e renova sessão Supabase Auth na abertura da aplicação, revalidando public.user_profiles_rbac.
   * Se o usuário foi desativado/revogado no banco, encerra a sessão imediatamente (fail-closed).
   */
  async restoreSupabaseSessionIfNeeded({ fetchImpl } = {}) {
    if (!isFeatureEnabled('v2SupabaseAuth')) return { restored: false, reason: 'flag_disabled' };
    const authMeta = this.client.getAuthSessionMeta();
    if (!authMeta.hasJwt && !authMeta.hasRefreshToken) {
      return { restored: false, reason: 'no_jwt_session' };
    }

    let authUserId = null;
    try {
      if (typeof window !== 'undefined') {
        const raw =
          (window.localStorage && window.localStorage.getItem(SESSION_STORAGE_KEY)) ||
          (window.sessionStorage && window.sessionStorage.getItem(SESSION_STORAGE_KEY));
        if (raw) {
          const parsed = JSON.parse(raw);
          authUserId = parsed?.authUserId || parsed?.userSnapshot?.authUserId || null;
        }
      }
    } catch {}

    if (authMeta.needsRefresh) {
      const refreshed = await this.client.refreshAuthSession({ fetchImpl });
      if (!refreshed.ok) {
        this.logout();
        return { restored: false, reason: 'refresh_failed' };
      }
      if (refreshed.user?.id) authUserId = refreshed.user.id;
    }

    if (!authUserId) return { restored: true, revalidated: false };

    const rbacRes = await this.client.fetchMyRbacProfile(authUserId, { fetchImpl });
    if (rbacRes.ok && rbacRes.profile) {
      const freshUser = this._mapRbacProfileToSessionUser(rbacRes.profile);
      if (freshUser) {
        const rememberMe = Boolean(typeof window !== 'undefined' && window.localStorage?.getItem(SESSION_STORAGE_KEY));
        this._persistJwtSession(freshUser, { rememberMe });
        return { restored: true, revalidated: true, user: freshUser };
      }
    }
    if (rbacRes.ok && !rbacRes.profile) {
      this.logout();
      return { restored: false, reason: 'rbac_profile_revoked' };
    }
    return { restored: true, revalidated: false, reason: rbacRes.reason || 'rbac_unavailable' };
  }

  /**
   * Sincroniza lista de logins com a tabela public.access_users do Supabase
   */
  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) return { synced: false, count: this.users.length };

    try {
      const remoteUsers = await supabaseClient.fetchAccessUsers();

      if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
        // Migra automaticamente eventuais senhas legadas em texto puro para hash PBKDF2-SHA256
        const upgradedUsers = [];
        let needsCloudUpgrade = false;
        for (const u of remoteUsers) {
          if (u.password && !isPasswordHash(u.password)) {
            try {
              const hashed = await hashPassword(u.password);
              upgradedUsers.push({ ...u, password: hashed });
              needsCloudUpgrade = true;
            } catch {
              upgradedUsers.push(u);
            }
          } else {
            upgradedUsers.push(u);
          }
        }

        this.saveUsers(upgradedUsers);
        this.cloudSynced = true;

        if (needsCloudUpgrade) {
          supabaseClient.bulkUpsertAccessUsers(upgradedUsers).catch(() => { });
        }

        // Revalida sessão ativa contra dados atualizados da nuvem
        const activeSession = this.getCurrentSession();
        const rawLocalSession =
          typeof window !== 'undefined' &&
          ((window.localStorage && window.localStorage.getItem(SESSION_STORAGE_KEY)) ||
            (window.sessionStorage && window.sessionStorage.getItem(SESSION_STORAGE_KEY)));

        if (rawLocalSession && !activeSession) {
          // Usuário da sessão atual foi bloqueado ou removido em outro dispositivo
          this.logout();
        } else if (activeSession) {
          EventBus.emit('vellia-auth-session-changed', { user: activeSession });
        }

        return { synced: true, direction: 'pull', count: upgradedUsers.length, upgraded: needsCloudUpgrade };
      }

      // Banco ainda vazio: criptografa senhas antes de enviar à nuvem
      const preparedUsers = [];
      for (const u of this.users) {
        if (u.password && !isPasswordHash(u.password)) {
          preparedUsers.push({ ...u, password: await hashPassword(u.password) });
        } else {
          preparedUsers.push(u);
        }
      }
      this.saveUsers(preparedUsers);
      await supabaseClient.bulkUpsertAccessUsers(preparedUsers);
      this.cloudSynced = true;
      return { synced: true, direction: 'seed', count: preparedUsers.length };
    } catch (err) {
      console.warn('[AuthAccessService] Falha suave ao sincronizar logins com Supabase:', err.message);
      return { synced: false, error: err.message, count: this.users.length };
    }
  }

  /**
   * Aplica evento WebSocket Realtime recebido da tabela public.access_users (sem eco para nuvem)
   */
  applyRealtimeChange(eventType, record, oldRecord) {
    if (eventType === 'DELETE' && oldRecord?.id) {
      this.users = this.users.filter((u) => u.id !== oldRecord.id);
      this.saveUsers(this.users);
    } else if ((eventType === 'INSERT' || eventType === 'UPDATE') && record) {
      const mapped = supabaseClient.mapUserFromDb(record);
      if (!mapped?.id) return;
      const idx = this.users.findIndex((u) => u.id === mapped.id);
      if (idx >= 0) {
        this.users[idx] = mapped;
      } else {
        this.users.push(mapped);
      }
      this.saveUsers([...this.users]);
    }

    // Revalida sessão local instantaneamente (ex.: se o admin bloqueou ou alterou perfil deste usuário)
    const rawLocalSession =
      typeof window !== 'undefined' &&
      ((window.localStorage && window.localStorage.getItem(SESSION_STORAGE_KEY)) ||
        (window.sessionStorage && window.sessionStorage.getItem(SESSION_STORAGE_KEY)));
    const activeSession = this.getCurrentSession();
    if (rawLocalSession && !activeSession) {
      this.logout();
    } else if (activeSession) {
      EventBus.emit('vellia-auth-session-changed', { user: activeSession });
    }
  }

  /**
   * Persiste sessão autenticada após validação de senha
   */
  _finalizeSession(userIndex, { rememberMe = true, upgradedPasswordHash = null } = {}) {
    const user = this.users[userIndex];
    const updatedUser = {
      ...user,
      ...(upgradedPasswordHash ? { password: upgradedPasswordHash } : {}),
      lastLogin: new Date().toISOString()
    };
    this.users[userIndex] = updatedUser;
    this.saveUsers(this.users);

    // Atualiza last_login (e eventual upgrade de hash) na nuvem em background
    supabaseClient.upsertAccessUser(updatedUser).catch(() => { });

    try {
      if (typeof window !== 'undefined') {
        const sessionPayload = JSON.stringify({
          userId: updatedUser.id,
          loginAt: updatedUser.lastLogin
        });
        if (rememberMe && window.localStorage) {
          window.localStorage.setItem(SESSION_STORAGE_KEY, sessionPayload);
          if (window.sessionStorage) window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
        } else if (window.sessionStorage) {
          window.sessionStorage.setItem(SESSION_STORAGE_KEY, sessionPayload);
          if (window.localStorage) window.localStorage.removeItem(SESSION_STORAGE_KEY);
        }
      }
    } catch { }

    EventBus.emit('vellia-auth-session-changed', { user: updatedUser });
    recordAuditEvent({
      userName: updatedUser.name,
      module: 'ACESSOS_SEGURANCA',
      action: 'LOGIN_SUCESSO',
      object: `${updatedUser.login} (${updatedUser.roleLabel})`,
      diffAfter: { role: updatedUser.role, companyScope: updatedUser.companyScope },
      result: 'SUCESSO'
    });
    return { success: true, user: updatedUser };
  }

  /**
   * Autenticação síncrona local (compatibilidade para senhas legadas não-hasheadas)
   */
  authenticate(loginInput, passwordInput, { rememberMe = true } = {}) {
    const cleanLogin = String(loginInput || '').trim().toLowerCase();
    const cleanPass = String(passwordInput || '').trim();

    if (!cleanLogin || !cleanPass) {
      return { success: false, message: 'Informe o e-mail/usuário e a senha de acesso.' };
    }

    const userIndex = this.users.findIndex(
      u => u.login.toLowerCase() === cleanLogin || u.name.toLowerCase() === cleanLogin
    );

    if (userIndex === -1) {
      return { success: false, message: 'Login ou e-mail não encontrado.' };
    }

    const user = this.users[userIndex];
    if (user.status !== 'ATIVO') {
      return { success: false, message: 'Este login está temporariamente bloqueado/inativo.' };
    }

    if (!user.password || isPasswordHash(user.password)) {
      return { success: false, message: 'Use a autenticação criptografada (PBKDF2) para validar suas credenciais.' };
    }

    if (user.password !== cleanPass) {
      return { success: false, message: 'Senha incorreta. Verifique suas credenciais.' };
    }

    return this._finalizeSession(userIndex, { rememberMe });
  }

  /**
   * Autenticação segura:
   * - Quando `v2SupabaseAuth` está ativa, autentica primeiro via Supabase Auth (GoTrue JWT) e resolve
   *   papel/empresa exclusivamente via `public.user_profiles_rbac` (nunca via `user_metadata`).
   * - Em modo transição (`v2SupabaseAuthStrict=false`), mantém fallback PBKDF2-SHA256 sobre `access_users`.
   * - Em modo estrito pós-cutover 012 (`v2SupabaseAuthStrict=true`), bloqueia login legado.
   */
  async authenticateAsync(loginInput, passwordInput, { rememberMe = true, fetchImpl } = {}) {
    const cleanLogin = String(loginInput || '').trim().toLowerCase();
    const cleanPass = String(passwordInput || '').trim();

    if (!cleanLogin || !cleanPass) {
      return { success: false, message: 'Informe o e-mail/usuário e a senha de acesso.' };
    }

    const throttle = this._checkThrottle(cleanLogin);
    if (throttle.blocked) {
      recordAuditEvent({
        userName: cleanLogin,
        module: 'ACESSOS_SEGURANCA',
        action: 'LOGIN_FALHA',
        object: `${cleanLogin} — bloqueio temporário por tentativas excessivas`,
        result: 'NEGADO'
      });
      return { success: false, message: throttle.message };
    }

    // Fluxo nativo Neon/Vercel: valida login/senha no servidor (POST /api/auth/login) sem expor password_hash
    const isNeonApiBackend =
      this.client.isConfigured() &&
      Boolean(this.client.config?.url) &&
      !/\.supabase\.co\b/i.test(this.client.config.url);

    if (isNeonApiBackend) {
      const effectiveFetch = fetchImpl || globalThis.fetch;
      try {
        const resp = await effectiveFetch(`${this.client.config.url}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ login: cleanLogin, password: cleanPass })
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.ok && data?.user) {
          this._clearFailedAttempts(cleanLogin);
          if (data.token) {
            this.client.setAuthSession({
              accessToken: data.token,
              refreshToken: null,
              expiresAt: data.expiresAt || null,
              rememberMe
            });
          }
          const neonUser = { ...data.user, authProvider: 'neon_jwt' };
          return this._persistJwtSession(neonUser, { rememberMe });
        }
        if (resp.status === 401 || resp.status === 403) {
          const failState = this._registerFailedAttempt(cleanLogin);
          return {
            success: false,
            message:
              failState.blockedUntil
                ? 'Muitas tentativas incorretas. Aguarde 60 segundos antes de tentar novamente.'
                : data?.message || 'Login ou senha inválidos.'
          };
        }
      } catch (err) {
        console.warn('[AuthAccessService] Falha ao contatar /api/auth/login:', err.message);
      }
    }

    const useSupabaseAuth = isFeatureEnabled('v2SupabaseAuth');
    const strictSupabaseAuth = useSupabaseAuth && isFeatureEnabled('v2SupabaseAuthStrict');

    if (useSupabaseAuth && this.client.isConfigured()) {
      if (!cleanLogin.includes('@') && strictSupabaseAuth) {
        return { success: false, message: 'Informe um endereço de e-mail corporativo válido para entrar.' };
      }

      if (cleanLogin.includes('@')) {
        const authRes = await this.client.signInWithPassword(cleanLogin, cleanPass, { rememberMe, fetchImpl });
        if (authRes.ok && authRes.user?.id) {
          const rbacRes = await this.client.fetchMyRbacProfile(authRes.user.id, { fetchImpl });
          if (rbacRes.ok && rbacRes.profile) {
            const jwtUser = this._mapRbacProfileToSessionUser(rbacRes.profile, cleanLogin);
            if (jwtUser) {
              this._clearFailedAttempts(cleanLogin);
              return this._persistJwtSession(jwtUser, { rememberMe });
            }
          }

          // Migração 007 ainda não aplicada no banco em modo transição -> usa metadados locais sem elevar papel
          if (rbacRes.migrationPending && !strictSupabaseAuth) {
            const legacyMatch = this.users.find(
              (u) => u.login.toLowerCase() === cleanLogin && u.status === 'ATIVO'
            );
            if (legacyMatch) {
              this._clearFailedAttempts(cleanLogin);
              return this._persistJwtSession(
                {
                  ...legacyMatch,
                  authUserId: authRes.user.id,
                  authProvider: 'supabase_jwt',
                  lastLogin: new Date().toISOString()
                },
                { rememberMe }
              );
            }
          }

          // Fail-closed: autenticado no GoTrue, mas sem perfil RBAC ativo -> revoga sessão imediatamente
          await this.client.signOutAuth({ fetchImpl });
          this._registerFailedAttempt(cleanLogin);
          recordAuditEvent({
            userName: cleanLogin,
            module: 'ACESSOS_SEGURANCA',
            action: 'LOGIN_FALHA',
            object: `${cleanLogin} — conta sem perfil RBAC ativo em user_profiles_rbac`,
            result: 'NEGADO'
          });
          return {
            success: false,
            message: 'Conta autenticada, mas sem perfil RBAC ativo no Vellia. Solicite ativação ao Administrador.'
          };
        }

        if (strictSupabaseAuth) {
          this._registerFailedAttempt(cleanLogin);
          recordAuditEvent({
            userName: cleanLogin,
            module: 'ACESSOS_SEGURANCA',
            action: 'LOGIN_FALHA',
            object: `${cleanLogin} — credenciais rejeitadas pelo Supabase Auth (${authRes.errorCode || authRes.status})`,
            result: 'NEGADO'
          });
          return {
            success: false,
            message:
              authRes.status === 402 || authRes.status === 429
                ? 'Serviço de autenticação temporariamente indisponível. Tente novamente em instantes.'
                : 'E-mail ou senha incorretos. Verifique suas credenciais.'
          };
        }
      }
    }

    try {
      await Promise.race([
        this.syncWithCloud(),
        new Promise((resolve) => setTimeout(resolve, 3500))
      ]);
    } catch { }

    const userIndex = this.users.findIndex(
      u => u.login.toLowerCase() === cleanLogin || u.name.toLowerCase() === cleanLogin
    );

    if (userIndex === -1) {
      this._registerFailedAttempt(cleanLogin);
      return { success: false, message: 'Login ou e-mail não encontrado.' };
    }

    const user = this.users[userIndex];
    if (user.status !== 'ATIVO') {
      recordAuditEvent({
        userName: user.name || cleanLogin,
        module: 'ACESSOS_SEGURANCA',
        action: 'LOGIN_FALHA',
        object: `${cleanLogin} — conta bloqueada/inativa`,
        result: 'NEGADO'
      });
      return { success: false, message: 'Este login está temporariamente bloqueado/inativo.' };
    }

    if (!user.password) {
      return {
        success: false,
        message: 'Credencial não sincronizada com o servidor. Verifique a conexão com o Supabase.'
      };
    }

    const check = await verifyPassword(cleanPass, user.password);
    if (!check.valid) {
      this._registerFailedAttempt(cleanLogin);
      recordAuditEvent({
        userName: user.name || cleanLogin,
        module: 'ACESSOS_SEGURANCA',
        action: 'LOGIN_FALHA',
        object: `${cleanLogin} — senha incorreta`,
        result: 'NEGADO'
      });
      return { success: false, message: 'Senha incorreta. Verifique suas credenciais.' };
    }

    this._clearFailedAttempts(cleanLogin);

    let upgradedHash = null;
    if (check.needsUpgrade) {
      try {
        upgradedHash = await hashPassword(cleanPass);
      } catch { }
    }

    return this._finalizeSession(userIndex, { rememberMe, upgradedPasswordHash: upgradedHash });
  }

  logout() {
    const active = this.getCurrentSession();
    if (active) {
      recordAuditEvent({
        userName: active.name,
        module: 'ACESSOS_SEGURANCA',
        action: 'LOGOUT',
        object: active.login,
        result: 'SUCESSO'
      });
    }
    this.client.signOutAuth().catch(() => {});
    try {
      if (typeof window !== 'undefined') {
        if (window.localStorage) window.localStorage.removeItem(SESSION_STORAGE_KEY);
        if (window.sessionStorage) window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch { }
    EventBus.emit('vellia-auth-session-changed', { user: null });
  }

  _assertAdminActor(actor = null) {
    const resolved = actor || this.getCurrentSession();
    if (resolved || typeof window !== 'undefined') {
      assertAuthorizedAction(resolved, 'canManageAccess');
    }
  }

  async createUserAsync({ name, login, password, role = 'ANALISTA', companyScope = 'ALL', department = '' }, actor = null) {
    this._assertAdminActor(actor);
    const cleanPassword = String(password || '').trim();
    if (!cleanPassword || cleanPassword.length < 4) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }
    const hashedPassword = await hashPassword(cleanPassword);
    const created = this.createUser({
      name,
      login,
      password: hashedPassword,
      role,
      companyScope,
      department
    }, actor);
    if (supabaseClient.isConfigured()) {
      try {
        await supabaseClient.upsertAccessUser(created);
      } catch (err) {
        this.users = this.users.filter((u) => u.id !== created.id);
        this.saveUsers(this.users);
        throw new Error(`Não foi possível salvar na nuvem (Neon): ${err.message}. Faça login novamente se a sessão expirou.`);
      }
    }
    return created;
  }

  async updateUserAsync(id, fields, actor = null) {
    this._assertAdminActor(actor);
    const nextFields = { ...fields };
    const rawPass = fields.password !== undefined ? String(fields.password || '').trim() : '';

    if (rawPass) {
      if (rawPass.length < 4) {
        throw new Error('A nova senha deve ter pelo menos 4 caracteres.');
      }
      nextFields.password = await hashPassword(rawPass);
    } else {
      // Em edição, campo de senha em branco preserva o hash atual
      delete nextFields.password;
    }

    const updated = this.updateUser(id, nextFields, actor);
    if (updated && supabaseClient.isConfigured()) {
      try {
        await supabaseClient.upsertAccessUser(updated);
      } catch (err) {
        throw new Error(`Não foi possível atualizar na nuvem (Neon): ${err.message}. Faça login novamente se a sessão expirou.`);
      }
    }
    return updated;
  }

  createUser({ name, login, password, role = 'ANALISTA', companyScope = 'ALL', department = '' }, actor = null) {
    this._assertAdminActor(actor);
    const cleanName = String(name || '').trim();
    const cleanLogin = String(login || '').trim().toLowerCase();
    const cleanPassword = String(password || '').trim();

    if (!cleanName) throw new Error('Informe o nome do usuário.');
    if (!cleanLogin) throw new Error('Informe o e-mail ou nome de login.');
    if (!cleanPassword || cleanPassword.length < 4) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }

    if (this.users.some(u => u.login.toLowerCase() === cleanLogin)) {
      throw new Error(`O login "${cleanLogin}" já está cadastrado.`);
    }

    const roleMeta = ACCESS_ROLES.find(r => r.id === role) || ACCESS_ROLES[2];
    const scopeMeta = COMPANY_ACCESS_SCOPES.find(s => s.id === companyScope) || COMPANY_ACCESS_SCOPES[0];

    const newUser = {
      id: `usr-${Date.now().toString(36)}`,
      name: cleanName,
      login: cleanLogin,
      password: cleanPassword,
      role: roleMeta.id,
      roleLabel: roleMeta.label,
      companyScope: scopeMeta.id,
      companyScopeLabel: scopeMeta.label,
      department: String(department || '').trim() || 'Licitações & Comercial',
      status: 'ATIVO',
      isMaster: false,
      createdAt: new Date().toISOString(),
      lastLogin: null
    };

    this.users.push(newUser);
    this.saveUsers(this.users);
    supabaseClient.upsertAccessUser(newUser).catch((err) => {
      console.warn('[AuthAccessService] Falha ao gravar novo usuário na nuvem:', err.message);
    });
    recordAuditEvent({
      module: 'ACESSOS_SEGURANCA',
      action: 'CRIAR_USUARIO',
      object: `${newUser.name} (${newUser.login})`,
      diffAfter: { role: newUser.role, companyScope: newUser.companyScope, status: newUser.status },
      result: 'SUCESSO'
    });
    return newUser;
  }

  updateUser(id, fields, actor = null) {
    this._assertAdminActor(actor);
    const idx = this.users.findIndex(u => u.id === id);
    if (idx === -1) return null;

    const current = this.users[idx];
    const cleanName = fields.name !== undefined ? String(fields.name).trim() : current.name;
    const cleanLogin = fields.login !== undefined ? String(fields.login).trim().toLowerCase() : current.login;
    const cleanPassword = fields.password !== undefined ? String(fields.password).trim() : current.password;
    const cleanDepartment = fields.department !== undefined ? String(fields.department).trim() : current.department;

    if (!cleanName) throw new Error('Informe o nome completo do usuário.');
    if (!cleanLogin) throw new Error('Informe o e-mail ou login de acesso.');
    if (fields.password !== undefined && (!cleanPassword || cleanPassword.length < 4)) {
      throw new Error('A senha deve ter pelo menos 4 caracteres.');
    }

    const duplicate = this.users.some(u => u.id !== id && u.login.toLowerCase() === cleanLogin);
    if (duplicate) {
      throw new Error(`O login "${cleanLogin}" já está sendo utilizado por outro usuário.`);
    }

    const nextRole = fields.role || current.role;
    if (current.isMaster && nextRole !== 'ADMIN' && this.users.filter(u => u.role === 'ADMIN' && u.status === 'ATIVO').length <= 1) {
      throw new Error('É necessário manter pelo menos um Administrador Total ativo.');
    }

    const nextScope = fields.companyScope || current.companyScope;
    const roleMeta = ACCESS_ROLES.find(r => r.id === nextRole) || ACCESS_ROLES[2];
    const scopeMeta = COMPANY_ACCESS_SCOPES.find(s => s.id === nextScope) || COMPANY_ACCESS_SCOPES[0];

    const updatedUser = {
      ...current,
      ...fields,
      name: cleanName,
      login: cleanLogin,
      password: cleanPassword,
      department: cleanDepartment || 'Licitações & Comercial',
      role: roleMeta.id,
      roleLabel: roleMeta.label,
      companyScope: scopeMeta.id,
      companyScopeLabel: scopeMeta.label
    };

    this.users[idx] = updatedUser;
    this.saveUsers(this.users);
    supabaseClient.upsertAccessUser(updatedUser).catch((err) => {
      console.warn('[AuthAccessService] Falha ao atualizar usuário na nuvem:', err.message);
    });
    recordAuditEvent({
      module: 'ACESSOS_SEGURANCA',
      action: 'EDITAR_USUARIO',
      object: `${updatedUser.name} (${updatedUser.login})`,
      diffBefore: { role: current.role, companyScope: current.companyScope, status: current.status },
      diffAfter: { role: updatedUser.role, companyScope: updatedUser.companyScope, status: updatedUser.status },
      result: 'SUCESSO'
    });

    // Propaga mudança para Sidebar/Header se o editado for o usuário atual
    const active = this.getCurrentSession();
    if (active && active.id === updatedUser.id) {
      EventBus.emit('vellia-auth-session-changed', { user: updatedUser });
    }

    return updatedUser;
  }

  toggleStatus(id, actor = null) {
    this._assertAdminActor(actor);
    const idx = this.users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    if (this.users[idx].isMaster && this.users.filter(u => u.status === 'ATIVO').length <= 1) {
      throw new Error('Não é possível bloquear o único administrador ativo.');
    }
    const prevStatus = this.users[idx].status;
    const nextStatus = prevStatus === 'ATIVO' ? 'BLOQUEADO' : 'ATIVO';
    const updated = { ...this.users[idx], status: nextStatus };
    this.users[idx] = updated;
    this.saveUsers(this.users);
    supabaseClient.upsertAccessUser(updated).catch(() => { });
    recordAuditEvent({
      module: 'ACESSOS_SEGURANCA',
      action: 'ALTERAR_STATUS_USUARIO',
      object: `${updated.name} (${updated.login})`,
      diffBefore: { status: prevStatus },
      diffAfter: { status: nextStatus },
      result: 'SUCESSO'
    });
    return updated;
  }

  deleteUser(id, actor = null) {
    this._assertAdminActor(actor);
    const target = this.users.find(u => u.id === id);
    if (!target) return false;
    if (target.isMaster && this.users.length <= 1) {
      throw new Error('Não é possível remover o administrador principal.');
    }
    this.users = this.users.filter(u => u.id !== id);
    this.saveUsers(this.users);
    supabaseClient.deleteAccessUser(id).catch(() => { });
    recordAuditEvent({
      module: 'ACESSOS_SEGURANCA',
      action: 'EXCLUIR_USUARIO',
      object: `${target.name} (${target.login})`,
      diffBefore: { role: target.role, companyScope: target.companyScope },
      result: 'SUCESSO'
    });
    return true;
  }
}

export const authAccessService = new AuthAccessService();
export default authAccessService;
