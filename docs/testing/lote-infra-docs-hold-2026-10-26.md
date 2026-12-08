# Integration of hold, restoration, languages and course — 10/26/2026

**Target:** core for hold fix and common language infrastructure;
infrastructure and documentation for restoration, course and CI. No specialization
marketplace or new visual identity. The decision in document 198 keeps the Turk in
construction; document 207 authorizes the inherited diff (+62/−1) of the #2327 invariant, keeping
the five cases and eleven ancient assertions. Document 109 preserves the minor rule,
with warning to the operator when `exige_acao` is true.

## Provenance

Integration base: `028b40c118af6346c759186a40a67bdcf3748b63` (main, release 1.90.0).
The four heads were incorporated by merge, without conflict, preserving the commits
and authorship. The source worktrees have not changed.

| Contribution | Credit | Embedded Head |
|---|---|---|
| #3370 — catalog reader and davit under construction | @nusretbayindir-stack (Agenterix) | `0d175e3fdc654d00883fb513646fa8e8e18b8148` |
| #3447 — check files before restore | @samirhvbr | `680677f4cae18b24898a9575180006de901051b7` |
| #3467 — configuration and administration course | @melgarafael | `115fe34f89efc993973d3aff35b313457630d481` |
| #2327 — hold number and resume automatic returns | @Sandersono | `22e4211718e1890e8123733aa36a7885de6e4eeb` |

Only IC repairs `5399f824c` and `b6e97ab6b` were cherry-picked,
respectively `cd30f887e` and `aaa0b85fb`. The product tree for batch #3462 was not
imported. Supabase native is tried first; four attempts, backoffs,
pin, pipefail, closed faults, ceilings and aggregators were preserved. Just
`navegacao.spec.ts` moves from part 2 to 7; the multiset of the 204 declared specs
and the list of exclusions are identical to those in the base.

## Own change and proof of integration

`d93feb40b` corrects only `course/montar.ts`: old photos cannot allow
assembly of a module whose capture round failed. The guard recognizes
capture and revocation failures in selected modules, preserves the assembly
partial and accepts legacy manifests without the `falhas` field. The error does not repeat the text
captured; identifies the modules and stops before writing the HTML.

The failure was reproduced before: synthetic manifest with existing photo and failure of the
selected module produced exit 0 and overwrote the index. After correction,
six CLI scenarios passed: capture failed and revocation failed refused with index
intact; failed selection, legacy manifest and empty list accepted; missing photo
continues to be refused. Fixtures were only created in the ignored output of the new worktree;
they were removed after testing. No website has been published.

| Directed local measurement | Tree/scope | Result |
|---|---|---|
| Course Contracts + CI Guards | After the first three merges and the guard, before #2327 | 77 + 46 cases, seven files, one worker, PASS in 8.01 s |
| Modified Turkish Tests | Same combination of three fonts | 117 cases, nine files, one worker, PASS in 33.91 s |
| Hold + language stitching | `e7bf13dec35e7a6aa6e0c19a3bce15004380b1ee`, after the four merges | 62 cases in five files, one worker, PASS in 31.38 s |
| Restore with real gzip/tar and fake Docker/psql | Script and tests identical to head #3447 | 63 PASS checks; no real Docker started |
| Own delta lint, Bash syntax and diff | `course/montar.ts`, restore and integration | PASS |
| Release fragments | Four contributions plus the fragments already present in the base | `release:conferir` PASS, minor ruler, without writing release |

The 62 cases from the last round include the 32 unit tests of hold and
the catalog/Spanish sewing endpapers. There is overlap between rounds; the numbers
they are not added together as if they were distinct cases. The main hold code, the
baseline, migration 0793 and the authorized invariant were compared by content
and are identical to head #2327. There was no additional editing of invariants.

## Previous tests and limits

**Previous test, attributed to head #2327 `22e4211718`:** the coordination measured 53 cases
database, 32 units, typecheck, lint and build, in addition to the visual journey and
first submission checker. These measurements were not repeated in this integration.
The migration `20261026151500_0793_go_live_solta_numero_formado_na_atualizacao.sql` and
your appendix at baseline arrives intact; the new IC must prove the application and
reapplication of the final combination.

Previous candidates' E2E failures occurred in image preparation or
budget, before a full test of the combination. IC repairs do not replace
the result of the new head's five mandatory checks. Docker was not rotated,
database, CRM build, on-premises E2E, or the entire governance suite in this worktree.

Course security reading found no real credentials in high standards
confidence applied to sources; the connection literals found are fixtures of the
tests. The inventory confirms 61 modules, 259 lessons and 1,097 steps. The reports of
reading/visuals of `ACHADOS` continue hypotheses or observations without reproduction
independent; no exploit details are published or vulnerabilities stated
current from them. The visual conference of the course is accompanied by coordination;
This integration does not claim to have photographed all the steps again.

Directed logs and the CLI test remained at the local review bench. There is no env,
credential, client dump, or new real capture in this record.

## Resumption of the CI — claim's stunt double (#3481)

In head `366b9ef88`, `verify-parte (5)` of execution `40376293326` failed at
`cliente-que-falha-nao-volta-ao-pool.test.ts` happy path. It wasn't flake:
the double returned the job only when the query contained `with dedup`, but the
hold started to open the SQL with `with para_reter`. The actual query executed;
the stuntman chose the empty answer. Local replay confirmed 1 crash and 11
green cases, with the same `[]` where `[{ id: 'job-1' }]` was expected.

The repair identifies the write that changes the job to `running` and charges the parameters
`[2, 'w1']`, preserving the assertions of the returned job, commit and release without error.
Does not change SQL, schema, hold or invariants. After adjustment, seven files directed
passaram: 46 cases in 13.75 s, with one worker, including both worker contracts
customer release, claim/hold, watchdog, pre-go-live, infinity arithmetic and
about preparation Supabase. ESLint of the test and `git diff --check` passed.

In the photograph before repair, `build-and-size`, `invariants`, `e2e` and
`imagens-ok` were green on GitHub; only `verify` was red. This proof
belongs to the previous head and does not replace the new head's five checks. They were not
typecheck, build, Docker, database or local E2E are executed on this resume.
