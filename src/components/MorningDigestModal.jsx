import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Send,
  Mail,
  MessageSquare,
  Copy,
  Check,
  Clock,
  SlidersHorizontal,
  Webhook,
  CheckCircle2,
  AlertCircle,
  Loader2
} from 'lucide-react';
import { MorningDigestService } from '../services/notifications/morningDigestService';
import { documentVaultCloudService } from '../services/documentVaultCloudService';
import { isFeatureEnabled } from '../config/featureFlags';
import { EventBus } from '../services/eventBus';
import './MorningDigestModal.css';

export default function MorningDigestModal({
  isOpen,
  onClose,
  opportunities = [],
  companyScope = 'ALL'
}) {
  const [activeTab, setActiveTab] = useState('preview'); // 'preview' | 'config'
  const [previewFormat, setPreviewFormat] = useState('whatsapp'); // 'whatsapp' | 'email'
  const [config, setConfig] = useState(() => MorningDigestService.loadConfig());
  const [copied, setCopied] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState(null);
  const [isSendingWebhook, setIsSendingWebhook] = useState(false);
  const vaultEnabled = isFeatureEnabled('v2DocumentVault');
  const [vaultDocs, setVaultDocs] = useState(() => (vaultEnabled ? documentVaultCloudService.getAll() : []));
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen);
    if (isOpen && vaultEnabled) {
      setVaultDocs(documentVaultCloudService.getAll());
    }
  }

  useEffect(() => {
    if (!vaultEnabled) return undefined;
    const unsub = EventBus.subscribe('vellia-vault-updated', (payload) => {
      setVaultDocs(payload?.documents || documentVaultCloudService.getAll());
    });
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, [vaultEnabled]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEsc = (e) => {
      if (e.key === 'Escape' && onClose) onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [isOpen, onClose]);

  const effectiveScope = companyScope && companyScope !== 'ALL' ? companyScope : config.companyScope || 'ALL';

  const digest = useMemo(() => {
    return MorningDigestService.buildDigestData(opportunities, {
      companyScope: effectiveScope,
      includeOnlyGoInUrgent: config.includeOnlyGoInUrgent,
      vaultDocuments: vaultEnabled ? vaultDocs : []
    });
  }, [opportunities, effectiveScope, config.includeOnlyGoInUrgent, vaultEnabled, vaultDocs]);

  const whatsappText = useMemo(() => MorningDigestService.buildWhatsAppText(digest), [digest]);
  const emailHtml = useMemo(() => MorningDigestService.buildEmailHtml(digest), [digest]);

  if (!isOpen) return null;

  const notify = (type, message) => {
    setStatusFeedback({ type, message });
    setTimeout(() => setStatusFeedback(null), 4000);
  };

  const handleCopy = () => {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(whatsappText);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
    notify('success', 'Resumo matinal copiado para a área de transferência.');
  };

  const handleOpenWhatsApp = () => {
    MorningDigestService.openWhatsAppShare(config.whatsappPhone, whatsappText);
    notify('info', 'Abrindo WhatsApp com o resumo executivo pronto para envio.');
  };

  const handleOpenEmail = () => {
    MorningDigestService.openMailtoShare(config.emails, digest.subject, whatsappText);
  };

  const handleTriggerWebhook = async () => {
    if (!config.webhookUrl.trim()) {
      setActiveTab('config');
      notify('error', 'Informe uma URL de Webhook na aba Automação 07h30 para testar o disparo.');
      return;
    }
    setIsSendingWebhook(true);
    try {
      await MorningDigestService.sendToWebhook(config.webhookUrl, digest, {
        phone: config.whatsappPhone,
        apiKey: config.webhookApiKey
      });
      notify('success', 'Resumo enviado ao Webhook WhatsApp com sucesso!');
    } catch (err) {
      notify('error', err.message || 'Falha ao enviar para o Webhook.');
    } finally {
      setIsSendingWebhook(false);
    }
  };

  const handleSaveConfig = (e) => {
    e.preventDefault();
    const saved = MorningDigestService.saveConfig(config);
    setConfig(saved);
    notify('success', 'Preferências do Resumo Matinal salvas.');
  };

  return (
    <div className="v-modal-backdrop" onClick={onClose}>
      <div
        className="v-modal-card digest-modal-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Resumo Matinal para Diretoria"
      >
        <div className="digest-modal-header">
          <div>
            <div className="digest-eyebrow">
              <Clock size={12} strokeWidth={2} />
              <span>Disparo Automático às 07h30 (Brasília)</span>
            </div>
            <h2 className="digest-modal-title">Resumo Matinal para Diretoria</h2>
            <p className="digest-modal-sub">
              Consolidação diária de novos editais e prazos críticos (≤ 72h) pronta para WhatsApp, E-mail ou Telegram.
            </p>
          </div>
          <button
            type="button"
            className="v-btn v-btn-ghost v-btn-icon"
            onClick={onClose}
            aria-label="Fechar"
          >
            <X size={18} strokeWidth={1.8} />
          </button>
        </div>

        <div className="digest-tabs-bar">
          <div className="v-segmented">
            <button
              type="button"
              className={`v-segmented-btn ${activeTab === 'preview' ? 'active' : ''}`}
              onClick={() => setActiveTab('preview')}
            >
              Prévia &amp; Envio Rápido
            </button>
            <button
              type="button"
              className={`v-segmented-btn ${activeTab === 'config' ? 'active' : ''}`}
              onClick={() => setActiveTab('config')}
            >
              <SlidersHorizontal size={12} style={{ marginRight: '5px', verticalAlign: '-1px' }} />
              Destinatários &amp; Automação 07h30
            </button>
          </div>

          {activeTab === 'preview' && (
            <div className="v-segmented">
              <button
                type="button"
                className={`v-segmented-btn ${previewFormat === 'whatsapp' ? 'active' : ''}`}
                onClick={() => setPreviewFormat('whatsapp')}
              >
                WhatsApp / Telegram
              </button>
              <button
                type="button"
                className={`v-segmented-btn ${previewFormat === 'email' ? 'active' : ''}`}
                onClick={() => setPreviewFormat('email')}
              >
                E-mail Corporativo
              </button>
            </div>
          )}
        </div>

        {statusFeedback && (
          <div className={`v-banner v-banner-${statusFeedback.type}`} style={{ marginBottom: '12px' }}>
            {statusFeedback.type === 'error' ? <AlertCircle size={15} /> : <CheckCircle2 size={15} />}
            <span>{statusFeedback.message}</span>
          </div>
        )}

        {activeTab === 'preview' ? (
          <div className="digest-modal-body">
            <div className="digest-mini-kpis">
              <div className="digest-mini-kpi">
                <span className="lbl">Abertos</span>
                <strong className="val tabular">{digest.metrics.openTotal}</strong>
              </div>
              <div className="digest-mini-kpi">
                <span className="lbl">Para concorrer</span>
                <strong className="val tabular" style={{ color: 'var(--status-success)' }}>
                  {digest.metrics.participatingCount}
                </strong>
              </div>
              <div className="digest-mini-kpi">
                <span className="lbl">Urgentes ≤ 72h</span>
                <strong
                  className="val tabular"
                  style={{ color: digest.metrics.urgentCount > 0 ? 'var(--status-danger)' : 'var(--text-primary)' }}
                >
                  {digest.metrics.urgentCount}
                </strong>
              </div>
              {vaultEnabled ? (
                <div className="digest-mini-kpi">
                  <span className="lbl">Certidões (Alerta)</span>
                  <strong
                    className="val tabular"
                    style={{
                      color:
                        digest.metrics.vaultUrgentTotal > 0 ? 'var(--status-warning)' : 'var(--status-success)'
                    }}
                  >
                    {digest.metrics.vaultUrgentTotal || 0}
                  </strong>
                </div>
              ) : (
                <div className="digest-mini-kpi">
                  <span className="lbl">Novos (24h)</span>
                  <strong
                    className="val tabular"
                    style={{ color: digest.metrics.newTodayCount > 0 ? 'var(--brand-accent)' : 'var(--text-primary)' }}
                  >
                    {digest.metrics.newTodayCount || 0}
                  </strong>
                </div>
              )}
            </div>

            {previewFormat === 'whatsapp' ? (
              <pre className="digest-text-preview">{whatsappText}</pre>
            ) : (
              <iframe
                title="Prévia do E-mail Matinal"
                srcDoc={emailHtml}
                className="digest-email-iframe"
                sandbox="allow-same-origin"
              />
            )}

            <div className="digest-actions-footer">
              <div className="digest-actions-left">
                <button
                  type="button"
                  className="v-btn v-btn-secondary v-btn-sm"
                  onClick={handleCopy}
                >
                  {copied ? <Check size={14} color="var(--status-success)" /> : <Copy size={14} />}
                  <span>{copied ? 'Copiado' : 'Copiar texto'}</span>
                </button>

                {config.webhookUrl?.trim() && (
                  <button
                    type="button"
                    className="v-btn v-btn-secondary v-btn-sm"
                    onClick={handleTriggerWebhook}
                    disabled={isSendingWebhook}
                  >
                    {isSendingWebhook ? <Loader2 size={14} className="spinning" /> : <Webhook size={14} />}
                    <span>{isSendingWebhook ? 'Enviando...' : 'Disparar Webhook'}</span>
                  </button>
                )}
              </div>

              <div className="digest-actions-right">
                <button
                  type="button"
                  className="v-btn v-btn-secondary v-btn-sm"
                  onClick={handleOpenEmail}
                >
                  <Mail size={14} />
                  <span>Enviar por E-mail</span>
                </button>

                <button
                  type="button"
                  className="v-btn v-btn-accent v-btn-sm"
                  onClick={handleOpenWhatsApp}
                >
                  <MessageSquare size={14} />
                  <span>Enviar no WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSaveConfig} className="digest-config-form">
            <div className="digest-form-grid">
              <div>
                <label className="v-label">WhatsApp da Diretoria (com DDD)</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="Ex: 81 99999-9999"
                  value={config.whatsappPhone}
                  onChange={(e) => setConfig({ ...config, whatsappPhone: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">E-mail(s) da Diretoria</label>
                <input
                  type="text"
                  className="v-input"
                  placeholder="diretoria@veeluen.com.br, comercial@..."
                  value={config.emails}
                  onChange={(e) => setConfig({ ...config, emails: e.target.value })}
                />
              </div>
            </div>

            <div className="digest-form-grid">
              <div>
                <label className="v-label">URL do Webhook WhatsApp (n8n, Make, Evolution API ou Z-API)</label>
                <input
                  type="url"
                  className="v-input"
                  placeholder="https://seu-n8n-ou-evolution.com/message/sendText/vellia"
                  value={config.webhookUrl}
                  onChange={(e) => setConfig({ ...config, webhookUrl: e.target.value })}
                />
              </div>

              <div>
                <label className="v-label">API Key / Token (opcional — Evolution, Z-API ou n8n)</label>
                <input
                  type="password"
                  className="v-input"
                  placeholder="Chave/token do provedor WhatsApp"
                  value={config.webhookApiKey || ''}
                  onChange={(e) => setConfig({ ...config, webhookApiKey: e.target.value })}
                />
              </div>
            </div>

            <label className="digest-checkbox-row">
              <input
                type="checkbox"
                checked={Boolean(config.includeOnlyGoInUrgent)}
                onChange={(e) => setConfig({ ...config, includeOnlyGoInUrgent: e.target.checked })}
              />
              <span>Nos prazos críticos (≤ 72h), destacar apenas editais marcados como &quot;Para Concorrer&quot;</span>
            </label>

            <div className="digest-cloud-guide">
              <div className="digest-cloud-guide-title">
                <Send size={13} strokeWidth={2} color="var(--brand-accent)" />
                <span>Como ativar o envio 100% automático às 07h30 (GitHub Actions)</span>
              </div>
              <p>
                O agendador <code>.github/workflows/morning-digest.yml</code> já está ativo de segunda a sábado às{' '}
                <strong>07h30 (Brasília)</strong>. Para que ele dispare sozinho sem abrir o navegador, basta adicionar
                os segredos do canal desejado em <strong>GitHub → Settings → Secrets and variables → Actions</strong>:
              </p>
              <ul>
                <li>
                  <strong>E-mail (Resend):</strong> <code>RESEND_API_KEY</code> e <code>DIGEST_EMAIL_TO</code>
                </li>
                <li>
                  <strong>Telegram:</strong> <code>TELEGRAM_BOT_TOKEN</code> e <code>TELEGRAM_CHAT_ID</code>
                </li>
                <li>
                  <strong>WhatsApp / n8n / Make:</strong> <code>WHATSAPP_WEBHOOK_URL</code> (e opcional{' '}
                  <code>WHATSAPP_TARGET_PHONE</code> / <code>WHATSAPP_API_KEY</code>)
                </li>
              </ul>
            </div>

            <div className="digest-actions-footer">
              <span className="muted" style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                Salvo localmente para disparos rápidos em 1 clique.
              </span>
              <button type="submit" className="v-btn v-btn-primary v-btn-sm">
                Salvar preferências
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
