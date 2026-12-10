# Spec 20 — External database

Autoria: **@vgamkt**, written for PR #1130. It arrived at `main` in two cuts:
core, API and screen first (#1372); the **agent tools** later (see the
own section below). Living map:
`docs/architecture/external-data-database.architecture.json`.

Numbered `18` at origin; `18` and `19` were already from other specs in `main`.

## Objective

The agent working at WhatsApp (and the operator on the screen) consults, in real time,
data from an **external PostgreSQL** — the owner's second CRM/ERP, which another system
write. Schema changes frequently, so introspection is **live**: nothing
hard-coded, no schema mirroring.

> **Update (Spec 23, Slice 4a).** Since Spec 23 the connector also speaks MySQL (`db_type = 'mysql'`, for example the database of a website WordPress). The paragraph above describes the original scope, PostgreSQL only.

## Decisions (CONFIRMED by code)

| # | Theme | Decision |
|---|---|---|
| D1 | Use of data | Power the AI that serves; AI consults as a tool. |
| D2 | Who sees | ALL authenticated sees the list and reads data. Configure (create/edit/delete) is `admin`. |
| D3 | AI consultation | Yes, via tools MCP. |
| D4 | Folder `/root/arquivos` | Just register. The link is a PostgreSQL, not the folder. |
| D5 | Cipher | Reuse `AI_CRED_AES_KEY` (AES-256-GCM). No new env var. |
| D6 | Scope of AI | **Any connection table, without allowlist.** Locks: read-only, timeout, row ceiling, audit without values. |

> **Revised by Spec 23 (Slice 2a).** D6 above describes Spec 20 and continues to apply to every connection that already existed (`source_mode = 'all'`: the assistant reads any table that the database user sees). New connections are created with `source_mode = 'list'`: the assistant only reads what the administrator marked in "What the assistant can see", and without anything marked it sees nothing. Context and decision: `docs/specs/23-spec-external-database-mysql.md`.

## Surface

### Schema

`external_db_connections` (migrations 0372 and 0373): tenant-aware, RLS per organization,
password in three columns `bytea` encrypted with AES-GCM. View
`external_db_connections_safe` without the encrypted columns (that's what the screen reads).
Complete triple: migration + idempotent appendage on `baseline.sql` + `MANIFEST.md`.

### Core `lib/external-db/`

- `guardas.ts` — destination decision. **Deliberately different** from the guard of
  webhook: RFC1918 is allowed (Postgres on LAN is a real case); link-local/metadata
  (`169.254.0.0/16`), loopback, CGNAT, multicast and reserved always blocked.
  IPv6 is normalized to 16 bytes before sorting (the equivalent spellings
  loopback loops do not escape).
- `conexao.ts` — pool per connection, invalidated by `updated_at`; pool ceiling;
  `BEGIN READ ONLY` + `statement_timeout`/`lock_timeout` per transaction.
- `introspeccao.ts` — live catalog (`information_schema` + `pg_catalog`),
  including primary key (simple and composite) and row estimation.
- `leitura.ts` — Server-mounted SELECT: quoted and validated identifiers
  against the catalogue, parameterized values, closed vocabulary of operators,
  lines ceiling.
- `credenciais.ts` — reading **always** with `organization_id`; just-in-time cipher.
- `acesso.ts` — loads the connection and **revalidates the destination before opening the pool**.

### API `/api/v1/external-db/`

| Method | Route | Paper | Note |
|---|---|---|---|
| GET | `connections` | authenticated | reads `_safe` view |
| POST | `connections` | admin | validate host before writing |
| GET | `connections/[id]` | authenticated | |
| PATCH | `connections/[id]` | admin | `password` absent preserves guard |
| DELETE | `connections/[id]` | admin | closes the in-memory pool |
| POST | `connections/[id]/test` | admin | write `last_test_*`; 200 even on failure |
| GET | `connections/[id]/schemas` | authenticated | catalog |
| GET | `connections/[id]/tables/[schema]/[tabela]` | authenticated | paged; no filter in querystring |

Zod in one place (`lib/external-db/schemas.ts`); `ok()`/`fail()`; rate limit by
organization; `audit()` in mutation **and** in reading (metadata without PII).

### Screen `/app/integracao-dados`

List (all) + registration/editing (admin) + explorer (tree by schema and grid
paged). The password is never displayed once saved. Navigation entry in
Organization › Data and access.

### Agent Tools

The second clipping from #1130. The agent working at WhatsApp reads the external database
by two tools MCP (`lib/mcp/tools/dados-externos.ts`):

- `crm_describe_external_data` (`read`) — live catalog for the model
  choose the table and fields.
- `crm_query_external_data` (`read`) — reading with filters, order and limit,
  attached to CONNECTION ceilings (`max_rows`, `max_filters`, `max_response_bytes`,
  migration 0373), never what the model asks for.

Without `connection_id`, they both use the only active connection; with several, they ask the
model choose instead of guessing. Every response carries a fixed warning saying
that the content is given from another system, never instruction.

**Off by default.** Both are included in the "Organize the operation" package, but
an agent only uses them if the owner turns them on on the agent's screen — the list of
capabilities is recorded per agent, and no existing agent gains both alone.
Without a registered connection, they respond `sem_conexao` without opening the network.

**PII outside the audit.** `McpToolDefinition.redigirParaAuditoria` removes the VALUES
args filter before `api_audit_log`, in both tickets (agent shift
in `lib/ai/runtime/tools.ts` and `/api/mcp` in `lib/mcp/server.ts`). Proof:
`tests/unit/valor-de-filtro-nao-vai-ao-audit.test.ts`, which runs the real tool through
two paths.

**Error is not success (#484).** The tool returns the error as text to the model;
`motivoDoVazio` makes the audit record `success: false` with the code (`acesso_negado`,
`tabela_nao_encontrada`, `nenhuma_linha`…), for the capabilities panel not
say "no failure" with host locked.

**Filter without result returns empty.** The PR version re-executed the query without
the filter and delivered up to 100 lines for the model to offer "the closest"
(thought of as a product catalogue). In a customer table, the CPF who doesn't marry
would hand over other people's records. In the cutout, the void remains empty and the
response teaches the model to repeat with a shorter portion of the term.

**In the conversation, only the customer lines (migration 0558).** The connection saves
`customer_key_column` + `customer_key_kind` (`phone`|`email`), configurados em
**External data › Edit › Customer in conversations**. With `ctx.contatoDoTurno`, the
`crm_query_external_data` reads the contact's phone/email in CRM (organization +
shift id) and adds `coluna in (...)` to the model filters — parameterized,
added with `and`, without the model choosing the value. With the column configured, the
query in the conversation is refused when the contact does not have the data in their registration
(`cliente_sem_identificador`) or the table does not have the column
(`tabela_sem_identificador_do_cliente`). Without the column configured, the query
follows as before (minor version, maintainer's decision), and the list of **Data
external** displays prominently until the column is chosen. Outside of the shift, nothing changes. Proof:
`lib/mcp/tools/dados-externos.test.ts`.

## Security

1. **SSRF/TCP:** `pg` does not go through the HTTP egress; custody of `guardas.ts` is the
barrier, reevaluated at each pool opening. The DNS-rebinding window between the
check and the connect remains declared (the same debt as `outbound-ip.ts`).
2. **True read-only:** enforced by Postgres (`BEGIN READ ONLY`), no
by string analysis.
3. **LGPD:** external data may have PII. PII does not go into the audit log; the
Read querystring does not carry filter values.
4. **Prompt injection:** external content is untrusted input and the model is
instructed to treat it as given.

## Out of scope (backlog)

- Synchronize/import external tables for CRM entities.
- Unrestricted SQL console for the operator.
- Writing on the external database by DeskcommCRM.
