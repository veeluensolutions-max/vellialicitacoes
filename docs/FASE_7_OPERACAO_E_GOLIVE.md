# Fase 7 — Homologação, Segurança, Desempenho, Preview e Runbook de Go-Live

Manual definitivo de homologação, operação, segurança, backup/restauração, preview e rollback do **Vellia Licitações V2** (`Excelência Ambiental` e `Veeluen Solutions`).

> **Status de Publicação:** **AGUARDANDO AUTORIZAÇÃO HUMANA.** Nenhuma alteração foi mesclada na branch `main` (`f41359c`), nenhuma migração SQL foi executada no Supabase de produção e nenhum deploy em produção foi disparado.

---

## 1. Mapa Consolidado das Fases V2 (0 a 7)

| Fase | Branch / Referência | Escopo Entregue | Migração SQL | Rollback SQL |
|---|---|---|---|---|
| **Fase 0** | Auditoria (read-only) | Inventário de repositório, banco live (`83` editais, `17` certidões, `4` usuários, `12` portais cadastrados, `2` APIs operacionais reais), riscos e plano | — | — |
| **Fase 1** | `feat/v2-fase1-catalogo-fundacao` (`53882ab`) | Catálogo de 32 fontes (`2` ativas, `11` manuais, `19` a validar) e 74 compradores estratégicos, homologação por empresa, bloqueio de leak de testes na auditoria | `001_v2_foundation.sql`, `008_v2_wave1_source_evidence.sql`, `009_v2_phase1_catalog_expansion.sql` | `rollback/001_*`, `008_*`, `009_*` |
| **Fase 2** | `feat/v2-fase2-fontes-publicas` (`746170b`) | PNCP (`/publicacao` + `/proposta`, `verifyOpportunityStatus`), Compras.gov.br (`fetchDetails` CATSER/CATMAT), paginação multi-página retomável, janela sobreposta, auditoria ao vivo Onda 2 + Estaduais NE | `002_v2_validated_public_sources.sql`, `010_v2_wave2_source_evidence.sql` | `rollback/002_*`, `010_*` |
| **Fase 3** | `feat/v2-fase3-qualificacao-ia` (`0e63aa7`) | Taxonomia editável por empresa, camada híbrida lexical + semântica, análise documental paginada (Edital/TR), adaptador LLM anti-SSRF, fila de revisão humana e benchmark rotulado de 120 exemplos (F1 geral `99,54%` em fixture) | `003_v2_qualification_taxonomy.sql` | `rollback/003_*` |
| **Fase 4** | Base V2 (`004` + Etapa A `6e7e728`) | Radar de Contratações Futuras (PCA, Contratos com aditivos, Atas/ARP, alertas configuráveis e vínculo revisável) | `004_v2_future_radar.sql` | `rollback/004_*` |
| **Fase 5** | `feat/v2-fase5-compras-privadas` (`cc94003`) | 45 compradores privados estratégicos, plataformas B2B (zero automação restrita), unidades, ficha + histórico de contatos, homologação independente por empresa e importação autorizada de e-mails (`.eml`/texto) com redação de credenciais/tokens | `005_v2_private_procurement.sql`, `011_v2_phase5_private_procurement_enhancements.sql` | `rollback/005_*`, `011_*` |
| **Fase 6** | `feat/v2-fase6-funil-comercial` (`50e9282`) | Funil comercial (10 etapas + histórico imutável), 8 indicadores com denominadores explícitos, desempenho e valor incremental das fontes, comparativo por empresa, filtros reais, alertas configuráveis e exportações CSV/PDF + Resumo Diário | `006_v2_commercial_pipeline.sql` | `rollback/006_*` |
| **Fase 7** | `feat/v2-fase7-homologacao-seguranca` | Hardening TLS/RBAC/RLS/segredos, *code-splitting* (`−35,6%` no bundle JS inicial), auditoria de acessibilidade/responsividade, benchmarks de desempenho, validação de backup/migrações/rollback `001–011` e ambiente de preview | `007_v2_security_rls_hardening.sql` + pacote consolidado `000_all_v2_migrations_bundle.sql` (`001–011`) | `rollback/007_*` + `rollback/000_all_v2_migrations_rollback_bundle.sql` (`011–001`) |

---

## 2. Evidências Reais de Validação da Fase 7

### 2.1. Regressão, Segurança, Isolamento, Acessibilidade e Desempenho
- **Suíte automatizada completa (`npm test`):** **73/73 testes aprovados** (0 falhas):
  - **Regressão legada:** filtros por UF/Região, descarte humano, exportações CSV/PDF de editais abertos, presença online, cloud sync Etapa A (`404 -> migration_pending`, `200 -> cloud_synced`), workers server-side e GitHub Actions.
  - **Segurança de dependências (`npm audit --json`):** **0 vulnerabilidades** em `68` pacotes (`7` produção, `62` dev).
  - **Segurança de código e segredos:** zero senhas hardcoded em `authAccessService.js` (PBKDF2-SHA256 + bloqueio anti-brute-force); zero segredos/chaves privadas (`sb_secret_`, `sk-`, `ghp_`, chaves PEM) em `src/` e `scripts/`; `.env` confirmado fora do Git (`git ls-files .env` vazio); `vite.config.js` endurecido com `secure: true` no proxy local; proteção anti-SSRF, sanitização HTML/XSS e redação recursiva de segredos em `auditTrailCloudService.js` e na importação de e-mails.
  - **Isolamento multiempresa (`Excelência Ambiental` × `Veeluen Solutions`):** validado em RBAC (4 perfis: `ADMIN`, `GESTOR_EMPRESA`/`DIRETORIA`, `ANALISTA`, `VISUALIZADOR`), Funil Comercial (`listAll(scope)`), Compras Privadas (homologação independente por CNPJ), Qualificação V2 e Central de Alertas (`listAlerts(userId, scope)`), além das políticas RLS da Migração `007`.
  - **Acessibilidade e responsividade (estática em todos os 17 componentes ativos):** zero `dangerouslySetInnerHTML`, zero `eval`/`new Function`, 100% dos links `target="_blank"` com `rel="noopener noreferrer"`, `<html lang="pt-BR">`, `<meta name="viewport">`, landmarks `<header>`, `<aside>`, `<nav>` e `<main aria-label="Conteúdo principal">`, e breakpoints `@media` presentes em `App.css` e `Sidebar.css`.
  - **Desempenho e otimização de bundle:**
    - *Code-splitting* aplicado em `src/App.jsx` (`React.lazy` + `<Suspense>` para as 11 telas secundárias):
      - Bundle JS inicial (`dist/assets/index-*.js`): **`1.092,08 kB` (`276,27 kB` gzip) → `703,44 kB` (`195,26 kB` gzip)** (**−35,6%**).
      - CSS inicial (`dist/assets/index-*.css`): **`90,43 kB` (`16,36 kB` gzip) → `56,68 kB` (`11,28 kB` gzip)** (**−37,3%**).
    - Benchmarks de latência validados no teste de SLA: qualificação híbrida de 120 exemplos + 8 indicadores sobre 500 registros + exportações CSV/PDF sobre 200 itens concluídos em **~1,65s** combinados (muito abaixo dos tetos de SLA).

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

- **Frontend (Vite / Vercel):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_FF_V2_SOURCE_CATALOG`, `VITE_FF_BROWSER_HEAVY_WORKERS`, `VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS`, `VITE_FF_V2_QUALIFICATION_ENGINE`, `VITE_FF_V2_FUTURE_RADAR`, `VITE_FF_V2_PRIVATE_PROCUREMENT`, `VITE_FF_V2_COMMERCIAL_PIPELINE`.
- **Workers Server-side (GitHub Actions Secrets):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (recomendada para o pós-cutover RLS; nunca expor em `VITE_*`), `SUPABASE_ANON_KEY`, `SWEEP_MAX_PER_QUERY`, `SWEEP_MAX_PAGES`, `DRY_RUN`, `DIGEST_COMPANY_SCOPE`, `RESEND_API_KEY`, `DIGEST_EMAIL_TO`, `DIGEST_EMAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `WHATSAPP_WEBHOOK_URL`, `WHATSAPP_API_KEY`, `WHATSAPP_TARGET_PHONE`, `DIGEST_WEBHOOK_URL`.

### Checklist de Segredos (Antes do Go-Live)
1. Confirmar `git ls-files .env` vazio.
2. Garantir que a chave `service_role` do Supabase **nunca** seja exposta em variáveis `VITE_*`.
3. Caso credenciais antigas tenham existido fora do cofre antes da V2, rotacioná-las nos painéis (Supabase / Resend / Mensageria) e atualizar Vercel + GitHub Actions Secrets.

---

## 4. Validação de Backup, Migrações (`001–011`) e Rollback (`011–001`)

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

### 4.3. Aplicação das 11 Migrações Aditivas e Idempotentes (`001` a `011`)
Todas as 11 migrações foram validadas quanto a:
- **100% aditivas e idempotentes** (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `ON CONFLICT DO NOTHING`, backfill de `canonical_key` à prova de duplicatas via `ROW_NUMBER() OVER`).
- **Zero operações destrutivas** sobre tabelas legadas (nenhum `DROP TABLE`, `TRUNCATE` ou `DELETE FROM public.opportunities`).
- **Hardening RLS & LGPD (`007`):** `(SELECT auth.uid())`, `SET search_path = ''`, função `vellia_can_access_company` em modo *fail-closed*, separação explícita entre políticas `*_anon_transition` (`TO anon`) e `*_tenant_auth` (`TO authenticated`) nas 5 tabelas multi-empresa (`commercial_pipeline`, `commercial_pipeline_history`, `private_invitations`, `v2_alerts`, `v2_alert_preferences`), `user_profiles_rbac`, `data_retention_policies` e `vellia_prune_old_alerts(p_days)` com `REVOKE EXECUTE ... FROM PUBLIC, anon`.

Execução recomendada (somente após aprovação humana):
- **Pacote único consolidado:** executar integralmente `migrations/000_all_v2_migrations_bundle.sql` (`2195` linhas, transação única `BEGIN; ... COMMIT;`) no SQL Editor do Supabase.
- **Execução granular:** aplicar em ordem `001` → `002` → `003` → `004` → `005` → `006` → `007` → `008` → `009` → `010` → `011`.
- **Corte final pós-migração para Supabase Auth:** após migrar os usuários para Supabase Auth e configurar `SUPABASE_SERVICE_ROLE_KEY` nos GitHub Actions Secrets, remover as políticas `*_anon_transition` das 5 tabelas multi-empresa.

### 4.4. Plano de Rollback em 3 Camadas
1. **Rollback instantâneo sem downtime (Feature Flags):** configurar `VITE_FF_V2_*=false` na Vercel e redeploy — oculta os novos módulos mantendo 100% dos dados intactos.
2. **Rollback de código (Git):** manter a `main` preservada (`f41359c`) ou realizar `git revert` / redeploy do build anterior na Vercel.
3. **Rollback de banco (ordem inversa `011` → `001`):** executar `migrations/rollback/000_all_v2_migrations_rollback_bundle.sql` (`494` linhas, transação única) ou os scripts individuais `migrations/rollback/011_*_down.sql` até `001_*_down.sql`. Validado em testes automatizados: **nenhum script de rollback toca nas tabelas legadas**.

---

## 5. Checklist de Aceite Formal Antes do Deploy em Produção

- [ ] Aprovação visual do preview local (`http://127.0.0.1:4173`) em Desktop e Mobile.
- [ ] Confirmação dos serviços por CNPJ, abrangência geográfica, usuários autorizados e margens mínimas.
- [ ] Backup/snapshot confirmado no Supabase de produção.
- [ ] Autorização explícita para: (a) merge das branches na `main`, (b) execução de `migrations/000_all_v2_migrations_bundle.sql` no Supabase e (c) publicação na Vercel.
