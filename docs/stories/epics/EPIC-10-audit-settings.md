---
epic_id: EPIC-10-audit-settings
epic_name: Audit & Settings
priority: P0
estimated_waves: 9
estimated_total_points: 26
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "route./app/audit"
  - "route./app/settings/profile"
  - "route./app/settings/security"
  - "route./app/settings/notifications"
  - "route./app/settings/tenant"
  - "route./app/settings/tenant/whatsapp"
  - "route./app/settings/billing"
  - "api.GET /api/v1/audit"
  - "api.GET/PATCH /api/v1/settings/profile"
  - "api.POST /api/v1/settings/security/mfa"
  - "api.POST /api/v1/settings/security/sessions/:id/revoke"
  - "api.GET/PATCH /api/v1/settings/notifications"
  - "api.GET/PATCH /api/v1/settings/tenant"
  - "action.updateTenant"
  - "action.updateProfile"
  - "action.updateNotificationPrefs"
  - "action.regenerateRecoveryCodes"
  - "action.revokeSession"
  - "event.org.updated"
  - "event.consent.changed"
  - "event.notification_pref.changed"
status: completed (partial: notification_prefs stubbed; sessions/storage/email change deferred)
created_at: 2026-04-28
completed_at: 2026-04-28
owner: Rafael Melgaço
---

## Wave Completion Log (2026-04-28)

Implemented in 9 waves with documented deferrals:

- **W1 — Audit API**: `GET /api/v1/audit` + `GET /api/v1/audit/export` (CSV, ≤10k rows). Filters: `actor_id`, `action` (ilike substring), `resource_type`, `from`, `to`, `cursor`, `limit≤100`. Keyset pagination over `(created_at DESC, id DESC)`. Manager+ gate (or `is_platform_admin`). Schema: `lib/schemas/audit.ts`.
- **W2 — Audit page**: `/app/audit` server-gated (manager+) with `useAuditQuery` infinite query, filter bar, CSV export button, empty state. Hook: `hooks/audit/useAuditQuery.ts`.
- **W3 — Profile**: `/app/settings/profile` editable `full_name/locale/timezone/avatar_url` via `auth.updateUser({ data: ... })`. Email read-only ("em breve"). Avatar = URL only (Storage upload deferred).
- **W4 — Security**: `/app/settings/security` reads MFA factor status; "Regenerate recovery codes" wipes + reissues 10 codes (audited as `mfa.recovery_codes_regenerated`). "Quit all" = `signOut({ scope: 'global' })`. Per-session list **deferred** (requires service-role admin API).
- **W5 — Notifications [STUB]**: `/app/settings/notifications` shows 4 categories × 3 channels matrix with **disabled** toggles + amber banner. `updateNotificationPrefs` returns `feature_not_yet_available`. **`notification_prefs` table not migrated.**
- **W6 — Tenant**: `/app/settings/tenant` admin-only edits `display_name/legal_name/cnpj/timezone/locale/media_retention_days/dpo_email/privacy_policy_url`. (CSV `settings.lost_reasons_extra` left: there was no consumer — see J4.40 in `docs/testing/user-journey-map.md`. Reason for loss is FUNL vocabulary, in Settings › pipeline stages.) Audited as `org.updated`, emits `org.updated` domain event.
- **W7 — WhatsApp**: `/app/settings/tenant/whatsapp` admin-only **read-only** list of `channel_sessions`. Edit/re-warm **deferred** (requires WAHA container).
- **W8 — Pipelines**: `/app/settings/tenant/pipelines` admin-only per-pipeline editor for vocabulary + `settings.fields` (JSON array) + `settings.lost_reasons`. Server Action `updatePipelineConfig` audited as `pipeline.config_updated`.
- **W9 — Billing**: `/app/settings/billing` static placeholder card pointing to `suporte@deskcomm.app`.

### Settings hub
`/app/settings/page.tsx` rewritten as a hub of cards routing to all subsections (admin/manager-aware visibility).

### Audit actions added (`lib/audit/actions.ts`)
`profile.updated`, `org.updated`, `pipeline.config_updated`, `mfa.recovery_codes_regenerated`, `notification_prefs.changed` (reserved for future).

### Deferrals
| Item | Reason |
|---|---|
| `notification_prefs` table + functional toggles | Table missing in current schema |
| Per-session listing on `/app/settings/security` | Requires `auth.admin.listSessions` (service role); replaced by global signout |
| WAHA writes (edit `daily_message_limit`, re-warm) | Requires running WAHA container |
| Avatar/logo upload to Supabase Storage | Requires service role + bucket creation |
| Email change confirmation flow | Requires Supabase confirmation-link infra |

### Verification
- `pnpm typecheck` clean (0 errors)
- `pnpm lint` clean (only pre-existing KanbanBoard warnings)
- `pnpm test:unit` 68/68 pass (added `lib/schemas/settings.test.ts` with 12 cases)
- Smoke (anon HTTP):
  - `GET /app/audit` → 307 → `/login?next=/app/audit`
  - `GET /app/settings/profile` → 307 → `/login?next=/app/settings/profile`
  - All `/app/settings/*` subroutes → 307 to `/login`
  - `GET /api/v1/audit` → 307 (middleware redirect for unauth)


# EPIC-10 — Audit & Settings

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. `Deps:` is law. Admin-only stories (S-10.02, S-10.06, S-10.07) need to validate `usePermission('platform.admin')` before rendering — any bypass is a critical bug.

## 1. Objetivo

Deliver (a) filterable + exportable audit log viewer for admins (Spec 01 §3.5), and (b) complete Settings hub covering profile, security (MFA + sessions), notifications, tenant configuration (vocabulary, custom fields, lost_reasons), WhatsApp/WAHA sessions and billing placeholder. At the end, every write in `organizations`/`users`/`notification_prefs`/`waha_sessions` emits canonical domain event (Spec 01 §6) and ends up in the audit log.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Admin opens `/app/audit`, filters by actor + action + resource_type + date range, cursor pagination works, export CSV downloads file with the same query
- [ ] Regular user accessing `/app/audit` receives 403 (UI + API)
- [ ] `/app/settings/profile` allows you to edit name, locale, timezone with optimistic update; email exchange requires confirmation via link
- [ ] Avatar upload via Supabase Storage (`avatars/` bucket) with preview + basic crop
- [ ] `/app/settings/security` shows MFA status, allows enroll (TOTP) and disable (with double-confirm + password), regenerate recovery codes (10 one-time codes), list active sessions with individual revoke
- [ ] `/app/settings/notifications` lists 4 categories (new message, handoff, LGPD SLA, WAHA ban) × 3 channels (email/in-app/push) with toggles persisted in `notification_prefs`
- [ ] Admin opens `/app/settings/tenant` and edits: logo (upload), display_name, vocabulary by pipeline (lead/client/opportunity), custom fields (add/edit/remove with type + required), lost_reasons (custom list)
- [ ] Admin opens `/app/settings/tenant/whatsapp` and sees 1-2 sessions WAHA with status (warming/active/banned), daily_limit per session editable, re-warm button
- [ ] `/app/settings/billing` renders "Coming soon" placeholder + contact link (does not block other settings)
- [ ] Every PATCH in tenant/profile/notifications/security emits canonical event (`org.updated`, `consent.changed`, `notification_pref.changed`) on `event_log` AND line on `audit_log`
- [ ] Server Action `updateTenant(...)` faz `revalidatePath('/app/settings/tenant')` + `revalidateTag('tenant-config')`
- [ ] Regression suite: 100% of ACs covered in Playwright + RLS isolation in audit_log

## 3. Prerequisites

- EPIC-01 completo: `useAuth`, `usePermission`, app shell, middleware
- EPIC-09 complete: `roles` table populated, `fn_user_has_permission()` available
- Migration 0001-0007 aplicadas: tabelas `audit_log`, `event_log`, `notification_prefs`, `waha_sessions`, `organizations.vocabulary`, `organizations.custom_fields_schema`, `organizations.lost_reasons`, `users.locale`, `users.timezone`, `users.avatar_url`, `mfa_factors`, `recovery_codes`, `auth_sessions`
- Env variables: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WAHA_BASE_URL`
- Supabase Storage bucket `avatars` (public-read) + `tenant-logos` (public-read) criados
- Dev server running on `localhost:3001`
- Playwright MCP connected for QA

## 4. Architecture Contracts

### 4.1 Contracts consumed (from previous epics)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()` returns `{ user, organization_id }` |
| `hook.usePermission` | react_hook | EPIC-01 | `usePermission('platform.admin')` for admin-only gates |
| `db.organizations` | db_table | migration 0001 | RLS via `fn_user_org_ids()`; updates only admin |
| `db.users` | db_table | migration 0001 | Self-only editing via `auth.uid()` |
| `db.audit_log` | db_table | migration 0003 | Append-only; query by filters |
| `db.event_log` | db_table | migration 0003 | Append canonical events Spec 01 §6 |
| `db.notification_prefs` | db_table | migration 0004 | upsert by (user_id, category, channel) |
| `db.waha_sessions` | db_table | migration 0006 | Read+limited update by admin |
| `db.mfa_factors` / `recovery_codes` / `auth_sessions` | db_tables | migration 0002 | Self-only |
| `lib.toast` | toast | EPIC-00 | Sonner for feedback |
| `infra.tanstack-query` | query_provider | EPIC-00 | Mutations + invalidation |
| `hook.useApiClient` | react_hook | EPIC-00 | HTTP wrapper with idempotency-key |
| `lib.supabase.storage` | storage_client | EPIC-00 | Avatar/logo upload |
| `vocab.canonical_actions` | spec | Spec 01 §6 | Source of truth for `event_log.action` |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `api.GET /api/v1/audit` | api_route | S-10.01 | Query: `?actor_id&action&resource_type&from&to&cursor&limit` → `{ data: AuditEntry[], next_cursor }` |
| `route./app/audit` | route | S-10.02 | Admin-only; gate via `usePermission('platform.admin')` |
| `hook.useAuditQuery` | react_hook | S-10.01 | `useAuditQuery(filters): { data, fetchNextPage, isLoading }` (TanStack `useInfiniteQuery`) |
| `route./app/settings/profile` | route | S-10.03 | Self-edit |
| `action.updateProfile` | server_action | S-10.03 | `(input) => Promise<Result>` with `revalidatePath` |
| `route./app/settings/security` | route | S-10.04 | MFA + sessions |
| `action.regenerateRecoveryCodes` | server_action | S-10.04 | Returns 10 plaintext codes 1× |
| `action.revokeSession` | server_action | S-10.04 | By session_id |
| `route./app/settings/notifications` | route | S-10.05 | Prefs toggle |
| `action.updateNotificationPrefs` | server_action | S-10.05 | Batch upsert |
| `route./app/settings/tenant` | route | S-10.06 | Admin-only |
| `action.updateTenant` | server_action | S-10.08 | `(patch) => Promise<Result>` with `revalidatePath('/app/settings/tenant')` + `revalidateTag('tenant-config')` |
| `route./app/settings/tenant/whatsapp` | route | S-10.07 | Admin-only WAHA panel |
| `route./app/settings/billing` | route | S-10.09 | Placeholder Phase 2 |
| `event.org.updated` | domain_event | S-10.06/S-10.08 | Payload `{ organization_id, fields: string[], by: user_id }` |
| `event.consent.changed` | domain_event | S-10.04 | Payload `{ user_id, consent_type, value, at }` (MFA enroll/disable) |
| `event.notification_pref.changed` | domain_event | S-10.05 | Payload `{ user_id, category, channel, enabled }` |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave. Wave 1 = S-10.01.

---

### S-10.01 — API `GET /api/v1/audit` with filters + pagination cursor

**Points**: 3 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 01 §3.5, Spec 09 §4.2 (cursor pagination canon)

#### Context

Endpoint serving the audit log table. Admin-only at the API level (you can't trust just the UI). Canonical cursor pagination: `cursor` = base64 of `{ ts, id }` of the last record. `event_log` is the source table: each canonical write (Spec 01 §6) writes to it. Audit log is the readable projection with actor (users) and resource joins. RLS already guarantees isolation by `organization_id` but the extra `platform.admin` permission check prevents an operator from seeing audit.

#### Files to create

- `app/api/v1/audit/route.ts` — handler `GET` with Zod validation + admin gate
- `lib/api/audit.ts` — query builder + encode/decode cursor
- `types/audit.ts` — `AuditEntry`, `AuditFilters`, `AuditCursor`
- `hooks/useAuditQuery.ts` — `useInfiniteQuery` wrapper

#### Files to modify

- `lib/auth/permissions.ts` — add helper `assertPlatformAdmin()` if it doesn't already exist
- `lib/api/errors.ts` — ensure that `forbidden` returns 403 with canonical shape

#### Implementation steps (sequential)

1. Create Zod schema `AuditFiltersSchema` with `actor_id?, action?, resource_type?, from?: ISO, to?: ISO, cursor?, limit?: 1..100 default 50`
2. Implement `encodeCursor({ts,id})` / `decodeCursor(s)` in base64url
3. Query builder: `from('audit_log').select('*, actor:users(id,name,email,avatar_url)').eq('organization_id', orgId).order('created_at', desc).order('id', desc).limit(limit+1)` applying filters conditionally; if `cursor`, add `.or('created_at.lt.<ts>,and(created_at.eq.<ts>,id.lt.<id>)')`
4. Handler `GET`: parse query → assertPlatformAdmin → query → split (limit+1 → next_cursor if overflow) → return `{ data, next_cursor }`
5. Hook `useAuditQuery(filters)`: `useInfiniteQuery` with `getNextPageParam: (last) => last.next_cursor`

#### Acceptance Criteria (testable)

```gherkin
Given um admin autenticado da org A
When GET /api/v1/audit?limit=50
Then status 200
And response.data tem ≤50 entries
And cada entry tem organization_id === A
And se >50 existem, response.next_cursor é string não-vazia
```

```gherkin
Given um operator (não-admin) autenticado
When GET /api/v1/audit
Then status 403 com error.code === "forbidden"
```

```gherkin
Given audit log tem 120 entries pra org A
When GET /api/v1/audit?limit=50, depois GET com cursor=<resp1.next_cursor>, depois com cursor=<resp2.next_cursor>
Then 50 + 50 + 20 entries retornadas, sem duplicatas, ordenadas desc por created_at
And última request tem next_cursor === null
```

```gherkin
Given audit log tem entries com action=conversation.claimed e action=lead.moved
When GET /api/v1/audit?action=lead.moved
Then todas entries retornadas têm action === "lead.moved"
```

```gherkin
Given audit log tem entries de org A e org B
When admin de A chama GET /api/v1/audit
Then nenhuma entry de B aparece (RLS + permission gate)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | 200 + shape `{data, next_cursor}` for admin | curl with an admin session cookie → assert JSON |
| t2 | api | 403 for operator | curl with operator session → asserts 403 |
| t3 | api | Filter by action works | seed 5 entries `lead.moved` + 5 others → query with filter returns only 5 |
| t4 | api | Cursor pagination does not duplicate | seed 120 entries → 3 calls in a row → 120 unique ids |
| t5 | rls | Admin of A does not see B | seed orgs A+B → admin A query → 0 entries from B |
| t6 | api | Date range respected | seed entries cross-day → query `from`/`to` → only range returns |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/audit"
    request_schema: "query: { actor_id?, action?, resource_type?, from?, to?, cursor?, limit? }"
    response_schema: "{ data: AuditEntry[], next_cursor: string|null }"
    error_codes: [unauthorized, forbidden, validation_error]
  - type: react_hook
    id: "useAuditQuery"
    signature: "(filters: AuditFilters) => UseInfiniteQueryResult<{data, next_cursor}>"
    file: "hooks/useAuditQuery.ts"
```

#### Decisions to record

- Cursor is base64url of `{ts, id}` (composed to break ties in the same timestamp). Default for ALL listing routes for this epic.
- Limit max 100, default 50.

#### Definition of Done

- [ ] All ACs pass
- [ ] Typecheck zero erros novos
- [ ] Lint zero erros novos
- [ ] Commit `feat(EPIC-10): audit api with cursor pagination [wave 1]`
- [ ] Contracts registrados no state file

---

### S-10.02 — Page `/app/audit` (admin only) with table + filters + CSV export

**Points**: 3 | **Priority**: P0 | **Deps**: S-10.01 | **FR refs**: Spec 01 §3.5

#### Contexto

Admin UI to inspect audit log. Table with 6 columns (timestamp, actor, action, resource_type, resource_id, metadata preview), reactive filters bar, infinite scroll, export CSV generates client-side file from complete paged fetch (cap 10k lines to not melt the browser; if overflow, shows warning).

#### Files to create

- `app/(app)/audit/page.tsx` — Server Component that gates access via `usePermission` (HOC or redirect to 403)
- `app/(app)/audit/AuditClient.tsx` — Client Component with table + filters
- `app/(app)/audit/components/FiltersBar.tsx` — actor select + action select + resource_type select + date range picker
- `app/(app)/audit/components/AuditTable.tsx` — virtualized table (TanStack Table)
- `app/(app)/audit/components/ExportCSVButton.tsx` — trigger fetch loop + download
- `lib/csv.ts` — escape + blob helper

#### Files to modify

- `app/(app)/layout.tsx` — add "Audit" item to sidebar visible only to admin

#### Implementation steps (sequential)

1. Page server: check permission server-side; if not admin → `notFound()` or redirect `/app/forbidden`
2. AuditClient: status of filters in URL (searchParams) for deep-linking
3. Hook `useAuditQuery(filters)` returns pages; flatten in rows; virtualized table
4. Filters: actor combobox (async search on org users), action combobox (hardcoded list of Spec 01 §6), resource_type select, date range with presets (today, 7d, 30d, custom)
5. Export CSV: loop until next_cursor === null OR reaches 10k; generate Blob; `URL.createObjectURL` + `<a download>`
6. Empty state with message "No records for these filters"
7. Loading skeleton + error boundary

#### Acceptance Criteria

```gherkin
Given um admin
When navega a /app/audit
Then tabela renderiza com últimos 50 registros
And filtros bar mostra 4 inputs (actor, action, resource_type, date range)
```

```gherkin
Given um operator
When navega a /app/audit
Then é redirecionado pra /app/forbidden ou recebe 404
And item "Audit" não aparece na sidebar
```

```gherkin
Given admin filtra por action=conversation.claimed
When confirma filtro
Then URL atualiza pra ?action=conversation.claimed
And tabela mostra só essas entries
```

```gherkin
Given admin clica "Export CSV"
When download conclui
Then arquivo .csv tem header + N linhas correspondentes ao filter atual
And se >10k entries, toast warning "Limitado a 10k registros — refine filters"
```

```gherkin
Given admin scrolla até o fim da tabela
When chega no bottom
Then próxima página é fetched automaticamente
And spinner inline aparece durante fetch
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Admin sees table | Playwright: login admin → goto /app/audit → assert `<table>` visible |
| t2 | ui | Operator is blocked | Playwright: login operator → goto /app/audit → assert redirect/404 |
| t3 | ui | Filter persists across URL | Playwright: apply filter → reload → filter still active |
| t4 | ui | CSV download | Playwright: click export → assert download event + file content has the expected header |
| t5 | ui | Infinite scroll | Playwright: scroll → assert new rows appear without reload |
| t6 | a11y | Table navigable by keyboard | Tab through filters → focus visible |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/audit"
    auth: "admin only (platform.admin permission)"
  - type: react_component
    id: "AuditTable"
    file: "app/(app)/audit/components/AuditTable.tsx"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Sidebar updates conditionally
- [ ] Commit `feat(EPIC-10): audit page with filters and csv export [wave 2]`

---

### S-10.03 — Page `/app/settings/profile` (avatar, name, email change, locale, timezone)

**Points**: 3 | **Priority**: P0 | **Deps**: S-10.01 | **FR refs**: Spec 01 §3.4

#### Contexto

Profile self-service. Avatar via Supabase Storage bucket `avatars` (path `users/{user_id}/{uuid}.png`). Email change requires confirmation flow: PATCH `/api/v1/settings/profile/email` sends magic link to new email; only updates `auth.users.email` when link is clicked (delegated to Supabase Auth via `updateUser({email})` which already triggers confirmation). Location: `pt-BR | en-US`. Timezone: IANA list (default `America/Sao_Paulo`).

#### Files to create

- `app/(app)/settings/layout.tsx` — sidebar de settings (Profile / Security / Notifications / Tenant / Billing)
- `app/(app)/settings/profile/page.tsx` — Server Component carrega user atual
- `app/(app)/settings/profile/ProfileForm.tsx` — Client with react-hook-form + zod
- `app/(app)/settings/profile/AvatarUpload.tsx` — drag-drop + preview + crop simples (square)
- `app/api/v1/settings/profile/route.ts` — `PATCH` (name/locale/timezone/avatar_url)
- `app/api/v1/settings/profile/email/route.ts` — `POST` trigger confirmation
- `actions/updateProfile.ts` — Server Action wrapper
- `lib/storage/avatars.ts` — upload helper

#### Files to modify

- `hooks/useAuth.ts` — invalidate query after updateProfile to reflect new name/avatar in topbar

#### Implementation steps (sequential)

1. Layout `/app/settings` with sidebar navigation
2. Server page: loads `users` row + current organization
3. Form with fields: avatar (file input), name (string 2-80), locale (select), timezone (combobox with search)
4. AvatarUpload: validate type (image/png|jpeg|webp), size ≤2MB, upload to Storage, returns public URL
5. Email change: input + button "Change email"; confirm with modal "Let's send link to <novo>"; calls POST `/api/v1/settings/profile/email`; shows status "pending confirmation"
6. Main submit calls the `updateProfile` Server Action → `revalidatePath('/app/settings/profile')` + returns `{ ok: true }`
7. Toast success + optimistic update do topbar via query invalidation

#### Acceptance Criteria

```gherkin
Given user logado
When edita name de "João" pra "João Silva" e clica salvar
Then toast "Perfil atualizado"
And topbar mostra "João Silva" sem reload
And audit_log tem entry action="user.profile_updated" com fields=["name"]
```

```gherkin
Given user faz upload de avatar 1MB png
When upload conclui
Then preview mostra novo avatar
And users.avatar_url no DB aponta pro novo path
And topbar mostra novo avatar
```

```gherkin
Given user tenta upload de arquivo 5MB
When seleciona arquivo
Then erro inline "Máximo 2MB"
And nenhum upload é iniciado
```

```gherkin
Given user pede troca de email pra "novo@x.com"
When confirma modal
Then magic link é enviado pra "novo@x.com"
And UI mostra "Pendente confirmação" até clicar link
And users.email no DB SÓ atualiza após confirmação Supabase
```

```gherkin
Given user muda locale pt-BR → en-US
When salva
Then strings da UI seguinte renderizam em inglês (após reload)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Form renders with current values | Playwright |
| t2 | api | PATCH /profile returns 200 | curl |
| t3 | storage | Avatar is uploaded | Asserts GET on the returned URL → 200 |
| t4 | audit | Audit entry created | DB query after edit |
| t5 | validation | Email change requires confirmation | Ensure that `auth.users.email` does not change immediately |
| t6 | i18n | Locale change persiste | Reload → users.locale = "en-US" |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/profile"
  - type: server_action
    id: "updateProfile"
    signature: "(input: ProfileInput) => Promise<{ok:true}|{error:string}>"
    file: "actions/updateProfile.ts"
  - type: api_route
    id: "PATCH /api/v1/settings/profile"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): profile settings with avatar upload [wave 3]`

---

### S-10.04 — Page `/app/settings/security` (MFA, recovery codes, sessions)

**Points**: 4 | **Priority**: P0 | **Deps**: S-10.03 | **FR refs**: Spec 01 §3.4, EPIC-01 (MFA flow)

#### Contexto

Self-service security hub. MFA: enroll TOTP via Supabase `auth.mfa.enroll()` (shows QR + secret); disable requires re-auth with current password + current MFA code (double-confirm). Recovery codes: generate 10 one-time codes (bcrypt hash in DB, plaintext shown 1× in UI with copy/print button). Sessions: list `auth_sessions` rows (id, user_agent, ip, created_at, last_seen_at) with revoke button per session (you cannot revoke the current session without warning).

#### Files to create

- `app/(app)/settings/security/page.tsx`
- `app/(app)/settings/security/MFAPanel.tsx` — enroll/disable
- `app/(app)/settings/security/RecoveryCodes.tsx` — display + regenerate
- `app/(app)/settings/security/SessionsList.tsx` — tabela + revoke
- `app/api/v1/settings/security/mfa/route.ts` — POST `enroll` / `disable` / `verify`
- `app/api/v1/settings/security/recovery-codes/route.ts` — POST `regenerate`
- `app/api/v1/settings/security/sessions/route.ts` — GET list
- `app/api/v1/settings/security/sessions/[id]/revoke/route.ts` — POST
- `actions/regenerateRecoveryCodes.ts`
- `actions/revokeSession.ts`
- `lib/security/recovery-codes.ts` — gerar + hash

#### Implementation steps (sequential)

1. MFAPanel: 3 estados (no MFA / pending verify / enrolled)
2. Enroll: calls Supabase `auth.mfa.enroll()` → shows QR (otpauth URL → qrcode lib) + secret text → input for first verification code → verify → enrolled status
3. Disable: modal with inputs password + current TOTP code → POST verify → audit + delete factor → emit `consent.changed { user_id, consent_type:"mfa", value:false }`
4. Recovery codes: when enrolling, show 10 auto-generated codes (hex 10 chars); "Regenerate" button requires re-auth with TOTP; after regenerating, old invalidated
5. Sessions: GET list; each row with badge "current" if id === current session; revoke: confirm modal → POST → row some
6. Eventos: enroll → `event.consent.changed value:true`, disable → false, regenerate → audit `user.recovery_codes_regenerated`

#### Acceptance Criteria

```gherkin
Given user sem MFA
When clica "Ativar MFA"
Then QR code aparece + secret texto
And after typar código TOTP válido + submit, MFA fica enrolled
And event_log tem evento "consent.changed" com value=true
And 10 recovery codes aparecem 1× com botão copy
```

```gherkin
Given user com MFA enrolled
When clica "Desativar MFA"
Then modal exige senha + código TOTP
And só após ambos válidos, MFA é desativado
And event_log tem evento "consent.changed" com value=false
```

```gherkin
Given user enrolled clica "Regenerar recovery codes"
When confirma com TOTP
Then 10 novos códigos aparecem
And códigos antigos não funcionam mais em /login/recovery
```

```gherkin
Given user tem 3 sessions ativas
When abre /app/settings/security e clica revoke na session #2
Then session #2 some da lista
And tentativa de uso desse cookie cai em 401
```

```gherkin
Given user clica revoke na sessão atual
When confirma
Then warning "Você será deslogado" aparece
And após confirm, redirect pra /login
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | MFA enroll fluxo | Playwright |
| t2 | api | MFA disable requires password+TOTP | curl without password → 400 |
| t3 | ui | Recovery codes only appear 1× | Reload page → no longer appear |
| t4 | api | Sessions list isolates by user | DB seed → query → user sessions only |
| t5 | api | Revoke invalidates cookie | After revoke, next request with cookie → 401 |
| t6 | event | consent.changed issued | DB query event_log after enroll/disable |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/security"
  - type: api_route
    id: "POST /api/v1/settings/security/mfa"
  - type: api_route
    id: "POST /api/v1/settings/security/sessions/:id/revoke"
  - type: server_action
    id: "regenerateRecoveryCodes"
  - type: server_action
    id: "revokeSession"
  - type: domain_event
    id: "consent.changed"
    payload: "{ user_id, consent_type, value, at }"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): security settings mfa+sessions+recovery [wave 4]`

---

### S-10.05 — Page `/app/settings/notifications` (preferences email/in-app/push)

**Points**: 2 | **Priority**: P0 | **Deps**: S-10.03 | **FR refs**: Spec 01 §3.4, Spec 07 (workers de notification)

#### Contexto

4×3 matrix of preferences. Categories: `new_message`, `handoff`, `lgpd_sla`, `waha_ban`. Channels: `email`, `in_app`, `push`. State at `notification_prefs(user_id, category, channel, enabled)` with unique constraint. Defaults: all `in_app=true`, `email=true` to `lgpd_sla`+`waha_ban`+`handoff`, `email=false` to `new_message` (prevents spam), `push=false` on all (explicitly enable).

#### Files to create

- `app/(app)/settings/notifications/page.tsx`
- `app/(app)/settings/notifications/NotificationsMatrix.tsx`
- `app/api/v1/settings/notifications/route.ts` — GET (matrix) + PATCH (batch upsert)
- `actions/updateNotificationPrefs.ts`

#### Implementation steps (sequential)

1. Server page loads current preferences (left join with defaults)
2. Matrix: table 4 rows × 3 columns with `<Switch>` in each cell
3. PATCH is batch: array `[{category, channel, enabled}, ...]` upsert
4. Optimistic UI: toggle changes local state immediately; rollback in error
5. Each toggle emits `event.notification_pref.changed`

#### Acceptance Criteria

```gherkin
Given user com defaults
When abre /app/settings/notifications
Then matriz renderiza com toggles refletindo defaults
```

```gherkin
Given user toggla email de new_message off→on
When toggle dispara
Then state UI muda imediato
And PATCH /api/v1/settings/notifications retorna 200
And notification_prefs row (user_id, "new_message", "email") tem enabled=true
And event_log tem evento notification_pref.changed
```

```gherkin
Given erro 500 no PATCH
When toggle dispara
Then state UI faz rollback pro valor anterior
And toast "Erro ao salvar"
```

```gherkin
Given user A tem prefs
When user B abre suas notifications
Then user B vê apenas suas próprias prefs (RLS)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Matrix renderiza 4×3 | Playwright count |
| t2 | api | Batch upsert | curl |
| t3 | event | notification_pref.changed | DB query after toggle |
| t4 | rollback | Optimistic rollback | Playwright + mock 500 |
| t5 | rls | User isolation | Seed 2 users → each one only sees their own |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/notifications"
  - type: api_route
    id: "GET/PATCH /api/v1/settings/notifications"
  - type: server_action
    id: "updateNotificationPrefs"
  - type: domain_event
    id: "notification_pref.changed"
    payload: "{ user_id, category, channel, enabled }"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): notification prefs matrix [wave 5]`

---

### S-10.06 — Page `/app/settings/tenant` (admin only): logo, vocabulary, custom fields, lost_reasons

**Points**: 4 | **Priority**: P0 | **Deps**: S-10.05 | **FR refs**: Spec 02 §3.7, Spec 01 §3.4

#### Contexto

Organization configuration. Vocabulary editor: by pipeline, override canonical terms (`lead`, `customer`, `opportunity`, etc.) by company synonyms (e.g. "prospect", "client", "business"). Custom fields: JSON schema `[{key, label, type:'text|number|select|date|boolean', required, options?}]` per pipeline. Lost reasons: array of custom strings (defaults seeded). Logo upload: bucket `tenant-logos`, public-read.

#### Files to create

- `app/(app)/settings/tenant/page.tsx` — Server Component, gate admin
- `app/(app)/settings/tenant/TenantForm.tsx` — display_name + logo
- `app/(app)/settings/tenant/VocabularyEditor.tsx` — per-pipeline override
- `app/(app)/settings/tenant/CustomFieldsEditor.tsx` — list + add/edit/remove
- `app/(app)/settings/tenant/LostReasonsEditor.tsx` — editable chips
- `app/(app)/settings/tenant/LogoUpload.tsx`
- `app/api/v1/settings/tenant/route.ts` — GET + PATCH
- `lib/storage/tenant-logos.ts`

#### Implementation steps (sequential)

1. Page server gate: `assertPlatformAdmin()` ou redirect
2. TenantForm: name + logo (similar a avatar)
3. VocabularyEditor: dropdown pipelines → table `term_canonical → override` editable
4. CustomFieldsEditor: dropdown pipelines → list of fields → modal "Add field" with type, label, key (auto-slug), required, options (if select)
5. LostReasonsEditor: chip input (add/remove); seed defaults on first load
6. Submit calls Server Action `updateTenant` (S-10.08)

#### Acceptance Criteria

```gherkin
Given admin abre /app/settings/tenant
When page carrega
Then form renderiza display_name, logo atual, vocabulary, custom fields, lost_reasons
```

```gherkin
Given operator tenta /app/settings/tenant
When entra
Then 403/redirect
```

```gherkin
Given admin adiciona vocabulary override "lead → prospect" no pipeline X
When salva
Then organizations.vocabulary[pipeline_x].lead === "prospect"
And kanban deste pipeline (em outra tab) renderiza "Prospects" no header (após revalidate)
And event_log tem org.updated com fields=["vocabulary"]
```

```gherkin
Given admin adiciona custom field "CNPJ" tipo text required no pipeline X
When salva
Then organizations.custom_fields_schema[pipeline_x] inclui esse field
And novo lead criado neste pipeline exige CNPJ no form
```

```gherkin
Given admin remove lost_reason "Preço alto"
When salva
Then opção some do dropdown ao marcar lead como lost
```

```gherkin
Given admin faz upload de logo png 500KB
When upload conclui
Then organizations.logo_url atualiza
And topbar mostra novo logo
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Admin acessa | Playwright |
| t2 | rls | Operator bloqueado | Playwright |
| t3 | api | PATCH updates vocabulary | curl + DB |
| t4 | api | Custom fields schema validates type | curl with invalid type → 400 |
| t5 | event | org.updated emitido | DB query |
| t6 | revalidate | Vocabulary reflete em kanban | Playwright cross-tab |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/tenant"
    auth: "admin only"
  - type: api_route
    id: "GET/PATCH /api/v1/settings/tenant"
  - type: domain_event
    id: "org.updated"
    payload: "{ organization_id, fields: string[], by: user_id }"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): tenant settings vocabulary+custom-fields [wave 6]`

---

### S-10.07 — Page `/app/settings/tenant/whatsapp` (admin only): WAHA sessions

**Points**: 3 | **Priority**: P0 | **Deps**: S-10.06 | **FR refs**: Spec 03 §4 (WAHA sessions), Spec 01 §3.4

#### Contexto

Admin panel to view/manage 1-2 WAHA sessions. Status can be `warming | active | banned | disconnected`. Daily limit of messages per session (default 200 when warming, 1000 when active). Re-warm button resets counter and warming status. We will not provision new sessions here (this is EPIC-11 admin platform); just read+limited update.

#### Files to create

- `app/(app)/settings/tenant/whatsapp/page.tsx`
- `app/(app)/settings/tenant/whatsapp/SessionCard.tsx` — status + QR placeholder + daily_limit input
- `app/(app)/settings/tenant/whatsapp/SessionsList.tsx`
- `app/api/v1/settings/tenant/whatsapp/route.ts` — GET (lista)
- `app/api/v1/settings/tenant/whatsapp/[session_id]/route.ts` — PATCH (daily_limit, re-warm)

#### Implementation steps (sequential)

1. Server page gate admin
2. GET org list `waha_sessions`
3. SessionCard: status badge (color-coded), phone number, last_seen, daily_limit input, used_today / daily_limit progress, "Re-warm" button if status !== warming
4. PATCH daily_limit: clamp 50-2000
5. PATCH re-warm: changes status to warming + clears counters + emits `org.updated` with fields=["waha_session.warmup_reset"]
6. Poll every 30s to reflect worker status updates

#### Acceptance Criteria

```gherkin
Given admin abre /app/settings/tenant/whatsapp
When page carrega
Then lista das sessões da org renderiza
And cada uma mostra status badge + número + daily_limit + used_today
```

```gherkin
Given operator tenta acessar
When entra
Then 403/redirect
```

```gherkin
Given admin altera daily_limit de 500 pra 800
When salva
Then waha_sessions.daily_limit no DB = 800
And event_log tem org.updated
```

```gherkin
Given sessão com status=banned
When admin clica "Re-warm"
Then status muda pra warming
And counters zeram
And worker recebe sinal (via realtime ou job)
```

```gherkin
Given admin tenta daily_limit=10000
When submit
Then validation error "max 2000"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Lista renderiza | Playwright |
| t2 | rls | Operator bloqueado | Playwright |
| t3 | api | PATCH clamp | curl daily_limit=10k → 400 |
| t4 | api | Re-warm changes status | DB query after PATCH |
| t5 | event | org.updated | DB query |
| t6 | polling | Status updates without reload | Mock DB change → assert UI updates |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/tenant/whatsapp"
    auth: "admin only"
  - type: api_route
    id: "GET /api/v1/settings/tenant/whatsapp"
  - type: api_route
    id: "PATCH /api/v1/settings/tenant/whatsapp/:session_id"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): waha sessions panel [wave 7]`

---

### S-10.08 — Server Action `updateTenant(...)` with revalidation

**Points**: 2 | **Priority**: P0 | **Deps**: S-10.06 | **FR refs**: Spec 09 §5 (Server Actions canon)

#### Contexto

Centralize tenant mutation into a single testable Server Action. Receives a partial patch and:
1. Validates (Zod) with discriminated union by field type
2. Applies diff between current state and patch (to emit event with exact fields changed)
3. Update the `organizations` row
4. Insert `audit_log` + `event_log` with `org.updated`
5. `revalidatePath('/app/settings/tenant')` + `revalidateTag('tenant-config')`
6. Return `{ ok: true, fields: string[] }`

This story formalizes what S-10.06 and S-10.07 were already called, guaranteeing a single entry-point.

#### Files to create

- `actions/updateTenant.ts` — Server Action with `'use server'`
- `lib/tenant/diff.ts` — `diffOrgPatch(current, patch): string[]`
- `lib/cache/tags.ts` — exportar `TAG_TENANT_CONFIG = 'tenant-config'` (e outros)

#### Files to modify

- `app/(app)/settings/tenant/TenantForm.tsx` — usar Server Action via `useFormState`
- `app/(app)/settings/tenant/whatsapp/SessionCard.tsx` — refactor to use action when applicable (or stick with API if you prefer granular read/write)
- `lib/cache/queries.ts` — wrap tenant config reads with `unstable_cache` tagged `TAG_TENANT_CONFIG`

#### Implementation steps (sequential)

1. Definir `UpdateTenantInput` Zod (partial de display_name, logo_url, vocabulary, custom_fields_schema, lost_reasons, waha defaults)
2. Implementar diff helper
3. Action body: auth → assertPlatformAdmin → validate → load current → diff → update → audit/event → revalidate
4. Migrate S-10.06 forms to call via `useFormState`
5. Asserts that `revalidateTag` invalidates reads on other pages (e.g. kanban that reads vocabulary)

#### Acceptance Criteria

```gherkin
Given admin altera display_name de "Acme" pra "Acme Corp"
When submit form
Then updateTenant é chamado
And organizations.display_name = "Acme Corp"
And event_log tem org.updated com fields=["display_name"]
And topbar reflete novo nome após revalidate (sem hard reload)
```

```gherkin
Given operator chama updateTenant via fetch hack
When request chega
Then action retorna { error: "forbidden" }
And nada muda no DB
```

```gherkin
Given patch com vocabulary inválido (key não-canônico)
When submit
Then action retorna { error: "validation_error", details: [...] }
```

```gherkin
Given admin altera vocabulary
When action conclui
Then queries com tag "tenant-config" são invalidadas
And próximo render do kanban busca vocabulary fresh
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Diff helper returns the correct fields | Vitest |
| t2 | action | Action 200 + revalidate | Playwright + assert new render |
| t3 | action | Operator → forbidden | Playwright |
| t4 | action | Validation error | Playwright |
| t5 | cache | Tag invalidation | Mock cache + asserta evicted |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "updateTenant"
    signature: "(input: UpdateTenantInput) => Promise<{ok:true, fields:string[]} | {error:string}>"
    file: "actions/updateTenant.ts"
  - type: cache_tag
    id: "tenant-config"
    file: "lib/cache/tags.ts"
```

#### Decisions to record

- Cache canonical tag: `tenant-config`. Any read from `organizations.{vocabulary,custom_fields_schema,lost_reasons,display_name,logo_url}` that uses Next cache must use this tag.

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): updateTenant server action with revalidation [wave 8]`

---

### S-10.09 — Page `/app/settings/billing` (Fase 2 placeholder)

**Points**: 2 | **Priority**: P2 | **Deps**: S-10.05 | **FR refs**: Spec 01 §3.4 (billing is outside MVP-B)

#### Contexto

Explicit placeholder to avoid leaving a broken item in the settings sidebar. Shows message "Coming soon" + plan benefits + link `mailto:contato@deskcomm.com.br?subject=Billing` or link to WhatsApp from Deskcomm. No real billing logic.

#### Files to create

- `app/(app)/settings/billing/page.tsx` — static

#### Files to modify

- `app/(app)/settings/layout.tsx` — include "Billing" item in the sidebar with "Coming soon" badge

#### Implementation steps (sequential)

1. Page server static
2. Central card: icon + title "Billing & Planos" + text + CTA `<a href="mailto:..." />`
3. Badge "Coming soon" in sidebar item

#### Acceptance Criteria

```gherkin
Given user abre /app/settings/billing
When page carrega
Then mensagem "Em breve" visível
And botão "Falar com a Deskcomm" abre mailto
```

```gherkin
Given user vê sidebar de settings
When inspeciona item Billing
Then badge "Em breve" aparece ao lado
```

```gherkin
Given user comum (não-admin)
When acessa /app/settings/billing
Then página carrega normal (não-restrita)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Page renders | Playwright |
| t2 | ui | mailto abre | Asserta href |
| t3 | a11y | Keyboard-accessible CTA | Tab + Enter |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/billing"
    auth: "any authenticated user"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] Commit `feat(EPIC-10): billing placeholder [wave 9]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| UI rendering | 18 | S-10.02 to S-10.09 (≈2 per story) |
| API contracts | 14 | S-10.01, S-10.03..S-10.08 |
| RLS / permission gates | 8 | S-10.01, S-10.02, S-10.06, S-10.07, S-10.08 |
| Domain events emitted | 6 | S-10.04, S-10.05, S-10.06, S-10.07, S-10.08 |
| Optimistic UI rollback | 3 | S-10.03, S-10.05, S-10.06 |
| Storage uploads | 2 | S-10.03 (avatar), S-10.06 (logo) |
| Cache revalidation | 2 | S-10.08 (tag-based) |
| **Total** | **~53** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Admin gate only in the UI leaves API exposed | High | `assertPlatformAdmin()` in ALL route + Server Action; specific regression test (operator → 403) by endpoint |
| MFA disable without double-confirm becomes attack | High | Require password + current TOTP in PATCH; rate limit 5/15min |
| Recovery codes in plaintext in logs | High | bcrypt hash in DB; show plaintext only in the generation response; never log in |
| Vocabulary override breaks hardcoded strings in other epics | Medium | Ensure that ALL UI consumes via hook `useVocabulary(pipeline_id)`; `tenant-config` invalid tag |
| Corrupted custom fields schema blocks kanban | Medium | Validate Zod in PATCH; zero-downtime migration; fallback render when schema invalid |
| Avatar/logo upload without size limit drops storage | Medium | Validate client + Edge function before accepting (≤2MB avatar, ≤500KB logo) |
| Audit log query without index = slow with volume | Medium | Index composed `(organization_id, created_at desc, id desc)` in migration; verify EXPLAIN |
| Sessions revoke does not invalidate JWT in use | Medium | Add `auth_sessions.revoked_at` checked by the middleware before accepting request |

## 8. New architectural decisions this epic introduces

- **ADR-NN: Cache canonical tag `tenant-config`** — all reading of editable fields in `/app/settings/tenant` must use `unstable_cache` with this tag. Server Action `updateTenant` revalidates.
- **ADR-NN: Cursor pagination canon** — `base64url({ts, id})` is the default cursor for all admin/audit listings. Document in Spec 09.
- **ADR-NN: Server Action vs API route** — writing that changes the tenant's global config → Server Action (revalidate first-class). Writing that needs explicit idempotency-key or is cross-tab → API route. Documented.
- **ADR-NN: Recovery codes** — 10 hex codes of 10 chars, bcrypt hash, one-time, regeneration invalidates all.

## 9. Anexos

- Screen flow refs: `docs/design-system/screen-flow/03-screen-inventory.md` rotas `/app/audit`, `/app/settings/*`
- Specs refs: 01 §3.4 (settings), 01 §3.5 (audit), 01 §6 (canonical actions/events), 02 §3.7 (vocabulary + custom fields), 03 §4 (WAHA sessions), 09 §4 (cursor pagination), 09 §5 (Server Actions)
- Business rules: T-MFA-01, T-AUDIT-01, AT-VOCAB-01
- Reconciliation log: review R-NN on `tenant-config` tag (create entry after implementation)
