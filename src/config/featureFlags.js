/**
 * VELLIA LICITAÇÕES V2 — FEATURE FLAGS MODULARES
 * Permite ligar/desligar cada fase evolutiva instantaneamente para homologação ou rollback seguro
 * sem alterar dados nem remover funcionalidades existentes.
 *
 * Prioridade de leitura:
 * 1. Override local de homologação (localStorage: vellia_feature_flags_v2)
 * 2. Variável de ambiente Vite (VITE_FF_<KEY>)
 * 3. Padrão seguro da versão
 */

const OVERRIDE_STORAGE_KEY = 'vellia_feature_flags_v2';

export const DEFAULT_FEATURE_FLAGS = Object.freeze({
  // Fase 1 — Catálogo V2 separando Fontes/Conectores x Compradores + Execuções
  v2SourceCatalog: true,

  // Diretriz V2 Seção 6 — Evitar coleta pesada periódica dentro do navegador (priorizar robô server-side + botão manual)
  browserHeavyWorkers: false,

  // Fase 2 — Adaptadores públicos oficiais validados (PNCP Consulta v1 + Compras.gov.br Dados Abertos)
  v2DirectPublicAdapters: true,

  // Fase 3 — Taxonomia editável, deduplicação conservadora e qualificação com evidência/revisão
  v2QualificationEngine: true,

  // Fase 4 — Radar de Contratações Futuras (PCA, Contratos Vigentes e Atas separados de editais)
  v2FutureRadar: true,

  // Fase 5 — Compras Privadas, homologação de fornecedores e gestão autorizada de convites
  v2PrivateProcurement: true,

  // Fase 6 — Funil comercial, propostas, indicadores com denominadores explícitos e alertas deduplicados
  // Desativado por padrão em 2026-12-07 a pedido do gestor (reversível via VITE_FF_V2_COMMERCIAL_PIPELINE=true)
  v2CommercialPipeline: false,

  // Cofre de Certidões & Atestados (desativado por padrão em 2026-12-07; reversível via VITE_FF_V2_DOCUMENT_VAULT=true)
  v2DocumentVault: false,

  // Cutover Supabase Auth + RBAC (ativar após provisionar contas em auth.users + user_profiles_rbac)
  v2SupabaseAuth: false,

  // Modo estrito pós-cutover 012: exige sessão JWT Supabase Auth + perfil RBAC ativo (desativa fallback PBKDF2 legado)
  v2SupabaseAuthStrict: false
});

const ENV_KEY_MAP = {
  v2SourceCatalog: 'VITE_FF_V2_SOURCE_CATALOG',
  browserHeavyWorkers: 'VITE_FF_BROWSER_HEAVY_WORKERS',
  v2DirectPublicAdapters: 'VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS',
  v2QualificationEngine: 'VITE_FF_V2_QUALIFICATION_ENGINE',
  v2FutureRadar: 'VITE_FF_V2_FUTURE_RADAR',
  v2PrivateProcurement: 'VITE_FF_V2_PRIVATE_PROCUREMENT',
  v2CommercialPipeline: 'VITE_FF_V2_COMMERCIAL_PIPELINE',
  v2DocumentVault: 'VITE_FF_V2_DOCUMENT_VAULT',
  v2SupabaseAuth: 'VITE_FF_V2_SUPABASE_AUTH',
  v2SupabaseAuthStrict: 'VITE_FF_V2_SUPABASE_AUTH_STRICT'
};

function parseBoolEnv(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return undefined;
}

function readLocalOverrides() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(OVERRIDE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    }
  } catch { }
  return {};
}

export function getFeatureFlags() {
  const overrides = readLocalOverrides();
  const result = { ...DEFAULT_FEATURE_FLAGS };

  for (const key of Object.keys(DEFAULT_FEATURE_FLAGS)) {
    const envName = ENV_KEY_MAP[key];
    let envVal;
    try {
      if (typeof import.meta !== 'undefined' && import.meta.env && envName in import.meta.env) {
        envVal = parseBoolEnv(import.meta.env[envName]);
      } else if (typeof process !== 'undefined' && process.env && envName in process.env) {
        envVal = parseBoolEnv(process.env[envName]);
      }
    } catch { }

    if (envVal !== undefined) result[key] = envVal;
    if (typeof overrides[key] === 'boolean') result[key] = overrides[key];
  }

  return result;
}

export function isFeatureEnabled(flagName) {
  const flags = getFeatureFlags();
  return Boolean(flags[flagName]);
}

export function setFeatureFlagOverride(flagName, enabled) {
  if (!(flagName in DEFAULT_FEATURE_FLAGS)) return getFeatureFlags();
  const current = readLocalOverrides();
  const next = { ...current, [flagName]: Boolean(enabled) };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(OVERRIDE_STORAGE_KEY, JSON.stringify(next));
    }
  } catch { }
  return getFeatureFlags();
}

export function resetFeatureFlagOverrides() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(OVERRIDE_STORAGE_KEY);
    }
  } catch { }
  return getFeatureFlags();
}
