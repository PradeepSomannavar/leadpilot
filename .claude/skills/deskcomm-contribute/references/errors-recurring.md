# The most common contributor PR failures — measured, with PR numbers

Source: triage reports from August and September 2026, the triage procedure, and fork PR history
(10 of the ~40 most recent were closed without merging). Ordered by frequency.

| # | Failure | Where it happened | How to avoid (measured by `pre-voo.sh`) |
|---|---|---|---|
| 1 | **Migration missing its triple or reusing a number.** Renumbered 11 times since August; 5 PRs competed for `0161` in one round (issue #285) | #418, #465, #501, #518, and others | `pre-commit` hook + "Migration" item in preflight; use an unused `NNNN` and timestamp on `origin/main`; renumbering also changes the timestamp |
| 2 | **Fork-specific config or branding in the PR** — client name, logo, `.env`, edited compose file, images published in the fork's namespace | #465 (7 files with client branding merged without conflict), #518, #596, #600, #605 | create the branch from `origin/main`, never the fork's `main`; preflight "branding/config" item; branding belongs in the UI, not code |
| 3 | **Manually written `## [x.y.z]` release section in CHANGELOG** — releases are cut automatically, and a manual section nearly published a version on merge | #354, #518, #588 | fragment in `.changes/`; preflight "CHANGELOG" item |
| 4 | **PR opened from the fork's `main`** (includes everything in the contributor's installation) | #418, #465 | `git switch -c fix/… origin/main` |
| 5 | **Author closes their own PR** thinking they "made noise" or "opened it in the wrong place" (six times; one was closed 36 seconds after opening, taking a real bug with it) | #515, #547, #588 | never close it; a workflow paused for approval is normal on a first PR (`depois-do-pr.md`) |
| 6 | **Commit attributed to `root@vps` or someone else's name** — the work disappears from the profile | #569-#571 (`root@vpsbr-…`), #352 ("SoftIA Backup Agent") | `git config user.email`; hook warns; `.mailmap` grants credit only with evidence |
| 7 | **Behavior change without a test**, or a test that does not fail when the fix is removed (an unguarded second entrance) | #474 and others | guide step 5: test + sabotage with predicted failure count |
| 8 | **Works on a fresh install but breaks existing users** — new constraint on existing data; new required env var without a default | triage report 13 | repair data before adding the constraint; give env vars defaults; use `exige_acao` fragment when there is no workaround |
| 9 | **Product decision embedded in code** (changing a business rule to suit one case) | #406 (silence AI), #518 | raise it as a question in the PR body, not code; never invent an undocumented rule |
| 10 | **Branch is behind** — CI is green on the branch, but merge conflicts; maintainer pre-commit hook reports the main merge (issue #374) | recurring | guide step 1; merge early |
| 11 | **Internal vocabulary leaking into the UI** or Portuguese text outside the i18n dictionary (the Spanish guard cannot detect `t(<variable>)`) | #631, #600 | `lib/i18n/dicionario.ts`; `docs/doctrine/separacao-utterance-and-operations.md` |
| 12 | **UI offers something the engine ignores** (decorative control: UI saves it, runtime never reads it) | #295 (five controls) | Living System invariant 6: every knob has a reader — cite the file that reads it |
| 13 | **Provider named outside `lib/channels/`** | recurring | `pnpm lint:channels` rejects a new offending file — and files that are fixed but remain on the debt list |
| 14 | **`vitest run tests/unit` instead of `pnpm test:unit`** — smaller green run, 178 files omitted | measured in an internal PR | always run `pnpm test:unit` without a path; do not truncate output |

## What is NOT your fault (and has alarmed contributors before)

- Workflows "waiting for approval" on a first PR — GitHub policy; a maintainer approves them.
- Failures in files you did not touch: `Test timed out in 15000ms` across dozens of files means
  machine saturation (`uptime`); `address already in use` indicates the runner. Read the log for the
  failing **step**, not the summary. Re-run in isolation before attempting a fix.
- Missing release fragment, migration collision with an open PR, conflict with `main`, visual proof:
  the PR template says these are **our** responsibility. Do what you can; disclose the rest.
