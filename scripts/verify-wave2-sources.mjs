#!/usr/bin/env node
/**
 * VELLIA LICITAÇÕES V2 — AUDITORIA READ-ONLY DA 2ª ONDA & PORTAIS ESTADUAIS DO NORDESTE (FASE 2)
 * Regras de conformidade (Especificação V2 Seções 2 e 6):
 * - ZERO scraping de páginas protegidas, ZERO contorno de CAPTCHA/WAF/MFA, ZERO login.
 * - Verifica apenas status HTTP, redirecionamento, presença de desafio/WAF e robots.txt
 *   das URLs oficiais localizadas para a 2ª onda e 8 portais estaduais do Nordeste.
 * - Mede empiricamente a cobertura via API oficial do PNCP por UF (Nordeste) e por linkSistemaOrigem.
 * - Uso: `npm run verify:wave2` ou `node scripts/verify-wave2-sources.mjs`
 */

const USER_AGENT = 'VelliaLicitacoesV2-OfficialAudit/1.0 (+read-only-healthcheck)';
const TIMEOUT_MS = 14000;

export const WAVE2_PLATFORMS = [
  { id: 'source-bbmnet', name: 'BBMNET Licitações', url: 'https://bbmnetlicitacoes.com.br/' },
  { id: 'source-compras-br', name: 'Compras BR', url: 'https://comprasbr.com.br/' },
  { id: 'source-licita-mais-brasil', name: 'Licita Mais Brasil', url: 'https://licitamaisbrasil.com.br/' },
  { id: 'source-licitacoes-caixa', name: 'Licitações Caixa', url: 'https://licitacoes.caixa.gov.br/' },
  { id: 'source-sistema-s', name: 'Sistema S (Portal da Indústria — ref. SESI/SENAI)', url: 'https://www.portaldaindustria.com.br/' },
  { id: 'source-m2a-compras', name: 'M2A Compras', url: 'https://compras.m2atecnologia.com.br/' },
  { id: 'source-pregao-banrisul', name: 'Pregão Banrisul', url: 'https://pregaobanrisul.com.br/' }
];

export const NORTHEAST_STATE_PORTALS = [
  { id: 'source-portal-estadual-al', uf: 'AL', name: 'Alagoas (Transparência / Compras.gov.br)', url: 'https://transparencia.al.gov.br/' },
  { id: 'source-portal-estadual-pb', uf: 'PB', name: 'Paraíba (Transparência / SEAD e-Fornecedor)', url: 'https://transparencia.pb.gov.br/' },
  { id: 'source-portal-estadual-rn', uf: 'RN', name: 'Rio Grande do Norte (Compras RN)', url: 'https://www.compras.rn.gov.br/' },
  { id: 'source-portal-estadual-ce', uf: 'CE', name: 'Ceará (ComprasCE / Licitaweb)', url: 'https://www.ce.gov.br/portalcompras/' },
  { id: 'source-portal-estadual-ba', uf: 'BA', name: 'Bahia (Comprasnet.BA)', url: 'https://www.comprasnet.ba.gov.br/' },
  { id: 'source-portal-estadual-se', uf: 'SE', name: 'Sergipe (ComprasNet.SE)', url: 'https://comprasnet.se.gov.br/' },
  { id: 'source-portal-estadual-pi', uf: 'PI', name: 'Piauí (Central de Compras SEAD-PI)', url: 'https://centraldecompras.sead.pi.gov.br/' },
  { id: 'source-portal-estadual-ma', uf: 'MA', name: 'Maranhão (Portal de Compras MA)', url: 'https://www.compras.ma.gov.br/' }
];

function fmtPncpYmd(d) {
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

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
      res
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      finalUrl: url,
      latencyMs: Date.now() - started,
      error: err.name === 'AbortError' ? 'TIMEOUT' : err.cause?.code || err.message
    };
  } finally {
    clearTimeout(timer);
  }
}

async function probeUrlAndRobots(entry) {
  const main = await fetchWithTimeout(entry.url, { method: 'GET' });
  let challengeOrLogin = false;
  let openApiHint = false;
  if (main.res) {
    try {
      const sample = (await main.res.text()).slice(0, 8000).toLowerCase();
      if (
        sample.includes('captcha') ||
        sample.includes('cloudflare') ||
        sample.includes('cf-chl') ||
        sample.includes('just a moment') ||
        sample.includes('access denied') ||
        (main.finalUrl || '').toLowerCase().includes('login')
      ) {
        challengeOrLogin = true;
      }
      if (sample.includes('swagger') || sample.includes('openapi')) {
        openApiHint = true;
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
      robotsDisallowRoot = /user-agent:\s*\*[\s\S]{0,160}disallow:\s*\/\s*$/im.test(txt);
    }
  } catch {}

  return {
    id: entry.id,
    uf: entry.uf || 'BR',
    name: entry.name,
    requestedUrl: entry.url,
    httpStatus: main.status,
    finalUrl: main.finalUrl,
    redirected: main.finalUrl !== entry.url,
    latencyMs: main.latencyMs,
    challengeOrLoginDetected: challengeOrLogin,
    openApiHint,
    robotsStatus,
    robotsDisallowRoot,
    error: main.error || null
  };
}

async function probePncpNortheastCoverage() {
  const end = new Date();
  const start = new Date(Date.now() - 7 * 86400000);
  const dataInicial = fmtPncpYmd(start);
  const dataFinal = fmtPncpYmd(end);

  const ufs = ['AL', 'PB', 'RN', 'CE', 'BA', 'SE', 'PI', 'MA', 'PE'];
  const byUf = [];
  const originDomains = {};

  for (const uf of ufs) {
    const url = `https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao?dataInicial=${dataInicial}&dataFinal=${dataFinal}&codigoModalidadeContratacao=6&uf=${uf}&pagina=1&tamanhoPagina=10`;
    const r = await fetchWithTimeout(url, { headers: { Accept: 'application/json' } });
    if (r.status === 204) {
      byUf.push({ uf, httpStatus: 204, totalRegistros7d: 0, sampleDomains: [] });
      continue;
    }
    if (!r.ok || !r.res) {
      byUf.push({ uf, httpStatus: r.status, error: r.error || `HTTP_${r.status}`, totalRegistros7d: null });
      continue;
    }
    try {
      const json = await r.res.json();
      const rows = Array.isArray(json?.data) ? json.data : [];
      const domainsLocal = {};
      for (const row of rows) {
        const link = row?.linkSistemaOrigem;
        if (link && String(link).startsWith('http')) {
          try {
            const host = new URL(link).hostname.toLowerCase();
            domainsLocal[host] = (domainsLocal[host] || 0) + 1;
            originDomains[host] = (originDomains[host] || 0) + 1;
          } catch {}
        }
      }
      byUf.push({
        uf,
        httpStatus: r.status,
        latencyMs: r.latencyMs,
        totalRegistros7d: Number(json?.totalRegistros ?? rows.length),
        sampleCount: rows.length,
        sampleDomains: Object.entries(domainsLocal)
          .sort((a, b) => b[1] - a[1])
          .map(([host, count]) => `${host} (${count})`)
      });
    } catch (err) {
      byUf.push({ uf, httpStatus: r.status, error: err.message });
    }
  }

  return {
    window: { dataInicial, dataFinal, modalidade: 6 },
    byUf,
    topOriginDomainsNortheast: Object.entries(originDomains)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([host, count]) => ({ host, count }))
  };
}

async function main() {
  const [wave2Results, northeastPortalsResults, pncpNortheast] = await Promise.all([
    Promise.all(WAVE2_PLATFORMS.map(probeUrlAndRobots)),
    Promise.all(NORTHEAST_STATE_PORTALS.map(probeUrlAndRobots)),
    probePncpNortheastCoverage()
  ]);

  console.log(
    JSON.stringify(
      {
        auditedAt: new Date().toISOString(),
        complianceNote: 'Auditoria 100% read-only; zero bypass de CAPTCHA/WAF/login; zero escrita em banco.',
        wave2Platforms: wave2Results,
        northeastStatePortals: northeastPortalsResults,
        pncpNortheastCoverage: pncpNortheast
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('[verify-wave2-sources] Erro:', err);
  process.exit(1);
});
