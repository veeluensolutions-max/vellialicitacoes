import React, { useState, useEffect } from 'react';
import {
  UserPlus,
  Eye,
  EyeOff,
  Copy,
  CheckCircle2,
  Ban,
  Trash2,
  LogOut,
  Lock,
  X,
  AlertCircle
} from 'lucide-react';
import {
  authAccessService,
  ACCESS_ROLES,
  COMPANY_ACCESS_SCOPES
} from '../services/authAccessService';
import { EventBus } from '../services/eventBus';

export default function AccessManagementView({ currentUser, onLogout }) {
  const [users, setUsers] = useState(() => authAccessService.getUsers());
  const [visiblePasswords, setVisiblePasswords] = useState({});
  const [feedback, setFeedback] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPasswordUser, setEditingPasswordUser] = useState(null);
  const [newPassValue, setNewPassValue] = useState('');

  const [form, setForm] = useState({
    name: '',
    login: '',
    password: '',
    role: 'ANALISTA',
    companyScope: 'ALL',
    department: ''
  });
  const [showFormPass, setShowFormPass] = useState(true);

  const reloadUsers = () => {
    setUsers(authAccessService.getUsers());
  };

  useEffect(() => {
    const unsub = EventBus.subscribe('vellia-access-users-updated', reloadUsers);
    return () => {
      if (typeof unsub === 'function') unsub();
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

  const handleCreateLogin = (e) => {
    e.preventDefault();
    try {
      const created = authAccessService.createUser(form);
      reloadUsers();
      setForm({
        name: '',
        login: '',
        password: '',
        role: 'ANALISTA',
        companyScope: 'ALL',
        department: ''
      });
      setIsModalOpen(false);
      notify('success', `Login criado para "${created.name}" (${created.login}).`);
    } catch (err) {
      notify('error', err.message || 'Erro ao criar login.');
    }
  };

  const handleCopyCredentials = (u) => {
    const text = `Acesso Vellia Licitações\nUsuário/E-mail: ${u.login}\nSenha: ${u.password}\nPerfil: ${u.roleLabel}\nEmpresa: ${u.companyScopeLabel}`;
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

  const handleSaveNewPassword = (e) => {
    e.preventDefault();
    if (!editingPasswordUser || newPassValue.trim().length < 4) {
      notify('error', 'A nova senha deve ter no mínimo 4 caracteres.');
      return;
    }
    authAccessService.updateUser(editingPasswordUser.id, { password: newPassValue.trim() });
    reloadUsers();
    notify('success', `Senha de "${editingPasswordUser.name}" atualizada.`);
    setEditingPasswordUser(null);
    setNewPassValue('');
  };

  const activeUsersCount = users.filter(u => u.status === 'ATIVO').length;

  return (
    <div className="v-page">
      {feedback && (
        <div className={`v-banner v-banner-${feedback.type}`}>
          {feedback.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
          <span>{feedback.message}</span>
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

          <button type="button" className="v-btn v-btn-primary" onClick={() => setIsModalOpen(true)}>
            <UserPlus size={15} strokeWidth={1.85} />
            <span>Novo login de acesso</span>
          </button>
        </div>
      </div>

      <div className="v-kpi-grid">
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
            Use "Copiar acesso" para enviar usuário e senha ao colaborador.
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
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Ações</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => {
                const isPassShown = Boolean(visiblePasswords[u.id]);
                const isActive = u.status === 'ATIVO';

                return (
                  <tr key={u.id} style={{ opacity: isActive ? 1 : 0.6 }}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{u.name}</div>
                      <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                        {u.department || 'Licitações & Comercial'}
                      </div>
                    </td>

                    <td className="mono" style={{ fontSize: '0.8rem', color: 'var(--brand-accent)' }}>
                      {u.login}
                    </td>

                    <td>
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
                          onClick={() => handleCopyCredentials(u)}
                        >
                          <Copy size={12} />
                          <span>Copiar acesso</span>
                        </button>

                        <button
                          type="button"
                          className="v-btn v-btn-ghost v-btn-sm"
                          onClick={() => {
                            setEditingPasswordUser(u);
                            setNewPassValue(u.password);
                          }}
                        >
                          <Lock size={12} />
                          <span>Senha</span>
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

      {/* Modal Criar Login */}
      {isModalOpen && (
        <div className="v-modal-backdrop" onClick={() => setIsModalOpen(false)}>
          <div className="v-modal-card" onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h2 style={{ fontSize: '1.08rem', margin: 0 }}>Criar Novo Login de Acesso</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setIsModalOpen(false)}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateLogin} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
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
                  <label className="v-label" style={{ marginBottom: 0 }}>Senha de acesso *</label>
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
                    required
                    className="v-input"
                    placeholder="Digite a senha..."
                    value={form.password}
                    onChange={e => setForm({ ...form, password: e.target.value })}
                  />
                  <button
                    type="button"
                    className="v-btn v-btn-secondary v-btn-icon"
                    style={{ height: '36px', width: '38px' }}
                    onClick={() => setShowFormPass(!showFormPass)}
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
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setIsModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Salvar login
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Alterar Senha */}
      {editingPasswordUser && (
        <div className="v-modal-backdrop" onClick={() => setEditingPasswordUser(null)}>
          <div className="v-modal-card" style={{ maxWidth: '420px' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h2 style={{ fontSize: '1.02rem', margin: 0 }}>Alterar senha</h2>
              <button type="button" className="v-btn v-btn-ghost v-btn-icon" onClick={() => setEditingPasswordUser(null)}>
                <X size={18} />
              </button>
            </div>
            <p style={{ fontSize: '0.82rem', color: 'var(--text-muted)', marginBottom: '14px' }}>
              Definir nova senha para <strong>{editingPasswordUser.name}</strong> ({editingPasswordUser.login}).
            </p>
            <form onSubmit={handleSaveNewPassword} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label className="v-label">Nova senha</label>
                <input
                  type="text"
                  required
                  className="v-input"
                  value={newPassValue}
                  onChange={e => setNewPassValue(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" className="v-btn v-btn-secondary" onClick={() => setEditingPasswordUser(null)}>
                  Cancelar
                </button>
                <button type="submit" className="v-btn v-btn-primary">
                  Atualizar senha
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
