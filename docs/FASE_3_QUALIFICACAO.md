# Vellia Licitações V2 — Documentação Operacional da Fase 3 (Taxonomia, Qualificação com Evidência e Revisão Humana)

> **Branch:** `feat/v2-fase-3-qualificacao`  
> **Feature flag:** `v2QualificationEngine` (`VITE_FF_V2_QUALIFICATION_ENGINE`, padrão `true`; desligar restaura instantaneamente o comportamento anterior).

---

## 1. Componentes Implementados

| Componente | Arquivo | Função |
|---|---|---|
| Migração SQL 003 | `migrations/003_v2_qualification_taxonomy.sql` | Cria `service_taxonomy` (seed dos 11 serviços V2), `opportunity_matches`, `opportunity_review_queue` e `merge_suggestions`. |
| Rollback SQL 003 | `migrations/rollback/003_v2_qualification_taxonomy_down.sql` | Remove exclusivamente as 4 tabelas novas da Fase 3. |
| Taxonomia Editável | `src/services/v2/taxonomyService.js` | 11 categorias de serviço por empresa, termos, sinônimos, códigos CATMAT/CATSER, negativos contextuais e pesos ajustáveis das 5 dimensões. |
| Deduplicação Conservadora | `src/services/v2/conservativeDedupService.js` | Fusão automática apenas por `idPncp` ou `CNPJ + ano + número/processo + modalidade`; semelhança de texto gera somente `SUGGEST_MERGE` para confirmação humana. |
| Motor de Qualificação V2 | `src/services/v2/qualificationEngineV2.js` | Pontuação ponderada 0–100 (40/20/15/15/10), evidências literais, bloqueio por prazo encerrado, revisão obrigatória com dados incompletos, proteção contra prompt injection, validador JSON, cache por `(input_hash, model_version)` e fallback lexical determinístico. |
| Fila de Revisão Humana | `src/services/v2/reviewQueueService.js` | Registro auditável de decisões humanas (`approved`, `adjusted`, `rejected`) com justificativa obrigatória para ajustes/rejeições. |
| Interface de Taxonomia e Revisão | `src/components/TaxonomyManagerModal.jsx`, `src/components/OpportunitiesView.jsx`, `src/components/OpportunityDetailModal.jsx` | Edição de termos/pesos, filtro "Fila de revisão humana" e cartão de evidência/revisão dentro da ficha lateral do edital. |
| Benchmark Rotulado (Fixture) | `tests/fixtures/labeled_opportunities_100.json`, `scripts/evaluate-phase3-benchmark.mjs` | Conjunto isolado de 108 exemplos rotulados (APENAS fixture de teste, nunca gravado em produção) para aferir Precisão, Recall e F1 por empresa. |

---

## 2. Política de Qualidade, Evidências e Segurança de IA

1. **Uma oportunidade pode pertencer às duas empresas sem duplicação (RN01):** Excelência Ambiental (emissões, ar, dispersão, ruído) e Veeluen Solutions (saneamento, redes), com serviços compartilhados configuráveis (NR-13, NR-20, meio ambiente, resíduos, higiene ocupacional) **sem presumir habilitação**.
2. **Negativos contextuais sem descarte silencioso de ambíguos:** emissão de nota fiscal, passagens, compra exclusiva de equipamento ou NR-13 citada apenas como cláusula genérica de obra civil são bloqueados como falsos positivos; quando há mistura de termo positivo forte com sinal negativo, o item vai para **Revisão Humana**.
3. **Bloqueio de participação:** prazo encerrado, impedimento comprovado ou requisito essencial não atendido gera `BLOQUEADA_NAO_CONCORRER`, mantendo o registro histórico.
4. **Proteção contra Prompt Injection:** todo texto de edital é tratado como dado não confiável; padrões de injeção são marcados em `prompt_injection_flags`, registrados como risco e forçam revisão humana.
5. **Fallback garantido:** se um provedor LLM opcional retornar JSON inválido ou falhar, o motor aplica fallback lexical determinístico e registra `fallbackUsed: true`.

---

## 3. Comandos de Verificação

```bash
# 1. Executar toda a suíte de testes (Fases 1, 2, 3 e Presença Online)
npm test

# 2. Executar relatório real de Precisão, Recall e F1 sobre a fixture rotulada (108 exemplos)
npm run eval:phase3

# 3. Validar build de produção
npm run build
```

> **Nota sobre métricas de benchmark:** os índices de Precisão, Recall e F1 reportados por `npm run eval:phase3` referem-se **exclusivamente à fixture de validação (`labeled_opportunities_100.json`)**. Recomenda-se que a equipe rotule semanalmente amostras reais e descartados em homologação para calibrar termos e pesos reais.

---

## 4. Rollback da Fase 3

- **Interface (imediato, sem deploy):** definir `VITE_FF_V2_QUALIFICATION_ENGINE=false` (ou `localStorage.setItem('vellia_feature_flags_v2', '{"v2QualificationEngine":false}')`).
- **Banco (se 003 tiver sido aplicada):** executar `migrations/rollback/003_v2_qualification_taxonomy_down.sql`.
- **Código (Git):** retornar à branch `main`.
