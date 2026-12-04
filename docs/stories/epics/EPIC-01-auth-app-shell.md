---
epic_id: EPIC-01-auth-app-shell
epic_name: Auth & App Shell
priority: P0
estimated_waves: 12
estimated_total_points: 38
depends_on: [EPIC-00-foundation]
exposes_contracts:
  - "hook.useAuth"
  - "hook.useUser"
  - "hook.useActiveOrg"
  - "hook.usePermission"
  - "middleware.ts"
  - "route./login"
  - "route./login/mfa"
  - "route./login/recovery"
  - "ui.<Sidebar>"
  - "ui.<TopBar>"
  - "ui.<TenantSwitcher>"
  - "ui.<UserMenu>"
  - "ui.<ThemeToggle>"
  - "layout.app-authenticated"
  - "cookie.sb-deskcomm-auth"
status: completed
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-01 — Auth & App Shell

> **For epic-executor**: read this entire file before any wave. Stories are in order of dependency. Each story = 1 wave. `Deps:` is law. Every wave goes through build → QA → fix → regression → checkpoint before the next one starts.

## 1. Objetivo

Deliver full authentication (email+password + MFA TOTP + recovery codes) with route protection middleware, canonical identity hooks (`useAuth`, `useUser`, `useActiveOrg`, `usePermission`), and the default authenticated layout (fixed sidebar 240px + topbar with tenant switcher, Cmd+K global search and user menu) — the basis that ALL subsequent epics consume.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Unauthenticated user at `/app/*` or `/admin/*` is redirected to `/login?next=<path>` by the middleware
- [ ] User can log in to `/login` with email+password and go to `/app/inbox` (or `next` query)
- [ ] Admin/platform_admin with MFA registered does TOTP challenge at `/login/mfa` before logging in
- [ ] Admin/platform_admin without registered MFA is forced to enroll via modal blocker on the first login (with display once of 10 recovery codes + copy-to-clipboard)
- [ ] Recovery code valid at `/login/recovery` resets user's MFA (used ONCE, marked `used_at`)
- [ ] Logout limpa cookie `sb-deskcomm-auth` + redireciona pra `/login`
- [ ] Layout `app/(app)/layout.tsx` renderiza com `<Sidebar>` (Inbox, Kanban, Contacts, Settings, com Phosphor icons + collapse persistido em cookie) + `<TopBar>` (`<TenantSwitcher>`, trigger Cmd+K, `<UserMenu>` com avatar/logout/profile/theme)
- [ ] Hooks `useAuth`, `useUser`, `useActiveOrg`, `usePermission(action)` available in `lib/auth/` and covered by unit test
- [ ] Session auto-refresh every 40min (`useAuth`) — JWT does not expire in long session
- [ ] Audit actions emitidas: `auth.login_success`, `auth.login_failed`, `auth.mfa_enrolled`, `auth.mfa_failed`, `auth.logout`, `auth.recovery_code_used`
- [ ] 100% of protected routes fail closed (redirect, never partial render)
- [ ] Green cumulative regression suite

## 3. Prerequisites

- EPIC-00-foundation completo (Phosphor, sonner, TanStack Query, theme provider, test runners)
- Migrations 0001-0007 do Supabase aplicadas (inclui `user_organizations`, `platform_admins`, `user_recovery_codes`, `api_audit_log`, helpers `fn_user_org_ids`, `fn_is_platform_admin`)
- Env variables: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`
- Dev server running on `localhost:3001`
- Playwright MCP conectado pra QA
- At least 1 user seed: 1 admin with known email/password + 1 agent (Spec 01 §9.3 trigger T-06 already covers)

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `infra.tanstack-query` | providers | EPIC-00 | `QueryClientProvider` in root layout |
| `lib.toast` | lib | EPIC-00 | `toast.error(...)` in error handler |
| `lib.phosphor` | lib | EPIC-00 | `import { House, ChatCircle, ... } from '@phosphor-icons/react'` |
| `hook.useTheme` | react_hook | EPIC-00 | `<ThemeToggle>` consumes |
| `hook.useApiClient` | react_hook | EPIC-00 | Server Actions use server-side equivalent |
| `db.user_organizations` | db_table | migration 0001 | Load orgs via RLS |
| `db.platform_admins` | db_table | migration 0001 | Tenant bypass for super-admin |
| `db.user_recovery_codes` | db_table | migration 0001 | Persists recovery code hashes |
| `db.api_audit_log` | db_table | migration 0001 | Insert append-only audit actions |
| `fn.fn_user_org_ids` | sql_fn | migration 0001 | Tenant RLS |
| `fn.fn_is_platform_admin` | sql_fn | migration 0001 | `/admin/*` Gating |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `middleware.ts` | next_middleware | S-01.01 | Protects `/app/*` and `/admin/*`; inject `x-request-id`; refresh JWT < 60s |
| `route./login` | next_route | S-01.02 | Form email+password; redirect to `next` or `/app/inbox` |
| `action.signInWithPassword` | server_action | S-01.03 | `(input) => Promise<{ ok } \| { error: 'mfa_required' \| 'mfa_enrollment_required' \| 'invalid_credentials' \| 'rate_limited' }>` |
| `route./login/mfa` | next_route | S-01.04 | TOTP 6-digit challenge |
| `action.verifyMfa` | server_action | S-01.04 | `(code) => Promise<{ ok } \| { error }>` |
| `route./login/recovery` | next_route | S-01.05 | Recovery code 8 chars; reset MFA |
| `action.useRecoveryCode` | server_action | S-01.05 | `(email, code) => Promise<{ ok, reset_mfa: true }>` |
| `hook.useAuth` | react_hook | S-01.06 | `() => { user, signOut, refreshing, isAuthenticated }` (auto-refresh 40min) |
| `hook.useUser` | react_hook | S-01.06 | `() => User` (throws if absent — use within `(app)` layout) |
| `hook.useActiveOrg` | react_hook | S-01.06 | `() => { orgId, name, role }` |
| `hook.usePermission` | react_hook | S-01.06 | `(action: string) => boolean` derived from RBAC Spec 01 §5 |
| `action.signOut` | server_action | S-01.07 | `() => Promise<void>` (clear cookie + redirect) |
| `layout.app-authenticated` | next_layout | S-01.08 | `app/(app)/layout.tsx` — sidebar 240px + topbar 56px |
| `ui.<Sidebar>` | react_component | S-01.09 | Phosphor icons; collapse via cookie `sidebar_collapsed` |
| `ui.<TopBar>` | react_component | S-01.10 | Slots: tenant switcher, Cmd+K search, user menu |
| `ui.<TenantSwitcher>` | react_component | S-01.10 | User org list; calls Server Action `setActiveOrg` |
| `ui.<UserMenu>` | react_component | S-01.10 | Avatar + dropdown logout/profile/theme |
| `ui.<ThemeToggle>` | react_component | S-01.10 | Wrapper over `useTheme` |
| `ui.<MfaEnrollModal>` | react_component | S-01.11 | Blocker; QR + TOTP input + display once recovery codes |
| `ui.<RecoveryCodesPanel>` | react_component | S-01.12 | List 10 codes with copy-all and download .txt |
| `cookie.sb-deskcomm-auth` | cookie | S-01.01 | Canonical session cookie name Supabase in all environments |
| `cookie.active_org` | cookie | S-01.10 | `httpOnly`, `sameSite=strict` |
| `cookie.sidebar_collapsed` | cookie | S-01.09 | Boolean `'1' \| '0'` |
| `event.audit.auth.*` | domain_event | S-01.03/04/05/07 | Inserted in `api_audit_log` (Spec 01 §6.1) |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave 12 = last. Internal deps respected by order.

---

### S-01.01 — Route Protection Middleware

**Points**: 3 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 09 §3.2, Spec 01 §4.1, Sitemap §1

#### Context

First shell stone authenticated. Without middleware nothing works — any route `/app/*` or `/admin/*` must fail closed for the user without a cookie. Locked decision: **canonical cookie name = `sb-deskcomm-auth`** in all environments (dev/staging/prod). Public list (`PUBLIC_PATHS`) includes `/`, `/login`, `/login/mfa`, `/login/recovery`, `/api/v1/webhooks/*`, `/api/v1/health`. `/admin/*` requires `fn_is_platform_admin()` true in addition to auth.

#### Files to create

- `middleware.ts` — route protection, refresh < 60s, inject `x-request-id`
- `lib/auth/public-paths.ts` — shared regex array
- `tests/middleware.spec.ts` — Playwright e2e

#### Files to modify

- `next.config.ts` — ensure `output: 'standalone'` is still valid (do not touch if already ok)

#### Implementation steps (sequential)

1. Create `lib/auth/public-paths.ts` with the `PUBLIC_PATHS` regex array
2. Create `middleware.ts` following Spec 09 §3.2 (createServerClient ssr, getUser, redirect with `next` query)
3. Adicionar gating de `/admin/*` via `supabase.rpc('fn_is_platform_admin')` → redirect `/403` se false
4. Configure `matcher` excluding static assets
5. Force cookie name: `cookieOptions: { name: 'sb-deskcomm-auth', sameSite: 'strict', httpOnly: true, secure: true }` (dev can `secure: false` via env)
6. Escrever Playwright spec

#### Acceptance Criteria

```gherkin
Given um usuário não autenticado
When ele faz GET /app/inbox
Then ele recebe 307 redirect pra /login?next=%2Fapp%2Finbox
And nenhum HTML do shell é renderizado
```

```gherkin
Given um usuário autenticado como agent (sem platform_admin)
When ele faz GET /admin/inbox
Then ele recebe 307 redirect pra /403
```

```gherkin
Given uma rota pública /api/v1/health
When ela é acessada sem cookie
Then retorna 200 sem redirect
```

```gherkin
Given um cookie com JWT que expira em <60s
When middleware processa o request
Then JWT é refreshado e Set-Cookie sai com novo token
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Anonymous Redirect | Playwright: `goto('/app/inbox')` → expect URL `/login?next=...` |
| t2 | e2e | Redirect admin without permission | Login as agent, `goto('/admin')` → expect `/403` |
| t3 | api | Public health | `curl /api/v1/health` without cookie → 200 |
| t4 | api | Header injection | Inspect response headers em qualquer rota → `x-request-id` presente |
| t5 | rls | Cookie canonical name | Inspect Set-Cookie on login → `sb-deskcomm-auth=...` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: next_middleware
    id: "middleware.ts"
    behavior: "redirect_to_login_with_next + admin_gating + jwt_refresh"
  - type: cookie
    id: "sb-deskcomm-auth"
    options: "{ httpOnly, sameSite: strict, secure: true (prod), path: / }"
```

#### Decisions to record

- **D-01.01**: Session cookie is called `sb-deskcomm-auth` in all environments (locked)
- **D-01.02**: `/admin/*` faz RPC `fn_is_platform_admin` no middleware (1 round-trip extra aceito por security)

#### Definition of Done

- [ ] All ACs pass Playwright
- [ ] `pnpm typecheck` zero new errors
- [ ] `pnpm lint` zero new errors
- [ ] No warnings in the console in dev
- [ ] Commit `feat(EPIC-01): middleware [wave 1]`
- [ ] Contracts registrados no state file
- [ ] No regression in previous waves (none — first wave)

---

### S-01.02 — Page `/login` with form email+password

**Points**: 3 | **Priority**: P0 | **Deps**: S-01.01 | **FR refs**: Sitemap §2 (`/login`), Journeys J1 step 1, ADR-08

#### Contexto

Public screen, server component that renders a `<LoginForm>` client. Form via `react-hook-form` + Zod resolve (ADR-08). It doesn't call Server Action yet — it just validates and displays states (loading/error). The action comes in the next story.

#### Files to create

- `app/(public)/login/page.tsx` — server component (metadata, layout)
- `app/(public)/layout.tsx` — minimal public layout (centered logo, no sidebar)
- `components/auth/LoginForm.tsx` — client component com RHF
- `lib/auth/schemas.ts` — `loginSchema = z.object({ email, password })`

#### Files to modify

- (none)

#### Implementation steps

1. Create `(public)/layout.tsx` with a centered max-w-sm container
2. Create `loginSchema` in `lib/auth/schemas.ts`
3. Create `<LoginForm>` with email/password fields, useForm + zodResolver
4. Renderizar erros inline (`<FormMessage>`) e estado disabled durante submit
5. Wire submit handler with placeholder `console.log` (action comes in S-01.03)
6. Garantir aria-labels + autoComplete corretos (`email`, `current-password`)

#### Acceptance Criteria

```gherkin
Given anônimo em /login
When ele submete email inválido
Then erro "Email inválido" aparece inline sem navegar
```

```gherkin
Given /login carregada
When usuário tab pelo form
Then ordem é email → password → submit (a11y)
```

```gherkin
Given /login carregada via mobile (375px)
When inspeciono layout
Then card cabe sem scroll horizontal
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Form renderiza | Playwright: `getByLabel('Email')`, `getByLabel('Senha')`, `getByRole('button', { name: /Entrar/ })` |
| t2 | ui | Zod inline validation | Submit with empty email → `getByText('Email obrigatório')` |
| t3 | a11y | Tab order | Playwright: tab × 3 → submit focused |
| t4 | ui | Mobile layout | Resize 375 → screenshot diff vs baseline |

#### Architecture contracts emitted

```yaml
exposes:
  - type: next_route
    id: "/login"
    component: "app/(public)/login/page.tsx"
  - type: react_component
    id: "<LoginForm>"
    file: "components/auth/LoginForm.tsx"
  - type: zod_schema
    id: "loginSchema"
    file: "lib/auth/schemas.ts"
```

#### Decisions to record

- **D-01.03**: Form schemas live in `lib/auth/schemas.ts`, shared between client and Server Action

#### Definition of Done

- [ ] ACs passam
- [ ] Typecheck/lint limpos
- [ ] Commit `feat(EPIC-01): /login page + form [wave 2]`
- [ ] Regression: middleware still redirects

---

### S-01.03 — Server Action `signInWithPassword`

**Points**: 4 | **Priority**: P0 | **Deps**: S-01.02 | **FR refs**: Spec 01 §4.1, Spec 09 §11, ADR-02

#### Contexto

Server-side login logic. Reuse of pseudo-code from Spec 01 §4.1 — Server Action (not API route) because it is a simple form with revalidation. Handles 4 outcomes: ok / `invalid_credentials` / `mfa_required` / `mfa_enrollment_required` / `rate_limited`. At `mfa_required` it returns partial success and redirects to `/login/mfa` (short `mfa_pending` cookie). In `mfa_enrollment_required` it redirects to `/login/mfa` in enrollment mode (S-01.11 handles).

#### Files to create

- `app/actions/auth/signInWithPassword.ts` — Server Action
- `lib/auth/server.ts` — `requireAuth()`, `loadUserOrgs()`, `checkPlatformAdmin()`, `isMfaEnrolled()`
- `lib/audit/index.ts` — wrapper `audit({ action, actorUserId?, metadata?, requestId? })`
- `lib/audit/actions.ts` — union type `AuditAction` (subset auth.* desta wave)

#### Files to modify

- `components/auth/LoginForm.tsx` — wire `useFormStatus` + action invocation; return-based redirect

#### Implementation steps

1. Create `lib/audit/actions.ts` with union of `auth.*` (Spec 01 §6.1)
2. Create `lib/audit/index.ts` with function `audit()` that inserts into `api_audit_log` via service role
3. Create helpers in `lib/auth/server.ts`
4. Create Server Action `signInWithPassword` mirroring Spec 01 §4.1 pseudocode
5. Map errors to discriminated return union (no throws)
6. No client: when receiving `mfa_required` → set cookie `mfa_pending` (1min) and `redirect('/login/mfa')`
7. Audit `auth.login_success` e `auth.login_failed`
8. Rate limit (Spec 01 §7.4) — 5 tentativas / 15min por IP+email_hash; em fallback degrada open

#### Acceptance Criteria

```gherkin
Given user agent com email/senha válidos sem MFA
When submete /login
Then cookie sb-deskcomm-auth é setado
And redirect pra /app/inbox (ou next query)
And api_audit_log tem row auth.login_success
```

```gherkin
Given email/senha errados
When submete /login
Then mensagem "Email ou senha incorretos" aparece
And api_audit_log tem row auth.login_failed com email_hash
```

```gherkin
Given admin com MFA cadastrado
When submete /login com creds válidas
Then redirect pra /login/mfa
And cookie mfa_pending=1 TTL 60s
```

```gherkin
Given mesmo IP+email faz 6 tentativas em <15min
When submete a 6ª
Then resposta { error: 'rate_limited' } e UI mostra cooldown
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Login agent ok | Playwright: form submit → URL `/app/inbox` |
| t2 | e2e | Login admin → mfa | Playwright: form submit admin → URL `/login/mfa` |
| t3 | api | Audit row inserida | Supabase query `SELECT * FROM api_audit_log WHERE action='auth.login_success' ORDER BY created_at DESC LIMIT 1` |
| t4 | e2e | Invalid error | Submit with wrong password → "incorrect" toast/inline |
| t5 | rls | Rate limit | Loop 6 attempts → 6º bloqueado |
| t6 | e2e | Next stop respected | `/login?next=/app/contacts` → after login URL = `/app/contacts` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "signInWithPassword"
    file: "app/actions/auth/signInWithPassword.ts"
    signature: "(input: { email, password }) => Promise<{ ok: true } | { ok: false; error: 'invalid_credentials' | 'mfa_required' | 'mfa_enrollment_required' | 'rate_limited'; details? }>"
  - type: lib
    id: "lib/audit"
    api: "audit({ action, actorUserId?, metadata?, requestId? })"
  - type: domain_event
    id: "audit.auth.login_success"
    payload: "{ user_id, is_platform_admin, orgs_count }"
  - type: domain_event
    id: "audit.auth.login_failed"
    payload: "{ email_hash, reason }"
```

#### Decisions to record

- **D-01.04**: Login is Server Action (not `/api/v1/auth/login` route) — for human UI. Bearer/server-to-server exits via API route (comes in EPIC-10/11)
- **D-01.05**: MFA pending state via cookie `mfa_pending` httpOnly TTL 60s

#### Definition of Done

- [ ] ACs passam (incluindo audit query)
- [ ] Typecheck/lint limpos
- [ ] Commit `feat(EPIC-01): signInWithPassword action [wave 3]`
- [ ] Regression: anonymous still redirected; /login still renders

---

### S-01.04 — Page `/login/mfa` + verify

**Points**: 3 | **Priority**: P0 | **Deps**: S-01.03 | **FR refs**: Spec 01 §4.1/§4.2, Journeys J1 step 2

#### Contexto

Receives user with cookie `mfa_pending=1`. Shows `<TOTPInput>` (6 digits, auto-submit to 6th char). Server Action `verifyMfa` calls `supabase.auth.mfa.challenge` + `verify`. On success: clear `mfa_pending`, audit `auth.mfa_success` (alias of `login_success` with flag), redirect `next || /app/inbox`. On failure: audit `auth.mfa_failed`, message "Invalid code". 3 failures → blocks 5min.

#### Files to create

- `app/(public)/login/mfa/page.tsx`
- `components/auth/MfaForm.tsx` — `<TOTPInput>` (6 boxes com auto-advance)
- `app/actions/auth/verifyMfa.ts`

#### Files to modify

- `lib/audit/actions.ts` — adicionar `auth.mfa_failed`, `auth.mfa_enrolled` ao union

#### Implementation steps

1. Create `<TOTPInput>` with 6 inputs `inputMode="numeric"` + auto-focus next
2. Create a page server component that checks the `mfa_pending` cookie or redirects to `/login`
3. Create the `verifyMfa` action following Spec 01 §4.2 (challenge + verify)
4. Map errors: `mfa_invalid`, `mfa_expired`, `mfa_locked` (after 3 fails)
5. Audit in both outcomes

#### Acceptance Criteria

```gherkin
Given user pós-login com mfa_pending=1
When digita TOTP correto
Then sb-deskcomm-auth elevated, redirect /app/inbox
And audit auth.mfa_success existe
```

```gherkin
Given mesmo user
When erra TOTP 3x
Then UI bloqueia por 5min com countdown
And audit auth.mfa_failed × 3 existe
```

```gherkin
Given user sem mfa_pending tenta /login/mfa direto
When abre URL
Then redirect pra /login
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Auto-advance TOTP | Playwright: type "1" in box 1 → focus box 2 |
| t2 | e2e | Auto-submit to 6th char | type 6 digits → form submitted without clicking |
| t3 | e2e | Correct TOTP | generate TOTP via the library (test fixture) → submit → /app/inbox |
| t4 | api | Audit failed | submit "000000" → audit row mfa_failed |
| t5 | e2e | No cookie → redirect | `goto('/login/mfa')` without mfa_pending → /login |

#### Architecture contracts emitted

```yaml
exposes:
  - type: next_route
    id: "/login/mfa"
  - type: server_action
    id: "verifyMfa"
    signature: "(code: string) => Promise<{ ok } | { error: 'mfa_invalid' | 'mfa_expired' | 'mfa_locked' }>"
  - type: react_component
    id: "<TOTPInput>"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Typecheck/lint limpos
- [ ] Commit `feat(EPIC-01): mfa challenge [wave 4]`
- [ ] Regression: agent without MFA still logs in directly

---

### S-01.05 — Page `/login/recovery` + MFA reset

**Points**: 3 | **Priority**: P1 | **Deps**: S-01.04 | **FR refs**: Spec 01 §4.5, Journeys J4 step 2, Sitemap §2

#### Contexto

Emergency exit when user loses TOTP. Form asks for email + recovery code (8 chars). Server Action checks hash at `user_recovery_codes` (single-use), marks `used_at`, forces TOTP regeneration on next login, issues `auth.recovery_code_used`. After success → redirects to `/login/mfa?enrollment=1` (S-01.11 recovers).

#### Files to create

- `app/(public)/login/recovery/page.tsx`
- `components/auth/RecoveryForm.tsx`
- `app/actions/auth/useRecoveryCode.ts`

#### Files to modify

- `lib/audit/actions.ts` — adicionar `auth.recovery_code_used`

#### Implementation steps

1. Form `email + recovery_code` (RHF + Zod, code regex `[A-Z0-9]{8}`)
2. Action: `select id, code_hash, used_at from user_recovery_codes where user_id=(...) and code_hash=sha256($code) and used_at is null`
3. If valid: `update used_at=now(), used_ip=...`; reset TOTP via `supabase.auth.admin.mfa.deleteFactor` (all factors)
4. Audit `auth.recovery_code_used` com `metadata: { masked_code }`
5. Redirect pra `/login/mfa?enrollment=1`

#### Acceptance Criteria

```gherkin
Given user admin com recovery code válido não-usado
When submete email + code corretos
Then used_at é setado em user_recovery_codes
And audit auth.recovery_code_used existe
And redirect pra /login/mfa?enrollment=1
```

```gherkin
Given recovery code já usado (used_at != null)
When submete
Then erro "Código inválido ou já utilizado"
And nenhuma mutation feita
```

```gherkin
Given recovery code não cadastrado
When submete
Then mesma mensagem genérica (sem leak de existência)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Recovery flow ok | Seed code → submit → URL `/login/mfa?enrollment=1` |
| t2 | db | Single-use enforced | Try same code 2× → 2nd failure |
| t3 | api | Audit row | Query `auth.recovery_code_used` |
| t4 | e2e | Generic message | Invalid vs already-used code → same message |

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): recovery code flow [wave 5]`
- [ ] Regression: login normal + MFA ainda funcionam

---

### S-01.06 — Hooks `useAuth`, `useUser`, `useActiveOrg`, `usePermission`

**Points**: 4 | **Priority**: P0 | **Deps**: S-01.05 | **FR refs**: Spec 09 §13 Tier 1, Spec 01 §5 RBAC

#### Contexto

Shell heart. Hooks are in `lib/auth/hooks/` (NOT in direct `hooks/` — convention for auth domain). `useAuth` does auto-refresh with `setInterval(40min)` calling `supabase.auth.refreshSession()` (Spec 09 §3.6). `usePermission` reads role from `useActiveOrg` and crosses it with the RBAC matrix declared in `lib/auth/rbac.ts` (Spec 01 §5).

#### Files to create

- `lib/auth/hooks/useAuth.ts`
- `lib/auth/hooks/useUser.ts`
- `lib/auth/hooks/useActiveOrg.ts`
- `lib/auth/hooks/usePermission.ts`
- `lib/auth/rbac.ts` — matriz `Role × Action → boolean`
- `lib/auth/AuthProvider.tsx` — context + initial bootstrap from server
- `tests/auth/hooks.spec.ts` — Vitest unit

#### Files to modify

- `app/(app)/layout.tsx` — wrap em `<AuthProvider initialUser={...}>` (placeholder; layout completo em S-01.08)

#### Implementation steps

1. Create RBAC matrix in `lib/auth/rbac.ts` covering all Spec 01 §5 actions
2. Create `<AuthProvider>` which receives `initialUser`, `initialOrgs`, `initialActiveOrg` from the server and populates context + TanStack Query cache (`['auth']`, `['orgs']`, `['active-org']`)
3. `useAuth`: returns `{ user, isAuthenticated, signOut, refreshing }` + `useEffect` with `setInterval(40 * 60_000)` calling `refreshSession`
4. `useUser`: throws if absent (use only within `(app)`)
5. `useActiveOrg`: reads from query cache + cookie `active_org`
6. `usePermission(action)`: crosses the role of `useActiveOrg` with `rbac[role][action]`; super-admin always true
7. Unit tests pra rbac matrix + hooks (renderHook)

#### Acceptance Criteria

```gherkin
Given useAuth montado em /app/inbox
When 40min passam
Then refreshSession é chamada e novo JWT cookie é setado
```

```gherkin
Given user agent com active org X
When chama usePermission('leads.delete')
Then retorna false
```

```gherkin
Given user admin
When chama usePermission('leads.delete')
Then retorna true
```

```gherkin
Given platform_admin
When chama usePermission(qualquer action sensata)
Then retorna true
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | RBAC matrix | Vitest: `rbac.agent['leads.delete']` === false |
| t2 | unit | usePermission | renderHook com mock active org agent → permission false |
| t3 | e2e | Auto-refresh | Spy at `refreshSession`, fast-forward timer 40min → spy called |
| t4 | unit | useUserthrows | render outside provider → throws |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "useAuth"
    file: "lib/auth/hooks/useAuth.ts"
    signature: "() => { user, isAuthenticated, signOut, refreshing }"
  - type: react_hook
    id: "useUser"
    signature: "() => User"  # throws
  - type: react_hook
    id: "useActiveOrg"
    signature: "() => { orgId, name, role: 'viewer'|'agent'|'manager'|'admin' }"
  - type: react_hook
    id: "usePermission"
    signature: "(action: string) => boolean"
  - type: lib
    id: "lib/auth/rbac"
    description: "Matriz declarativa Role × Action conforme Spec 01 §5"
```

#### Decisions to record

- **D-01.06**: Auth hooks are in `lib/auth/hooks/`, not `hooks/` (critical domain separation)
- **D-01.07**: Auto-refresh JWT a cada 40min via `setInterval` no `useAuth` — JWT TTL Supabase default 1h

#### Definition of Done

- [ ] Unit tests passam (Vitest)
- [ ] Commit `feat(EPIC-01): auth hooks + RBAC matrix [wave 6]`
- [ ] Regression: login flows ainda OK

---

### S-01.07 — Logout

**Points**: 2 | **Priority**: P0 | **Deps**: S-01.06 | **FR refs**: Spec 01 §6.1 `auth.logout`

#### Contexto

Server Action `signOut` which calls `supabase.auth.signOut()` server-side, deletes cookies (`sb-deskcomm-auth`, `active_org`, `mfa_pending` if exists, `sidebar_collapsed`), audit `auth.logout`, `redirect('/login')`. Button fires via `<UserMenu>` (component comes in S-01.10, but action needs to be ready).

#### Files to create

- `app/actions/auth/signOut.ts`

#### Files to modify

- `lib/auth/hooks/useAuth.ts` — wire `signOut` into the return value

#### Implementation steps

1. Server Action `signOut` with `requireAuth()` at the top
2. `supabase.auth.signOut({ scope: 'local' })` (does not log out other devices)
3. Limpar cookies via `cookies().delete(...)`
4. Audit `auth.logout`
5. `redirect('/login')`

#### Acceptance Criteria

```gherkin
Given user autenticado
When chama signOut
Then cookie sb-deskcomm-auth removido
And redirect pra /login
And audit auth.logout existe
```

```gherkin
Given após logout
When tenta /app/inbox
Then redirecionado pra /login (middleware)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Logout clears cookie | Login → invoke action → cookie missing |
| t2 | e2e | Post-logout protected | goto /app/inbox → /login |
| t3 | api | Audit row | query `auth.logout` |

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): signOut action [wave 7]`

---

### S-01.08 — Layout `app/(app)/layout.tsx`

**Points**: 3 | **Priority**: P0 | **Deps**: S-01.07 | **FR refs**: Sitemap §3 (Layout pai `/app`), Components §00-overview

#### Contexto

Base authenticated shell. Grid: fixed sidebar 240px (collapsible to 64px) + fixed topbar 56px + main area with `<Outlet>`. Server component that does `requireAuth()`, loads user/orgs/active-org and injects it into `<AuthProvider>`. Reserve slots for components coming in the next waves (Sidebar S-01.09, TopBar S-01.10).

#### Files to create

- `app/(app)/layout.tsx` — server component
- `app/(app)/_components/AppShell.tsx` — client wrapper that uses the `sidebar_collapsed` cookie
- `app/(app)/page.tsx` — redirect to `/app/inbox` (placeholder up to EPIC-03)

#### Files to modify

- (none)

#### Implementation steps

1. Layout server component: `requireAuth()` + `loadUserOrgs()` + read cookie `active_org`
2. Pass initial state pro `<AuthProvider>` (S-01.06)
3. `<AppShell>` client with 240px / 1fr grid and absolute topbar
4. Slots placeholder for Sidebar and TopBar (renders `<aside>` and `<header>` empty — filled in the next waves)
5. Read cookie `sidebar_collapsed` no server pra evitar flash

#### Acceptance Criteria

```gherkin
Given user autenticado
When acessa /app/inbox
Then layout renderiza com sidebar 240px + topbar 56px + main
```

```gherkin
Given cookie sidebar_collapsed=1
When SSR
Then sidebar renderiza colapsada (64px) sem flash
```

```gherkin
Given user sem active_org cookie mas com 1+ orgs
When SSR
Then primeira org é selecionada como default e cookie setado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Grid layout | Playwright: `aside` width 240; `header` height 56 |
| t2 | e2e | No flash collapse | Cookie set → reload → screenshot still collapsed |
| t3 | e2e | Default org | Login → cookie `active_org` set |

#### Architecture contracts emitted

```yaml
exposes:
  - type: next_layout
    id: "app/(app)/layout.tsx"
    behavior: "requireAuth + AuthProvider + AppShell grid"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): app authenticated layout [wave 8]`

---

### S-01.09 — `<Sidebar>` component com Phosphor icons

**Points**: 3 | **Priority**: P0 | **Deps**: S-01.08 | **FR refs**: Iconography Phosphor (DS §05), ADR-05

#### Contexto

Fixed sidebar with nav items: **Inbox** (ChatCircle), **Kanban** (Kanban), **Contacts** (Users), **Settings** (Gear). Phosphor is single package (ADR-05). Active item via `usePathname`. Collapse via button in the footer that toggla cookie `sidebar_collapsed` via Server Action.

#### Files to create

- `components/shell/Sidebar.tsx`
- `components/shell/SidebarItem.tsx`
- `app/actions/shell/toggleSidebar.ts`

#### Files to modify

- `app/(app)/_components/AppShell.tsx` — montar `<Sidebar>` no slot

#### Implementation steps

1. `<SidebarItem>` com props `{ href, icon, label, collapsed }` + active state via `usePathname`
2. `<Sidebar>`: list of nav items + footer with `<SidebarToggle>`
3. Server Action `toggleSidebar()` que flipa cookie
4. Tooltip on items when collapsed (Tooltip not installed yet — use `title` HTML as accepted fallback)
5. Visual matches DS density-aerada (DS §04)

#### Acceptance Criteria

```gherkin
Given sidebar expandida
When clico em "Inbox"
Then navego pra /app/inbox e item fica ativo (background sage)
```

```gherkin
Given sidebar
When clico no toggle
Then sidebar reduz pra 64px e cookie sidebar_collapsed=1
```

```gherkin
Given sidebar colapsada
When hover em item
Then label aparece via title tooltip
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Nav works | Click Inbox → URL /app/inbox |
| t2 | e2e | Active state | URL /app/inbox → Inbox item has aria-current="page" |
| t3 | e2e | Collapse persisted | Toggle → reload → still collapsed |
| t4 | a11y | aria-current | Inspect DOM |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<Sidebar>"
    file: "components/shell/Sidebar.tsx"
  - type: server_action
    id: "toggleSidebar"
  - type: cookie
    id: "sidebar_collapsed"
    values: "'1' | '0'"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): sidebar [wave 9]`

---

### S-01.10 — `<TopBar>` + `<TenantSwitcher>` + `<UserMenu>` + Cmd+K trigger

**Points**: 4 | **Priority**: P0 | **Deps**: S-01.09 | **FR refs**: Sitemap §3, Components §06, Server Actions catalog (Spec 09 §11)

#### Contexto

Topbar 56px with 3 zones: left (`<TenantSwitcher>` if 2+ orgs), center ("Search... Cmd+K" button — trigger only; modal comes in future epic), right (`<UserMenu>` with avatar, dropdown profile/theme/logout). `setActiveOrg` Server Action as per Spec 09 §11.

#### Files to create

- `components/shell/TopBar.tsx`
- `components/shell/TenantSwitcher.tsx`
- `components/shell/UserMenu.tsx`
- `components/shell/ThemeToggle.tsx`
- `components/shell/SearchTrigger.tsx`
- `app/actions/shell/setActiveOrg.ts` — espelha Spec 09 §11

#### Files to modify

- `app/(app)/_components/AppShell.tsx` — montar `<TopBar>` no slot

#### Implementation steps

1. `<TopBar>` grid layout
2. `<TenantSwitcher>`: `<DropdownMenu>` shadcn with list of user orgs; click → `setActiveOrg(id)` action; visually hides if only 1 org
3. `<SearchTrigger>`: button + kbd hint "⌘K"; `useHotkeys('mod+k', () => ...)` (placeholder console.log)
4. `<UserMenu>`: avatar via `<Avatar>` + `<DropdownMenu>` com items [Profile, Theme submenu, Sair]
5. `<ThemeToggle>` consumes `useTheme` (EPIC-00)
6. Logout item invoca `signOut` action (S-01.07)

#### Acceptance Criteria

```gherkin
Given user com 2 orgs
When clico no TenantSwitcher e seleciono outra
Then cookie active_org muda e layout revalida
And meus dados (sidebar contagens etc) refletem nova org
```

```gherkin
Given /app/inbox
When pressiono Cmd+K
Then SearchTrigger handler dispara (placeholder)
```

```gherkin
Given UserMenu aberto
When clico em "Sair"
Then logout executa e redireciona /login
```

```gherkin
Given user com 1 org só
When inspeciono TopBar
Then TenantSwitcher não renderiza (visual hide)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Switch tenant | Click switcher → assert cookie + layout reload |
| t2 | e2e | Cmd+K | Press → assert handler called |
| t3 | e2e | Logout via menu | Open menu → click Sair → URL /login |
| t4 | e2e | Theme toggle | Click → theme cookie updates, `dark` class toggles |
| t5 | a11y | Dropdown teclado | Tab into menu → arrow keys → enter |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<TopBar>"
  - type: react_component
    id: "<TenantSwitcher>"
  - type: react_component
    id: "<UserMenu>"
  - type: react_component
    id: "<ThemeToggle>"
  - type: server_action
    id: "setActiveOrg"
    signature: "(orgId: string) => Promise<void>"
  - type: cookie
    id: "active_org"
    options: "{ httpOnly, sameSite: strict, path: / }"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): topbar + tenant switcher + user menu [wave 10]`

---

### S-01.11 — Force MFA enrollment for admins without MFA

**Points**: 4 | **Priority**: P0 | **Deps**: S-01.10 | **FR refs**: Spec 01 §4.1 (mfa_enrollment_required), Journeys J4 step 4

#### Contexto

Admin/platform_admin who logs in without registered MFA **cannot** access app — blocking screen `<MfaEnrollModal>` in layout `(app)` that renders above everything until enrollment completes. Modal shows QR code (Spec 01 §4.2 enrollment), TOTP input to confirm, and when verifying shows the 10 recovery codes (display once — S-01.12 treats the component).

#### Files to create

- `components/auth/MfaEnrollModal.tsx`
- `app/actions/auth/enrollMfa.ts` — calls `supabase.auth.mfa.enroll`, returns QR
- `app/actions/auth/confirmMfaEnroll.ts` — verify + generate recovery codes + audit `auth.mfa_enrolled`

#### Files to modify

- `app/(app)/layout.tsx` — checagem `requiresMfa && !mfaEnrolled` → renderiza `<MfaEnrollModal>` em vez do shell normal
- `lib/auth/server.ts` — helper `requiresMfa(role, isPlatformAdmin)`

#### Implementation steps

1. Helper `requiresMfa(role, isPlatformAdmin)` (true se admin || platform_admin)
2. Layout server check: if `requiresMfa && !mfaEnrolled` → render `<MfaEnrollModal>` single; **doesn't** render Sidebar/TopBar/Outlet
3. `enrollMfa` action: `supabase.auth.mfa.enroll({ factorType: 'totp' })` → `{ factor_id, qr_svg, uri }`
4. `confirmMfaEnroll(code)`: challenge + verify; on success generate 10 recovery codes (8 random base32 chars), persist hashes in `user_recovery_codes`, audit `auth.mfa_enrolled`, return `{ recovery_codes: [...] }` ONCE
5. Modal shows QR → TOTP input → after verifying shows `<RecoveryCodesPanel>` (S-01.12) → "I'm done, I saved my codes" button → reload to access app
6. Modal cannot be closed via Esc/click outside (real blocker)

#### Acceptance Criteria

```gherkin
Given admin sem MFA recém-logado
When chega em /app/inbox
Then MfaEnrollModal cobre a tela com QR code
And não consegue ver/clicar Sidebar nem TopBar
```

```gherkin
Given QR scaneado
When digito TOTP correto
Then 10 recovery codes aparecem na tela (display once)
And audit auth.mfa_enrolled existe
And user_recovery_codes tem 10 rows pro user
```

```gherkin
Given após confirmar enrollment
When recarrego /app/inbox
Then layout normal renderiza (modal sumiu)
```

```gherkin
Given agent (não admin) sem MFA
When loga
Then MFA modal NÃO aparece (não é mandatório)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Modal blocker | New admin login → modal visible, esc does not close |
| t2 | e2e | QR renders | Inspect img/svg present |
| t3 | e2e | Confirm flow | Type valid TOTP → recovery codes view aparece |
| t4 | db | Recovery codes persistidos | `SELECT count(*) FROM user_recovery_codes WHERE user_id=...` = 10 |
| t5 | api | Audit | `auth.mfa_enrolled` existe |
| t6 | e2e | Agent without modal | Login agent → goes direct |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<MfaEnrollModal>"
  - type: server_action
    id: "enrollMfa"
    signature: "() => Promise<{ factor_id, qr_svg, uri }>"
  - type: server_action
    id: "confirmMfaEnroll"
    signature: "(code: string) => Promise<{ recovery_codes: string[] }>"
  - type: domain_event
    id: "audit.auth.mfa_enrolled"
```

#### Decisions to record

- **D-01.08**: Force-MFA is gating of the layout `(app)`, not of the middleware — choose to avoid cold path in the middleware (extra DB query) and centralize the product logic

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): force mfa enrollment [wave 11]`
- [ ] Regression: agent still accesses app without modal; admin with MFA still passes straight through

---

### S-01.12 — Recovery codes generation + display once + copy

**Points**: 2 | **Priority**: P0 | **Deps**: S-01.11 | **FR refs**: Spec 01 §4.5, Journeys J4 step 4

#### Contexto

Reusable `<RecoveryCodesPanel>` component: lists 10 codes in a 2×5 grid, buttons "Copy all" (clipboard), "Download .txt" (blob download), and mandatory checkbox "I saved my codes in a safe place". Used in (a) enrollment modal (S-01.11) and (b) `/app/settings/security/mfa` (regenerate — Server Action `regenerateRecoveryCodes` from the Spec 09 §11 catalog, wired in EPIC-10 but exposed component now).

#### Files to create

- `components/auth/RecoveryCodesPanel.tsx`
- `lib/auth/recovery-codes.ts` — generator (10 × 8 chars `[A-Z0-9]`, unambiguous `0/O/1/I`)

#### Files to modify

- `components/auth/MfaEnrollModal.tsx` — use `<RecoveryCodesPanel>` in the post-verify phase

#### Implementation steps

1. `generateRecoveryCodes(): string[]` in `lib/auth/recovery-codes.ts` — `crypto.randomBytes` + base32 alphabet without `0OIL1`
2. `<RecoveryCodesPanel>` com props `{ codes: string[], onAcknowledge: () => void }`
3. Grid 2×5 mono font; copy via `navigator.clipboard.writeText(codes.join('\n'))`
4. Download .txt via `Blob` + `URL.createObjectURL`
5. Checkbox + "Continue" button disabled until checkbox checked
6. Toast success after copy

#### Acceptance Criteria

```gherkin
Given recovery codes view
When clico em "Copiar todos"
Then clipboard contém 10 linhas
And toast "Códigos copiados" aparece
```

```gherkin
Given recovery codes view
When clico em "Baixar .txt"
Then download de recovery-codes.txt inicia com 10 linhas
```

```gherkin
Given recovery codes view
When não marco checkbox
Then botão Continuar fica disabled
```

```gherkin
Given gero 10 codes
When inspeciono
Then nenhum contém 0/O/1/I/L
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Copy clipboard | Click → assert clipboard via Playwright `evaluate(navigator.clipboard.readText)` |
| t2 | e2e | Download .txt | Click → expect download event |
| t3 | unit | Unambiguous Generator | Vitest: generates 1000× and assert no ambiguous char |
| t4 | a11y | Continuar disabled | Inspect aria-disabled |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "<RecoveryCodesPanel>"
  - type: lib
    id: "lib/auth/recovery-codes"
    api: "generateRecoveryCodes(): string[]"
```

#### Definition of Done

- [ ] ACs passam
- [ ] Commit `feat(EPIC-01): recovery codes panel [wave 12]`
- [ ] **Green epic cumulative regression suite**

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| UI rendering | 14 | S-01.02, .04, .05, .08, .09, .10, .11, .12 |
| Server Actions / API | 9 | S-01.03, .04, .05, .07, .10, .11 (×2) |
| RLS/audit | 6 | S-01.03, .04, .05, .07, .11 |
| Middleware redirect | 3 | S-01.01 |
| RBAC unit | 4 | S-01.06 |
| A11y (tab order, aria-current, dropdown keyboard) | 4 | S-01.02, .09, .10 |
| Cookie persistence (sidebar, theme, active_org) | 3 | S-01.08, .09, .10 |
| **Total** | **~43** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Cookie name divergence between dev and prod breaks refresh silently | High | D-01.01: unique name `sb-deskcomm-auth` in all envs; copper test |
| DB roundtrip middleware (`fn_is_platform_admin`) adds latency at `/admin/*` | Average | Accept — only super-admin pays; optional short cache in future wave |
| Auto-refresh JWT every 40min causes request burst if 100+ users | Low | Random spread: `40min + jitter(0-2min)` at `setInterval` |
| Force-MFA modal can be bypassed if layout fails | High | Server-side check on layout (not client); full conditional render — Sidebar/TopBar just doesn't mount |
| Recovery codes leak via log if devs log in `confirmMfaEnroll` return | Review | Audit metadata excludes codes; future lint rule prohibits `console.log` in path `app/actions/auth/*` |
| TOTP input with auto-submit fires before paste complete | Low | Detect paste event and defer submit by 50ms |

## 8. New architectural decisions this epic introduces

- **ADR-13**: Critical domain (auth) hooks are at `lib/auth/hooks/`, not `hooks/` — blast radius separation (D-01.06)
- **ADR-14**: Session cookie Supabase named `sb-deskcomm-auth` in all environments (D-01.01)
- **ADR-15**: Force-MFA is gating the `(app)` layout, not the middleware (D-01.08)
- **ADR-16**: Login flow is Server Action (not API route) — API route reserved for Bearer/server-to-server (D-01.04)
- **ADR-17**: JWT auto-refresh every 40min with jitter at `useAuth`

## 9. Attachments

- Screen flow refs: `docs/design-system/screen-flow/01-sitemap.md` §2 (auth), `02-journeys.md` J1 and J4
- Specs refs: `01-spec-platform-base.md` §4 (auth flow), §5 (RBAC), §6.1 (audit auth.*); `09-spec-frontend-backend-integration.md` §3 (auth propagation), §11 (Server Actions), §13 Tier 1
- Design system refs: `06-components.md` (Avatar, DropdownMenu, Dialog, Toast), `05-iconography-phosphor.md`, `04-density-aerada.md`, `08-accessibility.md`
- Business rules: L-04 (force-MFA admin), T-02 (audit cross-tenant), T-06 (seed)
- Reconciliation log: see `docs/specs/RECONCILIATION-LOG.md` for any R-XX that plays auth

---

## ✅ Wave Completion Log

Completed 2026-04-28 (sessions 1-2).

| Wave | Story | Commit |
|------|-------|--------|
| 1 | S-01.01 Middleware protection (sb-deskcomm-auth cookie) | `1310d4e` |
| 2 | S-01.02 /login page (RHF+Zod) | `60990bb` |
| 3 | S-01.03 signInWithPassword + audit | `60990bb` |
| 4 | S-01.04 /login/mfa challenge (TOTPInput auto-advance) | `b7acbc6` |
| 5 | S-01.05 /login/recovery + useRecoveryCode | `b7acbc6` |
| 6 | S-01.06 useAuth/useUser/useActiveOrg/usePermission | `efb1b55` |
| 7 | S-01.07 signOut action | `efb1b55` |
| 8 | S-01.08 app/(app)/layout.tsx → app/app/layout.tsx | `d7de254` + `a078f83` |
| 9 | S-01.09 Sidebar + collapse | `d7de254` |
| 10 | S-01.10 TopBar + TenantSwitcher + UserMenu | `d7de254` |
| 11 | S-01.11 MfaEnrollGate + MfaEnrollModal | `b7acbc6` |
| 12 | S-01.12 RecoveryCodesPanel + lib/auth/recovery-codes | `b7acbc6` |

### Bugs hunted in manual E2E
1. Cookie name mismatch (server.ts/browser.ts did not pass cookieOptions.name)
2. Server Action cookie propagation race — fixado com `redirect()` server-side
3. Route group `(app)` produced URLs without the `/app` prefix → renamed to `app/app/`
4. Phosphor icons in RSC — use variant `/dist/ssr`
5. `organizations.name` does not exist — real schema has `display_name`
6. Service role placeholder — refatorado pra user-scoped client + RLS-safe queries

### Seed admin user
- Email: `rafael@maudibrasil.com.br` / Password: `DeskcommAdmin@2026` (CHANGE AFTER FIRST LOGIN)
- Created via GoTrue REST signup + email confirmed via SQL + membership inserted
- Role: admin → MfaEnrollGate appears on first login
