/**
 * VELLIA LICITAÇÕES V2 — SERVIÇO DE TAXONOMIA EDITÁVEL POR EMPRESA (FASE 3)
 * Implementa a Seção 8 da especificação V2:
 * - 11 categorias de serviço com termos, sinônimos, códigos CATMAT/CATSER e negativos contextuais.
 * - Atribuição inicial transparente:
 *     * Excelência Ambiental: Emissões atmosféricas, Qualidade do ar, Dispersão, Ruído
 *     * Veeluen Solutions: Saneamento (ETE/ETA/Efluentes), Redes de esgoto
 *     * Configuráveis para ambas (sem presumir habilitação): NR-13, NR-20, Meio ambiente, Resíduos, Higiene ocupacional
 * - Pesos ajustáveis das 5 dimensões de pontuação (soma 100) por empresa.
 * - Persistência cloud-first em public.service_taxonomy com fallback local seguro (HTTP 404).
 */

import { supabaseClient } from '../cloud/supabaseClient.js';
import { EventBus } from '../eventBus.js';
import { recordAuditEvent, isAutomatedTestRuntime } from '../auditTrailCloudService.js';

const TAXONOMY_STORAGE_KEY = 'vellia_v2_service_taxonomy_v1';
const WEIGHTS_STORAGE_KEY = 'vellia_v2_company_weights_v1';

export const V2_TAXONOMY_UPDATED_EVENT = 'vellia-v2-taxonomy-updated';

export const V2_COMPANIES = Object.freeze({
  EXCELENCIA: { id: 'excelencia-ambiental', name: 'Excelência Ambiental' },
  VEELUEN: { id: 'veeluen-solutions', name: 'Veeluen Solutions' }
});

export const DEFAULT_DIMENSION_WEIGHTS = Object.freeze({
  aderencia_tecnica: 40,
  capacidade_habilitacao: 20,
  logistica: 15,
  economia: 15,
  prazo: 10
});

export const GLOBAL_CONTEXTUAL_NEGATIVES = Object.freeze([
  'aquisicao exclusiva de equipamento',
  'compra exclusiva de equipamento',
  'fornecimento de equipamento sem instalacao',
  'registro de precos para aquisicao de equipamentos',
  'aquisicao de material de expediente',
  'aquisicao de generos alimenticios',
  'fornecimento de refeicoes',
  'locacao de veiculos leves',
  'emissao de nota fiscal',
  'emissao de notas fiscais',
  'emissao de passagens aereas'
]);

export const CANONICAL_V2_TAXONOMY = Object.freeze([
  {
    id: 'srv-emissoes-atmosfericas',
    slug: 'emissoes-atmosfericas',
    name: 'Emissões atmosféricas',
    companyIds: ['excelencia-ambiental'],
    terms: [
      'emissoes atmosfericas',
      'emissao atmosferica',
      'amostragem isocinetica',
      'fontes fixas',
      'chamines'
    ],
    synonyms: [
      'gases de combustao',
      'material particulado',
      'opacidade',
      'ringelmann',
      'medicao de chamine',
      'monitoramento de emissoes',
      'monitoramento de chamine',
      'analise de gases de combustao'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'emissao de nota fiscal',
      'emissao de notas fiscais',
      'emissao de passagem',
      'emissao de boleto',
      'emissao de carteira',
      'emissao de certidao',
      'emissao de diploma',
      'emissao de laudo medico'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Excelência Ambiental; verificar acreditação ISO/IEC 17025.'
  },
  {
    id: 'srv-qualidade-ar',
    slug: 'qualidade-do-ar',
    name: 'Qualidade do ar',
    companyIds: ['excelencia-ambiental'],
    terms: [
      'qualidade do ar',
      'monitoramento atmosferico',
      'estacoes de ar',
      'monitoramento do ar'
    ],
    synonyms: [
      'particulas totais em suspensao',
      'mp10',
      'mp2,5',
      'mp2.5',
      'so2',
      'no2',
      'ar ambiente',
      'estacao de monitoramento da qualidade do ar',
      'pts atmosferico'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'ar condicionado',
      'climatizacao',
      'manutencao de split',
      'aquisicao de purificador de ar',
      'limpeza de dutos de ar condicionado',
      'qualidade do ar interior de escritorio'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Excelência Ambiental.'
  },
  {
    id: 'srv-dispersao',
    slug: 'dispersao-atmosferica',
    name: 'Dispersão atmosférica',
    companyIds: ['excelencia-ambiental'],
    terms: [
      'aermod',
      'dispersao atmosferica',
      'modelagem de poluentes',
      'inventario de emissoes'
    ],
    synonyms: [
      'pluma atmosferica',
      'modelagem atmosferica',
      'estudo de dispersao',
      'inventario de gases de efeito estufa',
      'calpuff'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'dispersao de sementes',
      'dispersao escolar',
      'dispersao de medicamentos'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Excelência Ambiental.'
  },
  {
    id: 'srv-ruido',
    slug: 'ruido-ambiental',
    name: 'Ruído ambiental',
    companyIds: ['excelencia-ambiental'],
    terms: [
      'ruido ambiental',
      'sonometria',
      'avaliacao acustica',
      'pressao sonora'
    ],
    synonyms: [
      'nbr 10151',
      'monitoramento de ruido',
      'mapa acustico',
      'laudo acustico',
      'medicao de ruido ambiental',
      'monitoramento acustico'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'protetor auricular',
      'aquisicao de decibelimetro',
      'compra de decibelimetro',
      'cancelamento de ruido',
      'fone com reducao de ruido',
      'ruido eletrico'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Excelência Ambiental.'
  },
  {
    id: 'srv-saneamento',
    slug: 'saneamento-ete-eta',
    name: 'Saneamento (ETE / ETA / Efluentes)',
    companyIds: ['veeluen-solutions'],
    terms: [
      'estacao de tratamento de esgoto',
      'estacao de tratamento de agua',
      'tratamento de efluentes',
      'operacao de ete',
      'operacao de eta'
    ],
    synonyms: [
      'etei',
      'tratamento de esgoto',
      'tratamento de agua',
      'efluentes industriais',
      'efluentes sanitarios',
      'manutencao de ete',
      'manutencao de eta',
      'operacao e manutencao de ete',
      'operacao e manutencao de eta',
      'sistema de tratamento de efluentes',
      'analise de efluentes'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'aquisicao de agua mineral',
      'fornecimento de garrafao de agua',
      'bebedouro',
      'saneamento de dados',
      'saneamento processual',
      'aquisicao de bomba submersivel'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Veeluen Solutions.'
  },
  {
    id: 'srv-redes-esgoto',
    slug: 'redes-de-esgoto',
    name: 'Redes de esgoto e hidrojateamento',
    companyIds: ['veeluen-solutions'],
    terms: [
      'redes de esgoto',
      'rede de esgoto',
      'hidrojateamento',
      'desobstrucao de rede',
      'limpeza de redes de esgoto'
    ],
    synonyms: [
      'succao a vacuo',
      'caminhao vacuo',
      'videoinspecao de tubulacao',
      'inspecao de tubulacao',
      'manutencao de rede coletora',
      'limpeza de fossa septica',
      'limpeza de galeria pluvial',
      'desobstrucao de tubulacoes'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'rede de computadores',
      'rede logica',
      'rede eletrica',
      'cabeamento estruturado',
      'rede wi-fi'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Atribuição inicial Veeluen Solutions.'
  },
  {
    id: 'srv-nr13',
    slug: 'nr13-caldeiras-vasos',
    name: 'NR-13 (Caldeiras, vasos e tanques)',
    companyIds: ['veeluen-solutions', 'excelencia-ambiental'],
    terms: [
      'nr-13',
      'nr 13',
      'vasos de pressao',
      'vaso de pressao',
      'inspecao de caldeiras',
      'inspecao de caldeira',
      'inspecao de integridade'
    ],
    synonyms: [
      'caldeiras',
      'tanques metalicos',
      'ensaio por ultrassom',
      'teste hidrostatico',
      'calibracao de valvula de seguranca',
      'prontuario nr-13',
      'inspecao periodica de vasos',
      'inspecao de vasos de pressao'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'aquisicao de caldeira nova',
      'compra de compressor',
      'fornecimento de autoclave',
      'devera atender a nr-13',
      'obrigacao generica de cumprir nr-13',
      'cumprir todas as normas regulamentadoras incluindo nr-13'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Ambas configuráveis conforme acervo técnico e ART real por CNPJ.'
  },
  {
    id: 'srv-nr20',
    slug: 'nr20-seguranca-processos',
    name: 'NR-20 (Segurança de processos e inflamáveis)',
    companyIds: ['excelencia-ambiental', 'veeluen-solutions'],
    terms: [
      'nr-20',
      'nr 20',
      'hazop',
      'classificacao de areas',
      'seguranca de processos'
    ],
    synonyms: [
      'analise de riscos de processos',
      'prontuario nr-20',
      'analise preliminar de perigos',
      'instalacoes com inflamaveis',
      'gestao de seguranca com inflamaveis'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'fornecimento de combustivel',
      'abastecimento de frota',
      'vale combustivel',
      'aquisicao de gasolina'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Ambas configuráveis conforme acervo técnico real.'
  },
  {
    id: 'srv-meio-ambiente',
    slug: 'meio-ambiente-licenciamento',
    name: 'Meio ambiente e licenciamento',
    companyIds: ['excelencia-ambiental', 'veeluen-solutions'],
    terms: [
      'licenciamento ambiental',
      'monitoramento ambiental',
      'condicionantes ambientais',
      'gestao ambiental'
    ],
    synonyms: [
      'automonitoramento ambiental',
      'estudo ambiental',
      'eia rima',
      'relatorio ambiental',
      'diagnostico ambiental',
      'consultoria ambiental',
      'auditoria ambiental'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'educacao ambiental escolar',
      'poda de arvore',
      'jardinagem',
      'paisagismo',
      'rocagem de canteiros'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Ambas configuráveis; verificar escopo e habilitação por CNPJ.'
  },
  {
    id: 'srv-residuos',
    slug: 'residuos-pgrs',
    name: 'Resíduos e PGRS',
    companyIds: ['excelencia-ambiental', 'veeluen-solutions'],
    terms: [
      'pgrs',
      'gerenciamento de residuos',
      'destinacao de residuos',
      'transporte de residuos'
    ],
    synonyms: [
      'plano de gerenciamento de residuos',
      'residuos industriais',
      'residuos perigosos',
      'residuos classe i',
      'destinacao de lodo de ete',
      'destinacao final de residuos'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'coleta de lixo domestico',
      'varricao de vias',
      'aquisicao de saco de lixo',
      'aquisicao de lixeira plastica'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Ambas configuráveis conforme licenças de operação e acervo.'
  },
  {
    id: 'srv-higiene-ocupacional',
    slug: 'higiene-ocupacional',
    name: 'Higiene ocupacional',
    companyIds: ['excelencia-ambiental', 'veeluen-solutions'],
    terms: [
      'higiene ocupacional',
      'agentes quimicos',
      'avaliacao ocupacional',
      'exposicao ocupacional'
    ],
    synonyms: [
      'ltcat',
      'avaliacao quantitativa de agentes',
      'dosimetria de ruido ocupacional',
      'laudo de insalubridade',
      'avaliacao de poeiras e fumos',
      'monitoramento de agentes quimicos'
    ],
    catmatCatserCodes: [],
    contextualNegatives: [
      'material de higiene pessoal',
      'papel higienico',
      'sabonete liquido',
      'aquisicao de epi',
      'kit de higiene'
    ],
    requiresCapabilityCheck: true,
    defaultWeight: 1,
    enabled: true,
    notes: 'Ambas configuráveis conforme equipe técnica habilitada.'
  }
]);

function cloneDefaultTaxonomy() {
  return CANONICAL_V2_TAXONOMY.map((s) => ({
    ...s,
    companyIds: [...s.companyIds],
    terms: [...s.terms],
    synonyms: [...s.synonyms],
    catmatCatserCodes: [...s.catmatCatserCodes],
    contextualNegatives: [...s.contextualNegatives]
  }));
}

function mapFromDb(row) {
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    companyIds: Array.isArray(row.company_ids) ? row.company_ids : [],
    terms: Array.isArray(row.terms) ? row.terms : [],
    synonyms: Array.isArray(row.synonyms) ? row.synonyms : [],
    catmatCatserCodes: Array.isArray(row.catmat_catser_codes) ? row.catmat_catser_codes : [],
    contextualNegatives: Array.isArray(row.contextual_negatives) ? row.contextual_negatives : [],
    requiresCapabilityCheck: row.requires_capability_check !== false,
    defaultWeight: Number(row.default_weight) || 1,
    enabled: row.enabled !== false,
    notes: row.notes || '',
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at || null
  };
}

function mapToDb(item) {
  return {
    id: String(item.id),
    slug: String(item.slug || item.id),
    name: String(item.name || '').trim(),
    company_ids: Array.isArray(item.companyIds) ? item.companyIds : [],
    terms: Array.isArray(item.terms) ? item.terms : [],
    synonyms: Array.isArray(item.synonyms) ? item.synonyms : [],
    catmat_catser_codes: Array.isArray(item.catmatCatserCodes) ? item.catmatCatserCodes : [],
    contextual_negatives: Array.isArray(item.contextualNegatives) ? item.contextualNegatives : [],
    requires_capability_check: item.requiresCapabilityCheck !== false,
    default_weight: Number(item.defaultWeight) || 1,
    enabled: item.enabled !== false,
    notes: item.notes || null,
    updated_by: item.updatedBy || null
  };
}

export function normalizeDimensionWeights(rawWeights = {}) {
  const merged = {
    aderencia_tecnica: Number(rawWeights.aderencia_tecnica ?? DEFAULT_DIMENSION_WEIGHTS.aderencia_tecnica),
    capacidade_habilitacao: Number(rawWeights.capacidade_habilitacao ?? DEFAULT_DIMENSION_WEIGHTS.capacidade_habilitacao),
    logistica: Number(rawWeights.logistica ?? DEFAULT_DIMENSION_WEIGHTS.logistica),
    economia: Number(rawWeights.economia ?? DEFAULT_DIMENSION_WEIGHTS.economia),
    prazo: Number(rawWeights.prazo ?? DEFAULT_DIMENSION_WEIGHTS.prazo)
  };
  const sum = Object.values(merged).reduce((acc, v) => acc + (Number.isFinite(v) && v > 0 ? v : 0), 0);
  if (sum <= 0) return { ...DEFAULT_DIMENSION_WEIGHTS };
  if (Math.abs(sum - 100) < 0.01) return merged;
  return {
    aderencia_tecnica: Number(((merged.aderencia_tecnica / sum) * 100).toFixed(2)),
    capacidade_habilitacao: Number(((merged.capacidade_habilitacao / sum) * 100).toFixed(2)),
    logistica: Number(((merged.logistica / sum) * 100).toFixed(2)),
    economia: Number(((merged.economia / sum) * 100).toFixed(2)),
    prazo: Number(((merged.prazo / sum) * 100).toFixed(2))
  };
}

export class TaxonomyService {
  constructor() {
    this.services = this.loadLocalServices();
    this.companyWeights = this.loadLocalWeights();
    this.cloudMode = 'local_fallback';
  }

  loadLocalServices() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(TAXONOMY_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch {}
    return cloneDefaultTaxonomy();
  }

  saveLocalServices() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(this.services));
      }
    } catch {}
  }

  loadLocalWeights() {
    const defaults = {
      'excelencia-ambiental': { ...DEFAULT_DIMENSION_WEIGHTS },
      'veeluen-solutions': { ...DEFAULT_DIMENSION_WEIGHTS }
    };
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(WEIGHTS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          return {
            'excelencia-ambiental': normalizeDimensionWeights(parsed?.['excelencia-ambiental']),
            'veeluen-solutions': normalizeDimensionWeights(parsed?.['veeluen-solutions'])
          };
        }
      }
    } catch {}
    return defaults;
  }

  saveLocalWeights() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(WEIGHTS_STORAGE_KEY, JSON.stringify(this.companyWeights));
      }
    } catch {}
  }

  listServices({ onlyEnabled = false, companyId = null } = {}) {
    return this.services
      .filter((s) => {
        if (onlyEnabled && s.enabled === false) return false;
        if (companyId && !s.companyIds.includes(companyId)) return false;
        return true;
      })
      .map((s) => ({
        ...s,
        companyIds: [...s.companyIds],
        terms: [...s.terms],
        synonyms: [...s.synonyms],
        catmatCatserCodes: [...s.catmatCatserCodes],
        contextualNegatives: [...s.contextualNegatives]
      }));
  }

  getCompanyWeights(companyId) {
    return {
      ...(this.companyWeights[companyId] || DEFAULT_DIMENSION_WEIGHTS)
    };
  }

  setCompanyWeights(companyId, weights, actor = null) {
    if (!['excelencia-ambiental', 'veeluen-solutions'].includes(companyId)) {
      throw new Error(`Empresa inválida: ${companyId}`);
    }
    const normalized = normalizeDimensionWeights(weights);
    this.companyWeights = {
      ...this.companyWeights,
      [companyId]: normalized
    };
    this.saveLocalWeights();
    EventBus.emit(V2_TAXONOMY_UPDATED_EVENT, { services: this.listServices(), companyWeights: this.companyWeights });

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Taxonomia & Qualificação V2',
        action: 'PESOS_ATUALIZADOS',
        object: companyId,
        diffAfter: normalized
      });
    }
    return normalized;
  }

  async updateService(id, patch = {}, actor = null) {
    const idx = this.services.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    const before = this.services[idx];
    const cleanArray = (val, fallback) =>
      Array.isArray(val)
        ? val.map((x) => String(x || '').trim()).filter(Boolean)
        : fallback;

    const updated = {
      ...before,
      name: patch.name !== undefined ? String(patch.name).trim() || before.name : before.name,
      companyIds: cleanArray(patch.companyIds, before.companyIds),
      terms: cleanArray(patch.terms, before.terms),
      synonyms: cleanArray(patch.synonyms, before.synonyms),
      catmatCatserCodes: cleanArray(patch.catmatCatserCodes, before.catmatCatserCodes),
      contextualNegatives: cleanArray(patch.contextualNegatives, before.contextualNegatives),
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : before.enabled,
      notes: patch.notes !== undefined ? String(patch.notes || '').trim() : before.notes,
      updatedBy: actor?.name || (typeof actor === 'string' ? actor : before.updatedBy),
      updatedAt: new Date().toISOString()
    };

    this.services[idx] = updated;
    this.saveLocalServices();
    EventBus.emit(V2_TAXONOMY_UPDATED_EVENT, { services: this.listServices(), companyWeights: this.companyWeights });

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      try {
        await fetch(`${supabaseClient.config.url}/rest/v1/service_taxonomy`, {
          method: 'POST',
          headers: supabaseClient.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
          body: JSON.stringify(mapToDb(updated))
        });
      } catch {}
    }

    if (actor) {
      recordAuditEvent({
        userName: actor.name || actor,
        module: 'Taxonomia & Qualificação V2',
        action: 'SERVICO_TAXONOMIA_EDITADO',
        object: updated.name,
        diffBefore: { companyIds: before.companyIds, enabled: before.enabled, termsCount: before.terms.length },
        diffAfter: { companyIds: updated.companyIds, enabled: updated.enabled, termsCount: updated.terms.length }
      });
    }

    return updated;
  }

  resetDefaults() {
    this.services = cloneDefaultTaxonomy();
    this.companyWeights = {
      'excelencia-ambiental': { ...DEFAULT_DIMENSION_WEIGHTS },
      'veeluen-solutions': { ...DEFAULT_DIMENSION_WEIGHTS }
    };
    this.saveLocalServices();
    this.saveLocalWeights();
    EventBus.emit(V2_TAXONOMY_UPDATED_EVENT, { services: this.listServices(), companyWeights: this.companyWeights });

    if (this.cloudMode === 'cloud_synced' && supabaseClient.isConfigured() && !isAutomatedTestRuntime()) {
      fetch(`${supabaseClient.config.url}/rest/v1/service_taxonomy`, {
        method: 'POST',
        headers: supabaseClient.getHeaders({ Prefer: 'resolution=merge-duplicates, return=minimal' }),
        body: JSON.stringify(this.services.map(mapToDb))
      }).catch(() => {});
    }

    return this.listServices();
  }

  async syncWithCloud() {
    if (!supabaseClient.isConfigured()) {
      this.cloudMode = 'local_fallback';
      return { synced: false, mode: this.cloudMode };
    }
    try {
      const res = await fetch(`${supabaseClient.config.url}/rest/v1/service_taxonomy?order=name.asc`, {
        method: 'GET',
        headers: supabaseClient.getHeaders()
      });
      if (res.status === 404) {
        this.cloudMode = 'migration_pending';
        return { synced: false, mode: this.cloudMode };
      }
      if (!res.ok) return { synced: false, mode: this.cloudMode, status: res.status };
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        this.services = rows.map(mapFromDb).filter(Boolean);
        this.saveLocalServices();
      }
      this.cloudMode = 'cloud_synced';
      EventBus.emit(V2_TAXONOMY_UPDATED_EVENT, { services: this.listServices(), companyWeights: this.companyWeights });
      return { synced: true, mode: this.cloudMode, count: this.services.length };
    } catch (err) {
      return { synced: false, mode: this.cloudMode, error: err.message };
    }
  }
}

export const taxonomyService = new TaxonomyService();
export default taxonomyService;
