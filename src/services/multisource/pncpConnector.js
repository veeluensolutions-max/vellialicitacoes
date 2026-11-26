/**
 * VELLIA LICITAÇÕES — CONECTOR OFICIAL DA API DO PNCP (100% DADOS REAIS)
 * Sem dados fictícios ou mocks.
 */

import { PNCP_BREAKER } from './circuitBreaker.js';
import { PncpService } from '../pncp/pncpService.js';

// Zero dados fictícios
export const MOCK_PNCP_RECORDS = [];

export class PNCPConnector {
  static async checkHealth() {
    const startTime = Date.now();
    try {
      if (!PNCP_BREAKER.canRequest()) {
        return {
          status: 'DEGRADED',
          message: 'Circuit Breaker do PNCP ativo devido a falhas prévias.',
          latencyMs: 0,
          timestamp: new Date().toISOString()
        };
      }

      await PncpService.searchRealOpenEditaisByQuery('ambiental', { pagina: 1, tamPagina: 1 });
      const latency = Date.now() - startTime;
      PNCP_BREAKER.recordSuccess();

      return {
        status: 'ONLINE',
        message: 'API Oficial do PNCP respondendo em tempo real.',
        latencyMs: latency,
        version: 'v2.0.0-pncp-realtime',
        timestamp: new Date().toISOString()
      };
    } catch (err) {
      PNCP_BREAKER.recordFailure(err);
      return {
        status: 'OFFLINE',
        message: `Falha de conexão com a API do PNCP: ${err.message}`,
        latencyMs: Date.now() - startTime,
        timestamp: new Date().toISOString()
      };
    }
  }

  /**
   * Busca editais reais abertos no PNCP alinhados aos serviços das 2 empresas
   */
  static async fetchOpportunities({
    uf = null,
    page = 1,
    pageSize = 100
  } = {}) {
    if (!PNCP_BREAKER.canRequest()) {
      throw new Error('PNCPConnector: Requisição em pausa temporária.');
    }

    try {
      const realItems = await PncpService.sweepCompanyServicesRealTime({ maxPerQuery: 6 });

      let records = realItems.map(item => ({
        idPncp: item.idPncp || item.id,
        numeroContratacao: item.number,
        anoContratacao: new Date().getFullYear(),
        numeroProcesso: item.number,
        portal: item.portal || 'PNCP',
        isMunicipal: Boolean(item.isMunicipal),
        isSaneamento: Boolean(item.isSaneamento),
        pncpUrl: item.pncpUrl || item.url,
        orgaoEntidade: {
          razaoSocial: item.client,
          cnpj: item.clientCnpj || '',
          esferaId: item.esfera || (item.isMunicipal ? 'M' : 'E'),
          poderId: 'E'
        },
        unidadeOrgao: {
          nomeUnidade: item.client,
          codigoUnidade: 'PNCP'
        },
        objetoContratacao: item.object,
        informacaoComplementar: item.description,
        modalidadeNome: item.modality,
        modoDisputaNome: item.disputeMode || 'Aberto',
        criterioJulgamentoNome: item.judgmentCriteria || 'Menor Preço',
        amparoLegal: { nome: item.legalFramework || 'Lei 14.133/2021' },
        situacaoCompraNome: item.situation,
        dataPublicacaoPncp: item.publishDate || new Date().toLocaleDateString('pt-BR'),
        dataFimRecebimentoPropostas: item.endDate,
        valorTotalEstimado: item.estimatedValueNumber ?? item.estimatedValue ?? null,
        unidadeFederativa: {
          sigla: item.state || 'BR',
          nome: item.state || 'Brasil'
        },
        municipio: {
          nome: item.city || 'Nacional'
        },
        srp: Boolean(item.srp),
        linkSistemaOrigem: item.url,
        itens: []
      }));

      if (uf && uf !== 'ALL' && uf !== 'BR') {
        records = records.filter(r => r.unidadeFederativa?.sigla === uf);
      }

      const totalRecords = records.length;
      const totalPages = Math.ceil(totalRecords / pageSize) || 1;
      const startIndex = (page - 1) * pageSize;
      const paginatedRecords = records.slice(startIndex, startIndex + pageSize);

      PNCP_BREAKER.recordSuccess();

      return {
        success: true,
        source: 'PNCP',
        page,
        pageSize,
        totalRecords,
        totalPages,
        data: paginatedRecords,
        fetchedAt: new Date().toISOString()
      };
    } catch (err) {
      PNCP_BREAKER.recordFailure(err);
      throw new Error(`PNCPConnector: Falha ao consultar API oficial do PNCP: ${err.message}`);
    }
  }

  static async getPreviewRecords() {
    const res = await this.fetchOpportunities({ page: 1, pageSize: 10 });
    return res.data;
  }
}
