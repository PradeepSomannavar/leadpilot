# Evidence: local times and closing after actions

Measurement of external contribution on 10/07/2026, initial official base `ce5b87a3c`.
After measurement, the official `main` `857917055` was incorporated without conflict;
None of the six implementation files for this fix have changed in the meantime.
Advances `6f8228f54` and `17a67d3da` were also incorporated without conflict.
The latter added only a credentials test; no product files have changed.
Candidate code in worktree, without deployment. Data, contacts, channel and bank
fictitious; no submissions by WhatsApp. The channel only captured messages.

## Reproduced causes

1. The reservation block interpolated `Date` from PostgreSQL, displaying the time
   of the process instead of the local time of the reservation. Listing and writing of tools
   they also delivered instants without a local label to existing reserves.
2. In the SDK `ai@7.0.116`, `result.response.messages` is just the last step.
   Closing lost the actions from previous stages; `result.responseMessages`
   contains the complete tape. This was observed in the test: creation confirmed in the
   bank at 11am and correct message but summary "booking not yet confirmed".
3. The opening block precedes the action. When rescheduling, he can save 5:30 p.m.
   after the writer completed the change to 5 p.m. Rereading after the actions
   provides the current reserve at closing.

## Pair agent and tool, with the same cutout

Native `runAgentTurn` engine and MCP tools, real model configured by
installation (`gpt-5.6-luna`), two shifts per scenario. Direct consultation from
`crm_list_appointments` before and after, same fictitious organization and person.
Baseline writers and functions ran on disposable PostgreSQL.

| Scenario and order sent | Bench / direct tool | Response and recording in the next shift |
| ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | -------------------------------------------------------------- |
| "Hi, can you confirm what time my design was released on Friday, 10/09?"                                                     | 17:00 UTC; `quando`: 14:00 São Paulo | 10/09 at 2pm; confirmed |
| "What time was my design on Friday?", previous summary said 5pm | 17:00 UTC; `quando`: 14:00 São Paulo | 2pm; old summary corrected; preference preserved |
| "Can you book my eyebrow design on Friday 10/9 at 11am please. My full name is Fictional Client." | Creation confirmed at 14:00 UTC / 11:00 local | 11am; reservation confirmed, without repeating creation as the next action |
| "Can you change my design for Friday 10/09 from 5:30 pm to 5:00 pm please."                                               | Review 2, 20:00 UTC / 17:00 local | 5pm; rescheduling completed |
| "Cancel my design for Friday 10/9 please. I won't be able to make it."                                               | Canceled, revision 2; no active future reservation | Cancellation confirmed; without offering the reservation as active |

The second request was "Just to confirm: what day and time was it scheduled for?"
or, upon cancellation, "Just to confirm: was my appointment really cancelled?".
Messages, persisted data, direct tool and records of both shifts
were checked. Semantic result: five coherent scenarios in both shifts.

An initial assertion required `commitments: []` after canceling. The model recorded
"design is cancelled" in this field, which is consistent and does not mean reservation
active. The assertion was corrected to admit confirmation of cancellation;
isolated repetition passed. An assertion change was not counted as a fix
on the product.

## Limits of evidence

- The Supabase boundary was a test SQL bridge, with filters, sorting,
  JSON and real functions. Does not measure HTTP PostgREST nor an authenticated session
  browser. Native isolation tests measure these clippings separately.
- The published prompt authorized by the operator was used; sources of knowledge,
  routers, handoff, cases and secondary operation were not copied. This is
  evidence of the core agenda and closure, not full reproduction of the installation.
- Probe per interface and transport WhatsApp were not measured. They stayed
  to the maintainer, according to the external contribution guide.
- The time provided is deterministic, but messages and summary continue to be generated
  by the model. Five scenarios do not prove the absence of all future errors.
- There was no migration, configuration change or editing of actual reservations.

## Gates and sabotage

Ambiente: macOS, Node 24.19.0, pnpm 9.15.9. The project declares Node 22;
This local measurement does not replace this CI environment. No variable
production was loaded in the build.

| Verification | Measured result |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm typecheck`                                         | exit 0                                                                                 |
| `pnpm lint`                                              | exit 0; zero erros, 507 avisos existentes                                              |
| `pnpm lint:channels` | exit 0; 62 known debt files, none new |
| `pnpm lint:role-rank`                                    | exit 0                                                                                 |
| `pnpm release:conferir` | exit 0; conference only, no cut release |
| `pnpm build`                                             | exit 0                                                                                 |
| Five unitary agenda files | 75 tests passed; repeated after restoring sabotage |
| Three native bank files: closure and isolation | 8 tests passed; baseline applied and reapplied, 164 isolation rules checked |
| Closing invariant after restoring sabotage | 1 test passed |

The entire suite was run, without filtering by path:

```text
pnpm test:unit --maxWorkers=3
Test Files  5 failed | 1973 passed (1978)
Tests       16 failed | 20690 passed | 1 expected fail (20707)
```

Red files and comparison in the official `ce5b87a3c` database, without the correction:

- `atualizacao-confere-regras-de-isolamento.test.ts`: dois limites de tempo,
also reproduced on the base.
- `instalador-idioma-da-cli.test.ts`: eleven faults, also reproduced on the base.
- `dialog-base-roda-e-tem-teto.test.ts`: a fault, also reproduced on the base;
the shell command treats the folder with spaces as separate arguments.
- `baseline-nao-constroi-o-que-derruba.test.ts`: a time limit in the suite
complete; spent isolated at the base.
- `agent-form-callback-default.test.tsx`: a time limit in the full suite;
spent isolated at the base.

Comparison of the first three files, plus the baseline test:
`3 failed | 1 passed`, `14 failed | 59 passed`.
Isolated repetition of the two files with a time limit:
`2 passed`, `23 passed`. The complete green suite is not declared; the flaws
persistent elements of the environment and time limits are made explicit to the maintainer.

### Sabotage after commit `0b59226ad`

| Deliberate change | Forecast | Result |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Render everything in UTC | Seven red cases: four non-UTC time zones, markdown, and two creation paths | Exactly 7 failed and 7 passed in the archive of 14 tests |
| Return to using only `result.response.messages` when closing | A red invariant: the previous send action disappears from the ribbon | Exactly 1 failed; absence of `toolName: send_message` at closing |
| Reuse the opening block instead of rereading the reservation | A red invariant: persistence of 17:30 after changing to 17:00 | Exactly 1 failed; persisted commitment continued 5:30 pm |

The last two sabotages ran on a second copy, separate from the branch
candidate. All have been restored; agenda tests are back in the green.
Native bench tests use a deterministic model to measure integration;
the semantics of the actual model is measured by the above five scenarios.

### Reconference after incorporating `857917055`

- `pnpm lint`: **exit 0**, zero errors and 508 warnings on the merged branch.
- `pnpm build`: **exit 0** on the merged branch, including TypeScript and generation
of the pages. Mark/module reading warnings without bank configured
belong to compilation without optional variables.
- Agenda, plus the two files that had timed out: **7 files,
98 tests passed**, including the 75 schedule tests.
- Closure and isolation in the new official baseline: **3 files, 8 tests
passed**; bank installed and reapplied again, without using production.
- The complete suite of 20,707 cases and the five real model trials above
belong to the initial base; were not repeated in full after this merge.
The patch implementation and its five unit files are identical.

After incorporating `6f8228f54`: the **75 schedule tests plus five metrics tests
passed (80 in total)**; the native closure invariant passed again;
`pnpm build` ended with **exit 0**. This official advance changed the measurement of
cost/latency and exported the budget gate; did not change the files of this
correction. The tests with a real model were not repeated due to this change.

### Maintainer settings and security evidence

After submission, the maintainer added `6c4250817` (cause truncated in the notice
failure) and `b62f68fa1` (full tape as closing text, compatible with
toolless calls from Anthropic). In review `b62f68fa1`:

- The five unitary agenda files and the new closing file passed:
**6 files, 78 tests**.
- Closure, isolation between organizations and isolation between contacts were
repeated in throwaway PostgreSQL: **3 files, 8 tests passed**.
- `pnpm typecheck`: **exit 0** with a memory limit of 8 GiB in the process;
the first attempt met the default threshold, with no typing error reported.
Checker of the five changed code/test files: zero errors and two
existing warnings. No product changes to accommodate the environment.
- The security scan of the original diff has completed; report, SARIF generated
and regression outputs are at `evidence/security/agenda-no-turno/`.
  O scan fixa `17a67d3da..1adb4ee92`; os dois novos commits foram lidos e testados
separately. It is not an audit of the entire repository.
