import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

/**
 * ErrorBoundary dedicado para os módulos carregados sob demanda (React.lazy + Suspense).
 * Evita tela branca em caso de ChunkLoadError (queda momentânea de rede ou atualização de deploy).
 */
export default class ChunkErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message || 'Falha ao carregar o módulo solicitado.'
    };
  }

  componentDidCatch(error, info) {
    console.error('[ChunkErrorBoundary] Erro ao renderizar módulo:', error, info?.componentStack);
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  handleHardReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="v-page"
          role="alert"
          style={{
            padding: '40px 24px',
            maxWidth: '580px',
            margin: '32px auto',
            textAlign: 'center'
          }}
        >
          <div className="v-panel" style={{ padding: '28px 24px' }}>
            <AlertTriangle size={28} color="var(--status-warning)" style={{ marginBottom: '10px' }} />
            <h2 style={{ margin: '0 0 8px', fontSize: '1.08rem' }}>
              Não foi possível carregar este módulo
            </h2>
            <p style={{ margin: '0 0 18px', fontSize: '0.84rem', color: 'var(--text-muted)', lineHeight: 1.5 }}>
              {this.state.errorMessage}
              {' '}Se houve uma atualização recente da plataforma ou oscilação de rede, tente novamente ou recarregue a página.
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <button type="button" className="v-btn v-btn-secondary" onClick={this.handleRetry}>
                <RefreshCw size={14} />
                <span>Tentar novamente</span>
              </button>
              <button type="button" className="v-btn v-btn-primary" onClick={this.handleHardReload}>
                Recarregar aplicação
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
