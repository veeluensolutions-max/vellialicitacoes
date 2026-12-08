import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  ShieldCheck,
  History,
  RefreshCw,
  FileSpreadsheet,
  Search,
  X,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Eye,
  Lock,
  Bot,
  Users,
  Layers,
  Calendar
} from 'lucide-react';
import {
  fetchAuditTrail,
  getModuleLabel,
  getActionLabel,
  isWorkerLog,
  formatAuditDateTime,
  exportAuditTrailCsv
} from '../services/auditTrailCloudService';
import './AuditLogsView.css';

export default function AuditLogsView() {
  const [mode, setMode] = useState('human'); // 'human' | 'workers' | 'all'
  const [logs, setLogs] = useState([]);
  const [stats, setStats] = useState({
    humanCount: 0,
    workerCount: 0,
    lastWorkerTimestamp: null
  });
  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [moduleFilter, setModuleFilter] = useState('ALL');
  const [userFilter, setUserFilter] = useState('ALL');
  const [resultFilter, setResultFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Drawer de inspeção (diff Antes x Depois)
  const [selectedLog, setSelectedLog] = useState(null);

  const loadAudit = useCallback(
    async (targetMode = mode) => {
      setIsLoading(true);
      setErrorMsg('');
      try {
        const res = await fetchAuditTrail({ mode: targetMode, limit: 250 });
        setLogs(res.rows || []);
        setStats({
          humanCount: res.humanCount || 0,
          workerCount: res.workerCount || 0,
          lastWorkerTimestamp: res.lastWorkerTimestamp || null
        });
      } catch (err) {
        setErrorMsg(err.message || 'Não foi possível carregar os registros de auditoria.');
      } finally {
        setIsLoading(false);
      }
    },
    [mode]
  );

  const handleSelectMode = (nextMode) => {
    setMode(nextMode);
    setModuleFilter('ALL');
    setUserFilter('ALL');
    setIsLoading(true);
    setErrorMsg('');
  };

  useEffect(() => {
    let cancelled = false;
    fetchAuditTrail({ mode, limit: 250 })
      .then((res) => {
        if (cancelled) return;
        setLogs(res.rows || []);
        setStats({
          humanCount: res.humanCount || 0,
          workerCount: res.workerCount || 0,
          lastWorkerTimestamp: res.lastWorkerTimestamp || null
        });
        setErrorMsg('');
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err.message || 'Não foi possível carregar os registros de auditoria.');
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const availableModules = useMemo(() => {
    const set = new Set(logs.map((l) => l.module).filter(Boolean));
    return Array.from(set).sort((a, b) => getModuleLabel(a).localeCompare(getModuleLabel(b), 'pt-BR'));
  }, [logs]);

  const availableUsers = useMemo(() => {
    const set = new Set(logs.map((l) => l.user_name).filter(Boolean));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const fromTs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

    return logs.filter((l) => {
      if (moduleFilter !== 'ALL' && l.module !== moduleFilter) return false;
      if (userFilter !== 'ALL' && l.user_name !== userFilter) return false;

      if (resultFilter !== 'ALL') {
        const res = String(l.result || 'SUCESSO').toUpperCase();
        if (resultFilter === 'SUCESSO' && res !== 'SUCESSO') return false;
        if (resultFilter === 'ALERTA' && res === 'SUCESSO') return false;
      }

      if (fromTs || toTs) {
        const ts = new Date(l.timestamp || 0).getTime();
        if (fromTs && ts < fromTs) return false;
        if (toTs && ts > toTs) return false;
      }

      if (q) {
        const hay = [
          l.user_name,
          l.module,
          getModuleLabel(l.module),
          l.action,
          getActionLabel(l.action),
          l.object,
          l.result,
          l.id
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });
  }, [logs, moduleFilter, userFilter, resultFilter, dateFrom, dateTo, searchQuery]);

  const deniedOrErrorCount = useMemo(() => {
    return logs.filter((l) => String(l.result || 'SUCESSO').toUpperCase() !== 'SUCESSO').length;
  }, [logs]);

  const uniqueActorsCount = useMemo(() => {
    return new Set(logs.filter((l) => !isWorkerLog(l)).map((l) => l.user_name).filter(Boolean)).size;
  }, [logs]);

  const hasActiveFilters =
    Boolean(searchQuery) ||
    moduleFilter !== 'ALL' ||
    userFilter !== 'ALL' ||
    resultFilter !== 'ALL' ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  const clearFilters = () => {
    setSearchQuery('');
    setModuleFilter('ALL');
    setUserFilter('ALL');
    setResultFilter('ALL');
    setDateFrom('');
    setDateTo('');
  };

  const renderResultTag = (result) => {
    const r = String(result || 'SUCESSO').toUpperCase();
    if (r === 'SUCESSO') {
      return (
        <span className="v-tag v-tag-success">
          <CheckCircle2 size={11} strokeWidth={2.1} />
          <span>Sucesso</span>
        </span>
      );
    }
    if (r === 'NEGADO') {
      return (
        <span className="v-tag v-tag-danger">
          <XCircle size={11} strokeWidth={2.1} />
          <span>Negado</span>
        </span>
      );
    }
    return (
      <span className="v-tag v-tag-warning">
        <AlertTriangle size={11} strokeWidth={2.1} />
        <span>{r}</span>
      </span>
    );
  };

  return (
    <div className="v-page audit-page">
      {/* Cabeçalho */}
      <div className="v-page-header">
        <div>
          <h1 className="v-page-title">Trilha de Auditoria & Compliance</h1>
          <p className="v-page-subtitle">
            Registro imutável em nuvem de logins, decisões comerciais, alterações em portais, acessos, cofre de certidões e varreduras automáticas.
          </p>
        </div>

        <div className="v-actions">
          <button
            type="button"
            className="v-btn v-btn-secondary v-btn-sm"
            onClick={() => exportAuditTrailCsv(filteredLogs)}
            disabled={filteredLogs.length === 0}
            title="Exportar eventos filtrados para Excel (CSV PT-BR)"
          >
            <FileSpreadsheet size={14} strokeWidth={1.85} />
            <span>Excel</span>
          </button>

          <button
            type="button"
            className="v-btn v-btn-primary v-btn-sm"
            onClick={() => loadAudit(mode)}
            disabled={isLoading}
          >
            <RefreshCw size={14} strokeWidth={1.9} className={isLoading ? 'spinning' : ''} />
            <span>{isLoading ? 'Carregando...' : 'Atualizar Logs'}</span>
          </button>
        </div>
      </div>

      {/* Selo de Imutabilidade */}
      <div className="audit-immutable-strip">
        <Lock size={14} strokeWidth={2} />
        <span>
          <strong>Acesso restrito a Administrador Total:</strong> os registros são gravados em modo append-only no Supabase (sem exclusão via interface). Mensagens privadas do chat não aparecem nesta trilha.
        </span>
      </div>

      {errorMsg && (
        <div className="v-banner v-banner-error">
          <AlertTriangle size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* KPIs */}
      <div className="v-kpi-grid">
        <div className="v-kpi-card">
          <span className="v-kpi-label">
            <Users size={13} strokeWidth={1.9} />
            <span>Ações da Equipe</span>
          </span>
          <span className="v-kpi-value">{stats.humanCount}</span>
          <span className="v-kpi-sub">
            {uniqueActorsCount > 0
              ? `${uniqueActorsCount} usuário(s) nesta visão`
              : 'Logins, decisões, cofre e portais'}
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">
            <History size={13} strokeWidth={1.9} />
            <span>Eventos Exibidos</span>
          </span>
          <span className="v-kpi-value">{filteredLogs.length}</span>
          <span className="v-kpi-sub">de {logs.length} carregados nesta aba</span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">
            <span className="v-dot" style={{ background: deniedOrErrorCount > 0 ? 'var(--status-danger)' : 'var(--status-success)' }} />
            <span>Negados / Alertas</span>
          </span>
          <span
            className="v-kpi-value"
            style={deniedOrErrorCount > 0 ? { color: 'var(--status-danger)' } : undefined}
          >
            {deniedOrErrorCount}
          </span>
          <span className="v-kpi-sub">
            {deniedOrErrorCount > 0 ? 'Tentativas bloqueadas ou falhas' : 'Nenhuma anomalia registrada'}
          </span>
        </div>

        <div className="v-kpi-card">
          <span className="v-kpi-label">
            <Bot size={13} strokeWidth={1.9} />
            <span>Último Robô (PNCP)</span>
          </span>
          <span className="v-kpi-value audit-kpi-time tabular">
            {stats.lastWorkerTimestamp
              ? new Date(stats.lastWorkerTimestamp).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit'
                })
              : '—'}
          </span>
          <span className="v-kpi-sub">
            {stats.lastWorkerTimestamp
              ? new Date(stats.lastWorkerTimestamp).toLocaleDateString('pt-BR')
              : 'Aguardando varredura'}
          </span>
        </div>
      </div>

      {/* Barra de Modo & Filtros */}
      <div className="v-toolbar audit-toolbar">
        <div className="v-segmented" role="tablist" aria-label="Origem dos eventos">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'human'}
            className={`v-segmented-btn ${mode === 'human' ? 'active' : ''}`}
            onClick={() => handleSelectMode('human')}
          >
            <span className="audit-tab-inner">
              <Users size={13} />
              <span>Ações da Equipe</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'workers'}
            className={`v-segmented-btn ${mode === 'workers' ? 'active' : ''}`}
            onClick={() => handleSelectMode('workers')}
          >
            <span className="audit-tab-inner">
              <Bot size={13} />
              <span>Robôs & Varreduras</span>
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'all'}
            className={`v-segmented-btn ${mode === 'all' ? 'active' : ''}`}
            onClick={() => handleSelectMode('all')}
          >
            <span className="audit-tab-inner">
              <Layers size={13} />
              <span>Todos</span>
            </span>
          </button>
        </div>

        <div className="audit-filters-right">
          <div className="v-search-field audit-search-field">
            <Search size={14} color="var(--text-muted)" />
            <input
              type="text"
              placeholder="Buscar usuário, ação, edital ou objeto..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="audit-clear-icon"
                onClick={() => setSearchQuery('')}
                aria-label="Limpar busca"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <select
            className="v-select v-select-inline"
            value={moduleFilter}
            onChange={(e) => setModuleFilter(e.target.value)}
            aria-label="Filtrar por módulo"
          >
            <option value="ALL">Todos os módulos</option>
            {availableModules.map((m) => (
              <option key={m} value={m}>
                {getModuleLabel(m)}
              </option>
            ))}
          </select>

          <select
            className="v-select v-select-inline"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            aria-label="Filtrar por usuário"
          >
            <option value="ALL">Todos os usuários</option>
            {availableUsers.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>

          <select
            className="v-select v-select-inline"
            style={{ minWidth: 135 }}
            value={resultFilter}
            onChange={(e) => setResultFilter(e.target.value)}
            aria-label="Filtrar por resultado"
          >
            <option value="ALL">Todos resultados</option>
            <option value="SUCESSO">Sucesso</option>
            <option value="ALERTA">Negado / Alerta</option>
          </select>
        </div>

        <div className="audit-date-row">
          <span className="audit-date-label">
            <Calendar size={13} />
            <span>Período:</span>
          </span>
          <input
            type="date"
            className="v-input audit-date-input"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Data inicial"
          />
          <span className="audit-date-sep">até</span>
          <input
            type="date"
            className="v-input audit-date-input"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Data final"
          />

          {hasActiveFilters && (
            <button type="button" className="v-btn v-btn-ghost v-btn-sm" onClick={clearFilters}>
              <X size={13} />
              <span>Limpar filtros</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabela de Eventos */}
      <div className="v-table-wrap">
        <div className="v-table-scroll">
          <table className="v-table">
            <thead>
              <tr>
                <th>Data / Hora</th>
                <th>Usuário / Origem</th>
                <th>Módulo</th>
                <th>Ação</th>
                <th>Objeto / Alvo</th>
                <th>Resultado</th>
                <th style={{ textAlign: 'right' }}>Detalhes</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7}>
                    <div className="v-empty">
                      <RefreshCw size={22} className="spinning" />
                      <span>Carregando trilha de auditoria do Supabase...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="v-empty">
                      <ShieldCheck size={28} strokeWidth={1.5} />
                      <div>
                        <strong>Nenhum evento encontrado neste filtro</strong>
                        <p style={{ fontSize: '0.8rem', marginTop: 4 }}>
                          {mode === 'human' && logs.length === 0
                            ? 'A partir de agora todos os logins, decisões de editais, alterações de acessos, portais e documentos do cofre serão registrados automaticamente aqui.'
                            : 'Tente ampliar o período ou alternar para a aba Robôs & Varreduras.'}
                        </p>
                      </div>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => {
                  const worker = isWorkerLog(log);
                  return (
                    <tr
                      key={log.id}
                      className="clickable"
                      onClick={() => setSelectedLog(log)}
                    >
                      <td className="tabular audit-time-col">
                        {formatAuditDateTime(log.timestamp)}
                      </td>

                      <td>
                        <div className="audit-user-cell">
                          <span className={`audit-avatar ${worker ? 'is-worker' : ''}`}>
                            {worker ? (
                              <Bot size={13} />
                            ) : (
                              String(log.user_name || 'US').slice(0, 2).toUpperCase()
                            )}
                          </span>
                          <span className="audit-user-name">{log.user_name || 'Sistema'}</span>
                        </div>
                      </td>

                      <td>
                        <span className={`v-tag ${worker ? '' : 'v-tag-info'}`}>
                          {getModuleLabel(log.module)}
                        </span>
                      </td>

                      <td>
                        <span className="audit-action-text">{getActionLabel(log.action)}</span>
                      </td>

                      <td>
                        <span className="audit-object-text">{log.object || '—'}</span>
                      </td>

                      <td>{renderResultTag(log.result)}</td>

                      <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="v-btn v-btn-secondary v-btn-sm"
                          onClick={() => setSelectedLog(log)}
                        >
                          <Eye size={13} />
                          <span>Inspecionar</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gaveta Lateral de Inspeção Técnica (Antes x Depois) */}
      {selectedLog && (
        <div className="v-drawer-backdrop" onClick={() => setSelectedLog(null)}>
          <aside className="v-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="v-drawer-header">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="v-tag v-tag-info">{getModuleLabel(selectedLog.module)}</span>
                  {renderResultTag(selectedLog.result)}
                </div>
                <button
                  type="button"
                  className="v-btn v-btn-ghost v-btn-icon"
                  onClick={() => setSelectedLog(null)}
                  aria-label="Fechar detalhes"
                >
                  <X size={17} />
                </button>
              </div>
              <h2 style={{ fontSize: '1.12rem', marginTop: 4 }}>
                {getActionLabel(selectedLog.action)}
              </h2>
              <span className="tabular" style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                {formatAuditDateTime(selectedLog.timestamp)} • {selectedLog.user_name}
              </span>
            </div>

            <div className="v-drawer-body">
              <div className="v-panel audit-detail-box">
                <div className="audit-detail-grid">
                  <div>
                    <span className="audit-detail-lbl">ID do Evento</span>
                    <span className="mono audit-detail-val">{selectedLog.id}</span>
                  </div>
                  <div>
                    <span className="audit-detail-lbl">Código da Ação</span>
                    <span className="mono audit-detail-val">{selectedLog.action}</span>
                  </div>
                  <div style={{ gridColumn: '1 / -1' }}>
                    <span className="audit-detail-lbl">Objeto / Alvo</span>
                    <span className="audit-detail-val">{selectedLog.object || 'Não informado'}</span>
                  </div>
                  {selectedLog.user_agent && (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <span className="audit-detail-lbl">Navegador / Agente</span>
                      <span className="mono audit-detail-ua">{selectedLog.user_agent}</span>
                    </div>
                  )}
                </div>
              </div>

              {selectedLog.diff_before && (
                <div className="v-panel audit-detail-box">
                  <span className="audit-detail-lbl">Estado Anterior (Antes)</span>
                  <pre className="mono audit-json-pre">
                    {JSON.stringify(selectedLog.diff_before, null, 2)}
                  </pre>
                </div>
              )}

              {selectedLog.diff_after && (
                <div className="v-panel audit-detail-box">
                  <span className="audit-detail-lbl">Estado Registrado (Depois / Detalhes)</span>
                  <pre className="mono audit-json-pre">
                    {JSON.stringify(selectedLog.diff_after, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
