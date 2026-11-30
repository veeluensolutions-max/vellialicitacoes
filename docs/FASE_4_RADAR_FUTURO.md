# Vellia Licitações V2 — Documentação Operacional da Fase 4 (Radar de Contratações Futuras)

> **Branch:** `feat/v2-fase-4-radar-futuro`  
> **Feature flag:** `v2FutureRadar` (`VITE_FF_V2_FUTURE_RADAR`, padrão `true`; desligar oculta imediatamente a aba sem afetar nenhum edital).

---

## 1. Descoberta e Evidência Real dos Endpoints Oficiais (`2026-11-30`)

Todos os endpoints abaixo foram inspecionados nos arquivos OpenAPI 3.1.0 oficiais e testados com consulta real read-only (`tamanhoPagina >= 10`, mínimo exigido pelos dois servidores):

| Tipo | Endpoint Oficial | Status Real (`2026-11-30`) | Observação Técnica Real |
|---|---|---|---|
| **Contratos (PNCP)** | `GET https://pncp.gov.br/api/consulta/v1/contratos` | **`200 OK`** (`CORS: *`, `25.865` registros na janela) | Retorna `valorInicial`, `valorGlobal`, `valorAcumulado`, `numeroRetificacao`, `dataVigenciaFim` e `numeroControlePncpCompra` (vínculo direto com edital). |
| **Atas (Compras.gov.br ARP)** | `GET https://dadosabertos.compras.gov.br/modulo-arp/1.2_consultarARP_FimVigencia` | **`200 OK`** (`248ms`, `37.843` registros, `CORS: null`) | Permite consultar diretamente atas por janela de vencimento (`dataVigenciaFinalMin`/`Max`). **Execução server-side obrigatória por CORS.** |
| **Atas (PNCP)** | `GET https://pncp.gov.br/api/consulta/v1/atas` | **`200 OK`** (`CORS: *`, `486.449` registros) | Detectado registro real com data inválida `"7203-07-27"` → sanitizador (`2000..2100`) converte para `null` + aviso sem quebrar alertas. |
| **PCA (PNCP)** | `GET https://pncp.gov.br/api/consulta/v1/pca/atualizacao` e `/v1/pca/usuario` | **Instável (`500` / timeout em 10–57s)** | Adaptador implementado conforme OpenAPI com tolerância a falhas; fluxo manual oficial de registro de PCA disponível imediatamente. |
| **Contratos / PGC (Compras.gov.br)** | `/modulo-contratos/1.2_consultarContratos_FimVigencia`, `/modulo-pgc/1_consultarPgcDetalhe` | **`404 Resource not found`** no gateway real | Apesar de listados no OpenAPI `/v3/api-docs`, não respondem no gateway atual; **NÃO ativados**. |

---

## 2. Separação Estrita de Entidades & Regras de Negócio

- **PCA (`procurement_plans`)**, **Contratos (`public_contracts`)** e **Atas (`price_registration_atas`)** são armazenados separadamente de **Editais Abertos (`opportunities`)** e **nunca confundem Ata com Contrato**.
- **Sem dados fictícios em produção:** o radar inicia vazio até sincronizar dados reais do PNCP ou cadastrar manualmente. Os exemplos ilustrativos da especificação V2 ficam exclusivamente em `tests/fixtures/phase4_future_radar_fixtures.json`.
- **Cenários sem valor e sem previsão:** valores ausentes/sigilosos são **excluídos** da soma do card *Valor conhecido* (que exibe separadamente quantos itens estão sem valor); itens sem data prevista válida não disparam falsos alertas de vencimento.
- **Aditivos e vigência:** registrar aditivo em contrato preserva `originalEndDate`, atualiza `endDate` e `currentValue`, incrementa `amendmentsCount` e recalcula automaticamente as janelas de alerta (`180/120/90/60/30` dias).
- **Vínculo revisável com edital:** sugestões por `idPncp` ou `CNPJ + objeto semelhante` exigem confirmação humana explícita (`confirmOpportunityLink` / `rejectOpportunityLink`), atualizando a linha do tempo (`previsto` → `publicado` → `vinculado` → `cancelado`/`encerrado`) com auditoria.

---

## 3. Comandos de Verificação & Rollback

```bash
# Testes unitários e fixtures (inclui cenários sem valor, sem previsão, data 7203 e aditivos)
npm test

# Consulta real permitida read-only (PNCP Contratos + PNCP Atas + Compras.gov.br ARP)
npm run verify:phase4:live

# Build de produção
npm run build
```

- **Rollback instantâneo da UI:** `VITE_FF_V2_FUTURE_RADAR=false` (ou `localStorage`).
- **Rollback de banco (se `004` tiver sido aplicada):** executar `migrations/rollback/004_v2_future_radar_down.sql`.
