# Validação Oficial ao Vivo — API Querido Diário (Open Knowledge Brasil)

**Data da auditoria read-only:** `2026-12-07` (~09h15–09h33 BRT)  
**Domínio oficial atual:** `https://api.queridodiario.org.br` (`OpenAPI 3.1.0`, v`0.19.0`, `17` endpoints, sem API Key, **`CORS: *`**)  
**Status recomendado:** **Não ativar como fonte primária de `EDITAL`/`DISPENSA` estruturado**; apta apenas como **radar complementar de sinais de Diário Oficial** (com filtro de co-ocorrência no mesmo parágrafo) e **enriquecimento opcional de CNPJ**.

---

## 1. Descoberta Crítica — Migração de Domínio e TLS

Documentações antigas ainda citam `queridodiario.ok.org.br`, mas na verificação ao vivo em `2026-12-07`:

| URL testada | Resultado ao vivo | Observação |
|---|---|---|
| `https://api.queridodiario.ok.org.br/*` | **Falha TLS** (`ERR_SSL_SSL/TLS_ALERT_HANDSHAKE_FAILURE`, alert 40) | **Não utilizar** |
| `https://queridodiario.ok.org.br/api/*` | `HTTP 302 Found` → `https://api.queridodiario.org.br/*` | Redirect Cloudflare |
| `https://api.queridodiario.org.br/openapi.json` | **`HTTP 200`** (`633 ms`, `45.577 bytes`, `CORS: *`) | **Endpoint oficial ativo** |
| `https://data.queridodiario.ok.org.br/...pdf` | Retornado no campo `url` dos itens `/gazettes` | Bucket público dos PDFs/TXTs |

---

## 2. Conformidade Legal, Licença e `robots.txt`

- **Licenciamento do projeto (OKBR):** código-fonte sob licença **MIT** (`okfn-brasil/querido-diario-api`) e dados/conteúdo público sob **CC BY 4.0** (exige atribuição explícita: *Querido Diário / Open Knowledge Brasil*).
- **`GET https://api.queridodiario.org.br/robots.txt`** (`HTTP 200`):
  - `User-agent: *` → **`Allow: /`**
  - **`Content-Signal: search=yes,ai-train=no,use=reference`** (permite busca, trechos curtos e link de referência ao diário oficial; **proíbe uso para treino de modelos de IA**; bloqueia *crawlers* de treino como `GPTBot`, `ClaudeBot`, `Google-Extended`, etc.).
- **Rate limit & estabilidade observada:**
  - Diretriz oficial: até `60 req/min`.
  - Na prática, **rajadas rápidas** (`~300 ms` entre chamadas) ou consultas sem `published_since` (varredura histórica completa) sofrem *timeout* (`8–10 s AbortError`).
  - Com **IPv4 prioritário**, `published_since` obrigatório e **espaçamento ≥ `1,5 s`**, as chamadas responderam **`HTTP 200` em `113–702 ms`** (buscas textuais amplas variaram entre `145 ms` e `6,1 s`, com *timeout* pontual em `"aviso de licitação" + "monitoramento ambiental"`).

---

## 3. Cobertura Real e Frescor em 2026 (`GET /cities` + `GET /gazettes`)

- **Brasil:** `5.570` municípios catalogados (`184 ms`, `CORS: *`):
  - `level = 3` (coleta textual ativa): **`510` municípios (`9,2%`)**
  - `level = 1` (cobertura básica/mapeada sem texto pleno): `445`
  - `level = 0` (sem coleta): `4.615`
- **Frescor global:** ativo diariamente — `published_since=2026-12-01` retornou **`1.428` edições** (`129 ms`, mais recente em **`2026-12-07`**, ex.: Ipiranga/PR, Sumidouro/RJ); `published_since=2026-11-01` retornou **`8.192` edições** (`113 ms`).

### Cobertura e frescor no Nordeste (`1.794` municípios; `252` em `level=3` = `14,0%`)

Consultado com `published_since=2026-11-01` (janela nov–dez/2026):

| UF | Total | `level=3` | Testados | Edições (nov–dez/2026) | Cidades ativas na amostra | Última data | Situação da capital / polos estratégicos |
|---|---:|---:|---:|---:|---:|---|---|
| **BA** | 417 | 66 | 40 | **`1.445`** | 29 | `2026-12-05` | Feira de Santana ativo (`05/12`); **Salvador** atrasado (`2026-11-06`, 31d); Camaçari `L1` |
| **AL** | 102 | 94 | 40 | **`229`** | 24 | `2026-12-05` | **Maceió** ativo (`2026-12-04`, 120 edições em 4m) |
| **SE** | 75 | 29 | 29 | **`468`** | 26 | `2026-12-04` | Estância e interior ativos; **Aracaju** `0` desde ago/2026 |
| **PE** | 185 | **5** (`2,7%`) | 5 | **`83`** | **2** | `2026-12-04` | Apenas **Petrolina** (`611` em 2026) e **Cabrobó** (`162`) ativos; **Recife** parado em `2026-10-20` (48d); **Jaboatão** `0` em 2026; **Ipojuca/Goiana** `L0`; **Cabo/Olinda/Caruaru/Igarassu** `L1` |
| **CE** | 184 | 13 | 13 | **`41`** | 2 | `2026-12-04` | Apenas Horizonte e Sobral ativos; **Fortaleza** `L1` (`0`) |
| **RN** | 167 | 6 | 6 | **`27`** | 1 | `2026-12-04` | Apenas Mossoró ativo; **Natal** `0` desde ago/2026 |
| **MA** | 217 | 28 | 28 | **`32`** | 4 | `2026-12-04` | Bacabal, Zé Doca etc. ativos; **São Luís** `0` desde ago/2026 |
| **PB** | 223 | 10 | 10 | **`0`** | 0 | — | **João Pessoa** `0` desde ago/2026 |
| **PI** | 224 | 1 | 1 | **`0`** | 0 | — | **Teresina** `0` desde ago/2026 |

---

## 4. Qualidade dos Resultados (Sinal × Ruído)

Janela nacional testada: `2026-11-07` a `2026-12-07` (30 dias).

| Consulta (`querystring`) | HTTP | Latência | Total (30d) | Diagnóstico |
|---|---:|---:|---:|---|
| `saneamento pregao` *(sem `+`)* | 200 | `224 ms` | `3.444` | **Semântica `OR` padrão** — casa qualquer pregão sem "saneamento" |
| `efluentes` | 200 | `6.151 ms` | `84` | Mistura leis, licenças ambientais, pareceres e contratos |
| `"aviso de licitação" + "esgotamento sanitário"` | 200 | `458 ms` | `37` | Mistura dotações orçamentárias e avisos em páginas distintas do mesmo PDF |
| `"aviso de licitação" + "efluentes"` | 200 | `145 ms` | `16` | Exemplo: Estância/SE (`04/12`), mas trecho retornado era de outro edital do mesmo diário |
| `"aviso de licitação" + "monitoramento ambiental"` | `0` | `10.013 ms` | — | *Timeout* |
| `"hidrojateamento" + ("pregão" \| "dispensa" \| "licitação")` | 200 | `961 ms` | `11` | **Falso-positivo de co-ocorrência:** termo de licitação (medicamentos) na pág. X e `hidrojateamento` em outro ato do mesmo PDF |
| `("emissões atmosféricas" \| "qualidade do ar" \| "ruído ambiental") + ("pregão" \| "licitação")` | 200 | `2.792 ms` | `30` | Mistura decretos/normas e pregões distintos no mesmo diário |
| `("caldeira" \| "NR-13") + ("pregão" \| "dispensa" \| "licitação")` | 200 | `2.322 ms` | `134` | Mistura aditivos/portarias/dispensas não relacionadas |

**Amostra regional NE** (`Petrolina`, `Maceió`, `Feira de Santana`, `Salvador`):
- `"efluentes" + "licitação"` (desde `2026-09-01`): `HTTP 200` (`483 ms`), **`25` edições** (ex.: extrato de contrato em Feira de Santana/BA).
- `hidrojateamento` (desde `2026-01-01`): `HTTP 200` (`311 ms`), **`0` edições**.

**Limitação estrutural:** cada registro em `/gazettes` representa uma **edição inteira do Diário Oficial (PDF de dezenas de páginas)**, sem campos estruturados (`estimatedValue`, `deadline`, `orgaoCnpj`, `modalidade`, `numeroCompra`). Por isso, uma busca com `+` (`AND`) no documento inteiro gera falsos positivos quando os termos aparecem em atos diferentes da mesma edição.

---

## 5. Endpoints Complementares Validados

- **`GET /gazettes/by_theme/themes/`** (`200`, `218 ms`): `["Políticas Ambientais", "Tecnologias na Educação"]`.
  - **`/subthemes/Políticas Ambientais`** (`200`, `526 ms`): `11` subtemas, incluindo **`Saneamento`**, **`Políticas de Águas`**, **`Política Nacional do Meio Ambiente`**, `Crimes Ambientais`, `Crise Climática`, `Mineração`, etc.
  - **`/by_theme/Políticas Ambientais?subthemes=Saneamento&published_since=2025-01-01`** (`200`, `482 ms`): `175` trechos (predominantemente atos normativos e políticas públicas, não editais).
- **`GET /cities/{territory_id}`** (`200`, `702 ms`): devolve `publication_urls` oficiais do diário municipal (ex.: Recife → `https://dome.recife.pe.gov.br/dome/`).
- **`GET /company/info/{cnpj}`** (`200`, **`195 ms`**, `CORS: *`, sem API Key): dados cadastrais públicos de CNPJ (útil para enriquecer compradores/órgãos/alvos no Vellia).

---

## 6. Recomendação para o Vellia Licitações

1. **Não injetar `/gazettes` diretamente como `EDITAL`/`DISPENSA`** na mesa comercial (evita ruído alto e falta de metadados estruturados).
2. **Para maior retorno imediato no Nordeste (especialmente PE, CE, PB e BA):** priorizar a auditoria das **APIs oficiais de Dados Abertos dos TCEs do Nordeste** (`TCE-PE / Tome Conta`, `TCE-CE`, `TCE-PB`, `TCE-BA`), que oferecem **dados estruturados** (CNPJ, modalidade, valor, objeto, data) e cobertura estadual muito superior aos `2,7%` de Pernambuco no Querido Diário.
3. **Se o usuário quiser ativar o Querido Diário como radar complementar:**
   - Criar `queridoDiarioOfficialAdapter.js` com `executionMode: 'server_only'` (throttling ≥ `1,5 s`, `published_since` incremental, crédito CC BY 4.0).
   - Baixar múltiplos trechos (`number_of_excerpts=5, excerpt_size=500`) e exigir **co-ocorrência no mesmo trecho** entre gatilho de contratação (`pregão`, `aviso de licitação`, `dispensa`, `extrato de contrato`) e termo da taxonomia Vellia antes de gerar um sinal `ALVO` para a fila de triagem.
   - Focar inicialmente em **BA, AL, SE + Petrolina/PE, Mossoró/RN e Sobral/CE** (e revalidar Recife/Salvador periodicamente).
