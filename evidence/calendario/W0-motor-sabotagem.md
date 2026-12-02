# CAL-W0-MOTOR — sabotage, glued

> Measured on 2026-08-26 13:43 -0300 in worktree
> `/Users/rafaelmelgaco/wt/cal-api`, branch `cal/w1-api`,
> SHA `8fc8591e`, tree cleared before starting
> (`git status --porcelain` empty). Each block below is the literal output of the
> `vitest`, not a summary of it.
>
> **This is the SECOND round.** The first measured SHA `a3b22591`; after that
> files changed (a type renamed, a piece of dead code removed).
> Sabotage measured on a file that has changed later does not prove the file's
> now — the numbers matched, but whoever checks deserves the right round, not the
> promise that the difference was cosmetic.

A test that doesn't redden is not a safety net, it's decoration. Each
engine mechanism was broken on purpose, one at a time, and the
**count was predicted before running** — predicting forces you to understand what
the test watches; checking later only confirms what happened.

## Base — before any sabotage
```console
$ npx vitest run tests/unit/agenda-fuso.test.ts tests/unit/agenda-horarios-livres.test.ts
Tests  31 passed (31)
```

## Sabotage 1 — buffer does not inflate busy appointment

Which the order requested by name. Without inflation, the neighbor who touches the
compromisso volta a ser oferecido.

**Predicted: 1 failure.**

```console
Tests  1 failed | 30 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 1 failed)
  - × com 15min de buffer dos dois lados, o vizinho que ENCOSTA também sai
  - ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:179:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
```

## Sabotagem 2 — `windows` vazio volta a significar 24/7

The routing rule applied to the agenda — the most likely error for anyone who comes
"unify the two readings" of the same column. Offers consultation at 3 am.

**Predicted: 1 failure.**

```console
Tests  1 failed | 30 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 1 failed)
  - × dia sem janela publicada é ZERO horário — e não 24/7
  - ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:92:19
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
```

## Sabotage 3 — naive time zone: midnight UTC instead of conversion

Treating wall time as if it were UTC — the classic calendar flaw.

**Previsto: ~14 falhas.**

```console
Tests  15 failed | 16 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 15 failed)
  - × o almoço parte o dia em duas janelas, e não sobra horário às 12h
  - × o último slot precisa CABER na janela: 50min de duração não gera um às 17:30
  - × o intervalo da grade é independente da duração
  - × sem buffer, só o horário do compromisso some
  - × com 15min de buffer dos dois lados, o vizinho que ENCOSTA também sai
  - × compromisso que termina exatamente quando o slot começa NÃO bloqueia (sem buffer)
  - × o aviso mínimo come o começo do dia
  - × a janela de agendamento corta o futuro distante
  - × horário que já passou não aparece, mesmo sem aviso mínimo
  - × exceção com horário ABRE um sábado que a jornada não tem
  - × exceção com horário SUBSTITUI a jornada do dia, não soma a ela
  - × a virada do horário de verão não desloca a hora de parede da jornada
  - × atendente e consultante em fusos diferentes veem o MESMO instante
  - × a jornada de um fuso, o compromisso em UTC: o conflito é resolvido no instante
  - × `de` e `ate` recortam: meio dia consultado devolve meio dia de horários
  - ⎯⎯⎯⎯⎯⎯ Failed Tests 15 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:116:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:132:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:144:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:162:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[4/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:179:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[5/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:193:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[6/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:208:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[7/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:224:73
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[8/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:238:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[9/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:272:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[10/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:288:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[11/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:314:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[12/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:336:30
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[13/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:356:44
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[14/15]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:386:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[15/15]⎯
```

## Sabotage 4 — date exceptions ignored

The blocked day returns to service and the open Saturday disappears.

**Previsto: 3 falhas.**

```console
Tests  3 failed | 28 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 3 failed)
  - × exceção que bloqueia o dia zera aquele dia, e só aquele
  - × exceção com horário ABRE um sábado que a jornada não tem
  - × exceção com horário SUBSTITUI a jornada do dia, não soma a ela
  - ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 3 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:257:30
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/3]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:272:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/3]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:288:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[3/3]⎯
```

## Sabotage 5 — cutting minimum warning

⚠️ **I mislabeled my own sabotage.** I predicted a failure, they fell
two — and they are both right: that line carries TWO rules, the minimum warning
and the “time that has already passed” floor. Turning it off knocks them both down. The forecast
The data is wrong: anyone who predicts based on the label, and not the line, underestimates the reach.

**Predicted: 1 failure — and the measurement corrects the prediction.**

```console
Tests  2 failed | 29 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 2 failed)
  - × o aviso mínimo come o começo do dia
  - × horário que já passou não aparece, mesmo sem aviso mínimo
  - ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 2 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:208:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/2]⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:238:26
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[2/2]⎯
```

## Sabotage 6 — cutting the scheduling window

Scheduling for a year from now will be possible again.

**Predicted: 1 failure.**

```console
Tests  1 failed | 30 passed (31)
  - ❯ tests/unit/agenda-horarios-livres.test.ts (19 tests | 1 failed)
  - × a janela de agendamento corta o futuro distante
  - ⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯
  - ❯ tests/unit/agenda-horarios-livres.test.ts:223:30
  - ⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯⎯[1/1]⎯
```

## Restored — the tree returns to the commit, and the green with it
```console
$ git status --porcelain lib/agenda/    # (vazio)
Tests  31 passed (31)
```

---

# Second wave — the subtraction of DECISION 11

Measured on 2026-08-26 ~14:35 -0300, SHA `d01cc63b`, same worktree. The suite
engine has 26 cases here (there were 19; DECISION 11 brought 8 and converted 1).

## S7 — subtraction does not subtract

**Previsto: 6 falhas. Medido: 6.**

```console
Tests  6 failed | 20 passed (26)
  × exceção que bloqueia o dia inteiro zera aquele dia, e só aquele
  × indisponível NO MEIO do dia tira só aquelas horas — o resto do dia continua
  × subtrair no meio parte a janela em DUAS, e a grade renasce em cada pedaço
  × disponível E indisponível no mesmo dia: a segunda subtrai o que a primeira abriu
  × bloqueio de dia inteiro VENCE exceção disponível do mesmo dia — decidido, não acidental
  × dois bloqueios no mesmo dia subtraem os dois, em qualquer ordem de cadastro
```

## S8 — non-overlap guard removed

**I predicted it was REDUNDANT. The measurement contradicted me.**

My reasoning: with the cut outside the range, the next two `if` would already produce
the sash intact, so the guard would make no difference. Wrong — and the case that
escaped is the second cut:

> day 09:00–18:00, cuts `(15:00,16:00)` and then `(10:00,11:00)`.
> After the first, `[09:00–15:00]` and `[16:00–18:00]` are left. The second cut
> is entirely BEFORE the track `16:00–18:00` — and without the guard the branch
> `corte.fim < faixa.fim` pushes `{11:00, 18:00}`, **reopening at 3:00–4:00 p.m.
> first cut had removed**.

```console
Tests  1 failed | 25 passed (26)
  × dois bloqueios no mesmo dia subtraem os dois, em qualquer ordem de cadastro
```

What stuck was a test that I had written for completeness, not out of suspicion.

## S9 — the adjacency sign (`<=` becomes `<` in the guard)

**Predicted by QAVivo as "a signal exchanged there eats an entire slot".
Medido: doesn't eat. 26/26 green.**

```console
Tests  26 passed (26)
```

It's not that his test is decorative — see S10. It's just that **the adjacency is
correct by construction**, not by choice of sign in the guard: when the cut
leans against the strip, the two branches of the body (`corte.inicio > faixa.inicio` and
`corte.fim < faixa.fim`, both strict) reconstruct the identical track. The guard
arrives earlier and returns the same thing. The two routes agree, so swap the
A signal is not observable — it is the redundant branch that deceives sabotage.

## S10 — the guard DISPOSES the track instead of preserving it

The sabotage that adjacency tests **actually** watch for, and the failure mode
realistic of those who rewrite the function (forget the `resto.push(faixa)` before the
`continue`).

**Medido: 3 falhas.**

```console
Tests  3 failed | 23 passed (26)
  × ADJACÊNCIA NÃO É SOBREPOSIÇÃO: bloqueio que termina às 12h não come o slot das 12h
  × bloqueio que encosta no FIM da janela também não a toca
  × dois bloqueios no mesmo dia subtraem os dois, em qualquer ordem de cadastro
```

## What this lead teaches, and it's not about the agenda

Three predictions, three different outcomes: one hit (S7), one contradicted me
(S8 — I was going to declare what was essential redundant), and one contradicted whoever
proposed (S9). **None of the three would be discovered without running.** Predicting is what
makes measurement informative; it is never what replaces it.
