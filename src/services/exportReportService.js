/**
 * VELLIA LICITAÇÕES — SERVIÇO DE EXPORTAÇÃO CORPORATIVA (EXCEL/CSV E DOSSIÊ PDF)
 * Zero dependências externas, compatível com Microsoft Excel (UTF-8 BOM + ponto e vírgula)
 * e impressão direta em PDF vetorial A4 no padrão visual Claro Corporativo.
 */

import { neutralizeCsvFormula, isSafeHttpUrl } from './v2/securityGuardService.js';

function escapeCsvCell(value) {
  const str = neutralizeCsvFormula(value);
  if (str.includes(';') || str.includes('"') || str.includes(',')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDecisionLabel(opp) {
  if (opp?.isExpired || opp?.canonicalStatus === 'Vencida') return 'Encerrado';
  if (opp?.decision === 'GO' || opp?.status === 'Participando' || opp?.status === 'Interessante' || opp?.status === 'Go') {
    return 'Para Concorrer';
  }
  if (opp?.decision === 'NO-GO' || opp?.status === 'Descartada' || opp?.status === 'No-Go') {
    return 'Descartado';
  }
  return 'Em Análise';
}

function parseCurrencyBr(str) {
  if (!str) return 0;
  const cleaned = String(str).replace(/[^\d,.-]/g, '').trim();
  if (!cleaned) return 0;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : cleaned;
  const val = Number(normalized);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function formatCurrencyBrl(num) {
  if (!Number.isFinite(num) || num <= 0) return '—';
  return `R$ ${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getFileDateStamp() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class ExportReportService {
  /**
   * Gera string CSV compatível com Excel PT-BR (BOM UTF-8 + separador ";")
   */
  static buildOpportunitiesCsv(opportunities = []) {
    const headers = [
      'Numero',
      'Portal',
      'Orgao / Contratante',
      'Localidade',
      'Empresa Indicada',
      'Servico Alinhado',
      'Situacao',
      'Publicacao',
      'Encerramento',
      'Dias Restantes',
      'Valor Estimado',
      'Modalidade',
      'Responsavel',
      'Prazo Interno',
      'Checklist Concluido',
      'Objeto',
      'Observacoes',
      'Link Oficial',
      'Link PNCP'
    ];

    const rows = opportunities.map((opp) => {
      const checklist = Array.isArray(opp.checklist) ? opp.checklist : [];
      const checklistSummary = checklist.length > 0
        ? `${checklist.filter((c) => c.done).length}/${checklist.length}`
        : '';

      return [
        opp.number || opp.id,
        opp.portal || 'PNCP',
        opp.client || '',
        opp.location || '',
        opp.recommendedCompany || 'Veeluen Solutions',
        opp.primaryService || '',
        formatDecisionLabel(opp),
        opp.publishDate || '',
        opp.endDate || '',
        opp.isExpired ? 'Encerrado' : (opp.daysLeft ?? ''),
        opp.estimatedValue || 'Ver no edital',
        opp.modality || '',
        opp.responsiblePerson || '',
        opp.internalDeadline || '',
        checklistSummary,
        opp.object || opp.title || '',
        opp.internalNotes || '',
        opp.url || '',
        opp.pncpUrl || ''
      ].map(escapeCsvCell).join(';');
    });

    return `\uFEFF${headers.map(escapeCsvCell).join(';')}\r\n${rows.join('\r\n')}`;
  }

  /**
   * Dispara download do arquivo CSV para abrir direto no Excel
   */
  static exportOpportunitiesToCsv(opportunities = [], { filenamePrefix = 'vellia-editais' } = {}) {
    if (!Array.isArray(opportunities) || opportunities.length === 0) {
      return { exported: false, count: 0 };
    }
    const csvContent = this.buildOpportunitiesCsv(opportunities);
    const filename = `${filenamePrefix}-${getFileDateStamp()}.csv`;

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    return { exported: true, count: opportunities.length, filename };
  }

  /**
   * Constrói o HTML vetorial de impressão/PDF do Dossiê Executivo para a Diretoria
   */
  static buildExecutivePdfHtml(opportunities = [], {
    title = 'Relatório Executivo de Licitações',
    subtitle = 'Veeluen Solutions & Excelência Ambiental',
    filterSummary = 'Todos os editais filtrados'
  } = {}) {
    const nowStr = new Date().toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });

    const total = opportunities.length;
    const goCount = opportunities.filter((o) => formatDecisionLabel(o) === 'Para Concorrer').length;
    const urgentCount = opportunities.filter((o) => !o.isExpired && typeof o.daysLeft === 'number' && o.daysLeft <= 5).length;
    const veeluenCount = opportunities.filter((o) => !(o.recommendedCompany || '').toLowerCase().includes('excel')).length;
    const excelenciaCount = total - veeluenCount;
    const mappedValueTotal = opportunities.reduce((acc, o) => acc + parseCurrencyBr(o.estimatedValue), 0);

    const rowsHtml = opportunities.map((opp) => {
      const decision = formatDecisionLabel(opp);
      const badgeClass =
        decision === 'Para Concorrer'
          ? 'badge-go'
          : decision === 'Descartado'
            ? 'badge-nogo'
            : decision === 'Encerrado'
              ? 'badge-exp'
              : 'badge-ana';

      const isExcel = (opp.recommendedCompany || '').toLowerCase().includes('excel');
      const deadlineText = opp.isExpired
        ? `${escapeHtml(opp.endDate)} (encerrado)`
        : `${escapeHtml(opp.endDate)} (${opp.daysLeft === 0 ? 'hoje' : `${opp.daysLeft}d`})`;

      return `
        <tr>
          <td>
            <div class="mono bold">#${escapeHtml(opp.number)}</div>
            <div class="muted small">${escapeHtml(opp.portal || 'PNCP')}</div>
          </td>
          <td>
            <div class="bold">${escapeHtml(opp.client)}</div>
            <div class="muted small">${escapeHtml(opp.location)}</div>
          </td>
          <td>
            <div class="obj-text">${escapeHtml((opp.object || opp.title || '').slice(0, 240))}${(opp.object || '').length > 240 ? '…' : ''}</div>
            ${opp.responsiblePerson ? `<div class="muted small" style="margin-top:3px;">Resp.: ${escapeHtml(opp.responsiblePerson)}</div>` : ''}
          </td>
          <td>
            <span class="pill ${isExcel ? 'pill-excel' : 'pill-veeluen'}">${escapeHtml(opp.recommendedCompany || 'Veeluen Solutions')}</span>
            <div class="muted small" style="margin-top:3px;">${escapeHtml(opp.primaryService || '')}</div>
          </td>
          <td class="nowrap">
            <div class="bold ${!opp.isExpired && opp.daysLeft <= 3 ? 'danger' : ''}">${deadlineText}</div>
            <div class="muted small">${escapeHtml(opp.estimatedValue || 'Ver no edital')}</div>
          </td>
          <td class="nowrap">
            <span class="pill ${badgeClass}">${escapeHtml(decision)}</span>
          </td>
        </tr>
      `;
    }).join('');

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} — Vellia Licitações</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', Inter, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header {
      background: #0B192C;
      color: #FFFFFF;
      padding: 18px 22px;
      border-radius: 10px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 14px;
    }
    .brand { font-size: 11px; letter-spacing: 0.14em; text-transform: uppercase; color: #5EEAD4; font-weight: 700; margin-bottom: 4px; }
    .header h1 { margin: 0; font-size: 19px; font-weight: 700; }
    .header p { margin: 4px 0 0; font-size: 12px; color: #CBD5E1; }
    .meta-right { text-align: right; font-size: 11px; color: #CBD5E1; line-height: 1.5; }
    .kpis {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 10px;
      margin-bottom: 14px;
    }
    .kpi {
      border: 1px solid #E2E8F0;
      border-radius: 8px;
      padding: 10px 12px;
      background: #F8FAFC;
    }
    .kpi-lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748B; font-weight: 700; }
    .kpi-val { font-size: 18px; font-weight: 700; color: #0F172A; margin-top: 3px; font-variant-numeric: tabular-nums; }
    .kpi-sub { font-size: 10px; color: #64748B; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    thead th {
      background: #F1F5F9;
      color: #334155;
      text-align: left;
      padding: 8px 9px;
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 2px solid #CBD5E1;
    }
    tbody td {
      padding: 8px 9px;
      border-bottom: 1px solid #E2E8F0;
      vertical-align: top;
      line-height: 1.4;
    }
    tr { page-break-inside: avoid; }
    .mono { font-family: Consolas, monospace; font-size: 10.5px; }
    .bold { font-weight: 700; color: #0F172A; }
    .muted { color: #64748B; }
    .small { font-size: 10px; }
    .danger { color: #DC2626; }
    .nowrap { white-space: nowrap; }
    .obj-text { max-width: 340px; }
    .pill {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
    }
    .pill-veeluen { background: #E0F2FE; color: #0369A1; }
    .pill-excel { background: #DCFCE7; color: #15803D; }
    .badge-go { background: #DCFCE7; color: #166534; }
    .badge-nogo { background: #FEE2E2; color: #991B1B; }
    .badge-exp { background: #FEF3C7; color: #92400E; }
    .badge-ana { background: #F1F5F9; color: #475569; }
    .footer {
      margin-top: 14px;
      padding-top: 8px;
      border-top: 1px solid #E2E8F0;
      display: flex;
      justify-content: space-between;
      font-size: 10px;
      color: #64748B;
    }
    .print-actions {
      margin-bottom: 12px;
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    .print-btn {
      background: #0B192C;
      color: #FFF;
      border: none;
      padding: 8px 14px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    @media print { .print-actions { display: none; } }
  </style>
</head>
<body>
  <div class="print-actions">
    <button class="print-btn" onclick="window.print()">Salvar PDF / Imprimir</button>
  </div>

  <div class="header">
    <div>
      <div class="brand">VELLIA LICITAÇÕES • DOSSIÊ EXECUTIVO</div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(subtitle)} • Filtro: ${escapeHtml(filterSummary)}</p>
    </div>
    <div class="meta-right">
      <div><strong>Emitido em:</strong> ${escapeHtml(nowStr)}</div>
      <div><strong>Fonte:</strong> PNCP, Compras.gov.br, Saneamento & Prefeituras</div>
    </div>
  </div>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-lbl">Total no relatório</div>
      <div class="kpi-val">${total}</div>
      <div class="kpi-sub">Veeluen: ${veeluenCount} • Excelência: ${excelenciaCount}</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Para Concorrer</div>
      <div class="kpi-val" style="color:#15803D;">${goCount}</div>
      <div class="kpi-sub">Selecionados pela equipe</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Prazo crítico (≤ 5d)</div>
      <div class="kpi-val" style="color:${urgentCount > 0 ? '#DC2626' : '#0F172A'};">${urgentCount}</div>
      <div class="kpi-sub">Atenção imediata</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Valor mapeado</div>
      <div class="kpi-val" style="font-size:15px;">${escapeHtml(formatCurrencyBrl(mappedValueTotal))}</div>
      <div class="kpi-sub">Soma de valores divulgados</div>
    </div>
    <div class="kpi">
      <div class="kpi-lbl">Sincronização</div>
      <div class="kpi-val" style="font-size:14px;color:#0D9488;">Dados Reais</div>
      <div class="kpi-sub">Base oficial Supabase + PNCP</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>Edital / Origem</th>
        <th>Órgão / Local</th>
        <th>Objeto da Licitação</th>
        <th>Empresa & Serviço</th>
        <th>Prazo & Valor</th>
        <th>Situação</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer">
    <span>Vellia Licitações — Inteligência Comercial para Veeluen Solutions & Excelência Ambiental</span>
    <span>Documento gerado automaticamente em ${escapeHtml(nowStr)}</span>
  </div>
</body>
</html>`;
  }

  /**
   * Constrói o HTML A4 Retrato de uma ficha individual de edital (com anexos e itens PNCP)
   */
  static buildSingleOpportunityPdfHtml(opp, officialDetails = null) {
    const nowStr = new Date().toLocaleString('pt-BR');
    const attachments = officialDetails?.attachments || [];
    const items = officialDetails?.items || [];
    const checklist = Array.isArray(opp?.checklist) ? opp.checklist : [];

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Ficha do Edital #${escapeHtml(opp.number)} — Vellia Licitações</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: 'Segoe UI', Inter, Arial, sans-serif;
      color: #0F172A;
      background: #FFFFFF;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .header { background: #0B192C; color: #FFF; padding: 18px 20px; border-radius: 10px; margin-bottom: 14px; }
    .brand { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #5EEAD4; font-weight: 700; }
    .header h1 { margin: 6px 0 4px; font-size: 16px; line-height: 1.35; }
    .header p { margin: 0; font-size: 12px; color: #CBD5E1; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
    .cell { border: 1px solid #E2E8F0; border-radius: 7px; padding: 9px 11px; background: #F8FAFC; }
    .lbl { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748B; font-weight: 700; }
    .val { font-size: 12px; font-weight: 700; margin-top: 2px; color: #0F172A; }
    .card { border: 1px solid #E2E8F0; border-radius: 8px; padding: 12px 14px; margin-bottom: 12px; page-break-inside: avoid; }
    .card h2 { margin: 0 0 8px; font-size: 12.5px; color: #0B192C; border-bottom: 1px solid #E2E8F0; padding-bottom: 6px; }
    .text { font-size: 11.5px; line-height: 1.55; color: #334155; margin: 0; white-space: pre-line; }
    ul { margin: 0; padding-left: 18px; font-size: 11px; line-height: 1.6; color: #334155; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th, td { padding: 6px 8px; border-bottom: 1px solid #E2E8F0; text-align: left; vertical-align: top; }
    th { background: #F1F5F9; font-size: 9.5px; text-transform: uppercase; color: #475569; }
    .footer { margin-top: 14px; font-size: 10px; color: #64748B; display: flex; justify-content: space-between; border-top: 1px solid #E2E8F0; padding-top: 8px; }
    .print-actions { display: flex; justify-content: flex-end; margin-bottom: 10px; }
    .print-btn { background: #0B192C; color: #FFF; border: none; padding: 8px 14px; border-radius: 6px; font-size: 12px; font-weight: 600; cursor: pointer; }
    @media print { .print-actions { display: none; } }
  </style>
</head>
<body>
  <div class="print-actions">
    <button class="print-btn" onclick="window.print()">Salvar PDF / Imprimir Ficha</button>
  </div>

  <div class="header">
    <div class="brand">VELLIA LICITAÇÕES • FICHA TÉCNICA DO EDITAL #${escapeHtml(opp.number)}</div>
    <h1>${escapeHtml(opp.title || opp.object)}</h1>
    <p>${escapeHtml(opp.client)} • ${escapeHtml(opp.location)} • Portal: ${escapeHtml(opp.portal || 'PNCP')}</p>
  </div>

  <div class="grid">
    <div class="cell"><div class="lbl">Empresa indicada</div><div class="val">${escapeHtml(opp.recommendedCompany || 'Veeluen Solutions')}</div></div>
    <div class="cell"><div class="lbl">Situação</div><div class="val">${escapeHtml(formatDecisionLabel(opp))}</div></div>
    <div class="cell"><div class="lbl">Valor estimado</div><div class="val">${escapeHtml(officialDetails?.officialMeta?.valorTotalEstimadoFormatted || opp.estimatedValue || 'Ver no edital')}</div></div>
    <div class="cell"><div class="lbl">Encerramento</div><div class="val">${escapeHtml(opp.endDate)}</div></div>
    <div class="cell"><div class="lbl">Modalidade</div><div class="val">${escapeHtml(opp.modality || 'Pregão Eletrônico')}</div></div>
    <div class="cell"><div class="lbl">Responsável / Prazo Interno</div><div class="val">${escapeHtml(opp.responsiblePerson || 'Não definido')}${opp.internalDeadline ? ` (${escapeHtml(opp.internalDeadline)})` : ''}</div></div>
  </div>

  <div class="card">
    <h2>Objeto e Escopo</h2>
    <p class="text">${escapeHtml(opp.object || opp.title)}</p>
    ${officialDetails?.officialMeta?.amparoLegal ? `<p class="text" style="margin-top:8px;color:#64748B;"><strong>Enquadramento legal:</strong> ${escapeHtml(officialDetails.officialMeta.amparoLegal)}</p>` : ''}
  </div>

  ${checklist.length > 0 ? `
  <div class="card">
    <h2>Checklist de Habilitação e Proposta</h2>
    <ul>
      ${checklist.map((c) => `<li><strong>[${c.done ? 'OK' : 'PENDENTE'}]</strong> ${escapeHtml(c.label)}</li>`).join('')}
    </ul>
  </div>` : ''}

  ${opp.internalNotes ? `
  <div class="card">
    <h2>Observações Internas</h2>
    <p class="text">${escapeHtml(opp.internalNotes)}</p>
  </div>` : ''}

  ${attachments.length > 0 ? `
  <div class="card">
    <h2>Documentos Oficiais no PNCP (${attachments.length})</h2>
    <ul>
      ${attachments.map((doc) => {
        const safeHref = isSafeHttpUrl(doc.downloadUrl) ? escapeHtml(doc.downloadUrl) : null;
        return `<li><strong>${escapeHtml(doc.typeName)}</strong>: ${escapeHtml(doc.title)} — ${safeHref ? `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeHref}</a>` : escapeHtml(doc.downloadUrl || 'Link indisponível')}</li>`;
      }).join('')}
    </ul>
  </div>` : ''}

  ${items.length > 0 ? `
  <div class="card">
    <h2>Itens do Certame (${items.length})</h2>
    <table>
      <thead><tr><th>Item</th><th>Descrição</th><th>Qtd</th><th>Valor Total</th></tr></thead>
      <tbody>
        ${items.slice(0, 25).map((it) => `
          <tr>
            <td>#${escapeHtml(it.numeroItem)}</td>
            <td>${escapeHtml(it.descricao.slice(0, 220))}</td>
            <td>${it.quantidade !== null ? `${it.quantidade} ${escapeHtml(it.unidadeMedida)}` : '—'}</td>
            <td>${it.sigiloso ? 'Sigiloso' : escapeHtml(it.valorTotalFormatted || 'No edital')}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  </div>` : ''}

  <div class="footer">
    <span>Link oficial: ${escapeHtml(opp.url || opp.pncpUrl || 'N/A')}</span>
    <span>Gerado em ${escapeHtml(nowStr)}</span>
  </div>
</body>
</html>`;
  }

  /**
   * Abre janela de impressão vetorial (Salvar como PDF)
   */
  static openPrintWindow(htmlContent) {
    if (typeof window === 'undefined') return false;
    const printWin = window.open('', '_blank', 'width=1180,height=820');
    if (!printWin) {
      // Fallback via Blob URL se popup bloqueado
      const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      return true;
    }
    printWin.document.open();
    printWin.document.write(htmlContent);
    printWin.document.close();
    printWin.focus();
    setTimeout(() => {
      try {
        printWin.print();
      } catch {}
    }, 350);
    return true;
  }

  static exportOpportunitiesToPdf(opportunities = [], options = {}) {
    if (!Array.isArray(opportunities) || opportunities.length === 0) {
      return { exported: false, count: 0 };
    }
    const html = this.buildExecutivePdfHtml(opportunities, options);
    this.openPrintWindow(html);
    return { exported: true, count: opportunities.length };
  }

  static exportSingleOpportunityToPdf(opp, officialDetails = null) {
    if (!opp) return { exported: false };
    const html = this.buildSingleOpportunityPdfHtml(opp, officialDetails);
    this.openPrintWindow(html);
    return { exported: true };
  }

  /**
   * FASE 6: Exportação CSV Excel PT-BR do Funil Comercial + 8 Indicadores + Desempenho das Fontes
   */
  static buildCommercialPipelineCsv(pipelineItems = [], indicators = null, { filterSummary = '' } = {}) {
    const lines = [];
    const fmtPct = (p) => (p === null || p === undefined ? 'Sem base' : `${p.toFixed(2).replace('.', ',')}%`);

    if (filterSummary) {
      lines.push(['FILTROS APLICADOS', filterSummary].map(escapeCsvCell).join(';'));
      lines.push('');
    }

    if (indicators) {
      lines.push(['INDICADOR COMERCIAL V2', 'VALOR', 'NUMERADOR / DENOMINADOR', 'FORMULA'].map(escapeCsvCell).join(';'));
      const kpiRows = [
        ['Cobertura de fontes', fmtPct(indicators.coverage?.percent), `${indicators.coverage?.numerator ?? 0}/${indicators.coverage?.denominator ?? 0}`, indicators.coverage?.formula || ''],
        ['Oportunidades únicas', String(indicators.uniqueOpportunities?.count ?? 0), `${indicators.uniqueOpportunities?.count ?? 0} únicas de ${indicators.uniqueOpportunities?.rawCount ?? 0} lidas`, indicators.uniqueOpportunities?.formula || ''],
        ['Qualificação', fmtPct(indicators.qualification?.percent), `${indicators.qualification?.numerator ?? 0}/${indicators.qualification?.denominator ?? 0}`, indicators.qualification?.formula || ''],
        ['Conversão em proposta', fmtPct(indicators.proposalConversion?.percent), `${indicators.proposalConversion?.numerator ?? 0}/${indicators.proposalConversion?.denominator ?? 0}`, indicators.proposalConversion?.formula || ''],
        ['Taxa de vitória', fmtPct(indicators.winRate?.percent), `${indicators.winRate?.numerator ?? 0}/${indicators.winRate?.denominator ?? 0}`, indicators.winRate?.formula || ''],
        ['Receita contratada', formatCurrencyBrl(indicators.contractedRevenue?.total || 0), `${indicators.contractedRevenue?.countedContracts ?? 0} contrato(s) único(s)`, indicators.contractedRevenue?.formula || ''],
        ['Margem estimada (propostas)', fmtPct(indicators.estimatedMargin?.percent), `Amostra: ${indicators.estimatedMargin?.sampleSize ?? 0} item(ns)`, indicators.estimatedMargin?.formula || ''],
        ['Margem realizada (contratos ganhos)', fmtPct(indicators.realizedMargin?.percent), `Amostra: ${indicators.realizedMargin?.sampleSize ?? 0} contrato(s)`, indicators.realizedMargin?.formula || '']
      ];
      for (const row of kpiRows) lines.push(row.map(escapeCsvCell).join(';'));
      lines.push('');

      const srcRows = indicators.incrementalSourceValue?.sources || [];
      if (srcRows.length > 0) {
        lines.push([
          'DESEMPENHO DA FONTE',
          'OPORTUNIDADES UNICAS',
          'RELEVANTES EXCLUSIVAS',
          'RELEVANTES COMPARTILHADAS',
          'PROPOSTAS ENVIADAS',
          'VITORIAS ATRIBUIDAS',
          'TAXA DE VITORIA',
          'RECEITA ATRIBUIDA (R$)',
          'EXECUCOES OK / FALHA'
        ].map(escapeCsvCell).join(';'));
        for (const s of srcRows) {
          lines.push([
            s.sourceName || s.sourceId,
            String(s.totalOpportunitiesCount ?? 0),
            String(s.exclusiveRelevantCount ?? 0),
            String(s.sharedRelevantCount ?? 0),
            String(s.proposalsSentCount ?? 0),
            String(s.attributedWinsCount ?? 0),
            fmtPct(s.winRatePercent),
            formatCurrencyBrl(s.attributedWonRevenue || 0),
            `${s.runSuccessCount ?? 0}/${s.runFailureCount ?? 0}`
          ].map(escapeCsvCell).join(';'));
        }
        lines.push('');
      }
    }

    const headers = [
      'ID Funil',
      'Tipo',
      'Empresa',
      'Comprador',
      'UF',
      'Fonte',
      'Etapa Atual',
      'Responsavel',
      'Custo Estimado (R$)',
      'Valor Proposto (R$)',
      'Valor Contratado (R$)',
      'Custo Realizado (R$)',
      'Proxima Acao',
      'Motivo Perda/Desistencia',
      'Ultima Mudanca',
      'Titulo'
    ];
    lines.push(headers.map(escapeCsvCell).join(';'));

    for (const item of pipelineItems) {
      lines.push([
        item.id,
        item.entityKind,
        item.companyId === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions',
        item.buyerName || '',
        item.uf || '',
        item.sourceId || '',
        item.stage || '',
        item.ownerName || '',
        item.estimatedCost ?? '',
        item.proposedValue ?? '',
        item.wonValue ?? '',
        item.realizedCost ?? '',
        item.nextAction || '',
        item.lossOrWithdrawReason || '',
        item.stageUpdatedAt || '',
        item.title || ''
      ].map(escapeCsvCell).join(';'));
    }

    return `\uFEFF${lines.join('\r\n')}`;
  }

  static exportCommercialPipelineToCsv(
    pipelineItems = [],
    indicators = null,
    { filenamePrefix = 'vellia-funil-comercial', filterSummary = '' } = {}
  ) {
    const csvContent = this.buildCommercialPipelineCsv(pipelineItems, indicators, { filterSummary });
    const filename = `${filenamePrefix}-${getFileDateStamp()}.csv`;

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    return { exported: true, count: pipelineItems.length, filename };
  }

  /**
   * FASE 6: Dossiê Executivo PDF (A4 Paisagem) com Indicadores, Desempenho das Fontes e Funil
   */
  static buildCommercialIndicatorsPdfHtml(pipelineItems = [], indicators = null, {
    title = 'Relatório de Funil Comercial & Indicadores Reais',
    subtitle = 'Veeluen Solutions & Excelência Ambiental',
    filterSummary = ''
  } = {}) {
    const nowStr = new Date().toLocaleString('pt-BR');
    const fmtPct = (p) => (p === null || p === undefined ? 'Sem base' : `${p.toFixed(1).replace('.', ',')}%`);

    const kpiCards = indicators
      ? [
          { lbl: 'Cobertura', val: fmtPct(indicators.coverage?.percent), sub: `${indicators.coverage?.numerator ?? 0}/${indicators.coverage?.denominator ?? 0} fontes` },
          { lbl: 'Oportunidades únicas', val: String(indicators.uniqueOpportunities?.count ?? 0), sub: `${indicators.uniqueOpportunities?.duplicatesRemoved ?? 0} duplic. removidas` },
          { lbl: 'Qualificação', val: fmtPct(indicators.qualification?.percent), sub: `${indicators.qualification?.numerator ?? 0}/${indicators.qualification?.denominator ?? 0} analisadas` },
          { lbl: 'Conversão proposta', val: fmtPct(indicators.proposalConversion?.percent), sub: `${indicators.proposalConversion?.numerator ?? 0}/${indicators.proposalConversion?.denominator ?? 0} qualif.` },
          { lbl: 'Taxa de vitória', val: fmtPct(indicators.winRate?.percent), sub: `${indicators.winRate?.numerator ?? 0}/${indicators.winRate?.denominator ?? 0} decididas` },
          { lbl: 'Receita contratada', val: formatCurrencyBrl(indicators.contractedRevenue?.total || 0), sub: `${indicators.contractedRevenue?.countedContracts ?? 0} contrato(s)` },
          { lbl: 'Margem estimada', val: fmtPct(indicators.estimatedMargin?.percent), sub: `${indicators.estimatedMargin?.sampleSize ?? 0} proposta(s)` },
          { lbl: 'Margem realizada', val: fmtPct(indicators.realizedMargin?.percent), sub: `${indicators.realizedMargin?.sampleSize ?? 0} ganho(s)` }
        ]
      : [];

    const sourceRows = indicators?.incrementalSourceValue?.sources || [];
    const sourcesHtml = sourceRows.length > 0
      ? `<h2 style="font-size:13px;margin:14px 0 6px;">Desempenho &amp; Valor Incremental por Fonte</h2>
         <p style="font-size:10px;color:#64748B;margin:0 0 6px;">Método de atribuição: ${escapeHtml(indicators.incrementalSourceValue.attributionMethod || '')}</p>
         <table style="margin-bottom:14px;">
           <thead>
             <tr><th>Fonte</th><th>Oportunidades</th><th>Exclusivas</th><th>Propostas</th><th>Vitórias</th><th>Taxa Vitória</th><th>Receita Atribuída</th></tr>
           </thead>
           <tbody>
             ${sourceRows.map((s) => `
               <tr>
                 <td><strong>${escapeHtml(s.sourceName || s.sourceId)}</strong></td>
                 <td>${s.totalOpportunitiesCount ?? 0}</td>
                 <td>${s.exclusiveRelevantCount ?? 0}</td>
                 <td>${s.proposalsSentCount ?? 0}</td>
                 <td>${s.attributedWinsCount ?? 0}/${s.decidedCount ?? 0}</td>
                 <td>${escapeHtml(fmtPct(s.winRatePercent))}</td>
                 <td class="nowrap">${escapeHtml(formatCurrencyBrl(s.attributedWonRevenue || 0))}</td>
               </tr>
             `).join('')}
           </tbody>
         </table>`
      : '';

    const rowsHtml = pipelineItems.map((it) => `
      <tr>
        <td class="mono">${escapeHtml(it.entityKind)}</td>
        <td><strong>${escapeHtml(it.buyerName || '')}</strong><div class="muted small">${escapeHtml(it.title || '')}</div></td>
        <td>${escapeHtml(it.companyId === 'excelencia-ambiental' ? 'Excelência Ambiental' : 'Veeluen Solutions')}</td>
        <td><strong>${escapeHtml(it.stage)}</strong></td>
        <td class="nowrap">${escapeHtml(formatCurrencyBrl(it.proposedValue || 0))}</td>
        <td class="nowrap">${escapeHtml(formatCurrencyBrl(it.wonValue || 0))}</td>
        <td>${escapeHtml(it.ownerName || '—')}</td>
      </tr>
    `).join('');

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)} — Vellia Licitações</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #0F172A; background: #FFF; }
    .header { background: #0B192C; color: #FFF; padding: 16px 20px; border-radius: 10px; display: flex; justify-content: space-between; margin-bottom: 14px; }
    .brand { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #5EEAD4; font-weight: 700; }
    .header h1 { margin: 4px 0 2px; font-size: 18px; }
    .header p { margin: 0; font-size: 11px; color: #CBD5E1; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 14px; }
    .kpi { border: 1px solid #E2E8F0; border-radius: 8px; padding: 9px 11px; background: #F8FAFC; }
    .kpi-lbl { font-size: 9.5px; text-transform: uppercase; color: #64748B; font-weight: 700; }
    .kpi-val { font-size: 16px; font-weight: 700; margin-top: 2px; }
    .kpi-sub { font-size: 10px; color: #64748B; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; }
    th { background: #F1F5F9; padding: 7px 8px; text-align: left; border-bottom: 2px solid #CBD5E1; font-size: 9.5px; text-transform: uppercase; }
    td { padding: 7px 8px; border-bottom: 1px solid #E2E8F0; vertical-align: top; }
    .mono { font-family: Consolas, monospace; }
    .muted { color: #64748B; }
    .small { font-size: 9.5px; }
    .nowrap { white-space: nowrap; }
    .print-actions { display: flex; justify-content: flex-end; margin-bottom: 10px; }
    .print-btn { background: #0B192C; color: #FFF; border: none; padding: 8px 14px; border-radius: 6px; font-size: 12px; cursor: pointer; }
    @media print { .print-actions { display: none; } }
  </style>
</head>
<body>
  <div class="print-actions"><button class="print-btn" onclick="window.print()">Salvar PDF / Imprimir</button></div>
  <div class="header">
    <div>
      <div class="brand">VELLIA LICITAÇÕES V2 • INDICADORES REAIS &amp; FUNIL</div>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(subtitle)} • Denominadores explícitos (zero dados demonstrativos)${filterSummary ? ` • Filtros: ${escapeHtml(filterSummary)}` : ''}</p>
    </div>
    <div style="text-align:right;font-size:11px;color:#CBD5E1;">
      <div><strong>Emitido em:</strong> ${escapeHtml(nowStr)}</div>
      <div><strong>Itens no funil:</strong> ${pipelineItems.length}</div>
    </div>
  </div>
  <div class="kpis">
    ${kpiCards.map((k) => `<div class="kpi"><div class="kpi-lbl">${escapeHtml(k.lbl)}</div><div class="kpi-val">${escapeHtml(k.val)}</div><div class="kpi-sub">${escapeHtml(k.sub)}</div></div>`).join('')}
  </div>
  ${sourcesHtml}
  <h2 style="font-size:13px;margin:10px 0 6px;">Oportunidades no Funil Comercial</h2>
  <table>
    <thead>
      <tr><th>Tipo</th><th>Comprador / Título</th><th>Empresa</th><th>Etapa</th><th>Proposta</th><th>Contratado</th><th>Responsável</th></tr>
    </thead>
    <tbody>
      ${rowsHtml || '<tr><td colspan="7" style="text-align:center;color:#64748B;padding:20px;">Nenhum item registrado no funil comercial até o momento.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;
  }

  static exportCommercialIndicatorsToPdf(pipelineItems = [], indicators = null, options = {}) {
    const html = this.buildCommercialIndicatorsPdfHtml(pipelineItems, indicators, options);
    this.openPrintWindow(html);
    return { exported: true, count: pipelineItems.length };
  }

  /**
   * FASE 6: Resumo Diário Executivo em PDF (alertas deduplicados + movimentações 24h)
   */
  static buildDailyDigestPdfHtml(dailySummary, indicators = null, {
    subtitle = 'Excelência Ambiental & Veeluen Solutions'
  } = {}) {
    const nowStr = new Date().toLocaleString('pt-BR');
    const counts = dailySummary?.counts || {};
    const alerts = dailySummary?.topAlerts || [];
    const moves = dailySummary?.recentTransitions || [];

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Resumo Diário Comercial — Vellia Licitações</title>
  <style>
    @page { size: A4 portrait; margin: 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: 'Segoe UI', Inter, Arial, sans-serif; color: #0F172A; background: #FFF; }
    .header { background: #0B192C; color: #FFF; padding: 16px 20px; border-radius: 10px; margin-bottom: 14px; }
    .brand { font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; color: #5EEAD4; font-weight: 700; }
    .header h1 { margin: 4px 0 2px; font-size: 17px; }
    .header p { margin: 0; font-size: 11px; color: #CBD5E1; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
    .box { border: 1px solid #E2E8F0; border-radius: 8px; padding: 9px 11px; background: #F8FAFC; }
    .lbl { font-size: 9.5px; text-transform: uppercase; color: #64748B; font-weight: 700; }
    .val { font-size: 17px; font-weight: 700; margin-top: 2px; }
    h2 { font-size: 13px; margin: 14px 0 6px; border-bottom: 1px solid #E2E8F0; padding-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-bottom: 12px; }
    th { background: #F1F5F9; padding: 6px 8px; text-align: left; font-size: 9.5px; text-transform: uppercase; }
    td { padding: 6px 8px; border-bottom: 1px solid #E2E8F0; vertical-align: top; }
    .print-actions { display: flex; justify-content: flex-end; margin-bottom: 10px; }
    .print-btn { background: #0B192C; color: #FFF; border: none; padding: 8px 14px; border-radius: 6px; font-size: 12px; cursor: pointer; }
    @media print { .print-actions { display: none; } }
  </style>
</head>
<body>
  <div class="print-actions"><button class="print-btn" onclick="window.print()">Salvar PDF / Imprimir</button></div>
  <div class="header">
    <div class="brand">VELLIA LICITAÇÕES V2 • RESUMO DIÁRIO CONFIGURÁVEL</div>
    <h1>Resumo Diário de Alertas &amp; Funil Comercial</h1>
    <p>${escapeHtml(subtitle)} • Horário configurado: ${escapeHtml(dailySummary?.scheduledHour || '07:30')} • Emitido em ${escapeHtml(nowStr)}</p>
  </div>
  <div class="grid">
    <div class="box"><div class="lbl">Alta Aderência</div><div class="val">${counts.highAdherence ?? 0}</div></div>
    <div class="box"><div class="lbl">Prazos Críticos (7/3/1d)</div><div class="val">${counts.urgentDeadlines ?? 0}</div></div>
    <div class="box"><div class="lbl">Editais Alterados</div><div class="val">${counts.opportunityChanges ?? 0}</div></div>
    <div class="box"><div class="lbl">Contratos/PCAs Futuros</div><div class="val">${counts.futureContracts ?? 0}</div></div>
    <div class="box"><div class="lbl">Falhas de Fontes</div><div class="val">${counts.failingSources ?? 0}</div></div>
    <div class="box"><div class="lbl">Movimentos Funil (24h)</div><div class="val">${counts.pipelineMovesLast24h ?? 0}</div></div>
  </div>
  ${indicators ? `<p style="font-size:11px;color:#334155;"><strong>Receita contratada real:</strong> ${escapeHtml(formatCurrencyBrl(indicators.contractedRevenue?.total || 0))} (${indicators.contractedRevenue?.countedContracts ?? 0} contrato(s)) • <strong>Propostas enviadas:</strong> ${indicators.proposalConversion?.numerator ?? 0}</p>` : ''}
  <h2>Principais Alertas Ativos (${alerts.length})</h2>
  <table>
    <thead><tr><th>Regra</th><th>Severidade</th><th>Alerta</th></tr></thead>
    <tbody>
      ${alerts.length > 0 ? alerts.map((a) => `<tr><td>${escapeHtml(a.ruleId)}</td><td>${escapeHtml(a.severity)}</td><td><strong>${escapeHtml(a.title)}</strong><div>${escapeHtml(a.message)}</div></td></tr>`).join('') : '<tr><td colspan="3" style="text-align:center;color:#64748B;">Nenhum alerta ativo no período.</td></tr>'}
    </tbody>
  </table>
  <h2>Movimentações do Funil nas Últimas 24h (${moves.length})</h2>
  <table>
    <thead><tr><th>Oportunidade</th><th>Transição</th><th>Ator / Motivo</th></tr></thead>
    <tbody>
      ${moves.length > 0 ? moves.map((m) => `<tr><td>${escapeHtml(m.title)}</td><td>${escapeHtml(m.fromStage || 'Entrada')} &rarr; <strong>${escapeHtml(m.toStage)}</strong></td><td>${escapeHtml(m.actorName)}: ${escapeHtml(m.reason)}</td></tr>`).join('') : '<tr><td colspan="3" style="text-align:center;color:#64748B;">Nenhuma movimentação registrada nas últimas 24h.</td></tr>'}
    </tbody>
  </table>
</body>
</html>`;
  }

  static exportDailyDigestToPdf(dailySummary, indicators = null, options = {}) {
    const html = this.buildDailyDigestPdfHtml(dailySummary, indicators, options);
    this.openPrintWindow(html);
    return { exported: true };
  }
}

export default ExportReportService;
