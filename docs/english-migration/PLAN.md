# LeadPilot English migration — start here

**Goal:** an English application that can be installed, operated and maintained in English.
Prioritize the working product today. Report unfinished work honestly. This is the live queue;
`TRACKER.md`, `RESUME-*`, [the old plan](PLAN-HISTORY.md) and old prompts are historical.

## Paste this into any model

> Continue the LeadPilot English migration. Read `docs/english-migration/PLAN.md` first.
> Resume the active task in this worktree from its last verified checkpoint. Implement and
> verify the next unfinished change now. Do not restart analysis or replay previous work.
> Follow the ownership, checks and handoff rules. If blocked, give the exact blocker and next action.

For parallel sessions append `Assigned: W3-04e; base: <merged SHA>; worktree: <path>` with
the actual assignment. Without an assignment, use the active row only. One writer per worktree.

## Live queue — integrator updates this section only

Checkpoint 2026-12-18: `feat/english-code` at `c29fe0407c` (#58). W1 integration, W2 maps,
W3-01 identifiers and W3-02 paths merged. Never replay moves or reopen title audits.

| State | Task | Exit / handoff |
|---|---|---|
| **Active** | W3-03 · `en/W3-03-schema` | Implement the SQL renamer first. No schema code committed at checkpoint. See below. |
| Waiting for W3-03 merge | W3-04a–h | Parallel callers + tests on the same schema SHA. Integrate all eight; typecheck zero. |
| Waiting for callers | W3-05 | DB invariants, update with data, fresh bootstrap and login, contact/deal/agent smoke; align active chain checks and doctrine. |
| Waiting for DB proof | W3-06 → W3-07 | Routes and registrations, then contracts. One writer at a time across the tree. |
| Waiting for contracts | W4 | English product strings, input, installer, branding and operating instructions. |
| Waiting for integration | W5 / review | Reconcile failures and run final gates on the same candidate SHA. |

Advance only on verified merge evidence. Record task, SHA, measured results, residual issue and
next action here. If the queue lags Git, verify the merged diff before advancing. An open PR,
a local file or a historical green run is not a merge. Owner controls merges and releases.

## Start or resume in minutes

1. Check `git status -sb`, `git log -3 --oneline`, `git remote get-url origin` and the relevant
   diff, including staged/untracked files. Match the assigned branch and base. Resume existing
   work in place; never reset, overwrite another writer, or create a second copy of a half-done task.
2. Read [brief §§1–3 and 6](AGENT-BRIEF.md) and **only** the matching section of
   [W3](tickets/W3-apply.md) or [W4/W5](tickets/W4-W5-finish.md). This plan controls scheduling,
   scope and transition checks. Keep the ticket's technical requirements and security guarantees.
3. Use existing maps and scripts. Search narrowly; inspect summaries and failing examples,
   not entire dumps, generated types or test logs. Install dependencies only if missing or stale.
   Make the first reviewable change before another broad scan. Run it on a small sample, then batch.
4. After two failures with the same cause, stop repeating the command. Isolate one example,
   change the hypothesis, or record the blocker and continue independent work in scope.
   Never rerun successful checks on identical inputs without a reason.

**Git:** only `PradeepSomannavar/leadpilot`, `en/<ticket>` → `feat/english-code`.
Use `gh ... -R PradeepSomannavar/leadpilot` for PRs. No upstream, `main`, root checkout,
force-push, release or automatic merge. New worktrees start from the verified integration SHA.

## Active W3-03: next executable steps

1. Five `maps/05-db` files already checked against `c29fe0407c`: zero problems/conflicts.
   Recheck only if inputs changed, against the **old** schema. Write
   `tools/english-migration/sql-rename.mjs` now. Merge maps in memory, preserve literals/comments,
   distinguish table-specific columns and values, SQL function bodies, dynamic SQL, JSON and
   derived object names. Test ambiguous cases (`origem`, `fixo`, `aberto`, bucket vs module `propostas`).
2. Reuse local scratch `test-results/english-migration/w3-03/` if present and verified:
   `clean-dump-raw.sql`, `catalog2.json`, `seed-public.sql.utf8`, `seed-buckets.sql.utf8`.
   Original disposable PG15: `w3-03-pg`, database `postgres`. Never overwrite the reference DB.
   If missing, reconstruct once from the pre-change baseline at the checkpoint SHA using the
   `scripts/test-db.sh` prelude and `pg_dump --schema-only --no-owner` for public/private.
3. Restore missing extension setup (including `unaccent`), Storage policies/buckets, Realtime
   membership, seeds, role settings and revokes. Compare effective permissions by role and
   signature under identical default ACLs. Preliminary comparison flagged 642 possible extra
   `anon` grants on an **unrenamed trial restore**; confirm with `has_function_privilege`.
   Compare RLS, policies and trigger order per table/timing/event. Preserve order on every change.
4. Follow all W3-03 dynamic dependencies, including paired app callers, replay compatibility,
   LGPD registry, skill IDs, interface presets, config keys, conversion prefixes and kit steps.
   Move the old chain once, regenerate types via `scripts/generate-e2e-database-types.sh` method,
   align bootstrap and harness. Prove fresh install and repeat application with
   `psql -v ON_ERROR_STOP=1`; preserve update checks. Do not skip failures.
5. Run `pnpm typecheck`; count TypeScript diagnostics, group by path and include the measured
   total in the commit message. Only expected schema-caller errors may cross this boundary.
   Give W3-04 the merged SHA, diagnostics by owner and exact outstanding runtime strings.

## Parallel ownership and exclusions

- W3-04: **a** `lib/agent-engine/`; **b** `lib/ai/`; **c** remaining `lib/a*`–`lib/l*`;
  **d** rest of `lib/`; **e** `app/api/`; **f** rest of `app/`, `components/`, `hooks/`;
  **g** `workers/`, `scripts/`, active course seed code; **h** `tests/`. Colocated tests
  stay with their source. Generated types belong to W3-03 only. Integrator assigns gaps.
- One model can run these sequentially. With multiple models, use separate branches/worktrees,
  one owner per file. Share the merged plan and base SHA before dispatch. Workers report
  cross-scope references to their owner; only the integrator updates the queue. No simultaneous
  route/contract codemods on caller branches. Use current paths, not stale map locations.
- W4: partition by actual files before dispatch. Group source with assertions; reserve shared
  config, package, installer and release parsers for one owner each. Translate maintained
  prompts, UI, logs, emails, PDFs, developer-facing names/comments and essential operator docs.
  Preserve supported languages, input matching, legal meaning and third-party wire contracts.
- **Exclude from cosmetic translation:** evidence, historical SQL, old plans/reports, release
  history, experiments, triage, course prose, test titles and incidental fixtures. Regenerate
  mirrors and generated files from their sources. Exclusion never means deletion, ignoring
  live imports, skipping tests or leaving broken fixtures, paths, parsers or assertions.

## Checks and model handoff

Per batch: inspect the diff and old-name hits, run focused tests and lint applicable changed
files. Per ticket: run typecheck, related tests and relevant scoped scans; compare failures
to the base. W3-04 workers must clear owned diagnostics and introduce no regressions; report
other owners' errors separately. Review dynamic strings even if types pass. Keep wave gates.

Final candidate: `pnpm gov:verify`, `pnpm build`, `pnpm test:db` and `pnpm test:db:update`
on supported PG majors, `pnpm test:shell` on Linux, `pnpm test:e2e` on local seeded Supabase.
Verify login, CRM, messaging, agent execution, tenant isolation and installer. Audit remaining
Portuguese in active paths and record justified exceptions. No weakened assertions, skipped
coverage or raised timeouts. Report local and remote results separately; Actions billing was
blocked at checkpoint. Missing evidence is **unverified**, never a pass.

At each handoff use the existing PR description or, before a PR, the session handoff below.
Keep it under ten lines. Commit coherent changes using `en(<ticket>): <result>`. For a model
switch, reopen the same worktree and supply the handoff. For another machine, share a pushed
branch or PR; ignored scratch files do not travel.

```text
Task / branch / base / HEAD:
Completed changes and files:
Checks (command, exit, counts, candidate SHA):
Uncommitted work or local artifacts:
Blocker / exact failure / owner:
Next executable action:
```
