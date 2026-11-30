# Fase 7 — Hardening de Segurança, Operação, Homologação e Runbook de Go-Live

Manual definitivo de operação, configuração, segurança, backup/restauração, publicação em preview e rollback do **Vellia Licitações V2** (`Excelência Ambiental` e `Veeluen Solutions`).

---

## 1. Mapa Consolidado das Fases V2 (0 a 7)

| Fase | Branch | Escopo Entregue | Migração SQL | Rollback SQL |
|---|---|---|---|---|
| **Fase 1** | `main` (`28c4602`) | Fundação, catálogo Fontes vs Compradores, execuções, proveniência e feature flags | `migrations/001_v2_foundation.sql` | `migrations/rollback/001_v2_foundation_down.sql` |
| **Fase 2** | `main` (`3da87b3`) | Adaptadores oficiais validados (PNCP Consulta v1 e Compras.gov.br Dados Abertos) + cursores | `migrations/002_v2_validated_public_sources.sql` | `migrations/rollback/002_v2_validated_public_sources_down.sql` |
| **Fase 3** | `feat/v2-fase-3-qualificacao` | Taxonomia editável, deduplicação conservadora, qualificação com evidência e fila de revisão humana | `migrations/003_v2_qualification_taxonomy.sql` | `migrations/rollback/003_v2_qualification_taxonomy_down.sql` |
| **Fase 4** | `feat/v2-fase-4-radar-futuro` | Radar de Contratações Futuras (PCA, Contratos com aditivos e Atas/ARP) | `migrations/004_v2_future_radar.sql` | `migrations/rollback/004_v2_future_radar_down.sql` |
| **Fase 5** | `feat/v2-fase-5-compras-privadas` | Compras Privadas, homologação separada de convites e importação com consentimento expresso | `migrations/005_v2_private_procurement.sql` | `migrations/rollback/005_v2_private_procurement_down.sql` |
| **Fase 6** | `feat/v2-fase-6-funil-comercial` | Funil comercial (10 etapas + histórico), 8 indicadores com denominadores explícitos, alertas deduplicados e CSV/PDF | `migrations/006_v2_commercial_pipeline.sql` | `migrations/rollback/006_v2_commercial_pipeline_down.sql` |
| **Fase 7** | `feat/v2-fase-7-producao-seguranca` | Hardening Auth/RBAC/RLS, proteção SSRF/anexos/redação de segredos, retenção LGPD, testes de regressão e runbook | `migrations/007_v2_security_rls_hardening.sql` | `migrations/rollback/007_v2_security_rls_hardening_down.sql` |

---

## 2. Hardening de Segurança Implementado na Fase 7

1. **Remoção de senha padrão em texto puro (`src/services/authAccessService.js`)**:
   - Removida credencial hardcoded do código-fonte (CWE-798). Em produção, o login autentica exclusivamente contra `public.access_users` com hash **PBKDF2-SHA256**.
   - Adicionada proteção contra força bruta (bloqueio temporário de 60s após 5 tentativas falhas consecutivas por login + evento na trilha de auditoria).
   - Adicionado suporte formal aos 4 perfis V2: `ADMIN`, `GESTOR_EMPRESA` (compatível com `DIRETORIA`), `ANALISTA` e `VISUALIZADOR`.
2. **Módulo Central de Segurança (`src/services/v2/securityGuardService.js`)**:
   - **Proteção SSRF e allowlist de domínios oficiais**: bloqueia `localhost`, loopback (`127.0.0.0/8`, `::1`), RFC1918 (`10.x`, `172.16–31.x`, `192.168.x`), link-local/IMDS cloud (`169.254.169.254`), `file://`, `javascript:` e credenciais na URL.
   - **Validação de anexos**: bloqueia extensões executáveis/script (`.exe`, `.bat`, `.sh`, `.ps1`, `.js`, `.html`, `.svg`, etc.), valida MIME permitido e limite máximo de **25 MB**.
   - **Sanitização de HTML não confiável** e **redação recursiva de segredos**: integrada diretamente em `recordAuditEvent()` (`src/services/auditTrailCloudService.js`), impedindo vazamento acidental de senhas, tokens, `service_role` ou cookies em `public.audit_logs`.
3. **Banco de Dados, RLS e LGPD (`migrations/007_v2_security_rls_hardening.sql`)**:
   - Cria `public.user_profiles_rbac`, funções `SECURITY DEFINER` com `SET search_path = public, pg_temp` usando `(SELECT auth.uid())`, políticas RLS multi-empresa para sessões JWT autenticadas e tabela `public.data_retention_policies` + função segura `public.vellia_prune_old_alerts(p_days)`.

---

## 3. Variáveis de Ambiente e Rotação de Segredos (Somente Nomes)

Consultar `.env.example` — **nunca commitar `.env` nem inserir valores no código ou logs**:

- **Frontend (Vite / Vercel):** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_FF_V2_SOURCE_CATALOG`, `VITE_FF_BROWSER_HEAVY_WORKERS`, `VITE_FF_V2_DIRECT_PUBLIC_ADAPTERS`, `VITE_FF_V2_QUALIFICATION_ENGINE`, `VITE_FF_V2_FUTURE_RADAR`, `VITE_FF_V2_PRIVATE_PROCUREMENT`, `VITE_FF_V2_COMMERCIAL_PIPELINE`.
- **Workers Server-side (GitHub Actions Secrets):** `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SWEEP_MAX_PER_QUERY`, `DRY_RUN`, `DIGEST_COMPANY_SCOPE`, `RESEND_API_KEY`, `DIGEST_EMAIL_TO`, `DIGEST_EMAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `WHATSAPP_WEBHOOK_URL`, `WHATSAPP_API_KEY`, `WHATSAPP_TARGET_PHONE`, `DIGEST_WEBHOOK_URL`.

### Checklist de Rotação de Segredos (antes do Go-Live)
1. Verificar que `.env` continua fora do Git (`git ls-files .env` retorna vazio).
2. Caso o histórico anterior ao commit `28c4602` tenha exposto chaves privadas (`service_role`, `RESEND_API_KEY` ou tokens de mensageria), rotacionar imediatamente nos respectivos painéis (Supabase / Resend / Telegram / WhatsApp) e atualizar os GitHub Actions Secrets e Vercel Environment Variables.
3. Garantir que a `service_role` key do Supabase **nunca** seja colocada em variáveis `VITE_*`.

---

## 4. Backup, Restauração e Ordem de Execução das Migrações

### 4.1. Backup Obrigatório Antes de Aplicar Migrações em Produção
1. No painel do **Supabase** → *Database → Backups*, confirmar snapshot recente ou executar exportação lógica:
   ```bash
   pg_dump "$DATABASE_URL" --format=custom --no-owner --file="backup_vellia_$(date +%Y%m%d_%H%M).dump"
   ```
2. Testar a restauração do dump em um projeto/branch Supabase de homologação (`pg_restore`) e confirmar que a contagem de `public.opportunities` (atualmente **78 registros**) permanece íntegra.

### 4.2. Aplicação das 7 Migrações Aditivas (Idempotentes)
Você pode escolher entre:
- **Opção rápida (recomendada — script único):** abrir `migrations/000_all_v2_migrations_bundle.sql`, colar integralmente no SQL Editor do Supabase e clicar em **RUN** (executa `001`→`007` em transação única `BEGIN; ... COMMIT;`, com backfill à prova de duplicatas e consulta de verificação consolidada ao final). Para reverter todas de uma vez, usar `migrations/rollback/000_all_v2_migrations_rollback_bundle.sql`.
- **Opção granular (arquivo por arquivo):** executar nesta ordem exata:
1. `migrations/001_v2_foundation.sql`
2. `migrations/002_v2_validated_public_sources.sql`
3. `migrations/003_v2_qualification_taxonomy.sql`
4. `migrations/004_v2_future_radar.sql`
5. `migrations/005_v2_private_procurement.sql`
6. `migrations/006_v2_commercial_pipeline.sql`
7. `migrations/007_v2_security_rls_hardening.sql`

### 4.3. Corte Opcional para Supabase Auth Nativo (Pós-Go-Live)
Após cadastrar os usuários da equipe no Supabase Auth e vinculá-los em `public.user_profiles_rbac` (`auth_user_id`), remova as políticas `anon` permissivas das tabelas V2 (`DROP POLICY ..._all`) para impor isolamento estrito exclusivamente via JWT `authenticated`.

---

## 5. Protocolo de Homologação (Preview) e Go-Live

1. **Verificação automatizada obrigatória:**
   ```bash
   npm test
   npm run build
   npm run eval:phase3
   ```
2. **Preview local / Vercel Preview:**
   ```bash
   npm run preview
   ```
   Executar smoke test manual nas telas:
   - Login (PBKDF2) + Presença Online em *Acessos & Logins* e *Chat da Equipe*;
   - *Radar de Serviços* e *Editais Abertos* (filtro por UF, empresa, score V2, revisão humana, exportação Excel/PDF);
   - *Contratações Futuras* (PCA, Contratos, Atas, alertas e vínculo revisável);
   - *Compras Privadas* (alvos ≠ convites, homologação, consentimento obrigatório na importação);
   - *Funil & Indicadores* (transição com motivo, 8 KPIs com denominadores explícitos, alertas deduplicados e CSV/PDF);
   - *Portais Conectados* (somente PNCP e Compras.gov.br ativos; candidatos em `a_validar`).
3. **Aprovação humana formal** do responsável (confirmando catálogo por CNPJ, margens mínimas, usuários autorizados e orçamento).
4. **Publicação:** somente após aprovação explícita, fazer merge da cadeia de branches na `main`, aplicar as migrações `001`–`007` no Supabase de produção e publicar na Vercel.

---

## 6. Rotina de Manutenção e Rollback de Emergência

- **Manutenção semanal:** revisar amostra de editais descartados (controle de falsos negativos), verificar falhas persistentes em `source_runs` e validar validade de certidões no Cofre.
- **Manutenção mensal:** executar `SELECT public.vellia_prune_old_alerts(180);` para limpeza de alertas antigos já lidos/dispensados conforme LGPD.
- **Rollback instantâneo sem downtime (Feature Flags):** desligar qualquer módulo via variáveis `VITE_FF_*=false` no painel da Vercel e redeploy, mantendo 100% dos dados intactos.
- **Rollback de banco (ordem inversa `007` → `001`):** executar apenas os arquivos correspondentes em `migrations/rollback/00X_*_down.sql` — nenhum rollback toca nas tabelas legadas (`opportunities`, `access_users`, `audit_logs`, `document_vault`, `internal_chat`).
