# W3-02 checkpoint - all 51 moves complete, locally verified (CI billing blocked)

## Final local verification and acceptance (2026-12-17)

- **Paths complete.** All 51 chunks were applied in order: 7,183 map moves replayed, 11,812 original tracked files accounted for, 0 missing sources and 0 missing destinations. The final reconciliation test commit is `1d654e66f2` on top of `89f7d80588`. No move chunk was replayed during reconciliation; the only non-test edits were the recorded decisions (translated pipeline default in migration 9080/baseline and the LGPD PDF helper trailing-slash portability fix).
- **CI baseline.** CI `49484607580` on `6507570bbf` completed all 12 product shards: 36,434 passed, 191 failed across the retained failed-file ledger, one expected failure and one skip; `verify` remained red because shard 2 exceeded the 12-minute budget. PG15/PG17 invariants (670 files / 5,448 assertions each plus update-with-data), structural/shell jobs and image run `49484607599` (amd64 and arm64) passed. This run predates `89f7d80588`.
- **Reconciliation evidence.** All files in the CI failed-file ledger were reconciled without removing assertions, raising the 15-second test timeout, or changing runtime behavior. 94 of 95 ledger files have a fresh local passing run on the final tree. `course/language.test.ts` passes 6/6 with a temporary local-only `fileURLToPath` correction (not committed); the untouched final tree fails two tests locally only because Windows resolves catalog paths from `new URL(import.meta.url).pathname`. The English-only assertions themselves were verified by that 6/6 run.
- **Focused local reruns.** Changed unit/invariant files have fresh passes; isolated reruns include the board 5/5 and layout 3/3. `text-outside-of-translation-in-sequences` passes 5/5. LGPD fixture consumers pass (`lgpd-text-continues-the-country` 18/18, `lgpd-titular-copies` 23/23). Remaining inherited local failures are Windows path/shell/tooling or cold-import 15-second timeouts. `release-arrives-in-lp.test.ts` overran locally and was not in the CI-failed ledger; it was left unchanged.
- **Focused database.** Final focused batch: 7 files / 94 tests, 93 passed. The one failure was the 20-second `execFile` child cold-start timeout in `catalog-operations-persistida-real.test.ts`, which then passed 19/19 in isolation. The earlier 79-file batch was 547/548; its one failure was `columns-generated-not-are-writes.test.ts`, fixed by reading the production files into a map once, and that file passed 4/4 in the final focused batch (with `onboarding-board.test.ts` 8/8). This is not a claim that the full 670-file DB matrix ran.
- **Shell.** Scripts 1–2 pass. Scripts 3–4 fail only on Windows permission-mode (`600`) assertions; script 4's runner entry also recorded a timeout. Script 5's rerun has 338 passing checks and 2 failures, both Windows chmod mode (`600`/`644`). Parallel scripts 6–64: 48 pass / 11 fail; all 11 parallel failures are environment-only because the identical shell/kit tree passed Linux CI `49358773529` at ancestor `3128ad3975` and `git diff 3128ad3975..HEAD` for `tests/shell`, `scripts`, `hostgator-setup-kit` and the compose files is empty.
- **Static checks and build.** `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` exit 0. `pnpm exec eslint . --ignore-pattern test-results/` exit 0 (0 errors, 1,051 warnings across 8,813 files). `pnpm lint:channels` exit 0 and `pnpm lint:role-rank` exit 0. Standard Turbopack `pnpm build` fails resolving the external `node_modules` junction; the fallback `pnpm exec next build --webpack` production build completed with exit 0 (log and exit JSON retained locally).
- **Closing status under CI billing block.** GitHub Actions runs `49509404181` and `49509404133` failed in 2–3 seconds with zero steps due the account billing/spending limit. No remote `verify` result exists for `89f7d80588` or `1d654e66f2`. Local closeout therefore rests on the measured evidence above plus the prior Linux CI baseline, with this gap explicit; W3-02 merges into `feat/english-code` on that basis and remote `verify` must be rerun when billing is restored. This is not a claim of green remote CI.

## Decisions and checkpoint after CI `49484607580` (historical)

- User decisions (2026-12-15): the course follows the English-only app;
  the database default vocabulary is translated now; the interface guard
  follows the migration glossary (`funil` → `pipeline`).
- `course/language.test.ts`: the four `es` expectations that CI measured
  red now assert the English-only contract (`Take over`, `Cancel`, `Save`).
  The Spanish demo catalogs stay for Portuguese conversation excerpts; the
  `es` output directory still separates captures. Local Windows still fails
  three path/catalog assertions because `course/language.ts` derives its
  root from `new URL(import.meta.url).pathname`; CI Linux is authoritative
  and the 15-second test budget is unchanged.
- `supabase/migrations/20261101120000_9080_vocabulario_neutro_do_funil.sql`
  and the last baseline appendix now default to
  `Contact/Contacts/Deal/Deals/Won/Lost/Stage/Stages`. No `UPDATE` was
  added: existing rows keep their names. `tests/unit/vocabulary-pipeline-neutral.test.ts`
  expects the translated default, and `resolveVocabulary(null)` already
  matches it.
- `tests/unit/pipeline-vocabulary.test.ts` now bans only `kanban`; the
  navigation label/description distinctness checks remain. `Pipelines` and
  `Pipeline stages` are the glossary-prescribed labels. The five screen
  hits were comment/separator false positives, so no UI text changed.
- `lib/ai/decision/tasks.test.ts` accepts both the urgency `alert`/`Center`
  wording and the human/stop `notice`/`Notification center` wording; the
  rest of the urgency matrix is unchanged.
- Batch `reconcile-unit-36` left only the pipeline-vocabulary assertion red
  before the guard decision; the urgency and neutral-vocabulary files passed.
- Batch `reconcile-unit-37` (33 files) finished with four failures, all in
  two LGPD PDF tests on Windows: pdfjs requires a trailing `/` in
  `standardFontDataUrl`, while the helpers appended `path.sep` (`\`). The
  helpers now append `/` (identical on Linux). `reconcile-unit-39` then
  exposed one still-Portuguese assertion (Art. 15(3) and the email line);
  it now asserts the English renderer text. `reconcile-unit-40` passed both
  files. No assertion was relaxed.
- `tools/recompute-remaining.cjs` now reports 94 CI-failed files, 104 touched
  and **0 remaining untouched**. Touched is not green: each batch's own JSON
  is the evidence.
- Pending commits from the previous session: `77afc95927` (panels 22–25),
  `f967e6eb1f` (lint into part 15) and `96479d7f5d` (batches 26–31). The
  decision fixes and batch 32–37 edits are the current working tree.
- Pushed `89f7d80588` (plus the three earlier local commits). CI
  `49509404181` and image run `49509404133` started at 09:36Z and every job
  failed in 2–3 seconds with **zero steps**:
  "The job was not started because recent account payments have failed or
  your spending limit needs to be increased." This is GitHub billing, not a
  product signal. The same annotation previously hit only `invariants`.
  The owner must fix **Billing & plans** before any `verify` result exists.
- Local `pnpm lint` over the whole tree includes the git-ignored
  `test-results/` helpers and therefore reports their CJS errors; the CI
  checkout has no such directory. The meaningful local command is
  `pnpm exec eslint . --ignore-pattern test-results/`: exit 0, zero errors,
  1,051 warnings on the final tree. The isolated 8 GB `pnpm typecheck`
  passed.
- Superseded by the final local verification section above: focused DB
  checks, scoped ESLint, guard lints, 8 GB typecheck and the webpack
  production build completed; local closeout is recorded with the GitHub
  billing gap explicit. W3-03 may start after merge.

## Earlier reconciliation checkpoint (historical)

- The first 12-shard product run (`49484607580`) completed all product
  collections: 36,434 passed, 191 failed in 95 files. Part 2 exceeded
  the budget by one minute; the separate lint part addresses that
  measured overhead. The image aggregate passed on both architectures.
- The current batches (19–25 and media-wait) passed 404 focused tests;
  five historical Brazil byte comparisons remain red. Preserve the
  full product inventory and use it for the next batch rather than
  replaying moves or rerunning the full suites locally.
- `6507570bbf` is pushed: CI-only twelve-shard split and English image
  probe marker; 41 focused guard tests passed. CI `49484607580` and image
  run `49484607599` measure this layout. Preserve their final evidence
  before pushing the next batch.
- Panels 19–21 and media-wait: 169 focused tests passed; five remaining
  failures are historical Brazilian legal-output byte comparisons.
  Course Spanish capture has a separate language-contract conflict.
  See `TEST-RECONCILIATION.md`. The media-wait mock and timing assertions
  proved sound after matching the exact translated error.
- CI `49358773529` completed on `3128ad3975`: PG15, PG17, structural and
  shell checks passed. All six product shards were cancelled; `verify`
  failed. The partial logs report 87 failing files and 185 failures, not
  full-suite totals. Logs and the final job snapshot are retained.
- Panels 17–18 pass 38 tests across three files. Targeted lint and standard
  8 GB typecheck pass. Follow-up conditions, pipeline switching and agenda
  settings retain their existing behavior assertions.
- Latest CI `49349077727` on `c1522d975a`: COMPLETE, CANCELLED.
  PG15/PG17 each pass 670 files / 5,448 assertions, one expected failure /
  one skip; update-with-data passes both. Structural passes 360 files /
  3,700 assertions / two skips; shell passes. All six product shards cancel
  at 15 minutes and fail their 12-minute budget; `verify` remains red.
  Partial logs observe 89 failing files / 201 failed assertions, not full
  totals. `c1522d975a` includes pushed `2721c8f154`; PR58 comment7708019336.
- Panel16: five files / 98 assertions pass; lint zero errors/warnings;
  standard 8 GB typecheck exit 0.
  Media-wait cohort left untouched: its missing-organization mock failure
  is not proven copy drift.
- Focused unchanged PG17 replay PASS:one file4/4;channel6scans/100.7ms
  versus451/141.7ms;attendant6/51.7ms versus451/137.3ms. Harness pin
  v1.148.0 matches CI and retains all204rules checks. Initial db04 stopped
  before collection on release discovery;db05pinned passed. Full CI stays
  failed/cancelled;do not erase timing failure or change threshold.
- Panel15 passes3files41/41;lint0/0;8GBtypecheckexit0. Runtime labels,
  provider countries, numeric prices and all100expect calls preserved.
- CI `49341023322` COMPLETE, overall CANCELLED. PG15 all670files pass;
  PG17 one timing assertion fails in unchanged
  `metrics-cortam-through-window.test.ts:473`:44.707ms not<42.765ms,
  while6scans<451passes. First run passed same bytes29.2ms<50ms.
  Do not relax assertion or claim current matrix green. Focused unchanged
  PG17 replay `reconcile-db-04-pg17-metrics` running. Product allsix jobs
  cancelled/budget failures;structural/shell panels pass.
- `2721c8f154` is committed locally, not yet pushed. Hold for focused
  PG17 replay evidence before next push; prior CI has now completed.
- Latest local panels11–14: **10 files / 191 assertions pass**; 8 GB
  typecheck exit0; lint zero errors/zero warnings. All changed tests have
  passing evidence newer than their last edit; full diff reviewed.
  Details/initial failed reports are preserved in TEST-RECONCILIATION.md.
- New CI `49341023322` is running on pushed `ee207f797d`. Next local
  checkpoint must not be pushed until this run completes.
- Latest Linux run `49239279927` COMPLETE, overall FAILURE.
  PG15/PG17 each pass 670 files / 5,448 assertions / one expected failure /
  one skip, plus update-with-data. Structural passes 360 files / 3,700
  assertions / two skips; full updater probe 23/23 passes on Linux.
  Product parts2/4/6 fail 56/47/30 assertions; parts1/3/5 cancelled at the
  ceiling. Typecheck/lint/audits/shell pass. No W3-02 acceptance.
- Next six-file panel10 passes 37/37; 8 GB typecheck exit0; lint zero
  errors/one unchanged warning. Prior follow-up commit `cae9a6751c` is local
  until the next push. The run above is now complete, so the push hold ends.
- `0dff26da51` pushed; PR58 comment `7691576433`. Fresh CI
  `49239279927` is running on that checkpoint. Do not push follow-up edits
  while that run is active.
- Follow-up eleven tests now pass 155/155 latest assertions. Panels08/09
  produce a latest unit overlay of 74/75 files, 1,252/1,254 assertions;
  only the updater's two Windows locale timeouts remain within those panels.
  Follow-up 8 GB typecheck exit 0; lint zero errors/two unchanged warnings.
  Details in TEST-RECONCILIATION.md. Locale cohorts still need an
  English-only contract audit; Spanish catalog removal was intentional.
- Dedicated scope, constraints and measured results:
  `docs/english-migration/TEST-RECONCILIATION.md`. The user explicitly
  authorized this separate checkpoint before W3-03.
- Final DB panel: 25 of 25 files, 185 of 185 assertions. Across the three
  DB panels, all 54 unique focused invariant files now pass.
- Unit panels: 53 of 54 unique files pass in the batch runner. The updater
  probe passes six of six assertions with the awk locale matrix skipped;
  under the runner's added Git awk, two locale tests hit the fixed 15-second
  budget. No timeout was raised.
- Panels 06/07 subsequently pass six files/221 assertions and four files/64
  assertions. Latest focused overlay: unit 63 of 64 files, 1,097 of 1,099
  assertions; DB 54 files, 477 of 477 assertions. Not full-suite results.
- Typecheck PASS: isolated 8 GB run prescribed by the brief completed exit 0.
  Both the default 4 GB and 6 GB heaps exhausted (exit 134).
  The earlier pass statement was premature and is withdrawn.
  All 117 changed test files lint with zero errors/seven unchanged warnings.
- The two additional read-only audit agents failed at their provider usage
  limit without reports. Primary directly audited/applied panel06/07;
  other high-count UI and CI-only failures still need direct review.
- The fourth Linux CI run still lists inherited unit failures outside these
  panels. Semantic and environment-only failures stay separate. Full
  PG15/PG17 and Linux unit aggregates have not been rerun.
- W3-02 remains NOT ACCEPTED; do not merge or start W3-03.

## Active resume — parallel verification restarted

### Latest recovery — supersedes the 16-shard runner instructions below

- Focused EXACT original W3-01 DB reproduction COMPLETE:
  cb207580735c481bc522f29a549f524424799e65, original SQL/helper/config,
  Docker PG17, only 53 failing files. 110 FAIL / 363 PASS / zero skipped
  of 473; all 53 per-file assertion/failure counts match fourth Linux.
  105 first-line messages exact after physical path mapping; other five
  match after reporter error-class and generated UUID normalization.
  No missing collection, unmatched current or extra baseline failure.
  Calendar duplicate titles matched as multiset by missing export name.
  Evidence baseline-db-followup/REPORT.md, assertion-comparison.json,
  baseline-results.json, baseline-run.log, mapping.json.
- Original diagnostic worktree preserved and tracked-clean at
  C:/Users/Asus/AppData/Local/Temp/opencode/w3-db-original-ty6f6q.
  Baseline blob exactly 30350ed14dd10ee455e7f18436c9acab42bacd8c.
  Install/update + three 204-rule isolation checks PASS; owned container
  removed by original harness. Remaining disk about 6.65 GiB.
  Limits: local Windows Node24/Git Bash, Linux Docker PG17, shared deps;
  no fresh Linux baseline CI, no PG15 baseline rerun or full suite repeat.
- All 110 observed PG17 failures now experimentally inherited for this
  cohort. This does NOT turn failing gates green or grant acceptance.
  Before serial W3-03, user decision needed on bringing inherited test
  reconciliation forward as a separate scoped checkpoint. No silent
  acceptance/merge, assertion weakening or budget increase.

- FOURTH Linux run 48967197464 completed FAILURE. Both PG15/PG17:
  617 files PASS / 53 FAIL out of 670; assertions 5337 PASS / 110 FAIL /
  one expected failure / one skipped out of 5449.
  Four repaired RBAC/visibility failures gone. Calendar now collected
  ten baseline-reproduced failures; no other new failure summaries.
  Structural still 11 failures, product part5 68 failures; other five
  product parts cancelled at unchanged inherited job budgets.
  Fourth raw summary/failed log retained locally.
- To close actual baseline evidence, delegated focused reproduction
  of ONLY the 53 failing DB files in NEW disposable detached original
  cb207580 worktree; agent ses_d95eb5381ffe382Tnde0rX3DAC active.
  No full DB/unit rerun, no active/root tracked source changes allowed.
  Uses original baseline SQL/harness/config and pinned release variable,
  local existing tag refs. Do not duplicate this run. Await report.
- W3-02 remains unaccepted. All required aggregate gates remain red.

- Calendar baseline-source diagnostic COMPLETE: two PASS/ten FAIL,
  zero pending; ten first-line errors exactly match current calendar.
  Original W3-01 test/types used, relocating only physical input path,
  unchanged canonical DB config/harness and audited current SQL baseline.
  Not a full baseline-suite pass. Evidence calendar-baseline-proof.json
  plus calendar-baseline-probe/result.json and run-recovery.log.
  First diagnostic attempt had duplicate config arguments and collected
  zero tests; preserved run.log. Corrected by using a uniquely named
  temporary test under normal include; that owned probe was removed.
- New real-db and source-classification evidence should be committed
  locally, but DO NOT push docs while fourth Linux CI run 48967197464
  is active: pushes cancel in-flight checks. Existing background watcher
  sh_269f358460011iYId9aY6s0851 supplies completion notification.
  No polling or repeated full unit/database batches.

- Docker RECOVERED. Focused local recovery DB run completed real Vitest:
  install/reapply + historical isolation checks all PASS.
  RBAC all three tests PASS (37 SQL assertion contract + evaluation
  counters), visibility PASS (116 SQL assertion contract).
  Calendar two PASS/ten FAIL due stale constant-name extractor strings;
  no remaining file-not-found errors. Aggregate six PASS/ten FAIL.
  Reports: db-path-followup-recovery.{log,json}, -exit.json.
- Reader regression proof: old readers fail, repaired readers pass.
  Ignored db-reader-regression-proof.json retained.
- Calendar original W3-01 test already expects Portuguese constant names,
  while original W3-01 types export English constant names.
  Diagnostic baseline-source reproduction is ACTIVE in shell
  sh_26a103cdc001FM2Kw4cJa7fqae; runner prove-calendar-baseline.cjs.
  It copies original test/types, relocates only the physical file pointer,
  uses unchanged DB config/current audited baseline. This is diagnostic,
  not a replacement or loosening of the normal gate.
- Read-only eight-file DB source audit retained locally:
  db-source-mismatch-audit.md. Same assertions/runtime inputs in baseline
  establish inherited SOURCE mismatch, not baseline test execution.
  Includes PostgreSQL tgenabled "O" incorrectly translated to "The";
  leave W3-02 path fixes separate from later assertion reconciliation.
- Read-only W3-03 prerequisite audit retained locally:
  w3-03-prerequisite-audit.md. No schema implementation started.
  Existing map checker is not fail-closed for conflicts and no SQL renamer
  exists; table-scoped names preclude naive global substitution.

- Focused local DB followup FAILED before running Vitest. Baseline
  install/reapply and current checkout isolation check completed, then
  C: ran out of space during tag maintenance and historical release
  marker extraction failed under Git Bash. No final test JSON exists.
  Do NOT claim repaired invariants passed actual DB execution.
- User explicitly approved generated-artifact cleanup. Verified active
  worktree .next is not a symlink/junction and removed ONLY that generated
  directory. Recovered about 7.6 GB on C:. All reports/source/data/
  commits/checkpoints retained; no Docker prune or broad temp deletion.
  Docker subsequently has no Linux engine API pipe; local DB retry is
  blocked until Docker recovers. No engine restart attempted.
- Independent baseline SQL audit COMPLETE, read-only:
  260 hunks, 267 paired lines = 198 SQL comments + 48 PLpgSQL comments
  + 21 metadata payload lines (19 COMMENT ON statements).
  270 repository-path replacements, zero non-path edits.
  No schema structure/RLS/grant/executable function logic changes found.
  COMMENT ON changes stored descriptive metadata, so never say no SQL
  whatsoever changed or file is byte-identical.
- Latest local path repair commit fade1127aa contains invariant fixture
  reader changes and 39/39 passing Node reference tests; DB execution
  still pending. Keep source/path fixes separate from 104 remaining
  DB assertion failures; no complete DB baseline comparison yet.

- THIRD Linux run 48962814370 finished FAILURE. Compatibility fix
  VERIFIED: preview metadata, Linux typecheck, channel audit, role audit,
  migration collision check all PASS. Linux lint and full self-host
  shell job PASS. Release discovery no longer blocks either DB major.
- Both PG15/17 now execute DB suites: 670 files, 615 passed/55 failed;
  5,437 assertions, 104 failed, one skipped/one expected failure.
  These remaining DB failures are NOT all classified as baseline.
  Raw third summary/log/evidence retained, DB failure summary list
  linux-db-failures-pg17.json. Avoid dumping expected SQL negative
  controls/errors: actual FAIL summaries are what need review.
- Fixed three invariant readers with five missing physical targets:
  rbac-unique-evaluation SQL fixtures (base + role/context),
  visibility-unique-role.sql, lib/calendar/types.ts.
  SQL files untouched; RBAC37/visibility116 assertions preserved.
- Node driver/reference/private-CI regression tests pass 39/39;
  targeted edited invariant lint passes. Added actual reader-target
  existence checks without reducing test scope.
- Docker engine is now available locally (linux). Focused real DB
  followup for the three repaired invariant files is ACTIVE:
  shell sh_269eb2744001RZEwfZoqutArML, ignored runner
  tools/run-db-path-followup.cjs, db-path-followup.{log,json} and
  db-path-followup-exit.json. Explicit original read-only release source.
  Await completion, don't duplicate or infer from partial logs.
- Invariant audit found reguas-de-data.ts has four stale symbol-pointer
  names, not filename issues: midiaDerivavelPendente/pendingDerivableMedia,
  falasDoSnapshot/snapshotUtterances, estaPresente/isPresent,
  acaoDaAgenda/scheduleAction. Preserve as follow-up naming-map debt,
  not an ad hoc W3-02 behavior/rule change.
- Baseline SQL raw hashes differ (30350ed... vs c521938...); do NOT
  claim byte-identical schema file. Diff contains mapped comments/
  COMMENT ON metadata references. Read-only agent
  ses_d9615f8daffeiNYtF9T9mCNZB7 independently auditing whole diff
  for any executable SQL/RLS/function logic changes. Await report.

- SECOND Linux CI run 48951088107 finished FAILURE. Operations/evidence
  repaired guards no longer fail; shell job and Linux lint pass again.
  Structural remaining 11 failures match existing W3-01 baseline.
  One product shard finished: 66 failed assertions; other four product
  shards hit existing job ceilings. Across visible FAIL summaries:
  77 exact cached baseline matches + two existing empty suites, confirmed
  against original source. No complete Linux product-suite pass.
  Raw second-run failed log/summary retained locally.
- User then explicitly authorized separate minimal PRIVATE-CI
  compatibility work. This is infrastructure, not path-only behavior:
  verify-parte contents:read + pull-requests:read, no write scopes.
  Advisory PR-file API failure emits NOT MEASURED warning; all actual
  required verification/aggregate steps unchanged.
- check-kit-isolamento.sh supports explicit CLI source
  CONFERENCIA_KIT_REPO, validated owner/repository; release discovery
  and historical tag fetch use same source, no fallback if explicit
  source fails. Unset variable preserves original discovery.
  Configured repository Actions variable CI_KIT_RELEASE_REPOSITORY to
  melgarafael/DeskcommCRM (read-only original product release source).
  No release/main/upstream changes made; no application .env added.
- Docs/configuration/checklist: docs/english-migration/PRIVATE-CI.md.
  CI connects PR/settings -> verification -> visible PR/Actions checks;
  configuration exposed in repository Variables; failures stay visible;
  owner reviews rerun, no automated merge/publication/new app surface.
- Tests: Node tools 37/37; existing workflows/preview/trigger guards
  33/33; Bash syntax and targeted ESLint pass. Regression fixture:
  original helper/workflow eight failures out of nine new tests,
  repaired helper/workflow nine of nine pass. Synthetic gh only,
  no credentials/network/database used by regression tests.
- Compatibility changes must be a separate commit. Next push triggers
  third Linux run; keep draft and report baseline/budget failures honestly.

- FIRST LINUX CI FINISHED, FAILURE: run 48949253241, head 4a0a8e7b61.
  Raw failed log linux-ci-failed.log; structured linux-ci-summary.json.
  Linux lint PASS. Full canonical self-host shell job (part 8) PASS.
  PG15/PG17 baseline install AND reapply PASS, then test:db stopped at
  latest-release discovery. NOT a completed RLS/invariants test pass.
  API confirms private repo isFork=false/parent=null, no published
  release; helper cannot infer upstream. No release/upstream changes made.
- CI part1 preview metadata check failed before typecheck without useful
  emitted error. Reproducing authenticated files API locally succeeds;
  root cause not established, no checks skipped or settings loosened.
  Unit parts2–6 hit existing 15-minute job ceilings and were cancelled.
  Structural part7 mostly exact baseline failures; do not translate
  identifier-pattern assertions or product text ad hoc in W3-02.
- Linux exposed real stale references masked by Windows skipped tests:
  skill-operations-map-and-search.test.ts SEARCH/CHECK launch old
  buscar.sh/conferir-mapa.sh -> mapped search.sh/check-map.sh.
  Evidence scanner positive control restored literal ignored-path
  string (same value), three obsolete quarantined paths removed
  because those scripts/specs already write tracked evidence.
  All scanner negative controls and checks retained, no broad exclusion.
- Focused rerun with Git Bash explicitly on PATH:
  final-linux-found-paths-local.json: 10/10 PASS, zero skipped.
  Both edited tests lint PASS. Aggregate helper overlays this report.
  Earlier skill baseline cases were skipped, NOT passing execution.
- Next push retriggers CI automatically; first run is complete, so no
  in-flight result will be cancelled by this checkpoint. Avoid repeated
  documentation pushes while a new run is active.

- DEADLINE CONTINUATION: user asked to finish fast. Explained entire
  migration cannot be promised today; no gates weakened to meet deadline.
- Uncontended normal-timeout rerun of knobs/layout/board: 9 passed/
  two failed. Knobs and layout now pass at 15s. Board first dynamic
  import still exceeds 15s and leaves duplicate DOM in next test.
  Raw final-uncontended-default.json overlaid by aggregator. Board-only
  thread-pool diagnostic also fails two/five at unchanged threshold.
- User explicitly approved opening draft PR for Linux CI, then approved
  enabling repository Actions (initially disabled) and CI-minute use.
  Draft PR #58: https://github.com/PradeepSomannavar/leadpilot/pull/58
  base feat/english-code, private fork only; not ready to merge.
  API confirmed Actions now enabled=true. No workflow ran while disabled.
  This checkpoint push triggers synchronize after enabling; inspect CI
  run once created. Do not change main/upstream or merge the draft.
- PR body records all known baseline/unit/shell/build/environment
  limitations. Standard build workflow perf is filtered to main and
  may NOT run on feat/english-code PR; do not mistake missing check for
  green build. The ordinary ci workflow accepts all PR base branches.
- NEXT: Linux CI results, reconcile path regressions if any, regenerate
  final aggregate/comparison after uncontended overlay, and accept
  W3-02 explicitly before starting W3-03. No release claim.

- USER RESUMED after pause. Both lanes already finished; no batches
  repeated. Final merge proves 3,705/3,705 inventory files observed,
  zero missing files/unfinished batches. After latest standard overrides:
  40,311 assertions = 39,520 passed/765 failed/26 pending.
- Fixed last confirmed fixture path in stop-reason-has-phrase.test.ts:
  expected failing/acao.ts -> failing/action.ts. Five-file standard rerun
  `final-last-review-default.json` has 19 pass/four fail; tag test now
  passes as well. Four failures remain in knobs, board (two), layout.
  All are the known 15s crossing / late-render DOM fallout.
- Diagnostic of those three files, no assertion edits, invocation-only
  --testTimeout=60000: 11/11 pass in
  `final-last-review-60s-diagnostic.json`. Standard gate is still FAIL;
  do not overlay diagnostic or change repository timeout to hide it.
- First final comparison (before last two overrides) matched 760/767
  failures, seven review entries. Course optional-features.json was
  manually proven to be original recursos-opcionais.json baseline failure.
  The 101->102 course assertion count is the explicit added mapping
  completeness test at course/lessons.test.ts:67, not a dropped assertion.
- Latest final comparison is active:
  `sh_268d972ea001qIMbQ4IQg2cZx0`; previous comparer ended normally.
  Matching now skips title normalization for passed-only files (same
  semantics, avoids processing 40k unrelated titles). Await notification.
- Latest comparison COMPLETED, exit 0: 760 automatic baseline matches,
  one manually proven course-title match, four default-timeout/render
  failures. Zero missing baseline files; only assertion-count change is
  explicit course map completeness assertion (101 -> 102).
  Comparison exit 0 means report generation succeeded, NOT test success.
- Refreshed typecheck active `sh_268d923fe001d5ykhsogGtPgnm`,
  output final-typecheck-refreshed.log and -exit.json.
- Refreshed project lint active `sh_268d92401001JHOQ6TbHfENYbg`;
  local-artifact exclusion only, no repository rule changes.
- Refreshed project lint COMPLETED exit 0 after latest repairs, evidence
  `final-lintTracked.log` and `final-lintTracked-exit.json`. Typecheck
  refresh still awaits notification; do not infer completion.
- Refreshed typecheck also COMPLETED exit 0:
  `final-typecheck-refreshed.log` and `final-typecheck-refreshed-exit.json`.
  Both latest typecheck and project lint pass. Final unit default gate
  still red (761 baseline + four timeout/render failures), standard
  Turbopack build environment-blocked, DB/E2E not run. W3-02 remains
  unaccepted; next decide how to obtain normal-timeout verification in
  a suitable environment without relaxing tests or masking exceptions.
- NEXT: collect these checks, record final matching/manual exception
  evidence, review diff, and determine W3-02 handoff with honest FAIL/
  environment limitations. Do not merge/start W3-03 or announce ready
  while required gate remains red. Standard build Turbopack environment
  blocker, baseline shell failures, DB/E2E gaps remain documented.

- USER PAUSED WORK: save checkpoint and continue later. Start no new
  checks until resumed. Latest pushed prior checkpoint c6ffc85347.
- Final existing lane 1 completed normally while paused, including
  retries 089/091/093/095, all with expected/reported file counts equal.
  BOTH LANES ARE NOW FINISHED; do not relaunch either runner.
  All 94 non-superseded queue batches have reports (original 88 minus
  two timed-out superseded batches plus eight smaller retries).
  NEXT ON RESUME: run merge-unit-queue.cjs WITHOUT --partial to prove
  complete inventory coverage, then compare-final-unit.cjs WITHOUT
  --partial and review latest failures. Earlier 32-missing snapshot is
  stale; no final aggregate has yet been produced after this notification.
  Completed execution does NOT mean tests all passed. No checks started
  in response to this notification; user pause remains in effect.
- While paused, existing comparison job completed normally. Snapshot:
  3,673/3,705 files observed (32 missing), 40,017 assertions:
  39,225 passed, 766 failed, 26 pending. 759 failed assertions match
  cached baseline; seven require review. This is partial, NOT accepted.
  Snapshot unfinished batch list 089/091/093/095 may be stale relative
  to continuing lane 1; inspect its final ledger on resume before retrying.
- Seven review entries: course/lessons.test.ts (one unmatched title with
  known Windows URL-path error), knobs (one timeout), archived board
  (two timeout/DOM fallout), layout suspension (one timeout),
  tag-bulk-shows-existing.test.tsx (one timeout), and
  stop-reason-has-phrase.test.ts:238 (fixture path assertion mismatch).
  Inspect exact last mismatch and map before editing; do not weaken it.
  Results saved as final-unit-comparison-partial.{json,log} and partial
  coverage JSON locally. No new checks started while paused.
- On resume inspect completion notifications/ledgers for existing lane 1
  `sh_265132f5700127khKhtgFa57an` and aggregation/comparison
  `sh_2653fbcab001gHSg6AwB8yaTks` before launching anything.
  Lane 2 is complete. If sleep/restart interrupts remaining jobs, retain
  raw attempts, mark interrupted (not passed), and resume unfinished
  batches only. Raw tooling/reports are ignored local files; do not delete.
- Next: finish exact coverage aggregation via merge-unit-queue.cjs,
  reconcile baseline with compare-final-unit.cjs, repair only confirmed
  introduced failures, rerun affected checks, refresh final typecheck/lint
  after latest fixes, review diff and prepare private W3-02 PR. Never
  reapply moves, start W3-03, or claim readiness before acceptance.

- Lane 2 (`sh_265132f5b001Kmj3nLGYecOTi3`) finished all 47
  non-superseded batches, including retries 090/092/094/096, complete
  expected-file observations. Failures are recorded, not ignored.
- Lane 1 latest observed state: 45 batches complete; retry 093 running,
  095 not started. Await its completion notification, do not duplicate.
- Latest aggregate plus baseline comparison command is active as shell
  `sh_2653fbcab001gHSg6AwB8yaTks` (moved to background after 180s).
  Do NOT launch another comparer or read repeatedly while waiting.
  Basename/full-path title normalization traverses a large mapped
  baseline; it may be slow. Preserve output and optimize matching only
  after this run exits, if needed. No final acceptance until coverage
  and all latest repaired-file overlays are confirmed.

- Newest active queue jobs (supersede all IDs below):
  lane 1 `sh_265132f5700127khKhtgFa57an`,
  lane 2 `sh_265132f5b001Kmj3nLGYecOTi3`.
  Confirmed alive after user said continue; do not duplicate/poll.
- Completed coverage before newest lanes: 2,937/3,705 files, 31,735
  assertions, 31,155 passed/554 failed/26 pending. Partial only.
  Queue completed batches 001–063. Batches 064/065 timed out without
  JSON; raw logs/exit ledgers retained and NOT counted as passes.
- Queue plan now has 96 entries: 064 replaced by eight-file batches
  089–092, 065 by 093–096. Superseded entries retain raw evidence.
  Runner and merge skip only entries with explicit supersededBy;
  all 64 affected files still require complete retry observations.
  Existing batches 066–088 run first. No completed batches repeated.
- Baseline-title normalization in ignored compare-final-unit.cjs now
  maps generated mirror paths and unambiguous renamed file basenames;
  ambiguous conflicting statuses stay ambiguous. This is matching
  evidence only, never a change to any assertion.
- New concrete regression in projection-conversador.test.ts: three
  JSON evidence reads still used old Portuguese basenames. Mapped to
  operator__7-automations-and-failures.json and operator__9-who-can-change.json.
  Focused projection/layout rerun: 24 passed/one failed; projection
  passes, remaining first layout import crosses default 15s.
  Raw `final-projection-layout-rerun.json`; aggregator overlays it.
- Attempted layout-only 60s diagnostic was interrupted by user; no
  complete final-layout-60s-diagnostic.json exists. NOT a pass.
  No diagnostic process survived; primary queue jobs remain active.

- New review repairs in seven tests (cache import regex, workflow
  registry filename keys, escalation notice import, worker failure
  helper import, proof fixture directories, installation reference names).
  Job IDs, scopes/conditions, payloads and synthetic basenames preserved.
  Rerun `final-review-registry-paths.json`: 215 passed/two failed; both
  exact failures already exist in baseline access-revoked fence.
- Evidence fixes: seven bare links in HANDOFF-atrito-index.md to six
  renamed images. `final-evidence-citation-followup.json` passes 79/79.
  Fixed six historical overwrite protection keys in tests/qa-helpers.ts;
  no protection logic, FORCE semantics or screenshot bytes changed.
  Node suites now pass 28/28. Added actual helper-function execution in
  isolated VM with filesystem stubs (not screenshots): all seven refuse
  overwrite, FORCE opt-in still works. Historical old-helper snapshot
  fails six of eight; repaired snapshot passes eight of eight, saved in
  `final-historical-evidence-regression.json`.
- Jev synthetic detector had an old relative import target;
  mapped only ../../escalacao/passagem -> ../../escalation/handoff.
  Default-timeout isolated rerun of Jev/conflict-marker/knobs/archived
  board: 19 pass/three fail in `final-isolated-resource-reruns.json`.
  Jev and conflict-marker pass; remaining three are first-test 15s
  timeouts plus board DOM fallout (a cancelled render finishes late).
- Diagnostic rerun of the same knobs/board assertions with invocation-only
  --testTimeout=60000 passes 8/8, with expensive assertions taking
  16.3s/18.0s. Raw `final-resource-60s-diagnostic.json` retained separately;
  do NOT present this as default-15s success or overlay it into standard
  aggregate. Project timeout and product assertions unchanged.
- Aggregator overlays latest registry/evidence/default-timeout reruns
  in addition to prior focused reports. Keep 60s diagnostic separate.
- Asked the scripts audit agent to terminate any of its unnecessary
  exhaustive scans; confirmed three findings are already repaired.
  Agent could not stop it under read-only permissions. Primary verified
  Python PID 18176 belonged to shell 15480 and stopped only that owned
  redundant scan. Primary queue jobs were NOT stopped. No further
  findings confirmed. Do not launch duplicate broad scans.

- Queue lanes completed batches 001–047 with exact expected-file
  coverage (batch 041 additionally matched one .tsx prefix; aggregation
  deduplicates by inventory path). Both lanes stopped gracefully and
  resumed from their next unfinished batches, not from batch 001.
- ACTIVE newest queue jobs:
  lane 1 `sh_264e0eed00016Kh2AjJgwXSYlL`,
  lane 2 `sh_264e0ef1a0016cXBIA5NGJCNQr`.
  These supersede earlier job IDs. Await notifications; no polling.
- Latest partial aggregate (not final acceptance): 2,428/3,705 files,
  26,373 assertions: 25,818 passed, 529 failed, 26 pending.
  430 failed assertions automatically matched cached baseline; 1,277
  files remain unobserved. Use latest partial JSON, not earlier counts.
- Additional 12-guard rerun completed: 463/472 passed initially.
  Two architecture failures exposed fourteen mapped mirror filenames
  in reseller-billing.architecture.json, four expected mirror prefixes
  in the guard, and physical turn-voice basename in budget-cap map.
  Repaired only physical filenames; all fragment/node IDs preserved.
  Architecture followup passes 348/348 in
  `final-architecture-followup.json`. Combined latest 12-file result is
  465 passed/seven failed; all seven match baseline (executor six,
  Windows separator comparison one). No new acceptance assertion removed.
- Aggregator now overlays final-additional-audit-guards.json and
  final-architecture-followup.json so older reports do not override repairs.
- Read-only review of new partial failures delegated:
  general path/workflow/fixture references `ses_d9b1d7e05ffewpCkGAOwGp1pC5`;
  evidence citation failures `ses_d9b1d7dfdffeCDXJC7cwVGw3r2`.
  Primary still needs isolated reruns for STACK_TRACE_ERROR/timeouts in
  knobs-of-version-published-are-applied, without-conflict-marker, and
  archived-pipeline-board-in-read before classifying them as transient.

- Further audit confirmed and primary repaired 12 guard-test files
  listed in verification JSON `additionalAuditRepairs.guardTestFilesRepaired`.
  Only filenames/import regex literals/executable exception keys changed;
  capture groups, route/runtime values, flags and assertions preserved.
  Latest execution results for these repaired files still need collecting.
  In particular name-of-calendar-never-goes-on-customer.test.ts belongs
  to retained shard 7: force a post-repair rerun before acceptance.
  Others may already belong to the active queue; use report timestamps
  versus this repair checkpoint, not old results.
- Script audit repairs: generate-extensions-catalog.ts now reads store.json
  and targets catalog.json; evidence-webhooks.ts writes to the mapped
  webhooks-history-and-ai directory. Generator --conferir smoke passes
  (three packages/revision 1) without regenerating JSON. Browser script
  itself not run (app/test credentials required).
- Node driver/reference suites pass 20/20. Targeted ESLint on the latest
  scripts and guard changes has zero errors/five existing warnings.
  Do not call pending guard execution green based only on lint.

- Final tracked-tree verification independently replayed all 7,183
  ordered moves against 11,812 original files: zero absent move sources,
  zero missing final files. Current tree 11,817 files; the five additions
  are exactly the checkpoint/evidence files and migration driver/tests.
  Raw inventory evidence: `final-tree-verification.json`. This proves
  path completeness, not behavioral/test acceptance.
- Additional read-only audits launched while existing queue lanes run:
  tests/unit physical references:
  `ses_d9b78c5aaffesX3CnWaM6VrTXA`;
  scripts/** plus triage/** physical references:
  `ses_d9b78c5a7ffe7uAYnZ5MRWLq0M`.
  Await results; do not duplicate scope or assume no findings.

- Latest server restart interrupted queue batches 001/002 before either
  produced JSON. Confirmed no migration Vitest runner survived. Retained
  their raw logs/ledgers as `final-unit-queue-00{1,2}-interrupted-server-restart*`;
  no completed result was discarded. Completed shards 5–8 and the
  102/102 focused rerun remain retained. The queue reuses completed shard
  files except the five modified tests, explicitly re-enqueued for coverage.
- Reviewed path/runner fixes committed and pushed as `56fa1b108d`.
- Queue lanes resumed from unfinished work only:
  `sh_26485b3f0001bNqxxfcaspZDiD` (lane 1) and
  `sh_26485b3f4001Iczt47B1Qwc5Yo` (lane 2).
  Await notifications, do not duplicate or poll.
- Use ignored `tools/merge-unit-queue.cjs` for final aggregation, or
  `--partial` only when a partial diagnostic is needed. It checks exact
  inventory coverage, overlays latest queue/focused observations onto
  complete retained shards, and refuses incomplete final acceptance.
  Then run `tools/compare-final-unit.cjs` for baseline reconciliation.

- Both shard lane wrappers reached the two-hour tool ceiling.
  Shards 1–4 timed out at thirty minutes; 5–8 have complete JSON:
  9,996 tests, 9,686 passed, 293 failed, 13 pending. No timeouts accepted.
  Do NOT launch run-unit-shards.cjs again or merge-unit-shards.cjs.
- Partial combined report: `final-unit-partial.json`; baseline comparison
  `final-unit-comparison-partial.json`. 225 failures matched baseline
  automatically. Two review agents inspected all other needsReview
  entries: five stale-reference test files plus pre-existing course
  Windows URL-path errors / title-mapping mismatches.
- Fixed five test files without relaxing assertions: calendar filename,
  settings subheader filename, opt-out import regex, paired-verification
  link regex, extensions catalog filename. Focused run passes 102/102:
  `final-reviewed-path-repairs.json` and .log. This latest report
  supersedes those five files' earlier failed shard observations.
- Fixed course/menu-do-admin.ts physical filename navigation.ts ONLY;
  Windows URL pathname conversion remains pre-existing, not repaired.
- Node-only tooling .test.mjs suites were being loaded by Vitest.
  Added a precise Vitest exclusion for tools/english-migration/*.test.mjs;
  these suites run separately with node --test, 18/18 pass.
  No product tests excluded. Targeted lint: zero errors, six existing
  unused-argument warnings in post-entry-channel-effects.test.ts.
- New queue plan `final-unit-queue-plan.json` was built from actual
  Vitest --filesOnly inventory (3,705 product/guard files, two Node-only
  tooling files handled separately), retaining complete shards 5–8.
  88 batches, maximum 32 files each; changed test files re-enqueued.
- ACTIVE: ignored `tools/run-unit-queue.cjs 1` and `2`, shell jobs
  `sh_2642a4c5b0017prG8xWjxg2Bmq` and
  `sh_2642a4c5f001vieeI1qHxyZ5B8`.
  Each batch writes final-unit-queue-NNN.{json,log} and -exit.json.
  Lanes stop gracefully after ninety minutes; each batch has a
  fifteen-minute ceiling and stops its lane if incomplete.
  Await completion notifications; do not poll, duplicate, or discard.
- The full run is still NOT complete. Future aggregation must retain
  completed shard files, overlay latest queue/focused rerun observations,
  exclude only the two independently-run Node suites, and prove exact
  inventory coverage. Old final-unit-exit.json does not claim success.
- Investigated timeout root cause: broad batches exceeded runtime
  budget under Windows startup/import/environment overhead and memory
  pressure. Recovery narrows/checkpoints work instead of rerunning
  completed tests or merely increasing timeouts. Earlier finish estimate
  was too optimistic; no reliable new finish time until coverage closes.

- User resumed and explicitly requested parallel work.
- Original monolithic unit job was cancelled by server restart, NOT
  passed. Its log/ledger are preserved as
  `final-unit-interrupted-server-restart*`; current `final-unit-exit.json`
  explicitly records interruption until a complete shard merge exists.
- Unit verification restarted in 16 resumable shards, two parallel lanes,
  one worker each (about 2.4 GB RAM free at launch; avoid higher concurrency).
  Runners: ignored `tools/run-unit-shards.cjs 1` and `2`.
  Shell jobs: `sh_263b731e900148TX1ZqW9fO7Yg` and
  `sh_263b731ef001Q5ncmMahpiEJPQ`. Await completion notifications,
  not polling. Each shard saves JSON, progress log and exact exit.
- On completion, run ignored `tools/merge-unit-shards.cjs`, then
  `tools/compare-final-unit.cjs`. Merge rejects missing/interrupted
  reports and duplicate test-file observations. No gate passes yet.
- Contributor session-fix rerun runs independently via ignored
  `tools/rerun-session-contributor.cjs`, shell job
  `sh_263b731ef002QpoOFAQZvWpdNo`; output
  `final-contributor-session-fixed*`. Await notification.
- Read-only shell/extensionless/Docker reference audit delegated to
  explore session `ses_d9c49c121ffeO9tIQIMgV7Soa5`; do not duplicate
  its audit scope. Primary handles test-result reconciliation.
- All paths above beginning `tools/` or `final-` refer to local ignored
  `test-results/english-migration/w3-02/`, not the tracked tools folder.
- The older sleep checkpoint below is historical. Do NOT reapply any
  chunk or start W3-03 before accepting W3-02.
- Contributor session-fix rerun completed: exit 0, 112/112 cases pass.
- Parallel audit completed and four source files repaired:
  executor install.sh local sources (installed service names preserved),
  contributor pre-voo.sh checker path, and operations check-map.sh/search.sh
  catalog.ts plus interface-map.md references. Skill mirrors synchronized.
  No route, runtime contract or documentation language was translated.
- Regression checks now pass 18/18. Latest isolated fixture proof saved
  as `final-shell-reference-regression.json`: old snapshot 4/8 failed,
  repaired snapshot 8/8 passed. Earlier fixture attempt omitted who-sou.sh;
  corrected fixture, not product code, before recording this result.
- Operations search --menu smoke: exit 0, 77 lines saved in
  `final-operations-menu.log`. check-map --ci now locates repository/files
  and reports 64 documentation/name discrepancies over 76 entries; this
  is not an all-green documentation claim. Four edited shell scripts pass
  bash syntax checks; targeted test ESLint with --no-ignore passes.
- Machine memory dropped to about 0.8 GB free while tests were active.
  User requested more workers; explained why increasing beyond two now
  risks thrashing/OOM. Continue two test workers plus independent audit;
  reassess memory before raising concurrency, do not claim four workers.

- Prerequisite PR #57 reviewed and merged only into the private fork's
  `feat/english-code`: `cb207580735c481bc522f29a549f524424799e65`.
- Active branch: `en/W3-02-paths`, started from that exact merged target.
  Worktree: `C:/Users/Asus/lp-wt/W1-INTEGRATION`. Root checkout remains untouched.
- Current map has **7,183 sequential moves**, not the stale 7,223 in the ticket.
  Replay found no missing sources or tracked target collisions.
- Chunk manifest: ignored `test-results/english-migration/w3-02/plan.json`.
  Approved-temp generator `w3-02-plan.cjs` preserves map order, isolates overlapping
  endpoint dependencies, caps folder chunks at ten moves and independent file
  chunks at 250. This produces **51 chunks**, not 719 ten-file micro-batches.
- First chunk: entries 1–10, ten folder moves / 287 tracked files.
  Map file: `test-results/english-migration/w3-02/chunks/001.json`.
  All first-chunk physical destinations were checked absent before application.
- Driver hardened with tracked-path proof and dependency rejection. Bare words,
  persona values, dictionary keys, URLs/routes and Git branch refs stay intact.
  Bounded Node regression suite: **9 tests passed**.
  Repository ESLint ignores the tool files (reported warnings, not a lint pass).
- Fragmented filesystem components and escaped source-reader regexes repaired
  in nine scoped files; external-site course URLs and runtime data preserved.
- **Chunk 001 runner is active**: final dry-run → apply → root typecheck →
  AST/URL preservation audit, with independent exits saved to
  `test-results/english-migration/w3-02/chunk001-exits.json`.
  Approved-temp runner: `w3-02-chunk001.cjs`.
  Do not rerun a completed application after a restart. Inspect ledger first.
- Chunk 001 **dry/apply completed exit 0**: ten moves / 287 files,
  107 module-specifier edits / 204 physical-path edits / 128 rewritten text files.
  Initial typecheck found one accidental generic rewrite of a LOCAL
  `./extensoes` import in `course/semear/admin-extensoes.ts`; restored it.
  Driver agent is adding source-relative path proof and a regression test before
  any next move. Do not reapply chunk 001.
- Additional course fixture roots repaired explicitly (`course/licoes/${mod}.json`
  and copied course output directory). Arbitrary CLI output overrides unchanged.
- AST preservation audit completed: **81 changed code files, zero non-literal
  syntax changes, zero changed external URLs/absolute route literals**.
- Four focused path/fixture guards completed with four workers:
  **40/40 passed**. No full suite rerun.
- Final driver regression suite **10/10 passed**, including local relative-import
  disambiguation. Repaired only physical help-command paths in five triage Python
  files and one Git pathspec exclusion; Git branch/ref strings remain unchanged.
- Root typecheck post-repair rerun **exit 0**:
  `test-results/english-migration/w3-02/chunk001-typecheck-final.log`.
  Chunk 001 accepted: entries **1–10**; next chunk is **002 / entries 11–20**.
  Do not reapply the first chunk or rerun its completed checks.
- Chunk 002 manual-reference audit is complete (approved-temp agent report):
  course `licoes`/`demonstracoes` filesystem segments and escaped regexes become
  `lessons`/`demos`; dynamic-import directory `semear` becomes `seed`.
  Component variables regex and docs integration split path need explicit updates.
  Preserve serialized `licoes`, CLI IDs and external-site course URLs.
- Chunk 001 committed/pushed as **`749767e786`**.
- Chunk 002 manual repairs are complete in eleven scoped files. Its
  dry/apply/typecheck/preservation runner is active with `MIGRATION_CHUNK=002`.
  Inspect `test-results/english-migration/w3-02/chunk002-exits.json` before
  resuming; never rerun a completed application. No chunk 002 verdict yet.
- A parallel read-only agent audits fragmented/dynamic references for upcoming
  evidence-only chunks 003–009; do not apply later chunks ahead of the map order.
- Chunk 002 **accepted**: entries 11–20, ten moves / 311 tracked files,
  12 module-specifier edits / 37 physical-path edits. Root typecheck exit 0,
  preservation audit: 21 changed code files / zero non-literal syntax changes /
  zero URL or route changes. Reference scan of course sources found no old
  moved-directory prefixes. Next: chunk 003, entries 21–30.
- Chunk 002 committed/pushed as **`fa79d82c2e`**.
- Chunk 003 runner is active (`MIGRATION_CHUNK=003`); inspect
  `chunk003-exits.json` before resuming. It moves evidence directories only.
- Chunk 003 dry/apply/typecheck/preservation all completed exit 0:
  43 moved files, 20 physical-path edits, one changed-code file with no syntax
  or URL/route changes. **Acceptance waits on five split-path repairs** in
  evidence-writing e2e specs (admin Google/tenants, mobile serving, source
  signature, owner-filter screenshots). An agent owns these repairs now.
- Evidence-only chunks 004–008 have confirmed fragmented-reference repairs.
  The agent is preparing per-chunk patch text in approved temp, not applying
  future-chunk edits early. Chunk 009 has no confirmed extra manual repair.
  All 70 physical destinations in chunks 003–009 were absent during audit.
- Chunk 003 **accepted** after its five split-path repairs. Final preservation
  audit: six changed code files / zero non-literal syntax or URL/route changes.
  Root typecheck passed; subsequent repairs changed only evidence-directory
  string segments in five e2e specs, and were reviewed without repeating typecheck.
- Prepared patches `w3-02-manual-004.patch` through `008.patch` live in approved
  temp; apply each **before its chunk**, in original order. 006/007 use pre-move
  evidence filenames. Chunk 010 patch is also prepared and unapplied.
  Next: chunk 004 / entries 31–40.
- Chunk 003 committed/pushed as **`9811e8cdb9`**.
- Resumed on 2026-12-09: chunk 004's eight manual reference repairs were
  already present; no running process or chunk004 ledger existed.
  Started its dry/apply/typecheck/preservation pipeline once, with
  `MIGRATION_CHUNK=004`. Check `chunk004-exits.json` before any restart.
- Two read-only agents now prepare exact manual-reference patches for
  upcoming library-directory chunks 011–014, in parallel with ordered moves.
- Chunk 004 accepted: entries 31–40 / 231 files moved, all stage exits 0.
  Eight split evidence-path repairs included. Preservation audit: 23 changed
  code files, no non-literal syntax changes, no URL/route changes. Verified all
  ten destinations exist and their old roots do not; calendar evidence guard
  does not silently bypass its renamed directory. Next: chunk 005 / entries 41–50.
- Chunk 004 committed/pushed as **`a1e3783829`**.
- Chunk 005's six split evidence references repaired; its pipeline is active.
  Use `chunk005-exits.json` to resume without repeating completed stages.
- Future manual patches 011/012 are prepared in approved temp and reviewed;
  source-scanner dictionary keys are filesystem inventories, not serialized data.
  Chunks 013/014 audit remains active. A separate audit now examines generated
  skill mirrors and local action references for chunks 015/016; do not hand-edit
  generated `.claude/skills` content.
- Chunk 005 accepted: entries 41–50, 70 moved files, six manual split-path
  repairs; all stage exits 0. Preservation: 13 changed code files, no syntax
  or URL/route changes. All ten physical moves verified. Next: chunk 006.
- Patches 013/014 are also prepared and reviewed (ordinary unified diff format,
  convert to patch-tool envelope when applying). They target isolated references
  in some files also touched by 011; apply sequentially, not all at once.
- Chunk 005 committed/pushed as **`4bf166f1cc`**; chunk 006's twelve manual
  split references are repaired and its pipeline is active. See chunk006 ledger.
- Reused W3-01 full and targeted reports to build ignored
  `test-results/english-migration/w3-02/baseline-index.json`: **3,705 files /
  763 inherited failed assertions** after verified whole-file overrides.
  No tests were rerun to build this cache. Verified the merged base tree equals
  W3-01's final tested head. Explicit coverage exception: corrected two-login
  scanner expanded from one failing positive control to 17 passing assertions;
  preserved and recorded rather than silently flattening assertion counts.
- Chunk 006 accepted: entries 51–60 / 104 moved files, twelve split-reference
  repairs, all stage exits 0. Seventeen changed-code files audited: no syntax or
  URL/route changes. All ten physical moves verified. Next: chunk 007.

## Policy gate before chunk 015

**Resolved by explicit user authorization on 2026-12-09:** user selected
**“Rename IDs too (Recommended)”**. Rename the corresponding skill invocation IDs
and every activation reference together with each folder, regenerate mirrors,
and preserve strict loader tests. A read-only agent is expanding the 015/016
patches accordingly; do not apply the older path-only versions.

## Latest accepted chunk

- Chunk 007 accepted: entries 61–70, 72 moved files, three explicit filesystem
  repairs. Dry/apply/typecheck/preservation exits 0; five changed TS code files
  with no syntax or URL/route changes. Ten physical moves verified.
- Next: chunk 008, entries 71–80; prepared patch has two split evidence paths.
- Chunk 007 committed/pushed as **`2024a3caa1`**.
- Chunk 008 accepted: entries 71–80, 38 moved files, two split-path repairs;
  all stages exit 0. Six changed-code files audited with no syntax or URL/route
  changes. All ten physical moves verified. Next: chunk 009, entries 81–90,
  which has no additional confirmed manual-reference repair.
- Chunk 008 committed/pushed as **`86ff57b56b`**.
- Chunk 009 accepted: entries 81–90 / 223 moved files / 148 physical path
  edits. All stage exits 0; five changed-code files audited, no syntax or
  URL/route changes, all ten physical destinations verified.
- Next: chunk 010. Apply its prepared eleven-site patch before moving;
  maintenance directory changes require the final packaging shell gate.
  No application route, invocation contract or installed container/router/env
  identifier is renamed in chunk010.
- Chunk 009 committed/pushed as **`b62b11df64`**.
- Chunk 010's prepared manual repairs are applied; its pipeline is active.
  Check `chunk010-exits.json` before resuming. Maintenance shell filename,
  function names, router/container IDs and environment keys remain unchanged.
- Final packaging validation prerequisite measured once on 2026-12-09:
  Git Bash exists, but **Docker Desktop Linux engine is unavailable**
  (`docker version` cannot reach its named pipe). Do not claim Linux shell-gate
  success. Windows Unix permission limitations from W1 remain applicable.
- Chunk 010 accepted: entries 91–100 / 81 moved files; all stage exits 0.
  Seventy-three module-specifier and 97 physical-path edits. Preservation:
  39 changed-code files, no syntax or URL/route changes. All ten physical
  destinations verified. Four changed shell files passed Git Bash `-n`
  (syntax only, not a shell-suite pass). Next: chunk 011 / entries 101–110.
- Chunk 010 committed/pushed as **`d744a9c7b1`**.
- Chunk 011's twelve manual source-path/guard-inventory repairs are applied;
  its pipeline is active. Inspect `chunk011-exits.json` before resuming.
- Authorized skill-ID patches 015/016 are expanded and prepared, unapplied.
  Patch016 explicitly fixes nine repo-root local-action callers across six
  workflows; source-relative generic rewriting correctly leaves them ambiguous.
  Preserve strict loader tests. Existing Cursor/.agents rule-body language drift
  is inherited and was not normalized by ID-only changes.
- A read-only agent is checking remaining map entries for Windows case-only,
  reserved-name/path-length and exclusion risks while ordered moves proceed.
- Windows preflight complete: replay matches all 7,183 entries / 51 chunks,
  no remaining source/target/casefold/reserved-name blockers. Longest resulting
  absolute path 151 characters; no broken imports found in excluded tool files.
- Chunk 011 accepted: entries 101–110 / 263 moved files / 1,101 module edits.
  Root typecheck exit 0; 626 changed-code files audited without non-literal
  syntax or URL/route changes. All ten physical moves verified.
  Next: chunk 012 / entries 111–120; four prepared manual repairs.
- Chunk 011 committed/pushed as **`c43650d319`**.
- Chunk 012's four manual repairs are applied and its pipeline is active.
- Parallel audits now prepare nested runtime/i18n/follow-up directory references
  for chunks 019–021 and nested evidence/fixture/skill-reference folders for
  017/018/022/023. Generated mirror sync must also follow later source skill
  child-directory/file moves, not only initial skill folder moves.
- Nested audit results: chunk017 has no confirmed extra manual repair;
  patches 018/022/023 are prepared, unapplied. **Before chunk022**, explicitly
  route `lib/mcp/tools/catalog.ts` barrel exports through `./catalog/index`;
  `./catalog` would self-re-export after the directory move.
- Coordinate patch022 contexts with earlier019 measurement-directory repairs
  (two evidence source lines change twice). Chunk021 also needs the dynamic
  fixture suffix in `tests/unit/helpers/chave-dinamica.ts`; runtime audit agent
  has these findings and is expanding its patches.
- Chunk 012 accepted: entries 111–120 / 171 moved files / 994 module edits.
  All stage exits 0; preservation covered 623 changed-code files without
  non-literal syntax or URL/route changes; all ten physical moves verified.
  Next: chunk 013 / entries 121–130, five prepared manual references.
- Patches 019/020/021 are prepared and reviewed. Patch022 must retain
  post019 `measurement-leak` in both removed/added contexts, changing only
  `turnos` → `turns`. Patch021 also repairs tools' own translation-catalog paths;
  the driver's intentional tool-directory exclusion does not excuse stale readers.
- Chunk 012 committed/pushed as **`f5bceca189`**.
- Chunk 013's five manual references are repaired and its pipeline is active.
- Preservation helper now reads HEAD blobs through one `git cat-file --batch`
  rather than spawning Git per source file. The same AST and literal checks
  remain; byte-safe parser verified with Unicode/empty/malformed/truncated
  fixtures plus parity checks against two real Git blobs.
  Dependency: approved-temp `w3-git-batch.cjs`; preserve alongside audit script.

- Chunks 015/016 move source skill directories, but loader tests enforce
  frontmatter `name === directory` and use directory names as invocation IDs.
  Preserving stable IDs while moving folders therefore breaks existing contracts.
- Do not silently rename invocation IDs, weaken assertions, or hand-edit mirrors.
  Obtain explicit policy: authorize corresponding skill-ID migration and all
  activation references, or defer the skill-directory moves.
- Manual patches 015/016 are prepared in approved temp, unapplied.
- When authorized: validate no independent work in obsolete generated mirror
  folders, remove only those obsolete mirrors, run updated `pnpm skills:sync`,
  then stage generated output. Generator does not remove orphan directories.
- Keep `manutencao.sh`, container/router keys and runtime/env IDs intact in
  chunk010; its prepared patch changes only physical maintenance directories.
- Verification policy: one typecheck + reference/diff review per accepted chunk,
  commit/push meaningful chunks; final W3-02 lint/unit/build once, then affected
  reruns only. Keep stage exits and raw logs so restarts do not repeat completed work.
- URL route segments belong to W3-06, not this ticket. Runtime strings/serialized
  keys and product behavior stay unchanged. No schema changes or release fragment.
- Chunk 013 accepted: entries 121-130 / 146 moved files / 513 module edits.
  All stage exits 0; preservation covered 356 changed-code files without
  non-literal syntax or URL/route changes; all ten physical moves verified.
  Next: chunk 014 / entries 131-140, five prepared manual references.
- Chunk 013 committed/pushed as **`5c3da85dd0`**.
- Chunk 014 accepted: entries 131-140 / 56 moved files / 244 module edits.
  All stage exits 0; preservation covered 195 changed-code files without
  non-literal syntax or URL/route changes; ten physical moves verified.
  Next: chunk 015 / entries 141-150, skill-ID authorization patches.
- Chunk 014 committed/pushed as **`7cde7b53e2`**.
- User authorized skill invocation-ID renames together with the folder moves
  ("Rename IDs too"); loader assertions stay strict and mirrors are regenerated.
- Course filename contract pending: lesson/seed files become English in chunks
  025/026 while serialized module IDs stay Portuguese. Add explicit ID-to-file
  maps in `course/licao.ts` before those moves and update `capturar.ts`,
  `atualizacao.ts`, `licoes.test.ts` and `semear-demonstracao.ts`.
- Relative Markdown/HTML asset links the mover cannot rewrite were scanned:
  393 references will be repaired in one final pass before the W3-02 gates.
- Chunk 015 accepted: entries 141-150 / 51 moved files / 2 module edits.
  All pipeline exits 0; preservation covered 9 changed-code files without
  non-literal syntax or URL/route changes; ten physical moves verified.
  Skill invocation IDs renamed with their folders; the six obsolete generated
  mirror directories were removed and `pnpm skills:sync` regenerated them.
- Chunk 015 post-apply repairs: aligned the Cursor guide body with the source
  rule body, updated the session-hook comment/paths, and fixed the contributor
  shell test's stale `triagem/scripts` copy paths. That suite now passes
  112/112 in Git Bash. `tests/unit/skills-embutidas.test.ts` passes 99/99.
- Chunk 015 committed/pushed as **`60a0aa26a4`**.
- Next: chunk 016 / entries 151-160; patch 016 refreshed for the English Cursor
  body and verified at 35 files / 54 hunks with zero fuzzy matches.
- Chunk 016 accepted: entries 151-160 / 48 moved files / 8 module edits.
  All pipeline exits 0; preservation covered 12 changed-code files without
  non-literal syntax or URL/route changes; ten physical moves verified.
  Operations, metrics and living-system IDs renamed with their folders;
  obsolete mirrors removed and regenerated.
- Chunk 016 committed/pushed as **`TBD`**. Post-apply checks: skills mirror
  99/99. Contributor shell suite 112/112 in Git Bash. Install-guides shell
  test is 17/80 red on this Windows host because Git Bash `ln -s` copies
  instead of creating symlinks; those `-L` and copy/link-specific cases are
  an inherited platform limitation, not a regression.
- Next: chunks 017-024 in order. Patch 022 contexts were corrected to keep
  `measurement-leak` and change only `turnos` -> `turns`.
- Chunks 017-024 accepted and pushed:
  - 017 `b853cbf0a1` (2 changed-code files), 018 `f79aa0848c` (7),
    019 `d9b8d45114` (144, one reviewed non-literal change in the
    Tailwind probe that maps before/after folders explicitly),
    020 `1a7e18e7f6` (294), 021 `ce5f4cd286` (103),
    022 `5aba25b11b` (64), 023 `ef53e6e5e7` (2), 024 `6e44f065e8` (324).
  - Chunk 022 exposed a mover ambiguity: the directory
    `agent/conversa-do-caso` moved to `case-conversation`, while the
    sibling barrel file `conversa-do-caso.ts` stays until chunk 031.
    The mover redirected bare imports to the directory; the three bare
    imports were restored to `conversa-do-caso` until the file moves.
  - Chunks 017-021 preservation logs were produced without
    `MIGRATION_CHUNK`, so their move remapping was incomplete. A
    retrospective audit compared each commit with its parent using that
    chunk's move map; results above are the corrected counts. All are
    literal-only except the reviewed chunk-019 conditional.
  - Chunk 023 renamed skill reference folders and required
    `pnpm skills:sync`; the generated `deskcomm-operations` mirror was
    regenerated and committed with the chunk.
- The OS temp cleanup removed the migration helper scripts. They were
  recovered from the session database and now live under
  `test-results/english-migration/w3-02/tools/` (ignored), together with
  the preservation audit, batch runner, course patch and manual patches.
- Next: chunk 025 (course lesson files) with the explicit module-id to
  English-filename map applied before the moves; chunk 026 adds the seed
  map.
- Chunk 025 accepted and pushed at `6dc99a54f6` (entries 481-730,
  250 moves, 250 tracked files, 794 module-specifier edits, 160
  physical-path edits). Typecheck 0. Preservation audit: 485 changed
  code files, zero URL/route changes, and five reviewed structural
  changes that are the intentional course filename map:
  `course/lesson.ts` (`LESSON_FILE_OF_MODULE` + reverse map),
  `course/capture.ts`, `course/update.ts`, `course/licoes.test.ts`,
  `course/atualizacao.test.ts`. All 838 literal substitutions map to
  chunk moves or to the map; the only remaining additions are the 126
  map strings, two `./lesson` imports, and one new test title.
  - The map has 63 module IDs. Chunk 025 moved 39 lesson files; the
    other 24 entries point to files moved by chunk 026. Until 026 lands,
    `course/licoes.test.ts` will fail because those files are absent.
    Do not run the full unit suite in this gap.
  - Stale skill references from earlier path chunks were repaired
    (contribute, extension, install, metrics, new-customer, operations,
    prompt, plus the Cursor rule), obsolete Claude mirrors were removed,
    and `pnpm skills:sync` regenerated the mirrors.
    `tests/unit/skills-embutidas.test.ts` passes 99/99.
- Next: chunk 026, which runs course mode 026 first: adds
  `SEED_FILE_OF_MODULE` (52 mapped seeds), wires it into
  `course/update.ts` and `course/semear-demonstracao.ts`, updates the
  exclusion regex, and rewrites `montar.ts` to `build.ts`.
- Chunk 026 accepted and pushed at `aefba8fc92` (entries 731-980,
  250 moves, 250 tracked files, 104 module-specifier edits, 306
  physical-path edits). Typecheck 0. Preservation audit: 105 changed
  code files, zero URL/route changes, four reviewed structural files:
  `course/lesson.ts` (the 52-seed filename map),
  `course/update.ts` (seed lookup plus the English exclusion regex),
  `course/seed-demo.ts` (seed resolution through the map), and
  `course/jornada.test.ts` (the filename-equals-niche-id assertion
  cannot hold while demo files are English and runtime niche ids stay
  Portuguese).
  - Validation found stale references the path mover had missed and
    fixed them here: `course/exportacao.test.ts` now writes
    `lessons/`/`demos/` fixtures, `course/build.ts` reads
    `page.html`/`style.css`/`demos.css`/`demos.js`, `course/language.ts`
    reads `spanish-alvos.json`/`spanish-demo.json`, and the shell tests
    use `uninstall_docker.sh`/`docker-compose.supabase-network.yml`.
  - Course suite against the baseline gaps: `atualizacao` 24/24 and
    `jornada` 10/10 pass; the remaining failures are the recorded
    Windows/baseline ones (`exportacao` 3, `idioma` 4, `licoes` 86,
    `manifesto-jornadas` 7, `receitas-jornadas` 2). Both repaired shell
    tests pass; `tests/unit/skills-embutidas.test.ts` 99/99.
- Next: chunk 027 (docs/evidence paths, no code patch). Run the batch
  directly; no course/fixture preparation is needed. Keep an eye on
  docs links because the end-of-W3-02 link repair has not run yet.
- Chunk 027 accepted and pushed at `0ed63165e9` (entries 981-1230,
  250 moves, 250 tracked files, 167 physical-path edits, 6 changed
  code files). Typecheck 0; preservation audit exit 0 with only literal
  documentation-path substitutions and zero URL/route changes.
- Known deferred until the last move: the docs/evidence link repair has
  not run, so `tests/unit/documentacao-aponta-para-o-que-existe.test.ts`
  and `tests/unit/evidencia-citada.test.ts` are red. `w3-relrefs.cjs`
  covers Markdown/HTML links; backtick evidence citations will need
  their own pass. Do not treat these as chunk regressions.
- Next: chunk 028 (docs/evidence paths, no code patch). Run the batch
  directly.
- Chunk 031 accepted at `637bb14038`, with reference repairs at
  `f473e17b09` (entries 1981-2230, 250 moves, 1,031 module
  specifiers, 242 physical-path edits). Hooks, kit scripts,
  extensions catalogs, infra, `lib/calendar`, scheduled messages and
  `lib/agent-engine` moved. The move audit was clean (648 changed code
  files, zero non-literal, zero URL/route changes).
  - Repairs after the move: `_common.sh` now sources `_manifests.sh`;
    `update.sh` sources `maintenance.sh` and calls `brand-emails.sh`;
    `install.sh` calls `brand-emails.sh`; `start.sh`, `diagnose.sh`,
    `extension.sh` and `brand-emails.sh` name themselves correctly;
    eight shell tests and `test-validators.sh` use the new names; the
    login page and its unit test say `brand-emails.sh`;
    `DESCRIPTION_READERS` points at `customer-service-context.ts` and
    `case-conversation/read.ts`; the caller map, agenda-name,
    branding, media-reader, blank-bubble and occupancy tests point at
    the renamed files; evidence capture scripts write the new image
    names.
  - Typecheck 0. Targeted unit run shows only the recorded Windows
    failures (`namespace-das-imagens` needs `bash`/`grep` on PATH;
    `nome-da-agenda` compares backslash paths). Four shell tests fail
    identically at parent `f57c0199e6`: `jq` absent, Python absent, and
    the Supabase compose/preflight fixture cannot run here.
- Chunk 032 pushed at `0e52ab0ee0` (250 moves; 1,963 module-specifier
  edits; 396 physical-path edits). The initial move audit found 1,205
  changed code files, zero non-literal changes and zero URL/route changes.
  Follow-up repairs at `1ea7461aa4` update source-reading maps, negative
  import guards, filename regexes and split path filenames. No runtime
  contract strings were translated. SQL/shell comment-only work remains
  deferred.
  - Latest typecheck and scoped ESLint exit 0. Targeted verification
    across 10 files: 119 passing cases, one pre-existing Portuguese
    handoff-prompt assertion failure confirmed in `baseline-index.json`.
    Full lint/unit/build/shell remain deferred until the last move.
- Chunk 033 pushed at `1d4ca4381f` (250 file moves across cadences,
  campaigns, portfolio, catalog, channels, billing, cold-call, contacts,
  conversions, cron, email, errors and escalation).
  - Initial typecheck exit 2 exposed a stale `rodada.ts` path-map key.
    Repaired that key plus caller/reader/random-id/address-book maps,
    the email-template filename, and split source-reading paths.
    Latest typecheck exit 0; preservation exit 0 (973 code files,
    zero non-literal changes, zero URL/route changes). All destinations
    present and old paths absent.
  - Targeted unit run: 71 passed, 8 failed. All eight failure titles
    match `baseline-index.json`: seven email-language assertions and
    the Windows address-book path comparison. Do not call the full
    suite green; it has not run for this ticket yet.
- Chunk 034 pushed at `1ea63e00aa` (250 file moves across escalation,
  event-log, extensions, external-db, finance, followup, inbox, leads
  and others). Latest typecheck exit 0; targeted unit tests 156/156
  across 12 files pass. All destinations verified.
  - Preservation: 1,363 changed code files, zero non-literal changes.
    Raw audit exit 1 is a reviewed false positive: a test title starts
    with `/legal` and embeds `lib/legal/operator.ts` instead of
    `operador.ts`. `/legal` itself and all external URLs are unchanged.
    The raw flagged-file evidence remains recorded; the ledger
    records both raw exit 1 and reviewed acceptance exit 0.
  - Repairs cover caller/reader/random-id maps, followup scheduling
    filename keys, split source-reading paths, import regexes and a
    negative import guard. No runtime contract strings translated.
- Chunk 035 pushed at `92fe596162`, with source-reading repairs at
  `bf751ba2c0`. All 250 moves verified; move preservation audit:
  876 changed code files, zero non-literal changes, zero URL/route
  changes. Follow-up audit: six literal-only files.
  - Latest typecheck and scoped ESLint exit 0; six targeted test files,
    73/73 cases pass. Repaired the media reader map (including its own
    path), branding map, retention policy/API-version split paths,
    evolution platform-control fixtures and MCP tool exclusions.
- Chunk 036 pushed at `31f5f339be` (250 moves), after the batch paused
  for reference review. Final typecheck exit 0; preservation exit 0:
  859 changed code files, zero non-literal or URL/route changes.
  - Scripts-only tsc exit 2: 11 diagnostics, all in the recorded
    W3-01 scripts baseline after filename normalization (15 then, 11
    now; no introduced diagnostics). Do not call scripts tsc green.
  - Targeted unit checks across 21 files: 388 passes and 11 existing
    LGPD language failures. Initially two more failed source-regex
    checks; repaired mapped import paths and reran both files: 46/46.
  - Targeted shell suites: guard-hooks, migration collision, E2E env,
    and voice-agent image probe pass. Guide installer: 17/80 failures,
    exactly the same failure labels at parent `f90a4455d2` in a clean
    detached worktree (subsequently removed normally).
  - Repaired CI host mount paths (kept the probe's container path),
    shell fixtures, split file reads, PDF/LGPD fixture filenames,
    source import regexes, maps and the watcher basename entrypoint.
    `pnpm skills:sync` reports all mirrors faithful.
- Chunk 037 accepted: final typecheck and preservation exit 0;
  130 changed code files, zero non-literal or URL/route changes;
  all 250 destinations verified.
  - Repaired Python imports (`measurement`, with `promises as promessas`
    and `probe as sonda` aliases preserving local/runtime names) and
    moved fixture filenames, shell add-on references, the media reader
    map and the shutdown test's split filename.
  - Python discovery: 85 tests, 13 failures + 22 errors. The same
    35 failing/error test IDs occur at clean parent `62a2dd7799`
    after normalizing renamed test-module filenames; no introduced IDs.
    Contributor shell suite: same one failing case at parent
    (`mantenedor: silêncio total`), 111/112 passing. Temporary baseline
    worktree removed normally. Mover regression tests 10/10.
  - User requested parallel work. Read-only review of unit batches
    01–03 (120 files) found 64 baseline failures and one missed path:
    `open-deal-through-link.test.tsx` needed `_history.tsx`.
    Repaired and reran: 5/5. Scoped repair ESLint exit 0.
  - Six renamed course-test files: 76 passed, 100 baseline failures;
    exact assertion comparison found no new failures and no missing
    baseline assertions. Update 24/24 and working-hours 10/10 pass.
    Evidence: `course-037-{results,comparison,exit}.json`.
  - Unit batch 04 completed: 40 files, 272/272 passing. Batch 05 was
    interrupted at the user's request, NOT completed; 06–07 not started.
    Outputs/explicit exits remain in `unit-037-remaining-*.json`.
- USER CADENCE UPDATE: no per-chunk unit or other large test suites.
  Defer unit/build/shell suites to the end of W3-02. Between chunks,
  keep typecheck alone, physical destination checks, reference review,
  preservation audit, commit and push. Never describe interrupted
  checks as passing. Parallelize static/reference review where useful,
  but keep the ordered move chunks serial.
- Chunk 038 pushed at `4f2561b1c2`: 250 test-file moves verified.
  Static parallel reference review found a stale turn-language scanner
  self-exclusion; updated both the source and test filename suffixes.
  Final typecheck and preservation exit 0 (one literal-only code file,
  zero URL/route changes). SQL/manifest edits only update test citations.
  No unit/build/shell suites run, as requested.
- Chunk 039 accepted: final typecheck and preservation exit 0;
  all 250 destinations verified, two changed code files, zero
  non-literal or URL/route changes. Parallel static review found and
  repaired the branding exemption key for `external.test.ts`.
  Nonblocking stale comment citations remain for the final cleanup.
  No unit/build/shell suites run.
- Chunk 040 accepted: all 250 destinations verified. Final typecheck
  and preservation exit 0 (nine changed code files, zero non-literal
  or URL/route changes). Static review repaired all 120 moved E2E
  filenames in the workflow, four calendar-spec exemption keys, and
  the `identity-validated.test.ts` branding exemption.
  - Static comparison proves the complete sequence of workflow spec
    tokens is the same after applying the basename map; no stale
    chunk-040 spec tokens remain. List membership/order unchanged.
    Skill mirrors synchronized and faithful.
  - No unit/build/shell suites run, per user cadence.
- Chunk 041 accepted: final typecheck and preservation exit 0;
  all 250 destinations verified (78 E2E specs and 172 invariants).
  Nine changed code files, zero non-literal or URL/route changes.
  Repaired all 78 workflow spec names and the split optional-features
  spec read; static mapped token-order comparison passes.
  - Review agents hit a usage limit; main completed full/base/bare
    reference review directly. No tests or builds were run.
  - Preflight 042 did not complete. Main must review it directly.
  - Preliminary 043 repair: in
    `tests/unit/nome-da-sessao-do-waha.test.ts`, split invariant filename
    `teto-do-nome-de-sessao-no-banco.test.ts` must become
    `cap-of-name-of-session-in-database.test.ts` after the move.
    Shell shard lists derive from package scripts; no separate list.
- Chunk 042 accepted: 250 invariant-file moves verified; full/base/bare
  and moved-file self-reference scans found no executable stale paths.
  Remaining hits are prose/comment citations, deferred to cleanup.
  Final typecheck and preservation exit 0: eight changed code files,
  zero non-literal or URL/route changes. No test suites run.
- Chunk 043 accepted: 250 moves verified, including shell-test and
  invariant filenames. Repaired the recorded session-name split path.
  Parallel full/base/bare scans and moved-file self-reference scan
  found no other executable stale references. Skill mirrors faithful.
  Final typecheck/preservation exit 0: eight changed code files, zero
  non-literal or URL/route changes. No test suites run.
- Chunk 044 accepted: 250 unit-test filename moves verified.
  Static filename/escaped-regex/self-reference review found only
  nonblocking prose citations. Typecheck and preservation exit 0:
  three changed code files, zero non-literal or URL/route changes.
  No test suites run.
- Chunk 045 accepted: 250 unit-test filename moves verified; static
  filename/escaped-regex/self-reference scan is clean. Typecheck and
  preservation exit 0: four changed code files, zero non-literal or
  URL/route changes. No test suites run.
- Chunk 046 accepted: 250 unit-test filename moves verified. Static
  scan found nonblocking prose/diagnostic citations only. Typecheck
  and preservation exit 0: nine changed code files, zero non-literal
  or URL/route changes. No test suites run.
- Chunk 047 accepted: 250 unit-test filename moves verified. Repaired
  two filename exemption keys in the release-fragment guard test;
  static scan is clean afterward. Typecheck/preservation exit 0:
  seven changed code files, zero non-literal or URL/route changes.
  No test suites run.
- Chunk 048 accepted: 250 unit-test filename moves verified; static
  reference scan clean. Typecheck/preservation exit 0: six changed
  code files, zero non-literal or URL/route changes. No test suites run.
- Chunk 049 accepted: 250 moves verified. Repaired three renamed
  PR-guard exemption keys; only a prose citation remains. Typecheck
  and preservation exit 0: eight changed code files, zero non-literal
  or URL/route changes. No test suites run.
- Chunk 050 accepted: 250 moves verified; static reference scan clean.
  Typecheck/preservation exit 0: seven changed code files, zero
  non-literal or URL/route changes. No test suites run.
- Chunk 051 accepted: 203 moves verified; static reference scan clean.
  Typecheck/preservation exit 0: two changed code files, zero
  non-literal or URL/route changes. No test suites run.
- ALL 51 MOVE CHUNKS ARE ACCEPTED. Do not rerun any dry/apply stage.
- Final link cleanup APPLIED: 398 relative-reference replacements,
  306 evidence backtick citations, and two directory-link repairs.
  Generated `.claude` mirrors were not hand-edited; skill sync updated
  the changed source mirror. External URL comparison finds zero
  changed URL files. Static link reconciliation finds the same
  88 pre-existing broken references as the mapped baseline, zero new
  ones; do not call every repository link valid.
- Final typecheck exit 0. Consolidated gates are running with logs and
  exit ledgers under `test-results/english-migration/w3-02/final-*`.
  - Initial background launches accidentally used a one-second timeout
    and were terminated; no results from those count. Corrected
    launches use two-hour limits; do not duplicate running checks.
  - Standard Turbopack build failed on the known external node_modules
    junction; webpack fallback completed with exit 0, independently
    recorded in `final-webpack.log` and `final-webpack-exit.json`.
  - Initial shell command stopped before tests because python3 pointed
    at a Windows alias. A test-only ignored launcher now invokes the
    installed Python312 interpreter; shell suite was relaunched.
  - Full unit uses two workers and JSON output for baseline comparison.
    Artifact-excluded lint completed with exit 0. The invocation used
    `--ignore-pattern test-results/**`; unfiltered lint had 159 errors,
    all in ignored local migration helpers, none in tracked source.
    No repository lint configuration was changed.
  - Standard shell run reached update-guard and stopped on two Unix
    permission-600 assertions. Isolated archived-source baseline
    `cb207580735c481bc522f29a549f524424799e65` reproduced both exact
    failures (exit 1): these are pre-existing in this Windows environment.
    Baseline log: `final-shell-baseline-update-guard.log`. The other 61
    commands run independently with per-file exit records in
    `final-shell-remaining.json`. Do not call the whole suite passed.
    Await completion notifications; do
    not poll or infer success from partial logs.
- W3-02 is NOT accepted yet. Finish verification, fix introduced
  regressions only, record pre-existing/environment failures honestly,
  commit/push the evidence, then prepare the PR into feat/english-code.
- Remaining-shell batch completed: 43 passed, 17 failed, one timeout
  (validators). Detailed exits/logs: `final-shell-remaining.json`.
  A full detached baseline worktree comparison of those 18 cases is
  running via `compare-shell-baseline.cjs`; wait for notification.
  It records its worktree path in `final-shell-baseline-comparison.json`.
  Remove that worktree normally after inspecting results; never force.
- Extensionless audit found two missed executable references:
  gov-loop pre-commit -> guard-hooks-updated.sh; contributor pre-commit
  -> notify-identity.sh. Both repaired; generated mirror synchronized.
  Custom-executor Docker COPY also referenced a moved source; repaired
  source while preserving the installed hook pathname.
  New `tools/english-migration/extensionless-paths.test.mjs` passes 3/3;
  isolated old snapshots fail exactly 3/3, proving regression coverage.
  Combined driver/reference tests pass 13/13; targeted ESLint with
  --no-ignore and both dispatcher bash syntax checks pass.
  Affected hook shell reruns completed (`final-hooks-repaired-*` logs):
  - merge-auto-commit: 19/19 pass (previously eight failures).
  - hooks-do-not-flag-main: 54/58 pass (previously 38/58); remaining
    four cases require missing jq (guard-protected-paths and
    validate-features). Baseline comparison remains pending.
  - contributor: 111/112 pass, maintainer-silence still fails; missing
    notify-identity executable errors are eliminated. Baseline pending.

## Sleep checkpoint — resume here first

- User asked to save progress and pause. Do not start more long checks
  until the user resumes. All 51 chunks remain accepted; NEVER rerun moves.
- Baseline shell comparison COMPLETED 18/18, saved in
  `test-results/english-migration/w3-02/final-shell-baseline-comparison.json`.
  Baseline contributor passes 112/112; merge tests also pass on baseline.
  Other 16 non-passing scripts also fail or time out on baseline.
  Normalize temporary paths and mapped skill names when comparing output.
  Repaired merge suite now passes 19/19; repaired governance suite's four
  remaining failures exactly match baseline missing-jq cases.
- The last contributor failure was NOT pre-existing in the full baseline:
  `scripts/hooks/session.sh` still invoked `../quem-sou.sh`, which moved
  to `../who-sou.sh`. Fixed that executable reference, synchronized the
  generated mirror, and added a physical-reference regression test.
  Combined node driver/reference tests now pass 14/14, targeted ESLint
  passes. Full contributor shell rerun is NOT yet performed after this fix.
- NEXT when resumed:
  1. Inspect the existing unit run/exit ledger before starting anything:
     `final-unit-exit.json` still says running at checkpoint, and original
     launcher PID 23108 existed. Shell job ID:
     `sh_2613b7b76001XXFOViG4Bvw3Yc`. If sleeping/restarting interrupts it,
     record interrupted, not passed. Do not duplicate a live run.
  2. If unit JSON completed, run `tools/compare-final-unit.cjs` (under
     ignored test-results tooling), review unmatched/new failures and
     coverage against baseline. Do not assume the full suite passed.
  3. Rerun contributor shell after the session-hook fix; preserve prior
     `final-hooks-repaired-*` logs rather than overwrite evidence.
  4. Audit remaining shell relative/sibling references, reconcile full
     shell results honestly, and rerun only affected checks.
  5. Remove the baseline worktree normally once no further inspection is
     needed: `C:/Users/Asus/AppData/Local/Temp/opencode/w3-shell-full-baseline-4oFoW7`.
     Check status first; no forced removal or broad deletion.
  6. Record final gates and prepare W3-02 PR into private
     `PradeepSomannavar/leadpilot:feat/english-code`; do not merge or
     begin W3-03 before W3-02 acceptance.
- Active worktree: `C:/Users/Asus/lp-wt/W1-INTEGRATION`,
  branch `en/W3-02-paths`. Root checkout, main, upstream and unrelated
  opencode.jsonc remain outside scope. Helpers/raw logs under ignored
  test-results are local-only: retain them. Tracked evidence is sanitized.
- Confirmed gates: typecheck pass; project lint pass with local artifacts
  excluded only for that invocation; webpack production build pass.
  Standard Turbopack remains environment-blocked. DB/E2E not run.
- The approximate 40% overall figure and 30–60 hour remaining estimate
  discussed in chat were rough guesses, NOT measured completion or a
  delivery commitment. W3-03–07 and W4–W6 remain unverified.
- Agent quota was exhausted; do not assume parallel subagent reports
  completed. Static checks can still run in parallel via tools.
- The batch helper supports `W3_REVIEW_BEFORE_COMMIT=1`:
  it pauses after typecheck/audit/destination verification so reference
  review happens BEFORE committing. A paused chunk must not rerun
  dry/apply; finish its checks and commit manually, retaining `chunk NNN`
  in the message. Full lint/unit/build/shell and relative docs/evidence
  link repair remain for the end of W3-02.
