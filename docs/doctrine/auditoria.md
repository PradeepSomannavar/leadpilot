---
type: doctrine
project: DeskcommCRM
---

# Audit log and retention

> Extracted **verbatim** from `CLAUDE.md` («Audit log» section) so the input file fits into the
> Claude Code 40k character limit. `CLAUDE.md` keeps the hard rule and points here;
> here is the complete text, with reasons and measurements. In disagreement, **this** text is valid (it is the original, copied literally), and `CLAUDE.md`'s summary is corrected.

- Every successful POST/PATCH/DELETE mutation → 1 entry in `api_audit_log` (fire-and-forget, p99 ≤500ms)
- **A round of cron that did nothing is NOT mutation and does not audit** — and the one that did, audits. `routing-worker` (1×/min) and the extinct `attendant-heartbeat` (1×/5min, removed in #720) audited unconditionally: ~51,840 lines/month in an installation that serves no one, and in a real VPS **95% of the audit log** was an empty cron hit (`docs/testing/user-journey-map.md`, finding 17). The right guard is to *audit when there was an effect*, never *stop auditing* — both directions are measured by `tests/unit/cron-audita-so-quando-ha-efeito.test.ts`, which scans the AST of **every** route from `app/api/v1/cron/`
- Audit is append-only to PostgREST roles, and this is from SCHEMA and not from prose: `anon`, `authenticated` and `service_role` have no UPDATE GRANT, DELETE **nor TRUNCATE** in `api_audit_log` — **nor `service_role`** (migration 0258). The owner (`postgres`) can do anything, as with any table: the guarantee is about the roles that PostgREST assumes, never absolute. To check the source instead of believing this line:

  ```bash
  psql "$SUPABASE_DB_URL" -c "select grantee, privilege_type from information_schema.role_table_grants
    where table_schema='public' and table_name='api_audit_log'
      and privilege_type in ('DELETE','UPDATE','TRUNCATE')
      and grantee in ('anon','authenticated','service_role','PUBLIC');"
  ```

The expected result is **empty**. Without the `grantee` filter, the lines appear
from the owner `postgres` — and they are not defective.

**Until 0258 the first sentence of this item was false in the real Supabase, with the
green gate.** Every Supabase project is born with a default ACL of TABLES in
`public` that grants everything to the three roles — check with
  `select defaclacl from pg_default_acl where defaclobjtype = 'r' and defaclnamespace = 'public'::regnamespace;`
—, and the enumerated `GRANT` that the dump emits for this table only ADDS, not
withdraw. With the service key, which ignores RLS, a chosen line from the audit
it was erased or rewritten by REST; `anon`/`authenticated` they just didn't do it
because RLS does not have an UPDATE/DELETE policy.

**The lesson that survives the repair is about the ruler, not the grant.**
`tests/invariants/retencao-poda-e-expurgo.test.ts` probe turned green twice
times measuring the wrong universe: first asking just for DELETE/UPDATE with
TRUNCATE granted next; then asking for the three in a Postgres where the
`scripts/test-db.sh`'s prelude reproduced Supabase's default ACL just to
FUNCTIONS — a bench where the defect could not exist. Since issue #887
prelude also reproduces that of TABLES, and that probe started to measure Supabase.
The self-controlled test continues to be
  `tests/invariants/audit-log-sob-o-default-acl-do-supabase.test.ts`: concede o
default ACL to the table, reapply the 0258 block extracted from the baseline and only then
probe. **Enumerate privileges in the dump does not protect any table in Supabase
real**; what protects is `revoke` explicit in the appendix. What tables to dump
enumerates instead of `GRANT ALL`:

  ```bash
  grep -nE '^GRANT [A-Z,]+ ON TABLE' supabase/baseline.sql | grep -v 'GRANT ALL'
  ```
- **Default 5 year retention, configurable, and now EXECUTED.** Purge is `public.fn_expurgar_auditoria_vencida` (`security definer`, **90 day floor within body**, revoked from anon/authenticated), called in batches by cron `app/api/v1/cron/data-retention` (daily). The knob is `AUDIT_LOG_RETENTION_DAYS`. **There is no cold/S3 layer** — the "hot 90 days, cold (S3) the rest" that this archive claimed for months never existed in code (2026-08-14 audit: zero instances of archiving), and a self-host has nowhere to archive: the client's Storage is the SAME 1 GB quota, already shared with `whatsapp-media`. To see what's in effect: `grep -n "RETENCAO_AUDITORIA_DIAS" lib/retention/politica.ts`
- Why a purge `security definer` is not a tamper port (the entire argument is in the 0167 migration header): it **has no row selector** — no org, actor, action, or id parameters, and the only predicate is `created_at < now() - N dias`; the floor lives **in the body**, not in the caller; is not reachable by REST; It is, since 0258, the **only** audit deletion within reach of the service key — and it doesn't choose a line, it only reaches the tip older than the floor; and **records the erosion itself** (`retention.sweep_run`, with the count, on a line too new for the next call to reach)
- Write failure in audit generates Sentry alert, does not block main mutation
