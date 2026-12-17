# Spec 14 — Governance Agreement for External Agents (MCP)

> **Verified on 2026-07-18 against `gov/G6` @ `ddcc511`.** All reference
> `arquivo:linha` below was opened and checked on this date/commit. If the code
> change, the line changes — double-check before trusting.
>
> **Self-contained.** An external agent (the **Saleval** — AI agent runtime
> 1:N, outside of this repo) ONLY read this document to learn how to talk to the
> DeskcommCRM via MCP: which tools exist, the exact input/output of each one, the
> governance semantics that he needs to respect and what he **never** can
> do. Edge-contract style: real refs, explicit prohibitions, zero remission
> required to another document.
>
> Complements `13-spec-governanca-atendimento.md` (the governance doctrine) and
> a `11-spec-mcp-server-internal.md` (the server MCP). Sovereign doctrine:
> `CLAUDE.md` from the repo (multi-tenancy, RLS, RBAC, LGPD, audit, migrations).

---

## 0. Mental model (read first)

DeskcommCRM exposes an **MCP org-scoped server**. The external agent authenticates
with a bearer token that carries **an organization** and **a set of scopes**
(`mcp:read` / `mcp:write`) + a **role** (`viewer`<`agent`<`manager`<`admin`). A
from there:

- **`organization_id` ALWAYS comes from the authentication context (`ctx.organizationId`),
  NEVER from tool input.** Governance tools stamp this explicitly on the
  module header (`lib/mcp/tools/governance.ts:9`). The external agent does not
  you can "choose" the org by parameter — it is fixed by the token.
- **Every read goes through the org-scoped RLS + visibility** (§4). Service role
  bypasses RLS, so each handler still filters `organization_id` manually
  as defense in depth (e.g. `lib/mcp/tools/governance.ts:72-74`).
- **All relevant writing generates audit** (`api_audit_log`, fire-and-forget) — the
  external agent is audited as non-human actor (`actor_type` in the metadata,
  `lib/mcp/tools/governance.ts:21-34`).
- **Idempotency** is the responsibility of the contract: assignment commands are
  idempotent under replay and race (§3.1); submission accepted `idempotency_key`.

When the external agent takes over dispatching an org (§5, `ai_dispatch_mode='external'`),
the **native** dispatcher of this repo **stops touching** the events of that org — the
Gale consumes them. The rest of the contract (tools, RLS, prohibitions) remains valid
equal.

---

## 1. Tools catalog (single source: `lib/mcp/tools/catalog.ts`)

The static catalog `TOOL_CATALOG` (`lib/mcp/tools/catalog.ts:19-39`) is the list
canonical. A **sanity check at runtime** (`lib/mcp/tools/index.ts:62-75`) fails the
boot into dev if a handler exists without an entry in the catalog — or vice versa —,
ensuring **1:1 between handler and catalog**. No tool mentioned here exists without
handler; No catalog governance tool was left out of this contract.

| Tool | Category | catalog.ts | handler | Service governance? | In this contract |
|---|---|---|---|---|---|
| `crm_search_contacts` | read | L21 | `contacts.ts` | no (generic search) | out of scope |
| `crm_get_contact` | read | L22 | `contacts.ts` | no (generic reading) | out of scope |
| `crm_list_conversations` | read | L23 | `conversations.ts:31` | **yes** (assignee_kind, tags, queue_position) | §3.5 |
| `crm_get_conversation` | read | L24 | `conversations.ts:94` | **yes** | §3.5 |
| `crm_get_conversation_history` | read | L25 | `conversations.ts:148` | adjacent (message context) | §3.5 (mention) |
| `crm_get_queue_status` | read | L26 | `governance.ts:236` | **yes** (queue) | §3.3 |
| `crm_list_leads` | read | L27 | `leads.ts:82` | **yes** (owner, stage, tags) | §3.6 |
| `crm_get_lead` | read | L28 | `leads.ts:124` | **yes** | §3.6 |
| `crm_list_pipelines` | read | L29 | `pipelines.ts` | no (pipeline metadata) | out of scope |
| `crm_create_lead` | write | L31 | `leads.ts:173` | no (lead CRUD) | out of scope |
| `crm_update_lead` | write | L32 | `leads.ts:227` | no (lead CRUD) | out of scope |
| `crm_move_lead_stage` | write | L33 | `leads.ts:263` | no (lead CRUD) | out of scope |
| `crm_send_whatsapp_message` | write | L34 | `messages.ts:38` | no (shipping) — but touched by the bans (`is_blocked`) | §6.2 |
| `crm_assign_conversation` | write | L35 | `governance.ts:54` | **yes** | §3.1 |
| `crm_manage_tags` | write | L36 | `governance.ts:174` | **yes** | §3.2 |
| `crm_request_human_handoff` | handoff | L38 | `handoff.ts:38` | **yes** | §3.4 |

**The 8 governance tools that Vendaval consumes** (all documented in §3):
`crm_assign_conversation`, `crm_manage_tags`, `crm_get_queue_status`,
`crm_request_human_handoff`, `crm_get_conversation`, `crm_list_conversations`,
`crm_get_lead`, `crm_list_leads`.

The tools **outside the scope** of this governance contract are read/generic CRUD
(contacts, pipelines, lead CRUD) and do not expose or change the governance state of
service. `crm_send_whatsapp_message` is not governance, but bans
§6.2 touches on it (guard `is_blocked`), so it's documented there.

---

## 2. Conventions of all tools

- **Role/scope** for tool are checked on the server core before the handler. The tools of
  governance require `role>=agent` + the category scope (`mcp:read` to read,
  `mcp:write` for write/handoff) — see `requiresRole`/`requiresScope` in each
  definition (e.g. `governance.ts:63-64`). Lead CRUD tools require
  `role>=manager` (`leads.ts:179-180`).
- **Input** is validated by Zod in the handler; violation throws error (the agent receives the
  tool error message). Fields with `.default(...)` are optional.
- **`organization_id` is never input.** Does not exist in any `inputShape` of
  governance — is injected from ctx.
- **Errors** are strings of code (e.g.: `conversation_not_found`,
  `assignment_conflict`, `target_not_found`) — no PII (LGPD).

---

## 3. Governance tools (exact input/output)

### 3.1 `crm_assign_conversation` — assign / transfer / release

Handler: `lib/mcp/tools/governance.ts:54`. Category `write`, `role>=agent`,
scope `mcp:write`.

**Input** (`governance.ts:40-45`):

| Field | Type | Default | Rule |
|---|---|---|---|
| `conversation_id` | uuid | — | mandatory |
| `to_user_id` | uuid \| null | `null` | `null` = release (return to queue) |
| `reason` | `"transfer"` \| `"release"` | `"transfer"` | cross-field abaixo |

Cross-field (`governance.ts:48-52`): `release ⇔ to_user_id null`;
`transfer ⇔ to_user_id preenchido`. Violating this rejects before any effect.

**Output** — always an object (`governance.ts:141-147` / `84-90` / `118-124`):

```json
{ "assigned": true, "conversation_id": "<uuid>", "assigned_to_user_id": "<uuid|null>",
  "reason": "transfer|release", "idempotent": true|false }
```

**Idempotence and race semantics** (critical for a 1:N runtime):
- **Replay** (command repeated after already applied): the conversation is already with the target owner ⇒
returns `idempotent: true` without new assignment event (`governance.ts:83-91`).
- **Race** (two identical concurrent assigns): optimistic lock via
`p_expected_assignee` — 1st wins with 1 event; the 2nd sees 0 rows, re-reads it and, if the owner
is already the target, returns `idempotent: true`; otherwise `assignment_conflict`
  (`governance.ts:98-127`).
- The real effect (UPDATE + assignment event in the same transaction) is RPC
  `fn_conversation_assign` (migration 0031/0032). Recusa cross-org — ver §6.1.
- Non-idempotent success writes audit `conversation.transferred|released`
  (`governance.ts:130-139`).

### 3.2 `crm_manage_tags` — add/remove tags

Handler: `lib/mcp/tools/governance.ts:174`. Categoria `write`, `role>=agent`,
scope `mcp:write`.

**Input** (`governance.ts:167-172`):

| Field | Type | Rule |
|---|---|---|
| `target_kind` | `"conversation"` \| `"contact"` \| `"lead"` | mandatory |
| `target_id` | uuid | mandatory; target must be from the org (`governance.ts:196-197`) |
| `add` | string[] | opcional |
| `remove` | string[] | optional |

Validations (same rule G3-05, `governance.ts:185-205`): each tag is normalized
(**lowercase, trim, ≤40 chars**) by `conversationTagSchema`; the final set is
deduplicated and limited to **≤20 tags** by `conversationTagsSchema` (rejects if
burst). At least one of `add`/`remove` (`governance.ts:187-189`) is mandatory.

**Output** (`governance.ts:226`):

```json
{ "target_kind": "conversation|contact|lead", "target_id": "<uuid>", "tags": ["..."] }
```

Grava audit `conversation.tags_changed|contact.tags_changed|lead.tags_changed`
(`governance.ts:214-224`).

### 3.3 `crm_get_queue_status` — snapshot da fila

Handler: `lib/mcp/tools/governance.ts:236` → `getQueueStatus`
(`lib/routing/queue.ts:27`). Categoria `read`, `role>=agent`, scope `mcp:read`.

**Input:** empty (`governance.ts:234`).

**Output** (`lib/routing/queue.ts:21-25`, `53-57`):

```json
{ "queue_size": 0, "avg_wait_seconds": 0, "online_eligible_count": 0 }
```

- `queue_size`: queued conversations = **unowned ∧ `status='open'`** (`queue.ts:32-37`).
- `avg_wait_seconds`: average of `now − last_inbound_at` of conversations in the queue, in
  segundos, arredondada; 0 se fila vazia (`queue.ts:42-49`).
- `online_eligible_count`: eligible agents NOW (available ∧ hours ∧ with
capacity slack) — who can pull from the queue (`queue.ts:51`).

### 3.4 `crm_request_human_handoff` (v2) — bot → humano

Handler: `lib/mcp/tools/handoff.ts:38`. Categoria `handoff`, `role>=agent`,
scope `mcp:write`.

**Input** (`handoff.ts:29-36`):

| Field | Type | Default | Note |
|---|---|---|---|
| `conversation_id` | uuid | — | mandatory |
| `reason` | string (1..500) | `"requested_human"` | |
| `urgency` | `"low"`\|`"normal"`\|`"high"` | `"normal"` | |
| `target_user_id` | uuid | — | **optional**: only assign if eligible now; otherwise caster G5 |
| `metadata` | record | — | optional |

**Semantics v2 — a destination algorithm (G5 routing)** (`handoff.ts:94-160`):
1. Marca a conversa `pending`, **silencia o bot** (`bot_silenced_until='infinity'`),
   registra activity + `event_log` (`ai.handoff_triggered`) + audit — via
`triggerHandoff` (`handoff.ts:76-88`, header `handoff.ts:1-18`).
2. Choose the destination from those **eligible** (`loadEligibleAttendants`): use
`target_user_id` if eligible now, otherwise **real rotation** `selectRoundRobin`
   (`handoff.ts:97-101`).
3. If you chose someone: **audited reassignment** kind `ai→'user'`, event
`reason='handoff'` in the same transaction (`fn_conversation_assign`,
   `handoff.ts:104-121`).
4. With no one eligible: **queue** — clear `assignee_kind` (`ai→null`), insert event
`reason='handoff'` (from/to null), calculates position (`handoff.ts:123-160`).

**Structured Output** (`handoff.ts:163-176`) — one of the two sides is populated:

```json
{ "handoff_recorded": true, "conversation_id": "<uuid>",
  "assigned_to": "<uuid|null>", "queued": false, "position": null,
  "assigned_to_user_id": "<uuid|null>", "idempotent": false,
  "next_action": "Avise o cliente ..." }
```

- Assigned: `assigned_to` = uuid, `queued=false`, `position=null`.
- Enfileirado: `assigned_to=null`, `queued=true`, `position=<1-based>`.
- `assigned_to_user_id` is an alias compatible with the previous contract (`handoff.ts:170-171`).
- `idempotent=true` when the handoff was suppressed by the 5s window (`handoff.ts:172`).

### 3.5 Read conversation tools (exposed governance fields — G6-03)

**`crm_list_conversations`** (`lib/mcp/tools/conversations.ts:31`) e
**`crm_get_conversation`** (`conversations.ts:94`). Categoria `read`, `role>=agent`,
scope `mcp:read`.

Each conversation in the payload exposes governance fields (`conversations.ts:66-83`
for list; `117-138` for get):

| Field | Source | Semantics |
|---|---|---|
| `assignee_kind` | `conversations.assignee_kind` | `'user'` (human answers) \| `'ai'` (AI answers) \| `null` (queue/unowned) — §3.7 |
| `assigned_to_user_id` | column | owner's uuid or null |
| `assigned_to_user_name` | resolved | **only the name** of the attendant, without email/phone number (LGPD, `conversations.ts:74-76`) |
| `tags` | `conversations.tags` | string[] |
| `queue_position` | `getQueuePositions` | position **1-based** in the inbox queue; `null` when not in the queue (`conversations.ts:19-22`, `78`) |

`crm_get_conversation_history` (`conversations.ts:148`) is adjacent (history of
messages for context) — does not expose new governance fields.

> **How to read `assignee_kind` (use by Vendaval):** before responding, the agent
> external reads `assignee_kind`. `'user'` ⇒ **a human has already taken over** — do not intervene
> (§6.2). `'ai'` ⇒ the AI owns it. `null` ⇒ queue/no owner.

### 3.6 Read lead tools (exposed governance fields — G6-03)

**`crm_list_leads`** (`lib/mcp/tools/leads.ts:82`) and **`crm_get_lead`**
(`leads.ts:124`). Category `read`, `role>=agent`, scope `mcp:read`.

Additive enrichment (`enrichLeads`, `leads.ts:34-67`):

| Field | Source | Semantics |
|---|---|---|
| `owner_user_id` | `crm_leads.owner_user_id` | owner's uuid or null |
| `owner_user_name` | resolved | **only the name** of the owner, without email/phone number (LGPD, `leads.ts:62-64`) |
| `stage` | join `crm_stages` | `{ id, name }` readable (apart from the raw `stage_id`, `leads.ts:65`) |
| `stage_id`, `status`, `tags` | row (`select *`) | unchanged |

### 3.7 `assignee_kind` — canonical semantics

Column `conversations.assignee_kind` (migration
`0032_conversation_assignee_kind`, `supabase/migrations/20260717150000_0032_conversation_assignee_kind.sql:33-34`),
with coherence constraint (`0032:57-62`):

- `'user'` ⇔ `assigned_to_user_id is not null` (human answers);
- `'ai'` ⇔ `assigned_to_user_id is null` (AI answers);
- `null` (queue/no owner).

**Handoff = audited reassignment.** AI→human changes `assignee_kind` from `'ai'` to
`'user'` with `reason='handoff'` in PRC `fn_conversation_assign` (§3.4). The conversation
with `assignee_kind='user'` **silences the native bot** deterministically
(`workers/ai-response-worker.ts:287` → `skip("assigned_to_human")`), in the same
guard family that `force_human` and `bot_silenced_until` (§6.2).

---

## 4. `visibility_mode` — what the external agent CAN read

`visibility_mode` lives in `organizations.settings` (jsonb), values
`'all'` | `'own_and_unassigned'` | `'own'`, **default `'own_and_unassigned'`**
(migration `0035`, `supabase/migrations/20260717200000_0035_visibility_mode_conversation_rls.sql:1-3`).
Restricts **only the role `agent`**; `viewer`/`manager`/`admin` see the entire org.

The external agent reads via MCP **org-scoped and subject to RLS**. Visibility is
imposed in the bank, not in the application — the agent **does not see beyond the scope**:

- **Chats:** policy `conversations_select` uses `fn_can_view_conversation(org, assigned_to_user_id)`
  (`0035:25-57`). For `agent`: `'all'` = everything from the org; `'own_and_unassigned'` = yours +
  unassigned queue; `'own'` = only yours (`0035:36-44`). Messages inherit
  (hidden conversation ⇒ hidden messages, `0035:91-93`).
- **Leads:** policy `crm_leads_select` uses `fn_can_view_lead(org, owner_user_id)`
  (migration `0036`, `supabase/migrations/20260717210000_0036_visibility_mode_lead_rls.sql:32-70`),
  same logic about `owner_user_id`.
- **Lead children:** `crm_lead_activities` and `crm_lead_links` are only visible if the
  lead-parent is visible — SELECT via EXISTS in the same `fn_can_view_lead` (migration
  `0042`, G6-00/INB-10,
  `supabase/migrations/20260718160000_0042_lead_children_visibility_rls.sql:41-56`).
  Closes inheritance leak (invisible lead activities/links).

> **Rule for Gale:** treat what the tool returns as the **ceiling** of what exists
> for that token. If a conversation/lead didn't come, for that scope it **didn't
> exists** — do not infer or try to access it by direct id (the RLS + the filter
> org manual in handler barram, e.g.: `governance.ts:72-74`, `leads.ts:143-146`).

---

## 5. `ai_dispatch_mode` — who dispatches AI events (G6-02)

`organizations.settings.ai_dispatch_mode`, valores `'native'` | `'external'`,
**default `'native'`**, with **fail-safe** `.catch("native")` for key
missing/null/invalid (Zod schema `aiDispatchModeSchema`,
`lib/schemas/settings.ts:22-24`).

**Semantics** (native dispatcher, `lib/ai/dispatcher/index.ts`):
- The native dispatcher resolves the mode of all batch orgs in a query
(`loadDispatchModes`, `index.ts:352-371`), applying the same Zod schema
  (`index.ts:368`).
- Org `'external'`: **the native dispatcher SKIPS the event BEFORE claiming it** —
`skipped_external_dispatch`, no claim, **no status change**,
  `consumed_by` intacto (`index.ts:143-151`). O evento permanece `pending` no
  `event_log` para o Vendaval consumir.
- Org `'native'` (or default): processes as today (claim + dispatch,
  `index.ts:153-171`).

> **Rule for Vendaval:** in the orgs it serves, set
> `settings.ai_dispatch_mode='external'` and consume the events
> `ai_agent.dispatch_requested` **pending** of `event_log` (§7). If you forget to
> setar, o dispatcher nativo processa o evento primeiro (default `'native'`) —
> there is no double-execution, but Vendaval does not receive the event.

---

## 6. Explicit prohibitions (what the external agent can NEVER do)

### 6.1 NEVER cross-org

Every tool is **org-scoped by ctx** — `organization_id` comes from the token, never from the input
(`governance.ts:9`). Furthermore:
- `crm_assign_conversation`: the conversation must be from the org (manual filter,
`governance.ts:72-74`) **and** the destination must be an active member `agent+` of SAME
org — guard **INB-06a** inside `fn_conversation_assign` v2, which does `RAISE` if the
destination is not a member (migration `0032`,
  `supabase/migrations/20260717150000_0032_conversation_assignee_kind.sql:101-145`,
comment `0032:117`). The `membership`/role is not cross-org enumerable (validation
lives INSIDE the function, `0032:15-22`).
- `crm_manage_tags`: explicit `organization_id` filter in fetch and update
  (`governance.ts:196-197`, `210-211`).
- `crm_get_lead`: defense in depth — 404 if the row is not from the org
  (`leads.ts:143-146`).

An external agent **never** assigns, reads, or tags another org's resource.

### 6.2 NEVER bypass `is_blocked` / `force_human` / a silenced bot

- **`contacts.is_blocked` guarda o SEND outbound.** `crm_send_whatsapp_message`
(`messages.ts:38`) routes through `sendMessageHandler`, which rejects with **403
`forbidden` "Contact blocked service."** if the contact is blocked
(`app/api/v1/messages/_handler.ts:151-159`). The external agent **cannot send the
contact blocked** — the guard is server-side, don't trust checking on your side.
  (O STOP inbound seta `is_blocked=true` automaticamente — CLAUDE.md §WAHA.)
- **`contacts.force_human`** and **`conversations.assignee_kind='user'`** and
**`conversations.bot_silenced_until > now()`** are the "don't let the bot
respond": the native worker skips in all three cases
(`workers/ai-response-worker.ts:283-297`). For Gale, the equivalent rule is:
if `assignee_kind='user'` (§3.5) a human has taken over — **do not intervene**; and he
**cannot reactivate** a silenced bot (the `bot_silenced_until='infinity'` of
handoff, `lib/ai/handoff/orchestrator.ts:96`, only a human action in CRM can undo it).

### 6.3 Other invariants that the code imposes

- **Mandatory written audit.** Every governance change records
`api_audit_log` (fire-and-forget) with actor stamped
(`governance.ts:130-139`, `214-224`). The external agent does not turn this off.
- **Idempotence under replay/race** at `crm_assign_conversation` (§3.1): don't count
with "apply twice" — the contract doubles.
- **Standardized and limited tags** (§3.2): do not send tags out of format — they are
rejected, not silently truncated.
- **PII outside of payloads:** read tools return **only the name** of attendant/owner,
never email/phone (`conversations.ts:74-76`, `leads.ts:62-64`) — the agent
external should not attempt to re-derive PII.

---

## 7. Changes required in consumers (FG-01 input)

What **Vendaval** needs to do on its side to consume this contract:

1. **Enable external mode per org.** Set
   `organizations.settings.ai_dispatch_mode='external'` (§5) nas orgs que o Vendaval
he meets. Without this, the native dispatcher processes the events (default `'native'`).
2. **Consume `pending` events from `event_log`.** For `'external'` orgs, the
   evento `ai_agent.dispatch_requested` permanece `pending` com `consumed_by`
   intacto (`lib/ai/dispatcher/index.ts:143-151`). O Vendaval faz o claim/consumo do
your side (the same table `event_log`, filtering `event_type` +
`status='pending'`). You must mark the event as consumed so as not to reprocess.
3. **Authenticate org-scoped.** One MCP token per org, with `role>=agent` and scopes
`mcp:read`+`mcp:write`. `organization_id` NEVER goes to the tools input — it's the token
that fixes the org.
4. **Read `assignee_kind` before responding** (§3.5/§3.7): `'user'` ⇒ human assumed,
do not intervene; `'ai'`/`null` ⇒ can act.
5. **Use `crm_request_human_handoff` v2 for human fallback** (§3.4) — let
G5 routing choose the destination (pass `target_user_id` only as a preference);
   handle both response formats (`assigned_to` OR `queued`+`position`).
6. **Respect visibility** (§4): treat the return of read tools as the ceiling of the
   that exists; don't try to access id outside the scope.
7. **Respect the prohibitions §6:** do not send to `is_blocked`; not intervene in
   conversation `assignee_kind='user'`; do not reactivate silenced bot; never cross-org.
8. **Idempotency when sending:** pass `idempotency_key` to `crm_send_whatsapp_message`
   (TTL 24h, `messages.ts:26-31`) in retries.

> **Outside the scope of this contract (decisions by FG do Vendaval):** the claim model
> do Vendaval on the `event_log` (visibility/lock of external consumption) and the
> org→token credential mapping. This contract defines **the surface of the
> DeskcommCRM**; the Vendaval side is FG-01.

---

## Appendix A — Refs checked 2026-07-18 @ `ddcc511`

| Ref | Check |
|---|---|
| `lib/mcp/tools/catalog.ts:19-39` | `TOOL_CATALOG` (16 entradas) |
| `lib/mcp/tools/index.ts:62-75` | sanity handler↔catalog 1:1 |
| `lib/mcp/tools/governance.ts:9` | org from ctx, never from input |
| `lib/mcp/tools/governance.ts:40-52` | input `crm_assign_conversation` + cross-field |
| `lib/mcp/tools/governance.ts:83-127` | idempotence replay + race |
| `lib/mcp/tools/governance.ts:167-205,226` | input/validations/output `crm_manage_tags` |
| `lib/mcp/tools/governance.ts:234-248` | `crm_get_queue_status` |
| `lib/routing/queue.ts:21-57` | shape `QueueStatus` + `getQueueStatus` |
| `lib/mcp/tools/handoff.ts:29-176` | input/semantics/output `crm_request_human_handoff` v2 |
| `lib/mcp/tools/conversations.ts:66-83,117-138` | governance fields exposed |
| `lib/mcp/tools/leads.ts:34-67` | `enrichLeads` (owner_user_name, stage) |
| `supabase/migrations/…0032…:33-62,101-145` | `assignee_kind` + guard INB-06a |
| `supabase/migrations/…0035…:1-57` | `visibility_mode` + `fn_can_view_conversation` |
| `supabase/migrations/…0036…:32-70` | `fn_can_view_lead` |
| `supabase/migrations/…0042…:41-56` | filhas de lead visibility (G6-00) |
| `lib/schemas/settings.ts:22-24` | `aiDispatchModeSchema` + `.catch("native")` |
| `lib/ai/dispatcher/index.ts:143-151,352-371` | skip before claim (org `external`) |
| `app/api/v1/messages/_handler.ts:151-159` | guard `is_blocked` no SEND |
| `workers/ai-response-worker.ts:283-297` | guards `is_blocked`/`force_human`/`assignee_kind`/`bot_silenced_until` |
| `lib/ai/handoff/orchestrator.ts:96` | `bot_silenced_until='infinity'` no handoff |
