---
epic_id: EPIC-11-admin-platform
epic_name: Super-Admin Platform
priority: P0
estimated_waves: 14
estimated_total_points: 48
depends_on: [EPIC-01, EPIC-03, EPIC-04, EPIC-05, EPIC-08, EPIC-10]
exposes_contracts:
  - "route./admin/dashboard"
  - "route./admin/inbox"
  - "route./admin/inbox/[conversationId]"
  - "route./admin/tenants"
  - "route./admin/tenants/[id]"
  - "route./admin/tenants/[id]/health"
  - "route./admin/audit"
  - "route./admin/lgpd"
  - "route./admin/incidents"
  - "route./admin/incidents/[id]"
  - "route./admin/usage"
  - "route./admin/users"
  - "route./admin/platform-admins"
  - "api.POST /api/v1/admin/tenants/[id]/impersonate"
  - "api.POST /api/v1/admin/tenants/[id]/suspend"
  - "api.POST /api/v1/admin/tenants/[id]/reactivate"
  - "api.POST /api/v1/admin/tenants"
  - "api.POST /api/v1/admin/incidents/[id]/resolve"
  - "api.GET /api/v1/admin/usage"
  - "realtime.admin-inbox-{platform_admin_id}"
  - "realtime.tenant-health-{tenant_id}"
  - "realtime.alerts-platform"
  - "hook.useAdminGuard"
  - "hook.useAdminInbox"
  - "hook.useTenantHealth"
  - "hook.useResolveIncident"
  - "middleware.requirePlatformAdmin"
status: pending
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-11 — Super-Admin Platform

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law. This epic builds the **cross-tenant** layer under the `admin.deskcomm.com` subdomain. Every query depends on `fn_is_platform_admin()` returning `true` to bypass RLS, according to Spec 01 §3.4 and §3.6 (T-04). Nothing here can leak to `/app` regulars.

> **Record 2026-04-28.** Written when the deploy target was Vercel; Today CRM is self-hosted on VPS (see [`docs/runbooks/deploy.md`](../../runbooks/deploy.md)). The body was not rewritten — where it relies on platform resources (multi-domain, password protection), it is a record of that target, not an available path.

## 1. Objetivo

Deliver the complete Super-Admin Platform: 14 cross-tenant routes in `admin.deskcomm.com` that allow the BPO P2 operator (Spec 01 §3.4) triage, observability, impersonate, tenant suspension, cross-tenant audit, LGPD/incidents/usage cross-tenant management and read-only visibility of `platform_admins`. Includes cross-tenant unified inbox via `fn_is_platform_admin()` RLS bypass and 3 dedicated realtime channels (`admin-inbox-{platform_admin_id}`, `tenant-health-{tenant_id}`, `alerts-platform`).

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Subdomain `admin.deskcomm.com` resolves and middleware `requirePlatformAdmin` blocks non-admins with 403
- [ ] Distinctive `/admin/*` layout: admin sidebar + "Platform Mode" banner + visually differentiable theme
- [ ] Dashboard cross-tenant exibe KPIs (tenants ativos, conversas pendentes >10min, alertas WAHA banimento, SLA LGPD em risco, AI budget warnings)
- [ ] Inbox cross-tenant lists conversations from ALL tenants with badge `<TenantBadge>` in each item; new messages arrive via channel `admin-inbox-{platform_admin_id}`
- [ ] Individual tenant page shows overview + Impersonate button + Suspend toggle
- [ ] Health page por tenant: WAHA sessions, Nuvemshop OAuth status, AI budget consumido, audit log lag, todos com indicadores realtime via `tenant-health-{id}`
- [ ] `POST /api/v1/admin/tenants/[id]/impersonate` logs audit `platform_admin.impersonate_started`, sets temporary cookie and redirects to `/app` of that tenant
- [ ] `POST /api/v1/admin/tenants/[id]/suspend` requires `reason` in the body (min. 10 chars), arrow `tenants.status='suspended'`, audit
- [ ] Audit page cross-tenant filtra por tenant + actor + action + date range
- [ ] LGPD cross-tenant page lists all pending/at-risk requests (D+5/D+7) with tenant badge
- [ ] Incidents page lists incidents (WAHA bans, webhook failures); `useResolveIncident` moves to `resolved` + audit
- [ ] Usage page shows messages/day, AI tokens, storage GB per tenant with graphs
- [ ] Users page lists ALL cross-tenant users with tenant + role filters
- [ ] Platform-admins page displays read-only list with note "Modification ONLY via DBA — see Spec 01 §3.4 T-04"
- [ ] Mobile delivery read-only intentional: hidden composer/mutations < `md`; view only allowed (legacy UX decision — Annex §9)

## 3. Prerequisites

- Epics anteriores completos: `EPIC-01` (auth+MFA), `EPIC-03` (inbox + canais realtime), `EPIC-04` (kanban — usado em tenant detail), `EPIC-05` (customer 360 — usado em links), `EPIC-08` (LGPD requests), `EPIC-10` (audit + settings)
- Migrations 0001-0007 applied (including `platform_admins`, `fn_is_platform_admin()`, RLS cross-table policies with bypass)
- Env variables: `NEXT_PUBLIC_ADMIN_HOST=admin.deskcomm.com`, `INTERNAL_SECRET`, `IMPERSONATE_COOKIE_SECRET`
- Pelo menos 2 tenants seedados pra testar cross-tenant
- At least 1 user in `platform_admins` (manual seed via DBA)
- Dev server running on `localhost:3001` with hosts file alias `admin.localhost`
- Playwright MCP conectado pra QA

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()` returns `is_platform_admin` |
| `hook.useAuth` | react_hook | EPIC-01 | Base of `useAdminGuard` |
| `db.platform_admins` | db_table | migration 0001 | Spec 01 §3.4 — read-only via UI |
| `db.fn_is_platform_admin` | db_function | migration 0002 | RLS bypass in all queries admin |
| `db.tenants` | db_table | EPIC-02 | List/detail/suspend/reactivate |
| `db.audit_log` | db_table | EPIC-10 | Cross-tenant query with bypass |
| `db.conversations` | db_table | EPIC-03 | Unified inbox |
| `db.lgpd_requests` | db_table | EPIC-08 | LGPD cross-tenant |
| `db.event_log` | db_table | EPIC-03 | Source of incidents |
| `realtime.inbox-{org_id}` | realtime_channel | EPIC-03 | Conceptually repurposed |
| `ui.<ConversationList>` | react_component | EPIC-03 | Reuse with prop `crossTenant` |
| `ui.<ChatThread>` | react_component | EPIC-03 | Reuse with `readOnlyHint` on mobile |
| `lib.toast` | lib | EPIC-00 | Mutation feedback |
| `infra.tanstack-query` | below | EPIC-00 | Cache layer |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `middleware.requirePlatformAdmin` | middleware | S-11.01 | Server-side helper that validates `fn_is_platform_admin()` + MFA; 403 if failed |
| `hook.useAdminGuard` | react_hook | S-11.01 | Client guard that redirects to `/login` if it is not platform_admin |
| `route./admin/dashboard` | route | S-11.02 | KPIs cross-tenant landing |
| `realtime.alerts-platform` | realtime_channel | S-11.02 | Subscribe for critical cross-tenant alerts |
| `hook.useAdminInbox` | react_hook | S-11.03 | `() => { conversations, isLoading }` cross-tenant with tenant badge |
| `realtime.admin-inbox-{platform_admin_id}` | realtime_channel | S-11.03 | New cross-tenant pro admin messages |
| `route./admin/tenants` | route | S-11.04 | List + filters + search |
| `route./admin/tenants/[id]` | route | S-11.05 | Overview + actions |
| `api.POST /api/v1/admin/tenants` | api_route | S-11.04 | Body `{ name, slug, plan }` → create tenant manually |
| `route./admin/tenants/[id]/health` | route | S-11.06 | Health grid |
| `realtime.tenant-health-{tenant_id}` | realtime_channel | S-11.06 | Realtime status of WAHA/Nuvemshop/AI budget |
| `hook.useTenantHealth` | react_hook | S-11.06 | `(tenantId) => { waha, nuvemshop, aiBudget, auditLag }` |
| `api.POST /api/v1/admin/tenants/[id]/impersonate` | api_route | S-11.07 | Loga audit, set cookie, return `redirect_url` |
| `api.POST /api/v1/admin/tenants/[id]/suspend` | api_route | S-11.08 | Body `{ reason }` (≥10 chars) |
| `api.POST /api/v1/admin/tenants/[id]/reactivate` | api_route | S-11.08 | Body `{ reason }` |
| `route./admin/audit` | route | S-11.09 | Cross-tenant audit |
| `route./admin/lgpd` | route | S-11.10 | Cross-tenant LGPD |
| `route./admin/incidents` | route | S-11.11 | List of incidents |
| `api.POST /api/v1/admin/incidents/[id]/resolve` | api_route | S-11.11 | Body `{ resolution_note }` |
| `hook.useResolveIncident` | react_hook | S-11.11 | Mutation TanStack |
| `route./admin/usage` | route | S-11.12 | Usage/cost per tenant |
| `api.GET /api/v1/admin/usage` | api_route | S-11.12 | Query params `tenant_id?, range?` |
| `route./admin/users` | route | S-11.13 | Cross-tenant users |
| `route./admin/platform-admins` | route | S-11.14 | Read-only |
| `event.platform_admin.impersonate_started` | domain_event | S-11.07 | Issued on `audit_log` with `acting_as_platform_admin=true` |
| `event.tenant.suspended` | domain_event | S-11.08 | Issued with `reason` |
| `event.tenant.reactivated` | domain_event | S-11.08 | ditto |
| `event.incident.resolved` | domain_event | S-11.11 | Issued with `resolution_note` |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave N = last. Internal deps respected by order.

---

### S-11.01 — Layout `/admin` + guard + sidebar + "Platform Mode" banner

**Points**: 4 | **Priority**: P0 | **Deps**: (none, but requires full EPIC-01) | **FR refs**: Spec 01 §3.4, §3.6 (T-04), Sitemap §4

#### Context
First story of the epic — provides the visual and security foundation for all others. The `admin.deskcomm.com` subdomain needs to have specific middleware that validates `fn_is_platform_admin()` server-side before rendering any `/admin/*` routes. Visually, the layout needs to be **unequivocally different** from the regular `/app` — persistent "Platform Mode" banner at the top, admin sidebar with distinct icons, possibly different color accent (maintaining Sage palette). This avoids operational confusion and reinforces that all action there is cross-tenant.

#### Files to create
- `app/admin/layout.tsx` — server component, calls `requirePlatformAdmin` + renders `<AdminShell>`
- `app/admin/page.tsx` — redirect server-side to `/admin/dashboard`
- `lib/auth/requirePlatformAdmin.ts` — server-side helper: read session, check `fn_is_platform_admin()`, require recent MFA, throw 403 or redirect
- `hooks/useAdminGuard.ts` — client guard, redirects if session loses flag
- `components/admin/AdminShell.tsx` — wrapper with sidebar + banner + topbar
- `components/admin/AdminSidebar.tsx` — sidebar with 14 entries
- `components/admin/PlatformModeBanner.tsx` — sticky top, label "PLATFORM MODE", button "Exit to personal app"
- `middleware.ts` — add branch: if `host === ADMIN_HOST` then `requirePlatformAdmin`
- `app/admin/forbidden/page.tsx` — dedicated 403 with instructions

#### Files to modify
- `middleware.ts` — branch per host (`admin.*` → admin guard, otherwise normal flow)
- `next.config.js` — confirm that sub-domain rewrite/host matching is enabled

#### Implementation steps (sequential)
1. Create `lib/auth/requirePlatformAdmin.ts` to: (a) get the session via the Supabase server client; (b) call `select fn_is_platform_admin()`; (c) check `aal === 'aal2'` (recent MFA); (d) return `{ user, platformAdminId }` or throw `redirect('/admin/forbidden')`
2. Update `middleware.ts` to detect host `admin.*` and require auth + flag (early return 401/403)
3. Create `<AdminShell>` with slots `<sidebar>` + `<banner>` + `<children>`
4. Create `<PlatformModeBanner>` sticky with highlight color (not red — use `--sage-warn` from the palette)
5. Create `<AdminSidebar>` with 14 entries (dashboard/inbox/tenants/audit/lgpd/incidents/usage/users/platform-admins) + distinct Phosphor icons
6. `app/admin/layout.tsx` invoca `requirePlatformAdmin()` no top do server component, renderiza `<AdminShell>`
7. `useAdminGuard.ts` client-side checa `useAuth().is_platform_admin` em mount; se false → `router.replace('/login')`
8. Create `/admin/forbidden/page.tsx` with clear message and "Back" link
9. Document host setup in the project README (line about `/etc/hosts` or Vercel multi-domain)

#### Acceptance Criteria (testable)

```gherkin
Given um user que NÃO está em platform_admins
When ele acessa admin.localhost:3001/admin/dashboard
Then ele recebe 403 (página /admin/forbidden) ou redirect pra /login
And nenhuma query cross-tenant é executada (verificar Supabase logs)
```

```gherkin
Given um user que ESTÁ em platform_admins com MFA aal2
When ele acessa admin.localhost:3001/admin
Then ele é redirecionado pra /admin/dashboard
And o banner "MODO PLATAFORMA" está visível sticky no topo
And a sidebar admin renderiza com 14 entradas distintas da sidebar /app
```

```gherkin
Given um platform_admin logado em admin.localhost
When ele clica "Sair pra app pessoal" no banner
Then ele vai pra app.localhost:3001/app/inbox sem perder sessão
And o banner "MODO PLATAFORMA" some
```

```gherkin
Given um platform_admin com sessão aal1 (sem MFA recente)
When ele acessa admin.localhost:3001/admin/dashboard
Then ele é redirecionado pra /login/mfa
```

#### QA test cases (pra QA gate subagent)

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | middleware | Non-admin host does not pass guard | Playwright: GET app.localhost/app/inbox as normal user works |
| t2 | middleware | Admin host without a session → 401 | curl admin.localhost/admin without a cookie → 302 /login |
| t3 | middleware | Host admin com session non-platform-admin → 403 | Playwright: login user comum, navega admin.localhost → /admin/forbidden |
| t4 | rls | `fn_is_platform_admin()` returns false for a normal user | DB query `select fn_is_platform_admin()` impersonating a normal user → false |
| t5 | ui | Sticky banner persists across all /admin/* routes | Playwright snapshot in /admin/dashboard, /admin/tenants, /admin/audit |
| t6 | ui | Admin sidebar has different entries than /app | Playwright: compare `getByRole('navigation')` in /admin vs /app |
| t7 | a11y | Banner has `role=region` + `aria-label="Modo Plataforma"` | Playwright + axe-core |

#### Architecture contracts emitted

```yaml
exposes:
  - type: middleware
    id: "requirePlatformAdmin"
    file: "lib/auth/requirePlatformAdmin.ts"
    signature: "() => Promise<{ user, platformAdminId }>"
    throws: "redirect('/admin/forbidden') | redirect('/login/mfa')"
  - type: react_hook
    id: "useAdminGuard"
    file: "hooks/useAdminGuard.ts"
    signature: "() => void (side-effect: redirect if drops)"
  - type: react_component
    id: "<AdminShell>"
    file: "components/admin/AdminShell.tsx"
  - type: react_component
    id: "<PlatformModeBanner>"
    file: "components/admin/PlatformModeBanner.tsx"
  - type: route
    id: "/admin"
    behavior: "redirect server-side pra /admin/dashboard"
```

#### Decisions to record
- Subdomain is `admin.deskcomm.com` in prod, `admin.localhost:3001` in dev (alias /etc/hosts)
- Banner uses accent color `--sage-warn` (not red — red is reserved for suspended/critical)
- Session cookie is the same `sb-deskcomm-auth` (shared between app and admin) — differentiation is by flag `is_platform_admin`, not by separate cookie

#### Definition of Done
- [ ] All ACs pass Playwright
- [ ] Typecheck zero new errors
- [ ] Lint zero new errors
- [ ] No warnings in the console in dev
- [ ] Commit `feat(EPIC-11): admin layout + guard + banner [wave 1]`
- [ ] Architecture contracts registrados no state file
- [ ] Smoke test: normal user DOES NOT access any /admin route

---

### S-11.02 — Page `/admin/dashboard` (KPIs cross-tenant + alerts banner)

**Points**: 4 | **Priority**: P0 | **Deps**: S-11.01 | **FR refs**: Sitemap §4, Journey 2 steps 2-3

#### Contexto
Default admin landing after login. Shows 5 KPIs cross-tenant cards and a clickable critical alerts banner (Journey 2 step 3 → "Acme Store • 12 pending >10min" leads to `/admin/tenants/[id]/health`). Subscribe to channel `alerts-platform` to receive real-time alerts (ban WAHA, SLA LGPD at risk D+5, AI budget exceeded).

#### Files to create
- `app/admin/dashboard/page.tsx` — server component, busca KPIs initial + hidrata
- `components/admin/dashboard/KPICards.tsx` — 5 cards: tenants ativos, conversas pendentes >10min, alertas WAHA, SLA LGPD em risco, AI budget warnings
- `components/admin/dashboard/AlertsBanner.tsx` — clickable list of critical alerts
- `components/admin/dashboard/AlertItem.tsx` — item individual com severity (critical/warning/info)
- `hooks/useAdminDashboardKPIs.ts` — TanStack query, refetch a cada 30s
- `hooks/useAlertsRealtime.ts` — subscribe `alerts-platform`
- `app/api/v1/admin/dashboard/kpis/route.ts` — GET endpoint com queries agregadas

#### Files to modify
- `lib/realtime/channels.ts` — adicionar `alertsPlatform()` builder

#### Implementation steps (sequential)
1. Create SQL views or aggregate queries: `count(tenants) where status='active'`, `count(conversations) where status='pending' and now()-created_at > '10min'`, etc.
2. Create `GET /api/v1/admin/dashboard/kpis`, which invokes `requirePlatformAdmin()` server-side
3. Create `useAdminDashboardKPIs` (TanStack, `staleTime=15s`, `refetchInterval=30s`)
4. Create `<KPICards>` with 5 Sage-styled cards, each with label + value + delta
5. Create `<AlertsBanner>` with `<AlertItem>` clickable → router.push to relevant route (health, lgpd request, etc.)
6. `useAlertsRealtime` subscribe a `alerts-platform`, on event invalida cache do dashboard + push notification toast
7. `app/admin/dashboard/page.tsx` renderiza grid `<KPICards>` + `<AlertsBanner>` + recent activity

#### Acceptance Criteria (testable)

```gherkin
Given um platform_admin logado
When ele navega pra /admin/dashboard
Then 5 KPI cards renderizam com valores numéricos em < 1s p95
And eventual alerts banner aparece com items clicáveis
```

```gherkin
Given dashboard aberto
When um worker emite event "alert.waha_ban" no canal alerts-platform
Then o banner ganha um novo <AlertItem severity=critical> sem reload
And um toast "Novo alerta crítico" aparece
```

```gherkin
Given um <AlertItem> "Acme Loja • 12 pendentes >10min"
When o admin clica
Then ele vai pra /admin/tenants/{acme-id}/health
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET /api/v1/admin/dashboard/kpis returns 200 with 5 fields | curl with cookie admin |
| t2 | api | Same endpoint with normal user → 403 | curl with common user cookie |
| t3 | rls | KPIs count ROWS for ALL tenants (not just the user) | DB seed 2 tenants, expected bill = sum |
| t4 | realtime | broadcast on alerts-platform → banner updates | Playwright + simulated Supabase Realtime |
| t5 | ui | KPICards renderizam 5 cards | Playwright snapshot |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/dashboard"
  - type: api_route
    id: "GET /api/v1/admin/dashboard/kpis"
    response_schema: "{ tenants_active, conv_pending_10min, waha_ban_alerts, lgpd_at_risk, ai_budget_warnings, alerts: AlertItem[] }"
  - type: realtime_channel
    id: "alerts-platform"
    events: ["alert.waha_ban", "alert.lgpd_at_risk", "alert.ai_budget_exceeded", "alert.tenant_pending_overflow"]
  - type: react_hook
    id: "useAlertsRealtime"
    file: "hooks/useAlertsRealtime.ts"
```

#### Definition of Done
- [ ] ACs pass Playwright
- [ ] Typecheck/lint clean
- [ ] Commit `feat(EPIC-11): admin dashboard + alerts realtime [wave 2]`
- [ ] Regression S-11.01 still passes

---

### S-11.03 — Page `/admin/inbox` cross-tenant unificada

**Points**: 5 | **Priority**: P0 | **Deps**: S-11.01, S-11.02 | **FR refs**: Sitemap §4 (3 col cross-tenant), Jornada 1 adaptada cross-tenant, Spec 01 §3.6 (T-04 bypass RLS)

#### Contexto
Unified inbox that shows conversations from ALL tenants in a single feed. Reuses `<ConversationList>` and `<ChatThread>` from EPIC-03 with prop `crossTenant={true}`, which adds `<TenantBadge>` to each item. Server-side the query runs with `fn_is_platform_admin()` returning true → RLS bypass according to Spec 01 §3.6 policies. Dedicated realtime channel `admin-inbox-{platform_admin_id}` consolidates broadcasts from all `inbox-{org_id}` that the admin has access to.

#### Files to create
- `app/admin/inbox/layout.tsx` — 3 col layout (lista + thread + side panel)
- `app/admin/inbox/page.tsx` — empty state (escolha conversa)
- `app/admin/inbox/[conversationId]/page.tsx` — server component, busca conversation cross-tenant + renderiza thread
- `hooks/useAdminInbox.ts` — TanStack query lista cross-tenant
- `hooks/useAdminInboxRealtime.ts` — subscribe `admin-inbox-{platform_admin_id}`
- `components/admin/inbox/TenantBadge.tsx` — chip with name + tenant slug
- `lib/realtime/admin-inbox-fanout.ts` — worker/edge function that receives events from ALL `inbox-{org_id}` and fan-out to the admin channel

#### Files to modify
- `components/inbox/ConversationList.tsx` — aceitar prop `crossTenant?: boolean` que ativa render de `<TenantBadge>`
- `components/inbox/ChatThread.tsx` — quando `crossTenant`, exibir tenant header acima da thread
- `app/api/v1/conversations/route.ts` — when called `/admin/*`, DO NOT restrict by org_id (delegates to RLS bypass)

#### Implementation steps (sequential)
1. Create `useAdminInbox`, which calls `GET /api/v1/conversations?cross_tenant=true` (server validates `fn_is_platform_admin()`)
2. Modificar `<ConversationList>` pra renderizar `<TenantBadge tenant={conv.tenant}>` quando `crossTenant=true`
3. Create channel `admin-inbox-{platform_admin_id}` in Supabase Realtime + an edge function fanout that listens for cross-tenant inserts in `messages` and broadcasts to the channel
4. `useAdminInboxRealtime` invalidates cache + updates the badge count
5. `app/admin/inbox/[conversationId]/page.tsx` busca conversation com bypass RLS, hidrata thread
6. CRMSidePanel reused shows contact + deal **from the chat tenant** (not from the admin)
7. Composer **disabled** by default (admin doesn't respond — just observes); enable only after impersonate (S-11.07)

#### Acceptance Criteria (testable)

```gherkin
Given 2 tenants com 5 conversas cada
When platform_admin abre /admin/inbox
Then a lista mostra 10 conversas com <TenantBadge> em cada
And ordenação é por last_message_at desc
```

```gherkin
Given /admin/inbox aberto
When uma nova mensagem chega em qualquer tenant
Then o canal admin-inbox-{platform_admin_id} broadcastes
And a lista atualiza com a nova conversa no topo em <500ms
And o tenant badge correto aparece
```

```gherkin
Given platform_admin clicou numa conversa do tenant Acme
When a thread carrega
Then o header mostra "Tenant: Acme Loja"
And o composer está desabilitado (read-only) com hint "Use Impersonate pra responder"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | rls | Cross-tenant query works with platform_admin | DB query as admin → tenant rows A+B |
| t2 | rls | Same query DOES NOT work for normal user | DB query as user A → only rows from A |
| t3 | realtime | Insert into tenant B's messages updates the admin inbox | Playwright + direct INSERT |
| t4 | ui | TenantBadge renders with correct name | Playwright snapshot |
| t5 | ux | Composer desabilitado em /admin/inbox/[id] | Playwright: textarea tem `disabled` |
| t6 | perf | TTI inbox cross-tenant < 1.5s p95 | Lighthouse |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/inbox"
  - type: route
    id: "/admin/inbox/[conversationId]"
  - type: react_hook
    id: "useAdminInbox"
  - type: realtime_channel
    id: "admin-inbox-{platform_admin_id}"
    events: ["message.created", "conversation.updated", "conversation.claimed"]
  - type: react_component
    id: "<TenantBadge>"
```

#### Definition of Done
- [ ] ACs passam, regression S-11.01-02 OK
- [ ] Commit `feat(EPIC-11): admin inbox cross-tenant + realtime fanout [wave 3]`

---

### S-11.04 — Page `/admin/tenants` (list + filters + search + manual creation)

**Points**: 4 | **Priority**: P0 | **Deps**: S-11.01 | **FR refs**: Sitemap §4

#### Contexto
Cross-tenant catalog. Filters: status (active/suspended/onboarding), plan, has_waha_session, last_active range. Search by name/slug/CNPJ. "New tenant" button opens manual wizard (`/admin/tenants/new`) — used for manual onboarding of BPO clients.

#### Files to create
- `app/admin/tenants/page.tsx` — server component com initial fetch
- `app/admin/tenants/new/page.tsx` — manual creation form
- `components/admin/tenants/TenantsTable.tsx` — DataGrid com colunas (name, slug, plan, status, created_at, last_active, actions)
- `components/admin/tenants/TenantsFilters.tsx` — filtros + search
- `hooks/useAdminTenants.ts` — TanStack query com filters
- `hooks/useCreateTenant.ts` — mutation
- `app/api/v1/admin/tenants/route.ts` — GET (list) + POST (create)

#### Implementation steps (sequential)
1. `GET /api/v1/admin/tenants?status=&plan=&search=&page=` com bypass RLS
2. `<TenantsTable>` renders with cursor-based pagination
3. `<TenantsFilters>` com debounced search (300ms)
4. `POST /api/v1/admin/tenants` cria tenant com `status='onboarding'` + audita `tenant.created_by_platform_admin`
5. Wizard manual em `/admin/tenants/new` (campos: name, slug, plan, owner_email)
6. After creating, redirect to `/admin/tenants/[id]`

#### Acceptance Criteria

```gherkin
Given 5 tenants no DB
When admin abre /admin/tenants
Then tabela renderiza 5 rows com filtros + busca disponíveis
```

```gherkin
Given admin no /admin/tenants/new
When ele submete name="Test Loja", slug="test", plan="standard"
Then um tenant é criado com status=onboarding
And admin é redirecionado pra /admin/tenants/{novo-id}
And audit log tem entrada "tenant.created_by_platform_admin"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET /api/v1/admin/tenants returns list | curl |
| t2 | api | POST cria tenant + audit | curl + check audit_log |
| t3 | ui | Search filters in <500ms | Playwright type "acm" → check out Acme |
| t4 | rls | Normal user receives 403 on endpoints | curl |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/tenants"
  - type: route
    id: "/admin/tenants/new"
  - type: api_route
    id: "GET /api/v1/admin/tenants"
  - type: api_route
    id: "POST /api/v1/admin/tenants"
    request_schema: "{ name, slug, plan, owner_email }"
```

#### Definition of Done
- [ ] ACs passam, commit `feat(EPIC-11): admin tenants list + create [wave 4]`

---

### S-11.05 — Page `/admin/tenants/[id]` (overview + impersonate button + suspend toggle)

**Points**: 3 | **Priority**: P0 | **Deps**: S-11.04 | **FR refs**: Sitemap §4

#### Contexto
Detail page of a tenant. Shows overview (counts: users, conversations, leads, deals; plan, status, created_at, owner). Large buttons: "Impersonate" (S-11.07) and "Suspend/Reactivate" (S-11.08). Internal tabs: Overview / Health / Team / Usage (placeholders filled in the next stories).

#### Files to create
- `app/admin/tenants/[id]/layout.tsx` — tabs + tenant header
- `app/admin/tenants/[id]/page.tsx` — overview default
- `components/admin/tenants/TenantOverview.tsx` — cards de counts
- `components/admin/tenants/TenantActions.tsx` — impersonate + suspend buttons
- `components/admin/tenants/SuspendDialog.tsx` — modal com `reason` textarea
- `hooks/useTenantDetail.ts` — fetch overview

#### Implementation steps (sequential)
1. `GET /api/v1/admin/tenants/[id]` returns overview + counts
2. `<TenantOverview>` renderiza grid de counts + metadata
3. `<TenantActions>` with 2 large buttons; suspend opens `<SuspendDialog>` which requires reason
4. Tabs nav: Overview (default) | Health | Team | Usage — placeholders por enquanto
5. Banner amarelo persistente se `tenant.status='suspended'`

#### Acceptance Criteria

```gherkin
Given tenant Acme com 5 users, 100 conversations
When admin abre /admin/tenants/{acme-id}
Then overview mostra "5 users, 100 conversations" + plan + status
And botões "Impersonate" e "Suspend" estão visíveis
```

```gherkin
Given tenant suspended
When admin abre /admin/tenants/{id}
Then banner amarelo "Tenant suspenso desde {data}: {reason}" está sticky no topo
And botão troca pra "Reactivate"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET /api/v1/admin/tenants/[id] returns overview | curl |
| t2 | ui | Banner suspended renderiza com cor warn | Playwright |
| t3 | ui | SuspendDialog requires reason ≥10 chars | Playwright: type "x" → submit disabled |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/tenants/[id]"
  - type: api_route
    id: "GET /api/v1/admin/tenants/[id]"
  - type: react_component
    id: "<SuspendDialog>"
```

#### Definition of Done
- [ ] ACs passam, commit `feat(EPIC-11): tenant detail + overview [wave 5]`

---

### S-11.06 — Page `/admin/tenants/[id]/health` (WAHA + Nuvemshop + AI + audit lag + realtime)

**Points**: 4 | **Priority**: P0 | **Deps**: S-11.05 | **FR refs**: Sitemap §4, Journey 2 step 4

#### Contexto
Health grid of a tenant: status WAHA sessions (working/banned/qr-pending), Nuvemshop OAuth (connected/expired/missing), AI budget consumed (% of the month), audit log lag (seconds behind the last insertion). Realtime via channel `tenant-health-{tenant_id}` receiving broadcasts from workers that update status.

#### Files to create
- `app/admin/tenants/[id]/health/page.tsx`
- `components/admin/tenants/HealthGrid.tsx`
- `components/admin/tenants/HealthCard.tsx` — card individual com indicador colorido
- `hooks/useTenantHealth.ts` — fetch + realtime
- `app/api/v1/admin/tenants/[id]/health/route.ts` — agrega status

#### Implementation steps (sequential)
1. `GET /api/v1/admin/tenants/[id]/health` agrega: WAHA sessions count + status, Nuvemshop oauth_token expiry, AI tokens consumed/budget, lag = `now() - max(created_at) from audit_log`
2. `useTenantHealth` query + subscribe `tenant-health-{tenant_id}`
3. `<HealthGrid>` renderiza 4 `<HealthCard>` (WAHA, Nuvemshop, AI, Audit)
4. Cores: green (OK), amber (warning), red (critical)
5. Workers (WAHA monitor, Nuvemshop sync) emitem broadcast no canal quando status muda

#### Acceptance Criteria

```gherkin
Given tenant Acme com WAHA session "working"
When admin abre /admin/tenants/{acme-id}/health
Then card WAHA mostra "Working" verde
```

```gherkin
Given health page aberto
When worker emite "waha.banned" no canal tenant-health-{id}
Then card WAHA muda pra "Banned" vermelho em <2s sem reload
And card pulsa com transition (motion language)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET /health returns 4 fields | curl |
| t2 | realtime | broadcast updates the card | simulate an event |
| t3 | ui | Cores corretas por status | Playwright snapshot |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/tenants/[id]/health"
  - type: api_route
    id: "GET /api/v1/admin/tenants/[id]/health"
  - type: realtime_channel
    id: "tenant-health-{tenant_id}"
    events: ["waha.banned", "waha.recovered", "nuvemshop.token_expired", "ai.budget_exceeded", "audit.lag_warning"]
  - type: react_hook
    id: "useTenantHealth"
```

#### Definition of Done
- [ ] ACs + regression OK, commit `feat(EPIC-11): tenant health + realtime [wave 6]`

---

### S-11.07 — API `POST /api/v1/admin/tenants/[id]/impersonate`

**Points**: 4 | **Priority**: P0 | **Deps**: S-11.05 | **FR refs**: Sitemap §4 (impersonate action), Spec 01 audit T-04

#### Contexto
Endpoint that allows platform_admin to "enter" a tenant as if they were its user (with flag `acting_as_platform_admin=true` in all subsequent audit_log). Log in `platform_admin.impersonate_started`, set temporary cookie `impersonate-{tenant_id}` (expiry 1h, signed), return redirect URL to `/app/inbox` of that tenant. Endpoint `/end` clears the cookie.

#### Files to create
- `app/api/v1/admin/tenants/[id]/impersonate/route.ts` — POST start
- `app/api/v1/admin/impersonate/end/route.ts` — POST end
- `lib/impersonate/cookie.ts` — sign/verify HMAC do cookie
- `middleware.ts` (modify) — detectar cookie impersonate, injetar `acting_as_platform_admin=true` em request context
- `components/admin/ImpersonateButton.tsx` — button + confirm
- `components/admin/ImpersonateBanner.tsx` — persistent banner at `/app/*` during impersonate, with "Exit impersonate"

#### Implementation steps (sequential)
1. `POST /api/v1/admin/tenants/[id]/impersonate`: validate `requirePlatformAdmin()`, generate an HMAC cookie with `{ tenant_id, platform_admin_id, exp: now+1h }`, write `audit_log` with `action='platform_admin.impersonate_started'` and `acting_as_platform_admin=true`, return `{ redirect_url: '/app/inbox' }`
2. Middleware detecta cookie em rotas `/app/*`, popula `req.context.impersonating = true` + `req.context.tenant_id_override`
3. Every Server Action / API that writes to audit_log uses `req.context.impersonating` to set `acting_as_platform_admin=true`
4. `<ImpersonateBanner>` em `/app/(app)/layout.tsx` (modify) renderiza condicionalmente quando cookie presente
5. Button "Exit impersonate" calls `POST /api/v1/admin/impersonate/end` → clear cookie + audit `platform_admin.impersonate_ended`
6. Cookie automatically expires in 1h; renew requires new call

#### Acceptance Criteria

```gherkin
Given platform_admin no /admin/tenants/{acme-id}
When ele clica "Impersonate" e confirma
Then audit_log tem entrada platform_admin.impersonate_started com acting_as_platform_admin=true
And o admin é redirecionado pra /app/inbox do tenant Acme
And o banner amarelo "Você está atuando como Acme Loja — Sair" aparece sticky
```

```gherkin
Given admin em modo impersonate
When ele envia uma mensagem em /app/inbox
Then audit_log da mensagem tem acting_as_platform_admin=true
```

```gherkin
Given admin em modo impersonate
When ele clica "Sair do impersonate"
Then cookie é limpo, audit log gravado, redirect pra /admin/tenants/{id}
```

```gherkin
Given cookie de impersonate expirou (>1h)
When admin tenta ação em /app
Then cookie é rejeitado, banner some, contexto volta ao normal
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST impersonate returns 200 + cookie | curl + inspect Set-Cookie |
| t2 | audit | Entry with acting_as_platform_admin=true created | DB query |
| t3 | middleware | Expired cookie is rejected | Playwright + clock manipulation |
| t4 | rls | In impersonate mode, queries respect tenant_override | DB seed test |
| t5 | ui | Persistent banner in all /app/* | Playwright snapshot |
| t6 | sec | Cookie is HMAC-signed, tampering rejected | curl with cookie changed → 401 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/admin/tenants/[id]/impersonate"
    request_schema: "{}"
    response_schema: "{ redirect_url: string }"
    side_effects: ["sets cookie impersonate-{tenant_id}", "writes audit_log"]
  - type: api_route
    id: "POST /api/v1/admin/impersonate/end"
  - type: domain_event
    id: "platform_admin.impersonate_started"
    payload: "{ tenant_id, platform_admin_id, started_at }"
  - type: domain_event
    id: "platform_admin.impersonate_ended"
  - type: react_component
    id: "<ImpersonateBanner>"
```

#### Decisions to record
- Impersonate cookie is separated from `sb-deskcomm-auth`, name `deskcomm-impersonate`, HMAC-SHA256 with `IMPERSONATE_COOKIE_SECRET`, expiry 1h, `httpOnly + secure + sameSite=lax`
- Renew: new explicit call to endpoint (not auto-renew, security decision)

#### Definition of Done
- [ ] ACs passam, commit `feat(EPIC-11): impersonate flow + audit [wave 7]`

---

### S-11.08 — API `POST /admin/tenants/[id]/suspend` + `/reactivate`

**Points**: 3 | **Priority**: P0 | **Deps**: S-11.05 | **FR refs**: Spec 01 audit T-04

#### Contexto
Tenant status mutation. Suspend requires `reason` (min 10 chars) — used in cases of fraud, default, abuse. Reactivate also requires reason (audit). Side effects: suspended tenant blocks login of its users (middleware checks `tenant.status`).

#### Files to create
- `app/api/v1/admin/tenants/[id]/suspend/route.ts`
- `app/api/v1/admin/tenants/[id]/reactivate/route.ts`
- `hooks/useSuspendTenant.ts` + `useReactivateTenant.ts`

#### Files to modify
- `middleware.ts` — checar `tenant.status='suspended'` em login → bloqueia
- `<SuspendDialog>` (S-11.05) — wire ao hook

#### Implementation steps
1. `POST /suspend`: valida admin + reason, UPDATE tenants SET status='suspended', suspended_at=now(), suspended_reason=reason; audita `tenant.suspended`
2. `POST /reactivate`: similar, status='active', cleared
3. Middleware checks login: if `tenant.status='suspended'`, redirects to `/account-suspended` (information page)
4. `useSuspendTenant` invalidates `useTenantDetail` + `useAdminTenants`

#### Acceptance Criteria

```gherkin
Given tenant Acme active
When admin chama POST /admin/tenants/{acme-id}/suspend body {reason: "fraude detectada"}
Then tenants.status='suspended' + suspended_reason setado
And audit_log tem entry tenant.suspended
And users do tenant não conseguem mais logar (middleware bloqueia)
```

```gherkin
Given POST /suspend com reason="x" (curto)
Then 422 com error "reason_too_short"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Suspend valid → 200 | curl |
| t2 | api | Reason curto → 422 | curl |
| t3 | audit | Entry created | DB |
| t4 | middleware | User de tenant suspenso → /account-suspended | Playwright |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/admin/tenants/[id]/suspend"
    request_schema: "{ reason: string (min 10) }"
  - type: api_route
    id: "POST /api/v1/admin/tenants/[id]/reactivate"
    request_schema: "{ reason: string (min 10) }"
  - type: domain_event
    id: "tenant.suspended"
  - type: domain_event
    id: "tenant.reactivated"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): suspend/reactivate tenant [wave 8]`

---

### S-11.09 — Page `/admin/audit` cross-tenant com filtros ricos

**Points**: 3 | **Priority**: P0 | **Deps**: S-11.01, EPIC-10 | **FR refs**: Sitemap §4

#### Contexto
Cross-tenant audit viewer. Reusa componentes do EPIC-10 mas adiciona filtro por tenant. Filtros: tenant (multi-select), actor (user search), action (multi-select de domain events), date range. Performance: queries indexadas por `(tenant_id, action, created_at)` conforme Jornada 2 nota.

#### Files to create
- `app/admin/audit/page.tsx`
- `app/admin/audit/[entryId]/page.tsx` — detail
- `components/admin/audit/AuditFiltersAdmin.tsx`
- `hooks/useAdminAuditLog.ts`

#### Files to modify
- `components/audit/AuditTable.tsx` (EPIC-10) — accept prop `crossTenant` that adds tenant column

#### Implementation steps
1. `GET /api/v1/admin/audit?tenant_ids[]=&actor_id=&actions[]=&from=&to=&page=`
2. `<AuditFiltersAdmin>` with async search for tenants and actors
3. Cross-tenant table + cursor pagination
4. Detail page com JSON viewer do payload + actor info + tenant info

#### Acceptance Criteria

```gherkin
Given audit cross-tenant aberto
When admin filtra tenant=Acme + action=conversation.resolved + last 7 days
Then resultados retornam <2s p95
And cada row mostra coluna tenant
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET returns cross-tenant entries | curl |
| t2 | perf | Query <2s com 1M rows | DB seed + benchmark |
| t3 | ui | Filtros funcionam | Playwright |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/audit"
  - type: route
    id: "/admin/audit/[entryId]"
  - type: api_route
    id: "GET /api/v1/admin/audit"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): admin audit cross-tenant [wave 9]`

---

### S-11.10 — Page `/admin/lgpd` cross-tenant LGPD requests

**Points**: 3 | **Priority**: P0 | **Deps**: S-11.01, EPIC-08 | **FR refs**: Sitemap §4, Jornada LGPD nota linha 187-189

#### Contexto
Cross-tenant view of LGPD requests. Focus on SLA (D+5 escalation, D+7 expiration). Red top banner with "X requests expiring in <24h". Reuse of EPIC-08 components with tenant badge.

#### Files to create
- `app/admin/lgpd/page.tsx`
- `app/admin/lgpd/requests/page.tsx`
- `app/admin/lgpd/requests/[id]/page.tsx`
- `hooks/useAdminLGPDRequests.ts`

#### Implementation steps
1. `GET /api/v1/admin/lgpd/requests?status=&risk_level=&tenant_id=`
2. Risk level computed: D+5 no action = `at_risk`, D+7 = `expired`
3. Banner vermelho se algum request `at_risk` ou `expired`
4. Table with tenant badge + countdown timer

#### Acceptance Criteria

```gherkin
Given 3 LGPD requests pendentes em tenants diferentes (1 D+6)
When admin abre /admin/lgpd
Then banner vermelho "1 request vencendo em <24h" aparece
And tabela lista 3 requests com countdown
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET returns cross-tenant requests | curl |
| t2 | logic | Risk level correto | DB seed + check |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/lgpd"
  - type: route
    id: "/admin/lgpd/requests/[id]"
  - type: api_route
    id: "GET /api/v1/admin/lgpd/requests"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): admin lgpd cross-tenant [wave 10]`

---

### S-11.11 — Page `/admin/incidents` + `useResolveIncident`

**Points**: 4 | **Priority**: P1 | **Deps**: S-11.01, S-11.06 | **FR refs**: Sitemap §4

#### Contexto
List of operational incidents — ban WAHA, webhook failures (Nuvemshop, WAHA), worker queue overflow, RLS policy violations. Source: table `incidents` (created in this story if it doesn't exist) + `event_log`. Mutation `useResolveIncident` moves to status=resolved + `resolution_note` mandatory.

#### Files to create
- `app/admin/incidents/page.tsx`
- `app/admin/incidents/[id]/page.tsx` — detail com timeline + payload
- `components/admin/incidents/IncidentsTable.tsx`
- `components/admin/incidents/ResolveIncidentDialog.tsx`
- `hooks/useAdminIncidents.ts`
- `hooks/useResolveIncident.ts`
- `app/api/v1/admin/incidents/route.ts` — GET list
- `app/api/v1/admin/incidents/[id]/route.ts` — GET detail
- `app/api/v1/admin/incidents/[id]/resolve/route.ts` — POST resolve
- `supabase/migrations/00XX_incidents.sql` (modify existing or create) — table `incidents { id, tenant_id, type, severity, payload, status, created_at, resolved_at, resolved_by, resolution_note }` + RLS

#### Implementation steps
1. Migration: table `incidents` with policies (platform_admin only)
2. Existing workers (waha-monitor, nuvemshop-webhook) insert incidents when they detect a failure
3. `GET /api/v1/admin/incidents?status=&severity=&tenant_id=`
4. `<IncidentsTable>` with columns (type, tenant, severity, created_at, status)
5. `useResolveIncident({id, resolution_note})` mutation; invalida lista
6. Realtime: incidents also broadcast on `alerts-platform` (S-11.02)

#### Acceptance Criteria

```gherkin
Given worker WAHA detecta banimento do tenant Acme
When ele insere incident { type: "waha_banned", tenant_id, severity: critical }
Then incident aparece em /admin/incidents
And banner /admin/dashboard alerta
```

```gherkin
Given admin abre incident
When ele clica "Resolver", digita "Sessão restaurada via QR re-scan", confirma
Then incident.status='resolved', resolved_by=admin_id
And event incident.resolved emitido
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Migration aplicou | list_tables |
| t2 | api | GET incidents returns list | curl |
| t3 | api | POST resolve without a note → 422 | curl |
| t4 | rls | platform_admin only | curl as normal user → 403 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "incidents"
  - type: route
    id: "/admin/incidents"
  - type: route
    id: "/admin/incidents/[id]"
  - type: api_route
    id: "GET /api/v1/admin/incidents"
  - type: api_route
    id: "POST /api/v1/admin/incidents/[id]/resolve"
    request_schema: "{ resolution_note: string (min 10) }"
  - type: react_hook
    id: "useResolveIncident"
  - type: domain_event
    id: "incident.resolved"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): incidents + resolve mutation [wave 11]`

---

### S-11.12 — Page `/admin/usage` (usage/cost per tenant + graphs)

**Points**: 3 | **Priority**: P1 | **Deps**: S-11.01 | **FR refs**: Sitemap §4

#### Contexto
Usage/cost view per tenant: messages sent/day, AI tokens consumed, storage GB. Line/bar charts with `recharts` or `tremor`. Range selector (7d/30d/90d). Source: aggregations of `messages`, `ai_usage`, `storage_objects`.

#### Files to create
- `app/admin/usage/page.tsx`
- `components/admin/usage/UsageChart.tsx`
- `components/admin/usage/UsageTable.tsx`
- `hooks/useAdminUsage.ts`
- `app/api/v1/admin/usage/route.ts`

#### Implementation steps
1. `GET /api/v1/admin/usage?range=30d&tenant_id?` agrega por dia
2. `<UsageChart>` with 3 series (messages, AI tokens, storage)
3. Table with totals per tenant ordered by consumption desc
4. Export CSV (button)

#### Acceptance Criteria

```gherkin
Given 3 tenants ativos no último mês
When admin abre /admin/usage com range=30d
Then 3 charts renderizam (msgs, AI, storage) com dados agregados
And tabela mostra ranking por consumo
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET usage returns aggregated data | curl |
| t2 | ui | Charts render without errors | Playwright |
| t3 | export | CSV download funciona | Playwright trigger + verify download |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/usage"
  - type: api_route
    id: "GET /api/v1/admin/usage"
    response_schema: "{ daily: { date, tenant_id, messages, ai_tokens, storage_gb }[] }"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): admin usage charts [wave 12]`

---

### S-11.13 — Page `/admin/users` (lista cross-tenant + filtros)

**Points**: 2 | **Priority**: P1 | **Deps**: S-11.01 | **FR refs**: Sitemap §4

#### Contexto
List ALL users from ALL tenants. Filters: tenant, role (viewer/agent/manager/admin), status (active/disabled), last_login range, search by email/name. Read-only by default — modification actions only via tenant admin (not cross-tenant here).

#### Files to create
- `app/admin/users/page.tsx`
- `app/admin/users/[id]/page.tsx`
- `components/admin/users/UsersTableAdmin.tsx`
- `hooks/useAdminUsers.ts`
- `app/api/v1/admin/users/route.ts`

#### Implementation steps
1. `GET /api/v1/admin/users?tenant_id=&role=&search=&page=`
2. Table with columns (email, name, tenant, role, last_login, status)
3. Detail page mostra org_memberships (multi-tenant), audit recente, conversations atendidas
4. No modification actions — visualization only (UX decision)

#### Acceptance Criteria

```gherkin
Given 50 users em 3 tenants
When admin abre /admin/users
Then tabela paginada renderiza com filtros funcionais
And busca por email funciona em <500ms
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET users cross-tenant | curl |
| t2 | rls | bypass funciona | DB query |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/users"
  - type: route
    id: "/admin/users/[id]"
  - type: api_route
    id: "GET /api/v1/admin/users"
```

#### Definition of Done
- [ ] Commit `feat(EPIC-11): admin users cross-tenant [wave 13]`

---

### S-11.14 — Page `/admin/platform-admins` (read-only)

**Points**: 2 | **Priority**: P2 | **Deps**: S-11.01 | **FR refs**: Spec 01 §3.4 T-04, Sitemap §4

#### Contexto
Last story of the epic. Strictly read-only page that lists platform_admins assets. **Modification NOT via UI** — only via DBA with double-confirmation, as per Spec 01 §3.4 T-04. The page has a prominent warning: "Addition/removal of platform_admins is done exclusively by the DBA via SQL with an explanatory note at `audit_log`. This page is informative."

#### Files to create
- `app/admin/platform-admins/page.tsx`
- `components/admin/platform-admins/PlatformAdminsTable.tsx`
- `components/admin/platform-admins/DBAOnlyNotice.tsx`
- `hooks/useAdminPlatformAdmins.ts`
- `app/api/v1/admin/platform-admins/route.ts` — GET only

#### Implementation steps
1. `GET /api/v1/admin/platform-admins` returns a list with `granted_by`, `granted_at`, `scope`, `mfa_required`, `revoked_at`
2. `<DBAOnlyNotice>` light blue banner on top with text about T-04
3. `<PlatformAdminsTable>` colunas (email, granted_by, granted_at, scope, status)
4. **NONE** create/revoke button
5. Documentation: link to runbook `/runbook/platform-admin-management.md` (placeholder if it does not exist)

#### Acceptance Criteria

```gherkin
Given 2 platform_admins ativos
When admin abre /admin/platform-admins
Then tabela read-only renderiza com 2 entries
And notice "Modificação somente via DBA" está visível e proeminente
And NÃO existem botões de adicionar/remover/editar
```

```gherkin
Given API GET /admin/platform-admins
When chamado
Then retorna apenas SELECT — POST/PATCH/DELETE retornam 405
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | GET returns list | curl |
| t2 | api | POST → 405 Method Not Allowed | curl |
| t3 | ui | No mutation buttons | Playwright: query buttons → 0 |
| t4 | ui | DBAOnlyNotice visible | Playwright snapshot |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/admin/platform-admins"
  - type: api_route
    id: "GET /api/v1/admin/platform-admins"
    notes: "READ-ONLY — POST/PATCH/DELETE return 405"
```

#### Decisions to record
- T-04 enforcement: no API or UI route allows mutation of `platform_admins`. Confirm SQL policy `for all using (false) with check (false)` in the table (already exists in migration 0001) — only DBA with `service_role` can modify it.

#### Definition of Done
- [ ] ACs passam
- [ ] Commit `feat(EPIC-11): platform-admins read-only [wave 14]`
- [ ] Epic full regression suite verde

---

## 6. Regression Suite Cumulative (expected at the end)

Upon completion of the epic, the regression suite must cover, at a minimum:

| Category | # of tests | Origin |
|---|---|---|
| UI rendering (admin layout + 14 pages) | 18 | S-11.01 to S-11.14 |
| API contracts (15+ endpoints) | 22 | ditto |
| RLS bypass (fn_is_platform_admin) | 10 | S-11.01, 03, 04, 09, 13, 14 |
| Realtime channels (3) | 8 | S-11.02, 03, 06 |
| Audit log entries (impersonate, suspend, etc) | 6 | S-11.07, 08, 11 |
| Permission negative tests (user non-admin) | 14 | all |
| Mobile read-only enforcement | 5 | S-11.03, 05, 07 |
| **Total** | **~83** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Poorly implemented RLS bypass leaks data between tenants | Critical | Dedicated RLS tests (t3/t4 in almost all stories); SQL review in PR; smoke test cross-tenant in CI |
| Stolen/forged impersonate cookie | High | HMAC-SHA256 with rotatable secret; expiration 1h; httpOnly+secure+sameSite; audit at each start/end |
| Admin forget active impersonate mode and do actions | Medium | Persistent sticky banner impossible to close; expiry 1h auto; double-confirm on destructive actions |
| Inbox cross-tenant becomes perf bottleneck (10k+ conversations) | Medium | Cursor pagination; index `(last_message_at desc)` global; realtime fanout via edge function |
| Suspend tenant in production by mistake | High | Mandatory reason ≥10 chars; double-confirm modal; immutable audit; reactivate available 24/7 |
| Admin subdomain leaks to crawlers | Bass | `robots.txt` block + `noindex` meta; Vercel password protection optional |
| Platform_admin with session without MFA | Critical | requirePlatformAdmin requires `aal2`; redirect /login/mfa fails |

## 8. New architectural decisions this epic introduces

- **ADR-EPIC-11-01**: Dedicated subdomain `admin.deskcomm.com` instead of path `/admin` on main host. Reason: isolation of cookies, robots, possible Vercel password protection, clear separation of surfaces.
- **ADR-EPIC-11-02**: Impersonate cookie is separated from `sb-deskcomm-auth` (HMAC, expiry 1h, no auto-renew). Reason: explicit auditability + fail-safe.
- **ADR-EPIC-11-03**: Mobile on `/admin` is deliberately read-only — composer and mutations hidden < `md`. Reason: cross-tenant action on mobile is high risk; Requires desktop use.
- **ADR-EPIC-11-04**: 3 dedicated realtime channels (`admin-inbox-{platform_admin_id}`, `tenant-health-{tenant_id}`, `alerts-platform`) instead of N subscription `inbox-{org_id}`. Reason: scale and simplicity of hooks on the front; fanout via edge function server-side.
- **ADR-EPIC-11-05**: `platform_admins` is write-only-via-DBA (T-04 hardened). Page `/admin/platform-admins` is informative UI; no API route exposes mutation.
- **ADR-EPIC-11-06**: Table `incidents` is new source-of-truth for cross-tenant operational failures; workers (WAHA monitor, Nuvemshop webhook) write to it; they also broadcast on `alerts-platform`.

## 9. Anexos

- Screen flow refs: `docs/design-system/screen-flow/01-sitemap.md` §4 (rotas /admin/*); `docs/design-system/screen-flow/02-journeys.md` Jornada 2 (super-admin BPO triagem).
- Specs refs: `docs/specs/01-spec-platform-base.md` §3.4 platform_admins, §3.6 RLS policies com bypass `fn_is_platform_admin()`, T-04 (DBA-only mutation).
- Business rules: T-04 (platform_admins DBA-only), AT-XX (audit cross-tenant com `acting_as_platform_admin`).
- Reconciliation: no cross-spec backlog — epic just consumes existing contracts + adds cross-tenant layer.
- Legacy UX decision (mobile read-only): see Spec 09 §responsive-strategy + design-system `07-responsive-strategy.md`.
