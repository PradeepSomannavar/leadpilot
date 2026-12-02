---
title: Sub-PRD 04 — Pipeline Kanban + Atendimento + Tickets + Roteamento
parent: 00-prd-master.md
depends_on: 01-prd-platform-base.md, 02-prd-customer-360.md, 03-prd-whatsapp-waha.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 04 — Pipeline Kanban + Atendimento + Tickets + Roteamento

> Where human attendant and AI meet the end customer. Defines the day-to-day operational UI (Kanban + Inbox 3 columns), conversation transition rules, multi-pipeline infrastructure from schema, tickets-as-leads model and simple routing between agents.

---

## 1. Context & Positioning

Base Platform (Sub-PRD 01) guarantees isolation, auth and auditing. Customer 360° (Sub-PRD 02) defines who the person is and how the timeline accumulates. Channel WhatsApp (Sub-PRD 03) brings and sends messages. The **operational** layer is missing — where the attendant sees the queue, responds to the customer, moves the order through the pipeline, escalates it to a colleague and measures productivity.

Two complementary sides: **Inbox** (3 columns) consumes >80% of the attendant's time; **Kanban** (board with drag-drop and filters) is where managers inspect progress and prioritize.

Inherited decisions: multi-pipeline from the schema; ticket reuses `crm_leads` in "Support" pipeline; fractional indexing comes from Sub-PRD 02 §3.2; realtime via Supabase Realtime; drag-drop via `@hello-pangea/dnd`. Meta MVP: **new attendant operates in ≤30min without structured training**.

---

## 2. Scope

### Within scope

1. Pipeline Kanban (UI) — drag-drop, filtros, bulk actions, card visual
2. Multi-pipeline from the schema; default pipeline seeded in signup
3. `Conversation status` (`open / pending / resolved`) with audited transitions
4. Tickets modeled as `crm_leads` in "Support" pipeline
5. Inbox 3 colunas (`<ConversationList>` / `<ChatThread>` / `<CRMSidePanel>`)
6. Hooks principais (atendimento + kanban)
7. Human service — presence, claim, read-only supervision, internal notes, quick replies
8. Roteamento simples (round-robin) entre atendentes online
9. Mobile (3 columns → 2 routes), `100dvh`, ergonomic touch
10. Multiple Conversation (N leads via `crm_lead_links`)
11. Realtime + reconnection banner
12. Lite service dashboard

### Outside the scope of this sub-PRD

- Timeline and activities modeling → Sub-PRD 02
- Capture/send message WhatsApp → Sub-PRD 03
- IA, sentiment, handoff IA→humano → Sub-PRD 05
- Webhooks Nuvemshop that populate "Orders" pipeline → Sub-PRD 06
- Skill-based routing, complex SLA timers, load balancing → post-MVP
- Pipeline permission (`user_pipeline_access`) → inherited from Sub-PRD 01

---

## 3. Capacidades Funcionais

### 3.1 Kanban Pipeline (UI)

**Principles.**
- Drag-drop with `@hello-pangea/dnd`; after drop, **optimistic patch** + `PATCH /api/v1/leads/:id` with `{ stage_id, position_in_stage }`; rollback in error
- Realtime of the same lead during drop **cannot cause "jump"** — strategy: ignore broadcast for lead in state `dragging` and reconcile after `onDragEnd` (final decision in Spec)
- `position_in_stage` calculated locally via `midpoint(prev, next)` before dispatch (fractional indexing — Sub-PRD 02 §3.2)
- Card shows: `title` (with pipeline vocabulary), `value_cents` formatted, `owner` avatar, up to 3 tags (rest becomes "+N"), `last_activity_at` relative, "late" badge if `expected_close_date < today` and `status='open'`
- Filters: owner, status, tag, search by title; query params in the URL; last view persisted at `user_preferences`
- Bulk actions (`move_stage`, `assign_owner`, `add_tag`, `remove_tag`) with **limit 50 cards** in MVP; above that 422
- Virtualization active in large columns (threshold in Spec)

**ACs main.**
- Drag from "Paid" → "In Separation" moves in <100ms; other users see it in <2s via Realtime
- Drag competitor from the same card resolves with 1 winner; loser receives 409 and automatic refetch
- Bulk with 51 cards returns 422 `bulk_limit_exceeded`
- Pipeline with 1000 leads renders with fluid scrolling at 60fps

### 3.2 Multi-pipeline from the schema

**Principles.**
- 1 tenant can have N `crm_pipelines`; each lead lives in ONE (see Sub-PRD 02 §3.2)
- Same Kanban UI renders any pipeline (parameterized by `pipeline_id`)
- Vocabulary and custom fields are pipelined (Sub-PRD 02 §3.6, §3.7)
- Moving lead **between pipelines** is not supported in MVP — open new lead in destination and link to it `contact_id`
- `manager`+ can create new pipeline via UI (name + vocabulary + stages + custom fields), with audit

**ACs main.**
- Tenant signup has 1 active pipeline ("Orders") visible
- Manager creates "Support" pipeline → appears in `<PipelineSwitcher>` without reload
- Attempt to move lead to another pipeline stage returns 422 `stage_pipeline_mismatch`

### 3.3 Default pipeline and canonical stages e-commerce

**Stages seeded in the "Orders" pipeline:**

| # | Name | Flag |
|---|---|---|
| 1 | Abandoned cart | — |
| 2 | Aguardando pagamento | — |
| 3 | Paid | — |
| 4 | In separation | — |
| 5 | Sent | — |
| 6 | Delivered | `is_won=true` |
| 7 | After-sales | — |
| — | Canceled | `is_lost=true` (outside linear flow) |

**Principles.**
- `position` numeric maintains visual order; `manager`+ can rename stage but **not remove** stage with leads inside
- Vocabulary default e-commerce (vide Sub-PRD 02 §3.7)
- Lead created by webhook Nuvemshop enters the correct stage by mapping (details in Sub-PRD 06)

**ACs principais.**
- Moving to "Entregue" changes `status='won'` automatically (rule from Sub-PRD 02 §3.8)
- Remove stage with 12 leads inside returns 422 `stage_has_leads`

### 3.4 Conversation status & transitions

The accepted operational vocabulary is `open`, `pending`, `ai_handling`, `claimed`, `closed`, `resolved`, and `archived`. The **Close** UI records `closed` and audits `conversation.closed`; `closed`, `resolved` and `archived` are compatible terminals. A terminal status closes the operational boundary of the conversation, but does not in itself declare the outcome of the demand.

**Principles.**
- Close conversation preserves the linked demand and invalidates work not yet accepted by the transport. The outcome of the demand is an explicit and separate command, protected by review/CAS.
- Change whose previous or new state is terminal serializes by canonical organization lock + contact and advances `service_revision`; transition between two non-terminal states does not advance this boundary. Ending the demand is another CAS operation: advances `demandas.revision`, captured at the border as `demanda_revision`.
- Client responding at `pending` continues on the current boundary. A valid inbound persisted after `closed`, `resolved` or `archived` starts a new frontier and creates new demand, preserving the previous one as history; never chooses another open demand from the contact just out of recency.
- Jobs capture `organization_id`, contact, conversation, `service_revision`, demand, and `demanda_revision`, and revalidate this boundary before mutable tooling and submission. Closing or reopening makes old work obsolete; Effect already accepted by transport cannot be undone.
- Durable notes remain in contact. The operational context uses only messages, checkpoint and next action of the current boundary; Previous history can expose labeled outcome and summary, without carrying pending tasks.

**ACs principais.**
- The "Close" button records `closed`, removes the conversation from the current queue, audits `conversation.closed` and does not invent an outcome for the demand.
- Explicit outcome uses captured revision; Conflict holds choice for human review and does not silently renew authority.
- A later inbound creates new demand and invalidates jobs from the previous frontier; the other channels and historical links of contact remain intact.

### 3.5 Tickets modelados como `crm_leads`

**Principles.**
- Pipeline "Support" not activated at the factory, but pre-templated; `manager`+ activates
- Vocabulary: `lead='Ticket'`, `won='Resolvido'`, `lost='Sem resposta'`
- Suggested stages: `Aberto / Triagem / Em atendimento / Aguardando cliente / Resolvido`
- Custom fields default: `categoria` (select), `prioridade` (select), `pedido_relacionado_id` (link a lead em "Pedidos" via `crm_lead_links`)
- 1 contact may have requested + ticket simultaneously (see §3.11)
- Visual alarm at `prioridade='urgente'` open >2h (threshold on Spec)

**ACs principais.**
- Attendant clicks "Open ticket" on the CRM panel → new lead in "Support" linked to the same contact and the same conversation
- Filter `?pipeline=suporte&prioridade=urgente` returns matching tickets

### 3.6 Service inbox — 3-column layout

**Column 1 — `<ConversationList>`.** Search (ILIKE in MVP), pre-configured filters (`Todas / Não lidas / Abertas / Pendentes / Resolvidas / Minhas / Sem responsável`). Item: avatar, name/phone, 140 character preview, timestamp, unread badge, channel icon, pipeline tag. Ordering `last_message_at desc`. Cursor-based infinite scroll.

**Column 2 — `<ChatThread>`.** Header with name + presence + buttons `Resolver`, `Eu cuido`, `Mais` (`Reassign / Bloquear / Transferir pra IA / Abrir ticket`). Bubbles like `text/image/audio/video/document/location/reaction`; bot has "AI" badge. Composer: paperclip, auto-resize textarea, send, image paste, Cmd/Ctrl+Enter shortcut. "Typing..." indicator (WAHA events, Sub-PRD 03). Yellow banner "Reconnecting..." on channel drop.

**Column 3 — `<CRMSidePanel>`.**
- `<ContactSection>`: large avatar, contact data (CPF masked to `agent`, visible to `manager+`), tags, contact custom_fields
- `<DealSection>`: current lead with inline stage selector; tabs if there is >1 linked lead
- `<NotesSection>`: internal notes — box + list; saved as `activity.type='note'` with `metadata.internal=true`; **they do not go to the owner's export LGPD** (they are the tenant's operational data, not personal data)
- `<TimelineSection>`: polymorphic timeline (Sub-PRD 02 §3.5) with filters by type

**Principles.**
- `100dvh` (not `100vh` — Safari iOS); draggable divider; timeline lazy-load
- Status of the conversation selected in the URL (`/inbox/[conversationId]`) for deep-link
- Drag-drop is **not** used in the inbox; is exclusive to Kanban

**ACs main.**
- Select conversation: thread in <300ms (cache), side panel in <500ms
- Inbound message via Realtime: bubble appears + badge increments; auto-scroll **only** if the attendant was already at the end
- Change of stage on `<DealSection>` generates activity `stage_changed`
- Internal note saved without triggering message WhatsApp

### 3.7 Main hooks (UI)

| Hook | Responsibility |
|---|---|
| `useConversationsRealtime(filters)` | Realtime list + queue filters |
| `useMessagesRealtime(conversationId)` | Thread stream + dedupe by `external_id` |
| `useChannelSession(orgId)` | Session state WAHA + reconnection banner |
| `useSendMessage(conversationId)` | Shipping with **optimistic update** (`status='sending'`) |
| `useMarkAsRead(conversationId)` | Mark read, debounced |
| `useTypingIndicator(conversationId)` | Read + emit typing with throttle |
| `useBoard(pipelineId, filters)` | State of Kanban with Realtime |
| `useConversation(conversationId)` | Single detail (contact, lead, status) |
| `usePipelineVocabulary(pipelineId)` | Vocabulary with local cache |
| `useAgentPresence()` | `online/busy/offline` manual + auto-detect |

**Principles.**
- TanStack Query for cache and mutations; subscribe/unsubscribe cleared on unmount
- Optimistic with automatic rollback on error
- Signatures and payload details → Spec

**ACs main.**
- Subscribe simultaneously from inbox + thread + board ≤4 Realtime channels per tab
- `useSendMessage` shows bubble in <50ms; in error it becomes "failed - tap to resend"

### 3.8 Human service

**Presence.** 3 states: `online` (receives routing), `busy` (keeps conversations open, does not receive new ones), `offline`. Toggle manual + auto-detect inactivity (X min without input → `busy`; threshold in Spec). Auto-offline when closing last tab.

**Attribution.**
- **Manual Claim ("I care")**: optimistic lock; 2 simultaneous clicks → 1 wins, another gets 409 `conversation_already_claimed`
- **Round-robin** automatic in new conversation (see §3.9)
- **Reassign**: `manager`+ for any attendant; `agent` only for yourself (does not push load to colleague — default decision, adjustable in Spec)

**Supervision (manager+).** Opens any conversation in **read-only mode** ("Supervisor Mode" badge); composer + critical buttons disabled. Every view audited (`conversation.viewed_as_supervisor`).

**Internal notes.** Free text at `<NotesSection>`; saved as `activity.type='note'` with `metadata.internal=true`. Visible to `agent`+; **do not** enter the holder's export LGPD.

**Quick replies / templates.** Flat list per tenant (managed by `manager`+). Each template: `title`, `body` with variables `{nome}`, `{pedido_id}`, `{tracking_url}`. Attendant chooses via menu (`/` or button); variables populated from the context before sending. Pre-flight check: empty mandatory variable blocks sending. Format (jsonb vs own table) **deferred to Spec**.

**Read/unread.** `unread_count_for_owner` denormalized; badge in the list. Open thread marks as read (debounced); "mark as unread" available.

**ACs main.**
- Claim competitor: 1 winner, another receives 409 + friendly toast
- 6 min without input → `busy` automatic
- Quick reply `Olá {nome},` fill in `Olá João,` if contact has `name='João'`
- Manager in supervisor mode cannot send message; generated audit

### 3.9 Simple routing (round-robin)

**Principles.**
- Algorithm: cyclical round-robin between `agent`+ with presence `online` (circular pointer per tenant)
- No skill-based, no load balancing in MVP
- 0 online attendants: conversation remains `owner_user_id=null`, goes to the "No responsible" queue with alarm on the dashboard
- `manager`+ can force reassign at any time
- Implementation (TS worker in `event_log` vs Postgres function vs `assignment_queue`) **deferred to Spec**; preference: TS worker with pessimistic lock on the pointer

**ACs main.**
- 3 online agents (A,B,C), 6 new conversations → A,B,C,A,B,C
- B is `busy` in the middle → next ones go A,C,A,C
- 0 online → "No guardian" + visual alarm
- Reassign audited with `who/from/to/reason?`

### 3.10 Mobile (3 columns → 2 routes)

**Principles.**
- <768px: `/chat` (full screen list) + `/chat/[id]` (thread + composer + drawer pro `<CRMSidePanel>`)
- `100dvh` instead of `100vh`; `safe-area-inset-bottom` pro composer; tap targets ≥44px
- Drag-drop **not** supported on mobile in MVP; board is read-only with tap-menu to move
- Attach media via native input file + `capture="environment"`

**ACs main.**
- iPhone 14 Safari: `/chat` no horizontal scroll; tap navigate to thread
- Composer is not covered by the virtual keyboard
- Kanban mobile: horizontal swipe between columns; move lead via tap → menu

### 3.11 Multiple Conversation — N leads per conversation

**Principles.**
- Link via polymorphic `crm_lead_links` (Sub-PRD 02): `(conversation_id, lead_id, link_type)`
- `<DealSection>` shows tabs when >1 linked lead
- Messages appear on the timeline of all leads linked via JOIN with `crm_lead_activities`
- "Open ticket" button creates new lead in "Support" linked automatically

**ACs main.**
- Customer with an order in "Paid" complains about a defect → "Open ticket" creates a lead in "Support" linked to the same conversation; panel shows 2 tabs
- Moving the ticket stage does not affect the order and vice versa

### 3.12 Realtime via Supabase Realtime

**Principles.**
- RLS applies to channels (zero cross-tenant leakage)
- Yellow banner "Reconnecting..." falling >3s; green temporary "Reconnected" when returning (timeouts in Spec)
- Consolidated channels by scope (`org-{id}-conversations`, `org-{id}-leads`, `conv-{id}-messages`); ≤4 per tab
- Events: `INSERT/UPDATE` in `conversations`, `messages`, `crm_leads`, `crm_lead_activities`; `BROADCAST` for typing/presence
- Sustained drop >30s: refetch full when reconnecting (recovery > delta)

**ACs main.**
- Move card in Kanban → other attendants see it in <2s without refresh
- Canal drops (DevTools offline) → banner in <5s; when returning, without duplicating bubble

### 3.13 Service dashboard (lite)

**Metrics in MVP.**
- Conversations opened by attendant (current counter + sparkline)
- Average first response time (today) — diff between inbound and next outbound
- Pending conversations >10min without response (configurable threshold in Spec)
- Resolution rate per agent (today/week)
- Conversations on "Without responsible" — link to queue

**Principles.**
- Calculation via on-demand aggregated SQL; cache 60s; materialized view becomes a bottleneck
- `manager`+ sees cross-attendants; `agent` check out yours
- No export to CSV/PDF in MVP

**ACs main.**
- `/dashboard/atendimento` loads in <1s; auto refresh every 30s
- Conversation pending >10min no response → red badge

---

## 4. Non-Functional Requirements

### 4.1 Performance
- p95 load inbox (list + thread + side panel) cold cache: <1s
- p95 end-to-end drag-drop: <300ms
- p95 optimistic send (bubble visible): <50ms
- p95 Realtime delivery (DB → bubble): <2s
- Kanban with 1000 leads: 60fps on M1 laptop with virtualization
- Inbox with 200 conversations: fluid scrolling with virtualization

### 4.2 Availability & resilience
- Degraded Realtime: UI remains functional (static read + optional fallback polling)
- Drag-drop with network failure: rollback + retry with backoff
- Composer offline: local queue with `status='queued'`; sends upon return (spec decision)

### 4.3 Accessibility
- Keyboard-first: Tab/Shift+Tab functional; canonical shortcuts (`j/k`, `e`, `r`, `n` — end in Spec)
- ARIA roles in lists/threads/drag-drop
- WCAG AA Contrast (4.5:1)
- Screen reader announces critical events (new msg, assignment, resolved)

### 4.4 Observability
- Custom metrics: `inbox.message_send_latency_ms`, `kanban.drag_drop_failure_rate`, `realtime.reconnect_count`, `routing.unassigned_queue_depth`
- Sentry with `request_id` + sanitized context
- Audit covers claim, reassign, resolve, stage_change, bulk_action, supervisor view

---

## 5. Sub-PRD Acceptance Criteria

Pipeline + Service is considered **MVP-complete** when:

1. ✅ New Tenant has "Orders" pipeline seeded with 7 stages + "Cancelled"; Functional Kanban
2. ✅ Drag-drop between columns persists and propagates via Realtime in <2s
3. ✅ Inbox 3 columns on desktop loads in <1s p95
4. ✅ Inbox on mobile (iPhone Safari) browse `/chat` ↔ `/chat/[id]` with `100dvh`
5. ✅ Claim competitor resolves with 1 winner (optimistic lock, 409 for loser)
6. ✅ Manager in supervisor mode: composer disabled + audit generated
7. ✅ Round-robin distributes in cyclic order; 0 online → "No guardian" with alarm
8. ✅ The UI closes at `closed`; `closed`/`resolved`/`archived` are compatible terminals, closure does not infer outcome and subsequent inbound creates new frontier and new demand
9. ✅ Activable "Support" pipeline; ticket linked on request via `crm_lead_links`; tabs on the panel
10. ✅ Quick reply `{nome}` interpolated before sending; empty mandatory variable blocks
11. ✅ Bulk in 30 cards: `move_stage` in <3s; >50 returns 422
12. ✅ Dashboard shows 5 metrics; `agent` just look at yours
13. ✅ "Reconnecting" banner appears in Realtime drop and recovers without duplicating messages

---

## 6. Dependencies

### Internal
- **Sub-PRD 01** — auth, RLS, audit, RBAC, API conventions
- **Sub-PRD 02** — `crm_pipelines`, `crm_stages`, `crm_leads`, `crm_lead_activities`, `crm_lead_links`, fractional indexing, vocabulary, custom fields
- **Sub-PRD 03** — `conversations`, `messages`, session status, typing events, outbound sending

### External
- `@hello-pangea/dnd`, TanStack Query, Supabase Realtime, Tailwind + shadcn/ui, Lucide icons

### Decisions deferred to Spec (non-blocking)
- Virtualization strategy (react-window vs react-virtual) and threshold
- Threshold inactivity `online → busy` (5min suggestion)
- Round-robin implementation (TS worker / Postgres function / `assignment_queue`)
- Format of quick replies (jsonb in settings vs table `message_templates`)
- Threshold for "delayed" on the card; pipeline configurability
- Auto-online/offline policy (heartbeat, timeouts, behavior when closing last tab)
- Mobile layout of `<CRMSidePanel>` (drawer vs bottom sheet vs tab)
- Ultimate canonical keyboard shortcuts
- Cache strategy of TanStack Query (staleTime, gcTime)

---

## 7. Sub-PRD Specific Risks

| # | Risk | Mitigation |
|---|---|---|
| K1 | **kanban-realtime inconsistency** — broadcast causes "jump" after drop | Ignore broadcast to lead at `dragging`; reconcile after `onDragEnd`; test in 2 parallel browsers |
| K2 | **Pipeline performance with 1000+ leads** | Column virtualization; lazy-load outside the viewport; index `(org, pipeline_id, stage_id, position_in_stage)` |
| K3 | **Supervision without adequate trail** | Every opening by `manager`+ that is not `owner` generates `audit.action='conversation.viewed_as_supervisor'`; weekly review |
| K4 | **Abusive attendant moves someone else's card** | RLS limits `agent` to edit leads where `owner_user_id=self`; UI hides drag handle on other cards for `agent` |
| K5 | **UX confusion on mobile** | `100dvh`, `safe-area-inset-bottom`, manual testing on iOS Safari + Chrome Android before release |
| K6 | **Simultaneous drag-drop conflict** | Optimistic lock on PATCH (`updated_at` on payload); 2nd request returns 409 with automatic refetch |
| K7 | **Lack of cross-channel context for the attendant** | `crm_lead_links` polymorphic + `<DealSection>` with tabs; test with contact who has requested + ticket |
| K8 | **Realtime hits channel limit** | Consolidate channels by scope; monitor counter by tab |
| K9 | **Round-robin distributes to overworked attendant** | Documented as MVP limitation; manager performs manual reassignment; load balancing is post-MVP |
| K10 | **Quick reply sends raw placeholder** ("Hello {name}") | Pre-flight blocks if mandatory variable is empty; optionals become empty string silently |

---

## 8. Out of Scope (of this sub-PRD)

- Skill-based routing — post-MVP
- Load balancing in routing — post-MVP
- SLA complex timers with auto-scaling — post-MVP
- Pipeline permission (`user_pipeline_access`) — inherited from Sub-PRD 01
- Move lead between pipelines — not supported in MVP
- Templates with categories, usage analytics, A/B — post-MVP
- Scheduled message / send later — post-MVP
- Drag-drop on mobile — post-MVP
- Real-time co-editing of the same card (Figma style) — permanent out-of-scope
- Voice notes native in composer — post-MVP (in MVP only upload)
- Reactions attendant emoji — post-MVP
- Threading within the conversation (Slack style) — does not fit in the context WhatsApp
- Export conversation transcript to PDF — post-MVP

---

## 9. Decisions granted for Spec (Phase 3)

To be decided at `docs/specs/04-spec-pipeline-attendance.md`:

1. Exact payload of each UI component (props of `<ConversationList>`, `<ChatThread>`, `<MessageBubble>`, `<CRMSidePanel>`, `<KanbanBoard>`, `<KanbanCard>`, `<ComposerBar>`)
2. Round-robin implementation (TS worker in `event_log`, Postgres function, or `assignment_queue`)
3. Format of quick replies (jsonb in `pipelines.settings.quick_replies` vs table `message_templates`)
4. Threshold for "delayed" on the card and configurability via pipeline
5. Auto-online/offline policy (heartbeat interval, transition `online→busy`, timeout to `offline`)
6. Virtualization strategy (library + threshold)
7. Layout mobile do `<CRMSidePanel>` (drawer / bottom sheet / tab)
8. Ultimate canonical keyboard shortcuts
9. bulk action UX (shift-click + checkbox; partial error behavior)
10. Final catalog of `audit.action` of this layer (`conversation.claimed/reassigned/closed/reopened/viewed_as_supervisor`, `lead.bulk_*`, `quick_reply.sent`, `pipeline.created`, `stage.created/renamed/removed`)
11. Event names and contracts `event_log` issued
12. Cache strategy do TanStack Query (staleTime, gcTime, refetchOnFocus)
13. Realtime channel limit per tab and consolidation strategy
14. Retry policy on `useSendMessage` on network failure

---

## Anexos

- `docs/research/reference-synthesis.md` (especialmente §3 Data model, §5 Frontend/Realtime, §7 RBAC, §9 Anti-patterns)
- `docs/prd/00-prd-master.md` — overview
- `docs/prd/01-prd-platform-base.md` — auth, RBAC, audit
- `docs/prd/02-prd-customer-360.md` — leads, stages, vocabulary, timeline, custom fields
- `docs/prd/03-prd-whatsapp-waha.md` — conversations, messages, sessions, typing
- `tasks/todo.md` — build workflow
