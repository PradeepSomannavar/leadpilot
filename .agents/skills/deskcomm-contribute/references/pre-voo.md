# Preflight, item by item — what each line in `pre-voo.sh` means and what to do

The script measures; this page explains what to do with each result. The order reflects how
**often each item causes a PR to fail triage** (measured from August and September 2026 triage reports).

## A. What CI checks automatically (run before opening the PR)

| gate | command | common failures |
|---|---|---|
| `verify` | `pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell` | type errors, lint, named channel outside `lib/channels/`, unit test, setup kit |
| `invariants` | `pnpm test:db` (Docker) | baseline in install **and** update mode, RLS, RBAC, exposed functions |
| `build-and-size` | `pnpm build` | broken import, page that does not compile |
| `e2e` | see `receita-e2e-local.md` | orphaned spec, broken screen |
| `imagens-ok` | (CI only) all three Docker images build and the app **starts** | `Dockerfile*`, `docker-compose*`, setup kit |

The list above goes stale: verify it with `gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`.
`pre-voo.sh` does this when `gh` is authenticated.

## B. What only triage checks (`pre-voo.sh` measures these)

### Stale branch and overlapping changes
`⚠ branch N commit(s) atrás` → `git fetch origin && git merge origin/main` (or `--ff-only` with no
own commits). CI measures the branch, not the merge (`strict=false`): green on a stale branch does
not prove what will be merged. The overlap list identifies files where conflicts may occur—merge
now, not when the PR is ready.

**Merge conflict:** read both sides. The shared delimiter is the starting point; the right answer
is usually the **combination**, not one side. Then run `pnpm typecheck` and the suite—and commit the
resolution: a merge resolution remains on disk only until committed.

### New file outside product directories
This is almost always the contributor's installation leaking into the PR (`.env`, logo, edited
Compose file, custom script). If it belongs to the product, move it to the right directory; if it
is yours, remove it from the commit (`git rm --cached`).

### Secret in the diff
Connection string with a password, `sk-ant-`/`sk-or-` key, `sbp_` token, JWT, or password hash.
**Remove it and rotate the key**—Git history does not forget. If you already pushed, rotate it
before doing anything else.

### Installation branding or config in the diff
`DEFAULT_APP_NAME`, `APP_NAME=`, color, app URL, `.env`. Branding lives in the database
(`platform_branding`, `organizations.settings.branding`) and under Settings › Brand; `.env` only
provides seed values. Editing the constant changes the product for everyone, and your branding
disappears on the next update. See `docs/white-label.md`.

### New `console.log`
`pnpm lint` only warns (`no-console: warn`), so it passes; triage rejects the change. Use
`lib/logger.ts`. To see all warnings in your changed files:
`pnpm exec eslint --max-warnings=0 $(git diff --name-only origin/main...HEAD -- '*.ts' '*.tsx')`.

### Migration
The triple is indivisible: file in `supabase/migrations/`, **idempotent** appendix in
`supabase/baseline.sql` (`add column if not exists`, `create ... if not exists`,
`create or replace function`, `drop policy if exists` + `create policy`), and a `-- manifest: <o quê e por quê>` line in the `.sql` header (not in `MANIFEST.md`).
The self-host setup kit applies **only the baseline**—a migration without an appendix does not exist for installed users.

- `NNNN` and timestamp must be unique in the CHECKED POPULATION: the PRODUCT main (the remote
  pointing to `melgarafael/DeskcommCRM`, whatever its name—on a fork, `origin/main` is the fork's
  main), plus `refs/heads` and `refs/remotes`. Open PRs are excluded and declared separately;
  `pnpm checar:colisao-de-migration` checks them (issue #1273). `NNNN` comes from the canonical filename position
  (`^[0-9]{14}_([0-9]{4})_`), never from `_NNNN_` in the slug. When renumbering, change the
  timestamp too: changing only `NNNN` creates timestamp collisions.
- Tenant-aware table: `organization_id uuid not null references organizations(id) on delete cascade`,
  `enable row level security`, policy `tenant_isolation_<tabela>_all` via `fn_user_org_ids()`, and the
  table must be added to the `TABLES` list in `tests/invariants/rls-isolation.test.ts`—there is a
  generic gate for "RLS enabled," but not for "correct policy."
- New function in `public`: `revoke execute on function ... from public, anon;` and `grant` only
  to the roles that need it. There are **two** sources of `EXECUTE`; revoking from only one leaves
  the function exposed as an RPC.
- New constraint: fix existing data **first**, in the same appendix; otherwise `update.sh` breaks
  on a clone with dirty data.
- Column containing personal data: add it to the anonymization cascade
  (`grep -n fn_lgpd_cascade_redact_contact supabase/baseline.sql`).
- Never edit an already-applied migration: add a new forward fix and another appendix.

### Manually edited CHANGELOG
Hand-written `## [1.x.y]` is a **blocker**: release cutting is automatic, and a manual section once
nearly published a version when a PR was merged. Remove it and add a fragment in `.changes/`.

### Fragment in `.changes/`
Only the **format** is gated (`pnpm release:conferir`); whether a fragment is needed is a human
decision. Rule: will the VPS operator notice the change? Then add a fragment. Use `exige_acao`
only when the operator must do something (for example, provide a new required variable — in which
case `install.sh` must prompt for it).

### New env var
Add it to both files (`.env.example` **and** `lib/env.ts`), with a default that does not break
existing installations. A new variable using `required(...)` needs an `exige_acao` fragment and an
installer prompt.

### Authority document changed
Reread **only** state claims in the section you changed ("required," "not yet," "N of
M," "today") and replace numbers with commands where possible: a corrected number will go stale
again; `run this to find out` will not. Do not search the entire repo.

### Missing test
Changed behavior without a test? Write a test that fails without your change. Then
**commit and sabotage**: revert only the fix line (never the commit), predict how many cases fail
and which ones, run the test, check, and restore. Test pattern: any recent `tests/unit/*.test.ts`—
header describing the motivating defect, non-vacuity guard, and assertion on the value (not merely
its presence).

### Acceptance case involving an AI agent
Every acceptance case that goes through the agent **must be paired** with a direct measurement of
the tool using the **same raw input**—not "in addition to" but "together with"; **the pair is the
unit**. One side alone does not say what was measured. Run both (through the UI and agent, and by
calling the tool directly), include both measurements in the PR, and count the case as evidence
only when they **agree**. Agent passes while the tool fails means you measured the model's ability
to compensate for the tool; the defect remains. This happened with `"quero 2 iphone 15"` (#476),
which passed a suite expected to catch it. The rule is in
[`docs/doctrine/paired-verification.md`](../../../../docs/doctrine/paired-verification.md). The pair **does not**
replace proof through the screen.

### New e2e spec
Add it to `SPECS_PARTE_N` in `.github/workflows/e2e.yml`, or to `FORA_DO_CI` **with a written reason**
(`grep -ciE "waha|resend|nuvemshop|redis" <spec>` tells you whether it depends on a service CI does not have).

### Commit identity
`root@vps…`, `@localhost`, or an empty email: GitHub does not associate the commit with an account. Before pushing:
`git config --global user.email "<e-mail da sua conta>"` and, for your commits,
`git rebase -i` **only if you have not pushed yet**. If already pushed, leave it as-is and ask in
the PR for `.mailmap` credit (evidence is required: the API must associate the email with the account).

## C. What to declare as NOT MEASURED

Anything requiring resources you do not have: a real VPS (`vps-fresh-onboarding`, the kit's external
GET), WAHA, Resend, Docker. In the PR body, write "I did not measure X because Y." The maintainer
will measure it — that is the public agreement in the PR template.
