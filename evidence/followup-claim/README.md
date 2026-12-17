# The follow-up claim — the two instabilities, closed on 2026-08-30

Closes `IA360-FLAKY` and `IA360-STARVATION`, both open **unowned** for weeks. The two
they were already fixed; what was missing was the proof, and that is what this document contains.

## Evidence type — read before regenerating

Following [`evidence/README.md`](../README.md), this file is **mixed**, and the distinction is not
It's bureaucracy:

| Section | Type | Why |
|---|---|---|
| The instrument recipe (end of file) | **REPRODUCABLE** | `followup-engine.test.ts` remains in the repo; the `head -339` derives from it today and in six months |
| Claim sabotage + prediction by name | **REPRODUCABLE** | the old form of the function is in `supabase/baseline.sql:7414-7433`, preserved in the dump |
| Aborted batch, saturation curve, current loads | **HISTORY** | that machine under load 158 does not return; the state that produced that no longer exists |

> ⚠️ If someone regenerates the recipe and overwrites the **entire** file, the historical part
> dies together without leaving a trace. There is no handwritten `guardaEvidencia()` protecting `.md` —
> README protection covers script-generated PNGs. Here the guard is this line.

---

# Part 1 — IA360-STARVATION

**The item stated:** the claim is global with a limit of 20, so organizations with more than 20
losers monopolize every tick and the smaller ones never run. And `runFollowupTick` swallowed the failure
of the claim returning `claimed=0`, indistinguishable from "nothing expired".

**Both were already fixed:**

| What | Where |
|---|---|
| Rotation between organizations | migration **0146** — `row_number()` by org, then "position 1 of all orgs, then 2 of all". The previous form was `order by next_eval_at limit 20` **global** |
| Rotation guard | `tests/invariants/followup-claim-justo.test.ts` (`49caf201`, 2026-08-10 15:18) — calls adapter from **production** (`createPgAdminClient`), not SQL rewritten for testing |
| `claimed=0` ambiguous | field `claim_falhou` in `TickSummary` (`lib/followup/engine.ts:136`) + `logger.error` in catch; watched by `tests/unit/claim-falhou-is-not-nada-expired.test.ts` |

**The proof — sabotage in the ORIGINAL form.** I extracted `supabase/baseline.sql:7414-7433` (the
definition from before 0146, which remains in the dump) and reinstalled it on the test bench. Nothing
redigitado: the variable of the experiment was the function, and only it.

Forecast frozen **before** running — and predicting **which ones**, not how many, because
"2 failed" does not distinguish the guard that catches the correct defect from the one that fails by chance:

| case | predicted | measured |
|---|---|---|
| "organization with ONE due date is served in the SAME tick" | FAIL | ❌ disapproved |
| "with ONE organization, the batch is the 20 oldest" | PASS | ✅ passed |
| "o lease continua valendo" | PASSA | ✅ passou |
| "three organizations share the lot" | FAIL | ❌ disapproved |

`Tests 2 failed | 2 passed (4)` — all four as expected. Raw numbers, which **are** the
defect in arithmetic:

```
expected [] to have a length of 1 but got +0        ← a org pequena recebeu ZERO
expected [ 21 ] to deeply equal [ 7, 7, 7 ]         ← uma levou 21, as outras nada
```

The two cases that **pass** are the control: the old way correctly makes the single batch and
the lease. If they had fallen, the sabotage would have reached beyond the variable and measurement
it wouldn't be worth it.

**NOT MEASURED — and the reason is not a lack of access, it is a lack of consequence.** The item uses
"down today (single-operator), write to multi-tenant SaaS" to calibrate priority, and
Knowing whether this still applies would require consulting a customer's database (count `organizations`
with active enrollment in the last 30 days and see if there are two of different sizes).

Measurement was **deliberately withheld**: spending access to production to find out if a
defect **already fixed** would be urgent does not change any decision. So registered for
Let no one read this gap as a pending issue — it is a choice, and the choice has an owner
(requested to the Maestro before playing in production, and denied for this reason).

---

# Parte 2 — IA360-FLAKY


> **This analysis was PRE-REGISTERED.** The text below was written with the result still
> empty, in marked spaces, and only then filled in with numbers. It's not a detail
> process: writing later lets the outcome shape the argument without the author noticing —
> formulating the hypothesis after seeing the number doesn't look like dishonesty from within, it looks like clarity.
>
> **The two rules used when filling**, recorded because they apply to the next:
>
> 1. **The gap receives the GROSS NUMBER, never the reading of it.** "claimed 0" is given; "the
>  race reproduced" is interpretation, and interpretation within the gap is narrative by
>  another port. If the surrounding sentence only makes sense with a specific value, it is already
>  elastic — rewrite BEFORE measuring.
> 2. **If the result falls outside of expectations, DO NOT delete the original version.** Leave the
>  visible prediction and write the new reading next to it. Wrong prediction is given: tells what the
>  house believed it and it wasn't true. Analysis that never makes mistakes is analysis written later.
>
> In this case no prediction diverged, so there was no version to preserve — and the clause
> which said "if any line diverges, the analysis reverts to hypothesis" was signed before
> of there being a number, when it still cost something to sign it.
>
> A cell was left **honestly empty** (the exact value of `claimed` in the anchored case, which
> the instrument does not capture). Table with empty cell is more reliable than full table:
> cheia doesn't let you know where not to look.

## What the item claimed

Unstable follow-up invariant on `test:db`, randomly painting the IC red.
Characterized by the Maestro on the base **`5e8a5478` (2026-08-04 19:21)**: 1 red out of 4
rounds without wave changes; wave 4 saw **two different tests** falling on the same SHA
(`followup-turn-bridge` and `followup-reactivity`), read as a signal interference signature.
estado.

## What killed — named, dated, and ancestor verified

| SHA | Date | What did |
|---|---|---|
| `ff09f4b7` | 2026-08-10 13:43 | **Fixture isolation between files.** `fn_claim_due_followup_enrollments` is global by design and `tests/invariants/**` divides a non-reset Postgres between files (`fileParallelism: false`). A due enrollment left by a file entered the tick of the next one and consumed space in the batch. It's the "state interference" of the item, word for word. |
| `552ef4b2` | 2026-08-10 17:47 | **Clock anchored to the bench.** The engine records `next_eval_at` with the PROCESS clock; the claim reads with `now()` of POSTGRES. Measured: 5 of 25 ticks claimed zero, and in the 5 the recorded instant was future to the database for 7.1 to 13.2 ms. `relogioAncoradoNoBanco()` moves the test clock back 250 ms. |
| `c6bd41d5` | 2026-08-24 23:01 | **Dedicated anti-ban window guard** — the one that catches the defect DURING THE DAY. Another family (gate reading wall clock), mentioned here because it produces the same symptom and would confuse anyone investigating. |

`git merge-base --is-ancestor 5e8a5478 ff09f4b7` → **yes**. The characterization is prior to the
three fixes: The item describes a world six days before the first of them.

## What is NOT included in this closure

- **The 8 production points** (5 at `node-handlers.ts`, 3 at `turn-bridge.ts`) that record
  `next_eval_at` by the process clock. It is latent dependence on synchrony, it has an owner
  own and cost calculated at zero with NTP (`teto(skew / 60s)`). Joining would make this item
  closed carrying someone else's debt.
- **`followup-intervencao.test.ts:229`**, which would pass even with the claim swallowed (there is only
  negative assertion). Registered separately; is not the cause of instability.

## The behavior test

Document is not behavior: commit proves that someone wrote it, only execution proves that
works. Two measurements, in this order:

**1. Deterministic instrument** (cheap, does not depend on load): same scenario as the case
`trigger → end leva 2 ticks`, varying only the injected clock. Recorded forecast
**before** running:

| condition | predicted (written on 2026-08-30, before measuring) | measured | diverged? |
|---|---|---|---|
| clock advanced (+5 s) | `tick2.claimed === 0` | **0** | no |
| docked clock (−250 ms) | `tick2.claimed >= 1` | **≥ 1** ¹ | no |

The role of each line, written before and regardless of the value that comes: the first
plays the race on demand; the second is emptiness control — without it, an engine
Never complaining about anything would satisfy the first.

¹ The instrument states the threshold, does not capture the exact value. It's an instrumentation gap, no
resultado: if someone needs the number, print `t2.claimed` before the assertion.

Direct measurement of the mechanism, by Postgres itself, in the advanced case:
`next_eval_at está 4993.770ms no FUTURO para o banco` — I advanced 5000 ms and the database saw
4993.77. The race is not folklore: it is arithmetic between two clocks, and it reproduces on demand.

**2. Volume: WAS NOT NECESSARY.** The deterministic instrument proved both sides, so
the ten rounds — and the ~94% they would buy — are no longer the way to go. The table of
The ruler below remains as a record of what would have been done if he had failed.

**If any line diverges**, the entire analysis above ("what killed") goes back to
hypothesis, and this section now records the two versions — the predicted and the measured.

## The ruler, declared — and why it's not "ten green rounds"

The `p` comes from the **1 red in 4 rounds** registered in the characterization itself, so
`p ≈ 0,25`. The chance of N green spins being lucky is `(1−p)^N`:

| rounds | chance to be lucky | trust |
|---|---|---|
| 4 | 31,6 % | 68,4 % |
| 10 | 5,6 % | 94,4 % |
| 15 | 1,3 % | 98,7 % |
| 20 | 0,3 % | 99,7 % |

Ten is not a magic number: it is ~94%. Whoever comes later can **disagree with `p`** — which is a
premise measured in 4 samples, therefore loose — rather than disagreeing with the number. Number without
premise can only be accepted or rejected; premised, it can be refined.

## Ambient conditions

Registered because without them you cannot distinguish "the cause died" from "the environment did not cause it
this time". Series sampled every 30 s.

**Round valid (2026-08-31 22:03 and 22:06 BRT), with the machine released:**
load 15.9 → 18.1 → 9.1 on 11 cores (~1.5×, desktop usage). No video process, none
another test container. File duration: 1.28 s (153 ms in tests). It's normal load —
timing reflects what happens on a customer's CI and machine.

**Batch of 2026-08-30 21:28 aborted: ZERO useful rounds.** Load reached 158.42 in 11
cores (14×) with round 1 in 26 min versus typical ~5, and under this saturation the
experiment stops measuring the 7-13 ms run and starts measuring the scheduler queue —
green there would say "nothing had a chance to run in parallel", which is not the question. The machine
was rendering video of the product owner.


## THE INSTRUMENT RECIPE — preserved because the artifact is erased

The executor installs on `tests/invariants/`, runs and **removes on `trap`**:
measurement does not become invariant (permanent guard would require maintenance to monitor a world that
only exists in CI). The price is that the recipe dies together — so it stays here, as a block
literal, not in the repository.

**How to rebuild (2 steps):**

```bash
# 1. derive o setup do arquivo real — NÃO reescreva os helpers
head -339 tests/invariants/followup-engine.test.ts > /tmp/instrumento.test.ts
# 2. anexe o bloco abaixo, instale, rode SÓ ele, remova
cp /tmp/instrumento.test.ts tests/invariants/zzz-instrumento.test.ts
trap 'rm -f tests/invariants/zzz-instrumento.test.ts' EXIT
PATH="$PWD/node_modules/.bin:$PATH" bash scripts/test-db.sh --reporter=verbose \
  tests/invariants/zzz-instrumento.test.ts 2>&1        # verbose e SEM tail
```

The `head -339` is the boundary before the first `describe` — deriving rather than copying is what
makes the instrument measure **what the actual file does**, not my reading of it.
`--reporter=verbose` and absence of `tail` are not zeal: without them you have the count
("2 passed") and not the data (which two, and the `console.log` of the skew).

**O bloco a anexar:**

```ts

// ─────────────────────────────────────────────────────────────────────────────
// INSTRUMENTO DESCARTÁVEL — não commitar. Roda, prova, morre.
//
// Pergunta: a corrida entre o relógio do PROCESSO e o do POSTGRES ainda existe,
// e é a ancoragem (`relogioAncoradoNoBanco`) que a segura?
//
// O cenário é o mesmo do caso "trigger → end leva 2 ticks" acima — o tick 1
// grava `next_eval_at = clock()` e o tick 2 tenta reclamar com
// `next_eval_at <= now()` do banco. A ÚNICA variável entre os dois casos é o
// relógio injetado. Nada de latência artificial no db: adiantar o relógio
// produz o mesmo efeito que 7-13ms de desvio, só que com 5 SEGUNDOS de margem,
// o que torna determinístico o que era probabilístico.
//
// Esperado:
//   relógio ADIANTADO (+5s)  -> tick 2 reclama 0   (a corrida, sob demanda)
//   relógio ANCORADO (-250ms)-> tick 2 reclama >=1 (o conserto segurando)
//
// O segundo caso é o controle de vacuidade: sem ele, um motor que nunca
// reclamasse nada também satisfaria o primeiro.
// ─────────────────────────────────────────────────────────────────────────────

function depsComRelogio(jobs: FollowupJobRequest[], clock: () => Date): TickDeps {
  return { db: pgAdminClient(), clock, enqueueJob: async (job) => void jobs.push(job) };
}

async function cenarioDeDoisTicks(org: string): Promise<string> {
  await seedOrg(org);
  const contactId = await seedContact(org);
  const { pointerId, versionId } = await seedFlow(org, TWO_NODE_GRAPH);
  return seedEnrollment({ org, pointerId, versionId, contactId, currentNodeId: "t1" });
}

describe("INSTRUMENTO — a corrida dos dois relógios, sob demanda", () => {
  it("relógio ADIANTADO: o tick 2 reclama ZERO — a corrida reproduzida deterministicamente", async () => {
    const org = "bbbbbbb1-0000-4000-8000-000000000001";
    const enrollmentId = await cenarioDeDoisTicks(org);
    const adiantado = (): Date => new Date(Date.now() + 5000);

    const jobs: FollowupJobRequest[] = [];
    const t1 = await runFollowupTick(depsComRelogio(jobs, adiantado), { limit: 5 });
    expect(t1.claimed, "o tick 1 reclama normalmente: o enrollment já nascia devido").toBe(1);
    expect(t1.advanced).toBe(1);

    const depoisDoT1 = await getEnrollment(enrollmentId);
    const skew = await pool.query<{ futuro_ms: string }>(
      `select extract(milliseconds from (next_eval_at - now())) as futuro_ms
         from followup_enrollments where id = $1`,
      [enrollmentId],
    );
    // eslint-disable-next-line no-console
    console.log(
      `[instrumento] adiantado: next_eval_at está ${skew.rows[0]?.futuro_ms}ms no FUTURO para o banco`,
    );
    expect(depoisDoT1.current_node_id).toBe("e1");

    const t2 = await runFollowupTick(depsComRelogio(jobs, adiantado), { limit: 5 });
    expect(t2.claimed, "com o relógio adiantado o instante gravado é futuro: o claim não pega").toBe(0);
  });

  it("relógio ANCORADO: o tick 2 reclama — é a âncora que segura (controle de vacuidade)", async () => {
    const org = "bbbbbbb2-0000-4000-8000-000000000002";
    const enrollmentId = await cenarioDeDoisTicks(org);

    const jobs: FollowupJobRequest[] = [];
    const t1 = await runFollowupTick(depsComRelogio(jobs, relogioAncoradoNoBanco()), { limit: 5 });
    expect(t1.claimed).toBe(1);

    const t2 = await runFollowupTick(depsComRelogio(jobs, relogioAncoradoNoBanco()), { limit: 5 });
    expect(t2.claimed, "ancorado atrás do banco, o instante já passou: o claim pega").toBeGreaterThanOrEqual(1);

    const fim = await getEnrollment(enrollmentId);
    expect(fim.status).toBe("completed");
  });
});
```
