/**
 * VELLIA LICITAÇÕES — CLIENTE DE INTEGRAÇÃO SUPABASE / POSTGREST
 * Conexão direta e ultra-leve com a API REST do Supabase (PostgreSQL)
 * Sem dependências pesadas, 100% nativo via fetch.
 */

const STORAGE_KEY_CONFIG = 'vellia_supabase_config_v1';
const STORAGE_KEY_ACCESS_TOKEN = 'vellia_supabase_auth_jwt_v1';
const STORAGE_KEY_REFRESH_TOKEN = 'vellia_supabase_auth_refresh_v1';
const STORAGE_KEY_TOKEN_EXPIRY = 'vellia_supabase_auth_exp_v1';
const DEFAULT_URL = 'https://ffgidusykmmvbhtyzmlf.supabase.co';
const DEFAULT_ANON_KEY = 'sb_publishable_RAd1LJ2wNKF0RU1QQOolyA_-HDbgmLu';

// Projeção explícita de `public.opportunities` excluindo `raw_payload` JSONB (reduz egress drasticamente)
export const OPPORTUNITY_LIGHT_SELECT = [
  'id', 'number', 'id_pncp', 'portal', 'client', 'client_cnpj', 'title', 'object', 'description',
  'modality', 'contract_type', 'situation', 'publish_date', 'end_date', 'days_left',
  'state', 'city', 'location', 'estimated_value', 'url', 'pncp_url', 'esfera',
  'is_municipal', 'is_saneamento', 'is_expired', 'archived_at', 'status', 'canonical_status',
  'decision', 'decision_reason', 'recommended_company', 'company_scope', 'primary_service',
  'related_services', 'score', 'score_tier', 'priority', 'tags', 'internal_notes',
  'responsible_person', 'history', 'why_matches', 'risks', 'score_breakdown',
  'explanation_summary', 'source_origin', 'last_updated'
].join(',');

// Projeção explícita de `public.document_vault` excluindo `metadata->fileDataUrl` (PDF Base64 carregado sob demanda)
export const DOCUMENT_VAULT_LIGHT_SELECT = [
  'id', 'document_number', 'name', 'description', 'category', 'company_name',
  'issuer', 'issue_date', 'expiry_date', 'status', 'file_url', 'file_hash', 'tags',
  'created_at', 'updated_at',
  'subCategory:metadata->>subCategory',
  'version:metadata->>version',
  'observations:metadata->>observations',
  'fileName:metadata->>fileName',
  'fileSize:metadata->>fileSize',
  'fileMimeType:metadata->>fileMimeType',
  'hasEmbeddedFile:metadata->hasEmbeddedFile',
  'artNumber:metadata->>artNumber',
  'catNumber:metadata->>catNumber',
  'uploadedBy:metadata->>uploadedBy',
  'renewedAt:metadata->>renewedAt',
  'hasExpiry:metadata->hasExpiry',
  'responsibleTechnical:metadata->>responsibleTechnical',
  'creaRegistration:metadata->>creaRegistration',
  'qualityScore:metadata->qualityScore',
  'relatedServices:metadata->relatedServices',
  'clientCnpj:metadata->>clientCnpj',
  'unit:metadata->>unit',
  'quantity:metadata->quantity'
].join(',');

function buildSupabaseHttpError(prefix, status, errText) {
  const err = new Error(`${prefix} (${status}): ${errText}`);
  err.status = status;
  return err;
}

export class SupabaseClient {
  constructor() {
    this.config = this.loadConfig();
    this.accessToken = this.loadAccessToken();
    this.refreshToken = this.loadRefreshToken();
    this.tokenExpiresAt = this.loadTokenExpiresAt();
  }

  loadAccessToken() {
    try {
      if (typeof window !== 'undefined') {
        if (window.sessionStorage && typeof window.sessionStorage.getItem === 'function') {
          const token = window.sessionStorage.getItem(STORAGE_KEY_ACCESS_TOKEN);
          if (token && token.trim()) return token.trim();
        }
        if (window.localStorage && typeof window.localStorage.getItem === 'function') {
          const token = window.localStorage.getItem(STORAGE_KEY_ACCESS_TOKEN);
          if (token && token.trim()) return token.trim();
        }
      }
    } catch {}
    return null;
  }

  loadRefreshToken() {
    try {
      if (typeof window !== 'undefined') {
        const fromSession =
          window.sessionStorage && typeof window.sessionStorage.getItem === 'function'
            ? window.sessionStorage.getItem(STORAGE_KEY_REFRESH_TOKEN)
            : null;
        if (fromSession && fromSession.trim()) return fromSession.trim();
        const fromLocal =
          window.localStorage && typeof window.localStorage.getItem === 'function'
            ? window.localStorage.getItem(STORAGE_KEY_REFRESH_TOKEN)
            : null;
        if (fromLocal && fromLocal.trim()) return fromLocal.trim();
      }
    } catch {}
    return null;
  }

  loadTokenExpiresAt() {
    try {
      if (typeof window !== 'undefined') {
        const raw =
          (window.sessionStorage && typeof window.sessionStorage.getItem === 'function'
            ? window.sessionStorage.getItem(STORAGE_KEY_TOKEN_EXPIRY)
            : null) ||
          (window.localStorage && typeof window.localStorage.getItem === 'function'
            ? window.localStorage.getItem(STORAGE_KEY_TOKEN_EXPIRY)
            : null);
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > 0) return parsed;
      }
    } catch {}
    return null;
  }

  setAccessToken(jwtToken) {
    const clean = typeof jwtToken === 'string' && jwtToken.trim() ? jwtToken.trim() : null;
    this.accessToken = clean;
    try {
      if (typeof window !== 'undefined') {
        if (window.sessionStorage) {
          if (clean) window.sessionStorage.setItem(STORAGE_KEY_ACCESS_TOKEN, clean);
          else window.sessionStorage.removeItem(STORAGE_KEY_ACCESS_TOKEN);
        }
        if (window.localStorage) {
          if (clean) window.localStorage.setItem(STORAGE_KEY_ACCESS_TOKEN, clean);
          else window.localStorage.removeItem(STORAGE_KEY_ACCESS_TOKEN);
        }
      }
    } catch {}
  }

  setAuthSession({ accessToken = null, refreshToken = null, expiresAt = null, rememberMe = true } = {}) {
    this.setAccessToken(accessToken);
    const cleanRefresh = typeof refreshToken === 'string' && refreshToken.trim() ? refreshToken.trim() : null;
    const cleanExp = Number.isFinite(Number(expiresAt)) && Number(expiresAt) > 0 ? Number(expiresAt) : null;
    this.refreshToken = cleanRefresh;
    this.tokenExpiresAt = cleanExp;

    try {
      if (typeof window !== 'undefined') {
        if (window.sessionStorage) {
          window.sessionStorage.removeItem(STORAGE_KEY_REFRESH_TOKEN);
          window.sessionStorage.removeItem(STORAGE_KEY_TOKEN_EXPIRY);
        }
        if (window.localStorage) {
          window.localStorage.removeItem(STORAGE_KEY_REFRESH_TOKEN);
          window.localStorage.removeItem(STORAGE_KEY_TOKEN_EXPIRY);
        }
        const targetStore = rememberMe && window.localStorage ? window.localStorage : window.sessionStorage;
        if (targetStore) {
          if (cleanRefresh) targetStore.setItem(STORAGE_KEY_REFRESH_TOKEN, cleanRefresh);
          if (cleanExp) targetStore.setItem(STORAGE_KEY_TOKEN_EXPIRY, String(cleanExp));
        }
      }
    } catch {}
  }

  clearAuthSession() {
    this.setAuthSession({ accessToken: null, refreshToken: null, expiresAt: null });
  }

  clearAccessToken() {
    this.clearAuthSession();
  }

  hasAuthenticatedJwt() {
    return Boolean(this.accessToken);
  }

  getAuthSessionMeta() {
    const nowSec = Math.floor(Date.now() / 1000);
    const expiresAt = this.tokenExpiresAt;
    const isExpired = Boolean(expiresAt && nowSec >= expiresAt);
    const needsRefresh = Boolean(this.refreshToken && (!this.accessToken || !expiresAt || nowSec >= expiresAt - 90));
    return {
      hasJwt: Boolean(this.accessToken),
      hasRefreshToken: Boolean(this.refreshToken),
      expiresAt,
      isExpired,
      needsRefresh
    };
  }

  /**
   * Autenticação oficial Supabase Auth (GoTrue REST) com e-mail e senha.
   * Nunca confia em user_metadata para RBAC — o perfil autoritativo vem de public.user_profiles_rbac.
   */
  async signInWithPassword(email, password, { rememberMe = true, fetchImpl = globalThis.fetch } = {}) {
    if (!this.isConfigured()) {
      return { ok: false, status: 0, errorCode: 'not_configured', message: 'Supabase não configurado.' };
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPass = String(password || '');
    if (!cleanEmail || !cleanPass) {
      return { ok: false, status: 400, errorCode: 'missing_credentials', message: 'Informe e-mail e senha.' };
    }

    try {
      const res = await fetchImpl(`${this.config.url}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: this.config.anonKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email: cleanEmail, password: cleanPass })
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.access_token || !payload?.user?.id) {
        const rawCode = String(payload?.error_code || payload?.error || '').toLowerCase();
        const rawMsg = String(payload?.msg || payload?.error_description || payload?.message || res.statusText || '');
        return {
          ok: false,
          status: res.status,
          errorCode: rawCode || `http_${res.status}`,
          message: rawMsg || `Falha de autenticação (${res.status}).`
        };
      }

      const expiresAt =
        Number(payload.expires_at) ||
        (Number(payload.expires_in) ? Math.floor(Date.now() / 1000) + Number(payload.expires_in) : null);

      this.setAuthSession({
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token || null,
        expiresAt,
        rememberMe
      });

      return {
        ok: true,
        status: res.status,
        user: payload.user,
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token || null,
        expiresAt
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        errorCode: 'network_error',
        message: err?.message || 'Erro de rede ao contatar Supabase Auth.'
      };
    }
  }

  /**
   * Renova access_token JWT usando refresh_token armazenado (rotação oficial GoTrue).
   */
  async refreshAuthSession({ rememberMe = true, fetchImpl = globalThis.fetch } = {}) {
    if (!this.isConfigured() || !this.refreshToken) {
      return { ok: false, status: 0, errorCode: 'no_refresh_token' };
    }

    try {
      const res = await fetchImpl(`${this.config.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: {
          apikey: this.config.anonKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ refresh_token: this.refreshToken })
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload?.access_token) {
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          this.clearAuthSession();
        }
        return {
          ok: false,
          status: res.status,
          errorCode: String(payload?.error_code || payload?.error || `http_${res.status}`),
          message: String(payload?.msg || payload?.error_description || res.statusText || '')
        };
      }

      const expiresAt =
        Number(payload.expires_at) ||
        (Number(payload.expires_in) ? Math.floor(Date.now() / 1000) + Number(payload.expires_in) : null);

      this.setAuthSession({
        accessToken: payload.access_token,
        refreshToken: payload.refresh_token || this.refreshToken,
        expiresAt,
        rememberMe
      });

      return {
        ok: true,
        status: res.status,
        user: payload.user || null,
        accessToken: payload.access_token,
        expiresAt
      };
    } catch (err) {
      return { ok: false, status: 0, errorCode: 'network_error', message: err?.message || 'Erro de rede.' };
    }
  }

  /**
   * Revoga a sessão ativa no servidor GoTrue (/auth/v1/logout) antes de limpar tokens locais.
   */
  async signOutAuth({ fetchImpl = globalThis.fetch } = {}) {
    const token = this.accessToken;
    if (this.isConfigured() && token) {
      try {
        await fetchImpl(`${this.config.url}/auth/v1/logout`, {
          method: 'POST',
          headers: {
            apikey: this.config.anonKey,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json'
          }
        });
      } catch {
        // Limpa sessão local mesmo se a rede falhar
      }
    }
    this.clearAuthSession();
    return { ok: true };
  }

  /**
   * Lê o perfil RBAC autoritativo do usuário autenticado em public.user_profiles_rbac.
   * Exige sessão JWT ativa (Authorization: Bearer <access_token>).
   */
  async fetchMyRbacProfile(authUserId, { fetchImpl = globalThis.fetch } = {}) {
    if (!this.isConfigured() || !authUserId || !this.accessToken) {
      return { ok: false, status: 0, profile: null, reason: 'missing_auth_context' };
    }
    try {
      const qs = new URLSearchParams({
        auth_user_id: `eq.${String(authUserId)}`,
        active: 'eq.true',
        select: 'id,auth_user_id,legacy_user_id,email,full_name,role,company_scope,active',
        limit: '1'
      });
      const res = await fetchImpl(`${this.config.url}/rest/v1/user_profiles_rbac?${qs.toString()}`, {
        method: 'GET',
        headers: this.getHeaders()
      });
      if (res.status === 404) {
        return { ok: false, status: 404, profile: null, migrationPending: true };
      }
      if (!res.ok) {
        return { ok: false, status: res.status, profile: null, reason: `http_${res.status}` };
      }
      const rows = await res.json();
      return { ok: true, status: res.status, profile: Array.isArray(rows) ? (rows[0] || null) : null };
    } catch (err) {
      return { ok: false, status: 0, profile: null, reason: err?.message || 'network_error' };
    }
  }

  loadConfig() {
    let url = '';
    let anonKey = '';

    const LEGACY_QUOTA_BLOCKED_HOST = 'ffgidusykmmvbhtyzmlf.supabase.co';
    const browserOrigin =
      typeof window !== 'undefined' &&
      window.location?.origin &&
      /^https:\/\//i.test(window.location.origin)
        ? window.location.origin
        : '';

    // 1. Tenta carregar do localStorage (descarta URL antiga bloqueada em produção Vercel)
    try {
      if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.getItem === 'function') {
        const stored = window.localStorage.getItem(STORAGE_KEY_CONFIG);
        if (stored) {
          const parsed = JSON.parse(stored);
          const storedUrl = String(parsed.url || '').trim();
          if (storedUrl && !(browserOrigin && storedUrl.includes(LEGACY_QUOTA_BLOCKED_HOST))) {
            url = storedUrl;
            anonKey = parsed.anonKey || '';
          }
        }
      }
    } catch (e) {
      console.warn('[SupabaseClient] Erro ao ler config do localStorage:', e);
    }

    // 2. Variáveis de ambiente Vite (prioriza VITE_API_BASE_URL / VITE_NEON_API_URL sobre Supabase legado)
    if (!url && typeof import.meta !== 'undefined') {
      const envUrl =
        import.meta.env?.VITE_API_BASE_URL ||
        import.meta.env?.VITE_NEON_API_URL ||
        import.meta.env?.VITE_SUPABASE_URL ||
        '';
      if (envUrl && !(browserOrigin && String(envUrl).includes(LEGACY_QUOTA_BLOCKED_HOST))) {
        url = String(envUrl);
      }
    }
    if (!anonKey && typeof import.meta !== 'undefined') {
      anonKey =
        import.meta.env?.VITE_VELLIA_API_KEY ||
        import.meta.env?.VITE_SUPABASE_ANON_KEY ||
        '';
    }

    // 3. Em produção HTTPS (Vercel), usa nativamente a própria origem (/rest/v1/* -> Neon Postgres)
    if (!url) url = browserOrigin || DEFAULT_URL;
    if (!anonKey) anonKey = browserOrigin ? 'vellia-neon-client' : DEFAULT_ANON_KEY;

    return {
      url: url.replace(/\/+$/, ''), // Remove barra final se houver
      anonKey: anonKey.trim()
    };
  }

  saveConfig(url, anonKey, { persistToBrowser = true } = {}) {
    const cleanKey = (anonKey || '').trim();
    this.config = {
      url: (url || '').trim().replace(/\/+$/, ''),
      anonKey: cleanKey
    };
    const looksLikeServerSecret = /^sb_secret_/i.test(cleanKey);
    if (!persistToBrowser || looksLikeServerSecret) return;
    try {
      if (typeof window !== 'undefined' && window.localStorage && typeof window.localStorage.setItem === 'function') {
        window.localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(this.config));
      }
    } catch (e) {
      console.warn('[SupabaseClient] Erro ao salvar config:', e);
    }
  }

  isConfigured() {
    return Boolean(this.config.url && this.config.anonKey);
  }

  getHeaders(customHeaders = {}) {
    const apiKey = this.config.anonKey;
    const isOpaqueSecretKey = /^sb_secret_/i.test(apiKey);
    const headers = {
      'apikey': apiKey,
      'Content-Type': 'application/json',
      ...customHeaders
    };
    // Novas chaves opacas sb_secret_* do Supabase não são JWTs e devem trafegar apenas em `apikey`.
    if (!('Authorization' in customHeaders)) {
      if (this.accessToken) {
        headers.Authorization = `Bearer ${this.accessToken}`;
      } else if (apiKey && !isOpaqueSecretKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
    }
    return headers;
  }

  /**
   * Mapeia objeto interno da oportunidade para a tabela PostgreSQL
   */
  mapToDb(opp) {
    if (!opp) return null;
    const nowIso = new Date().toISOString();

    return {
      id: String(opp.id || opp.number),
      number: String(opp.number || opp.id),
      id_pncp: opp.idPncp || null,
      portal: opp.portal || 'PNCP',
      client: opp.client || 'Órgão / Cliente',
      client_cnpj: opp.clientCnpj || null,
      title: opp.title || opp.object || 'Oportunidade',
      object: opp.object || opp.title || '',
      description: opp.description || opp.object || '',
      modality: opp.modality || 'Pregão Eletrônico',
      contract_type: opp.contractType || 'Serviços Especializados',
      situation: opp.situation || 'Publicada / Recebendo Propostas',
      publish_date: opp.publishDate || '',
      end_date: opp.endDate || '',
      days_left: typeof opp.daysLeft === 'number' ? opp.daysLeft : null,
      state: opp.state || 'BR',
      city: opp.city || 'Nacional',
      location: opp.location || `${opp.city || 'Nacional'} - ${opp.state || 'BR'}`,
      estimated_value: opp.estimatedValue || 'Ver no Edital Oficial',
      url: opp.url || '',
      pncp_url: opp.pncpUrl || null,
      esfera: opp.esfera || '',
      is_municipal: Boolean(opp.isMunicipal),
      is_saneamento: Boolean(opp.isSaneamento),
      is_expired: Boolean(opp.isExpired),
      archived_at: opp.archivedAt || null,
      status: opp.status || 'Nova',
      canonical_status: opp.canonicalStatus || 'IDENTIFIED',
      decision: opp.decision || null,
      decision_reason: opp.decisionReason || null,
      recommended_company: opp.recommendedCompany || 'Veeluen Solutions',
      company_scope: opp.companyScope || 'ALL',
      primary_service: opp.primaryService || opp.identifiedService || '',
      related_services: opp.relatedServices || [],
      score: opp.score || 0,
      score_tier: opp.scoreTier || 'LOW',
      priority: opp.priority || 'Média',
      tags: opp.tags || [],
      internal_notes: opp.internalNotes || '',
      responsible_person: opp.responsiblePerson || null,
      history: (() => {
        const cleanHistory = Array.isArray(opp.history)
          ? opp.history.filter((h) => h && h.id !== '__workflow_state__')
          : [];
        const hasWorkflow =
          (Array.isArray(opp.checklist) && opp.checklist.length > 0) ||
          Boolean(opp.internalDeadline);
        if (!hasWorkflow) return cleanHistory;
        return [
          {
            id: '__workflow_state__',
            type: 'WORKFLOW_STATE',
            internalDeadline: opp.internalDeadline || '',
            checklist: Array.isArray(opp.checklist) ? opp.checklist : [],
            updatedAt: nowIso
          },
          ...cleanHistory
        ];
      })(),
      why_matches: opp.whyMatches || [],
      risks: opp.risks || [],
      score_breakdown: Array.isArray(opp.scoreBreakdown) ? opp.scoreBreakdown : [],
      explanation_summary: opp.explanationSummary || '',
      source_origin: opp.sourceOrigin || 'Sistema Vellia',
      last_updated: opp.lastUpdated || nowIso
    };
  }

  /**
   * Mapeia registro do banco para o modelo interno da oportunidade
   */
  mapFromDb(row) {
    if (!row) return null;

    return {
      id: row.id,
      number: row.number,
      idPncp: row.id_pncp || null,
      portal: row.portal,
      client: row.client,
      clientCnpj: row.client_cnpj || '',
      title: row.title,
      object: row.object,
      description: row.description,
      modality: row.modality,
      contractType: row.contract_type,
      situation: row.situation,
      publishDate: row.publish_date,
      endDate: row.end_date,
      daysLeft: row.days_left,
      state: row.state,
      city: row.city,
      location: row.location,
      estimatedValue: row.estimated_value,
      url: row.url,
      pncpUrl: row.pncp_url || null,
      esfera: row.esfera || '',
      isMunicipal: Boolean(row.is_municipal),
      isSaneamento: Boolean(row.is_saneamento),
      isExpired: Boolean(row.is_expired),
      archivedAt: row.archived_at || null,
      status: row.status,
      canonicalStatus: row.canonical_status,
      decision: row.decision,
      decisionReason: row.decision_reason,
      recommendedCompany: row.recommended_company,
      companyScope: row.company_scope,
      primaryService: row.primary_service,
      relatedServices: Array.isArray(row.related_services) ? row.related_services : [],
      score: Number(row.score) || 0,
      scoreTier: row.score_tier,
      priority: row.priority,
      tags: Array.isArray(row.tags) ? row.tags : [],
      internalNotes: row.internal_notes,
      responsiblePerson: row.responsible_person,
      ...(() => {
        const rawHist = Array.isArray(row.history) ? row.history : [];
        const wfEntry = rawHist.find((h) => h && h.id === '__workflow_state__');
        return {
          history: rawHist.filter((h) => h && h.id !== '__workflow_state__'),
          internalDeadline: wfEntry?.internalDeadline || '',
          checklist: Array.isArray(wfEntry?.checklist) ? wfEntry.checklist : []
        };
      })(),
      whyMatches: Array.isArray(row.why_matches) ? row.why_matches : [],
      risks: Array.isArray(row.risks) ? row.risks : [],
      scoreBreakdown: Array.isArray(row.score_breakdown) 
        ? row.score_breakdown 
        : (row.score_breakdown && typeof row.score_breakdown === 'object' && Object.keys(row.score_breakdown).length > 0
            ? Object.values(row.score_breakdown)
            : []),
      explanationSummary: row.explanation_summary,
      sourceOrigin: row.source_origin,
      lastUpdated: row.last_updated
    };
  }

  /**
   * Testa a conectividade com a instância do Supabase
   */
  async testConnection() {
    if (!this.isConfigured()) {
      return {
        success: false,
        message: 'URL ou Chave do Supabase não configurados.',
        latencyMs: 0
      };
    }

    const startTime = Date.now();
    try {
      const endpoint = `${this.config.url}/rest/v1/opportunities?select=id&limit=1`;
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: this.getHeaders()
      });

      const latencyMs = Date.now() - startTime;

      if (!response.ok) {
        let errDetail = response.statusText;
        try {
          const errJson = await response.json();
          errDetail = errJson.message || errJson.hint || response.statusText;
        } catch {}
        return {
          success: false,
          status: response.status,
          message: `Falha HTTP (${response.status}): ${errDetail}`,
          latencyMs
        };
      }

      return {
        success: true,
        message: 'Conexão com Supabase / PostgreSQL estabelecida com sucesso!',
        latencyMs,
        endpoint
      };
    } catch (err) {
      return {
        success: false,
        message: `Erro de rede ou CORS: ${err.message}`,
        latencyMs: Date.now() - startTime
      };
    }
  }

  /**
   * Insere ou atualiza (UPSERT) uma oportunidade na nuvem
   */
  async upsertOpportunity(opp) {
    if (!this.isConfigured()) return null;

    const row = this.mapToDb(opp);
    const endpoint = `${this.config.url}/rest/v1/opportunities`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({
        'Prefer': 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(row)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao salvar no Supabase', response.status, errText);
    }

    return this.mapFromDb(row) || opp;
  }

  /**
   * Upload em lote (Bulk Upsert) de várias oportunidades
   */
  async bulkUpsert(opportunities) {
    if (!this.isConfigured() || !Array.isArray(opportunities) || opportunities.length === 0) {
      return { count: 0 };
    }

    const rows = opportunities.map(o => this.mapToDb(o)).filter(Boolean);
    const endpoint = `${this.config.url}/rest/v1/opportunities`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({
        'Prefer': 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(rows)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro no bulk upsert do Supabase (${response.status}): ${errText}`);
    }

    return { count: rows.length, success: true };
  }

  /**
   * Consulta oportunidades da nuvem (ordenadas por última atualização).
   * Por padrão usa projeção leve (exclui `raw_payload` JSONB) e suporta pull incremental (`updatedAfter`).
   */
  async fetchOpportunities(limit = 100, { updatedAfter = null, includeRawPayload = false, onlyActive = false } = {}) {
    if (!this.isConfigured()) return [];

    const selectPart = includeRawPayload ? '' : `select=${encodeURIComponent(OPPORTUNITY_LIGHT_SELECT)}&`;
    const activePart = onlyActive ? 'is_expired=eq.false&' : '';
    const incrementalPart = updatedAfter
      ? `last_updated=gt.${encodeURIComponent(String(updatedAfter))}&`
      : '';
    const endpoint = `${this.config.url}/rest/v1/opportunities?${selectPart}${activePart}${incrementalPart}order=last_updated.desc&limit=${limit}`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });

    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao buscar oportunidades no Supabase', response.status, errText);
    }

    const rows = await response.json();
    return (rows || []).map(r => this.mapFromDb(r));
  }

  /**
   * Exclui oportunidade na nuvem
   */
  async deleteOpportunity(id) {
    if (!this.isConfigured() || !id) return false;

    const endpoint = `${this.config.url}/rest/v1/opportunities?id=eq.${encodeURIComponent(id)}`;
    const response = await fetch(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders()
    });

    return response.ok;
  }

  // ==========================================================================
  // COFRE DE DOCUMENTOS (DOCUMENT VAULT: CATs, CNDs, CERTIDÕES E ATESTADOS)
  // ==========================================================================

  mapDocumentToDb(doc) {
    if (!doc) return null;

    const parseDate = (d) => {
      if (!d) return null;
      if (/^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
      const parts = String(d).split('/');
      if (parts.length === 3) {
        const day = parts[0].padStart(2, '0');
        const month = parts[1].padStart(2, '0');
        const year = parts[2].split(' ')[0];
        if (year.length === 4) return `${year}-${month}-${day}`;
      }
      return null;
    };

    return {
      id: String(doc.id),
      document_number: doc.documentNumber || doc.artNumber || doc.catNumber || null,
      name: doc.name || doc.object || doc.title || 'Documento Sem Título',
      description: doc.description || doc.serviceDescription || doc.object || '',
      category: doc.category || (doc.catNumber || doc.artNumber ? 'CAT' : 'Técnico'),
      company_name: doc.companyName || (doc.companyId === 'veeluen-solutions' ? 'Veeluen Solutions' : 'Excelência Ambiental'),
      issuer: doc.issuer || doc.client || null,
      issue_date: parseDate(doc.issueDate || doc.startDate),
      expiry_date: parseDate(doc.expiryDate || doc.endDate),
      status: doc.status || 'VALIDO',
      file_url: doc.fileUrl || doc.fileName || null,
      file_hash: doc.hash || null,
      tags: Array.isArray(doc.tags) ? doc.tags : [],
      metadata: {
        subCategory: doc.subCategory || null,
        version: doc.version || 'v1.0',
        observations: doc.observations || null,
        fileName: doc.fileName || null,
        fileSize: doc.fileSize || null,
        fileMimeType: doc.fileMimeType || null,
        hasEmbeddedFile: Boolean(doc.fileDataUrl && String(doc.fileDataUrl).startsWith('data:')),
        fileDataUrl: doc.fileDataUrl || null,
        artNumber: doc.artNumber || null,
        catNumber: doc.catNumber || null,
        uploadedBy: doc.uploadedBy || null,
        renewedAt: doc.renewedAt || null,
        hasExpiry: doc.hasExpiry === true,
        responsibleTechnical: doc.responsibleTechnical || null,
        creaRegistration: doc.creaRegistration || null,
        qualityScore: doc.qualityScore || null,
        relatedServices: doc.relatedServices || [],
        clientCnpj: doc.clientCnpj || null,
        unit: doc.unit || null,
        quantity: doc.quantity || null
      },
      updated_at: new Date().toISOString()
    };
  }

  mapDocumentFromDb(row) {
    if (!row) return null;
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
    const pick = (key, fallback = '') => {
      if (row[key] !== undefined && row[key] !== null) return row[key];
      if (meta[key] !== undefined && meta[key] !== null) return meta[key];
      return fallback;
    };

    const fileDataUrl = String(pick('fileDataUrl', '') || '');
    const fileSize = String(pick('fileSize', '') || '');
    const fileMimeType = String(pick('fileMimeType', '') || '');
    const fileUrl = row.file_url || '';
    const fileName = String(pick('fileName', '') || fileUrl || '');
    const explicitEmbedded = row.hasEmbeddedFile !== undefined ? row.hasEmbeddedFile : meta.hasEmbeddedFile;
    const isExternalLinkOnly = /^https?:\/\//i.test(String(fileUrl).trim()) && !fileSize && !fileMimeType;
    const hasEmbeddedFile =
      fileDataUrl.startsWith('data:') ||
      explicitEmbedded === true ||
      explicitEmbedded === 'true' ||
      (explicitEmbedded !== false && explicitEmbedded !== 'false' && Boolean(fileSize || fileMimeType) && !isExternalLinkOnly);

    const hasExpiryRaw = row.hasExpiry !== undefined ? row.hasExpiry : meta.hasExpiry;
    const relatedServicesRaw = row.relatedServices !== undefined ? row.relatedServices : meta.relatedServices;

    return {
      id: row.id,
      documentNumber: row.document_number || '',
      name: row.name || '',
      description: row.description || '',
      category: row.category || 'Outros',
      subCategory: String(pick('subCategory', '') || ''),
      version: String(pick('version', 'v1.0') || 'v1.0'),
      observations: String(pick('observations', '') || ''),
      companyName: row.company_name || 'Veeluen Solutions',
      companyId: row.company_name?.toLowerCase().includes('veeluen') ? 'veeluen-solutions' : 'excelencia-ambiental',
      issuer: row.issuer || '',
      issueDate: row.issue_date || null,
      expiryDate: row.expiry_date || null,
      hasExpiry: hasExpiryRaw === true || hasExpiryRaw === 'true',
      status: row.status || 'VALIDO',
      fileUrl,
      fileName,
      fileSize,
      fileMimeType,
      fileDataUrl,
      hasEmbeddedFile,
      artNumber: String(pick('artNumber', '') || ''),
      catNumber: String(pick('catNumber', '') || ''),
      uploadedBy: String(pick('uploadedBy', '') || ''),
      renewedAt: pick('renewedAt', null),
      hash: row.file_hash || '',
      tags: Array.isArray(row.tags) ? row.tags : [],
      responsibleTechnical: String(pick('responsibleTechnical', '') || ''),
      creaRegistration: String(pick('creaRegistration', '') || ''),
      qualityScore: pick('qualityScore', null),
      relatedServices: Array.isArray(relatedServicesRaw) ? relatedServicesRaw : [],
      clientCnpj: String(pick('clientCnpj', '') || ''),
      unit: String(pick('unit', '') || ''),
      quantity: pick('quantity', null),
      createdAt: row.created_at || null,
      updatedAt: row.updated_at || null
    };
  }

  async upsertDocumentVault(doc) {
    if (!this.isConfigured() || !doc) return null;
    const row = this.mapDocumentToDb(doc);
    const endpoint = `${this.config.url}/rest/v1/document_vault`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({
        // Evita devolver PDFs Base64 inteiros na resposta HTTP (economia de egress)
        'Prefer': 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(row)
    });
    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao salvar documento no Supabase', response.status, errText);
    }
    return this.mapDocumentFromDb(row) || doc;
  }

  async deleteDocumentVault(id) {
    if (!this.isConfigured() || !id) return false;
    const endpoint = `${this.config.url}/rest/v1/document_vault?id=eq.${encodeURIComponent(id)}`;
    const response = await fetch(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao excluir documento no Supabase (${response.status}): ${errText}`);
    }
    return true;
  }

  async bulkUpsertDocumentVault(documents) {
    if (!this.isConfigured() || !Array.isArray(documents) || documents.length === 0) {
      return { count: 0 };
    }

    const rows = documents.map(d => this.mapDocumentToDb(d)).filter(Boolean);
    const endpoint = `${this.config.url}/rest/v1/document_vault`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({
        'Prefer': 'resolution=merge-duplicates, return=minimal'
      }),
      body: JSON.stringify(rows)
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao sincronizar documentos no Supabase (${response.status}): ${errText}`);
    }

    return { count: rows.length, success: true };
  }

  async fetchDocumentVault(companyName = null, { includeFileData = false } = {}) {
    if (!this.isConfigured()) return [];

    const selectPart = includeFileData ? '' : `select=${encodeURIComponent(DOCUMENT_VAULT_LIGHT_SELECT)}&`;
    let endpoint = `${this.config.url}/rest/v1/document_vault?${selectPart}order=created_at.desc`;
    if (companyName) {
      endpoint += `&company_name=eq.${encodeURIComponent(companyName)}`;
    }

    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });

    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao buscar documentos do cofre no Supabase', response.status, errText);
    }

    const rows = await response.json();
    return (rows || []).map(r => this.mapDocumentFromDb(r));
  }

  /**
   * Carrega sob demanda apenas o anexo Base64 (fileDataUrl) de um único documento do cofre.
   * Evita baixar dezenas de MB de PDFs em cada listagem ou sincronização.
   */
  async fetchDocumentFileData(id) {
    if (!this.isConfigured() || !id) return '';
    const selectExpr = encodeURIComponent('id,fileDataUrl:metadata->>fileDataUrl');
    const endpoint = `${this.config.url}/rest/v1/document_vault?id=eq.${encodeURIComponent(String(id))}&select=${selectExpr}&limit=1`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });
    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao baixar anexo do documento no Supabase', response.status, errText);
    }
    const rows = await response.json();
    const first = Array.isArray(rows) ? rows[0] : null;
    return typeof first?.fileDataUrl === 'string' ? first.fileDataUrl : '';
  }

  // ==========================================================================
  // PORTAIS CONECTADOS (CONNECTED_PORTALS — MULTI-USUÁRIO)
  // ==========================================================================

  mapPortalToDb(portal) {
    if (!portal) return null;
    return {
      id: String(portal.id),
      name: portal.name || 'Portal Conectado',
      short_name: portal.shortName || portal.name || 'Portal',
      category: portal.category || 'PREFEITURA',
      type: portal.type || '',
      status: portal.status || (portal.isActive === false ? 'Pausado' : 'Conectado'),
      base_url: portal.baseUrl || '',
      uf: (portal.uf || 'BR').slice(0, 2).toUpperCase(),
      city: portal.city || '',
      cnpj: portal.cnpj || '',
      esfera: portal.esfera || 'M',
      search_filter: portal.searchFilter || '',
      description: portal.description || '',
      is_active: portal.isActive !== false,
      is_core: Boolean(portal.isCore),
      last_sync: portal.lastSync || 'Sincronizado em tempo real',
      last_success: portal.lastSuccess || new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
  }

  mapPortalFromDb(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      shortName: row.short_name || row.name,
      category: row.category || 'PREFEITURA',
      type: row.type || '',
      status: row.status || (row.is_active === false ? 'Pausado' : 'Conectado'),
      baseUrl: row.base_url || '',
      uf: row.uf || 'BR',
      city: row.city || '',
      cnpj: row.cnpj || '',
      esfera: row.esfera || 'M',
      searchFilter: row.search_filter || '',
      description: row.description || '',
      isActive: row.is_active !== false,
      isCore: Boolean(row.is_core),
      lastSync: row.last_sync || 'Sincronizado em tempo real',
      lastSuccess: row.last_success || row.updated_at || new Date().toISOString()
    };
  }

  async fetchConnectedPortals() {
    if (!this.isConfigured()) return [];
    const portalSelect = encodeURIComponent(
      'id,name,short_name,category,type,status,base_url,uf,city,cnpj,esfera,search_filter,description,is_active,is_core,last_sync,last_success,updated_at'
    );
    const endpoint = `${this.config.url}/rest/v1/connected_portals?select=${portalSelect}&order=is_core.desc,created_at.asc`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao buscar portais no Supabase (${response.status}): ${errText}`);
    }
    const rows = await response.json();
    return (rows || []).map(r => this.mapPortalFromDb(r));
  }

  async upsertConnectedPortal(portal) {
    if (!this.isConfigured() || !portal) return null;
    const row = this.mapPortalToDb(portal);
    const endpoint = `${this.config.url}/rest/v1/connected_portals`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({ 'Prefer': 'resolution=merge-duplicates, return=minimal' }),
      body: JSON.stringify(row)
    });
    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao salvar portal no Supabase', response.status, errText);
    }
    return this.mapPortalFromDb(row) || portal;
  }

  async bulkUpsertConnectedPortals(portals) {
    if (!this.isConfigured() || !Array.isArray(portals) || portals.length === 0) {
      return { count: 0 };
    }
    const rows = portals.map(p => this.mapPortalToDb(p)).filter(Boolean);
    const endpoint = `${this.config.url}/rest/v1/connected_portals`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({ 'Prefer': 'resolution=merge-duplicates, return=minimal' }),
      body: JSON.stringify(rows)
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao sincronizar portais no Supabase (${response.status}): ${errText}`);
    }
    return { count: rows.length, success: true };
  }

  async deleteConnectedPortal(id) {
    if (!this.isConfigured() || !id) return false;
    const endpoint = `${this.config.url}/rest/v1/connected_portals?id=eq.${encodeURIComponent(id)}`;
    const response = await fetch(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return response.ok;
  }

  // ==========================================================================
  // ACESSOS & LOGINS (ACCESS_USERS — MULTI-USUÁRIO)
  // ==========================================================================

  mapUserToDb(user) {
    if (!user) return null;
    return {
      id: String(user.id),
      name: user.name || 'Usuário',
      login: String(user.login || '').trim().toLowerCase(),
      password_hash: String(user.password || ''),
      role: user.role || 'ANALISTA',
      role_label: user.roleLabel || 'Analista de Licitações',
      company_scope: user.companyScope || 'ALL',
      company_scope_label: user.companyScopeLabel || 'Ambas as Empresas (Veeluen & Excelência)',
      department: user.department || 'Licitações & Comercial',
      status: user.status || 'ATIVO',
      is_master: Boolean(user.isMaster),
      created_at: user.createdAt || new Date().toISOString(),
      last_login: user.lastLogin || null,
      updated_at: new Date().toISOString()
    };
  }

  mapUserFromDb(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      login: row.login,
      password: row.password_hash || '',
      role: row.role || 'ANALISTA',
      roleLabel: row.role_label || 'Analista de Licitações',
      companyScope: row.company_scope || 'ALL',
      companyScopeLabel: row.company_scope_label || 'Ambas as Empresas (Veeluen & Excelência)',
      department: row.department || 'Licitações & Comercial',
      status: row.status || 'ATIVO',
      isMaster: Boolean(row.is_master),
      createdAt: row.created_at,
      lastLogin: row.last_login
    };
  }

  async fetchAccessUsers() {
    if (!this.isConfigured()) return [];
    const userSelect = encodeURIComponent(
      'id,name,login,password_hash,role,role_label,company_scope,company_scope_label,department,status,is_master,created_at,last_login'
    );
    const endpoint = `${this.config.url}/rest/v1/access_users?select=${userSelect}&order=created_at.asc`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao buscar usuários no Supabase (${response.status}): ${errText}`);
    }
    const rows = await response.json();
    return (rows || []).map(r => this.mapUserFromDb(r));
  }

  async upsertAccessUser(user) {
    if (!this.isConfigured() || !user) return null;
    const row = this.mapUserToDb(user);
    if (!row.password_hash) {
      const { password_hash: _omit, ...patchRow } = row;
      const endpoint = `${this.config.url}/rest/v1/access_users?id=eq.${encodeURIComponent(row.id)}`;
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: this.getHeaders({ 'Prefer': 'return=minimal' }),
        body: JSON.stringify(patchRow)
      });
      if (!response.ok) {
        const errText = await response.text();
        throw buildSupabaseHttpError('Erro ao atualizar usuário na nuvem', response.status, errText);
      }
      return this.mapUserFromDb(patchRow) || user;
    }
    const endpoint = `${this.config.url}/rest/v1/access_users`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({ 'Prefer': 'resolution=merge-duplicates, return=minimal' }),
      body: JSON.stringify(row)
    });
    if (!response.ok) {
      const errText = await response.text();
      throw buildSupabaseHttpError('Erro ao salvar usuário no Supabase', response.status, errText);
    }
    return this.mapUserFromDb(row) || user;
  }

  async bulkUpsertAccessUsers(users) {
    if (!this.isConfigured() || !Array.isArray(users) || users.length === 0) {
      return { count: 0 };
    }
    const rows = users.map(u => this.mapUserToDb(u)).filter(Boolean);
    const endpoint = `${this.config.url}/rest/v1/access_users`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getHeaders({ 'Prefer': 'resolution=merge-duplicates, return=minimal' }),
      body: JSON.stringify(rows)
    });
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao sincronizar usuários no Supabase (${response.status}): ${errText}`);
    }
    return { count: rows.length, success: true };
  }

  async deleteAccessUser(id) {
    if (!this.isConfigured() || !id) return false;
    const endpoint = `${this.config.url}/rest/v1/access_users?id=eq.${encodeURIComponent(id)}`;
    const response = await fetch(endpoint, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return response.ok;
  }

  // ==========================================================================
  // TRILHA DE AUDITORIA IMUTÁVEL (AUDIT LOGS)
  // ==========================================================================

  async insertAuditLog(logEntry) {
    if (!this.isConfigured() || !logEntry) return null;

    const row = {
      id: logEntry.id || undefined,
      user_name: logEntry.user || logEntry.userName || 'Sistema / Usuário',
      module: logEntry.module || 'Geral',
      action: logEntry.action || 'ACAO_EXECUTADA',
      object: logEntry.object || null,
      diff_before: logEntry.diffBefore || null,
      diff_after: logEntry.diffAfter || null,
      result: logEntry.result || 'SUCESSO',
      ip_address: logEntry.ipAddress || null,
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
      timestamp: logEntry.timestamp || new Date().toISOString()
    };

    const endpoint = `${this.config.url}/rest/v1/audit_logs`;

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: this.getHeaders({ 'Prefer': 'return=minimal' }),
        body: JSON.stringify(row)
      });
      return response.ok;
    } catch (err) {
      console.warn('[SupabaseClient] Falha não impeditiva ao registrar log de auditoria remoto:', err.message);
      return false;
    }
  }

  async fetchAuditLogs(limit = 100) {
    if (!this.isConfigured()) return [];

    const auditSelect = encodeURIComponent(
      'id,user_name,module,action,object,diff_before,diff_after,result,ip_address,user_agent,timestamp'
    );
    const endpoint = `${this.config.url}/rest/v1/audit_logs?select=${auditSelect}&order=timestamp.desc&limit=${limit}`;
    const response = await fetch(endpoint, {
      method: 'GET',
      headers: this.getHeaders()
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Erro ao buscar logs de auditoria no Supabase (${response.status}): ${errText}`);
    }

    return await response.json();
  }
}

export const supabaseClient = new SupabaseClient();
export default supabaseClient;
