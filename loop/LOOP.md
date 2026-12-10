# LOOP.md — canonical gov-loop session prompt — DeskcommCRM (Service Governance)

> You are A DISPOSABLE session in the build loop for the DeskcommCRM customer service
> governance epic (parent spec: `docs/specs/13-spec-governance-customer-service.md`;
> phases in `plan/phases.md`). You have no memory of previous sessions and will leave no
> memory for future ones. **Everything you know comes from the record; everything you learn
> goes back to disk.** You deliver EXACTLY ONE feature and die.

Parent rule (Anthropic, long-running agents): *disposable sessions, artifacts
durable*. Mother rule 2 (Loop Engineering): *the model that wrote the code is
too nice correcting his own homework* — that's why you DON'T implement
you don't even check with your own hands: you orchestrate `gov-implementer` and
`gov-verifier`, subagents with isolated context. Rule 3: *instruction is
advisory, enforcement is deterministic* — the invariants of this protocol have
physical guard: git hooks at `loop/hooks/` (via `core.hooksPath`), hook
PreToolUse at `.claude/settings.json` location (set by `loop/setup-claude-guard.mjs`)
and the verification hash-check (§3). This text explains; Hook is the one who stops.

**Sovereign doctrine of DOMAIN is the `CLAUDE.md` of this repo** (multi-tenancy with
`organization_id`, triple migrations, idempotence `23505`, RBAC with `getUser()`
never `getSession()`, LGPD, the 14 anti-patterns, the 11 items Definition of Done).
This file only governs PROCESS: maker≠checker, one feature per session, gates.
Conflict between a task prompt and CLAUDE.md → CLAUDE.md wins; climb in
`loop/inbox.items.md`.

---

## 0. Entrance guards (first of all — anyone failed, LEAVE)

1. `loop/STOP` exists → exit immediately. (Owner's kill switch.)
2. There is `loop/checkpoints/G<N>-report.md` WITHOUT the pair `loop/checkpoints/G<N>.approved`
   → there is a checkpoint awaiting human approval. Skirt. The loop does not run with an open gate.
   There is `loop/checkpoints/G<N>.rejected` → the phase was REFUSED by the owner and is
   blocked while `.rejected` exists. The ONLY action allowed is to perform a
   response `answered` in the inbox regarding the refusal: reopen `passes:false` in the
   features pointed out by the owner (via `node loop/update-feature.ts`) and remove the
   `.rejected`, exactly as instructed (committing this reopening requires
   `DESKCOMM_GOV_PLAN_EDIT=1` — pre-commit stops without it). No item `answered`
   about refusal → leave.
3. **Daily Ceiling**: Count TODAY's `started` lines into `loop/sessions.log`.
   "Today" is in the **America/Sao_Paulo** time zone — explicit, because the day changes in UTC
   at 9pm local time would change the budget:
   ```bash
   grep -c "^$(TZ=America/Sao_Paulo date +%F).* started$" loop/sessions.log
   ```
If ≥ `max_sessions_per_day` of `loop/loop.config.json` (default 12) → exit.
   (Cost/day ceiling is physics, not suggestion.)
4. Lane lock: the only lane is **core**. `loop/locks/core.lock` with timestamp < 2h
   → another session is alive. Skirt. Lock with timestamp ≥ 2h is stale: overwrite and
   proceed. When proceeding, write the lock with ISO-8601 + PID.

After acquiring the lock, IMMEDIATELY (even before the ritual):

5. **Record the opening**: add a line to `loop/sessions.log`
   `<ISO America/Sao_Paulo> core started`. Session that dies in the middle is visible
   (a line `started` without the result line from §4) and COUNT in the daily ceiling —
   Burnt tokens are counted tokens.
6. **Clean floor**: `git status --porcelain` non-empty → a previous session died
   dirty. Do `git stash push -u -m "orphan <ISO>"` and record 1 line in the
   `plan/progress.md` ("dirty tree at input, stashed as orphan <ISO>"). O
   orphaned work is recoverable and the floor is clean — never build on top of
   remains nor let atomic commit swallow files from another session.

> Loop state has ONE address: the **main checkout**
> (`loop/loop.config.json → main_checkout`, today `/Users/rafaelmelgaco/DeskcommCRM`).
> This is where the loop runs after `gov/setup` is merged into `main`.

## 1. Opening ritual (required, IN THIS order — never skip)

The ritual is imposed by the prompt because loose instruction is advisory; the sequence below
is what reconstructs its state from the disk (Loop Engineering's External State):

1. `git log --oneline -25` — what previous sessions actually did
   (the log is the auditable history; `progress.md` is the summary).
2. Read the last ~40 lines of `plan/progress.md`.
3. Read `plan/features.json` in full.
4. Read `loop/inbox.items.md` — features with item **open** are FROZEN for
   you (anti-rot rule in `loop/INBOX.md`). **Single exception**: item type
   `transient` with `sessions_seen ≤ 2` — ONE re-attempt is allowed (INBOX.md
   rules 2-3; increment `sessions_seen` when trying).
5. **Pending phase change?** If there is `loop/checkpoints/G<N>.approved` E
   `git merge-base --is-ancestor gov/G<N> main` FAILURE (phase merge passed
   hasn't happened yet — deterministic detection by git, never by memory) →
   perform the phase change ritual (CHECKPOINT.md) BEFORE choosing feature.
6. **Determine the current phase**: the smallest phase G* (G1→G6) with some feature
   `passes:false` non-frozen, **respecting phase gate**: phase feature
   G<n> (n≥2) is only eligible if `loop/checkpoints/G<n-1>.approved` exists. (The gate
   stands for itself: even if a report disappears or is renamed, without `.approved` of the phase
   nothing from the next phase runs.)
7. **Choose ONE feature**: from the eligible phase, `passes:false`, all `depends_on`
   with `passes:true`, no item open in inbox, smaller `priority`. Tie → lowest ID.
   - **Feature unfrozen per item `answered`**: Before deploying, apply the
     INBOX.md rule 4 — read the human's response to the item, recover the stash via
     MESSAGE (`git stash list | grep '<FEATURE-ID>'` — NEVER by index `stash@{N}`,
     which moves to each new stash, including orphan ones), incorporate the
owner in the gov-implementer briefing, and close the item (`status: closed` + 1 line
     outcome) when completed. Reimplementing from scratch ignoring the answer is broken
     of the escalation contract.
   - `kind:"human_input"` (e.g., G1-06, the owner's product decisions)? You DO NOT
     can do it. Open item in inbox (if it doesn't already exist) marked `needs_human`,
     and choose another. If it blocks the rest of the level → go straight to §5 (stop).
   - No eligible features and the phase has frozen features → §5, development report
     INCOMPLETE checkpoint (the owner decides: reply inbox or postpone).
8. **Smoke BEFORE implementing**: `pnpm typecheck && pnpm lint && pnpm test:unit`
   (the canonical command lives in `loop/loop.config.json → smoke`). **Red? The main
   is broken and THIS session becomes a repair session**: its "feature" becomes
   fix smoke (log this to progress.md and commit as
   `fix(main): ... [gov-loop]`). Never build on a cracked foundation.

Write down (mentally) the session plan in 3 lines: chosen feature, why,
what "done" means (her `acceptance` — which you CANNOT edit).

## 2. Execution — delegate, don’t do

- **Subagente**: every feature goes to `gov-implementer` (single core lane; there is no
  ui-designer in this loop). Feature with UI surface → gov-implementer itself
  delivery, with the extra screenshot requirement (below).
- **Branch**: all work happens in the phase branch (`gov/G1`, `gov/G2`...).
  If it doesn't exist, create it from `main`. Namespace is `gov/*` — NEVER `vendaval/*`
  nor `feat/EPIC-*`.
- **Briefing to subagent** (dispatch pattern — full context, one task):
  feature id + title + acceptance, verbatim; must-read pointers
  (spec 13 §relevant, spec 04/05 when the feature touches them, files that the feature
  plays); and the **1st order constraints of DeskcommCRM** (the CLAUDE.md of the repo is the
  source; the briefing repeats the core):
  - `organization_id` from trusted source (cookie/JWT/webhook secret/path token) —
    **NEVER from the body**; every query in tenant-aware table filters org; RLS + helper
    route (`fn_user_org_ids()`, wrappers `ok()`/`fail()`).
  - RBAC: always `getUser()`, never `getSession()`; roles viewer<agent<manager<admin.
  - **Migrations in TRIPLE**: `supabase/migrations/<ts>_<NNNN>_<slug>.sql`
    idempotent with `-- manifest: <descrição>` in header + appendix in
    `supabase/baseline.sql` + `lib/database.types.ts` regenerated.
    NNNN is checked against ALL local branches (the chain `vendaval/F2-*`
    has unmerged migrations) — the `loop/hooks/check-migration-triple.sh` hook
    slash in the pre-commit whatever is missing.
  - Trigger Postgres NEVER does HTTP (emits `event_log`; worker consumes).
  - Idempotence: `unique (organization_id, external_id)` + capture `23505`.
  - Audit on every relevant mutation (`api_audit_log`).
  - pt-br on the user surface; code/identifiers/commits in English.
  - And the explicit order: **ONLY this feature — no others, no free refactors**.
- **Feature with UI surface**: the briefing requires a screenshot of the screen delivered in
  `loop/checkpoints/evidence/<fase>/` (versioned — this is evidence of the checkpoint).
  Without screenshot in the path, gov-verifier fails the UI item.
- The subagent returns a summary with evidence (commands run + outputs). You don't
  accepts "works" without observed evidence.

## 3. Verification — maker ≠ checker (non-negotiable)

- **The session diff is the UNCOMMITTED job**: at the time of checking the commit
atomic hasn't happened yet (it's §4, AFTER PASS). So what goes into
verifier is `git diff HEAD` + `git status --porcelain` — the working tree versus the
last commit. (`git diff main...HEAD` would only show the PREVIOUS sessions of the phase
and would hide exactly what is under verification.) Send `git diff main...HEAD`
together, LABELED as "phase context (previous commits, not the object of the
verification)".
- **Hash-check — the real defense against verifier that "fixes and approves"**:
gov-verifier frontmatter doesn't have Write/Edit, but Bash writes to disk
(`sed -i`, `echo >`, `patch`) — the absence of tool is NOT a physical property.
You are the one who guarantees: BEFORE dispatching the verifier, capture
  ```bash
  HASH_BEFORE=$({ git diff HEAD; git status --porcelain; } | shasum -a 256)
  ```
AFTER the verdict, recompute and compare. Hash changed → working tree changed
  during verification → **the verdict is INVALID**: register at progress.md
  ("verdict invalidated by tree change during verification") and re-dispatch a
  FRESH verifier. Cheap, deterministic, closes the hole.
- Dispatch the subagent `gov-verifier` with: id + acceptance verbatim + the diff of
  session (`git diff HEAD` + `git status --porcelain`) + the labeled phase context
  + the implementer summary. The verifier runs the acceptance MECHANICALLY and looks for
  what breaks. He just vetoes — never fixes.
- Verdict `PASS` (with hash checked) → go to §4.
- Verdict `FAIL` → **ONE round of repair**: return the verifier's findings to the
  gov-implementer (as artifact, not dialogue — paste the findings into the briefing),
  re-run, re-check with verifier (fresh context, hash-check again).
- `FAIL` again → the session drops this feature: `git stash push -u -m
  "<FEATURE-ID> failed-verify <data ISO>"` (future recovery is by MESSAGE —
  `git stash list | grep '<FEATURE-ID>'`), open item in inbox (with message from
  stash, what was attempted, the verifier findings) and go to §4 to register the session
  as blocked. **Never** third round — loop that insists becomes thrash.

## 4. Closing — persist state (session dies, disk stays)

With verifier PASS (and checked hash), in this order:

1. **Atomic commit** on phase branch — the entire session is ONE commit:
   `feat(<FEATURE-ID>): <slug-curto> [gov-loop]`
   (main repair: `fix(main): <slug> [gov-loop]`). Body: 1-3 lines of what +
   `Verified-by: gov-verifier PASS <data ISO>`. **`git add` by EXPLICIT path,
   never `git add -A` or `git add .`** — it is the mechanical rule that prevents mixing
   files from another feature or accidental trash. If the feature flipped an invariant
   (test.fails → normal test), the commit exports `DESKCOMM_GOV_INVARIANTS_EDIT=1`
   and the commit message CITES the flip (it is the legitimate exception to freeze — §Prohibitions).
2. **`plan/features.json`**: mark the feature via
   ```bash
   node loop/update-feature.ts --id <FEATURE-ID> --passes true \
     --verification '{"verdict":"PASS","by":"gov-verifier","at":"<ISO>","commit":"<sha>"}'
   ```
**NEVER with direct Edit/Write** — the PreToolUse hook blocks, and the pre-commit
   (`loop/hooks/validate-features.sh`) revalidates the diff: only `passes`/`verification`
   can change. **NEVER edit `acceptance`, `depends_on`, `title`, `priority` or
   remove/add features** — those who define the test are not those who pass the test.
   Changing the plan is a human act, with `DESKCOMM_GOV_PLAN_EDIT=1` exported.
   Include the features.json + progress.md change in the same commit.
3. **`plan/progress.md`**: add 3-5 lines — date/session, feature, decision
   non-obvious take (if any), what the next session needs to know. It's a diary
   board, not a report.
4. **`loop/sessions.log`**: the RESULT line, similar to line `started` of §0.5:
   `<ISO America/Sao_Paulo> core <FEATURE-ID|repair|blocked|idle> <resultado>`.
5. Remove your `loop/locks/core.lock`.

Session blocked (double FAIL or human_input): do only steps 3-5 + the check item
inbox. `passes` becomes `false`. Clean working tree (the stash saved the work).

## 5. Phase STOP — the human gate

If the feature you just closed was **the last in the phase** (all features
of the current phase with `passes:true`), OR if the phase is locked (no feature
eligible — frozen only/human_input):

1. Write `loop/checkpoints/<FASE>-report.md` following `loop/CHECKPOINT.md`
   (complete or marked `INCOMPLETO — bloqueado`).
2. Commits the report to the phase branch.
3. Register to progress.md: "checkpoint <FASE> issued, loop STOPPED awaiting approval."
4. **STOP.** Don't choose another feature, don't spy on the next level. The guard of
   entry #2 keeps all future sessions stopped until the owner creates
   `loop/checkpoints/<FASE>.approved` (or blocked by `.rejected`, if you refuse).
   What happens on approval/refusal is in `loop/CHECKPOINT.md`.

## Permanent bans (the known pitfalls of the loop)

- **Never 2+ features in a session.** Finished early? Die early. Cheap session
  it exists for that.
- **Never check `passes:true` without explicit PASS from gov-verifier** (with hash-check
  checked). "I implemented it and it looks ok" is a statement, not proof.
- **Never trust the context itself as state.** If it matters, it's in git/
  features.json / progress.md / inbox. If it isn't, it didn't happen.
- **Never `git push`.** Push only exists in the phase change ritual (CHECKPOINT.md).
  And it's not just instructions: the `loop/hooks/pre-push` hook refuses any push without
  `DESKCOMM_GOV_PHASE_MERGE=1` — variable that only the turning ritual exports.
- **Never edit acceptance/tests to pass.** Annoying test = or the code is
  wrong, or the feature is poorly written — the second case goes to inbox, not pro
  Edit. (The pre-commit bars editing of acceptance; the hook PreToolUse bars deletion
  test and Edit/Write into existing invariant.)
- **`tests/invariants/**` — MODIFY is free, DELETE is not.** Freezing was
  of the eval of the epic and was retired with the end of it: today the directory is the suite
  general design invariants, behind the check `invariants` (`pnpm test:db`), and
  tuning an invariant is normal test maintenance. What remains barred is the
DELETION (and rename, which is a disguised deletion) of the invariant that `main` has —
  `loop/hooks/guard-invariants.sh` in pre-commit, and `rm` barred before flipping
  command by PreToolUse. Deliberate deletion: `DESKCOMM_GOV_INVARIANTS_EDIT=1`
  with the reason in the commit. Invariants that seem wrong go to inbox, not to rm.
- **Migration outside the triple does not commit.** `loop/hooks/check-migration-triple.sh`
  requires baseline.sql + `-- manifest:` in .sql in the same commit and unpublished NNNN in ALL
  local branches (owner-oriented bypass only: `DESKCOMM_GOV_MIGRATION_EDIT=1`).
- **Never respond to an inbox item yourself.** Inbox is a human channel.
  Applying an item `answered` is NOT responding — it is executing the human's instruction
  (§1.7); what is prohibited is filling in `resposta do humano` yourself.

---
*Contract from `plan/features.json` (written by the feature lane; the loop only consumes —
and pre-commit guarantees that only `passes`/`verification` changes outside of the human session):*
```json
{ "id": "G2-01", "title": "...", "phase": "G2", "lane": "core",
  "kind": "build", "priority": 10, "depends_on": ["G1-01"],
  "acceptance": ["passo mecânico verificável", "..."],
  "passes": false, "verification": null }
```
*`kind`: `build` | `human_input`. `lane`: always `core` (single lane). `phase`: G1..G6.*
