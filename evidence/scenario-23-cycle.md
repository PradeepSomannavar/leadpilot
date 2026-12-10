# Scenario 23 — the entire cycle, in one recording

> Measured on 25/07 with `tests/capture-scenario-23-cycle.ts`.
> Recording: `video-c23/scenario-23-cycle-5ecb8f.webm`.

The contract promises a complete cycle: the deal cools down, the system proposes resuming
**with a deadline**, the human accepts, the agent sends, the activity is registered, the
state returns to normal and the card moves. The value lies in the **seven links**, not in
each function alone — each had already been proven separately; no one had
completed the full cycle.

Therefore, a recording and not just assertions: seven greens in seven separate executions
prove seven pieces, not continuity. The video is the only way to see the same
screen move through the states without a cut.

## Verdict: 2 blocked · 0 red · 5 green

The scorecard starts with what invalidates it.

| link | result |
|---|---|
| E1 · cools | green — the product's swipe registered cooling |
| E2 · proposes with deadline | green — "Resume contact? · 24h", offer and deadline in the same range |
| E3 · human accepts | green — the click became `accepted` on the server |
| E4 · agent sends | **blocked** |
| E5 · registered activity | green — recorded and visible in the dossier |
| E6 · status returns to normal | **blocked, for the same reason as E4** |
| E7 card walks | green — the decision strip has left the card |

## The two locks are one

**There is no worker consuming `cron_jobs` in this environment** — there were even four
`followup_turn` expired in the queue, from previous acceptances that no one consumed. No
I raised one: consuming someone else's queue is prohibited and would steal work from another session.

From E4 you can prove the **commitment** — the sending line exists, with
`source=reactivation`. Commitment is not sending, and calling it green would be giving
by delivering the only link that speaks to the customer.

And the E6 falls together, through a mechanism worth noting: the state only returns when the
business receives **movement**, and the positive list of the last activity trigger
**does not include** `reactivation_accepted` — includes `ai_turn`, which is the
agent. Accepting is *authorizing*; the one who breaks the silence is the *sending*. No worker
there is shipping, without shipping there is no `ai_turn`, and the business is in "critical" with the last
activity stopped 45 days ago.

I almost failed that link. The number was right and the reading was wrong: it would have
The product is accused of not closing a cycle that no one allowed to run until the end.

## Two readings stated, to be corrected if wrong

1. **"the card is moving"** I read how *the card stops asking for a decision and returns to normal*.
Nothing in the way of acceptance changes the stage, so requiring spinal movement
would disapprove the product for a promise it doesn't make.
2. **The cycle is not verifiable end-to-end here.** With worker, the expectation is that
the sending emits `ai_turn`, the business clock ticks and the next pass
return `em_dia`. This is what the engine *predicts*, not what I measured.
