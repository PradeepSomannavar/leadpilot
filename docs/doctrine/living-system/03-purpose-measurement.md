# 3. The measure of purpose

> A system converges on what it measures, not what it declares.

This is the most important chapter in the manual. All others describe how to build; This one describes how to know if what you built does what you promised.

---

# Principle

## 3.1 The activity metric trap

The purpose of a system is what it does (chapter 1.3). And what he does converges, over time, to what is measured — because the measure is what guides priority, what appears in meetings, what defines what is considered improvement.

Hence the most common pitfall in customer service and sales software:

| What is measured | What is optimized | What happens |
|---|---|---|
| Messages replied | Volume of responses | A system that responds a lot and solves little |
| Time until first response | Speed of acknowledging receipt | "Hello! I'll check" in 2 seconds, and nothing after |
| Conversion rate | Insistence | More closed sales and burned relationships |
| Answered conversations | Early closure | Quick closed conversation, unresolved problem |

None of these metrics are wrong. They are all **activity**, and activity is what remains when no one has defined the outcome.

The point that hurts: an automated agent that insists six times converts more and destroys relationships. **In conventional panels he appears as the best agent in the system.** Nothing is reported, because the damage has no column.

## 3.2 The rule: purpose in a terminal state

> Define purpose as an **end state**, not as an activity.

- Bad: "reply to messages", "automate service", "engage leads".
- Good: "sale closed", "problem resolved", "scheduling met", "closed by customer".

Terminal state has three properties that activity does not have: it is **verifiable** (did it happen or not), it is **countable** (becomes the denominator), and it is **honest** (you cannot fake the outcome with effort).

Everything else derives from there. Without this definition, there is no index, there is no target, and the next metric proposed at the meeting wins because it is the easiest to collect.

## 3.3 Every efficiency metric needs a damage counter-metric

This is the rule of thumb that prevents the system from optimizing against itself.

**Every measure that pushes the system to do more of something is accompanied by a measure that reports the cost of that thing.** They are published together, on the same panel, with the same emphasis. Never separated — separated, efficiency always wins, because it is the one that goes up.

| Efficiency metric | Damage Counter Metric |
|---|---|
| Conversion rate | Shifts until the end · opt-outs |
| Automation (% without human) | Explicit human requests · reopening |
| Response speed | Repetitions of the same question by the customer |
| Volume served | Abandonment after last system message |
| Cost reduction per conversation | Human time by outcome |

If you can only implement one idea from this manual, implement this one. It is an intervention in **information flow** — the cheapest and most powerful step on the leverage ladder (chapter 1.9) — and does not require changing a single rule of the system.

## 3.4 The Attrition Index

When the stated purpose is "as little friction as possible on both sides", friction needs a number. Otherwise the purpose is decoration: it cannot be pursued, compared or defended.

**Friction is everything that the person spent beyond what was necessary to reach the outcome.** Time, repetition, waiting, effort to explain again, effort to demand.

### Client-side components

| Signal | What you report | How to get |
|---|---|---|
| **Turns until the end** | Conversation inefficiency | Message count until terminal state |
| **Repetitions of the same question** | The system didn't understand — the client reformulated | Similarity between customer messages in the same demand |
| **Time until first response *useful*** | Distinguish between acknowledging receipt and resolving | First response that changes the state of demand |
| **Explicit human requests** | Lost trust in automation | Text detection + handoff triggering |
| **Waiting not communicated** | The worst kind of waiting | Intervals without messages beyond the promised period |
| **Abandonment** | The last message is from the system and the person has disappeared | Demand with no outcome and no response after N |
| **Opt-out** | Maximum friction — the person asked to leave | Unsubscribe sign |
| **Reopening** | The previous outcome was false | New demand on the same subject in a short window |

### Enterprise-side components

| Signal | What you report |
|---|---|
| **Human interventions by outcome** | How much has automation really absorbed |
| **Human time per outcome** | The real cost, not the license cost |
| **Rework** | Demands that returned to the human queue |
| **Vetos due to execution** | How much did the system need to be contained from itself |
| **Wait in the human line** | The real bottleneck (chapter 4) |

### The four rules of construction

A poorly constructed index is worse than none, because it has the appearance of rigor.

**1. Never add different units together without normalizing.** Minutes and counts do not add up. Normalize each component against its own historical distribution (percentile, or deviation from the median) before aggregating.

**2. The aggregate never appears alone.** Every index is displayed with its components next to it. Index without detail is a number that no one knows what to do with — direct violation of invariant 5.

**3. The denominator is the outcome, not the conversation.** "Talk turns" rewards ending early. "Shifts per problem solved" there is no way to be fooled without actually solving it.

**4. State the ruler next to the number.** Every published value carries the period, scope, and version of the definition. An index whose definition changed without warning destroys the only thing it had: comparability over time.

## 3.5 The question that validates any panel

For each number displayed, a question:

> **If this number gets 20% worse, what would anyone do differently tomorrow morning?**

Without a concrete answer, the number does not belong to the panel. It can continue to exist in the database — but occupying human attention is a privilege that can be achieved by changing decisions.

## 3.6 Against local optimization

Each area maximizing its own indicator produces a worse result than no one maximizing anything. Sales hits meta pushing wrong customer; support drowns; the output rises; sales needs to sell more. Each is right locally and the whole loses.

The structural defense is to have a number at the top that **belongs to the entire system** and to which the area metrics are explicitly subordinate. In the case of this manual: outcomes achieved, with the Attrition Index alongside.

If the area metrics can improve while the top number gets worse, the metrics design is wrong — not the areas.

---

# Reference application — DeskcommCRM

**Purpose in terminal state, already declared:** sale closed · support resolved/completed · appointment made. It is the basis of the index; the definition has existed since the original design of the system.

**Data that already exists and has not yet seen an index:** count and direction of messages per conversation; timestamps of each message; handoff triggers; shipping gate vetoes, with motif and durable trail; opt-out for unsubscribe detection; lead stage and outcome; activity per lead on the timeline.

**Which requires new instrumentation:** *first useful response* (today there is only a first response); *repetition of the same question* (requires semantic comparison between customer messages in the same demand); *abandonment* (requires definition of window per channel); *reopening* (depends on the unit of demand in chapter 5).

**The correct order:** the denominator of the index is the outcome by **demand**, and demand is not yet a first-class entity (chapter 5). An index built on "talk" is deceptive by rule 3 above. Pragmatic path: start with the components that do not depend on the denominator — vetoes, opt-outs, human requests, human time — and complete the index when the demand unit exists.
