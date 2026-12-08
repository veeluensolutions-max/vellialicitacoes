# Auditoria de Canais Oficiais de Fornecedores — 16 Alvos Privados P2 (Cobertura 100% dos 45 Alvos)

Evidências reais coletadas ao vivo em **08/12/2026 (`2026-12-08T11:32:00Z`)** via sonda HTTP passiva em páginas institucionais públicas, **sem contorno de WAF/Cloudflare/CAPTCHA, sem login automatizado e sem nenhuma URL inventada**. Com esta entrega, **100% dos 45 compradores privados** da Especificação V2 Seções 3 e 4 possuem auditoria técnica registrada.

---

## 1. Portais Oficiais de Fornecedores Comprovados ao Vivo (`HTTP 200` — 9 Alvos)

| Alvo (`private_target_accounts` / `buyers`) | UF / Segmento | Portal Oficial de Fornecedores (`officialSupplierUrl`) | Evidência HTTP (`08/12/2026`) | Plataforma B2B / Observação Operacional |
| :--- | :---: | :--- | :--- | :--- |
| **GS Inima Brasil** (`tgt-gs-inima` / `buyer-gs-inima`) | SP/BR · Saneamento Privado | `https://www.gsinimabrasil.com.br/portal-do-fornecedor` | `HTTP 200` (`1262ms`), `<title>Fornecedor | GS Inima Brasil</title>` | Oferece também `/quero-ser-fornecedor` e `/portal-de-compras`; site `https://www.gsinimabrasil.com.br/` (`HTTP 200`). |
| **AXIA Energia** (`tgt-axia-energia` / `buyer-axia-energia`) | BR · Energia & Gás | `https://axia.com.br/negocios/fornecedores` | `HTTP 200` (`1399ms`), `<title>Fornecedores AXIA Energia | Cadastro e Jornada</title>` | Referência **SAP Ariba** detectada ao vivo (`b2b=["ariba"]`); vinculada a `plat-ariba` / `source-ariba`. |
| **NTS — Nova Transportadora do Sudeste** (`tgt-nts` / `buyer-nts`) | RJ/SE · Energia & Gás | `https://www.ntsbrasil.com/seja-nossoa-fornecedora/` | `HTTP 200` (`1827ms`), `<title>Seja Nosso(a) Fornecedor(a) - NTS Brasil</title>` | Link direto para **SAP Ariba** (`https://s3.ariba.com/Sourcing/Main/ad/selfRegistration?realm=ntsbrasil`); vinculada a `plat-ariba` / `source-ariba`. |
| **TBG — Gasoduto Bolívia-Brasil** (`tgt-tbg` / `buyer-tbg`) | RJ/S-SE · Energia & Gás | `https://www.tbg.com.br/regras-de-contratacao-para-fornecedores` | `HTTP 200` (`965ms`), `<title>Regras de Contratação para Fornecedores - TBG</title>` | Linka para portal dedicado `https://comprastbg.com.br/` (`HTTP 200`, `955ms` → `/smart/auth-tbg/`), além da referência histórica Petronect. |
| **Equatorial Energia** (`tgt-equatorial` / `buyer-equatorial`) | AL/PI/MA · Energia & Gás | `https://equatorial.supplylabs.com.br/SEJA-FORNECEDOR` | `HTTP 200` (`335ms`), `<title>SupplyLabs</title>` | Plataforma **SupplyLabs** ativa para todas as distribuidoras do grupo (AL, PI, MA, PA, GO, RS). Nota: `equatorialenergia.com.br` possui anti-bot (*Pardon Our Interruption*). |
| **Energisa** (`tgt-energisa` / `buyer-energisa`) | PB/SE/BR · Energia & Gás | `https://www.energisa.com.br/fornecedores` | `HTTP 200` (`434ms`), `<title>Fornecedores | Energisa</title>` | Linka diretamente para **Websupply** (`energisa1.websupply.com.br/cadastro_fornecedores/cadastro.asp`) e `energisa.scdata.com.br`; vinculada a `plat-websupply` / `source-websupply`. |
| **Suzano** (`tgt-suzano` / `buyer-suzano`) | BA/MA/BR · Indústria | `https://www.suzano.com.br/fornecedores` | `HTTP 200` (`915ms`), `<title>Fornecedores Suzano | Parcerias e Relacionamento</title>` | Subpágina `/fornecedores/relacionamento-com-fornecedores` (`HTTP 200`) linka diretamente para `https://portaldofornecedor.suzano.com.br/`. |
| **Dexco** (`tgt-dexco` / `buyer-dexco`) | PE/BR · Indústria | `https://www.dex.co/fornecedores/` | `HTTP 200` (`2798ms`), `<title>Portal de fornecedores - Dexco</title>` | Portal oficial de fornecedores, Academia de Suprimentos e Guia de Conduta; site `https://www.dex.co/` (`HTTP 200`). |
| **Raízen** (`tgt-raizen` / `buyer-raizen`) | BR · Sucroenergia | `https://www.raizen.com.br/sobre-a-raizen/portal-dos-fornecedores` | `HTTP 200` (`1037ms`), `<title>Raízen | Portal dos Fornecedores</title>` | Linka diretamente para `https://www.linkana.com/seja-um-fornecedor/raizen` e `/portais-e-sistemas` (`HTTP 200`). |

---

## 2. Sites Institucionais Comprovados (`HTTP 200`) Sem Portal Público de Autocadastro de Serviços (4 Alvos)

| Alvo | UF / Segmento | Site Institucional Validado (`officialSiteUrl`) | Evidência HTTP (`08/12/2026`) | Diretriz Comercial |
| :--- | :---: | :--- | :--- | :--- |
| **Grupo Águas do Brasil** (`tgt-aguas-do-brasil`) | RJ/BR · Saneamento Privado | `https://www.grupoaguasdobrasil.com.br/` | `HTTP 200` (`525ms`); `/fornecedores/` retornou `404` | Referência de mercado Sym Supply / Flua; confirmar canal por concessão diretamente com Suprimentos. |
| **Cimento Nacional** (`tgt-cimento-nacional`) | PB/MG · Indústria | `https://cimentonacional.com.br/` | `HTTP 200` (`1804ms`) | Indústria cimenteira (Brennand Cimentos); sem portal aberto de autocadastro no site institucional. |
| **Grupo Petrópolis** (`tgt-grupo-petropolis`) | PE/BA · Indústria | `https://www.grupopetropolis.com.br/` | `HTTP 200` (`593ms`) | Plantas Itapissuma/PE e Alagoinhas/BA; sem portal público de autocadastro. |
| **São Martinho** (`tgt-sao-martinho`) | SP/GO · Sucroenergia | `https://www.saomartinho.com.br/` | `HTTP 200` (`248ms`) | Portal aberto na home é específico para fornecedores de cana (`portalcana.saomartinho.com.br`); serviços industriais/ambientais via Suprimentos (ref. Paradigma). |

---

## 3. Domínios Protegidos por WAF / Cloudflare na Sonda Automatizada (3 Alvos)

| Alvo | UF / Segmento | Domínio Testado | Resultado Passivo (`08/12/2026`) | Orientação |
| :--- | :---: | :--- | :--- | :--- |
| **Votorantim Cimentos** (`tgt-votorantim-cimentos`) | PE/BR · Indústria | `https://www.votorantimcimentos.com.br/fornecedores/` | `HTTP 403` (`554ms`, Cloudflare *"Just a moment..."*) | Proibido bypass; acessar humanamente no navegador (referência de mercado: **SAP Ariba / EZProc**). |
| **PepsiCo Brasil** (`tgt-pepsico`) | PE/BR · Indústria | `https://www.pepsico.com.br/` | `HTTP 403` (`751ms`, WAF) | Proibido bypass; validar canal de compras da planta Cabo de Santo Agostinho/PE por contato humano. |
| **Wilson Sons** (`tgt-wilson-sons`) | BA/PE · Portos & Infra | `https://www.wilsonsons.com.br/pt-br/fornecedores/` | `HTTP 202` (`111ms`, AWS WAF JS challenge) | Proibido bypass; acessar humanamente no navegador (referência de mercado: **Coupa + G-certifica**). |

---

## 4. Balanço Consolidado dos 45 Compradores Privados V2
- **30 alvos** com `officialSupplierUrl` comprovada ao vivo (`HTTP 200`).
- **9 alvos** com `officialSiteUrl` comprovada (`HTTP 200`) e `officialSupplierUrl: null` *(sem autocadastro público aberto)*.
- **6 alvos** com domínios sob WAF/Cloudflare (`HTTP 403`/`202` na sonda passiva — acesso humano direto no navegador, sem bypass): `Verde Alagoas`, `TAG`, `ENGIE Brasil`, `Votorantim Cimentos`, `PepsiCo Brasil` e `Wilson Sons`.
- **0 URLs inventadas** em toda a base; `channelConfirmed: false` e `isTargetOnly: true` mantidos até homologação efetiva pela equipe comercial.
