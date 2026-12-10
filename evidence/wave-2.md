# Wave 2 — the card slot in 3 lanes, constant height · 2026-07-24

Evidence produced by **@QAVivo** via `tests/capture-wave-2.ts` (own browser,
viewport 1440×900, dev server 3020). Navigation **100% per click**.

## Against which code

| | |
|---|---|
| `HEAD` in capture | `e9c50d2` — *fix(crm-vivo): Radar now names the agent owner and uses the stage window* |
| Wave chain | `e9c50d2` → `769b7f2` (one clock per card) → `bad6f70` (the slot) → `e2ed…` (Wave 1) |
| **production tree** | **clean** — only `tests/`, `evidence/`, `seed-e2e-kanban.ts`, `BRIEFING`, `HANDOFF` outside the commit |

Measurement on **stopped** code, as agreed: the verdict is on the commit, not on
flight work.

## The wave number

**The 38px variation became ZERO.**

| | Wave 0 (before) | Wave 2 (after) |
|---|---|---|
| Measured Cards | 10 | **12** |
| Different heights | **5** (116, 119, 143, 145, 154) | **1** |
| Height | 116→154px | **144px, all** |
| Variation | **38px** | **0px** |

`Set(alturas).size === 1` — the criterion, met without margin.

## Score

| # | Verification | Result |
|---|---|---|
| gate altura | `Set(alturas).size === 1` em 12 cards | **PASS** — 144px |
| gate elements | Law B: maximum 5 elements | **PASS** — max. observed 5 |
| scenario 7 | title of 123 chars + null value + 8 tags do not break | **PASS** — all 144×302px |
| ax | zero violation *serious*/*critical* | **PASS** — `nested-interactive` **ZERO** (was 11 knots) |
| radar 1 | critical counter drops from 40 to 39 | **PASS** — 39 |
| radar 2 | "Carlos" leaves the radar (30h in a 96h window) | **PASS** — absent |
| radar 3 | owner named agent, not “Ownerless” | **PASS** — `Agente: Lia — AgendaPlus` |
| regression | `kanban-owner-filter` · `rbac-roles` · `risk-radar` | **PASS** — build exit 0, e2e exit 0, **7/7** |

**8 checks, 8 PASS, 0 FAIL.** No item was left unnamed.

## What the screen shows now — metro test, honest

`wave-2-board-depois.png` · `wave-2-antes-depois.png` (side by side, scenario 8)

- **Who owns it: yes.** The human disk has become **solid** — the distinction no longer depends
from the edge. Human = disk full; agent = hollow circle with ring. The caveat I made in
Wave 1 is **paid**.
- **Whoever asks for attention: NOW YES.** It's the line I've been keeping red since
Wave 0. `Sem resposta há 6 dias`, `há 20 dias`, `há 8 dias` in amber, with the border
left of the card in the same color. At one meter, the cards that scream are exactly the ones that
  deveriam gritar.
- **Tags have been removed from the card.** The 6px point of the canonical tag before the title remains — the
exception that §5 allows. No tag pills, no `+5`.
- **Null value became `—`.** Explicit absence, not blank line: preserves height and
does not become `R$ 0` nor `NaN`.
- **One clock per card.** Where the slot has already counted silence (`Sem resposta há 6 dias`), the
footer silences the number and just says `em Proposta enviada`. Where there is no silence to tell, the
footer counts time (`8h em Proposta enviada`). The same number does not appear twice.

## Fragility of the evidence itself (found on my tooling)

`evidence/wave-0-board-before.png` is **historical artifact**: it is the only image on the board
before the slot. `tests/capture-wave-0.ts` **overwrites this file** with each execution —
running it today would destroy the "before" silently, and scenario 8 would lose the left half.

It's not a hypothesis: the script writes with the same name, without checking. It is registered as a risk;
the correction (protecting the file or versioning the name) is the decision of the director.
