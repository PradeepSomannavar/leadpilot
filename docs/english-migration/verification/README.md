# W1 verification checkpoint

## Resume here

1. Use the private `PradeepSomannavar/leadpilot` repository, branch `en/W1-integration`.
   Do not modify upstream, `main`, the root checkout or unrelated OpenCode configuration.
2. Read `latest.json`, then `../RESUME-W1-INTEGRATION.md`.
3. The tested source checkpoint is `332352a2b9f7ce518a0b6eb598f5232ffc6fe72a`,
   Git tree `38ff33e3fddb34085cd5a0b61f02951beb16172c`.
   Later evidence-only commits do not imply a different application snapshot.
4. Reuse completed results for unchanged source and environment. Do not repeat the whole suite
   merely because a new agent session starts.
5. Unfinished runs are **not passing results**. If the laptop shuts down, an interrupted command
   may need restarting. Preserve any completed per-file evidence before deciding what to rerun.
6. After each meaningful step, save the result, commit and push this private branch.
   Never force-push. These are WIP checkpoints, not release approvals.

## Evidence

- `latest.json`: pass/fail/blocked/unfinished ledger at capture time.
- `focused-regressions.json`: compact original regression results, excluding raw payloads.
  Two original source-contract failures were subsequently repaired and retested: 68/68 passed.
- `sql-preservation.json`: static SQL preservation evidence, not a database runtime test.
- Raw logs and the historical-deletion recovery archive are copied to the ignored directory
  named by `localEvidenceDirectory` in `latest.json`. They survive a normal shutdown but are
  **not uploaded to GitHub**. Do not delete `test-results/english-migration/`.
- Original recovery material and verifier scripts remain under
  `C:/Users/Asus/AppData/Local/Temp/opencode/`.

Raw logs may contain dynamic test payloads or local configuration; do not upload them without
review. Sanitized tracked summaries deliberately omit those values.

## Unfinished commands at checkpoint

| Check | Command / environment | Original log under temporary directory |
|---|---|---|
| Full unit | `pnpm test:unit --maxWorkers=4 --testTimeout=60000 --reporter=default --reporter=json --outputFile=...`; Git Bash first on PATH; Node heap 8192 MB | `w1-full-unit-r3-stopped.log` (no verdict) |
| Database | `CONFERENCIA_KIT_RELEASE=v1.113.0 pnpm test:db`; disposable Docker database | `w1-functional-db-pinned-release.log` |

The full unit runs were stopped by user decision to save the checkpoint: r2 after ~2h02 with
2 workers, r3 after ~38 min with 4 workers. Neither emitted a final JSON report, so neither has a
verdict. The 4-worker command above is the planned resume shape because the default reporter
prints finished files, making progress and hangs observable; `dot` prints nothing per test when
the output is redirected. See `w1-unit-runs.md` beside the logs.

The database rerun emitted three failing assertions before it was interrupted. All three were stale
expectations inherited from the migration base: the plan-limit SQL still returns `sem limite`
(null coalesce), and the English-only phase removed the Spanish dictionary, so the AI-balance
notice is stored in English. The invariant expectations were corrected to the measured behavior;
the SQL and runtime strings were not changed. The full database rerun is still pending and must
not be described as green.

Default Turbopack build is blocked by the shared external `node_modules` junction. A webpack
diagnostic build **passed with exit 0**. This does **not** establish a default-build pass.

Windows shell tests reach two mode-600 permission failures, which are environment-specific.
The full Linux shell suite now **passes with exit 0** on a fresh 11,798-file snapshot
(`w1-shell-linux-r6-pass.log`). Reaching that result required installing `procps` (the collision
gate uses `ps -p`) and the Docker CLI with Compose (the Supabase preflight validates the Compose
file) in the disposable container; neither required a product change. Earlier red runs and their
causes are recorded in `w1-shell-linux-diagnosis.md`, next to the raw logs.

When validating the rename maps after W1, call `check-contracts-map.mjs` with the migration base
as the third argument (`79e88b875`). Without it, the checker reads the current tree, where the
mapped names have not been applied yet, and reports false problems. With the base ref it reports
0 problems across all sections.

## Remaining scope

W1 is not declared fully complete. Nonessential historical/comment translation is deferred by
user decision. W3 exported-name/path/schema/route/contract application, remaining runtime English
work and final release validation remain. Do not restart obsolete translation workers or blindly
reapply old proposals. Do not weaken assertions to obtain a green result.
