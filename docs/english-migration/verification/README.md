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
| Full unit | `pnpm test:unit --maxWorkers=2 --testTimeout=60000 --reporter=json --outputFile=.../w1-functional-full-unit.json`; Git Bash first on PATH; Node heap 8192 MB | `w1-functional-full-unit.log` |
| Database | `CONFERENCIA_KIT_RELEASE=v1.113.0 pnpm test:db`; disposable Docker database | `w1-functional-db-pinned-release.log` |

The database rerun has already emitted failing assertions, but no final result was recorded at
capture time. It must not be described as green. The Linux shell snapshot was prepared before the
evidence commit; no application changes were made between that snapshot and the source checkpoint.

Default Turbopack build is blocked by the shared external `node_modules` junction. A webpack
diagnostic build **passed with exit 0**, as confirmed by its completion notification. This does
**not** establish a default-build pass. Windows shell tests reached two
mode-600 permission failures. The Linux rerun has now completed with **exit 1** after reaching
installer assertions; its log ends with `FALHOU`. Exact assertion diagnosis and baseline comparison
remain. Do not attribute all shell failures to Windows. The completed Linux log is saved with the
local evidence snapshot named in `latest.json`; inspect it before rerunning the suite.

## Remaining scope

W1 is not declared fully complete. Nonessential historical/comment translation is deferred by
user decision. W3 exported-name/path/schema/route/contract application, remaining runtime English
work and final release validation remain. Do not restart obsolete translation workers or blindly
reapply old proposals. Do not weaken assertions to obtain a green result.
