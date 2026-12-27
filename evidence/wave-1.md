# Wave 1 — CORE 1 · AI owns the business · 2026-07-24

Evidence produced by **@QAVivo** via `tests/capture-wave-1.ts` (own browser,
viewport 1440×900, dev server 3020). Navigation **100% per click**; every assignment was
made through the card menu, as a user would do.

**Final round — result: 11 PASS / 1 FAIL out of 12 items. The failure, named:**

- **`5` — `axe-core: nested-interactive`.** Expected 0 *serious* violations; obtained 11
  us. **Inherited from `main`**, proved by git; accepted as debt payable in Wave 2.

The item **`2.2` (tab separating agents from humans) closed GREEN** — 0 tabs
between the last human and the first agent, after refactoring the selector to single list.

### Against what code did these captures run?

| | |
|---|---|
| `HEAD` in capture | `c38cbe7` — *refactor(crm-vivo): responsible selector in a single list, with the card's avatar* |
| Chain | `c38cbe7` → `c7ce4ec` (helper `resolveOwnerPatch`) → `b247537` (CORE 1) → `3b4c193` (base) |
| Helper included? | `git merge-base --is-ancestor c7ce4ec HEAD` → **yes** |
| Working tree | `FilterBar.tsx`, `owner-patch.ts`, `_handler.ts` **clean** — capture equates to commit, not an intermediate disk state |

The refactor **didn't** make the ax worse: `nested-interactive` continued with **11 nodes before and 11 after**.
If `OwnerBadge` inside `DropdownMenuItem` had created nested interactive, the
count would have gone up. It didn't go up.

### Statement: an assertion was changed in this same round

Changing a test and seeing it turn green in the same execution cannot go unnoticed.

- **What changed:** the detection of item 2.2 identified human by **exact** text
  (`^E2E Admin$`). With the selector in a single list, each item starts to render the
  `OwnerBadge` next to the name — the text became `EAE2E Admin`. With the old rule, none
  human would be found and 2.2 would give *"couldn't measure"*: **red by mistake**,
  blaming the author for a hit.
- **What has NOT changed:** the criteria. Continued *"count the `[role=separator]` **between** the
  last human and first agent, in DOM order, and require **zero**"*. The repair was
  in the locator that feeds the criterion, not in the criterion.

The **4 scenarios from §7 passed**, plus the two tooltip cases and avatar parity.

> Scoreboard always attached to the missing item. Counting without the fault name is where it fails
> some — regent's rule, adopted.

### Item 2.2 was born from a weakness in this test file itself

The original assertion of scenario 2 was: *"there is a human item **and** there is an agent item in the
same menu"*. A `DropdownMenuSeparator` segregating the agents would **pass** through it — or
In other words, the test would stamp exactly what the conductor failed twice in the manual review.

Item 2.2 cycles through the menu in **DOM order**, finds the last human and the first
agent, and count the `[role="separator"]` **among** them. Zero = real same list.

Manual disapproval became **automatic gate**: when the separator exits, the item turns green
alone; if someone reintroduces it in three months, he will fail without depending on anyone
remember.

## §7 Scenarios

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Seed owner-agent **with** published version | **PASS** — `vazadoComAnel=true`, tooltip `Lia — AgendaPlus · v24`, no emoji, no "AI" badge | `wave-1-scenario-1-agent-with-version.png` |
| 1.2 | Owner-agent **no** published version — border requested by the conductor | **PASS** — tooltip `Bot Padrão E2E`, **no ` · v` hanging**, no `undefined`/`null`/`NaN` | `wave-1-scenario-1-agent-without-version.png` |
| 1.3 | Agent is **peer** to human (§5): same size and weight | **PASS** — agent `24×24 peso 600` **==** human `24×24 peso 600` | measured via `getBoundingClientRect` + `getComputedStyle` |
| 1.1 | Assign agent **via UI** | **PASS** — card becomes hollow with ring, correct tooltip | `wave-1-scenario-1-card-agent.png` |
| 2 | "Responsible" filter lists agents **alongside** humans | **PASS** — menu: `Todos · Sem responsável · Eu · E2E Admin · E2E Agent · Lia — AgendaPlus v24` | `wave-1-scenario-2-filter-open.png` |
| 2.1 | Filtering by `Lia — AgendaPlus` returns **only** her leads | **PASS** — Rogério (Lia) visible; **Caio (another agent) disappeared**; human lead disappeared | `wave-1-scenario-2-filtered-by-agent.png` |
| 3 | Transfer **agent→human**, persists after reload | **PASS** — after `reload()`: `preenchido=true`, `aria="Responsável: E2E Manager"` | `wave-1-scenario-3-owner-human.png` |
| 3.1 | Transfer **human→agent**, persists after reload | **PASS** — after `reload()`: `vazadoComAnel=true`, tooltip `Lia — AgendaPlus · v24` | `wave-1-scenario-3-owner-agent.png` |
| 4 | `viewer` **cannot** reassign | **PASS** — the action button **does not even exist** for the viewer | `wave-1-scenario-4-viewer.png` |
| 6 | Fixture returned to "No responsible" **by UI itself** | **PASS** | — |

> Scenario 2.1 discriminates **between agents**, not just agent-vs-human: filter by Lia
> hides the lead from `Bot Padrão E2E`. Filter that only separated "AI" from "human" would pass
> in a looser test and it would be wrong.

## Two MY instrumentation defects, fixed along the way

Neither was from the product — but both would produce misleading results:

1. **`getByRole("heading")` stopped resolving.** The card is `role="button"` (drag handle of the
   dnd) and, by the ARIA rule of *presentational children*, the `<h3>` inside **loses** the
   heading paper once the dnd moisturizes. The locator worked by **running**:
   resolved before hydration. Swapped for anchoring in container `[data-rfd-draggable-id]`.
2. **`networkidle` wasn't enough.** The board assembles the cards later; the script came to see
   **0 cards** and it would report an empty board. Swapped for deterministic waiting for the first
   card — never use a fixed `sleep`, which only turns the error into an intermittency.

## axe-core — the only flaw, and why it's not from Wave 1

`serious: nested-interactive` — 11 nodes, one per card.

The accused node is the **dragable container** itself: `div[role="button"]` of the
`@hello-pangea/dnd` containing the button `Ações do lead`. Interactive control within
interactive control.

**Proof that it is inherited, not introduced:**

1. `git cat-file -e origin/main:components/kanban/KanbanCardActions.tsx` → the file **already
   existed** at the base;
2. `git show origin/main:components/kanban/KanbanCard.tsx` → `dragHandleProps`
   (`role="button"`) and the `<KanbanCardActions>` inside him **already lived** together at `main`;
3. `git diff origin/main -- components/kanban/KanbanCard.tsx | grep -E '^[+-].*(button|onClick|role=|tabIndex)'` →
   **no lines**. Wave 1 did not add a single interactive element to the card.

Therefore, the criterion in §7 ("ax without **new** violation") is **fulfilled**.

**But it's a real debt, not an excuse:** for those who navigate via keyboard, each card is a button
full of buttons. Wave 2 rebuilds the card — that's where it pays for itself, for free.

## Metro test — honest

Looking at `wave-1-board-with-agent.png` from one meter:

- **Owner: now it works.** Circle **hollowed with ring** (agent) against **filled disc**
(human), same diameter and same position. The distinction is **geometric**, so
  remains usable with color blindness. No emoji, no colored badge, no gradient — §5
was strictly followed.
- **Caveat:** the human disk has low contrast (light green on white). One meter away
both read as "light circle"; what separates is the **border**, not the padding.
It works, but it's the most fragile reading of the card. It's worth toughening up in Wave 2.
- **Whoever asks for attention: still doesn't give it.** "Bruno Tavares" (150h stopped) and
"Helena Marques" (480h stopped and without an owner) remains identical to the healthy ones. Unchanged
in relation to Wave 0 — it is the hole that Wave 2 and CORE 5 close.

## Correction of a finding of mine that was WRONG

In the first round I registered that two leads (`Rogério Paiva`, `Caio Ribeiro`) were
with owner-agent by **fixture derivative**, coming from manual testing.

**Estava errado, nas duas pontas:**

1. Agent-owners are **intentional seed** — ruler extended `scripts/seed-crm-live.ts`
with the Wave 1 block, resolving the agent **by name** (not by uuid, to survive
to a clone).
2. That seed **already writes the trio** `owner_kind` / `owner_user_id` / `owner_agent_id` on
same UPDATE (lines 332-333) **and already checks the `error`** of the response (lines 353-354).

I had read the previous version of the file. Wrong conclusion, registered and undone.

**What of the find SURVIVES:** `scripts/seed-e2e-kanban.ts` continues without checking `error`
from the UPDATE (lines 58-62) — and it was this, not the other, that caused the red in the baseline
from Wave 0. This fix still stands.
