# Wave 5 — CORE 3 · score with evidence, and the track that cannot blink · 2026-07-25

**Final score: database 18 green · 0 red · 0 blocked · screen 8 green · 0 red.**

> ## The three briefing scenarios, and what each label proves
>
> | briefing scenario | status |
> |---|---|
> | **15** — card shows meter + number; why a gesture | **DONE** (`T15.*`) |
> | **16** — recording an unsupported score is rejected by the database | **DONE** (`C16.*`) |
> | **17** — unsigned lead does not show invented score | **DONE** (`T17`) |
>
> My internal labels were `15.a..15.j` and proved scenario **16** — read
> "15 greens, scenarios 15.a–15.j" led directly to the conclusion that scenario 15
> was ready when he hadn't started. Renumbered to `C16.*` (the
> constraint), `H.*` (hysteresis, which is a condition added to the contract and not
> briefing scenario) and `T15`/`T17` (the screen). **Score that appears to cover what
> not covering is worse than an absent score: no one goes after what already seems done.**

| | |
|---|---|
| Stamp | `HEAD=1ff6990`, five dependencies declared, **all clean** |
| Apparatus | `tests/capture-wave-5-scenarios.ts` (normal mode and `SELFCHECK=1`) |

> **Reposted after schema change.** The first score (15/0/0 in
> `c8156e3`) was valid for the state in which the score columns lived in
> `crm_leads`; migration 0075 moved them to `crm_lead_scores`. Target that moves
> after measurement does not invalidate the measurement — it invalidates its **range**. This
> placar is the one after the change, and migration 0075 entered the premises
> declared from the stamp.

## What the schema change revealed on MY instrument

When running against the new table, **six of the eight rows of the truth table
they remained green** — and they were wrong. The column was gone from `crm_leads`,
so every write failed with `42703` (non-existent column), and I just asked
*"the bank refused?"*. A test that states "score without reason is rejected" has become
green in a database where the score column no longer existed.

The assertion now requires the code **`23514`** — CHECK violation. Any other
code means that the case is poorly assembled, and this is a failure of the instrument, not
of the product. **"Refused" is not the question; "refused for the right reason" is.**

## The defect of both vocabularies — and why his fence is cheap

During the wave, `CHECK` counted `activity_ids`/`message_ids`/`checkpoint_ids` and
the board read `evidence.factors`. **Empty intersection**: a score recorded as the
constraint required showed *"No evidence recorded"* on the screen, and a recorded
as the screen read it was rejected by the database. The law of why it was being charged
in a key that the UI never read — and the score could be born *with* evidence for the
database and *without* evidence for the human, who is the person for whom the law exists.

Proved by A/B with control pair: without the second lead, red would have two
explanations — "the screen doesn't know how to show evidence" and "the screen reads another key" — and
no conclusion.

**The fix did not correct the defect: it made it unwriteable.** The constraint passed
demanding `factors` non-empty **with anchor inside**
(`evidence @? '$."factors"[*]."ancora"'`). The two vocabularies became one, and the
anchor can no longer exist without the phrase that explains it.

### The question that decides the permanence of each fence

*After the repair, can anyone still write the bad condition?*

| fence | Is the bad state still writeable? | consequence |
|---|---|---|
| `C16.l` / `C16.m` — anchor outside `factors`, factor without anchor | **no** — the database refuses | guard the **elimination**: it exists for the day when someone loosens the constraint |
| `T15.d2` — recorded evidence appears | **no**, for the same lock | became a fence: lost the original question and gained custody |
| `H.c` / `H.d` — the strip is never two steps away from the raw ruler | **yes** — it's code, and code comes back | guard **behavior**: always has to keep running |
| `T15.b` — the displayed track is the persisted one | **yes** — deriving from number is one line | guard behavior |

Fences that guard elimination are cheap and rare; those who behave
need to run all the time. **They have different durability, and therefore costs
different.**

## Screenshots

| proof | image |
|---|---|
| card with score 72 and track `morno` persisted | ![card with score](wave-5-screen-with-score-case-CONSTRUIDO.png) |
| the pair: a card with a score next to one without | ![the pair](wave-5-screen-pair-with-and-without-score-case-CONSTRUIDO.png) |

Both were born from **constructed case**, and the file name says this: the data
real does not have the zero/missing pair, and manufactured proof without the label suggests a flow
that no one exercises.

## What was missing is MEASURED, not omitted

I recorded a score of 72 in a demo lead, opened the board and looked at the card: none
number, no meter. The card continues to say only title, value, owner and
stage. No application files reference `crm_lead_scores` — so
three enter as **BLOCKED**, which accuses whoever planned it, and not as a reproof of
who built it.

Scenario **17** deserves to be highlighted, because it is the perfect empty green: *"lead without
sign does not show invented score"* is trivially true in a product that does not
shows score **none**. Measured today, it would pass—and it would pass for the reason
wrong. It's stuck at 15.

## The rest of this wave has no image, and that's a given

There is no capture because **there is no screen**: the track (`frio`/`morno`/`quente`) has not yet
reaches the card — the slot shows the meter and number, not the label. Make a
print here would be fabricating proof. It is **named as a gap**: the minute the
track moves up to the card, Wave 5 now needs visual proof that today is not
exists, and the symptom this test would look for is the card saying "Cold" next to
72%.

## NAMED gaps (not forgetfulness)

| gap | why it stayed open |
|---|---|
| **Keyboard focus does not reveal why** | The hover reveals and so does the click — those who use touch reach it. Keyboard focus **does not open**. This is accessibility, and deserves its own criteria instead of becoming an appendage to hover: embedded here, it would be judged by the wrong ruler and would disappear into the green of the gesture that works. It becomes an item when delivery arrives in accessibility. |
| **The track had no image until it reached the card** | See section below — no screen recorded as data. |

## A) The law lives in the database — so the database is charged

Reading the migration proves that **someone wrote** the constraint. Doesn't prove she was
applied, nor does it take the case of the empty array that the migration itself names as
trap. Eight-line truth table against real Postgres, within
transaction undone at the end:

| case | database verdict |
|---|---|
| score with reason and support | **accepted** |
| score for no reason | refused `23514` |
| reason with spaces only | refused |
| reason without any basis | refused |
| `activity_ids: []` | recusado |
| absence of score | **accepted** |
| score 101 | recusado |
| track `morninho` | refused |

The two bold lines are what makes "refused" mean something: if
everything was rejected, the assertion would not distinguish a correct constraint from an incorrect one.
who refuses any writing.

### The edge was discovered, not asserted

The briefing wrote `score ≤ 45` in one paragraph and `< 45` in the other. Fail by
this difference would be to disapprove the product due to a defect in the **text** — and, moreover,
honestamente: I had two defensible numbers and no criteria to choose from.
**An assertion that cannot be justified without guessing is not an assertion, it is a preference.**

So I scanned 0..100 per band and read back what the database accepts. The break
became **exit**, no dispute:

```
frio 0..45 · morno 35..75 · quente 65..100   (bordas inclusivas)
```

### Inclusion is no longer declared

The briefing stated that the set **accepted** by CHECK is a superset of
set **produced** by walking — and which needs to be, otherwise I would reject
legitimate writing on the border. Criterion 15.j goes through the 303 states, asks
to the production function which track it returns and sends the pair to Postgres for the same
worker path: **303 recorded**. There is no producible pair outside the accepted one.

And it is not green due to absence: without constraints, everything would record. Who prevents
emptiness is the neighboring criterion, which proves the **same** lock refusing the zone
inconsistent. One is the positive leg of the other.

## B) Hysteresis, with the value dancing

"Doesn't blink" is a **weak** property: a track that never changes doesn't blink either.
There are three, and the last two were what found the defect.

| property | what does it say |
|---|---|
| ANTI-FLASHING | series oscillating around **each** threshold changes the range at most once |
| NON-LIE | the track is never **two** tracks away from the raw ruler |
| LOYALTY | the function agrees with the ruler written in the module itself |

### Scan, not examples

Hand-picked example finds what the writer already suspected. My four
examples found four cases; the entire domain scan — 101 scores × 3
faixas anteriores — achou **nove**, e deu a forma:

```
vindo de "frio",   score 70-74 exibe "frio"    (a régua crua diz "quente")
vindo de "quente", score 36-39 exibe "quente"  (a régua crua diz "frio")
```

Contiguous, and only in the middle zone: outside of it the function was correct. **Defect with shape
precise, not broken instrument** — and the output compresses violations into bands
precisely because nine loose lines show nine cases and leave the shape to
whoever reads guesses.

### The divergence episode

Halfway through the repair, the instruments **disagreed**: non-lie 5/303,
actual writing 5/303, fidelity 9/303. Independent instruments that diverge
mean more than one defect or a wrong instrument — time to stop
consertar e voltar a medir.

It had content: the descent had exchanged one defect for another. It was **old label**
(it stopped two lanes behind), turned **missing step** (jumped `morno` and went straight to
`frio`). Only fidelity saw — not non-lying, because `frio` *is* the raw ruler
there; not writing, because the database accepts both in 38.

In the end, the three returned to 0/303, and agreeing is evidence that it was **one**
defect, not two overlapping.

## About regression, and proof that it bites

Resolving violations by breaking adjustments is **defect replacement, not correction**. Hence
14 **handwritten** anchors from the declared ruler — derive them from any
one of the formulas would make the fence agree with the instrument it was supposed to monitor.
These are the edges: the first value that confirms each transition and the last that does not.

And the fence is not just affirmed. `SELFCHECK=1` submits it to the **wrong** repair more
plausible — always return the raw ruler:

| | |
|---|---|
| raw ruler zeros sweep | **0 violations** — would appear fixed |
| the anti-blinker disapproves | 6 changes in the oscillating series (limit 1) |
| the anchors disapprove of her | 4 of 14 broken |

The shortcut passes through the new invariant and is blocked by the other two. **Fence never
disapproved is decoration**; and fence that only bites before repair expires along with the
bug — this one continues to bite afterwards.

> Hygiene note: the self-test **does not** mutate `lib/kanban/score-band.ts`. The way
> obvious thing was to change the real function, as in the other cases of this delivery — and it was
> refused because the file was being written by another session at that minute.
> Mutation is valid against committed or own code, never against a file that is otherwise
> session is open: the damage would not appear as an error, it would appear as a result
> that no one can reproduce.
