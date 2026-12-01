-- ============================================================================
-- VELLIA LICITAÇÕES V2 — ROLLBACK DA MIGRAÇÃO 010 (EVIDÊNCIAS ONDA 2 & NORDESTE)
-- Retorna as 15 fontes da Onda 2 e Portais Estaduais do Nordeste para 'a_validar'.
-- Preserva integralmente PNCP, Compras.gov.br, Onda 1 e todas as tabelas legadas.
-- ============================================================================

UPDATE public.sources
SET
  status = 'a_validar',
  is_active = false,
  terms_checked_at = NULL
WHERE id IN (
  'source-bbmnet',
  'source-compras-br',
  'source-licita-mais-brasil',
  'source-licitacoes-caixa',
  'source-sistema-s',
  'source-m2a-compras',
  'source-pregao-banrisul',
  'source-portal-estadual-al',
  'source-portal-estadual-pb',
  'source-portal-estadual-rn',
  'source-portal-estadual-ce',
  'source-portal-estadual-ba',
  'source-portal-estadual-se',
  'source-portal-estadual-pi',
  'source-portal-estadual-ma'
);
