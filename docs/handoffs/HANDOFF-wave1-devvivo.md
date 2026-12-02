# Waves 1 and 2 — DevVivo · 2026-07-24

> Wave 1 (CORE 1 — AI owns the business) below; **Wave 2 (the slot) at the end of the file.**

# Wave 1 — CORE 1: AI owns the business · 2026-07-24 · implementation completed

> Block from **@DevVivo** to `HANDOFF-crm-vivo.md` (who writes the official handoff is the
> orchestrator — §10). Official visual proof of scenarios 1-4: **@QAVivo**.

## What came in

**Schema (the 3 artifacts, required together)**
- `supabase/migrations/20260725000000_0070_crm_lead_owner_kind.sql` — `crm_leads.owner_kind ('user'|'ai')` + `owner_agent_id uuid references ai_agents(id) on delete set null`, in the 0032 pattern: backfill **before** the constraint, CHECK `crm_leads_owner_kind_coherence` in the form of an implication (drop+add, re-applicable), partial index `idx_crm_leads_owner_agent`.
- `supabase/baseline.sql` — idempotent appendage `-- ---- crm_leads owner_kind/owner_agent_id (migration 0070) ----`.
- `supabase/migrations/MANIFEST.md` — line of 0070. Numbering checked with `git ls-tree` in **all** branches (0068/0069 taken by `feat/harness-*`).
- `fn_emit_event_on_lead_change()` re-seated (`create or replace`, 0043 body + agent branch): `lead.assigned` starts firing when `owner_agent_id` changes, with `from_agent_id`/`to_agent_id`/`owner_kind`.

**Code**
- `lib/types/leads.ts` — `OwnerKind` + `owner_kind`/`owner_agent_id` at `Lead`.
- `lib/database.types.ts` — columns in Row/Insert/Update + FK `crm_leads_owner_agent_id_fkey → ai_agents`.
- `lib/schemas/leads.ts` — `owner_agent_id` at `updateLeadSchema`. **`owner_kind` is not accepted from the client.**
- `app/api/v1/leads/_handler.ts` — `updateLeadHandler` derives `owner_kind`, resets the other owner (exclusivity), 422 if both come, and validates that the agent is **from the same org** (FK guarantees existence, not tenancy).
- `app/api/v1/ai/agents/assignable/route.ts` *(new)* — assignable agents, role `agent`+, RLS-scoped. Returns `is_active` and the **read-resolved published version**.
- `hooks/kanban/useAssignableAgents.ts` *(new)*.
- `lib/kanban/owner.ts` + `owner.test.ts` *(new)* — `resolveLeadOwner()`, pure and unique function of "who owns it".
- `components/kanban/OwnerBadge.tsx` + test — agent = hollow circle with ring, initials in mono, **same 24px and same weight** as the human; label/tooltip `Nome · vN`.
- `KanbanCard` / `StageColumn` / `KanbanBoard` — pass the resolved owner.
- `KanbanCardActions` — transfer human↔agent; submenu only for those who can write (`usePermission("pipeline.move_card")`).
- `lib/kanban/filters.ts` + `FilterBar` — `LeadFilters.ownerUserId` → `owner`, accepting `agent:<uuid>`; agents on the **same** list as humans; "No guardian" now requires absence of **both** owners.

## Living System Checklist (the 7 answers)

1. **Who feeds me:** `PATCH /api/v1/leads/[id]` (session cookie; JWT org, never body) and, in the next waves, the agent himself when taking over the business. The owner name/version comes from `ai_agents`/`ai_agent_versions` by join on read.
2. **Who do I feed:** `event_log` (`lead.assigned` with `to_agent_id`), the board (`GET /api/v1/pipelines/[id]/board`), the responsible filter and the partial index that serves the metrics per agent. Wave 3 hangs the timeline on that same event.
3. **Log that I emit:** `event_log` via trigger + `api_audit_log` via `audit({action:"lead.updated"})` with `fields`.
4. **Where I appear on the screen:** on the card (avatar + name + tooltip `Nome · vN`), in the "Responsible" selector and in the transfer menu. Proven in screenshot.
5. **Anti-death:** the agent owner is what allows Wave 5 to charge the next action of a business that no human is looking at — today, a bot lead is left without an owner and no one is charged. In this wave the mechanism is still that of the human (the lead is never without a coherent `owner_kind`; the constraint prevents an ambiguous state).
6. **Continuity AI↔human:** transfer agent→human and human→agent through the same menu, with the event `lead.assigned` loading **from who to who** — the next owner knows that there was an exchange. The contextual summary (what the agent already knew) enters in Wave 3, when the timeline exists.
7. **Live map:** *not applicable in this base* — `docs/architecture/` in this branch there is only `agent-turn.workflow.json`/`.html`; the system map (`deskcomm-system.architecture.json`) **does not exist in `origin/main`**, it is a file not yet committed to the `feat/operacao-visivel` branch. There is nothing to re-render here. When the two meet, the pieces to add are listed below.

## Visual verification (proof from @DevVivo; the official one is from @QAVivo)

Own instance of Playwright (browser MCP was with QA), dev server for delivery on **3020**, real login as `e2e-manager`, all through the UI.

| # | Scenario | Result | Evidence |
|---|---|---|---|
| A | Assign lead to agent via card menu | Card goes from "No responsible" to `LA · Lia — AgendaPlus` | `wave-1-devvivo-dono-agente.png`, `wave-1-devvivo-card-agente.png` |
| B | Agent is human’s equal | avatar **24×24px** (same as human), `font-family: IBM Plex Mono`, `background: rgba(0,0,0,0)` (hollow), `border 1px` + ring; no emoji, no "AI" badge | measured by `getComputedStyle`, not by eye |
| C | Tooltip name · version | `Lia — AgendaPlus · v24` (version **published today**, resolved by join) | test log |
| D | Transfer back | Returns to "No responsible" and persists | `wave-1-devvivo-revertido.png` |
| E | Entire board | Humans (`EM`, `EA` filled) and agents (`LA`, `BE` hollow) side by side | `wave-1-devvivo-dono-agente.png` |

Screenshots at `/private/tmp/claude-501/-Users-rafaelmelgaco-DeskcommCRM/9579c957-fb23-4342-9df1-c208137c2c03/scratchpad/` (I didn't write it at `evidence/`, which is from QA — copy there if you want to reference it in the official handoff).

Qualidade: `pnpm typecheck` **0**, `pnpm lint` **0 errors** (151 pre-existing warnings from the repo), `npm run test:unit` **807/807** (113 files), including 16 new/updated tests from `OwnerBadge` and `resolveLeadOwner`. Exit codes read **without** `| tail`.

## Bugs found

| Symptom | Root cause | Correction | Re-tested |
|---|---|---|---|
| Card with agent owner appeared as `?` + generic label "Agent" (lead from Caio Ribeiro) | The route `assignable` filtered `is_active=true`. It serves **two** purposes that I treated as one: *destination* list (picker) and *name resolution* dictionary (display) | **1st attempt (mine, replaced):** relax the filter for route `assignable` and return `is_active`. **Final correction (orchestrator's decision):** see below | Yes — but the 1st fix has been rolled back |

### Definite fix — display data travels with the lead

**Record before messing.** The orchestrator found the same symptom independently and vetoed the
my correction with reason: relaxing the `assignable` filter fixes the symptom **in the wrong place** —
the route is a *picker*, and her filters are right. My version still left the agent
**archived** anonymous (I had registered this as an accepted debt; he didn't accept it, and that's right:
"a piece that loses its owner's identity is a piece that dies without anyone seeing it").

Decision implemented:
- `GET /api/v1/pipelines/[id]/board` starts returning, for each lead with an agent owner, the **name and
  published version** — join server-side at `ai_agents`/`ai_agent_versions` **without** filter
  `is_active`/`archived_at`, with `organization_id` explicitly filtered (from the pipeline org
  validated by RLS, never from the body).
- `GET /api/v1/ai/agents/assignable` **returns to picker state**: `is_active = true` and
  `archived_at is null`. The `is_active` field leaves the payload and the local filters in the UI leave it with it.
- `resolveLeadOwner` stops depending on a map of agents: reads the direct owner of the lead. The chain
  `KanbanBoard → StageColumn` loses prop `agentsById`.
- Preserved regression fix: the seed's **inactive** agent lead remains as it is (I didn't change the
  seed) and the `lead de agente inativo continua exibindo nome` test fixes the behavior.

### Propagation gaps — three owner writers outside the rule (orchestrator finding)

**Register before moving.** PATCH was right, but he wasn't the only one writing owner:

| # | Writer | Defect | Effect |
|---|---|---|---|
| 1 | `createLeadHandler` (`_handler.ts`) | INSERT writes `owner_user_id` and does not write `owner_kind`/`owner_agent_id` | Lead is born **with owner and without `owner_kind`** — CHECK accepts (3rd branch), so it is **silent drift**: filter and metrics by `owner_kind` do not see the lead |
| 2 | `bulk` `case "assign"` | patch only with `owner_user_id` + `assigned_at` | (a) assign human en masse to agent owner lead → **23514 drops entire batch**; (b) no previous owner → same drift as gap 1, in batch |
| 3 | MCP (`lib/mcp/tools/leads.ts`) | `crm_create_lead` inherits gap 1 | **AI corrupting the ownership record itself** — it is the surface through which the agent touches the CRM |

Fix: **a pure shared helper**, `resolveOwnerPatch()` in `lib/leads/owner-patch.ts`, which
always returns the coherent trio `{owner_user_id, owner_agent_id, owner_kind}` or refuses "two owners".
Create, patch, bulk and MCP go through it. Store in the shared function, not in each caller — that's the
the only one that covers the writer who has not yet been written.

Verified in reading: `crm_update_lead` (MCP) **does not** mount its own patch, calls the
`updateLeadHandler` — then inherits the free rule. The real gap in MCP was just create.

**Proof of corrected gaps**

| Path | How I tasted | Result |
|---|---|---|
| create with human owner | `POST /api/v1/leads` with the user's session logged in (the UI **doesn't** display the person responsible in the "New Lead" — there is no screen for this) | 201, `owner_kind='user'` (before: `null` = drift) |
| create with agent owner | ditto | 201, `owner_kind='ai'`, human reset |
| create with both owners | same | **422** with an explanatory message (not 500 from the database) |
| create without owner | ditto | 201, trio all `null` |
| **bulk assign on AGENT owner lead** | **through the UI**: I created my own lead, assigned it to the agent through the menu, selected and used "Assign to… → Me" | Card went from `LA · Lia — AgendaPlus` to `EM · E2E Manager`, **zero error on screen** (before: 23514 dropped the batch) |
| status on the bench after the bulk | `psql` in the test lead | `owner_kind='user'`, human filled in, **agent reset**, `assigned_at` set |
| constraint + helper against real Postgres | `pnpm test:db` (ephemeral container, baseline applied) | `tests/invariants/lead-owner-kind.test.ts` — 6 cases, including the 3 states the database **rejects** |

The test leads were erased at the end (board back to 11 leads); no QA fixtures were touched.

`pnpm test:db` also revalidated the **baseline appendix**: `install` (new database, `ON_ERROR_STOP=1`)
and green `update` (re-application) — the gate of item 7 of the migrations doctrine.

## What was left behind (and why)

- **Live map not updated because it does not exist in this branch** (only `agent-turn.workflow.json`). When `deskcomm-system.architecture.json` arrives here, they need to enter degree ≥2: `resolveLeadOwner` (board → resolve → card), the route `ai/agents/assignable` (UI → route → `ai_agents`/`ai_agent_versions`) and the edge `crm_leads → ai_agents` via `owner_agent_id`.
- **E2E regression (`kanban-owner-filter`, `rbac-roles`, `risk-radar`) not run by me** — require `next build` + `next start` on own port and QA is with the environment. Risk concentrated on `kanban-owner-filter` (I renamed `LeadFilters.ownerUserId → owner`; the **URL param `?owner=` did not change**).
- **`createLeadSchema` didn't win `owner_agent_id`** — creating a lead already born from an agent is not in the wave contract; today it is created and then attributed.
- **Tooltip is `title` native**, not the design system's `Tooltip`. Reason: there is no global `TooltipProvider` and setting up one per card on the board is a cost without return now. **Upgrade:** exchange for Radix when the dossier (Wave 6) already includes the provider.
- **ARCHIVED agent who still owns** falls under the generic label. Same degradation that already exists for human owners outside the member list.
- **Seed with agent owner** is from @QAVivo (`scripts/seed-*`) — I've seen cards with agent on the board, so it seems covered.

## Debit/risk introduced

- **RLS does not know the agent owner.** `fn_can_view_lead(organization_id, owner_user_id)` treats agent owner lead as "unassigned" in `own_and_unassigned` mode. Nobody loses access (it's more permissive, not less), but when there is a "only my leads" policy, agent leads will be leaked to everyone this way. **It hurts** when Wave 8 connects the agent pipeline to Kanban with large teams.
- **`lead.assigned` has grown in payload.** No consumer reads today (grepped), so it's safe — but whoever consumes it needs to treat `to_user_id` and `to_agent_id`, never just the first.
- **`is_active` in the assignable route payload** is configuration information exposed to `agent`. It is a boolean without PII; If it bothers you, you can just return it to manager+ and resolve the name another way.

## Decisions made along the way

- **`owner_kind` is derived on the server**, never accepted from the body. Discarded alternative: accepting the three fields and trusting the constraint — works, but turns the customer error into a 500 from the bank instead of an explainable 422.
- **I extended the trigger `lead.assigned` to the agent** (beyond the contract). Discarded alternative: leaving it for Wave 3 — but then the column would be born island and attributing it to an agent would be a silent mutation, exactly the disease that it cures.
- **New route instead of reusing `GET /api/v1/ai/agents`** (manager+). Discarded alternative: lowering the RBAC for that route — it exposes `system_prompt`, `guardrails` and `config`; a seller doesn't need this to know who the card belongs to.
- **Filter by agent reuses param `?owner=`** with prefix `agent:`. Discarded alternative: a second "Agent" selector on FilterBar — two controls for the same question ("whose is this?") is the beginning of the inflated card that §5 prohibits.

---

# Wave 2 — the slot: card in 3 lanes, constant height · 2026-07-24 · implementation completed

## What came in

- **`lib/kanban/card-state.ts`** *(new)* — `CardInput` (card **doesn't** receive `Lead`),
  `resolveCardState()` with the strict precedence **waiting > cooling > normal**, and
  `buildCardInput()`, the only place where the database row reaches the card. Tests in
  `card-state.test.ts` (13 cases, including "never accumulates" and the precedence of scenario 24).
- **`lib/leads/risk-radar.ts`** — `resolveStageWindow()` exported: the cooling window
  starts from `crm_stages.expected_duration_hours`, with fallback to the current constants and
  the same critical/cold ratio (3×). `classifyRisk` accepts `window` — **just one classifier**.
- **`components/kanban/KanbanCard.tsx`** — rebuilt: 3 reserved height bands, title
  in a fixed block of 2 lines, value with its own line and `—` when null, agent range
present even empty, footer with owner + time in the internship. Tags leave the card (they stay on the
  hover); **a** canonical tag becomes a 6px point next to the title.
- **`components/kanban/OwnerBadge.tsx`** — human's disk is now **solid** (`bg-accent` +
  `text-accent-foreground`): at one meter, human is a dark spot and agent is a light ring, without
  depend on the edge. "Without guardian" got the same geometry (dashed disk + label),
  so the footer doesn't change height depending on the lead's owner.
- **`StageColumn` / `KanbanBoard`** — assemble `CardInput`; the board passes `coolingIds`
  (from radar) and `canonicalTags` (from `settings`).

## Living System Checklist (the 7 answers)

1. **Who feeds me:** the board (`/api/v1/pipelines/[id]/board`) for lead/owner/internship, and
   **the radar** (`/api/v1/leads/at-risk`) stops "cooling down" — the same source as `/app/radar`.
2. **Who do I feed:** the card and, in waves 4/5/7, the branches above precedence. The edge
   status is what makes the human look at one card and not another.
3. **Log that I emit:** none — it is a presentation layer. The person who registers is the handler behind
   of each action (waves 3 and 4).
4. **Where I appear on the screen:** the entire card. Proven by measurement, not by eye.
5. **Anti-death:** the *cooling* state is born on — a lead stopped beyond the window
   internship starts to advertise itself on the board, not just on the radar. Before, dying in silence was the
   Kanban default behavior.
6. **Continuity AI↔human:** the slot is the place reserved for the AI to talk to the human
   (proposal, alert, score). In this wave he is born empty on purpose — waves 4/5 o
   fill in without changing the layout.
7. **Live map:** does not exist in this database (see Wave 1); the parts to add are
   `resolveCardState` and `resolveStageWindow`.

## Visual check — measured by tool

| # | Criterion | Before | After |
|---|---|---|---|
| Gate | `Set(alturas).size === 1` | 116–154px (**38px** variation) | **[144]** — `size = 1`, variation **0px** |
| ax | board violations | `nested-interactive` + others | **`[]` — zero violations**, `nested-interactive: 0` |
| Title 120 characters | broke the layout | the card grew | 2 fixed lines, 144px like the others |
| Null value | disappear | line disappears, card shrinks | reserved line with `—` |
| 8 tags | 3 tags + "+5" on the card | pushed the baseboard | outside the card, on hover |
| Canonical tag | — | — | 6px dot next to title |

Screenshot: `evidence/wave-2-devvivo-board.png` (11 cards, 4 columns).

**How `nested-interactive` died:** dnd's drag handle marks the card as
`role="button"`, and the actions menu is another button inside it. I changed the paper on the container
to `role="group"` with `aria-label` — the `tabIndex` and keyboard handlers keep coming
of the dnd spread, so dragging by keyboard continues to work. **Without `aria-hidden`, without
delete rule.**

**Contrast:** Pure `text-warning` gives 3.7:1 at 12px (deprecated). Cooling slot uses
`text-warning-fg` — the text variant that `/app/radar` already used; the full color was left alone
state border, which is graphical. Tag point won `role="img"` (a naked `span` does not accept
`aria-label` — it was `aria-prohibited-attr`).

## Bugs found

| Symptom | Root cause | Correction | Re-tested |
|---|---|---|---|
| Entire Board fell into "Something went wrong" when opening | I created `hooks/kanban/useAtRiskLeads.ts` assuming that the route returned an array; it returns `{items, counts, total}` — `for...of` about object exploded at `useMemo`. **And the hook already existed** (`hooks/leads/useAtRiskLeads.ts`, used by `/app/radar`) | I deleted mine and started consuming what already existed | Yes, board returns with 11 cards |
| `aria-prohibited-attr` (3 nodes) | `aria-label` in `span` without role | `role="img"` at the tag point | ax reset |
| `color-contrast` (4 nodes) | `text-warning` at 12px = 3.7:1 | `text-warning-fg` | ax reset |

## What was left behind (and why)

- **The slot is born empty when there is no AI signal.** I considered filling it over time in the
stage, but ⑤ already shows this in the footer and duplicating it would violate Law B. The height is
reserved, which is what the gate of this wave requires.
- **"Time in stage" is measured by last activity**, not stage entry —
`crm_leads` does not have `stage_entered_at`. It turns exactly when Wave 3 registers the change in
internship as an activity.
- **`resolveStageWindow` is not yet linked to the `/api/v1/leads/at-risk`** endpoint (it uses
the global window). It is exported and integrated into `classifyRisk`; plugging into the endpoint is the
Wave 7 reconciliation.
- **"Compact" Density does not exist on the board** — the control lives on `/app/design`
(token playground). I didn't invent a new toggle; if scenario 6 requires the board in
compact, it is a new feature and needs decision.
- **Movement (pulse, crossfade) did not enter** — it is from Wave 3, when there is an event coming up.

## Debit/risk introduced

- **One more call on the board** (`/api/v1/leads/at-risk`, 60s cache, shared with the
radar via the same queryKey). If the board becomes heavy on a large tenant, the path is
endpoint accept `pipeline_id` instead of filtering on the client.
- **`role="group"` on the card** depends on dnd continuing to deliver `tabIndex` for the spread. Se
an `@hello-pangea/dnd` update will change this, the card will lose keyboard focus — the test
of wave accessibility, as long as it continues to run.

## Decisions made along the way

- **Board does not reclassify cooldown**: consumes radar. Discarded alternative: call
`classifyRisk` on the client — would have given a second classifier (automatic rejection of
review by §3.3) and would ignore `in_flight`, marking as abandoned anyone who already has
  follow-up agendado.
- **`em_voo` does not become an alert on the card.** If the AI promised to return, there is no pending decision to
the human; to alert there would be noise with the appearance of urgency.
- **`CardInput` instead of `Lead`**: the card answers four questions, and receives the line
entire database invites flaky tests.
