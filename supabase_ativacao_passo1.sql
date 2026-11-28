-- ============================================================================
-- VELLIA LICITAÇÕES — PASSO 1: ATIVAÇÃO CONSOLIDADA NO SUPABASE
-- 1) Cria a tabela dedicada do Chat Interno (public.internal_chat_messages)
-- 2) Migra automaticamente eventuais mensagens do fallback (audit_logs)
-- 3) Ativa Realtime instantâneo (WebSocket) nas 5 tabelas do sistema
--
-- 100% seguro e idempotente (pode ser executado mais de uma vez sem perder dados).
-- ============================================================================

-- 1. TABELA DEDICADA DO CHAT INTERNO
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

-- Índices otimizados para consulta por sala, sincronização global e vínculo com edital
CREATE INDEX IF NOT EXISTS idx_internal_chat_room_created
  ON public.internal_chat_messages (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_internal_chat_created
  ON public.internal_chat_messages (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_internal_chat_opportunity
  ON public.internal_chat_messages (opportunity_id)
  WHERE opportunity_id IS NOT NULL;

-- Migra eventuais mensagens salvas anteriormente no fallback (public.audit_logs)
INSERT INTO public.internal_chat_messages (
  id,
  room_id,
  room_type,
  sender_id,
  sender_name,
  sender_role,
  recipient_id,
  content,
  opportunity_id,
  opportunity_number,
  opportunity_client,
  created_at
)
SELECT
  COALESCE(diff_after->>'id', id::TEXT) AS id,
  COALESCE(diff_after->>'roomId', object, 'channel:geral') AS room_id,
  COALESCE(diff_after->>'roomType', CASE WHEN COALESCE(diff_after->>'roomId', '') LIKE 'dm:%' THEN 'dm' ELSE 'channel' END) AS room_type,
  COALESCE(diff_after->>'senderId', 'legacy') AS sender_id,
  COALESCE(diff_after->>'senderName', user_name, 'Usuário') AS sender_name,
  COALESCE(diff_after->>'senderRole', 'Equipe') AS sender_role,
  NULLIF(diff_after->>'recipientId', '') AS recipient_id,
  COALESCE(diff_after->>'content', '') AS content,
  NULLIF(diff_after->'opportunityRef'->>'id', '') AS opportunity_id,
  NULLIF(diff_after->'opportunityRef'->>'number', '') AS opportunity_number,
  NULLIF(diff_after->'opportunityRef'->>'client', '') AS opportunity_client,
  COALESCE(NULLIF(diff_after->>'createdAt', '')::TIMESTAMPTZ, timestamp, NOW()) AS created_at
FROM public.audit_logs
WHERE module = 'INTERNAL_CHAT'
  AND action = 'CHAT_MESSAGE'
  AND diff_after IS NOT NULL
  AND COALESCE(diff_after->>'content', '') <> ''
ON CONFLICT (id) DO NOTHING;

-- Permissões da Data API e Row Level Security (RLS)
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.internal_chat_messages TO anon, authenticated;

ALTER TABLE public.internal_chat_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vellia_internal_chat_select" ON public.internal_chat_messages;
DROP POLICY IF EXISTS "vellia_internal_chat_insert" ON public.internal_chat_messages;
DROP POLICY IF EXISTS "vellia_internal_chat_delete" ON public.internal_chat_messages;

CREATE POLICY "vellia_internal_chat_select" ON public.internal_chat_messages
  FOR SELECT TO anon, authenticated USING (true);

CREATE POLICY "vellia_internal_chat_insert" ON public.internal_chat_messages
  FOR INSERT TO anon, authenticated WITH CHECK (true);

CREATE POLICY "vellia_internal_chat_delete" ON public.internal_chat_messages
  FOR DELETE TO anon, authenticated USING (true);

-- 2. ATIVAÇÃO DO REALTIME INSTANTÂNEO EM TODAS AS 5 TABELAS PRINCIPAIS
ALTER TABLE public.opportunities REPLICA IDENTITY FULL;
ALTER TABLE public.connected_portals REPLICA IDENTITY FULL;
ALTER TABLE public.access_users REPLICA IDENTITY FULL;
ALTER TABLE public.document_vault REPLICA IDENTITY FULL;
ALTER TABLE public.internal_chat_messages REPLICA IDENTITY FULL;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.opportunities;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.connected_portals;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.access_users;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.document_vault;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.internal_chat_messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. VERIFICAÇÃO FINAL (deve listar as 5 tabelas ativas no Realtime)
SELECT
  tablename AS tabela_realtime_ativa
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime'
  AND schemaname = 'public'
ORDER BY tablename;
