/**
 * VELLIA LICITAÇÕES V2 — AUDITORIA READ-ONLY DA 1ª ONDA DE FONTES & COMPRADORES
 * Regras de conformidade (V2 Seções 2, 3, 4, 5 e 6):
 * - ZERO scraping de páginas protegidas, ZERO contorno de CAPTCHA/WAF/MFA, ZERO login.
 * - Verifica apenas status HTTP / redirecionamento / robots.txt das URLs oficiais
 *   e consulta a API pública oficial do PNCP para medir cobertura real via PNCP.
 * - Uso: `node scripts/verify-wave1-sources.mjs`
 */

const USER_AGENT = 'VelliaLicitacoesV2-OfficialAudit/1.0 (+read-only-healthcheck)';
const TIMEOUT_MS = 12000;

const WAVE1_PLATFORMS = [
  { id: 'source-pe-integrado', name: 'PE-Integrado', url: 'https://www.peintegrado.pe.gov.br/portal/', pncpNeedle: 'peintegrado' },
  { id: 'source-portal-compras-publicas', name: 'Portal de Compras Públicas', url: 'https://www.portaldecompraspublicas.com.br/', pncpNeedle: 'portaldecompraspublicas' },
  { id: 'source-bll-compras', name: 'BLL Compras', url: 'https://bll.org.br/', pncpNeedle: 'bll' },
  { id: 'source-bnc-compras', name: 'BNC Compras', url: 'https://bnccompras.com/', pncpNeedle: 'bnc' },
  { id: 'source-licitanet', name: 'Licitanet', url: 'https://licitanet.com.br/', pncpNeedle: 'licitanet' },
  { id: 'source-licitar-digital', name: 'Licitar Digital', url: 'https://licitardigital.com.br/', pncpNeedle: 'licitar' },
  { id: 'source-licitacoes-e-bb', name: 'Licitações-e (BB)', url: 'https://www.licitacoes-e.com.br/', pncpNeedle: 'licitacoes-e' },
  { id: 'source-petronect', name: 'Petronect', url: 'https://www.petronect.com.br/', pncpNeedle: 'petronect' }
];

const WAVE1_BUYERS = [
  { id: 'buyer-compesa', name: 'COMPESA', url: 'https://servicos.compesa.com.br/licitacoes-e-contratos/', pncpQuery: 'COMPESA' },
  { id: 'buyer-suape', name: 'SUAPE', url: 'https://www.suape.pe.gov.br/pt/transparencia/licitacoes-contratos-e-fornecedores', pncpQuery: 'SUAPE' },
  { id: 'buyer-porto-recife', name: 'Porto do Recife', url: 'https://www.portodorecife.pe.gov.br/', pncpQuery: 'PORTO DO RECIFE' },
  { id: 'buyer-sanepar', name: 'SANEPAR', url: 'https://www.sanepar.com.br/licitacoes', pncpQuery: 'SANEPAR' },
  { id: 'buyer-transpetro', name: 'Transpetro', url: 'https://transpetro.com.br/', pncpQuery: 'TRANSPETRO' },
  { id: 'buyer-neoenergia', name: 'Neoenergia', url: 'https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor', pncpQuery: null },
  { id: 'buyer-aegea', name: 'Aegea', url: 'https://fornecedores.aegea.com.br/', pncpQuery: null },
  { id: 'buyer-brk', name: 'BRK Ambiental', url: 'https://fornecedoresbrk.com.br/', pncpQuery: null },
  { id: 'buyer-igua', name: 'Iguá Saneamento', url: 'https://www.igua.com.br/fornecedores', pncpQuery: null }
];

async function fetchWithTimeout(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: '*/*', ...(options.headers || {}) },
      method: options.method || 'GET'
    });
    return {
      ok: res.ok,
      status: res.status,
      finalUrl: res.url,
      latencyMs: Date.now() - started,
      contentType: res.headers.get('content-type') || null,
      cors: res.headers.get('access-control-allow-origin') || null,
      res
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      finalUrl: url,
      latencyMs: Date.now() - started,
      error: err.name === 'AbortError' ? 'TIMEOUT' : err.message
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeUrlAndRobots(entry) {
  const main = await fetchWithTimeout(entry.url, { method: 'GET' });
  let challengeDetected = false;
  if (main.res) {
    try {
      const sample = (await main.res.text()).slice(0, 6000).toLowerCase();
      if (
        sample.includes('captcha') ||
        sample.includes('cloudflare') ||
        sample.includes('cf-chl') ||
        sample.includes('just a moment') ||
        sample.includes('access denied')
      ) {
        challengeDetected = true;
      }
    } catch {}
  }

  let robotsStatus = null;
  let robotsDisallowRoot = null;
  try {
    const origin = new URL(main.finalUrl || entry.url).origin;
    const rob = await fetchWithTimeout(`${origin}/robots.txt`, { method: 'GET' });
    robotsStatus = rob.status;
    if (rob.ok && rob.res) {
      const txt = await rob.res.text();
      robotsDisallowRoot = /user-agent:\s*\*[\s\S]{0,120}disallow:\s*\/\s*$/im.test(txt);
    }
  } catch {}

  return {
    id: entry.id,
    name: entry.name,
    requestedUrl: entry.url,
    httpStatus: main.status,
    finalUrl: main.finalUrl,
    redirected: main.finalUrl !== entry.url,
    latencyMs: main.latencyMs,
    challengeOrWafDetected: challengeDetected,
    robotsStatus,
    robotsDisallowRoot,
    error: main.error || null
  };
}

async function probePncpPlatformLinks() {
  // Consulta 2 requisições oficiais e educadas no PNCP (/api/consulta/v1/contratacoes/publicacao):
  // 1) Amostra nacional (últimos 3 dias, 50 itens)
  // 2) Amostra UF=PE (últimos 14 dias, 50 itens) — foco prioritário 1ª onda (PE-Integrado, COMPESA, SUAPE, prefeituras PE)
  const end = new Date();
  const start3 = new Date(Date.now() - 3 * 86400000);
  const start14 = new Date(Date.now() - 14 * 86400000);
  const fmt = (d) =>
    `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;

  const natUrl = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fmt(start3)}&dataFinal=${fmt(end)}&codigoModalidadeContratacao=6&pagina=1&tamanhoPagina=50`;
  const peUrl = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${fmt(start14)}&dataFinal=${fmt(end)}&codigoModalidadeContratacao=6&uf=PE&pagina=1&tamanhoPagina=50`;

  const counts = {};
  for (const p of WAVE1_PLATFORMS) counts[p.id] = 0;
  const distinctHosts = new Map();
  let peTotal = null;
  let peSampled = 0;
  let natTotal = null;
  let natSampled = 0;

  for (const [label, url] of [['nacional', natUrl], ['pe', peUrl]]) {
    const r = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } });
    if (!r.ok || !r.res) continue;
    const data = await r.res.json().catch(() => null);
    const rows = Array.isArray(data?.data) ? data.data : [];
    if (label === 'nacional') {
      natTotal = data?.totalRegistros ?? rows.length;
      natSampled = rows.length;
    } else {
      peTotal = data?.totalRegistros ?? rows.length;
      peSampled = rows.length;
    }

    for (const row of rows) {
      const link = String(row?.linkSistemaOrigem || '').toLowerCase();
      const sis = String(row?.usuarioNome || '').toLowerCase();
      const combined = `${link} ${sis}`;
      if (link) {
        try {
          const h = new URL(link).hostname.toLowerCase();
          distinctHosts.set(h, (distinctHosts.get(h) || 0) + 1);
        } catch {}
      }
      for (const p of WAVE1_PLATFORMS) {
        if (combined.includes(p.pncpNeedle)) {
          counts[p.id] += 1;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  return {
    nationalWindow: `${fmt(start3)}..${fmt(end)}`,
    nationalTotal: natTotal,
    nationalSampled: natSampled,
    peWindow: `${fmt(start14)}..${fmt(end)}`,
    peTotal,
    peSampled,
    matchedByPlatform: counts,
    topOriginHostsInSample: Array.from(distinctHosts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([host, count]) => ({ host, count }))
  };
}

async function main() {
  const checkedAt = new Date().toISOString();

  const platformChecks = [];
  for (const p of WAVE1_PLATFORMS) {
    platformChecks.push(await probeUrlAndRobots(p));
  }

  const buyerChecks = [];
  for (const b of WAVE1_BUYERS) {
    buyerChecks.push(await probeUrlAndRobots(b));
  }

  const pncpPlatformCoverage = await probePncpPlatformLinks();

  console.log(
    JSON.stringify(
      {
        checkedAt,
        platformChecks,
        buyerChecks,
        pncpPlatformCoverage
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('Erro na auditoria Wave 1:', err);
  process.exit(1);
});
