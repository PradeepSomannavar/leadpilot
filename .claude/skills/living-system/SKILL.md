---
name: living-system
description: 'Living System architecture doctrine — the method for building software where nothing dies from lack of response, resolution, or visibility. ALWAYS use when implementing, designing, or refactoring ANY part of a system that serves people (lead, agent, attendant, follow-up, conversation, pipeline, handoff, request, case, metric, dashboard, log, screen, worker, route, table). Applies the 7 invariants — nothing is an island, AI↔human continuity in both directions, universal and visible logging, no request without a next step, information with purpose, configuration with a surface, every loop closes — plus the time rule (observe in real time, act at the human pace). Triggers on any task that adds or changes behavior, data, a route, a component, a worker, or a metric. Source: docs/doctrine/living-system.md (law) and docs/doctrine/living-system/ (manual).'
---

# Living System — architecture gate

This skill is the **operational gate**. The law is in `docs/doctrine/living-system.md`; the full rationale is in the manual `docs/doctrine/living-system/`.

> **Portability:** sections 1 to 6 are universal — they apply to any system that adopts the doctrine. Section 7 (*Binding*) is what changes from repository to repository. When taking this skill to another system, **rewrite only section 7**.

---

## 1. The principle in one sentence

The system is responsible for the **entire timeline of each request** — someone interested or someone with a problem — through to resolution or the closure declared by the person themselves.

Nothing dies from lack of response, from lack of resolution, or because nobody saw it. Every part is an octopus: it receives and distributes.

---

## 2. The checklist — answer it BEFORE declaring done

```
Living System Checklist — <nome da peça>

[ ] 1. Quem me alimenta?          → aresta de entrada; fonte real e confiável
[ ] 2. Quem eu alimento?          → aresta de saída; "ninguém" = ilha
[ ] 3. Que registro eu emito?     → atividade / auditoria / evento
[ ] 4. Onde eu apareço na tela?   → registro só no banco é registro morto
[ ] 5. Por qual porta se chega?   → ter tela ≠ ser alcançável
[ ] 6. Qual meu anti-morte?       → próximo passo garantido, ou justificativa
[ ] 7. Onde se configura?         → ver + mudar + o que aparece se faltar
[ ] 8. Qual a continuidade?       → IA↔humano, nas DUAS direções
[ ] 9. Qual meu laço de retorno?  → o que muda no sistema quando eu erro
[ ] 10. Atualizei o mapa?         → peça nova entra com ≥2 arestas
```

**What a bad answer looks like, and it is the default:** answering what the part *could* do. A valid answer **names the concrete artifact** — the real consumer, the real screen, the real log. *"It will show on the dashboard"* is not an answer; *"it appears in the lead timeline, rendered by `<componente>`"* is.

**"None" is acceptable** on questions 6 and 9, **with a written justification**. A read-only part has no anti-death. Declared debt is not a defect; presumed debt is.

---

## 3. The 7 invariants

| # | Invariant | Typical violation |
|---|---|---|
| 1 | **Nothing is an island** — ≥1 inbound edge and ≥1 outbound edge | CRUD disguised as a feature |
| 2 | **Continuity in both directions** — AI→human delivers ready context; human→AI leaves structured input | Handoff that delivers a raw conversation: it transferred cost, not context |
| 3 | **Universal and visible logging** — emits activity AND appears on the screen | Log only in the database: nobody reads it, it changes no decision |
| 4 | **No request without a next step** — follow-up is the anti-death | Silence treated as neutral. It is not: it is the most common and most invisible loss |
| 5 | **Information with purpose** — every data point answers "so what?" | Vanity dashboard: numbers that rise and change nothing |
| 6 | **Configuration has a surface** — see + change + visible failure | Invisible mechanism that works; when it fails, it fails with no culprit |
| 7 | **Every loop closes** — an automatic decision has a return that changes future decisions | Conveyor belt: 1–6 satisfied and the system learns nothing |

**Number 7 is the easiest to lose.** Number 1 guarantees a *path*; number 7 guarantees a *cycle*. The question that exposes it: **when the system errs, what changes in it?** If the answer is "it stays in the log", the log is dead stock.

---

## 4. The time rule

> **Observation in real time. Action at the pace appropriate to the human on the other side.**

- **Observing** in real time is the human's right: dashboard, inbox, queue, failure, live conversation. Delayed information makes the anti-death (invariant 4) arrive late too.
- **Acting** in real time is usually wrong. The more irreversible the effect, the longer the interval between deciding and consummating. **Sending a message to a person is irreversible** and is never an ordinary operation.
- **Interruptibility:** the system must never be faster than the human can interrupt.

Never write "all in real time" in a spec. Say *who observes* and *what acts*.

---

## 5. Recipes

### Implementing a new part

1. **Locate before creating** — find out who it receives from and whom it should feed. Half of all islands are born from not knowing what already exists.
2. **Write the two edges first** — before the internal logic. If you cannot name both, the part has no place in the system yet.
3. **Log in the same commit as the mutation** — a log added later is never added.
4. **Carry it to the screen** — a part that works and does not appear fails with no culprit.
5. **Provide the door** — register the destination in navigation.
6. **Name the loop** — what changes when it is right? and when it errs?
7. **Update the map** — architecture without a map is an information island.

### De-islanding an existing part

1. **Measure before opining** — who calls it, who reads it. By tool, not by memory.
2. **Find the natural consumer** — almost always someone already exists who should read it.
3. **One real edge is worth more than two decorative ones.**
4. **With no consumer, the path is removal.** A part with no consumer is debt that looks like a feature.

---

## 6. Red flags — stop and reconnect

| Signal | Invariant violated |
|---|---|
| "It's just CRUD for X" | 1 — a living X has metrics, logs, a handoff destination, a timeline |
| Mutation without an emitted activity | 3 |
| Data on the screen that changes no decision | 5 — noise competes with what mattered |
| Open request without a next step | 4 — something will die with nobody seeing it |
| New part outside the diagram | 3, applied to documentation |
| Handoff delivers a raw conversation | 2 |
| Configuration changeable only in the database | 6 |
| Automatic decision with no return signal | 7 |
| "We'll measure later" | Never. Instrumentation disappears between the intent and the merge |
| Efficiency metric without a damage counter-metric | 5 — the system will optimize against itself |

---

## 7. Binding — DeskcommCRM

> Rewrite **only this section** when taking the skill to another system.

| Checklist question | In this repo |
|---|---|
| What record do I emit? | `event_log` (side effects) · `audit()` from `lib/audit/` → `api_audit_log` · `crm_lead_activities` (lead timeline) |
| Where do I appear on the screen? | Timeline in the inbox · Radar de Risco (`/app/radar`) · dashboards in `app/app/` |
| Through which door is it reached? | `lib/navigation/registry.ts` — or an allowlist **with a written justification** in `tests/unit/navigation-completeness.test.ts` |
| What is my anti-death? | Follow-up engine (`lib/followup/`, `lib/agent-engine/cron/`) + Radar de Risco |
| What is the AI↔human continuity? | `buildHandoffSummary()` in `lib/agent-engine/agent/human-handoff.ts` |
| Did I update the map? | `docs/architecture/*.json` (source of truth). **No re-render:** archify 2.11.0 refuses the `architecture` format — see `docs/architecture/README.md` |

**Guidance before implementing:** run `graphify query "<pergunta>"` over `graphify-out/` to discover who the part receives from and whom it should feed — it avoids creating an island out of ignorance of what already exists.

**Mechanical gates wired in:** navigation completeness (`tests/unit/navigation-completeness.test.ts`) · send-chain shape (`tests/unit/before-send-chain-shape.test.ts`) · isolation between organizations (`tests/invariants/`).

**It does not replace other doctrines — run them together:**

- Schema, RLS, migrations, DIRC → `CLAUDE.md` and the `tomik-db-doctrine` skill
- External channels → `docs/doctrine/channel-restriction.md`
- Speech × operation → `docs/doctrine/separacao-utterance-and-operations.md`

This skill covers **connectivity and life**; the others cover correctness on specific axes.

**Definition of Done:** the "Living System Checklist" item in `CLAUDE.md` is this same checklist. The task does not close without it.

---

## When to read the manual

The skill is enough for most implementations. Go to the manual (`docs/doctrine/living-system/`) when:

| Situation | Chapter |
|---|---|
| You need the rationale to convince someone (or yourself) | `01-fundamentos.md` |
| You are creating or reviewing an invariant | `02-lei-dos-invariantes.md` |
| You are going to define a metric, dashboard, or goal | `03-medida-do-proposito.md` |
| You are touching handoff, escalation, permission, or AI authority | `04-fronteira-de-autoridade.md` |
| You are touching lead, case, conversation, or request modeling | `05-unidade-de-demanda.md` |
| You are deciding about real time, throttle, delay, or scheduling | `06-tempo-do-sistema.md` |
| You are dealing with adoption, contribution, telemetry, or sponsorship | `07-o-projeto-como-sistema.md` |
| You are going to wire a gate or adopt the doctrine in a new system | `08-aplicacao.md` |
