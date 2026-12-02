# tests/invariants — bank invariants harness

Automates the manual gate of the migrations doctrine (CLAUDE.md §"Migrations & Database",
item 7): the baseline must be applied clean to a raw Postgres and the RLS isolation between
tenants have to really count.

## How to run

```bash
pnpm test:db
```

Requisitos: Docker running. Nothing more — the harness doesn't touch your seat or
your existing containers.

## The harness contract (`scripts/test-db.sh`)

1. Uploads an **ephemeral** container `pgvector/pgvector:pg17` (unique name
   `deskcomm-test-db-<pid>`, porta local `54329`, override via `TEST_DB_PORT`).
2. Applies a **prelude** with the minimal Supabase stubs that a raw Postgres does not
   tem: roles `anon`/`authenticated`/`service_role`, schemas `auth`/`extensions`,
`auth.users`, `auth.uid()` (reads claim `sub` from `request.jwt.claims`),
`storage.buckets`/`storage.objects` and the extensions `uuid-ossp`, `pgcrypto`,
   `vector`, `citext`, `pg_trgm`.
3. **Install mode**: applies `supabase/baseline.sql` with `ON_ERROR_STOP=1` —
any failing statement drops the run with exit ≠ 0 (that's what the
`install.sh` from the self-host kit does it on a new bank).
4. **Update mode**: reapplies the baseline **without** `ON_ERROR_STOP` — proves the
appendix idempotence (this is what `update.sh` does in an existing bank).
5. Run the vitest suite of this folder (`vitest.db.config.ts`) with
`TEST_DB_CONTAINER` pointing to the container; the tests speak to the bank via
`docker exec psql` (no new driver in repo).
6. `trap` on `EXIT` removes the container **always** — success or failure.

## What the suite proves today

- `rls-isolation.test.ts` — creates 2 orgs + 1 user in each and proves that the user
from org A reads **0 rows** from org B at `conversations`, `messages`, `contacts` and
`crm_leads`, under RLS with simulated claims
  (`set role authenticated` + `set_config('request.jwt.claims', ...)` — o mesmo
path `auth.uid()` → `fn_user_org_ids()` of production policies), plus the
positive control (the org itself remains readable).

## Regras pra adicionar invariante novo

- New file `*.test.ts` in this folder; it automatically enters `test:db`
(config `vitest.db.config.ts`) and is OUTSIDE `test:unit`.
- Existing invariants are **frozen**: add, do not edit/delete.
- Zero PII in seeds and asserts (LGPD) — synthetic data always.
- If the invariant requires a new schema, that is migration (complete triple), not
change in harness. The harness only consumes `baseline.sql`.
