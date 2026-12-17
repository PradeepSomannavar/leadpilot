# Spec 17 — Friction Index

> Measure the stated purpose. Doctrine: [`../doctrine/living-system/03-purpose-measurement.md`](../doctrine/living-system/03-purpose-measurement.md).

**Status:** mapping completed · deployment not started
**Measured at:** `96678e21`

---

## 1. The problem this spec solves

The purpose of the system is to **resolve the customer↔company relationship with as little friction as possible for both sides**. Today there is no number for “friction.”

What exists is `GET /api/v1/metrics/attendants` → `won`, `lost`, `conversations_handled`, `avg_first_response_seconds`, and the pipeline by stage. They all measure **activity and conversion**.

The concrete consequence, and it is not hypothetical: **an agent who insists six times converts more and burns relationships — and in the current panels appears as the best agent in the organization.** `agent_cases.followup_attempts` already counts the insistence, and no screen reads this column.

---

## 2. The central finding of the mapping

**Most of the index is already derivable from today's data.** From 13 components specified in the doctrine:

| Class | Qty | Meaning |
|---|---|---|
| ✅ **Deriivable today** | 8 | All that’s missing is consultation + screen |
| ◐ **Needs definition** | 3 | The data exists; the ruler remains to be decided |
| ✗ **Needs instrumentation** | 2 | There is no way to derive from what exists |

No components require schema changes in the hot path.

---

## 3. Component-to-component mapping

### 3.1 Client side

| Component | Status | Source |
|---|---|---|
| **Turns until the end** | ✅ | `count(messages)` by `conversation_id` between `agent_cases.opened_at` and `closed_at` |
| **Opt-out** | ✅ | `contacts.is_blocked` + `blocked_at` (recorded by STOP detection in inbound) |
| **Explicit human request** | ✅ | `crm_lead_activities` type `handoff_triggered` + `conversations.last_handoff_reason` + `contacts.force_human` |
| **Agent's insistence** ⭐ | ✅ | `agent_cases.followup_attempts` — **column already exists and no screen reads it** |
| **Abandonment** | ◐ | Derivable: no `inbound` after the last `outbound` and no outcome. **No need to define the window per channel** |
| **Reopening** | ◐ | New `agent_cases` in the same `conversation_id` in a short window. **Window needs to be defined**; and only covers cases, not leads (dependency on ch. 5) |
| **Time until 1st response *useful*** | ◐ | `avg_first_response_seconds` already exists, but it measures the **first** answer, not the useful one. **"Useful" remains to be defined** — proposal in §5 |
| **Repetition of the same question** | ✗ | Requires semantic comparison between messages `inbound` of the same demand. Embedding infrastructure exists (`lib/ai/embed.ts`); the calculation does not |
| **Waiting not communicated** | ✗ | It depends on the system knowing its own deadline — it does not exist (debt from chapter 6.6) |

### 3.2 Company side

| Component | Status | Source |
|---|---|---|
| **Human interventions by outcome** | ✅ | `messages.sent_via = 'user'` · `agent_case_events.actor_kind = 'human'` |
| **Vetos due to execution** | ✅ | `before_send_traces` by `job_id` — already has `vetoed_gate` and `vetoed_code` |
| **Rework** | ✅ | `agent_case_events.kind = 'escalated'` + `human_action = 'escalate'` |
| **Wait in the human line** | ✅ | `agent_cases.opened_at` → first event `human_replied`. Alternative: `conversations.assigned_at` → first `messages` with `sent_via = 'user'` |
| **Human time per outcome** | ◐ | Approximable by summing intervals between human actor events in the same case. **It's a proxy, and the spec must say so on the label** |

### 3.3 Finding not foreseen in doctrine — response outside the system

`messages.sent_via` has three values that matter, and the third was not foreseen:

| Value | Who writes | What does it mean |
|---|---|---|
| `ai` | `app/api/v1/messages/_handler.ts:302` (actor ≠ user) | The agent responded |
| `user` | same handler (actor = user) | Human responded **through the system** |
| `external_device` | `lib/waha/ingest.ts:407,611` | Human responded **on his cell phone, outside the system** ⚠️ |

**`external_device` is a company attrition metric** — and possibly the most honest one out there. It measures how many times the operator went around the tool. A system with low friction for the company has this count falling; a system that gets in the way has this count rising, and no other indicator reveals this.

Include as own component: **contour rate** = `external_device ÷ (user + external_device)`.

---

## 4. The efficiency/damage pairs

Rule 3.3 of the doctrine: every efficiency metric is published alongside the counter-metric that reports its cost, in the same panel and with the same prominence.

| Efficiency (already exists) | Counter-metric (to be built) | Status |
|---|---|---|
| `won` / conversion rate | Shifts until outcome · opt-outs · medium insistence | ✅ derivable |
| `conversations_handled` | Abandonment · reopening | ◐ definition |
| `avg_first_response_seconds` | Repeating the same question | ✗ instrumentation |
| Automation (% without human) | Human requests · **contour rate** · **repeat after pass** | ✅ derivable |
| Cost per conversation | Human time by outcome | ◐ proxy |

**The repetition after the pass** (migration 0294) is the context delivery loopback in the
transition to human: of the passages in which the customer RETURNED speaking in the following 24 hours, in how many
he had to repeat what he had already said (threshold 0.7, the same as the requestion index). If the
briefing reaches those who take over, it falls; if it doesn't arrive, it doesn't change. Numerator and denominator travel
separated (`repeticao_pos_passagem` / `passagens_medidas`) because it is the edge that transforms
zero denominator in `—`, not in `0%`. To see the rule in effect without trusting this line:
`grep -n "repeticao_pos_passagem" -B24 supabase/baseline.sql | head -40`.

---

## 5. Pending decisions

Three rules need to be fixed before implementation. None have an obvious answer and all affect historical comparability.

**5.1 What is "first useful response".** Proposal: the agent's first `outbound` that **isn't** just acknowledging receipt. Cheap operationalization, without model: the first `outbound` that occurs **after** the agent has called some reading or writing tool in the same turn — that is, the first response that had work behind it. Discards "Hello! I'll check" without having to classify text.

**5.2 The abandonment window.** It depends on the channel: in WhatsApp, 48 hours without a response means something different than in an email. Proposal: knob per channel, starting at 72h, and the decision is `channel_knobs` — which satisfies invariant 6 (configuration with surface).

**5.3 The denominator.** The doctrine requires that it be the **outcome by demand**, and the demand is not yet a first-class entity (ch. 5). `agent_cases` is the closest embryo — it has `opened_at`, `closed_at`, `status` with an outcome and link to conversation and lead.

**Recommended decision:** use `agent_cases` as the denominator for Phase 1, **explicitly labeling** that the index covers demands that passed by case — not the total. An index with declared scope is honest; an index that pretends to cover everything destroys the comparison when the scope changes.

---

## 6. Phasing

**Phase 1 — what is already derivable (no schema changes).**
The 8 components ✅ + the contour rate. An aggregation function and a screen. It delivers the full efficiency/damage pair for conversion and automation, which are the two most at risk of perverse optimization.

**Phase 2 — definitions.** Fix 5.1, 5.2 and 5.3; `channel_knobs` gets the dropout window with configuration surface.

**Phase 3 — instrumentation.** Semantic repetition (uses the existing embedding infrastructure) and, depending on the chapter. 6.6, unreported wait.

**Phase 4 — the ultimate denominator.** Migrate to the demand entity when the cap. 5 is implemented.

---

## 7. Living System Checklist

| Question | Answer |
|---|---|
| Quem me alimenta? | `messages` · `agent_cases` · `agent_case_events` · `before_send_traces` · `contacts` · `crm_lead_activities` |
| Who do I feed? | Metrics screen (`/app/metrics`) · and the flywheel, as a sign of quality per agent |
| What registration do I issue? | None — it is read aggregation. **Justified:** does not change status |
| Where do I appear on screen? | `/app/metrics`, alongside the efficiency metrics that it already shows — never in a separate tab (rule 3.3: separately, efficiency always wins) |
| Which door do you arrive through? | `/app/metrics` is already at `lib/navigation/registry.ts` |
| What's my anti-death? | N/A — reading piece. **Justified** |
| Where is it configured? | Abandonment window at `channel_knobs`, with screen (Phase 2) |
| What is the AI↔human continuity? | N/A — does not participate in the shift |
| **What is my return loop?** | **It's the loop.** The per-agent index feeds the flywheel: agent with high friction and high conversion is a candidate for review. Without it, this spec would be a panel — invariant 7 |
| Did I update the map? | Pending implementation |
