import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  Pencil,
  Eye,
  EyeOff,
  Copy,
  CheckCircle2,
  Ban,
  Trash2,
  LogOut,
  X,
  AlertCircle,
  ShieldCheck
} from 'lucide-react';
import {
  authAccessService,
  ACCESS_ROLES,
  COMPANY_ACCESS_SCOPES
} from '../services/authAccessService';
import { isPasswordHash } from '../services/passwordCrypto';
import { EventBus } from '../services/eventBus';
import {
  userPresenceService,
  PRESENCE_UPDATED_EVENT
} from '../services/userPresenceService';

const EMPTY_FORM = {
  name: '',
  login: '',
  password: '',
  role: 'ANALISTA',
  companyScope: 'ALL',
  department: ''
};

export default function AccessManagementView({ currentUser, onLogout }) {
  const [users, setUsers] = useState(() => authAccessService.getUsers());
  const [presenceSnapshot, setPresenceSnapshot] = useState(() => userPresenceService.getSnapshot());
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [feedback, setFeedback] = useState(null);
  const [recentCredential, setRecentCredential] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingUserId, setEditingUserId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [showFormPass, setShowFormPass] = useState(true);

  const reloadUsers = () => {
    setUsers(authAccessService.getUsers());
  };

  useEffect(() => {
    const unsubUsers = EventBus.subscribe('vellia-access-users-updated', reloadUsers);
    const unsubPresence = EventBus.subscribe(PRESENCE_UPDATED_EVENT, (snap) => {
      setPresenceSnapshot(snap || userPresenceService.getSnapshot());
    });
    setPresenceSnapshot(userPresenceService.getSnapshot());
    return () => {
      if (typeof unsubUsers === 'function') unsubUsers();
      if (typeof unsubPresence === 'function') unsubPresence();
    };
  }, []);

  const notify = (type, message) => {
    setFeedback({ type, message });
    setTimeout(() => setFeedback(null), 4000);
  };

  const toggleShowPassword = (userId) => {
    setVisiblePasswords(prev => ({ ...prev, [userId]: !prev[userId] }));
  };

  const generateStrongPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#$!';
    let pass = 'Vellia@';
    for (let i = 0; i < 4; i++) {
      pass += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setForm(prev => ({ ...prev, password: pass }));
  };

  const openCreateModal = () => {
    setEditingUserId(null);
    setForm(EMPTY_FORM);
    setFormError('');
    setShowFormPass(true);
    setIsModalOpen(true);
  };

  const openEditModal = (user) => {
    setEditingUserId(user.id);
    setForm({
      name: user.name || '',
      login: user.login || '',
      password: isPasswordHash(user.password) ? '' : (user.password || ''),
      role: user.role || 'ANALISTA',
      companyScope: user.companyScope || 'ALL',
      department: user.department || ''
    });
    setFormError('');
    setShowFormPass(false);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingUserId(null);
    setFormError('');
  };

  const handleSubmitForm = async (e) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError('');
    setIsSaving(true);

    const typedPlainPass = String(form.password || '').trim();

    try {
      if (editingUserId) {
        const updated = await authAccessService.updateUserAsync(editingUserId, form);
        reloadUsers();
        closeModal();
        if (typedPlainPass) {
          setRecentCredential({
            name: updated.name,
            login: updated.login,
            password: typedPlainPass,
            roleLabel: updated.roleLabel,
            companyScopeLabel: updated.companyScopeLabel
          });
        }
        notify('success', `Cadastro de "${updated.name}" (${updated.login}) atualizado com senha protegida no Supabase.`);
      } else {
        const created = await authAccessService.createUserAsync(form);
        reloadUsers();
        closeModal();
        setRecentCredential({
          name: created.name,
          login: created.login,
          password: typedPlainPass,
          roleLabel: created.roleLabel,
          companyScopeLabel: created.companyScopeLabel
        });
        notify('success', `Login criado para "${created.name}" (${created.login}) com criptografia PBKDF2.`);
      }
    } catch (err) {
      setFormError(err.message || 'Erro ao salvar cadastro.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyCredentials = (u, plainPasswordOverride = null) => {
    const hasPlain = Boolean(plainPasswordOverride) || (u.password && !isPasswordHash(u.password));
    const passLine = hasPlain
      ? `Senha: ${plainPasswordOverride || u.password}`
      : 'Senha: [Criptografada em PBKDF2 — use "Editar" para definir uma nova senha]';
    const text = `Acesso Vellia Licitações\nUsuário/E-mail: ${u.login}\n${passLine}\nPerfil: ${u.roleLabel}\nEmpresa: ${u.companyScopeLabel}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text);
    }
    notify('success', `Credenciais de "${u.name}" copiadas.`);
  };

  const handleToggleStatus = (u) => {
    try {
      const updated = authAccessService.toggleStatus(u.id);
      reloadUsers();
      notify(
        'info',
        updated.status === 'ATIVO' ? `Acesso de "${u.name}" reativado.` : `Acesso de "${u.name}" bloqueado.`
      );
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleDeleteUser = (u) => {
    try {
      authAccessService.deleteUser(u.id);
      reloadUsers();
      notify('info', `Login de "${u.name}" removido.`);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const activeUsersCount = users.filter(u => u.status === 'ATIVO').length;
  const onlineIdsSet = new Set(presenceSnapshot?.onlineUserIds || []);
  if (currentUser?.id) onlineIdsSet.add(String(currentUser.id));

  const onlineUsersList = users.filter(u => onlineIdsSet.has(String(u.id)));
  const onlineNamesPreview = onlineUsersList.map(u => u.name).join(', ');
  const sortedUsers = [...users].sort((a, b) => {
    const aOn = onlineIdsSet.has(String(a.id)) ? 1 : 0;
    const bOn = onlineIdsSet.has(String(b.id)) ? 1 : 0;
    if (aOn !== bOn) return bOn - aOn;
    return 0;
  });

  return (
    <div className="v-page">
      {feedback && (
        <div className={`v-banner v-banner-${feedback.type}`}>
          {feedback.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{feedback.message}</span>
        </div>
      )}

      {recentCredential && (
        <div
          className="v-banner v-banner-info"
          style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={16} />
            <span>
              Nova senha definida para <strong>{recentCredential.name}</strong> ({recentCredential.login}).
              Copie agora para enviar ao colaborador — por segurança ela fica armazenada apenas em hash PBKDF2.
            </span>
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              className="v-btn v-btn-primary v-btn-sm"
              onClick={() => handleCopyCredentials(recentCredential, recentCredential.password)}
            >
              <Copy size={12} />
              <span>Copiar login e senha</span>
            </button>
            <button
              type="button"
              className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
              onClick={() => setRecentCredential(null)}
              aria-label="Dispensar aviso"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Acessos & Logins</h1>
          <p className="v-page-subtitle">
            Gestão de credenciais, perfis de permissão e escopo por empresa para a equipe da Veeluen Solutions e Excelência Ambiental.
          </p>
        </div>

        <div className="v-actions">
          {onLogout && (
            <button type="button" className="v-btn v-btn-secondary" onClick={onLogout}>
              <LogOut size={14} strokeWidth={1.75} />
              <span>Bloquear / Tela de Login</span>
            </button>
          )}

          <button type="button" className="v-btn v-btn-primary" onClick={openCreateModal}>
            <UserPlus size={15} strokeWidth={1.85} />
            <span>Novo login de acesso</span>
          </button>
        </div>
      </div>

      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">Online agora</span>
          <span
            className="v-kpi-value"
            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', color: 'var(--status-success)' }}
          >
            <span
              className="v-dot"
              style={{
                width: '9px',
                height: '9px',
                background: 'var(--status-success)',
                boxShadow: '0 0 0 3px rgba(16, 185, 129, 0.2)'
              }}
            />
            {onlineUsersList.length}
          </span>
          <span
            className="v-kpi-sub"
            style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            title={onlineNamesPreview || 'Nenhum usuário conectado'}
          >
            {onlineNamesPreview || 'Nenhum usuário conectado'}
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Usuários ativos</span>
          <span className="v-kpi-value">{activeUsersCount}</span>
          <span className="v-kpi-sub">de {users.length} logins cadastrados</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Sessão atual</span>
          <span className="v-kpi-value" style={{ fontSize: '1.1rem', marginTop: '4px' }}>
            {currentUser?.name || 'Administrador Vellia'}
          </span>
          <span className="v-kpi-sub">
            {currentUser?.login || 'admin@vellia.com.br'} • {currentUser?.roleLabel || 'Administrador Total'}
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">Escopo corporativo</span>
          <span className="v-kpi-value" style={{ fontSize: '1.1rem', marginTop: '4px' }}>
            Veeluen & Excelência
          </span>
          <span className="v-kpi-sub">Permissão individual por empresa</span>
        </div>
      </div>

      {/* Tabela de Usuários */}
      <div className="v-table-wrap">
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border-default)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <h2 style={{ fontSize: '0.94rem', margin: 0 }}>Logins cadastrados ({users.length})</h2>
          <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
            Clique em "Editar" para atualizar nome, login, senha, setor ou permissões.
          </span>
        </div>

        <div className="v-table-scroll">
          <table className="v-table">
            <thead>
              <tr>
                <th>Usuário / Setor</th>
                <th>Login / E-mail</th>
                <th>Senha</th>
                <th>Perfil</th>
                <th>Empresa autorizada</th>
                <th>Presença</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {sortedUsers.map(u => {
                const isPassShown = Boolean(visiblePasswords[u.id]);
                const isActive = u.status === 'ATIVO';
                const isOnline = onlineIdsSet.has(String(u.id));
                const isCurrent = Boolean(currentUser?.id && String(currentUser.id) === String(u.id));
                const lastSeenIso = userPresenceService.getLastSeen(u.id) || u.lastLogin;
                const lastSeenTitle = isOnline
                  ? 'Conectado agora em tempo real'
                  : lastSeenIso
                    ? `Último acesso: ${new Date(lastSeenIso).toLocaleString('pt-BR')}`
                    : 'Sem atividade recente registrada';

                return (
                  <tr key={u.id} style={{ opacity: isActive ? 1 : 0.6 }}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontWeight: 600 }}>
                        <span
                          className="v-dot"
                          title={lastSeenTitle}
                          style={{
                            width: '8px',
                            height: '8px',
                            flexShrink: 0,
                            background: isOnline ? 'var(--status-success)' : 'var(--border-strong)',
                            boxShadow: isOnline ? '0 0 0 3px rgba(16, 185, 129, 0.18)' : 'none'
                          }}
                        />
                        <span>{u.name}</span>
                        {isCurrent && (
                          <span className="v-tag v-tag-info" style={{ fontSize: '0.66rem', padding: '1px 6px' }}>
                            Você
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', paddingLeft: '15px' }}>
                        {u.department || 'Licitações & Comercial'}
                      </div>
                    </td>

                    <td className="mono" style={{ fontSize: '0.8rem', color: 'var(--brand-accent)' }}>
                      {u.login}
                    </td>

                    <td>
                      {isPasswordHash(u.password) ? (
                        <span
                          className="v-tag v-tag-success"
                          title="Senha armazenada com hash criptográfico PBKDF2-SHA256 com salt aleatório"
                        >
                          <ShieldCheck size={12} strokeWidth={1.9} />
                          <span>Protegida (PBKDF2)</span>
                        </span>
                      ) : (
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                          <code
                            className="mono"
                            style={{
                              padding: '3px 8px',
                              borderRadius: '5px',
                              background: 'var(--bg-subtle)',
                              border: '1px solid var(--border-default)',
                              fontSize: '0.78rem',
                              color: isPassShown ? 'var(--text-primary)' : 'var(--text-muted)'
                            }}
                          >
                            {isPassShown ? u.password : '••••••••'}
                          </code>
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                            onClick={() => toggleShowPassword(u.id)}
                            title={isPassShown ? 'Ocultar senha' : 'Mostrar senha'}
                          >
                            {isPassShown ? <EyeOff size={14} /> : <Eye size={14} />}
                          </button>
                        </div>
                      )}
                    </td>

                    <td>
                      <span className={`v-tag ${u.role === 'ADMIN' ? 'v-tag-info' : ''}`}>
                        {u.roleLabel}
                      </span>
                    </td>

                    <td style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                      {u.companyScopeLabel}
                    </td>

                    <td>
                      <span
                        className={`v-tag ${isOnline ? 'v-tag-success' : ''}`}
                        title={lastSeenTitle}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                      >
                        <span
                          className="v-dot"
                          style={{
                            background: isOnline ? 'var(--status-success)' : 'var(--text-light)'
                          }}
                        />
                        {isOnline ? 'Online agora' : 'Offline'}
                      </span>
                    </td>

                    <td>
                      <span className={`v-tag ${isActive ? 'v-tag-success' : 'v-tag-danger'}`}>
                        <span className="v-dot" style={{ background: isActive ? 'var(--status-success)' : 'var(--status-danger)' }} />
                        {isActive ? 'Ativo' : 'Bloqueado'}
                      </span>
                    </td>

                    <td style={{ textAlign: 'right' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <button
                          type="button"
                          className="v-btn v-btn-secondary v-btn-sm"
                          onClick={() => openEditModal(u)}
                          title="Editar cadastro completo"
                        >
                          <Pencil size={12} strokeWidth={1.85} />
                          <span>Editar</span>
                        </button>

                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm"
                          onClick={() => handleCopyCredentials(u)}
                          title="Copiar login e senha"
                        >
                          <Copy size={12} />
                          <span>Copiar</span>
                        </button>

                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                          onClick={() => handleToggleStatus(u)}
                          title={isActive ? 'Bloquear login' : 'Reativar login'}
                        >
                          {isActive ? <CheckCircle2 size={14} color="var(--status-success)" /> : <Ban size={14} color="var(--status-warning)" />}
                        </button>

                        {!u.isMaster && (
                          <button
                            type="button"
                            className="v-btn v-btn-ghost v-btn-sm v-btn-icon"
                            onClick={() => handleDeleteUser(u)}
                            title="Excluir login"
                          >
                            <Trash2 size={14} color="var(--status-danger)" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Criar / Editar Cadastro de Login */}
      {isModalOpen && (
        <div className="v-modal-backdrop" onClick={closeModal}>
          <div className="v-modal-card" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.08rem', margin: 0 }}>
                {editingUserId ? 'Editar Cadastro de Acesso' : 'Criar Novo Login de Acesso'}
              </h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={closeModal}>
                <X size={18} />
              </button>
            </div>

            {formError && (
              <div className="v-banner v-banner-error" style={{ marginBottom: '14px' }}>
                <AlertCircle size={15} />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmitForm} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label className="v-label">Nome completo *</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  placeholder="Ex: Alexandre Silva"
                  value={form.name}
                  onChange={e => setForm({ ...form, name: e.target.value })}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">E-mail ou usuário *</label>
                  <input
                    type="text"
                    required
                    className="v-input"
                    placeholder="alexandre@veeluen.com.br"
                    value={form.login}
                    onChange={e => setForm({ ...form, login: e.target.value })}
                  />
                </div>

                <div>
                  <label className="v-label">Cargo / Setor</label>
                  <input
                    type="text"
                    className="v-input"
                    placeholder="Ex: Diretoria Comercial"
                    value={form.department}
                    onChange={e => setForm({ ...form, department: e.target.value })}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px' }}>
                  <label className="v-label" style={{ marginBottom: 0 }}>
                    {editingUserId ? 'Nova senha (opcional — deixe em branco para manter)' : 'Senha de acesso *'}
                  </label>
                  <button
                    type="button"
                    onClick={generateStrongPassword}
                    style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--brand-accent)' }}
                  >
                    Gerar senha forte
                  </button>
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <input
                    type={showFormPass ? 'text' : 'password'}
                    required={!editingUserId}
                    className="v-input"
                    placeholder={editingUserId ? 'Deixe em branco para manter a senha atual...' : 'Digite a senha...'}
                    value={form.password}
                    onChange={e => setForm({ ...form, password: e.target.value })}
                  />
                  <button
                    type="button"
                    className="v-btn v-btn-secondary v-btn-icon"
                    style={{ height: '36px', width: '38px' }}
                    onClick={() => setShowFormPass(!showFormPass)}
                    title={showFormPass ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showFormPass ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label className="v-label">Perfil de permissão</label>
                  <select
                    className="v-select"
                    value={form.role}
                    onChange={e => setForm({ ...form, role: e.target.value })}
                  >
                    {ACCESS_ROLES.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
                  </select>
                </div>

                <div>
                  <label className="v-label">Empresa autorizada</label>
                  <select
                    className="v-select"
                    value={form.companyScope}
                    onChange={e => setForm({ ...form, companyScope: e.target.value })}
                  >
                    {COMPANY_ACCESS_SCOPES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '6px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={closeModal}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary" disabled={isSaving}>
                  {isSaving ? 'Criptografando e salvando...' : (editingUserId ? 'Salvar alterações' : 'Salvar login')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
