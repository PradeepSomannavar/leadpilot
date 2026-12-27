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

Checkpoint 2026-12-27: `feat/english-code` at `87ee3e3155` (#59). W1 integration, W2 maps,
W3-01 identifiers, W3-02 paths and W3-03 schema merged. Never replay moves or reopen title audits.

| State | Task | Exit / handoff |
|---|---|---|
| **Active** | W3-04a–h | Drafts #60 (a), #61 (b), #62 (g); e in progress. Preserve worktrees. Finish e → c → d → f → h, then verify all eight together before advancing. |
| Awaiting deletion approval | Legacy installer retirement (replaces W4-KIT) | First cleanup before additional translation. Audit live dependents before each removal; prove retained Docker and shared checks still work. |
| Waiting for callers | W3-05 | Fix confirmed baseline defects, then run DB invariants, update with data, fresh bootstrap and login, and contact/deal/agent smoke. |
| Waiting for DB proof | W3-06 → W3-07 | Routes and registrations, then contracts. One writer at a time across the tree. |
| Waiting for contracts | W4 | Translate retained product strings, input, branding and essential operating instructions. Defer Brazil-specific compliance copy pending product review. |
| Waiting for integration | W5 / review | Run final gates on one candidate SHA. Owner reviews promotion of that verified candidate to the private fork's `main`. |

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

## Installer and regional scope

- Retire `hostgator-setup-kit/` and entries used exclusively by the legacy installer: scripts,
  docs, tests and CI references. Keep Dockerfiles, Compose, image publishing, and shared build,
  bootstrap, database and verification tooling. Detach any retained gate from the kit before
  deleting its dependency. An installer replacement is separate work.
- Defer translating Brazil-specific LGPD copy and country-specific compliance materials.
  Preserve existing privacy workflows, tenant isolation, access control, auditing, retention
  and consent. Any feature removal or jurisdiction-specific replacement needs a separate,
  approved scope.
- Review other deletion candidates before assigning translation. Require caller checks and
  explicit approval for each product feature proposed for removal.

## Finish W3-04 without replaying work

Use a disposable integration worktree to test cross-ticket dependencies. Keep database-facing
strings and stored JSON aligned with the five maps; preserve public route and payload contracts
until W3-06/W3-07. Run each focused check after its input changes; run the full gates once on the
assembled candidate. No worker modifies the baseline, generated types or historical tracker.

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
  config, package and release parsers for one owner each. Translate maintained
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
Verify login, CRM, messaging, agent execution, tenant isolation and the retained Docker deployment. Audit remaining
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
