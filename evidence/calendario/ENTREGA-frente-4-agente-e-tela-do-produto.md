# DELIVERY — Front 4 · The agent makes the appointment, and the appointment appears on the customer’s screen

prova-em-tela: tests/e2e/agente-marca-consulta.spec.ts
prova-em-tela: tests/e2e/agenda-tela-do-produto.spec.ts

> This record comes from an execution, not a read. Everything below came out of
> run the specs against an Postgres applied from `baseline.sql` (isolated stack,
> Kong on 54421) and the app on `next build` + `next start` on 3011 — the recipe for
> fresh environment of Visual QA doctrine.

## The three photos, and what each one proves

| image | what she is ballast of |
|---|---|
| `agente-marca-consulta.png` | the agent dialed **by the real path of MCP**, and the CONTACT's name appears in the Address Book — the three lines say "Patient Schedule E2E" |
| `tela-do-produto-claro.png` | the screen that the customer opens at 1440×1000, **not** the storefront |
| `tela-do-produto-celular.png` | the same at 390×844, with the horizontal overflow measurement ≤ 0 made by `scrollWidth − clientWidth`, not by eye |

## What the execution FIND — four defects that the stopped code did not show

**1. The seed was born with a telephone number without `+`.** The contact CHECK is
`^\+\d{8,15}$`; the other four seeds in the house write with `+` and this was the
single out. `INSERT` failed and dropped both halves of the spec. One
character.

**2. The screen promised "with whom" and only the server didn't deliver.** The subtitle says
*"What is scheduled, with whom, and who answers"*. The two components already
rendered `quemSeraAtendido` and the wire already had the field — `page.tsx` brought
`contact_id` in `select` and discarded it in the mapping. The failure mode is what
vale: `dados-de-mentira.ts` fills in this field on the **11** cards, then the screen
the entire development seemed complete, and on the day of calling the bank the
`?? a.titulo` of the history turned absence into **silence** — no card in
white, no error. Measured in both directions: without the field, HALF 2 fails; with
he, 3 of 3.

**3. The card's accessible name said the opposite of the page's vocabulary.**
`aria-label` was `, com ${pessoa.nome}` — the ATTENDANT. Who uses a screen reader
I heard the two roles exchanged, and the visual card doesn't deny it because it only shows the
contact when `duracao >= 45`, and clinic appointment lasts 30.

**4. A spec that only passed with a dirty seat.**
`getByRole("heading", {name:"Agenda"})` matches by substring, and the empty state
("Your schedule is free this week") is a second heading. The empty state is the
of the **fresh installation** — the product that is sold — and the spec passed just because
another left appointments behind. With 3 lines it passes, with 0 it fails; measured
in both directions before touching. The link line, two above, already used `exact`.

## And a test that was already OFF

`"a tela declara honestamente que ainda não lê agendamentos"` charged
`data-fonte="vazio-ate-a-api"`. Reading came into existence — `_client.tsx` emits
`"api"` / `"api-sem-dado"` —, the debt was paid and the assertion continued to charge the
yesterday's state. **It just didn't fail because the failure of item 4 aborted the block
serial**: 22 tests ran before, 27 after.

He now keeps the INTENTION (decision 18 — real source, never false data) in
instead of the overdue amount, and this was **proven by sabotage**: with
`data-fonte="vitrine"` he fails with the expected message
(`Expected pattern: /^api(-sem-dado)?$/  Received string: "vitrine"`).

> The first sabotage attempt **wasn't worth it**: it was red due to a timeout
> 180s waiting for `tela-agenda`, because running with `-g` ran over `beforeAll`.
> Red for the wrong reason does not prove any guard — redone with the file
> integer.

## Placar

Diary set, fresh bank: **27 passed, 1 skipped**
(`agenda-marcar-pela-tela` is still out — depends on VPS resource).
