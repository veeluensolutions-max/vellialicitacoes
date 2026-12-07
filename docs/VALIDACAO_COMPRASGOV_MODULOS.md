# Validação Oficial ao Vivo — Módulos Dados Abertos Compras.gov.br (MGI)

**Data da auditoria read-only:** `2026-12-07` (~08h30 BRT)  
**Especificação:** OpenAPI `3.1.0` (`https://dadosabertos.compras.gov.br/v3/api-docs` — `80` endpoints em `15` módulos, sem API Key, **execução `server_only`** por ausência de CORS).

---

## 1. Descoberta Crítica — Códigos de Modalidade SIASG × PNCP

No endpoint `GET /modulo-contratacoes/1_consultarContratacoes_PNCP_14133`, o gateway do Compras.gov.br usa **códigos SIASG** (não os códigos do PNCP) e retorna `HTTP 404` quando algum parâmetro obrigatório é omitido.

Amostra real medida em **`2026-11-01` a `2026-12-07`** (`36` dias):

| `codigoModalidade` (SIASG) | Modalidade Oficial (`modalidadeNome`) | Registros (36d) | Registros (`01–07/12`) | Status no Worker |
|---|---|---:|---:|---|
| **`5`** | `Pregão - Eletrônico` | `10.793` | `1.665` | **Ativo (novo)** |
| **`3`** | `Concorrência - Eletrônica` | `972` | `156` | **Ativo (novo)** |
| **`6`** | `Dispensa` | `15.449` | `2.333` | **Ativo** *(antes era a única coletada)* |
| **`7`** | `Inexigibilidade` | `5.903` | — | Opcional via `SWEEP_CGOV_MODALIDADES` |

*Busca textual oficial (`objetoCompra`)* validada em `HTTP 200` (usada como ampliação de cobertura e fallback quando o PNCP oscila): `saneamento` (`15`), `efluentes` (`8`), `hidrojateamento` (`5`), `ruido` (`13`), `caldeira` (`12`). Termos muito genéricos (`ambiental`, `residuos`) podem exceder 10s e são tratados com timeout isolado sem interromper o lote.

---

## 2. Módulo Contratos Vincendos — `HTTP 200` (Ativado)

**Endpoint:** `GET /modulo-contratos/1.2_consultarContratos_FimVigencia`  
**Parâmetros obrigatórios:** `codigoOrgao`, `dataVigenciaFinalMin`, `dataVigenciaFinalMax` *(sem `codigoOrgao`, o gateway devolve `HTTP 404`)*.  
**Adaptador:** `createComprasGovContractsAdapter()` em `src/services/v2/adapters/futureRadarAdapters.js` → tabela `public.public_contracts`.

Amostra real (`2026-12-07` a `2027-06-30`, **15 órgãos validados**):

| `codigoOrgao` | Órgão | Contratos a vencer | Prioridade padrão |
|---|---|---:|---|
| `39252` | DNIT | `1.084` | P1 |
| `44205` | ANA (Águas e Saneamento Básico) | `64` | P1 |
| `44207` | ICMBio | `175` | P1 |
| `44000` | MMA (Meio Ambiente) | `38` | P1 |
| `36211` | FUNASA | `79` | P1 |
| `22204` | DNOCS | `182` | P1 |
| `26242` | UFPE | `447` | P1 |
| `26248` | UFRPE | `314` | P2 |
| `26231` | UFAL | `1.646` | P2 |
| `26240` | UFPB | `3.209` | P2 |
| `26233` | UFC | `588` | P2 |
| `26232` | UFBA | `5.644` | P2 |
| `53000` | MIDR | `175` | P2 |
| `44208` | Serviço Florestal Brasileiro | `35` | P2 |
| `26443` | EBSERH | `1.875` | P2 |

---

## 3. Módulo PGC / PCA (Plano de Contratações Anual) — `HTTP 200` (Ativado)

**Adaptador:** `createComprasGovPgcAdapter()` em `src/services/v2/adapters/futureRadarAdapters.js` → tabela `public.procurement_plans`.

- **Modo `catalog` (padrão no worker):** `GET /modulo-pgc/2_consultarPgcDetalheCatalogo` (`anoPcaProjetoCompra*`, `tipo=Servico` — *sem acento*, `codigo*` = grupo CATSER). Total em `2026`: **`4.657` itens nacionais**:
  - `941` — *Serviços de esgoto*: **`307`** (ex.: *"OPERAÇÃO E AUTOMONITORAMENTO DE ESTAÇÃO..."*)
  - `942` — *Serviços de eliminação de rejeitos*: **`341`**
  - `943` — *Serviços de saneamento e serviços similares*: **`1.408`**
  - `949` — *Outros serviços de proteção ambiental n.c.p.*: **`53`**
  - `835` — *Serviços científicos e outros serviços técnicos*: **`755`**
  - `833` — *Serviços de engenharia*: **`1.793`** *(P2, opcional via `FUTURE_PCA_GROUPS`)*
- **Modo `org`:** `GET /modulo-pgc/1_consultarPgcDetalhe` exige **`orgao` = CNPJ de 14 dígitos** (ex.: DNIT `04892707000100`, `2026` → **`177` itens**; `2027` ainda vazio em `07/12/2026`).

---

## 4. Módulo ARP (Já ativo e revalidado)

- `GET /modulo-arp/1.2_consultarARP_FimVigencia` (`2026-12-07` a `2027-03-31`): **`HTTP 200` (`597 ms`), `48.160` atas** → tabela `public.price_registration_atas`.

---

## 5. Módulo Legado (NÃO ativado — honestidade técnica)

Testado ao vivo em `2026-12-07`:
- `/modulo-legado/1_consultarLicitacao` (`2026-01-01..2026-12-07`): `HTTP 200`, **`totalRegistros = 0`** (`2025` com `pertence14133=false`: apenas `4` registros).
- `/modulo-legado/3_consultarPregoes` (`2026-01-01..2026-12-07`): `HTTP 200`, **`totalRegistros = 0`**.
- `/modulo-legado/7_consultarRdc` (`2026-01-01..2026-12-07`): `HTTP 200`, **`totalRegistros = 0`**.
- `/modulo-legado/5_consultarComprasSemLicitacao` (`dt_ano_aviso=2026`): *timeout* > 15s.

Como as novas contratações federais operam sob a Lei 14.133, o `modulo-legado` não foi ativado na rotina periódica para evitar latência e tráfego inúteis.
