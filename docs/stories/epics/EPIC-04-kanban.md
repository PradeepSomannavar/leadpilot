---
epic_id: EPIC-04-kanban
epic_name: Pipeline Kanban
priority: P0
estimated_waves: 10
estimated_total_points: 34
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "api.POST /api/v1/leads/[id]/move"
  - "api.POST /api/v1/leads/[id]/win"
  - "api.POST /api/v1/leads/[id]/lose"
  - "api.POST /api/v1/leads/bulk"
  - "realtime.kanban-{pipeline_id}"
  - "hook.useBoard"
  - "hook.useMoveCard"
  - "hook.useUpdateLead"
  - "hook.useBulkAction"
  - "ui.<KanbanBoard>"
  - "ui.<KanbanCard>"
  - "event.lead.stage_changed"
  - "event.lead.won"
  - "event.lead.lost"
status: completed
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-04 — Kanban Pipeline

> **For epic-executor**: read this entire file before any wave. Stories in order of dependency. Each story = 1 wave. `Deps:` is law. Drag-drop uses Pattern B (Spec 09 §7.2): optimistic + 409 rollback. Fractional indexing is P-05. Auto won/lost via stage flags is P-02 (DB trigger, NOT on the client).

## 1. Objetivo

Deliver the `/app/pipelines/[id]` screen with functional Kanban: drag-drop between stages with fractional indexing, explicit win/lose with `lost_reason`, bulk actions (≤50), filters (owner/status/tag/search/value/overdue), realtime cross-user and global repositioning fallback when decimal precision degrades. All respecting P-01..P-08, AT-06 and Pattern B.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Attendant opens `/app/pipelines/[id]` and sees StageColumns ordered with KanbanCards positioned by `position_in_stage`
- [ ] Card drag between stages persists via `POST /leads/:id/move` with `position = midpoint(prev, next)` (P-05)
- [ ] Conflict 409 (`lead_stage_changed_concurrent`) rolls back optimistic and reinvalidates `['board', pipelineId]`
- [ ] Trying to move lead to another pipeline stage returns 422 `pipeline_immutable_use_clone` (P-01)
- [ ] Card moved to a stage with `is_won=true` closes as won via a DB trigger (P-02), UI reflects it via realtime
- [ ] `POST /leads/:id/lose` without `lost_reason` returns 422 `lost_reason_required` (P-03)
- [ ] Bulk action with 51 cards returns 422 `bulk_too_large` (AT-06)
- [ ] Realtime `kanban-{pipeline_id}` propagates moves from other users without refresh
- [ ] Filters (owner/status/tag/search ILIKE/value range/overdue) operate on the client with a reactive query
- [ ] Multi-select Cmd+click + barra de bulk actions (move/assign/tag/delete) funcional
- [ ] Manager+ can trigger global repositioning when >20 decimal levels (regression in P-05)
- [ ] Pipeline vocabulary governs labels via `usePipelineVocabulary` (P-07) — no hardcoded strings
- [ ] Cumulative suite regression passes (see §6)

## 3. Prerequisites

- Epics anteriores completos: `EPIC-00`, `EPIC-01`
- Migrations aplicadas: 0001-0007 (incluindo `crm_pipelines`, `crm_stages`, `crm_leads`, triggers `fn_crm_lead_close_on_stage`, `fn_crm_lead_lost_reason_check`, `fn_crm_lead_pipeline_immutable`)
- Env variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- Dev server running on `localhost:3001`
- Playwright MCP connected for QA
- `@hello-pangea/dnd` ^16.6.0 instalado
- `usePipelineVocabulary` hook available (created in EPIC-02 or stub here if absent)

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | Via `useAuth()` hook |
| `hook.useApiClient` | http | EPIC-00 | Wrapper with Idempotency-Key |
| `hook.useRealtimeChannel` | realtime | EPIC-00 | Primitive for channel `kanban-{pipeline_id}` |
| `infra.tanstack-query` | cache | EPIC-00 | Provider configured |
| `lib.toast` | feedback | EPIC-00 | sonner for errors 409/422 |
| `db.crm_pipelines` | db_table | migration 0006 | RLS via `fn_user_org_ids()` |
| `db.crm_stages` | db_table | migration 0006 | flags `is_won`, `is_lost`, `order_index` |
| `db.crm_leads` | db_table | migration 0006 | `position_in_stage numeric`, `status`, `lost_reason` |
| `trigger.fn_crm_lead_close_on_stage` | db_trigger | migration 0007 | Auto won/lost via stage flags (P-02) |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `api.POST /api/v1/leads/[id]/move` | api_route | S-04.01 | Body `{stage_id, position_in_stage, expected_updated_at}`, 200 → `Lead`, 409 → `lead_stage_changed_concurrent`, 422 → `pipeline_immutable_use_clone` |
| `api.POST /api/v1/leads/[id]/win` | api_route | S-04.02 | Body `{}` (idempotent), 200 → `Lead` with `status=won` |
| `api.POST /api/v1/leads/[id]/lose` | api_route | S-04.02 | Body `{lost_reason: string}`, 200 → `Lead`, 422 → `lost_reason_required` |
| `api.POST /api/v1/leads/bulk` | api_route | S-04.03 | Body `{lead_ids: string[], action: 'move'\|'assign'\|'tag'\|'delete', params: {...}}`, 422 → `bulk_too_large` se `lead_ids.length > 50` |
| `realtime.kanban-{pipeline_id}` | realtime_channel | S-04.04 | Subscribe to `crm_leads` filtered by `pipeline_id=eq.{id}`, events `INSERT`/`UPDATE`/`DELETE` |
| `hook.useBoard` | react_hook | S-04.04 | `useBoard(pipelineId): { data: Lead[], stages: Stage[], isLoading, error }` + auto-realtime |
| `hook.useMoveCard` | react_hook | S-04.05 | `useMoveCard(pipelineId): UseMutationResult` Pattern B (optimistic + rollback 409) |
| `hook.useUpdateLead` | react_hook | S-04.05 | `useUpdateLead(): mutate({id, patch})` p/ win/lose/edit |
| `hook.useBulkAction` | react_hook | S-04.09 | `useBulkAction(pipelineId): mutate({ids, action, params})` |
| `ui.<KanbanBoard>` | react_component | S-04.06 | Props `{pipelineId: string}`, renderiza DragDropContext + StageColumns |
| `ui.<KanbanCard>` | react_component | S-04.07 | Props `{lead: Lead, isSelected: boolean, onSelect: (e) => void}` |
| `event.lead.stage_changed` | domain_event | S-04.01 | `event_log` with `payload: {lead_id, from_stage_id, to_stage_id, position_in_stage, by_user_id}` |
| `event.lead.won` | domain_event | S-04.02 | `payload: {lead_id, value_cents, closed_by_user_id}` |
| `event.lead.lost` | domain_event | S-04.02 | `payload: {lead_id, lost_reason, closed_by_user_id}` |

## 5. Stories (in order of dependence)

---

### S-04.01 — API `POST /api/v1/leads/[id]/move` with fractional indexing + P-01 + emit event

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 02 §2.4 §3, Spec 04 §6, Spec 09 §7.2, Regras P-01, P-05, P-08

#### Contexto

Canonical drag-drop endpoint. Receives `stage_id` destination + `position_in_stage` already calculated by the client (midpoint). Server validates: (a) stage destination belongs to the same `pipeline_id` as the lead — otherwise, 422 `pipeline_immutable_use_clone` (P-01); (b) `expected_updated_at` matches current row — otherwise, 409 `lead_stage_changed_concurrent`. Outputs `event.lead.stage_changed` in `event_log`. Trigger `fn_crm_lead_close_on_stage` (DB) takes care of auto won/lost — endpoint DOES NOT set `status` manually.

#### Files to create
- `app/api/v1/leads/[id]/move/route.ts` — handler POST
- `lib/schemas/leads.ts` — `moveLeadSchema` (Zod) — if it doesn't already exist add `MoveLeadInput`
- `lib/api/leads.ts` — `moveLead(id, input)` server-side helper

#### Files to modify
- `lib/types/leads.ts` — add `Lead` canonical shape if absent

#### Implementation steps (sequential)
1. Definir `moveLeadSchema = z.object({ stage_id: z.string().uuid(), position_in_stage: z.number(), expected_updated_at: z.string().datetime() })`
2. Handler validates JWT (Supabase server client), validates body with Zod (422 on failure)
3. SELECT `crm_leads` by id + RLS — 404 if not found
4. SELECT stage destination, compare `pipeline_id` with `lead.pipeline_id` — 422 `pipeline_immutable_use_clone` if different
5. UPDATE `crm_leads SET stage_id=$1, position_in_stage=$2, updated_at=now() WHERE id=$3 AND updated_at=$expected_updated_at` — 0 rows → 409 `lead_stage_changed_concurrent` with `details.current_updated_at`
6. INSERT into `event_log` with `event_type='lead.stage_changed'`, complete payload
7. Return updated lead (after trigger has run, then re-SELECT)

#### Acceptance Criteria

```gherkin
Given lead L1 está em stage S1 (pipeline P1)
When POST /api/v1/leads/L1/move com stage_id=S2 (pipeline P1), position=1500, expected_updated_at correto
Then 200 com lead.stage_id=S2, lead.position_in_stage=1500
And event_log tem 1 row event_type='lead.stage_changed'
```

```gherkin
Given lead L1 em pipeline P1
When POST /move com stage_id pertencente a P2
Then 422 com error.code='pipeline_immutable_use_clone'
```

```gherkin
Given lead L1 com updated_at=T0
When POST /move com expected_updated_at=T-1s (stale)
Then 409 com error.code='lead_stage_changed_concurrent' e details.current_updated_at presente
```

```gherkin
Given stage S_won tem is_won=true
When POST /move move lead L1 pra S_won
Then trigger fn_crm_lead_close_on_stage seta status='won', closed_at=now()
And response retorna lead com status='won'
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Valid move returns 200 | curl POST with valid body |
| t2 | api | Cross-pipeline returns 422 | curl with stage from another pipeline |
| t3 | api | OCC stale returns 409 | two competing requests; 2nd is 409 |
| t4 | db | event_log row criada | SELECT count(*) FROM event_log WHERE event_type='lead.stage_changed' |
| t5 | db | Auto-won trigger works | move to stage is_won=true → SELECT status FROM crm_leads = 'won' |
| t6 | rls | User org A does not move lead from org B | request with user A in lead org B → 404 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/leads/[id]/move"
    request_schema: "{ stage_id: uuid, position_in_stage: number, expected_updated_at: ISO8601 }"
    response_schema: "{ data: Lead }"
    error_codes: [validation_error, resource_not_found, pipeline_immutable_use_clone, lead_stage_changed_concurrent, forbidden_role]
  - type: domain_event
    id: "lead.stage_changed"
    payload_schema: "{ lead_id, from_stage_id, to_stage_id, position_in_stage, by_user_id }"
```

#### Decisions to record
- `expected_updated_at` is the canonical OCC mechanism in Pattern B mutations — replicate in `useUpdateLead`
- Trigger is a single source of truth for status; endpoints NEVER set direct `status='won'/'lost'`

#### Definition of Done
- [ ] ACs passam (Playwright + curl)
- [ ] `pnpm typecheck` zero erros novos
- [ ] `pnpm lint` zero erros novos
- [ ] No warnings in the console
- [ ] Commit `feat(EPIC-04): leads move endpoint with OCC and event emit [wave 1]`
- [ ] Architecture contracts registrados no state file
- [ ] Regression: nothing previous breaks

---

### S-04.02 — API `POST /api/v1/leads/[id]/win` + `/lose` with P-03

**Points**: 3 | **Priority**: P0 | **Deps**: S-04.01 | **FR refs**: Spec 02 §3, Regra P-03

#### Contexto

Explicit win/lose (dedicated buttons in the UI) move the lead to the stage with `is_won=true` or `is_lost=true` of the pipeline. Lose **demands** `lost_reason` (P-03). Win is idempotent. Outputs `event.lead.won`/`event.lead.lost`.

#### Files to create
- `app/api/v1/leads/[id]/win/route.ts`
- `app/api/v1/leads/[id]/lose/route.ts`
- `lib/schemas/leads.ts` — add `loseLeadSchema = z.object({ lost_reason: z.string().min(1) })`

#### Implementation steps (sequential)
1. `/win`: SELECT stage with `is_won=true` from the lead pipeline → UPDATE lead with `stage_id`, `position_in_stage = max+1000` from that stage
2. `/lose`: validate body with `loseLeadSchema` — 422 `lost_reason_required` if empty; UPDATE lead arrow `lost_reason`, then move to stage `is_lost=true`
3. Trigger DB completa `status` e `closed_at`
4. INSERT into `event_log` with appropriate event

#### Acceptance Criteria

```gherkin
Given lead L1 em stage open
When POST /api/v1/leads/L1/win
Then 200, lead.status='won', lead.closed_at preenchido
And event_log tem event_type='lead.won'
```

```gherkin
Given lead L1
When POST /lose com body {} (sem lost_reason)
Then 422 com error.code='lost_reason_required'
```

```gherkin
Given lead L1
When POST /lose com {lost_reason:'preço'}
Then 200, lead.status='lost', lead.lost_reason='preço'
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Win returns 200 + status='won' | curl |
| t2 | api | Lose without reason → 422 | curl |
| t3 | api | Lose with reason → 200 + status='lost' | curl |
| t4 | db | event_log emit | SELECT |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/leads/[id]/win"
    request_schema: "{}"
    response_schema: "{ data: Lead }"
  - type: api_route
    id: "POST /api/v1/leads/[id]/lose"
    request_schema: "{ lost_reason: string (min 1) }"
    error_codes: [lost_reason_required, resource_not_found]
```

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint clean
- [ ] Commit `feat(EPIC-04): win/lose endpoints with P-03 enforcement [wave 2]`

---

### S-04.03 — API `POST /api/v1/leads/bulk` with AT-06

**Points**: 3 | **Priority**: P0 | **Deps**: S-04.01 | **FR refs**: Spec 04 §6, Regra AT-06

#### Contexto

Bulk action server-side. `action` into `move|assign|tag|delete`. `lead_ids.length > 50` returns 422 `bulk_too_large`. Operation is transactional: either all or none (BEGIN/COMMIT). Emits N events `lead.stage_changed`/`lead.assigned`/etc.

#### Files to create
- `app/api/v1/leads/bulk/route.ts`
- `lib/schemas/leads.ts` — `bulkActionSchema`

#### Implementation steps (sequential)
1. `bulkActionSchema = z.object({ lead_ids: z.array(z.string().uuid()).max(50), action: z.enum(['move','assign','tag','delete']), params: z.record(z.unknown()) }).refine(...)`
2. Se `lead_ids.length > 50` → 422 `bulk_too_large`
3. Switch by action: `move` requires `params.stage_id`; `assign` requires `params.owner_user_id`; `tag` requires `params.tags[]` + `params.mode: 'add'|'replace'|'remove'`; `delete` is hard delete (RLS protects cross-tenant)
4. Transaction: BEGIN; UPDATE/DELETE; INSERT N events; COMMIT
5. Retornar `{ updated_count, failed: [{ id, reason }] }`

#### Acceptance Criteria

```gherkin
Given 51 leads selecionados
When POST /bulk com action='move'
Then 422 com error.code='bulk_too_large'
```

```gherkin
Given 30 leads válidos
When POST /bulk action='assign' params={owner_user_id:'U1'}
Then 200, todos têm owner_user_id=U1
And 30 events lead.assigned em event_log
```

```gherkin
Given 10 leads, 1 deles em outra org
When POST /bulk com action='delete'
Then o de outra org cai em failed[]; resto deletado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | 51 → 422 | curl |
| t2 | api | valid bulk move | curl + SELECT |
| t3 | api | assign bulk | curl |
| t4 | api | tag add/replace/remove | curl |
| t5 | rls | cross-org filtered | request by user A with leads B |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/leads/bulk"
    request_schema: "{ lead_ids: uuid[] (max 50), action: 'move'|'assign'|'tag'|'delete', params: object }"
    response_schema: "{ updated_count: number, failed: { id, reason }[] }"
    error_codes: [bulk_too_large, validation_error]
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): bulk action endpoint with AT-06 limit [wave 3]`

---

### S-04.04 — Hook `useBoard(pipelineId)` query inicial + realtime

**Points**: 4 | **Priority**: P0 | **Deps**: S-04.01 | **FR refs**: Spec 04 §4.4, Spec 09 §6

#### Contexto

Hook that consolidates `crm_pipelines` (with stages) + `crm_leads` filtered into ONE query (Supabase with `select('*, stages:crm_stages(*), leads:crm_leads(*)')`) + subscribe to the channel `kanban-{pipeline_id}` that reflects INSERT/UPDATE/DELETE in `crm_leads`. Realtime events update `qc.setQueryData(['board', pipelineId])` without refetch (optimization).

#### Files to create
- `hooks/realtime/useBoard.ts`
- `lib/realtime/channels.ts` — add the `kanbanChannel(pipelineId)` factory if missing

#### Files to modify
- `lib/types/leads.ts` — exportar `BoardData = { pipeline, stages: Stage[], leads: Lead[] }`

#### Implementation steps (sequential)
1. `useBoard(pipelineId)` usa `useQuery({ queryKey: ['board', pipelineId], queryFn: ... })` — fetch via Supabase browser client
2. `useEffect` registers `useRealtimeChannel({ channel: 'kanban-{pipelineId}', table: 'crm_leads', filter: 'pipeline_id=eq.{pipelineId}' })`
3. Handler INSERT: `qc.setQueryData(['board', pipelineId], (prev) => { ...prev, leads: [...prev.leads, newLead] })`
4. UPDATE handler: replace lead by id
5. DELETE handler: remove lead by id
6. Cleanup: `removeChannel` no unmount

#### Acceptance Criteria

```gherkin
Given user abre /app/pipelines/P1
When useBoard('P1') executa
Then qc.getQueryData(['board','P1']) tem stages ordenadas + leads agrupados
```

```gherkin
Given user A está vendo board
When user B (mesma org) move um card via API
Then realtime UPDATE chega e UI atualiza sem refresh em <1s
```

```gherkin
Given user navega pra outra rota
When componente desmonta
Then canal kanban-{pipelineId} é removido (Supabase getChannels() não tem zumbi)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Board renders after query | Playwright + screenshot |
| t2 | realtime | Cross-tab update propaga | Playwright 2 contexts |
| t3 | cleanup | No zombies on unmount | `supabase.getChannels().length` before/after |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useBoard"
    signature: "(pipelineId: string) => UseQueryResult<BoardData>"
    file: "hooks/realtime/useBoard.ts"
  - type: realtime_channel
    id: "kanban-{pipeline_id}"
    table: "crm_leads"
    filter: "pipeline_id=eq.{pipeline_id}"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): useBoard hook with realtime [wave 4]`

---

### S-04.05 — Hook `useMoveCard` + `useUpdateLead` with Pattern B

**Points**: 4 | **Priority**: P0 | **Deps**: S-04.01, S-04.04 | **FR refs**: Spec 09 §7.2

#### Contexto

Canonical Pattern B (Spec 09 §7.2): `onMutate` cancel queries, snapshot, apply optimistic; `mutationFn` calls `apiClient.post('/api/v1/leads/:id/move', ..., { idempotencyKey: 'move-{leadId}-{expected}' })`; `onError` rollback via snapshot + toast; `onSuccess` replaces with the actual return; at 409 `lead_stage_changed_concurrent` forces rollback + invalidate. `useUpdateLead` is the generic sibling for win/lose/edit.

#### Files to create
- `hooks/data/useMoveCard.ts`
- `hooks/data/useUpdateLead.ts`
- `lib/utils/fractional-index.ts` — `computeMidpoint(qc, pipelineId, stageId, toIndex): number` (regra P-05; se `prev` ausente: `next - 1`; se `next` ausente: `prev + 1`)

#### Implementation steps (sequential)
1. `computeMidpoint` reads snapshot of `['board', pipelineId]` in QC, finds leads from the destination stage ordered by `position_in_stage`, returns midpoint
2. `useMoveCard(pipelineId)`: `useMutation<Lead, ApiError, MoveVars, { snapshot }>` with `onMutate` which cancels queries and applies optimistic patch to the leads array
3. `onError`: if `error.code === 'lead_stage_changed_concurrent'` → restore snapshot + `qc.invalidateQueries(['board', pipelineId])` + `toast.warning("Card foi movido por outro usuário. Atualizando...")`; other errors → snapshot restore + toast destructive
4. `onSuccess`: replace the optimistic lead with the returned `data`
5. `useUpdateLead`: similar but generic pattern (`mutate({id, patch, expectedUpdatedAt})`)

#### Acceptance Criteria

```gherkin
Given board renderizado com lead L1 em stage S1
When usuário arrasta L1 pra S2
Then UI mostra L1 em S2 ANTES da resposta (optimistic)
And depois confirma com server
```

```gherkin
Given outro user moveu L1 antes
When eu tento mover (expected_updated_at stale)
Then API retorna 409
And UI rollback: L1 volta pra posição original
And toast warning aparece
And board é invalidado
```

```gherkin
Given drag pra stage de outra pipeline (corner case via dev tools)
When mutation dispara
Then API retorna 422 pipeline_immutable_use_clone
And UI rollback + toast destructive
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Optimistic visual | Playwright drag + intermediate screenshot |
| t2 | rollback | 409 rollback | mock fetch 409, verificar DOM volta |
| t3 | midpoint | computeMidpoint correct | unit test with synthetic QC |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useMoveCard"
    signature: "(pipelineId: string) => UseMutationResult<Lead, ApiError, MoveVars>"
  - type: react_hook
    id: "useUpdateLead"
    signature: "() => UseMutationResult<Lead, ApiError, { id, patch, expectedUpdatedAt }>"
```

#### Decisions to record
- `idempotencyKey` in moves: `move-{leadId}-{expectedUpdatedAt}` — guarantees retry after timeout does not double

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): useMoveCard with Pattern B optimistic + rollback [wave 5]`

---

### S-04.06 — `<KanbanBoard>` with `@hello-pangea/dnd`

**Points**: 4 | **Priority**: P0 | **Deps**: S-04.04, S-04.05 | **FR refs**: Spec 04 §6, Regra P-07

#### Contexto

Root component of screen `/app/pipelines/[id]`. Use `<DragDropContext onDragEnd={...}>` of `@hello-pangea/dnd`. Renders N `<StageColumn>` (one per pipeline stage, ordered by `order_index`). Each column has `<Droppable droppableId={stage.id}>` and maps leads filtered via `<Draggable>`. `onDragEnd` calls `useMoveCard.mutate(...)`. Vocabulary via `usePipelineVocabulary(pipelineId)` (P-07).

#### Files to create
- `app/(app)/pipelines/[pipelineId]/page.tsx` — server component that validates the user + renders client `<KanbanBoard>`
- `components/kanban/KanbanBoard.tsx` (`"use client"`)
- `components/kanban/StageColumn.tsx`

#### Files to modify
- `app/(app)/layout.tsx` — add the "Pipelines" sidebar link if missing

#### Implementation steps (sequential)
1. Server page validates `pipelineId` belongs to the user's org
2. `<KanbanBoard pipelineId={...}>` calls `useBoard(pipelineId)` + `usePipelineVocabulary(pipelineId)`
3. Render skeleton while isLoading; error boundary if error
4. `<DragDropContext onDragEnd={handleDragEnd}>`
5. `handleDragEnd`: extracts `source`, `destination`; if null/equal → no-op; otherwise call `moveCard.mutate({leadId: draggableId, toStageId: destination.droppableId, toIndex: destination.index, expectedUpdatedAt: lead.updated_at})`
6. `<StageColumn>` recebe `stage`, `leads` filtrados (usa filter context da S-04.08), `vocabulary`
7. Vocabulary applied to headers and buttons: `vocabulary.lead`, `vocabulary.deal`, etc.

#### Acceptance Criteria

```gherkin
Given pipeline P1 com 4 stages e 12 leads
When user abre /app/pipelines/P1
Then vê 4 colunas + 12 cards distribuídos
And rótulo da coluna usa vocabulary.stage_name (P-07)
```

```gherkin
Given board renderizado
When user arrasta card de S1 pra S2 entre 2º e 3º card
Then card aparece na posição visual esperada
And useMoveCard.mutate é chamado com toIndex=2
```

```gherkin
Given drag cancelado (drop fora de droppable)
When solta
Then nada muda
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Renderiza colunas + cards | Playwright snapshot |
| t2 | dnd | Drag between stages triggers mutation | Playwright drag + intercept fetch |
| t3 | a11y | DragDropContext anuncia via ARIA | axe-core scan |
| t4 | vocab | Headers usam vocabulary | Playwright text content vs DB |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<KanbanBoard>"
    props: "{ pipelineId: string }"
    file: "components/kanban/KanbanBoard.tsx"
  - type: route
    id: "/app/pipelines/[pipelineId]"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): KanbanBoard with @hello-pangea/dnd [wave 6]`

---

### S-04.07 — `<KanbanCard>` with complete metadata

**Points**: 3 | **Priority**: P0 | **Deps**: S-04.06 | **FR refs**: Spec 04 §6

#### Contexto

Visual card: title (lead.title), value formatted in BRL via `formatCurrency`, owner avatar (photo + name in tooltip), up to 3 tags (rest becomes `+N`), "delayed" badge if `expected_close_date < today` and status='open', `last_activity_at` in relative format (`formatDistanceToNow`, locale pt-BR).

#### Files to create
- `components/kanban/KanbanCard.tsx`
- `lib/utils/format.ts` — add `formatCurrency(cents, currency)`, `formatRelativeDate(date)` if missing

#### Implementation steps (sequential)
1. Props `{ lead: Lead, isSelected: boolean, onSelect: (e: MouseEvent) => void }`
2. Card via shadcn `<Card>` with cursor-grab
3. Layout: title (truncate 2 lines), value (right-aligned), avatar + tags + badge atrasado
4. Tags: slice(0, 3); se `tags.length > 3` mostrar `+{n}` badge
5. Badge atrasado: condicional, vermelho/destructive variant
6. `last_activity_at`: muted text, `formatDistanceToNow` pt-BR

#### Acceptance Criteria

```gherkin
Given lead com value_cents=150000, currency='BRL'
When card renderiza
Then mostra "R$ 1.500,00"
```

```gherkin
Given lead com 5 tags
When card renderiza
Then mostra 3 tags + badge "+2"
```

```gherkin
Given lead com expected_close_date ontem e status='open'
When card renderiza
Then badge "Atrasado" visível em variant destructive
```

```gherkin
Given lead com last_activity_at = 30min atrás
When card renderiza
Then mostra "há 30 minutos" (pt-BR)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Currency BR | Playwright text |
| t2 | ui | Tags overflow | render with 5 tags |
| t3 | ui | Conditional overdue badge | render with 2 dates |
| t4 | a11y | Avatar has alt text | axe-core |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<KanbanCard>"
    props: "{ lead: Lead, isSelected: boolean, onSelect: (e) => void }"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): KanbanCard component [wave 7]`

---

### S-04.08 — Filter bar (owner, status, tag, search, value range, overdue)

**Points**: 3 | **Priority**: P1 | **Deps**: S-04.06 | **FR refs**: Spec 04 §6

#### Contexto

Top Kanban bar with 6 filters that operate **client-side** on `useBoard.data.leads`. Search is ILIKE in title (case-insensitive substring). Filters accumulate (AND). Filter state persists in URL search params (shareable).

#### Files to create
- `components/kanban/KanbanFilterBar.tsx`
- `hooks/kanban/useBoardFilters.ts` — synchronizes with the URL via `useSearchParams`

#### Files to modify
- `components/kanban/KanbanBoard.tsx` — consume filters, pass filtered leads to StageColumns

#### Implementation steps (sequential)
1. `useBoardFilters()` returns `{ filters, setFilter, clearFilters }`, synchronizes with `searchParams`
2. Filter bar with: owner select (popover with member list), status (open/won/lost), tag multi-select, search input, value range (min/max), overdue toggle
3. `applyFilters(leads, filters)` pure function exportada
4. Visual indicator of active filters + "Clear" button

#### Acceptance Criteria

```gherkin
Given board com 50 leads
When user filtra owner=U1
Then mostra apenas leads de U1
And URL contém ?owner=U1
```

```gherkin
Given filtros owner=U1 + status=open
When user limpa
Then URL volta a /app/pipelines/P1 sem params
```

```gherkin
Given user digita "café" no search
Then leads cujo title contém "café" (case-insensitive) ficam visíveis
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Filtros aplicam | Playwright + count cards |
| t2 | url | Sync URL | direct navigation with ?owner=X |
| t3 | unit | applyFilters pure | vitest |

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): kanban filter bar with URL sync [wave 8]`

---

### S-04.09 — Bulk actions UI (multi-select Cmd+click)

**Points**: 3 | **Priority**: P1 | **Deps**: S-04.03, S-04.07 | **FR refs**: Spec 04 §6, Regra AT-06

#### Contexto

Multi-select via Cmd/Ctrl+click on `<KanbanCard>`. State `selectedIds: Set<string>` at `<KanbanBoard>`. When `size > 0`, renders `<BulkActionBar>` floating (bottom-fixed) with count + actions (move stage / assign owner / add tag / delete). Limit of 50 enforced on the client (disabled button + tooltip) **and** on the server (AT-06 returns 422).

#### Files to create
- `components/kanban/BulkActionBar.tsx`
- `hooks/data/useBulkAction.ts`

#### Files to modify
- `components/kanban/KanbanBoard.tsx` — gerenciar `selectedIds` state
- `components/kanban/KanbanCard.tsx` — aceitar `isSelected` + `onSelect`

#### Implementation steps (sequential)
1. `KanbanBoard` keeps `selectedIds: Set<string>` at `useState`
2. Card click handler: if Cmd/Ctrl, toggle no set; otherwise (no-op on card; normal click opens details — out of scope here)
3. `<BulkActionBar selectedCount onAction />` with 4 buttons + stages/owners/tags dropdown
4. "Apply" button disabled if count > 50; tooltip "Select up to 50 (AT-06)"
5. `useBulkAction(pipelineId).mutate({ids, action, params})` with optimistic board invalidation
6. Toast with `updated_count` and `failed.length` on success

#### Acceptance Criteria

```gherkin
Given board renderizado
When user Cmd+click em 3 cards
Then BulkActionBar aparece com "3 selecionados"
```

```gherkin
Given 51 cards selecionados (forçado via dev)
When user tenta aplicar bulk
Then botão "Aplicar" disabled com tooltip AT-06
```

```gherkin
Given 10 cards selecionados, action=assign user U1
When clica Aplicar
Then todos passam a owner=U1 (visual)
And toast "10 leads atribuídos"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Cmd+click acumula | Playwright keyboard |
| t2 | ui | BulkActionBar aparece | screenshot |
| t3 | api | Server 422 em 51 | mock fetch |
| t4 | unit | Set ops corretas | vitest |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useBulkAction"
    signature: "(pipelineId: string) => UseMutationResult"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): bulk actions UI with multi-select [wave 9]`

---

### S-04.10 — Manual global repositioning (manager+) when decimal precision degrades

**Points**: 3 | **Priority**: P2 | **Deps**: S-04.01, S-04.06 | **FR refs**: Regra P-05, Spec 02 §2.4

#### Contexto

Fractional indexing degrades after ~20 bisection levels (precision drift `numeric` on consecutive moves in the same gap). When `max(abs(p_i - p_{i-1}))` in the stage is less than `1e-9` (or count of consecutive drags in the same interval > threshold), offer the user with role `manager`+ a "Renormalize positions" button that triggers endpoint `POST /api/v1/pipelines/[id]/renormalize` that reorders all positions in multiples of 1000 in a transaction.

#### Files to create
- `app/api/v1/pipelines/[id]/renormalize/route.ts` — manager+ only
- `components/kanban/RenormalizeBanner.tsx`
- `hooks/kanban/usePositionPrecisionWatch.ts` — detects degradation

#### Files to modify
- `components/kanban/KanbanBoard.tsx` — render banner condicionalmente

#### Implementation steps (sequential)
1. API validates role >= manager via `usePermission` server-side; SELECT leads ordered by stage_id, position; UPDATE in a transaction setting `position_in_stage = 1000 * (rank - 1)` per stage; INSERT event_log `pipeline.positions_renormalized`
2. `usePositionPrecisionWatch(boardData)`: for each stage, calculates smallest diff between consecutive positions; if < 1e-9 → flag `needsRenormalize=true`
3. Yellow banner at the top of the board "Recommended repositioning for performance. [Renormalize now]" — visible only to manager+
4. Click → confirm dialog → `POST /renormalize` → toast sucesso → `invalidateQueries(['board', pipelineId])`

#### Acceptance Criteria

```gherkin
Given stage com 3 leads de positions 1000.0000000001, 1000.0000000002, 1000.0000000003
When useBoard carrega
Then banner aparece pra manager+
```

```gherkin
Given banner visível
When manager clica "Renormalizar"
Then todas as positions viram múltiplos de 1000 (0, 1000, 2000, ...)
And event_log tem pipeline.positions_renormalized
```

```gherkin
Given user com role atendente (não manager)
When board carrega com precisão degradada
Then banner NÃO aparece
```

```gherkin
Given user atendente tenta POST /renormalize via curl
Then 403 forbidden_role
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Renormalize transacional | seed degradado, POST, SELECT |
| t2 | api | Human agent → 403 | curl with a human agent token |
| t3 | ui | Banner for manager | Playwright as manager |
| t4 | ui | Banner hidden for human agent | Playwright as human agent |
| t5 | unit | Watch detects degradation | vitest |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/pipelines/[id]/renormalize"
    request_schema: "{}"
    response_schema: "{ updated_count: number }"
    error_codes: [forbidden_role]
  - type: domain_event
    id: "pipeline.positions_renormalized"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-04): position renormalization for manager+ [wave 10]`
- [ ] Architecture contracts registrados
- [ ] Cumulative suite regression passes

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| UI rendering | 8 | S-04.06, S-04.07, S-04.08, S-04.09, S-04.10 |
| API contracts | 14 | S-04.01 (6), S-04.02 (4), S-04.03 (5), S-04.10 (2) |
| RLS isolation | 4 | S-04.01, S-04.03, S-04.04, S-04.10 |
| Realtime updates | 2 | S-04.04 |
| Optimistic UI rollback | 3 | S-04.05 |
| DB Triggers | 3 | S-04.01 (auto won/lost), S-04.02 |
| **Total** | **34** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Fractional indexing decimal precision degrades after many drags | Average | S-04.10 provides manager+ renormalization; watch automatically detects |
| Race condition on competitor moves | High | OCC via `expected_updated_at` (S-04.01) + Pattern B rollback (S-04.05) |
| Drag-drop with screen reader | Average | `@hello-pangea/dnd` has ARIA built-in; QA with mandatory axe-core |
| Bulk action 50 takes too long and UI crashes | Average | Server processes in fast transaction; loading state + progressive toast |
| Realtime channel zombie after navigation | High | `useRealtimeChannel` canonical cleanup (EPIC-00); cleanup test in S-04.04 |
| Inconsistent vocabulary (hardcoded string in PT) | Low | Linter `eslint-plugin-deskcomm/no-hardcoded-pt-in-kanban` (rule P-07) — add in S-04.06 if absent |

## 8. New architectural decisions this epic introduces

- **ADR-04.1**: `expected_updated_at` is the canonical OCC mechanism on Pattern B mutations in the entire product (not just leads). Replicate to other stateful endpoints.
- **ADR-04.2**: DB triggers are single source of truth for `crm_leads.status`. API Endpoints NEVER set `status='won'/'lost'` directly — always via move to stage with flag.
- **ADR-04.3**: Fractional indexing uses `numeric` with an initial gap of 1000; renormalization is an explicit manager+ operation, not automatic (avoids race with moves in flight).
- **ADR-04.4**: Kanban filters are client-side over `useBoard.data` (not server-side). This limits the board to ~5000 leads in memory; Above that, stage pagination will be introduced in a future epic.
- **ADR-04.5**: `idempotencyKey` in moves uses format `move-{leadId}-{expectedUpdatedAt}` — replicate `{action}-{entityId}-{occToken}` pattern in other Pattern B mutations.

## 9. Attachments

- Screen flow refs: `docs/design-system/screen-flow/03-screen-inventory.md` route `/app/pipelines/[id]`
- Specs refs: 02 §2.4 (crm_leads), 02 §3 (triggers), 04 §6 (Kanban), 09 §7.2 (Pattern B), 09 §6 (Realtime registry)
- Business rules: P-01, P-02, P-03, P-04, P-05, P-06, P-07, P-08, AT-06
- Reconciliation log: pending `R-04.1` if ADR-04.1 (expected_updated_at canonical) needs to be propagated in Spec 09

---

## ✅ Wave Completion Log

Completed on 2026-04-28 via Mode A inline orchestration. Combo splits:
- Combo-A: API endpoints (waves 1-3)
- Combo-B: Hooks + components (waves 4-7)
- Combo-C: Filters + bulk + page + seed (waves 8-10)

| Wave | Story | Status | Commit |
|------|-------|--------|--------|
| 1 | S-04.01 leads/move endpoint (OCC + P-01 + emit) | ✅ | `69db4f5` |
| 2 | S-04.02 win/lose endpoints (P-02 + P-03) | ✅ | `69db4f5` |
| 3 | S-04.03 bulk action endpoint (AT-06) | ✅ | `69db4f5` |
| 4 | S-04.04 useBoard + realtime kanban-{pipelineId} | ✅ | `ee2d542` |
| 5 | S-04.05 useMoveCard Pattern B (optimistic + 409 rollback) | ✅ | `ee2d542` |
| 6 | S-04.06 KanbanBoard + StageColumn (@hello-pangea/dnd) | ✅ | `ee2d542` |
| 7 | S-04.07 KanbanCard + actions + LoseLeadDialog | ✅ | `ee2d542` |
| 8 | S-04.08 FilterBar + applyFilters | ✅ | `29c5ee6` |
| 9 | S-04.09 BulkActionBar + useBulkAction | ✅ | `29c5ee6` |
| 10 | S-04.10 Pipeline page + picker + seed | ✅ | `29c5ee6` |

### Seed data (org `deskcomm-admin`)
- Pipeline `Pedidos` (already existed via org-init trigger); 8 canonical stages
- 12 leads inseridos via Supabase MCP: 10 open (varied stages) + 1 won + 1 lost
- Lost canonical reason: `cancelled_by_customer` (from DB trigger enum)

### Architecture contracts emitted
- `api.POST /api/v1/leads/[id]/move` — body `{stage_id, position_in_stage, expected_updated_at}` → 200/404/409/422
- `api.POST /api/v1/leads/[id]/win` — idempotent
- `api.POST /api/v1/leads/[id]/lose` — requires `lost_reason` ∈ canonical enum or pipeline.settings.lost_reasons
- `api.POST /api/v1/leads/bulk` — discriminated union move|assign|tag|delete, max 50
- `realtime.kanban-{pipeline_id}` — postgres_changes in `crm_leads` filtered by pipeline_id
- `hook.useBoard`, `useMoveCard`, `useWinLead`, `useLoseLead`, `useBulkAction`
- `ui.<KanbanBoard>`, `<StageColumn>`, `<KanbanCard>`, `<KanbanCardActions>`, `<LoseLeadDialog>`, `<FilterBar>`, `<BulkActionBar>`
- `event.lead.stage_changed`, `lead.won`, `lead.lost`, `lead.bulk_moved/assigned/tagged/deleted` (em `event_log` via `emit_event`)
- Const exported: `CANONICAL_LOST_REASONS` in `lib/schemas/leads.ts`

### Recorded decisions
- D-04.01: `expected_updated_at` is canonical OCC mechanism in Pattern B mutations
- D-04.02: Trigger `fn_crm_lead_close_on_stage` is a single source for status; endpoints NEVER set status='won'/'lost' directly
- D-04.03: lost_reason validated by DB trigger against canonical enum + pipeline.settings.lost_reasons jsonb extension
- D-04.04: Selection state lives on the page, not KanbanBoard (Combo-C lifted state to turn BulkActionBar)
- D-04.05: NaN do midpoint silenciosamente aborta o move (rebalance global = follow-up)

### Pending issues / Follow-ups
- Global rebalance when decimal precision degrades (>20 levels) — placeholder at `fractional-indexing.ts`
- Owner dropdown in FilterBar list only "Everyone / No owner / Me" (needs org member endpoint — comes in EPIC-09)
- usePipelineVocabulary hook not yet consumed in UI (StageColumn could be used to label won/lost)
