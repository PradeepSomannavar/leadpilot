# ADR-0007 — Move Queries from PostgREST to `pg` on Our Own Postgres; Keep Auth, Storage, and Realtime

- **Status:** accepted by the maintainer (@melgarafael) on 2026-11-03 in response to the PR #3867 decision document; proposed by @webtecnica on 2026-11-02 in issue #3715 (comment 6587649631)
- **Date:** 2026-11-02
- **Context measured at:** `9a1467d02` (tip of `origin/main` on 2026-11-02); file counts cited below were recalculated at that SHA, not copied from the plan
- **Detailed plan:** issue #3715 — https://github.com/melgarafael/DeskcommCRM/issues/3715 (step-by-step, phase-by-phase; this ADR records only the decision and rationale)
- **First slice already implemented:** PR #3867 (F1, `lib/tarefas`)

---

## Context

Issue #3715 literally asks to "migrate 100% to Postgres to replace Supabase."

Read literally, this is a **tautology**: the CRM already uses plain Postgres. The self-host prelude
states that the baseline runs "on plain Postgres (without Supabase)"
(`scripts/selfhost-prelude.sql:1-4`), and an invariant prevents this path from diverging from CI
(`tests/invariants/selfhost-prelude-aplica-o-baseline.test.ts:35`). The issue therefore describes
not a database replacement, but the **desire to leave the managed provider**.

The three incidents motivating the issue confirm that there is only one component to replace, and it
is not the database:

- 5 GB/month egress quota on the free plan (`docs/runbooks/custo-e-cota-do-supabase.md:1-4`);
- project failing with `PGRST002`/`522` due to insufficient compute
  (`docs/runbooks/supabase-compute-insuficiente-free.md:17-24`);
- Supabase gateway replaying old requests (`docs/runbooks/postgrest-replay-do-gateway.md`).

All three are symptoms of **PostgREST + managed infrastructure**. Replacing Postgres would leave
PostgREST in front of the new database.

### Measured facts

| Fact | Measurement source |
| --- | --- |
| "Migrate to Postgres" does not describe a change: the schema and functions already run on plain Postgres, with `auth`/`storage` stubs | `scripts/selfhost-prelude.sql:1-4`; invariant in `tests/invariants/selfhost-prelude-aplica-o-baseline.test.ts:35` |
| **718** code files import the SDK (`@supabase/supabase-js` or `@supabase/ssr`): `lib/` 370, `tests/` 264, `scripts/` 48, `app/` 31, `hooks/` 1, `course/` 3, `proxy.ts` 1, `components/` 0, `types/` 0 — plus 5 documents that only mention the package | Command and output at this ADR's SHA: `git grep -lE 'from "@supabase/(supabase-js\|ssr)"' 9a1467d02 \| wc -l` → **723**, of which 5 are `docs/**`; the circulated count of 769 came from `git grep "@supabase"`, which counts comments, docs, and strings (770 mentions) |
| The boundary already exists: three factories centralize the SDK, and the frontend does not talk to the database | `lib/supabase/server.ts:75`, `lib/supabase/admin.ts:26`, `lib/supabase/browser.ts:121`; zero imports in `components/` and `types/` |
| RLS is **not** the blocker: `lib/` has **16** non-test files using the user client versus **131** using the admin client, which explicitly bypasses RLS — and **400** non-test `app/` files use the admin client | `lib/supabase/admin.ts:2` ("BYPASSA RLS") and manual-filter rule in `lib/supabase/admin.ts:4-17`; command: `git grep -lE 'from "@/lib/supabase/(server\|admin)"' 9a1467d02 -- lib app \| grep -v '\.test\.\|\.spec\.' \| ...` → lib server 16, lib admin 131, app admin 400, app server 349 |
| A mature `pg` path already runs in production, with `query_timeout`, `keepAlive`, and a per-client listener | `lib/agent-engine/db/pool.ts:25-65` |
| The hidden cost is testing, not syntax: fakes manually implement the PostgREST **query chain shape**, and each migrated domain breaks its fake | `lib/tarefas/criar-tarefa.test.ts:100-130` (the `Cadeia` class, with `PromiseLike` in the comment at `:117`) |
| The database writes on its own: **186** triggers and **416** named functions in versioned SQL | Distinct lowercase names in `supabase/baseline.sql` + `supabase/migrations/`, counted once each: `git grep -hoiE "create (or replace )?trigger +[a-z0-9_]+" 9a1467d02 -- supabase \| awk '{print tolower($NF)}' \| sort -u \| wc -l` → 186; same command with `function` → 416 |

## Decision

### D1 — Replace only the query client

`@supabase/supabase-js`/PostgREST is replaced as the **query client**; database access moves to
`pg` with handwritten SQL and bound parameters. **Auth (GoTrue), Storage, and Realtime stay on
Supabase.** The issue does not mention them, the three runbooks do not touch them, and their scope
has a different cost profile: Auth is the only component where "migrate" means "reimplement"
(TOTP MFA, recovery codes, Google OAuth, PKCE, 58 production `auth.getUser()` calls).

### D2 — Operate on self-hosted Postgres; the contract is already documented

The target is **self-hosted Postgres**, not the provider's managed database. This is already the
repository's path: `scripts/selfhost-prelude.sql` recreates the roles, schemas, and extensions
assumed by the dump, and
`auth.uid()` continues reading `request.jwt.claims` (`scripts/selfhost-prelude.sql:88-94`) — the
same contract current RLS policies rely on. The stated limitation is honest and unchanged by this
decision: login and uploads still require real Supabase while D1 remains in effect
(`docs/deploy-selfhost/README.md:94-96`).

### D3 — Migrate one domain at a time, leaving PostgREST running for the rest

Each domain switches clients in its own commit. The product remains complete throughout: domains
not yet migrated continue using PostgREST, and reverting a domain means reverting one commit.

**Dual-write is infeasible and explicitly rejected.** This is not a preference: the database has
187 triggers and 416 functions that write on their own (`supabase/baseline.sql`,
`supabase/migrations/`). There is no way to "write on both sides" when one side is the database
itself — the second write happens without the code knowing, and divergence is silent. There must
never be **two owners of the same table at once**; a migration window of minutes per domain costs
less than any reconciliation mechanism.

### D4 — `lib/tarefas` is the pilot, and it is already in PR #3867

`lib/tarefas` is the smallest end-to-end slice: 11 files excluding tests, **9** `.from` calls in 4
of them, and **none** of the difficult cases — no `.rpc(`, PostgREST embeds, `.storage`, `.auth`,
or `.channel(`. It exercises the product's four execution paths (authenticated route, cron without
a session, Server Action, and library called by third parties) using the repository's most common
query pattern.

PR #3867 did exactly that in 20 files (+1,301/−627): the `lib/db/` boundary reuses `createPool` from
`lib/agent-engine/db/pool.ts:25-65` instead of instantiating another pool, and `lib/tarefas` now
has **zero** `@supabase` imports and **zero** `.from(` calls. This proves the adapter works; if it
did not, the cost of finding out would be 11 files, not 292.

### D5 — Proceed from F0 through F4; Auth comes last and is the only irreversible phase

| Phase | What changes | Reversible |
| --- | --- | --- |
| **F0** | boundary: `lib/db/` as the single entry point, with lint prohibiting `.from(` outside a list that only shrinks | yes, no runtime risk |
| **F1** | pilot `lib/tarefas` (done, #3867) | yes, revert the commit |
| **F2** | flat domains (no embeds or RPC) | yes, per domain |
| **F3** | domains with embeds and `onConflict` — explicit `JOIN` and nested mapping, with a JSON contract test | yes, per domain |
| **F4** | RPCs: `.rpc("x")` becomes `SELECT x($1)`, with `emit_event` handled in one place | yes; SQL functions do not change |
| **F5** | Storage (8 buckets, 24 locations) — only if D1 changes | copy, not move, until the bucket is deleted |
| **F6** | Auth — only if D1 changes | **no**: password hashes, TOTP secrets, and sessions cannot be recovered |

F5 and F6 are **not** part of this decision; they appear in the table to make clear what is out of
scope and why the boundary ends here.

### D6 — No phase ships without proof of isolation by `organization_id`

With `pg`, the service role no longer exists; there is a pool credential instead. For the 144 `lib/`
files that currently bypass RLS, behavior remains the same — they already filter `organization_id` manually
(`lib/supabase/admin.ts:4-17`). The risk is in the 17 user-scoped files and routes that depend on
`auth.getUser()`: there, an `auth.uid()` that does not receive `request.jwt.claims` can pass tests
and become a cross-tenant leak. Therefore, the exit criteria for **every** phase include a test
proving that a query without an organization filter returns zero rows — the harness already exists
(`tests/invariants/`, `vitest.db.config.ts`).

## Consequences

- **Installation operators:** no day-to-day change; Postgres remains the same, and migrated domains
  no longer depend on PostgREST to respond. The three runbook incidents can no longer occur in
  migrated domains.
- **Contributors:** `lib/tarefas` becomes the example to follow — SQL with `$1`, errors as
  exceptions, and an injected boundary. The `from().select().eq()` chain stops being the
  repository's idiom.
- **Tests:** each migrated domain replaces its chain fake with an ephemeral database. Test effort
  is on the same order as code effort — turning a "one-week migration" into six.
- **Pagination:** PostgREST silently truncated at `max-rows`; `pg` returns all matching rows. Every
  migrated query needs an explicit `LIMIT` or keyset pagination — otherwise the regression is in
  memory usage, not syntax.
- **Security:** tenant isolation stops being reinforced by the database in files that currently use
  the service role, and becomes a code discipline **proven by tests** (D6).
- **Rollback:** nothing in F0–F4 is irreversible — schema, functions, and data remain in the same
  Postgres instance, and each phase can be reverted by reverting its commit.

## Alternatives considered and rejected

| Alternative | Why not | Reconsider if |
| --- | --- | --- |
| **Dual-write** during migration | 186 triggers and 416 functions write to the database on their own: code cannot write "on both sides" of a write it did not perform. The cost is silent divergence, not code | never, while the schema has write triggers |
| **Leave all of Supabase now** (Auth + Storage + Realtime in one move) | Expands scope to components the issue does not request, one of which is irreversible; turns a phased migration into a platform rewrite | after F4, with a separate decision and new ADR |
| **Keep PostgREST and pay more/upgrade compute** | Resolves today's quota issue but preserves both structural incidents (gateway replay, silent `max-rows`). This is a patch, not a decision | if operating self-hosted Postgres proves more expensive than the provider — an operational, not code, decision |
| **ORM (Prisma/Drizzle) over the database** | The schema is handwritten across 616 migrations with 416 functions and 186 triggers; an ORM would cover reads and misrepresent the rest, while hiding the `LIMIT` D5 requires us to make explicit | if the migrated surface were only CRUD without functions — it is not |
| **One big-bang PR for all 728 files** | Without a per-domain window, there is no per-commit rollback; reviewing 292 files at once is not a review | never |
| **Replace Auth at the same time** | 58 production `auth.getUser()` calls authorize every route; migrating password hashes, MFA, and PKCE is a project, not a task | separate owner decision with its own budget |

## What this ADR does not decide

- **Migrating Auth, Storage, or Realtime.** They remain on Supabase under D1; moving any of them
  requires its own ADR.
- **The Postgres provider and operations** — where it runs, who handles backups, PITR, and version
  upgrades. D2 sets the destination (self-hosted), not the infrastructure provider.
- **Performance and capacity:** no latency, pool, or per-query cost targets.
- **The internal ordering of F2 and F3 domains**, or the schedule estimate — these belong in the issue plan.
- **What happens to `emit_event`** beyond "handled in one place" in F4.

## Acceptance

**Accepted by the maintainer on 2026-11-03**, with D1–D6 as proposed in issue #3715 on 2026-11-02.
Acceptance does not migrate anything: F1 is already implemented in PR #3867, and the next
deliverable is F0 (the boundary and lint), followed by F2, one domain at a time, each with an
`organization_id` isolation test (D6).

To see what has reached `main` and what is in a PR:
`git log --oneline origin/main -- lib/agent-engine/db/pool.ts` and the `lib/tarefas` diff in #3867.
