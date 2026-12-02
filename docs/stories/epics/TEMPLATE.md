---
epic_id: EPIC-NN-NAME
epic_name: Human-readable epic name
priority: P0 | P1 | P2
estimated_waves: N
estimated_total_points: NN
depends_on: [EPIC-MM, ...]
exposes_contracts:
  - "<contrato canônico exposto pra outros epics>"
status: pending
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-NN — Epic Name

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law.

## 1. Objetivo

In 2-3 sentences, what this epic delivers at the end. **Concrete and measurable**.

## 2. Resultado esperado (Definition of Done do Epic)

List of verifiable bullets. At the end of the epic:
- [ ] Criterion 1 (e.g. "User can log in with email+password+MFA and go to /app/inbox")
- [ ] Criterion 2
- [ ] ...

## 3. Prerequisites

- Epics anteriores completos: `EPIC-MM`, ...
- Migrations no Supabase: 0001-NNNN aplicadas
- Env variables already configured: `LIST`
- Dev server running on `localhost:3001`
- Playwright MCP conectado pra QA

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | Via `useAuth()` hook |
| `db.organizations` | db_table | (migration 0001) | RLS via `fn_user_org_ids()` |
| ... | | | |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `hook.useFoo` | react_hook | S-NN.03 | `useFoo(args): { data, isLoading, error }` |
| `api.POST_/api/v1/foo` | api_route | S-NN.05 | Body `{...}`, returns `Foo` |
| `realtime.foo-{org_id}` | realtime_channel | S-NN.07 | Subscribe for changes to `foo` table |
| `ui.<FooComponent>` | react_component | S-NN.04 | Props `{...}` |
| `event.foo.created` | domain_event | S-NN.08 | Emitido em `event_log`, payload `{...}` |
| ... | | | |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = first story; wave N = last. Internal deps respected by order.

---

### S-NN.01 — Short story title

**Points**: 2 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 09 §X.Y, Sub-PRD 0M §A.B

#### Contexto
1-2 paragraphs explaining what this story does and why is the first step. Mention relevant already locked decisions (e.g.: "TanStack Query is canonical cache layer — ADR-01 from Spec 09").

#### Files to create
- `path/to/new-file.ts` — description in 1 line
- `path/to/another.tsx` — description

#### Files to modify
- `existing/file.ts` — what changes + why
- ...

#### Implementation steps (sequential)
1. Step 1 concreto
2. Step 2
3. ...

#### Acceptance Criteria (testable)

```gherkin
Given [estado inicial]
When [ação do usuário ou worker]
Then [resultado verificável]
And [outro resultado]
```

```gherkin
Given [outro contexto]
When [ação]
Then [resultado]
```

(3-7 ACs per story, all convertible to Playwright/db query/visual inspection)

#### QA test cases (pra QA gate subagent)

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Login button renders | Playwright: navigate to `/login`, check `getByRole("button", { name: /Entrar/ })` visible |
| t2 | api | POST `/api/v1/auth/login` with valid creds returns 200 + cookie | curl or Playwright network |
| t3 | rls | Customer A does not see customer B data | DB query as user A in table with `organization_id` of B → empty set |
| t4 | db | Migration applied without error | `mcp__plugin_supabase_supabase__list_tables` shows new table with RLS enabled |
| ... | | | |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "POST /api/v1/auth/login"
    request_schema: "{ email, password, mfa_code? }"
    response_schema: "{ data: { user, orgs } }"
    error_codes: [auth_required, mfa_required, mfa_invalid, rate_limited]
  - type: react_hook
    id: "useAuth"
    signature: "() => { user, orgs, signIn, signOut, ... }"
    file: "hooks/useAuth.ts"
```

#### Decisions to record
- Specific architectural decision this story makes that others may need (e.g. "Session cookie is called `sb-deskcomm-auth` in all environments")

#### Definition of Done
- [ ] All ACs pass Playwright
- [ ] Typecheck zero new errors (`pnpm typecheck`)
- [ ] Lint zero new errors (`pnpm lint`)
- [ ] No warnings in the browser console in dev
- [ ] Commit created with message `feat(EPIC-NN): [story-title] [wave X]`
- [ ] Architecture contracts registrados no state file
- [ ] Does not introduce regression in previous waves (regression suite passes)

---

### S-NN.02 — Next story

(repete o formato acima)

---

(... 8-15 stories total ...)

---

## 6. Regression Suite Cumulative (expected at the end)

Upon completion of the epic, the regression suite must cover, at a minimum:

| Category | # of tests | Origin |
|---|---|---|
| UI rendering | NN | S-NN.01..S-NN.NN |
| API contracts | NN | said |
| RLS isolation | NN | said |
| Realtime updates | NN | said |
| Optimistic UI rollback | NN | said |
| **Total** | **NN** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| ... | ... | ... |

## 8. New architectural decisions this epic introduces

List of decisions that should become ADRs or cross-spec reconciliations after the epic. Ex:
- "ADR-13: Hook naming convention `useEntityQuery`/`useEntityMutation`"

## 9. Anexos

- Screen flow refs: `docs/design-system/screen-flow/03-screen-inventory.md` rotas X, Y, Z
- Specs refs: 01 §A.B, 03 §C.D, 04 §E.F
- Business rules: T-01, AT-02, P-05
- Reconciliation log: R-01 to R-05 already applied
