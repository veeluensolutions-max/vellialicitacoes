/**
 * VELLIA LICITAÇÕES — SERVIÇO DE CRIAÇÃO E GESTÃO DE LOGINS DE ACESSO (NUVEM + LOCAL)
 * Sincroniza logins em tempo real com public.access_users no Supabase e exige login na abertura.
 */

import { EventBus } from './eventBus.js';
import { supabaseClient } from './cloud/supabaseClient.js';

const USERS_STORAGE_KEY = 'vellia_access_logins_v1';
const SESSION_STORAGE_KEY = 'vellia_active_auth_session_v1';

export const ACCESS_ROLES = [
  {
    id: 'ADMIN',
    label: 'Administrador Total',
    description: 'Acesso completo ao Radar, Editais, Portais Conectados e Criação de Logins.'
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
  const role = String(user?.role || 'VISUALIZADOR').toUpperCase();
  const scope = user?.companyScope || 'ALL';
  const lockedCompanyScope =
    scope === 'veeluen-solutions' || scope === 'excelencia-ambiental' ? scope : null;

  const isAdmin = role === 'ADMIN';
  const isDiretoria = role === 'DIRETORIA';
  const isAnalista = role === 'ANALISTA';
  const isVisualizador = !isAdmin && !isDiretoria && !isAnalista;

  return {
    role,
    isAdmin,
    isDiretoria,
    isAnalista,
    isVisualizador,
    canManageAccess: isAdmin,
    canManagePortals: isAdmin || isDiretoria,
    canSyncPortals: isAdmin || isDiretoria || isAnalista,
    canDecideOpportunities: isAdmin || isDiretoria || isAnalista,
    canEditNotes: isAdmin || isDiretoria || isAnalista,
    canCreateOpportunity: isAdmin || isDiretoria || isAnalista,
    canExportReports: true,
    lockedCompanyScope,
    canSwitchCompanyScope: !lockedCompanyScope,
    allowedCompanyName:
      lockedCompanyScope === 'veeluen-solutions'
        ? 'Veeluen Solutions'
        : lockedCompanyScope === 'excelencia-ambiental'
          ? 'Excelência Ambiental'
          : null
  };
}

export function matchesCompanyScope(opportunity, scope) {
  if (!scope || scope === 'ALL') return true;
  const comp = (opportunity?.recommendedCompany || '').toLowerCase();
  if (scope === 'veeluen-solutions') {
    return comp.includes('veeluen') || !comp || opportunity?.companyScope === 'veeluen-solutions';
  }
  if (scope === 'excelencia-ambiental') {
    return comp.includes('excel') || opportunity?.companyScope === 'excelencia-ambiental';
  }
  return true;
}

const INITIAL_ADMIN_USER = {
  id: 'usr-master-admin',
  name: 'Administrador Vellia',
  login: 'admin@vellia.com.br',
  password: 'Vellia@2026',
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

class AuthAccessService {
  constructor() {
    this.users = this.loadUsers();
    this.cloudSynced = false;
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
          if (session && session.userId) {
            const existing = this.users.find(u => u.id === session.userId && u.status === 'ATIVO');
            if (existing) return existing;
          }
        }
      }
    } catch {}
    return null;
  }

  /**
   * Sincroniza lista de logins com a tabela public.access_users do Supabase
   */
  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) return { synced: false, count: this.users.length };

    try {
      const remoteUsers = await supabaseClient.fetchAccessUsers();

      if (Array.isArray(remoteUsers) && remoteUsers.length > 0) {
        this.saveUsers(remoteUsers);
        this.cloudSynced = true;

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

        return { synced: true, direction: 'pull', count: remoteUsers.length };
      }

      // Banco ainda vazio: envia os usuários locais (incluindo admin padrão) para a nuvem
      await supabaseClient.bulkUpsertAccessUsers(this.users);
      this.cloudSynced = true;
      return { synced: true, direction: 'seed', count: this.users.length };
    } catch (err) {
      console.warn('[AuthAccessService] Falha suave ao sincronizar logins com Supabase:', err.message);
      return { synced: false, error: err.message, count: this.users.length };
    }
  }

  /**
   * Autenticação síncrona local (mantida para compatibilidade)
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

    if (user.password !== cleanPass) {
      return { success: false, message: 'Senha incorreta. Verifique suas credenciais.' };
    }

    const updatedUser = {
      ...user,
      lastLogin: new Date().toISOString()
    };
    this.users[userIndex] = updatedUser;
    this.saveUsers(this.users);

    // Atualiza last_login na nuvem em background
    supabaseClient.upsertAccessUser(updatedUser).catch(() => {});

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
    } catch {}

    EventBus.emit('vellia-auth-session-changed', { user: updatedUser });
    return { success: true, user: updatedUser };
  }

  /**
   * Autenticação assíncrona com sincronização prévia no Supabase (permite entrar em qualquer PC)
   */
  async authenticateAsync(loginInput, passwordInput, { rememberMe = true } = {}) {
    try {
      await Promise.race([
        this.syncWithCloud(),
        new Promise((resolve) => setTimeout(resolve, 3500))
      ]);
    } catch {}
    return this.authenticate(loginInput, passwordInput, { rememberMe });
  }

  logout() {
    try {
      if (typeof window !== 'undefined') {
        if (window.localStorage) window.localStorage.removeItem(SESSION_STORAGE_KEY);
        if (window.sessionStorage) window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {}
    EventBus.emit('vellia-auth-session-changed', { user: null });
  }

  createUser({ name, login, password, role = 'ANALISTA', companyScope = 'ALL', department = '' }) {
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
    return newUser;
  }

  updateUser(id, fields) {
    const idx = this.users.findIndex(u => u.id === id);
    if (idx === -1) return null;

    const current = this.users[idx];
    const cleanName = fields.name !== undefined ? String(fields.name).trim() : current.name;
    const cleanLogin = fields.login !== undefined ? String(fields.login).trim().toLowerCase() : current.login;
    const cleanPassword = fields.password !== undefined ? String(fields.password).trim() : current.password;
    const cleanDepartment = fields.department !== undefined ? String(fields.department).trim() : current.department;

    if (!cleanName) throw new Error('Informe o nome completo do usuário.');
    if (!cleanLogin) throw new Error('Informe o e-mail ou login de acesso.');
    if (!cleanPassword || cleanPassword.length < 4) {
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

    // Propaga mudança para Sidebar/Header se o editado for o usuário atual
    const active = this.getCurrentSession();
    if (active && active.id === updatedUser.id) {
      EventBus.emit('vellia-auth-session-changed', { user: updatedUser });
    }

    return updatedUser;
  }

  toggleStatus(id) {
    const idx = this.users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    if (this.users[idx].isMaster && this.users.filter(u => u.status === 'ATIVO').length <= 1) {
      throw new Error('Não é possível bloquear o único administrador ativo.');
    }
    const nextStatus = this.users[idx].status === 'ATIVO' ? 'BLOQUEADO' : 'ATIVO';
    const updated = { ...this.users[idx], status: nextStatus };
    this.users[idx] = updated;
    this.saveUsers(this.users);
    supabaseClient.upsertAccessUser(updated).catch(() => {});
    return updated;
  }

  deleteUser(id) {
    const target = this.users.find(u => u.id === id);
    if (!target) return false;
    if (target.isMaster && this.users.length <= 1) {
      throw new Error('Não é possível remover o administrador principal.');
    }
    this.users = this.users.filter(u => u.id !== id);
    this.saveUsers(this.users);
    supabaseClient.deleteAccessUser(id).catch(() => {});
    return true;
  }
}

export const authAccessService = new AuthAccessService();
export default authAccessService;
