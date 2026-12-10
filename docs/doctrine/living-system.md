# Living System Doctrine — DeskcommCRM

> Architecture law. All development in this repo follows this — it is not an aspiration, it is an acceptance criterion (see the "Living System Checklist" item in the Definition of Done, `CLAUDE.md`).

**This file is the LAW: short, verifiable, enforceable by the DoD and the IC.** The complete rationale — why each invariant exists, what pitfalls it avoids, and how to adopt the doctrine in another system — lives in the manual: [`sistema-vivo/`](sistema-vivo/README.md).

| If you want… | Go to |
|---|---|
| Know what needs to be answered before the merge | This file (§ invariants + checklist) |
| Understand *why*, or apply this to another system | [`sistema-vivo/README.md`](sistema-vivo/README.md) |
| The operational gate in a code session | `.claude/skills/living-system/SKILL.md` |

When changing an invariant here, update [`sistema-vivo/02-lei-dos-invariantes.md`](sistema-vivo/02-lei-dos-invariantes.md) in the same session — it is the commented mirror of this list, and two texts that differ will no longer be consulted.

---

## The root principle

DeskcommCRM is a **living system**, not a CRUD with screens. It exists for a single mission:

> A demand has arrived — an interested lead or a user with a problem — and the system is **responsible for the entire timeline of that demand until resolution or closure declared by the lead itself.**

Nothing can die in the system due to lack of resolution, response, or because no one saw that there was something there that needed attention. Every piece is an orchestrated tentacle to not let any information about the lead escape and no need for it to go without visibility on the screen.

Where AI ends, a contextualized continuity for the human begins. Where the human leaves off, there is structured input for the AI to pick up with context. Where both stop, there is readable history of what was done.

---

## The 7 invariants (verifiable)

Each invariant is a question that a feature answers **before merging**. If you don't respond, you're not alive yet.

### 1. Rule of 2 connections — nothing is an island
Every piece of architecture has at least **one input and one output edge** in the system graph. The source piece is an octopus: distributes to areas. A feature that only receives (or only emits) and does not feed anything is dead by definition.

- **Anti-example:** "attendant system" as user CRUD. **Live:** attendant = assignment + load/capacity + metrics + report + activity log + AI handoff destination.
- **Check:** the part appears on the map (`docs/architecture/`) with ≥2 real (non-decorative) edges.

### 2. AI↔human continuity in both directions
- **AI → human:** when the AI stops (handoff, gate veto, uncertainty), the human receives **ready context to continue** — a summary of what happened and why, not the raw conversation.
- **Human → AI:** when the human stops (responds, assigns, schedules), there is a **structured input** that the AI reads to resume with context.
- **Verification:** there is a payload/continuity record in both directions, not just the routing.

### 3. Universal and visible log
Every relevant mutation — change in lead, agent, scheduled follow-up, agent assignment, change of stage — generates **activity**. And not just on the bench (`event_log` / `api_audit_log` / `crm_lead_activities`): it appears **on the screen** as timeline/insight. Invisible log is dead log.

- **Check:** the mutation emits activity AND there is a place in the UI where it is read as part of the timeline.

### 4. No demand without next step — follow-up is the anti-death
Follow-up is not a scheduling feature; it is the **mechanism that keeps the lead/user alive** until the demand is resolved or the lead declares it closed. The operational invariant: **no open demand without a defined and visible next step.**

- **Verification:** for every open demand there is (a) a next step, or (b) a registered resolution/closure. A demand without either is a leak — the system has failed its mission.

### 5. Information with purpose
Every data displayed answers "**why am I seeing this and what do I do next**". Brings insight/direction, not just state. A number on the screen that doesn't change a decision is noise.

- **Check:** each data element has a "so what?" — leads to an action, a prioritization, or an alert.

### 6. Every configuration has a surface
Invariants 3 and 5 cover what **happened** and what **is visible**. This one covers what **is in effect**: no backend mechanism may depend on configurable state without a **screen to view it, a screen to change it, and a visible failure path**. A mechanism that can only be operated by someone who reads the database is not operable.

- **Anti-example:** there is template triggering per follow-up without any area to view or configure templates — the mechanism works and is invisible, which is worse than not existing (failure without culprit).
- **Verification:** for every configurable state there is (a) read route in the UI, (b) write route in the UI, and (c) lack of configuration becomes an inbox or banner item — never a silent `return` in the worker.
- **Sister doctrine:** [`restricao-de-canal.md`](./restricao-de-canal.md) applies this to the axis of external channels (self-constraint × hetero-constraint, derived parameter contract).

### 7. Every loop closes — nothing decides in a vacuum
**Every automated decision has a measurable return that changes a future decision.** For each decision that the system makes alone — responding, escalating, scheduling, prioritizing, advancing stage — there is an outcome signal that comes back and changes the following behavior: metric that changes priority, case that becomes knowledge, pattern that becomes a proposal.

The trap is subtle: **invariants 1 to 6 can all be satisfied in a system that learns nothing.** Every piece with input and output, every recorded log, every screen in place — and yet a conveyor belt: information enters, crosses, exits, and nothing comes back to change tomorrow. Invariant 1 guarantees *path*; This guarantees *cycle*.

The question that poses: **when the system makes a mistake, what changes in it?** If the answer is "it stays in the log", the log is dead stock — memory without a reader is a disk cost.

- **Check:** for each automated decision class, name the feedback signal and where it is consumed. "None" is only valid with written justification — and it is a declared debt, not the absence of a defect.
- **Does not require self-modification:** the loop can end in a proposal that a human approves. The forbidden is the loop that ends nowhere.
- **Current status:** partial. The flywheel closes the agent loop; the other decision classes do not yet declare a return. Details in [`sistema-vivo/02-lei-dos-invariantes.md`](sistema-vivo/02-lei-dos-invariantes.md).

---

## The rule of time

The previous formulation — *"all areas of the system must work in realtime"* — **is revoked.** It mixed two things with opposite requirements, and the system never behaved like that: throttle, hourly window and warm-up are deliberate delays, and they are right.

> **Real-time observation. Action at the appropriate time for the human on the other side.**

Real time is the right of the observer — panel, inbox, queue, operation failure, live conversation — because delayed information makes the anti-death mechanism (invariant 4) arrive late together. In the **action** channel, delay is a design decision: the more irreversible the effect, the longer the interval between deciding and consummating. Sending a message to a person is irreversible and is never a common operation.

**Corollary — interruptibility:** the system should never be faster than a human can interrupt. If the effect is irreversible before anyone can cancel, human authority exists in the organizational chart and not in the clock.

Complete rational in [`sistema-vivo/06-tempo-do-sistema.md`](sistema-vivo/06-tempo-do-sistema.md).

---

## Living System Checklist

Paste this (or answer in your head) into **every feature/refactor** before declaring it done. It is a Definition of Done (`CLAUDE.md`) item.

```
Living System Checklist — <nome da feature>
[ ] Quem me alimenta?  (aresta de entrada — fonte real, não inventada)
[ ] Quem eu alimento?  (aresta de saída — a peça é um polvo, distribui)
[ ] Que atividade/log eu emito?  (event_log / audit / crm_lead_activities)
[ ] Onde eu apareço na tela?  (timeline/insight — não só no banco)
[ ] Por qual porta se chega até mim?  (entrada em lib/navigation/registry.ts, ou allowlist justificada)
[ ] Qual meu mecanismo anti-morte?  (próximo passo garantido, ou N/A justificado)
[ ] Onde se CONFIGURA o que eu uso?  (tela de ver + tela de mudar; e o que aparece se faltar)
[ ] Qual a continuidade IA↔humano?  (payload de handoff nas duas direções, se aplicável)
[ ] Qual meu LAÇO DE RETORNO?  (o que muda no sistema quando eu erro — invariante 7)
[ ] Atualizei o mapa vivo?  (docs/architecture/*.json — a FONTE; sem re-render, ver o aviso abaixo)
```

**How to respond poorly, and it's the standard:** answering what the piece *could* do. The valid answer **names the concrete artifact** — the actual consumer, the actual screen, the actual log. "It will appear on the dashboard" is not an answer.

A feature that answers "none" to *who I feed* or *where I appear on screen* is an island. Unmerge before merging, or explicitly record why it is a legitimate exception.

> **Why was the door question added (2026-08-03).** Having a screen and being reachable are different things, and the checklist only covered the first. Navigation audit found **seven screens reachable only from within the section itself** (Knowledge, Credentials, Usage, Cases, Alerts — only as a tab within `/app/ai/*`) and **two without any link in the app** (`/app/integrations/nuvemshop`, `/app/ai/proposals`). They had all passed the gate answering “I have a screen”. A feature without a port is an island reachable only by those who already know the URL — which is nobody, in a self-host product.

### Navigation rules that the doctrine now demands

- **Every destination declares its group** at `lib/navigation/registry.ts`. No group, no merge.
- **Configuration and observability are different groups.** Designing how the system works (Agents, Routers) is not the same activity as looking at the system working (AI Evolution, Performance) — and anyone looking for one is not looking for the other.
- **Hub from 5 screens.** Below that, the entire group fits in the sidebar; a 3-item hub is just one more click to get to where you already were.
- **Sidebar carries daily use; the hub loads the inventory.** When in doubt, `sidebar: false` — the hub and ⌘K already guarantee discovery.
- **Changing the navigation location does not require changing the URL.** Route is only renamed when the path lies about the content, and each rename costs a permanent redirect.

---

## The live map is part of the system

Doctrine is only navigable and monitorable if materialized visually. Two artifacts keep the system readable:

- **archify** (`docs/architecture/`) — curated system, agent shift, and flywheel diagrams. **Source of truth = the `.json`, and it is only them that moves.** A new piece enters the map **with ≥2 edges** before the merge, and `tests/unit/architecture-maps.test.ts` checks the internal coherence of all of them.

  > ⚠️ **DO NOT "re-render with archify".** This line told you to do this and the instruction was false: measured with archify 2.11.0, **only `agent-turn.workflow.json` is valid**. The `*.architecture.json` are rejected in both ways — the `node.type` we use are outside the enum, several `col` exceed 5, and the `dot` on the cards too. Anyone who followed the instruction would receive a schema error and conclude that they messed up something. Detail measured in [`../architecture/README.md`](../architecture/README.md).
- **graphify** (`graphify-out/`) — deterministic graph of the entire repo (nodes, communities, edges). Use `graphify query "<pergunta>"` to find islands and orient yourself before reading sources.

Regra: **architectural change does not close without the map reflecting it.** The outdated diagram is an island of information — it violates invariant 3.

---

## Current status — what is already alive (audit 2026-07-24)

First pass anchored in the graph (`graphify`) + `docs/architecture/`. The doctrine is already mostly lived:

**Alive (confirmed in the graph):**
- `event_log` + `lib/event-log/dispatcher.ts` — nothing happens without an event; trigger never does HTTP.
- `lib/audit/index.ts` `audit()` — mutation → `api_audit_log` append-only.
- Attendants with status/load/capacity/times/availability + **Performance per Attendant** (won, lost, conversations, 1st average response).
- **IA as 1st class assignee** (`assignee_kind user|ai`) + Routing Mode — AI→human handoff exists.
- Self-improving flywheel with human gate; `createFollowupTurnHandler` (agent-led follow-up).
- 10 gates before-send with instructive veto back to the model (IA→model continuity). *(This number already said "7" when the chain had 9 — corrected along with the gate entry `internal_vocabulary`, which took it to 10. The live list is `BEFORE_SEND_GATES`, locked by `tests/unit/before-send-chain-shape.test.ts`.)*

**Checked in code (2026-07-24):**
1. ✅ **Timeline of `crm_lead_activities` rendered** — LIVE. `components/inbox/CRMSidePanel.tsx` fetches `crm_lead_activities` and renders as feed in inbox (API `app/api/v1/contacts/[id]/timeline/route.ts`). *Nuance:* the feed lives in the inbox, not on the pipeline card — removing the card would be the next step if the operator works directly from Kanban. (invariant 3)
2. ✅ **AI→human continuity payload** — LIVE. `buildHandoffSummary()` (`lib/agent-engine/agent/human-handoff.ts:252`) sets up a contextual summary (rolling summary + commitments + objections + next action) and goes to the human's inbox, never to the log. (invariant 2)
3. ✅ **Follow-up as lead invariant — DESILED (2026-07-24).** It was partial island: anti-death was strong in *engine* (`schedule-followup.ts`, `followup-turn.ts`, `cron/scheduler.ts`, `edge/crm/session-watchdog.ts`), but invisible to human. Closed with **Risk Radar** (`/app/radar`): screen that aggregates open demands that have cooled down, classified as critical / at risk / in flight (scheduled follow-up = system keeps alive). Edges: **input** = `crm_leads` (open, `last_activity_at`) + `cron_jobs` (scheduled follow-ups); **output** = link → inbox/conversation (human action). Code: `lib/leads/risk-radar.ts` (pure classification + testing), `app/api/v1/leads/at-risk/route.ts`, `app/app/radar/`. Tested on screen (E2E `tests/e2e/risk-radar.spec.ts` green + screenshot). (invariants 4 + 5)

> Line-by-line audit via `graphify` + reading sources. C1 separated with the Risk Radar; C2/C3 were already alive.

---

## Enforcement — how the doctrine perpetuates itself

| Layer | Artifact | Guarantees |
|---|---|---|
| Mindset | Skill `living-system` (`.claude/skills/`) | Inject the checklist into every feature/refactor |
| Session Gate | "Living System Checklist" item in DoD (`CLAUDE.md`) | No task closes without completing the checklist |
| Persistent context | Project memory | Future sessions carry the doctrine |
| Living map | archify + graphify | New part appears with ≥2 edges |
| **CI (mechanical)** | `tests/unit/navigation-completeness.test.ts` | **Screen without port fails the build** |

**Future rung (optional, not built):** mechanical enforcement via CI/hook — e.g.: test that requires every new tenant-aware table to declare its activity log strategy. *Mindset* gates live better in skill+DoD (habit) than in fragile hook (noise). Add only if the doctrine starts to leak into practice.

**Activated on 2026-08-03 — for the door question.** The above condition ("if the doctrine starts to leak into practice") was fulfilled: nine screens without a door, all approved by a habit gate. `navegacao-completude.test.ts` scans `app/app/**/page.tsx` and crosses with the record in both directions — screen without port and destination pointing to non-existent route. The allowlist requires written justification per entry, and a test demands that the justification exists.

The case is instructive about the limit of habit gate: **the test itself found two orphan screens that three manual scans in this session did not find** — including one (`/app/ai/proposals`) that I had declared, with conviction, not to be a screen. Scan by file has no opinion. Where the property to be guaranteed is *enumerable from the repository*, testing wins over habit; where it requires judgment (does the piece make sense? is the log useful?), habit remains the right tool.
