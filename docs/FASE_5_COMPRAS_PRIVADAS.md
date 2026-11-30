# Fase 5 — Compras Privadas, Homologação de Fornecedores e Gestão de Convites

Documentação operacional, de segurança e de manutenção da **Fase 5** da evolução V2 do **Vellia Licitações** (`Excelência Ambiental` e `Veeluen Solutions`).

---

## 1. Escopo e Princípios de Segurança (V2 Seções 3, 4 e 5)

A Fase 5 introduz a aba **Compras Privadas** (`src/components/PrivateProcurementView.jsx`, controlada pela feature flag `v2PrivateProcurement`) com governança estrita:

1. **Zero automação restrita em portais privados (`PRIVATE_SECURITY_POLICY`)**:
   - `allowAutomatedLogin: false`
   - `allowCaptchaOrMfaBypass: false`
   - `allowAutoBidOrProposal: false`
   - `allowAutoDocumentSubmission: false`
   - `requireExplicitConsentForMessageImport: true`
   - No banco de dados (`migrations/005_v2_private_procurement.sql`), a coluna `private_platforms.automation_allowed` possui restrição estrutural `CHECK (automation_allowed = false)`.
2. **Alvos privados NÃO são oportunidades confirmadas**:
   - Os 27 compradores privados iniciais (Saneamento Privado, Energia & Gás, Indústria, Portos & Infraestrutura e Sucroenergia) são marcados explicitamente com `isTargetOnly: true` e `supplierStatus: 'alvo_identificado'`.
   - Nenhuma URL é inventada: apenas URLs citadas na Especificação V2 são preenchidas; demais contas ficam com `officialSupplierUrl: null` e `channelConfirmed: false` (`Canal a confirmar`).
   - A tabela/lista de **Convites & Cotações** inicia vazia (`0` registros fictícios).
3. **Separação rigorosa entre Homologação e Convites/Cotações**:
   - **Homologação do Fornecedor (`supplierStatus`)**: `alvo_identificado` → `cadastro_solicitado` → `documentos_enviados` → `homologacao_pendente` → `homologado` (além de `intervencao_necessaria` e `bloqueado`).
   - **Etapa do Convite / Cotação (`inviteStatus`)**: `convite_recebido` → `analise_cotacao` → `proposta_em_preparo` → `proposta_enviada` → `ganha` / `perdida` / `desistida` / `intervencao_necessaria`.
4. **Importação de mensagens de convite com consentimento expresso e escopo mínimo**:
   - Exige confirmação explícita (`consentConfirmed === true`) antes de extrair ou gravar qualquer dado.
   - `redactSensitiveMessageLines()` descarta automaticamente linhas contendo `senha`, `password`, `passwd`, `token`, `api_key`, `secret`, `authorization`, `bearer`, `cookie` ou padrões de CPF antes de gerar o resumo.
   - Armazena apenas campos mínimos: domínio do remetente (`senderDomain`), assunto/título, código RFQ (`externalRfqCode`), prazo (`deadlineAt`), plataforma detectada (`platformId`), empresa/serviços aderentes e resumo sanitizado do objeto.

---

## 2. Plataformas Privadas Catalogadas (7)

| ID | Plataforma | Domínio | Prioridade | Status | Automação |
|---|---|---|---|---|---|
| `plat-ariba` | SAP Business Network / Ariba | `ariba.com` | P1 | Disponível manualmente | Proibida (`false`) |
| `plat-me` | Mercado Eletrônico | `me.com.br` | P1 | Disponível manualmente | Proibida (`false`) |
| `plat-coupa` | Coupa Supplier Portal | `supplier.coupa.com` | P1 | Disponível manualmente | Proibida (`false`) |
| `plat-websupply` | Websupply | `websupply.com.br` | P2 | A validar | Proibida (`false`) |
| `plat-nimbi` | Nimbi | `nimbi.com.br` | P2 | Disponível manualmente | Proibida (`false`) |
| `plat-bionexo` | Bionexo | `bionexo.com` | P3 | A validar | Proibida (`false`) |
| `plat-oracle` | Oracle Supplier Portal | `oracle.com` | P3 | Disponível manualmente | Proibida (`false`) |

---

## 3. Arquivos Criados / Alterados na Fase 5

- **Migrações SQL (aditivas e idempotentes)**:
  - `migrations/005_v2_private_procurement.sql` — cria `private_platforms`, `private_target_accounts` e `private_invitations` com índices em FKs, `CHECK` anti-automação, seed idempotente das 7 plataformas e RLS habilitado.
  - `migrations/rollback/005_v2_private_procurement_down.sql` — rollback completo e seguro sem tocar em tabelas existentes.
- **Serviço de Domínio & Regras**:
  - `src/services/v2/privateProcurementService.js` — política de segurança, 7 plataformas, 27 contas-alvo por grupo econômico/unidades, gestão de homologação, registro manual de convites e importação autorizada com sanitização de segredos.
  - `src/config/featureFlags.js` — ativa `v2PrivateProcurement: true` (mantém `v2CommercialPipeline: false`).
- **Interface**:
  - `src/components/PrivateProcurementView.jsx` — 3 sub-abas (`Alvos, Grupos & Homologação`, `Convites & Cotações`, `Plataformas Privadas`) e 4 modais (`Novo alvo`, `Adicionar unidade`, `Registrar convite manual`, `Importar mensagem autorizada`).
  - `src/components/Sidebar.jsx`, `src/components/Header.jsx`, `src/App.jsx` — rota `privadas` condicionada à feature flag `v2PrivateProcurement` e ao RBAC/escopo de empresa.
- **Testes**:
  - `tests/phase5_private_procurement.test.mjs` — valida política anti-automação, base inicial sem convites fictícios, separação homologação vs convites e redação de segredos na importação autorizada.

---

## 4. Como Aplicar e Validar

1. **Testes automatizados e build**:
   ```bash
   npm test
   npm run build
   ```
2. **Aplicar migração no Supabase (somente após aprovação do gate)**:
   - Executar `migrations/005_v2_private_procurement.sql` no SQL Editor do Supabase (após `001`–`004`).
   - A tabela `private_platforms` será populada com as 7 plataformas e `private_invitations` permanecerá com `0` registros.

---

## 5. Limitações Conhecidas

- A persistência na nuvem das tabelas da Fase 5 depende da execução das migrações SQL pendentes (`001` a `005`) no Supabase; até lá, a interface opera com persistência local (`localStorage`) de forma transparente e sem perder dados.
- A importação de mensagens opera sob colagem manual com consentimento expresso (sem integração automática com caixas de e-mail externas/OAuth, o que exigiria configuração de app OAuth dedicada e consentimento corporativo específico).

---

## 6. Procedimento de Rollback

1. **Rollback instantâneo na UI (sem alterar banco)**:
   - Definir `v2PrivateProcurement: false` em `src/config/featureFlags.js` (ou via `localStorage.setItem('vellia_v2_feature_flags_v1', JSON.stringify({ v2PrivateProcurement: false }))`).
2. **Rollback de banco (caso a migração `005` já tenha sido aplicada)**:
   - Executar `migrations/rollback/005_v2_private_procurement_down.sql`.
3. **Rollback de código**:
   - Reverter a branch `feat/v2-fase-5-compras-privadas` (nenhuma alteração foi mesclada à `main` antes da aprovação).
