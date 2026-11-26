import React, { useState } from 'react';
import { Lock, Mail, Eye, EyeOff, ArrowRight, ShieldCheck } from 'lucide-react';
import { authAccessService } from '../services/authAccessService';
import './LoginView.css';

export default function LoginView({ onLoginSuccess }) {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg('');
    setIsSubmitting(true);
    try {
      const res = await authAccessService.authenticateAsync(login, password, { rememberMe });
      if (!res.success) {
        setErrorMsg(res.message || 'Credenciais inválidas.');
        return;
      }
      if (onLoginSuccess) {
        onLoginSuccess(res.user);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="login-shell">
      {/* Painel Institucional Esquerdo */}
      <aside className="login-brand-panel">
        <div className="login-brand-inner">
          <div className="login-logo-row">
            <div className="login-logo-box">
              <img src="/favicon.png" alt="Vellia Licitações" />
            </div>
            <div className="login-brand-wordmark">
              <span className="login-brand-title">VELLIA LICITAÇÕES</span>
              <span className="login-brand-companies">Veeluen Solutions • Excelência Ambiental</span>
            </div>
          </div>

          <div className="login-editorial-copy">
            <div className="login-eyebrow">
              <span className="login-eyebrow-line" />
              <span>Plataforma Comercial de Licitações</span>
            </div>
            <h1 className="login-headline">
              Monitoramento técnico de editais para engenharia e meio ambiente.
            </h1>
            <p className="login-lead">
              Acompanhamento contínuo de licitações abertas, triagem por escopo técnico e controle
              de participação das equipes da Veeluen Solutions e Excelência Ambiental.
            </p>

            <div className="login-pillars">
              <div className="login-pillar">
                <span className="login-pillar-title">Veeluen Solutions</span>
                <span className="login-pillar-desc">
                  Operação de ETE/ETA, tratamento de efluentes, NR-13, caldeiras, vasos de pressão e SPDA.
                </span>
              </div>
              <div className="login-pillar">
                <span className="login-pillar-title">Excelência Ambiental</span>
                <span className="login-pillar-desc">
                  Emissões atmosféricas, amostragem isocinética, qualidade do ar, ruído e licenciamento.
                </span>
              </div>
            </div>
          </div>

          <div className="login-brand-footer">
            <div className="login-live-indicator">
              <span className="login-live-dot" />
              <span>Integrado em tempo real às fontes oficiais</span>
            </div>
            <span className="login-portals-caption">PNCP • Compras.gov • Saneamento • Prefeituras</span>
          </div>
        </div>
      </aside>

      {/* Painel de Acesso Direito */}
      <main className="login-form-panel">
        <div className="login-form-container">
          <div className="login-mobile-brand">
            <div className="login-logo-box" style={{ border: '1px solid #E2E8F0' }}>
              <img src="/favicon.png" alt="Vellia Licitações" />
            </div>
            <div className="login-brand-wordmark">
              <span className="login-brand-title" style={{ color: '#0B192C' }}>VELLIA LICITAÇÕES</span>
              <span className="login-brand-companies">Veeluen Solutions • Excelência Ambiental</span>
            </div>
          </div>

          <h2 className="login-form-heading">Entrar na conta</h2>
          <p className="login-form-sub">
            Informe suas credenciais corporativas para acessar o painel de editais.
          </p>

          {errorMsg && (
            <div className="login-error-alert" role="alert">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="login-form">
            <div>
              <label htmlFor="vellia-login" className="login-field-label">
                E-mail ou usuário
              </label>
              <div className="login-input-wrap">
                <Mail size={16} strokeWidth={1.75} color="#64748B" />
                <input
                  id="vellia-login"
                  type="text"
                  required
                  autoComplete="username"
                  placeholder="nome@empresa.com.br"
                  value={login}
                  onChange={e => setLogin(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label htmlFor="vellia-password" className="login-field-label">
                Senha
              </label>
              <div className="login-input-wrap">
                <Lock size={16} strokeWidth={1.75} color="#64748B" />
                <input
                  id="vellia-password"
                  type={showPass ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  placeholder="Digite sua senha"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="login-pass-toggle"
                  onClick={() => setShowPass(!showPass)}
                  aria-label={showPass ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showPass ? <EyeOff size={16} strokeWidth={1.75} /> : <Eye size={16} strokeWidth={1.75} />}
                </button>
              </div>
            </div>

            <div className="login-options-row">
              <label className="login-remember-label">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={e => setRememberMe(e.target.checked)}
                />
                <span>Manter sessão conectada</span>
              </label>
            </div>

            <button type="submit" className="login-submit-btn" disabled={isSubmitting}>
              <span>{isSubmitting ? 'Validando credenciais...' : 'Acessar painel'}</span>
              <ArrowRight size={16} strokeWidth={1.9} />
            </button>
          </form>

          <div className="login-security-note">
            <ShieldCheck size={15} strokeWidth={1.8} color="#047857" />
            <span>Ambiente corporativo restrito a usuários autorizados pela administração.</span>
          </div>
        </div>
      </main>
    </div>
  );
}
