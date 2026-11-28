/**
 * VELLIA LICITAÇÕES — SERVIÇO DE RESUMO MATINAL AUTOMÁTICO PARA DIRETORIA
 * Compatível com Navegador (React) e Node.js 20+ (GitHub Actions / Cron 24/7).
 * Gera resumos executivos prontos para WhatsApp, Telegram e E-mail HTML Corporativo.
 */

const DIGEST_CONFIG_STORAGE_KEY = 'vellia_morning_digest_config_v1';

export const DEFAULT_DIGEST_CONFIG = {
  directorName: 'Diretoria',
  whatsappPhone: '',
  emails: '',
  webhookUrl: '',
  webhookApiKey: '',
  companyScope: 'ALL',
  includeOnlyGoInUrgent: false,
  scheduleHour: '07:30'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getTodayBrString(date = new Date()) {
  try {
    return date.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  } catch {
    return date.toLocaleDateString('pt-BR');
  }
}

function getNowBrTimeString(date = new Date()) {
  try {
    return date.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Sao_Paulo'
    });
  } catch {
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
}

function isParticipating(opp) {
  return (
    opp?.decision === 'GO' ||
    opp?.status === 'Participando' ||
    opp?.status === 'Interessante' ||
    opp?.status === 'Go'
  );
}

function isExcelencia(opp) {
  return (opp?.recommendedCompany || '').toLowerCase().includes('excel');
}

function isRecentOpportunity(opp, todayBr) {
  if (!opp) return false;
  if (String(opp.publishDate || '').trim() === todayBr) return true;
  const updated = opp.captureDate || opp.lastUpdated;
  if (!updated) return false;
  const ts = new Date(updated).getTime();
  if (Number.isNaN(ts)) return false;
  // Considera recém-capturado nas últimas 24h
  return Date.now() - ts <= 24 * 60 * 60 * 1000;
}

function shortCompany(opp) {
  return isExcelencia(opp) ? 'Excelência Ambiental' : 'Veeluen Solutions';
}

function formatChecklistTag(opp) {
  if (!Array.isArray(opp?.checklist) || opp.checklist.length === 0) return '';
  const done = opp.checklist.filter((c) => c.done).length;
  return `Checklist ${done}/${opp.checklist.length}`;
}

function parseVaultExpiryDate(dateStr) {
  if (!dateStr) return null;
  const s = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-').map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }
  if (/^\d{2}\/\d{2}\/\d{4}/.test(s)) {
    const [d, m, y] = s.slice(0, 10).split('/').map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }
  return null;
}

function formatBrDate(dt) {
  if (!dt) return '—';
  return `${String(dt.getDate()).padStart(2, '0')}/${String(dt.getMonth() + 1).padStart(2, '0')}/${dt.getFullYear()}`;
}

function computeVaultDigestAlerts(vaultDocuments = [], scope = 'ALL', now = new Date()) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const alerts = [];

  for (const doc of Array.isArray(vaultDocuments) ? vaultDocuments : []) {
    if (!doc) continue;
    const compId =
      doc.companyId ||
      (String(doc.companyName || '').toLowerCase().includes('veeluen')
        ? 'veeluen-solutions'
        : 'excelencia-ambiental');
    if (scope !== 'ALL' && compId !== scope) continue;

    // CATs / Atestados técnicos são acervo permanente (salvo se explicitamente marcados com validade)
    const cat = String(doc.category || '').toUpperCase();
    const sub = String(doc.subCategory || '').toLowerCase();
    if ((cat === 'CAT' || sub.includes('atestado') || sub.includes('acervo técnico')) && !doc.hasExpiry) {
      continue;
    }

    const expiry = parseVaultExpiryDate(doc.expiryDate);
    if (!expiry) continue;

    const diffDays = Math.round((expiry.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays <= 15) {
      alerts.push({
        id: doc.id,
        name: doc.name,
        companyName: doc.companyName || (compId === 'veeluen-solutions' ? 'Veeluen Solutions' : 'Excelência Ambiental'),
        category: doc.category || 'Fiscal',
        issuer: doc.issuer || '',
        expiryBr: formatBrDate(expiry),
        daysLeft: diffDays,
        isExpired: diffDays < 0,
        statusLabel:
          diffDays < 0
            ? `Vencido há ${Math.abs(diffDays)}d`
            : diffDays === 0
              ? 'Vence HOJE'
              : `Vence em ${diffDays}d`
      });
    }
  }

  alerts.sort((a, b) => a.daysLeft - b.daysLeft);
  const expiredCount = alerts.filter((a) => a.isExpired).length;
  const criticalCount = alerts.filter((a) => !a.isExpired).length;

  return {
    expiredCount,
    criticalCount,
    totalUrgent: alerts.length,
    items: alerts.slice(0, 10)
  };
}

export class MorningDigestService {
  static loadConfig() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(DIGEST_CONFIG_STORAGE_KEY);
        if (raw) {
          return { ...DEFAULT_DIGEST_CONFIG, ...JSON.parse(raw) };
        }
      }
    } catch {}
    return { ...DEFAULT_DIGEST_CONFIG };
  }

  static saveConfig(config) {
    const merged = { ...DEFAULT_DIGEST_CONFIG, ...(config || {}) };
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(DIGEST_CONFIG_STORAGE_KEY, JSON.stringify(merged));
      }
    } catch {}
    return merged;
  }

  /**
   * Consolida métricas e listas prioritárias do resumo matinal a partir dos editais reais
   */
  static buildDigestData(opportunities = [], options = {}) {
    const now = options.now instanceof Date ? options.now : new Date();
    const todayBr = getTodayBrString(now);
    const timeBr = getNowBrTimeString(now);
    const scope = options.companyScope || 'ALL';

    const openAll = (Array.isArray(opportunities) ? opportunities : []).filter((o) => {
      if (!o || o.isExpired || o.canonicalStatus === 'Vencida') return false;
      if (o.decision === 'NO-GO' || o.status === 'Descartada' || o.status === 'No-Go' || o.canonicalStatus === 'CANCELLED') {
        return false;
      }
      if (scope === 'veeluen-solutions') return !isExcelencia(o);
      if (scope === 'excelencia-ambiental') return isExcelencia(o);
      return true;
    });

    const participatingList = openAll
      .filter(isParticipating)
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

    const urgentAll = openAll
      .filter((o) => typeof o.daysLeft === 'number' && o.daysLeft <= 3)
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));

    const urgentGo = urgentAll.filter(isParticipating);
    const urgentList = options.includeOnlyGoInUrgent ? urgentGo : urgentAll;

    const explicitNew = Array.isArray(options.newlyCaptured) && options.newlyCaptured.length > 0
      ? options.newlyCaptured
      : openAll.filter((o) => isRecentOpportunity(o, todayBr));

    const newTodayList = explicitNew
      .filter((o) => !o.isExpired)
      .slice(0, 12);

    const veeluenCount = openAll.filter((o) => !isExcelencia(o)).length;
    const excelenciaCount = openAll.filter(isExcelencia).length;
    const saneamentoCount = openAll.filter((o) => o.isSaneamento).length;
    const municipalCount = openAll.filter((o) => o.isMunicipal).length;

    const scopeLabel =
      scope === 'veeluen-solutions'
        ? 'Veeluen Solutions'
        : scope === 'excelencia-ambiental'
          ? 'Excelência Ambiental'
          : 'Veeluen Solutions & Excelência Ambiental';

    const vaultAlerts = computeVaultDigestAlerts(options.vaultDocuments || [], scope, now);
    const certSuffix =
      vaultAlerts.totalUrgent > 0 ? ` | ${vaultAlerts.totalUrgent} certidão(ões) em alerta` : '';

    return {
      dateBr: todayBr,
      timeBr,
      isoTimestamp: now.toISOString(),
      scope,
      scopeLabel,
      subject: `Vellia Licitações — Resumo Matinal (${todayBr}): ${openAll.length} abertos | ${urgentList.length} urgentes ≤ 72h${certSuffix}`,
      metrics: {
        openTotal: openAll.length,
        veeluenCount,
        excelenciaCount,
        participatingCount: participatingList.length,
        urgentCount: urgentList.length,
        urgentGoCount: urgentGo.length,
        newTodayCount: newTodayList.length,
        saneamentoCount,
        municipalCount,
        vaultExpiredCount: vaultAlerts.expiredCount,
        vaultCriticalCount: vaultAlerts.criticalCount,
        vaultUrgentTotal: vaultAlerts.totalUrgent
      },
      urgentList: urgentList.slice(0, 10),
      participatingList: participatingList.slice(0, 10),
      newTodayList,
      vaultAlerts
    };
  }

  /**
   * Texto limpo formatado para WhatsApp (compatível com wa.me e APIs WhatsApp)
   */
  static buildWhatsAppText(digest) {
    const { dateBr, timeBr, scopeLabel, metrics, urgentList, participatingList, newTodayList, vaultAlerts } = digest;
    const lines = [
      `*VELLIA LICITAÇÕES — RESUMO MATINAL (${dateBr})*`,
      `_${scopeLabel} • Atualizado às ${timeBr}_`,
      '',
      '*PANORAMA DO RADAR*',
      `• Editais abertos: *${metrics.openTotal}* (Veeluen: ${metrics.veeluenCount} | Excelência: ${metrics.excelenciaCount})`,
      `• Selecionados para concorrer: *${metrics.participatingCount}*`,
      `• Prazos críticos (≤ 72h): *${metrics.urgentCount}*`,
      `• Novos / atualizados (24h): *${metrics.newTodayCount}*`,
      `• Saneamento: ${metrics.saneamentoCount} | Prefeituras/SAAEs: ${metrics.municipalCount}`
    ];

    if (vaultAlerts && vaultAlerts.totalUrgent > 0) {
      lines.push(
        `• Certidões em alerta (Cofre): *${vaultAlerts.totalUrgent}* (${vaultAlerts.expiredCount} vencidas | ${vaultAlerts.criticalCount} vencem ≤ 15d)`
      );
    }

    if (vaultAlerts && vaultAlerts.items?.length > 0) {
      lines.push('', '*COFRE DE CERTIDÕES — ALERTAS DE VALIDADE*');
      for (const doc of vaultAlerts.items.slice(0, 6)) {
        lines.push(
          `• *${doc.name}* (${doc.companyName})`,
          `  Situação: *${doc.statusLabel}* • Validade: ${doc.expiryBr}${doc.issuer ? ` • ${doc.issuer}` : ''}`
        );
      }
    }

    if (urgentList.length > 0) {
      lines.push('', '*ATENÇÃO — PRAZOS CRÍTICOS (≤ 72H)*');
      for (const opp of urgentList.slice(0, 6)) {
        const goBadge = isParticipating(opp) ? ' [CONCORRER]' : '';
        const ck = formatChecklistTag(opp);
        const daysLabel = opp.daysLeft === 0 ? 'HOJE' : `${opp.daysLeft}d`;
        lines.push(
          `• *#${opp.number}*${goBadge} — ${opp.client} (${opp.location})`,
          `  Encerra: *${opp.endDate} (${daysLabel})* • ${opp.estimatedValue || 'Ver no edital'}`,
          `  Empresa: ${shortCompany(opp)}${ck ? ` • ${ck}` : ''}`,
          `  ${opp.pncpUrl || opp.url || ''}`
        );
      }
    }

    if (participatingList.length > 0) {
      lines.push('', '*EM ACOMPANHAMENTO (PARA CONCORRER)*');
      for (const opp of participatingList.slice(0, 5)) {
        const ck = formatChecklistTag(opp);
        const resp = opp.responsiblePerson ? ` • Resp.: ${opp.responsiblePerson}` : '';
        lines.push(
          `• *#${opp.number}* — ${opp.client} | Encerra: ${opp.endDate} (${opp.daysLeft}d)${resp}${ck ? ` • ${ck}` : ''}`
        );
      }
    }

    if (newTodayList.length > 0) {
      lines.push('', '*DESTAQUES RECENTES NO RADAR*');
      for (const opp of newTodayList.slice(0, 5)) {
        const objShort = (opp.object || opp.title || '').slice(0, 110);
        lines.push(
          `• *#${opp.number}* (${shortCompany(opp)}) — ${opp.client} (${opp.location})`,
          `  ${objShort}${(opp.object || '').length > 110 ? '...' : ''}`,
          `  Prazo: ${opp.endDate} • ${opp.estimatedValue || 'Ver no edital'}`,
          `  ${opp.pncpUrl || opp.url || ''}`
        );
      }
    }

    lines.push('', '_Enviado automaticamente pelo Vellia Licitações (PNCP • Saneamento • Prefeituras)._');
    return lines.join('\n');
  }

  /**
   * Mensagem HTML limpa para Telegram Bot API (parse_mode: 'HTML')
   */
  static buildTelegramHtml(digest) {
    const { dateBr, timeBr, scopeLabel, metrics, urgentList, newTodayList, vaultAlerts } = digest;
    const lines = [
      `<b>VELLIA LICITAÇÕES — RESUMO MATINAL (${escapeHtml(dateBr)})</b>`,
      `<i>${escapeHtml(scopeLabel)} • ${escapeHtml(timeBr)}</i>`,
      '',
      `<b>Panorama do Radar:</b>`,
      `• Editais abertos: <b>${metrics.openTotal}</b> (Veeluen: ${metrics.veeluenCount} | Excelência: ${metrics.excelenciaCount})`,
      `• Para concorrer: <b>${metrics.participatingCount}</b>`,
      `• Prazos críticos (≤ 72h): <b>${metrics.urgentCount}</b>`,
      `• Recentes (24h): <b>${metrics.newTodayCount}</b>`
    ];

    if (vaultAlerts && vaultAlerts.items?.length > 0) {
      lines.push('', `<b>Cofre de Certidões (${vaultAlerts.totalUrgent} em alerta):</b>`);
      for (const doc of vaultAlerts.items.slice(0, 5)) {
        lines.push(
          `• <b>${escapeHtml(doc.name)}</b> (${escapeHtml(doc.companyName)}) — <b>${escapeHtml(doc.statusLabel)}</b> (${escapeHtml(doc.expiryBr)})`
        );
      }
    }

    if (urgentList.length > 0) {
      lines.push('', `<b>Prazos Críticos (≤ 72h):</b>`);
      for (const opp of urgentList.slice(0, 5)) {
        const url = opp.pncpUrl || opp.url;
        const daysLabel = opp.daysLeft === 0 ? 'HOJE' : `${opp.daysLeft}d`;
        const link = url ? ` — <a href="${escapeHtml(url)}">Abrir edital</a>` : '';
        lines.push(
          `• <b>#${escapeHtml(opp.number)}</b> (${escapeHtml(shortCompany(opp))}) — ${escapeHtml(opp.client)} | <b>${escapeHtml(opp.endDate)} (${daysLabel})</b>${link}`
        );
      }
    }

    if (newTodayList.length > 0) {
      lines.push('', `<b>Destaques Recentes:</b>`);
      for (const opp of newTodayList.slice(0, 5)) {
        const url = opp.pncpUrl || opp.url;
        const link = url ? ` (<a href="${escapeHtml(url)}">PNCP</a>)` : '';
        lines.push(
          `• <b>#${escapeHtml(opp.number)}</b> — ${escapeHtml(opp.client)} (${escapeHtml(opp.location)}): ${escapeHtml((opp.object || '').slice(0, 95))}...${link}`
        );
      }
    }

    return lines.join('\n');
  }

  /**
   * E-mail HTML Corporativo Responsivo (Padrão Claro Corporativo Deep Navy + Teal)
   */
  static buildEmailHtml(digest) {
    const { dateBr, timeBr, scopeLabel, metrics, urgentList, participatingList, newTodayList, vaultAlerts } = digest;

    const renderRows = (list, emptyText) => {
      if (!list || list.length === 0) {
        return `<tr><td colspan="4" style="padding:14px;color:#64748B;font-size:13px;text-align:center;">${escapeHtml(emptyText)}</td></tr>`;
      }
      return list
        .map((opp) => {
          const excel = isExcelencia(opp);
          const companyBg = excel ? '#ECFDF5' : '#F0F9FF';
          const companyColor = excel ? '#047857' : '#0369A1';
          const daysLabel = opp.daysLeft === 0 ? 'HOJE' : `${opp.daysLeft}d`;
          const isUrg = typeof opp.daysLeft === 'number' && opp.daysLeft <= 3;
          const link = opp.pncpUrl || opp.url || '';
          const ck = formatChecklistTag(opp);

          return `
            <tr>
              <td style="padding:11px 12px;border-bottom:1px solid #E6EBF2;vertical-align:top;">
                <div style="font-family:Consolas,monospace;font-size:12px;font-weight:700;color:#0B192C;">#${escapeHtml(opp.number)}</div>
                <div style="font-size:11px;color:#64748B;margin-top:2px;">${escapeHtml(opp.portal || 'PNCP')}</div>
              </td>
              <td style="padding:11px 12px;border-bottom:1px solid #E6EBF2;vertical-align:top;">
                <div style="font-size:13px;font-weight:600;color:#0F172A;">${escapeHtml(opp.client)}</div>
                <div style="font-size:11px;color:#64748B;margin-top:2px;">${escapeHtml(opp.location)}</div>
                <div style="font-size:12px;color:#334155;margin-top:5px;line-height:1.45;">${escapeHtml((opp.object || '').slice(0, 165))}${(opp.object || '').length > 165 ? '...' : ''}</div>
              </td>
              <td style="padding:11px 12px;border-bottom:1px solid #E6EBF2;vertical-align:top;white-space:nowrap;">
                <span style="display:inline-block;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:${companyBg};color:${companyColor};">${escapeHtml(excel ? 'Excelência' : 'Veeluen')}</span>
                <div style="font-size:12px;font-weight:700;color:${isUrg ? '#B91C1C' : '#0F172A'};margin-top:6px;">${escapeHtml(opp.endDate)} (${daysLabel})</div>
                <div style="font-size:11px;color:#64748B;margin-top:2px;">${escapeHtml(opp.estimatedValue || 'Ver no edital')}</div>
                ${ck ? `<div style="font-size:11px;color:#047857;font-weight:600;margin-top:3px;">${escapeHtml(ck)}</div>` : ''}
              </td>
              <td style="padding:11px 12px;border-bottom:1px solid #E6EBF2;vertical-align:top;text-align:right;white-space:nowrap;">
                ${link ? `<a href="${escapeHtml(link)}" style="display:inline-block;padding:6px 11px;border-radius:6px;background:#0B192C;color:#FFFFFF;text-decoration:none;font-size:11px;font-weight:600;">Ver Edital</a>` : '—'}
              </td>
            </tr>
          `;
        })
        .join('');
    };

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(digest.subject)}</title>
</head>
<body style="margin:0;padding:24px 12px;background:#F6F8FB;font-family:'Segoe UI',Inter,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:720px;margin:0 auto;background:#FFFFFF;border:1px solid #E6EBF2;border-radius:12px;overflow:hidden;">
    <tr>
      <td style="background:#0B192C;padding:24px 28px;border-bottom:3px solid #0D9488;">
        <div style="font-size:11px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#5EEAD4;">VELLIA LICITAÇÕES • RESUMO MATINAL</div>
        <h1 style="margin:6px 0 4px;font-size:21px;font-weight:700;color:#FFFFFF;">Panorama de Editais — ${escapeHtml(dateBr)}</h1>
        <div style="font-size:13px;color:#CBD5E1;">${escapeHtml(scopeLabel)} • Gerado às ${escapeHtml(timeBr)} (Brasília)</div>
      </td>
    </tr>

    <tr>
      <td style="padding:20px 28px 10px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
          <tr>
            <td width="25%" style="padding:0 6px 0 0;">
              <div style="background:#F8FAFC;border:1px solid #E6EBF2;border-radius:9px;padding:12px 14px;">
                <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#64748B;">Editais Abertos</div>
                <div style="font-size:22px;font-weight:800;color:#0B192C;margin-top:3px;">${metrics.openTotal}</div>
                <div style="font-size:11px;color:#64748B;">Veeluen: ${metrics.veeluenCount} • Exc.: ${metrics.excelenciaCount}</div>
              </div>
            </td>
            <td width="25%" style="padding:0 6px;">
              <div style="background:#ECFDF5;border:1px solid #A7F3D0;border-radius:9px;padding:12px 14px;">
                <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#047857;">Para Concorrer</div>
                <div style="font-size:22px;font-weight:800;color:#047857;margin-top:3px;">${metrics.participatingCount}</div>
                <div style="font-size:11px;color:#065F46;">Selecionados pela equipe</div>
              </div>
            </td>
            <td width="25%" style="padding:0 6px;">
              <div style="background:${metrics.urgentCount > 0 ? '#FEF2F2' : '#F8FAFC'};border:1px solid ${metrics.urgentCount > 0 ? '#FECACA' : '#E6EBF2'};border-radius:9px;padding:12px 14px;">
                <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:${metrics.urgentCount > 0 ? '#B91C1C' : '#64748B'};">Urgentes ≤ 72h</div>
                <div style="font-size:22px;font-weight:800;color:${metrics.urgentCount > 0 ? '#B91C1C' : '#0B192C'};margin-top:3px;">${metrics.urgentCount}</div>
                <div style="font-size:11px;color:#64748B;">Encerramento iminente</div>
              </div>
            </td>
            <td width="25%" style="padding:0 0 0 6px;">
              <div style="background:#F0FDFA;border:1px solid #CCFBF1;border-radius:9px;padding:12px 14px;">
                <div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#0F766E;">Recentes (24h)</div>
                <div style="font-size:22px;font-weight:800;color:#0D9488;margin-top:3px;">${metrics.newTodayCount}</div>
                <div style="font-size:11px;color:#0F766E;">Capturados no PNCP</div>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>

    ${vaultAlerts && vaultAlerts.items?.length > 0 ? `
    <tr>
      <td style="padding:10px 28px 6px;">
        <h2 style="margin:0 0 10px;font-size:14px;font-weight:700;color:#B45309;text-transform:uppercase;letter-spacing:0.04em;">Cofre de Certidões — Alertas de Validade (${vaultAlerts.totalUrgent})</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #FDE68A;background:#FFFBEB;border-radius:8px;overflow:hidden;border-collapse:separate;">
          <tbody>
            ${vaultAlerts.items
              .slice(0, 6)
              .map(
                (doc) => `
              <tr>
                <td style="padding:9px 12px;border-bottom:1px solid #FDE68A;font-size:12px;font-weight:600;color:#0F172A;">
                  ${escapeHtml(doc.name)}
                  <div style="font-size:11px;font-weight:400;color:#64748B;margin-top:2px;">${escapeHtml(doc.companyName)}${doc.issuer ? ` • ${escapeHtml(doc.issuer)}` : ''}</div>
                </td>
                <td align="right" style="padding:9px 12px;border-bottom:1px solid #FDE68A;white-space:nowrap;font-size:12px;font-weight:700;color:${doc.isExpired ? '#B91C1C' : '#B45309'};">
                  ${escapeHtml(doc.statusLabel)}
                  <div style="font-size:11px;font-weight:400;color:#64748B;">${escapeHtml(doc.expiryBr)}</div>
                </td>
              </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </td>
    </tr>` : ''}

    <tr>
      <td style="padding:14px 28px;">
        <h2 style="margin:0 0 10px;font-size:14px;font-weight:700;color:#B91C1C;text-transform:uppercase;letter-spacing:0.04em;">1. Prazos Críticos (Encerramento em até 72h)</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E6EBF2;border-radius:8px;overflow:hidden;border-collapse:separate;">
          <thead>
            <tr style="background:#F8FAFC;">
              <th align="left" style="padding:8px 12px;font-size:10px;text-transform:uppercase;color:#64748B;border-bottom:1px solid #E6EBF2;">Edital</th>
              <th align="left" style="padding:8px 12px;font-size:10px;text-transform:uppercase;color:#64748B;border-bottom:1px solid #E6EBF2;">Órgão e Objeto</th>
              <th align="left" style="padding:8px 12px;font-size:10px;text-transform:uppercase;color:#64748B;border-bottom:1px solid #E6EBF2;">Prazo &amp; Valor</th>
              <th align="right" style="padding:8px 12px;font-size:10px;text-transform:uppercase;color:#64748B;border-bottom:1px solid #E6EBF2;">Link</th>
            </tr>
          </thead>
          <tbody>
            ${renderRows(urgentList, 'Nenhum edital encerrando nas próximas 72 horas.')}
          </tbody>
        </table>
      </td>
    </tr>

    ${participatingList.length > 0 ? `
    <tr>
      <td style="padding:6px 28px 14px;">
        <h2 style="margin:0 0 10px;font-size:14px;font-weight:700;color:#047857;text-transform:uppercase;letter-spacing:0.04em;">2. Editais Selecionados para Concorrer (${participatingList.length})</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E6EBF2;border-radius:8px;overflow:hidden;border-collapse:separate;">
          <tbody>
            ${renderRows(participatingList.slice(0, 6), 'Nenhum edital marcado para concorrer.')}
          </tbody>
        </table>
      </td>
    </tr>` : ''}

    <tr>
      <td style="padding:6px 28px 20px;">
        <h2 style="margin:0 0 10px;font-size:14px;font-weight:700;color:#0B192C;text-transform:uppercase;letter-spacing:0.04em;">${participatingList.length > 0 ? '3.' : '2.'} Destaques Recentes Capturados</h2>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E6EBF2;border-radius:8px;overflow:hidden;border-collapse:separate;">
          <tbody>
            ${renderRows(newTodayList.slice(0, 6), 'Nenhum novo edital registrado nas últimas 24h.')}
          </tbody>
        </table>
      </td>
    </tr>

    <tr>
      <td style="background:#F8FAFC;padding:14px 28px;border-top:1px solid #E6EBF2;font-size:11px;color:#64748B;">
        Vellia Licitações • Monitoramento oficial PNCP, Compras.gov.br, Companhias de Saneamento e Prefeituras.
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  /**
   * Abre o WhatsApp Web / App com o resumo formatado pronto para envio em 1 clique
   */
  static openWhatsAppShare(whatsappPhone = '', text = '') {
    if (typeof window === 'undefined') return;
    const digits = String(whatsappPhone || '').replace(/\D/g, '');
    const normalizedPhone = digits.length >= 10 && !digits.startsWith('55') ? `55${digits}` : digits;
    const base = normalizedPhone ? `https://wa.me/${normalizedPhone}` : 'https://wa.me/';
    const url = `${base}?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /**
   * Abre cliente de e-mail padrão com destinatários, assunto e resumo preenchidos
   */
  static openMailtoShare(emails = '', subject = '', plainText = '') {
    if (typeof window === 'undefined') return;
    const to = String(emails || '').trim();
    const url = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(plainText)}`;
    window.location.href = url;
  }

  /**
   * Envia o resumo para WhatsApp / Webhook corporativo com detecção automática de provedor:
   * - Evolution API (/message/sendText/...)
   * - Z-API (api.z-api.io/.../send-text)
   * - n8n / Make / Zapier / Slack / Teams (payload JSON completo)
   */
  static async sendToWebhook(webhookUrl, digest, { apiKey = '', phone = '' } = {}) {
    const cleanUrl = String(webhookUrl || '').trim();
    if (!cleanUrl) throw new Error('Informe a URL do Webhook antes de disparar.');

    const text = this.buildWhatsAppText(digest);
    const html = this.buildEmailHtml(digest);
    const rawDigits = String(phone || '').replace(/\D/g, '');
    const normalizedPhone =
      rawDigits.length >= 10 && rawDigits.length <= 11 && !rawDigits.startsWith('55')
        ? `55${rawDigits}`
        : rawDigits;

    const lowerUrl = cleanUrl.toLowerCase();
    const isEvolutionApi = lowerUrl.includes('/message/sendtext');
    const isZApi = lowerUrl.includes('z-api.io') || lowerUrl.includes('/send-text');

    const headers = { 'Content-Type': 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      headers.apikey = apiKey;
      headers['Client-Token'] = apiKey;
    }

    let bodyPayload;
    if (isEvolutionApi) {
      if (!normalizedPhone) {
        throw new Error('Para Evolution API, informe o telefone/grupo de destino (WHATSAPP_TARGET_PHONE).');
      }
      bodyPayload = {
        number: normalizedPhone,
        text
      };
    } else if (isZApi) {
      if (!normalizedPhone) {
        throw new Error('Para Z-API, informe o telefone/grupo de destino (WHATSAPP_TARGET_PHONE).');
      }
      bodyPayload = {
        phone: normalizedPhone,
        message: text
      };
    } else {
      bodyPayload = {
        source: 'vellia-licitacoes',
        event: 'morning_digest',
        date: digest.dateBr,
        time: digest.timeBr,
        subject: digest.subject,
        phone: normalizedPhone || undefined,
        number: normalizedPhone || undefined,
        text,
        message: text,
        html,
        metrics: digest.metrics,
        vaultAlerts: digest.vaultAlerts || { expiredCount: 0, criticalCount: 0, totalUrgent: 0, items: [] },
        urgentCount: digest.metrics.urgentCount,
        newTodayCount: digest.metrics.newTodayCount,
        openTotal: digest.metrics.openTotal
      };
    }

    const response = await fetch(cleanUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(bodyPayload)
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => response.statusText);
      throw new Error(`Webhook retornou HTTP ${response.status}: ${errText.slice(0, 180)}`);
    }

    return { ok: true, status: response.status, provider: isEvolutionApi ? 'evolution_api' : isZApi ? 'z_api' : 'generic_webhook' };
  }
}

export default MorningDigestService;
