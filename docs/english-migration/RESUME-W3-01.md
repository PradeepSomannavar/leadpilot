# W3-01 checkpoint — regression reconciliation complete

## Current handoff

- All nine export maps applied; final failure triage complete with no identified
  rename regressions outstanding. Do not repeat the full suite.
- Commit `5c6a755642` contains the first 19 guard repairs and measurement-script
  alias fix. Final additional repair imports `Request as Pedido` in the synthetic
  organizations-write fixture test: **6/6 passed**, scoped lint **exit 0**.
- Consolidated affected verification totals **241/242 passed** across 21 test
  files. The one remaining assertion is the documented baseline agency-session
  local-name mismatch; it was not weakened or hidden.
- Baseline subsets: 60 app files / 153 failures matched, then 3 final unit files /
  8 failures matched; both runs used four workers and terminated normally.
- Remaining 35 uncertain unit files were resolved against exact W1 PREEXISTING
  diagnostics plus source snapshots, not falsely described as fresh ac601 runtime.
- Final EXP-09 reference scan: **0 findings**. Whitespace check clean.
- Tracked sanitized evidence: `verification/w3-01.json`. Raw test JSON/logs, triage
  reports and exit ledgers remain under ignored `test-results/english-migration/w3-01/`.
- Next: PR review into `PradeepSomannavar/leadpilot:feat/english-code`; merge only
  after review. W3-02 starts from the updated target branch after that merge.
- W3-01 review readiness is not product shipping readiness. W3-02 onward remains.

The detailed sections below are historical checkpoints, not current instructions.

## Current map: EXP-09 (last exported-identifier map)

- EXP-08 committed/pushed as **`3641fbeb3c`**.
- Driver now explicitly loads `scripts/**/*.{ts,tsx}` whenever a symbol map owns
  script declarations, before obtaining the language service. Root tsconfig unchanged.
- EXP-09 dry/application each: **797 symbols / 891 files / 0 failed**.
- Initial root typecheck found course re-export/schema collision and two test helper
  collisions (fakeDb, exported Record vs built-in generic Record).
- Course repairs complete, including dynamic `seed`/`clear` lookups while preserving
  `"semear"` directories and CLI IDs. Excluded-script scan found no stale imports.
  Repair streams are complete. Local `StageRecord` is exported as mapped `Record`,
  avoiding shadowing of the built-in generic; fakeDb uses local alias createFakeDb.
  Cleanup detector now recognizes testActivity; fixture keys/paths remain unchanged.
- **Final gate status** (`final-gate/exits.json`): root typecheck **exit 0**,
  lint **exit 0**. Dedicated script typecheck initially exit 2, but the same config on
  baseline `ac6011341` produces the identical error set (scripts are excluded from the
  normal typecheck): pre-existing script typing debt, no map regression. One genuine
  map regression found and fixed: `scripts/medir-acervo-waha.ts` exported `Registro`
  as mapped `Record`, shadowing the built-in generic; local interface is now
  `MeasurementRecord`, exported as `Record`. Head/base script errors re-compared:
  identical after the fix. Temp config also includes `types/**/*.d.ts`; without it
  `__PUBLIC_ENV__` globals are missing and produce config artifacts.
- The full unit suite completed: **40,294 tests, 39,418 passed, 850 failed
  across 268 failing files** (3,705 test files). Exit 1, as expected with
  pre-existing failures.
- Baseline-index comparison: 241 failures covered by prior baseline observations,
  163 failing files have no baseline observation, 1 load error, 11 title-only
  “regressions” that still say `valorDaInstalacao()` in baseline titles (renamed
  export, same test, same failure). The attempted 163-file baseline run never
  started (Shell.NotFoundError); no result exists. Do not describe it as running.
  User requested parallel triage instead of repeating tests: three agents own
  app/components/hooks/lib, tests, and curso/scripts/workers respectively.
  Consolidate their confirmed fixes into one affected-test run with four workers;
  use baseline execution only for genuinely unresolved attribution.
- Course/scripts/workers triage: six failing files / 104 failed assertions match
  saved historical W1 results and unchanged baseline failure-producing source
  (Windows path/symlink/signal issues). This is source-backed historical evidence,
  not a fresh run on ac6011341. Report: approved temp `w3-triage-course.json`.
  No repository edits from this agent.
- Application triage complete (`w3-triage-app.json`): 131 failing files, classified
  as 2 confirmed rename regressions (4 assertions), 69 pre-existing, 60 unresolved.
  Fixed only AST/source identifier checks in
  `app/admin/(protected)/sistema/_form.defaults.test.ts` and
  `app/api/v1/cron/task-reminder/route.test.ts`; verification pending.
- A bounded baseline run of **only those 60 unresolved application files** has
  now started with **4 workers**, default + JSON reporters. Selection is approved
  temp `w3-baseline-app-selection.json`; runner `w3-run-baseline-failing.cjs`.
  Output: `final-gate/baseline-failing.json`, `.log`, `-exit.json`.
  Do not repeat this run if its completed report/exit already exists.
  No full-unit rerun planned.
- Unit-guard triage complete (`w3-triage-tests.json`): 132 failing files,
  17 confirmed rename-regression files repaired, 76 pre-existing, 39 unresolved.
  Primary reviewed all 19 repaired tests; assertions/thresholds stay strict,
  only mapped symbol references and synthetic scanner controls changed.
  Known pre-existing `sessaoAtual`/`currentSession` mismatch deliberately retained.
- Consolidated verification prepared in approved temp `w3-verify-triage.cjs`:
  19 repaired tests + the measurement-script test, four workers; scoped ESLint;
  then root typecheck, all sequential to avoid competing with the four-worker
  application baseline run. Execute once that run completes; do not repeat
  completed stages. Outputs `final-gate/triage-*` with independent exit ledger.
- Application baseline run **complete**: 60 files, four workers, 3m12s,
  exit 1 (expected inherited failures), normal termination. All **153 head
  failures match baseline**, zero unmatched assertions. Evidence:
  `final-gate/baseline-app-comparison.json` plus raw baseline report and exit.
- Consolidated verification is **now running**, not merely prepared.
  The unit-guard agent is checking historical evidence for its remaining 39
  unresolved files read-only; no additional test batch has started.
- Consolidated verification **complete**: 20 files / 236 assertions,
  **235 passed / 1 pre-existing failure** (agency-session stale local-name
  assertion described above). Scoped ESLint **exit 0**, root typecheck **exit 0**.
  The baseline route declares `currentSession` and calls
  `invalidarSessao(currentSession.chave)` while its test expects
  `invalidarSessao(sessaoAtual.chave)`; no product fix or weakened assertion.
  Sanitized tracked summary: `verification/w3-01.json`.
- `tests/unit/agenda-reativar-tipo.test.ts` load error is **pre-existing**: baseline
  route already declares `updateSchema` while baseline test still asks the AST reader
  for `alterarSchema`; same throw on both sides. No map regression.
- Do not accept W3-01 until the baseline rerun is compared and any true regression
  is fixed and rerun on head.
- Final plan: root typecheck + dedicated script typecheck, reference/diff checks,
  save map, then **one full lint/unit gate** for W3-01. Reuse cached baseline observations
  (`test-results/english-migration/w3-01/baseline-index.json`: 43 reports / 1,313 unique files)
  and run only missing baseline/failing cases as needed. Do not start W3-02 before
  W3-01 reconciliation and acceptance.
- Dedicated script config: approved temp `w3-scripts-typecheck.json`, extends root
  typecheck with scripts included and incremental disabled.

The EXP-08 sections below are historical.

## Current map: EXP-08

- EXP-07 committed/pushed as **`f38641421`**.
- EXP-08 dry run passed: **1,313 symbols / 1,366 files / 0 failed**.
  First apply was interrupted by server restart at 200/1313, before writing anything.
  Clean tree verified; reran ONLY apply, not dry run. Resumed apply completed with
  the same counts; initial typecheck then reported collisions/missed consumers.
- Production repairs: four files (EmptyCalendar consumers and broadcastVariables
  imported locally as buildBroadcastVariables). Script audit found no map08 imports.
- Primary fixed **648 mock export keys across 247 files**.
  Test partitions and architecture/dynamic audit work in parallel.
- Per-map policy remains typecheck/reference/diff checks only; broad lint/full-unit
  gate after EXP-09. EXP-08 not yet accepted/committed.
- Final typecheck **exit 0**, reference/mock scan **exit 0 / 0 findings**,
  diff whitespace clean. Runtime literal audit: **937 production files / 0 changes**.
  Architecture labels synchronized in 25 JSON files; final mock module shape corrected.
  Ready to commit/push; no broad lint/test run for this map.
- EXP-09 preflight already complete: before its dry run, add all `scripts/**/*.{ts,tsx}`
  to the ts-morph project in rename.mjs before acquiring the language service.
  Its map has 797 symbols / 222 files (24 mapped script files excluded by tsconfig).
  `curso/semear-demonstracao.ts` dynamic type/member lookups need semear→seed and
  limpar→clear, preserving directory strings, filenames and CLI module IDs.

The EXP-07 sections below are historical.

## Current map: EXP-07

- EXP-06 committed/pushed as **`18ba177d7`**; clean tree before applying EXP-07.
- EXP-07 dry/application each: **632 symbols / 710 files / 0 failed**.
- Production repair: nine consumer/barrel/collision files; local collision fixed with
  `conversationWithAgentName`. Script audit: no stale direct map07 references.
- Primary repaired **54 mock export keys in 46 files**. Two test-reference partitions
  and architecture/dynamic audit run in parallel; runtime-literal audit also running.
- Per user-approved streamlined policy: only typecheck/reference/diff checks per map;
  broad lint/full unit after EXP-09. EXP-07 is not yet accepted or committed.
- Final typecheck **exit 0**, static import/mock scan **exit 0 / 0 findings**,
  diff whitespace check passed. Runtime audit: **500 production files / 0 literal changes**.
  Three additional `DeviceContact` type imports through a barrel repaired after first check.
  EXP-07 is ready to commit/push; no broad lint/test suite was run for this map.
- Next: EXP-08, **1,313 entries / 703 declaration files**. Preserve explicit import
  aliases and JSX prop/member names while renaming components/functions.
- Evidence temp prefix `w3-exp07-*`; copy executable backups only as `.cjs.txt`.

The EXP-06 sections below are historical.

## Current map: EXP-06

- EXP-05 reconciled and pushed as **`4067755ee`**. Clean tree confirmed before EXP-06.
- EXP-06 dry run and application each reported **1,551 symbols / 1,012 files / 0 failed**.
- Initial typecheck found missed re-exports, string-keyed spies and `senderLabel`
  shadowing in MessageBubble. Production repairs are ready (16 files); four excluded
  scripts repaired. Primary fixed 224 mock export keys in 118 files.
- Test-reference repairs split by filename (unit a–l + colocated tests, unit m–z +
  DB invariants); fifth agent owns architecture labels and dynamic audit.
- **User changed execution strategy:** no more broad per-map test/lint repeats.
  Remaining maps use parallel repairs, per-map typecheck, reference scans, diff review,
  then commit/push. Full lint and full unit suite run after EXP-09, followed only by
  affected reruns. Preserve the prior evidence; do not claim unrun gates passed.
- Runtime-literal audit completed: **648 production files / 0 literal changes**.
  Final typecheck **exit 0**, static import/mock scan **exit 0 / 0 findings**,
  `git diff --check` passed. Final audit also repaired the hoisted push-client mock's
  `endPushOnThisDevice` key and its assertion references.
- EXP-06 is ready to commit/push under the streamlined per-map policy.
  **No EXP-06 lint or test suite was run**; these are deferred to the EXP-09 gate.
  Next map: EXP-07 (632 symbols / 116 declaration files).
  Logs/helpers: approved OpenCode temp `w3-exp06-*`; backups must use `.cjs.txt`.

The EXP-05 sections below are historical.

## Latest accepted-map results

- EXP-05 post-alias typecheck **exit 0** and full lint **exit 0**
  (0 errors / 1,091 warnings).
- Main focused comparison: **732 files / 9,608 assertions**, identical
  **9,486 passed / 122 failed**, 0 new failures, no load/coverage-validation issues.
- Translation scanner regression tests: **4/4 passed**.
- Supplemental source-panel tests after non-hook import aliases: **31 assertions,
  27 passed / 4 failed on both head and clean baseline**; 0 new failures.
  The four failures are pre-existing Portuguese-label expectations, left unchanged.
- Evidence: `exp05/comparison.json`, `scanner-test.json`, `alias-comparison.json`,
  plus raw logs and exact per-batch exits. Timeout and title-normalization caveats below
  remain part of this evidence; this is NOT a full-unit or release-readiness result.
- EXP-05 application checkpoint is `9b6bd0843`; final reconciliation is a follow-up
  commit. Check git log/remote refs for its exact hash and push state.
- **Next: EXP-06 dry run after final EXP-05 commit/push.**
  EXP-06 has 1,551 symbols / 290 declaration files; inspect `senderLabel` shadowing
  in MessageBubble, MCP barrel chains, excluded scripts and dynamic imports.
- Full W3-01 typecheck/lint/unit gate after EXP-09 and later migration phases remain.

The interruption/recovery sections below are historical.

## Resumed from `9b6bd0843`

- Clean checkpoint verified before resuming.
- Missing baseline offsets 450, 525, 600, 675 completed via
  `w3-exp05-resume-base.cjs`, which preserves the completed exit ledger and backs up
  interrupted reports. Two workers selected because free RAM was about 1.8 GB.
- Five agents assigned: paired regression repairs at offsets 0/75/150 and 225/300/375,
  production safety review, missed-reference audit, and read-only EXP-06 preparation.
- Complete coverage: 732 executed result files / 9,608 assertions on each side,
  baseline 9,486 passed / 122 failed. No missing results or validation errors.
- Repaired source probes in `atendimento-manual.test.ts`, cancellation/waitlist test,
  recurrence mock export keys, and the stale queue-helper name in a production comment.
- Added `translate`/`translateText` recognition to both translation-key scanner gates
  and new `tests/unit/chave-dinamica.test.ts`: **4/4 cases passed**.
- Reviewed eleven panel-reader failures: same baseline failures (`grep` ENOENT),
  but identifier-only title changes confused direct subtraction. Exact per-file title
  mapping is recorded in `exp05/failure-identity-rules.json`; no failures are excluded.
- Seven-file rerun cleared functional/source-reference regressions. Two first-import
  timeouts at ~15,020 ms were investigated rather than increasing timeout limits.
- Isolated one-worker runs: head **32/32 passed** across both timeout files; baseline
  first file 6/6 passed, second 25/26 with the same import timeout. This demonstrates
  environmental flakiness, not a head-only assertion failure.
- Final merged focused comparison uses validated whole-file head reruns (including
  isolated head files), retains original baseline batches, and preserves all raw logs.
  **732 files / 9,608 assertions on each side: 9,486 passed / 122 failed / 0 skipped,
  0 new failures, 0 load errors, 0 missing files, 0 comparison-validation issues.**
  Reviewed per-file title normalization is explicit; no failures are suppressed.
- Scanner regression cases passed **4/4**, in addition to the original selection.
- Final typecheck/lint are running sequentially. EXP-05 is not yet accepted;
  EXP-06 remains unapplied. Full-unit/build/DB/E2E/shell gates are still pending.
- Restart recovery: typecheck had completed with **exit 0**, but lint was interrupted.
  Lint-only rerun exposed two `react-hooks/rules-of-hooks` errors: mapped ordinary
  helpers `useCheckedColumns`/`useAllColumns` were called from callbacks.
  `PainelDeFontes.tsx` now imports them with non-hook local aliases
  `selectCheckedColumns`/`selectAllColumns`; export destinations and behavior unchanged.
  Targeted component/helper tests, typecheck, and lint are rerunning after this final fix.
  Logs: `w3-exp05-alias-tests.log`, `w3-exp05-typecheck-alias-final.log`,
  `w3-exp05-lint-alias-final.log` in approved OpenCode temp.

## Latest stop — user requested pause

- Stopped the EXP-05 verification shell, its `w3-map-test-pair.cjs` process and test children.
  Follow-up process check found **0 matching migration test runners**.
- EXP-01 through EXP-04 are complete and pushed; last accepted map commit **`0c1c1b523`**.
  EXP-05 application and all five-agent repair streams are saved as unfinished work.
- Post-repair typecheck log has **0 diagnostics**. Tests started after the wrapper's
  successful-typecheck gate; review saved stdout or rerun if an independently captured
  typecheck exit is required. No final lint has run for EXP-05.
- Saved test exits: **10/10 head batches**, **6/10 base batches**.
  Base offsets completed: **0, 75, 150, 225, 300, 375**.
  Resume base offsets **450, 525, 600, 675** only; inspect/replace interrupted offset-450
  output before treating it as completed.
- Head reports: **732 executed result files / 9,608 assertions / 137 failures**.
  Partial base: **450 files / 6,008 assertions / 71 failures**.
  These counts are **not comparable coverage**. The generated `comparison.json`
  contains 282 missing-base results and validation errors. Its 66 unmatched failures
  **are NOT a verified regression count**. Complete the baseline before triage.
- Preserve all results in `test-results/english-migration/w3-01/exp05/`.
  Do not rerun the 16 captured batches unnecessarily. Do not use the generic runner
  unchanged: it overwrites the exit ledger and reruns from zero. Resume only missing
  batches using the saved `focused-files.json` and provenance.
- EXP-05 is **not accepted**; do not start EXP-06. After baseline completion, reconcile
  failures, rerun repairs, then typecheck/lint and commit the accepted map.

The application notes below are historical and superseded by this stop section.

## Current map: EXP-05 (in progress)

- EXP-04 committed and pushed as **`0c1c1b523`**; working tree was clean before EXP-05.
- EXP-05 dry run and application each reported **1,979 symbols / 1,948 files / 0 failed**.
- Initial typecheck failed with local import-name collisions, missed barrel consumers,
  and dynamic export-property references. Five agents are repairing disjoint scopes using
  the same ownership split as EXP-04.
- Primary mock-key fixer applied **418 edits in 271 files**. Literal/reference findings:
  approved OpenCode temp directory, `w3-exp05-literals.json` and `w3-exp05-mock-fix.log`.
- Special risk: forwarding route's renamed `forwardMessage` import collides with a local
  function and would recurse. Preserve the export destination; fix only the local binding.
- Preserve unrelated same-spelled vocabulary constants and serialized diagnostic values;
  e.g. the event-log probe's `etapa: "carregarDepsDoLaco"` is not a dynamic export lookup.
- EXP-05 is **not verified or committed**. Wait for agent repairs, then typecheck,
  old-reference scan, focused head/base comparison and lint before EXP-06.
- All five repair streams have finished: 18 production consumer files, excluded scripts,
  44 early/colocated test files, 19 later/invariant files, and 18 architecture JSON files.
  Static reference/mock scan reports no remaining findings; diff whitespace check passes.
- Runtime literal audit: **1,369 production files checked, 0 changed literal/template/regex
  tokens**. All seven runtime error-name strings and serialized diagnostic values preserved.
- Post-repair typecheck and then focused comparison are running. The runner is configured
  for **four workers**, after a fresh memory check showed about 4.3 GB available.
  Check `w3-exp05-typecheck2.log` and `exp05/focused-exits.json` for captured results;
  do not infer success from partial logs.
- Test runner: `w3-map-test-pair.cjs` with `MIGRATION_ID=exp05`; comparator:
  `w3-exp03-compare.cjs` with `MIGRATION_RESULTS=<absolute evidence directory>/exp05`.
  Set `MIGRATION_WORKERS=4` only when memory permits; default is two.
  Keep executable helper backups as `.cjs.txt`, outside lint discovery.

The EXP-04 sections below are historical.

## Current map: EXP-04 (verified, ready to commit)

- EXP-03 reconciliation committed/pushed as **`b3be7645e`**; clean tree confirmed before EXP-04.
- EXP-04 dry run and apply each reported **701 symbols / 546 files / 0 failed**.
- Initial typecheck failed: two local-name collisions and missed barrel/type imports.
  Production repairs are ready; test consumers are assigned separately.
- Mock export-key repair applied **181 edits in 92 files**.
- Five parallel agents own disjoint scopes: non-test production consumers; `scripts/**`;
  unit tests a–l plus colocated tests; unit tests m–z plus DB invariants; architecture/dynamic audit.
- Do not accept EXP-04 or start EXP-05 until post-repair typecheck, old-reference scan,
  and scoped head/base test reconciliation are complete.
- Post-repair typecheck **exit 0**. Initial scoped comparison completed:
  **267 files / 3,504 assertions**, head 3,442 passed / 62 failed, base
  3,443 passed / 61 failed. No load errors or coverage-validation problems.
  One new failure: the provider-union gate still expected a comment to name the old type.
  Updated the comment in `lib/ai/log-invocation.ts` to `ProviderWithKey`;
  kept the test scanning raw source (no compatibility normalization).
  Final affected-test rerun **exit 0**; combined comparison now has identical
  **3,443 passed / 61 failed**, 0 new failures, 0 load errors and 0 validation issues.
  Full lint **exit 0, 0 errors / 1,091 warnings**. `git diff --check` passed.
  Full-unit/build/DB/E2E/shell gates remain unrun for W3-01.
- Runtime literal audit: 327 non-test files checked, only `scripts/lib/gate-ativacao.ts`
  changed literals, all intended mapped source-code registry/assertion markers.
- EXP-05 read-only preparation: 1,979 symbols / 354 declaration files; likely local
  collisions include `translate`, `copyName`, `stageNames`, `isQueue`, `enabledModules`,
  `forwardMessage`, `isDowngrade`, `daysOverdue`. Check forwarding recursion carefully.
  Multiple barrels, four excluded scripts and DB invariant symbol registries need repair.
- Raw logs: approved OpenCode temp directory, `w3-exp04-*`.
  Test runner `w3-map-test-pair.cjs` requires `MIGRATION_ID=exp04`; it records provenance,
  uses two workers and batches 75 selected test paths per invocation.
  Save helper copies under ignored evidence directories as `.cjs.txt`, not executable
  `.cjs`, to avoid contaminating the repository lint scan.

The EXP-03 sections below are historical.

## Latest resumption — 2026-12-05

- User authorized five parallel agents. Assigned disjoint regression repair/audit scopes;
  tests used two workers because only about 2 GB RAM was free on this 16 GB machine.
- Completed the missing baseline batch at offset 275. All 24 original head/base batches
  now have JSON reports and captured exits.
- Fixed **16 head-only assertions across 10 test files**; source-reading expectations only.
  Reran those 10 files together; original reports are preserved and rerun results replace
  only their whole-file results.
- Reconciled focused comparison: **298 executed files / 4,348 assertions** on each side,
  **4,265 passed / 83 failed / 0 skipped**, no suite-load errors, **0 new failures**.
  The 297 selected paths also matched sibling `tests/unit/janela-de-atendimento.test.tsx`.
- Comparison checks selected-path coverage on both sides, duplicate file results,
  batch exits, rerun assertion multiplicity, per-file counts and load errors.
  Report: `test-results/english-migration/w3-01/exp03/comparison.json`.
- Coverage caveat: assertion titles were renamed in migration; passing assertion names
  are not all identical. Older batch reports lack per-run commit provenance. This focused
  comparison is **not** a full-unit, build, DB, E2E or shell gate.
- Independent production review: two collision fixes preserve behavior; across the four
  inspected files, 1,255 literal/template tokens and 4,047 property keys/accesses unchanged.
- Six affected scripts were independently reviewed: import semantics and runtime literals
  preserved; mapped imports resolve.
- Final post-repair typecheck: **exit 0**. Initial lint failed with 35 errors from local
  CommonJS recovery-script copies under `test-results/`, not application source.
  Those ignored backup copies are now `.cjs.txt` (original runnable scripts remain in the
  approved OpenCode temp directory). No lint rule or tracked ignore configuration changed.
- A fifth-agent audit additionally found stale assertions in `run-model-call.test.ts`
  and the budget-caller discovery regex in `mapas-de-arquitetura.test.ts`. Repaired those
  and synchronized the two architecture labels naming `applyBudget`.
  Their separate head/base comparison passed **364/364 assertions on both sides**.
  Cleaned full lint: **exit 0, 0 errors / 1,091 warnings**.
  Evidence: `exp03/extra-comparison.json`, `w3-exp03-lint-clean.log`.
- **EXP-03 is verified at the scoped-map level**, with zero new measured failures.
  Its initial application is checkpoint `59d8c3e3e`; reconciliation is a follow-up commit.
  Check `git log` and remote refs for exact completion commit/push status.
- **Next: EXP-04 dry run**, after committing/pushing the reconciliation.
  Inventory: 701 symbols / 132 declaration files;
  likely local collisions in tool-usage and version-test routes; excluded-script imports
  and runtime error-name strings require the same care as earlier maps.

The pause section below is historical and superseded by this resumption section.

## Latest pause — user requested stop

- Worktree: `C:/Users/Asus/lp-wt/W1-INTEGRATION`, branch `en/W3-01-identifiers`.
- EXP-02 is committed and pushed as **`bc33361a3`**. Its verification below is complete
  only at the focused-map level, not the full migration gate.
- **EXP-03 is applied but NOT accepted.** Dry run and apply each reported
  `{ renamed: 778, files: 513, failed: [] }`.
- Fixed two local collisions (`reason`, `holidayContextBlock`), missed barrel consumers,
  133 mock export keys in 60 files, source-reading guard references and 11 script imports.
  Production literal audit: **249 files checked, 0 literal changes**.
- First typecheck failed; its reported issues were repaired. The subsequent typecheck log
  contains no diagnostics, but its shell completion/exit was lost to `Shell.NotFoundError`.
  **Do not treat the exit as verified; rerun typecheck.**
- Focused test runner selected **297 changed unit-test paths**. Saved exit ledger has
  **12/12 head batches and 11/12 base batches**. The missing base batch starts at offset 275.
  The runner is no longer present; stop check found no `w3-exp03-test-pair.cjs` process.
- Some head batches have more failures than base (e.g. offsets 25, 50, 175).
  **Regressions remain untriaged. Do not commit this as a finished map, or start EXP-04.**
- Results: `test-results/english-migration/w3-01/exp03/` (ignored, local evidence).
  `focused-exits.json` records captured batch exits; individual JSON/log files are retained.
  Temp logs/helpers were copied into that directory when pausing.
- No full unit, lint, build, DB, E2E or shell gate has run for EXP-03.

### Resume EXP-03

1. Inspect `git status`, `git log -3 --oneline`, and the checkpoint commit/push state.
2. Read `exp03/focused-files.json`, `focused-exits.json` and existing JSON reports.
   Run **only the missing base batch** (last 22 paths, offset 275) before comparing.
3. Compare head/base assertion identities AND suite-load errors, not just failure totals.
   Triage extra failures; preserve runtime strings/keys, including runtime error class names.
4. Rerun repaired tests, typecheck, the reference scanner, and `git diff --check`.
   Full-map scans must use `MIGRATION_MAP=docs/english-migration/maps/04-identifiers/W2-EXP-03.json`.
5. Commit/push the completed EXP-03 fixes only after verification; then EXP-04.

The sections below record EXP-02 and earlier history; their references to "next map" are
superseded by this pause section.

## Resume here

**Branch:** `en/W3-01-identifiers` in `C:/Users/Asus/lp-wt/W1-INTEGRATION`.
**Completed map commits:** EXP-01 is `3392a0db1`. EXP-02 and its consumer/mock/guard fixes
belong in the next map commit. Check `git log -3 --oneline` and `git status --short` before
resuming; this document intentionally does not predict its own commit hash or push status.
**Base:** `feat/english-code` at `ac6011341` (PR #55, W1 merged).

**Done: `W2-EXP-01.json` — 938 identifiers, 1,159 files.** Every changed line is a pure
substitution (`git diff --numstat` reports equal add/delete counts in every file). Typecheck is 0.
The initial focused test batches covered 213 requested paths. A separate 27-file failing subset
was compared against `ac6011341`; its failures matched after the final source assertion fix.
This was not a complete baseline comparison of all 213 requested paths.

**EXP-02 applied:** 1,524 mapped symbols across 1,148 initial files, plus missed consumers,
six local collisions, mock export keys, source-reading assertions and script imports.
Focused comparison: **217 files / 2,795 tests**, both head and base **2,766 passed / 29 failed**,
0 skipped, 0 load errors, **0 new failures**. The three repaired files were rerun (52/52 passed)
and their results replace the earlier results in the comparison.

Evidence: `test-results/english-migration/w3-01/exp02-final/comparison-repaired.json`
and the per-batch JSON/log files alongside it (ignored by git, local evidence).
Final post-fix typecheck: **exit 0**. Full lint: **exit 0, 0 errors / 1,091 warnings**.
Logs: `w3-exp02-typecheck-commit.log` and `w3-exp02-lint.log`, copied into the evidence directory.
Full `pnpm test:unit`, build, DB, E2E and shell checks have **not** run for W3-01.

Production literal audit: 758 production files checked before the three script-import fixes,
0 changed string/template/regex literal tokens. Mock/barrel/static-import scan after the
script fixes: 0 stale references. `git diff --check` passed.

**Next map: `W2-EXP-03.json`**, only after EXP-02 is committed and pushed.

## Remaining maps, in order

`docs/english-migration/maps/04-identifiers/`:

| Map | Symbols |
|---|---:|
| W2-EXP-01 | 938 — **done** |
| W2-EXP-02 | 1,524 — applied; typecheck/lint exit 0; focused comparison 0 regressions |
| W2-EXP-03 | 778 |
| W2-EXP-04 | 701 |
| W2-EXP-05 | 1,979 |
| W2-EXP-06 | 1,551 |
| W2-EXP-07 | 632 |
| W2-EXP-08 | 1,313 |
| W2-EXP-09 | 797 |

Per map: dry run, apply, typecheck, fix string-keyed references, repeat typecheck, commit, push.

```powershell
$env:NODE_OPTIONS='--max-old-space-size=8192'
node tools/english-migration/rename.mjs symbols docs/english-migration/maps/04-identifiers/W2-EXP-03.json --dry
node tools/english-migration/rename.mjs symbols docs/english-migration/maps/04-identifiers/W2-EXP-03.json
pnpm typecheck
git add -A; git commit -m "en(W3-01): apply exported identifier map W2-EXP-03"
git push origin en/W3-01-identifiers
```

One commit per map, as the ticket requires.

## What `rename.mjs symbols` does not catch

The tool uses the TypeScript language service, which misses four classes of reference. All four
were hit by EXP-01; expect them again.

1. **Re-export chains.** A symbol declared in `foo.ts` and re-exported by `barrel.ts` is not
   renamed in files that import it from `barrel.ts`. Typecheck reports
   `Module ... has no exported member 'oldName'`. Fix the consumers and the barrel by hand (or
   add the barrel as a second map entry with the same `new` name).
2. **`vi.mock` factory keys.** Tests mock a module with object keys named after its exports.
   `vi.mock("@/lib/x", () => ({ oldName: vi.fn() }))` keeps working as text but the real module
   now exports `newName`, so the test blows up at runtime even though typecheck passes.
3. **Source-reading guard tests.** Tests that `readFileSync` a file and assert
   `toContain("oldName(")` or `toMatch(/oldName/)` fail until the expectation is updated.
4. **Local collisions.** If a caller already has a local variable named like the new export
   (`const signupMode = await signupMode()`), rename the local, not the export. EXP-01 needed
   three: `signupModeValue`, `companyMfaRequired`, `deliveryKey`, and `owners` in the agenda page.

EXP-02 additionally exposed imports in files outside the typecheck program and dynamic imports
whose specifier is a local constant. Typecheck alone does not catch these. The EXP-02 scanner
uses TypeScript syntax trees and module resolution across all tracked TS/TSX files, propagates
renames through barrels, and reports these references as well as mock keys.
The old whole-file mock fixer below is historical: **do not reuse it blindly**, because it can
rewrite module paths, runtime keys or unrelated same-named locals. EXP-02's
`w3-exp02-mock-keys.cjs` edits only export keys in returned mock objects and preserves local
mock bindings and module specifiers. Keep its report separate from its affected-test list;
each scan overwrites that list.

## Helper scripts used for EXP-01

Copies live in `test-results/english-migration/w3-01/` (ignored by git, local to this machine):

- `w3-01-fix-mocks.mjs` — scans every `vi.mock`/`vi.doMock` whose module has renames and replaces
  the stale key in the factory's file. It reported 202 files / 329 edits for EXP-01, then 0.
  Change the map path at the top before running it for the next map.
- `w3-01-exp01-precise.mjs` — lists remaining old names in files that import the declaring module
  or read its source. Triage the output: JSX prop names and same-named local fields are false
  positives; `toContain`/`toMatch` assertions and `describe("oldName")` are real.
- `w3-01-exp01-leftovers.mjs` — whole-repo word scan. Noisy because the same Portuguese name
  exists in modules owned by later maps; use it only to confirm a name is gone from its own files.
- `w3-01-bad-specs.mjs` — finds `vi.mock`/`import()` specifiers that do not resolve. It caught the
  fixer rewriting the *file path* `@/lib/auth/escritaDeAdminOuRecusa` to the new identifier.
  Never let a bulk replacement touch a module specifier.

## Before the full unit gate

- Run `pnpm lint`; expect 0 errors, warnings may differ slightly.
- Run the full `pnpm test:unit` and save the per-file failing set.
- Compare with a clean `ac6011341` worktree, not with the W1 aggregate alone. A baseline worktree
  is already at `C:/Users/Asus/lp-wt/W3-BASE` (detached at `ac6011341`, `node_modules` junction to
  `W1-INTEGRATION`). Rebuild with:
  ```powershell
  git worktree add --detach C:/Users/Asus/lp-wt/W3-BASE ac6011341
  New-Item -ItemType Junction -Path C:/Users/Asus/lp-wt/W3-BASE/node_modules `
    -Target C:/Users/Asus/lp-wt/W1-INTEGRATION/node_modules
  ```
- Invoke vitest through `.\node_modules\.bin\vitest.cmd run @files`; passing a single
  space-joined string through `pnpm` silently becomes one filter argument on Windows.
- Known pre-existing failures seen in the focused set: `motivo-do-meet.test.ts` expects
  `motivo.codigo` while the route already says `reason.codigo` on base; the `/app` shell tests,
  `salvarConfiguracaoDaInstalacao`, branding and platform-theme tests fail on base because W1
  changed text or `next/headers` mocks. Do not "fix" these as part of W3.

## After W3-01

Tag/PR for W3-01, then W3-02 (paths), W3-03 (schema), W3-04a–h (code against schema), W3-05/06.
W3-02 is the first one that moves files; do not fold path moves into W3-01.
