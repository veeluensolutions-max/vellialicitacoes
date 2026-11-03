/**
 * VELLIA LICITAÇÕES - SOURCE REPOSITORY (PORTAIS CONECTADOS & PREFEITURAS DO BRASIL)
 * Gerencia os portais nacionais, estatais, plataformas municipais e sites de prefeituras conectados ao Vellia.
 */

import { EventBus } from './eventBus.js';

const SOURCES_STORAGE_KEY = 'vellia_sources_db_v3_municipal';
const OLD_SOURCES_KEYS = ['vellia_sources_db_v1', 'vellia_sources_db_v2'];

export const DEFAULT_CONNECTED_PORTALS = [
  {
    id: 'source-prefeituras-br',
    name: 'Rede Nacional de Prefeituras & SAAEs do Brasil',
    shortName: 'Prefeituras & SAAEs (Brasil)',
    category: 'PREFEITURA',
    type: 'Portais de Prefeituras, Secretarias Municipais e Autarquias de Água/Esgoto (SAAE/SANEAR/DMAE)',
    status: 'Conectado',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BR',
    city: 'Todos os 5.570 Municípios',
    esfera: 'M',
    searchFilter: 'MUNICIPIO',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Conexão direta com editais de serviços publicados por Prefeituras Municipais, Secretarias de Meio Ambiente/Obras e Serviços Autônomos de Água e Esgoto em todo o Brasil.'
  },
  {
    id: 'source-portal-compras-publicas',
    name: 'Portal de Compras Públicas (Rede de Prefeituras)',
    shortName: 'Portal de Compras Públicas',
    category: 'PLATAFORMA_MUNICIPAL',
    type: 'Plataforma Oficial de Licitações Municipais (+2.500 Prefeituras)',
    status: 'Conectado',
    baseUrl: 'https://www.portaldecompraspublicas.com.br',
    uf: 'BR',
    city: 'Prefeituras Conveniadas (27 UFs)',
    esfera: 'M',
    searchFilter: 'prefeitura tratamento de efluentes',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Principal plataforma utilizada por prefeituras brasileiras para pregões eletrônicos de engenharia, operação de ETE/ETA e monitoramento ambiental.'
  },
  {
    id: 'source-bll-compras',
    name: 'BLL Compras — Bolsa de Licitações (Prefeituras)',
    shortName: 'BLL Compras (Prefeituras)',
    category: 'PLATAFORMA_MUNICIPAL',
    type: 'Sistema de Pregão Eletrônico Municipal',
    status: 'Conectado',
    baseUrl: 'https://bll.org.br',
    uf: 'BR',
    city: 'Prefeituras Sul, Sudeste, Centro-Oeste e Nordeste',
    esfera: 'M',
    searchFilter: 'prefeitura monitoramento ambiental',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Conector ativo para editais de prefeituras e autarquias municipais que realizam pregões eletrônicos pela BLL Compras.'
  },
  {
    id: 'source-licitanet-bnc',
    name: 'Licitanet & BNC — Bolsa Nacional de Compras (Prefeituras)',
    shortName: 'Licitanet / BNC Municipal',
    category: 'PLATAFORMA_MUNICIPAL',
    type: 'Plataformas de Licitações de Prefeituras e Consórcios Intermunicipais',
    status: 'Conectado',
    baseUrl: 'https://licitanet.com.br',
    uf: 'BR',
    city: 'Prefeituras Nordeste, MG, SP, GO e BA',
    esfera: 'M',
    searchFilter: 'prefeitura licenciamento ambiental',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Integração com editais publicados por prefeituras e consórcios públicos municipais via Licitanet e Bolsa Nacional de Compras (BNC).'
  },
  {
    id: 'source-licitacoes-e-bb',
    name: 'Licitações-e (Banco do Brasil — Prefeituras & Saneamento)',
    shortName: 'Licitações-e (BB)',
    category: 'PLATAFORMA_MUNICIPAL',
    type: 'Sistema Eletrônico de Licitações do Banco do Brasil',
    status: 'Conectado',
    baseUrl: 'https://www.licitacoes-e.com.br',
    uf: 'BR',
    city: 'Capitais, Grandes Prefeituras e Companhias de Saneamento',
    esfera: 'ALL',
    searchFilter: 'estacao de tratamento de esgoto',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Monitora licitações de grandes prefeituras, capitais e companhias estaduais/municipais de água e saneamento (EMBASA, COMPESA, SABESP, SANEPAR, CESAN).'
  },
  {
    id: 'source-polos-municipais',
    name: 'Prefeituras de Polos Industriais & Portuários (PE, BA, RJ, SP, ES, RS)',
    shortName: 'Prefeituras Polos Industriais',
    category: 'PREFEITURA',
    type: 'Prefeituras de Ipojuca, Recife, Camaçari, Macaé, Santos, Serra e Canoas',
    status: 'Conectado',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BR',
    city: 'Ipojuca/Recife (PE), Camaçari (BA), Macaé (RJ), Serra (ES), Santos (SP)',
    esfera: 'M',
    searchFilter: 'prefeitura estacao de tratamento de esgoto',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: false,
    description: 'Monitoramento dedicado às prefeituras de municípios com forte atividade industrial, portuária e ambiental.'
  },
  {
    id: 'source-pncp',
    name: 'PNCP — Portal Nacional de Contratações Públicas',
    shortName: 'PNCP Nacional',
    category: 'NACIONAL',
    type: 'API Oficial Nacional (União, Estados e Municípios — Lei 14.133/2021)',
    status: 'Conectado',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BR',
    city: 'Nacional (27 UFs)',
    esfera: 'ALL',
    searchFilter: '',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Base centralizadora oficial de todos os editais publicados por órgãos públicos federais, estaduais e prefeituras municipais.'
  },
  {
    id: 'source-comprasgov',
    name: 'Compras.gov.br (Governo Federal & Prefeituras Aderentes)',
    shortName: 'Compras.gov.br',
    category: 'FEDERAL',
    type: 'Portal de Compras do Governo Federal e Municípios Conveniados',
    status: 'Conectado',
    baseUrl: 'https://www.gov.br/compras/pt-br',
    uf: 'BR',
    city: 'Nacional',
    esfera: 'F',
    searchFilter: 'comprasnet',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Pregões eletrônicos e contratações diretas de órgãos federais, autarquias e prefeituras que operam no Compras.gov.br.'
  },
  {
    id: 'source-petronect',
    name: 'Petronect (Petrobras & Transpetro)',
    shortName: 'Petronect',
    category: 'ESTATAL',
    type: 'Portal Corporativo Estatal (Grupo Petrobras)',
    status: 'Conectado',
    baseUrl: 'https://www.petronect.com.br/portalpublico',
    uf: 'BR',
    city: 'Refinarias, Terminais e Unidades Operacionais',
    esfera: 'E',
    searchFilter: 'Petrobras',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Licitações eletrônicas (Lei 13.303) da Petrobras, Transpetro e subsidiárias para engenharia, NR-13, ETE e meio ambiente.'
  }
];

export const QUICK_PREFEITURA_SUGGESTIONS = [
  {
    name: 'Prefeituras de Pernambuco (Recife, Ipojuca, Jaboatão, Caruaru, Petrolina)',
    shortName: 'Prefeituras de PE',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — Pernambuco',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'PE',
    city: 'Municípios de Pernambuco',
    esfera: 'M',
    searchFilter: 'municipio PE ambiental',
    description: 'Monitoramento de licitações das prefeituras de Pernambuco para engenharia, ETE/ETA, NR-13 e meio ambiente.'
  },
  {
    name: 'Prefeituras da Bahia (Salvador, Camaçari, Feira de Santana, Candeias)',
    shortName: 'Prefeituras da BA',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — Bahia',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BA',
    city: 'Municípios da Bahia',
    esfera: 'M',
    searchFilter: 'municipio BA efluentes',
    description: 'Monitoramento de editais das prefeituras e SAAEs da Bahia.'
  },
  {
    name: 'Prefeituras de São Paulo (Capital, ABC, Santos, Campinas, Interior)',
    shortName: 'Prefeituras de SP',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — São Paulo',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'SP',
    city: 'Municípios de São Paulo',
    esfera: 'M',
    searchFilter: 'municipio SP tratamento',
    description: 'Monitoramento de editais das prefeituras e autarquias municipais do Estado de São Paulo.'
  },
  {
    name: 'Prefeituras de Minas Gerais (BH, Betim, Contagem, Uberlândia, Juiz de Fora)',
    shortName: 'Prefeituras de MG',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — Minas Gerais',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'MG',
    city: 'Municípios de Minas Gerais',
    esfera: 'M',
    searchFilter: 'municipio MG ambiental',
    description: 'Monitoramento de editais das prefeituras e SAAEs de Minas Gerais.'
  },
  {
    name: 'Prefeituras do Rio de Janeiro & Espírito Santo (Macaé, Duque de Caxias, Serra, Vitória)',
    shortName: 'Prefeituras RJ & ES',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — RJ e ES',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BR',
    city: 'Municípios de RJ e ES',
    esfera: 'M',
    searchFilter: 'municipio Serra efluentes',
    description: 'Monitoramento de editais municipais nos polos industriais e portuários do RJ e ES.'
  },
  {
    name: 'Prefeituras do Sul (PR, SC, RS — Curitiba, Joinville, Capivari, Canoas)',
    shortName: 'Prefeituras Região Sul',
    category: 'PREFEITURA',
    type: 'Portais de Licitações Municipais — PR, SC e RS',
    baseUrl: 'https://pncp.gov.br/app/editais',
    uf: 'BR',
    city: 'Municípios do PR, SC e RS',
    esfera: 'M',
    searchFilter: 'municipio SC efluentes',
    description: 'Monitoramento de editais das prefeituras e autarquias municipais da Região Sul.'
  }
];

export class SourceRepository {
  constructor() {
    this.sources = this.init();
  }

  init() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        for (const oldKey of OLD_SOURCES_KEYS) {
          try {
            window.localStorage.removeItem(oldKey);
          } catch {}
        }
        const stored = window.localStorage.getItem(SOURCES_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed;
          }
        }
      }
    } catch (e) {
      console.warn('Erro ao carregar fontes:', e);
    }

    this.save(DEFAULT_CONNECTED_PORTALS);
    return [...DEFAULT_CONNECTED_PORTALS];
  }

  save(data) {
    try {
      this.sources = data;
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(SOURCES_STORAGE_KEY, JSON.stringify(data));
      }
      EventBus.emit('vellia-sources-updated', { sources: this.sources });
    } catch (e) {
      console.warn('Erro ao salvar fontes:', e);
    }
  }

  getAll() {
    return [...this.sources];
  }

  getActive() {
    return this.sources.filter(s => s.isActive !== false);
  }

  getById(id) {
    return this.sources.find(s => s.id === id || s.name.toLowerCase() === String(id).toLowerCase()) || null;
  }

  addSource(newPortal) {
    const id = newPortal.id || `source-custom-${Date.now()}`;
    const entry = {
      id,
      name: (newPortal.name || 'Novo Portal Municipal').trim(),
      shortName: (newPortal.shortName || newPortal.name || 'Prefeitura').trim(),
      category: newPortal.category || 'PREFEITURA',
      type: newPortal.type || 'Portal de Licitações de Prefeitura Municipal',
      status: 'Conectado',
      baseUrl: (newPortal.baseUrl || 'https://pncp.gov.br/app/editais').trim(),
      uf: (newPortal.uf || 'BR').toUpperCase(),
      city: (newPortal.city || 'Município').trim(),
      cnpj: (newPortal.cnpj || '').replace(/\D/g, ''),
      esfera: newPortal.esfera || 'M',
      searchFilter: (newPortal.searchFilter || newPortal.city || newPortal.name || '').trim(),
      lastSync: 'Conectado agora',
      lastSuccess: new Date().toISOString(),
      isActive: true,
      isCore: false,
      description: newPortal.description || `Integração direta para busca de editais de serviços em ${newPortal.city || newPortal.name}.`
    };

    this.sources.push(entry);
    this.save(this.sources);
    return entry;
  }

  update(id, updatedFields) {
    const idx = this.sources.findIndex(s => s.id === id);
    if (idx === -1) return null;
    this.sources[idx] = { ...this.sources[idx], ...updatedFields };
    this.save(this.sources);
    return this.sources[idx];
  }

  toggleActive(id) {
    const idx = this.sources.findIndex(s => s.id === id);
    if (idx === -1) return null;
    const nextActive = !this.sources[idx].isActive;
    this.sources[idx] = {
      ...this.sources[idx],
      isActive: nextActive,
      status: nextActive ? 'Conectado' : 'Pausado'
    };
    this.save(this.sources);
    return this.sources[idx];
  }

  removeSource(id) {
    const target = this.getById(id);
    if (!target || target.isCore) return false;
    this.sources = this.sources.filter(s => s.id !== id);
    this.save(this.sources);
    return true;
  }
}

export const sourceRepository = new SourceRepository();
