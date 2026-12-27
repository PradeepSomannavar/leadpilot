# 6. The system time

> Real time is a property of the observation channel. In the action channel, it is an engineering decision.

---

# Principle

## 6.1 Confusion that seems like a requirement

A phrase that appears in almost every ambitious spec:

> ~~"All areas of the system must work in real time."~~

It mixes two things that have opposite demands.

**Observing** in real time is almost always good. This is what makes governance possible: the human sees the system operating, notices the deviation as it happens and can intervene before the damage occurs. The limit is human attention, not technique.

**Acting** in real time is often bad. Boost loop with too short delay oscillates (chapter 1.4). And acting at machine speed against a person on the other side is not efficiency — it's pressure.

The correct formulation:

> **Real-time observation. Action at the appropriate time for the human on the other side.**

## 6.2 The three clocks

Every system that serves people operates with three simultaneous clocks, and confusing them is the source of most time errors.

| Clock | Scale | Governs |
|---|---|---|
| **From the system** | milliseconds to seconds | Processing, event propagation, screen update |
| **From the person served** | seconds to days | Conversation rhythm, time to decide, tolerance for waiting |
| **From the operator** | minutes to hours | Work shift, queue capacity, working hours |

**The coupling rule:** each system output is governed by the clock of whoever receives it — never by the clock of whoever produces it.

A dashboard update runs on the system clock. A message to the customer runs on his watch. A task assignment runs on the operator's clock. A system that sends a message to the machine's clock produces the experience of being chased by a robot — which is exactly what it is.

## 6.3 Deliberate delay is a design feature

Against engineering intuition, much of the quality of a relationship system comes from **delays chosen on purpose**:

- **Message spacing** — because one person does not receive five messages in two seconds from another person.
- **Service window** — because sending a message at dawn costs more than it earns, even if the system is awake.
- **Wait before responding to a sequence** — the person usually sends three messages in a row; To answer the first is to answer the wrong question.
- **Postponement of follow-up** — the difference between a reminder and a charge is just the interval.
- **Window of regret** — the interval between deciding and taking effect, in which a human can still cancel.

Each of these delays is a product choice with a stated reason. **Delay without a declared reason is slowness; delay with a stated reason is design.** The difference appears in the review: one you defend, the other someone "optimizes" in the following quarter because it seems wasteful.

## 6.4 The interruptibility rule

> **The system should never be faster than a human can interrupt.**

If an automatic decision has an irreversible effect on the world before a person can cancel it, the human authority of chapter 4 is fiction — it exists in the organizational chart and not in the clock.

This does not mean putting human approval on everything. It means that **the more irreversible the effect, the longer the interval between decision and consummation**. It's a scale, not a switch:

| Effect | Reversibility | Appropriate range |
|---|---|---|
| Update a dashboard | Total | Immediate |
| Register an internal note | High | Immediate |
| Change status of a demand | Average (auditable, reversible) | Immediate with registration |
| Send a message to a person | **None** | Spaced out, with veto before |
| Action with financial effect | None | Explicit confirmation |

The column that decides is the one in the middle. Note that "send message" is irreversible — there is no undo. Every system that treats shipping as a common operation is treating the irreversible as reversible.

## 6.5 Real time as the observer's right

Where real time is non-negotiable: **in the human view of what the system is doing.**

The reason is invariant 4. If the information that something is stopped arrives late, the anti-death mechanism arrives late with it — and the demand dies in the interval. Dashboard that updates every hour is a dashboard that discovers the issue one hour after it is imported.

This is especially true for:

- **Queue and Wait** — the number that triggers the balancing loop from chapter 4.
- **Operation failure** — whatever broke has to appear while it is still reversible.
- **Live chat** — the human needs to be able to take over in the middle, not later.

## 6.6 The honesty of the deadline

A system that promises time has to deliver or warn. There is no acceptable third option, and the second is much cheaper than it seems.

**Communicated waiting costs a fraction of silent waiting.** The person who knows they will wait two hours waits two hours. The person who doesn't know anything gives up in twenty minutes and tells others — and the difference between the two isn't in time, it's in the information.

Design consequence: the system needs to **know its own real deadline** — not the one promised in the sales material, the measured one. And you need to trigger communication when you're going to overtake him, before the person realizes it alone. This is information flow (chapter 1.9): the cheapest lever there is, once again.

---

# Reference application — DeskcommCRM

**Where the doctrine of time is already materialized:**

| Mechanism | Watch that respects |
|---|---|
| Minimum spacing between shipments, with random variation | From the person served — and channel protection |
| Time window by zone, avoiding Sunday | From the person served |
| New number progressive heating | From the external channel |
| Follow-up scheduled for an agreed future time | From the person served |
| Live update of inbox and board | From the observer |
| Recovery of stuck sending, with warning at the center | From the operator |

**The correction this chapter makes to the previous doctrine.** The original formulation — "all possible areas of the system must work in realtime" — is replaced by rule 6.1. The system already behaved like this in practice: there is throttle, window and heating, all deliberate. The text said something else, and text that diverges from behavior is what produces the wrong decision when someone new reads it as law.

**Declared debt:** the system does not communicate an actual deadline. There is no mechanism that informs the person when the wait will exceed what is expected — item 6.6 and the cheapest of all those mentioned in this manual.
