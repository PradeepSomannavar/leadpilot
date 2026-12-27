---
epic_id: EPIC-05-customer-360
epic_name: Customer 360 + Contacts
priority: P0
estimated_waves: 9
estimated_total_points: 28
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "api.GET /api/v1/contacts"
  - "api.POST /api/v1/contacts"
  - "api.PATCH /api/v1/contacts/[id]"
  - "api.GET /api/v1/contacts/[id]"
  - "api.GET /api/v1/contacts/[id]/timeline"
  - "api.POST /api/v1/lgpd/anonymize"
  - "api.GET /api/v1/merge_queue"
  - "api.POST /api/v1/merge_queue/[id]/resolve"
  - "hook.useContact"
  - "hook.useTimeline"
  - "hook.useUpdateContact"
  - "hook.useAnonymizeContact"
  - "hook.useMergeQueue"
  - "ui.<TimelineView>"
  - "ui.<CustomFieldsEditor>"
  - "ui.<MergeDialog>"
  - "route./app/contacts"
  - "route./app/contacts/[id]"
status: completed
completion: partial
created_at: 2026-04-28
completed_at: 2026-04-28
owner: Rafael Melgaço
deferred:
  - "S-05.01: CPF at-rest encryption (encrypt_cpf RPC missing) — deferred from Combo-A"
  - "S-05.01: Cursor HMAC signing — deferred"
  - "S-05.01: resolveContact dedup pipeline on POST — deferred"
  - "S-05.07: merge_queue resolve endpoint + full MergeDialog wiring — read-only scaffold delivered, mutation deferred"
---

## Wave Completion Log

- **2026-04-28** — Combo-A (waves 1, 2, 8): API CRUD `/api/v1/contacts`, timeline endpoint, LGPD anonymize endpoint shipped (commit 8eb5951). Documented deferrals: CPF encryption, cursor HMAC, resolveContact dedup pipeline.
- **2026-04-28** — Combo-B (waves 3, 4, 5, 6, 7, 9): UI layer shipped — hooks (`useContactList`, `useContact`, `useTimeline`, `useUpdateContact`, `useCreateContact`, `useAnonymizeContact`), `/app/contacts` list page with search/tag/source filters + cursor pagination, `/app/contacts/[id]` detail with overview/timeline/LGPD tabs, `<TimelineView>` with 5 source_modules + grouped-by-day rendering, `<NewContactDialog>` and `<EditContactDialog>` with Zod validation, `<AnonymizeDialog>` two-step confirmation, `<CustomFieldsEditor>` scaffolded for 10 field types (not wired yet — EPIC-09/10), `<MergeDialog>` read-only scaffold (resolve endpoint deferred), `<AnonymizedBanner>` integrated into detail page header. 5 contacts seeded for QA.


# EPIC-05 — Customer 360 + Contacts

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law.
>
> Canonical Schema (contacts, crm_lead_activities, crm_lead_links, merge_queue) is assumed applied by Spec 02 §13 (migrations 020–035). Triggers `fn_update_last_activity_at`, `fn_emit_event_on_lead_change`, RLS, `decrypt_cpf` already exist. This epic builds **API + UI + lightweight workers** on top of this schema.

## 1. Objetivo

Deliver functional Customer 360: contact list and details with unified polymorphic timeline (whatsapp / nuvemshop / crm / ai / system), custom fields editor directed by `pipeline.settings.fields`, merge queue resolvable by manager+, and irreversible anonymization endpoint LGPD (rule L-04). In the end, any attendant finds a customer in ≤1 search and sees the complete story on one screen.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Attendant lists contacts in `/app/contacts` with search by name/email/phone/CPF and tag+source filters, cursor pagination (HMAC, rule Spec 02 §9.3).
- [ ] Detail `/app/contacts/[id]` shows ContactInfo + TimelineView (≥5 polymorphic types) + OrdersList + LeadsList in <500ms p95.
- [ ] PATCH in contact validates E.164 (regex `^\+\d{8,15}$`) and CPF (check digit) with structured error 422.
- [ ] Custom Fields Editor reads `crm_pipelines.settings.fields[]` and renders a Zod-validated form for the 10 supported types (Spec 02 §6.2).
- [ ] Manager+ resolves item from `merge_queue` via side-by-side diff; atomic merge (serializable transaction, Spec 02 §5.1) registers `api_audit_log.action='contact.merged'` and outputs `event.contact.merged`.
- [ ] `POST /api/v1/lgpd/anonymize` cascades into contact + leads (keeps id, nullifies PII) + activities (denorm contact_id preserved, payload media removed) + messages (media in Storage deleted) and arrow `is_anonymized=true` irreversible (L-04).
- [ ] Contact with `is_anonymized=true` displays sticky banner "Anonymized contact (LGPD) — edit blocked" and every PATCH returns 403 `lgpd_anonymization_irreversible`.
- [ ] Agent (role 1) DOES NOT access `/app/contacts/[id]/merge`; manager+ (roll ≥3) yes. RLS of `merge_queue` confirmed in cross-tenant test.
- [ ] Cumulative regression suite passing (≥35 tests between UI/API/RLS/event).

## 3. Prerequisites

- Epics anteriores completos: `EPIC-00`, `EPIC-01`.
- Migrations no Supabase: 0001-0035 aplicadas (Spec 01 + Spec 02 §13).
- Env variables already configured: `CPF_ENCRYPTION_KEY`, `CURSOR_HMAC_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `STORAGE_BUCKET_WHATSAPP_MEDIA`.
- Dev server running on `localhost:3001`.
- Playwright MCP conectado pra QA.
- Seeds: at least 1 organization with 50+ mixed contacts (with/without CPF, with/without phone), 200+ activities covering ≥5 different types.

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | Via `useAuth()` hook |
| `hook.usePermission` | react_hook | EPIC-01 | UI manager+ gate |
| `hook.useApiClient` | react_hook | EPIC-00 | HTTP wrapper w/ idempotency-key |
| `infra.tanstack-query` | below | EPIC-00 | Canonical cache layer (ADR-01 Spec 09) |
| `lib.toast` | lib | EPIC-00 | sonner for success/error |
| `lib.phosphor` | lib | EPIC-00 | Timeline icons |
| `db.contacts` | db_table | migration 022 | RLS via `fn_user_org_ids()`; `decrypt_cpf()` to read CPF |
| `db.crm_leads` | db_table | migration 025 | FK contact_id |
| `db.crm_lead_activities` | db_table | migration 026 | Polymorphic timeline (append-only) |
| `db.crm_lead_links` | db_table | migration 027 | Lead↔order, lead↔conversation |
| `db.merge_queue` | db_table | migration 028 | Queue of ambiguous candidates (manager+ only) |
| `service.resolveContact` | server_service | Spec 02 §4.4 | Reused by `POST /contacts` in conflict |
| `service.mergeContacts` | server_service | Spec 02 §5 | Called by merge endpoint |
| `lib.fn_log_event` | sql_function | EPIC-00 | Insert in event_log |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `api.GET /api/v1/contacts` | api_route | S-05.01 | Query: `search,tag,source,cursor,limit`. Returns `{ data: Contact[], next_cursor }` |
| `api.POST /api/v1/contacts` | api_route | S-05.01 | Body `ContactCreate`, returns `Contact`. In conflict (E11000-like) calls `resolveContact` and returns `{ contact, action: 'matched'\|'created'\|'merge_pending' }` |
| `api.PATCH /api/v1/contacts/[id]` | api_route | S-05.01 | 403 if `is_anonymized=true` |
| `api.GET /api/v1/contacts/[id]` | api_route | S-05.01 | Includes optional `decrypt_cpf` via `X-Decrypt-Purpose` header |
| `api.GET /api/v1/contacts/[id]/timeline` | api_route | S-05.02 | Query: `cursor,limit,type[]`. Polymorphic via `crm_lead_activities` joined with `contact_id` direct OR via contact leads |
| `api.GET /api/v1/merge_queue` | api_route | S-05.07 | manager+only; pending list |
| `api.POST /api/v1/merge_queue/[id]/resolve` | api_route | S-05.07 | Body `{ primary_id, action: 'merge'\|'discard' }` |
| `api.POST /api/v1/lgpd/anonymize` | api_route | S-05.08 | Body `{ contact_id, justification }`. Idempotent. Outputs `event.contact.anonymized` |
| `hook.useContact` | react_hook | S-05.04 | `useContact(id) → { data, isLoading, error }` |
| `hook.useTimeline` | react_hook | S-05.04 | `useTimeline(contactId, { types?, limit? }) → infinite query` |
| `hook.useUpdateContact` | react_hook | S-05.04 | Mutation with optimistic update + invalidates `contacts`, `contact:[id]` |
| `hook.useAnonymizeContact` | react_hook | S-05.08 | mutation; UI requires double confirm |
| `hook.useMergeQueue` | react_hook | S-05.07 | `useMergeQueue() → list` + `useResolveMerge()` |
| `ui.<TimelineView>` | react_component | S-05.05 | Props `{ contactId, types?, height? }`. Polymorphic renderer |
| `ui.<CustomFieldsEditor>` | react_component | S-05.06 | Props `{ pipelineId, value, onChange, mode: 'lead'\|'contact' }` |
| `ui.<MergeDialog>` | react_component | S-05.07 | Props `{ queueItemId, onResolved }` |
| `route./app/contacts` | route | S-05.03 | List |
| `route./app/contacts/[id]` | route | S-05.04 | Detail |
| `event.contact.anonymized` | domain_event | S-05.08 | Payload `{ contact_id, actor_user_id, justification }`. Workers Spec 06/07 invalidate caches |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave N = last.

---

### S-05.01 — CRUD API `/api/v1/contacts` (4 routes + E.164/CPF validation)

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 02 §2.1, §4, §9; BR L-04, L-07

#### Context
The first layer of epic is the contacts API. **Everything** that comes after (list, detail, timeline, merge, anonymize) consumes these 4 routes. E.164 and CPF validation happens at the boundary (Zod) before touching DB — DB has redundant check constraint (defense in depth). PATCH respects L-04 by returning 403 when `is_anonymized=true`.

#### Files to create
- `src/app/api/v1/contacts/route.ts` — GET (list+filters), POST (create via `resolveContact`)
- `src/app/api/v1/contacts/[id]/route.ts` — GET (with optional CPF decrypt), PATCH
- `src/server/services/contacts/listContacts.ts` — query builder with HMAC cursor
- `src/server/services/contacts/upsertContact.ts` — wrapper over `resolveContact` for POST
- `src/server/services/contacts/updateContact.ts` — guard L-04 + audit
- `src/server/services/contacts/schemas.ts` — Zod (`ContactCreate`, `ContactPatch`, `ContactListQuery`)
- `src/server/services/identity/normalize.ts` — `normalizeE164`, `isValidCpf`, `hashCpf`, `encryptCpf` (if not already existing)

#### Files to modify
- `src/server/services/identity/resolveContact.ts` — confirm export (already specified in Spec 02 §4.4)

#### Implementation steps (sequential)
1. Create `normalize.ts` with `normalizeE164` (libphonenumber-js, region BR default), `isValidCpf` (check digit), `hashCpf` (sha256 hex).
2. Create `schemas.ts` with canonical Zod: `phone_number: z.string().regex(/^\+\d{8,15}$/)`, `cpf: z.string().refine(isValidCpf)`, `email: z.string().email()`.
3. Implement `GET /api/v1/contacts` with filters: `search` (ILIKE in name/email/phone, or cpf_hash if input looks like CPF), `tag` (array contains), `source`, `cursor`, `limit ≤ 100`.
4. Implement `POST /api/v1/contacts` by calling `resolveContact` — returns 200 with `action` itemized when match, 201 when created, 202 when merge_pending (with `Location: /app/contacts/merge_queue/[queue_id]`).
5. Implement `GET /api/v1/contacts/[id]` returning contact + flag `cpf_available`. If header `X-Decrypt-Purpose` present, call `decrypt_cpf(contact_id)` (automatic audit in SQL function).
6. Implement `PATCH /api/v1/contacts/[id]`: SELECT with `is_anonymized` first; if true → 403 `lgpd_anonymization_irreversible`. Otherwise, it validates payload and UPDATE.
7. Add audit middleware in PATCH (L-06): records diff from `email/phone_number/cpf/consent` to `api_audit_log`.

#### Acceptance Criteria (testable)

```gherkin
Given um tenant com 0 contacts
When POST /api/v1/contacts com { email: "joao@x.com", phone: "+5511999998888", name: "João" }
Then retorna 201 com { contact, action: "created" }
And contact.phone_number == "+5511999998888"
And event_log tem 1 linha "contact.created"
```

```gherkin
Given um contact existente com phone "+5511999998888"
When POST /api/v1/contacts com mesmo phone e email diferente
Then retorna 200 com { action: "matched", confidence: "high", matched_by: "phone_e164" }
```

```gherkin
Given um contact com is_anonymized=true
When PATCH /api/v1/contacts/[id] com { name: "X" }
Then retorna 403 { error: "lgpd_anonymization_irreversible" }
```

```gherkin
Given POST /api/v1/contacts com phone "11999998888" (sem +55)
Then retorna 422 { error: "phone_must_be_e164" }
```

```gherkin
Given POST /api/v1/contacts com cpf "111.111.111-11" (dígito inválido)
Then retorna 422 { error: "invalid_cpf" }
```

```gherkin
Given GET /api/v1/contacts?search=joao&limit=20
Then retorna data ≤ 20, next_cursor presente se houver mais
And cursor é assinado HMAC; corromper a sig retorna 400 cursor_invalid_signature
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST cria contact | curl -d '{...}' /api/v1/contacts; espera 201 |
| t2 | api | POST with a conflicting phone becomes matched | seed phone; POST the same; expect 200 + action=matched |
| t3 | api | PATCH bloqueado em anonymized | seed is_anonymized=true; PATCH; espera 403 |
| t4 | api | Invalid E.164 → 422 | POST phone="11999"; wait 422 |
| t5 | api | CPF invalid → 422 | POST cpf="111.111.111-11"; wait 422 |
| t6 | rls | Tenant A does not see contacts B | authenticate as A; GET returns only those from A |
| t7 | api | Cursor pagination roundtrip | GET with cursor decodes last_seen, returns next batch |
| t8 | db | CPF persistido encrypted | SELECT cpf_encrypted IS NOT NULL AND cpf_hash IS NOT NULL |
| t9 | audit | PATCH generates api_audit_log | UPDATE email; verify a row in api_audit_log with the diff |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/contacts"
    request_schema: "?search,tag,source,cursor,limit"
    response_schema: "{ data: Contact[], next_cursor: string|null }"
  - type: api_route
    id: "POST /api/v1/contacts"
    request_schema: "{ email?, phone?, cpf?, name?, source, source_metadata? }"
    response_schema: "{ data: { contact, action, confidence?, matched_by?, queue_id? } }"
    error_codes: [phone_must_be_e164, invalid_cpf, invalid_email, forbidden_org]
  - type: api_route
    id: "GET /api/v1/contacts/[id]"
    response_schema: "{ data: Contact, cpf_available: boolean, cpf?: string }"
  - type: api_route
    id: "PATCH /api/v1/contacts/[id]"
    error_codes: [lgpd_anonymization_irreversible, phone_must_be_e164, invalid_cpf]
```

#### Decisions to record
- "POST /contacts is routed by `resolveContact` ALWAYS — never insert directly, even in 'create manually' UI. Guarantees cross-source idempotence."
- "Header `X-Decrypt-Purpose` is MANDATORY for GET to return CPF decrypted; absent → cpf never returns in the payload."

#### Definition of Done
- [ ] All ACs pass Playwright/curl
- [ ] Typecheck zero new errors
- [ ] Lint zero new errors
- [ ] No warnings in the console
- [ ] Commit `feat(EPIC-05): contacts API CRUD + identity validation [wave 1]`
- [ ] Architecture contracts registrados no state file
- [ ] No regression in previous waves

---

### S-05.02 — API `GET /api/v1/contacts/[id]/timeline` (polymorphic)

**Points**: 3 | **Priority**: P0 | **Deps**: S-05.01 | **FR refs**: Spec 02 §2.5, §10

#### Contexto
Timeline is the gravitational source of Customer 360. Reads `crm_lead_activities` filtering by `(organization_id, contact_id)` (already populated denorm). Supports filters `type[]` and cursor pagination ordered by `performed_at DESC`. Append-only in DB (Spec 02 §2.5) — endpoint does NOT expose POST. Activities are created by triggers/workers from other epics (whatsapp in E03, nuvemshop in E07, then in E06).

#### Files to create
- `src/app/api/v1/contacts/[id]/timeline/route.ts` — GET only
- `src/server/services/contacts/getTimeline.ts` — query + cursor encoding

#### Files to modify
- (none)

#### Implementation steps (sequential)
1. Validate `contact_id` belongs to the tenant via RLS (SELECT 1 from contacts returns or 404).
2. Query base: `select * from crm_lead_activities where organization_id = $1 and contact_id = $2 order by performed_at desc limit $3 + 1`.
3. Filter opcional `type IN (...)` via array param `?type=whatsapp_inbound&type=nuvemshop_order_created`.
4. Cursor encoda `(performed_at_iso, id)` HMAC-signed (mesmo formato S-05.01).
5. Decode cursor: `WHERE (performed_at, id) < (cursor.performed_at, cursor.id)` (stable tuple comparison).
6. Hard limit 100, default 30.

#### Acceptance Criteria

```gherkin
Given contact com 50 activities mistas
When GET /api/v1/contacts/[id]/timeline?limit=20
Then retorna 20 ordenadas DESC por performed_at, next_cursor presente
```

```gherkin
Given timeline com types whatsapp_inbound, nuvemshop_order_created, ai_responded
When GET ...?type=whatsapp_inbound&type=ai_responded
Then retorna apenas activities desses 2 types
```

```gherkin
Given contact de tenant A
When user de tenant B chama GET /api/v1/contacts/[id]/timeline
Then retorna 404 (RLS isolation)
```

```gherkin
Given GET timeline page 1 com next_cursor
When chamada page 2 com esse cursor
Then activities não se repetem entre páginas (tuple compare estável)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Returns timeline DESC | seeds 50 activities; GET; check order |
| t2 | api | Filter by type works | GET ?type=X; only X returns |
| t3 | rls | Cross-tenant 404 | tenant B autenticado; espera 404 |
| t4 | api | Stable cursor (no duplicate) | page1+page2; intersect=∅ |
| t5 | api | Limit hard cap 100 | ?limit=500; returns 100 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/contacts/[id]/timeline"
    request_schema: "?type[]=...,cursor,limit"
    response_schema: "{ data: Activity[], next_cursor }"
```

#### Decisions to record
- "Timeline cursor uses tuple `(performed_at, id)` to avoid instability when there are activities with the same timestamp."

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): contacts timeline API [wave 2]`

---

### S-05.03 — Page `/app/contacts` (lista + search + filtros + infinite scroll)

**Points**: 3 | **Priority**: P0 | **Deps**: S-05.01 | **FR refs**: Spec 02 §9; Spec 09 (TanStack Query)

#### Contexto
Contact list is the entry point for the feature. Search debounced automatically detects format (email/phone/CPF) and routes query. Filters by tag (multiselect) and source (select). Infinite scroll via `useInfiniteQuery` consuming API cursor.

#### Files to create
- `src/app/(app)/contacts/page.tsx` — server component shell
- `src/app/(app)/contacts/_components/ContactsList.tsx` — client w/ infinite scroll
- `src/app/(app)/contacts/_components/ContactsFilters.tsx` — search + tag + source
- `src/app/(app)/contacts/_components/ContactRow.tsx` — linha (avatar + name + email/phone + last_activity_at + tags)
- `src/client/hooks/useContacts.ts` — `useInfiniteQuery` wrapper

#### Files to modify
- `src/client/components/sidebar/SidebarNav.tsx` — adiciona link "Contatos"

#### Implementation steps (sequential)
1. `useContacts({ search, tags, source })` returns `useInfiniteQuery` with `getNextPageParam: lp => lp.next_cursor`.
2. Search input debounced 300ms; detects CPF (regex `\d{3}\.?\d{3}\.?\d{3}-?\d{2}`) and formats before sending; phone (regex `\+?\d{10,}`) too.
3. The tag filter uses `<TagPicker>`, consuming a distinct list of tags (subquery or settings).
4. Infinite scroll via IntersectionObserver in the last row.
5. Empty state ilustrado (regra Spec 09 §empty-state).
6. Loading: 6 row skeleton.
7. Each row: link to `/app/contacts/[id]`; avatar uses initials if without photo_url.

#### Acceptance Criteria

```gherkin
Given /app/contacts com 100 contacts seed
When página carrega
Then renderiza 30 primeiros, "Carregando..." infinito ao scroll
And p95 first paint < 400ms
```

```gherkin
Given search "joao"
When digito (debounce 300ms)
Then lista filtrada após 1 request
```

```gherkin
Given filter tag "vip"
When clico tag
Then lista mostra apenas contacts com tag vip
```

```gherkin
Given search "12345678900" (CPF dígitos)
When backend recebe
Then query usa cpf_hash match (não ILIKE em name)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Lista renderiza | Playwright getByRole('row') count > 0 |
| t2 | ui | Infinite scroll fires | scroll; wait for 2nd page to load |
| t3 | ui | Search debounced | enter 5 characters; only 1 fetch |
| t4 | ui | Filter tag funciona | click chip; lista filtra |
| t5 | ui | Empty state | tenant 0 contacts; renders illustration |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/contacts"
  - type: react_hook
    id: "useContacts"
    signature: "({ search?, tags?, source? }) => UseInfiniteQueryResult<ContactsPage>"
```

#### Definition of Done
- [ ] ACs Playwright passam
- [ ] Skeleton e empty state implementados
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): contacts list page [wave 3]`

---

### S-05.04 — Page `/app/contacts/[id]` (detalhe + sub-componentes)

**Points**: 4 | **Priority**: P0 | **Deps**: S-05.02, S-05.03 | **FR refs**: Spec 02 §2.6, §5

#### Contexto
The Customer 360 flagship screen. Layout: header (avatar, name, status/blocked/anonymized badges) + 2 columns: ContactInfo on the left (phone, email, gated CPF, consent, tags, custom fields), TimelineView on the right; below, an OrdersList grid (from `crm_lead_links` target=order) + LeadsList (from crm_leads contact_id).

#### Files to create
- `src/app/(app)/contacts/[id]/page.tsx` — server component
- `src/app/(app)/contacts/[id]/_components/ContactHeader.tsx`
- `src/app/(app)/contacts/[id]/_components/ContactInfo.tsx`
- `src/app/(app)/contacts/[id]/_components/OrdersList.tsx`
- `src/app/(app)/contacts/[id]/_components/LeadsList.tsx`
- `src/client/hooks/useContact.ts`
- `src/client/hooks/useTimeline.ts`
- `src/client/hooks/useUpdateContact.ts`

#### Files to modify
- (none)

#### Implementation steps (sequential)
1. `useContact(id)` query simples; `staleTime: 30s`.
2. `useTimeline(contactId, { types? })` infinite query baseada em S-05.02.
3. `useUpdateContact` — mutation; `onMutate` aplica optimistic update; `onError` rollback; invalida `['contact', id]` e `['contacts']`.
4. ContactInfo: each field inline-editable; "Show CPF" button triggers request with header `X-Decrypt-Purpose: agent_view` and displays for 30s before re-masking.
5. OrdersList: separate query `GET /api/v1/contacts/[id]/orders` (create a simple endpoint that joins via crm_lead_links target_kind='order').
6. LeadsList: `GET /api/v1/leads?contact_id=[id]` (consumes the EPIC-04 contract).
7. Layout responsivo: 2 colunas ≥lg, stack <md.

#### Acceptance Criteria

```gherkin
Given contact com 3 orders e 2 leads
When abro /app/contacts/[id]
Then header + ContactInfo + TimelineView + OrdersList(3) + LeadsList(2) renderizam
And p95 < 500ms (com seed)
```

```gherkin
Given clico "Mostrar CPF"
When backend valida purpose
Then CPF aparece descriptografado por 30s
And api_audit_log tem 'contact.cpf_decrypted'
```

```gherkin
Given edito phone inline com formato inválido
When tento salvar
Then UI mostra erro 422; valor antigo mantido (rollback otimistic)
```

```gherkin
Given outro user (tenant B) tenta /app/contacts/[id_de_A]
Then retorna 404 (server component)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Header renderiza | Playwright getByText(name) |
| t2 | ui | Timeline loads | Visible timeline + ≥1 item |
| t3 | ui | OrdersList linka pedidos | click order → navega |
| t4 | ui | LeadsList linka leads | click → navega |
| t5 | api | CPF decrypt audita | inspect api_audit_log |
| t6 | ui | Optimistic rollback | fail PATCH; UI restores the old value |
| t7 | rls | Cross-tenant 404 | tenant B GET; 404 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/contacts/[id]"
  - type: react_hook
    id: "useContact"
    signature: "(id) => UseQueryResult<Contact>"
  - type: react_hook
    id: "useTimeline"
    signature: "(contactId, options?) => UseInfiniteQueryResult<TimelinePage>"
  - type: react_hook
    id: "useUpdateContact"
    signature: "() => UseMutationResult<Contact, Error, ContactPatch>"
```

#### Decisions to record
- "ContactInfo edits inline with optimistic; success toast only fires after server confirm."

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): contact detail page + hooks [wave 4]`

---

### S-05.05 — `<TimelineView>` polymorphic renderer

**Points**: 3 | **Priority**: P0 | **Deps**: S-05.04 | **FR refs**: Spec 02 §10 (event catalog)

#### Contexto
Component that renders N different types of activity in a vertical list with icon + contextual description + relative timestamp. Canonical types covered in MVP: `whatsapp_inbound`, `whatsapp_outbound`, `nuvemshop_order_created`, `nuvemshop_order_paid`, `nuvemshop_order_cancelled`, `ai_responded`, `handoff_triggered`, `system.contact_blocked_by_stop`, `lead.created`, `lead.stage_changed`, `lead.won`, `lead.lost`. Renderer extensible via map `type → Renderer`.

#### Files to create
- `src/client/components/TimelineView/TimelineView.tsx` — orchestrator
- `src/client/components/TimelineView/renderers/index.ts` — registry
- `src/client/components/TimelineView/renderers/WhatsAppRenderer.tsx`
- `src/client/components/TimelineView/renderers/NuvemshopRenderer.tsx`
- `src/client/components/TimelineView/renderers/AiRenderer.tsx`
- `src/client/components/TimelineView/renderers/CrmRenderer.tsx`
- `src/client/components/TimelineView/renderers/SystemRenderer.tsx`
- `src/client/components/TimelineView/TimelineItem.tsx` — generic wrapper (icon, team, slot)
- `src/client/components/TimelineView/types.ts`

#### Files to modify
- `src/app/(app)/contacts/[id]/page.tsx` — uses `<TimelineView>`

#### Implementation steps (sequential)
1. Definir union type `Activity` discriminado por `(source_module, type)`.
2. Registry `RENDERERS: Record<string, ComponentType<{ activity }>>` with fallback `<UnknownRenderer>` (renders collapsed JSON in dev mode).
3. Each renderer receives `activity` and returns content within `<TimelineItem>`.
4. WhatsAppRenderer: phosphor icon `WhatsappLogo`, shows truncated body (preview 80 chars) + "see message" → linka conversation Spec 03.
5. NuvemshopRenderer: icon `ShoppingCart`, shows `order_number` + value + status; link to order.
6. AiRenderer: icon `Robot`, shows `intent` + `confidence`; in handoff_triggered uses alert color.
7. CrmRenderer (lead.* events): mostra "Movido de Stage X → Y" usando `usePipelineVocabulary`.
8. Timestamp relativo via `date-fns/formatDistanceToNowStrict` em pt-BR.
9. Group-by-day separator (sticky header "Hoje" / "Ontem" / "DD/MM/YYYY").
10. Filter UI dropdown multi-select of types (goes to `useTimeline`).

#### Acceptance Criteria

```gherkin
Given timeline com 1 activity de cada um dos 12 types canônicos
When renderiza
Then todos renderizam com ícone + texto correto, sem cair em UnknownRenderer
```

```gherkin
Given activity ai_responded
When renderiza
Then mostra ícone Robot + intent + badge confidence
```

```gherkin
Given activity de tipo "future_unknown_type"
When renderiza
Then UnknownRenderer renderiza placeholder "Atividade desconhecida" sem crashar
```

```gherkin
Given filtro types=[whatsapp_inbound]
When aplico
Then só inbound aparecem; outros somem
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 12 types renderizam | seed 12; visual snapshot |
| t2 | ui | Unknown doesn't crash | type fake; no error boundary trigger |
| t3 | ui | Filter dropdown filtra | click; refetch com types[] |
| t4 | ui | Group-by-day separator | seed different days; see sticky header |
| t5 | ui | Timestamp pt-BR | see "2 hours ago" |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<TimelineView>"
    props: "{ contactId: string, types?: string[], height?: number }"
    file: "src/client/components/TimelineView/TimelineView.tsx"
```

#### Decisions to record
- "Renderer registry is single source of truth — add new type = add entry to map. Workers from other epics that emit new type MUST update the registry in the same PR."

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): polymorphic TimelineView [wave 5]`

---

### S-05.06 — Custom Fields Editor

**Points**: 3 | **Priority**: P0 | **Deps**: S-05.04 | **FR refs**: Spec 02 §6

#### Contexto
Editor reads `crm_pipelines.settings.fields[]` (declarative schema, Spec 02 §6.1) and generates Zod-validated form dynamically. 10 types supported: text, textarea, number, currency, date, boolean, select, multiselect, url, email. Used on two surfaces: lead detail (lead custom fields) and contact detail (in an org's default pipeline). MVP: lead-only in direct consumption of this wave; mode='contact' is registered but can be exposed in E07.

#### Files to create
- `src/client/components/CustomFieldsEditor/CustomFieldsEditor.tsx`
- `src/client/components/CustomFieldsEditor/fieldRenderers/`
  - `TextField.tsx`, `TextareaField.tsx`, `NumberField.tsx`, `CurrencyField.tsx`, `DateField.tsx`, `BooleanField.tsx`, `SelectField.tsx`, `MultiselectField.tsx`, `UrlField.tsx`, `EmailField.tsx`
- `src/shared/customFields/buildSchema.ts` — `buildLeadCustomFieldsSchema(fields)` (Spec 02 §6.3)
- `src/client/hooks/usePipelineFields.ts`

#### Files to modify
- `src/app/api/v1/leads/[id]/route.ts` — PATCH uses `buildLeadCustomFieldsSchema` on save (already specified §6.4 but concrete implementation here)
- `src/app/api/v1/contacts/[id]/route.ts` — idem opcional (mode contact)

#### Implementation steps (sequential)
1. `buildLeadCustomFieldsSchema(fields)` exatamente como Spec 02 §6.3 (`.strict()` rejeita keys desconhecidas).
2. `usePipelineFields(pipelineId)` fetches via `GET /api/v1/pipelines/[id]` and returns `fields[]`, filtering by `deprecated=false`.
3. `<CustomFieldsEditor>` renders a 2-column grid; each field uses its corresponding renderer; validate onSubmit using the generated schema.
4. react-hook-form + `@hookform/resolvers/zod` integrating dynamic schema.
5. Server errors 422 (`field_value_not_in_options`, `field_required`, `field_unknown_key`) mapped to the form context (setError in the specific field).
6. Mode='lead': onSubmit calls PATCH /leads/:id with `custom_fields` partial. Mode='contact' gets stub ALL.
7. Field deprecated: DOES NOT render, but keeps the existing value in the payload (does not delete).

#### Acceptance Criteria

```gherkin
Given pipeline com fields [{key:'tamanho',type:'select',options:['P','M','G'],required:true}]
When abro editor
Then renderiza select com 3 options
And submit sem valor → erro inline "field_required"
```

```gherkin
Given field type=currency
When digito 99.50
Then store envia 9950 (cents)
```

```gherkin
Given field type=multiselect com options [A,B,C]
When seleciono [A,B]
Then payload {"key":["A","B"]}
```

```gherkin
Given field deprecated=true com valor "old"
When editor renderiza
Then field não aparece
And submit preserva "old" no payload
```

```gherkin
Given submit com key não declarada
When server valida com .strict()
Then retorna 422 field_unknown_key
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 10 types render | seed pipeline with 1 field of each; see all |
| t2 | ui | Required triggers error | empty submit; see inline error |
| t3 | api | strict() rejects extra key | PATCH with ghost field; 422 |
| t4 | ui | Currency converte cents | input 10.00; payload 1000 |
| t5 | ui | Deprecated does not render | flag true; hidden field; value preserved |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<CustomFieldsEditor>"
    props: "{ pipelineId, value, onChange, mode: 'lead'|'contact' }"
    file: "src/client/components/CustomFieldsEditor/CustomFieldsEditor.tsx"
  - type: lib
    id: "buildLeadCustomFieldsSchema"
    signature: "(fields: PipelineFieldDefinition[]) => z.ZodObject"
```

#### Decisions to record
- "Field deprecated never renders, but value is preserved in the payload — does not erase history."

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): custom fields editor [wave 6]`

---

### S-05.07 — Merge Queue resolution (manager+ only)

**Points**: 4 | **Priority**: P0 | **Deps**: S-05.04 | **FR refs**: Spec 02 §5; RLS §2.9

#### Contexto
When `resolveContact` encounters ambiguity, queues to `merge_queue`. Manager+ resolves via UI: list pending items, opens dialog with side-by-side diff of candidates, chooses primary (with automatic suggestion "primary wins" Spec 02 §5.2), performs atomic merge via `mergeContacts` (already in service, Spec 02 §5.1) or discards. RLS blocks agent (role 1).

#### Files to create
- `src/app/api/v1/merge_queue/route.ts` — GET (list pending)
- `src/app/api/v1/merge_queue/[id]/resolve/route.ts` — POST
- `src/app/(app)/contacts/merge_queue/page.tsx` — lista
- `src/client/components/MergeDialog/MergeDialog.tsx` — diff side-by-side
- `src/client/components/MergeDialog/DiffRow.tsx` — comparison line
- `src/client/hooks/useMergeQueue.ts`
- `src/client/hooks/useResolveMerge.ts`
- `src/server/services/contacts/pickPrimary.ts` — algoritmo Spec 02 §5.2

#### Files to modify
- `src/client/components/sidebar/SidebarNav.tsx` — link "Merge Queue" gated por `usePermission('manager+')` com badge de count pending

#### Implementation steps (sequential)
1. `pickPrimary(candidates)` returns a 1..N ranking following §5.2 (completeness > created_at ASC > last_activity_at DESC > UUID).
2. `GET /api/v1/merge_queue?status=pending` returns list with snapshot of expanded candidates.
3. `POST /api/v1/merge_queue/[id]/resolve` with body `{ action: 'merge'|'discard', primary_id?, loser_ids? }`. Action 'merge' calls `mergeContacts({primary_id, loser_ids, actor_user_id, reason: 'merge_queue_resolved'})`. Action 'discard' just arrow `status='discarded'`. Both require role ≥3 (RLS already covers, redundancy in the handler).
4. `<MergeDialog>` uses Tabs or grid 2/3 columns (depends on the number of candidates) with "Primary" toggle (default = suggested). DiffRow highlights divergent fields in amber.
5. Double Confirm before submit ("This action is irreversible").
6. After resolves: invalidates `useMergeQueue`, navigates to primary contact, shows toast "Merged N contacts in [name]".
7. Realtime: subscribe a `postgres_changes` em `merge_queue` filter `organization_id` → invalida list.

#### Acceptance Criteria

```gherkin
Given merge_queue com 1 pending (2 candidates A,B)
When manager abre dialog
Then vê diff side-by-side, "primary sugerido" marcado em A
```

```gherkin
Given confirmo merge com primary=A
When request commits
Then mergeContacts roda em transação serializável
And contact B fica com is_merged_into=A, is_anonymized=true
And api_audit_log tem 'contact.merged' com before_state
And event_log tem 'contact.merged'
```

```gherkin
Given user role=agent (1)
When chama POST /api/v1/merge_queue/[id]/resolve
Then retorna 403
And RLS bloqueia query SELECT em merge_queue
```

```gherkin
Given action='discard'
When commits
Then merge_queue.status='discarded', nenhum contact alterado
```

```gherkin
Given após merge
When abro contact perdedor (B)
Then GET retorna 410 com Location header pro primary
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | rls | Agent doesn't see merge_queue | authenticate role=1; empty SELECT |
| t2 | api | manager+ sees pending | authenticate role=3; populated list |
| t3 | api | atomic merge | POST resolves; checks all committed savepoints |
| t4 | api | Merge fails → rollback | mock error at SP3; nothing persisted |
| t5 | ui | Diff highlights divergences | render; diff fields have amber |
| t6 | ui | Double Confirm | without confirm; submit does not fire |
| t7 | api | Loser GET → 410 | after merge; GET; wait 410 + Location |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/merge_queue"
    response_schema: "{ data: MergeQueueItem[] }"
  - type: api_route
    id: "POST /api/v1/merge_queue/[id]/resolve"
    request_schema: "{ action: 'merge'|'discard', primary_id?, loser_ids? }"
    error_codes: [forbidden_role, primary_in_losers, contacts_not_found, primary_anonymized]
  - type: react_hook
    id: "useMergeQueue"
  - type: react_hook
    id: "useResolveMerge"
  - type: react_component
    id: "<MergeDialog>"
```

#### Decisions to record
- "Merge is irreversible in the UI; bank preserves snapshot in api_audit_log.metadata.before_state for human audit."

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): merge_queue resolution UI + API [wave 7]`

---

### S-05.08 — `POST /api/v1/lgpd/anonymize` (irreversible cascade)

**Points**: 3 | **Priority**: P0 | **Deps**: S-05.07 | **FR refs**: BR L-04; Spec 02 §5.4 (tombstone analog)

#### Contexto
Endpoint dedicated to the right to be forgotten. Different from merge: contact maintains id (for referential integrity of leads/activities/orders), but all PII is null, and media in Storage are deleted. `is_anonymized=true` is an irreversible set (check constraint Spec 02 §2.1 + guard L-04 in PATCH). Idempotent: repeated call does not fail, returns 200 with `already_anonymized=true`.

#### Files to create
- `src/app/api/v1/lgpd/anonymize/route.ts` — POST
- `src/server/services/lgpd/anonymizeContact.ts`
- `src/client/hooks/useAnonymizeContact.ts`

#### Files to modify
- (none)

#### Implementation steps (sequential)
1. `anonymizeContact(args: { organization_id, contact_id, actor_user_id, justification })` in transaction:
   - SELECT contact; if `is_anonymized` → return `{ already_anonymized: true }`.
   - UPDATE contacts SET name=null, display_name=null, email=null, phone_number=null, cpf_encrypted=null, cpf_hash=null, birthdate=null, tags='{}', source_metadata='{}', is_anonymized=true, anonymized_at=now().
   - List contact leads: for each lead, blur: `title=COALESCE('Lead anonimizado', null)`, `description=null`, `custom_fields='{}'`, `external_id=null` (maintains position and stage and historical status).
   - In activities (`crm_lead_activities` where contact_id): UPDATE payload removing keys `body`, `text`, `media_url`, `customer_*`; keeps `type`, `performed_at`, `source_module` (legitimate statistics).
   - In messages (Spec 03): UPDATE body=null, media_url=null; storage worker queues media delete (event `lgpd.media_purge_requested`).
   - Insert api_audit_log `action='contact.anonymized'`, `metadata={justification, before_state_summary}`.
   - Insert event_log `event='contact.anonymized'`.
2. POST handler valida role ≥3 (manager+), body Zod `{ contact_id: uuid, justification: z.string().min(10) }`.
3. Hook `useAnonymizeContact` mutation; UI requires double confirm with "ANONIMIZE" input to release button.
4. Post-success: redirects to the contact detail (which now displays banner — S-05.09).

#### Acceptance Criteria

```gherkin
Given contact com 3 leads, 50 activities, 10 messages com mídia
When POST /api/v1/lgpd/anonymize com justification válida
Then contact.is_anonymized=true, anonymized_at preenchido
And contact.email,phone,cpf_*,name = null
And leads do contact têm title="Lead anonimizado", description=null
And activities têm payload sem chaves body/text/media_url
And event_log tem 'contact.anonymized'
And api_audit_log tem 'contact.anonymized' com justification
```

```gherkin
Given chamo anonymize 2× no mesmo contact
When 2ª chamada
Then retorna 200 { already_anonymized: true } (idempotente)
```

```gherkin
Given user role=agent
When POST anonymize
Then retorna 403
```

```gherkin
Given contact anonimizado
When PATCH /api/v1/contacts/[id] com qualquer campo
Then retorna 403 lgpd_anonymization_irreversible (L-04)
```

```gherkin
Given justification="curto"
When POST
Then retorna 422 (min 10 chars)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Cascade applies | POST; checks DB on all tables |
| t2 | api | Idempotente | POST 2×; ambos 200 |
| t3 | api | Role gate | role=1 → 403 |
| t4 | api | L-04 enforce | PATCH post-anonymize → 403 |
| t5 | event | event_log emitido | SELECT event_log; achar contact.anonymized |
| t6 | api | Justification min | <10 chars → 422 |
| t7 | storage | Media delete queued | event lgpd.media_purge_requested present |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/lgpd/anonymize"
    request_schema: "{ contact_id: uuid, justification: string(min:10) }"
    response_schema: "{ data: { contact_id, anonymized_at, already_anonymized: boolean } }"
    error_codes: [forbidden_role, contact_not_found, justification_too_short]
  - type: react_hook
    id: "useAnonymizeContact"
  - type: domain_event
    id: "contact.anonymized"
    payload: "{ contact_id, actor_user_id, justification }"
  - type: domain_event
    id: "lgpd.media_purge_requested"
    payload: "{ message_ids[], contact_id }"
```

#### Decisions to record
- "Anonymize does NOT delete leads/activities rows — preserves referential integrity and statistical history. Only PII goes to null."
- "Media in Storage is deleted async via worker that consumes `lgpd.media_purge_requested` (worker is in E08, but event is emitted here)."

#### Definition of Done
- [ ] ACs pass (including idempotence)
- [ ] Typecheck/lint OK
- [ ] Commit `feat(EPIC-05): LGPD anonymize endpoint + cascade [wave 8]`

---

### S-05.09 — Anonymized contact UI banner + bloqueio de edits

**Points**: 1 | **Priority**: P0 | **Deps**: S-05.08 | **FR refs**: BR L-04

#### Contexto
Last wave: irrevocable visual feedback. When `contact.is_anonymized=true`, the detail page displays a sticky banner at the top, all inputs are disabled, action buttons (anonymize, edit, merge) disappear, and attempts via the direct API return 403 (already implemented in S-05.01).

#### Files to create
- `src/app/(app)/contacts/[id]/_components/AnonymizedBanner.tsx`

#### Files to modify
- `src/app/(app)/contacts/[id]/_components/ContactHeader.tsx` — hides action buttons
- `src/app/(app)/contacts/[id]/_components/ContactInfo.tsx` — todos inputs `disabled`
- `src/client/components/CustomFieldsEditor/CustomFieldsEditor.tsx` — accepts prop `disabled` and passes it on to all renderers
- `src/app/(app)/contacts/[id]/page.tsx` — renderiza `<AnonymizedBanner>` no topo se `contact.is_anonymized`

#### Implementation steps (sequential)
1. `<AnonymizedBanner>` sticky top, amber background, icon `Shield`, text "Anonymized contact on [date]. Edit blocked (LGPD - right to be forgotten, irreversible)."
2. `ContactHeader` filters buttons: if anonymized, hides "Edit", "Anonymize", "Merge".
3. `ContactInfo` passes `disabled` for all editable fields.
4. CustomFieldsEditor receives `disabled` boolean and propagates it to renderers.
5. TimelineView continues rendering (history is preserved), but anonymized activities show sanitized payload (text "—" where body has been removed).

#### Acceptance Criteria

```gherkin
Given contact anonimizado
When abro /app/contacts/[id]
Then banner sticky aparece no topo com data correta
And inputs ContactInfo todos disabled
And botões "Editar"/"Anonimizar"/"Mesclar" sumiram
```

```gherkin
Given contact NÃO anonimizado
When abro detalhe
Then banner não aparece, inputs editáveis
```

```gherkin
Given contact anonimizado
When tento PATCH via curl direto
Then retorna 403 (defesa em profundidade — UI + API)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Banner renderiza | seed anonimizado; visual snapshot |
| t2 | ui | Inputs disabled | try typing; nothing happens |
| t3 | ui | Hidden buttons | anonymize/merge/edit not in DOM |
| t4 | api | PATCH 403 | curl PATCH; espera 403 |
| t5 | ui | Resilient TimelineView | sanitized activities render without crashing |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<AnonymizedBanner>"
    props: "{ anonymizedAt: Date, contactId: string }"
```

#### Definition of Done
- [ ] ACs passam
- [ ] Typecheck/lint OK
- [ ] Visual snapshot approved
- [ ] Commit `feat(EPIC-05): anonymized contact UI guard [wave 9]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| API contracts (CRUD contact) | 9 | S-05.01 |
| API timeline | 5 | S-05.02 |
| UI rendering (list/detail) | 12 | S-05.03, S-05.04 |
| Polymorphic timeline (12 types) | 5 | S-05.05 |
| Custom fields (10 types + strict) | 5 | S-05.06 |
| Merge queue (atomic + RLS) | 7 | S-05.07 |
| LGPD anonymize cascade | 7 | S-05.08 |
| L-04 enforcement (UI + API) | 5 | S-05.09 |
| RLS isolation cross-tenant | 4 | S-05.01, S-05.02, S-05.04, S-05.07 |
| **Total** | **59** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Atomic merge partial failure → inconsistent contacts | Review | Serializable transaction + savepoints (Spec 02 §5.1); test `merge.atomic.test.ts` kills connection in the middle; rollback checked |
| LGPD anonymize forget table with FK soft → residual PII | High | Explicit checklist (similar Spec 02 §5.3); test that greps all tables by email/phone/CPF original |
| L-04 breached by new endpoint in the future | High | Guard centralized in `updateContact` service; lint rule custom (`no-direct-contact-update`) |
| Custom fields schema changed after data exists | Average | Field deprecated retains value; PATCH with unknown field → 422 strict; runbook §6.5 governs promotion |
| CPF leaked in logs | Review | `beforeSend` Sentry mask regex CPF (rule L-08, inherited Spec 02); unit test of the sanitizer |
| HMAC secret cursor rotates → cursors in use break | Low | Version in payload (`v:1`); rotation is documented in runbook |

## 8. New architectural decisions this epic introduces

- **ADR-EPIC-05.A**: TimelineView uses the registry pattern `type → Renderer`; new types added by other epics MUST update the registry in the same PR (the test covers the `<UnknownRenderer>` fallback but displays a dev-warning).
- **ADR-EPIC-05.B**: Header `X-Decrypt-Purpose` is REQUIRED on any endpoint that returns CPF decrypted; absence → CPF never returns in the payload, even for super-admin.
- **ADR-EPIC-05.C**: Anonymize DOES NOT delete rows; Nullifies PII and maintains reference (preserves statistics and integrity). Media in Storage is deleted async via event.
- **ADR-EPIC-05.D**: Merge UI always requires double confirm; merge is formally irreversible, but `before_state` in audit_log allows human recovery in extreme cases.
- **ADR-EPIC-05.E**: Field `deprecated=true` in custom fields never renders in the editor, but value is preserved in the save payload.

## 9. Anexos

- Specs refs: `docs/specs/02-spec-customer-360.md` §2, §4, §5, §6, §9, §10; `docs/specs/09-spec-frontend-backend-integration.md` (TanStack Query, cursor HMAC).
- Business rules: L-04 (irreversible anonymize), L-06 (audit), L-07 (CPF encrypted), L-08 (CPF never in logs), P-08 (duplicate lead per contact), P-07 (vocabulary).
- Reconciliation log: R-01..R-05 (assumidas aplicadas).
- Screen flow refs: `docs/design-system/screen-flow/03-screen-inventory.md` rotas `/app/contacts`, `/app/contacts/[id]`, `/app/contacts/merge_queue`.
- Migrations base: 022 (contacts), 026 (crm_lead_activities), 028 (merge_queue), 029 (RLS), 035 (revoke writes activities).
