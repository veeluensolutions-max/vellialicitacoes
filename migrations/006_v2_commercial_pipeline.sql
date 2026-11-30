-- ============================================================================
-- VELLIA LICITAÇÕES V2 — MIGRAÇÃO 006: FUNIL COMERCIAL, INDICADORES E ALERTAS (FASE 6)
-- Referência: Especificação V2 Seções 7 e 11
-- Regras:
--   - 100% aditiva e idempotente (não altera nem apaga tabelas ou registros legados).
--   - Separa margem estimada (proposta vs custo estimado) de margem realizada (ganha vs custo realizado).
--   - Registra histórico imutável de transição de etapa com data, ator e motivo.
--   - Deduplica alertas por chave única (regra + entidade + usuário + bucket).
-- Rollback correspondente: migrations/rollback/006_v2_commercial_pipeline_down.sql
-- ============================================================================

-- 1. FUNIL COMERCIAL & PROPOSTAS
CREATE TABLE IF NOT EXISTS public.commercial_pipeline (
  id TEXT PRIMARY KEY,
  entity_kind TEXT NOT NULL
    CHECK (entity_kind IN ('EDITAL', 'DISPENSA', 'CONVITE', 'COTACAO', 'FUTURA')),
  entity_id TEXT NOT NULL,
  canonical_key TEXT,
  company_id TEXT NOT NULL
    CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions')),
  title TEXT NOT NULL,
  buyer_name TEXT,
  source_id TEXT,
  uf VARCHAR(2),
  owner_id TEXT,
  owner_name TEXT,
  stage TEXT NOT NULL DEFAULT 'captada'
    CHECK (stage IN (
      'captada',
      'em_analise',
      'qualificada',
      'decisao_concorrer',
      'proposta_em_preparacao',
      'enviada',
      'aguardando_resultado',
      'ganha',
      'perdida',
      'desistida'
    )),
  estimated_cost NUMERIC(18,2) CHECK (estimated_cost IS NULL OR estimated_cost >= 0),
  proposed_value NUMERIC(18,2) CHECK (proposed_value IS NULL OR proposed_value >= 0),
  won_value NUMERIC(18,2) CHECK (won_value IS NULL OR won_value >= 0),
  realized_cost NUMERIC(18,2) CHECK (realized_cost IS NULL OR realized_cost >= 0),
  value_status TEXT NOT NULL DEFAULT 'nao_informado'
    CHECK (value_status IN ('sigiloso', 'nao_informado', 'estimado', 'contratado', 'proposto')),
  next_action TEXT,
  loss_or_withdraw_reason TEXT,
  stage_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (entity_kind, entity_id, company_id)
);

CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_company_stage
  ON public.commercial_pipeline (company_id, stage);
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_canonical_key
  ON public.commercial_pipeline (canonical_key) WHERE canonical_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_source_id
  ON public.commercial_pipeline (source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_stage_updated
  ON public.commercial_pipeline (stage_updated_at DESC);

DROP TRIGGER IF EXISTS trg_commercial_pipeline_updated_at ON public.commercial_pipeline;
CREATE TRIGGER trg_commercial_pipeline_updated_at
  BEFORE UPDATE ON public.commercial_pipeline
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 2. HISTÓRICO IMUTÁVEL DE TRANSIÇÕES DO FUNIL (DATA, ATOR E MOTIVO)
CREATE TABLE IF NOT EXISTS public.commercial_pipeline_history (
  id TEXT PRIMARY KEY,
  pipeline_id TEXT NOT NULL REFERENCES public.commercial_pipeline(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL
    CHECK (to_stage IN (
      'captada',
      'em_analise',
      'qualificada',
      'decisao_concorrer',
      'proposta_em_preparacao',
      'enviada',
      'aguardando_resultado',
      'ganha',
      'perdida',
      'desistida'
    )),
  actor_id TEXT,
  actor_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_commercial_pipeline_history_pipe_time
  ON public.commercial_pipeline_history (pipeline_id, changed_at DESC);

-- 3. ALERTAS DEDUPLICADOS POR EVENTO, USUÁRIO E REGRA (V2 Seções 7 & 11)
CREATE TABLE IF NOT EXISTS public.v2_alerts (
  id TEXT PRIMARY KEY,
  dedup_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  company_id TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_id IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  entity_kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  rule_id TEXT NOT NULL
    CHECK (rule_id IN (
      'high_adherence_new',
      'deadline_7d',
      'deadline_3d',
      'deadline_1d',
      'opportunity_changed',
      'future_contract_window',
      'source_persistent_failure'
    )),
  severity TEXT NOT NULL DEFAULT 'info'
    CHECK (severity IN ('critical', 'warning', 'info')),
  channel TEXT NOT NULL DEFAULT 'in_app'
    CHECK (channel IN ('in_app', 'daily_digest', 'email', 'whatsapp')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'sent', 'read', 'dismissed', 'failed')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_v2_alerts_user_status_time
  ON public.v2_alerts (user_id, delivery_status, sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_v2_alerts_rule_entity
  ON public.v2_alerts (rule_id, entity_id);

-- 4. PREFERÊNCIAS DE ALERTAS E RESUMO DIÁRIO CONFIGURÁVEL
CREATE TABLE IF NOT EXISTS public.v2_alert_preferences (
  user_id TEXT PRIMARY KEY,
  company_scope TEXT NOT NULL DEFAULT 'ALL'
    CHECK (company_scope IN ('excelencia-ambiental', 'veeluen-solutions', 'ALL')),
  daily_digest_enabled BOOLEAN NOT NULL DEFAULT true,
  daily_digest_hour TEXT NOT NULL DEFAULT '07:30',
  min_high_adherence_score INTEGER NOT NULL DEFAULT 80
    CHECK (min_high_adherence_score BETWEEN 40 AND 100),
  deadline_windows_days JSONB NOT NULL DEFAULT '[7, 3, 1]'::jsonb,
  source_failure_threshold INTEGER NOT NULL DEFAULT 3
    CHECK (source_failure_threshold BETWEEN 1 AND 20),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_v2_alert_preferences_updated_at ON public.v2_alert_preferences;
CREATE TRIGGER trg_v2_alert_preferences_updated_at
  BEFORE UPDATE ON public.v2_alert_preferences
  FOR EACH ROW EXECUTE FUNCTION public.vellia_set_updated_at();

-- 5. PERMISSÕES E RLS (compatível com Fases 1-5; endurecido por claims na Fase 7)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.commercial_pipeline TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.commercial_pipeline_history TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.v2_alerts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.v2_alert_preferences TO anon, authenticated;

ALTER TABLE public.commercial_pipeline ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_pipeline_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.v2_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.v2_alert_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_commercial_pipeline_all" ON public.commercial_pipeline;
CREATE POLICY "vellia_commercial_pipeline_all" ON public.commercial_pipeline FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history;
CREATE POLICY "vellia_commercial_pipeline_history_all" ON public.commercial_pipeline_history FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alerts_all" ON public.v2_alerts;
CREATE POLICY "vellia_v2_alerts_all" ON public.v2_alerts FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences;
CREATE POLICY "vellia_v2_alert_preferences_all" ON public.v2_alert_preferences FOR ALL TO anon, authenticated USING (true) WITH CHECK (true);

SELECT
  (SELECT COUNT(*) FROM public.commercial_pipeline) AS total_funil,
  (SELECT COUNT(*) FROM public.v2_alerts) AS total_alertas;
