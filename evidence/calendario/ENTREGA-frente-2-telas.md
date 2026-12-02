# DELIVERY — Front 2 · Agenda Screens (@VPS)

prova-em-tela: tests/e2e/agenda-kit-visual.spec.ts

> This front HAS pixels, so the line above is not a promise: the spec exists,
> runs on CI (`SPECS_PARTE_2` from `e2e.yml`) and closed **17/17** at the time of writing
> registration. I declare anyway because the maestro's gate
> (`tests/unit/entrega-sem-tela-declara-quem-prova.test.ts`) checks that the
> path exists — and a record that passes for already being true costs nothing and
> maintains uniform shape for anyone who sweeps later.

## What is proven, and by what assertion

| # | what the assertion guarantees |
|---|---|
| 1 | the grid changes views by clicking, and each view draws what it promises |
| 2 | the now ruler falls at the right minute — measured in pixels, not by eye |
| 3 | the times column does not exist in the 1st half and is added when choosing the day (0 → 278px, panel 702 → 979px) |
| 4 | who asked not to receive a message: mark the same, and the screen warns you BEFORE |
| 5 | and whoever accepts the message DOES NOT see the warning (the pair that prevents warning-always) |
| 6 | day without time is born erased and does not accept clicks |
| 7 | filtering by person isolates their calendar — and only theirs |
| 8 | two appointments at the same time share the width, measured by geometry |
| 9 | occupation of Google is occupation: does not open, and does not use person color |
| 10 | the 8 tracks pass in contrast and are distinguishable in the TWO themes |
| 11 | control that promises action or DOES, or is disabled with reason |
| 12 | the number the screen states is the number the screen measures |
| 13 | the date in pt-br does not capitalize the preposition (rendered text scan) |
| 14 | the history separates the 4 tabs, and canceled does not appear in the next |
| 15 | history does not offer action it cannot fulfill |
| 16 | the past records the outcome — otherwise `realizado` and `faltou` are left without a writer |
| 17 | visual evidence: light, dark and cell phone |

Visual evidence: `kit-visual-claro.png`, `kit-visual-escuro.png`,
`kit-visual-celular.png`, `painel-coluna-aberta.png` (in this folder).

## What this front does NOT prove, and depends on front 1

Mark, reschedule, cancel, record outcome and filter **with real data**, plus the
history powered by the bank. Until then `/app/agenda` falls into the empty state
(decision 18) and all control that would depend on the API is disabled **with the
motive in sight** — never enabled and inert.

When front 1 rises, what changes is **who becomes prop**. The screen, history and
the kit does not change: they were designed against the types, not against the fixture.
