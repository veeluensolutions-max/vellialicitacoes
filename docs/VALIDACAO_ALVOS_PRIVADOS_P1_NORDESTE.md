# Auditoria de Canais Oficiais de Fornecedores — 16 Alvos Privados & Infraestrutura P1 Nordeste

Evidências reais coletadas ao vivo em **07/12/2026 (`2026-12-07T19:50:00Z`)** via sonda HTTP passiva em páginas institucionais públicas, **sem contorno de WAF/Cloudflare/CAPTCHA, sem login automatizado e sem nenhuma URL inventada**.

---

## 1. Portais Oficiais de Fornecedores Comprovados ao Vivo (`HTTP 200` — 8 Alvos)

| Alvo (`private_target_accounts` / `buyers`) | UF / Segmento | Portal Oficial de Fornecedores (`officialSupplierUrl`) | Evidência HTTP (`07/12/2026`) | Plataforma / Observação Operacional |
| :--- | :---: | :--- | :--- | :--- |
| **Águas do Sertão** (`tgt-aguas-sertao` / `buyer-aguas-do-sertao`) | AL · Saneamento Privado | `https://www.aguasdosertao.com/seja-nosso-fornecedor` | `HTTP 200` (`957ms`), `<title>Seja Nosso Fornecedor - Águas do Sertão</title>` | Referência **SAP Ariba** detectada na página oficial (`b2b=["sap","ariba"]`); site `https://www.aguasdosertao.com/` (`HTTP 200`). |
| **Copergás** (`tgt-copergas` / `buyer-copergas`) | PE · Energia & Gás (Estatal 13.303) | `https://copergas.com.br/atendimento/fornecedores/` | `HTTP 200` (`423ms`), `<title>Fornecedores - Copergás</title>` | Já monitorada automaticamente via **TCE-PE (`UJ=801`)** + Licitações-e (BB); página de fornecedores ativa (nota: `/portais/portal-do-fornecedor/` retornou `404`). |
| **Stellantis — Polo Goiana** (`tgt-stellantis` / `buyer-stellantis`) | PE · Indústria | `https://esupplierconnect.com/` | `HTTP 200` (`2021ms`) → `fcagroup.esupplierconnect.com/irj/portal/supplier_connect/global` | Portal global **eSupplierConnect** + página institucional `https://www.stellantis.com/en/sustainability/engaging-our-stakeholders/suppliers-and-partners` (`HTTP 200`, `525ms`). |
| **Ambev** (`tgt-ambev` / `buyer-ambev`) | PE/BA · Indústria | `https://connect.ambev.com.br/` | `HTTP 200` (`632ms`), `<title>One Connect</title>` | Cadastro mediante convite do comprador interno (AB InBev / Ambev). Nota: `ambev.com.br/fornecedores` exibe anti-bot (*Pardon Our Interruption*). |
| **Tecon Suape** (`tgt-tecon-suape` / `buyer-tecon-suape`) | PE · Portos & Infra | `https://www.teconsuape.com/portalservicos/` | `HTTP 200` (`345ms`), `<title>Tecon Suape</title>` | Portal de Serviços ICTSI/Tecon Suape + site `https://www.teconsuape.com/` (`HTTP 200`, `822ms`). |
| **Aena Brasil** (`tgt-aena` / `buyer-aena-brasil`) | PE/NE · Portos & Infra | `https://centralhub.aenabrasil.com.br/` | `HTTP 200` (`589ms`), `<title>Aena Central Hub</title>` | Portal oficial **Aena Central Hub** (Bloco Nordeste: Recife, Maceió, João Pessoa, Aracaju, Juazeiro, Campina Grande) + site `https://www.aenabrasil.com.br/pt/index.html` (`HTTP 200`). |
| **Usina Petribú** (`tgt-petribu` / `buyer-petribu`) | PE · Sucroenergia | `https://www.petribu.com.br/sejaumfornecedor` | `HTTP 200` (`509ms`), `<title>Seja um Fornecedor | Usina Petribu</title>` | Possui também `https://www.petribu.com.br/portaldofornecedor` (`HTTP 200`, `1535ms`). Nota: `usinapetribu.com.br` não resolve DNS (`ENOTFOUND`). |
| **Usina São José (Igarassu)** (`tgt-usina-sao-jose` / `buyer-usina-sao-jose`) | PE · Sucroenergia | `https://www.saojoseagroindustrial.com.br/portal-do-fornecedor` | `HTTP 200` (`580ms`), `<title>Portal do Fornecedor | São José</title>` | Site oficial `https://www.saojoseagroindustrial.com.br/` (`HTTP 200`, `378ms`). |

---

## 2. Sites Institucionais Comprovados (`HTTP 200`) Sem Portal Público de Autocadastro (5 Alvos)

Nestes 5 compradores, o site corporativo foi validado ao vivo (`officialSiteUrl` preenchida), mas **não existe portal público aberto de autocadastro de fornecedores** (`officialSupplierUrl` mantida honestamente como `null` até alinhamento comercial com Suprimentos):

| Alvo | UF / Segmento | Site Institucional Validado (`officialSiteUrl`) | Evidência HTTP (`07/12/2026`) | Diretriz Comercial |
| :--- | :---: | :--- | :--- | :--- |
| **Heineken Brasil** (`tgt-heineken`) | PE/BA · Indústria | `https://www.heinekenbrasil.com.br/` | `HTTP 200` (`479ms`); `/contato` `HTTP 200` (`1049ms`) | Onboarding sob convite/alinhamento com Suprimentos Corporativos (Heishop é apenas canal B2B de clientes/revenda). |
| **Usina Coruripe** (`tgt-coruripe`) | AL · Sucroenergia | `https://www.usinacoruripe.com.br/` | `HTTP 200` (`804ms`); `/contato` `HTTP 200` (`685ms`); `/fornecedores` `404` | Cadastro iniciado sob demanda/indicação interna do Departamento de Compras. |
| **Grupo Tércio Wanderley** (`tgt-tercio-wanderley`) | AL · Sucroenergia | `https://www.usinacoruripe.com.br/` | `HTTP 200` (`804ms`) | Grupo controlador da Usina Coruripe; mesmo fluxo corporativo de compras. |
| **Usina Caeté** (`tgt-caete`) | AL · Sucroenergia | `https://usinacaete.com/` | `HTTP 200` (`1904ms`) | Grupo Carlos Lyra; publica *Manual de Boas Práticas Sustentáveis para Fornecedores* (PDF) no site oficial. |
| **Usina Trapiche** (`tgt-trapiche`) | PE · Sucroenergia | `https://www.usinaserragrande.com.br/` | `HTTP 200` (`3429ms`), `<title>Usina Serra Grande | Usina Trapiche S.A.</title>` | Portal institucional conjunto; compras centralizadas no Departamento de Compras. Nota: `usinatrapiche.com.br` falhou com `ERR_TLS_CERT_ALTNAME_INVALID`. |

---

## 3. Domínios Protegidos por WAF / Cloudflare na Sonda Automatizada (3 Alvos)

Conforme política V2 Seção 5 (**proibido contornar WAF/Cloudflare/anti-bot**), os 3 alvos abaixo permanecem com `officialSupplierUrl: null` até verificação humana direta no navegador:

| Alvo | UF / Segmento | Domínio Testado | Resultado Passivo (`07/12/2026`) | Orientação |
| :--- | :---: | :--- | :--- | :--- |
| **Verde Alagoas** (`tgt-verde-alagoas`) | AL · Saneamento Privado | `https://www.verdealagoas.com.br/` | `HTTP 403` (`412ms`, Cloudflare *"Just a moment..."*) | Acessar diretamente pelo navegador humano para confirmar canal de compras/suprimentos. |
| **TAG — Transportadora Associada de Gás** (`tgt-tag`) | PE/NE · Energia & Gás | `https://www.ntag.com.br/fornecedores-2/` | `HTTP 403` (`118ms`, CloudFront WAF) | Acessar diretamente pelo navegador humano para pré-cadastro de fornecedores. |
| **ENGIE Brasil** (`tgt-engie`) | BR/NE · Energia & Gás | `https://www.engie.com.br/fornecedores/` | `HTTP 403` (`145ms`, CloudFront WAF) | Acessar diretamente pelo navegador humano (referência de mercado: Oracle Supplier Portal). |

---

## 4. Governança Preservada
- Todos os 45 alvos em `privateProcurementService.js` mantêm `isTargetOnly: true`, `channelConfirmed: false` e `supplierStatus: 'alvo_identificado'` na inicialização limpa — nenhum alvo é confundido com oportunidade confirmada.
- Nenhuma automação restrita (login automático, scraping ou envio de propostas) é ativada em nenhum desses portais.
