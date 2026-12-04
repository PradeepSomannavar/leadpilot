---
epic_id: EPIC-02-onboarding
epic_name: Tenant Onboarding
priority: P0
estimated_waves: 8
estimated_total_points: 26
depends_on: [EPIC-00, EPIC-01]
exposes_contracts:
  - "route./onboarding/welcome"
  - "route./onboarding/connect-whatsapp"
  - "route./onboarding/connect-nuvemshop"
  - "route./onboarding/setup-ai"
  - "route./onboarding/invite-team"
  - "route./onboarding/done"
  - "action.connectNuvemshop"
  - "action.inviteMember"
  - "action.acceptTerms"
  - "action.setActiveAgent"
  - "db.organizations.onboarding_state"
  - "db.organizations.onboarded_at"
status: completed (partial: WhatsApp QR build-only — needs Docker up for E2E)
created_at: 2026-04-28
owner: Rafael Melgaço
---

## Wave Completion Log

- **2026-04-28** — All 8 waves implemented in a single batch.
  - Migration `0008_tenant_onboarding_state` already applied via Supabase MCP
    (columns `onboarding_state jsonb`, `onboarded_at timestamptz`, partial index
    `idx_organizations_pending_onboarding`).
  - Routes: `/onboarding` (auto-router), `/onboarding/welcome`,
    `/onboarding/connect-whatsapp` (build-only — graceful WAHA-down banner
    + skip), `/onboarding/connect-nuvemshop` (wraps EPIC-07 OAuth Server
    Action), `/onboarding/setup-ai`, `/onboarding/invite-team`,
    `/onboarding/done`.
  - Server Actions in `app/actions/onboarding/`:
    `acceptWelcome`, `createDefaultAgent` (+ `skipAi`), `sendOnboardingInvites`,
    `finishOnboarding`, plus `skipWhatsapp`/`markWhatsappConfigured`/
    `skipNuvemshop`/`markNuvemshopConfigured` helpers.
  - WAHA REST client at `lib/waha/client.ts` (returns null when env unset).
  - Middleware now sets `x-pathname`; `app/app/layout.tsx` redirects to
    `/onboarding` when `organizations.onboarded_at IS NULL`.
  - Audit actions added: `onboarding.welcome_completed`,
    `onboarding.whatsapp_configured`, `onboarding.whatsapp_skipped`,
    `onboarding.nuvemshop_skipped`, `onboarding.ai_configured`,
    `onboarding.team_invited`, `onboarding.completed`, `tenant.onboarded`.
  - Verification: `pnpm typecheck` clean, `pnpm lint` only pre-existing
    warnings, `pnpm test:unit` 68/68 pass, anon curl smokes on `/onboarding`,
    `/onboarding/welcome`, `/app/inbox` all return 307 → `/login`.
  - **Deferred**: real QR rendering + WAHA polling to E2E session with Docker
    up; pure server-side build/lint/test loop intentionally skipped that
    path because it requires a live WAHA service.
---

# EPIC-02 — Tenant Onboarding

> **For epic-executor**: read this entire file before any wave. Stories in order of dependency. Each story = 1 wave. `Deps:` is law.

## 1. Objetivo

Guide the newly created admin through a 5-step wizard (welcome → WhatsApp QR → Nuvemshop OAuth → AI agent default → invite team → done) with persistent state at `organizations.onboarding_state jsonb`, allowing drop-off/resume at any step. At the end, the tenant is operational (WORKING channel, connected store, active default AI agent, guest team) and falls at `/app/inbox`.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Migration `0008_tenant_onboarding_state` applied with column `onboarding_state jsonb` (default `'{}'`) and `onboarded_at timestamptz` in `organizations`
- [ ] Layout `app/(onboarding)/layout.tsx` exibe progress stepper de 5 steps + skip-to-end em DEV (`NODE_ENV !== 'production'`)
- [ ] Step 1 `/onboarding/welcome` aceita termos, define timezone e display_name → grava `onboarding_state.welcome = { accepted_at, timezone, display_name }`
- [ ] Step 2 `/onboarding/connect-whatsapp` creates `channel_sessions` row, shows QR with auto-refresh and reaches WORKING status via polling (R-03 of Spec 03)
- [ ] Step 3 `/onboarding/connect-nuvemshop` calls Server Action `connectNuvemshop` (R-05 reconciliation) → OAuth → callback marks step done
- [ ] Step 4 `/onboarding/setup-ai` creates `ai_agents` default (`is_default = true`) with template prompt selected
- [ ] Step 5 `/onboarding/invite-team` envia 1+ convites via `inviteMember` Server Action
- [ ] `/onboarding/done` updates `organizations.onboarded_at = now()` and redirects to `/app/inbox`
- [ ] Drop-off at any step → when re-logging, middleware redirects to the correct incomplete step
- [ ] Complete onboarding p95 < 30min in happy flow (Jornada 4 metric)

## 3. Prerequisites

- EPIC-00 and EPIC-01 complete
- Migrations 0001–0007 applied
- Env variables: `NUVEMSHOP_CLIENT_ID`, `NUVEMSHOP_APP_ID`, `OAUTH_STATE_SECRET`, `WAHA_BASE_URL`, `WAHA_WEBHOOK_PUBLIC_BASE_URL`, `RESEND_API_KEY` (invites)
- Dev server at `localhost:3001`
- Playwright MCP connected to QA

## 4. Architecture Contracts

### 4.1 Contracts consumed (from previous epics)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `requireAuth()` / `requireOrgAdmin()` |
| `db.organizations` | db_table | migration 0001 | `RLS via fn_user_org_ids()` |
| `db.channel_sessions` | db_table | migration 0004 | created by step 2 |
| `db.ai_agents` | db_table | migration 0007 | created by step 4 |
| `db.organization_members` | db_table | migration 0001 | invites step 5 |
| `middleware.ts` | middleware | EPIC-01 | redirects non-onboarded to `/onboarding/welcome` |
| `lib.toast` | below | EPIC-00 | error/success toasts |
| `infra.tanstack-query` | below | EPIC-00 | QR status polling |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `db.organizations.onboarding_state` | db_column | S-02.01 | jsonb `{ welcome?, whatsapp?, nuvemshop?, ai?, team? }` |
| `db.organizations.onboarded_at` | db_column | S-02.01 | timestamptz; null = still onboarding |
| `route./onboarding/*` | route_group | S-02.02 | auth-protected routes + redirectors |
| `ui.<OnboardingStepper>` | react_component | S-02.02 | `props: { steps: 5, current: 1..5 }` |
| `action.acceptTerms` | server_action | S-02.03 | `(input) => { ok }` grava welcome state |
| `action.setActiveAgent` | server_action | S-02.06 | `(agentId)` marca ai_agent como default |
| `action.inviteMember` | server_action | S-02.07 | `(email, role)` cria invite + envia email |
| `action.connectNuvemshop` | server_action | S-02.05 | reusa contract de Spec 06 §4.2 (R-05) |
| `event.tenant.onboarded` | domain_event | S-02.08 | issued at `event_log` when `onboarded_at` is set |

## 5. Stories (in order of dependence)

---

### S-02.01 — Migration `0008_tenant_onboarding_state`

**Points**: 2 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 01 §9, Jornada 4 (drop-off/resume)

#### Contexto
Add persistent state machine support to onboarding. Column `onboarding_state jsonb` (default `'{}'`) accumulates progress; `onboarded_at timestamptz` marks completion. jsonb schema is validated via Zod in the Server Action of each step (not via CHECK in the DB — flexibility for evolution).

#### Files to create
- `supabase/migrations/0008_tenant_onboarding_state.sql` — add columns + partial index
- `lib/onboarding/state-schema.ts` — Zod schema from `onboarding_state` jsonb

#### Files to modify
- `supabase/migrations/MANIFEST.md` — add 0008
- `types/database.ts` (gerado) — regenerar via `mcp__plugin_supabase_supabase__generate_typescript_types`

#### Implementation steps (sequential)
1. Create SQL: `alter table public.organizations add column onboarding_state jsonb not null default '{}'::jsonb;`
2. `alter table public.organizations add column onboarded_at timestamptz;`
3. Partial index: `create index organizations_pending_onboarding_idx on public.organizations (id) where onboarded_at is null;`
4. Aplicar migration via `mcp__plugin_supabase_supabase__apply_migration`
5. Regenerar types
6. Create Zod schema in `lib/onboarding/state-schema.ts` with `welcome`, `whatsapp`, `nuvemshop`, `ai`, `team` optional

#### Acceptance Criteria

```gherkin
Given migration 0008 aplicada
When `mcp__plugin_supabase_supabase__list_tables` em `organizations`
Then existe coluna `onboarding_state jsonb not null default '{}'`
And existe coluna `onboarded_at timestamptz null`
And existe índice `organizations_pending_onboarding_idx`
```

```gherkin
Given organização recém-criada
When SELECT onboarding_state FROM organizations WHERE id = $1
Then retorna `{}` (default)
And onboarded_at é NULL
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | db | Migration applies idempotent | run 2× without error |
| t2 | db | Default `'{}'` in existing rows | UPDATE without set, then SELECT |
| t3 | rls | Pre-existing RLS remains active | SELECT as user from another org → 0 rows |
| t4 | types | Regenerated TS types expose new fields | `import type { Database }` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_column
    id: "db.organizations.onboarding_state"
    schema: "jsonb default '{}'::jsonb"
  - type: db_column
    id: "db.organizations.onboarded_at"
    schema: "timestamptz null"
  - type: zod_schema
    id: "OnboardingStateSchema"
    file: "lib/onboarding/state-schema.ts"
```

#### Definition of Done
- [ ] Migration aplicada via Supabase MCP
- [ ] Types regenerated, typecheck passes
- [ ] Lint zero erros novos
- [ ] Commit `feat(EPIC-02): migration onboarding_state [wave 1]`

---

### S-02.02 — Layout `app/(onboarding)/layout.tsx` + stepper + skip-dev

**Points**: 3 | **Priority**: P0 | **Deps**: S-02.01 | **FR refs**: Jornada 4 §5 (stepper), Spec 09 (App Router patterns)

#### Contexto
Route group `(onboarding)` with its own layout (without shell app sidebar/topbar). Layout validates auth, reads `onboarding_state`, and displays `<OnboardingStepper>` at the top. In DEV, it shows a "Skip to end" button that calls a stub Server Action, completing all steps with safe defaults — productivity without a hack in prod.

#### Files to create
- `app/(onboarding)/layout.tsx` — Server Component, reads org + redirects if already onboarded
- `app/(onboarding)/_components/OnboardingStepper.tsx` — progress stepper 5 steps
- `app/(onboarding)/_components/SkipToEndButton.tsx` — only renders if `process.env.NODE_ENV !== 'production'`
- `app/(onboarding)/_actions/skip-to-end.ts` — Server Action DEV-only (early return em prod)
- `lib/onboarding/get-current-step.ts` — pure fn `(state) => 'welcome' | 'whatsapp' | ...`

#### Files to modify
- `middleware.ts` — if user logged in and `onboarded_at IS NULL`, redirect to `/onboarding/${getCurrentStep(state)}` (unless already at `/onboarding/*`)

#### Implementation steps (sequential)
1. Create `lib/onboarding/get-current-step.ts` with the rule: first incomplete step
2. Create layout that loads session `organization` + `onboarding_state`
3. Se `onboarded_at IS NOT NULL` → `redirect('/app/inbox')`
4. Renderizar `<OnboardingStepper current={...}>` + `{children}`
5. Render `<SkipToEndButton>` in bottom corner if DEV
6. Implement `skipToEnd` action: marks all steps as done with stubs + arrow `onboarded_at`
7. Update `middleware.ts` to redirect users with incomplete onboarding

#### Acceptance Criteria

```gherkin
Given user logado com onboarded_at NULL e onboarding_state vazio
When acessa "/app/inbox"
Then middleware redireciona pra "/onboarding/welcome"
```

```gherkin
Given NODE_ENV=development
When usuário visita "/onboarding/welcome"
Then botão "Skip to end (DEV)" está visível
```

```gherkin
Given NODE_ENV=production
When usuário visita "/onboarding/welcome"
Then botão "Skip to end (DEV)" NÃO está no DOM
```

```gherkin
Given onboarded_at preenchido
When user acessa "/onboarding/welcome"
Then redireciona pra "/app/inbox"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Stepper shows 5 steps with the correct current step | Playwright: `getByRole("list", { name: /onboarding steps/ })` |
| t2 | a11y | Stepper has aria-current="step" in current | ARIA inspection |
| t3 | router | Middleware redireciona pendente | Playwright: login + GET `/app/inbox` → 307 → `/onboarding/welcome` |
| t4 | env | Skip button gated by NODE_ENV | local prod build + inspect DOM |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "ui.<OnboardingStepper>"
    props: "{ current: 1|2|3|4|5 }"
  - type: pure_fn
    id: "lib.getCurrentOnboardingStep"
    signature: "(state: OnboardingState) => StepName"
  - type: route_group
    id: "(onboarding)"
```

#### Definition of Done
- [ ] Accessible stepper (axe-core without violations)
- [ ] Middleware redirect testado em Playwright
- [ ] Skip button missing in prod build
- [ ] Commit `feat(EPIC-02): onboarding layout + stepper [wave 2]`

---

### S-02.03 — Step 1 `/onboarding/welcome` (termos + timezone + display_name)

**Points**: 3 | **Priority**: P0 | **Deps**: S-02.02 | **FR refs**: Jornada 4 §5, Spec 01 §9.1

#### Contexto
First step of the wizard. Form with 3 fields: terms acceptance box, timezone select (default `America/Sao_Paulo`), input `display_name`. Submit calls Server Action `acceptTerms` which writes `onboarding_state.welcome = { accepted_at, timezone, display_name }` and updates `organizations.timezone` and `display_name`. Redirects to `/onboarding/connect-whatsapp`.

#### Files to create
- `app/(onboarding)/welcome/page.tsx` — Server Component pre-populates form
- `app/(onboarding)/welcome/_components/WelcomeForm.tsx` — Client Component (react-hook-form + zod)
- `app/(onboarding)/welcome/_actions/accept-terms.ts` — Server Action `acceptTerms`
- `lib/onboarding/timezones.ts` — IANA canonical list (BR focus)

#### Implementation steps (sequential)
1. Server Action `acceptTerms({ accepted, timezone, display_name })` validates with Zod
2. In transaction: `update organizations set timezone = $, display_name = $, onboarding_state = onboarding_state || jsonb_build_object('welcome', ...)`
3. Emit `event_log` `onboarding.welcome_completed`
4. `revalidatePath('/onboarding')` + redirect to next step
5. Form: mandatory checkbox, link to terms opens `/legal/terms` in a new tab

#### Acceptance Criteria

```gherkin
Given user em "/onboarding/welcome"
When marca termos, escolhe "America/Sao_Paulo", digita "Loja Teste" e submit
Then organizations.timezone = "America/Sao_Paulo"
And organizations.display_name = "Loja Teste"
And onboarding_state.welcome.accepted_at é timestamp recente
And é redirecionado pra "/onboarding/connect-whatsapp"
```

```gherkin
Given termos não marcados
When tenta submit
Then botão fica disabled
And nenhuma chamada de rede sai
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Form renderiza 3 campos | Playwright |
| t2 | api | acceptTerms writes state | DB query post-submit |
| t3 | rls | User cannot change another tenant's org | Server Action call with forged `organizationId` → fails |
| t4 | summarize | F5 after submit does not rewrite | re-render shows step 2 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "action.acceptTerms"
    signature: "(input: { timezone, display_name }) => { ok: true }"
    file: "app/(onboarding)/welcome/_actions/accept-terms.ts"
```

#### Definition of Done
- [ ] Form with client + server validation (Zod)
- [ ] Tests Playwright passam
- [ ] Commit `feat(EPIC-02): step welcome [wave 3]`

---

### S-02.04 — Step 2 `/onboarding/connect-whatsapp` (QR + polling WORKING)

**Points**: 5 | **Priority**: P0 | **Deps**: S-02.03 | **FR refs**: Spec 03 §5 QR connect flow

#### Contexto
Critical step. Creates `channel_sessions` via Server Action that calls canonical API `POST /api/wa/sessions` (Spec 03 §5.1). UI shows QR returned by WAHA, with auto-refresh every 30s, and polls (`useQuery` with `refetchInterval: 3000`) on `GET /api/wa/sessions/:id/status` until receiving `WORKING`. When WORKING, writes `onboarding_state.whatsapp = { session_id, phone_number, connected_at }` and redirects.

#### Files to create
- `app/(onboarding)/connect-whatsapp/page.tsx` — pre-create session if it doesn't already exist
- `app/(onboarding)/connect-whatsapp/_components/QRCodePanel.tsx` — Client, auto-refresh
- `app/(onboarding)/connect-whatsapp/_components/StatusPoller.tsx` — Client, useQuery
- `app/(onboarding)/connect-whatsapp/_actions/create-session.ts` — Server Action wrapper
- `app/(onboarding)/connect-whatsapp/_actions/finalize-whatsapp-step.ts` — sets state when WORKING
- `hooks/useChannelSessionStatus.ts` — TanStack Query hook

#### Implementation steps (sequential)
1. Server Action `createSession` internally calls lib WAHA (same as Spec 03 §5.1) — reuse, don't duplicate
2. Page renderiza QR + countdown + spinner "Aguardando scan"
3. Hook `useChannelSessionStatus(sessionId)` polla `GET /api/wa/sessions/:id/status` 3s
4. When status === 'WORKING' → call `finalizeWhatsappStep({ session_id })` → write state + redirect
5. QR expires every 30s → refetch via Server Action `refreshQr({ sessionId })`
6. Error `FAILED` → toast error + "Recreate session" button

#### Acceptance Criteria

```gherkin
Given user em "/onboarding/connect-whatsapp" sem sessão prévia
When página carrega
Then channel_sessions row é criada com status "STARTING"
And QR aparece em <5s
```

```gherkin
Given QR exibido
When webhook WAHA dispara session.status=WORKING
Then status muda pra "Conectado +5511999..."
And onboarding_state.whatsapp.connected_at é setado
And redireciona pra "/onboarding/connect-nuvemshop"
```

```gherkin
Given QR aberto há 31s
When countdown chega 0
Then refresh do QR sem reload da página
```

```gherkin
Given session FAILED
When user clica "Recriar"
Then nova channel_sessions row é criada
And status volta a STARTING
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | QR renderiza | Playwright `getByAltText(/QR Code/)` |
| t2 | api | Polling runs every 3s | network tab Playwright |
| t3 | flow | Mock webhook WORKING → redirect | injetar update direto no DB + esperar redirect |
| t4 | summarize | F5 does not create duplicate session | DB counts only 1 row STARTING |
| t5 | error | FAILED shows retry | mock error WAHA |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "hook.useChannelSessionStatus"
    signature: "(sessionId: string) => { status, qr, isLoading }"
  - type: server_action
    id: "action.createOnboardingSession"
  - type: state_key
    id: "onboarding_state.whatsapp"
    schema: "{ session_id, phone_number, connected_at }"
```

#### Decisions to record
- Polling 3s on onboarding (not realtime yet, simplicity) — refactor to realtime if EPIC-03 is already ready

#### Definition of Done
- [ ] Mock E2E with simulated WORKING passes
- [ ] No regression in Spec 03 (channel_sessions canon intact)
- [ ] Commit `feat(EPIC-02): step connect-whatsapp [wave 4]`

---

### S-02.05 — Step 3 `/onboarding/connect-nuvemshop` (OAuth via Server Action)

**Points**: 4 | **Priority**: P0 | **Deps**: S-02.04 | **FR refs**: Spec 06 §4 (R-05 reconciliation)

#### Contexto
Step uses the canonical contract R-05: Server Action `connectNuvemshop` (Spec 06 §4.2) which internally does `redirect()` to Nuvemshop authorize URL. Callback `GET /api/v1/integrations/nuvemshop/callback` (already existing in Spec 06 §4.3) now also updates `onboarding_state.nuvemshop = { store_id, connected_at }` when the `state` token contains flag `from_onboarding`. In case of return with `?status=success`, page shows banner + auto-advance.

#### Files to create
- `app/(onboarding)/connect-nuvemshop/page.tsx` — "Connect store" button + return handler
- `app/(onboarding)/connect-nuvemshop/_components/NuvemshopConnectButton.tsx` — Client, calls Server Action
- `app/(onboarding)/connect-nuvemshop/_components/PostConnectBanner.tsx` — displays post-callback status

#### Files to modify
- `lib/oauth/state.ts` — add optional `from_onboarding: boolean` field in payload
- `app/api/v1/integrations/nuvemshop/callback/route.ts` — if `from_onboarding`, append to `onboarding_state.nuvemshop` and redirect to `/onboarding/connect-nuvemshop?status=success` (instead of `/app/integrations/nuvemshop`)

#### Implementation steps (sequential)
1. Button calls `connectNuvemshop({ from_onboarding: true })` (extend existing subscription)
2. Server Action embute flag no `state` JWT
3. Callback detects flag and routes destination + writes state
4. Page reads searchParams and displays success/error banner
5. On success, auto-advances in 2s to `/onboarding/setup-ai` (with "Continue now" button)
6. On error, show actionable message + "Try again" button

#### Acceptance Criteria

```gherkin
Given user em step 3
When clica "Conectar loja"
Then é redirecionado pra Nuvemshop authorize URL com state contendo from_onboarding=true
```

```gherkin
Given user retorna do Nuvemshop com code+state válidos
When callback processa
Then nuvemshop_integrations row é criada (Spec 06)
And onboarding_state.nuvemshop.connected_at é setado
And redireciona pra "/onboarding/connect-nuvemshop?status=success"
```

```gherkin
Given retorno com erro (state inválido ou code expirado)
When callback processa
Then redireciona pra "/onboarding/connect-nuvemshop?status=error&reason=..."
And UI mostra erro + botão retry
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | flow | OAuth flow completo (sandbox Nuvemshop) | Playwright manual |
| t2 | unit | state JWT carrega from_onboarding | unit test |
| t3 | reconciliation | R-05 does not break `/app/integrations/nuvemshop` legacy flow | route /app continues to work |
| t4 | error | state expired → actionable error | clock skew |

#### Architecture contracts emitted

```yaml
exposes:
  - type: state_key
    id: "onboarding_state.nuvemshop"
    schema: "{ store_id, connected_at }"
consumes:
  - type: server_action
    id: "action.connectNuvemshop"
    origin: "Spec 06 §4.2 (R-05)"
```

#### Definition of Done
- [ ] R-05 reconciliation respected (do not duplicate Server Action)
- [ ] Backwards compatible callback with `/app/integrations/nuvemshop` flow
- [ ] Commit `feat(EPIC-02): step connect-nuvemshop [wave 5]`

---

### S-02.06 — Step 4 `/onboarding/setup-ai` (template + default ai_agent)

**Points**: 3 | **Priority**: P0 | **Deps**: S-02.05 | **FR refs**: Spec 05 §3.1 (`ai_agents`), Jornada 4 §12

#### Contexto
First create `ai_agents` tenant row with `is_default = true`. User chooses between 2-3 prompt templates (e.g. "Standard e-commerce service", "Technical support", "Consultative sales") and the agent is created with the `system_prompt` + `config` defaults from Spec 05. Trigger `fn_ai_agents_enforce_single_default` guarantees uniqueness.

#### Files to create
- `app/(onboarding)/setup-ai/page.tsx` — lista templates
- `app/(onboarding)/setup-ai/_components/PromptTemplateSelector.tsx` — radio cards
- `app/(onboarding)/setup-ai/_actions/create-default-agent.ts` — Server Action
- `app/(onboarding)/setup-ai/_actions/set-active-agent.ts` — Server Action `setActiveAgent`
- `lib/ai/prompt-templates.ts` — canonical template library

#### Implementation steps (sequential)
1. `prompt-templates.ts` exporta array `[{ id, name, description, system_prompt }]`
2. Page renderiza radios + preview do prompt selecionado
3. Server Action `createDefaultAgent({ template_id })` does INSERT in `ai_agents` with `is_default=true`, `is_active=true`, `name='Agente Principal'`, `system_prompt` from the template, `config` default from Spec 05
4. `setActiveAgent(agentId)` UPDATE with `is_default=true` (trigger guarantees uniqueness)
5. Write `onboarding_state.ai = { agent_id, template_id, configured_at }`
6. Redirect to `/onboarding/invite-team`

#### Acceptance Criteria

```gherkin
Given user em step 4
When seleciona template "Atendimento e-commerce padrão" e clica "Criar agente"
Then ai_agents row é criada com is_default=true
And system_prompt vem do template
And config tem rag_top_k=5, temperature=0.3 (defaults Spec 05)
```

```gherkin
Given já existe agente default no org
When createDefaultAgent é chamado novamente (ex: F5 + retry)
Then trigger fn_ai_agents_enforce_single_default mantém apenas 1 default
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 3 templates renderizam | Playwright |
| t2 | db | Agent created with Spec 05 defaults | SELECT post-submit |
| t3 | rls | User from another org does not see | RLS test |
| t4 | trigger | Single-default guaranteed | INSERT manual from 2nd default → SELECT shows only 1 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "action.createDefaultAgent"
  - type: server_action
    id: "action.setActiveAgent"
    signature: "(agentId: string) => { ok }"
  - type: lib
    id: "lib.ai.prompt-templates"
  - type: state_key
    id: "onboarding_state.ai"
```

#### Definition of Done
- [ ] Spec 05 §3.1 defaults beat 1:1 with saved config
- [ ] Commit `feat(EPIC-02): step setup-ai [wave 6]`

---

### S-02.07 — Step 5 `/onboarding/invite-team` (multi-invite)

**Points**: 4 | **Priority**: P0 | **Deps**: S-02.06 | **FR refs**: Jornada 4 §15-16, Spec 01 (invites)

#### Contexto
Form repeater to invite 1+ members (email + role: `agent` | `manager`). Server Action `inviteMember` creates `organization_invites` row + sends email with signed link (TTL 24h). Validations: single email per pending org, valid role, minimum 0 (skippable) maximum 10 on this screen. Skip allowed (comes out as `team.skipped: true`).

#### Files to create
- `app/(onboarding)/invite-team/page.tsx`
- `app/(onboarding)/invite-team/_components/InviteForm.tsx` — useFieldArray
- `app/(onboarding)/invite-team/_components/InviteList.tsx` — pendentes
- `app/(onboarding)/invite-team/_actions/invite-member.ts` — Server Action `inviteMember`
- `app/(onboarding)/invite-team/_actions/finalize-team-step.ts` — marca step done
- `lib/email/templates/team-invite.tsx` — React Email template
- `lib/email/send-invite.ts` — wrapper Resend

#### Implementation steps (sequential)
1. Form with `useFieldArray` (1+ rows {email, role})
2. Submit calls `inviteMember(email, role)` in a loop (with idempotency: skip if invite pending for the same email)
3. Each invitation generates a JWT token with TTL 24h and sends an email via Resend
4. UI shows pending list with "sent" / "error" badge
5. "Skip" and "Finish" buttons → `finalizeTeamStep({ skipped: bool })`
6. Grava `onboarding_state.team = { invited_count, skipped, finished_at }`
7. Redirect to `/onboarding/done`

#### Acceptance Criteria

```gherkin
Given user em step 5
When digita 2 emails (atendente1@x.com agent, gerente@x.com manager) e submit
Then 2 organization_invites rows são criadas
And 2 emails são enviados via Resend
And toast "2 convites enviados"
```

```gherkin
Given user clica "Pular"
When confirma
Then onboarding_state.team.skipped = true
And redireciona pra /onboarding/done
```

```gherkin
Given email já tem invite pendente
When tenta convidar de novo
Then mostra erro inline "Convite já enviado" e não duplica
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Add/remove form rows | Playwright |
| t2 | api | inviteMember is idempotent | call 2× with the same email |
| t3 | email | Resend receives the correct payload | mock Resend |
| t4 | rls | User from another org does not invite | Server Action with forged orgId fails |

#### Architecture contracts emitted

```yaml
exposes:
  - type: server_action
    id: "action.inviteMember"
    signature: "(email: string, role: 'agent'|'manager') => { invite_id }"
  - type: state_key
    id: "onboarding_state.team"
```

#### Definition of Done
- [ ] Email template renderiza (preview Playwright)
- [ ] Idempotency testada
- [ ] Commit `feat(EPIC-02): step invite-team [wave 7]`

---

### S-02.08 — `/onboarding/done` + completion

**Points**: 2 | **Priority**: P0 | **Deps**: S-02.07 | **FR refs**: Jornada 4 §17-18

#### Contexto
Celebration page. Shows checklist with everything completed, CTA "Go to Inbox". On the mount, Server Action `finalizeOnboarding` sets `organizations.onboarded_at = now()` and issues `event_log` `tenant.onboarded`. Automatic redirect in 3s or via click. Optional confetti via `canvas-confetti`.

#### Files to create
- `app/(onboarding)/done/page.tsx`
- `app/(onboarding)/done/_components/OnboardingDone.tsx` — celebration UI + auto-redirect
- `app/(onboarding)/done/_actions/finalize-onboarding.ts` — Server Action

#### Implementation steps (sequential)
1. Page Server Component checks that all previous steps are complete (else → redirect pro pending)
2. Render `<OnboardingDone>` with a green 5/5 checklist
3. Client Component, on mount, calls `finalizeOnboarding()`
4. Server Action: `update organizations set onboarded_at = now() where id = $`, `insert into event_log (...) values ('tenant.onboarded', ...)`
5. On success, schedule redirect 3s to `/app/inbox` (or immediately on CTA click)
6. Confetti fires 1× on mount (not on reload)

#### Acceptance Criteria

```gherkin
Given todos os steps anteriores completos
When user acessa /onboarding/done
Then organizations.onboarded_at é setado pra now()
And event_log tem row `tenant.onboarded`
And user vê checklist 5/5 verde
And é redirecionado pra /app/inbox em ≤3s
```

```gherkin
Given step anterior incompleto (ex: team faltando)
When user força URL /onboarding/done
Then é redirecionado pro step pendente
And onboarded_at NÃO é setado
```

```gherkin
Given onboarded_at já preenchido
When user revisita /onboarding/done
Then redireciona pra /app/inbox imediato (sem re-emitir evento)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Checklist 5/5 + CTA | Playwright |
| t2 | api | onboarded_at set | DB post-mount |
| t3 | event | event_log has `tenant.onboarded` 1× | SELECT count |
| t4 | guard | Direct URL with an incomplete step redirects | Playwright direct navigation |
| t5 | idempotency | Re-visit does not duplicate event | SELECT count = 1 |

#### Architecture contracts emitted

```yaml
exposes:
  - type: domain_event
    id: "event.tenant.onboarded"
    payload: "{ organization_id, completed_at }"
  - type: server_action
    id: "action.finalizeOnboarding"
```

#### Definition of Done
- [ ] Auto-redirect 3s funciona
- [ ] Idempotency: re-visit does not duplicate event
- [ ] Confetti respeita `prefers-reduced-motion`
- [ ] Commit `feat(EPIC-02): step done + finalize [wave 8]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| UI rendering (5 steps + done + layout) | 7 | S-02.02..S-02.08 |
| Server Actions (acceptTerms, createSession, connectNuvemshop, createDefaultAgent, setActiveAgent, inviteMember, finalizeOnboarding) | 7 | ditto |
| RLS isolation (cross-tenant at each step) | 5 | ditto |
| Resume / drop-off (F5 in each step preserves state) | 5 | ditto |
| OAuth flow Nuvemshop (R-05) | 1 | S-02.05 |
| QR polling → WORKING | 1 | S-02.04 |
| Migration 0008 sanity | 1 | S-02.01 |
| **Total** | **27** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Drop-off on QR (WhatsApp does not connect) | High | Auto-refresh QR + "Recreate session" button + clear message |
| OAuth Nuvemshop intermittent fault | Average | Retry button + actionable error + `state` JWT log in Sentry |
| User skips step via forged URL | Average | Layout validates `getCurrentStep(state)` and redirects |
| State jsonb grows without schema | Average | Zod scheme `OnboardingStateSchema` enforce server-side |
| R-05 reconnection flow regresses | High | Tests ensure that callback still meets `/app/integrations/nuvemshop` legacy |
| Email invite to stop (Resend down) | Low | Failure does not block step (UI shows retry) + invite can be resent in EPIC-09 |

## 8. New architectural decisions this epic introduces

- **ADR-09 (proposed)**: `onboarding_state jsonb` is canon for multi-step wizards (do not create separate tables for each future wizard)
- **ADR-10 (proposed)**: Onboarding canonical Server Actions are in `app/(onboarding)/<step>/_actions/` (placed with the UI), not in global `app/_actions` — co-location is the rule
- **ADR-11 (proposto)**: Skip-to-end DEV-only via `process.env.NODE_ENV` check + early-return server-side (defesa em profundidade contra bundling acidental)
- **R-05 hardened**: `connectNuvemshop` Server Action is the only UI path; `GET /connect` is server-to-server fallback

## 9. Anexos

- Screen flow refs: `docs/design-system/screen-flow/02-journeys.md` Jornada 4
- Specs refs: 01 §9, 03 §5, 05 §3.1, 06 §4 (R-05)
- Reconciliation log: R-03 (channel_sessions), R-05 (connectNuvemshop Server Action)
- Template: `docs/stories/epics/TEMPLATE.md`
