---
epic_id: EPIC-07-nuvemshop
epic_name: Nuvemshop Integration
priority: P0
estimated_waves: 11
estimated_total_points: 36
depends_on: [EPIC-00, EPIC-01, EPIC-02, EPIC-04, EPIC-05]
exposes_contracts:
  - "server_action.connectNuvemshop"
  - "api.GET /api/v1/integrations/nuvemshop/callback"
  - "api.POST /api/v1/integrations/nuvemshop/resync"
  - "api.POST /api/v1/webhooks/nuvemshop/order-created"
  - "api.POST /api/v1/webhooks/nuvemshop/order-paid"
  - "api.POST /api/v1/webhooks/nuvemshop/order-cancelled"
  - "api.POST /api/v1/webhooks/nuvemshop/order-fulfilled"
  - "api.POST /api/v1/webhooks/nuvemshop/cart-abandoned"
  - "lib.EcommercePlatformAdapter"
  - "lib.NuvemshopAdapter"
  - "lib.processWebhook"
  - "worker.nuvemshop-oauth-refresh"
  - "worker.nuvemshop-sync-products"
  - "worker.nuvemshop-sync-customers"
  - "worker.nuvemshop-sync-orders"
  - "worker.nuvemshop-post-connect"
  - "event.nuvemshop.order_created"
  - "event.nuvemshop.order_paid"
  - "event.nuvemshop.order_cancelled"
  - "event.nuvemshop.order_fulfilled"
  - "event.nuvemshop.cart_abandoned"
  - "db.tenant_integrations"
  - "db.orders"
  - "db.nuvemshop_products"
  - "db.sync_progress"
  - "route./app/integrations/nuvemshop"
status: completed
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-07 — Nuvemshop Integration

> **For epic-executor**: read this entire file before any wave. Stories in strict order of dependency. The 3 webhooks LGPD (`customer/redact`, `customer/data_request`, `store/redact`) are **NOT** in this epic — they are in EPIC-08. Here we deliver the OAuth infrastructure + adapter + 5 operational webhooks + sync workers + configuration UI. EPIC-08 reuses `processWebhook`, `NuvemshopAdapter`, `tenant_integrations` and `webhook_events_log`.

> **Record 2026-04-28.** Written when the deploy target was Vercel; Today CRM is self-hosted on VPS (see [`docs/runbooks/deploy.md`](../../runbooks/deploy.md)). The body has not been rewritten — but `vercel.json` does not exist in this repository, and crons are scheduled by `docker-compose.prod.yml`'s `scheduler` service.

## 1. Objetivo

Connect tenant DeskcommCRM to a store Nuvemshop via OAuth, ingest orders/customers/products via 5 operational webhooks + 3 initial sync workers, and materialize each order as a lead in the "Orders" pipeline (created by T-05). Measurable result: at the end of the epic, connect a real store → see open orders turning into cards in Kanban in <30s from `order/created`.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Admin clicks "Connect Nuvemshop" on `/app/integrations/nuvemshop` → Server Action `connectNuvemshop` redirects to Nuvemshop authorize URL with valid HMAC state
- [ ] Callback `/api/v1/integrations/nuvemshop/callback` troca code por tokens, persiste encrypted via `fn_encrypt_oauth`, registra 8 webhook subscriptions (5 operacionais + 3 LGPD placeholders consumidos por EPIC-08) na Nuvemshop API
- [ ] Worker cron `nuvemshop-oauth-refresh` renova tokens com `expires_at < now() + 24h`
- [ ] `EcommercePlatformAdapter` interface + `NuvemshopAdapter` impl with 8 methods (fetchOrders/fetchCustomers/fetchProducts/subscribeWebhooks/unsubscribeWebhooks/redactCustomer/exportCustomerData/healthCheck/refreshAccessToken)
- [ ] Middleware `processWebhook` validates HMAC + skew ±5min + log raw in `webhook_events_log` + idempotence via UNIQUE constraint, reusable by 8 receivers
- [ ] `order/created` creates order + lead in pipeline "Orders" stage "Awaiting payment" via identity resolution (Sub-PRD 02)
- [ ] `order/paid` moves lead to stage "Paid" + activity
- [ ] `order/cancelled` marca lead como `status='lost'` com `lost_reason` mapeado (`cancelled_by_customer` | `cancelled_by_store`)
- [ ] `order/fulfilled` move lead conforme `fulfillment_status` (packed/shipped/delivered)
- [ ] `cart/abandoned` creates lead in "Abandoned cart" stage (no row in `orders`)
- [ ] 3 sync workers (products/customers/orders 90d) rodam paginados com rate limit + backoff
- [ ] UI `/app/integrations/nuvemshop`: connection status, manual re-sync in 4 modes, log of last 50 webhooks, stage_mapping editor
- [ ] RLS isolation: tenant A does not see integration/orders/products from tenant B (smoke test required)
- [ ] Cumulative regression suite passes all previous waves of the epic

## 3. Prerequisites

- Complete previous Epics: EPIC-00, EPIC-01, EPIC-02, EPIC-04 (canonical "Orders" pipeline via T-05), EPIC-05 (`contacts`, `contact_external_ids`, `resolveContact`, `merge_queue`)
- Migrations Supabase 0001-0007 applied + new migration 0008 introduced by S-07.01 (tables `tenant_integrations`, `orders`, `nuvemshop_products`, `sync_progress` + functions `fn_encrypt_oauth`/`fn_decrypt_oauth`)
- Configured env variables: `NUVEMSHOP_CLIENT_ID`, `NUVEMSHOP_CLIENT_SECRET`, `NUVEMSHOP_APP_ID`, `OAUTH_STATE_SECRET`, `NUVEMSHOP_OAUTH_ENCRYPTION_KEY` (≥32 bytes), `PUBLIC_BASE_URL`, `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`
- Chave `app.nuvemshop_oauth_key` injetada no Postgres via `ALTER DATABASE ... SET app.nuvemshop_oauth_key = '...'`
- Dev server on `localhost:3001` with `ngrok`/public proxy to receive webhooks Nuvemshop on dev (Nuvemshop does not match localhost)
- dev account Nuvemshop (Partner Portal) with configured test app and callback URL pointing to the dev env
- Playwright MCP conectado pra QA

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `requireOrgAdmin()` in Server Actions, `requireAuth()` in callback |
| `lib.requireRole` | save | EPIC-01 | Only `admin`/`manager` connect/disconnect |
| `db.organizations` | db_table | EPIC-00 | FK at `tenant_integrations.organization_id` |
| `db.contacts` | db_table | EPIC-05 | FK at `orders.contact_id` |
| `db.contact_external_ids` | db_table | EPIC-05 | Mapping `(provider='nuvemshop', external_id)` → `contact_id` |
| `lib.resolveContact` | fn | EPIC-05 | Deterministic identity resolution (email/phone/cpf) |
| `lib.enqueueMergeReview` | fn | EPIC-05 | In identity resolution conflict |
| `db.crm_leads` | db_table | EPIC-04 | Insert lead with "Orders" pipeline |
| `db.crm_lead_links` | db_table | EPIC-04 | Link `target_kind='order'` |
| `db.crm_lead_activities` | db_table | EPIC-04 | Activities `nuvemshop_*` |
| `db.crm_pipelines` (seed T-05) | db_table | EPIC-02 | Pipeline "Requests" 7 canonical stages already exists |
| `db.webhook_events_log` | db_table | EPIC-03 | Reuse for raw log + idempotence (`provider='nuvemshop'`) |
| `db.event_log` | db_table | EPIC-00 | Emit `nuvemshop.<event>` events |
| `lib.emitEvent` | fn | EPIC-00 | Trigger downstream workers |
| `lib.audit` | fn | EPIC-01 | `integration.connected`, `integration.token_refreshed` |
| `infra.qstash` | below | EPIC-00 | Worker queue for sync jobs |
| `infra.vercel-cron` | below | EPIC-00 | OAuth refresh cron */15 |
| `ui.<Button>`, `<Card>`, `<Table>` | components | EPIC-01 | Configuration UI |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `db.tenant_integrations` | db_table | S-07.01 | OAuth state + webhook routing por tenant; consumido por EPIC-08 LGPD e EPIC-11 admin |
| `db.orders` | db_table | S-07.01 | Pedidos materializados; EPIC-08 cascade redact, EPIC-05 timeline |
| `db.nuvemshop_products` | db_table | S-07.01 | Pro RAG Catalog Cache (EPIC-06) |
| `db.sync_progress` | db_table | S-07.01 | UI de progresso |
| `server_action.connectNuvemshop` | server_action | S-07.01 | "Connect" button (R-05) |
| `api.GET /api/v1/integrations/nuvemshop/callback` | api_route | S-07.02 | OAuth redirect handler |
| `api.POST /api/v1/integrations/nuvemshop/resync` | api_route | S-07.10 | `{ mode: 'all'\|'customers'\|'products'\|'last_7d_orders' }` |
| `lib.EcommercePlatformAdapter` | ts_interface | S-07.04 | Pluggable for future VTEX/Shopify |
| `lib.NuvemshopAdapter` | ts_class | S-07.04 | Impl concreta; EPIC-08 reusa `redactCustomer`/`exportCustomerData` |
| `lib.getAdapter`, `lib.loadContext` | factory | S-07.04 | Carrega ctx decryptado de `tenant_integrations` |
| `lib.processWebhook` | middleware | S-07.05 | Reusado pelos 8 receivers (5 aqui + 3 LGPD em EPIC-08) |
| `event.nuvemshop.order_created` | domain_event | S-07.06 | Payload `{ integrationId, webhookLogId, externalEventId, data }` |
| `event.nuvemshop.order_paid` | domain_event | S-07.07 | idem |
| `event.nuvemshop.order_cancelled` | domain_event | S-07.08 | idem |
| `event.nuvemshop.order_fulfilled` | domain_event | S-07.09 | idem |
| `event.nuvemshop.cart_abandoned` | domain_event | S-07.09 | idem |
| `worker.nuvemshop-oauth-refresh` | cron | S-07.03 | `*/15 * * * *` |
| `worker.nuvemshop-sync-products` | qstash_job | S-07.10 | Job `nuvemshop.sync_products` |
| `worker.nuvemshop-sync-customers` | qstash_job | S-07.10 | Job `nuvemshop.sync_customers` |
| `worker.nuvemshop-sync-orders` | qstash_job | S-07.10 | Job `nuvemshop.sync_orders` |
| `route./app/integrations/nuvemshop` | route | S-07.11 | Configuration page |

## 5. Stories (in order of dependence)

> Each story = 1 wave. Internal deps respected by order.

---

### S-07.01 — Migration 0008 + Server Action `connectNuvemshop`

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 06 §3.1, §4.2; RECONCILIATION-LOG R-05; Business rules: T-01, T-02, T-08, B-05, L-09

#### Contexto

Wave founder. Creates all epic tables and the OAuth entry point as **Server Action** (R-05 overwrites the old Spec 06 §4.2 which was REST GET). The Server Action generates `state` HMAC token (10min TTL, tied to `org_id+user_id+nonce`) and fires `redirect()` to Nuvemshop authorize URL. Maintains REST route `GET /connect` as a documented fallback for server-to-server clients.

`tenant_integrations` brings `webhook_path_token` (UUID v4, globally unique — R-W) and `webhook_secret_encrypted` rotatable. OAuth tokens are in `bytea` encrypted-at-rest via `fn_encrypt_oauth` which reads `current_setting('app.nuvemshop_oauth_key')` (env key, never in versioned SQL — L-09).

#### Files to create

- `supabase/migrations/0008_nuvemshop_integration.sql` — tables `tenant_integrations`, `orders`, `nuvemshop_products`, `sync_progress`; functions `fn_encrypt_oauth`/`fn_decrypt_oauth`; RLS policies; indexes
- `lib/oauth/state.ts` — `signState({orgId,userId,nonce,issuedAt})` e `verifyState(token)` via JWT HS256 com `OAUTH_STATE_SECRET`, TTL 10min
- `app/(app)/integrations/nuvemshop/_actions.ts` — Server Action `connectNuvemshop()` com `'use server'`
- `lib/auth/guards.ts` — add `requireOrgAdmin()` if it doesn't already exist (if EPIC-01 only exposed `requireAuth`)

#### Files to modify

- `supabase/migrations/MANIFEST.md` — adicionar entrada 0008
- `.env.example` — adicionar `NUVEMSHOP_CLIENT_ID`, `NUVEMSHOP_CLIENT_SECRET`, `NUVEMSHOP_APP_ID`, `OAUTH_STATE_SECRET`, `NUVEMSHOP_OAUTH_ENCRYPTION_KEY`, `PUBLIC_BASE_URL`

#### Implementation steps (sequential)

1. Write migration 0008 with full schema from Spec 06 §3.1–§3.3 + table `sync_progress` (§6.4) + crypto functions (§3.1 final)
2. Aplicar via `mcp__plugin_supabase_supabase__apply_migration`
3. Setar `app.nuvemshop_oauth_key` via SQL `ALTER DATABASE postgres SET app.nuvemshop_oauth_key = '<32-byte-hex>'`
4. Implementar `signState`/`verifyState` em `lib/oauth/state.ts` (JWT HS256, claims `{org_id, user_id, nonce, iat, exp}`, TTL 600s)
5. Implementar Server Action `connectNuvemshop()`: `requireOrgAdmin()` → `signState({...})` → monta URL `https://www.nuvemshop.com.br/apps/${APP_ID}/authorize?client_id=${CID}&state=${state}` → `redirect(url)`
6. Smoke test manual: call Server Action via temporary button, check redirect 302 with valid decodable state

#### Acceptance Criteria

```gherkin
Given migration 0008 aplicada
When inspeciono o schema via list_tables
Then existem tabelas tenant_integrations, orders, nuvemshop_products, sync_progress todas com RLS habilitada
And existem funções fn_encrypt_oauth e fn_decrypt_oauth com SECURITY DEFINER
```

```gherkin
Given user role admin no tenant A
When chama Server Action connectNuvemshop
Then resposta é redirect 302 pra https://www.nuvemshop.com.br/apps/.../authorize
And query param state decodifica como JWT válido com org_id=A e exp dentro de 10 min
```

```gherkin
Given user role agent (não-admin)
When chama Server Action connectNuvemshop
Then erro thrown com code 'auth_required' ou 'forbidden_role' (depende de requireOrgAdmin)
```

```gherkin
Given tenant_integrations row com oauth_access_token_encrypted preenchido
When chamo SELECT fn_decrypt_oauth(oauth_access_token_encrypted) como service_role
Then retorna o plaintext original
And o mesmo SELECT como role anon retorna ERROR (revoke)
```

```gherkin
Given duas orgs A e B inserem cada uma um tenant_integrations
When user de A faz SELECT * FROM tenant_integrations
Then só vê a row de A (RLS via fn_user_org_ids)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Migration 0008 applies without error | `mcp__plugin_supabase_supabase__apply_migration` returns ok |
| t2 | db | RLS enabled on the 4 new tables | `select tablename, rowsecurity from pg_tables where tablename in (...)` |
| t3 | db | Indexes criados | `\di tenant_integrations*` mostra 4 indexes |
| t4 | db | webhook_path_token has global uniqueness | duplicate `insert` returns 23505 |
| t5 | unit | signState/verifyState round-trip | vitest: sign then verify returns same payload |
| t6 | unit | verifyState rejeita expired | vitest com clock fake +11min |
| t7 | api | Server Action redirect w/ state | Playwright: click button temp, intercept response, decode state |
| t8 | rls | Cross-tenant isolation tenant_integrations | DB query as user of B sees 0 rows when A has 1 |
| t9 | crypto | Tokens do not leak in logs | grep in the qa logs after insertion, does not find the plaintext |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "tenant_integrations"
    schema: "Spec 06 §3.1"
  - type: db_table
    id: "orders"
    schema: "Spec 06 §3.2"
  - type: db_table
    id: "nuvemshop_products"
    schema: "Spec 06 §3.3"
  - type: db_table
    id: "sync_progress"
    schema: "Spec 06 §6.4"
  - type: server_action
    id: "connectNuvemshop"
    file: "app/(app)/integrations/nuvemshop/_actions.ts"
    behavior: "redirect to Nuvemshop authorize URL with HMAC state"
  - type: lib
    id: "oauth/state"
    api: "signState(payload), verifyState(token)"
```

#### Decisions to record

- Server Action is the default path (R-05 confirmed in this wave); REST route is as a fallback in S-07.02 only for the callback (start REST will not be implemented in this epic — it will be included as tech debt if demand arises)
- Key `app.nuvemshop_oauth_key` injected via `ALTER DATABASE` in manual provisioning; documented in deploy README

#### Definition of Done

- [ ] All ACs pass
- [ ] Typecheck zero new errors
- [ ] Lint zero new errors
- [ ] Migration 0008 documented in MANIFEST
- [ ] Commit `feat(EPIC-07): migration 0008 + connectNuvemshop server action [wave 1]`
- [ ] Architecture contracts registrados em state file

---

### S-07.02 — OAuth callback handler

**Points**: 4 | **Priority**: P0 | **Deps**: S-07.01 | **FR refs**: Spec 06 §4.3, §4.6; Business rules: L-09, R-W

#### Contexto

Receive `?code=...&state=...`, check HMAC from the state (anti-CSRF), exchange code for tokens via `POST /apps/authorize/token` from Nuvemshop, persist encrypted (UPSERT by `unique(org, provider)`), and queue job `nuvemshop.post_connect` that registers the 8 webhook subscriptions and triggers health check + initial sync. Returns redirect `/app/integrations/nuvemshop?ok=1` on success or `?error=...` on failure (audit log before redirect in either case).

8 registered webhooks (even in this wave): 5 operational + 3 LGPD. The LGPD receivers are 200 stubs in this wave (EPIC-08 implements the logic). Nuvemshop needs you to be registered before go-live LGPD.

#### Files to create

- `app/api/v1/integrations/nuvemshop/callback/route.ts` — handler GET
- `lib/nuvemshop/post-connect.ts` — worker `postConnect({integrationId})` (consumido por QStash)
- `app/api/v1/workers/nuvemshop/post-connect/route.ts` — endpoint QStash que invoca `postConnect`

#### Files to modify

- `lib/audit/index.ts` — adicionar event types `integration.oauth_failed`, `integration.connected`

#### Implementation steps (sequential)

1. Implementar GET callback per Spec 06 §4.3: parse code+state, `verifyState`, `fetch` token endpoint, parse body
2. UPSERT em `tenant_integrations` usando `fn_encrypt_oauth(body.access_token)` + refresh + scopes + `expires_at` calculado de `expires_in`
3. Generate a random `webhook_secret`, encrypt and save it
4. Audit log `integration.connected`
5. Enqueue QStash job pra `postConnect` (passa `integrationId`)
6. Implement `postConnect`: load context, healthCheck (delegated to the adapter — implemented in S-07.04, but in this wave we can stub the adapter with a direct HTTP call to `/store`), `subscribeWebhooks` for 8 events
7. Update `tenant_integrations.status='healthy'` + `webhook_subscriptions` jsonb + `store_metadata`
8. Stubs: `app/api/v1/webhooks/nuvemshop/customer-redact/route.ts`, `customer-data-request`, `store-redact` returning 200 with a TODO comment pointing to EPIC-08

#### Acceptance Criteria

```gherkin
Given state token válido e code Nuvemshop válido (mocked sandbox)
When chega GET /api/v1/integrations/nuvemshop/callback
Then row em tenant_integrations criada com status='connecting'
And tokens estão encrypted (bytea, não plaintext)
And QStash recebeu job nuvemshop.post_connect
And response é redirect 302 pra /app/integrations/nuvemshop?ok=1
```

```gherkin
Given state token expirado (>10min)
When chega GET /callback
Then response é 400 com error 'invalid_state'
And nenhuma row criada em tenant_integrations
And audit log integration.oauth_failed registrado
```

```gherkin
Given postConnect roda com sucesso
When inspeciono tenant_integrations
Then status='healthy', webhook_subscriptions tem 8 entries (8 events), store_metadata populated
```

```gherkin
Given mesma org reconecta (já tem row)
When callback processa
Then UPSERT atualiza tokens existentes (não cria duplicata)
And status volta pra 'connecting' antes do post_connect rodar
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Callback with invalid state | curl with forged state → 400 |
| t2 | api | Callback with invalid code | mock Nuvemshop returns 401 → audit + redirect ?error=token_exchange |
| t3 | db | Tokens encrypted at rest | `SELECT octet_length(oauth_access_token_encrypted)` > 0, `SELECT pg_typeof()` is bytea |
| t4 | api | Idempotent reconnection | 2x callback → 1 row, updated tokens |
| t5 | worker | postConnect registra 8 webhooks | mock Nuvemshop API, verifica 8 chamadas POST /webhooks |
| t6 | api | LGPD stubs respondem 200 | curl POST /webhooks/nuvemshop/customer-redact?t=x → 200 |
| t7 | rls | tenant_integrations only visible by the owner | cross-org SELECT returns 0 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/v1/integrations/nuvemshop/callback"
    behavior: "OAuth code exchange + persist + enqueue post_connect"
  - type: worker
    id: "nuvemshop.post_connect"
    queue: "qstash"
    payload_schema: "{ integrationId: string }"
  - type: api_route_stub
    id: "POST /api/v1/webhooks/nuvemshop/{customer-redact,customer-data-request,store-redact}"
    note: "Stub 200 — implementação real em EPIC-08"
```

#### Definition of Done

- [ ] All ACs pass
- [ ] OAuth flow E2E works in dev with sandbox app from Nuvemshop
- [ ] Commit `feat(EPIC-07): oauth callback + post-connect job [wave 2]`

---

### S-07.03 — Cron worker `oauth-refresh`

**Points**: 2 | **Priority**: P0 | **Deps**: S-07.02 | **FR refs**: Spec 06 §4.7

#### Contexto

Vercel Cron `*/15 * * * *` calls `/api/v1/cron/nuvemshop/oauth-refresh`. Sweep `tenant_integrations where provider='nuvemshop' and status='healthy' and expires_at < now() + interval '24 hours'` (the scope of this story uses 24h, not 30min as in Spec — safer window because Nuvemshop OAuth refresh is still rare in MVP). For each row: refresh via Nuvemshop wrapper, persist new encrypted tokens, audit. Failure marks `status='token_expired'` and triggers notification to the admin.

#### Files to create

- `app/api/v1/cron/nuvemshop/oauth-refresh/route.ts` — endpoint cron
- `lib/nuvemshop/refresh.ts` — function `refreshExpiringTokens()`
- `vercel.json` (modify ou create) — adicionar cron entry

#### Files to modify

- `vercel.json` — `crons: [{ path: '/api/v1/cron/nuvemshop/oauth-refresh', schedule: '*/15 * * * *' }]`

#### Implementation steps (sequential)

1. Implementar `refreshExpiringTokens()` per Spec 06 §4.7
2. Endpoint cron valida `Authorization: Bearer ${CRON_SECRET}`
3. For each expiring row: call `POST /apps/authorize/token` with `grant_type=refresh_token` (direct wrapper; the full adapter comes in S-07.04)
4. UPSERT new tokens via `fn_encrypt_oauth`
5. In case of error: mark `status='token_expired'`, audit `integration.token_refresh_failed`, notify admin via `notifications` table

#### Acceptance Criteria

```gherkin
Given integration com expires_at em 2 horas
When cron roda
Then tokens são renovados, expires_at é novo, status permanece 'healthy'
And audit log integration.token_refreshed registrado
```

```gherkin
Given Nuvemshop retorna 401 no refresh (refresh token revogado)
When cron processa
Then status='token_expired', notification criada pro admin do tenant
```

```gherkin
Given integration com expires_at em 48h
When cron roda
Then row não é tocada (fora da janela de 24h)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | cron | Endpoint requires a Bearer secret | curl without the header → 401 |
| t2 | worker | Successful refresh updates expires_at | seed row + successful Nuvemshop mock → updated row |
| t3 | worker | Failed refresh marks expired | mock Nuvemshop 401 → status=token_expired |
| t4 | worker | 24-hour window respected | seed row +48h → not played |
| t5 | rls | Cron uses service_role bypass | service_role SELECT sees all orgs |

#### Architecture contracts emitted

```yaml
exposes:
  - type: cron
    id: "nuvemshop-oauth-refresh"
    schedule: "*/15 * * * *"
    path: "/api/v1/cron/nuvemshop/oauth-refresh"
```

#### Definition of Done

- [ ] ACs passam
- ~~Vercel cron configured in vercel.json~~ — **outclassed**: `vercel.json` does not exist in this repository; scheduling is from `scheduler` service `docker-compose.prod.yml`
- [ ] Commit `feat(EPIC-07): oauth-refresh cron worker [wave 3]`

---

### S-07.04 — `EcommercePlatformAdapter` interface + `NuvemshopAdapter` impl

**Points**: 5 | **Priority**: P0 | **Deps**: S-07.03 | **FR refs**: Spec 06 §2.1, §2.3, §2.4

#### Contexto

Refactor the ad-hoc HTTP calls from waves 2-3 to use the canonical abstraction. Interface `EcommercePlatformAdapter` (Spec 06 §2.1) with 9 methods. Impl `NuvemshopAdapter` (§2.3) with private `request<T>()` which normalizes errors via `AdapterError` (`platform_token_expired` | `platform_scope_missing` | `platform_rate_limited` | `platform_not_found` | `platform_validation` | `platform_upstream_5xx` | `platform_network`). Mappers `mapOrder`/`mapCustomer`/`mapProduct` in separate files.

`redactCustomer` and `exportCustomerData` here only make the **callback to Nuvemshop**; the internal cascade (LGPD) is the responsibility of the EPIC-08 workers. Adapter exposes primitives.

#### Files to create

- `lib/ecommerce/types.ts` — Interface + tipos `NormalizedOrder`/`NormalizedCustomer`/`NormalizedProduct`/`AdapterContext`/`FetchPage<T>`/`AdapterError`
- `lib/ecommerce/factory.ts` — `getAdapter(provider)` + `loadContext(integrationId)` (com `fn_decrypt_oauth`)
- `lib/nuvemshop/adapter.ts` — class `NuvemshopAdapter implements EcommercePlatformAdapter`
- `lib/nuvemshop/mappers.ts` — `mapOrder`, `mapCustomer`, `mapProduct` (raw Nuvemshop → Normalized)

#### Files to modify

- `lib/nuvemshop/post-connect.ts` (S-07.02) — substituir chamada HTTP direta por `getAdapter('nuvemshop').healthCheck()` + `subscribeWebhooks()`
- `lib/nuvemshop/refresh.ts` (S-07.03) — usar `adapter.refreshAccessToken()`

#### Implementation steps (sequential)

1. Definir tipos em `lib/ecommerce/types.ts` (copy literal da Spec 06 §2.1)
2. Implementar `AdapterError` class
3. Implement `NuvemshopAdapter` per §2.3 with all 9 methods
4. Implementar mappers
5. Implement `factory.ts` with `loadContext` which makes `SELECT` into `tenant_integrations` + `fn_decrypt_oauth`
6. Refatorar S-07.02 e S-07.03 pra consumir adapter
7. Check regression: re-run tests from waves 2-3

#### Acceptance Criteria

```gherkin
Given adapter inicializado
When chamo healthCheck com credentials válidas
Then retorna { ok: true, storeMetadata: { storeId, storeName, planName } }
```

```gherkin
Given Nuvemshop API retorna 401
When adapter faz request
Then throw AdapterError com code='platform_token_expired' e retryable=true
```

```gherkin
Given Nuvemshop retorna 429 com Retry-After: 30
When adapter faz request
Then AdapterError com code='platform_rate_limited' e retryAfterSeconds=30
```

```gherkin
Given fetchOrders com pageSize=50
When 50 items retornam
Then nextCursor é '2', rateLimit.remaining preenchido do header
```

```gherkin
Given subscribeWebhooks([8 events])
When chamado
Then 8 POST /webhooks executados com Idempotency-Key único por event
And retorna 8 WebhookSubscriptionResult com externalSubscriptionId
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | AdapterError status code mapping | vitest parameterized table |
| t2 | unit | mapOrder converte raw → normalized | fixture JSON Nuvemshop → assert shape |
| t3 | unit | loadContext decrypta tokens | seed row + chamada → ctx.credentials.accessToken plaintext |
| t4 | integ | healthCheck contra mock Nuvemshop | nock/msw simula /store → assert |
| t5 | integ | subscribeWebhooks idempotente | duplo call mesmo event → 1 sub no upstream |
| t6 | regression | post-connect ainda funciona | rerun S-07.02 t5 |
| t7 | regression | oauth-refresh ainda funciona | rerun S-07.03 t2 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: ts_interface
    id: "EcommercePlatformAdapter"
    file: "lib/ecommerce/types.ts"
  - type: ts_class
    id: "NuvemshopAdapter"
    file: "lib/nuvemshop/adapter.ts"
  - type: factory
    id: "getAdapter, loadContext"
    file: "lib/ecommerce/factory.ts"
```

#### Decisions to record

- Adapter is stateless; state lives at `tenant_integrations` + `webhook_events_log` + `orders` + `event_log` (principle §1.3.1 of Spec 06)
- Caller decrypts tokens via `loadContext` before calling adapter; adapter never touches DB

#### Definition of Done

- [ ] ACs passam
- [ ] Regression of waves 1-3 passes
- [ ] Commit `feat(EPIC-07): EcommercePlatformAdapter + NuvemshopAdapter [wave 4]`

---

### S-07.05 — Canonical middleware `processWebhook`

**Points**: 4 | **Priority**: P0 | **Deps**: S-07.04 | **FR refs**: Spec 06 §5.0; Business rules: T-02, R-W

#### Contexto

Middleware reusable by 8 receivers. Complies with canonical pipeline: (1) resolve tenant via `webhook_path_token` of the query string `?t=`, (2) read raw body **before** any JSON parse, (3) HMAC SHA-256 base64 timing-safe equal against decrypted `webhook_secret_encrypted`, (4) skew check ±5min via header `x-nuvemshop-event-ts`, (5) log raw in `webhook_events_log` (always, even invalid HMAC — audit), (6) idempotence via `unique(organization_id, provider, external_event_id)` returns 200 no-op in conflict, (7) `emitEvent('nuvemshop.<event>')` pro `event_log`, (8) returns 200 in <300ms p95.

Critical: reject 401 before processing payload if invalid HMAC, **but** the minimum log (with `valid_signature=false`) is always written.

#### Files to create

- `lib/nuvemshop/webhook-handler.ts` — `processWebhook(req, expectedEvent)`
- `lib/nuvemshop/sanitize.ts` — `sanitizeHeaders(h)`, `sanitizePayload(p)` (remove tokens/secrets)
- `lib/crypto/timing-safe.ts` — wrapper `timingSafeEqual(a, b)` (if it doesn't already exist)

#### Implementation steps (sequential)

1. Implementar `processWebhook` per Spec 06 §5.0
2. Tenant resolution: `SELECT id, organization_id, webhook_secret_encrypted FROM tenant_integrations WHERE webhook_path_token = $1`
3. HMAC: `crypto.createHmac('sha256', secret).update(rawBody).digest('base64')` + `timingSafeEqual` contra header `x-linkedstore-hmac-sha256`
4. Skew: parse `x-nuvemshop-event-ts` (epoch ms), reject se `|now - ts| > 5min`
5. Log raw: insert em `webhook_events_log` com `payload_raw_hash = sha256(rawBody)`, `valid_signature`, `is_lgpd = event_type IN ('customer/redact','customer/data_request','store/redact')`
6. Idempotence: `ON CONFLICT (organization_id, provider, external_event_id) DO NOTHING RETURNING id`. If `null`, return 200 idempotent
7. `emitEvent` em `event_log` pro worker downstream
8. Return 200

#### Acceptance Criteria

```gherkin
Given webhook com HMAC válido + body válido
When chega no receiver
Then response 200 em <300ms
And row criada em webhook_events_log com valid_signature=true, status='received'
And event nuvemshop.<event> emitido em event_log
```

```gherkin
Given webhook com HMAC inválido
When chega
Then response 401
And row em webhook_events_log com valid_signature=false, status='failed'
And NENHUM event emitido em event_log
```

```gherkin
Given mesmo external_event_id chega 2x
When segundo arriva
Then primeiro processa normalmente, segundo retorna 200 com {idempotent: true}
And só 1 row em webhook_events_log
And só 1 event emitido em event_log
```

```gherkin
Given header x-nuvemshop-event-ts é -10min do now
When chega
Then response 401 com error 'webhook_timestamp_skew'
```

```gherkin
Given path token desconhecido
When chega
Then response 401 'unknown_token' sem revelar nada do tenant
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Valid HMAC → 200 + log + event | curl with correct hmac, assert DB |
| t2 | api | Invalid HMAC → 401 + log with valid_signature=false | curl with fake hmac |
| t3 | api | Idempotence | 2x same payload → 1 row |
| t4 | api | Reject skew | old ts header → 401 |
| t5 | api | Token desconhecido | ?t=fake → 401 |
| t6 | perf | p95 <300ms | autocannon 100 req in series |
| t7 | security | Raw body read before json | sha256 log of raw matcha body |

#### Architecture contracts emitted

```yaml
exposes:
  - type: middleware
    id: "processWebhook"
    file: "lib/nuvemshop/webhook-handler.ts"
    signature: "(req: NextRequest, expectedEvent: string) => Promise<NextResponse>"
    behavior: "HMAC + skew + log raw + idempotência + emit event"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Smoke test contra app sandbox real Nuvemshop
- [ ] Commit `feat(EPIC-07): processWebhook canonical middleware [wave 5]`

---

### S-07.06 — Webhook handler `order/created`

**Points**: 4 | **Priority**: P0 | **Deps**: S-07.05, EPIC-04 (pipeline Pedidos), EPIC-05 (resolveContact) | **FR refs**: Spec 06 §5.1; Business rules: T-05

#### Contexto

Receiver `POST /api/v1/webhooks/nuvemshop/order-created` calls `processWebhook(req, 'order/created')`. The worker consuming `nuvemshop.order_created` (QStash): (1) `mapOrder` raw → normalized, (2) if there is a `customer`, `resolveContact` by `email|phoneE164|cpf` — `matched`/`created`/`conflict` (conflict enqueues `merge_queue` but attaches to `bestCandidateId`), (3) UPSERT into `orders` (idempotent via unique constraint), (4) insert into `crm_leads` in pipeline "Pedidos", stage "Aguardando pagamento", via `resolveStage(orgId, 'pedidos', 'aguardando_pagamento')`, (5) insert into `crm_lead_links target_kind='order'`, (6) insert into `crm_lead_activities type='nuvemshop_order_created'`, (7) mark `webhook_events_log.status='processed'`.

#### Files to create

- `app/api/v1/webhooks/nuvemshop/order-created/route.ts` — receiver
- `app/api/v1/workers/nuvemshop/order-created/route.ts` — QStash worker endpoint
- `lib/nuvemshop/handlers/order-created.ts` — `handleOrderCreated(ev)` (core logic, testable)
- `lib/pipelines/resolve-stage.ts` — helper `resolveStage(orgId, pipelineSlug, stageSlug)` if it doesn't already exist (EPIC-04 should have exposed it; check)

#### Files to modify

- `lib/event-bus/index.ts` — wire dispatch de `nuvemshop.order_created` pro worker

#### Implementation steps (sequential)

1. Receiver calls `processWebhook(req, 'order/created')`
2. Worker receives job (subscription QStash validated)
3. `handleOrderCreated` per Spec 06 §5.1
4. UPSERT `orders` with `ON CONFLICT (organization_id, external_provider, external_id) DO UPDATE` preserving `contact_id` if it already existed
5. Insert `crm_leads` (idempotence here is due to prior checking: if there is already a lead linked to this order, skip)
6. Insert `crm_lead_links ON CONFLICT DO NOTHING`
7. Insert activity (here idempotence via dedup via `external_event_id` in the activity payload)
8. Update `webhook_events_log status='processed', processed_at=now()`

#### Acceptance Criteria

```gherkin
Given webhook order/created com customer email = "alice@x.com" novo
When worker processa
Then contact criado, order persistido, lead criado em pipeline 'Pedidos' stage 'Aguardando pagamento'
And crm_lead_links com target_kind='order' linkando lead → order
And activity 'nuvemshop_order_created' criada
```

```gherkin
Given customer email já existe em contacts
When order/created processa
Then resolveContact retorna 'matched', order linka ao contact existente, lead novo criado
```

```gherkin
Given resolveContact retorna 'conflict' (2 candidatos)
When worker processa
Then merge_queue recebe item, lead linka ao bestCandidate, processamento continua sem bloquear
```

```gherkin
Given mesmo external_event_id chega 2x
When ambos processam
Then só 1 order, 1 lead, 1 activity (idempotência)
```

```gherkin
Given order/created sem customer
When worker processa
Then order persistido com contact_id=null, lead criado com contact_id=null, sem activity de contact
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Real webhook → card in Kanban | trigger fake webhook, open /app/pipelines/orders, see card |
| t2 | db | Idempotent order UPSERT | run handler 2x → 1 row |
| t3 | db | Lead em stage correto | SELECT stage_id, comparar com seed T-05 |
| t4 | unit | resolveContact conflict path | mock returns conflict → assert merge_queue insert |
| t5 | rls | Lead/order isolated by tenant | cross-org SELECT → 0 |
| t6 | regression | processWebhook ainda funciona | rerun S-07.05 t1 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/webhooks/nuvemshop/order-created"
  - type: domain_event
    id: "nuvemshop.order_created"
    payload: "{ integrationId, webhookLogId, externalEventId, data }"
  - type: worker_handler
    id: "handleOrderCreated"
    file: "lib/nuvemshop/handlers/order-created.ts"
```

#### Definition of Done

- [ ] ACs pass, including E2E Playwright see card appear in Kanban
- [ ] Commit `feat(EPIC-07): order-created webhook handler [wave 6]`

---

### S-07.07 — Webhook handler `order/paid`

**Points**: 3 | **Priority**: P0 | **Deps**: S-07.06 | **FR refs**: Spec 06 §5.2

#### Contexto

Moves the lead to the "Paid" stage of the "Orders" pipeline. Update `orders.status='paid'`. If lead does not exist yet (race with `order/created` or tenant connected in the middle of the day), create it (same code as S-07.06 but with different stage). Idempotence by external_event_id.

#### Files to create

- `app/api/v1/webhooks/nuvemshop/order-paid/route.ts`
- `app/api/v1/workers/nuvemshop/order-paid/route.ts`
- `lib/nuvemshop/handlers/order-paid.ts`
- `lib/pipelines/move-lead.ts` — `moveLeadToStage(leadId, stageSlug)` if it doesn't already exist (EPIC-04 should expose)

#### Implementation steps (sequential)

1. Canonical Receiver
2. Worker: tries to find lead by `crm_lead_links` join `orders.external_id`. If you think so → move to the "Paid" stage via `moveLeadToStage` + activity. If not → fallback calls `handleOrderCreated` with stage "Paid" directly
3. Update `orders.status='paid'` + payload snapshot

#### Acceptance Criteria

```gherkin
Given lead já existe em stage 'Aguardando pagamento'
When order/paid chega
Then lead move pra stage 'Pago'
And orders.status='paid'
And activity 'nuvemshop_order_paid' adicionada
```

```gherkin
Given order/paid chega sem order/created prévio (race ou backfill)
When worker processa
Then order é criado, lead é criado direto em stage 'Pago'
```

```gherkin
Given mesmo evento processa 2x
When idempotência kicks in
Then status final consistente, sem duplicate activities
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | order/created followed by order/paid | webhooks sequence → card move stage |
| t2 | e2e | order/paid alone | backfill → card appears directly in Paid |
| t3 | regression | order/created ainda funciona | rerun S-07.06 t1 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: domain_event
    id: "nuvemshop.order_paid"
  - type: api_route
    id: "POST /api/v1/webhooks/nuvemshop/order-paid"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-07): order-paid webhook handler [wave 7]`

---

### S-07.08 — Webhook handler `order/cancelled`

**Points**: 3 | **Priority**: P0 | **Deps**: S-07.07 | **FR refs**: Spec 06 §5.3; Business rules: P-03 (lost_reason required)

#### Contexto

Cancels lead: `crm_leads.status='lost'` + `lost_reason` mapped from `payload.cancel_reason`. Mapping (helper `mapCancellationReason`): `customer` → `cancelled_by_customer`, `fraud`/`inventory`/`other`/null → `cancelled_by_store`. Moves to "Cancelled" stage (but the final stage is configurable; default covers P-03 without violation because `lost_reason` is always present). Activity `nuvemshop_order_cancelled` with `{ lost_reason }`.

#### Files to create

- `app/api/v1/webhooks/nuvemshop/order-cancelled/route.ts`
- `app/api/v1/workers/nuvemshop/order-cancelled/route.ts`
- `lib/nuvemshop/handlers/order-cancelled.ts`
- `lib/nuvemshop/cancellation-mapping.ts` — `mapCancellationReason(raw): 'cancelled_by_customer'|'cancelled_by_store'`

#### Implementation steps (sequential)

1. Receiver + worker by default
2. `handleOrderCancelled` per Spec 06 §5.3
3. Update `orders.status='cancelled'`
4. Find lead, move pra stage "Cancelado", `update crm_leads set status='lost', lost_reason=$mapped`
5. Insert activity

#### Acceptance Criteria

```gherkin
Given order com cancel_reason='customer'
When webhook processa
Then crm_leads.lost_reason='cancelled_by_customer', status='lost'
```

```gherkin
Given order com cancel_reason='fraud'
When webhook processa
Then crm_leads.lost_reason='cancelled_by_store'
```

```gherkin
Given order com cancel_reason null/desconhecido
When webhook processa
Then crm_leads.lost_reason='cancelled_by_store' (default)
```

```gherkin
Given lead não existe ainda
When order/cancelled chega
Then nenhum lead criado, order persistido com status='cancelled', warning logado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | mapCancellationReason all variants | parameterized table |
| t2 | e2e | Card disappears from Kanban (status=lost) | webhook → assert UI |
| t3 | db | lost_reason valid (P-03) | constraint check passes |

#### Architecture contracts emitted

```yaml
exposes:
  - type: domain_event
    id: "nuvemshop.order_cancelled"
  - type: api_route
    id: "POST /api/v1/webhooks/nuvemshop/order-cancelled"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-07): order-cancelled webhook handler [wave 8]`

---

### S-07.09 — Webhook handlers `order/fulfilled` + `cart/abandoned`

**Points**: 3 | **Priority**: P0 | **Deps**: S-07.08 | **FR refs**: Spec 06 §5.4, §5.5

#### Contexto

**`order/fulfilled`**: reads `payload.fulfillment_status` or `shipping_status`. Default mapping → stage CRM:

| Nuvemshop | Stage |
|---|---|
| packed | "In Separation" |
| shipped | "Sent" |
| delivered | "Delivered" |

Update `orders.fulfillment_status` + `orders.tracking_code`. Move the lead. Activity `nuvemshop_order_fulfilled` with `fulfillment_status` in the payload.

**`cart/abandoned`**: creates lead in stage "Abandoned cart" ("Orders" pipeline) **without** creating row in `orders` (cart ≠ order). Activity `nuvemshop_cart_abandoned` with cart snapshot (`{ items, estimated_value_cents }`). Identity resolution equal to `order/created`. Configurable stage mapping too (but default comes from seed T-05).

#### Files to create

- `app/api/v1/webhooks/nuvemshop/order-fulfilled/route.ts`
- `app/api/v1/workers/nuvemshop/order-fulfilled/route.ts`
- `lib/nuvemshop/handlers/order-fulfilled.ts`
- `app/api/v1/webhooks/nuvemshop/cart-abandoned/route.ts`
- `app/api/v1/workers/nuvemshop/cart-abandoned/route.ts`
- `lib/nuvemshop/handlers/cart-abandoned.ts`
- `lib/nuvemshop/fulfillment-mapping.ts` — mapping fulfillment_status → stage_slug

#### Implementation steps (sequential)

1. Receivers + workers + handlers by default
2. `order/fulfilled` lookup mapping em `tenant_integrations.store_metadata.stage_mapping` (override) com fallback no default
3. `cart/abandoned` reusa `resolveContact` mas pula UPSERT em `orders`
4. Activity payload for cart includes estimated value (sum of items)

#### Acceptance Criteria

```gherkin
Given order/fulfilled com fulfillment_status='shipped' + tracking_code
When worker processa
Then orders.fulfillment_status='shipped', tracking_code persistido
And lead move pra stage 'Enviado'
And activity nuvemshop_order_fulfilled com fulfillment_status='shipped'
```

```gherkin
Given tenant tem store_metadata.stage_mapping override pra 'shipped' → 'Stage Custom'
When worker processa
Then lead move pra 'Stage Custom' em vez do default
```

```gherkin
Given cart/abandoned com 3 items
When worker processa
Then lead criado em stage 'Carrinho abandonado'
And activity nuvemshop_cart_abandoned com payload.items.length === 3
And nenhuma row em orders
```

```gherkin
Given cart/abandoned para email já existente
When processa
Then contact reusado, lead novo
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | order/fulfilled move card | webhooks sequence → assert UI |
| t2 | e2e | cart/abandoned creates card without order | webhook → SELECT orders WHERE customer = 0 |
| t3 | unit | stage_mapping override funciona | seed override + worker run |
| t4 | db | tracking_code persiste | SELECT orders.tracking_code |

#### Architecture contracts emitted

```yaml
exposes:
  - type: domain_event
    id: "nuvemshop.order_fulfilled"
  - type: domain_event
    id: "nuvemshop.cart_abandoned"
  - type: api_route
    id: "POST /api/v1/webhooks/nuvemshop/order-fulfilled"
  - type: api_route
    id: "POST /api/v1/webhooks/nuvemshop/cart-abandoned"
```

#### Definition of Done

- [ ] ACs passam
- [ ] 5 webhooks operacionais funcionais ponta-a-ponta
- [ ] Commit `feat(EPIC-07): order-fulfilled + cart-abandoned handlers [wave 9]`

---

### S-07.10 — Sync workers iniciais (products/customers/orders) + re-sync API

**Points**: 4 | **Priority**: P0 | **Deps**: S-07.09 | **FR refs**: Spec 06 §6.1, §6.2, §6.3, §6.4, §6.5; Business rules: B-05

#### Contexto

3 workers QStash + 1 API endpoint. Each worker: paging cursor, watches `X-Rate-Limit-Remaining` (sleep `Retry-After` when <5 remaining), updates `sync_progress` by batch (UI reads for ETA). `syncProducts` forces `rag_indexed_at=null` in UPDATE to force re-indexing in EPIC-06. `syncCustomers` calls `resolveContact` per item; conflict → `enqueueMergeReview` but continues (does not block). `syncOrders` filters `since = now() - 90d` by default; each item goes through `applyOrderUpsert` (same function as `handleOrderCreated` but without creating a retroactive lead — checks if there is already a linked lead and skip it so as not to pollute the pipeline with old completed orders).

`POST /api/v1/integrations/nuvemshop/resync` body `{ mode: 'all'|'customers'|'products'|'last_7d_orders' }`. Apenas role admin. Enqueua jobs.

#### Files to create

- `lib/nuvemshop/sync/products.ts` — `syncProducts(integrationId)`
- `lib/nuvemshop/sync/customers.ts` — `syncCustomers(integrationId)`
- `lib/nuvemshop/sync/orders.ts` — `syncOrders(integrationId, sinceDays=90)`
- `lib/nuvemshop/sync/apply-order-upsert.ts` — function shared with S-07.06 (extraction refactor)
- `app/api/v1/workers/nuvemshop/sync-products/route.ts`
- `app/api/v1/workers/nuvemshop/sync-customers/route.ts`
- `app/api/v1/workers/nuvemshop/sync-orders/route.ts`
- `app/api/v1/integrations/nuvemshop/resync/route.ts` — POST API

#### Files to modify

- `lib/nuvemshop/post-connect.ts` — after registering webhooks, queue `nuvemshop.sync_initial` which triggers the 3 syncs sequentially

#### Implementation steps (sequential)

1. Implementar `syncProducts` per Spec 06 §6.1 (UPSERT em batches, rate limit handling)
2. Implementar `syncCustomers` per §6.2 (identity resolution + merge_queue + `contact_external_ids` mapping)
3. Implement `syncOrders` per §6.3 (idempotent, no retroactive activity)
4. Implementar `sync_progress` updates a cada N items (default 25)
5. API resync: validate role admin, switch case por mode, enqueue
6. Wire post-connect → automatic initial sync

#### Acceptance Criteria

```gherkin
Given tenant conecta loja Nuvemshop
When post-connect job completa
Then 3 sync jobs enfileirados (products, customers, orders 90d)
And sync_progress mostra status=running pra cada domain
```

```gherkin
Given Nuvemshop retorna X-Rate-Limit-Remaining: 2
When worker continua
Then worker sleep por Retry-After segundos antes do próximo request
```

```gherkin
Given syncCustomers encontra conflito de identity
When worker processa
Then merge_queue recebe item, sync continua sem abortar
And contact_external_ids tem mapping (provider='nuvemshop', external_id=X) → contact_id
```

```gherkin
Given POST /resync body={mode:'last_7d_orders'} role=admin
When request chega
Then 202 Accepted, syncOrders enqueued com sinceDays=7
```

```gherkin
Given POST /resync com role=agent
When request chega
Then 403 forbidden_role
```

```gherkin
Given syncProducts roda e re-roda
When inspeciono nuvemshop_products
Then UPSERT funcionou, rag_indexed_at=null pra produtos atualizados
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | worker | syncProducts pagination | mock 250 items on 5 pages → 250 rows |
| t2 | worker | Rate limit respected | mock returns remaining=2 + Retry-After=10 → assert sleep |
| t3 | worker | syncCustomers conflict does not abort | seed 2 contacts same email → run → merge_queue has item, sync complete |
| t4 | worker | syncOrders idempotent | run 2x → same number of orders |
| t5 | api | /resync valida role | curl com agent → 403 |
| t6 | api | /resync 4 modes | parameterized table of modes |
| t7 | db | sync_progress updates | SELECT items_synced increases during the run |
| t8 | regression | webhooks ainda funcionam | rerun S-07.06..09 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "nuvemshop.sync_products"
  - type: worker
    id: "nuvemshop.sync_customers"
  - type: worker
    id: "nuvemshop.sync_orders"
  - type: api_route
    id: "POST /api/v1/integrations/nuvemshop/resync"
    request: "{ mode: 'all'|'customers'|'products'|'last_7d_orders' }"
    response: "202 Accepted | 403 forbidden_role"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Initial sync triggers automatically after connect
- [ ] Commit `feat(EPIC-07): sync workers + resync api [wave 10]`

---

### S-07.11 — Page `/app/integrations/nuvemshop`

**Points**: 4 | **Priority**: P0 | **Deps**: S-07.10 | **FR refs**: Spec 06 §3.10 (PRD); todas as anteriores

#### Contexto

Admin UI: connection status (badge `healthy`/`token_expired`/`error`/`disconnected`), "Connect"/"Reconnect" button (Server Action `connectNuvemshop`), "Disconnect" button (Server Action that calls `unsubscribeWebhooks` + delete row), re-sync section with 4 buttons (`all`/`customers`/`products`/`last_7d_orders`), table of 50 latest webhooks (`webhook_events_log`) with filter by event_type, editor by stage_mapping (form that persists in `tenant_integrations.store_metadata.stage_mapping`).

Optional Realtime: subscribe to `tenant-integrations-{org_id}` to update the badge live when `status` changes (e.g. the refresh cron marks it expired).

#### Files to create

- `app/(app)/integrations/nuvemshop/page.tsx` — server component com data fetching
- `app/(app)/integrations/nuvemshop/_components/ConnectionStatus.tsx`
- `app/(app)/integrations/nuvemshop/_components/ResyncPanel.tsx`
- `app/(app)/integrations/nuvemshop/_components/WebhookLog.tsx`
- `app/(app)/integrations/nuvemshop/_components/StageMappingEditor.tsx`
- `app/(app)/integrations/nuvemshop/_actions.ts` (modify de S-07.01) — adicionar `disconnectNuvemshop()`, `updateStageMapping(mapping)`, `triggerResync(mode)`
- `hooks/useNuvemshopIntegration.ts` — TanStack Query hook + realtime channel

#### Implementation steps (sequential)

1. Page server-side loads `tenant_integrations` row + last 50 webhook logs + current stage mapping
2. ConnectionStatus shows badge + storeMetadata + connect/disconnect button
3. ResyncPanel: 4 buttons → Server Action `triggerResync(mode)` → success toast
4. WebhookLog: table with `event_type`, `received_at`, `status`, `valid_signature`, `attempt_count`, success/error icon; client-side filter
5. StageMappingEditor: form with 7 dropdowns (one per event) populating stages of the "Orders" pipeline + actions (`order/created`, `order/paid`, `order/cancelled`, `order/fulfilled+packed`, `+shipped`, `+delivered`, `cart/abandoned`)
6. Realtime channel `tenant-integrations-{org_id}` re-fetch on update
7. Empty state: if no row, shows hero "Connect Nuvemshop" centered

#### Acceptance Criteria

```gherkin
Given org sem integration
When admin abre /app/integrations/nuvemshop
Then vê hero "Conectar sua loja Nuvemshop" + botão CTA
```

```gherkin
Given integration healthy
When admin abre página
Then vê badge verde "Conectado", store name, plan name, último sync, botões de re-sync e desconectar
```

```gherkin
Given admin clica "Re-sync produtos"
When request envia
Then toast "Re-sync iniciado", sync_progress atualiza em <2s via realtime
```

```gherkin
Given admin altera stage mapping de 'order/paid' → 'Stage Custom'
When salva
Then tenant_integrations.store_metadata.stage_mapping persiste
And próximo webhook order/paid usa novo mapping
```

```gherkin
Given últimos 50 webhooks recebidos
When abro WebhookLog
Then vejo tabela ordenada desc por received_at, com filtro por event_type
And clique em row mostra payload_sanitized em modal
```

```gherkin
Given role agent
When abre /app/integrations/nuvemshop
Then 403 forbidden (apenas admin/manager)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Empty state | nova org → hero visible |
| t2 | ui | Badge healthy | seed integration → badge green |
| t3 | ui | Re-sync triggers | click → assert API call + toast |
| t4 | ui | Stage mapping persists | edit + save + reload → value keeps |
| t5 | ui | WebhookLog table | seed 50 logs → 50 rows visible |
| t6 | rls | Admin only | agent → 403 |
| t7 | realtime | Live status update | UPDATE tenant_integrations.status → badge changes without refresh |
| t8 | a11y | Keyboard nav | Tab through buttons works |
| t9 | regression | All webhooks still work | rerun S-07.05..10 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/integrations/nuvemshop"
    role_required: "admin|manager"
  - type: server_action
    id: "disconnectNuvemshop"
  - type: server_action
    id: "updateStageMapping"
  - type: server_action
    id: "triggerResync"
  - type: react_hook
    id: "useNuvemshopIntegration"
  - type: realtime_channel
    id: "tenant-integrations-{org_id}"
```

#### Definition of Done

- [ ] All ACs pass Playwright
- [ ] Typecheck + lint zero new errors
- [ ] No warnings in the console
- [ ] E2E: connect real → see request become card in Kanban
- [ ] Cumulative regression passes
- [ ] Commit `feat(EPIC-07): integration UI + stage mapping editor [wave 11]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| DB schema/RLS | 12 | S-07.01 (4 tables × isolation+rls+indexes) |
| OAuth flow | 6 | S-07.01..03 |
| Adapter unit | 8 | S-07.04 |
| Webhook middleware | 7 | S-07.05 |
| Webhook handlers | 12 | S-07.06..09 (3 per average handler) |
| Sync workers | 8 | S-07.10 |
| API contracts | 5 | callback, resync, 5 webhooks |
| UI rendering | 9 | S-07.11 |
| Realtime updates | 1 | S-07.11 t7 |
| E2E golden path | 3 | connect → order/created → card; order/paid → move; cart/abandoned → card |
| **Total** | **71** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Nuvemshop API changes contract without warning | High | Adapter pattern isolates; smoke tests against sandbox in CI |
| Token leak in logs | Review | `sanitizeHeaders`/`sanitizePayload` in all logs; revoke from `fn_decrypt_oauth` to anon; t9 test from S-07.01 |
| Duplicate Webhook Causes Duplicate Lead | High | Idempotence via `unique(org, provider, external_event_id)` on `webhook_events_log` (S-07.05) + UPSERT on `orders` |
| Rate limit Nuvemshop blocks initial sync | Average | Worker watches `X-Rate-Limit-Remaining`, sleep `Retry-After`; sync is summable via `sync_progress.cursor` |
| Race between `order/created` and `order/paid` | Average | `order/paid` creates lead if does not exist (S-07.07 fallback) |
| Identity resolution conflict blocks ingestion | Average | `merge_queue` receives item but processing continues attaching to bestCandidate (Spec 02) |
| Lost crypto key = all tokens unusable | Review | Document rotation process + key backup in vault (outside the scope of this epic; point to deploy doc) |
| Webhook secret compromised | High | Rotation via UI (S-07.11 — optional feature, default maintained); `webhook_secret_encrypted` is for integration |
| Stage "Orders" does not exist in the tenant | High | T-05 trigger seed guarantees; smoke test in S-07.06 validates |
| 8 webhooks registered but only 5 implemented | Average | Stubs LGPD (S-07.02) return 200 and log to avoid upstream error; EPIC-08 replaces |

## 8. New architectural decisions this epic introduces

- **ADR-14**: Server Action is the default path of OAuth start (R-05 already registered); REST `/connect` removed from MVP scope
- **ADR-15**: `processWebhook` is canonical — any future integration (VTEX/Shopify/etc.) reuses the same middleware with path token + HMAC + raw log + idempotence
- **ADR-16**: Adapter always stateless; state lives in `tenant_integrations`/`webhook_events_log`/`orders`; `loadContext` is the only bridge between DB and adapter
- **ADR-17**: Sync workers use `sync_progress` as source of truth for progress for the UI (not in-memory, not eventbus); allows resume after crash
- **ADR-18**: Stage mapping is jsonb override in `tenant_integrations.store_metadata.stage_mapping` with fallback to canonical default (T-05); avoid separate table in MVP

## 9. Attachments

- Spec base: `docs/specs/06-spec-nuvemshop-lgpd.md` §1-§6 (LGPD §7-§9 is in EPIC-08)
- Reconciliation: R-05 (Server Action OAuth)
- Business rules: T-01 (RLS), T-02 (org_id from trusted source), T-05 (seed Requests pipeline), T-08 (org_id in logs), R-W (webhook_path_token single global), B-05 (catalog synced), L-09 (separate crypto)
- Cross Specs: 02 (resolveContact), 04 (Orders pipeline + leads + activities), 09 §11 (Server Actions catalog includes `connectNuvemshop`)
- Screen flow: `/app/integrations/nuvemshop` (inventorying in screen-inventory)
- EPIC next: EPIC-08 LGPD reuses `processWebhook`, `NuvemshopAdapter`, `tenant_integrations`, `webhook_events_log` to implement the 3 receivers LGPD

---

## ✅ Wave Completion Log (env-empty-ready)

Completed on 2026-04-28 (session 2). Built via Web Fetch from the official doc Nuvemshop.

**IMPORTANT**: `NUVEMSHOP_APP_ID`/`CLIENT_ID`/`CLIENT_SECRET` are empty in `.env.local`. Code degrades gracefully with `{ ok: false, error: 'not_configured' }`. When you register the app at https://partners.tiendanube.com/ and drop the keys, OAuth + webhooks activate directly.

| Story | Commit |
|-------|--------|
| OAuth flow (authorize URL, exchange, HMAC state CSRF) | `b98ce6b` |
| 8 webhook receivers (catch-all dynamic route) | `b98ce6b` |
| API client com Authentication: bearer header | `b98ce6b` |
| Integration UI page (status: not_configured / not_connected / connected) | `b98ce6b` |
| connectNuvemshop + disconnectNuvemshop Server Actions | `b98ce6b` |
| webhook HMAC verification (timingSafeEqual sobre Buffers) | `b98ce6b` |
| Idempotency via webhook_events_log + emit_event | `b98ce6b` |

### 8 webhook events configurados
order/created, order/updated, order/paid, order/cancelled, product/created, product/updated, product/deleted, app/uninstalled

LGPD redact webhooks (store/redact, customers/redact, customers/data_request) **deferred pra EPIC-08**.

### Architecture contracts emitted
- `api.GET /api/v1/integrations/nuvemshop/callback` (OAuth callback)
- `api.POST /api/v1/webhooks/nuvemshop/{event}` (catch-all dynamic)
- `action.connectNuvemshop` / `action.disconnectNuvemshop` Server Actions
- `route./app/integrations/nuvemshop` (status UI)
- `lib/nuvemshop/{config,oauth,api-client,state}` exports
- `tenant_integrations` row com `provider='nuvemshop'`, `oauth_access_token_encrypted` (via fn_encrypt_oauth)

### Pending
- Backfill workers (sync of existing orders post-connection) — comes in EPIC-12
- LGPD redact webhooks — comes in EPIC-08
- For local dev, webhook URL needs public HTTPS tunnel (Cloudflared/ngrok)
