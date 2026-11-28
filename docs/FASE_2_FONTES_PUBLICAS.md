# Vellia Licitações V2 — Documentação Operacional da Fase 2 (Fontes Públicas Validadas)

> **Branch:** `feat/v2-fase-2-fontes-publicas` (baseada em `feat/v2-fase-1-fundacao`)  
> **Data de validação documental e live:** `2026-11-28`  
> **Regra de honestidade técnica:** Somente **PNCP** e **Compras.gov.br (Dados Abertos MGI)** foram validados na documentação oficial OpenAPI 3.1.0 e comprovados com consulta real permitida. **Todas as 12 fontes candidatas/privadas permanecem estritamente em `a_validar` ou `disponivel_manualmente` (`is_active = false`).**

---

## 1. Matriz de Validação Oficial (Evidências Reais)

| Fonte (`id`) | Documentação Oficial / OpenAPI | Endpoint Validado | Resultado Real (`2026-11-28`) | Método & Restrição | Status V2 |
|---|---|---|---|---|---|
| `source-pncp` | [Swagger UI](https://pncp.gov.br/api/consulta/swagger-ui/index.html) • [OpenAPI 3.1.0](https://pncp.gov.br/api/consulta/v3/api-docs) | `GET /api/consulta/v1/contratacoes/publicacao`<br>`GET /api/consulta/v1/contratacoes/proposta`<br>`GET /api/pncp/v1/orgaos/{cnpj}/compras/{ano}/{seq}/arquivos` | OpenAPI `200 OK` (`44ms`)<br>Publicação `200 OK` (`10` itens / `4.960` na janela)<br>Proposta `204 No Content` (vazio válido)<br>Arquivos `200 OK` (`59ms`) | API pública REST gratuita, sem API Key, `CORS: *` (browser + server-side) | **`ativa`** |
| `source-comprasgov` | [Swagger UI](https://dadosabertos.compras.gov.br/swagger-ui/index.html) • [OpenAPI 3.1.0](https://dadosabertos.compras.gov.br/v3/api-docs) | `GET /modulo-contratacoes/1_consultarContratacoes_PNCP_14133`<br>`GET /modulo-contratacoes/1.1_consultarContratacoes_PNCP_14133_Id`<br>`GET /modulo-contratacoes/2.1_consultarItensContratacoes_PNCP_14133_Id` | OpenAPI `200 OK` (`253ms`)<br>Contratações `200 OK` (`261ms`, `10` itens / `1.869` na janela)<br>Detalhe ID `200 OK` | API Dados Abertos MGI gratuita, sem API Key, **`CORS` ausente → execução obrigatória server-side** | **`ativa` (server-side)** |
| `source-pe-integrado`, `source-portal-compras-publicas`, `source-bll-compras`, `source-bnc-compras`, `source-licitanet`, `source-licitar-digital`, `source-licitacoes-e-bb`, `source-petronect`, `source-websupply` | Pendente validação oficial individual | Nenhum conector direto ativado | Não promovidas | Candidatas (cobertura parcial apenas quando refletidas no PNCP) | **`a_validar`** (`is_active = false`) |
| `source-ariba`, `source-mercado-eletronico`, `source-coupa` | Portais privados B2B | Sem automação sem autorização | Fluxo manual | Gestão manual / homologação / convites (Fase 5) | **`disponivel_manualmente`** (`is_active = false`) |

---

## 2. Componentes Implementados na Fase 2

- **Migração SQL 002:** [002_v2_validated_public_sources.sql](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/migrations/002_v2_validated_public_sources.sql) — cria `public.source_cursors`, grava evidências oficiais em `public.sources` apenas para `source-pncp` e `source-comprasgov` e reforça `is_active = false` para todos os candidatos.
- **Rollback SQL 002:** [002_v2_validated_public_sources_down.sql](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/migrations/rollback/002_v2_validated_public_sources_down.sql) — remove `public.source_cursors` e reverte `source-comprasgov` para `a_validar`.
- **Adaptador Oficial PNCP:** [pncpOfficialAdapter.js](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/src/services/v2/adapters/pncpOfficialAdapter.js) — contrato V2 completo (`discover`, `fetchDetails`, `listAttachments`, `healthCheck`), tratamento de `204 No Content`, paginação via cursor JSON e preservação de `valueStatus` sem fabricar cifras.
- **Adaptador Oficial Compras.gov.br:** [comprasGovOfficialAdapter.js](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/src/services/v2/adapters/comprasGovOfficialAdapter.js) — contrato V2 completo (`discover`, `fetchDetails`, `listItems`, `healthCheck`), tratamento de `orcamentoSigilosoCodigo`, rejeição de `contratacaoExcluida: true` e `canonicalKey` compartilhado (`pncp:<numeroControlePNCP>`).
- **Pipeline Unificado:** [publicIngestionPipeline.js](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/src/services/v2/publicIngestionPipeline.js) — executa adaptadores com lock/timeout/backoff, deduplica oportunidades cross-source preservando 2 registros de proveniência (`source-pncp` + `source-comprasgov`) com SHA-256, registra `source_runs` e persiste `source_cursors` sem avançar cursor em caso de falha.
- **Seed Idempotente CLI:** [seed-v2-catalog.mjs](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/scripts/seed-v2-catalog.mjs).
- **Verificador Live Read-Only:** [verify-phase2-live.mjs](file:///c:/Users/USU%C3%81RIO/OneDrive/%C3%81rea%20de%20Trabalho/OneDrive/Documentos/Vellia%20Licita%C3%A7%C3%B5es/scripts/verify-phase2-live.mjs).

---

## 3. Comandos de Operação e Verificação

```bash
# 1. Simular seed idempotente (padrão seguro: dry-run, sem escrita)
npm run seed:v2:dry

# 2. Simular seed inicial conservador (TODAS as fontes em a_validar/manual, 0 ativas)
node scripts/seed-v2-catalog.mjs --dry-run --all-to-validate

# 3. Executar suíte offline completa de testes com fixtures (Fases 1 + 2, zero rede/nuvem)
npm test

# 4. Executar consulta real permitida (read-only: 1 página PNCP + 1 página Compras.gov.br + detalhes)
npm run verify:phase2:live

# 5. Aplicar seed idempotente no Supabase (SOMENTE após executar migrations 001 e 002)
node scripts/seed-v2-catalog.mjs --apply
```

---

## 4. Ordem de Aplicação no Supabase (Apenas Após Aprovação)

1. Gerar backup/snapshot no painel do Supabase.
2. Executar `migrations/001_v2_foundation.sql`.
3. Executar `migrations/002_v2_validated_public_sources.sql`.
4. Confirmar que `public.sources` tem apenas `source-pncp` e `source-comprasgov` com `status = 'ativa'` e que todos os demais 12 registros permanecem `a_validar` ou `disponivel_manualmente` (`is_active = false`).

---

## 5. Rollback da Fase 2

1. **Feature flag (imediato, sem deploy):** defina `VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS=false` (ou via `localStorage`) para desativar os adaptadores diretos da Fase 2.
2. **Banco de dados (se 002 tiver sido aplicada):** execute `migrations/rollback/002_v2_validated_public_sources_down.sql`.
3. **Código (Git):** retorne à branch `feat/v2-fase-1-fundacao` (`28c4602`) ou `main` (`f226ae2`).
