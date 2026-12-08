# Runbook Oficial — Cutover Supabase Auth + RBAC (Migração `012`)

Guia passo a passo para migrar o **Vellia Licitações V2** (`Excelência Ambiental` e `Veeluen Solutions`) do login transitório (`public.access_users` + `anon`) para **Supabase Auth JWT + isolamento RBAC no PostgreSQL**, com **zero downtime**, **proteção anti-lockout** e **rollback em 3 camadas**.

> **IMPORTANTE:** A Migração `012_v2_auth_rbac_cutover.sql` **NÃO** faz parte do pacote inicial `000_all_v2_migrations_bundle.sql` (`001–011 + 013–014`) de propósito. Ela só deve ser executada **depois** de provisionar os usuários em `auth.users` + `public.user_profiles_rbac`. Caso contrário, sua trava *pre-flight* aborta a transação automaticamente para impedir bloqueio (*lockout*).

---

## Pré-requisitos Obrigatórios

1. **Billing/Quota Supabase regularizado:** confirmar no painel do projeto (`https://supabase.com/dashboard/project/ffgidusykmmvbhtyzmlf/settings/billing/usage`) que o status não retorna mais `HTTP 402 (exceed_egress_quota)`.
2. **Backup confirmado:** gerar/validar snapshot em *Database → Backups* no Supabase.
3. **Esquema V2 (`001–011 + 013–014`) aplicado:** executar `migrations/000_all_v2_migrations_bundle.sql` (`2.661` linhas, 100% aditivo e idempotente — `36` fontes, `7` APIs públicas oficiais ativas, `0` a validar, `74` compradores, `67` vínculos) no SQL Editor do Supabase e sincronizar o catálogo com `node scripts/seed-v2-catalog.mjs --apply`.
4. **Segredos server-side configurados:**
   - **GitHub Actions Secrets:** `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (chave secreta server-side; **NUNCA** usar prefixo `VITE_`).
   - **Vercel (Frontend):** manter apenas `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (chave publishable `sb_publishable_*`).

---

## Etapa 1 — Auditar e Provisionar Usuários em `auth.users` + `public.user_profiles_rbac`

1. **Simulação read-only (`--dry-run`):**
   ```powershell
   $env:SUPABASE_URL="https://ffgidusykmmvbhtyzmlf.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY="<sua-chave-service-role-ou-sb_secret>"
   npm run auth:provision:dry
   ```
   - Verifica todos os usuários ativos de `public.access_users`, compara com `auth.users` e `public.user_profiles_rbac` e exibe `readiness.readyForMigration012` + eventuais bloqueios (ex.: logins sem formato de e-mail ou sem `company_scope` válido).
2. **Provisionamento idempotente (`--apply`):**
   ```powershell
   node scripts/provision-supabase-auth-users.mjs --apply --send-recovery
   ```
   - Cria em `auth.users` os usuários ausentes com `email_confirm: true` e senha inicial aleatória criptográfica (nunca impressa em log), grava metadados apenas em `app_metadata` (**nunca** usa `user_metadata` para RBAC), envia e-mail de definição de senha (`--send-recovery`) e sincroniza `public.user_profiles_rbac`.
   - Confirmar na saída JSON: `"readyForMigration012": true` e `"activeAdminsLinkedCount" >= 1`.

---

## Etapa 2 — Ativar Modo Híbrido no Frontend (Zero Downtime)

1. Na **Vercel → Environment Variables**, configurar:
   - `VITE_FF_V2_SUPABASE_AUTH=true`
   - `VITE_FF_V2_SUPABASE_AUTH_STRICT=false` *(mantém fallback PBKDF2 legado durante a transição enquanto a equipe redefine senhas)*
2. Fazer redeploy da Vercel e validar login com uma conta `ADMIN` e uma conta restrita (`excelencia-ambiental` ou `veeluen-solutions`):
   - Confirmar na aba **Auditoria** o registro `LOGIN_SUCESSO ... [Supabase Auth JWT]`.
   - Confirmar no DevTools → Network que chamadas ao `/rest/v1/*` carregam `Authorization: Bearer eyJ...` (JWT da sessão do usuário, não a chave anônima).
   - Confirmar que o usuário restrito a uma empresa enxerga exclusivamente os dados da sua empresa.

---

## Etapa 3 — Executar o Cutover SQL (`012_v2_auth_rbac_cutover.sql`)

Quando **100% dos usuários ativos** estiverem operando com login Supabase Auth e os workflows de GitHub Actions estiverem rodando com `SUPABASE_SERVICE_ROLE_KEY`:

1. Abrir **Supabase → SQL Editor → New Query** e executar integralmente [`migrations/012_v2_auth_rbac_cutover.sql`](../migrations/012_v2_auth_rbac_cutover.sql).
2. Conferir o `SELECT` final retornado pela migração:
   - `politicas_anon_transition_restantes` = **`0`**
   - `perfis_rbac_ativos_vinculados` >= **`1`**
3. No painel do Supabase → **Advisors (Security)**, verificar que não há alertas de RLS aberta (`USING (true)` para `anon`) nas 24 tabelas V2 protegidas.
4. Na **Vercel → Environment Variables**, ativar o modo estrito:
   - `VITE_FF_V2_SUPABASE_AUTH=true`
   - `VITE_FF_V2_SUPABASE_AUTH_STRICT=true`
   - Fazer redeploy da Vercel.

---

## Etapa 4 — Teste de Smoke Pós-Cutover

1. **Teste negativo (`anon` bloqueado):**
   ```powershell
   Invoke-RestMethod -Uri "https://ffgidusykmmvbhtyzmlf.supabase.co/rest/v1/commercial_pipeline?select=id&limit=1" -Headers @{ apikey = "<VITE_SUPABASE_ANON_KEY>" }
   ```
   - Deve retornar **HTTP 401/403** (`permission denied for table`) — zero vazamento de dados sem JWT.
2. **Teste positivo (JWT `authenticated`):**
   - Login como `ADMIN` → acessa ambas as empresas (`Excelência Ambiental` e `Veeluen Solutions`) e edita catálogos/fontes.
   - Login como `ANALISTA` da `excelencia-ambiental` → acessa apenas registros da `excelencia-ambiental` e recebe negação ao tentar gravar em `veeluen-solutions` ou `user_profiles_rbac`.
   - Login como `VISUALIZADOR` → consegue apenas leitura (`SELECT`), bloqueado em `INSERT/UPDATE/DELETE`.
3. **Robô Cloud 24/7 (`cloud-sync-portals.yml`):**
   - Disparar execução manual (*workflow_dispatch*) e confirmar execução `OK` com `SUPABASE_SERVICE_ROLE_KEY`.

---

## Plano de Rollback Instantâneo (Emergência)

1. **Camada 1 — Frontend (Vercel, < 2 min):** definir `VITE_FF_V2_SUPABASE_AUTH_STRICT=false` (ou `VITE_FF_V2_SUPABASE_AUTH=false`) e fazer redeploy.
2. **Camada 2 — Banco (SQL Editor, < 10s):** executar [`migrations/rollback/012_v2_auth_rbac_cutover_down.sql`](../migrations/rollback/012_v2_auth_rbac_cutover_down.sql) — restaura imediatamente os `GRANT`s de transição, as 5 políticas `*_anon_transition` e as políticas das Migrações `001–007` sem perda de nenhum registro.
3. **Camada 3 — Dados:** nenhuma tabela legada (`opportunities`, `access_users`, `audit_logs`, `document_vault`, `internal_chat_messages`, `connected_portals`) é removida ou truncada pela Migração `012` ou pelo seu rollback.
