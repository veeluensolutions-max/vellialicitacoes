import React, { useState } from 'react';
import { Lock, Mail, Eye, EyeOff, ArrowRight, ShieldCheck, Loader2, Radio } from 'lucide-react';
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
      {/* Painel Institucional Esquerdo com Fundo Futurista e Efeitos Animados Sutis */}
      <aside className="login-brand-panel">
        <div className="login-hero-media" aria-hidden="true">
          <div className="login-hero-bg" />
          <div className="login-hero-veil" />
          <div className="login-hero-grid" />
          <div className="login-hero-orb login-hero-orb-1" />
          <div className="login-hero-orb login-hero-orb-2" />
          <div className="login-radar-scan" />
        </div>

        <div className="login-brand-inner">
          <div className="login-logo-row login-anim login-anim-1">
            <div className="login-logo-box">
              <img src="/favicon.png" alt="Vellia Licitações" />
            </div>
            <div className="login-brand-wordmark">
              <div className="login-brand-title-row">
                <span className="login-brand-title">VELLIA</span>
                <span className="login-brand-tag">LICITAÇÕES</span>
              </div>
              <span className="login-brand-companies">Veeluen Solutions • Excelência Ambiental</span>
            </div>
          </div>

          <div className="login-editorial-copy">
            <div className="login-eyebrow login-anim login-anim-2">
              <Radio size={12} strokeWidth={2.2} className="login-eyebrow-icon" />
              <span>Inteligência Contínua em Licitações</span>
            </div>

            <h1 className="login-headline login-anim login-anim-3">
              Monitoramento técnico de editais para engenharia e meio ambiente.
            </h1>

            <p className="login-lead login-anim login-anim-4">
              Captura automática em tempo real, triagem por escopo técnico e gestão estratégica de
              participação para as equipes da Veeluen Solutions e Excelência Ambiental.
            </p>

            <div className="login-pillars login-anim login-anim-5">
              <div className="login-pillar">
                <div className="login-pillar-head">
                  <span className="login-pillar-dot" style={{ background: '#38BDF8' }} />
                  <span className="login-pillar-title">Veeluen Solutions</span>
                </div>
                <span className="login-pillar-desc">
                  Operação de ETE/ETA, tratamento de efluentes, NR-13, caldeiras, vasos de pressão e SPDA.
                </span>
              </div>

              <div className="login-pillar">
                <div className="login-pillar-head">
                  <span className="login-pillar-dot" style={{ background: '#34D399' }} />
                  <span className="login-pillar-title">Excelência Ambiental</span>
                </div>
                <span className="login-pillar-desc">
                  Emissões atmosféricas, amostragem isocinética, qualidade do ar, ruído e licenciamento.
                </span>
              </div>
            </div>
          </div>

          <div className="login-brand-footer login-anim login-anim-6">
            <div className="login-live-indicator">
              <span className="login-live-beacon" aria-hidden="true">
                <span className="login-live-dot" />
                <span className="login-live-ring" />
              </span>
              <span>Integrado em tempo real às fontes oficiais</span>
            </div>
            <span className="login-portals-caption">PNCP • Compras.gov • Saneamento • Prefeituras</span>
          </div>
        </div>
      </aside>

      {/* Painel de Acesso Direito Clean e Moderno */}
      <main className="login-form-panel">
        <div className="login-form-card login-anim login-anim-card">
          <div className="login-mobile-brand">
            <div className="login-logo-box login-logo-box-light">
              <img src="/favicon.png" alt="Vellia Licitações" />
            </div>
            <div className="login-brand-wordmark">
              <span className="login-brand-title" style={{ color: '#0B192C' }}>VELLIA LICITAÇÕES</span>
              <span className="login-brand-companies" style={{ color: '#64748B' }}>
                Veeluen Solutions • Excelência Ambiental
              </span>
            </div>
          </div>

          <div className="login-access-pill">
            <span className="login-access-pill-dot" />
            <span>Acesso Corporativo Seguro</span>
          </div>

          <h2 className="login-form-heading">Entrar na conta</h2>
          <p className="login-form-sub">
            Informe suas credenciais para acessar o radar e a gestão de editais.
          </p>

          {errorMsg && (
            <div className="login-error-alert" role="alert">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleSubmit} className="login-form">
            <div className="login-field-group">
              <label htmlFor="vellia-login" className="login-field-label">
                E-mail ou usuário
              </label>
              <div className="login-input-wrap">
                <Mail size={16} strokeWidth={1.75} className="login-input-icon" />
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

            <div className="login-field-group">
              <label htmlFor="vellia-password" className="login-field-label">
                Senha
              </label>
              <div className="login-input-wrap">
                <Lock size={16} strokeWidth={1.75} className="login-input-icon" />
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
              <span className="login-crypto-hint">PBKDF2 • Nuvem</span>
            </div>

            <button type="submit" className="login-submit-btn" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <Loader2 size={16} strokeWidth={2} className="spinning" />
                  <span>Validando credenciais...</span>
                </>
              ) : (
                <>
                  <span>Acessar painel</span>
                  <ArrowRight size={16} strokeWidth={2} className="login-submit-arrow" />
                </>
              )}
            </button>
          </form>

          <div className="login-security-note">
            <ShieldCheck size={15} strokeWidth={1.85} color="#0D9488" style={{ flexShrink: 0 }} />
            <span>Ambiente restrito com autenticação criptografada e sincronização em tempo real.</span>
          </div>
        </div>
      </main>
    </div>
  );
}
