/**
 * VELLIA LICITAÇÕES - SOURCE REPOSITORY (PORTAIS CONECTADOS, COMPANHIAS DE SANEAMENTO & PREFEITURAS)
 * Gerencia os portais nacionais, companhias estaduais de saneamento, plataformas municipais e prefeituras.
 */

import { EventBus } from './eventBus.js';
import { supabaseClient } from './cloud/supabaseClient.js';
import { recordAuditEvent } from './auditTrailCloudService.js';

const SOURCES_STORAGE_KEY = 'vellia_sources_db_v4_saneamento';
const OLD_SOURCES_KEYS = ['vellia_sources_db_v1', 'vellia_sources_db_v2', 'vellia_sources_db_v3_municipal'];

export const DEFAULT_CONNECTED_PORTALS = [
  // --- GRUPO 1: COMPANHIAS ESTADUAIS DE SANEAMENTO (ETE / ETA / ANÁLISES / ENGENHARIA) ---
  {
    id: 'source-saneamento-nordeste',
    name: 'COMPESA (PE) & EMBASA (BA) — Companhias de Saneamento',
    shortName: 'COMPESA & EMBASA',
    category: 'SANEAMENTO',
    type: 'Companhias Estaduais de Água, Esgoto e ETE/ETA (PE & BA)',
    status: 'Conectado',
    baseUrl: 'https://servicos.compesa.com.br/licitacoes/',
    uf: 'PE',
    city: 'Pernambuco (COMPESA) & Bahia (EMBASA)',
    esfera: 'E',
    searchFilter: 'companhia de saneamento',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Monitora licitações de operação e manutenção de ETE/ETA, elevatórias, análises ambientais e obras de saneamento na COMPESA e EMBASA.'
  },
  {
    id: 'source-saneamento-cagece-caern',
    name: 'CAGECE (CE), CAERN (RN), CAGEPA (PB), CASAL (AL) & DESO (SE)',
    shortName: 'Saneamento Nordeste (CAGECE/CAERN)',
    category: 'SANEAMENTO',
    type: 'Companhias Estaduais de Saneamento do Nordeste',
    status: 'Conectado',
    baseUrl: 'https://www.cagece.com.br',
    uf: 'CE',
    city: 'Ceará, Rio Grande do Norte, Paraíba, Alagoas e Sergipe',
    esfera: 'E',
    searchFilter: 'CAGECE',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Captura editais de tratamento de água/esgoto, manutenção eletromecânica e controle ambiental nas estatais de saneamento do Nordeste.'
  },
  {
    id: 'source-saneamento-sudeste',
    name: 'SABESP (SP), COPASA (MG), CESAN (ES) & CEDAE (RJ)',
    shortName: 'SABESP / COPASA / CESAN',
    category: 'SANEAMENTO',
    type: 'Companhias Estaduais de Saneamento do Sudeste',
    status: 'Conectado',
    baseUrl: 'https://www.cesan.com.br',
    uf: 'SP',
    city: 'São Paulo, Minas Gerais, Espírito Santo e Rio de Janeiro',
    esfera: 'E',
    searchFilter: 'CESAN',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Monitoramento ativo das grandes companhias de saneamento do Sudeste (SABESP, COPASA, CESAN, CESAMA e CEDAE).'
  },
  {
    id: 'source-saneamento-sul-centro',
    name: 'SANEPAR (PR), CASAN (SC), CORSAN (RS), SANEAGO (GO) & CAESB (DF)',
    shortName: 'SANEPAR / CASAN / CAESB',
    category: 'SANEAMENTO',
    type: 'Companhias Estaduais de Saneamento do Sul e Centro-Oeste',
    status: 'Conectado',
    baseUrl: 'https://licitacoes.sanepar.com.br',
    uf: 'PR',
    city: 'Paraná, Santa Catarina, Rio Grande do Sul, Goiás e DF',
    esfera: 'E',
    searchFilter: 'CASAN',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Integração direta com editais da SANEPAR, CASAN, CORSAN, SANEAGO e CAESB para engenharia sanitária, ETE/ETA, resíduos e efluentes.'
  },

  // --- GRUPO 2: PREFEITURAS, SAAEs E PLATAFORMAS MUNICIPAIS ---
  {
    id: 'source-prefeituras-br',
    name: 'Rede Nacional de Prefeituras & SAAEs do Brasil',
    shortName: 'Prefeituras & SAAEs (Brasil)',
    category: 'PREFEITURA',
    type: 'Portais de Prefeituras, Secretarias Municipais e Autarquias (SAAE/SANEAR/DMAE)',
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
    description: 'Conexão direta com editais de serviços publicados por Prefeituras Municipais e Serviços Autônomos de Água e Esgoto (SAAE) em todo o Brasil.'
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
    name: 'BLL Compras & Licitanet / BNC (Bolsas de Licitações Municipais)',
    shortName: 'BLL / Licitanet / BNC',
    category: 'PLATAFORMA_MUNICIPAL',
    type: 'Sistemas de Pregão Eletrônico Municipal',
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
    description: 'Conector ativo para editais de prefeituras e autarquias municipais que realizam pregões eletrônicos pela BLL Compras, Licitanet e BNC.'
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
    city: 'Capitais, Grandes Prefeituras e Companhias Estaduais',
    esfera: 'ALL',
    searchFilter: 'estacao de tratamento de esgoto',
    lastSync: 'Sincronizado em tempo real',
    lastSuccess: new Date().toISOString(),
    isActive: true,
    isCore: true,
    description: 'Monitora licitações de grandes prefeituras, capitais e companhias estaduais/municipais de saneamento que operam pelo Banco do Brasil.'
  },

  // --- GRUPO 3: PORTAIS NACIONAIS E ESTATAIS ---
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

  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) return { synced: false, count: this.sources.length };
    try {
      const remotePortals = await supabaseClient.fetchConnectedPortals();
      if (Array.isArray(remotePortals) && remotePortals.length > 0) {
        const mergedMap = new Map();
        // Garante conectores core como base e sobrescreve/mescla com o estado oficial da nuvem
        for (const core of DEFAULT_CONNECTED_PORTALS) {
          mergedMap.set(core.id, core);
        }
        for (const remote of remotePortals) {
          mergedMap.set(remote.id, remote);
        }
        const mergedList = Array.from(mergedMap.values());
        this.save(mergedList);
        return { synced: true, direction: 'pull', count: mergedList.length };
      }

      // Tabela ainda vazia na nuvem: envia a lista inicial de portais
      await supabaseClient.bulkUpsertConnectedPortals(this.sources);
      return { synced: true, direction: 'seed', count: this.sources.length };
    } catch (err) {
      console.warn('[SourceRepository] Falha suave ao sincronizar portais com Supabase:', err.message);
      return { synced: false, error: err.message, count: this.sources.length };
    }
  }

  /**
   * Aplica evento WebSocket Realtime recebido da tabela public.connected_portals (sem eco para nuvem)
   */
  applyRealtimeChange(eventType, record, oldRecord) {
    if (eventType === 'DELETE' && oldRecord?.id) {
      this.sources = this.sources.filter((s) => s.id !== oldRecord.id);
      this.save([...this.sources]);
      return;
    }
    if ((eventType === 'INSERT' || eventType === 'UPDATE') && record) {
      const mapped = supabaseClient.mapPortalFromDb(record);
      if (!mapped?.id) return;
      const idx = this.sources.findIndex((s) => s.id === mapped.id);
      if (idx >= 0) {
        this.sources[idx] = mapped;
      } else {
        this.sources.push(mapped);
      }
      this.save([...this.sources]);
    }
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
    supabaseClient.upsertConnectedPortal(entry).catch((err) => {
      console.warn('[SourceRepository] Falha ao gravar portal na nuvem:', err.message);
    });
    recordAuditEvent({
      module: 'PORTAIS_CONECTADOS',
      action: 'ADICIONAR_PORTAL',
      object: `${entry.name} (${entry.uf})`,
      diffAfter: { category: entry.category, uf: entry.uf, baseUrl: entry.baseUrl },
      result: 'SUCESSO'
    });
    return entry;
  }

  update(id, updatedFields) {
    const idx = this.sources.findIndex(s => s.id === id);
    if (idx === -1) return null;
    this.sources[idx] = { ...this.sources[idx], ...updatedFields };
    this.save(this.sources);
    supabaseClient.upsertConnectedPortal(this.sources[idx]).catch(() => {});
    return this.sources[idx];
  }

  toggleActive(id) {
    const idx = this.sources.findIndex(s => s.id === id);
    if (idx === -1) return null;
    const prevActive = this.sources[idx].isActive !== false;
    const nextActive = !prevActive;
    this.sources[idx] = {
      ...this.sources[idx],
      isActive: nextActive,
      status: nextActive ? 'Conectado' : 'Pausado'
    };
    this.save(this.sources);
    supabaseClient.upsertConnectedPortal(this.sources[idx]).catch(() => {});
    recordAuditEvent({
      module: 'PORTAIS_CONECTADOS',
      action: 'ALTERAR_STATUS_PORTAL',
      object: this.sources[idx].name,
      diffBefore: { isActive: prevActive },
      diffAfter: { isActive: nextActive },
      result: 'SUCESSO'
    });
    return this.sources[idx];
  }

  removeSource(id) {
    const target = this.getById(id);
    if (!target || target.isCore) return false;
    this.sources = this.sources.filter(s => s.id !== id);
    this.save(this.sources);
    supabaseClient.deleteConnectedPortal(id).catch(() => {});
    recordAuditEvent({
      module: 'PORTAIS_CONECTADOS',
      action: 'REMOVER_PORTAL',
      object: target.name,
      diffBefore: { category: target.category, uf: target.uf },
      result: 'SUCESSO'
    });
    return true;
  }
}

export const sourceRepository = new SourceRepository();
