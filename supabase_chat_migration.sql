-- ============================================================================
-- VELLIA LICITAÇÕES — CHAT INTERNO EM TEMPO REAL (public.internal_chat_messages)
-- 100% idempotente. Executar no SQL Editor do Supabase quando desejar usar a
-- tabela dedicada (enquanto não executar, o chat já funciona via fallback nuvem).
-- ============================================================================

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

-- Índice composto otimizado para carregamento cronológico por sala/DM
CREATE INDEX IF NOT EXISTS idx_internal_chat_room_created
  ON public.internal_chat_messages (room_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_internal_chat_created
  ON public.internal_chat_messages (created_at DESC);

ALTER TABLE public.internal_chat_messages REPLICA IDENTITY FULL;

-- Permissões da Data API e Row Level Security (RLS)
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

-- Ativar Realtime WebSocket na tabela do chat
DO $$ BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.internal_chat_messages;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
