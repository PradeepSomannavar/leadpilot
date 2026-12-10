# Spec 23 — Generic external database: MySQL (phase 1)

Status: **PROPOSAL**. CONFIRMED base on Spec 20 and the code mentioned; the rest is proposed decision, not existing behavior.

Quoted lines measured on 10/07/2026 in commit `17a67d3da` (remeasured in `main`, which already contains the filter by client #2280). The agent's part of the trail (Security, item 4, and "Which CRM tables does the read touch") was measured at `1b193c85c`; the next `main` (`548d70cd`) entered with the retention of the AI tables (migration 0587), which does not touch `ai_agent_runs`.

*Update from 10/08/2026: items C1a to C1g were MEASURED (see "Not measured, and what has already been measured"). Mentions of "INFERRED" or "not measured" in the sections below that refer to these items describe the status as of 10/7/2026 and are superseded by this table.*

## Objective

The connector `banco_externo` (Spec 20) currently only speaks PostgreSQL. Not every owner system is
PostgreSQL: WordPress, ERPs small and many applications made directly with AI run
**MySQL**. This spec expands the connector for **generic MySQL** following the design
that already exists — without creating a "WordPress connector" with `if` per provider in the core.

WordPress works accordingly (generic MySQL + VIEW recipe that flattens the EAV),
not by specific code. WP-REST with application password is another family (HTTP, not SQL)
and stays for later, as a separate provider.

## Not measured, and what has already been measured

Each item became an integration case (see "Tests and proof"). Lines C1a to C1g were MEASURED on 10/08/2026 (result in each line); what remains unmeasured is said in the line itself:

| # | What is not known | Test that measures |
|---|---|---|
| C1a | If `START TRANSACTION READ ONLY` refuses to write to a **MyISAM** table. **MEASURED on 10/08/2026 (MySQL 8.0): INSERT was refused (error 1792) in InnoDB and also in MyISAM, with 0 rows written.** | Integration against MySQL 8 with a MyISAM table: tries `INSERT` inside `START TRANSACTION READ ONLY` and logs whether it is refused or written. |
| C1b | If the driver `mysql2`, speaking to a hostile server that asks for `LOAD DATA LOCAL INFILE`, delivers the file from the client machine. Defense **PROPOSAL**: remove the flag with `flags: ["-LOCAL_FILES"]` — **MEASURED on 10/08/2026: the driver accepts `flags: ["-LOCAL_FILES"]`; the `LOAD DATA LOCAL INFILE` instruction was rejected with and without the flag (the `mysql2` requires `streamFactory`). UNMETERED: a real hostile server (protocol double) that requests the file without the client having requested the instruction.** | Integration against hostile MySQL server (or protocol double) that asks for `LOAD DATA LOCAL`; confirms that nothing is sent with and without the flag. |
| C1c | What does `mysql2` do with `ssl` off and with `verify-ca`. **MEASURED on 10/08/2026: `disable` connects without TLS (with the `ssl` option omitted); `prefer` and `require` connect with TLS_AES_256_GCM_SHA384; `verify-ca` fails with self-signed certificate, as expected.** **PROPOSAL**: in `disable` mode, simply **omit** the `ssl` option instead of passing `false`. | Integration against MySQL without TLS (`disable` mode, option omitted) and against MySQL with self-signed CA (`verify-ca` mode), recording connect/refuse in each combination. |
| C1d | If `MAX_EXECUTION_TIME` also stops **waiting for metadata lock** (not just execution). **MEASURED on 10/08/2026: Behind a hanging `ALTER TABLE`, the `SELECT` failed after about 5 s (error 1205, `lock_wait_timeout`) instead of hanging. NOT MEASURED alone: if `MAX_EXECUTION_TIME` alone would also stop this wait.** | Integration with a `ALTER TABLE` hanging in a second session (metadata lock stuck) while the `SELECT` with the tip runs; records whether `SELECT` dies in time or waits together. |
| C1e | If the app's `standalone` takes the full `mysql2`. **MEASURED on 10/08/2026: build `standalone` takes `mysql2` (job `standalone-leva-mysql2` green).** | App build (`pnpm build`) + `node server.js` opening a test MySQL connection; registers `MODULE_NOT_FOUND` or success. `mysql2` version and license checked by adding: 3.24.5, MIT. |
| C1f | How much does it cost to consult a catalog on a real WordPress database (thousands of columns via plugins). **MEASURED on 10/08/2026 on a synthetic database of 300 tables and 9,300 columns: 71 ms. UNMEASURED: a copy of WordPress real.** | Integration against copying a real WP: `listarTabelas` time in PG-equivalent and MySQL, with and without table filter. |
| C1g | Whether the MySQL catalog truly respects user privileges. **MEASURED on 10/08/2026: a user using only SELECT on a view only sees that view.** | Integration with user only-`SELECT`-in-one-view: `listarTabelas` returns just her or the entire database; records what is observed. |

Everything marked **INFERRED** in this spec becomes CONFIRMED or is corrected by the same test
integration; none of this goes into code before then.

### Measurements made after the proposal (CI of the author's fork, MySQL 8.0, 10/08/2026)

- Read-only: INSERT inside `START TRANSACTION READ ONLY` is refused (error 1792) in InnoDB and also in MyISAM, with 0 rows written. The fear that MyISAM would ignore READ ONLY was not confirmed.
- `LOAD DATA LOCAL`: rejected with the flag `-LOCAL_FILES` and also without it (`mysql2` requires `streamFactory`).
- TLS: `disable` connects without TLS; `prefer` and `require` connect with TLS_AES_256_GCM_SHA384; `verify-ca` fails with self-signed certificate, as expected.
- Metadata hang: behind a `ALTER TABLE`, the SELECT failed after about 5 s (error 1205) instead of hanging.
- Timeout: with `max_execution_time=10000`, `select sleep(25)` finished in about 10 s, no error.
- Catalog: 300 tables and 9,300 columns in 71 ms; a user with just SELECT on a view only sees that view.
- Privilege warning: view-only-SELECT = no warning; `banco.*` = "reads the entire bank"; SELECT+INSERT = "can write"; `root` = both warnings.
- Accent: `'joao'` contains `'João Silva'` (the default collation ignores accent and capitalization, as the spec provides).
- Packaging: build `standalone` of the app takes `mysql2`.

These measurements respond to items that the previous version of the spec called "unmeasured". Still NOT measured: MariaDB, MySQL 5.7, TLS verify-full with valid certificate, a real hostile MySQL server (protocol double), a copy of real WordPress, `MAX_EXECUTION_TIME` isolated from waiting for metadata lock, and the proof on a VPS.

## Decisions

| # | Theme | Decision |
|---|---|---|
| D1 | Phase 1 Scope | Only `mysql` via `mysql2/promise` (pure JS, no native binding — INFERRED, documentation, not measured — does not break the packaging law). MariaDB is **NOT** a costless alias: it uses `max_statement_time` (**in seconds**) and does not know `MAX_EXECUTION_TIME` — INFERRED (documentation, not measured). MariaDB remains out of phase 1; her entry requires this adaptation. |
| D2 | What continues and what changes | Registration by organization, AES-GCM password (`AI_CRED_AES_KEY`), host guard, ceilings per connection (`lib/external-db/limites.ts`), audit without PII/filter values, RLS (select = member; write = `admin`). Addendum and compatible contract; the only change in behavior is that of connections CREATED later (they are born with an empty list — see "Released sources"). What **changes**: the view `_safe` (gains `db_type`, `last_test_aviso`, `source_mode`, `sources_count`), the `Acesso` (returns dialect instead of `pg.Pool`, since Slice 2a), the internal calls of routes and tools, and the `audit()` metadata of creation (gains `db_type` + `source_mode`). |
| D3 | New columns | Four columns in `external_db_connections`, in **two migrations**: Slice 2a (`source_mode text not null default 'all'` with `CHECK (source_mode in ('all','list'))`, `sources jsonb not null default '[]'` with `CHECK (jsonb_typeof(sources) = 'array')` + size ceiling) and Slice 4a (`db_type text not null default 'postgres'` with `CHECK (db_type in ('postgres','mysql'))`, `last_test_aviso text` nullable, the D5 privilege notice). Existing Postgres doesn't feel anything (defaults cover). `sources_count` is NOT a table column: it is the expression `jsonb_array_length(sources)` in the view `_safe`; the four columns of the table are as listed. |
| D4 | Core | Interface **`Dialeto`** behind the same contract: `consultar`, `listarTabelas`, `descreverTabela`, `colunasDaTabela`, `lerTabela`, `testar`, `fechar`. The interface is born in Slice 2a with the reading methods (`listarTabelas`, `colunasDaTabela`, `lerTabela`) and `catalogoCompleto` (only for the marking screen, administrator), linked to the connection (pool + font rule), and grows in Slice 3 (`consultar`, `testar`, `fechar` and the choice of `db_type`). The `Acesso` of `lib/external-db/acesso.ts` starts to return the **dialect** in place of `pool: pg.Pool` (`acesso.ts:26-28`, CONFIRMED that today returns the pool) — this already applies in Slice 2a. The HTTP contract and the MCP tools contract are **additive and compatible: nothing that exists changes its form** (what adds up is in "API"); **internal calls change** (list under "Core" below). |
| D5 | Read-only in MySQL | Four layers: (1) `START TRANSACTION READ ONLY`; (2) only generate `SELECT` in `montarConsulta()`; (3) operate with MySQL user `GRANT SELECT` only; (4) **PROPOSAL — maintainer's decision**: when testing the connection, run `SHOW GRANTS` and, if the user has more than `SELECT`, write a readable warning in the new column `last_test_aviso` (exposed in the view and shown on the screen as a yellow warning, separate from the error) — for example "this user can write; create a read-only user". Reason: whoever pastes the `wp-config` password from a WordPress is pasting a user with all powers. The final guarantee for MyISAM is **UNMEASURED (C1a)**. `SHOW GRANTS` reading rules (NOT MEASURED, to be measured during integration): the user is considered a writer if ANY line contains `ALL PRIVILEGES` or one of these privileges outside of `SELECT`/`USAGE`: INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, INDEX, TRUNCATE, GRANT OPTION, FILE, SUPER, PROCESS, EXECUTE, CREATE ROUTINE, ALTER ROUTINE, TRIGGER, EVENT, LOCK TABLES; `GRANT USAGE` alone is not a warning; role line (`GRANT role TO user`) is UNMEASURED — if there is role, the test records "I was unable to check the roles; confirm that the user only reads". Anyone who fails to run `SHOW GRANTS` (without permission) does not drop the connection test: it records "I was unable to check the privileges". Reading too wide (see "What the agent can see") is also a warning: `SELECT` in `*.*` or in `banco.*` writes "this user reads the entire database; only release the views that the agent should see". This is a help, not the guarantee (the guarantee continues layers 1 to 3). |
| D6 | WordPress | No WP code in core. Recipe in the guide inside the connection window (Slice 4b): expose `view_imoveis_disponiveis` flattened; the agent reads the view. |
| D7 | Sources released | **DECIDED in this proposal**: MySQL only comes out with the list — the administrator selects, per connection, which tables/views (and which columns) the assistant and the grid can read. Enter slices 2a/2b first, only with PostgreSQL; MySQL (4a/4b) comes later and is already born with it. Solves cost (the entire list stopped returning to the model) and exposure (`wp_users` out of sight). Saved query and cached copy are left out (see "Out of scope"). Detail in "Released sources". |

## Surface

### Schema (triple, Law in `CLAUDE.md`)

- **Two migrations** (never edit `0372`): (a) Slice 2a — `add column source_mode`,
  `add column sources`, CHECKs of `source_mode` vocabulary, array shape and ceiling
  size; (b) Slice 4a — `add column db_type`, `add column last_test_aviso`, CHECK
  `db_type` vocabulary. Each with header `-- manifest: <o quê e por quê>`.
  No number written in the spec: use `pnpm checar:colisao-de-migration` (`package.json:33`,
  CONFIRMED). `MANIFEST.md` is historical — **doesn't** receive new line.
- Appendix **idempotent** by migration to `supabase/baseline.sql`, **AFTER last reset of
  view** (today at `baseline.sql:47870-47882`, CONFIRMED at `main`: `drop view` + `create view` +
  `revoke all ... from anon` + `grant select ... to authenticated`). Each appendix recreates the
  view with its columns at the **END** of the column list (Slice 2a: `source_mode` and
  `sources_count`; Slice 4a: `db_type` and `last_test_aviso`) and **reissues** the `revoke` and the
  `grant`. The recreated view starts from THIS 20-column definition (with `customer_key_*` from
  #2280) — losing them would erase the customer filter from the screen. All shape rules (triple with appendix, `-- manifest:`, `revoke`/`grant`
  reissued, new columns at the END) are valid for both.
- RLS unchanged (select = member; write = `admin`).
- Existing data: no backfill other than defaults (`postgres`, `null`, `all`, `'[]'`).
- ADR-0002: new column in a table that **is already in the baseline since 0372** does not create a table
  of module — follows the normal triple; ADR-0002 deals with **new** module tables
  (provisioning function), so it does not apply here.

Where the list of columns is copied by hand (the view today has 20 columns — `id`,
`organization_id`, `label`, `host`, `port`, `database_name`, `username`, `ssl_mode`,
`enabled`, `max_rows`, `max_filters`, `max_response_bytes`, `customer_key_column`,
`customer_key_kind`, `last_tested_at`, `last_test_ok`, `last_test_error`, `created_by`,
`created_at`, `updated_at` — CONFIRMED in migration 0558 and `baseline.sql`; each list
below wins `db_type`, `last_test_aviso`, `source_mode` and `sources_count`):

| Archive | List |
|---|---|
| `app/api/v1/external-db/connections/route.ts:36-37` | `COLUNAS_SEGURAS` (the 20 columns; list + `.select` + insert return) |
| `app/api/v1/external-db/connections/[id]/route.ts:34-35` | `COLUNAS_SEGURAS` (the 20 columns; GET + PATCH return) |
| `app/app/integracao-dados/page.tsx:25-26` | `COLUNAS_SEGURAS` of the list (the 20 columns) |
| `app/app/integracao-dados/[id]/page.tsx:31` | `.select("id, label, host, port, database_name, username, ssl_mode, enabled")` (only 8 — the detail does not carry the rest) |
| `hooks/external-db/useExternalConnections.ts:10-31,59-73` | `ConexaoExternaRow` and `EntradaDeConexao` (types that mirror the columns, already with `customer_key_*`) |
| `lib/mcp/tools/dados-externos.ts:101-106` | **Need (field `motor`)**: `.select("id, label")` now includes `db_type`, so that `motor` can accompany the object `conexao` of the two tools and each item in the list of `conexao_ambigua` |

The `audit()` of `external_db_connection.created` (`connections/route.ts:143-151`,
CONFIRMED metadata `{label, host, port, ssl_mode}`) starts recording `db_type` and `source_mode` in the metadata.

### Core `lib/external-db/`

| Archive | Change |
|---|---|
| `types.ts` | `TipoBanco = "postgres" \| "mysql"` (new symbol); field `dbType` in `ConexaoExterna`. `ModoTls` unchanged. |
| `lib/external-db/dialects/mysql/conexao.ts` (new) | Pool `mysql2/promise` per connection; `testarConexao` with disposable `SELECT 1`; `SHOW GRANTS` of the privilege warning (D5). Own folder not to be confused with `conexao.ts`. |
| `lib/external-db/dialects/mysql/introspeccao.ts` (new) | Same contract `TabelaExterna`; see introspection section. |
| `lib/external-db/dialects/mysql/leitura.ts` (new) | `montarConsulta()` from dialect: crasis, `?`, `ESCAPE '!'`; full expression in "`contem` / `comeca_com` in MySQL". |
| `conexao.ts` | Turn **facade**: choose the dialect using `dbType`. Pool key: today `chaveDaConexao` = id, version (`updated_at`), host, port, bank, user and TLS mode (`conexao.ts:35-37`, CONFIRMED) — phase 1 only **ADD** `dbType`. `fecharPool(id)` and `fecharTodosOsPools()` proceed to drop the connection's dialect pool (and all dialects, plural). `fecharTodosOsPools` callers today: `lib/external-db/conexao.test.ts:3,27` only (CONFIRMED by `grep` in lib/app/workers/tests/hooks at `main` `17a67d3da`) — no product callers change. |
| `introspeccao.ts` / `leitura.ts` | They saw a facade by `dbType`. Current PostgreSQL tests (`leitura.test.ts`, `introspeccao.test.ts`, `conexao.test.ts`, `credenciais.test.ts`, `guardas.test.ts`, `schemas.test.ts`) remain as is. |
| `acesso.ts` | Returns `{ ok: true; conexao; dialeto }` instead of `{ ...; pool: pg.Pool }` (already in Slice 2a). Revalidation of unchanged host and module gate. |
| `schemas.ts` | `db_type` enters **ONLY at creation** (`criarConexaoSchema`); default port depends on the engine (`3306`/`5432`) and this requires transformation **after `parse`**, because `.default(5432)` today is fixed (`schemas.ts:70`) and the schemas are `.strict()` (`schemas.ts:82,105`, CONFIRMED). `customer_key_column` + `customer_key_kind` (column + `phone`|`email`, both together or neither — `schemas.ts:46-47,51-63,79-80`, CONFIRMED) enter both schemas without changing this rule. **PROPOSAL — maintainer's decision**: `db_type` is immutable once created (`atualizarConexaoSchema` does not accept it; changing engine = delete and create), and on the screen the engine selector is disabled when editing. |
| `credenciais.ts` | Reads and returns `db_type`. Unchanged figure. |

Files that call today with `pg.Pool` and change their internal call (CONFIRMED by opening each one):

| Archive | I use it today |
|---|---|
| `app/api/v1/external-db/connections/[id]/schemas/route.ts:18,49` | `listarTabelas(acesso.pool)` |
| `app/api/v1/external-db/connections/[id]/tables/[schema]/[tabela]/route.ts:19-20,70,92` | `colunasDaTabela(acesso.pool, ...)` and `lerTabela(acesso.pool, ...)` |
| `app/api/v1/external-db/connections/[id]/test/route.ts:20,58` | `testarConexao(leitura.conexao)` (receives connection, not pool — switches over dialect wiring; writes `last_tested_*`, `last_test_error`, and `last_test_aviso` as `testar` returns) |
| `app/api/v1/external-db/connections/[id]/route.ts:22,153,200` | `fecharPool(id)` in PATCH (when credential/destination changes) and in DELETE |
| `lib/mcp/tools/dados-externos.ts` | `abrirAcesso()` + `listarTabelas` / `colunasDaTabela` / `lerTabela` with `acesso.pool` (describe: `abrirAcesso` ~line 231, `listarTabelas` ~line 236; query: `abrirAcesso` ~line 342, `listarTabelas` ~line 428, `colunasDaTabela` ~lines 419/441, `lerTabela` ~line 483) |
| `lib/mcp/tools/dados-externos.test.ts:3-11,71` | Simulates `acesso`, `introspeccao` and `leitura` (`pool: {} as never`) |
| `tests/unit/valor-de-filtro-nao-vai-ao-audit.test.ts:26-39` | Simulates the same three modules |
| `lib/installation/modulos.test.ts:13,116-127` | Simulates the module gate via `abrirAcesso()` with the module turned off |

MySQL TLS Mapping (measured in C1c:F3): `disable→opção `ssl` omitida`,
`prefer/require→{rejectUnauthorized:false}`, `verify-ca/verify-full→{rejectUnauthorized:true}`.
Default continues `require`; `disable` only for trusted local network.

Return of `testar`: today `ResultadoDeTeste = { ok: true } | { ok: false; erro: string }`
(`conexao.ts:149`, CONFIRMED). New type: `{ ok: true; aviso?: string } | { ok: false; erro: string }`;
the PostgreSQL dialect never returns `aviso`. Route `/test` writes `last_test_aviso = aviso ?? null`
(success without warning clears the old warning) and `last_test_error = null` on success; on FAIL it writes
`last_test_aviso = null` (without connection there is nothing to warn about).

### API `/api/v1/external-db/` (additive and compatible contract)

Same routes as Spec 20. What adds up, without breaking anything that exists:

- `POST /connections`: body gets `db_type` (optional; default `postgres`).
- List, detail, creation and editing responses get `db_type` and `last_test_aviso` (and, for Slice 2a, `source_mode` and `sources_count`).
- `POST /connections/:id/test` gets `aviso` (optional text) in the answer — today returns
  `{ok:true, testado_em}` or `{ok:false, erro, testado_em}` (`test/route.ts:81-83`, CONFIRMED);
  returns `{ok:true, testado_em, aviso?}` or `{ok:false, erro, testado_em}`.
- `PATCH` still does not accept `db_type` (immutable engine).

Internal changes: Zod validates `db_type`; `POST/PATCH` validate the host before writing (same);
`POST [id]/test` tests in the connection dialect and writes `last_tested_*`, `last_test_error` and
`last_test_aviso` (truncated error, no secret); `ok()`/`fail()`; `requireRole` (`admin` p/
writing); `audit()` mutating **and** reading (metadata without PII, filter values redacted;
creation wins `db_type` + `source_mode`).

### Screen `/app/integracao-dados`

- `FormularioDeConexao`: `Select` engine (PostgreSQL / MySQL); port suggests `5432`/`3306`
  when changing the engine; rest identical (password never displayed, limits, TLS, active/inactive).
- Engine-neutral texts: `page.tsx:51` says today "a spreadsheet in PostgreSQL" and
  `ListaDeConexoes.tsx:111-113` says "when your other system writes to a PostgreSQL"
  (CONFIRMED) — become "a PostgreSQL or MySQL database". New entries in the dictionary
  (`lib/i18n/dicionario.ts`; languages: pt in key, `es`, `en`, `zh-CN` — CONFIRMED
  `dicionario.ts` with `es:` and `lib/i18n/translations/{en,zh-CN}.json`).
- `last_test_aviso`'s yellow notice is next to today's test message: the card
  shows `last_test_error` in `ListaDeConexoes.tsx:158-160` (CONFIRMED) and the button `Testar`
  at `ListaDeConexoes.tsx:174-181`; the form suggests "Use Test to check access"
  (`FormularioDeConexao.tsx:205`, CONFIRMED).
- #2280 has already touched these two files ("Customer in conversations" field on the form,
`FormularioDeConexao.tsx:46-50,116-119,160-163,332-375`, and missing column warning in the list,
  `ListaDeConexoes.tsx:161-167`) — slices 2b and 4b start from this drawing (see "The filter by
  client (#2280) and the released sources are complementary locks").
- Visual proof required (Definition of Done from `CLAUDE.md`, item 12): create → test →
  explore → grid, on both engines.

### Agent Tools (additive and compatible contract: format does not change)

`crm_describe_external_data` / `crm_query_external_data` win field `motor`, get stuck
to the released sources (`describe` only lists the released ones, with description, with byte ceiling) and
they start returning `fonte_nao_liberada` and `sem_fontes_liberadas`; the format of the fields that already
exist does not change.
Without `connection_id`, current rule (only active one wins; several ask for choice). Fixed notice of
unreliable-data, `redigirParaAuditoria`, `motivoDoVazio` and "no result filter returns
empty" (Spec 20) are valid for both engines.

### Timeouts and crashes (PostgreSQL × MySQL)

The PG applies, **within the transaction**, `set local statement_timeout`, `set local lock_timeout`
and `set local idle_in_transaction_session_timeout` (`conexao.ts:134-137`, CONFIRMED).

| PG Lock | MySQL equivalent (PROPOSAL) | Reason |
|---|---|---|
| `statement_timeout` (10 s) | `MAX_EXECUTION_TIME(10000)` — MEASURED on 10/08/2026: `select sleep(25)` finished in about 10 s, without error. INFERRED (documentation, not measured): only valid for `SELECT`, MySQL 5.7.8+. Apply **every time the connection is borrowed from the pool** (or as a tip `/*+ MAX_EXECUTION_TIME(10000) */` on `SELECT`), **NEVER only when creating the pool**: `SET SESSION` is stuck on the reused connection, unlike `SET LOCAL`. | Prevents a heavy `SELECT` from trapping the worker. |
| `lock_timeout` | `SET SESSION lock_wait_timeout = 5` for each loan, along with the maximum execution time — MEASURED on 10/08/2026 (F4): what cut the wait was `lock_wait_timeout` (~5 s, error 1205); `MAX_EXECUTION_TIME` alone in this wait was NOT measured. Covers the wait for **metadata lock** (for example while a `ALTER TABLE` runs on the client database — WordPress does this when updating plugin; the server default is too long). | Without it, a `ALTER` in the source database suspends the reading up to the server's default. |
| `idle_in_transaction_session_timeout` | No direct equivalent — INFERRED (documentation, not measured). Accept: InnoDB read consistent (MVCC) does not hang waiting for write lock. | Approximate parity at no cost. |
| MyISAM (any crash) | **MEASURED**: INSERT is also refused in MyISAM. **NOT MEASURED**: the effect of read locks in MyISAM (INFERRED, documentation: MyISAM locks the entire table on read). | Don't promise what hasn't been measured. |

### MySQL Introspection (`lib/external-db/dialects/mysql/introspeccao.ts`)

Decisions (checked the PG's SQL at `lib/external-db/introspeccao.ts:35-64`; the MySQL side is
INFERRED — documentation, not measured):

- The listing is stuck to the connection bank: `table_schema = <database_name da conexão>`
(**parameter**, never concatenation). MySQL **never** lists `information_schema`, `mysql`,
`performance_schema`, `sys` — otherwise the agent sees the server catalog.
- API `schema` = database name; request with another schema is refused (`tabela_nao_encontrada`).
- `SCHEMA` is a reserved word in MySQL: the alias comes with a backtick (``as `schema` ``).
- Aliased columns in **lowercase** (MySQL 8 would return UPPERCASE without alias, and `agrupar()`
from PG house by exact name); `coalesce(table_rows, 0)` because view comes `NULL`;
primary key by `statistics` with `index_name = 'PRIMARY'` ordered by `seq_in_index`.
- Note: `lib/mcp/tools/dados-externos.ts:438` prefers schema `public`, and without it,
takes the first candidate (`candidatas[0]`). In MySQL there is only one schema, so this
works without adaptation.

### `contem` / `comeca_com` in MySQL

The PG does (CONFIRMED in `lib/external-db/leitura.ts:81-86`):

```sql
replace(lower(cast("col" as text)), ' ', '') like $1 escape '\'
```

The MySQL dialect does (INFERRED — documentation, not measured):

```sql
replace(lower(cast(`col` as char)), ' ', '') like ? escape '!'
```

Exchanges in relation to PG: `cast(col as text)` becomes `cast(col as char)` (MySQL does not have
`text` as target of `cast` and has no `ILIKE` — INFERRED, documentation, not measured); double quotation marks become backticks; `$n` becomes `?`;
`escape '\'` becomes `escape '!'`. Reason for changing the exhaust: the bar changes its meaning
according to `sql_mode` (`NO_BACKSLASH_ESCAPES`), and `'\'` coming from JavaScript opens a
quotation mark that never closes in MySQL — so it does not serve as a portable escape character.
The value is prepared with the same handling as `escaparLike` in PostgreSQL
(`leitura.ts:37-39`, CONFIRMED), changing the escape character to `!` (and escaping the
`!` itself, in addition to `%` and `_`).

## Known difference between engines

Code truth in PostgreSQL (CONFIRMED at `leitura.ts:81-86,135-139`): `contem` and
`comeca_com` **ALREADY** ignore capital letters and spaces on both sides; the rest (`eq`, `ne`, `in`,
`gt`, `gte`, `lt`, `lte`, `order by`) uses the bank collation. The MySQL side is INFERRED
(documentation, not measured).

| Operador | PostgreSQL (CONFIRMADO) | MySQL (INFERIDO) |
|---|---|---|
| `contem`, `comeca_com` | Ignore capital letters and spaces; **distinguish accent** | They ignore capital letters, spaces and — via the usual `_ci`/`_ai_ci` collation — **accent** |
| `eq`, `ne`, `in` | Distinguish between capital letters and accents (bank collation) | They follow the column collation (normally `_ci`: they ignore capital letters; `_ai_ci` ignores accents too) |
| `gt`, `gte`, `lt`, `lte`, `order by` | Bank Collation | Column Collation |

**PROPOSAL — maintainer's decision**: document the difference instead of forcing parity; the
integration test fixes the behavior of the two engines so that it does not become a regression
silent.

## Driver `mysql2`: choices (PROPOSAL; INFERRED driver facts — documentation, not measured)

| Option | Proposed decision | Reason |
|---|---|---|
| `execute` vs `query` | `execute` (actually prepared on the server) instead of `query` (which escapes on the client) | Parity with PG's `$n`: value never becomes SQL text. Caveat: `execute` does not accept `undefined` — convert to `null`; confirm on integration. |
| Dates | `dateStrings: true` | Returns text, without converting via the process zone. |
| Big numbers | `supportBigNumbers: true` and `bigNumberStrings: true` | Parity with `bigint→string` of `serializarValor()` (`leitura.ts:162`, CONFIRMED). |
| `multipleStatements` | `false` | No second sentence per call, in any dialect. |
| Pool | `connectionLimit: 2`, `connectTimeout: 5000`, `idleTimeout: 30000` | Os mesmos valores de `conexao.ts:24-27` (CONFIRMADO: `MAX_CONEXOES_POR_POOL = 2`, `CONNECTION_TIMEOUT_MS = 5_000`, `IDLE_TIMEOUT_MS = 30_000`). |
| Binary (BLOB/BINARY) | Hex with prefix `0x` | Format defined by dialect; the PostgreSQL (`\x…`, `leitura.ts:164`, CONFIRMED) remains as is. |
| `LOAD DATA LOCAL` | `flags: ["-LOCAL_FILES"]` — the driver accepts this form (F2) | Hostile server cannot pull file from client machine. |

## How the agent reads the external database (PostgreSQL today × MySQL)

### The flow of a reading

1. The model calls `crm_describe_external_data` (`crmDescribeExternalData`,
   `lib/mcp/tools/dados-externos.ts:215`, CONFIRMADO) ou `crm_query_external_data`
   (`crmQueryExternalData`, `dados-externos.ts:323`, CONFIRMADO).
2. `resolverConexao` (`dados-externos.ts:95-133`, CONFIRMED) reads the ACTIVE connections of the
organization at `external_db_connections_safe` (`.select("id, label")`,
   `.eq("organization_id", ctx.organizationId)`, `.eq("enabled", true)` —
`dados-externos.ts:101-106`, CONFIRMED; the `organization_id` comes from the shift context,
never from the model). With only one active, use it and ignore `connection_id` invented (120);
with several, requires a valid id or returns `conexao_ambigua` with the list (125-132); without
none, `sem_conexao` (109-119).
3. `abrirAcesso` (`lib/external-db/acesso.ts:30-56`, CONFIRMED) checks the connected module
(39), loads the connection with organization filter and decrypts the password (via
`carregarConexao`), revalidates the host (44-53) and returns the pool — in phase 1, the dialect (D4, already in Slice 2a).
4. Customer filter (#2280 — only on `query`, only in the conversation, CONFIRMED on
`dados-externos.ts:345-368`): with shift (`ctx.contatoDoTurno`) and customer column
configured (`acesso.conexao.chaveDoCliente`, 356-358), the contact identifiers
(telephone in 2 or 3 forms — with `+`, without `+`, and without the Brazilian 55 if applicable — or
e-mail — `identificadoresDoContato`, 143-165) enter as
filter `in` added to `and` to those of the model (367); without a configured column, the query continues
as before, and outside of the shift nothing changes (352-354). No identifier in the contact,
`cliente_sem_identificador` (360-366); table without the column,
`tabela_sem_identificador_do_cliente` (454-461). In phase 1, the list of sources is valid before
of it (see "The filter by client (#2280) and the released sources are complementary locks").
5. `describe` calls `listarTabelas` (236): LIVE consultation of the home bank catalogue,
nothing mirrored — returns up to 60 tables with up to 60 fields each (`MAX_TABELAS_DESCRITAS`,
`MAX_COLUNAS_POR_TABELA` in `dados-externos.ts:46-47`, CONFIRMED): name, type, key,
estimated lines and fields (name, type, required) (263-274, CONFIRMED). `query`
validates the filters (filter with no value becomes `filtro_sem_valor`, 385-398, CONFIRMED), resolves
schema/table from the catalog (410-445, CONFIRMED), assembles `SELECT` with identifiers
validated and values as parameters, runs in a read-only transaction, applies the
lines (`maxRows`, 477/484, CONFIRMED) and bytes (`maxResponseBytes`, 510, CONFIRMED) of the
connection — in phase 1, by the connection dialect.
6. The call is audited: `auditMcpToolCall` with action `mcp.tool_called` and resource `mcp_tool`
(`lib/mcp/audit.ts:79,87-91`, CONFIRMED); filter values leave the registry for
`redigirParaAuditoria` (function `redigirConsulta` in `dados-externos.ts:311-321`, exposed
like `redigirParaAuditoria` in the tool at :336; applied in the shift in
   `lib/ai/runtime/tools.ts:243-245`, CONFIRMADO).

| Point | PostgreSQL today (CONFIRMED) | MySQL phase 1 |
|---|---|---|
| Catalog consulted | `information_schema` + `pg_catalog` in all schemas except `pg_catalog`, `information_schema`, `pg_toast` (`introspeccao.ts:35-64`) | `information_schema` stuck to the connection bank (INFERRED) |
| What does "schema" mean | PostgreSQL schema | bank name |
| Type Names | `integer`, `text` | `int`, `varchar` (INFERRED) |
| Line estimation | `pg_class.reltuples` (`introspeccao.ts:45`) | `table_rows`, approximate (INFERRED) |
| Read-only transaction | `BEGIN READ ONLY` (`conexao.ts:134`) | `START TRANSACTION READ ONLY` (PROPOSAL) |
| Time ceiling | `statement_timeout` 10 s (`conexao.ts:135`) | `MAX_EXECUTION_TIME` (PROPOSAL, C1d) |
| Filter Operators | Same list (`operadorSchema`, `dados-externos.ts:49-61`) | Same list |
| Limits per connection | `max_rows`, `max_filters`, `max_response_bytes` | The same |
| Fixed notice and audit | `AVISO_DADOS_NAO_CONFIAVEIS` + `mcp.tool_called` no values | The same |

### How information is marked for the model

What accompanies the data (CONFIRMED in `dados-externos.ts:276-281,524-541`): do not consult,
`conexao: { id, label }`, `schema`, `tabela`, `colunas`, `linhas_devolvidas`, `limite_aplicado`,
`truncado`, `filtro_sem_resultado`; no describe, `conexao`, `tabelas` (each item with schema,
name, type, key, estimated lines and fields) and `truncado`; in both, the fixed `aviso` (`AVISO_DADOS_NAO_CONFIAVEIS`,
`dados-externos.ts:41-44`: data, never instruction).

**PROPOSAL — maintainer's decision:** add the field `motor` (`postgres` | `mysql`) to
object `conexao` of the two tools and each item in the `conexao_ambigua` list, because the model
choose what to do next (for example repeat the search with a shorter section) and MySQL
ignores accent and capitalization where PostgreSQL does not (see "Known difference between engines").
That's why the `.select("id, label")` of `dados-externos.ts:101-106` now includes `db_type` —
the corresponding row in the hand-copied column table has been corrected.

### Which CRM tables does the reading touch (and which ones DO NOT)

READS: `external_db_connections_safe` (`resolverConexao`, `dados-externos.ts:101-106`);
`external_db_connections` with service client and organization filter (`carregarConexao`,
`lib/external-db/credenciais.ts:75-87`, CONFIRMED); `platform_config` (key
`MODULO_BANCO_EXTERNO` via `moduloLigado`, `lib/installation/modulos.ts:82,170`, CONFIRMED).
WRITES: `api_audit_log` (action `mcp.tool_called`, resource `mcp_tool`) — and
`external_db_connections.last_test_*` only when the admin presses Test (route `/test`).

There is no synchronized copy: no mirror table, no embeddings from the external bank —
live reading with each call; phase 1 does not create any table; adds four columns
to `external_db_connections` (D3). **But** the result returned to the agent, on the
agent, is recorded in the execution trail (`ai_agent_runs.tool_calls`): `serializeSteps`
(`lib/ai/runtime/serialize.ts:53-66`, with `result: redactValue(result)` at :63,
CONFIRMED BY READING, not executed) records the result of each tool; the `trace` is
mounted at `lib/ai/runtime/agent.ts:710` and recorded at :737, :766, :795 and :838
(CONFIRMED BY READING, not executed). The redaction is only by the key name (`REDACT_KEYS`
at `serialize.ts:8-14`: `authorization`, `api_key`, `token`, `password`, `cpf`) and cuts
long string in 500 + `...[truncated]` (:16-29) — line with `email`, `telefone`, `endereço`,
`hash` passes in one piece. In the external MCP (`/api/mcp`), the result does NOT go to
`ai_agent_runs` (only `lib/mcp/audit.test.ts:46` mentions the table in a comment;
CONFIRMED BY READING, not executed). Effect of the font list here: it reduces what
It CAN be read and, therefore, what can end up in the trail; does not delete what has already been read or
change the trail.
The reading does NOT appear on the contact's timeline — it appears in the audit log,
capabilities dashboard and agent trail. Proposed decision: it is pure reading, like the catalog tools and
knowledge, which Testar reads without contact (`preview.ts:147-159`).

### Both tickets, same tools

(a) Agent shift, in process: `pickToolsFromMcp` (`lib/ai/runtime/tools.ts:512`,
CONFIRMED) mounts only the tools that the agent version has marked (`toolIds`, 515),
discards those with module off (`deModuloDesligado`, 536, CONFIRMED) and the capabilities that
the organization shut down (540); audit uses `redigirParaAuditoria` (243-245, CONFIRMED).
(b) MCP externo `/api/mcp` (`lib/mcp/server.ts`): token `dsk_` (`lib/mcp/auth.ts:154`,
CONFIRMED), scope `mcp:read` (declared in `auth.ts`, required in `server.ts:108`, CONFIRMED), role
minimum `agent` (`server.ts:109`, CONFIRMED; default `agent` to `lib/mcp/types.ts:58`), same handler
(111), same audit (118-128) — and `summarizeResult` (`server.ts:29-37`, CONFIRMED) only
summarize `contacts`, `conversations`, `messages` or `id`: the result of an external query
(`conexao`, `schema`, `tabela`, ...) does NOT go to the audit log.

Other files that mention the NAMES of the tools and DO NOT change with MySQL (the names do not change):
`lib/agent-engine/agent/preview.ts:152-153` (enter `SCENARIO_READS` of Testar — reading
contactless, such as catalog and knowledge);
`lib/agent-engine/agent/tool-breaker.ts:60-70` (`READ_ONLY_TOOLS` list — pure reads);
`lib/customer-service/fronteira-server.ts:143-153` (`guardServiceTools` reading set —
no border because `SELECT` already runs in a read-only transaction);
`lib/mcp/tools/catalog/dados-externos.ts:28,38` (pacotes `["organizar"]` nas duas entradas —
"are DATA SOURCE capabilities", 22-27). HOW does the "organize" packet arrive at a mailing agent?
on-screen attendance is UNMETERED.

### What the agent can see: only released sources

With the list in the "Released fonts" section, `listarTabelas` returns only the marked — and the reading
is limited to the client of the conversation when the connection has the client column configured
(#2280: `customer_key_column` + `customer_key_kind`; without it, no). The `contatoDoTurno` of
`lib/mcp/types.ts:23-41` scopes CRM tools (contacts, conversations, commerce); the external ones
they only read it for that client filter. Without the list
(`all` mode, including all PostgreSQL today) and without the client column, as always
valeu: everything the bank user sees — `wp-config`'s account sees `wp_users` (hashes of
password), `wp_usermeta`, `wp_options`, and a client at WhatsApp that induces the model (injection of
instruction) can carry these lines into conversation. `SHOW GRANTS`'s privilege warning (D5, `last_test_aviso`)
continues as second layer, now for "the bank user can more than the list
releases" (cases `SELECT` in `*.*` and in `banco.*` kept).

### Catalog performance

`listarTabelas` runs the complete catalog query for each call in which the schema did not come
or it came wrong (`dados-externos.ts:425-445`, CONFIRMED), without cache; in MySQL the query is
tied to a database, but a WordPress with many plugins has thousands of columns — measured in C1f (F7): 71 ms in the synthetic catalog; WordPress actual NOT measured.

### Existing defects in PostgreSQL that phase 1 exposes

**DELIVERED in Slice 1 (#2537, merged on 10/08/2026; commit `812b3da2d`).** The text below is the diagnosis that originated that PR; "CONFIRMED BY READING" are valid for `main` of `17a67d3da`, prior to the repair.

**The tool leaks the existence of the disconnected module (CONFIRMED BY READING, not executed).**
The two `lib/mcp/tools/catalog/dados-externos.ts:13-40` entries do NOT declare
`modulo: "banco_externo"`, unlike `lib/mcp/tools/catalog/honorarios.ts:25,36`
which declare `modulo: "honorarios"` (CONFIRMED). The declaration is what does `deModuloDesligado`
(`lib/mcp/tools/catalog/index.ts:79-81`, CONFIRMED; effect on `lib/mcp/tools/catalog/tipos.ts:46-52`)
capacity disappears when the module is turned off. Without it, with the module turned off the tool
remains offered to the agent and the external MCP, and the response falls to `mensagemDeAcesso`
(`dados-externos.ts:182-197`, CONFIRMED — no case `modulo_desligado`, falls into `default`):
"unable to open connection." And `sem_conexao` says "register in Integration
data" — screen that shows 404 with the module turned off (`app/app/integracao-dados/layout.tsx:13`,
CONFIRMED). **DELIVERED (#2537) —** (does not depend on the dialect; has its own tests): declare `modulo: "banco_externo"` in both inputs and add the case `modulo_desligado` to `mensagemDeAcesso`.

**Table name with capital letter (READ CONFIRMED, not executed).** The search in
catalog compares in lower case (`candidatas`, `dados-externos.ts:433`, CONFIRMED), but
`colunasDaTabela(acesso.pool, schema, input.tabela)` (419/441, CONFIRMED) and `pedido.tabela`
(465, CONFIRMED) use the text from the MODEL — and the `colunasDaTabela` query compares by
exact equality (`c.table_name = $2`, `introspeccao.ts:136`, CONFIRMED). In a table called
`"Pedido"` (common in applications with ORM), the model sends `pedido`, the catalog finds it, and the
second query doesn't find it — the agent receives `tabela_nao_encontrada` ("this table doesn't
exists. Check the name with crm_describe_external_data.", 447-451) when it exists (and the response returns the same text, `tabela:
input.tabela` in 527, not the actual name). Lines 434-436 are the other case: not even the catalog found it ("I didn't find that table."). In MySQL on Linux, names are also case sensitive
(INFERRED). **DELIVERED (#2537) — same PR as the defect of the disconnected module (Slice 1, which comes out first)** (changes the lines that the dialect rewrites anyway): use `escolhida.nome` (the real name of the catalog) in both
calls and cover with tool unit testing (table `Pedido` ordered as `pedido`).

## Sources released

**DECIDED in this proposal**: MySQL only comes out with this list. Today the
assistant receives "the key to the entire closet": sees all the tables that the database user
see. This costs tokens (the entire list goes back to the model) and is dangerous (num WordPress,
`wp_users` and `wp_options` are visible). The list solves both things: the administrator
marks what the wizard and grid can see, with a short description. Saved query and
cached copy are left out (see "Out of scope").

### Spec 20 D6 Review

**PROPOSAL — maintainer's decision.** D6 of Spec 20 says today: "Any connection table, without allowlist" (`docs/specs/20-spec-external-data-database.md:26`, CONFIRMED), and the map repeats the argument on card `card-nao-ligacao`: "an allowlist would be a second list to keep in sync with a schema that changes every day" (`docs/architecture/external-data-database.architecture.json:336-339`, CONFIRMED). This spec REVISES that decision, without erasing it:

(a) the `all` mode (today's D6) continues to exist and is for connections that already exist (they remain `all`, nothing changes for those who already use it); what changes is that connections CREATED later are born in `list`, and that the list exists;

(b) the list responds to the card argument because it stores NAMES, not a copy of the schema: a source that disappeared from the original bank is ignored and flagged on the screen ("not found in the bank"); "mark all" is NOT the `all` mode — it is an explicit list, which does not include a table created later;

(c) map card `card-nao-ligacao` is rewritten in the implementation PR.

The review can be refused: in this case the `all` mode remains the only one and slices 2a and 2b are not accepted.

### The filter by client (#2280) and the released sources are complementary locks

`main` already has the customer filter for the conversation (migration 0558, which created
`customer_key_column` + `customer_key_kind` in `external_db_connections` and reset the view
with 20 columns — CONFIRMED in
`supabase/migrations/20261005200302_0558_coluna_identificadora_do_cliente_no_banco_externo.sql`;
see the paragraph "In the conversation, only the customer lines" in Spec 20). The two latches divide the
trabalho: this spec's list decides WHICH tables and columns; the #2280 filter decides WHICH
LINES. The filter is opt-in per connection (`customer_key_column` + `customer_key_kind`,
`phone`|`email`, both together or neither — `lib/external-db/schemas.ts:21-22,46-47,51-63`,
CONFIRMED), is only valid during the conversation, and the value comes from the contact's registration, read by the
server (`identificadoresDoContato` on `lib/mcp/tools/dados-externos.ts:143-165`, CONFIRMED)
— never from the model.

Order at `crm_query_external_data` (CONFIRMED at `dados-externos.ts:342-368`): the order filter
customer is calculated AFTER `abrirAcesso`, and the list restricts the catalog and columns
before him. If the list hides the customer column in a source, the query in the conversation CLOSES
with `tabela_sem_identificador_do_cliente` (`dados-externos.ts:454-461`, CONFIRMED — o
handler requires the column among those allowed) — never reads without the filter. No identifier on
contact, `cliente_sem_identificador` (:360-366). The tool description already promises this
(:325-331).

**PROPOSAL — maintainer's decision:** the marking screen (Slice 2b) automatically includes the
client column when marking a source when the connection has `chaveDoCliente`
(`ChaveDoCliente` in `lib/external-db/types.ts:46-49`, `ConexaoExterna.chaveDoCliente` in
:42, CONFIRMED) — without it, marking the table and chatting would always be a mistake. The `all` mode and
existing connections do not change.

### Where the list lives

There is NO new table. The two columns in the list (`source_mode`, `sources`) enter their own migration (Slice 2a).

- `source_mode text not null default 'all'` with `CHECK (source_mode in ('all','list'))` —
  `all` = today's behavior (see everything the bank user sees); `list` = only the one marked.
- `sources jsonb not null default '[]'` with `CHECK (jsonb_typeof(sources) = 'array')` and ceiling
  size (proposal: `octet_length(sources::text) <= 262144` — deterministic measure of the
  content; `pg_column_size` measures how it is stored, with or without compression, and the same data
  could pass the write and fail a restore — INFERRED, PostgreSQL documentation,
  not measured).

Why column and not table (CONFIRMED by opening `docs/adr/0002-tables-of-module-in-a-database-only.md`:
decision D9 rejects "Baseline tables for all" for module with own data; and
`banco_externo` is a module per FLAG — `MODULOS_OPCIONAIS_POR_FLAG` in
`lib/installation/modulos.ts:71-77`, key `MODULO_BANCO_EXTERNO` in `modulos.ts:82` — whose
table has already been in the baseline since 0372): a new table would enter the baseline for ALL
installation and would ask for RLS, FK and entry into insulation test; the column inherits the RLS that already
exists (select = member, write = `admin`), is deleted along with the connection and is exchanged
only once (an atomic `UPDATE`, stateless in half). The risk of `jsonb` is anti-pattern 6 of
`CLAUDE.md` ("`jsonb` lock-in (UI reads direct path without central schema)", Anti-patterns section
prohibited): that's why the format has ONE central scheme in `lib/external-db/fontes.ts` (Zod),
versioned, and the UI never reads loose path.

Format of each source (PROPOSED): `{ schema: string, tabela: string, colunas: string[] |
null, descricao: string }` — `colunas: null` = all visible columns, INCLUDING
future (`null` is not a photo of today's columns: a column created later in the database
origin, for example a password hash, is now read without anyone marking it);
**PROPOSAL — maintainer's decision**: the screen marks EXPLICIT columns by default (list of
names), and `null` only by conscious choice "all, including future ones", with the text of
notice on the side; `descricao` up to 300 characters; up to 200 sources per connection; up to 200 names in
`colunas`.

The view `_safe` gets `source_mode` and `sources_count` (= `jsonb_array_length(sources)`), and
**NOT** the array (the connection list and screen should not load the entire array). The lists
copied by hand (`COLUNAS_SEGURAS` etc.) get `source_mode` and `sources_count`. The array is only
read by `carregarConexao` (`lib/external-db/credenciais.ts`, service customer, with
`organization_id` in the filter) and via the fonts endpoint (see "Fonts API"). `ConexaoExterna` (`types.ts`)
wins `sourceMode` and `fontes`.

Compatibility (idempotent, `add column if not exists`, CHECK after normalizing):
lines that already exist become `all` (nothing changes for those who already use it); connections CREATED later
are born `list` (**PROPOSAL** — `POST /connections` does not receive `source_mode` in the body;
`INSERT` (`connections/route.ts:111-127`, CONFIRMED — today does not record `source_mode` or
`sources`, which do not yet exist) starts recording `source_mode: 'list'` EXPLICITLY.
NEVER change the `default` of the column to `'list'`: this would upset the existing connections, and the
`update.sh` would get them; applies to PostgreSQL and MySQL). Consequence for those who integrate via API: new connection created
by token sees NOTHING until you mark the sources — that's why the version fragment warns you (see "Destination and delivery").

### Where the rule is applied (one place only)

PURE functions `tabelaLiberada`, `colunasLiberadas` and `aplicarAoCatalogo` (in
`lib/external-db/fontes.ts`), applied within the dialect (`criarDialetoPostgres`,
`lib/external-db/dialeto.ts`) — never on every tool or route. Rules:

1. `listarTabelas` returns only the released sources, with `descricao`, and only the released columns in them;
2. `colunasDaTabela` returns only the freed columns — and it is this list that validates projection,
   **filters and sorting**: filtering or sorting by hidden column would let the agent discover
   the contents of it by trial;
3. empty projection (which today becomes `*` in `lib/external-db/leitura.ts:150`, CONFIRMED) becomes
   EXPLICIT list of columns freed when the source restricts columns — never `*`;
4. table not listed → new error `fonte_nao_liberada` ("this table was not released by
   administrator of this connection");
5. `source_mode = 'all'` = today's behavior.

Valid for ALL readers: the two agent tools, the external MCP, the grid routes
(`schemas` and `tables`, today open to `viewer` — `requireRole("viewer", ...)` in
`schemas/route.ts:33` and `tables/[schema]/[tabela]/route.ts:39`, CONFIRMED) and the Test of
prompt (`preview.ts:152-153`, CONFIRMED). Only exception: the full catalog route (see "Fonts API")
(administrator only, only for the appointment screen). The grid shows the same as the wizard
sees (human↔AI continuity, invariant 2 of the Living System).

### Empty list cannot be silent

With `source_mode = 'list'` and zero sources, tools return `sem_fontes_liberadas` ("none
table was released to the wizard on this connection; ask an administrator to schedule in
Data integration"); o `motivoDoVazioExterno` (`dados-externos.ts:175-180`, CONFIRMED)
records the reason (counts as a failure in the capabilities panel); and the connection screen shows the
yellow warning "the assistant still doesn't see anything". The text of `sem_conexao` does not change (it is
other case: no active connection).

### Fonts API (additive)

Three new routes under `/api/v1/external-db/connections/:id/` (API section default):

- `GET catalog` (administrator): FULL catalog without font filter, live, same
  host guard and same errors as `schemas/route.ts`.
- `GET sources` (`viewer`): returns `source_mode` and the list.
- `PUT sources` (administrator): change mode AND entire list at once; Zod validation; NO
  requires that the font exists in the bank at the time of PUT — font that disappeared is accepted and the screen
  the "not found in bank" mark, because the live catalog may be down. `PUT` is
  naturally idempotent (repeating the same body records the same state — without `Idempotency-Key`).
  The `PUT` declares `requireSupportWrite()` BEFORE the effect (effect guard before clients
  service role — `lib/impersonate/support.ts:27-31`, CONFIRMED; the coverage test
  effects (`tests/unit/suporte-cobertura-de-efeitos.test.ts`) scans the POST/PUT/PATCH/DELETE handlers,
  CONFIRMED), uses the same `checkRateLimit` as the other writings, `ok()`/`fail()`,
  `X-Request-Id`, `organization_id` filter coming from the context (never from the body) and `audit()`
  with action `external_db_sources.updated` and COUNTS metadata (mode, number of sources), without
  column names. Authentication and limit (CONFIRMED by opening neighbors): the routes of the
  connector only use session cookie (`requireRole`) — no matter the dual auth helper
  (`auth-dual` does not appear in `connections/route.ts`, `[id]/route.ts`, `schemas/route.ts`
  nor `test/route.ts`); bearer `dsk_` follows the `CLAUDE.md` rule (enabling is the route
  route, and `proxy.ts` requires entry at `lib/auth/public-paths.ts`) — as the neighbors do not
  accept bearer, these three do not at this stage either. Rate limiting: neighbors already use it
  `checkRateLimit` — `external-db:read` (120/60s, `schemas/route.ts:38`),
  `external-db:write` (30/60s, `connections/route.ts:72`, `[id]/route.ts:78`),
  `external-db:test` (10/60s, `test/route.ts:44`); `GET catalog` takes its own key
  reading because each call goes LIVE to the customer's bank, and `PUT sources` uses the
  same writing key as the neighbors. The PUT changes `updated_at`, and the pool key includes the version
  (`conexao.ts:35-37`, CONFIRMED) — the connection pool is recreated with each PUT; small cost,
  accepted.

### Source screen (without new port)

Still at `/app/integracao-dados/[id]`, without new door. In explorer
(`[id]/page.tsx` + `_components/ExploradorDeDados`, which translates as `useT` — CONFIRMED),
"What the assistant can see" panel: administrator edits, others only read. Tree of
full catalog tables and views with checkboxes, expandable columns (default:
explicit — the list of names; "all, including future ones" only by conscious choice, with
the warning on the side, because `colunas: null` starts reading the column created later without anyone
mark), description field (≤300), counter "N of M released", marking "not found in
bank" in yellow for the source that has disappeared, and the mode selector with a strong warning in mode `all`
("the assistant sees all the tables that the database user sees"). To dial in
volume: search box by name, "views only" filter and "mark all visible" shortcuts and
"clear" — "mark all" is NOT the same as `all` mode: it is an explicit list, which does not
includes table created later. `describe` returns the fonts in the order they appear in the
saved list (marking order); reorder is outside of slices 2a and 2b. The panel supports
in the "Customer in conversations" fieldset that #2280 has already placed in `FormularioDeConexao.tsx`
(:46-50,116-119,160-163,332-375); when the connection has `chaveDoCliente`, the panel marks the
customer column automatically (see "The filter by customer (#2280) and the released sources
are complementary locks"). The connection list
(`ListaDeConexoes.tsx`) shows "N tables freed" or "all freed". Text in Portuguese
simple, going through `traduzir`/dictionary. When creating the connection and having a Test
successful, the screen takes the administrator straight to the "What the assistant can see" panel with
the next step ("All that remains is to choose what the assistant can read") — new connection is born
seeing nothing, and the first impression cannot be a mute assistant without explanation; to
connection list shows the warning while the list is empty. The screen test must
cover this step (it is the first impression journey of the Visual QA doctrine). Test by
screen (Definition of Done from `CLAUDE.md`, item 12) on both engines.

### What the model receives

`describe` returns only the released ones, with `descricao` next to the name, in the ORDER of the list
administrator — today the order is alphabetical (schema, table: `introspeccao.ts:119-124`,
CONFIRMED) and the cut in 60 tables (`MAX_TABELAS_DESCRITAS` in `dados-externos.ts:46`, cut
at :262-263, CONFIRMED) can hide
precisely the last ones (`wp_users`, `wp_woocommerce_*`). And `describe` gets a byte ceiling:
reuses `max_response_bytes` of the connection (`maxResponseBytes` into `credenciais.ts`,
CONFIRMED), with `truncado: true` — no new limit.

### Cost of AI (INFERRED estimate)

Calculation from code limits, not measured in real traffic: `describe` no ceiling
reaches 60 tables × 60 fields ≈ 200 KB ≈ 50–60 thousand tokens in the worst case; `query` has a ceiling
default 30 thousand bytes ≈ 8 thousand tokens, adjustable up to 1 MiB. The list of sources and the ceiling of
`describe` bytes exist to keep this cost in check.

## Security

1. **SSRF/TCP:** `guardas.ts` reused without loosening — loopback/metadata/CGNAT/multicast
   remain blocked; LAN allowed (real self-host case). Revalidated with each opening
   pool (`acesso.ts`). DNS-rebinding window remains declared.
2. **Actual reading in MySQL:** transaction `READ ONLY` + exclusive generation of `SELECT` +
   user `GRANT SELECT` + excessive privilege warning in test (D5). The guarantee for
   MyISAM was MEASURED (F1, F4).
3. **Local file:** defense `LOCAL_FILES` measured in C1b (F2); Real hostile server NOT measured.
4. **LGPD:** PII outside audit; no filter values in the querystring (current rule maintained).
   Two halves that the old phrase hid: the data goes to the AI provider (the tokens that
   enter the model are the same — see "Out of scope") and remains in the agent's wake
   (`ai_agent_runs.tool_calls`). The wording covers keys called `authorization`,
   `api_key`, `token`, `password`, `cpf` and cuts string at 500 characters — DOES NOT cover
   `email`, `telefone`, `endereço`, `hash`. How long you stay: NOT MEASURED as absence
   (sweep `app/api/v1/cron`, `lib/retention`, `lib/lgpd` and `delete from
   public.ai_agent_runs` in baseline without finding time purge; a grep only proves what
   swept; migration 0587, retention of AI tables, entered `main` following `548d70cd`
   and purges seven other tables without touching `ai_agent_runs`, checked in her file). What exists is contact writing (`fn_lgpd_redigir_tool_calls`, definition
   in baseline at :43935-43960, last mentioned at :44042 — each step becomes `{step,
   tool_name, redacted}`, the content leaves, the skeleton remains). This goes for PostgreSQL
   from TODAY, independent of MySQL and the list. See "Which CRM tables does reading touch".
5. **Prompt injection:** external content is given, never instruction (fixed warning kept).
6. **Credential:** never in querystring, never in log; password only deciphered within the scope of reading.

## Tests and proof

### Unit

- By dialect: `montarConsulta` (SQL snapshot: backquote/`?`/`ESCAPE '!'`/`LIMIT`),
  escape from `contem` (value with `%`, `_`, `!`), `execute` with `null`, introspection refusing
  schema different from the connection bank, `schemas` (`db_type`, port defaults per engine).
- Interpreter of `SHOW GRANTS` as a pure function, with INFERRED fixtures (the actual format
  of the output is UNMEASURED and is left for the integration to confirm): `GRANT SELECT ON app.* TO 'leitor'@'%'`
  (without warning); `GRANT ALL PRIVILEGES ON *.* TO 'root'@'%'` (warning); `GRANT SELECT, INSERT ON app.* ...`
  (warning); `GRANT USAGE ON *.* ...` (no warning); `GRANT 'leitura' TO 'u'@'%'` (scroll → "I couldn't
  check the papers..."); presence of `GRANT OPTION` (warning); `SELECT` in `*.*` or in
  `banco.*` (wide reading warning, see "What the agent can see").
- Unit of `lib/external-db/fontes.ts` functions: source outside the list (`fonte_nao_liberada`); column hidden in
  projection, filter and ordering; empty projection with restricted columns becomes explicit list
  (never `*`); mode `all` = current behavior; empty list (`sem_fontes_liberadas`).
- Tool with simulated MySQL dialect: `conexao.motor` present (if field `motor` is adopted),
  table with capital letter (see defect above), module off (see defect above); and the list
  returned `describe` never contains `information_schema`, `mysql`, `performance_schema`, `sys`.
- Route `/test`: success without warning clears both fields; success with warning only record
  `last_test_aviso`; failure writes only `last_test_error` (and clears `last_test_aviso`).

### Rotas

- `PUT sources` with `viewer` → 403; with an administrator from ANOTHER organization → does not change;
  `GET catalog` admin only.
- Route `POST /connections`: the created line has `source_mode = 'list'` and `sources = []`.
- `PUT sources` with invalid body (200+ fonts, `descricao` with 300+
  characters, `colunas` with more than 200 names, `sources` which is not an array) → 422
  `validation_failed` with `fail()` (the 400 is only for unreadable JSON, as in
  `connections/route.ts:83-88`, CONFIRMED).
- `POST /connections` and `PATCH /connections/:id` with `source_mode` or `sources` in the body →
  refused (schemas are `.strict()`, `schemas.ts:82,105`, CONFIRMED).
- `GET sources` by `viewer` returns the list but NEVER the password or any encrypted field.
- `GET catalog` with the id of a connection from ANOTHER organization → not found (the route
  neighbor `schemas/route.ts` loads connection with organization filter
  (`abrirAcesso(createAdminClient(), activeOrg.orgId, id)`, :45, CONFIRMED) and, for connection
  that is not from the organization, `respostaDeAcesso("nao_encontrada")` returns 404 `not_found`
  (`app/api/v1/external-db/_failure.ts:45-46`, CONFIRMED); `catalog` repeats exactly
  This — is the route that bypasses the list of sources.

### Isolation and schema

- Each migration + its baseline appendix is covered by `pnpm test:db` (Tests section of `CLAUDE.md`:
  install from scratch + update with data, in CI). The isolation test
(`tests/invariants/rls-isolation.test.ts:491-498,697`, CONFIRMED — seed with hand columns and
  table listed by name) passes with the new columns without changing, because they have
`default`/nullable and the RLS is the same as the table.
- Case of `pnpm test:db:update` (`bash scripts/test-update-com-dados.sh`,
  `package.json:28`, CONFIRMED — install, seed, re-apply with `ON_ERROR_STOP=1`): a
  connection that existed BEFORE the migration continues `all` after it. The exact seed point
  of this line is UNMEASURED (the script sows, but I didn't confirm line of
  `external_db_connections` in it) — the case enters as PROPOSAL.

### Integration (really needs MySQL)

- Integration cases that job `mysql-integracao.yml` (informative, not mandatory) executes today (F9): C1a (MyISAM + `READ ONLY`), C1b
(`LOAD DATA LOCAL` hostile), C1c (TLS `disable`/omitted and `verify-ca`), C1d (lock
  metadata), C1e (standalone takes the `mysql2`), C1f (real WP catalog), C1g (catalog
  respects privileges), `describe` + `query` with collation/accents (`ç/ã/CAIXA`) in both
  engines.
- The MySQL integration test runs in a CI job; without a job that executes it, it is not
  gate and proves nothing. Mandatory check `e2e` (`.github/workflows/e2e.yml`) goes up
  Supabase local, WAHA and Redis (CONFIRMED: `CLAUDE.md` Tests section, item `e2e`; WAHA/Redis via `docker run`
  at `e2e.yml:1387-1460`) and **does not have MySQL**. **PROPOSAL — maintainer's decision**: E2E
  MySQL enters the list `FORA_DO_CI` with the reason written (the variable requires reason by spec —
  `e2e.yml:1212-1241`, CONFIRMED; and `tests/unit/e2e-cobertura-completa.test.ts:185-200`
  fails spec on disk without list), running in the integration job until the decision to put MySQL
  at `e2e` mandatory.
- The CI job with MySQL (Slice 4a) changes `.github/workflows`, and changes in
  `.github/workflows` coming from fork requires all screening passes PLUS reading line a
  line (damage radius table at `triage/TRIAGEM.md:133-140`, line 140, CONFIRMED).

### Through the screen and in pairs

- The screen test on both engines (Definition of Done of `CLAUDE.md`, item 12) continues
  required before the merge, done manually with evidence in `evidence/<entrega>/`
  (Visual QA section with Real Resources from `CLAUDE.md`, registration required — CONFIRMED):
  create → test → explore → consult, in both engines; loopback refused;
  `filtro_sem_valor` teaches instead of handing out the table; audit without PII (same test as Spec 20).
- E2E of sources on the screen: select a table, see the assistant list only it, try another and
  receive `fonte_nao_liberada`.
- The acceptance case that passes through the agent comes in pairs (law in `docs/doctrine/paired-verification.md:10-20`:
  the pair is the unit — `prova-em-par.md:10-12`): the tool called directly AND the agent's turn with
  the SAME raw text (asking for data from a view, or marking a table and trying to
  other); It only counts if they agree; disagreement means that the model was measured.

### Mandatory sabotage

Test that does not turn red with the sabotaged line does not save anything; each one below leaves a
red test: change `ESCAPE '!'` to bar; remove filter `table_schema`; remove the
omission of `ssl`; make the interpreter ignore `ALL PRIVILEGES`; remove `aplicarAoCatalogo` from
`listarTabelas`; accept filter in hidden column; let the empty projection become `*` with
restricted columns; ignore `source_mode = 'list'`; change the `default` of the column to
`'list'` (it should turn red in the case of an old connection); remove `source_mode: 'list'` from
`INSERT` (should turn the route test red).

## Delivery order

Each slice comes out with its own PR:

| Slice | What delivers | Depends on | Play schema? | Does it touch the screen? |
|---|---|---|---|---|
| 1 | The two defects in the "Existing defects" section: tools disappear with the module turned off + table name with capital letters | — | No | No |
| 2a | Sources released in the database, in the core and in the API (`source_mode`, `sources`, the functions of `fontes.ts`, routes `catalog`/`sources`); `Dialeto` is born only with PostgreSQL | 1 (satisfied) | Yes | No |
| 2b | "What the assistant can see" panel (font tagging) | 2a | No | Yes |
| 3 | `Dialeto` wins `consultar`, `testar`, `fechar` and the choice for `db_type`; refactoring without changing behavior | 2a | No | No |
| 4a | MySQL: `db_type`, `last_test_aviso`, driver, dialect, `SHOW GRANTS` interpreter | 3 | Yes | No |
| 4b | Engine selector, privilege warning and "How to create read-only access" tab on screen | 2b, 4a | No | Yes |
| 5 | Response size in audit log (separable) | — | No | No |

**Delivery status (09/10/2026):**

- Slice 1: delivered — #2537 (merged on 10/08/2026).
- Slice 5: delivered — #2614 and #2633 (merged).
- Slice 2a: open and ready for review — #2634.
- Slices 2b, 3, 4a and 4b: open and stacked — #2635 (2b), #2636 (3), #2637 (4a-1: engine and connection test warning), #2638 (4a-2a: MySQL dialect), #2640 (4a-2b: real MySQL 8 in an informative workflow) and #2639 (4b: engine screen and access guide). They depend on the decision of D6.

Principle: each slice delivers software that works on its own; slices that touch schema pass CI bench testing; the screen test is valid from slices 2b and 4b.

Measured against `main` `17a67d3da`, which already contains #2280; slices 1 and 2a start from this handler.

## Destination and delivery

- **Target: optional official module that is already in the product (`banco_externo`, migration
  0384), evolved.** By the doctrine question (`docs/doctrine/extensions.md:26`): "if none
  organization of this installation activate this, does the common operation continue in one piece?" — yes, what
  in principle it would admit extension (`extensoes.md:28`: "If yes, the resource can be extended").
  But the extension contract that exists today **does not reach** a bank driver, a screen
  nor an AI tool: the package does not receive client Supabase, environment, shell, JavaScript,
  SQL nor CRM data (`extensoes.md:58-62`); does not execute code and does not bring domain data
  (`docs/specs/extensions-declarativas-v1.md:13,15`); the package is JSON without `script` nor `SQL`
  (`docs/specs/extensions-declarativas-v1.md:19`); and each concession only opens a door that the nucleus already has
  (`extensoes.md:62`, `docs/specs/extensions-declarativas-v1.md:118`). "Extension" remains as a future destination,
  no promise. The expression "official module" follows ADR-0002 (accepted on 09/17/2026).
- **New dependency (Slice 4a)**: `mysql2` enters `dependencies` of `package.json` with
  `pnpm-lock.yaml` updated (`mysql2` was not installed when this spec was written — CONFIRMED by searching `package.json`, which only had `pg`; today it says `mysql2` 3.24.5, MIT license).
  The `Dockerfile.worker:16-18` does `pnpm install --frozen-lockfile` (CONFIRMED), then the
  worker receives the dependency itself. For the app's image, the risk is different:
  `next.config.ts` uses `output: "standalone"` outside of Vercel (`next.config.ts:17`, CONFIRMED) and the comment
  of the file itself explains that the standalone ONLY copies what the tracking detects
  (`next.config.ts:18-52`, CONFIRMED — `@swc/helpers` and `pdfjs-dist` precedents).
  Decision: the facade imports both dialects with `import` STATIC (never `import()` with
  calculated path), for tracking to see `mysql2` — MEASURED (F6): `standalone` takes `mysql2`; the proof is `pnpm build` + `next start` with a
  test MySQL connection (C1e). The weight that `mysql2` adds: MEASURED in `build-and-size` (job summary, `du -sh`) — `.next` = 2.0 GB and `.next/static` = 14 MB in both 4a-1 (without `mysql2`, run perf #5858) and 4a-2a (with `mysql2`, run perf #5859): no visible difference in this ruler, which rounds. `build-and-size` (`.github/workflows/perf.yml`, CONFIRMED) runs `pnpm build` and only publishes the size of `.next` in the summary; does not build the image Docker and does not compare with threshold (line 55 says that thresholds, Lighthouse and bundle-analyzer, were deferred). The weight of the image Docker itself is UNMEASURED (I didn't find a job that measures it).
- Fragment in `.changes/` (format in
  `docs/doctrine/versioning.md`, section "The Fragment"; example in
  any file from `.changes/` (list with `ls .changes/*.md`): `impacto`, `secao`, `titulo` + prose
  for the operator) — **one per slice, PROPOSAL — maintainer decision**: Slice 1,
  `nada_mudou` (defect fixes, nothing new for the operator); Slice 2a,
  `capacidade_nova` (new connections are created with an empty list — the assistant only sees the
  which is marked — and existing connections do not change, `all` are born); Slice 2b,
  `capacidade_nova` ("What the assistant can see" panel); Slice 3, `nada_mudou`
(internal refactoring without changing behavior); Slice 4a, `capacidade_nova` (the connector
  speaks MySQL) + dependency `mysql2`; Slice 4b, `capacidade_nova` (engine selector and warning
  of screen privilege); Slice 5, `capacidade_nova` (cost per tool in dashboard).
- New texts on the screen are translated: `FormularioDeConexao` uses `t()` (`useT`) and the
  page uses `traduzir()`/`dicionario` (default CONFIRMED in
  `app/app/integracao-dados/_components/ConnectionForm.tsx` and `page.tsx:50-53`) —
  no engine strings are used in Portuguese in JSX.
- Guide "How to create read-only access" within the connection window, deliverable from Slice 4b (decision of 10/09/2026: the instruction is located where the function is used, in the `ComoUsar` pattern, and not in a file in `docs/runbooks/`, which almost no operator opens). It's a guide that opens and closes, just for MySQL: the commands were measured in MySQL 8; for PostgreSQL there is no measured command and the guide does not appear. It teaches three steps: create the read-only user, create the view and grant `SELECT` only to it, and mark the view in "What the assistant can see". A test ensures that the guide never teaches `GRANT` the entire bank, `ALL PRIVILEGES`, or writing (`lib/external-db/guia-de-acesso.test.ts`).
- Documentation (Definition of Done from `CLAUDE.md`, item 10 — "Doc updated if changed
  contract"): Spec 20 gets two notes, one per slice — in Slice 2a, the review of D6 (it is
  she creates the list); only in Slice 4a, the note "since Spec 23 the connector also says
  MySQL" — it states today only-PostgreSQL connector in the Purpose section
  (`docs/specs/20-spec-external-data-database.md:12-13`, CONFIRMED). The notes are
  slices PRs deliverables (**DO NOT** edit Spec 20 now).

## Out of scope

- Writing in the external bank; sync/import for CRM entities; free SQL console.
- MSSQL/Oracle/SQLite/ODBC/FDW; WP-REST/application password (future HTTP family).
- `mariadb` as a separate label (enters with the adaptation `max_statement_time`, without new spec
  if only alias + proof).
- **Copy/cache of data in CRM table, reread from time to time** — gets old
  (order, balance change), does not reduce the AI cost (the tokens that enter the model are the
  themselves), and would bring personal data from third parties to our bank (retention and LGPD); for
  catalog that changes little, revisit by importing to Products/Knowledge Base, which already
  exist.
- **Query saved by source** (fixed filters defined by the administrator) — natural evolution
  from the list, postponed.
- **Ceiling of external readings per shift** — the existing circuit breaker
  (`lib/agent-engine/agent/tool-breaker.ts:7-14`, CONFIRMED: repeat bar in three modes —
  same tool + same args failing, same tool failing with different args, and tool
  read-only returning the same result without progress) already bars identical repetition; measure
  before creating new ceiling.
- **Size of the response in the audit (own PR, separable)**: record the SIZE of the response
  (bytes, never the content) in the `mcp.tool_called` register, for the panel to show cost per
  tool. Today `lib/mcp/audit.ts:61-76` writes arguments (redacted/truncated), duration and
  summary — no size (CONFIRMED) — so cost per tool is not measurable. Would play
  `lib/mcp/audit.ts`, `lib/ai/runtime/tools.ts` and `lib/mcp/server.ts`: shared code
  for all the tools, so its own PR. Numbers in "Cost of AI (estimate)".
- **Trace of external banking tools without content (own PR, postponed)**: the trail in
  `ai_agent_runs.tool_calls` save only table, column names and row count
  (never the content). I would play `lib/ai/runtime/serialize.ts` (shared by ALL
  tools), hence its own PR — and is NOT part of any slice of this spec.
  **PROPOSAL — maintainer's decision**.

## Living System Checklist — MySQL dialect

1. Who feeds me? Connections `mysql` to `external_db_connections` (registration at `/app/integracao-dados`). The marked fonts feed the dialect (`lib/external-db/fontes.ts`, applied by `criarDialetoPostgres`).
2. Who do I feed? Explorer grid + tools `crm_describe/query_external_data` (same consumers as PG) — now filtered by released sources.
3. What record do I issue? `api_audit_log` via `audit()` (reading and mutation, without PII, now with `db_type` and `source_mode` in the creation metadata) + `last_test_*` in the connection line + **excessive privilege warning** (`last_test_aviso`, visible on the screen as a yellow warning) + trail `ai_agent_runs.tool_calls` (with content — see Security item 4).
4. Where do I appear on the screen? Explorer `/app/integracao-dados/[id]` + engine selector on form (disabled when editing) + yellow privilege warning (`last_test_aviso`) + "What the assistant can see" panel.
5. Which door do you arrive at? Same routes `/api/v1/external-db/*`; no new port (no new navigation record).
6. What's my anti-death? Pure reading: none — with justification: failure becomes error text that teaches (`filtro_sem_valor`, `tabela_nao_encontrada`, `fonte_nao_liberada`, `sem_fontes_liberadas`) instead of silence, and the screen warns you when the list is empty.
7. Where is it configured? Connection form (engine/port/TLS/limits) + marking sources per connection; no connection, `sem_conexao` visible; empty list, yellow warning `sem_fontes_liberadas`.
8. What is the continuity? AI↔human unchanged: error-text for the model + explorer for the human to check the same table.
9. What is my feedback loop? `motivoDoVazio` (errors count as a failure in the capabilities panel — including `fonte_nao_liberada` and `sem_fontes_liberadas`) + visible `last_test_error` + **excessive privilege warning** (`last_test_aviso`): connection created with a writer user now declares itself insecure instead of appearing healthy.
10. Did I update the map? Yes: `docs/architecture/external-data-database.architecture.json` gains the MySQL dialect node, the `Dialeto` interface node, and the "released sources" node (markup screen → connection → dialect → tools/grid), each with 2+ edges — existing nodes checked: `pool` (`conexao.ts`), `introspeccao`, `leitura`, `acesso`, `migration0372`, `safeview`, `apiLeitura`, `toolsAgente` (JSON lines 35-162).

## Vocabulary invariant

`db_type` with CHECK asks for a line in `PARES` of
`tests/invariants/vocabulario-banco-x-typescript.test.ts` (CONFIRMED structure in lines
45-50: `{tabela, coluna, arquivo, simbolo}`) pointing `lib/external-db/types.ts` /
`TipoBanco` — and `source_mode`, with the same CHECK format, requests the second line pointing
`lib/external-db/types.ts` / `ModoDeFontes = "all" | "list"` (new type, to be created together with the
column). Note (without having it corrected at this stage): `ssl_mode` also has CHECK
(`0372`: `external_db_connections_ssl_conhecido`) and is not in `PARES` — checked by
busca: neither `ssl_mode` nor `external_db` appear in the test.
