# DELIVERY — CAL-W0 · Agenda module schema

**Front:** Wave 0, serial · **Owner:** @Architect · **Branch:** `cal/w0-schema`
**Commits:** `e4bb4dec` (schema), `3e0d2e84` (RBAC per role), `3865ae34` (harness hygiene)

---

## What came in

Six tables (`calendar_event_types`, `calendar_appointments`,
`calendar_availability_exceptions`, `calendar_connections`,
`calendar_connection_calendars`, `calendar_external_events`), the column
`user_organizations.calendar_color`, a link clearing trigger
polymorphic, the vocabulary in `lib/agenda/tipos.ts` and three new invariants.

The migration is `0177` — `0176` was free when I measured and was taken by
branch `pr-346` as I wrote. The three artifacts were renumbered
together.

## Proven by execution

| What | How |
|---|---|
| baseline applies to new bank | `install ok` with `ON_ERROR_STOP=1` |
| and re-apply without error | `update ok` with `ON_ERROR_STOP=1` |
| isolation between 2 organizations, in the 6 tables | `agenda-rls.test.ts` |
| the paper decides who writes | `agenda-rbac.test.ts` |
| the bank's vocabulary and that of TypeScript are the same | `agenda-vocabulario.test.ts` |
| RBAC debt did not grow | `rbac-config-ia-canais.test.ts`, which failed 5 tables |
| nothing broke in the rest | 119 of 119 files from `test:db`, zero assertion failure |

**Five sabotages, all with nominal prediction before running**, and the green of
return in each one: permissive policy (2 predicted failures, 2 measures),
paper removed (1/1), divergent vocabulary (1/1), RBAC loosened (1/1),
writing released on Google's mirror (1/1 — after repairing one's own
test, which was a violation of FK and not RLS).

## The proof on screen — OPEN debt, and why I haven't declared an address yet

DECISION 21 asks that front without pixel declare `prova-em-tela: <caminho>`, and the
gate `entrega-sem-tela-declara-quem-prova.test.ts` requires that the path exists.

**I do not declare any, and the reason is not forgetfulness.** The Agenda screens are from
front 2, which is ongoing; a spec Playwright that drives a non-existent screen
doesn't prove anything, and an empty spec created just to satisfy `existsSync` would be
worse than absence — it would be the real address pointing to the empty room.

These are the four schema properties that **only the screen proves**, and none
Of these, the API layer can prove on its own:

1. **RBAC is visible, not just true.** `viewer` must SEE the agenda and not
   manage to score. If the screen offers the button and the bank refuses, it is the
   anti-pattern "screen offers what the code ignores" — this base has already paid a PR
   whole for him.
2. **The vocabulary arrives translated.** `ROTULO_DA_SITUACAO` exists for "No
   attended" appears where the bank says `no_show`. No test of mine proves that the
   screen uses the label instead of the code.
3. **The person's color appears.** `calendar_color` is born `NULL` on purpose and the
   screen derives from `corPadraoDoMembro`; If it doesn't derive, everyone is born without color
   and the filter per person loses the visual axis.
4. **The empty state of someone who did not publish the time.** DECISION 1 says that the screen
   You can't say "no time available" and remain silent - that's the difference between
   product looks broken and looks like it is waiting for you.

**Proposed address, to be confirmed with the front 2:**
`tests/e2e/agenda-quem-marca-e-quem-ve.spec.ts` for (1) and
`tests/e2e/agenda-grade.spec.ts` for (2), (3) and (4). When any of
two exist, the line `prova-em-tela:` enters here and the gate starts to monitor it.

## Declared debts

- The ten vocabulary pairs live in their own file because
  `vocabulario-banco-x-typescript` is frozen. Migrate when authorized
from the owner; the reason is in the `agenda-vocabulario.test.ts` header.
- `lib/database.types.ts` was not regenerated. Measured: zero real imports in the repo
entire — both mentions are comments saying it is out of date.
- `docs/architecture/agenda.architecture.json` does not exist. Whoever creates it triggers
the five cases of `mapas-de-arquitetura`; half-written map disapproves `verify`.
- **No gate measures that the migration and the baseline appendix agree.** I did
by construction (deriving one from the other) because I made a mistake before; the next person
it is done by copy and the discrepancy only appears at the customer's bank.
