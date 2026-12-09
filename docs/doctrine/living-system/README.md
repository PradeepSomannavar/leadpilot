# Sistema Vivo — Architecture Manual

> A method for building software that **doesn't let anything die inside it**.

This is the manual. The **short and verifiable law** lives in [`../sistema-vivo.md`](../sistema-vivo.md) — it is what the Definition of Done enforces and the IC watches over. The manual exists to answer *why*, and so that the doctrine can be adopted by a system that is not this one.

---

## Who is it for

- **Whoever implements a piece** in this system (or another that adopts the doctrine) and needs to know where it connects. → chapters 2 and 8.
- **Who designs a new system** and wants the method before the code. → chapters 1 to 7, in order.
- **Who wants to understand the reasoning** without the intention of implementing it. → chapter 1, then 3.

---

## The pluggable convention

Each chapter has two parts, always in this order:

| Part | Content | When publishing | When adopting |
|---|---|---|---|
| **Principle** | Universal. It applies to any software that serves people. Does not mention table, file or framework. | This is what comes out. | This is what you read. |
| **Reference application** | How DeskcommCRM materializes the principle. Quote table, file, test. | It is left out, or it is included as a named case study. | You **rewrite** this section for your system. |

The separation is not aesthetic. This is what allows the doctrine to be true in more than one place: a principle that can only be supported by citing `crm_leads` was never a principle, it was a description.

**Writing rule:** if you needed to name a repository artifact for the sentence to make sense, it belongs to the reference Application. If it survives without any proper name, it is Principle.

---

## The chapters

| # | Chapter | Reply |
|---|---|---|
| 1 | [Fundamentals](01-fundamentos.md) | What is a system, and why the behavior is not in the parts |
| 2 | [The law of invariants](02-lei-dos-invariantes.md) | The 7 properties that every piece needs to have |
| 3 | [The measure of purpose](03-medida-do-proposito.md) | How to measure what the system promises, not what is easy to count |
| 4 | [Authority boundary](04-fronteira-de-autoridade.md) | Who decides what between AI, human and system — and where it leaks |
| 5 | [The unit of demand](05-unidade-de-demanda.md) | Why the central object is the problem, not the customer |
| 6 | [System time](06-tempo-do-sistema.md) | Where real time helps, where it destroys |
| 7 | [The project as a system](07-o-projeto-como-sistema.md) | Adoption, contribution and support under the same invariants |
| 8 | [Application](08-aplicacao.md) | The checklist, recipes and gates |

**Suggested order for first reading:** 1 → 2 → 8. Chapters 3 to 7 delve into one invariant each and can be read on demand.

---

## Precedence

When two sources disagree, it applies in this order:

1. **The law** — [`../sistema-vivo.md`](../sistema-vivo.md). It is the text that the DoD charges and the CI verifies.
2. **This manual** — the rationale and extent of the law.
3. **Sister doctrines** — [`../restricao-de-canal.md`](../restricao-de-canal.md), [`../separacao-fala-e-operacao.md`](../separacao-fala-e-operacao.md), which apply the law to a specific axis.

If the manual contradicts the law, the law wins and **the manual is defective** — fix it in the same session. Doctrine that diverges from itself stops being consulted within a week.

---

## Adopt this on another system

The manual was written for traveling. The minimum path:

1. Copy `docs/doctrine/living-system/` and `docs/doctrine/living-system.md`.
2. **Rewrite all "Reference Application"** sections for your system artifacts. As long as they quote DeskcommCRM, the doctrine is decoration.
3. State the purpose of your system in **terminal state**, not in activity (chapter 3). Without this, nothing else works.
4. Choose your demand unit (chapter 5).
5. Turn on **one** mechanical gate on the IC before any other — the cheapest one that actually fails (chapter 8). Gateless doctrine is intention.

From 1 to 5 is half a day's work and is what separates "we have a doctrine" from "the doctrine is valid".

---

## Status

| | |
|---|---|
| **Version** | 1.0 |
| **Criado** | 2026-08-06 |
| **Corresponding law** | [`../sistema-vivo.md`](../sistema-vivo.md) |
| **Operational skill** | `.claude/skills/living-system/SKILL.md` |
| **Reference implementation** | DeskcommCRM |

**By changing the law, this manual becomes outdated.** Chapter 2 is a direct mirror of `../sistema-vivo.md` — changed an invariant there, update it here in the same session, or the two texts start lying about each other.
