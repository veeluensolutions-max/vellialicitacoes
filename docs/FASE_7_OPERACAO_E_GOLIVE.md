# Fase 7 — Homologação, Segurança, Desempenho, Preview e Runbook de Go-Live

Manual definitivo de homologação, operação, segurança, backup/restauração, preview e rollback do **Vellia Licitações V2** (`Excelência Ambiental` e `Veeluen Solutions`).

> **Status de Publicação (`2026-12-09`):** Código V2 (Fases 1–7 + Ondas 1–5 Nordeste) **publicado e validado em `origin/main`**, com CI Quality Gate ativo (`oxlint --deny-warnings`, `106/106` testes e orçamento de chunks `< 500 kB`), blindagem graciosa contra `HTTP 402` nos workflows agendados e otimizações de egress no frontend/workers. **Go-Live SQL no Supabase (`ffgidusykmmvbhtyzmlf`) aguardando liberação externa do bloqueio `HTTP 402 (exceed_egress_quota)`** para execução de `migrations/000_all_v2_migrations_bundle.sql` (`001–011 + 013–015`) e `node scripts/seed-v2-catalog.mjs --apply`.

---

## 1. Mapa Consolidado das Fases V2 (0 a 7 + Ondas 1 a 5)

| Fase | Branch / Referência | Escopo Entregue | Migração SQL | Rollback SQL |
|---|---|---|---|---|
| **Fase 0** | Auditoria (read-only) | Inventário de repositório, banco live (`83` editais, `17` certidões, `4` usuários, `12` portais cadastrados, `2` APIs operacionais reais), riscos e plano | — | — |
| **Fase 1** | `main` (Fases 1 + Ondas 1–5) | Catálogo auditado de **37 fontes** (**`8` APIs oficiais ativas**, **`0` a validar**, **`28` manuais**, **`1` pausada**) e **74 compradores estratégicos** (`67` vínculos `buyer_sources`), migração automática de `localStorage`, homologação por empresa | `001_v2_foundation.sql`, `008_v2_wave1_source_evidence.sql`, `009_v2_phase1_catalog_expansion.sql` | `rollback/001_*`, `008_*`, `009_*` |
| **Fase 2 + Ondas NE** | `main` (Ondas 2 a 5) | **8 APIs públicas oficiais server-side:** PNCP, Compras.gov.br, Dados Abertos PB (CODATA), TCE-PE (RemessaTCEPE), TCE-CE (SIM 1.0), TCE-PI (MURALIC v3.0 + MURALCON v3.0.1), TCM-BA (Portal TCM OpenAPI 3.1, 417 municípios BA) e Querido Diário (OpenAPI 3.1, 346 municípios NE cobrindo AL/MA/SE/RN), circuit breakers e paginação retomável | `002_v2_validated_public_sources.sql`, `010_v2_wave2_source_evidence.sql`, `013_v2_wave3_official_sources_and_b2b_audit.sql`, `014_v2_wave4_tcm_ba_official_source.sql`, `015_v2_wave5_querido_diario_official_source.sql` | `rollback/002_*`, `010_*`, `013_*`, `014_*`, `015_*` |
| **Fase 3** | `main` (`ee8e093`) | Taxonomia editável por empresa, camada híbrida lexical + semântica, negativos contextuais (incl. NR-13), análise documental paginada, adaptador LLM anti-SSRF e benchmark rotulado de 120 exemplos (**`100%` Precisão, `100%` Recall, `100%` F1**, `0` FP / `0` FN) | `003_v2_qualification_taxonomy.sql` | `rollback/003_*` |
| **Fase 4** | `main` | Radar de Contratações Futuras (PCA, Contratos com aditivos e Atas/ARP em PNCP, Compras.gov.br, PB, TCE-PE, TCE-CE e TCE-PI MURALCON com higiene LGPD) | `004_v2_future_radar.sql` | `rollback/004_*` |
| **Fase 5** | `main` | 45 compradores privados estratégicos, 7 plataformas B2B auditadas (`0` em `a_validar`, Bionexo pausada, zero automação restrita), portais oficiais verificados, homologação por empresa e importação autorizada de e-mails (`.eml`/texto) | `005_v2_private_procurement.sql`, `011_v2_phase5_private_procurement_enhancements.sql`, `013_*` | `rollback/005_*`, `011_*`, `013_*` |
| **Fase 6** | `main` | Módulo de funil/indicadores e Cofre de Certidões mantidos sob feature flags (`v2CommercialPipeline=false`, `v2DocumentVault=false` por decisão de interface enxuta), mantendo alertas configuráveis, exportações CSV/PDF e Resumo Diário | `006_v2_commercial_pipeline.sql` | `rollback/006_*` |
| **Fase 7 + Cutover** | `main` | Hardening TLS/RBAC/RLS/segredos, *code-splitting* Rolldown Vite 8 (`index-*.js` `149,73 kB`, todos os chunks `< 500 kB`), otimização profunda de *egress* Supabase (chat incremental + backoff 402 no Realtime + zero `select=*`), CI Quality Gate, pacote SQL `001–011 + 013–015` + cutover Auth/RBAC separado (`012`) | `007_v2_security_rls_hardening.sql`, `000_all_v2_migrations_bundle.sql` (`001–011 + 013–015`) e `012_v2_auth_rbac_cutover.sql` | `rollback/007_*`, `rollback/000_*` (`015, 014, 013, 011–001`) e `rollback/012_*` |

---

## 2. Evidências Reais de Validação da Fase 7

### 2.1. Regressão, Segurança, Isolamento, Acessibilidade e Desempenho
- **Quality Gate automatizado (`ci-quality-gate.yml`):**
  - **Lint (`npm run lint` / `oxlint --deny-warnings`):** **0 erros e 0 avisos** em `123` arquivos (`104` regras).
  - **Suíte de testes (`npm test`):** **106/106 testes aprovados** (0 falhas), incluindo trava automática de paridade 100% entre o catálogo canônico JS (`37` fontes, `74` compradores, `67` vínculos `buyer_sources`, portais privados auditados) e `migrations/000_all_v2_migrations_bundle.sql`, regressão de egress (`Egress Guard V2`) e blindagem graciosa de `HTTP 402` nos workflows.
  - **Regressão legada e workers:** filtros por UF/Região, descarte humano, exportações CSV/PDF, presença online, cloud sync Etapa A (`404 -> migration_pending`, `200 -> cloud_synced`), circuit breakers e workflows GitHub Actions (`timeout-minutes: 15`).
  - **Validação integrada ao vivo das 7 APIs oficiais (`DRY_RUN=true` em `2026-12-08`):** `DRY_RUN_OK` em **`229,9 s` (`3m50s`)**, inspecionando **`1.100` editais/processos abertos** (PNCP `110`, Compras.gov.br `261`, Dados Abertos PB `251`, TCE-PE `147`, TCE-PI `162`, TCM-BA `169`) e **`6.203` registros do Radar Futuro** (`5.368` contratos incl. TCE-CE `4.528` e TCE-PI `98`, `430` ARPs e `405` PCAs), qualificando **`126` oportunidades abertas** (`6` em alta aderência V2 ≥ 80 pts) e **`70` registros futuros relevantes**.
  - **Segurança de dependências (`npm audit --json`):** **0 vulnerabilidades**.
  - **Segurança de código e segredos:** zero senhas hardcoded em `authAccessService.js` (PBKDF2-SHA256 + suporte JWT Supabase Auth + bloqueio anti-brute-force); zero segredos/chaves privadas (`sb_secret_`, `sk-`, `ghp_`, chaves PEM) em `src/` e `scripts/`; `.env` confirmado fora do Git (`git ls-files .env` vazio); `vite.config.js` endurecido com `secure: true` no proxy local; proteção anti-SSRF, sanitização HTML/XSS, higiene LGPD (remoção de CPFs em TCE-CE/TCE-PI e `nmUsuarioSGBD` em TCM-BA) e redação recursiva de segredos.
  - **Isolamento multiempresa (`Excelência Ambiental` × `Veeluen Solutions`):** validado em RBAC (4 perfis: `ADMIN`, `GESTOR_EMPRESA`/`DIRETORIA`, `ANALISTA`, `VISUALIZADOR`), Compras Privadas (homologação independente por CNPJ), Qualificação V2 e Central de Alertas, além das políticas RLS das Migrações `007` e `012`.
  - **Desempenho e otimização de bundle (Vite 8 + Rolldown `codeSplitting`):**
    - Bundle JS inicial (`dist/assets/index-*.js`): **`1.092,08 kB` → `149,73 kB` (`43,71 kB` gzip)** (**−86,3%**).
    - Maior chunk (`vellia-v2-catalog-*.js`): **`249,03 kB` (`66,85 kB` gzip)** — 100% dos chunks abaixo do orçamento de `500 kB` imposto no CI.
    - CSS inicial (`dist/assets/index-*.css`): **`38,82 kB` (`8,39 kB` gzip)**.

### 2.2. Ambiente de Preview Local
- Comando de geração e execução do preview sobre o build de produção (`dist/`):
  ```bash
  npm run build
  npx vite preview --host 127.0.0.1 --port 4173 --strictPort
  ```
- URL local de homologação: `http://127.0.0.1:4173`
- **Limitação registrada no ambiente:** a automação via Chrome DevTools MCP retornou `DevToolsActivePort (ENOENT)` pois a depuração remota do Google Chrome (`chrome://inspect/#remote-debugging`) não estava habilitada na estação. A inspeção visual desktop (`1440×900`) e mobile (`390×844`) pode ser feita diretamente abrindo `http://127.0.0.1:4173` no navegador antes da autorização do Go-Live.

---

## 3. Variáveis de Ambiente e Rotação de Segredos (Somente Nomes)

Consultar `.env.example` — **nunca commitar `.env` nem inserir valores no código ou logs**:

- **Frontend (Vite / Vercel):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_FF_V2_SOURCE_CATALOG`, `VITE_FF_BROWSER_HEAVY_WORKERS`, `VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS`, `VITE_FF_V2_QUALIFICATION_ENGINE`, `VITE_FF_V2_FUTURE_RADAR`, `VITE_FF_V2_PRIVATE_PROCUREMENT`, `VITE_FF_V2_COMMERCIAL_PIPELINE`, `VITE_FF_V2_SUPABASE_AUTH`, `VITE_FF_V2_SUPABASE_AUTH_STRICT`.
- **Workers Server-side (GitHub Actions Secrets & Env):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (recomendada para o pós-cutover RLS; nunca expor em `VITE_*`), `SUPABASE_ANON_KEY`, `SWEEP_MAX_PER_QUERY`, `SWEEP_MAX_PAGES`, `SWEEP_LOOKBACK_DAYS`, `SWEEP_CGOV_MODALIDADES`, `SWEEP_ENABLE_DADOS_PB`, `SWEEP_ENABLE_TCE_PE`, `SWEEP_ENABLE_TCE_CE`, `SWEEP_ENABLE_TCE_PI`, `SWEEP_ENABLE_TCM_BA`, `SWEEP_ENABLE_QUERIDO_DIARIO`, `SWEEP_FUTURE_RADAR`, `DRY_RUN`, `DIGEST_COMPANY_SCOPE`, `RESEND_API_KEY`, `DIGEST_EMAIL_TO`, `DIGEST_EMAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `WHATSAPP_WEBHOOK_URL`, `WHATSAPP_API_KEY`, `WHATSAPP_TARGET_PHONE`, `DIGEST_WEBHOOK_URL`.

### Checklist de Segredos (Antes do Go-Live)
1. Confirmar `git ls-files .env` vazio.
2. Garantir que a chave `service_role` do Supabase **nunca** seja exposta em variáveis `VITE_*`.
3. Caso credenciais antigas tenham existido fora do cofre antes da V2, rotacioná-las nos painéis (Supabase / Resend / Mensageria) e atualizar Vercel + GitHub Actions Secrets.

---

## 4. Validação de Backup, Migrações (`001–011 + 013–015`) e Rollback (`015, 014, 013, 011–001`)

### 4.1. Baseline do Banco de Produção (Inventário Real — Fase 0)
Antes de executar qualquer migração em produção, confirmar que as tabelas legadas preservam seus registros:
- `public.opportunities`: **83** registros
- `public.document_vault`: **17** registros
- `public.access_users`: **4** registros
- `public.internal_chat_messages`: **9** registros
- `public.connected_portals`: **12** registros

### 4.2. Backup Obrigatório e Teste de Restauração
1. No painel do **Supabase** → *Database → Backups*, gerar/confirmar snapshot atualizado **ou** executar backup lógico:
   ```bash
   pg_dump "$DATABASE_URL" --format=custom --no-owner --file="backup_vellia_$(date +%Y%m%d_%H%M).dump"
   ```
2. Ensaiar `pg_restore` em projeto/branch de homologação e conferir a contagem das 5 tabelas legadas acima.

### 4.3. Aplicação das 14 Migrações Aditivas e Idempotentes (`001–011 + 013–015`)
Todas as migrações do pacote inicial foram validadas quanto a:
- **100% aditivas e idempotentes** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `ON CONFLICT DO UPDATE / DO NOTHING`, backfill de `canonical_key` à prova de duplicatas via `ROW_NUMBER() OVER`).
- **Zero operações destrutivas** sobre tabelas legadas (nenhum `DROP TABLE`, `TRUNCATE` ou `DELETE FROM public.opportunities`) e preservação integral de homologações/URLs editadas manualmente.
- **Hardening RLS & LGPD (`007`):** `(SELECT auth.uid())`, `SET search_path = ''`, função `vellia_can_access_company` em modo *fail-closed*, separação explícita entre políticas `*_anon_transition` (`TO anon`) e `*_tenant_auth` (`TO authenticated`) nas 5 tabelas multi-empresa (`commercial_pipeline`, `commercial_pipeline_history`, `private_invitations`, `v2_alerts`, `v2_alert_preferences`), `user_profiles_rbac`, `data_retention_policies` e `vellia_prune_old_alerts(p_days)` com `REVOKE EXECUTE ... FROM PUBLIC, anon`.

Execução recomendada assim que o projeto Supabase sair do `HTTP 402 (exceed_egress_quota)`:
- **Passo 1 — Pacote único consolidado:** executar integralmente `migrations/000_all_v2_migrations_bundle.sql` (`2.723` linhas, transação única `BEGIN; ... COMMIT;`, cobrindo `001–011 + 013–015`) no SQL Editor do Supabase.
- **Passo 2 — Seed idempotente de verificação:** executar `node scripts/seed-v2-catalog.mjs --apply` (`37` fontes, `8` ativas, `0` a validar, `28` manuais, `1` pausada, `74` compradores, `67` vínculos).
- **Passo 3 — Cutover pós-provisionamento para Supabase Auth (`012`):** seguir `docs/RUNBOOK_CUTOVER_AUTH_RBAC.md` para provisionar `auth.users` + `public.user_profiles_rbac` e somente então aplicar `migrations/012_v2_auth_rbac_cutover.sql` (que permanece deliberadamente fora do bundle `000` por conter trava *pre-flight* anti-lockout).

### 4.4. Plano de Rollback em 3 Camadas
1. **Rollback instantâneo sem downtime (Feature Flags):** configurar `VITE_FF_V2_*=false` na Vercel e redeploy — oculta os novos módulos mantendo 100% dos dados intactos.
2. **Rollback de código (Git):** realizar `git revert` ou redeploy de commit anterior na Vercel.
3. **Rollback de banco (ordem inversa `015, 014, 013, 011 → 001`):** executar `migrations/rollback/000_all_v2_migrations_rollback_bundle.sql` (`600` linhas, transação única) ou os scripts individuais `migrations/rollback/015_*_down.sql`, `014_*_down.sql`, `013_*_down.sql`, `011_*_down.sql` até `001_*_down.sql`. Validado em testes automatizados: **nenhum script de rollback toca nas tabelas legadas**.

---

## 5. Checklist de Go-Live no Supabase de Produção

- [x] Código V2 + 8 APIs públicas oficiais publicado em `origin/main` e aprovado no CI (`106/106` testes, `0` avisos `oxlint`, chunks `< 500 kB`).
- [ ] Regularização do bloqueio `HTTP 402 (exceed_egress_quota)` em `https://supabase.com/dashboard/project/ffgidusykmmvbhtyzmlf/settings/billing/usage`.
- [ ] Backup/snapshot confirmado no Supabase de produção (*Database → Backups*).
- [ ] Execução de `migrations/000_all_v2_migrations_bundle.sql` (`001–011 + 013–015`) + `node scripts/seed-v2-catalog.mjs --apply`.
- [ ] Execução opcional do cutover JWT/RBAC (`012_v2_auth_rbac_cutover.sql`) conforme `docs/RUNBOOK_CUTOVER_AUTH_RBAC.md`.
