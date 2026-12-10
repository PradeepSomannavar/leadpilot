# Evidence of safety and isolation — shift schedule

PR #2523. Measured on 10/7/2026, with dummy data, disposable PostgreSQL and
capture channel. No reading or writing production data, no sending
by WhatsApp and no credentials appear in these artifacts.

## Diff Review

`report.md`, `results.sarif` and `artifacts/agenda-diff-review.md` are outputs of
Codex Security 0.1.32, scan `11ab7568-2e7a-48f5-9bd5-9aae81927444`, completed
at `2026-10-07T20:38:55Z`. The six immutable range production files
`17a67d3da..1adb4ee92` have been reviewed; no vulnerability identified
reportable in this diff. This does not certify the entire repository.

The maintainer's later commits (`6c4250817` and `b62f68fa1`) are outside this
immutable scan. They were read separately: rereading maintains the filters
organization and contact; the failure warning retains a truncated cause; the conversion
of the tape to text does not add tools or writers to the closure.

## Repeated regressions after maintainer adjustments

Measured code: `b62f68fa11dee48cc051856e4ea6b8b39bba7ee5`.

```text
pnpm test:db \
  tests/invariants/calendar-current-in-closing.test.ts \
  tests/invariants/agent-cannot-read-other-organization-appointments.test.ts \
  tests/invariants/calendar-mcp-not-reaches-contact-alheio.test.ts

Test Files  3 passed (3)
Tests       8 passed (8)
Start at    17:41:07
Duration    11.90s
==> test:db verde
==> teardown: removendo container deskcomm-test-db-11839
```

O executor instalou e reaplicou o baseline com `ON_ERROR_STOP=1`, conferindo
the 164 isolation rules before testing. The cases verify that:

- The agent does not receive appointments from another organization.
- The tool does not list other contact's appointments during the conversation.
- A change from 5:30 pm to 5:00 pm during the shift makes it to the persisted record;
the previous send action remains visible and no tool parts are
delivered to closing call without tools.

The five unitary agenda files and the new closing file
maintainer passed the same code: **6 files, 78 tests**, in 7.66 seconds.
This cut covers spindles, instant preservation, reading failure, reserve
cancelled, listing/writing and the tool tape converted to text.

`pnpm typecheck` passou com `NODE_OPTIONS=--max-old-space-size=8192`; a primeira
attempt reached the default process memory limit. The code has not changed
between these attempts. The five code/test file checker
changed by the maintainer ended up with zero errors and two existing warnings.

## Limites

- Invariants use deterministic model; the five tests with a real model
registered at `docs/testing/calendar-slots-and-closing.md` belong to
previous contribution to the two maintainer adjustments.
- No transport test WhatsApp, installation authentication complete
or deployment into production.
- The local full suite has documented environment failures and timeouts;
these 78 tests and eight green invariants do not mean entire green suite.
