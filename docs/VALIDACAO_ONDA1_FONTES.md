# Auditoria Oficial da 1ª Onda de Portais Públicos & Compradores Prioritários

Evidências reais coletadas em **30/11/2026 (`2026-11-30T18:43:10Z`)** via `npm run verify:wave1` (`scripts/verify-wave1-sources.mjs`), sem scraping proibido, sem contorno de CAPTCHA/WAF e sem login automatizado.

---

## 1. Matriz Auditada das 8 Plataformas Candidatas (1ª Onda)

> **Princípio V2 aplicado:** apenas fontes com API oficial documentada e consulta real bem-sucedida (**PNCP** e **Compras.gov.br**) permanecem com status `ativa` (`is_active = true`). Todas as 8 plataformas abaixo foram reclassificadas honestamente para **`disponivel_manualmente`** (`is_active = false`), combinando **cobertura legal via API oficial do PNCP** (Lei nº 14.133/2021) + **acesso humano direto** quando necessário.

| ID | Plataforma | URL Auditada | HTTP / Redirect | `robots.txt` / Proteção | Método Permitido & Decisão V2 |
|---|---|---|---|---|---|
| `source-pe-integrado` | **PE-Integrado (PE)** | `https://www.peintegrado.pe.gov.br/portal/` | `200` (1ª leitura, instável na 2ª) | **Challenge/CAPTCHA detectado** (`robots.txt: 200`) | **`disponivel_manualmente`** — Proibido scraping/bypass. Editais estaduais sob Lei 14.133 são monitorados via **PNCP oficial** (`UF=PE`) + consulta humana. |
| `source-portal-compras-publicas` | **Portal de Compras Públicas** | `https://www.portaldecompraspublicas.com.br/` | `200` (`246ms`) | `robots.txt: 200`, sem bloqueio na home; **provado ao vivo no PNCP** (`2/50` itens em `linkSistemaOrigem`) | **`disponivel_manualmente`** — Sem API pública aberta para fornecedores; monitorado legalmente via **PNCP oficial** (`linkSistemaOrigem`) + acesso manual. |
| `source-bll-compras` | **BLL Compras** | `https://bll.org.br/` | `200` (`289ms`) | **`robots.txt` com `Disallow: /` para `*`** | **`disponivel_manualmente`** — Coleta direta **proibida** por `robots.txt`; monitorar via **PNCP oficial** + acesso humano. |
| `source-bnc-compras` | **BNC Compras** | `https://bnccompras.com/` | `200` → **`/Home/Login`** | **Login wall + Challenge/CAPTCHA** | **`disponivel_manualmente`** — Exige login humano; proibido login automatizado/bypass; monitorar via **PNCP oficial** + acesso manual. |
| `source-licitanet` | **Licitanet** | `https://licitanet.com.br/` | **`403 Forbidden`** (`482ms`) | **HTTP 403** na raiz e `robots.txt` | **`disponivel_manualmente`** — Proibido contornar WAF/403; monitorar via **PNCP oficial** + acesso humano. |
| `source-licitar-digital` | **Licitar Digital** | `https://licitardigital.com.br/` | **`403 Forbidden`** (`257ms`) | **HTTP 403 + Challenge/WAF** | **`disponivel_manualmente`** — Proibido contornar WAF/403; monitorar via **PNCP oficial** + acesso humano. |
| `source-licitacoes-e-bb` | **Licitações-e (BB)** | `https://www.licitacoes-e.com.br/` | `200` / `404` intermitente | SPA sem API REST pública documentada | **`disponivel_manualmente`** — Consulta manual no portal + cruzamento via **PNCP oficial**. |
| `source-petronect` | **Petronect (Petrobras)** | `https://www.petronect.com.br/` | `200` → **`/irj/portal/anonymous`** | Área Pública manual + **API Store oficial** (`minhapetronect.com.br`) exige conta ativa e credencial | **`disponivel_manualmente`** — Ativar conector automático somente após provisionar credencial oficial da API Store Petronect em segredos server-side. |

---

## 2. Evidência ao Vivo no PNCP (`/api/consulta/v1/contratacoes/publicacao`)

Na consulta real de **3 dias** (`20261127..20261130`, `codigoModalidadeContratacao=6`, `totalRegistros: 1971`, amostra de 50 registros), os principais domínios em `linkSistemaOrigem` foram:
- `cnetmobile.estaleiro.serpro.gov.br` (Compras.gov.br): **35 registros**
- `pregaobanrisul.com.br`: **9 registros**
- `www.portaldecompraspublicas.com.br`: **2 registros**

Isso confirma empiricamente a estratégia V2 **"API pública oficial (PNCP) primeiro"**: grande parte dos editais conduzidos em plataformas terceiras já é centralizada legalmente na API REST oficial do PNCP sem necessidade de scraping proibido.

---

## 3. Auditoria de URLs Oficiais dos 9 Compradores Prioritários (1ª Onda)

| Comprador | URL Inicial (V2) | HTTP | URL Final Confirmada | Observação |
|---|---|---|---|---|
| **COMPESA** | `https://servicos.compesa.com.br/licitacoes-e-contratos/` | `200 OK` | Mantida | Página oficial ativa. |
| **SUAPE** | `https://www.suape.pe.gov.br/pt/transparencia/licitacoes-contratos-e-fornecedores` | `200 OK` | Mantida | Página oficial ativa. |
| **Porto do Recife** | `https://www.portodorecife.pe.gov.br/` | `200 OK` | Mantida | Portal institucional ativo. |
| **SANEPAR** | `https://www.sanepar.com.br/licitacoes` | `200 OK` | Mantida | Página oficial ativa. |
| **Transpetro** | `https://transpetro.com.br/` | `200 OK` | `https://transpetro.com.br/transpetro-institucional/` | Redirecionamento institucional confirmado. |
| **Neoenergia** | `https://www.neoenergia.com/fornecedores/como-se-tornar-fornecedor` | `200 OK` | Mantida | Canal Websupply segue `a_validar` até confirmação comercial. |
| **Aegea** | `https://fornecedores.aegea.com.br/` | `200 OK` | Mantida | Portal de fornecedores ativo. |
| **BRK Ambiental** | `https://fornecedoresbrk.com.br/` | `200 OK` | **`https://compradores.sertras.com/brk-ambiental/fornecedores-locais/`** | Redirecionamento real descoberto (opera via **Sertras**). |
| **Iguá Saneamento** | `https://www.igua.com.br/fornecedores` | `200 OK` | Mantida | Portal de fornecedores ativo. |

---

## 4. Migração e Rollback

- **Migração SQL:** `migrations/008_v2_wave1_source_evidence.sql` (também incorporada ao pacote consolidado único `migrations/000_all_v2_migrations_bundle.sql`).
- **Rollback SQL:** `migrations/rollback/008_v2_wave1_source_evidence_down.sql` (e `migrations/rollback/000_all_v2_migrations_rollback_bundle.sql`).
