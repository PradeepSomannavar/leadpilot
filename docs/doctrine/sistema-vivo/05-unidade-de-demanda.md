# 5. The demand unit

> The central object of the system is the problem, not the person and not the conversation.

---

# Principle

## 5.1 Unity of purpose must exist in the model

The purpose is to resolve demands (chapter 2). Therefore **the demand has to be a first-class entity** — with its own identity, life cycle and outcome.

If it doesn't exist in the data model, three things happen, all silent:

1. **The system cannot measure its own purpose**, because the natural denominator (a resolved demand) is not countable.
2. **Invariant 4 cannot be verified.** "No demand without next step" requires enumerating open demands. Without the entity, you list open *conversations* — which is not the same thing and goes both ways wrong.
3. **The history is fragmented.** What happened to a problem is spread across conversations, channels and those responsible, and only exists reconstituted in the minds of those who were there.

## 5.2 Why people and conversations are not enough

**Person is the wrong one** because the same person has several problems at the same time, with different states and outcomes. A customer with a late order and a billing question doesn't have "one status" — they have two. Modeling by person forces the system to choose which of the two it sees.

**Conversation is wrong** for three reasons:

- A problem crosses **several channels**. It started in chat, followed by email, ended on the phone: it's a problem, three conversations.
- A conversation contains **several problems**. The person asks about the request and takes the opportunity to ask about the plan.
- The conversation ends when someone stops writing; **the problem ends when it is resolved.** They are different events, and the distance between them is exactly where the demands die without anyone seeing.

A conversation-anchored metric is, moreover, **misleading**: ending early improves all metrics per conversation without resolving anything.

## 5.3 Anatomy of a demand

The minimum set, and each field with its reason:

| Element | Why |
|---|---|
| **Identity** | Human and system referenceable |
| **Requester** | Who has the problem — not necessarily who wrote it |
| **Opening** | When did you enter, and through which channel and event |
| **Subject / type** | Basis of aggregation and routing |
| **State** | Where is it in the cycle, with valid transitions declared |
| **Current owner** | Automation or appointed person. **Never empty** |
| **Next step** | What happens next and when — invariant 4 lives here |
| **Deadline** | Against which waiting is measured and communicated |
| **Outcome** | How it ended, including closure by the person themselves |
| **Links** | Conversations, messages, records and actions that belong to her |

Two fields deserve special attention.

**Owner is never empty.** Ownerless demand is the operational definition of "will die". If no one took over, the automation is the owner, and that is a recorded decision — not a void that no one notices.

**Next step is field, not consequence.** If it is derived from something else, it disappears in cases where the derivation fails, which are exactly the cases where it matters.

## 5.4 As cardinalidades

```
pessoa 1 ── N demanda
demanda 1 ── N conversa      (o problema atravessa canais)
conversa 1 ── N demanda      (uma conversa pode abrir mais de um problema)
demanda 1 ── N responsável   (ao longo do tempo, com histórico de posse)
demanda 1 ── 1 desfecho      (terminal, e um só)
```

The demand↔conversation relationship is many-to-many, and resisting this is the source of half the modeling problems in this domain. Trying to force one-to-one forces you to choose between missing the issue that crosses channels or missing the second issue raised in the same conversation.

## 5.5 Outcomes, and closure by the client

The outcomes need to be **enumerated and terminal**. And the list needs to include the non-win ones:

- Resolvido
- Converted (when the outcome is commercial)
- Not applicable / out of scope
- **Terminated by the person** — they decided it was over
- Lost / withdrawal
- Expired no response

The fourth item is the most important and the most forgotten. **The system cannot be the only one to decide that a demand has ended.** If it could, it would close it for convenience: closing due to inactivity is the easiest way to improve all the numbers without improving anything.

"Expired without response" is a **legitimate and bad** outcome. It must be countable and monitored. A system where this count is zero is not healthy — it is poorly instrumented.

## 5.6 How to migrate everything without stopping

Introduce the demand entity into a system that already revolves around person and conversation. The lowest risk path, in four steps:

**1. Create the entity next door, without taking anything away.** It is born pointing to what already exists. Nothing breaks.

**2. Derive the past by explicit rule.** One demand for conversation with a known outcome, one per case already open. The rule is written: history derived by rule is honest; history derived by divination becomes data that no one knows if they can use.

**3. Start creating at the real entry point.** Every new demand is born from the entity, and is no longer derived. From here on, the new numbers are reliable.

**4. Migrate consumers one by one** — invariant 4, panels, attrition index. And only then does the conversation stop being treated as a unit.

The mistake to avoid is step 2 with guessing. A history reconstructed by heuristics contaminates all future comparisons, and no one will remember this six months from now when comparing two quarters.

---

# Reference application — DeskcommCRM

**What already exists:** contacts and leads as entities; conversations and messages; pipeline stages with transitions machine; timeline of activities per lead; and **cases** — which today model open human care based on a handoff.

**The case is the right embryo.** It already has an opening, owner, state, link with conversation and outcome. What's missing for it to be the unit of demand: be born from **all** input — not just handoff —, accept more than one conversation and more than one channel, and have the next step and the deadline as their own fields.

**In the original design this was already foreseen.** The diagram has "Problem Journey" above "Customer Journey" — and the top one was left blank. The system has modeled the customer journey (knowledge → interest → contact → relationship → closure) and has not yet modeled the problem journey, which is what the purpose promises to solve.

**Dependencies:** the denominator of the Friction Index (chapter 3) and the verification of invariant 4 depend on this entity. It's the biggest change in the manual, and it's the one that gets more expensive every month — every new consumer writing about "conversation" is another one to migrate later.
