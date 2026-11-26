/**
 * VELLIA LICITAÇÕES - REPOSITÓRIO E SERVIÇO DE LICITAÇÕES ENCERRADAS / VENCIDAS
 * Histórico de editais reais com prazo de proposta expirado para inteligência competitiva e benchmark.
 * 100% dados reais da API PNCP / Compras.gov / Petronect.
 */

import { PncpService } from './pncp/pncpService.js';
import { OpportunityService } from './opportunityService.js';
import { analyzeOpportunityAdherence } from './semanticEngine.js';
import { OpportunityRepository } from './opportunityRepository.js';
import { EventBus } from './eventBus.js';

const EXPIRED_STORAGE_KEY = 'vellia_expired_opportunities_db_v1';

export const EXPIRED_SEARCH_TERMS = [
  'tratamento de efluentes',
  'estacao de tratamento de esgoto',
  'monitoramento ambiental',
  'licenciamento ambiental',
  'caldeira',
  'vasos de pressao',
  'qualidade do ar',
  'companhia de saneamento',
  'SAAE tratamento de agua'
];

export class ExpiredOpportunitiesService {
  /**
   * Obtém as licitações vencidas salvas no cache local (ordenadas pelas mais recentes)
   */
  static listAll() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const stored = window.localStorage.getItem(EXPIRED_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed)) {
            return parsed
              .filter(item => !OpportunityRepository.isDemoItem(item, { includeExpired: false }))
              .map(item => this.normalizeExpired(item))
              .sort((a, b) => (a.daysAgo ?? 9999) - (b.daysAgo ?? 9999));
          }
        }
      }
    } catch (e) {
      console.warn('[ExpiredOpportunitiesService] Erro ao carregar do localStorage:', e);
    }
    return [];
  }

  /**
   * Salva lista de licitações vencidas
   */
  static saveAll(list) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(EXPIRED_STORAGE_KEY, JSON.stringify(list));
      }
      EventBus.emit('vellia-expired-updated', { count: list.length, items: list });
    } catch (e) {
      console.warn('[ExpiredOpportunitiesService] Erro ao salvar:', e);
    }
  }

  /**
   * Normaliza um item vencido com cálculo exato de dias transcorridos
   */
  static normalizeExpired(item) {
    if (!item) return item;
    const endDate = OpportunityRepository.formatBrDate(item.endDate || item.data_encerramento || '');
    const publishDate = OpportunityRepository.formatBrDate(item.publishDate || item.data_publicacao || '');
    const realDays = OpportunityRepository.computeRealDaysLeft(endDate);

    const daysAgo = realDays !== null ? (realDays < 0 ? Math.abs(realDays) : 0) : null;

    return {
      ...item,
      endDate: endDate || item.endDate,
      publishDate: publishDate || item.publishDate,
      daysLeft: 0,
      daysAgo: daysAgo !== null ? daysAgo : 1,
      isExpired: true,
      situation: item.situation || 'Encerrada / Prazo Vencido'
    };
  }

  /**
   * Executa varredura em tempo real no PNCP por editais encerrados com status='encerrada'
   */
  static async sweepExpiredRealTime({ queries = EXPIRED_SEARCH_TERMS, maxPerQuery = 6 } = {}) {
    const existing = this.listAll();
    const existingIds = new Set(existing.map(e => e.idPncp || e.id || e.number));
    const newItems = [];

    for (const q of queries) {
      try {
        const items = await PncpService.searchRealOpenEditaisByQuery(q, {
          pagina: 1,
          tamPagina: maxPerQuery,
          status: 'encerrada'
        });

        for (const rawItem of items) {
          const mapped = PncpService.mapSearchItemToRawOpportunity(rawItem);
          if (!mapped) continue;

          // Garante que apenas editais realmente vencidos (data passada) ou com resultado encerrado entrem no arquivo
          const realDays = OpportunityRepository.computeRealDaysLeft(mapped.endDate);
          const isTrulyClosed = (realDays !== null && realDays < 0) || rawItem.tem_resultado === true;
          if (!isTrulyClosed) continue;

          const uniqueKey = mapped.idPncp || mapped.id;
          if (existingIds.has(uniqueKey)) continue;

          // Valida aderência com serviços Veeluen e Excelência Ambiental
          const analysis = analyzeOpportunityAdherence({
            title: mapped.title,
            object: mapped.object,
            description: mapped.description,
            location: mapped.location,
            daysLeft: 0
          });

          if (analysis.matchedKeywords && analysis.matchedKeywords.length > 0 && analysis.finalScore >= 38) {
            const enriched = OpportunityService.enrichOpportunity(mapped, mapped.portal || 'PNCP');
            if (enriched) {
              const normalizedExpired = this.normalizeExpired({
                ...enriched,
                situation: 'Encerrada / Prazo Vencido',
                canonicalStatus: 'Vencida'
              });
              existingIds.add(uniqueKey);
              newItems.push(normalizedExpired);
            }
          }
        }
        await new Promise(r => setTimeout(r, 200));
      } catch (err) {
        console.warn(`[ExpiredOpportunitiesService] Aviso ao buscar termo encerrado "${q}":`, err.message);
      }
    }

    if (newItems.length > 0) {
      const merged = [...newItems, ...existing];
      this.saveAll(merged);
    }

    return {
      added: newItems.length,
      total: existing.length + newItems.length,
      items: this.listAll()
    };
  }
}

