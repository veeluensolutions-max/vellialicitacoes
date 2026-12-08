/**
 * VELLIA LICITAÇÕES - SERVIÇO DE INTEGRAÇÃO OFICIAL PNCP EM TEMPO REAL
 * Portal Nacional de Contratações Públicas (Governo Federal)
 * 100% Dados Reais — Sem Mocks ou Dados Fictícios
 */

import { OpportunityService } from '../opportunityService.js';
import { analyzeOpportunityAdherence } from '../semanticEngine.js';
import { logService, LogType } from '../logService.js';

const PNCP_PROXY_BASE = '/api-pncp/v1';
const PNCP_DIRECT_BASE = 'https://pncp.gov.br/api/consulta/v1';
const PNCP_PUBLIC_API_BASE = 'https://pncp.gov.br/api/pncp/v1';
const PNCP_SEARCH_API = 'https://pncp.gov.br/api/search/';
const OFFICIAL_DETAILS_CACHE = new Map();
const OFFICIAL_DETAILS_TTL_MS = 10 * 60 * 1000;

// Termos reais dos serviços das 2 empresas para varredura em tempo real de editais abertos (Nacionais + Prefeituras/SAAEs + Companhias Estaduais de Saneamento)
export const REALTIME_SERVICE_SEARCH_QUERIES = [
  // Veeluen Solutions (Nacional + Prefeituras / SAAEs)
  'tratamento de efluentes',
  'prefeitura tratamento de efluentes',
  'estacao de tratamento de esgoto',
  'prefeitura estacao de tratamento de esgoto',
  'SAAE tratamento de agua',
  'vasos de pressao',
  'caldeira',
  'SPDA',
  // Excelência Ambiental (Nacional + Prefeituras / Secretarias Municipais)
  'emissoes atmosfericas',
  'monitoramento ambiental',
  'prefeitura monitoramento ambiental',
  'qualidade do ar',
  'licenciamento ambiental',
  'prefeitura licenciamento ambiental',
  'ruido ambiental',
  'amostragem isocinetica',
  // Companhias Estaduais de Saneamento (COMPESA, EMBASA, SABESP, SANEPAR, COPASA, CESAN, CASAN, CAGECE, CAESB, etc.)
  'companhia de saneamento',
  'CESAN',
  'CASAN',
  'SANEPAR',
  'COMPESA',
  'EMBASA',
  'SABESP',
  'COPASA',
  'CAGECE',
  'CAESB'
];

export class PncpService {
  /**
   * Helper para requisições na API Consulta v1
   */
  static async request(endpointPath, options = {}) {
    const isLocalhost = typeof window !== 'undefined' &&
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');

    const primaryUrl = isLocalhost
      ? `${PNCP_PROXY_BASE}${endpointPath}`
      : `${PNCP_DIRECT_BASE}${endpointPath}`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 15000);

    try {
      const response = await fetch(primaryUrl, {
        ...options,
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
          ...(options.headers || {})
        }
      });

      clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`Erro PNCP (${response.status}): ${response.statusText || 'Não encontrado'}`);
      }

      return await response.json();
    } catch (err) {
      clearTimeout(timeout);
      if (primaryUrl.startsWith('/api-pncp') && !options._retriedDirect) {
        const directUrl = `${PNCP_DIRECT_BASE}${endpointPath}`;
        const directResp = await fetch(directUrl, {
          ...options,
          headers: { 'Accept': 'application/json', ...(options.headers || {}) },
          _retriedDirect: true
        });
        if (directResp.ok) return await directResp.json();
      }
      throw err;
    }
  }

  /**
   * Busca editais reais abertos diretamente no motor de busca oficial do PNCP (CORS liberado *)
   * GET https://pncp.gov.br/api/search/?q=...&tipos_documento=edital&ordenacao=-data&pagina=1&tam_pagina=10&status=recebendo_proposta
   */
  static async searchRealOpenEditaisByQuery(
    query,
    {
      pagina = 1,
      tamPagina = 10,
      status = 'recebendo_proposta',
      maxAttempts = 2,
      timeoutMs = 10000,
      backoffBaseMs = 500
    } = {}
  ) {
    const params = new URLSearchParams({
      q: query,
      tipos_documento: 'edital',
      ordenacao: '-data',
      pagina: String(pagina),
      tam_pagina: String(tamPagina)
    });
    if (status) {
      params.append('status', status);
    }

    const url = `${PNCP_SEARCH_API}?${params.toString()}`;
    const attempts = Math.max(1, Number(maxAttempts) || 2);
    const reqTimeoutMs = Math.max(1000, Number(timeoutMs) || 10000);
    const baseDelayMs = Math.max(0, Number(backoffBaseMs) || 0);

    let lastErr = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), reqTimeoutMs);
      try {
        const response = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: { 'Accept': 'application/json' }
        });
        clearTimeout(timeout);

        if (!response.ok) {
          const httpErr = new Error(`Erro na API de Busca PNCP (${response.status})`);
          if (response.status >= 400 && response.status < 500 && response.status !== 429) {
            httpErr.noRetry = true;
          }
          throw httpErr;
        }

        const json = await response.json();
        return Array.isArray(json?.items) ? json.items : [];
      } catch (err) {
        clearTimeout(timeout);
        lastErr = err;
        if (err?.noRetry || attempt >= attempts) break;
        if (baseDelayMs > 0) {
          await new Promise(r => setTimeout(r, baseDelayMs * attempt));
        }
      }
    }
    throw lastErr || new Error('Falha na consulta ao PNCP');
  }

  /**
   * Converte um item real retornado por https://pncp.gov.br/api/search/ para o formato do Vellia
   */
  static mapSearchItemToRawOpportunity(item) {
    if (!item || item.cancelado === true) return null;

    const cnpj = String(item.orgao_cnpj || '').replace(/\D/g, '');
    const ano = String(item.ano || new Date().getFullYear());
    const seq = String(item.numero_sequencial || item.numero || '1');
    const numeroControle = item.numero_controle_pncp || `${cnpj}-1-${seq}/${ano}`;
    const numeroCurto = item.numero ? `${item.numero}/${ano}` : `PNCP-${ano}-${seq}`;

    const orgaoNome = (item.orgao_nome || 'Órgão Público').trim();
    const objeto = (item.description || item.title || '').trim();
    if (!objeto) return null;

    const linkOrigem = String(item.link_sistema_origem || '').trim();
    const linkOrigemLower = linkOrigem.toLowerCase();
    const orgaoUpper = orgaoNome.toUpperCase();
    const textoUpper = `${orgaoUpper} ${objeto.toUpperCase()}`;

    // Identifica o portal real da licitação (Nacional, Estatal, Companhia de Saneamento, Plataforma Municipal ou Prefeitura)
    let portal = 'PNCP';
    const isSaneamento =
      orgaoUpper.includes('SANEAMENTO') ||
      orgaoUpper.includes('COMPESA') ||
      orgaoUpper.includes('EMBASA') ||
      orgaoUpper.includes('SABESP') ||
      orgaoUpper.includes('SANEPAR') ||
      orgaoUpper.includes('COPASA') ||
      orgaoUpper.includes('CESAN') ||
      orgaoUpper.includes('CASAN') ||
      orgaoUpper.includes('CAGECE') ||
      orgaoUpper.includes('CAERN') ||
      orgaoUpper.includes('CAESB') ||
      orgaoUpper.includes('CORSAN') ||
      orgaoUpper.includes('SANEAGO') ||
      orgaoUpper.includes('CEDAE') ||
      orgaoUpper.includes('DESO') ||
      orgaoUpper.includes('CAGEPA') ||
      orgaoUpper.includes('CASAL') ||
      orgaoUpper.includes('CESAMA') ||
      orgaoUpper.includes('SAAE') ||
      orgaoUpper.includes('SERVICO AUTONOMO DE AGUA') ||
      orgaoUpper.includes('SERVIÇO AUTÔNOMO DE ÁGUA') ||
      orgaoUpper.includes('AGUA E ESGOTO') ||
      orgaoUpper.includes('ÁGUA E ESGOTO') ||
      orgaoUpper.includes('SANEP') ||
      orgaoUpper.includes('SANEAR') ||
      orgaoUpper.includes('DMAE');

    const isMunicipal =
      item.esfera_id === 'M' ||
      orgaoUpper.includes('MUNICIPIO') ||
      orgaoUpper.includes('PREFEITURA') ||
      orgaoUpper.includes('SAAE') ||
      orgaoUpper.includes('SERVICO AUTONOMO DE AGUA') ||
      orgaoUpper.includes('SANEAR');

    if (
      orgaoUpper.includes('PETROBRAS') ||
      orgaoUpper.includes('PETROLEO BRASILEIRO') ||
      orgaoUpper.includes('TRANSPETRO') ||
      linkOrigemLower.includes('petronect') ||
      textoUpper.includes('PETRONECT')
    ) {
      portal = 'Petronect';
    } else if (linkOrigemLower.includes('portaldecompraspublicas')) {
      portal = 'Portal de Compras Públicas';
    } else if (linkOrigemLower.includes('bll') || linkOrigemLower.includes('licitanet') || linkOrigemLower.includes('bnc')) {
      portal = 'BLL / Licitanet / BNC';
    } else if (linkOrigemLower.includes('licitacoes-e')) {
      portal = 'Licitações-e (BB)';
    } else if (
      linkOrigemLower.includes('comprasnet') ||
      linkOrigemLower.includes('compras.gov') ||
      linkOrigemLower.includes('cnetmobile') ||
      linkOrigemLower.includes('serpro.gov.br')
    ) {
      portal = 'Compras.gov.br';
    } else if (isSaneamento) {
      let sigla = 'Saneamento';
      if (orgaoUpper.includes('COMPESA')) sigla = 'COMPESA (PE)';
      else if (orgaoUpper.includes('EMBASA')) sigla = 'EMBASA (BA)';
      else if (orgaoUpper.includes('SABESP')) sigla = 'SABESP (SP)';
      else if (orgaoUpper.includes('SANEPAR')) sigla = 'SANEPAR (PR)';
      else if (orgaoUpper.includes('COPASA')) sigla = 'COPASA (MG)';
      else if (orgaoUpper.includes('CESAN')) sigla = 'CESAN (ES)';
      else if (orgaoUpper.includes('CASAN')) sigla = 'CASAN (SC)';
      else if (orgaoUpper.includes('CAGECE')) sigla = 'CAGECE (CE)';
      else if (orgaoUpper.includes('CAERN')) sigla = 'CAERN (RN)';
      else if (orgaoUpper.includes('CAESB')) sigla = 'CAESB (DF)';
      else if (orgaoUpper.includes('CORSAN')) sigla = 'CORSAN (RS)';
      else if (orgaoUpper.includes('SANEAGO')) sigla = 'SANEAGO (GO)';
      else if (orgaoUpper.includes('CEDAE')) sigla = 'CEDAE (RJ)';
      else if (orgaoUpper.includes('DESO')) sigla = 'DESO (SE)';
      else if (orgaoUpper.includes('CAGEPA')) sigla = 'CAGEPA (PB)';
      else if (orgaoUpper.includes('CASAL')) sigla = 'CASAL (AL)';
      else if (orgaoUpper.includes('CESAMA')) sigla = 'CESAMA (MG)';
      else if (orgaoUpper.includes('SAAE') || orgaoUpper.includes('SERVICO AUTONOMO DE AGUA') || orgaoUpper.includes('SERVIÇO AUTÔNOMO DE ÁGUA') || orgaoUpper.includes('AGUA E ESGOTO') || orgaoUpper.includes('ÁGUA E ESGOTO')) sigla = `SAAE (${item.municipio_nome || item.uf || 'Municipal'})`;
      portal = `Saneamento — ${sigla}`;
    } else if (isMunicipal) {
      portal = `Prefeitura — ${item.municipio_nome || orgaoNome}`;
    }

    const formatBrDate = (iso) => {
      if (!iso) return '';
      const str = String(iso).trim();
      const isoDateMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (isoDateMatch) {
        return `${isoDateMatch[3]}/${isoDateMatch[2]}/${isoDateMatch[1]}`;
      }
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;
      try {
        const d = new Date(str);
        if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');
      } catch { }
      return str.slice(0, 10);
    };

    const pubDate = formatBrDate(item.data_publicacao_pncp || item.createdAt) || new Date().toLocaleDateString('pt-BR');
    const rawEndIso = item.data_fim_recebimento_propostas || item.data_fim_vigencia || item.data_inicio_vigencia || '';
    const endDate = formatBrDate(rawEndIso) || pubDate;

    const cidade = item.municipio_nome || 'Nacional';
    const uf = item.uf || 'BR';
    const valorNum = Number(item.valor_global || item.valor_total_estimado || 0);
    const estimatedValue = valorNum > 0
      ? `R$ ${valorNum.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
      : (item.indicador_orcamento_sigiloso ? 'Orçamento Sigiloso' : 'Ver no Edital Oficial');

    // Link oficial garantido no PNCP (onde constam todos os anexos e link do sistema de disputa)
    const pncpEditalUrl = cnpj && ano && seq
      ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}`
      : (item.item_url ? `https://pncp.gov.br/app/editais${item.item_url.replace('/compras', '')}` : 'https://pncp.gov.br/app/editais');

    const finalUrl = linkOrigem.startsWith('http') ? linkOrigem : pncpEditalUrl;

    return {
      id: `REAL-${numeroControle.replace(/[^a-zA-Z0-9-_]/g, '-')}`,
      number: numeroCurto,
      idPncp: numeroControle,
      portal,
      client: orgaoNome,
      clientCnpj: cnpj,
      title: `${item.title || `Edital ${numeroCurto}`} — ${orgaoNome}`,
      object: objeto,
      description: item.informacao_complementar ? `${objeto}\n\n${item.informacao_complementar}` : objeto,
      modality: item.modalidade_licitacao_nome || 'Pregão Eletrônico',
      disputeMode: item.modo_disputa_nome || 'Aberto',
      judgmentCriteria: item.criterio_julgamento_nome || 'Menor Preço',
      legalFramework: item.amparo_legal_nome || 'Lei 14.133/2021',
      srp: Boolean(item.srp),
      contractType: 'Licitação Pública Oficial',
      situation: item.situacao_nome || 'Recebendo Propostas',
      publishDate: pubDate,
      endDate,
      city: cidade,
      state: uf,
      location: `${cidade} - ${uf}`,
      estimatedValue,
      estimatedValueNumber: valorNum > 0 ? valorNum : null,
      url: finalUrl,
      pncpUrl: pncpEditalUrl,
      esfera: item.esfera_id || (isMunicipal ? 'M' : ''),
      isMunicipal,
      isSaneamento,
      sourceOrigin: `${portal} (API Oficial em Tempo Real)`
    };
  }

  /**
   * Sincroniza em tempo real um Portal ou Prefeitura específica cadastrada no menu "Portais Conectados"
   */
  static async syncPortalOrPrefeituraRealTime(portalConfig) {
    const { opportunityRepository } = await import('../opportunityRepository.js');
    const seenIds = new Set();
    const matchedEditais = [];

    const cityOrFilter = (portalConfig?.searchFilter || portalConfig?.city || '').trim();
    const isSpecificCity =
      cityOrFilter &&
      !['BR', 'NACIONAL', 'TODOS OS MUNICÍPIOS BRASILEIROS', 'MUNICÍPIOS CONVENIADOS', 'MUNICIPIO', 'COMPRASNET', 'BLL', 'PORTALDECOMPRASPUBLICAS'].includes(cityOrFilter.toUpperCase());

    const serviceTerms = [
      'tratamento de efluentes',
      'estacao de tratamento de esgoto',
      'vasos de pressao',
      'monitoramento ambiental',
      'licenciamento ambiental',
      'emissoes atmosfericas'
    ];

    const queries = isSpecificCity
      ? serviceTerms.map(t => `${cityOrFilter} ${t}`)
      : REALTIME_SERVICE_SEARCH_QUERIES;

    let consecutiveErrors = 0;
    const maxConsecutiveErrors = 4;

    for (const q of queries) {
      try {
        const items = await this.searchRealOpenEditaisByQuery(q, {
          pagina: 1,
          tamPagina: 8,
          status: 'recebendo_proposta',
          maxAttempts: 2,
          timeoutMs: 10000
        });
        consecutiveErrors = 0;

        for (const rawItem of items) {
          const mapped = this.mapSearchItemToRawOpportunity(rawItem);
          if (!mapped) continue;

          // Se for prefeitura específica com UF definida, valida UF/Município
          if (portalConfig?.uf && portalConfig.uf !== 'BR' && mapped.state && mapped.state !== portalConfig.uf) {
            continue;
          }

          const uniqueKey = mapped.idPncp || mapped.id;
          if (seenIds.has(uniqueKey)) continue;

          const analysis = analyzeOpportunityAdherence({
            title: mapped.title,
            object: mapped.object,
            description: mapped.description,
            location: mapped.location,
            daysLeft: 10
          });

          if (analysis.matchedKeywords && analysis.matchedKeywords.length > 0 && analysis.finalScore >= 40) {
            if (portalConfig?.category === 'PREFEITURA' && isSpecificCity) {
              mapped.portal = portalConfig.shortName || portalConfig.name;
            }
            seenIds.add(uniqueKey);
            matchedEditais.push(mapped);
          }
        }
        await new Promise(r => setTimeout(r, 350));
      } catch (err) {
        consecutiveErrors += 1;
        console.warn(`[PncpService] Aviso ao sincronizar portal "${portalConfig?.name}":`, err.message);
        if (consecutiveErrors >= maxConsecutiveErrors) {
          console.warn(
            `[PncpService] Circuit breaker acionado em "${portalConfig?.name}" após ${consecutiveErrors} falhas consecutivas na busca PNCP.`
          );
          break;
        }
      }
    }

    const existingList = opportunityRepository.getAll();
    let addedCount = 0;

    for (const raw of matchedEditais) {
      const exists = existingList.some(e => e.id === raw.id || e.number === raw.number);
      if (!exists) {
        const enriched = OpportunityService.enrichOpportunity(raw, portalConfig?.name || 'Portal Conectado');
        if (enriched) {
          opportunityRepository.add(enriched);
          addedCount++;
        }
      }
    }

    return {
      scanned: matchedEditais.length,
      added: addedCount,
      items: matchedEditais
    };
  }

  /**
   * Varre em tempo real os editais abertos alinhados aos serviços da Veeluen Solutions e Excelência Ambiental
   */
  static async sweepCompanyServicesRealTime({
    queries = REALTIME_SERVICE_SEARCH_QUERIES,
    maxPerQuery = 6,
    maxConsecutiveErrors = 4,
    maxAttempts = 2,
    timeoutMs = 10000,
    backoffBaseMs = 500,
    delayBetweenMs = 450
  } = {}) {
    const seenIds = new Set();
    const matchedEditais = [];
    let consecutiveErrors = 0;

    for (const q of queries) {
      try {
        const items = await this.searchRealOpenEditaisByQuery(q, {
          pagina: 1,
          tamPagina: maxPerQuery,
          status: 'recebendo_proposta',
          maxAttempts,
          timeoutMs,
          backoffBaseMs
        });
        consecutiveErrors = 0;

        for (const rawItem of items) {
          const mapped = this.mapSearchItemToRawOpportunity(rawItem);
          if (!mapped) continue;

          const uniqueKey = mapped.idPncp || mapped.id;
          if (seenIds.has(uniqueKey)) continue;

          // Verifica aderência real com os serviços das 2 empresas (Veeluen Solutions e Excelência Ambiental)
          const analysis = analyzeOpportunityAdherence({
            title: mapped.title,
            object: mapped.object,
            description: mapped.description,
            location: mapped.location,
            daysLeft: 10
          });

          // Mantém apenas editais que possuem termos reais dos serviços das duas empresas
          if (analysis.matchedKeywords && analysis.matchedKeywords.length > 0 && analysis.finalScore >= 40) {
            seenIds.add(uniqueKey);
            matchedEditais.push(mapped);
          }
        }

        // Pausa entre buscas para evitar reset de conexão (ECONNRESET) do balanceador do PNCP
        if (delayBetweenMs > 0) {
          await new Promise(r => setTimeout(r, delayBetweenMs));
        }
      } catch (err) {
        consecutiveErrors += 1;
        console.warn(`[PncpService] Aviso ao buscar termo "${q}":`, err.message);
        if (maxConsecutiveErrors > 0 && consecutiveErrors >= maxConsecutiveErrors) {
          console.warn(
            `[PncpService] Circuit breaker acionado após ${consecutiveErrors} falhas consecutivas na busca PNCP; interrompendo termos restantes.`
          );
          break;
        }
      }
    }

    return matchedEditais;
  }

  // =========================================================================
  // 1. COMPRAS POR ÓRGÃO
  // =========================================================================

  static async getCompra(cnpj, ano, sequencial) {
    const cleanCnpj = String(cnpj).replace(/\D/g, '');
    if (!cleanCnpj) throw new Error('CNPJ inválido ou não informado.');
    if (!ano) throw new Error('Ano da compra é obrigatório.');
    if (!sequencial) throw new Error('Sequencial da compra é obrigatório.');

    const path = `/orgaos/${cleanCnpj}/compras/${ano}/${sequencial}`;
    logService.addLog(LogType.SYNC, `Consultando compra no PNCP: ${cleanCnpj}/${ano}/${sequencial}`, {
      path,
      portal: 'PNCP'
    });

    return await this.request(path);
  }

  // =========================================================================
  // 2. CONTRATAÇÕES ABERTAS & ATUALIZAÇÕES
  // =========================================================================

  static async getContratacoesProposta({ dataInicial, dataFinal, codigoModalidadeContratacao = '6', pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    params.append('codigoModalidadeContratacao', String(codigoModalidadeContratacao || '6'));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/contratacoes/proposta?${params.toString()}`;
    logService.addLog(LogType.SYNC, `Consultando Contratações Abertas (Proposta) no PNCP`, { path, pagina });
    return await this.request(path);
  }

  static async getContratacoesAtualizacao({ dataInicial, dataFinal, codigoModalidadeContratacao = '6', pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    params.append('codigoModalidadeContratacao', String(codigoModalidadeContratacao || '6'));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/contratacoes/atualizacao?${params.toString()}`;
    logService.addLog(LogType.SYNC, `Consultando Atualização de Contratações no PNCP`, { path, pagina });
    return await this.request(path);
  }

  // =========================================================================
  // 3. ATAS DE REGISTRO DE PREÇOS
  // =========================================================================

  static async getAtas({ dataInicial, dataFinal, pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/atas?${params.toString()}`;
    return await this.request(path);
  }

  static async getAtasAtualizacao({ dataInicial, dataFinal, pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/atas/atualizacao?${params.toString()}`;
    return await this.request(path);
  }

  // =========================================================================
  // 4. CONTRATOS PÚBLICOS CELEBRADOS
  // =========================================================================

  static async getContratos({ dataInicial, dataFinal, pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/contratos?${params.toString()}`;
    return await this.request(path);
  }

  static async getContratosAtualizacao({ dataInicial, dataFinal, pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/contratos/atualizacao?${params.toString()}`;
    return await this.request(path);
  }

  // =========================================================================
  // 5. PCA - PLANO DE CONTRATAÇÕES ANUAL
  // =========================================================================

  static async getPca({ ano = new Date().getFullYear(), pagina = 1, tamanhoPagina = 10, codigoUnidadeCompradora }) {
    const params = new URLSearchParams();
    if (ano) params.append('ano', ano);
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);
    if (codigoUnidadeCompradora) params.append('codigoUnidadeCompradora', codigoUnidadeCompradora);

    const path = `/pca/?${params.toString()}`;
    return await this.request(path);
  }

  static async getPcaAtualizacao({ dataInicial, dataFinal, pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (dataInicial) params.append('dataInicial', dataInicial.replace(/\D/g, ''));
    if (dataFinal) params.append('dataFinal', dataFinal.replace(/\D/g, ''));
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/pca/atualizacao?${params.toString()}`;
    return await this.request(path);
  }

  static async getPcaUsuario({ pagina = 1, tamanhoPagina = 10 }) {
    const params = new URLSearchParams();
    if (pagina) params.append('pagina', pagina);
    if (tamanhoPagina) params.append('tamanhoPagina', tamanhoPagina);

    const path = `/pca/usuario?${params.toString()}`;
    return await this.request(path);
  }

  // =========================================================================
  // NORMALIZADORES E MAPEAMENTO PARA O VELLIA LICITAÇÕES
  // =========================================================================

  static mapCompraToOpportunity(compra, customValues = {}) {
    if (!compra) return null;

    const numCompra = compra.numeroCompra || `${compra.sequencialCompra || '1'}/${compra.anoCompra || new Date().getFullYear()}`;
    const orgaoNome = compra.orgaoEntidade?.razaoSocial || compra.unidadeOrgao?.nomeUnidade || 'Órgão Público (PNCP)';
    const objeto = compra.objetoCompra || compra.informacaoComplementar || compra.objetoContratacao || '';
    if (!objeto) return null;

    const modalidade = compra.modalidadeNome || 'Pregão Eletrônico (PNCP)';
    const valorEstimado = compra.valorTotalEstimado || compra.valorTotalHomologado || null;

    const cidade = compra.unidadeOrgao?.municipioNome || 'Brasília';
    const estado = compra.unidadeOrgao?.ufSigla || 'DF';

    const dataPub = compra.dataPublicacaoPncp
      ? new Date(compra.dataPublicacaoPncp).toLocaleDateString('pt-BR')
      : new Date().toLocaleDateString('pt-BR');

    const dataFim = compra.dataEncerramentoProposta || compra.dataAberturaProposta || null;
    const dataFimFormatted = dataFim ? new Date(dataFim).toLocaleDateString('pt-BR') : dataPub;

    const cnpj = compra.orgaoEntidade?.cnpj || '';
    const ano = compra.anoCompra || new Date().getFullYear();
    const seq = compra.sequencialCompra || '';
    const pncpUrl = cnpj && seq ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${seq}` : 'https://pncp.gov.br/app/editais';
    const urlOficial = compra.linkSistemaOrigem || pncpUrl;

    return {
      number: `PNCP-${ano}-${seq || numCompra}`,
      portal: 'PNCP',
      client: orgaoNome,
      title: objeto.length > 90 ? objeto.slice(0, 90) + '...' : objeto,
      object: objeto,
      description: compra.informacaoComplementar || objeto,
      modality: modalidade,
      contractType: 'Contratação Pública / PNCP',
      situation: compra.situacaoCompraNome || 'Recebendo Propostas',
      publishDate: dataPub,
      endDate: dataFimFormatted,
      state: estado,
      city: cidade,
      location: `${cidade} - ${estado}`,
      estimatedValue: valorEstimado
        ? `R$ ${Number(valorEstimado).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
        : 'Ver no Edital Oficial',
      url: urlOficial,
      ...customValues
    };
  }

  static mapAtaToOpportunity(ata) {
    if (!ata) return null;
    const numAta = ata.numeroAtaRegistroPreco || ata.numeroControlePNCP || `ATA-${Date.now()}`;
    const orgaoNome = ata.orgaoEntidade?.razaoSocial || 'Órgão Gerenciador (PNCP)';
    const objeto = ata.objetoAta || 'Ata de Registro de Preços';
    const valor = ata.valorTotalHomologado || ata.valorTotalEstimado || null;

    const dataInicio = ata.dataVigenciaInicio
      ? new Date(ata.dataVigenciaInicio).toLocaleDateString('pt-BR')
      : new Date().toLocaleDateString('pt-BR');

    const dataFim = ata.dataVigenciaFim
      ? new Date(ata.dataVigenciaFim).toLocaleDateString('pt-BR')
      : dataInicio;

    return {
      number: `ARP-${ata.anoAta || new Date().getFullYear()}-${numAta}`,
      portal: 'PNCP (Atas)',
      client: orgaoNome,
      title: `[Ata de Preço] ${objeto.length > 80 ? objeto.slice(0, 80) + '...' : objeto}`,
      object: objeto,
      description: `Ata de Registro de Preços nº ${numAta}. Vigência: de ${dataInicio} até ${dataFim}. Controle PNCP: ${ata.numeroControlePNCP || 'N/A'}`,
      modality: 'Registro de Preços',
      contractType: 'Ata de Registro de Preços (ARP)',
      situation: 'Vigente / Homologada',
      publishDate: dataInicio,
      endDate: dataFim,
      state: 'DF',
      city: 'Nacional',
      location: 'Nacional / PNCP',
      estimatedValue: valor
        ? `R$ ${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`
        : 'Valor Homologado em Ata',
      url: `https://pncp.gov.br/app/atas/${ata.numeroControlePNCP || ''}`
    };
  }

  static mapContratoToOpportunity(contrato) {
    if (!contrato) return null;
    const numContrato = contrato.numeroContratoEmpenho || contrato.numeroControlePNCP || `CTR-${Date.now()}`;
    const orgao = contrato.orgaoEntidade?.razaoSocial || 'Órgão Contratante (PNCP)';
    const fornecedor = contrato.fornecedor?.nomeRazaoSocialFornecedor || 'Fornecedor Contratado';
    const objeto = contrato.objetoContrato || 'Contrato Administrativo';
    const valor = contrato.valorInicial || contrato.valorGlobal || null;

    return {
      number: `CTR-${contrato.anoContrato || new Date().getFullYear()}-${numContrato}`,
      portal: 'PNCP (Contratos)',
      client: `${orgao} (Contratada: ${fornecedor})`,
      title: `[Contrato Celebrado] ${objeto.length > 80 ? objeto.slice(0, 80) + '...' : objeto}`,
      object: objeto,
      description: `Contrato nº ${numContrato}. Fornecedor: ${fornecedor}. Vigência: ${contrato.dataVigenciaInicio || 'N/A'} até ${contrato.dataVigenciaFim || 'N/A'}`,
      modality: 'Contrato Administrativo',
      contractType: 'Inteligência de Mercado / Benchmark',
      situation: 'Celebrado / Vigente',
      publishDate: contrato.dataPublicacaoPncp ? new Date(contrato.dataPublicacaoPncp).toLocaleDateString('pt-BR') : new Date().toLocaleDateString('pt-BR'),
      endDate: contrato.dataVigenciaFim ? new Date(contrato.dataVigenciaFim).toLocaleDateString('pt-BR') : '',
      state: contrato.unidadeOrgao?.ufSigla || 'DF',
      city: contrato.unidadeOrgao?.municipioNome || 'Brasília',
      location: `${contrato.unidadeOrgao?.municipioNome || 'Nacional'} - ${contrato.unidadeOrgao?.ufSigla || 'DF'}`,
      estimatedValue: valor ? `R$ ${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : 'Valor Contratado',
      url: `https://pncp.gov.br/app/contratos/${contrato.numeroControlePNCP || ''}`
    };
  }

  static mapPcaToRecord(pca) {
    if (!pca) return null;
    const orgao = pca.orgaoEntidade?.razaoSocial || pca.unidadeOrgao?.nomeUnidade || 'Órgão Federal';
    const descricaoItem = pca.descricaoItem || pca.objeto || 'Aquisição planejada no PCA';
    const previsao = pca.dataDesejada || pca.previsaoContratacao || 'Próximo Semestre';
    const valor = pca.valorTotalEstimado || pca.valorUnitarioEstimado || null;

    return {
      id: `PCA-PNCP-${pca.anoPca || new Date().getFullYear()}-${pca.sequencialItem || Date.now()}`,
      recordType: 'PLANNED_PURCHASE',
      portal: 'PNCP (PCA)',
      orgao,
      titulo: descricaoItem.length > 70 ? descricaoItem.slice(0, 70) + '...' : descricaoItem,
      objetoPlanejado: descricaoItem,
      previsaoLicitacao: previsao,
      valorEstimado: valor ? `R$ ${Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}` : 'Planejamento Orçamentário',
      estado: pca.unidadeOrgao?.ufSigla || 'DF',
      municipio: pca.unidadeOrgao?.municipioNome || 'Nacional',
      areaTecnica: 'Planejamento Antecipado (PCA)',
      natureza: `PCA ${pca.anoPca || new Date().getFullYear()} Aprovado`,
      status: 'PLANEJADA',
      alertaTipo: 'Oportunidade potencial futura'
    };
  }

  /**
   * Extrai (cnpj, ano, sequencial) de um edital para consultar anexos e itens na API oficial do PNCP
   */
  static parsePncpCoordinates(opportunity) {
    if (!opportunity) return null;

    const candidates = [opportunity.pncpUrl, opportunity.url].filter(Boolean);
    for (const link of candidates) {
      const urlMatch = String(link).match(/\/app\/editais\/(\d{14})\/(\d{4})\/(\d+)/i);
      if (urlMatch) {
        return {
          cnpj: urlMatch[1],
          ano: urlMatch[2],
          sequencial: String(Number(urlMatch[3]))
        };
      }
    }

    if (opportunity.idPncp) {
      const idMatch = String(opportunity.idPncp).match(/(\d{14})-\d+-0*(\d+)\/(\d{4})/);
      if (idMatch) {
        return {
          cnpj: idMatch[1],
          ano: idMatch[3],
          sequencial: String(Number(idMatch[2]))
        };
      }
    }

    if (opportunity.id) {
      const realMatch = String(opportunity.id).match(/REAL-(\d{14})-\d+-0*(\d+)-(\d{4})/i);
      if (realMatch) {
        return {
          cnpj: realMatch[1],
          ano: realMatch[3],
          sequencial: String(Number(realMatch[2]))
        };
      }
    }

    return null;
  }

  /**
   * Busca ao vivo na API pública do PNCP (CORS liberado) os arquivos oficiais (Edital PDF, TR, anexos),
   * os itens/lotes da licitação e os metadados jurídicos da compra.
   */
  static async fetchOpportunityOfficialDetails(opportunity, { forceRefresh = false } = {}) {
    const coords = this.parsePncpCoordinates(opportunity);
    if (!coords) {
      return {
        available: false,
        coords: null,
        attachments: [],
        items: [],
        officialMeta: null,
        fetchedAt: new Date().toISOString()
      };
    }

    const cacheKey = `${coords.cnpj}/${coords.ano}/${coords.sequencial}`;
    const cached = OFFICIAL_DETAILS_CACHE.get(cacheKey);
    if (!forceRefresh && cached && (Date.now() - cached.ts) < OFFICIAL_DETAILS_TTL_MS) {
      return cached.data;
    }

    const fetchJsonWithTimeout = async (url, timeoutMs = 12000) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const resp = await fetch(url, {
          method: 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' }
        });
        clearTimeout(timer);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        return await resp.json();
      } catch (err) {
        clearTimeout(timer);
        throw err;
      }
    };

    const basePath = `/orgaos/${coords.cnpj}/compras/${coords.ano}/${coords.sequencial}`;
    const arquivosUrl = `${PNCP_PUBLIC_API_BASE}${basePath}/arquivos`;
    const itensUrl = `${PNCP_PUBLIC_API_BASE}${basePath}/itens?pagina=1&tamanhoPagina=50`;
    const consultaUrl = `${PNCP_DIRECT_BASE}${basePath}`;

    const [arquivosRes, itensRes, consultaRes] = await Promise.allSettled([
      fetchJsonWithTimeout(arquivosUrl),
      fetchJsonWithTimeout(itensUrl),
      fetchJsonWithTimeout(consultaUrl)
    ]);

    const docPriority = (typeName = '', title = '') => {
      const t = `${typeName} ${title}`.toLowerCase();
      if (t.includes('edital')) return 1;
      if (t.includes('termo de refer') || t.includes('projeto b')) return 2;
      if (t.includes('estudo t') || t.includes('etp')) return 3;
      if (t.includes('planilha') || t.includes('orçament') || t.includes('orcament')) return 4;
      return 5;
    };

    const formatBrDateTime = (iso) => {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleDateString('pt-BR');
    };

    const formatCurrency = (val) => {
      const num = Number(val);
      if (!Number.isFinite(num) || num <= 0) return null;
      return `R$ ${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    };

    const rawAttachments = arquivosRes.status === 'fulfilled' && Array.isArray(arquivosRes.value)
      ? arquivosRes.value
      : [];

    const attachments = rawAttachments
      .filter((doc) => doc && doc.statusAtivo !== false)
      .map((doc) => {
        const seqDoc = doc.sequencialDocumento || doc.id || 1;
        const downloadUrl =
          doc.url ||
          doc.uri ||
          `${PNCP_PUBLIC_API_BASE}${basePath}/arquivos/${seqDoc}`;
        const typeName = doc.tipoDocumentoNome || doc.tipoDocumentoDescricao || 'Documento Oficial';
        return {
          id: `${cacheKey}-doc-${seqDoc}`,
          sequencialDocumento: seqDoc,
          title: (doc.titulo || `${typeName} #${seqDoc}`).trim(),
          typeName,
          publishedAt: formatBrDateTime(doc.dataPublicacaoPncp),
          downloadUrl
        };
      })
      .sort((a, b) => docPriority(a.typeName, a.title) - docPriority(b.typeName, b.title));

    const rawItems = itensRes.status === 'fulfilled' && Array.isArray(itensRes.value)
      ? itensRes.value
      : [];

    const items = rawItems
      .filter(Boolean)
      .map((item) => {
        const sigiloso = Boolean(item.orcamentoSigiloso);
        const unitVal = Number(item.valorUnitarioEstimado);
        const totalVal = Number(item.valorTotal);
        return {
          numeroItem: item.numeroItem ?? '-',
          descricao: (item.descricao || 'Item sem descrição').trim(),
          materialOuServico: item.materialOuServicoNome || (item.materialOuServico === 'S' ? 'Serviço' : 'Material'),
          quantidade: Number.isFinite(Number(item.quantidade)) ? Number(item.quantidade) : null,
          unidadeMedida: item.unidadeMedida || 'UN',
          valorUnitario: !sigiloso && Number.isFinite(unitVal) && unitVal > 0 ? unitVal : null,
          valorTotal: !sigiloso && Number.isFinite(totalVal) && totalVal > 0 ? totalVal : null,
          valorUnitarioFormatted: !sigiloso ? formatCurrency(unitVal) : null,
          valorTotalFormatted: !sigiloso ? formatCurrency(totalVal) : null,
          sigiloso
        };
      })
      .sort((a, b) => Number(a.numeroItem) - Number(b.numeroItem));

    const sumItemsValue = items.reduce((acc, it) => acc + (it.valorTotal || 0), 0);
    const hasSecretBudget = items.some((it) => it.sigiloso);

    const rawMeta = consultaRes.status === 'fulfilled' && consultaRes.value && typeof consultaRes.value === 'object'
      ? consultaRes.value
      : null;

    const officialTotalNumber =
      (rawMeta && Number(rawMeta.valorTotalEstimado) > 0 ? Number(rawMeta.valorTotalEstimado) : null) ||
      (sumItemsValue > 0 ? sumItemsValue : null);

    const officialMeta = {
      amparoLegal: rawMeta?.amparoLegal?.nome
        ? `${rawMeta.amparoLegal.nome}${rawMeta.amparoLegal.descricao ? ` — ${rawMeta.amparoLegal.descricao}` : ''}`
        : null,
      informacaoComplementar: (rawMeta?.informacaoComplementar || '').trim() || null,
      dataAbertura: formatBrDateTime(rawMeta?.dataAberturaProposta),
      dataEncerramento: formatBrDateTime(rawMeta?.dataEncerramentoProposta),
      valorTotalEstimado: officialTotalNumber,
      valorTotalEstimadoFormatted: formatCurrency(officialTotalNumber),
      hasSecretBudget,
      pncpPageUrl: `https://pncp.gov.br/app/editais/${coords.cnpj}/${coords.ano}/${coords.sequencial}`,
      linkSistemaOrigem: rawMeta?.linkSistemaOrigem || rawMeta?.linkProcessoEletronico || null
    };

    const allFailed =
      arquivosRes.status === 'rejected' &&
      itensRes.status === 'rejected' &&
      consultaRes.status === 'rejected';

    const result = {
      available: true,
      allFailed,
      coords,
      attachments,
      items,
      officialMeta,
      fetchedAt: new Date().toISOString()
    };

    if (!allFailed) {
      OFFICIAL_DETAILS_CACHE.set(cacheKey, { ts: Date.now(), data: result });
    }

    return result;
  }

  static importOpportunityToVellia(oppData) {
    return OpportunityService.createManual(oppData);
  }
}
