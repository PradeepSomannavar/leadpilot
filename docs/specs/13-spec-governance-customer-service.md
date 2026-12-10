# Spec 13 — Service Governance (closing gaps)

> Status: skeleton approved — §3/§4/§5 detailed by features G1-04/G1-05/G1-06;
> appendices A/B completed by G1-03/G1-04.
> Built by **gov-loop** (`plan/features.json`, phases at `plan/phases.md`).
> Complements — **does not duplicate** — `04-spec-pipeline-attendance.md` (atomic claim
> AT-02, queue/round-robin AT-03, read-only supervisor AT-04, status/heartbeat AT-08,
> ReassignDialog, bulk-assign §6.5) and `05-spec-ai-rag-handoff.md` (IA handoff).
> Sovereign doctrine: `CLAUDE.md` of the repo (multi-tenancy, triple migrations,
> idempotence, RBAC, LGPD, anti-patterns).

## 1. Problem and origin

Service governance is the set: **who can see what** (RBAC + scope),
**who serves who** (attribution), **how it changes hands** (transfer/take over,
audited), **how it reaches a hand** (routing + queue + schedule), **as if
categorizes** (tags), and **how an AI agent participates in this** (assignee of
1st class + external contract).

The backlog is born from 7 axes of pain extracted from real feedback from users of the
model system (TomikCRM), **abstracted by theme — zero PII in this repo**:

| Axis | Pain observed in the model system | Phase closing |
|---|---|---|
| 1. RBAC | Attendant with owner privileges; post-assignment non-editable access level; enforcement only on the frontend | G2 |
| 2. Attribution | Lead/conversation without record of who answers; card without responsible; no field on bulk import | G3 |
| 3. Transfer | Take over/transfer in error, without audit | G3 |
| 4. Routing | No queue, no schedule per attendant, no configurable mode, no panel | G5 |
| 5. Scope | "Select without where": attendant sees everything; metrics without filter by person responsible | G4 |
| 6. Handoff IA | AI does not know how to direct to available human/queue | G6 (+ FG phase of Vendaval) |
| 7. Tags | Missing or unfilterable source/category/tags | G3 |

**Declared anti-patterns** (lessons from the model system — prohibited here):
1. Assignment UI before normalized data model.
2. Enforcement of RBAC behind feature-flag default-off (matrix becomes decoration).
3. Scope only in the frontend (the RLS is the boundary; the matrix in the route is the second line).

## 2. What already exists (do not reimplement)

From the baseline (`supabase/baseline.sql`) and specs 04/05 — complete inventory with
evidence `arquivo:linha` in **Appendix B** (G1-04):

- `user_organizations.role` CHECK `viewer|agent|manager|admin` + helpers
  `fn_user_org_ids()` / `fn_user_role_in_org()` / `fn_role_at_least()`.
- `conversations.assigned_to_user_id`, `assigned_at`, `unread_count_for_assignee`,
  status (`claimed`, `ai_handling`…), `bot_silenced_until`, `last_handoff_*`.
- `contacts.is_blocked` / `force_human` / `tags text[]`; `crm_leads.owner_user_id`
  + `tags text[]`; `crm_stages.requires_human`.
- Atomic Claim (spec 04 §9: conditional UPDATE + 409), unassigned queue
  (§8.3), status do atendente (§8.1-8.2), supervisor read-only (§10).
- 13 MCP tools org-scoped incl. `crm_request_human_handoff`, `crm_move_lead_stage`.
- `event_log` + worker pattern with transactional claim (trigger never does HTTP).
- `api_audit_log` append-only.

## 3. Target Data Model (G1-05)

DDL **draft** — becomes real migration (triple: `migrations/` + `baseline.sql` +
MANIFEST + `database.types.ts`) in the indicated phases, **not now**. Each structure
justifica DIRC (Derive? Infer? Reuse? Create?) contra o baseline atual; a doutrina
from the repo (Duplicate/Integrate/Reference/Calculate from CLAUDE.md) is the same question
from another angle. Conventions followed: `type` is `text` + CHECK (not enum),
`tags text[]` + GIN, declarative config in `settings jsonb` with Zod.

### 3.1 `conversation_assignment_events` (G3-01)

Structured audit of EVERY conversation owner change — the “story of
service" that the model system never had (axis 3).

```sql
-- RASCUNHO (migration real em G3-01)
create table if not exists conversation_assignment_events (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  from_user_id    uuid references auth.users(id) on delete set null, -- null = sem dono / com a IA
  to_user_id      uuid references auth.users(id) on delete set null, -- null = liberada (volta à fila/IA)
  changed_by      uuid references auth.users(id) on delete set null, -- null = sistema (worker de routing / agente IA)
  reason          text not null
                  check (reason in ('claim','transfer','release','routing','handoff')),
  created_at      timestamptz not null default now()
);

create index if not exists idx_cae_conversation
  on conversation_assignment_events (conversation_id, created_at desc);

-- RLS de SELECT: escopo da conversa (cae_select, migration 0173).
-- INSERT: NÃO existe policy nem GRANT para authenticated desde a 0279 — a linha
--   é escrita por dentro de fn_conversation_assign, que é security definer. Um
--   INSERT forjado pelo PostgREST fazia o histórico dizer que alguém assumiu o
--   atendimento que ninguém assumiu.
-- Append-only: sem policy de UPDATE/DELETE (mesma família de api_audit_log).
```

**DIRC** — *Derive?* No: `conversations` only stores the CURRENT owner
(`assigned_to_user_id`); history is not derivable from the state. *Reuse?*
`api_audit_log` is generic (jsonb payload, own retention, select admin-only) —
no typed `from/to/reason` nor efficient conversational querying;
`crm_lead_activities` is a LEAD timeline, not a conversation timeline. → **Create**.

### 3.2 `conversations.assignee_kind` (G3-02)

Design decision: **who answers is `'user'` OR `'ai'`, never ambiguous** — unifies
the status `ai_handling` (baseline.sql:1407) with assignment. AI→human handoff
becomes audited reassignment (`reason='handoff'` in 3.1). Conversation `kind='user'` ⇒
deterministically vetted bot pipeline (same security guard family
`force_human`/`bot_silenced_until`).

```sql
-- Migration real: 0032_conversation_assignee_kind (G3-02)
alter table conversations
  add column if not exists assignee_kind text
  check (assignee_kind in ('user','ai'));

-- Coerência com assigned_to_user_id em FORMA DE IMPLICAÇÃO (acceptance G3-02):
-- kind='user' ⇒ dono humano; kind='ai' ⇒ sem dono; kind null é livre — escritas
-- legadas que não conhecem a coluna (ex.: PATCH de status) continuam válidas e
-- a semântica forte chega pelos caminhos canônicos (fn_conversation_assign).
alter table conversations
  add constraint conversations_assignee_kind_coherence check (
    (assignee_kind = 'user' and assigned_to_user_id is not null) or
    (assignee_kind = 'ai'   and assigned_to_user_id is null)     or
    (assignee_kind is null)
  );

-- Backfill (na migration, ANTES da constraint — doutrina de migrations §8):
-- update conversations set assignee_kind = 'user' where assigned_to_user_id is not null;
-- update conversations set assignee_kind = 'ai'
--   where status = 'ai_handling' and assigned_to_user_id is null;
```

**DIRC** — *Reuse + Derive*: reuses existing columns
(`assigned_to_user_id`, `status`) and disambiguates the double semantics of
`ai_handling`; no new tables. Minimum column instead of table `assignees`
polymorphic (anti-pattern 8 of CLAUDE.md) — there are only 2 types and the human already has
Own FK. → **Create (column)**, not table.

### 3.3 `conversations.tags text[]` (G3-05)

```sql
-- RASCUNHO (migration real em G3-05)
alter table conversations
  add column if not exists tags text[] not null default '{}';

create index if not exists idx_conversations_tags_gin
  on conversations using gin (tags);
```

Canonical vocabulary: `organizations.settings.canonical_conversation_tags`
(jsonb array, declarative Zod schema) — **not** o
`crm_pipelines.settings.canonical_tags` (baseline.sql:1500), because no conversation
is pipeline-scoped; service vocabulary is from the org. G3-05 registers/validates.

**DIRC** — *Reuse the pattern*: same shape as `contacts.tags`
(baseline.sql:1356 + GIN :2372) and `crm_leads.tags` (:1476 + :2424). *Why not
reuse `contacts.tags` direct?* Contact tag qualifies the PERSON (lasting:
"VIP"); conversation tag qualifies the SERVICE (episodic: "complaint",
"exchange") — 1 contact has N conversations from different categories; infer from the most
recent loses information. → **Create (column)**, reused pattern.

### 3.4 `attendant_availability` (G5-01)

The `<AttendantStatusToggle>`/heartbeat of spec 04 §8.1-8.2 persists (today 100%
absent — Appendix B).

```sql
-- RASCUNHO (migration real em G5-01)
create table if not exists attendant_availability (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  user_id           uuid not null references auth.users(id) on delete cascade,
  is_available      boolean not null default false,
  capacity          integer not null default 5 check (capacity > 0), -- ajustável por atendente, nunca constante no código
  schedule          jsonb not null default '{}', -- tz-aware: {"timezone":"America/Sao_Paulo","windows":[{"dow":1,"start":"08:00","end":"18:00"}]}
  last_heartbeat_at timestamptz,                 -- AT-08: auto-offline após 15min sem heartbeat (worker)
  updated_at        timestamptz not null default now(),
  unique (organization_id, user_id)
);

-- RLS: SELECT org via fn_user_org_ids();
-- WRITE: a própria linha (user_id = auth.uid()) OU fn_role_at_least(org,'manager').
```

**DIRC** — *Derive?* Presence is not derivable: it is declared (toggle) + heartbeat.
*Infer?* `last_outbound_at` of the messages would be fragile heuristics (attendant
online without responding). *Reuse?* `user_organizations` is membership/RBAC — mix
high-frequency mutable state with the table that RLS consults in every request
it's wrong hot-path. → **Create** (1 line per org×user).

### 3.5 `organizations.settings.routing` + `visibility_mode` (G5-01 / G4-01)

Org config, not table — declarative shape (Zod at `lib/schemas/`, even
`crm_pipelines.settings.fields` pattern):

```jsonc
// organizations.settings (jsonb já existente — baseline.sql:1750)
{
  "routing": {
    "mode": "manual" | "round_robin",             // MVP = manual + round_robin (decisão G1-06b); "load" pós-MVP
    // default: "manual" (derivado de G1-06b: round-robin é opt-in por org)
    "max_retries": 5, "backoff_seconds": 60       // knobs: nunca constantes hardcoded no worker
  },
  "visibility_mode": "all" | "own_and_unassigned" | "own"
  // escopo do role agent em conversations/messages; default: "own_and_unassigned" (decisão G1-06a)
}
```

**DIRC** — *Reuse*: `organizations.settings jsonb` already exists and is the canonical place
from low cardinality org-level config; dedicated table (`routing_rules`)
it would be over-modeling for 1 line per org with no history. If a routing day has
N conditional rules per org, then the table is promoted. → **Reuse**.

## 4. Role×resource matrix (G1-05; pending issues closed by decisions G1-06/INB-01)

Formato: cell = `{none|own|org}` × `{read|write}`. `own` = records whose
`assigned_to_user_id`/`owner_user_id` is the user himself (+ those without an owner, as per
`visibility_mode` — §3.5). A fase G2 aplica esta matriz server-side; G4 aplica o
scope `own` in RLS.

| Recurso | viewer | agent | manager | admin |
|---|---|---|---|---|
| conversations | org:read ¹ | own:read+write (default `own_and_unassigned` — decision G1-06a: yours + unassigned queue) | org:read+write ² | org:read+write |
| messages | org:read ¹ | follow conversations (own:read+write) | follow conversations ² | org:read+write |
| contacts | org:read | org:read+write ³ | org:read+write | org:read+write |
| crm_leads | org:read | own:read+write (same scope as decision G1-06a: yours + unowned) | org:read+write | org:read+write |
| pipelines (config) | org:read ⁴ | org:read ⁴ | org:read+write | org:read+write |
| settings | none | none | service/routing: org:read+write ⁵; too many: none ⁵ | org:read+write |
| api_tokens | none | none | none ⁶ | org:read+write |
| billing | none | none | none (admin-only; derived: no explicit decision by the owner, conservative) | org:read+write |
| team (members/roles) | none | none | org:read ⁷ | org:read+write |
| audit | none | none | org:read ⁸ | org:read |
| metrics | none | own:read (decision G1-06e: agent only own) | org:read, incl. of all attendants (decision G1-06e) | org:read |

Notas:
1. `viewer` is the org-wide reading role ("viewer does NOT write" invariant —
   Appendix A, GAP G2). `visibility_mode` restricts only the **agent** role;
   viewer follows org:read — owner's decision (INB-01): viewer is the observer
   read-only org-wide.
2. Resolved by owner's decision (**INB-01**, loop inbox, 2026-07-16): o
   spec 04 §10 read-only supervisor mode is **discarded** — viewer already
   covers read-only observation; manager maintains full writing
   (`org:read+write`) in conversations/messages, without audit
   `observed_by_supervisor`.
3. Contact is a shared entity (1 contact × N calls); slim scope
   it stays in the conversations, not in the person. Agent writing is operational (name, note,
   contact tags) — anonymization LGPD follows admin-only (spec 01).
4. Reading the structure (stages, vocabulary) is necessary to render
   board/inbox; **config write is manager+** (invariant "agent does NOT write
   pipeline config" — Appendix A, GAP G2).
5. Server/Routing Config (§3.5 `settings.routing`,
   `attendant_availability` from third parties) is manager+ — already fixed by acceptances
   of G5-01/G5-04. The other `settings` keys (org profile, etc.) are
   admin-only (derived: no explicit decision by the owner, conservative — manager
   manages the fulfillment operation, not the overall configuration of the org).
6. Baseline already applies `api_tokens_admin_only` (baseline.sql:3289) — keep.
7. Manager reads the list of members for the attendant panel (G5-04); management of
   PATCH role is admin-only (G2-02, "last admin does not demote").
8. Today the baseline restricts select from `api_audit_log` to admin
   (baseline.sql:3297); open `org:read` a manager is the target change applied to G2.
9. Decision **G1-06c**: the existing role `agent` IS the attendant — no new role,
   without column rename. Decision **G1-06d**: transfer is immediate (audited
   via §3.1 + notification to destination), without acceptance — the transfer write has no
   approval stage.

Enforcement in **two mandatory layers**: RLS (border) + single helper
route (`require-role`, G2-01) — never only UI (anti-pattern 3).

**DIRC — scope `own` of `crm_leads` via RLS, not server-side filter (G4-03).**
The agent scope `own` (line 220 of the matrix) is applied to **RLS** by
`fn_can_view_lead(p_org, p_owner_user_id)` (migration 0036), exact mirror of
`fn_can_view_conversation` (G4-01): same logic (scroll via `fn_user_role_in_org`
+ `visibility_mode` + row-owner field), `STABLE SECURITY DEFINER`, `search_path`
shielded, `EXECUTE` only for `authenticated`/`service_role`. The “owner” of the lead is
`crm_leads.owner_user_id` (not `assigned_to_user_id` — that's talk), and the knob
is the **same** `organizations.settings.visibility_mode` (§3.5) — the matrix says
"same scope as G1-06a", so it is a reuse of the button, not a new one. *Why RLS and not
server-side filter*: (**Duplicate/**I**integrate) the visibility predicate already
lives in the database for conversations — repeat it on every caller (board, MCP,
`listLeadsHandler`, bulk, move) would be N copies to keep in sync, and the first
that someone forgets becomes a cross-attendant leak (anti-pattern 10: "select without
where"). RLS is the single boundary that **every** cookie/JWT caller crosses
(defense in depth on the bench, consistent with G4-01 precedent) → **Reuse**
from fn-pattern on RLS. The write is re-expressed by-command (a `FOR ALL` org-flat
would govern the SELECT together, nullifying the scope): agent = own-scope for the **same**
fn (hence the drag-and-drop of own lead and the pulling of the unassigned queue in
`own_and_unassigned` mode remains UPDATE-able by the agent — mirror of
conversations), manager+ = org-wide (bulk assign G3-04 intact), viewer = none.

### 4.1 Audit of RLS policies by role (G2-03)

Mechanical audit of `supabase/baseline.sql` (gov/G2, 2026-07-16): table →
writing policy → minimum effective role. **Org-flat** = any member of the org
(incl. viewer) writes. Tables outside the matrix §4 (ai_*, channel_sessions,
operational contacts etc.) are not "config" and are outside the scope of this phase.

| Table | Writing policy (baseline) | Minimum role | Org-flat? | Config §4? | Action G2-03 |
|---|---|---|---|---|---|
| api_tokens | `api_tokens_admin_only` | admin | no | yes | maintain |
| lgpd_requests | `lgpd_requests_admin_write` | admin | no | — | maintain |
| merge_queue | `merge_queue_manager_write` | manager | no | — | maintain |
| tenant_integrations | `tenant_integrations_admin_write` | manager | no | yes (integrations) | maintain |
| user_organizations (team) | `user_orgs_insert/update/delete` | admin | no | yes | maintain |
| organizations (settings) | `orgs_write_platform_admin` | platform admin (tenant writes via service role + route guard) | no | yes | maintain |
| **crm_pipelines** | `tenant_isolation_crm_pipelines_all` (ALL) | **any member** | **yes** | **yes (pipelines config)** | **migration 0030: write manager+** |
| **crm_stages** | `tenant_isolation_crm_stages_all` (ALL) | **any member** | **yes** | **yes (pipeline config, grade 4)** | **migration 0030: write manager+** |
| **conversations** | `conversations_tenant_isolation_all` (ALL) | **any member (incl. viewer)** | **yes** | is not config, but viewer is read-only (note 1) | **migration 0030: write agent+; SELECT untouched (own scope is G4-01)** |
| messages | `messages_tenant_isolation_all` (ALL) | any member | yes | no (operational; scope follows conversations) | G4-01 |
| contacts | `tenant_isolation_contacts_all` (ALL) | any member | yes | no (agent has org:write, note 3; viewer-write is for G4 next to the scope) | G4 |
| crm_leads / crm_lead_activities / crm_lead_links | `tenant_isolation_*` (ALL) | any member | yes | no (operational; own scope is G4-01) | G4-01 |
| channel_sessions, ai_*, orders, nuvemshop_products, idempotency_keys, warmup, storage_redaction_queue | `*_tenant_isolation_*` (ALL) | any member | yes | not sorted in matrix §4 | out of scope G2-03 |
| api_audit_log | `audit_log_insert_tenant_member` (insert-only, append) | any member | by design | — | keep (select manager is read, not write) |

Resultado: the **config org-flat** tables are `crm_pipelines` and `crm_stages`;
migration `20260716120000_0030_config_rls_role_policies.sql` applies
`fn_role_at_least(organization_id, 'manager')` in their write-policies and
`fn_role_at_least(organization_id, 'agent')` no write from `conversations`
(viewer read-only), keeping all SELECTs org-flat.

## 5. Routing (decisions G1-06; G5 implements)

- **Modes in MVP** (decision G1-06b): `manual` (only claim/human assignment) and
  `round_robin` (rotation between those eligible). `load` (least load) is post-MVP —
  `settings.routing` is jsonb, enter without breaking the contract. Eligible =
  available ∧ on schedule ∧ below capacity.
- **Default by org**: `mode = 'manual'` — round-robin is opt-in (derived from
  G1-06b: the owner chose the modes, not the default; manual is the behavior
  current and conservative).
- **Attendant** (decision G1-06c): is the existing RBAC role `agent` — none
  new role.
- **Visibility** (decision G1-06a): `visibility_mode` default
  `own_and_unassigned` — agent sees your conversations + the unassigned queue.
- **Transfer** (decision G1-06d): immediate, without acceptance by destination —
  audited at `conversation_assignment_events` (§3.1) + notification to new
  attendant.
- Mechanics: event `conversation.routing_requested` at `event_log`; worker
  consume with claim + dedup (at-least-once insurance: conversation that already has an owner never
  is reassigned by replay).
- Not eligible ⇒ queue (visible, with position) + re-schedule with backoff.
- **Notification and Central** (reconciliation 2026-09): assignment continues
  appearing to the new owner through the pair **unread badge + realtime**:
  `fn_conversation_assign` resets `unread_count_for_assignee`, sets
  `assigned_to_user_id` and the RLS-aware subscription makes the conversation come up in
  "Mine." In addition to this operational signal, the product has a Central based on
  `agent_inbox_items` for warnings produced by the streams that feed it.
- Central's GET calculates context and next step on the server from a
  closed catalog of types and references. Projection uses the authenticated session,
  explicit organization and current RLS/ownership; reference removed, invisible,
from another tenant, unknown or whose query failed does not become a URL.
  When there is no safe and unambiguous screen, the card shows honest general guidance.
- Opening the context is navigation by `Link` and does not change the state of the warning. Solve
  or reopening is a separate mutation, scoped to the organization and audited. The Central
  does not invent technical screens for every reference nor expand RBAC because of a
  hidden menu or an interface preference.
- **Queue with position/wait** (G5-03): the Queue view (`assigned_to=unassigned`)
  sort by `last_inbound_at` ASC (who waits the longest first); position =
  index in ordered list; "waiting for X" derived from `last_inbound_at`. **A
  time at the corner of the line, in the Queue, is the SAME** (`last_inbound_at`): the column of
  hours must be read in the order of the list, and `last_message_at` goes when the attendant
  answers — it would make the numbers come out of order in a list that is correct (it is
  #464's report). In other visions, their ruler, recent activity, is valid. A
  queue count matches `counts.unassigned` (same predicate: no owner +
  status `open`).

> Source of decisions in this document (§3.5 defaults, §4 matrix, §5 routing):
> owner's decisions, 2026-07-16, inbox INB-01/INB-02 (`loop/inbox.items.md`).

## 6. Metrics per person responsible (G4-04)

Feedback from the model system: *"it is not possible to filter by attendant in the metrics;
makes it impossible to view individual performance"*. This section defines **before the
code** each metric: exact formula, source (table/column), time window and
how scope/role affect it. Implementation: `fn_attendant_metrics()` (SQL
**SECURITY INVOKER** — table RLS applies) + route
`GET /api/v1/metrics/attendants` + page `/app/metrics`.

### 6.1 Cross-cutting conventions

- **Time window**: interval **half-open** `[from, to)` (includes `from`,
  excludes `to`), two ISO-8601 UTC query params. Default = last 30 days
  (`to = now()`, `from = now() - 30d`). Each metric declares about WHICH column to
  window (not the same for everyone).
- **Scope/role (the gate is the RLS itself, not a parallel check)**: the aggregation
  runs with the **client user-scoped** (cookie session) — the RLS of `crm_leads`
  (migration 0036, `fn_can_view_lead`) and `conversations` (migration 0035,
  `fn_can_view_conversation`) already filters by attendant. Consequence:
  - **agent** aggregating → RLS collapses results to **own**
    leads/conversations (own-scope, decision G1-06a); "attendant vision" reduces the
    ONE line (his). This is how "agent only sees itself" (acceptance 1) is
    guaranteed NO extra logic — the same policy as kanban/inbox.
  - **manager+** aggregating → RLS org-wide; the "view by attendant" lists them all, and
    the filter `owner_user_id`/`assigned_to_user_id` (query param) is a WHERE
    explicit. Route floor = `agent` (see own); the comparison between
    agents is naturally manager+ because RLS prevents the agent from seeing others.
- **No cross-tenant**: `organization_id = <org do cookie>` in EVERY subquery;
  never from the body. `fn_attendant_metrics(p_org, …)` receives the org from a trusted source.
- **Attribution**: Lead metrics use `crm_leads.owner_user_id` (the lead owner
  business); conversation metrics use `conversations.assigned_to_user_id` (the
conversation attendant) — are responsible for different design (§3, §4).

### 6.2 pipeline by owner (acceptance 1)

- **Definition**: count of **open** leads per stage, optionally filtered
  by owner. It is a **current snapshot** — does NOT use a time window (the pipeline is the state
  from the board now).
- **Formula**: for each `crm_stages` (non-archived) in the org,
  `count(crm_leads) where status = 'open' and stage_id = <stage>
  [and owner_user_id = p_owner]`.
- **Source**: `crm_leads.stage_id`, `crm_leads.status`, `crm_leads.owner_user_id`;
  `crm_stages.id/name/position/is_archived`.
- **Index**: `idx_crm_leads_org_owner_status` (already exists, partial
  `WHERE status='open'`) covers org+owner+open.

### 6.3 Leads gained by owner (acceptance 2)

- **Definition**: leads that the owner **closed as won in the window**.
- **Formula**: `count(crm_leads) where status = 'won' and closed_at >= from and
  closed_at < to [and owner_user_id = p_owner]`, grouped by `owner_user_id`.
- **Window**: affects **`closed_at`** (the moment it became a gain — the CHECK
  `crm_leads_closed_at_consistency` guarantees `closed_at NOT NULL` if
  `status ∈ {won,lost}`, so the window is always well-defined for won/lost).
- **Source**: `crm_leads.status`, `crm_leads.closed_at`, `crm_leads.owner_user_id`.

### 6.4 Leads lost by owner (acceptance 2)

- Identical to §6.3 with `status = 'lost'`. Same window (`closed_at`), same font.

### 6.5 Conversations answered by assignee (acceptance 2)

- **Definition**: conversations that the attendant **took over in the window** (was assigned
  to him). "Attended" = assigned to the attendant in the period — does not depend on the
  conversation is already closed (a conversation in progress has already been answered).
- **Formula**: `count(conversations) where assigned_to_user_id is not null and
  assigned_at >= from and assigned_at < to [and assigned_to_user_id = p_owner]`,
  grouped by `assigned_to_user_id`.
- **Window**: affects **`assigned_at`** (attribution time).
- **Source**: `conversations.assigned_to_user_id`, `conversations.assigned_at`.

### 6.6 Time until 1st response by assignee (acceptance 2)

- **Definition**: per conversation assigned to the attendant, the interval between
  **first inbound message** (customer) and the **first outbound message from a
  HUMAN attendant** — bot/AI response **doesn’t** count. Metric = **average (in
  seconds)** of this interval about conversations whose first human response fell on
  window.
- **Column that distinguishes human from bot**: **`messages.sent_by_user_id`** — is the
  user who sent; `NOT NULL` ⇒ human attendant. The bot/AI response has
  `sent_via = 'ai'` and `sent_by_user_id IS NULL` (CHECK `messages_sent_via_check`
admits `'ai'`). Therefore the definition filters `direction='outbound' AND
  sent_by_user_id IS NOT NULL` — **excludes the bot explicitly** (there is no
  ambiguity; the column exists and distinguishes). If in the future the bot starts recording
  `sent_by_user_id`, this filter needs an additional discriminator
  (`sent_via <> 'ai'`) — registered here as a point of attention.
- **Formula** (per conversation `c` with `assigned_to_user_id = X`):
  `t0 = min(messages.sent_at) where conversation_id = c and direction = 'inbound'`;
  `t1 = min(messages.sent_at) where conversation_id = c and direction = 'outbound'
  and sent_by_user_id is not null`. TTFR da conversa `= t1 - t0`, **only** if
  `t0` and `t1` exist and `t1 > t0` (responses prior to the 1st inbound — conversation
  initiated by the attendant — are discarded: there is no "response time"). A
  metric is `avg(extract(epoch from (t1 - t0)))` on agent conversations
  with `t1 ∈ [from, to)`.
- **Source**: `messages.direction`, `messages.sent_by_user_id`, `messages.sent_at`
  (message timestamp; `NOT NULL default now()`), `messages.conversation_id`;
  `conversations.assigned_to_user_id`. Assigned to `assigned_to_user_id` of
  conversation (the owner of the conversation), not the author of the message.

### 6.7 Dedicated indexes (acceptance 3 — migration 0037)

Existing indices do not cover won/lost by owner (the partial of `crm_leads` is
`WHERE status='open'`) nor org-wide aggregation of conversations by assignee
(`idx_conversations_assigned` leads by `assigned_to`, not `organization_id`).
Migration 0037 adds:

- `idx_crm_leads_org_status_closed_owner` = `crm_leads (organization_id, status,
  closed_at, owner_user_id) WHERE closed_at IS NOT NULL` — covers §6.3/§6.4
  (org+status+`closed_at` window, filter/group by owner). Partial keeps the
  small index (only won/lost have `closed_at`).
- `idx_conversations_org_assignee_assigned` = `conversations (organization_id,
  assigned_to_user_id, assigned_at) WHERE assigned_to_user_id IS NOT NULL` —
  covers §6.5 and the filter by org from §6.6.

TTFR (§6.6) reuses `idx_messages_conversation_sent (conversation_id, sent_at)` to
o `min(...)` per conversation — no new index on `messages`. `EXPLAIN (ANALYZE)`
under role `agent` E `manager` (with RLS active, which changes the plane) proves absence of
seq scan at `crm_leads`/`conversations`/`messages` — documented in verification.

## 7. Contract for external agents (G6 → spec 14)

The surface that Gale (and any external agent) consumes is born in phase G6
and is documented at `docs/specs/14-contract-governance-external-agents.md`
(edge-contract style: self-contained, refs `arquivo:linha`, explicit prohibitions).
Approval of the G6 checkpoint is the trigger for the FG phase of Vendaval.

---

## Appendix A — Governance Invariants (G1-03)

Suite executable at `tests/invariants/gov-*.test.ts` (1 file per axis),
round by `pnpm test:invariants` (same disposable Postgres harness as
`pnpm test:db` — `scripts/test-db.sh`). Known gap = `it.fails` with
comment `GAP(Gx)`: passes while the gap exists; When the phase corrects, the
`it.fails` breaks and forces the flip to normal test (ratchet). RLS insulation
between orgs (prerequisite for everything) is already covered by
`tests/invariants/rls-isolation.test.ts` (G1-02).

| Axis | Invariant (file → test) | Status |
|---|---|---|
| 1. RBAC | `gov-1-rbac.test.ts` → "fn_role_at_least orders viewer < agent < manager < admin" | passes |
| 1. RBAC | `gov-1-rbac.test.ts` → "fn_user_role_in maps viewer→1, agent→2, manager→3, admin→4" | passes |
| 1. RBAC | `gov-1-rbac.test.ts` → "RLS prevents agent from promoting itself (user_orgs_update is admin-only)" | passes |
| 1. RBAC | `gov-1-rbac.test.ts` → "member role is editable via API — PATCH /api/v1/team/[user_id]/role exists" (plan gap ALREADY closed by EPIC-09) | passes |
| 1. RBAC | `gov-1-rbac.test.ts` → "agent does NOT write pipeline config (spec 13 §4: manager+)" | passes (closed by G2-03, migration 0030) |
| 1. RBAC | `gov-1-rbac.test.ts` → "viewer does NOT write to conversations (spec 13 §4: viewer is read-only)" | passes (closed by G2-03, migration 0030) |
| 2. Attribution | `gov-2-assignment.test.ts` → "conversations have assigned_to_user_id + assigned_at, with FK for auth.users" | passes |
| 2. Attribution | `gov-2-assignment.test.ts` → "crm_leads has owner_user_id" | passes |
| 2. Attribution | `gov-2-assignment.test.ts` → "change of owner in crm_leads issues lead.assigned in event_log" | passes |
| 3. Transfer | `gov-3-transfer.test.ts` → "atomic claim: conditional UPDATE assigns 1x; second competing claim loses" | passes |
| 3. Transfer | `gov-3-transfer.test.ts` → "transfer is audited: table conversation_assignment_events exists" | GAP G3 |
| 4. Routing/queue | `gov-4-routing.test.ts` → "partial index idx_conversations_open_unassigned exists (queue base)" | passes |
| 4. Routing/queue | `gov-4-routing.test.ts` → "availability per attendant: table attendant_availability exists" | GAP G5 |
| 5. Scope | `gov-5-visibility-scope.test.ts` → "agent sees conversation assigned to itself (positive control)" | passes |
| 5. Scope | `gov-5-visibility-scope.test.ts` → "agent does NOT see conversation assigned to another agent (spec 13 §4: own*)" | GAP G4 |
| 6. Handoff IA | `gov-6-ai-handoff.test.ts` → "current state handoff columns exist (bot_silenced_until, last_handoff_*, force_human)" | passes |
| 6. Handoff IA | `gov-6-ai-handoff.test.ts` → "status 'ai_handling' is accepted by conversations.status check" | passes |
| 6. Handoff IA | `gov-6-ai-handoff.test.ts` → "conversations.assignee_kind ('user'\|'ai') exists" | GAP G6 |
| 7. Tags | `gov-7-tags.test.ts` → "contacts.tags and crm_leads.tags exist with GIN index" | passes |
| 7. Tags | `gov-7-tags.test.ts` → "conversations.tags text[] exists" | GAP G3 |

## Appendix B — Audit spec 04/05 vs code (G1-04)

Mechanical audit at `gov/G1` (2026-07-16). Status: **implemented** = works
from end to end; **partial** = exists but incomplete (the evidence says what
missing); **absent** = spec only. Partial/missing items point to the G* feature that
copper (`plan/features.json`); gap without feature → proposal in the loop inbox.
Also checked in branches `vendaval/F2-19..22` (`git grep`): no artifacts
of governance implemented there beyond the specs themselves — nothing to note.

### B.1 — Spec 04 (Pipeline + Service)

| Spec item | Status | Evidence (file:line) | Copper |
|---|---|---|---|
| Atomic claim §9.2 (AT-02): conditional UPDATE `assigned_to_user_id IS NULL` + 409 | implemented | `app/api/v1/conversations/[id]/claim/route.ts:59-78` (conditional UPDATE with optimistic lock `expected_assignee`), `:83-85` (0 lines → 409 `state_conflict`); audit `conversation.claimed` `:89-96`; `emit_event` `:98-109` | — (error code is `state_conflict`, not `conversation_already_claimed` from spec §9.2 — cosmetic deviation) |
| Claim UI §9.1/§9.3: "I care" button + 409 handling | implemented | "Assume" button at `components/inbox/ConversationHeader.tsx:55-68` (surrender if `isOpen`, `:36`); hook `hooks/inbox/useClaimConversation.ts:15-29` (409 → `showApiError` + `invalidateQueries` `:21-24`) | — (without the confirmation Dialog from §9.1 — claim is 1 click; UX deviation, not mechanics) |
| Release (release conversation — claim pair, base of `reason=release` from spec 13 §3) | implemented | `app/api/v1/conversations/[id]/release/route.ts:47-53` (UPDATE clears assignee, filter `assigned_to_user_id = caller`), `:61` (409 if not the owner); "Release" button `components/inbox/ConversationHeader.tsx:70-78` | — |
| `<ReassignDialog>` (transfer to another agent — §3 folder structure, §14) | absent | no reassign component/endpoint: `components/kanban/`+`components/inbox/` do not have the file (`ls components/inbox components/kanban`); the only way to change ownership is claim with `expected_assignee` (`claim/route.ts:69-76`), which is takeover by the caller himself, not attribution to a third party | **G3-01** (desc.: "enables ReassignDialog for real") |
| `<UnassignedQueueAlert>` §8.3 ("N conversations without responsible" count alert) | partial | alert component does not exist; what's there: "Unassigned" tab in inbox `components/inbox/InboxFilters.tsx:17,92-94` mapped to filter `assigned_to: "unassigned", status: "open"` in `components/inbox/InboxLayout.tsx:22-23`; partial index of queue `supabase/baseline.sql:2380` (`idx_conversations_open_unassigned`) | **G5-03** (visible queue with position + notification); **G4-02** (views of me/queue/all) |
| Unassigned round-robin (AT-03, §8.3 "worker server-side") | partial | round-robin exists ONLY in the handoff path MCP: `lib/mcp/tools/handoff.ts:37` (`pickRoundRobinAssignee`), invoked at `:106`; there is no general routing worker consuming `event_log` (registered handlers: `lib/event-log/register-handlers.ts:20-25` — none routing) | **G5-02** (desc.: "AT-03 for real") |
| `<AttendantStatusToggle>` §8.1 (online/busy/offline + pinned) | absent | no attendant presence component/hook in `components/`/`hooks/` (`grep -r "AttendantStatusToggle\|useAgentStatus\|useHeartbeat"` → 0); without availability table in schema (`grep -c attendant_availability supabase/baseline.sql` → 0) | **G5-01** (desc.: "the AttendantStatusToggle of spec 04 §8 persists"); panel in **G5-04** |
| Heartbeat 60s + auto-offline 15min §8.2 (AT-08) + worker server-side 90s | absent | same evidence as the previous line — there is no `hooks/presence/`, heartbeat endpoint or cron (`app/api/v1/cron/` there is only agent-dispatcher, lgpd-sla-watcher, kb-conversations-batch, storage-redaction) | **G5-01** (availability schema/API) |
| Read-only supervisor §10 (AT-04): composer blocked by non-owner manager + 403 server-side + audit `conversation.observed_by_supervisor` | absent | UI: composer only disables by status/lock — `components/inbox/Composer.tsx:31` (`disabled \|\| blockedReason \|\| isPending`), `components/inbox/InboxLayout.tsx:130` (`disabled={status === "closed"}`) — no concept of supervisor; API: POST of messages does not check assignee (only 403 is `no_active_org`, `app/api/v1/conversations/[id]/messages/route.ts:38`); audit action does not exist (`grep -r observed_by_supervisor app lib` → 0) | **no feature G\*** — proposal registered in the loop inbox (**INB-01**). Note: matrix §4 of this spec gives `org:read+write` to manager, which conflicts with the read-only of spec 04 §10 — product decision |
| Bulk actions §6.5 (AT-06): move/assign/tag + limit 50 | partial | Full API: `app/api/v1/leads/bulk/route.ts:21` (`MAX_BULK = 50`), `:49` (422 `bulk_too_large`), case `assign` accepts any `owner_user_id` uuid `:90-104` + `lib/schemas/leads.ts:111-113`; UI: `components/kanban/BulkActionBar.tsx:55-101` (runMove/runAssign/runTagAdd/runDelete), but "Assign to…" only offers "Me"/"Remove assignee" `:134-136` — without selecting another attendant | **G3-04** (end-to-end mass assignment — only the attendant selector is missing in the UI) |
| Dashboard lite §13 (4 cards: opened by attendant, 1st response, pending, resolution) | absent | `/dashboard/atendimento` does not exist; `app/app/page.tsx:3` redirects directly to `/app/inbox`; no service metric card in `app/app/` | **G4-04** (metrics per person responsible + individual performance) |
| Lead owner visible on the kanban card (§6.2 `card.owner`) + filter by owner (§6.4) | partial | card shows avatar with initials derived from **id** (not name): `components/kanban/KanbanCard.tsx:31-33,96-99`; filter by owner exists incl. "unassigned": `components/kanban/FilterBar.tsx:53,84` + `lib/kanban/filters.ts:18` | **G3-03** (name/badge "without responsible" + column in the list) |

### B.2 — Spec 05 (Handoff IA) and baseline

| Spec item | Status | Evidence (file:line) | Copper |
|---|---|---|---|
| Handoff triggers §7.1-§7.4 (G1 explicit request, G2 sentiment, G3 uncertainty, G4 legal/internship) | implemented | predicates `lib/ai/handoff/triggers.ts:22-40` (checkG1/checkG4Legal/checkG3) and `:43-78` (checkG4Stage via `crm_stages.requires_human`); pre-bot synchronous screening `workers/ai-response-worker.ts:96-121` (G1/G4), post-response `:143-153` (G3); G2 via event `ai.sentiment_alert` → `workers/ai-handoff-from-sentiment.handler.ts:20,97` | — |
| Handoff action §7.5 (`triggerHandoff`: pending + silence + activity + event_log + broadcast + audit) | implemented | `lib/ai/handoff/orchestrator.ts:51` (input), `:92-100` (UPDATE `status='pending'`, `bot_silenced_until='infinity'`, `last_handoff_*`), `:117` (activity), `:139` (emit_event `ai.handoff_triggered`), `:180` (audit); idempotence window 5s `:47` | — |
| Resume Policy §7.6 (bot does not resume; "Pass to AI" clears silence) | partial | silence gate respected by worker `workers/ai-response-worker.ts:291`; endpoint `app/api/v1/conversations/[id]/reactivate-bot/route.ts:52` (UPDATE `bot_silenced_until: null`, guard role≥agent `:37`); **no UI** — no buttons call the endpoint (`grep -r reactivate-bot hooks components app/app` → 0) | **G3-02** (handoff becomes reassignment `assignee_kind`; return to IA is the reverse reassignment) |
| MCP `crm_request_human_handoff` (surface for external agents) | implemented | `lib/mcp/tools/handoff.ts:17` (uses the central orchestrator), `:37,106` (best-effort round-robin assignment by minimum role) | upgrade (queue/time/target attendant) in **G6-01** |
| Baseline: `conversations.assigned_to_user_id` + `assigned_at` + FK + indices | implemented | `supabase/baseline.sql:1386-1387` (columns), `:3005` (FK `auth.users` ON DELETE SET NULL), `:2376` (`idx_conversations_assigned`), `:2380` (`idx_conversations_open_unassigned`), `:1392` (`unread_count_for_assignee`) | — |
| Baseline: status `claimed`/`ai_handling` on CHECK of `conversations.status` | implemented | `supabase/baseline.sql:1407` (CHECK accepts `open/pending/resolved/claimed/ai_handling/closed/archived`); legacy duality comment+EPIC-03 `:1414` | semantic consolidation in **G3-02** (`assignee_kind` disambiguates `ai_handling`) |
| Baseline: handoff columns (`bot_silenced_until`, `last_handoff_at/reason`) + index | implemented | `supabase/baseline.sql:1398-1400` (columns), `:2292` (`conversations_bot_silenced_idx`) | — |
| Change of owner audit (spec 13 §3 `conversation_assignment_events`) | absent | table does not exist (`grep -c conversation_assignment_events supabase/baseline.sql` → 0); today only `api_audit_log` actions `conversation.claimed`/`.released` (`app/api/v1/conversations/[id]/claim/route.ts:89-96`, `.../release/route.ts:67`) — no structured from/to/reason | **G3-01** |

### B.3 — Count

implementado: **9** · partial: **5** · absent: **6** (of which 1 without feature G* → INB-01 in the inbox).

## Autonomous shift after human takeover (migrations 0594 and 0615)

Taking over or transferring the conversation invalidates, in the assignment event transaction,
the jobs `inbound_turn`/`case_reply_turn` pending or running for that conversation and organization. The original lease is
revoked; returning to automatic does not revive the old work. The attribution by
Routing and the agent's own intentional handoff do not have this semantics.

The execution boundary checks the lease before it takes effect and again after it takes effect.
asynchronous queries on reservation, card change and sending paths.
`approved_reply`, `transactional_delivery` and `operator_turn` follow their own
authorities. The follow-up in execution receives at `event_log` a terminal fact of
revocation with your job and conversation, in the same Assume transaction. The guard of
lease (including inline submission) reads this fact; returning it does not remove it. A
`fn_autonomous_turn_revoked`, exclusive to the server, keeps the predicate unique for
organization, job, conversation, type, entity and completed state. A
`fn_followup_claim_current` continues validating the lease in the worker, when sending inline
and in the application of the step; the new function does not replace this conference.

The worker
only ends the shift and records `turn_discarded` in the same transaction, under your
internal authority, so resuming a paused subscription doesn't look like worker
dead. The pause/cancel/allow policy and future follow-ups remain their own
of the flow; Committing does not change the enrollment status. If the lease has already changed before
If the discard persists, the worker does not change the new cycle or invent `turn_discarded`:
registers `followup_stale_discard_lease_changed` with operational identifiers,
no contact content. Expiration by reaper remains its own path.

The final catch disposition of `agent-worker/main.ts` uses
`dispor-job-apos-falha.ts`; your coverage imports this same module, without starting
production loops. Migration 0615 is forward-fix, preserving the 0594 applied.

Trigger and revalidation do not undo an already completed effect or remove a message
already delivered to transport. No Transaction Maintained During HTTP: One Take
that occurs between the last conference and the start of the effect may still encounter
that ongoing operation.

Proof: `tests/invariants/take-over-interrupts-turn.test.ts` and
`tests/invariants/revocation-canonica-and-discard-worker.test.ts` no baseline PostgreSQL;
`tests/unit/dispose-job-after-failure.test.ts` and `lib/followup/send-fixed-text.test.ts`
for actual layout and inline shipping;
`tests/unit/take-over-interrupts-turn.test.ts`,
`tests/unit/person-branding-grade-outside.test.ts` and
`tests/unit/send-by-bubble-verifies-once.test.ts` for the boundary and handlers.
The existing spec `tests/e2e/inbox-who-sends.spec.ts` adds proof of
revocation on Assume click and persistence after Return. Actual model and shipping
external are separate measurements.
