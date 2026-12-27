# Wave 4 — CORE 4 · next action moves up to card · 2026-07-25

**Final score: 17 green · 0 red · 0 blocked.**

| | |
|---|---|
| Stamp | `HEAD=feaf5be`, eight dependencies declared, **all clean** |
| Apparatus | `tests/capture-wave-4-scenarios.ts` |
| Support | `tests/ataque-probe-ambiguo.ts` (ambiguous case probe attack) |

## The apparatus was written BEFORE the code

Not for ceremony. A device written later tends to describe what the code
do**; written before, describes **what the contract requires**. The difference appeared
exactly on the two criteria that no one would remember to ask for later: the refusal
as a sign (13.c) and the expired authorization (13.e).

## The criteria

| # | Verification | Proof |
|---|---|---|
| 0 | Is there a REAL demonstration case? | measure the bench before building anything |
| 13.a | the banner shows the proposal and the **two** buttons | ![card with the proposal](wave-4-13a-card-with-proposal.png) |
| 13.b | **Approve** executes and the timeline records | human actor, legible motif, no raw identifier ![approval timeline](wave-4-13b-timeline-approval.png) |
| 13.c | **Ignore** ALSO registers — refusal is a sign | ![refusal timeline](wave-4-13c-timeline-rejection.png) |
| 13.d | one action, **one** card | contact with 2 open businesses ![one contact, two businesses](wave-4-13d-one-contact-two-deals.png) |
| 13.e | Expired authorization is **refused** (409) | ![authorization expired](wave-4-13e-expired-authorization.png) |
| 14 | lead without proposal shows normal status | ![card without proposal](wave-4-14-card-without-proposal.png) |

## O que o aparato recusa medir

- **Empty green.** 13.d ("appears on at most one card") and 14.c ("card without
proposal has no buttons") are assertions of **absence**: they would pass alone in a
board that does not render any proposal. They are BLOCKED while 13.a is not
prove that the track exists.
- **Indistinguishable case.** The two businesses in case 13.d are born with
`last_activity_at` **distinct**. With a tie, "it doesn't appear anywhere"
would also satisfy the criterion — and the test would pass without separating implementation
certain of lazy implementation.
- **Positive leg missing.** Scenario 14 only counts after proving that the card
has title, value and owner: *"no dash"* is trivially true on a card
which did not render.
- **Click by position.** Buttons are found by **accessible name**. Reverse
the Approve and Ignore order would make a positional test pass when it wanted
refuse — and remain green.

## The two reds in this wave were MINE

Recorded because they are the failure mode that should concern us most: **the
instrument pointing a finger at its own builder**.

1. **The regex without the box flag** disapproved a correct `Descartar` button.
2. **13.e disapproved the product for a condition that the product does not produce.** I
changed the next action with `update` directly in the table; after the block
identity, the person carrying the proposal is `next_action_seq`, and it only advances in the
single writer — on purpose, because on the bank's side *"he wrote the same amount
again"* is indistinguishable from *"did not write"*. My SQL changed the text and
left the sequence at a standstill: for the server nothing had changed, and he approved it.

> Observation that comes from there, and is not red: the invariant *"text changed ⇒ seq
> changed"* is supported by **convention** (single writer), not the database.
> Any direct write breaks the lock silently, and the failure mode is
> perform action that the human did not authorize.

## The demonstration case evaporated

The intersection "contact with `next_action`" × "open business" fluctuated 0 → 1 → 1 → 0
between rounds. **Resource that passes the test and disappears from the board is not delivered.**
O seed passou a garantir o caso, e conferi a regra dele nas **duas** pernas —
because *"the 2nd execution seeds 0"* would also be true in a seed that never writes:

| perna | resultado |
|---|---|
| I put a sentinel on the proposal and ran the seed | sentinel intact, nothing sown |
| I reset the proposal and ran again | sowed 1 |

## Attack on ambiguous case probe

The **scope** of the probe was right: it finds the line by the item title and
checks the type label — different strings, from different places.

The hole was **original**: the warning count was only read *after* opening
the board, without reading "before". She replied *"is there a notice for this contact?"*,
no *"the board just created one"*. I planted a notice by hand, without any ties and
without running production code — and the four assertions closed 4/4.

## Scope of what this scoreboard states

Scenarios 13 and 14 **on the board**. Block 4.5 (the type of `LeadContext`) has been covered
by mutation, which is of another nature — does not pass through the screen: omitting the field gives
`TS2741`, assigning `undefined` gives `TS2322`, and the producer test drops from 4/4 to
1 failed when the producer always returns `null`.
