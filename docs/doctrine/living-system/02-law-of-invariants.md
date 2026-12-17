# 2. The law of invariants

> The seven properties that every piece needs to have to be alive.

An invariant is not a good practice. It is a property that is **always valid**, whose violation is a defect, and for which there is a check. If you can't write the check, it's still not an invariant — it's an intention, and intentions don't survive six months of deadline pressure.

This chapter is the commented mirror of [`../living-system.md`](../living-system.md). The law is there; Here's why each one and the pitfall they each try to avoid.

---

# Principle

## The root principle

> A demand has arrived — someone interested or someone with a problem — and the system is **responsible for the entire timeline of that demand until self-declared resolution or closure.**

Nothing can die in the system due to lack of resolution, lack of response, or because no one saw that there was something there that needed attention.

Where automation ends, a contextualized continuity for the human begins. Where the human leaves off, there is structured input for automation to pick up again. Where both stop, there is readable history of what was done.

The seven invariants are the verifiable decomposition of this sentence.

---

## Invariant 1 — Nothing is an island

**Every part has at least one entry and one exit edge in the system graph.**

The original piece is an octopus: it receives and distributes. A feature that only receives, or only emits, and does not feed anything, is dead by definition.

*The trap this avoids:* CRUD disguised as functionality. "Attendant system" as a user registration screen is an island. **Live** attendant is assignment + load + capacity + metric + report + activity log + handoff destination.

*Check:* the part appears on the architecture map with ≥2 real edges — not decorative.

*What this invariant does **not** guarantee:* that there is a cycle. A linear conveyor has all the parts with input and output and still nothing comes back. This is invariant 7.

## Invariant 2 — Continuity in both directions

**Automation → human:** when automation stops (handoff, veto, uncertainty), the human receives **ready-to-go context** — a summary of what happened and why, not the raw record.

**Human → automation:** when the human stops (responds, assigns, schedules), there is a **structured input** that the automation reads to resume with context.

*The trap:* implement routing and call it a handoff. Moving the conversation along is not continuity; it is cost transfer. If a human needs to read fifty messages to understand where they are, the system hasn't delivered anything — only the person with the problem has changed.

*Verification:* there is a continuity payload **in both directions**, not just routing.

*Note:* this invariant covers the *quality* of the passage. It doesn't cover the *load* — what happens when humans can't handle it. See chapter 4.

## Invariant 3 — Universal and visible log

**Every relevant mutation generates activity — and appears on the screen.**

Do not merely record. A record that exists only in the database is a dead record: no one consults it, it changes no decisions, and it still costs storage and complexity.

*The trap:* confusing auditing with observability. Audit answers “who did what” when someone asks. Observability answers “what’s happening now” for those who need to act. Both are necessary and **not the same artifact**.

*Check:* the mutation emits activity **and** there is a place in the interface where it is read as part of the timeline.

## Invariant 4 — No demand without next step

**Follow-up is not a scheduling feature; is the anti-death mechanism.**

The operational invariant: for every open demand there is **(a)** a defined and visible next step, or **(b)** a registered resolution/closure. A demand without either is a leak — the system has failed its mission.

*The trap:* thinking that silence is neutral. It is not. Silence is the most common form of loss, and it is invisible by design: no one complains about a service that simply stopped.

*Verification:* the list of open demands without a next step must be consultable. If it cannot be queried, the invariant is not being checked — it is being assumed.

## Invariant 5 — Information with purpose

**Every data displayed answers: why am I seeing this, and what do I do next.**

It brings insight and direction, not just state. A number on the screen that doesn't change any decision is noise — and noise has a cost: it competes for attention with the number that matters.

*The trap:* the vanity panel. Numbers that go up, that everyone likes to see, and that none of them change what someone would do today.

*Check:* every data element has a "so what?" — leads to an action, a prioritization or an alert.

## Invariant 6 — Every configuration has a surface

Invariants 3 and 5 cover what **happened** and what **is seen**. This covers what it is **worth**.

**No mechanism can depend on a configurable state that does not have: screen to see, screen to change, and visible failure path.** A mechanism operable only by whoever reads the database is not operable.

*The trap:* the invisible mechanism that works. It's worse than not existing — when it fails, it fails with no one to blame, and no one even knows where to look.

*Verification:* for every configurable state there is (a) reading in the interface, (b) writing in the interface, and (c) the absence of configuration becomes an alert or warning — never a mute return in the worker.

*Corollary — screen without a door doesn't count.* Having a screen and being reachable are different things. A destination that can only be reached by typing the URL is reachable by no one.

## Invariant 7 — Every loop closes

**Every automated decision has a measurable return that changes future decisions.**

For each decision that the system makes alone — responding, escalating, scheduling, prioritizing, advancing a stage — there is an outcome signal that comes back and changes the next behavior: a metric that changes priority, a case that becomes knowledge, a pattern that becomes a proposal for change.

*The trap, and it is subtle:* invariants 1 to 6 can all be satisfied in a system that **doesn't learn anything**. Every piece with input and output, all recorded records, all screens in place — and yet a conveyor belt: information comes in, goes through, goes out, and nothing comes back to change what happens tomorrow.

The question that poses: **when the system makes a mistake, what changes in it?** If the answer is "it stays recorded", the record is dead stock. Record is memory, and memory without anyone reading it is just disk cost.

*Check:* For each automated decision class, name the feedback signal and where it is consumed. "None" is a valid answer only with written justification — and it is declared debt, not absence of defect.

*Important distinction:* closing the loop **doesn't** mean that the system changes itself. A loop can end in a proposal that a human approves. What the invariant prohibits is the loop that ends nowhere.

---

## The rule of time (correction of a common error)

A formulation that appears invariant and is not:

> ~~"All areas of the system must work in real time."~~

Real time is great for **observation** — the human seeing the system operate live is what makes governance possible. For **action**, it's a trap: reinforcement loop with too short a delay oscillates, and acting at machine speed against a human on the other side is persecution, not service.

The correct formulation:

> **Real-time observation. Action at the appropriate time for the human on the other side.**

It's not precious. Poorly written invariants turn into a wrong decision months later, taken by someone who read the doctrine as law — including those who wrote it. Chapter 6 develops.

---

## What is deliberately **not** invariant

A list of invariants that grows unchecked ceases to be charged. These three are good rules, and not here on purpose:

- **Test coverage.** It's a means, not a property of the system. It becomes an invariant disguised as a number and ages poorly.
- **Naming and style standards.** They matter, but they belong to the code doctrine, and an automatic gate already collects them without consuming human attention.
- **Stack choices.** Contingent by definition. Doctrine that fixes the framework dies with the framework.

The test for admitting a new invariant: **is it possible to write the check?** and **is the violation a defect, not a preference?** If both answers are not yes, it goes to code doctrine, not here.

---

# Reference application — DeskcommCRM

**Where the law applies:**

| Layer | Artifact | Guarantee |
|---|---|---|
| Mindset | Skill `living-system` | Inject the checklist into every feature |
| Session Gate | "Living System Checklist" item in DoD (`CLAUDE.md`) | No task closes without responding |
| Living map | `docs/architecture/` + `graphify-out/` | New part appears with ≥2 edges |
| CI (mechanical) | `tests/unit/navigation-completeness.test.ts` | Screen without port fails the build |

**Invariant state:**

| # | Invariant | Status |
|---|---|---|
| 1 | Nothing is an island | Watched by habit + map |
| 2 | Continuity in both directions | Live — contextual handoff summary goes to the human inbox |
| 3 | Universal and visible log | Live — `event_log`, `api_audit_log`, `crm_lead_activities` rendered in inbox |
| 4 | No request without a next step | Live — follow-up engine + Risk Radar |
| 5 | Information with purpose | Watched out of habit |
| 6 | Configuration has a surface | Live, with a mechanical navigation gate |
| 7 | **Every loop closes** | **Partial** — the flywheel exists and closes the agent's loop; the other decision classes do not yet declare a return |

Invariant 7 enters as **declared debt**, not as property in force. Declaring is what prevents it from being assumed as true in a future review — and it is exactly what invariant 5 itself requires of any state of the system.
