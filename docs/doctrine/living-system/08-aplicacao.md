# 8. Application

> How does this become a code decision, and not a document that everyone praises and no one uses.

---

# Principle

## 8.1 O checklist

Please respond **before** declaring a piece finished. Each question is the interrogative form of an invariant.

```
Living System Checklist — <nome da peça>

[ ] 1. Quem me alimenta?          → aresta de entrada; fonte real, confiável
[ ] 2. Quem eu alimento?          → aresta de saída; "ninguém" = ilha
[ ] 3. Que registro eu emito?     → atividade/auditoria/evento
[ ] 4. Onde eu apareço na tela?   → registro só no banco é registro morto
[ ] 5. Por qual porta se chega?   → ter tela ≠ ser alcançável
[ ] 6. Qual meu anti-morte?       → próximo passo garantido, ou justificativa
[ ] 7. Onde se configura?         → ver + mudar + o que aparece se faltar
[ ] 8. Qual a continuidade?       → automação↔humano, nas duas direções
[ ] 9. Qual meu laço de retorno?  → o que muda no sistema quando eu erro
[ ] 10. Atualizei o mapa?         → peça nova entra com ≥2 arestas
```

**How to respond poorly (and this is the default):** respond to what the play *could* do. The valid response names the concrete artifact—the actual consumer, the actual screen, the actual record. "It will appear on the panel" is not an answer; "appears on the lead's timeline, rendered by component X" is.

**When "none" is acceptable:** for questions 6 and 9, with written justification. A pure reading piece has no anti-death, and that's okay — what cannot be is absence passing unnoticed. **Declared debt is not a defect; presumed debt is.**

## 8.2 Recipe — implement a new part

**1. Locate before you create.** Before the first line, figure out who the piece gets from and who it should feed. Half of the islands are born from ignorance of what already exists, not from carelessness.

**2. Write both edges first.** Input and output before internal logic. If you can't name both, the piece doesn't yet have a place in the system — and implementing it now only delays discovery.

**3. Declare the record in the same commit as the mutation.** Record added later is never added. It is the item that disappears most between the intention and the merge.

**4. Take the piece to the screen.** A piece that works and doesn't appear fails without a culprit — worse than not existing, because it consumes confidence.

**5. Give the door.** Record the destination in the navigation. Reachable only by URL is reachable by anyone.

**6. Name the loop.** What changes in the system when this piece hits? And when you make a mistake? If the answer is "nothing," it's a treadmill, and you've just created work that doesn't correct itself.

**7. Update the map.** Architecture that has changed without the map reflecting it is an island of information — invariant 3 itself, applied to documentation.

## 8.3 Recipe — desile an existing part

When you find an island (and you will):

1. **Measure before giving your opinion.** Who's calling? Who reads? Checking by tool, not by memory. The answer usually surprises in both directions.
2. **Find the natural consumer.** There is almost always someone who should be reading it and doesn't know it exists.
3. **Prefer one real edge to two decorative ones.** A connection that changes behavior is worth more than two that only exist in the diagram.
4. **If there is no consumer, the path is to remove.** A live item without a consumer is a debt with the appearance of a resource. Removing is a legitimate and often the right answer.

## 8.4 Mechanical gate or habit gate

The most important decision for the doctrine to survive — and it has a single criterion:

> **Is the property enumerable from the repository?**

| | Mechanical gate (test on IC) | Habit Gate (checklist, review) |
|---|---|---|
| **When** | The property is sweep derivable | Property Requires Judgment |
| **Examples** | Every screen has a port · every destination points to the existing route · the order of the critical chain has not changed | Does this piece make sense? Does this data change any decisions? · Is the summary useful for humans? |
| **Strength** | Don't get tired, don't have an opinion, don't forget | Achieves what no scan can |
| **Weakness** | You only see what can be enumerated | Err on the side of tiredness, haste and overconfidence |

**Where the property is enumerable, the test beats the habit — every time.** It's not a matter of discipline: it's that the file scan has no opinion and is not convinced otherwise.

And it is worth noting the pattern observed in practice: when a mechanical gate is connected to a system that was already running under a habitual gate, it usually finds violations that repeated manual reviews did not find. Manual review agrees with the reviewer’s expectations; scanning does not.

**How to turn on a gate that would be born red:** freeze the existing debt in a list of exceptions — each with a written justification — and make the gate disapprove only what is new. A gate that starts out red is turned off on the first Friday. And the gate travels in the same commit as the fix that turns it green.

## 8.5 Anti-patterns

Signs that the piece is dead or about to die:

| Signal | What does it mean |
|---|---|
| "It's just CRUD for X" | Probably an island. A living X has metrics, logging, an escalation destination and a timeline |
| Mutation without registration issued | Invariant 3. Register or justify |
| Data on the screen that does not change decisions | Invariant 5. Noise competes with what matters |
| Open demand with no next step | Invariant 4. Something will die without anyone seeing it |
| New part missing from diagram | Outdated map is an island of information |
| Escalate by delivering a raw record | Invariant 2. Transferred the cost, not the context |
| Configuration can only be changed in the database | Invariant 6. The mechanism is not operable |
| Automatic decision without feedback | Invariant 7. A treadmill, not a system |
| "We will measure later" | Never. The instrumentation disappears between the intention and the merge |

## 8.6 Adopt this in a new system

Minimum order. From 1 to 5 is half a day, and that's what separates having doctrine from the doctrine being valid.

**1. State the purpose in a terminal state.** Not in activity (chapter 3.2). Nothing else works without this — the index has no target and the metrics benefit from being easy to collect.

**2. Choose the unit of demand.** What is a "thing to resolve" in your domain (chapter 5). It will be the denominator of everything.

**3. Name the boundary of authority.** Who executes, who judges, who governs (chapter 4). Write down what automation **never** decides on its own.

**4. Connect a mechanical gate.** Just one — the cheapest that actually fails. Gateless doctrine is intention.

**5. Write the efficiency/damage pair.** For each metric that already exists, the counter-metric that reports its cost (chapter 3.3). It is the cheapest intervention in the manual.

After that, the 8.1 checklist on every new part.

## 8.7 How the doctrine itself fails

Doctrine dies in three ways, and it is worth recognizing them early:

**Inflation.** The list of invariants grows until no one can answer them all, and then no one answers any. Defense: the chapter 2 admission test — can you check it? Is the violation a defect? If not, go to code doctrine.

**Divergence.** The text says one thing, the system does another, and both move on. This is worse than absent doctrine: it produces a wrong decision with confidence, taken by those who read the text as law. Defense: when the correct behavior differs from the text, **correct the text in the same session**.

**Ceremony.** The checklist is answered automatically, with answers that do not name anything. Defense: demand concrete artifact in every answer, and treat "none" as a legitimate answer when justified — because it is the permission to say "none" that prevents the invention of pretty answers.

---

# Reference application — DeskcommCRM

**Where the checklist is charged:** item "Living System Checklist" from Definition of Done (`CLAUDE.md`) and the skill `living-system` (`.claude/skills/living-system/SKILL.md`), which injects it into every implementation session.

**Mechanical gates connected:**

| Gate | Enumerable property that it holds |
|---|---|
| Navigation completeness | Every screen has a door; every destination points to existing route |
| Shipping chain shape | Order, size, version and uniqueness of critical gates |
| Isolation between organizations | No data leaks between tenants |

**Guidance tools before implementing:** the deterministic repository graph (`graphify-out/`) to find out who the part receives from and who it should feed; the curated diagrams (`docs/architecture/`) as a living map, whose source of truth is the data files, not the images.

**Sister doctrines that are not replaced by this one:** that of schema and migrations (`CLAUDE.md`), that of channel restriction (`../restricao-de-canal.md`) and that of separation between speech and operation (`../separacao-fala-e-operacao.md`). This manual is about **connectivity and life**; the others deal with correction in specific axes. Rotate them both.
