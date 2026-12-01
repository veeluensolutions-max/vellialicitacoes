# Auditoria Oficial da 2ª Onda de Portais Públicos & Portais Estaduais do Nordeste

Evidências reais coletadas em **01/12/2026 (`2026-12-01T14:11:00Z`)** via `npm run verify:wave2` ([verify-wave2-sources.mjs](../scripts/verify-wave2-sources.mjs)), sem scraping proibido, sem contorno de CAPTCHA/WAF/Bot Manager, sem desabilitar validação TLS e sem login automatizado.

---

## 1. Matriz Auditada das 7 Plataformas da 2ª Onda / Expansão

| ID | Plataforma | URL Oficial Confirmada | HTTP / Redirect | Proteção / `robots.txt` | Status Real & Método Permitido |
| :--- | :--- | :--- | :---: | :--- | :--- |
| `source-bbmnet` | **BBMNET Licitações** | `https://bbmnet.com.br/` *(redirect de `bbmnetlicitacoes.com.br`)* | `200` (`1617ms`) | `robots.txt: 200`; sem OpenAPI público aberto | **`disponivel_manualmente`** — Cobertura Lei 14.133 via **PNCP oficial** (`linkSistemaOrigem`) + acesso humano. |
| `source-compras-br` | **Compras BR** | `https://comprasbr.com.br/` | `200` (`622ms`) | `robots.txt: 200`; sem OpenAPI público aberto | **`disponivel_manualmente`** — Cobertura Lei 14.133 via **PNCP oficial** + acesso humano. |
| `source-licita-mais-brasil` | **Licita Mais Brasil** | `https://licitamaisbrasil.com.br/` | `200` (`784ms`) | `robots.txt: 200`; sem OpenAPI público aberto | **`disponivel_manualmente`** — Cobertura Lei 14.133 via **PNCP oficial** + acesso humano. |
| `source-licitacoes-caixa` | **Licitações Caixa** | `https://licitacoes.caixa.gov.br/` | `200` → **`validate.perfdrive.com`** | **Radware Bot Manager detectado** | **`disponivel_manualmente`** — Proibido contornar anti-bot; consulta humana direta + cruzamento PNCP. |
| `source-sistema-s` | **Sistema S (SESI/SENAI/SESC/SENAC)** | `https://www.portaldaindustria.com.br/` *(ref. nacional SESI/SENAI)* | `TIMEOUT` (`14012ms`) | Regulamentos próprios descentralizados fora da Lei 14.133 | **`disponivel_manualmente`** — Consulta institucional manual por departamento regional/nacional (parte dos certames também publicada no Portal de Compras Públicas/Licitar Digital). |
| `source-m2a-compras` | **M2A Compras** | `https://compras.m2atecnologia.com.br/` | `200` (`382ms`) | `robots.txt: 404`; sem API aberta documentada | **`disponivel_manualmente`** — Cobertura Lei 14.133 via **PNCP oficial** + acesso humano. |
| `source-pregao-banrisul` | **Pregão Banrisul (RS)** | `https://pregaobanrisul.com.br/` | `200` (`473ms`) | `robots.txt: 200`; **comprovado ao vivo no PNCP** (`9/50` itens na Onda 1) | **`disponivel_manualmente`** — Cobertura automatizada legal via **PNCP oficial** + acesso manual. |

---

## 2. Matriz Auditada dos 8 Portais Estaduais do Nordeste

| ID | UF | Portal Estadual | URL Oficial Confirmada | HTTP / Latência | Achado Técnico | Status Real & Método Permitido |
| :--- | :---: | :--- | :--- | :---: | :--- | :--- |
| `source-portal-estadual-al` | **AL** | Transparência AL / Compras.gov.br | `https://transparencia.al.gov.br/` | `200` (`454ms`) | Estado utiliza Compras.gov.br e PNCP sob Lei 14.133 | **`disponivel_manualmente`** — Coberto via APIs oficiais **Compras.gov.br** + **PNCP (`UF=AL`)**. |
| `source-portal-estadual-pb` | **PB** | Transparência PB / SEAD e-Fornecedor | `https://transparencia.pb.gov.br/` *(cadastro: `segc.sead.pb.gov.br/efornecedor/`)* | `200` (`460ms`) | `robots.txt: 200`, sem OpenAPI público | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=PB`)** + cadastro/consulta manual SEAD. |
| `source-portal-estadual-rn` | **RN** | Compras RN | `https://www.compras.rn.gov.br/` | `200` (`1038ms`) | `robots.txt: 200`, sem OpenAPI público | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=RN`)** + consulta manual. |
| `source-portal-estadual-ce` | **CE** | ComprasCE / Licitaweb | `https://www.ce.gov.br/portalcompras/` | `UNABLE_TO_VERIFY_LEAF_SIGNATURE` (`492ms`) | Cadeia de certificado TLS incompleta no servidor estadual (proibido desabilitar validação TLS) | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=CE`)** + acesso humano no navegador. |
| `source-portal-estadual-ba` | **BA** | Comprasnet.BA | `https://www.comprasnet.ba.gov.br/` | `200` (`1267ms`) | **Challenge/CAPTCHA/Login detectado** | **`disponivel_manualmente`** — Proibido bypass; coberto via **PNCP (`UF=BA`)** + acesso humano. |
| `source-portal-estadual-se` | **SE** | ComprasNet.SE | `https://comprasnet.se.gov.br/` | `200` (`589ms`) | Sem API pública aberta documentada | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=SE`)** + consulta manual. |
| `source-portal-estadual-pi` | **PI** | Central de Compras SEAD-PI | `https://centraldecompras.sead.pi.gov.br/` | `200` (`1485ms`) | `robots.txt: 200`, sem OpenAPI público | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=PI`)** + consulta manual. |
| `source-portal-estadual-ma` | **MA** | Portal de Compras MA | `https://www.compras.ma.gov.br/portal/` *(redirect)* | `200` (`2471ms`) | `robots.txt: 200`, sem API aberta | **`disponivel_manualmente`** — Coberto via **PNCP (`UF=MA`)** + consulta manual. |

---

## 3. Conclusão Arquitetural da Fase 2

- **Apenas 2 fontes** possuem API REST oficial pública, aberta e documentada (OpenAPI 3.1.0) com consulta real validada: **PNCP** (`source-pncp`, browser + server) e **Compras.gov.br** (`source-comprasgov`, server-only por ausência de CORS).
- Todas as **23 plataformas públicas/estaduais** das Ondas 1 e 2 foram honestamente auditadas e classificadas como **`disponivel_manualmente`** (`is_active = false`), sendo monitoradas legalmente de forma automatizada via **`linkSistemaOrigem` da API oficial do PNCP** (com reconhecimento expandido em `classifyPncpPortal`) + acesso humano direto quando necessário.
- As **4 plataformas privadas B2B** ainda não confirmadas comercialmente (`Websupply`, `Nimbi`, `Bionexo`, `Oracle Supplier Portal`) permanecem em **`a_validar`** (`is_active = false`).
- **Migração reversível correspondente:** `migrations/010_v2_wave2_source_evidence.sql` e rollback `migrations/rollback/010_v2_wave2_source_evidence_down.sql`.
