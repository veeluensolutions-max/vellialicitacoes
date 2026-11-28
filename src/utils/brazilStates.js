/**
 * VELLIA LICITAÇÕES — UTILITÁRIO DE ESTADOS (UF) E REGIÕES DO BRASIL
 * Fonte única para filtros por Estado (UF) e Região nas buscas de editais e agenda.
 */

export const BRAZIL_STATES = [
  { uf: 'AC', name: 'Acre', region: 'NORTE' },
  { uf: 'AL', name: 'Alagoas', region: 'NORDESTE' },
  { uf: 'AP', name: 'Amapá', region: 'NORTE' },
  { uf: 'AM', name: 'Amazonas', region: 'NORTE' },
  { uf: 'BA', name: 'Bahia', region: 'NORDESTE' },
  { uf: 'CE', name: 'Ceará', region: 'NORDESTE' },
  { uf: 'DF', name: 'Distrito Federal', region: 'CENTRO_OESTE' },
  { uf: 'ES', name: 'Espírito Santo', region: 'SUDESTE' },
  { uf: 'GO', name: 'Goiás', region: 'CENTRO_OESTE' },
  { uf: 'MA', name: 'Maranhão', region: 'NORDESTE' },
  { uf: 'MT', name: 'Mato Grosso', region: 'CENTRO_OESTE' },
  { uf: 'MS', name: 'Mato Grosso do Sul', region: 'CENTRO_OESTE' },
  { uf: 'MG', name: 'Minas Gerais', region: 'SUDESTE' },
  { uf: 'PA', name: 'Pará', region: 'NORTE' },
  { uf: 'PB', name: 'Paraíba', region: 'NORDESTE' },
  { uf: 'PR', name: 'Paraná', region: 'SUL' },
  { uf: 'PE', name: 'Pernambuco', region: 'NORDESTE' },
  { uf: 'PI', name: 'Piauí', region: 'NORDESTE' },
  { uf: 'RJ', name: 'Rio de Janeiro', region: 'SUDESTE' },
  { uf: 'RN', name: 'Rio Grande do Norte', region: 'NORDESTE' },
  { uf: 'RS', name: 'Rio Grande do Sul', region: 'SUL' },
  { uf: 'RO', name: 'Rondônia', region: 'NORTE' },
  { uf: 'RR', name: 'Roraima', region: 'NORTE' },
  { uf: 'SC', name: 'Santa Catarina', region: 'SUL' },
  { uf: 'SP', name: 'São Paulo', region: 'SUDESTE' },
  { uf: 'SE', name: 'Sergipe', region: 'NORDESTE' },
  { uf: 'TO', name: 'Tocantins', region: 'NORTE' }
];

export const BRAZIL_REGIONS = [
  { id: 'REGIAO:NORDESTE', key: 'NORDESTE', label: 'Região Nordeste' },
  { id: 'REGIAO:SUDESTE', key: 'SUDESTE', label: 'Região Sudeste' },
  { id: 'REGIAO:SUL', key: 'SUL', label: 'Região Sul' },
  { id: 'REGIAO:CENTRO_OESTE', key: 'CENTRO_OESTE', label: 'Região Centro-Oeste' },
  { id: 'REGIAO:NORTE', key: 'NORTE', label: 'Região Norte' }
];

const VALID_UFS = new Set(BRAZIL_STATES.map((s) => s.uf));
const REGION_BY_UF = new Map(BRAZIL_STATES.map((s) => [s.uf, s.region]));
const NAME_BY_UF = new Map(BRAZIL_STATES.map((s) => [s.uf, s.name]));

export function resolveItemUf(item) {
  if (!item) return '';
  const direct = String(item.state || '').trim().toUpperCase();
  if (VALID_UFS.has(direct)) return direct;

  const loc = String(item.location || '').trim().toUpperCase();
  const match = loc.match(/[-/,\s]([A-Z]{2})$/);
  if (match && VALID_UFS.has(match[1])) return match[1];

  return '';
}

export function matchesStateFilter(item, filterState) {
  if (!filterState || filterState === 'ALL') return true;
  const uf = resolveItemUf(item);
  if (!uf) return false;

  if (String(filterState).startsWith('REGIAO:')) {
    const regionKey = String(filterState).slice('REGIAO:'.length);
    return REGION_BY_UF.get(uf) === regionKey;
  }

  return uf === String(filterState).toUpperCase();
}

export function buildStateCounts(items = []) {
  const byUf = {};
  const byRegion = {
    NORDESTE: 0,
    SUDESTE: 0,
    SUL: 0,
    CENTRO_OESTE: 0,
    NORTE: 0
  };

  for (const item of Array.isArray(items) ? items : []) {
    const uf = resolveItemUf(item);
    if (!uf) continue;
    byUf[uf] = (byUf[uf] || 0) + 1;
    const reg = REGION_BY_UF.get(uf);
    if (reg) byRegion[reg] = (byRegion[reg] || 0) + 1;
  }

  return { byUf, byRegion };
}

export function getStateFilterLabel(filterState) {
  if (!filterState || filterState === 'ALL') return 'Todos os estados';
  if (String(filterState).startsWith('REGIAO:')) {
    const found = BRAZIL_REGIONS.find((r) => r.id === filterState);
    return found ? found.label : filterState;
  }
  const uf = String(filterState).toUpperCase();
  const name = NAME_BY_UF.get(uf);
  return name ? `${uf} — ${name}` : uf;
}
