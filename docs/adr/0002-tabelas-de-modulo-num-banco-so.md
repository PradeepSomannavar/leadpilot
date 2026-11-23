# ADR-0002 — Optional Module Tables: One Database, Created When the Module Is Installed

- **Status:** accepted by the product owner on 2026-09-17
- **Data:** 2026-09-17
- **Context measured at:** `84788aa64` (`main`) and the PR #1016 branch
- **Doctrine changed by acceptance:** [`docs/doctrine/extensoes.md`](../doctrine/extensoes.md), non-negotiable 9 and the "Extension-owned schema" row in the table of what does not yet exist

---

## Context

An optional module with its own data — the first is the finance ledger — needs tables. Today there
is only one way for a table to reach an installation: a migration, an idempotent appendix in
`supabase/baseline.sql`, and a line in the MANIFEST. The kit applies the **entire** `baseline.sql`
during installation and every update (`hostgator-setup-kit/install.sh:1820`, `update.sh:144-156`);
there is no per-module selector. As a result, every installation receives every module's tables,
including modules it will never use.

The product owner set three conditions:

1. **No one operates two databases.** An extension requiring a second database would not be used.
2. **Installations that do not use a module do not carry its tables.**
3. **It must work end to end**: install the module and use it, with no wait or manual step.

### What "independent schema" never meant

The extensions program stated that an "extension with a truly independent schema" requires a
server-side executor and an ADR first. This was read as "a separate database for each extension,"
but that interpretation is wrong for two measured reasons:

- **A second database is impossible for this type of module.** Postgres does not support
  cross-database foreign keys, and the finance tables have **23 references** to core tables
  (`organizations`, `auth.users`, `contacts`, `calendar_event_types`, `calendar_appointments`).
- **A dedicated schema in the same database is not reachable by the app.** The Supabase API exposes only
  `public`, `storage` e `graphql_public` (`supabase/config.toml:10`); pedir outro schema devolve
  `PGRST106`, e o kit não configura schemas expostos. Tornar um schema alcançável pediria edição
  manual da configuração do Supabase em cada instalação — o que a doutrina de packaging proíbe.

Therefore, the real question is not *where* the tables live — they are in `public`, in the existing
database — but **who creates them and when**.

### Measured facts shaping the decision

| Fact | Measurement source |
|---|---|
| Finance creates **10** tables: 5 for finance (core, already released) and **5 for the ledger** (`sales`, `sale_items`, `commission_rules`, `commissions`, `loyalty_ledger`) | Module PR SQL; counted `create table` statements |
| The 5 empty ledger tables and their 18 indexes occupy **~368 KB**, 0.07% of the free Supabase quota | Disposable Postgres 17 instance |
| The schema belongs to the **installation**, while activation is per **organization** | `organization_extensions`, key `(organization_id, installation_id)` |
| Disabling and removing **preserve data**; deletion is a separate action | Extensions doctrine, non-negotiable 7 |
| Every table created in `public` after the baseline inherits full permissions for `anon`, `authenticated`, and `service_role` | `baseline.sql:4887-4890` (`ALTER DEFAULT PRIVILEGES`) |
| A table created after baseline application does not automatically receive the per-table protections the baseline applies to the catalog | Read of `baseline.sql` and disposable Postgres 17 instance |
| The kit treats every error containing "already exists" as harmless when reapplying the baseline | `update.sh:155-172` |
| Inside a function, a failing command rolls back the entire function | Disposable Postgres 17 instance |
| RLS, `security definer`, and LGPD-cascade scans read the catalog of a database built from the baseline alone | `tests/invariants/rls-completude-varredura.test.ts`, `hardening-definer-varredura.test.ts`, `lgpd-cascata-alcanca-quem-guarda-pessoa.test.ts` |
| No product `security definer` function currently performs DDL | `baseline.sql`, scan for `execute` + `create table` |

Two direct consequences:

- **Creating tables when an organization activates a module does not achieve what it seems to.** One
  organization activating it would create the tables for all organizations; and because data is
  preserved, those tables would never be removed. The possible boundary is the **installation**:
  installations that never install the module do not have its tables.
- **A table created after the baseline does not inherit the protections the baseline applies in a
  loop.** Anyone creating a table outside the baseline must apply those protections themselves, in
  the same transaction.

---

## Proposed decisions

### D1 — One database, `public` schema

Module tables live in the same database and `public` schema as any core table.

### D2 — The module schema lives in a fixed provisioning function

Each data-bearing module gets **one** function, `public.fn_<modulo>_provisionar()`. Its body
contains the module's SQL: `create table if not exists`, `add column if not exists` for later
versions, indexes, CHECK constraints, RLS, and policies. What enters through the usual triple —
migration + baseline appendix + MANIFEST — is the **function**, not the tables. Creating the
function does not create any tables.

### D3 — Tables are created when the module is installed on the instance

The trigger is **installing the module** on the instance (by a platform administrator,
non-negotiable 4), never activating it for an organization. Installation uses the already-proven
extensions path:
recibo durável com chave idempotente, auditoria só quando houve transição (`applied_now`) e a
mesma trava que coordena com a atualização do núcleo (não-negociáveis 5 e 10). As tabelas aparecem
na hora, sem cron e sem reiniciar nada.

O corte é declarado como é: **por instalação**. Numa instalação com várias organizações, uma
instalação do módulo cria as tabelas para todas, isoladas por RLS.

### D4 — Security rationale for the provisioning function

The provisioning function is `security definer` and creates tables. It does not expand what the app
can do because:

- **It has no parameters.** No table name, SQL, or organization comes from the caller; the effect is
  fixed and known — the same rationale that supports the audit purge function (migration
  0167).
- **It is idempotent.** Calling it again changes nothing beyond what the first call did.
- **Only `service_role` can execute it**: `revoke execute … from public, anon, authenticated`.
- **The argument does not depend on isolating DDL.** The database-owner connection
  (`SUPABASE_DB_ADMIN_URL`) **chega aos contêineres** quando declarada — o `docker-compose.prod.yml`
  (`SUPABASE_DB_ADMIN_URL`) **reaches containers** when declared — `docker-compose.prod.yml`
  passes the entire `.env` to the app and worker — and the current gate prohibits app code from
  using it (`tests/unit/env-ddl-fora-do-app.test.ts`). This decision's rationale is the one above:
  the provisioning function gives the app no DDL it can choose.
  *Note from 2026-09-25:* since #1680, `docker-compose.prod.yml` overrides the key with an empty
  value in every service with `env_file` (app, worker, and voice-agent), and the same test checks
  this. The rationale remains the one above: neutralizing the variable is an additional barrier,
  not the basis of the security argument.
- **A new invariant rejects** a provisioning function with parameters, `execute` granted to any
  role other than `service_role`, or a body that references a table outside the module.

The manual self-host path grants `execute` on all `public` functions to an app role
(`docs/deploy-selfhost/README.md:96`). Once this ADR is accepted, that step explicitly revokes
execute on provisioning functions, and the invariant checks the result after the grant.

### D5 — The function applies the protections required for every organization table

A table created outside the baseline does not automatically receive the protections it applies to
the catalog. Therefore, the provisioning function ends by calling the protection routines **in the
same transaction**: enable RLS, `revoke all … from anon`, enforce organization isolation, and apply
the restrictive policies for support sessions. These routines are moved out of the baseline loop
into parameterless functions called by both the baseline and the provisioner. The newly provisioned
table is verified as protected **immediately after provisioning**, without reapplying the baseline.

### D6 — Reapplication is explicit and fails loudly

During updates, both the baseline appendix **and** the migration chain call the provisioner only
where the module is installed, to bring its tables up to date. Because the function rolls back in
full on the first error and the kit swallows errors containing "already exists," the call is
followed by a **check for expected objects** that fails visibly. If a module step fails, the module
is marked as suspended with a warning, and the update cannot report success.

### D7 — Module functions exist even when the tables do not

The module's business functions are created by the migration and baseline like any other functions,
even where the tables do not exist. They are written to compile without those tables (PL/pgSQL with
`record`, never `table%rowtype`), and the invariant builds the full chain with
`check_function_bodies` enabled and without the tables.

### D8 — LGPD, exports, and scans include the module

- **Anonymization and retention** reach module tables through dynamic SQL guarded by `to_regclass`:
  where the module is not installed, they skip it without error. A cascade that named the table
  directly would abort anonymization entirely on every installation without the module — measured.
- An **export** that cannot read a module section marks the result as **partial**, never complete.
- **RLS, `security definer`, and LGPD-cascade scans** also run against a test database
  **with modules installed**, so provisioned tables are included.

### D9 — Rejected or deferred options

| Rejected or deferred | Why | Reconsider if |
|---|---|---|
| **A separate database per module** | foreign keys cannot cross databases; the module has 23 references to core, and the owner will not accept two databases | never, for a module that references core |
| **A dedicated schema per module** | the API exposes only `public`; exposing another schema requires manual configuration per installation | if the kit can configure exposed schemas without operator intervention |
| **Tables in the baseline for everyone** (the "dormant" module) | conflicts with the owner's condition 2. The measured size is recorded here (~368 KB) so the owner can reconsider with data | if the owner reconsiders condition 2 |
| **Server-side executor with schema declared by the package** | the declarative vocabulary cannot express the module's PL/pgSQL functions; it depends on the server agent and cron, waits minutes, and does not work on Vercel deployments | if third-party extensions need data (program milestone 4) — this ADR does not replace that decision |
| **Generic tables using `jsonb`** | validated JSON does not replace transactions, indexes, foreign keys, and invariants for a financial domain | never, for a domain involving money |
| **Create tables when an organization activates the module** | the schema belongs to the installation and data is preserved; an organization-level boundary does not exist | — |

---

## Consequences

- **Installers:** continue with one database and no new steps. Installing a module creates its tables
  immediately; installations that never install it finish installation and every update without
  those tables.
- **Module authors with data:** put the module SQL in the provisioning function; business functions
  compile without the tables; and the module declares its LGPD and export sections.
- **CI:** gains a database fixture with modules installed and an invariant for provisioning
  functions. No frozen list needs an exception.
- **Doctrine:** non-negotiable 9 gains a sub-rule for module tables, and the "Extension-owned schema"
  row points to this ADR.

## What this ADR does not decide

- **The finance design**, already decided as core and delivered through the usual triple.
- **SQL defects in each module PR**, handled in that PR's review.
- **Data for third-party extensions** (program milestone 4): the provisioning function is for
  official modules reviewed by the project. Third-party packages still cannot include SQL.

## Acceptance

**Accepted by the product owner on 2026-09-17**, with the two confirmations requested in this section:

1. the boundary is **per installation**, not per organization;
2. a parameterless `security definer` provisioning function is the only way to create module
   tables, with the rationale described in D4.

From acceptance onward, this is the path for official modules with data. Acceptance does not
implement anything: the provisioning function, protection routines extracted from the baseline
loop, test fixture with installed modules, and provisioning-function invariant still need to be
built and proven. The ledger is the first module intended to use them.
