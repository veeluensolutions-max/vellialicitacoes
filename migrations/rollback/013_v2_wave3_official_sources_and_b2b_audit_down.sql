-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 013
-- (ONDA 3 OFICIAL PB/TCE-PE/TCE-CE/TCE-PI & AUDITORIA B2B)
-- Reverte apenas os registros inseridos/atualizados pela Migração 013.
-- Preserva 100% intactas todas as tabelas legadas e registros de oportunidades.
-- ============================================================================

-- 1. Remove os 28 vínculos adicionados pela Migração 013 em public.buyer_sources
DELETE FROM public.buyer_sources
WHERE (buyer_id, source_id) IN (
  ('buyer-compesa', 'source-tce-pe'),
  ('buyer-suape', 'source-tce-pe'),
  ('buyer-porto-recife', 'source-tce-pe'),
  ('buyer-copergas', 'source-tce-pe'),
  ('buyer-cagepa', 'source-portal-estadual-pb'),
  ('buyer-porto-pecem', 'source-tce-ce'),
  ('buyer-agespisa', 'source-tce-pi'),
  ('buyer-aguas-do-sertao', 'source-ariba'),
  ('buyer-axia-energia', 'source-ariba'),
  ('buyer-nts', 'source-ariba'),
  ('buyer-energisa', 'source-websupply'),
  ('buyer-neoenergia', 'source-ariba'),
  ('buyer-termopernambuco', 'source-ariba'),
  ('buyer-embasa', 'source-pncp'),
  ('buyer-embasa', 'source-licitacoes-e-bb'),
  ('buyer-cagece', 'source-pncp'),
  ('buyer-casal', 'source-pncp'),
  ('buyer-caern', 'source-pncp'),
  ('buyer-cagepa', 'source-pncp'),
  ('buyer-deso', 'source-pncp'),
  ('buyer-sabesp', 'source-pncp'),
  ('buyer-copasa', 'source-pncp'),
  ('buyer-cesan', 'source-pncp'),
  ('buyer-cedae', 'source-pncp'),
  ('buyer-sanepar', 'source-pncp'),
  ('buyer-casan', 'source-pncp'),
  ('buyer-saneago', 'source-pncp'),
  ('buyer-caesb', 'source-pncp')
);

-- 2. Reverte status das 4 plataformas B2B em public.private_platforms (estado pós-005/011)
UPDATE public.private_platforms
SET status = 'a_validar'
WHERE id IN ('plat-websupply', 'plat-bionexo');

-- 3. Reverte status em public.sources (estado pós-010)
UPDATE public.sources
SET
  source_type = 'public_portal',
  status = 'disponivel_manualmente',
  is_active = false,
  priority = 'P2'
WHERE id = 'source-portal-estadual-pb';

UPDATE public.sources
SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-websupply',
  'source-nimbi',
  'source-oracle-supplier',
  'source-bionexo'
);

-- 4. Remove source-tce-pe, source-tce-ce e source-tce-pi somente se sem proveniências vinculadas
DELETE FROM public.sources s
WHERE s.id IN ('source-tce-pe', 'source-tce-ce', 'source-tce-pi')
  AND NOT EXISTS (
    SELECT 1 FROM public.opportunity_sources os WHERE os.source_id = s.id
  );
