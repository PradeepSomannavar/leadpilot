# 4. Authority boundary

> Who decides what between automation, human and system — and where the purpose leaks.

---

# Principle

## 4.1 Separate by authority, not task

The intuitive division is by task: *automation does X, humans do Y*. It ages poorly, because the capacity boundary moves with each new model, and the entire design needs to be redone.

The division that lasts is by **type of authority**:

| Paper | Authority | Formulation |
|---|---|---|
| **Automation** | Execute | Conduct the process as far as you can and where there are no restrictions |
| **Human** | Judge | Final decision maker: creates strategy, solves what automation cannot, analyzes, optimizes, defines who sees what |
| **System** | Governs | Provides resources, shows what happened, imposes limits, allows human intervention |

This is not an organizational chart; This is where each type of error is contained. And it survives the advancement of capacity: when automation achieves more, it gains more **execution** — never more **judgment**. The border does not move; the volume inside it does.

The operational phrase: **automation proposes, the system validates, the human decides what is left.**

## 4.2 Amplify variety in speech, attenuate in action

Straight from Ashby's law (chapter 1.6). What comes from the world has practically unlimited variety — a person can say anything, in any way, in any order. No list of rules absorbs this.

Portanto: **high variety in entry, low variety in action.**

```
    entrada          interpretação        decisão         ação
  (ilimitada)  →  (alta variedade)  →  (validação)  →  (enumerável)
                   modelo generativo     determinística   conjunto fechado
```

Interpretation needs a component of variety equivalent to that of the world — today, a generative model. The action needs to be a **closed and verifiable set** of things the system can do, each validated before it happens.

Three rules that follow from this:

**1. The side effect is always explicit.** Automation does not act by writing free text; it acts by calling a named action. Text that did not go through the declared action has no effect on the world — it is discarded. This makes the set of possible effects enumerable, and therefore auditable.

**2. Validation is for the system, not the model.** Every proposed action goes through deterministic validation: the payload is checked against a strict scheme, the state transition against the state machine, the send against the gate chain. Refusal becomes an **instructive error back to the model** — which is how the system teaches without depending on the model remembering the rule.

**3. Critical behavior is deterministic, always.** Where the error is costly or irreversible — money, contractual promise, data deletion, external submission — the decision is code, not model. The model can *mark* that something happened; The machine is the one who validates and records.

This is the two-tier architecture of the immune system (1.6): cheap and fast filter at the front, expensive specialist at the back — and none of the specialist reaches the world without passing through a deterministic gate.

## 4.3 The handoff is the system's greatest risk point

Handoff seems like the solution: when automation can't handle it, humans take over. In practice, this is **where the purpose leaks**, and for three reasons that add up.

**First: it is a time regime change.** Automation responds in seconds and is observable. The human queue responds within hours and is opaque. A person leaves one regime and enters another without being warned — and the perceived drop in quality is attributed to the entire system.

**Second: this is where the cost accumulates.** Everything that automation did not absorb goes to the resource with the lowest capacity and highest cost in the system. **The human queue is a stock** — and stock without flow management overflows (chapter 1.4).

**Third: it is the least governed.** Almost every system defines *when* to escalate, and almost none defines *what to do when no one can receive the escalation*. The entry rule exists; the saturation rule does not.

## 4.4 Load governance

If the human queue is a stock, it needs a **balancing loop**: a mechanism that, when exceeding a limit, changes the system's behavior instead of continuing to stack.

The four possible answers, in order of preference:

**1. Prioritize** — reorder the queue by risk of loss and value, not by arrival. It's the cheapest and it's never bad.

**2. Communicate honestly** — when the wait is going to be longer than promised, let the person know before they realize it on their own. Communicated waiting costs a fraction of silent waiting; It's the cheapest friction item there is to eliminate.

**3. Redistribute** — use actual availability, not nominal assignment. This requires the system to know who is free, which requires invariant 6.

**4. Raise the escalation criteria** — return to automation what it can do with acceptable risk, explicitly and with record. It is the last one, because it trades quality for flow, and this trade-off needs to be a visible decision — never a silent side effect of saturation.

What is **not** an acceptable answer: lining up and twisting. It's the industry standard and is the opposite of invariant 4 — a queued demand with no prediction or next step is already dying, just slowly.

## 4.5 Honest degradation

When the system cannot meet the standard, it has two options: **pretend** or **declare**.

Pretending costs more. The person finds out anyway — by waiting, by the generic response, by the unfulfilled promise — and finds out at the worst possible moment, which is after having already trusted.

A regra:

> **Fail closed in action, open in information.**

When in doubt about acting — don't act: the cost of a wrong and irreversible action is greater than that of an action not taken. When in doubt about informing — inform: the cost of a misinformed person is always greater than that of a person informed of something uncomfortable.

The classic mistake is the opposite: acting because you don't know enough to stop, and remaining silent because you're not sure. This produces systems that silently screw up.

## 4.6 Humans need surfaces, not just lines

If the human is the final decision maker, the system needs to give them what the final decision maker needs — not just an inbox:

- **See what happened** without reconstructing the conversation (invariant 2).
- **See what is valid** — which configuration, which agent, which rule produced that (invariant 6).
- **Interrupt** — be able to take over the conversation at any time, and the system will respect it immediately.
- **Fix at source** — if the behavior is wrong, the path to changing the rule must be visible from the place where the error appeared. Seeing the error and not knowing where to fix it is the most common way for doctrine to turn into frustration.

The most forgotten item is the last one. It transforms each observed error into a possible improvement — and is, in practice, invariant 7 reaching the human.

---

# Reference application — DeskcommCRM

**The three roles, as designed:** the human attendant (judge and final decision maker: creates strategy, solves what AI cannot, analyzes metrics, optimizes agents, manages permissions); AI (performs step conversion as far as it can and where there is no restriction); the Operating System (provides resources, shows what happened, takes care of governance, allows human interaction with the generated processes).

**Variety attenuation, where she lives:**

| Layer | Mechanism |
|---|---|
| Named action | Sending a message is always a tool call; direct text from the template is discarded |
| Payload validation | Strict scheme per tool — extra field becomes instructional error, never silent discard |
| State machine | Fixed graph of stages in the code; regression and leap are rejected with teaching |
| Shipping chain | Gates in constant and versioned order, with instructive veto and durable trail |
| Cost ceiling | Checked before any bytes go out to the provider |
| Shift closing | Enforced by the runtime — does not depend on the model remembering to call |

**What is alive in the handoff:** contextual summary assembled for the human (current summary, commitments, objections, next action), delivered to the inbox and not to a record. Sentinel keyword and human request detection trigger passage.

**What is missing — declared debt:** there is no balancing loop on the human queue load. There is no limit that changes the system's behavior when the queue grows, no automatic communication of the actual deadline to the customer, no explicit return to automation under saturation. The system knows *when* to escalate and doesn't know *what to do when there is no one for it*. This is the leak with the greatest impact on the stated purpose, and chapter 3 cannot measure it until waiting in the human queue is instrumented.
