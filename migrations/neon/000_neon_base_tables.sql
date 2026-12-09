-- ============================================================================
-- VELLIA LICITAÇÕES V2 — TABELAS BASE PARA NEON (LAKEBASE POSTGRES 18)
-- Empresas: Veeluen Solutions & Excelência Ambiental
-- 100% idempotente, PostgreSQL padrão (sem dependências exclusivas do Supabase).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Oportunidades (Editais, Pregões e Licitações)
CREATE TABLE IF NOT EXISTS public.opportunities (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL,
  id_pncp TEXT,
  pncp_url TEXT,
  portal TEXT NOT NULL DEFAULT 'PNCP',
  client TEXT NOT NULL,
  client_cnpj TEXT,
  title TEXT NOT NULL,
  object TEXT NOT NULL,
  description TEXT,
  modality TEXT DEFAULT 'Pregão Eletrônico',
  contract_type TEXT DEFAULT 'Prestação de Serviços Especializados',
  situation TEXT DEFAULT 'Publicada / Recebendo Propostas',
  publish_date TEXT,
  end_date TEXT,
  days_left INTEGER,
  state VARCHAR(2) DEFAULT 'PE',
  city TEXT DEFAULT 'Recife',
  location TEXT DEFAULT 'Recife - PE',
  esfera TEXT DEFAULT '',
  is_municipal BOOLEAN NOT NULL DEFAULT false,
  is_saneamento BOOLEAN NOT NULL DEFAULT false,
  is_expired BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ,
  estimated_value TEXT,
  estimated_value_numeric NUMERIC(15, 2),
  currency VARCHAR(3) DEFAULT 'BRL',
  url TEXT,
  capture_date TIMESTAMPTZ DEFAULT NOW(),
  last_updated TIMESTAMPTZ DEFAULT NOW(),
  status TEXT DEFAULT 'Nova',
  canonical_status TEXT DEFAULT 'IDENTIFIED',
  decision TEXT,
  decision_reason TEXT,
  recommended_company TEXT NOT NULL DEFAULT 'Veeluen Solutions',
  company_scope TEXT NOT NULL DEFAULT 'ALL',
  primary_service TEXT,
  related_services JSONB DEFAULT '[]'::jsonb,
  score NUMERIC(5, 2) DEFAULT 0,
  score_tier TEXT DEFAULT 'LOW',
  priority TEXT DEFAULT 'Média',
  tags JSONB DEFAULT '[]'::jsonb,
  internal_notes TEXT,
  responsible_person TEXT,
  history JSONB DEFAULT '[]'::jsonb,
  why_matches JSONB DEFAULT '[]'::jsonb,
  risks JSONB DEFAULT '[]'::jsonb,
  score_breakdown JSONB DEFAULT '{}'::jsonb,
  explanation_summary TEXT,
  source_origin TEXT DEFAULT 'PNCP',
  raw_payload JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_opportunities_company ON public.opportunities (recommended_company);
CREATE INDEX IF NOT EXISTS idx_opportunities_status ON public.opportunities (status);
CREATE INDEX IF NOT EXISTS idx_opportunities_score ON public.opportunities (score DESC);
CREATE INDEX IF NOT EXISTS idx_opportunities_last_updated ON public.opportunities (last_updated DESC);
CREATE INDEX IF NOT EXISTS idx_opportunities_number ON public.opportunities (number);
CREATE INDEX IF NOT EXISTS idx_opportunities_id_pncp ON public.opportunities (id_pncp) WHERE id_pncp IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_opportunities_open_updated ON public.opportunities (last_updated DESC) WHERE is_expired = false;

-- 2. Cofre de Documentos (mantido para compatibilidade de schema; flag v2DocumentVault=false)
CREATE TABLE IF NOT EXISTS public.document_vault (
  id TEXT PRIMARY KEY,
  document_number TEXT,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL,
  company_name TEXT NOT NULL,
  issuer TEXT,
  issue_date DATE,
  expiry_date DATE,
  status TEXT DEFAULT 'VALIDO',
  file_url TEXT,
  file_hash TEXT,
  tags JSONB DEFAULT '[]'::jsonb,
  metadata JSONB DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_doc_vault_company ON public.document_vault (company_name);
CREATE INDEX IF NOT EXISTS idx_doc_vault_expiry ON public.document_vault (expiry_date);

-- 3. Trilha de Auditoria (LGPD & Compliance)
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY DEFAULT uuid_generate_v4()::text,
  user_name TEXT NOT NULL,
  module TEXT NOT NULL,
  action TEXT NOT NULL,
  object TEXT,
  diff_before JSONB,
  diff_after JSONB,
  result TEXT DEFAULT 'SUCESSO',
  ip_address TEXT,
  user_agent TEXT,
  timestamp TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_timestamp ON public.audit_logs (timestamp DESC);

-- 4. Portais Conectados
CREATE TABLE IF NOT EXISTS public.connected_portals (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short_name TEXT,
  category TEXT NOT NULL DEFAULT 'PREFEITURA',
  type TEXT,
  status TEXT NOT NULL DEFAULT 'Conectado',
  base_url TEXT,
  uf VARCHAR(2) DEFAULT 'BR',
  city TEXT,
  cnpj TEXT,
  esfera TEXT DEFAULT 'M',
  search_filter TEXT,
  description TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_core BOOLEAN NOT NULL DEFAULT false,
  last_sync TEXT,
  last_success TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_connected_portals_category ON public.connected_portals (category) WHERE is_active = true;

-- 5. Logins de Acesso (Equipe Veeluen Solutions & Excelência Ambiental — PBKDF2-SHA256)
CREATE TABLE IF NOT EXISTS public.access_users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  login TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'ANALISTA',
  role_label TEXT NOT NULL DEFAULT 'Analista de Licitações',
  company_scope TEXT NOT NULL DEFAULT 'ALL',
  company_scope_label TEXT NOT NULL DEFAULT 'Ambas as Empresas (Veeluen & Excelência)',
  department TEXT DEFAULT 'Licitações & Comercial',
  status TEXT NOT NULL DEFAULT 'ATIVO',
  is_master BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_access_users_status ON public.access_users (status);

-- 6. Chat Interno da Equipe
CREATE TABLE IF NOT EXISTS public.internal_chat_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  room_type TEXT NOT NULL DEFAULT 'channel',
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT DEFAULT 'Analista de Licitações',
  recipient_id TEXT,
  content TEXT NOT NULL,
  opportunity_id TEXT,
  opportunity_number TEXT,
  opportunity_client TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_internal_chat_room_created ON public.internal_chat_messages (room_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_internal_chat_created ON public.internal_chat_messages (created_at DESC);
