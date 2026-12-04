---
title: Sub-PRD 01 — Base Platform
parent: 00-prd-master.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
---

# Sub-PRD 01 — Base Platform

> Foundation of DeskcommCRM. Every subsequent subsystem (Customer 360, WhatsApp, Pipeline, IA, Nuvemshop) depends on the capabilities defined here. Technical depth (schema, RLS policies, API payloads) goes to `docs/specs/` in the next phase.

---

## 1. Context & Positioning

The Base Platform solves the **foundational problem**: all data touched by DeskcommCRM needs to be authenticated, isolated by tenant, authorized by role, audited by mutation, and respect LGPD from the first request. Without this, any feature above becomes a regulatory and operational risk.

The Base Platform also supports the transversal administration of the installation. When an administrator needs to monitor an organization, operational access is a temporary session with its own target, mode and deadline; It is neither a permanent bypass nor an implicit membership. The current contract is at [`docs/support-sessions.md`](../support-sessions.md).

This layer **is invisible to the end customer** but governs all guarantees of security, compliance and multi-tenant operation of the product.

---

## 2. Scope

### Within the scope of this sub-PRD

1. User authentication (humans via UI, server-to-server via API)
2. Modelo de tenancy (organizations, user_organizations, super-admin)
3. RBAC with 4 canonical roles + platform super-admin
4. Audit trail of all relevant mutations
5. Framework LGPD (consentimento, redact, data_request)
6. Tenant onboarding (even if not publicly exposed yet)
7. REST API conventions `/api/v1/` (auth, idempotence, pagination, error format, rate limit)

### Outside the scope of this sub-PRD (go to other sub-PRDs)

- End customer modeling / contacts / orders → Sub-PRD 02
- Captura/envio de mensagens WhatsApp → Sub-PRD 03
- Pipeline and tickets → Sub-PRD 04
- IA, RAG, sentiment → Sub-PRD 05
- Webhooks Nuvemshop → Sub-PRD 06

---

## 3. Capacidades Funcionais

### 3.1 Authentication

**What it provides.** Human login via Supabase Auth (email + password + optionally magic link); auth server-to-server via Bearer token (`Authorization: Bearer tok_...`); MFA TOTP forced to role `admin` and super-admin.

**Principles.**
- Always `getUser()` (validates JWT in backend), never `getSession()` (trusts local cookie)
- API key NEVER accepted in query string (leaks in logs from Vercel/CloudFlare)
- Plaintext of Bearer token shown **once** at creation; then just hash SHA256 in the DB
- Session timeout of 1h with refresh rotation enabled
- Cookie SameSite=Strict, HttpOnly, Secure in production

**ACs main.**
- Login with successful email/password returns JWT with claim `tenant_id`
- Attempt to use revoked token returns 401 with `error.code='token_revoked'`
- Admin without MFA is forced to configure TOTP on first login
- API key passed in query string returns 400 with `error.code='auth_in_query_forbidden'`

### 3.2 Multi-tenant Tenancy

**What it provides.** Strong data isolation per tenant via Postgres Row-Level Security on **every tenant-aware table**. Canonical helper `fn_user_org_ids()` returns list of user orgs; policies use this function to filter.

**Principles.**
- `organization_id uuid not null references organizations(id) on delete cascade` in every tenant-aware table
- Default Policy `tenant_isolation_<tabela>_all` applied to all
- Service role bypasses RLS only in webhook and cron handlers, and **must filter manually** `organization_id` resolved from trusted source (cookie, JWT, webhook secret, path token) — never from the body
- API routing can use header `X-Tenant-ID` or subdomain (`<tenant>.api.deskcomm.com`); final decision on Spec

**ACs main.**
- Client A cannot read any resources from client B on any endpoint
- Attempt to insert record with `organization_id` different from the user's JWT returns 403
- Automated isolation test (creates 2 tenants + checks for non-leaks) passes CI before any merge
- Query from admin client with `bypassed_rls=true` is logged in the audit trail

### 3.3 RBAC

**What it provides.** 4 hierarchical canonical roles within each tenant.

| Scroll | Hierarchy | Permissions |
|---|---|---|
| `viewer` | 1 | GET on all tenant resources |
| `agent` | 2 | + POST/PATCH on leads and activities assigned to you; without DELETE |
| `manager` | 3 | + DELETE leads; CRUD in pipelines and stages |
| `admin` | 4 | Everything, including api_tokens management, webhooks and audit log viewing |

**Principles.**
- Roles live in `user_organizations` (user × org × role junction)
- 1 user can have different roles in different orgs
- Pipeline permission (`user_pipeline_access`) **DOES NOT enter MVP** — add when real customer requests
- Role change is an audited event

**ACs main.**
- Viewer cannot create lead (403 `forbidden_role`)
- Agent can only edit leads assigned to you (`owner_user_id = self`)
- Audit trail records role change with `who/from/to/when`

### 3.4 Platform super-admin

**What it provides.** Transversal authority to manage the installation and initiate temporary monitoring of an organization without assuming the identity of a customer.

**Principles.**
- Authority lives in `platform_admins`; `scope` limits the effective maximum and revocation ends continuity.
- Data from an organization is accompanied by a line at `platform_support_sessions`, linked to the actor and `auth.session_id`, with mode `full` or `support_readonly` and a maximum TTL of one hour.
- The session designs the effective organization and role without creating `user_organizations`. Another session from the same actor retains its own context, and pre-existing off-target platform rights are not removed.
- `support_readonly` overrides even physical admin membership on the target; Bench fences and application guards block effects without paralyzing workers or other users.
- Start and each use reconfirm authority, session, target, deadline, and MFA policy. Expiration or revocation requires explicit exit; exit restores the previous organization.
- Operations by application surfaces register the real actor and `support_session_id`; there is no promise of raw DML auditing outside of these surfaces.

**ACs main.**
- The administrator chooses editing or read-only in the organization detail and sees a banner with exit action throughout the monitoring.
- Another session by the same actor does not change organization. Expiration or revocation removes the snapshot until exit; downgrade `full → support_readonly` removes writing and admin state, but keeps reading allowed in the active session.
- Read-only does not mark inbox as read, does not perform mutations and remains restrictive even if the actor is a physical admin on the target.
- Tracking ends upon possession of the session itself, even if platform authority has been revoked.

Complete contract and limits OAuth: [`docs/support-sessions.md`](../support-sessions.md).

### 3.5 Audit trail

**What it provides.** Dense log of all relevant mutations (CRUD on leads, pipelines, contacts, messages, configurations, tokens, webhooks). Immutable upon insertion. Visible to `admin` of the tenant and platform super-admin.

**Principles.**
- Table `api_audit_log` records: `who` (user_id, api_token_id, ip, user_agent), `what` (canonical action `lead.created`, `token.revoked`, etc.), `which` (resource_type, resource_id), `when` (created_at), `metadata` (diff, relevant params)
- Logging is fire-and-forget (never blocks request)
- GET non-batch is not logged by default (volume); SIM massive export GET
- 5 year retention (ANPD good practices)
- Audit log does NOT receive RLS policy from UPDATE/DELETE — it is append-only

**ACs main.**
- Every successful POST/PATCH/DELETE mutation generates 1 audit entry in ≤500ms p99
- Audit log cannot be edited or deleted via API (only via manual DBA with double-confirmation)
- Tenant admin queries audit log filterable by `actor`, `action`, `resource_type`, `date_range` on dedicated endpoint
- Failure to write audit log generates operational alert (Sentry/PagerDuty), but does not prevent main mutation

### 3.6 LGPD framework

**What it provides.** Mechanisms for the tenant (and for ANPD ultimately) to exercise LGPD rights: granular consent, export of personal data, anonymization or deletion.

**Principles.**
- **Granular consent**: `contacts.consent` jsonb with keys `marketing`, `transactional`, `profiling`, each with `{granted_at, source, version}`
- **Anonymization preferred over delete**: historical sales must remain for revenue; contact's name/phone/email becomes hash + token "Anonymized Customer #N"
- **Physical delete** only when requested and without dependencies (rare: pre-sale without any request)
- **Complete audit** of all operations on sensitive data (`lgpd.data_request_received`, `lgpd.export_generated`, `lgpd.redact_executed`, `lgpd.consent_changed`)
- **SLA**: data_request delivered in D+7 business days; redact executed in D+15
- **Immutability**: anonymized data cannot be reversed (definitive decision)

**Endpoints (details in Spec):**
- `POST /api/v1/lgpd/data-request` — receives `{contact_id | email | phone | cpf}`, triggers an asynchronous job that generates structured export (JSON + signed PDF) and delivers it via email or signed link
- `POST /api/v1/lgpd/redact` — receives `{contact_id, mode: 'anonymize' | 'delete'}`, validates preconditions, executes cascade
- `GET /api/v1/contacts/:id/consent` — reads consent status
- `PATCH /api/v1/contacts/:id/consent` — update with audit

**ACs main.**
- Tenant admin requests export from client X via UI → receives PDF/JSON in D+7 with 100% of personal data stored
- Cascade anonymization affects: contact, conversations (preserves history), messages (media removed from storage), activities (maintains timestamps and types)
- Attempt to reverse anonymization returns 403 `lgpd_anonymization_irreversible`
- redact Audit records `who`, `which contact`, `mode`, `cascaded_to=[conversations:N, messages:M, activities:K]`

### 3.7 Creating and first accessing an organization

**What it provides.** In Administration → Manage organizations, a person with platform authority `full` creates the organization and defines the person responsible. The port remains visible even when it has a single link.

**Principles.**
- Creation validates UUID, payload, authority, and outstanding MFA. Organization, creator actor's accepted `admin` link, and trusted idempotent receipt are written in the same transaction; Intermediate failure reverses the set.
- The idempotent key belongs to the actor and the normalized payload, is valid for 24 hours and allows the same organization and the same link to be recovered after loss of response, without repeating sending or auditing the creation. Old or editable receipt is not authority.
- If the person responsible is someone else, the HMAC invitation is issued after the commit. The 24-hour signed link is always displayed and can be copied; absence or failure of Resend does not undo the creation or fake delivered email.
- Accept serializes the link. Replay of an already active link does not change the role or interface; revoked link can only be reactivated by invitation issued after revocation.
- Accept activates the invited organization; Normal exchange remains a distinct operation, based on accepted and active membership.
- OAuth, connection WhatsApp and pipeline seed are independent flows; This creation contract does not declare them completed.

**ACs main.**
- Creation returns organization, validity, actual sending status and copyable link even without Resend.
- Repeating the same intent within the TTL returns the same result; exchanging the payload under the same key returns conflict.
- Responsible person accepts the invitation and joins the organization; replay does not promote role or overwrite preference changed later.
- Exchange failure keeps cookie, context and data from the previous organization and displays an error.

### 3.8 API base & conventions

**What it provides.** Universal conventions that **every route `/api/v1/`** will follow, in every subsystem.

| Appearance | Convention |
|---|---|
| Versioning | By path: `/api/v1/`, then `/api/v2/` |
| Format | JSON `snake_case` in request and response |
| IDs | UUID v4 |
| Dates | ISO-8601 UTC |
| Money | `_cents` (bigint) + `currency` ISO-4217 |
| Success Wrapper | `{ data: T, meta?: { cursor, has_more, total } }` |
| Error Wrapper | `{ error: { code, message, details? } }` |
| Pagination | Cursor by default (opaque base64 cursor with HMAC) |
| Idempotence | Header `Idempotency-Key: <uuid>` in creation POST; TTL 24h |
| Rate limit | Upstash Redis sliding window; headers `X-RateLimit-*` + `Retry-After` |
| Auth | Cookie session (frontend) OR `Authorization: Bearer tok_...` (server-to-server) |
| Status codes | 200 / 201 / 204 / 400 / 401 / 403 / 404 / 409 / 422 / 429 / 500 |
| CORS | Explicit allowlist per tenant; never `*` |
| Request ID | Header `X-Request-Id` correlates with audit log |

**ACs main.**
- Every error response follows the `{ error: { code, message, ...} }` wrapper
- Idempotency-Key received 2x with the same body returns the same response without duplicating effect; with different body returns 409 `idempotency_conflict`
- Rate limit exceeded returns 429 with `Retry-After` and `error.code='rate_limited'`
- Client receives `X-Request-Id` in every response and can use it for support (audit log link via this ID)

---

## 4. Non-Functional Requirements

### 4.1 Security
- All HTTPS communication (TLS 1.3 minimum)
- Postgres with `pgcrypto` active to encrypt at-rest sensitive fields when applicable
- Sentry with `beforeSend` removing sensitive headers/body before sending event
- Sanitized logs: `x-api-key`, `authorization`, `cookie`, `password`, `webhook_secret` filtered before recording
- `INTERNAL_SECRET` (cron) **different** from `SUPABASE_SERVICE_ROLE_KEY`
- DNS rebinding protection activates on sensitive endpoints

### 4.2 Performance
- p95 of auth check: <50ms
- p95 of tenant resolution + simple RLS query: <100ms
- p95 single mutation (POST/PATCH lead): <300ms
- p95 of audit log write: <500ms (fire-and-forget)
- Concurrent support: 100 RPS per tenant on MVP

### 4.3 Compliance
- LGPD since day 1 (see §3.6)
- Audit log retention 5 years
- Daily backup of Postgres (Supabase) + 30-day retention
- Operational documentation (runbook LGPD) delivered before the first tenant in production

### 4.4 Observability
- Sentry for errors (with sanitization)
- Custom metrics (latency, error rate, audit log lag) in a panel to be defined in the Spec
- Health check public endpoint `/api/v1/health` (no auth, returns 200 + dependencies status)

---

## 5. Acceptance Criteria do sub-PRD

The Base Platform is considered **MVP-complete** when:

1. ✅ 2 tenants can be created by administrative port with atomic initial link and idempotent receipt; Data isolation is verified by automated testing in CI
2. ✅ MFA TOTP may be required by platform and organization independent policies; those who already have a verified factor prove `aal2` on protected routes
3. ✅ Bearer token created by admin allows server-to-server calls, and has an audit log of creation/use
4. ✅ Endpoint LGPD `data-request` generates export JSON + PDF in ≤7 business days for real contact
5. ✅ Endpoint LGPD `redact` anonymizes a contact with cascade for conversations/messages/activities, without loss of order history
6. ✅ Audit log captures all listed mutations and cannot be edited via API
7. ✅ Super-admin starts temporary monitoring in edit or read-only, exits to the previous context and maintains audit of the real actor in the application operations
8. ✅ Rate limit works on critical endpoint (login + lead creation)
9. ✅ Health check endpoint returns 200 with statuses of Supabase, Redis and WAHA
10. ✅ Operational documentation (runbook LGPD + RBAC matrix + list of audited events) delivered

---

## 6. Dependencies

### Internas (outros sub-PRDs)
- None. Base Platform is the foundation of all others.

### Externas
- **Supabase** (Auth, Postgres, Storage) — project provisioned, minimum Pro plan for production
- **Vercel AI Gateway** — only the LLM gateway, via `AI_GATEWAY_API_KEY` (for future Sub-PRDs). Hosting does not come into play here: whoever installs it runs the CRM on their own infrastructure
- **Upstash Redis** — production instance for rate limit
- **Sentry** — project created, with sanitization rules approved
- **Domain + subdomain** `admin.deskcomm.com` (for super-admin UI)

### Decisions granted to Spec
- Auxiliary table `platform_admins` vs column `is_platform_admin` in `auth.users`
- Roteamento por subdomain vs header `X-Tenant-ID`
- Cursor generator (HMAC with which key?)
- Exact message retention policy per tenant (configurable within bounds)

---

## 7. Sub-PRD Specific Risks

| # | Risk | Mitigation |
|---|---|---|
| P1 | Poorly written RLS policy leaks cross-tenant data | Policy templates + SQL linter in CI + mandatory isolation testing per tenant-aware table |
| P2 | Service role key leaks in log/repo | Environment variable only; never in code; `.gitleaks` in pre-commit; quarterly rotation |
| P3 | Lost MFA TOTP blocks admin | Recovery codes generated in the configuration; reset process via super-admin with double audit |
| P4 | Audit log explodes in volume and is expensive | Hot storage retention 90 days; rest in cold storage (S3) with lifecycle policy; sampling in GET-low volume |
| P5 | Abusive super-admin sees data unnecessarily | Every action logged with flag; weekly review by the operational leader; future consideration of "restricted mode" requiring justification per session |
| P6 | LGPD data_request delay beyond T+7 | Asynchronous job with its own queue + alarm on D+5; escalation runbook for super-admin |
| P7 | Manual onboarding error config (webhook secret, initial role) | CLI script or guided wizard; automatic post-creation validation (ping all essential endpoints) |

---

## 8. Out of Scope (of this sub-PRD)

- enterprise SSO (SAML, OIDC, Google Workspace) — enters post-MVP phase when enterprise demand emerges
- 2FA via SMS — not recommended (SIM swap); only TOTP/WebAuthn
- Formal external Pentest — enters Phase 1.5 (Hardening)
- SOC 2, ISO 27001 certifications — enter Phase 2+ according to commercial demand
- Advanced Multi-Factor (WebAuthn /passkey) — Phase 1.5 or 2
- Tenant creation self-service (public signup) — SaaS Phase
- Pipeline permission (`user_pipeline_access`) — add when 1st real customer requests
- Localization (multi-language) — product starts only in PT-BR

---

## 9. Decisions granted for Spec (Phase 3)

To be decided in the corresponding spec (`docs/specs/01-spec-platform-base.md`):

1. Complete SQL Schema of `organizations`, `user_organizations`, `auth.users` extensions, `api_tokens`, `api_audit_log`, `platform_admins` (if turned into table)
2. Exact RLS policy templates per table
3. Complete structure of the Bearer token payload (claims, scopes)
4. Exact format of opaque cursor (HMAC algorithm, internal schema)
5. Canonical list of audited actions (e.g. `lead.created`, `token.revoked`, `consent.changed`, `redact.executed`, etc.) — full version
6. Export schema LGPD (JSON structure, PDF layout)
7. Super-admin UI flow (mockups in Spec)
8. CLI or tenant onboarding wizard
9. Audit log cold storage strategy (S3 + lifecycle policies)

---

## Anexos

- `docs/research/reference-synthesis.md` — pontos herdados (especialmente §4 Multi-tenancy, §6 API REST, §7 RBAC)
- `docs/prd/00-prd-master.md` — overview
- `tasks/todo.md` — build flow
