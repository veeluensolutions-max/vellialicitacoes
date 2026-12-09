# Validação Oficial ao Vivo — APIs de Dados Abertos dos TCEs e Estados do Nordeste

**Data da auditoria read-only:** `2026-12-07` (~09h40–09h49 BRT)  
**Política de segurança:** verificação TLS estrita mantida em 100% das chamadas; sem scraping, sem bypass de CAPTCHA/login, sem OAuth privado.

---

## 1. Resumo Executivo (Matriz Comparativa)

| Fonte / Órgão | Base URL oficial | Spec / Auth | CORS | Latência | Frescor 2026 | Veredito |
|---|---|---|---:|---:|---|---|
| **Dados Abertos PB (CODATA)** | `https://api.dados.pb.gov.br/api/v1` | Swagger 2.0 (`v2.0.0`, 39 rotas), sem key | Não (`server_only`) | **`46–354 ms`** | **Tempo real** (aberturas até `2026-12-18`, ARPs mês 12) | **🥇 Prioridade 1 — Pronta para integrar** |
| **TCE-PE (Tome Conta / LICON)** | `https://sistemas.tcepe.tc.br/DadosAbertos` | REST `!json` oficial, sem key | Não (`server_only`) | `224–777 ms` (`Contratos`) / `~12 s` (`LicDet`) | **Ativo** (`maxData 2026-12-04` na COMPESA) | **🥈 Prioridade 2 — Radar de estatais/municípios PE** *(com ressalva técnica abaixo)* |
| **TCE-CE (SIM 1.0)** | `https://api.tce.ce.gov.br/index.php/sim/1_0` | REST `.json` oficial, sem key (`robots.txt` aberto) | Não (`server_only`) | `202–1.337 ms` | **Defasagem mensal** (`2026-10-30`, ~38d) | **🥉 Prioridade 3 — Radar Futuro de contratos (CE)** |
| **TCE-RN (SIAI)** | `https://apidadosabertos.tce.rn.gov.br` | Swagger v1 (11 rotas), sem key | Sim (`*`) | `81–2.265 ms` | **0 registros em 2026**; `"Ocorreu um error"` em 2024/2025 | **❌ Não ativar** (backend instável/sem dados) |
| **TCE-PB (Portal / SAGRES)** | `https://dados-abertos.tce.pb.gov.br` | SPA pública / SAGRES exige OAuth2 | Não | `142 ms` | — | **Manter manual** (usar CODATA PB para o Estado) |
| **BA (`dados.ba.gov.br` / TCE / TCM)** | `https://dados.ba.gov.br` | CKAN / páginas institucionais | Não | `115–1.191 ms` | TLS inválido no CKAN | **❌ Não ativar** (cadeia TLS incompleta + sem Swagger nos tribunais) |
| **TCE-SE / TCE-AL** | `dadosabertos.tce.se.gov.br` | `ENOTFOUND` / sem Swagger unificado | — | — | — | **Manter manual + PNCP** |

---

## 2. Detalhamento por Fonte Validada

### 2.1 🥇 Dados Abertos PB — CODATA (`https://api.dados.pb.gov.br/api/v1`)
- **Swagger oficial:** `https://api.dados.pb.gov.br/api/v1/swagger.json` (`HTTP 200`, `328 ms`, `39` rotas, `Portal de Dados Abertos API v2.0.0`).
- **Execução:** `server_only` (sem cabeçalho `access-control-allow-origin`). `robots.txt`: `HTTP 404` (sem restrição).
- **Detalhe de protocolo:** consultas com filtro que retornam 0 registros devolvem **`HTTP 404`** (*ProblemDetails*, esperado pela spec).
- **Endpoints e volumes reais em 2026:**
  - **`GET /compras/contratacoes?ano=2026`** (`HTTP 200`, **`71–207 ms`**): **`2.641` contratações** (paginado via `page`/`per_page`), com **`valorEstimado`, `dataAbertura`, `modalidade`, `situacao`, `urlEdital`, `urlContratacao`, `urlPncp`, `documentos`, `participantes`**.
    - **Achado crítico — `41%` fora do PNCP:** na amostra inicial de `100` registros, **`41/100` não possuíam `urlPncp`**!
    - **`orgao=DOCAS` (Porto de Cabedelo — comprador P1):** **`8` licitações (`64 ms`), `8/8` (`100%`) sem `urlPncp`**, incluindo pregão `EM ANDAMENTO` com abertura em `2026-12-11` (`R$ 1.901.767,80`).
    - **`objeto=esgoto`:** **`1` licitação `EM ANDAMENTO` sem `urlPncp`** (*PB Saúde — operação e manutenção de ETE hospitalar, `R$ 389.721,12`*, `70 ms`).
    - **`orgao=MEIO AMBIENTE` (`SEIRHMA`):** **`51` licitações** (`54 ms`); **`orgao=AGUA` (`AESA`):** **`2`** (`156 ms`); **`objeto=residuo`:** **`7`** (`90 ms`); **`objeto=ambiental`:** **`2`** (`66 ms`).
  - **`GET /compras/contratos?anoInicioVigencia=2026`** (`HTTP 200`, **`295 ms`**): **`282` contratos só da CAGEPA** (`nomeOrgao=AGUA`, comprador P1!), com `dataTerminoVigencia`, `valorTotal`, `objeto`, `objetoComplemento`, `contratado`, `cnpjCpf`, `emergencial`, `urlContrato`.
  - **`GET /compras/ata_registro_preco?ano=2026`** (`HTTP 200`, **`46–354 ms`**): **`2.387` ARPs** (já com `mes=12`).
  - **`GET /compras/plano_anual_contratacao?ano=2026`** (`HTTP 200`, **`89 ms`**): **`16.069` itens de PCA 2026**.
  - **`GET /compras/itens_contratacoes?ano=2026`**: itens detalhados com filtro `descricao`.

### 2.2 🥇 TCE-PE — Dados Abertos / Grupo `RemessaTCEPE` (`https://sistemas.tcepe.tc.br/DadosAbertos`) — **Integrado**
- **Domínios alternativos:** `sistemas.tcepe.tc.br` (`395 ms`) e `sistemas.tce.pe.gov.br` (`497 ms`), ambos `HTTP 200` com TLS válido.
- **Execução & Charset:** `server_only` (sem `CORS`), `robots.txt` `HTTP 404` (sem restrição). **Atenção:** o Tomcat retorna **`Content-Type: application/json;charset=ISO-8859-1`** — o adaptador `tcePeOfficialAdapter.js` decodifica bytes em `windows-1252` para preservar 100% da acentuação PT-BR.
- **Descoberta crítica — Novo grupo `RemessaTCEPE` (substitui o legado LICON):**
  - **`GET /Remessa_ProcessoContratacao!json`** (`152–879 ms`): aceita `anoContratacao`, `unidadeJurisdicionadaId`, `estagioId=2` (*Em andamento*) e `dataPublicacao=YYYY-MM-DD` (varredura diária de todo PE em ~`200 ms`, ex.: `42` processos em `2026-12-04`, `54` em `2026-12-03`). Campos completos: `objeto` (`5000` chars), `valorGlobal`, `orcamentoSigiloso`, `dataPublicacao`, `dataSessaoAbertura`, `regramentoNome`, `modalidadeNome`, `estagioNome`.
  - **Estatais P1 sob `Lei Federal nº 13.303/2016` (100% fora do PNCP):**
    - **COMPESA (`UJ=802`, CNPJ `09.769.035/0001-64`):** **`231` processos em 2026 (`86` em andamento, `18` ambientais/saneamento, `maxPub=2026-12-04`)** em `879 ms`.
    - **SUAPE (`UJ=1041`, CNPJ `11.448.933/0001-62`):** **`104` processos (`19` em andamento, `6` ambientais/saneamento, `maxPub=2026-12-03`)** em `438 ms`.
    - **Copergás (`UJ=801`, CNPJ `41.025.313/0001-81`):** **`103` processos (`maxPub=2026-12-04`)** em `152 ms`.
    - **Porto do Recife (`UJ=809`, CNPJ `04.417.870/0001-11`):** **`6` processos** em `451 ms`.
  - **Órgãos ambientais/saneamento e polos municipais PE validados:** `CPRH` (`UJ=849`), `SEMAS-PE` (`UJ=1971`), `SRHS-PE` (`UJ=1979`), `SESAN Recife` (`UJ=523`), `EMLURB Recife` (`UJ=1655`), `FMSAN Recife` (`UJ=1659`), `PM Ipojuca` (`264`), `PM Petrolina` (`252`), `PM Caruaru` (`211`), `PM Cabo` (`141`), `PM Goiana` (`75`).
  - **`GET /Remessa_ProcessoContratacaoDocumento!json`** (`233 ms`): `LinkDownload` direto dos PDFs de edital/anexos.
  - **`GET /Remessa_ProcessoContratacaoOrcamento!json`** (`2.173 ms`): lotes e itens orçamentários (`MaterialServico`, `ValorUnitario`, `ValorTotal`, `BDI`).
  - **`GET /Remessa_InstrumentoJuridico!json`** (`559–1.022 ms`, `estagioInstrumentoJuridicoId=2` *Em execução*): **Contratos e ARPs com `Objeto` completo (100% preenchido), `DataFimVigencia` e `ValorGlobalAtualizado` já ajustados com aditivos** — ex.: **COMPESA** `381` instrumentos em 2026 + `223` em 2025; **SUAPE** `68` em 2026.
- *(Endpoints legados `Contratos!json` [Objeto macro `"5.000 OUTROS"`] e `LicitacoesDetalhes!json` [sem filtro de ano no servidor] não foram usados na rotina periódica em favor do `RemessaTCEPE`.)*

### 2.3 🥉 TCE-CE — SIM 1.0 (`https://api.tce.ce.gov.br/index.php/sim/1_0`) — **Integrado no Radar Futuro (`public_contracts`)**
- **`robots.txt`:** `HTTP 200` (`#User-agent: * / #Disallow:` — totalmente liberado). Execução: `server_only` (sem `CORS`).
- **Observação:** o host `api-dados-abertos.tce.ce.gov.br` retornou `HTTP 404` em todas as rotas testadas. A API ativa é **`api.tce.ce.gov.br/index.php/sim/1_0/*.json`** (código SIM de 3 dígitos ≠ IBGE).
- **Endpoints validados em `2026-12-07`:**
  - `municipios.json` (`HTTP 200`, `243 ms`, **`184` municípios** com `codigo_municipio` e `geoibgeId`).
  - `contratos.json?codigo_municipio=<3d>&data_contrato=2026-01-01_2026-12-07` nos **8 polos estratégicos CE**:
    - **Fortaleza (`057`):** **`2.988` contratos** (`2.524` vigentes, `26` ambientais, `maxData=2026-10-29`, `1.162 ms`).
    - **Sobral (`162`):** **`2.279` contratos** (`1.449` vigentes, `50` ambientais, `854 ms`).
    - **Juazeiro do Norte (`094`):** **`1.444` contratos** (`1.184` vigentes, `11` ambientais, `994 ms`).
    - **Maracanaú (`099`):** **`1.312` contratos** (`1.115` vigentes, `maxData=2026-11-16`, `1.362 ms`).
    - **Horizonte (`068`):** **`1.123` contratos** (`1.035` vigentes, `663 ms`).
    - **Caucaia (`043`):** **`1.007` contratos** (`858` vigentes, `15` ambientais, `4.516 ms`).
    - **São Gonçalo do Amarante / Pecém (`157`):** **`784` contratos** (`722` vigentes, `989 ms`).
    - **Eusébio (`054`):** **`446` contratos** (`410` vigentes, `2.967 ms`).
  - `itens_licitacoes.json` (`200`, `329 ms`) e `licitantes.json` (`200`, `202 ms`); `licitacoes.json` → `HTTP 404`.
- **Higiene LGPD aplicada:** o campo `cpf_gestor` (CPF em texto puro retornado pelo SIM) é descartado em `createTceCeContractsAdapter()` e nunca persistido em `rawPayload`.
- **Uso no Vellia:** integrado ao **Radar Futuro (`public_contracts`)** para antecipar renovações de contratos municipais de saneamento/meio ambiente nos 5 polos P1 do Ceará (`source-tce-ce`).

### 2.4 Fontes NÃO recomendadas para ativação automática
- **TCE-RN (`apidadosabertos.tce.rn.gov.br`):** Swagger v1 responde (`416 ms`, `CORS: *`) e `JurisdicionadosTCE/json` lista `923` unidades (`CAERN=8`, `PM Mossoró=418`), mas `LicitacaoPublica`/`DispensaDeLicitacao`/`Contratos` retornaram **`0` em 2026** (com *timeouts* de `10 s`) e **`HTTP 200` com corpo `"Ocorreu um error"`** em 2024 e 2025.
- **Bahia (`dados.ba.gov.br` / TCE-BA / TCM-BA):** `dados.ba.gov.br` CKAN falha com **`UNABLE_TO_VERIFY_LEAF_SIGNATURE`** (cadeia TLS incompleta — proibido desabilitar verificação TLS). `tce.ba.gov.br/dados-abertos` (`634 ms`) e `tcm.ba.gov.br/dados-abertos/` (`785 ms`) são páginas institucionais sem API REST/Swagger pública unificada.
- **TCE-PB (`dados-abertos.tce.pb.gov.br`):** SPA (`142 ms`) voltada a downloads; APIs *SAGRES Captura* exigem OAuth2 (`login.tce.pb.gov.br`).
- **TCE-SE (`dadosabertos.tce.se.gov.br`):** `ENOTFOUND` (DNS não resolve); `www.tce.se.gov.br/dadosabertos` → `HTTP 404`.

---

## 3. Plano Recomendado de Integração (Ordem de Maior ROI)

1. **Integrar `Dados Abertos PB (CODATA)` (`source-portal-estadual-pb` / novo adaptador `dadosPbOfficialAdapter.js`, `server_only`):**
   - Maior ganho imediato com menor risco: API rápida (`<300 ms`), Swagger 2.0, paginada, captura **`~41%` de editais estaduais ausentes no PNCP** (incluindo **Porto de Cabedelo — 100% fora do PNCP** e **ETE PB Saúde**), **282 contratos da CAGEPA**, **2.387 ARPs** e **16.069 itens de PCA 2026** — com deduplicação exata via `urlPncp`.
2. **Integrar `TCE-PE` (`tcePeOfficialAdapter.js`, `server_only`, foco P1 em Pernambuco):**
   - Inspecionar primeiro a página HTML `/DadosAbertos/` (`23,6 KB`) para confirmar os parâmetros de filtro de `ContratoItemObjeto!json` e `LicitacoesDetalhes!json`, viabilizando monitoramento de **COMPESA, SUAPE, Copergás, Porto do Recife e polos industriais (Recife, Ipojuca, Cabo, Goiana, Petrolina, Caruaru)** — inclusive estatais Lei 13.303 fora do PNCP, com link direto para o PDF do edital no LICON.
3. **Opcional (Fase seguinte): `TCE-CE SIM 1.0`** apenas no módulo **Radar Futuro (`public_contracts`)** para antecipar renovações de contratos de saneamento/meio ambiente nos principais municípios do Ceará (Fortaleza, Caucaia, São Gonçalo do Amarante/Pecém, Sobral, Juazeiro do Norte).

---

## 4. Auditoria Complementar Onda 3 — `2026-12-08` (TCE-PI, TCE-SE, Recife-PE e Fortaleza-CE)

**Objetivo:** Prospectar ao vivo uma **6ª API pública oficial** no Nordeste com TLS estrito, respeito a `robots.txt` e dados reais atualizados em dezembro/2026.

### 4.1 Matriz Comparativa Onda 3

| Fonte / Órgão | Base URL oficial | Spec / `robots.txt` | CORS | Latência | Frescor 2026 | Veredito |
|---|---|---|---:|---:|---|---|
| **🥇 TCE-PI (MURALIC v3.0.0 + MURALCON v3.0.1)** | `https://sistemas.tce.pi.gov.br/muralic/api` e `/muralcon/api` | **Swagger 2.0 oficial** (`33–95 ms`), sem key; `robots.txt` bloqueia apenas `/licitacoesweb/` | **Sim (`*`)** | **`224–232 ms`** | **Tempo real** (`2026-12-08T10:00Z`, 476 licitações e 663 contratos em 7 dias) | **🏆 Recomendada como 6ª API oficial ativa** (Editais abertos + Radar Futuro) |
| **TCE-SE (`visualizadorRelatorios`)** | `https://www.tce.se.gov.br/visualizadorRelatorios/api` | Swagger v1 (`63 ms`), `robots.txt` aberto | Não | `73 ms` | `2026-11-17` (apenas 101 contratos internos da sede do TCE-SE) | **❌ Baixo ROI** (não cobre Estado nem municípios de SE; manter SE via PNCP) |
| **Dados Abertos Recife-PE (CKAN)** | `https://dados.recife.pe.gov.br/api/3/action` | CKAN Datastore (`89–191 ms`), porém **`robots.txt` declara `Disallow: /api/`** | Não | `89–316 ms` | **Defasado** (`last_modified: 2026-03-02`, 9 meses atrás) | **❌ Não ativar** (respeito estrito a `robots.txt`; Recife já coberto em tempo real via TCE-PE + PNCP) |
| **Dados Abertos Fortaleza-CE (CKAN)** | `https://dados.fortaleza.ce.gov.br/api/3/action` | CKAN (`239 ms`) | Não | `239 ms` | **Congelado em 2023** (`2023-09-15`) | **❌ Não ativar** (usar PNCP + TCE-CE SIM 1.0) |

### 4.2 Detalhamento Técnico — 🏆 TCE-PI (`sistemas.tce.pi.gov.br`)
- **Swagger 2.0 oficiais verificados ao vivo (`HTTP 200`):**
  - **MURALIC v3.0.0 (Licitações):** `https://sistemas.tce.pi.gov.br/muralic/api/swagger.json` (`33 ms`)
    - `GET /muralic/api/licitacoes`: suporta `expand=true`, `status` (`todas|divulgas|abertas|em_homologacao|nao_finalizadas|finalizadas|canceladas|suspensas`), `esfera` (`todas|estadual|municipal`), `idug`, `codibge`, `dtAlteracao` (`YYYY-MM-DD`), `dtAbertura` (`YYYY-MM-DD`), `offset`, `limit`.
    - `GET /muralic/api/licitacoes/{idlic}` e `GET /muralic/api/licitacoes/{idlic}/arquivos/{idarq}` (anexos oficiais).
    - `GET /muralic/api/ugs`: `999` unidades gestoras estaduais e municipais do Piauí.
    - **Amostra real (`dtAlteracao=2026-12-01`, `limit=100`, `224 ms`):** `476` licitações na semana (`95/100` em status `Divulgada`), incluindo **`8` editais abertos de consultoria ambiental / resíduos sólidos** com aberturas entre `2026-12-08` e `2026-12-21` (ex.: `LW-011809/26` PM Paulistana — engenharia e consultoria ambiental; `LW-011808/26` PM Betânia do Piauí — resíduos sólidos `R$ 226.430,76`; `LW-011817/26` PM Wall Ferraz — tratamento/disposição de resíduos `R$ 44.029,26`).
  - **MURALCON v3.0.1 (Contratos — Radar Futuro):** `https://sistemas.tce.pi.gov.br/muralcon/api/swagger.json` (`95 ms`)
    - `GET /muralcon/api/contratos`: suporta `expand=true`, `status` (`todos|aguarda_vigencia|em_vigencia|...`), `esfera`, `idug`, `codibge`, `vigencia` (`YYYY-MM-DD_YYYY-MM-DD`), `dtAlteracao`, `offset`, `limit` (máx `100`).
    - **Amostra real (`dtAlteracao=2026-12-01`, `232 ms`):** `663` contratos alterados em 7 dias com `inicioVigenciaAtual`, `fimVigenciaAtual`, `valorContratado`, `objeto`, `nomeContratada`, `docContratada`.
- **Requisitos de segurança e higiene ao integrar:**
  1. Normalizar o campo `href` retornado em `http://` para `https://sistemas.tce.pi.gov.br/...` (exigência HTTPS estrita).
  2. Em `MURALCON`, mascarar/omitir `docContratada` quando tiver 11 dígitos (CPF de pessoa física — conformidade LGPD), mantendo apenas CNPJ (14 dígitos).
  3. Usar `status=divulgadas` em `MURALIC` *(o Swagger oficial grafa `divulgas`, mas a API real exige `divulgadas` — `divulgas` retorna `HTTP 400`, corrigido no adaptador `tcePiOfficialAdapter.js`)* e `status=em_vigencia` + `limit=50` + janela `14d` em `MURALCON` para coleta rápida e sem timeout.

---

## 5. Auditoria Complementar Onda 4 — `2026-12-08` (TCM-BA, TCE-MA, Transparência MA, RN, AL e TCE-BA)

**Objetivo:** Prospectar ao vivo uma **7ª API pública oficial** no Nordeste cobrindo Bahia, Maranhão, Rio Grande do Norte e Alagoas com TLS estrito, respeito a `robots.txt`, zero bypass de autenticação/CAPTCHA e dados reais atualizados em dezembro/2026.

### 5.1 Matriz Comparativa Onda 4

| Fonte / Órgão | Base URL oficial | Spec / `robots.txt` / TLS | CORS | Latência | Frescor 2026 | Veredito |
|---|---|---|---:|---:|---|---|
| **🥇 TCM-BA (`portaltcm-api`, 417 municípios BA)** | `https://portaltcm-api.tcm.ba.gov.br` | **OpenAPI 3.1.0 oficial** (`/v3/api-docs`, `111` rotas, `sec=false`, TLS válido; `www.tcm.ba.gov.br/robots.txt` sem `Disallow`) | Não (`server_only`) | **`569–844 ms`** (`/api/licitacao/editais`) | **Tempo real** (`2026-12-02`, aberturas até `2026-12-23`; `161` editais em nov–dez/2026 nos 16 polos BA) | **🏆 Recomendada como 7ª API pública oficial ativa** (417 municípios + 10 entidades de saneamento/limpeza BA) |
| **TCE-MA (`*.apps.tcema.tc.br`)** | `sinc-contrata-api` / `tce-api` / `sinc-fiscal-2026-api` | `sinc-contrata-api` `HTTP 401`; `tce-api` *timeout* `12 s`; `sinc-fiscal` OpenAPI 3.0.1 apenas remessa contábil | Variável | `220 ms` / timeout | Sem endpoint público de consulta de editais | **❌ Não ativar** (manter MA via PNCP + murais manuais) |
| **Transparência MA / Dados MA** | `transparencia.ma.gov.br` / `dados.ma.gov.br` | `transparencia.ma` sem `/api/consulta-licitacoes` (`HTTP 404`, cobre apenas despesas/unidades); `dados.ma` TLS inválido (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) | Sim (`*`) | `283–443 ms` | — | **❌ Não ativar** |
| **Rio Grande do Norte (RN)** | `dados.rn.gov.br` / `transparencia.rn.gov.br` / `apidadosabertos.tce.rn.gov.br` | `dados.rn` declara **`Disallow: /api/`** (`0` datasets); `transparencia.rn` **`ERR_TLS_CERT_ALTNAME_INVALID`**; TCE-RN SIAI `HTTP 404`/instável | Variável | `332–763 ms` | `0` datasets | **❌ Não ativar** (manter RN via PNCP + Compras.gov.br) |
| **Alagoas (AL)** | `dados.al.gov.br/catalogo` / `tceal.tc.br` | CKAN `HTTP 200` (`robots.txt` aberto), porém **`0` datasets de licitação** e `1` de indicador IDG; `tceal.tc.br` apenas consulta PHP web | Sim (`*`) | `118–200 ms` | Sem feed de editais/contratos | **❌ Não ativar** (manter AL via PNCP + Compras.gov.br) |
| **TCE-BA / Dados BA / Salvador** | `dados.ba.gov.br` / `tce.ba.gov.br` / `dados.salvador.ba.gov.br` | `dados.ba.gov.br` mantém **`UNABLE_TO_VERIFY_LEAF_SIGNATURE`**; `dados.salvador` CKAN `HTTP 404`; `tce.ba` sem OpenAPI público | Não | `147–590 ms` | — | **❌ Coberto via TCM-BA** (municípios, incl. Salvador `id=334`) **+ PNCP** (Estado BA) |

### 5.2 Detalhamento Técnico — 🏆 TCM-BA (`https://portaltcm-api.tcm.ba.gov.br`)
- **Especificação OpenAPI 3.1.0 verificada ao vivo (`HTTP 200`, `809 ms`):** `https://portaltcm-api.tcm.ba.gov.br/v3/api-docs` (`111` rotas, `Portal TCM`, sem autenticação em todas as rotas de consulta pública `sec=false`).
- **Endpoints validados ao vivo (`HTTP 200`, sem API Key, sem CAPTCHA):**
  - `GET /api/referencia/entidades-por-municipio` (`750 ms`): **`1.105` unidades jurisdicionadas** nos **417 municípios da Bahia**, incluindo **10 entidades dedicadas de saneamento / limpeza urbana / meio ambiente** (`EMASA Itabuna` `967`, `LIMPURB Salvador` `928`, `SAAE Alagoinhas` `831`, `SAAE Juazeiro` `855`, `EMASA Mata de São João` `1095`, etc.) e os maiores polos industriais do Estado (**Salvador `334`**, **Camaçari `69`**, **Feira de Santana `129`**, **Vitória da Conquista `411`**, **Lauro de Freitas `230`**, **Simões Filho `375`**, **Dias d'Ávila `118`**, **Candeias `77`**, **Ilhéus `163`**, **Itabuna `176`**, **Juazeiro `217`**, **Barreiras `39`**, **Luís Eduardo Magalhães `991`**, **Alagoinhas `8`**).
  - `GET /api/licitacao/modalidades` (`562 ms`): tabela oficial de modalidades.
  - `GET /api/licitacao/editais?entidades=<id>&ano=<YYYY>&mes=<M>` (`569–844 ms`): retorna editais estruturados com `idEdital`, `cdUnidade`, `nuEdital`, `nuProcessoAdministrativo`, `nuProcessoLicitatorio`, `dtPublicacaoEdital`, `dtAberturaProposta`, `dtHorarioAbertura`, `dsObjeto`, `dsInformacoesComplementares`, `vlEstimadoLicitacao`, `stEditalSigiloso` (`0|1`), `de_Modalidade`.
  - **Cobertura real medida em `6,09 s` (16 polos estratégicos BA, lotes de 4):** **`15` editais em dez/2026** (8 primeiros dias) + **`146` editais em nov/2026** (`161` no total), incluindo edital ambiental qualificado em Salvador (`TCMBA-291272`, `R$ 1.694.770,00`, coleta/transporte/tratamento de resíduos — `62,2 pts`, Excelência Ambiental).
- **Requisitos técnicos e de higiene ao integrar:**
  1. **Execução `server_only`:** API não envia cabeçalho `Access-Control-Allow-Origin`.
  2. **1 entidade por chamada em `/api/licitacao/editais`:** listas separadas por vírgula ou repetidas retornam `HTTP 500`; varrer os 16–20 polos/SAAEs estratégicos em lotes concorrentes de 4 (`~6 s` no total). Evitar `/api/licitacao` sem `/editais` (lento / timeout em Salvador).
  3. **Higiene & LGPD:** zero CPFs/e-mails retornados no payload; descartar `nmUsuarioSGBD` em `rawPayload`, respeitar `stEditalSigiloso === 1` (`VALUE_STATUS.SIGILOSO`) e normalizar artefatos de texto/HTML em `dsObjeto` (ex.: `H1 SPAN STYLEFONTSIZE...` observado no SAAE Alagoinhas).
  4. **Filtro estrito V2:** aplicar `qualifyOpportunitySync` (score ≥ 40 + `matchedCompanies.length > 0`) no robô server-side para evitar ruído de saúde/educação/obras municipais.

---

## 6. Auditoria Complementar Onda 5 — `2026-12-09` (Querido Diário, Dados Abertos PE, Ceará Transparente, TCE-ES e TCE-SP)

**Objetivo:** Após auditar todos os 9 estados do Nordeste nas Ondas 1–4 (7 APIs ativas; RN, AL, SE e MA sem API estadual/TCE aberta para editais), prospectar ao vivo uma **8ª API pública oficial** com TLS estrito, respeito a `robots.txt`, zero CAPTCHA/login e cobertura real dos municípios sem TCE aberto.

### 6.1 Matriz Comparativa Onda 5

| Fonte / Órgão | Base URL oficial | Spec / `robots.txt` / TLS | CORS | Latência | Frescor 2026 | Veredito |
|---|---|---|---:|---:|---|---|
| **🥇 Querido Diário (Open Knowledge Brasil — Diários Oficiais Municipais)** | `https://queridodiario.ok.org.br/api` | **OpenAPI 3.1.0 (`v0.19.0`)**, sem API key, TLS válido; `robots.txt` libera nosso User-Agent | **Sim (`*`)** | **`307 ms`** (spec) / `~2,3 s` (busca full-text) | **Tempo real (`2026-12-09`)**: `932` diários em dez/2026 para pregão + saneamento/ambiental; **`346` municípios NE** | **🏆 Recomendada como 8ª API pública oficial** (cobre lacunas de AL `94`, MA `37`, SE `30` e RN `9`) |
| **Dados Abertos PE (`dados.pe.gov.br`)** | `https://dados.pe.gov.br/api/3/action` | CKAN `HTTP 200` (`90 ms`), porém **`robots.txt` declara `Disallow: /api/`** e há apenas `1` dataset (`emendasparlamentaresestaduais`) | Não | `86–131 ms` | Sem datasets de licitação | **❌ Não ativar** (PE já coberto em tempo real via TCE-PE `RemessaTCEPE` + PNCP) |
| **Ceará Transparente** | `cearatransparente.ce.gov.br` / `api-dados-abertos.ce.gov.br` | `api-dados-abertos` `ENOTFOUND`; `/api/v1/transparency/contracts` `HTTP 404` | Não | `90–264 ms` | — | **❌ Não ativar** (CE já coberto via PNCP + TCE-CE `SIM 1.0`) |
| **TCE-ES (`dados.tcees.tc.br` / `api.tcees.tc.br`)** | `dados.tcees.tc.br` | `ENOTFOUND` | — | `57–61 ms` | — | **❌ Não ativar** |
| **TCE-SP (`transparencia.tce.sp.gov.br/api`)** | `https://transparencia.tce.sp.gov.br/api/json` | REST JSON público (`municipios` `HTTP 200`, `238 ms`, `CORS: *`), foco em despesas/receitas pagas (`despesas/santos/2026/11` → `[]`) | Sim (`*`) | `238–419 ms` | Sem feed de editais abertos | **❌ Fora do foco** (sem avisos de licitação abertos) |

### 6.2 Detalhamento Técnico — 🏆 Querido Diário (`https://queridodiario.ok.org.br/api`)
- **Especificação OpenAPI 3.1.0 verificada ao vivo (`HTTP 200`, `307 ms`):** `https://queridodiario.ok.org.br/api/openapi.json` (`17` rotas públicas, sem API Key, `CORS: *`; atenção: usar `queridodiario.ok.org.br/api` e **não** `api.queridodiario.ok.org.br`, que falha no handshake TLS).
- **Cobertura medida ao vivo no Nordeste (`346` municípios em `/cities?levels=1&levels=2&levels=3`):**
  - **Estados sem TCE aberto:** **AL (`94`)**, **MA (`37`)**, **SE (`30`)**, **RN (`9`)** — **`170` municípios** antes invisíveis fora do PNCP.
  - **Demais estados NE:** **BA (`109`)**, **PE (`27`)**, **CE (`19`)**, **PB (`18`)**, **PI (`3`)**.
- **Endpoints validados ao vivo:**
  - `GET /api/gazettes`: busca full-text por `querystring`, `territory_ids`, `published_since`, `published_until`, `sort_by=descending_date`, `size` — retornou **`932` diários** entre `2026-12-01` e `2026-12-09` para `"pregão eletrônico" AND (esgoto OR resíduos OR saneamento OR ambiental)` com PDF oficial em `https://data.queridodiario.ok.org.br/...`.
  - `GET /api/gazettes/by_theme/themes/`: retorna o tema oficial **`Políticas Ambientais`** (ideal para sinalização complementar de licenciamento, PGRS e saneamento municipal).
- **Requisitos técnicos ao integrar como 8ª API oficial:**
  1. **Foco em avisos de licitação abertos:** filtrar estritamente trechos contendo termos de abertura (`aviso de licitação`, `pregão eletrônico`, `concorrência eletrônica`, `tomada de preços`) + termos ambientais/saneamento e validar com `qualifyOpportunitySync` (score ≥ 40).
  2. **Proveniência e valor:** como o Diário Oficial traz texto não estruturado, marcar `valueStatus = 'nao_informado'` quando não houver valor explícito no trecho e manter o link direto HTTPS do PDF oficial (`data.queridodiario.ok.org.br`) para auditoria humana.
  3. **Higiene LGPD:** descartar eventuais CPFs de pessoas físicas nos trechos (`excerpts`) antes de persistir.
