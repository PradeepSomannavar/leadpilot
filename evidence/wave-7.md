# Wave 7 — the cycle · 2026-07-25

"Cooling" was an adjective calculated within reading routes: it did not exist until
someone open the screen. The wave turns it into a **business state**, with a producer,
record and human destiny.

| | |
|---|---|
| Parts | 1 table · 2 silent clock · 4 collection · 5 crossing observer |
| Insured | 3 (board signing the table) — depends on real-time delivery |
| Apparatus | `tests/probe-worker-travessia.ts`, `scripts/seed-risk-states.ts` |

## The cycle, end to end

Rotated by the probe, with an honest trigger: business cools down because **the clock
walked**, and the worker runs without anyone touching the lead line.

| Step | Status | Timeline |
|---|---|---|
| new business | `em_dia` | empty |
| after 100h of silence | `em_risco` | "Business cooled down" |
| worker's second pass | `em_risco` | unchanged — 0 crossings |
| after real interaction | `em_dia` | "Business is back on track" |

**The worker did not touch any leads** — hash of `(id, updated_at)` of all leads
of the org identical before and after. It cannot play even through the trigger: the types that
issues are outside the positive list of 0079. Part 2 was decided for another reason
(new type has to fail noisy) and ended up guaranteeing this for free.

By the real route: `403` no secret; with secret, 4 orgs and 10 crossings in
first pass, **0 on the second**.

## The collection enters without lying

36 critical and 2 at risk out of 56 open, all recorded with `since` in the past —
they cooled down days ago, and "cooled down now" would be false on the only surface that
promises to tell the story of the business.

| Promise | Result |
|---|---|
| risk activities on the timeline | 0 |
| states with `since` in the future | 0 |
| cash items after 3 runs | 1, the same id in all three |
| Did the seed touch any leads? | no — identical hash |

The item says the job, not the number: **"Review 38 stalled deals and decide which
close"**.

## The grouping by day

![long timeline grouped by day](wave7-grouping-by-day.png)

That lead's dossier had **25 lines, 22 of them the identical block "E2E Manager ·
2 shares"**. The grouping was correct (60s window, distinct episodes) and the
result didn't say anything.

Now: **2 day blocks** representing the same 50 actions — "Saturday, Jul 25
· 34 shares" and "Friday, Jul 24. · 16 shares". Opening one reveals the 34 lines.

The trigger is **list size**, never time. Calibrating by time would require
choose a window looking at the available data, and the available data is
artifact from the probes themselves — measured, the median interval between activities is
99s versus a 60s window. Adjusting there would produce a number about us
same with results on the product.

And the case that decided the design is not the wall of blocks: it is the lead with **26 items and
26 blocks, zero collapsible** — no structure above the line, which is the
most common form. That's why the grouping starts from the items, not from the thin blocks.

## The proposal card (scenario 23)

![the card with the resumption proposal](wave7-card-reactivation.png)

Track ③ gains a fourth state. The precedence was
`awaiting > reactivation > cooling > medidor`, and it separates **inform** from
**allow to act**: `cooling` says "this business has stopped", the proposal says "it has stopped and
Here's what to do." It continues to lose to the agent's next action, for
coherence with scenario 24 — two pending decisions on the same card is the pile that
the UI contract prohibits it.

| Verification | Result |
|---|---|
| the banner shows the proposal | yes |
| shows the **deadline** | yes — "·2d" |
| the two buttons decide | Resume / Terminate |
| Did the card grow? | no — 144px with and without proposal |
| decide takes the offer off the screen | yes, **after repair** |

The deadline appears on the card on purpose: proposal with a deadline that **does not show the
deadline** is the same simulation of attention that the deadline exists to avoid — whoever
Look, you need to know that the window closes, otherwise "I'll decide later" is indistinguishable from
"I decided not to."

![after deciding, the track no longer offers](wave7-card-reactivation-decided.png)

And the last item found a real defect: the server responded `accepted` and **o card
continued offering the button**. The hook invalidated only `["board", pipelineId]`, and the
list of proposals lives at `["reactivations"]` — one side has changed, the other has not
followed, and no one complained. Clicking again would give 409, and the user would complete
that the system did not comply.

---

# Wave 7 closure

## What came in

| Ask | What became |
|---|---|
| 1 · table | `crm_lead_risk_states` — "cooling down" is no longer a calculated adjective |
| 2 · clock | 0079's positive list: realizing silence doesn't break it |
| 4 · collection | 38 already cold deals enter without lying, with **one** cash item |
| 5 · observer | the cron that makes the state happen without anyone looking |
| 23 · cycle | proposal with deadline → human decision or due date → actual submission |
| — | long timeline groups by day (the wall of 22 blocks became 2 lines) |

## What got BLOCKED — and why

> ⚠️ **UPDATED at the end of the wave: there were two, there was one.** Scenario 22 unlocked
> — not for realtime, but for the safety net. See final section. This
> paragraph remains as written, with the correction above, why delete it
> would hide that the blockage existed and how it came out.

They were both stuck on the **same** verdict, and neither was work
pending due to lack of time:

- **piece 3** — the board signing `crm_lead_risk_states`; **remains blocked**, and
  now for a smaller reason: it became latency optimization, not the only way —
  with the network, the board updates itself;
- **scenario 22 on screen** — the card changing without reloading. **UNLOCKED**, tested in
  worker window.

Both require real-time delivery, and delivery is in dispute between two
aparatos: at 14:26 CRM Vivo gave 0/2 with vivo control; at 2:50 p.m. it started
2/2, and the full scan of the 55 lines gave 55/55. **Build on top of it
would produce work that cannot be proven.**

What is known: there were three realtime defects on the day (failure memo, signature
anonymous, `setAuth` without `await`), all fixed and tested by pair. What
What remains is not explained by any of them — the anonymous signature no longer existed
when 0/2 was measured.

## The defects that wave found (and that no one had asked for)

The pattern was repeated six times, in six layers: **one side of the contract changed and the
another did not follow, without complaining.**

| Where | What was |
|---|---|
| trigger × radar | the activity that registered silence reset the silence clock |
| clock × clock | `since` of the database against `detected_at` of the process, 2s of drift |
| upsert × default | the default only applies to INSERT; in UPDATE the column kept the old value |
| form × handler | the form sends everything, the handler read submission as change |
| route × contact | `cron_jobs` is contactless, and 26 out of 68 businesses are contactless |
| cache × cache | the board invalidated, the list of proposals did not |

## What the wave left visible and didn't resolve

**A quarter of open businesses do not have an automatic path to resumption** (26
68, no contact). They continue to cool and appear on the radar; their exit
is human. This is not regression — it is a gap that only appeared because the proposal
came into existence to reveal it.

---

## The safety net (outside the scope of the wave, and the most valuable piece of it)

![the board recovering with the dead delivery](wave7-security-network.png)

A play with three roles, and it responds to the only discovery of the day that came across
three retractions intact: **when the delivery dies, no screen warns**.

| | channel brought | the card appeared | divergences |
|---|---|---|---|
| delivery **dead** | no | **yes** | 0 → **1** |
| **live** delivery (control) | yes | yes | 0 → **0** |

The pair is what proves it. Only the dead side would show healing and would not distinguish "the net
it worked" from "the channel worked"; only the live side would show nothing. Together:
**cures in both cases, reports only when there is something to report** — a detector that
screamed would always be turned off within the first week.

### And in the dossier too — the complete pair

| | channel brought | appeared on the screen | divergences |
|---|---|---|---|
| board · delivery **dead** | no | yes | 0 → **1** |
| board · delivery **live** | yes | yes | 0 → 0 |
| dossier · delivery **dead** | no | yes | 0 → **1** |
| dossier · delivery **live** | yes | yes | 0 → 0 |

![the dossier recovering with dead delivery — the line entered without reloading, and the divergence counter rose to 1](wave7-network-dossier.png)

### Three devices discarded before one worked

Killing the delivery seemed trivial and it wasn't. Each trial measured something else:

| attempt | what really happened |
|---|---|
| `page.route` | intercepts HTTP, **no** WebSocket — the channel delivered, and the "cured" was realtime working |
| `throw` in constructor | brought down the page with *Runtime Error* from Next: **broken app**, which is another condition |
| handmade stub by `WebSocket` | the channel followed `subscribed` — the stub wasn't even in use, and I measured a live channel finding it dead |
| **`page.routeWebSocket`** | the channel stays at `connecting` and never delivers: **the real defect** |

What revealed each error was always a defensive line written before needing to
her — "did the channel bring it? YES ← the blocking failed" — and `data-realtime-status`,
who answered if the block had picked up when "nothing arrived" was
indistinguishable from "the refetch came first".

**And the instrument made another mistake after that**: I counted `<li>`, and both
probe activities are from the same actor in less than 60s — the grouping that **i
I even built it** puts the two together in a block, the count stays the same, and the cure seems
not have happened. It started to count REPRESENTED SHARES, whether collapsed or not.

---

## Note on the evidence: it was REVERSED, not regenerated

Fifteen captures appeared with **content changed** at the end of the wave — 8 of the wave
3, 6 of wave 4 and 1 of wave 6. One of them doubled in size (61KB → 126KB). No
it was editing: probes were re-executed on a database that continued to live.

I opened the one that changed the most (`wave-3-c11-timeline-veto.png`). The caption promises
line "Sending blocked — did not send: sending rate limit reached", and it
**it's there** — at the top, under the heading "YESTERDAY." But it's there **luckily
ordering**: the timeline orders from the most recent to the oldest, and with one more
day of activity that line descends and leaves the frame. The caption would become
affirm what the capture does not show, without breaking anything.

**That's why the fifteen were reverted to the committed versions.** Evidence of
closed wave documents an INSTANT that upheld a verdict; regenerate it
replaces the evidence with another photo, taken from another state in the world. When the new
still shows what the caption says, it's a coincidence — and a coincidence that passes
unnoticed becomes a false caption next time.

The rule remains: **closed wave probe runs to check, never stops
overwrite.** If the re-execution needs to become a test, it becomes a NEW test, with
own name and caption — not over the old one.

### The exception that this rule did not provide for — and that I discovered by violating it

The two network captures (`wave7-security-network.png` and `wave7-network-dossier.png`)
**were overwritten**, on 7/25, by order of the orchestrator. This contradicts the
paragraph above in the letter, not in the spirit — the difference is **what changed**:

| | changed | the old test… |
|---|---|---|
| at fifteen | the **database** lived; the code has not changed | …still stood by his verdict. Regenerate exchanges the proof for another photo of the world. |
| both from the network | the **code** has changed (`9d5b1f5`) in what the assertion depends on | …failed to support any verdict. |

The assertion is "live channel ⇒ 0 divergences". With the ref reading frozen, it
**could have failed** and did not fail due to timing — so the old capture
was compatible with the old code *and* with the new one: it recorded a result that
It would have been the same anyway. **There was no old verdict to preserve**,
which is why overwriting was the right thing here.

The criterion that separates the two cases: *the old test still discriminates between the
world in which the statement is true and the world in which it is false?* If so,
preserve. If not, it is no longer proof - and maintaining a non-proof by the name of the
file is worse than replacing it.

---

## The worker window — and scenario 22 UNLOCKED

![the cycle arriving on the screen alone](wave7-worker-window.png)

The entire cycle with the screen open and **no one touching anything**:

```
ANTES   o card diz "Sem resposta há 8 dias" — nenhuma ação oferecida
WORKER  http 200 · 1 travessia · 1 esfriou · 1 proposta criada
~60s    o card passa a oferecer "Retomar contato? · 24h  [Retomar] [Encerrar]"
DEPOIS  sem reload, sem clique, sem interação
```

**This was declared BLOCKED at closing**, and the lock dropped for a
path that was not expected: it wasn't realtime that resolved it — it was the network
security. What depended on a disputed investigation now depended on
a piece that **cannot lie**, because it is a request with a response.

The ~60s are the declared polling of the proposal list, which does not come by channel —
there is no loss to heal there, there is latency. The first measurement waited 7s and concluded
"the cycle didn't make it to the screen": it was measuring my impatience, not the product.
The contract asks for **no reload**, not instantaneous.

---

## DEPLOY consequence discovered (not from wave 7 — and is bigger than it)

Scenario 23 schedules sending via `cron_jobs` + `followup_turn`, which is **the path
that already exists** for the agent to talk to the customer. The choice is right: create a
second shipping path would be the same error as having two shipping settings
"esfriando".

**But the product has TWO scheduling mechanisms that cost different things
to OPERATE:**

| mechanism | who drains | what the self-host needs |
|---|---|---|
| `followup_enrollments` | cron route (`followup-flow-worker`) | nothing but the HTTP scheduler that already exists |
| `cron_jobs` | `fireOneDue`, dentro do **agent-worker** | **um processo vivo** (`npm run worker`) |

And in a self-host product this is a delivery defect waiting to happen:
someone installs the kit, accepts a reactivation, the system responds **"scheduled"** —
and the message never goes out. No error, no warning, nothing linking symptom to cause.
It's the disease of the entire epic, now in the installation manual.

**Proof that the mechanism is inert in this environment**, measured in two
andares:

```
cron_jobs  · 22 followup_turn · 7 vencidos · attempts = 0 em TODOS
job_queue  · 7 pendentes depois do tick     · attempts = 0 em TODOS
```

`attempts = 0` isn't "tried and failed" — it's **never tried**. None
consumer never picked up any of these jobs here.

And the complete chain, with a different consumer at each arrow:

```
cron_jobs ──tickCron──▶ job_queue ──agent-worker──▶ turno do agente ──▶ mensagem
   ✅ provado              ⛔ sem processo vivo
```

The `agent-dispatcher` **does not** cover the second link: it is marked `@deprecated` and is
permanent no-op since Phase 0 convergence.

### The rule that remains

When choosing between mechanisms that do the same thing **in code**, count
**how many processes need to be alive** for each one. The difference does not appear
in testing — appears on the machine of the person who installed it. And when the choice costs one
process, this becomes a **declared deployment requirement**, not a detail of
implementation.

### The item that remains open (product decision, not code)

Either the self-host kit declares and uploads the agent-worker, or sending the reactivation migrates
for the mechanism that does not require process. Both are product decisions. Nothing
it was changed — just recorded.
