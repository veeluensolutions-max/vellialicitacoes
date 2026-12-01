-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 011 (FASE 5 COMPRAS PRIVADAS)
-- Remove exclusivamente os seeds aditivos e colunas introduzidos pela Migração 011.
-- Preserva integralmente os dados das Migrações 001–010 e todas as tabelas legadas.
-- ============================================================================

DELETE FROM public.private_target_accounts
WHERE id IN (
  'tgt-aegea', 'tgt-brk', 'tgt-igua', 'tgt-aguas-sertao', 'tgt-verde-alagoas', 'tgt-gs-inima',
  'tgt-aguas-do-brasil', 'tgt-ambiental-ceara', 'tgt-aguas-do-rio', 'tgt-aguas-de-teresina', 'tgt-aguas-de-manaus',
  'tgt-transpetro', 'tgt-neoenergia', 'tgt-termopernambuco', 'tgt-copergas', 'tgt-engie', 'tgt-tag',
  'tgt-axia-energia', 'tgt-nts', 'tgt-tbg', 'tgt-equatorial', 'tgt-energisa',
  'tgt-gerdau', 'tgt-braskem', 'tgt-vale', 'tgt-stellantis', 'tgt-ambev', 'tgt-heineken', 'tgt-suzano',
  'tgt-votorantim-cimentos', 'tgt-cimento-nacional', 'tgt-dexco', 'tgt-pepsico', 'tgt-grupo-petropolis',
  'tgt-tecon-suape', 'tgt-aena', 'tgt-wilson-sons',
  'tgt-coruripe', 'tgt-caete', 'tgt-trapiche', 'tgt-petribu', 'tgt-raizen',
  'tgt-sao-martinho', 'tgt-tercio-wanderley', 'tgt-usina-sao-jose'
)
AND supplier_status = 'alvo_identificado'
AND contact_history = '[]'::jsonb;

UPDATE public.private_target_accounts
SET supplier_status = 'alvo_identificado'
WHERE supplier_status = 'nao_aplicavel';

ALTER TABLE public.private_target_accounts
  DROP CONSTRAINT IF EXISTS private_target_accounts_supplier_status_check;

ALTER TABLE public.private_target_accounts
  ADD CONSTRAINT private_target_accounts_supplier_status_check
  CHECK (supplier_status IN (
    'alvo_identificado',
    'cadastro_solicitado',
    'documentos_enviados',
    'homologacao_pendente',
    'homologado',
    'intervencao_necessaria',
    'bloqueado'
  ));

DROP INDEX IF EXISTS public.idx_private_targets_commercial_owner;

ALTER TABLE public.private_target_accounts
  DROP COLUMN IF EXISTS supplier_status_by_company,
  DROP COLUMN IF EXISTS official_site_url,
  DROP COLUMN IF EXISTS city;
