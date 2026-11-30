# Fase 6 — Funil Comercial, Propostas, Indicadores com Denominadores Explícitos e Alertas Deduplicados

Documentação operacional, técnica e de manutenção da **Fase 6** da evolução V2 do **Vellia Licitações** (`Excelência Ambiental` e `Veeluen Solutions`).

---

## 1. Escopo Entregue (V2 Seções 7 e 11)

1. **Funil Comercial de 10 Etapas com Histórico Auditável** (`src/services/v2/commercialPipelineService.js`):
   - Etapas oficiais: `captada` → `em_analise` → `qualificada` → `decisao_concorrer` → `proposta_em_preparacao` → `enviada` → `aguardando_resultado` → `ganha` / `perdida` / `desistida`.
   - Toda mudança de etapa exige justificativa (`reason`) e registra **data (`changedAt`)**, **ator (`actorName`)** e **motivo** em histórico imutável (`history[]` + `commercial_pipeline_history`) e na trilha global de auditoria.
   - A base inicia vazia (`0` registros fictícios); o operador inclui editais abertos reais, convites privados ou registros manuais.
   - Permite que uma mesma oportunidade seja trabalhada pelas duas empresas sem duplicar receita contratada (`UNIQUE(entity_kind, entity_id, company_id)` + deduplicação de receita por `canonicalKey`).

2. **8 Indicadores Reais com Denominadores Explícitos** (`computeCommercialIndicators`):
   | Indicador | Fórmula / Denominador Explícito |
   |---|---|
   | **1. Cobertura** | Fontes ativas com execução bem-sucedida / Fontes habilitadas |
   | **2. Oportunidades únicas** | Chaves canônicas distintas após deduplicação (mostrando duplicatas removidas) |
   | **3. Qualificação** | Oportunidades qualificadas / Oportunidades analisadas |
   | **4. Conversão em proposta** | Propostas enviadas / Oportunidades qualificadas no funil |
   | **5. Taxa de vitória** | Vitórias (`ganha`) / Propostas com resultado conhecido (`ganha + perdida`; exclui `aguardando_resultado` e `desistida`) |
   | **6. Receita contratada** | Soma de `wonValue` deduplicada por `canonicalKey` (sem dupla contagem) |
   | **7A. Margem estimada** | `(Receita proposta − Custo estimado) / Receita proposta` (separada da margem realizada) |
   | **7B. Margem realizada** | `(Receita contratada − Custo realizado) / Receita contratada` (somente contratos `ganha`) |
   | **8. Valor incremental da fonte** | Oportunidades relevantes exclusivas + vitórias atribuídas por método explícito (**Exclusividade por proveniência + First-Touch**) |

   - Quando o denominador é `0`, o motor retorna `ratio: null` e a interface exibe **`Sem base`** (nunca fabrica números demonstrativos).

3. **Central de Alertas Deduplicados e Resumo Diário Configurável** (`src/services/v2/alertCenterV2Service.js`):
   - Regras: `high_adherence_new`, `deadline_7d`, `deadline_3d`, `deadline_1d`, `opportunity_changed`, `future_contract_window` e `source_persistent_failure`.
   - Deduplicação idempotente por `dedupKey` (`ruleId::entityId::userId::eventToken`), garantindo zero alertas repetidos em reexecuções.
   - Resumo diário configurável por usuário (horário de Brasília, limiar de aderência, janela futura e limiar de falhas consecutivas de fonte).

4. **Exportações Excel (CSV) e PDF Executivo** (`src/services/exportReportService.js`):
   - Estende o serviço existente preservando integralmente as exportações legadas de Editais.
   - Exporta os 8 indicadores com numerador, denominador e fórmula + tabela filtrada do funil.

---

## 2. Arquivos Criados / Alterados

- **Migração SQL:** `migrations/006_v2_commercial_pipeline.sql` e `migrations/rollback/006_v2_commercial_pipeline_down.sql`.
- **Serviços:** `src/services/v2/commercialPipelineService.js`, `src/services/v2/alertCenterV2Service.js`, `src/services/exportReportService.js`, `src/config/featureFlags.js`.
- **Interface:** `src/components/CommercialPipelineView.jsx`, `src/components/Sidebar.jsx`, `src/components/Header.jsx`, `src/App.jsx`.
- **Testes:** `tests/phase6_commercial_pipeline.test.mjs` e `tests/phase1_foundation.test.mjs`.

---

## 3. Limitações Conhecidas

- As migrações SQL `001`–`006` aguardam aprovação/execução no Supabase; até lá, o funil e os alertas operam em persistência local (`localStorage`) sem afetar produção.
- O envio automático agendado do resumo diário por e-mail/WhatsApp externo depende da ativação do cron server-side + segredos no provedor na Fase 7.

---

## 4. Procedimento de Rollback

1. **Rollback instantâneo na UI:** definir `v2CommercialPipeline: false` em `src/config/featureFlags.js`.
2. **Rollback SQL (se aplicada):** executar `migrations/rollback/006_v2_commercial_pipeline_down.sql`.
3. **Rollback de código:** descartar ou reverter a branch `feat/v2-fase-6-funil-comercial` (sem impacto na `main`).
