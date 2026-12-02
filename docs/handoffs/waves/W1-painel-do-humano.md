# W1 — The panel for those who configure the agent

**Worktree:** `/Users/rafaelmelgaco/DeskcommCRM-ia360-w1-painel` (branch `feat/ia-360-w1-painel`, base `d25cd1c`)
**Target package:** presentation infrastructure — serves all other waves.

---

## CONTEXTO

Read **first of all**, in this order:

1. `docs/handoffs/BRIEFING-ia-360.md` — the entire contract. It is not optional.
2. `docs/doctrine/sistema-vivo.md` — the law of repo architecture.
3. `HANDOFF-ia-360.md` — the measured baseline and what Wave 0 has already delivered.

The summary of why: DeskcommCRM has an AI agent that knows how to talk but doesn't know how to operate, and the
The human who sets up this agent is the owner of a clinic, a store, a real estate agency — not an engineer. Today
the configuration screen shows `crm_search_contacts` in monospace font, grouped by
"Reading/Writing/Specials", without saying what the ability touches, what it can spoil, nor
how many times it was used.

Wave 0 has already delivered the **data contract**: `lib/mcp/tools/catalogo/` with `rotulo`, `explicacao`,
`oQueToca`, `risco` and `pacotes` filled in the 16 existing tools, plus the mechanical gate in
`tests/unit/catalogo-tools-leigo-friendly.test.ts` (54 testes, verde).

**The screen is missing.** The data exists and no one sees it.

## FUNCTION

You are the owner of the layer that humans see. The other three waves will dump dozens of
new capabilities in the catalog; if the screen is not ready for this, they arrive as a list
unreadable of checkboxes and pillar 2 dies.

## DIRECIONAMENTO

### 1. The route must serve the new fields

`app/api/v1/mcp/tools/route.ts` today assembles the response from `allTools` (the handlers), who
They **don't** load the presentation layer — it lives in `TOOL_CATALOG`. Join the two by `name`.

If a handler has no catalog entry (or vice versa), **fail loud** — don't serve the tool with
empty label. There is already a check of this type in `lib/mcp/tools/index.ts`; follow the same pattern.

Add the fields to the response: `rotulo`, `explicacao`, `o_que_toca`, `risco`, `pacotes`
(snake_case in the wire, as per API convention in `CLAUDE.md`).

### 2. ToolPicker per package

`app/app/ai/agents/[id]/_components/ToolPicker.tsx` — reconstrua.

- **Default path:** the 6 packages from `lib/mcp/tools/pacotes.ts`, each with label, explanation and
capacity count. Linking a package turns on its capabilities.
- **`entraPorPacote()` it is law:** risk capacity `critico` is **never** turned on per package. To connect
"Answer and reply" cannot alone give the agent the right to send a message from WhatsApp
for the customer. It appears highlighted, requiring individual marking.
- **Advanced mode:** a disclosure that reveals the checkbox by capacity, with the form for each one
(label, explanation, what it touches, risk). The `name` technician only appears here.
- **The ceiling of 20 is still valid** (`lib/ai/agents/validation.ts`). With packages it is easy to
burst without realizing it — show the consumption (`13 de 20`) and prevent the passage, explaining why in
Portuguese: more capabilities than that confuse the agent when choosing.

### 3. Observability — pillar 2 is not just configuration

Every tool call is already audited in `api_audit_log` via `lib/mcp/audit.ts` (`auditMcpToolCall`).
This data **does not appear anywhere on the screen**. Invisible log is dead log (invariant 3).

Read this on the agent's page: by capacity, how many times it was used, how many
failed, and the last time. There is `RunsTable`/`RunTrace` in the same folder — decide whether to extend or
creates its own tab, but **each number has to answer "so what?"** (invariant 5): the human looks
and you know what to do — turn off a capability that only fails, or realize that you turned on something that never
is used.

## OBJETIVO

For the owner of a clinic to open the agent configuration, understand in 30 seconds what it does,
Turn on "Answer and Respond" with confidence, and then be able to look and see if it's working.

## RESULTADO ESPERADO

- `pnpm typecheck` clean, `pnpm lint` with no new errors, `pnpm test:unit` green.
- **E2E on screen with Playwright**, logged in as a real user, proving: connecting a package marks the
right capabilities; capacity `critico` is not included per package; advanced mode opens; consumption
from the ceiling appears; Usage dashboard shows actual number. Visual evidence saved.
- Front-end measurements **per tool** (`getBoundingClientRect` / `getComputedStyle`), never
  olho.
- `HANDOFF-ia-360.md` fed with what you delivered, with SHA.
- Atomic commits `feat(ia-360): <slug>`.

**Sabotage before you trust.** Every new test: break the property on purpose, confirm that
reprove, undo. Test that never turned red doesn't prove anything.

## LIMITES

- Don't touch `lib/mcp/tools/catalogo/*` other than **read** — the other waves are writing there.
- Do not rename any tool `name` (wire contract — breaks agent published on VPS).
- Do not touch RBAC or the sending engine.
- Changed? Report to the Maestro what you tried and what you observed. Don't stand still.
