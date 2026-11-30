-- ============================================================================
-- ROLLBACK DA MIGRAÇÃO 008 — EVIDÊNCIAS DA 1ª ONDA
-- Retorna as 8 plataformas públicas/estatais para status = 'a_validar' (is_active = false).
-- ============================================================================

UPDATE public.sources SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-pe-integrado',
  'source-portal-compras-publicas',
  'source-bll-compras',
  'source-bnc-compras',
  'source-licitanet',
  'source-licitar-digital',
  'source-licitacoes-e-bb',
  'source-petronect'
);

UPDATE public.buyers SET
  official_url = 'https://fornecedoresbrk.com.br/'
WHERE id = 'buyer-brk';
