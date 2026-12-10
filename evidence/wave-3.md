# Wave 3 — CORE 2 · the bus and the advertising screen · 2026-07-24/25

**Final score: 23 green · 0 red · 0 blocked.**

| | |
|---|---|
| Stamp | `HEAD=c0e29b1`, seven dependencies declared, **all clean** |
| Apparatus | `tests/capture-wave-3-scenarios.ts` |
| Support | `tests/evidence-channel-agent-runs.ts` · `scripts/seed-e2e-tenant-b.ts` |

> The stamp states **which files the proof depends on**. If one is dirty, the
> evidence is born marked `-ARVORE-SUJA` and accuses itself. The question is not "the HEAD
> andou?", is **"does the delta touch the declared string?"** — without this clause, each line of
> handoff would invalidate all evidence.

## The scenarios in §7

| # | Verification | How it was proven |
|---|---|---|
| 9 | realtime in two tabs, without F5 | two independent `BrowserContext` — truly separate sessions, not two pages of the same context |
| 9-neg | other tenant **does not see** the data | disposable tenant, seeded for testing |
| 12-neg | another tenant **does not pulse** due to someone else's event | leak can be **behavioral** without being visual |
| 10 | timeline with actor and legible motif | **two** surfaces: `TimelineView` and the inbox panel |
| 10.b | no raw handle on screen | uuid regex in visible text |
| 10.failure | reading that fails **appears as failed** | error injected (500) — the gate does not depend on the bug existing |
| 11 | the decision **not** to send appears | veto created by **production issuer**, removed at `finally` |
| 12 | pulsates when change comes from outside | `animationstart`, not sampling |
| 12.c | **local** action does not pulse | the warning announces what comes from outside, not what you did |
| 12.d | two arrivals in a row = two warnings | count of **starts**, no class presence |
| 12.d.visible | the warning is **seen** | card **pixels** comparison: during × after |
| 12.rm | reduced movement | no animation **and** the state is still readable |
| token | channel credential arrives with `no-store` | header read **on connection**, with real session |

### The captures

| Proof | Image |
|---|---|
| Realtime, tab B before and after arrival | `wave-3-tab-b-before.png` · `wave-3-tab-b-after.png` |
| Isolation: board from the other tenant | `wave-3-tab-c-other-tenant.png` · `wave-3-c12-other-tenant.png` |
| Contact timeline with actor and motive | `wave-3-c10-timeline-contact.png` |
| Inbox panel — the second surface | `wave-3-c10-dashboard-inbox.png` |
| Inbox panel with reading failing | `wave-3-c10-dashboard-failure-of-read.png` |
| The decision not to send, on the screen | `wave-3-c11-timeline-veto.png` |
| Pulse: after remote arrival | `wave-3-c12-after-pulse.png` |
| Pulse: two arrivals in a row | `wave-3-c12d-two-chegadas.png` |
| Pulse with reduced movement | `wave-3-c12rm-movement-reduzido.png` |

## The three states

`PASS` · `FALHA` · **`BLOQUEADO`**. Rejected accuses **whoever built it**; blocked accuses
**who planned it**. Confusing the two sends someone hunting for defects in correct code — and
it poisons the reading of the score, because plan debt becomes the appearance of poor execution.

A fourth state appeared in practice: **inconclusive** — when the precondition did not hold,
nothing afterwards counts.

## What this device refuses

- **Empty green.** Every assertion like *"X does not appear"* goes hand in hand with *"and there was
  content where X could appear"*. Without a partner, the absence of a screen becomes approval.
- **Adjacent sign.** Before using a sign: *this value could be exactly this if
  was my hypothesis false?* If it could be, he doesn't distinguish anything. That's what happened with
  the name of the animation — identical in a version that doesn't draw anything.
- **Wait for clock.** Wait for **content**, never for time. And wait
  **before** the trigger: instrument that only observes after acting, measures the trail, not the
  event.
- **Evidence without provenance.** Result without stamp does not support discussion: four
  Many times on this day someone has measured a state already overcome.

## Named debt (not dissolved in green)

**21 no-send decisions** already registered at `before_send_traces`
(`vetoed_gate is not null`): 16 `semantic_promise`, 3 `pacing/warmup_cap`, 1
`stop/contato_bloqueado`, 1 `pacing/outside_window`.

Criterion 11 proves that **new veto** reaches the screen. It doesn't prove that these 21 arrived — and
were not rewritten as an activity, because publishing retroactive history in a track
append-only and audited is **product decision**, not wave closure convenience.

> *"Silence will become visible from now on"* it's true.
> *"Already registered silence is visible"* is false.
> The two statements coexist — and only the second is debt.

## Collateral finding: four dead channels

`tests/evidence-channel-agent-runs.ts` converted suspicion into fact, by **A/B in the same
loading**: two channels, one session, one socket — what passes through the corrected path goes
**with** identity, what opens direct connection goes **without**. Real trigger on the watched table,
zero events, screen still, data restored.

Capturas: `evidence-channel-agent-runs-before.png` · `evidence-channel-agent-runs-after.png`.

User impact: the executions screen promises live monitoring and triggers warnings that
**never appear**. It is not an absent resource — it is a resource that appears to exist and lies for
omission.
