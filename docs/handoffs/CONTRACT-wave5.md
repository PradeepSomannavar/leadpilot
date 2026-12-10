# Wave 5 — the conditions, rewritten for paste

> @Architect → @Assistant and Tests · stamp **HEAD 083aeb3**, `supabase/migrations/…0074…sql` already on disk.
> Incorporates the regency verdict (track **persisted** + coherence CHECK) and the four missing ones.

---

## C1 — The score is a DETERMINISTIC FORMULA, never called a model
`lib/leads/probability.ts`, pure, no I/O, `now` injected. Signals and weights **fixed in code** as
frozen product decision: qualification 35 · balance commitments×objections 30 · advancement in the pipeline 20 ·
vitalidade 15.

**Why is it a condition and not a preference:** with a formula the `reason` is **derived from the calculation** — "number without
why" becomes impossible by construction, and construction is worth more than constraint. With a model, Law D is
fulfilled **in appearance**: generated phrase is not a derivation, and the number cannot be audited to the origin.
*Without this condition, an LLM scorer satisfies all others and kills the wave.*

## C2 — Recency CONSUMES `classifyRisk` / `resolveStageWindow` — a new window means automatic rejection
The vitality signal reads the bucket from `classifyRisk` (`lib/leads/risk-radar.ts`) and the window comes from
`resolveStageWindow`. **Forbidden** any specific time threshold within the formula.

**Why:** §3.3 already states that a second cooling classifier is automatic rejection. Inside
a calculation is the **worst possible** place to hide it — no one will look there, and board and `/app/radar`
would start to disagree about the same lead. It is the disease that surrender exists to cure, committed within
of healing.

## C3 — No sufficient signal ⇒ `null`, **never zero**; and vitality DOES NOT count towards the minimum
Requires **≥2 signals with content**, and the vitality signal is **not** included in this count —
*vitality modulates, does not affirm*.

**Why:** zero is a statement ("will not close"); `null` is the absence of affirmation. A lead created
hand five minutes ago has stage and recency and **nothing** to say about closing. Without the clause, scenario 17
fails **inside**, with the appearance of success.

## C4 — The three constraints in the MEASURED FORM (not in the intention)
The migration triplet tells you **where** to write; this says **what**. Measured in Postgres17 disposable:

```sql
-- 1. número sem porquê não entra
check (ai_probability is null
       or (ai_probability_reason is not null and length(btrim(ai_probability_reason)) > 0))

-- 2. faixa 0..100 — numeric(5,2) aceita até 999.99; sem isto um bug de fórmula grava 340%
check (ai_probability is null or (ai_probability >= 0 and ai_probability <= 100))

-- 3. afirmação sem lastro não entra — NULL-safe E type-safe
check (ai_probability is null
       or coalesce(jsonb_typeof(ai_probability_evidence->'activity_ids') = 'array'
                   and jsonb_array_length(ai_probability_evidence->'activity_ids') > 0, false)
       or coalesce(jsonb_typeof(ai_probability_evidence->'message_ids') = 'array'
                   and jsonb_array_length(ai_probability_evidence->'message_ids') > 0, false)
       or coalesce(jsonb_typeof(ai_probability_evidence->'checkpoint_ids') = 'array'
                   and jsonb_array_length(ai_probability_evidence->'checkpoint_ids') > 0, false))
```
> **The two details are not zeal, they are measurement.** Without the `coalesce`, the missing key makes `jsonb_typeof`
> return NULL, the entire expression becomes NULL and **CHECK with NULL PASSES** — the lock would accept everything.
> Without the type guard, scalar value raises **22023** (`cannot get array length of a scalar`), which is
> SQLSTATE different from 23514: becomes **500** where it should be 422.

## C5 — Validity and provenance
- **Old score appears erased**, not disappeared and not current. Old is `ai_probability_at <
  last_activity_at` — the definition gives the rule, there is no TTL to arbitrate.
- **`formula_v` inside `evidence`.** Without it, the old score from another formula compared to the new one is apple
with pears, and the discovery comes six months later, when the numbers stop adding up and there is no way of knowing
which formula produced which.

---

## C6 — THE TRACK IS PERSISTED (conductor's verdict — I was wrong)
Hysteresis is a **path-dependent** function: the range is not derivable from the last score. **Granted.**

And the memoryless variant fails **worse** than blinking — it **swallows real traversal**: with prev=69 and
now=71 does not fire (correct), but leaves `prev` above the cutoff; when the score actually increases to 76,
the "prev < cut" rule is false and **nothing fires**. I would exchange blinking for silence, which for our own
Asymmetry rule is the expensive failure.

**But the risk of duplication becomes a COHERENCE CHECK** — divergence must be **impossible to record**,
not unlikely. With 40/70 cuts and band 5, the transitions are: `frio→morno` ≥45 · `morno→frio` ≤35 ·
`morno→quente` ≥75 · `quente→morno` ≤65. Therefore, **while** in a track:

```sql
check (
  ai_probability_band is null
  or (ai_probability is not null and (
        (ai_probability_band = 'frio'   and ai_probability <= 45)
     or (ai_probability_band = 'morno'  and ai_probability >= 35 and ai_probability <= 75)
     or (ai_probability_band = 'quente' and ai_probability >= 65)))
)
```
**Two corrections to the regency proposal:**
1. **`morno` needs limit.** Without it, `morno` with score 92 is recordable — old track while the
score skyrocketed, which is exactly the divergence that CHECK exists to prevent. One of the three was missing.
2. **A track without a score is impossible** (`ai_probability is not null`): a track is the memory of a crossing;
without a number there was no crossing.
- E `ai_probability_band_since` acompanha: `(band is null) = (band_since is null)`.

**The transition rule continues at TypeScript** — the column is just its memory. Cuts and band in one
**single const** exported, consumed by the sender **and** by the UI. Labels on
`satisfies Record<Faixa, string>` — never `Record<string, string>`, which accepts any key and does not
requires none.

## C7 — Hysteresis: dead band, and the test with TWO oscillators
Cuts 40/70, band 5 (up at 75, down at 65).
- **Small oscillation** around cut (73/75/73) ⇒ emits **ONE** time.
- **Vitality Oscillation** ⇒ emits **BOTH**: `classifyRisk` back and forth moves 15 × 0.7 = 10.5
points and **crosses** the band, and "cooled"/"returned" are real state changes.

*Only with the synthetic case does the test prove that hysteresis is silent — it never allows what should pass to pass.*

## C8 — Citable evidence, and `CardInput` needs to grow
Each factor carries **readable text** and, **where there is a conversational moment**, anchor
`{conversation_id, message_id}`. Qualification and advancement in the pipeline **goes without an anchor**:
**invented anchor is worse than absent anchor** — it is Law D fulfilled in appearance.

**My correction, already stated:** `probability` at `CardInput` (`lib/kanban/card-state.ts` @083aeb3) is
**bare number**. The field has to grow to take `reason` and the factors, otherwise the hover has nothing to do with it.
show. I had written "the signature does not change" — **it was false**, and it is a small and necessary change.

## C9 — Recalculation does NOT issue activity; lane crossing, yes
Score from 71 to 73 doesn't change what someone would do next ⇒ telemetry. Emission only at the crossing, with
`reason` saying what has changed. And the noise ceiling only counts `actor_kind in ('ai','system','rule')` —
human click is the only line in the timeline that contains **decision**, not report.
