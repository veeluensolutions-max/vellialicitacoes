# Vellia Licitações V2 — Documentação Operacional da Fase 1 (Fundação)

> **Branch:** `feat/v2-fase-1-fundacao`  
> **Escopo:** Separação estrutural entre **Fontes/Conectores** e **Compradores/Alvos**, modelo aditivo de proveniência (`opportunity_sources`), telemetria dedicada de execuções (`source_runs`), contrato resiliente de adaptadores, feature flags modulares, contenção do inchaço em `audit_logs`, higiene de `.env` e linha de base de testes automatizados.

---

## 1. Arquitetura Implementada na Fase 1

| Componente | Arquivo | Responsabilidade |
|---|---|---|
| Migração SQL Aditiva | `migrations/001_v2_foundation.sql` | Cria `sources`, `buyers`, `buyer_sources`, `source_runs`, `opportunity_sources`, `opportunity_documents`, adiciona colunas opcionais em `opportunities` e faz backfill não-destrutivo. |
| Rollback SQL Seguro | `migrations/rollback/001_v2_foundation_down.sql` | Remove exclusivamente as tabelas e colunas criadas na Fase 1, preservando 100% das tabelas e registros existentes. |
| Feature Flags | `src/config/featureFlags.js` | Liga/desliga cada módulo V2 via `VITE_FF_*` ou override local em `localStorage`. |
| Modelos Canônicos | `src/services/v2/v2CatalogModels.js` | Enums oficiais de status (apenas `source-pncp` inicia `ativa`; demais `a_validar` ou `disponivel_manualmente`) e seeds de 14 fontes + 24 compradores. |
| Catálogo de Fontes & Execuções | `src/services/v2/sourceCatalogService.js` | Persistência cloud-first em `public.sources` e `public.source_runs` com fallback seguro para catálogo local quando a migração 001 ainda não foi aplicada. |
| Catálogo de Compradores | `src/services/v2/buyerCatalogService.js` | Persistência cloud-first em `public.buyers` e `public.buyer_sources` com gestão de homologação de fornecedor e auditoria de alterações humanas. |
| Proveniência & Hash | `src/services/v2/provenanceService.js` | Chave canônica (`pncp:` -> `cnpj:` -> `org:`), SHA-256 determinístico, detecção honesta de `value_status` e upsert idempotente em `opportunity_sources`. |
| Contrato & Runner Resiliente | `src/services/v2/ingestionRunnerContract.js` | Validação do contrato de adaptador (`discover`, `fetchDetails`, `healthCheck`), timeout via `AbortController`, backoff exponencial + `Retry-After` e lock por fonte. |
| Console Evoluído | `src/components/ConnectedPortalsView.jsx` | Interface em 3 abas (`Conectores & Plataformas`, `Compradores & Alvos`, `Execuções & Logs`) atrás da flag `v2SourceCatalog`. |
| Contenção de Carga no Browser | `src/App.jsx` & `src/services/pncp/pncpContinuousIngestionWorker.js` | Workers pesados no navegador ficam sob `browserHeavyWorkers=false` (padrão V2 Seção 6) e deixam de gravar loops automáticos em `audit_logs`. |

---

## 2. Variáveis de Ambiente (Nomes Oficiais)

Consulte o modelo em `.env.example`. **Nunca versione `.env` nem exponha chaves reais em logs ou commits.**

- `VITE_SUPABASE_URL` / `SUPABASE_URL`: URL da instância Supabase.
- `VITE_SUPABASE_ANON_KEY` / `SUPABASE_ANON_KEY`: Chave pública anon do Supabase.
- `VITE_FF_V2_SOURCE_CATALOG`: Ativa (`true`, padrão) ou desativa (`false`, rollback visual imediato) o console V2 de Fontes, Compradores e Execuções.
- `VITE_FF_BROWSER_HEAVY_WORKERS`: Mantém workers pesados no navegador desligados (`false`, padrão recomendado) — a coleta contínua ocorre via robô server-side (`scripts/cloud-sweep-sync.mjs`) e botão manual.
- `VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS`, `VITE_FF_V2_QUALIFICATION_ENGINE`, `VITE_FF_V2_FUTURE_RADAR`, `VITE_FF_V2_PRIVATE_PROCUREMENT`, `VITE_FF_V2_COMMERCIAL_PIPELINE`: Permanecem `false` até a aprovação das Fases 2 a 6.
- `SWEEP_MAX_PER_QUERY`: Limite de resultados por consulta no robô `scripts/cloud-sweep-sync.mjs` (padrão `8`).

---

## 3. Como Aplicar a Migração SQL 001 no Supabase (Somente Após Aprovação)

1. Faça backup/snapshot preventivo no painel do Supabase (**Database -> Backups**).
2. Abra o **SQL Editor** do projeto Supabase.
3. Execute o conteúdo integral de `migrations/001_v2_foundation.sql`.
4. Verifique as contagens sem perda de dados:
   ```sql
   SELECT 'opportunities' AS tabela, count(*) FROM public.opportunities
   UNION ALL SELECT 'sources', count(*) FROM public.sources
   UNION ALL SELECT 'buyers', count(*) FROM public.buyers
   UNION ALL SELECT 'buyer_sources', count(*) FROM public.buyer_sources
   UNION ALL SELECT 'opportunity_sources', count(*) FROM public.opportunity_sources;
   ```
5. Resultado esperado: `opportunities` preservado intacto (75+ registros), `sources = 14` (apenas `source-pncp` com `status = 'ativa'`), `buyers = 24`, e backfill de `opportunity_sources` populado.

---

## 4. Testes Automatizados & Verificação Local

```bash
# 1. Executar suíte isolada de testes (sem gravação na nuvem)
npm test

# 2. Verificar build de produção Vite
npm run build

# 3. Verificar lint focado nos arquivos da Fase 1
npx oxlint src/config/featureFlags.js src/services/v2/ src/components/ConnectedPortalsView.jsx tests/phase1_foundation.test.mjs
```

---

## 5. Procedimento de Rollback

### Rollback Instantâneo na Interface (Zero Downtime)
Defina `VITE_FF_V2_SOURCE_CATALOG=false` no ambiente (ou no navegador: `localStorage.setItem('vellia_feature_flags_v2', JSON.stringify({ v2SourceCatalog: false }))` e recarregue). A aba **Portais Conectados** volta instantaneamente ao layout clássico sem afetar nenhum dado.

### Rollback de Código (Git)
Como a Fase 1 está isolada na branch `feat/v2-fase-1-fundacao`, basta permanecer na branch `main` (commit `f226ae2`) ou reverter o merge caso venha a ser integrado.

### Rollback de Banco de Dados (Somente se a migração 001 tiver sido aplicada)
Execute `migrations/rollback/001_v2_foundation_down.sql` no **SQL Editor** do Supabase. Todas as tabelas e registros anteriores à V2 (`opportunities`, `connected_portals`, `access_users`, `document_vault`, `audit_logs`, `internal_chat_messages`) permanecem intactos.
