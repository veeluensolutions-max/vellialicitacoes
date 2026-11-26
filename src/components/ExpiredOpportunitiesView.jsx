import React, { useState, useEffect, useMemo } from 'react';
import {
  Archive,
  Search,
  RefreshCw,
  ExternalLink,
  Building2,
  Clock,
  Sparkles,
  FileText,
  MapPin
} from 'lucide-react';
import { ExpiredOpportunitiesService } from '../services/expiredOpportunitiesService';
import { EventBus } from '../services/eventBus';
import OpportunityDetailModal from './OpportunityDetailModal';

export default function ExpiredOpportunitiesView({ selectedCompanyScope = 'ALL', onSelectCompanyScope }) {
  const [expiredList, setExpiredList] = useState(() => ExpiredOpportunitiesService.listAll());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCompanyFilter, setSelectedCompanyFilter] = useState(selectedCompanyScope || 'ALL');
  const [selectedPortalFilter, setSelectedPortalFilter] = useState('ALL');
  const [isSyncing, setIsSyncing] = useState(false);
  const [statusMessage, setStatusMessage] = useState(null);
  const [selectedOpp, setSelectedOpp] = useState(null);

  const reloadData = () => {
    setExpiredList(ExpiredOpportunitiesService.listAll());
  };

  useEffect(() => {
    const unsub = EventBus.subscribe('vellia-expired-updated', reloadData);
    return () => {
      if (typeof unsub === 'function') unsub();
    };
  }, []);

  useEffect(() => {
    if (selectedCompanyScope) {
      setSelectedCompanyFilter(selectedCompanyScope);
    }
  }, [selectedCompanyScope]);

  // Se a lista estiver vazia na primeira renderização, dispara busca automática
  useEffect(() => {
    if (expiredList.length === 0 && !isSyncing) {
      handleSyncExpired();
    }
  }, []);

  const handleSyncExpired = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setStatusMessage({ type: 'info', text: 'Buscando histórico de editais encerrados na API oficial do PNCP...' });

    try {
      const res = await ExpiredOpportunitiesService.sweepExpiredRealTime({ maxPerQuery: 8 });
      reloadData();
      setStatusMessage({
        type: 'success',
        text: `Histórico atualizado! ${res.added} novos editais encerrados catalogados (${res.total} no total).`
      });
      setTimeout(() => setStatusMessage(null), 4500);
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: `Aviso ao consultar licitações encerradas: ${err.message}`
      });
      setTimeout(() => setStatusMessage(null), 4500);
    } finally {
      setIsSyncing(false);
    }
  };

  // Filtragem e busca
  const filteredList = useMemo(() => {
    return expiredList.filter(item => {
      // Filtro de escopo da empresa (padrão do app: 'ALL' | 'veeluen-solutions' | 'excelencia-ambiental')
      if (selectedCompanyFilter === 'veeluen-solutions') {
        const isVeeluen = (item.recommendedCompany || '').toUpperCase().includes('VEELUEN') ||
                          item.companyScope === 'veeluen-solutions';
        if (!isVeeluen) return false;
      } else if (selectedCompanyFilter === 'excelencia-ambiental') {
        const isExcelencia = (item.recommendedCompany || '').toUpperCase().includes('EXCELÊNCIA') ||
                             (item.recommendedCompany || '').toUpperCase().includes('EXCELENCIA') ||
                             item.companyScope === 'excelencia-ambiental';
        if (!isExcelencia) return false;
      }

      // Filtro de portal
      if (selectedPortalFilter !== 'ALL') {
        const portalUpper = (item.portal || '').toUpperCase();
        if (selectedPortalFilter === 'PNCP' && !portalUpper.includes('PNCP')) return false;
        if (selectedPortalFilter === 'PETRONECT' && !portalUpper.includes('PETRONECT')) return false;
        if (selectedPortalFilter === 'COMPRASGOV' && !portalUpper.includes('COMPRAS.GOV')) return false;
        if (selectedPortalFilter === 'PREFEITURA' && !portalUpper.includes('PREFEITURA') && !item.isMunicipal) return false;
        if (selectedPortalFilter === 'SANEAMENTO' && !portalUpper.includes('SANEAMENTO')) return false;
      }

      // Busca textual
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const text = `${item.title || ''} ${item.number || ''} ${item.client || ''} ${item.object || ''} ${item.city || ''} ${item.state || ''} ${item.portal || ''}`.toLowerCase();
        if (!text.includes(q)) return false;
      }

      return true;
    });
  }, [expiredList, selectedCompanyFilter, selectedPortalFilter, searchQuery]);

  // Contadores de estatísticas
  const veeluenCount = expiredList.filter(i =>
    (i.recommendedCompany || '').toUpperCase().includes('VEELUEN') || i.companyScope === 'veeluen-solutions'
  ).length;

  const excelenciaCount = expiredList.filter(i =>
    (i.recommendedCompany || '').toUpperCase().includes('EXCELÊNCIA') ||
    (i.recommendedCompany || '').toUpperCase().includes('EXCELENCIA') ||
    i.companyScope === 'excelencia-ambiental'
  ).length;

  return (
    <div style={{ padding: '24px 28px', maxWidth: '1440px', margin: '0 auto', color: '#f8fafc' }}>
      {/* Toast Flutuante */}
      {statusMessage && (
        <div style={{
          marginBottom: '18px',
          padding: '12px 18px',
          borderRadius: '10px',
          background: statusMessage.type === 'success'
            ? 'rgba(6, 78, 59, 0.95)'
            : statusMessage.type === 'error'
            ? 'rgba(127, 29, 29, 0.95)'
            : 'rgba(15, 23, 42, 0.95)',
          border: statusMessage.type === 'success'
            ? '1px solid #10b981'
            : statusMessage.type === 'error'
            ? '1px solid #ef4444'
            : '1px solid #38bdf8',
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          fontSize: '0.86rem',
          color: '#ffffff'
        }}>
          <Sparkles size={16} color="#34d399" />
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* CABEÇALHO */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '16px',
        marginBottom: '22px',
        paddingBottom: '18px',
        borderBottom: '1px solid rgba(148, 163, 184, 0.14)'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <Archive size={22} color="#f59e0b" />
            <h1 style={{ fontSize: '1.35rem', fontWeight: 700, margin: 0, color: '#f8fafc' }}>
              Licitações Encerradas & Vencidas
            </h1>
            <span style={{
              fontSize: '0.74rem',
              fontWeight: 700,
              padding: '3px 8px',
              borderRadius: '6px',
              background: 'rgba(245, 158, 11, 0.15)',
              color: '#f59e0b',
              border: '1px solid rgba(245, 158, 11, 0.3)'
            }}>
              Histórico & Benchmark
            </span>
          </div>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#94a3b8' }}>
            Arquivo com editais que já venceram o prazo de propostas. Use para consultar valores de referência, órgãos contratantes e inteligência de mercado.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <button
            onClick={handleSyncExpired}
            disabled={isSyncing}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 16px',
              borderRadius: '8px',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              background: 'rgba(15, 23, 42, 0.8)',
              color: '#f59e0b',
              fontSize: '0.85rem',
              fontWeight: 600,
              cursor: isSyncing ? 'wait' : 'pointer'
            }}
          >
            <RefreshCw size={15} className={isSyncing ? 'spin' : ''} />
            <span>{isSyncing ? 'Buscando Encerradas...' : 'Atualizar Encerradas'}</span>
          </button>
        </div>
      </div>

      {/* CARDS DE RESUMO E BENCHMARK */}
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
        gap: '14px',
        marginBottom: '22px'
      }}>
        <div style={{
          background: 'rgba(15, 23, 42, 0.75)',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          borderRadius: '12px',
          padding: '16px 18px'
        }}>
          <div style={{ fontSize: '0.76rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Total de Editais Encerrados
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '6px' }}>
            <span style={{ fontSize: '1.6rem', fontWeight: 700, color: '#f59e0b' }}>{expiredList.length}</span>
            <span style={{ fontSize: '0.82rem', color: '#64748b' }}>no banco histórico</span>
          </div>
        </div>

        <div style={{
          background: 'rgba(15, 23, 42, 0.75)',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          borderRadius: '12px',
          padding: '16px 18px'
        }}>
          <div style={{ fontSize: '0.76rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Veeluen Solutions
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '6px' }}>
            <span style={{ fontSize: '1.6rem', fontWeight: 700, color: '#38bdf8' }}>{veeluenCount}</span>
            <span style={{ fontSize: '0.82rem', color: '#64748b' }}>efluentes, NR-13, ETE</span>
          </div>
        </div>

        <div style={{
          background: 'rgba(15, 23, 42, 0.75)',
          border: '1px solid rgba(148, 163, 184, 0.14)',
          borderRadius: '12px',
          padding: '16px 18px'
        }}>
          <div style={{ fontSize: '0.76rem', color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
            Excelência Ambiental
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '6px' }}>
            <span style={{ fontSize: '1.6rem', fontWeight: 700, color: '#10b981' }}>{excelenciaCount}</span>
            <span style={{ fontSize: '0.82rem', color: '#64748b' }}>monitoramento, ar, ruído</span>
          </div>
        </div>
      </div>

      {/* BARRA DE FILTROS & BUSCA */}
      <div style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '12px',
        marginBottom: '18px'
      }}>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {/* Filtro Empresa */}
          {[
            { id: 'ALL', label: 'Todas as Empresas' },
            { id: 'veeluen-solutions', label: 'Veeluen Solutions' },
            { id: 'excelencia-ambiental', label: 'Excelência Ambiental' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => {
                setSelectedCompanyFilter(tab.id);
                if (onSelectCompanyScope) onSelectCompanyScope(tab.id);
              }}
              style={{
                padding: '7px 14px',
                borderRadius: '8px',
                fontSize: '0.82rem',
                fontWeight: 600,
                cursor: 'pointer',
                border: selectedCompanyFilter === tab.id ? '1px solid #f59e0b' : '1px solid rgba(148, 163, 184, 0.18)',
                background: selectedCompanyFilter === tab.id ? 'rgba(245, 158, 11, 0.14)' : 'rgba(15, 23, 42, 0.6)',
                color: selectedCompanyFilter === tab.id ? '#f59e0b' : '#94a3b8'
              }}
            >
              {tab.label}
            </button>
          ))}

          {/* Filtro Portal */}
          <select
            value={selectedPortalFilter}
            onChange={e => setSelectedPortalFilter(e.target.value)}
            style={{
              padding: '7px 12px',
              borderRadius: '8px',
              fontSize: '0.82rem',
              fontWeight: 600,
              border: '1px solid rgba(148, 163, 184, 0.2)',
              background: '#0f172a',
              color: '#f8fafc',
              cursor: 'pointer',
              outline: 'none'
            }}
          >
            <option value="ALL">Todos os Portais</option>
            <option value="PNCP">PNCP</option>
            <option value="PETRONECT">Petronect</option>
            <option value="COMPRASGOV">Compras.gov.br</option>
            <option value="PREFEITURA">Prefeituras / SAAE</option>
            <option value="SANEAMENTO">Companhias de Saneamento</option>
          </select>
        </div>

        {/* Input de Busca */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          background: 'rgba(15, 23, 42, 0.8)',
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: '8px',
          padding: '7px 14px',
          minWidth: '280px'
        }}>
          <Search size={15} color="#64748b" />
          <input
            type="text"
            placeholder="Buscar por número, órgão, serviço ou cidade..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#f8fafc',
              fontSize: '0.83rem',
              width: '100%'
            }}
          />
        </div>
      </div>

      {/* LISTAGEM DOS EDITAIS ENCERRADOS */}
      {filteredList.length === 0 ? (
        <div style={{
          background: 'rgba(15, 23, 42, 0.65)',
          border: '1px solid rgba(148, 163, 184, 0.15)',
          borderRadius: '12px',
          padding: '40px 20px',
          textAlign: 'center',
          color: '#94a3b8'
        }}>
          <Archive size={38} color="#64748b" style={{ margin: '0 auto 12px auto' }} />
          <h3 style={{ margin: '0 0 6px 0', fontSize: '1.05rem', color: '#f8fafc' }}>
            Nenhum edital encerrado encontrado para os filtros selecionados
          </h3>
          <p style={{ margin: '0 0 16px 0', fontSize: '0.84rem' }}>
            Clique abaixo para efetuar a varredura e carregar o histórico real do PNCP e portais oficiais.
          </p>
          <button
            onClick={handleSyncExpired}
            disabled={isSyncing}
            style={{
              padding: '8px 18px',
              borderRadius: '8px',
              border: '1px solid #f59e0b',
              background: 'rgba(245, 158, 11, 0.15)',
              color: '#f59e0b',
              fontSize: '0.84rem',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            {isSyncing ? 'Consultando...' : 'Buscar Editais Encerrados'}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {filteredList.map(opp => {
            const isVeeluen = (opp.recommendedCompany || '').toUpperCase().includes('VEELUEN');
            const companyColor = isVeeluen ? '#38bdf8' : '#10b981';

            return (
              <div
                key={opp.id}
                style={{
                  background: 'rgba(15, 23, 42, 0.85)',
                  border: '1px solid rgba(148, 163, 184, 0.16)',
                  borderRadius: '12px',
                  padding: '18px 20px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  transition: 'border-color 0.2s ease',
                  borderLeft: `4px solid ${companyColor}`
                }}
              >
                {/* Linha Superior: Tags, Portal, Situação */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: '5px',
                      background: 'rgba(245, 158, 11, 0.14)',
                      color: '#f59e0b',
                      border: '1px solid rgba(245, 158, 11, 0.25)'
                    }}>
                      Edital Encerrado
                    </span>

                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 700,
                      padding: '3px 8px',
                      borderRadius: '5px',
                      background: 'rgba(56, 189, 248, 0.12)',
                      color: '#38bdf8'
                    }}>
                      {opp.portal || 'PNCP'}
                    </span>

                    <span style={{
                      fontSize: '0.72rem',
                      fontWeight: 600,
                      padding: '3px 8px',
                      borderRadius: '5px',
                      background: isVeeluen ? 'rgba(56, 189, 248, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                      color: companyColor
                    }}>
                      {opp.recommendedCompany || (isVeeluen ? 'Veeluen Solutions' : 'Excelência Ambiental')}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', color: '#f87171' }}>
                    <Clock size={14} />
                    <span>
                      Encerrou em: <strong>{opp.endDate}</strong>
                      {opp.daysAgo ? ` (há ${opp.daysAgo} dias)` : ''}
                    </span>
                  </div>
                </div>

                {/* Título e Órgão */}
                <div>
                  <h3 style={{ margin: '0 0 6px 0', fontSize: '1.02rem', fontWeight: 700, color: '#f8fafc', lineHeight: 1.35 }}>
                    {opp.number ? `${opp.number} — ` : ''}{opp.title}
                  </h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '0.82rem', color: '#94a3b8', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <Building2 size={13} color="#cbd5e1" />
                      <strong>{opp.client}</strong>
                    </span>
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <MapPin size={13} color="#cbd5e1" />
                      {opp.location || `${opp.city} - ${opp.state}`}
                    </span>
                    {opp.modality && (
                      <>
                        <span>•</span>
                        <span>{opp.modality}</span>
                      </>
                    )}
                  </div>
                </div>

                {/* Objeto Resumido */}
                <p style={{
                  margin: 0,
                  fontSize: '0.84rem',
                  color: '#cbd5e1',
                  lineHeight: 1.45,
                  background: 'rgba(2, 6, 23, 0.5)',
                  padding: '10px 14px',
                  borderRadius: '8px',
                  border: '1px solid rgba(148, 163, 184, 0.1)'
                }}>
                  {opp.object || opp.description || 'Objeto do edital encerrado'}
                </p>

                {/* Rodapé do Card: Valor, Botão de Detalhes e Link Oficial */}
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: '8px',
                  borderTop: '1px solid rgba(148, 163, 184, 0.1)',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}>
                  <div style={{ fontSize: '0.84rem' }}>
                    <span style={{ color: '#94a3b8' }}>Valor Estimado de Referência: </span>
                    <strong style={{ color: '#10b981' }}>{opp.estimatedValue || 'Consulte Edital'}</strong>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                      onClick={() => setSelectedOpp(opp)}
                      style={{
                        padding: '6px 14px',
                        borderRadius: '6px',
                        border: '1px solid rgba(56, 189, 248, 0.35)',
                        background: 'rgba(56, 189, 248, 0.12)',
                        color: '#38bdf8',
                        fontSize: '0.78rem',
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <FileText size={13} />
                      <span>Ver Ficha Completa</span>
                    </button>

                    {opp.url && (
                      <a
                        href={opp.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          padding: '6px 12px',
                          borderRadius: '6px',
                          border: '1px solid rgba(148, 163, 184, 0.25)',
                          background: 'rgba(15, 23, 42, 0.7)',
                          color: '#e2e8f0',
                          fontSize: '0.78rem',
                          fontWeight: 600,
                          textDecoration: 'none',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <span>Portal Oficial</span>
                        <ExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Detalhes Completo */}
      <OpportunityDetailModal
        opportunity={selectedOpp}
        isOpen={Boolean(selectedOpp)}
        onClose={() => setSelectedOpp(null)}
        readOnly={true}
      />
    </div>
  );
}
