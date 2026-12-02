---
epic_id: EPIC-09-team
epic_name: Team & Permissions
priority: P0
estimated_waves: 7
estimated_total_points: 19
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "api.POST /api/v1/team/invite"
  - "api.PATCH /api/v1/team/[user_id]/role"
  - "api.POST /api/v1/team/[user_id]/revoke"
  - "api.POST /api/v1/team/accept"
  - "api.POST /api/v1/settings/api-tokens"
  - "api.POST /api/v1/settings/api-tokens/[id]/revoke"
  - "server-action.inviteMember"
  - "server-action.acceptInvite"
  - "route./app/team"
  - "route./app/team/invite"
  - "route./team/accept-invite/[token]"
  - "route./app/settings/api-tokens"
  - "event.member.invited"
  - "event.member.accepted"
  - "event.member.role_changed"
  - "event.member.revoked"
  - "event.token.created"
  - "event.token.revoked"
status: completed (partial: real Resend send + service-role member listing pending env)
created_at: 2026-04-28
completed_at: 2026-04-28
owner: Rafael Melgaço
---

## Wave Completion Log (2026-04-28)

All 7 waves merged in a single commit. Files delivered:

- **Schemas** — `lib/schemas/team.ts` (invite/accept/role/api-token); re-exported via `lib/schemas/index.ts`.
- **HMAC token** — `lib/auth/invite-token.ts` (sign/verify with `timingSafeEqual`, 24h TTL); test `lib/auth/invite-token.test.ts` (5 cases: roundtrip, expired, tampered sig, tampered body, malformed).
- **Email template** — `lib/email/templates/invite.ts` (PT-BR, inline-styled, plain HTML).
- **Audit actions** — added `member.invited`, `member.accepted`, `member.role_changed`, `member.revoked`, `token.created`, `token.revoked` to `lib/audit/actions.ts`.
- **Routes**:
  - `GET /api/v1/team` — member listing (degrades when service-role missing).
  - `POST /api/v1/team/invite` — bulk (≤20), admin-only, audits each, includes accept_url for DEV when Resend not configured.
  - `PATCH /api/v1/team/[user_id]/role` — guards last-admin demote.
  - `POST /api/v1/team/[user_id]/revoke` — guards self-revoke + last-admin.
  - `GET/POST /api/v1/settings/api-tokens` — plaintext returned UMA vez on create.
  - `POST /api/v1/settings/api-tokens/[id]/revoke` — idempotent.
- **Server Action** — `app/actions/team/acceptInvite.ts` (verifies HMAC, email match, inserts/reactivates membership, audits, redirects to `/app/inbox`).
- **Pages** — `/app/team`, `/app/team/invite`, `/app/settings/api-tokens`, `/team/accept-invite/[token]` (public, smoke-tested → HTTP 200 with PT-BR error for invalid token).
- **Hooks** — `hooks/team/{useTeamMembers,useInviteMembers,useChangeRole,useRevokeMember,useApiTokens}`.
- **Sidebar** — added "Equipe" nav item with `UsersThree` icon.
- **Public paths** — `/team/accept-invite/.+` added to `lib/auth/public-paths.ts`.

### Known deferrals

1. `RESEND_API_KEY` empty → emails log preview to console (dev) or no-op (prod). Invite UI shows the `accept_url` directly when delivery wasn't dispatched.
2. `SUPABASE_SERVICE_ROLE_KEY` placeholder → `/api/v1/team` GET degrades: returns memberships without auth.users enrichment (email/full_name = null). UI still renders role/status.
3. No `team_invites` table — invitations are stateless HMAC tokens (24h). The `invite_id` in audit is a uuid generated at issue time; no DB row until accept.
4. No re-send/expire-now controls on the invitations side; admin re-invites by re-issuing.

Verification: `pnpm typecheck` clean · `pnpm lint` clean (only pre-existing kanban warnings) · `pnpm test:unit` 56 passed (5 new for invite-token).

# EPIC-09 — Team & Permissions

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law.

## 1. Objetivo

Enable tenant admins to manage their own team: invite members by email, accept invitations with a signed link, change roles within the `viewer<agent<manager<admin` hierarchy, revoke access and manage `api_tokens` server-to-server. Everything covered by RBAC, RLS and canonical audit log.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Admin logs into `/app/team` and sees all tenant members with role, status (online/busy/offline), `last_active` and actions
- [ ] Admin invites 1-N emails at `/app/team/invite` with role picker; each email receives a signed link expiring in 24 hours
- [ ] Guest opens `/team/accept-invite/[token]`: if authenticated and email hits, accepts and lands at `/app/inbox`; If not, redirect to signup with pre-filled email and finish accept after signup
- [ ] Admin altera role de membro via `PATCH /api/v1/team/[user_id]/role` (UI dropdown em `/app/team`); registra `member.role_changed` em audit_log
- [ ] Admin revokes member via `POST /api/v1/team/[user_id]/revoke`; revoked session expires on next refresh; registers `member.revoked`
- [ ] Admin opens `/app/settings/api-tokens`, creates token (jsonb scopes), sees plaintext ONCE, and can revoke
- [ ] Audit log contains all 6 events: `member.invited`, `member.accepted`, `member.role_changed`, `member.revoked`, `token.created`, `token.revoked`
- [ ] Non-admins receive 403 `forbidden_role` on any route/endpoint in this epic
- [ ] RLS isolates: admin of tenant A does not see members of tenant B
- [ ] ADR-09: Resend as default transactional provider; templates at `lib/email/templates/`

## 3. Prerequisites

- Complete previous epics: `EPIC-00`, `EPIC-01`, `EPIC-10`
- Migrations 0001-0014 applied (Spec 01 §13): `organizations`, `user_organizations`, `api_tokens`, `api_audit_log`, helpers `fn_user_role_in_org`, `fn_role_at_least`, `fn_is_platform_admin`
- Env variables: `NEXT_PUBLIC_APP_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, `INVITE_TOKEN_SECRET` (HMAC), `SUPABASE_SERVICE_ROLE_KEY`
- Server-side `auditLog()` helper now available (EPIC-10)
- `requirePermission(resource, action)` middleware now available (EPIC-01)
- Dev server at `localhost:3001`
- Playwright MCP connected

## 4. Architecture Contracts

### 4.1 Contracts consumed (from previous epics)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `getServerSession()` in route handlers |
| `hook.useAuth` | react_hook | EPIC-01 | Get current user + org in the client |
| `hook.usePermission` | react_hook | EPIC-01 | Gate UI by role: `usePermission('user_organizations','invite')` |
| `middleware.requirePermission` | middleware | EPIC-01 | RBAC wrapper in API routes |
| `db.user_organizations` | db_table | migration 0004 | RLS via `fn_role_at_least(org,'admin')` |
| `db.api_tokens` | db_table | migration 0005 | Hash SHA256 + prefix; RLS admin-only |
| `db.api_audit_log` | db_table | migration 0007 | Append-only via `auditLog()` |
| `lib.auditLog` | server_helper | EPIC-10 | `auditLog({action, actor_id, organization_id, target, payload})` |
| `lib.toast` | client_helper | EPIC-00 | UI feedback via sonner |
| `app/(app)/layout.tsx` | layout | EPIC-01 | Sidebar + topbar for `/app/team`, `/app/settings/*` |
| `infra.tanstack-query` | providers | EPIC-00 | `useQuery` / `useMutation` |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `server-action.inviteMember` | server_action | S-09.01 | `inviteMember({email, role}) => { invite_id, expires_at }` |
| `api.POST /api/v1/team/invite` | api_route | S-09.01 | Body `{ invitations: [{email, role}] }`; returns `{ data: { sent, failed } }` |
| `route./team/accept-invite/[token]` | route | S-09.02 | HMAC token accepted; redirects according to auth status |
| `server-action.acceptInvite` | server_action | S-09.02 | `acceptInvite(token) => { organization_id }` |
| `api.PATCH /api/v1/team/[user_id]/role` | api_route | S-09.03 | Body `{ role }`; admin only |
| `api.POST /api/v1/team/[user_id]/revoke` | api_route | S-09.04 | Set `revoked_at = now()`; admin only |
| `route./app/team` | route | S-09.05 | List of members with presence + actions |
| `hook.useTeamMembers` | react_hook | S-09.05 | `useTeamMembers() => { data: Member[], ... }` |
| `route./app/team/invite` | route | S-09.06 | Invitation bulk form |
| `route./app/settings/api-tokens` | route | S-09.07 | CRUD tokens admin |
| `api.POST /api/v1/settings/api-tokens` | api_route | S-09.07 | Creates token; returns plaintext ONCE |
| `api.POST /api/v1/settings/api-tokens/[id]/revoke` | api_route | S-09.07 | Revoke token |
| `event.member.invited` | domain_event | S-09.01 | `{ invited_email, role, invited_by }` |
| `event.member.accepted` | domain_event | S-09.02 | `{ user_id, organization_id }` |
| `event.member.role_changed` | domain_event | S-09.03 | `{ user_id, old_role, new_role }` |
| `event.member.revoked` | domain_event | S-09.04 | `{ user_id, revoked_by }` |
| `event.token.created` | domain_event | S-09.07 | `{ token_id, prefix, scopes }` |
| `event.token.revoked` | domain_event | S-09.07 | `{ token_id }` |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave N = last. Internal deps respected by order.

---

### S-09.01 — Invite member: API + Server Action + transactional email

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 01 §2.2, §5 RBAC `user_organizations.invite`, §6.3 audit `member.invited`

#### Context

First stone of the epic: create the invitation infrastructure. An admin calls `inviteMember(email, role)` (Server Action or via API `POST /api/v1/team/invite`) which (a) upserts `user_organizations` with `invited_at = now()`, `accepted_at = null`, chosen role; (b) generates signed HMAC token expiring 24h by loading `{ invite_id, email, organization_id, role, exp }`; (c) triggers transactional email via Resend with link `${APP_URL}/team/accept-invite/[token]`. Locked decision: **Resend** is the default transactional provider (ADR-09 — register). Templates in `lib/email/templates/invite.tsx` using React Email.

The API accepts array (`invitations: [{email, role}]`) to be reused in bulk (S-09.06). Partial errors return `{ sent: [...], failed: [{email, reason}] }` 207-style but with 200 + payload (do not use 207 multistatus — Spec 09 convention).

#### Files to create

- `lib/invites/token.ts` — `signInviteToken(payload)` / `verifyInviteToken(token)` HMAC SHA256
- `lib/email/client.ts` — Resend client singleton
- `lib/email/templates/invite.tsx` — React Email template
- `lib/email/send-invite.ts` — `sendInviteEmail({to, link, orgName, inviterName, role})`
- `app/actions/team/invite-member.ts` — Server Action `inviteMember(input)`
- `app/api/v1/team/invite/route.ts` — `POST` handler (calls Server Action internally for logic)
- `lib/validators/team.ts` — Zod schemas `InviteInput`, `InviteBulkInput`
- `docs/adr/ADR-09-email-provider.md` — registers Resend as default

#### Files to modify

- `.env.example` — adds `RESEND_API_KEY`, `EMAIL_FROM`, `INVITE_TOKEN_SECRET`, `NEXT_PUBLIC_APP_URL`
- `lib/audit/actions.ts` (from EPIC-10) — adds `member.invited` to the enum if it doesn't exist

#### Implementation steps (sequential)

1. Adicionar deps: `pnpm add resend @react-email/components`
2. Create an HMAC token utility (`crypto.createHmac('sha256', secret)`); base64url payload + `.` + signature; `exp` in seconds
3. Create Resend client and template
4. Implementary Server Action: validate via Zod → `requirePermission('user_organizations','invite')` → upsert `user_organizations` ON CONFLICT `(user_id, organization_id)` (but user_id may not exist yet — use auxiliary table `pending_invites` OR store email + null user_id; Current Spec uses user_id NOT NULL — solution: link via `auth.users` lookup and if it doesn't exist, create shadow auth user via Supabase admin API with `email_confirm=false`, then accept finalizes confirmation)
5. Decision: **create shadow user via `supabase.auth.admin.inviteUserByEmail` at the time of invite** — Supabase already generates token; we will use our custom HMAC token in parallel to load role + org context
6. Trigger email Resend; in case of failure, mark `failed[]` but not rollback DB (admin can resend)
7. Audit log: `auditLog({action:'member.invited', actor_id, organization_id, target_id: invite_row.id, payload:{email, role}})`
8. Handler API thin: parse → calls action → returns `{ data }` with format Spec 09

#### Acceptance Criteria

```gherkin
Given um admin autenticado no tenant A
When ele chama Server Action inviteMember({email:"new@x.com", role:"agent"})
Then uma row é criada em user_organizations com invited_at preenchido e accepted_at null
And um email é enviado via Resend pro endereço com link contendo token HMAC válido por 24h
And um registro member.invited aparece em api_audit_log
```

```gherkin
Given um manager (não-admin) autenticado no tenant A
When chama POST /api/v1/team/invite
Then resposta é 403 com error.code="forbidden_role"
And nenhuma row é criada em user_organizations
```

```gherkin
Given um admin do tenant A
When envia POST /api/v1/team/invite com invitations=[{email:"a@x.com",role:"agent"},{email:"invalid",role:"agent"}]
Then resposta 200 com data={sent:[{email:"a@x.com"}], failed:[{email:"invalid",reason:"invalid_email"}]}
```

```gherkin
Given um token HMAC assinado com secret correto
When verifyInviteToken é chamado dentro de 24h
Then retorna o payload válido
And após 24h+1s retorna erro "expired"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST `/api/v1/team/invite` with valid payload as admin → 200 + sent[] | Playwright network + DB query |
| t2 | rbac | Same POST as agent/manager/viewer → 403 forbidden_role | curl with each token |
| t3 | db | Row em user_organizations com invited_at, accepted_at=null, role correto | Supabase SQL |
| t4 | rls | Tenant A admin does not create invite in tenant B (organization_id mismatch) | DB direct attempt as admin A with org_id of B → 0 rows |
| t5 | email | Resend recebe call com link contendo token | Mock Resend em test mode + assert call |
| t6 | crypto | HMAC token with wrong secret fails verify | Unit test |
| t7 | audit | Line `member.invited` in api_audit_log with actor_id correct | DB query |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "inviteMember"
    file: "app/actions/team/invite-member.ts"
    signature: "(input: InviteInput) => Promise<{ invite_id: string; expires_at: string }>"
  - type: api_route
    id: "POST /api/v1/team/invite"
    request_schema: "{ invitations: Array<{ email: string; role: 'viewer'|'agent'|'manager'|'admin' }> }"
    response_schema: "{ data: { sent: Array<{email,invite_id}>, failed: Array<{email,reason}> } }"
    error_codes: [forbidden_role, validation_failed, rate_limited]
  - type: domain_event
    id: "member.invited"
    payload: "{ email, role, invited_by, organization_id }"
  - type: lib
    id: "lib/invites/token"
    exports: "signInviteToken, verifyInviteToken"
```

#### Decisions to record

- ADR-09: **Resend** is the default transactional provider. Trade-off: Lightweight SDK, React Native Email integration, OK cost for MVP. Alternatives evaluated: Postmark (more expensive), AWS SES (high boilerplate)
- Invite token uses HMAC custom in parallel to Supabase invite — we control role + org without depending on Supabase metadata schema
- Email failures DO NOT roll back the DB; admin resends via UI (S-09.05)

#### Definition of Done

- [ ] All ACs pass Playwright + Vitest
- [ ] Typecheck zero new errors
- [ ] Lint zero new errors
- [ ] No warnings in the console in dev
- [ ] ADR-09 commitada em `docs/adr/`
- [ ] Commit `feat(EPIC-09): invite member API + server action [wave 1]`
- [ ] Architecture contracts no state file

---

### S-09.02 — Page `/team/accept-invite/[token]` + acceptInvite Server Action

**Points**: 3 | **Priority**: P0 | **Deps**: S-09.01 | **FR refs**: Spec 01 §2.2 `accepted_at`, §6.3 audit `member.accepted`

#### Contexto

Guest clicks on the email link and lands at `/team/accept-invite/[token]` (PUBLIC route — outside `(app)`). The page server component checks HMAC. Three streams:
1. Invalid/expired token → 410 page with "Request new invitation" button that returns to the landing
2. User ALREADY authenticated AND session email === invite email → shows confirmation "Accept invitation to Org X as agent" → submits Server Action `acceptInvite(token)` → set `accepted_at = now()` → audit `member.accepted` → redirect `/app/inbox`
3. User NOT authenticated (or email mismatch) → redirect `/signup?invite=<token>&email=<email>` (EPIC-01 signup detects param `invite` and after complete signup calls `acceptInvite` automatically)

Edge case: invite already accepted (accepted_at != null) → show message "invite already accepted" with link to `/app/inbox`. Invite revoked (revoked_at != null) → 410 with message "invitation revoked by admin".

#### Files to create

- `app/(public)/team/accept-invite/[token]/page.tsx` — server component
- `app/(public)/team/accept-invite/[token]/AcceptForm.tsx` — client component with confirm button
- `app/actions/team/accept-invite.ts` — Server Action `acceptInvite(token)`
- `app/(public)/team/accept-invite/[token]/InvalidTokenView.tsx` — UI de erro

#### Files to modify

- `app/(public)/signup/page.tsx` (EPIC-01) — detect `?invite=<token>&email=<email>`; after signup success call `acceptInvite(token)`
- `middleware.ts` (EPIC-01) — whitelist `/team/accept-invite/*` as public route

#### Implementation steps (sequential)

1. Server component reads `params.token`, calls `verifyInviteToken` → returns payload or null
2. Carrega row `user_organizations` por `id = payload.invite_id`; valida `revoked_at == null` e `accepted_at == null`
3. Reads session via `getServerSession()`. If `session.email === payload.email`, render `<AcceptForm>` with org info
4. If without session or mismatch, do `redirect(\`/signup?invite=\${token}&email=\${email}\`)`
5. `AcceptForm` calls the Server Action; on success router.push('/app/inbox')
6. Server Action: re-verifica token (defesa em profundidade) → set `accepted_at = now()` no DB com WHERE `revoked_at is null and accepted_at is null` (idempotency-friendly) → audit log `member.accepted`
7. Modify EPIC-01 signup page to detect `invite` stops and call acceptInvite in the success callback

#### Acceptance Criteria

```gherkin
Given um token HMAC válido e usuário autenticado com email matching
When acessa /team/accept-invite/[token] e clica "Aceitar"
Then user_organizations.accepted_at fica preenchido
And audit_log tem member.accepted
And redirect pra /app/inbox
```

```gherkin
Given um token expirado (>24h)
When acessa /team/accept-invite/[token]
Then página mostra "convite expirado" + botão pra solicitar novo
```

```gherkin
Given um token válido e usuário NÃO autenticado
When acessa /team/accept-invite/[token]
Then redirect pra /signup?invite=<token>&email=<email>
And email field do signup vem pré-preenchido e disabled
```

```gherkin
Given convite já aceito (accepted_at != null)
When usuário acessa o mesmo link novamente
Then mostra "convite já aceito" + link "Ir pro app"
```

```gherkin
Given convite revogado (revoked_at != null)
When usuário acessa
Then 410 view "convite revogado pelo admin"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Page renders confirmation with org name + role | Playwright snapshot |
| t2 | api | Server Action acceptInvite updates accepted_at | DB query before/after |
| t3 | redirect | No session → /signup with params | Playwright assertURL |
| t4 | redirect | Email mismatch → /signup mesmo logado | mock session + assert redirect |
| t5 | error | Invalid token → InvalidTokenView | Playwright |
| t6 | audit | member.accepted with actor_id = the user who accepted | DB query |
| t7 | flow | Signup with ?invite= → after creating account, accepted_at auto-filled | E2E Playwright |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/team/accept-invite/[token]"
    visibility: public
  - type: server_action
    id: "acceptInvite"
    file: "app/actions/team/accept-invite.ts"
    signature: "(token: string) => Promise<{ organization_id: string }>"
  - type: domain_event
    id: "member.accepted"
    payload: "{ user_id, organization_id, accepted_at }"
```

#### Decisions to record

- Route `/team/accept-invite/[token]` lives in `(public)` group, outside the authenticated shell
- EPIC-01 signup wins contract to accept `?invite=<token>` and auto-call `acceptInvite` in success callback
- Token re-verification in Server Action is mandatory (defense in depth against client replays)

#### Definition of Done

- [ ] All ACs pass Playwright
- [ ] Typecheck/lint clean
- [ ] Commit `feat(EPIC-09): accept-invite page + signup integration [wave 2]`
- [ ] Regression suite from S-09.01 still green

---

### S-09.03 — `PATCH /api/v1/team/[user_id]/role` (admin only, audit)

**Points**: 2 | **Priority**: P0 | **Deps**: S-09.02 | **FR refs**: Spec 01 §5 `user_organizations.role_change`, §6.3 `member.role_changed`

#### Contexto

API that allows admin to change a member's role. Body: `{ role: 'viewer'|'agent'|'manager'|'admin' }`. Constraints: (a) admin cannot demote himself if he is the only admin in the tenant (preservation L-04); (b) changing role for a revoked user (revoked_at != null) is 409. Audit log captures `old_role`, `new_role`. No UI yet — UI comes in S-09.05.

#### Files to create

- `app/api/v1/team/[user_id]/role/route.ts` — `PATCH` handler

#### Files to modify

- `lib/validators/team.ts` — add `RoleChangeInput` Zod schema

#### Implementation steps (sequential)

1. Parse + validate body
2. `requirePermission('user_organizations','role_change')` → 403 if not admin
3. Loads target row within the current tenant; 404 if it doesn't exist
4. Se target = self AND new_role != admin AND count(admins ativos) == 1 → 409 `last_admin_protection`
5. Update + return `{ data: { user_id, role } }`
6. Audit log com payload `{ old_role, new_role, target_user_id }`

#### Acceptance Criteria

```gherkin
Given admin do tenant A e member B com role agent
When PATCH /api/v1/team/B/role { role: "manager" }
Then row tem role=manager
And member.role_changed em audit com old_role=agent, new_role=manager
```

```gherkin
Given único admin do tenant
When tenta PATCH self role pra manager
Then 409 last_admin_protection
```

```gherkin
Given manager
When chama o endpoint
Then 403 forbidden_role
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Valid PATCH → 200 + role updated | curl + DB |
| t2 | rbac | Non-admin → 403 | curl |
| t3 | rls | Tenant A admin does not change role in tenant B | direct supabase with user A token |
| t4 | edge | Single admin self-demote → 409 | seed + curl |
| t5 | audit | role_changed log com old/new | DB |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "PATCH /api/v1/team/[user_id]/role"
    request_schema: "{ role: 'viewer'|'agent'|'manager'|'admin' }"
    response_schema: "{ data: { user_id, role } }"
    error_codes: [forbidden_role, validation_failed, not_found, last_admin_protection]
  - type: domain_event
    id: "member.role_changed"
    payload: "{ user_id, old_role, new_role, organization_id }"
```

#### Decisions to record

- Last-admin protection is canonical product rule — replicate to any endpoint that changes role in the future

#### Definition of Done

- [ ] ACs verde
- [ ] Typecheck/lint clean
- [ ] Commit `feat(EPIC-09): patch role endpoint + last-admin protection [wave 3]`

---

### S-09.04 — `POST /api/v1/team/[user_id]/revoke`

**Points**: 2 | **Priority**: P0 | **Deps**: S-09.03 | **FR refs**: Spec 01 §5 `user_organizations.revoke`, §6.3 `member.revoked`

#### Contexto

Admin revokes a member by setting `revoked_at = now()`. Same last-admin protection as S-09.03. The revoked session expires on the next refresh — `fn_user_org_ids()` filters `where revoked_at is null`, so on the next middleware tick the user loses access to the tenant. Audit log capture.

Idempotente: revoking someone who is already revoked returns 200 with no-op (not 409 — better UX for retries).

#### Files to create

- `app/api/v1/team/[user_id]/revoke/route.ts` — `POST` handler

#### Implementation steps (sequential)

1. `requirePermission('user_organizations','revoke')`
2. Carrega target row
3. Last-admin protection (same logic as S-09.03)
4. Update `revoked_at = now()` if still null
5. Audit `member.revoked` com `{ target_user_id, was_role }`
6. Return `{ data: { user_id, revoked_at } }`

#### Acceptance Criteria

```gherkin
Given admin e membro ativo B
When POST /api/v1/team/B/revoke
Then revoked_at preenchido
And member.revoked em audit
```

```gherkin
Given B revogado tenta usar app
When middleware roda fn_user_org_ids
Then user perde acesso ao tenant (orgs vazio)
And é redirecionado pra /login (ou tela "sem orgs")
```

```gherkin
Given único admin tenta self-revoke
Then 409 last_admin_protection
```

```gherkin
Given B já revogado
When admin chama revoke novamente
Then 200 idempotente, sem novo audit log
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Revoke OK → 200 + revoked_at | curl + DB |
| t2 | rbac | Non-admin → 403 | curl |
| t3 | session | Revoked loses access after refresh | Playwright multi-context |
| t4 | edge | Last admin self-revoke → 409 | seed + curl |
| t5 | idempotency | Double revoke → 200 without a new log entry | curl 2x + DB count |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/team/[user_id]/revoke"
    request_schema: "{}"
    response_schema: "{ data: { user_id, revoked_at } }"
    error_codes: [forbidden_role, not_found, last_admin_protection]
  - type: domain_event
    id: "member.revoked"
    payload: "{ user_id, organization_id, was_role, revoked_by }"
```

#### Decisions to record

- Revoke is soft-delete via `revoked_at`. Hard delete only via LGPD pipeline (EPIC-08)
- Idempotency em revoke prefere UX over strict 409

#### Definition of Done

- [ ] ACs verde
- [ ] Commit `feat(EPIC-09): revoke member endpoint [wave 4]`

---

### S-09.05 — Page `/app/team` (list members + presence + actions)

**Points**: 4 | **Priority**: P0 | **Deps**: S-09.04 | **FR refs**: Spec 01 §5; Screen inventory `/app/team`

#### Contexto

Consolidated UI: current tenant member table with columns: avatar+name, email, role (editable dropdown if admin), status (online/busy/offline) based on `last_active`, last_active relative ("2 min ago"), actions (change role, revoke, resend invitation if pending).

Derived status: `online` if `last_active` < 5min, `busy` if < 30min, `offline` otherwise. `last_active` comes from table `user_presence` (assuming it exists — otherwise it derives from `auth.users.last_sign_in_at`). Fallback: if you don't have `user_presence` yet, status is based only on sign_in_at (recorded decision).

Presence updates via Realtime channel `presence-{org_id}` (Supabase Realtime presence) — but to avoid over-engineering in this wave, use 30s polling via TanStack Query `refetchInterval`. Realtime presence can be a fast-follow.

Non-admins (manager+) see the list but without mutate actions (UI gate via `usePermission`).

#### Files to create

- `app/(app)/team/page.tsx` — server component lista
- `app/(app)/team/TeamTable.tsx` — client component
- `app/(app)/team/RoleDropdown.tsx` — client, gated
- `app/(app)/team/MemberActionsMenu.tsx` — kebab com revoke/resend
- `hooks/useTeamMembers.ts` — TanStack Query hook
- `hooks/useChangeRole.ts` — mutation
- `hooks/useRevokeMember.ts` — mutation
- `hooks/useResendInvite.ts` — mutation (calls `/api/v1/team/invite` with the same email/role)
- `app/api/v1/team/route.ts` — `GET` lista membros (com user.email, role, status, last_active)
- `lib/presence/derive-status.ts` — deriva online/busy/offline

#### Files to modify

- `app/(app)/layout.tsx` (EPIC-01) — adds "Team" link to sidebar (if manager+)

#### Implementation steps (sequential)

1. `GET /api/v1/team` returns `{ data: Member[] }` with a left join on `auth.users` to get email + last_sign_in_at
2. `useTeamMembers` with `refetchInterval: 30_000`
3. Render the table; `usePermission('user_organizations','role_change')` gates dropdowns
4. `RoleDropdown` calls PATCH; invalidate the query on success
5. `MemberActionsMenu`: Revoke → confirm dialog → POST revoke; Resend invitation (pending only) → POST invite
6. `derive-status` pure function unit-testable

#### Acceptance Criteria

```gherkin
Given admin no tenant com 5 membros
When acessa /app/team
Then vê tabela com 5 linhas, cada uma com avatar/nome/email/role/status/last_active/ações
```

```gherkin
Given admin troca role de B de agent pra manager via dropdown
When dropdown fecha
Then tabela mostra "manager" em B sem reload manual
And toast "role atualizado" aparece
```

```gherkin
Given admin clica revogar em B e confirma
When dialog fecha
Then linha de B some (filtro: revoked_at is null) ou mostra badge "revogado"
And toast "membro revogado"
```

```gherkin
Given manager (não-admin) acessa /app/team
When página carrega
Then dropdowns de role estão disabled e ações de revoke não aparecem
```

```gherkin
Given member B com last_active < 5min atrás
When tabela renderiza
Then status badge "online" verde
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Table renders with 5 members | Playwright |
| t2 | ui | Sidebar mostra "Team" pra manager+, esconde pra agent/viewer | Playwright role-based |
| t3 | mutation | Role change via dropdown updates UI without reloading | Playwright |
| t4 | mutation | Revoke remove/mark line | Playwright |
| t5 | rbac | Manager sees list, dropdowns disabled | Playwright |
| t6 | unit | derive-status returns the correct result for <5/<30/>=30 min | Vitest |
| t7 | api | GET /api/v1/team returns the correct shape | curl |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/team"
    auth_required: true
    permission: "user_organizations.read"
  - type: api_route
    id: "GET /api/v1/team"
    response_schema: "{ data: Array<{ user_id, email, name, role, status:'online'|'busy'|'offline', last_active, invited_at, accepted_at, revoked_at }> }"
  - type: react_hook
    id: "useTeamMembers"
    file: "hooks/useTeamMembers.ts"
    signature: "() => UseQueryResult<Member[]>"
  - type: react_hook
    id: "useChangeRole"
    file: "hooks/useChangeRole.ts"
  - type: react_hook
    id: "useRevokeMember"
    file: "hooks/useRevokeMember.ts"
  - type: lib
    id: "lib/presence/derive-status"
```

#### Decisions to record

- Presence via polling 30s in this wave; Realtime presence channel is fast-follow (non-blocking)
- `last_active` derives from `auth.users.last_sign_in_at` if `user_presence` does not exist yet

#### Definition of Done

- [ ] ACs verde via Playwright
- [ ] Vitest do derive-status verde
- [ ] Sidebar nav atualizada
- [ ] Commit `feat(EPIC-09): team page + presence + actions [wave 5]`

---

### S-09.06 — Page `/app/team/invite` (form bulk)

**Points**: 2 | **Priority**: P0 | **Deps**: S-09.05 | **FR refs**: Spec 01 §5

#### Contexto

Form that allows you to add 1-N emails (paste-CSV-friendly chips), a global role picker, "Send all" button. Submit `POST /api/v1/team/invite` with array. Shows result: sent count + failed list inline. Limits: 50 emails per submit (defensive rate limit).

#### Files to create

- `app/(app)/team/invite/page.tsx` — server component (gate admin)
- `app/(app)/team/invite/InviteForm.tsx` — client component com EmailChipsInput + RoleSelect
- `components/forms/EmailChipsInput.tsx` — input that accepts CSV/newline paste and creates chips with inline validation

#### Implementation steps (sequential)

1. Page checks permission `user_organizations.invite` server-side — 403 if not admin
2. `EmailChipsInput`: regex email validation; removable chips; paste handler split by `,;\n\s`
3. `RoleSelect`: dropdown 4 options
4. Submit: POST com `invitations: chips.map(email => ({email, role}))`
5. Result: success toast with `${sent.length} convites enviados`; failed array renders inline with reason
6. After submit OK, clean chips and give link to `/app/team`

#### Acceptance Criteria

```gherkin
Given admin em /app/team/invite
When cola "a@x.com, b@x.com, invalid" no input
Then 3 chips aparecem, "invalid" com border vermelha (validação inline)
```

```gherkin
Given chips válidos a@x.com, b@x.com com role agent
When clica "Send all"
Then POST /api/v1/team/invite é chamado com array
And toast mostra "2 convites enviados"
And ambos aparecem em /app/team com status pending
```

```gherkin
Given manager acessa /app/team/invite
When page carrega
Then 403 page é renderizada
```

```gherkin
Given admin tenta enviar 51 emails
When submete
Then erro "limite de 50 convites por envio"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Paste CSV vira chips | Playwright |
| t2 | rbac | Manager → 403 | Playwright |
| t3 | flow | Submit bulk → invites criados | Playwright + DB |
| t4 | edge | 51 emails → erro inline | Playwright |
| t5 | partial | Valid+invalid mix returns sent[]+failed[] | Playwright |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/team/invite"
    auth_required: true
    permission: "user_organizations.invite"
  - type: react_component
    id: "EmailChipsInput"
    file: "components/forms/EmailChipsInput.tsx"
```

#### Decisions to record

- Limit 50 per submit is hardcode; make config if needed in future

#### Definition of Done

- [ ] ACs verde
- [ ] Commit `feat(EPIC-09): bulk invite page [wave 6]`

---

### S-09.07 — Page `/app/settings/api-tokens` (admin only)

**Points**: 2 | **Priority**: P0 | **Deps**: S-09.06 | **FR refs**: Spec 01 §2.4 `api_tokens`, §5 `api_tokens`, §6.2 `token.*`

#### Contexto

Admin lists, creates and revokes `api_tokens` server-to-server. New token is generated: `prefix = "dsk_"+random(8)`, `secret = random(32)`, `full = prefix + "_" + secret`, persists hash SHA256 of `full`. **Plaintext shown ONCE upon creation** (modal with "Copy" button + warning "will not be shown again"). Revoke arrow `revoked_at`. List shows prefix, name, scopes, created_at, last_used_at, status (active/revoked).

Creation form: name (human label), scopes (multi-select from a canonical list: `lgpd:execute`, `webhooks:read`, `contacts:write`, etc — Spec 01 §2.4 should list; if not, hardcoded for now), expires_at optional.

#### Files to create

- `app/(app)/settings/api-tokens/page.tsx` — server component
- `app/(app)/settings/api-tokens/TokensTable.tsx`
- `app/(app)/settings/api-tokens/CreateTokenDialog.tsx` — modal com form + reveal-once view
- `app/api/v1/settings/api-tokens/route.ts` — `GET` list + `POST` create
- `app/api/v1/settings/api-tokens/[id]/revoke/route.ts` — `POST` revoke
- `lib/api-tokens/generate.ts` — generates prefix+secret+hash

#### Implementation steps (sequential)

1. `generateApiToken()` returns `{ prefix, plaintext, hash }` (sha256 hash)
2. POST create: validate → insert with hash → audit `token.created` with payload `{ token_id, prefix, scopes }` → return `{ data: { id, prefix, plaintext, scopes, expires_at } }` (only once!)
3. GET list: returns no plaintext or hash, just metadata
4. POST revoke: set `revoked_at = now()`; audit `token.revoked`; idempotente
5. UI: dialog shows plaintext in `<code>` with copy button + warning highlighted; after closing, list re-renders without plaintext

#### Acceptance Criteria

```gherkin
Given admin em /app/settings/api-tokens
When clica "Criar token", preenche name="zapier", scopes=["webhooks:read"], submete
Then dialog mostra plaintext "dsk_xxxxxxxx_yyyyyy..." com botão "Copiar"
And warning "este valor não será mostrado novamente"
And DB tem row com hash mas sem plaintext
And audit log token.created
```

```gherkin
Given admin com token existente
When clica "Revogar" e confirma
Then row tem revoked_at preenchido
And tabela mostra status "revogado"
And audit log token.revoked
```

```gherkin
Given manager acessa /app/settings/api-tokens
When page carrega
Then 403 page
```

```gherkin
Given admin recarrega a página após criar token
When tabela renderiza
Then plaintext NÃO aparece em lugar nenhum (só prefix)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Create flow shows plaintext ONCE | Playwright |
| t2 | db | Plaintext never persists; only hash | DB inspection |
| t3 | rbac | Manager → 403 | Playwright |
| t4 | api | Revoke seta revoked_at | curl + DB |
| t5 | audit | token.created e token.revoked logged | DB |
| t6 | rls | Tenant A admin does not see tenant B tokens | direct query |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/settings/api-tokens"
    auth_required: true
    permission: "api_tokens.list"
  - type: api_route
    id: "GET /api/v1/settings/api-tokens"
    response_schema: "{ data: Array<{ id, prefix, name, scopes, created_at, last_used_at, expires_at, revoked_at }> }"
  - type: api_route
    id: "POST /api/v1/settings/api-tokens"
    request_schema: "{ name, scopes: string[], expires_at?: string }"
    response_schema: "{ data: { id, prefix, plaintext, scopes, expires_at } }"
    notes: "plaintext returned only here, only once"
  - type: api_route
    id: "POST /api/v1/settings/api-tokens/[id]/revoke"
    response_schema: "{ data: { id, revoked_at } }"
  - type: domain_event
    id: "token.created"
    payload: "{ token_id, prefix, scopes, organization_id }"
  - type: domain_event
    id: "token.revoked"
    payload: "{ token_id, organization_id }"
```

#### Decisions to record

- Plaintext is exclusively returned in the POST create response. Never in GET, never in logs (filter via Sentry beforeSend)
- Hash is SHA256 of the full plaintext (including prefix). Bearer auth middleware (outside this epic) does lookup by prefix + verify hash

#### Definition of Done

- [ ] ACs verde
- [ ] Plaintext DOES NOT appear in logs (checked in dev console)
- [ ] Commit `feat(EPIC-09): api tokens management [wave 7]`

---

## 6. Regression Suite Cumulative (expected at the end)

Upon completion of the epic, the regression suite must cover, at a minimum:

| Category | # of tests | Origin |
|---|---|---|
| UI rendering | 8 | S-09.05 (table, badges, sidebar), S-09.06 (form), S-09.07 (dialog) |
| API contracts | 8 | S-09.01 (invite), S-09.03 (role), S-09.04 (revoke), S-09.05 (GET team), S-09.07 (GET/POST/revoke tokens) |
| RBAC gates (403) | 6 | viewer/agent/manager denied in invite, role, revoke, tokens |
| RLS isolation | 4 | tenant A does not see members/tokens of tenant B |
| Audit log emission | 6 | member.invited, accepted, role_changed, revoked, token.created, token.revoked |
| Edge cases | 4 | last-admin protection (×2), expired token, idempotent revoke |
| **Total** | **36** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Resend transactional email goes into production | High | Failures in send DO NOT roll back the DB; admin resends. Monitor bounce rate. Future Fallback: Postmark |
| HMAC token leaked in log | High | Never log in full token; just `invite_id` and `email`. Sentry beforeSend filters `token` query param |
| Last-admin lockout | High | Protection in S-09.03 and S-09.04 (active admins count == 1) |
| Revoked keeps old session until refresh | Average | Acceptable (max 1h via JWT TTL); fast-follow: force invalidation via Realtime broadcast |
| Plaintext from api_token in log/Sentry | Review | UI shows ONCE via POST response; never persists; Sentry beforeSend filters; mandatory review in PR |
| Bulk invite spammar (50 phishing emails) | Average | Rate limit per org (10 invites/min), ToS, bounce monitoring |
| Duplicate invitation to the same email generates duplicate user_organizations | Low | UNIQUE (user_id, organization_id) already exists; upsert ON CONFLICT updates `invited_at` and role |

## 8. New architectural decisions this epic introduces

- **ADR-09**: Resend as default transactional email provider (S-09.01)
- **ADR-09b**: Invite token uses HMAC custom in parallel to Supabase invite — we control role + org without depending on metadata Supabase
- **ADR-09c**: Last-admin protection is a canonical product rule on any endpoint that changes/revokes role
- **ADR-09d**: Revoke is soft-delete via `revoked_at`; hard-delete only via pipeline LGPD (EPIC-08)
- **ADR-09e**: Plaintext API token returned ONCE in POST create response; never persisted anywhere
- **ADR-09f**: Presence via polling 30s (TanStack Query `refetchInterval`); Realtime presence channel is fast-follow
- **Convention**: public routes related to accept-invite are at `app/(public)/team/accept-invite/[token]`, outside the authenticated shell

## 9. Anexos

- Screen flow refs: `docs/design-system/screen-flow/03-screen-inventory.md` rotas `/app/team`, `/app/team/invite`, `/app/settings/api-tokens`, `/team/accept-invite/[token]`
- Specs refs: 01 §2.2 (`user_organizations`), §2.4 (`api_tokens`), §5 (RBAC matrix), §6.3 (audit `member.*`), §6.2 (`token.*`)
- Business rules: L-04 (MFA admin), T-04 (platform_admins separation)
- Reconciliation log: apply ADR-09 to end of epic
