---
epic_id: EPIC-00-foundation
epic_name: Foundation & Tooling
priority: P0
estimated_waves: 8
estimated_total_points: 21
depends_on: []
exposes_contracts:
  - "infra.tanstack-query — QueryClientProvider configured in the root layout with canonical defaults + DevTools in dev"
  - "lib.phosphor — `@phosphor-icons/react` installed + canonical per-feature icon map in `lib/ui/icons.ts`"
  - "lib.api.client — `apiClient` with automatic idempotency-key, X-Request-Id, exponential retry for 429/503, typed `ApiError`"
  - "hook.useRealtimeChannel — primitive with mandatory cleanup + status (`subscribed | channel_error | timed_out | closed`)"
  - "lib.toast + ApiErrorToast — sonner wired globally + `showApiError(err)` mapping `error.code` according to Spec 09 §8"
  - "ui.ThemeToggle — componente wired ao theme provider, atalho `Cmd+Shift+L`"
  - "infra.test-runner — Playwright configured with a `/` 200 smoke test + Vitest configured with a `cn()` unit test"
  - "lib.schemas — registry `lib/schemas/index.ts` + helper `validateRequest<T>(schema, request)`"
status: completed
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-00 — Foundation & Tooling

> **For epic-executor**: read this entire file before any wave. The stories are in order of dependency. Each story = 1 wave. Don't skip orders even if they seem independent — `Deps:` is the law. This is the **epic 0** of MVP-B: everything that comes after consumes contracts from here. Err foundation = snowball bug in the following 12 epics.

## 1. Objetivo

Establish the shared technical foundation (cache layer, HTTP client, realtime primitive, toast, icons, theme toggle, test infra, schemas registry) **before** any operational or auth screen. In the end, any subsequent feature can code UI without reimplementing cross-cutting concerns. Realizes ADR-01, ADR-04, ADR-05, ADR-12 of Spec 09 §12.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] `QueryClientProvider` mounted on `app/layout.tsx` with canonical defaults (staleTime 30s, custom retry) and DevTools visible on `NODE_ENV=development`
- [ ] `@phosphor-icons/react` installed; `lib/ui/icons.ts` exports canonical map (≥20 icons named per feature: inbox, kanban, contacts, ai, settings, etc.)
- [ ] `lib/api/client.ts` exposes `apiClient.{get,post,patch,delete}`, injecting `Idempotency-Key` for mutations, `X-Request-Id`, exponential retry for 429/503 and throwing typed `ApiError`
- [ ] `hooks/realtime/useRealtimeChannel.ts` is a working primitive with guaranteed cleanup on unmount + reports `status`
- [ ] `<Toaster />` (sonner) montado global; `components/feedback/ApiErrorToast.tsx` exporta `showApiError(err)` mapeando ≥10 codes da matriz Spec 09 §8
- [ ] `<ThemeToggle>` (Phosphor `Sun`/`Moon`) wired ao theme provider existente; atalho `Cmd+Shift+L` cicla `light → dark → system`
- [ ] `playwright.config.ts` + smoke test `tests/e2e/smoke.spec.ts` (visit `/` → 200 + no console errors) passing via `pnpm test:e2e`
- [ ] `vitest.config.ts` + unit test `lib/utils.test.ts` cobrindo `cn()` passando via `pnpm test:unit`
- [ ] `lib/schemas/index.ts` exports convention to register schemas + helper `validateRequest<T>(schema, request): Promise<T>` (launches `ApiError 422 validation_error` on failure)
- [ ] `pnpm typecheck` zerado, `pnpm lint` zerado
- [ ] Without `console.log` in merged code
- [ ] Architecture contracts deste epic registrados em `.epic-executor/EPIC-00-foundation-state.yaml`

## 3. Prerequisites

- Repo Next.js 15 App Router already scaffolded (see CLAUDE.md "How to run local")
- `pnpm install` ran without error
- `.env.local` configured with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (even though we don't use auth yet, supabase client is imported by `useRealtimeChannel`)
- Theme provider (next-themes or equivalent) already exists — confirm before S-00.06
- Dev server running on `localhost:3001`
- Playwright MCP connected for wave QA
- Migrations 0001–0007 applied (does not block this epic, but smoke test should not break by DB)

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

(none — this is epic 0)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| (n/a) | | | |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `infra.tanstack-query` | provider | S-00.01 | `<Providers>` em `app/layout.tsx` envolvendo `<QueryClientProvider>` + DevTools dev-only. Defaults: `staleTime: 30_000`, `gcTime: 5*60_000`, `retry: (count, err) => err instanceof ApiError && [429,503].includes(err.status) ? count<2 : false`, `refetchOnWindowFocus: false` |
| `lib.phosphor` | lib | S-00.02 | Import via `import { Inbox, Kanban, ... } from '@/lib/ui/icons'` (not direct from `@phosphor-icons/react`) — central re-export allows future swap |
| `lib.api.client` | lib | S-00.03 | `apiClient` exported from `lib/api/client.ts`. Types `ApiSuccess<T>`, `ApiErrorBody`, `ApiError` in `lib/api/types.ts`. Behavior according to Spec 09 §4.2 |
| `lib.api.ApiError` | type | S-00.03 | Class for `instanceof` in error handlers (mutations, error boundaries) |
| `hook.useRealtimeChannel` | react_hook | S-00.04 | Signature: `(opts: { name, table?, filter?, event?, broadcast?, onChange }) => { status }` — automatic cleanup on unmount via `useEffect` return |
| `lib.toast` | lib | S-00.05 | `<Toaster />` montado em `app/layout.tsx`; helper `showApiError(err)` em `components/feedback/ApiErrorToast.tsx` |
| `ui.ApiErrorToast` | react_component | S-00.05 | Function `showApiError(err: unknown)` (not JSX component, but registered as UI feedback contract) |
| `ui.ThemeToggle` | react_component | S-00.06 | `<ThemeToggle />` em `components/theme/theme-toggle.tsx`; usado em `<TopBar>` em EPIC-01 |
| `infra.test-runner` | infra | S-00.07 | `pnpm test:e2e` (Playwright) e `pnpm test:unit` (Vitest) configurados; epics seguintes adicionam specs |
| `lib.schemas.registry` | lib | S-00.08 | `lib/schemas/index.ts` re-exports per-entity schemas as added; convention: 1 file per entity in `lib/schemas/<entity>.ts` |
| `lib.schemas.validateRequest` | lib | S-00.08 | `validateRequest<T>(schema: ZodSchema<T>, req: Request): Promise<T>` — used throughout `route.ts` no boundary (ADR-03) |

## 5. Stories (in order of dependence)

> Each story below becomes ONE wave of the epic-executor. Wave 1 = S-00.01; wave 8 = S-00.08. Internal deps respected by order.

---

### S-00.01 — Setup TanStack Query (provider + DevTools + defaults)

**Points**: 2 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 09 §12 ADR-01, §13 Tier 0

#### Contexto

TanStack Query is the **single** cache layer of the app (ADR-01). Every data query — REST via `apiClient` or RSC initial + hydrate — goes through here. Future realtime patches (`qc.setQueryData`) depend on `QueryClient` being accessible. This is the first thing because every subsequent hook will consume it.

#### Files to create

- `lib/query/client.ts` — factory `makeQueryClient()` with canonical defaults
- `app/providers.tsx` — Client Component `<Providers>` mounting `<QueryClientProvider>` + `<ReactQueryDevtools>` (dev only)

#### Files to modify

- `app/layout.tsx` — wrap `{children}` in `<Providers>` (possibly already exists a simple provider; integrate)
- `package.json` — add `@tanstack/react-query` and `@tanstack/react-query-devtools` if not present
- `.env.example` — no change (TanStack doesn't ask for env)

#### Implementation steps (sequential)

1. `pnpm add @tanstack/react-query @tanstack/react-query-devtools`
2. Create `lib/query/client.ts` with `makeQueryClient()` returning `new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 5*60_000, refetchOnWindowFocus: false, retry: (count, err) => err instanceof ApiError && [429,503].includes(err.status) ? count < 2 : false }, mutations: { retry: false } } })`. Note: `ApiError` does not yet exist in S-00.01 — use pure `retry: false` in this wave; set to S-00.03
3. Create `app/providers.tsx` (`'use client'`) with a singleton via `useState(() => makeQueryClient())` (per-request on the server, persistent on the client)
4. In `app/layout.tsx`, import `<Providers>` and wrap `{children}`
5. Mount `<ReactQueryDevtools initialIsOpen={false} />` inside `<Providers>` only if `process.env.NODE_ENV === 'development'`

#### Acceptance Criteria (testable)

```gherkin
Given o dev server rodando em localhost:3001
When eu visito /
Then o React Query DevTools aparece como floating button no canto inferior
And clicando abre o painel sem erros
```

```gherkin
Given uma página qualquer renderizando um componente cliente
When o componente faz `const qc = useQueryClient()`
Then qc não é undefined
And tipo `QueryClient`
```

```gherkin
Given build de produção (NODE_ENV=production)
When eu visito a página
Then ReactQueryDevtools NÃO aparece no DOM
```

```gherkin
Given uma query com staleTime default
When o componente desmonta e remonta dentro de 30s
Then não há refetch (cache hit)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | DevTools button visible in dev | Playwright in `localhost:3001`, getByRole/locator in floating button |
| t2 | ui | DevTools missing in prod build | `pnpm build && pnpm start`, navigates `/`, locator cannot find DevTools |
| t3 | unit | `makeQueryClient()` returns the correct defaults | Vitest: create client, inspect `getDefaultOptions().queries.staleTime === 30000` |
| t4 | typecheck | `pnpm typecheck` zero erros novos | CI |

#### Architecture contracts emitted

```yaml
exposes:
  - type: provider
    id: "infra.tanstack-query"
    file: "app/providers.tsx"
    defaults:
      staleTime: 30000
      gcTime: 300000
      refetchOnWindowFocus: false
      retry: "false (S-00.01); refinado em S-00.03 com ApiError-aware policy"
  - type: lib
    id: "lib.query.makeQueryClient"
    signature: "() => QueryClient"
    file: "lib/query/client.ts"
```

#### Decisions to record

- **TanStack Query is the only cache layer.** Do not introduce SWR, Apollo, or Zustand with caching. (ADR-01)
- **QueryClient via factory + `useState` on Providers** (not module-level singleton) — avoids sharing cache between requests in the SSR.

#### Definition of Done

- [ ] All ACs pass Playwright
- [ ] `pnpm typecheck` zero erros novos
- [ ] `pnpm lint` zero erros novos
- [ ] No warnings in the browser console in dev
- [ ] Commit `feat(EPIC-00): setup tanstack query provider [wave 1]`
- [ ] Architecture contracts registrados no state file
- [ ] Does not introduce regression (n/a — first wave)

---

### S-00.02 — Phosphor Icons + canonical map

**Points**: 1 | **Priority**: P0 | **Deps**: S-00.01 | **FR refs**: Spec 09 §12 ADR-05, Design System §06

#### Contexto

ADR-05 locked Phosphor as the **only** icon pack. Central re-export in `lib/ui/icons.ts` allows (a) future swap without big-bang refactor, (b) custom lint prevents direct import of `@phosphor-icons/react` in features. Canonical map by feature avoids "which icon do I use for inbox?" become bikeshed.

#### Files to create

- `lib/ui/icons.ts` — typed re-export of the app's canonical icons
- `docs/design-system/icons-canonical.md` — *(optional, just list the table; if it already exists in 06-components.md just point it out)*

#### Files to modify

- `package.json` — add `@phosphor-icons/react`
- `.eslintrc.json` (or `eslint.config.mjs`) — *(stretch; if unfeasible in this wave, leave in backlog)* rule `no-restricted-imports` prohibiting `@phosphor-icons/react` directly outside of `lib/ui/icons.ts`

#### Implementation steps (sequential)

1. `pnpm add @phosphor-icons/react`
2. Create `lib/ui/icons.ts` by exporting ≥20 icons covering: navigation (Inbox, Kanban, Users, Storefront, Robot, ShieldCheck, Gear), actions (PaperPlaneTilt, Check, Checks, X, Plus, Trash, PencilSimple, MagnifyingGlass), feedback (CheckCircle, WarningOctagon, Info, CircleNotch), theme (Sun, Moon, MonitorPlay), conversation (ChatCircle, Phone, Paperclip), status (DotsThree, CaretDown, ArrowRight). Each export uses the Phosphor canonical name.
3. Smoke quick test: import 1 icon on an existing page (ex: home `app/page.tsx` if applicable) and check render
4. Add rule ESLint `no-restricted-imports` if config allows; otherwise create a follow-up issue

#### Acceptance Criteria

```gherkin
Given lib/ui/icons.ts existe
When um arquivo TS importa { Inbox } de '@/lib/ui/icons'
Then typecheck passa
And o ícone renderiza no DOM como SVG
```

```gherkin
Given a regra ESLint configurada
When um arquivo importa direto de '@phosphor-icons/react'
Then `pnpm lint` reporta erro `no-restricted-imports`
```

```gherkin
Given um ícone canônico
When inspeciono `props` aceitas
Then aceita `size`, `weight`, `color`, `aria-hidden` (passthrough nativo do Phosphor)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Re-export exposes ≥20 named icons | Vitest snapshot: `Object.keys(icons).length >= 20` |
| t2 | ui | Icon renders as SVG | Playwright: navigates to test page, locator `svg` |
| t3 | lint | Lint blocks direct imports | Create a dummy file importing `@phosphor-icons/react`, run `pnpm lint`, expect an error |

#### Architecture contracts emitted

```yaml
exposes:
  - type: lib
    id: "lib.phosphor"
    file: "lib/ui/icons.ts"
    convention: "Toda feature importa de @/lib/ui/icons. Lint barra @phosphor-icons/react direto."
    icons:
      navigation: [Inbox, Kanban, Users, Storefront, Robot, ShieldCheck, Gear]
      actions: [PaperPlaneTilt, Check, Checks, X, Plus, Trash, PencilSimple, MagnifyingGlass]
      feedback: [CheckCircle, WarningOctagon, Info, CircleNotch]
      theme: [Sun, Moon, MonitorPlay]
      conversation: [ChatCircle, Phone, Paperclip]
      misc: [DotsThree, CaretDown, ArrowRight]
```

#### Decisions to record

- **Phosphor weight default = `regular`.** For highlighted actions (primary buttons), use `bold` explicitly.
- **Icons ALWAYS with `aria-hidden` when accompanied by label text** (accessibility)

#### Definition of Done

- [ ] All ACs pass
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] Commit `feat(EPIC-00): wire phosphor icons + canonical map [wave 2]`
- [ ] Contracts registrados
- [ ] Regression suite (S-00.01) still passes

---

### S-00.03 — HTTP client wrapper `lib/api/client.ts`

**Points**: 5 | **Priority**: P0 | **Deps**: S-00.01 | **FR refs**: Spec 09 §4 (completo), §12 ADR-12

#### Contexto

Unique wrapper that replaces direct `fetch`. Injects automatic `Idempotency-Key` in POST/PATCH/DELETE (ADR-12), `X-Request-Id` in every request (correlates with audit log), exponential retry for 429/503 with `Retry-After` honoring, and maps error responses to `ApiError` typed. Cookies via `credentials: 'same-origin'`. Supports optional Zod schema for runtime validation at the boundary.

After this wave, the `QueryClient` (S-00.01) retry policy can be refined to use `err instanceof ApiError && [429,503].includes(err.status)`.

#### Files to create

- `lib/api/types.ts` — `ApiSuccess<T>`, `ApiErrorBody`, classe `ApiError`
- `lib/api/client.ts` — `apiClient.{get,post,patch,delete}` + internal function `request<T>`
- `lib/api/client.test.ts` — Vitest covering: idempotency-key auto, X-Request-Id, retry 429 with Retry-After, retry 503 with exponential backoff, throw ApiError on 4xx/5xx, no-retry on 500, optional schema parse, 10s default timeout

#### Files to modify

- `lib/query/client.ts` — refine `retry` to use `ApiError`-aware policy (now possible)
- `package.json` — add `uuid` and `@types/uuid` (no peers; or use `crypto.randomUUID()` if Node ≥19 — prefer `crypto.randomUUID()` to avoid an extra dependency)
- `.env.example` — no change

#### Implementation steps (sequential)

1. Create `lib/api/types.ts` exactly according to Spec 09 §4.1 (copy literal — it is a public contract)
2. Create `lib/api/client.ts` according to Spec 09 §4.2 with 1 adjustment: use `crypto.randomUUID()` instead of `uuid()` (Node 20+ has native; avoid dep)
3. Add export `apiClient` with 4 methods
4. Refinar `lib/query/client.ts`: importar `ApiError` e atualizar `retry: (count, err) => err instanceof ApiError && [429,503].includes(err.status) ? count < 2 : false`
5. Escrever `lib/api/client.test.ts` mockando `fetch` (via `vi.stubGlobal('fetch', ...)`) cobrindo todos os comportamentos
6. Document in comment file header: "Every HTTP call from the frontend goes through here. Do not use direct fetch. See Spec 09 §4."

#### Acceptance Criteria

```gherkin
Given o cliente faz `apiClient.post('/api/v1/foo', { x: 1 })`
When inspeciono headers da request
Then `Idempotency-Key` é UUID v4
And `X-Request-Id` é UUID v4
And `Content-Type` é `application/json`
And `credentials` é `same-origin`
```

```gherkin
Given o servidor responde 429 com `Retry-After: 2`
When apiClient.get faz a chamada
Then aguarda 2000ms
And refaz a request (attempt 2)
And se 429 de novo, aguarda backoff exponencial (200, 400, 800 + jitter)
And após maxAttempts (3), throw ApiError(429, 'rate_limited', ...)
```

```gherkin
Given o servidor responde 422 com `{ error: { code: 'validation_error', message: '...', details: {...}, request_id: 'abc' } }`
When apiClient.post processa a response
Then throw new ApiError(422, 'validation_error', details, 'abc', message)
And NÃO retenta
```

```gherkin
Given um schema Zod passado em opts.schema
When a response é 200 mas o body não casa com o schema
Then o ZodError propaga (não é convertido em ApiError; é programmer error)
```

```gherkin
Given idempotencyKey custom passado em opts
When mutation é feita
Then o header Idempotency-Key usa o valor custom (não auto-uuid)
```

```gherkin
Given timeoutMs default 10000
When fetch demora mais que 10s
Then AbortController dispara
And a Promise rejeita com erro de abort
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Idempotency-Key auto in POST/PATCH/DELETE, missing in GET | Vitest mock fetch, inspect headers in each method |
| t2 | unit | X-Request-Id presente sempre | idem |
| t3 | unit | Retry 429 with Retry-After | mock fetch returning 429 then 200 |
| t4 | unit | Retry 503 with exponential backoff | mock fetch returning 503 503 200 |
| t5 | unit | No retry at 500 | mock fetch 500, expect immediate throw |
| t6 | unit | Typed ApiError with status, code, details, requestId | inspect instance |
| t7 | unit | Parse Zod Schema | mock 200 with valid body + invalid body |
| t8 | unit | Timeout aborts after 10s | use fake timers Vitest |
| t9 | typecheck | Generics propagate | `apiClient.post<{id:string}>` returns `Promise<{id:string}>` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: lib
    id: "lib.api.client"
    file: "lib/api/client.ts"
    api:
      get: "<T>(path, opts?) => Promise<T>"
      post: "<T>(path, body, opts?) => Promise<T>"
      patch: "<T>(path, body, opts?) => Promise<T>"
      delete: "<T>(path, opts?) => Promise<T>"
    behavior:
      idempotency_key: "auto-uuid em mutations; override via opts.idempotencyKey"
      x_request_id: "auto-uuid em toda request"
      retry: "exponencial 200/400/800ms + jitter pra 429 e 503; honra Retry-After se >0; max 3 attempts"
      timeout: "10000ms default; override via opts.timeoutMs"
      credentials: "same-origin (cookies vão automaticamente)"
      schema: "Zod opcional via opts.schema"
  - type: type
    id: "lib.api.ApiError"
    file: "lib/api/types.ts"
    fields: "status, code, details?, requestId, message"
  - type: type
    id: "lib.api.ApiSuccess"
    file: "lib/api/types.ts"
    shape: "{ data: T, meta?: { cursor?, has_more?, total?, request_id } }"
```

#### Decisions to record

- **`crypto.randomUUID()` em vez de `uuid` package** — Node 20+ nativo, zero dep
- **No retry on 500/502/504** — idempotence is a server-side responsibility, but retry of 500 can double side-effect if transaction partially passed (Spec 09 §4.4)
- **`credentials: 'same-origin'`** (not `include`) — frontend and backend are same-origin; `include` would expose cross-origin unnecessarily

#### Definition of Done

- [ ] ACs passam (unit tests + smoke manual via DevTools)
- [ ] Coverage of `client.ts` ≥85%
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] `pnpm test:unit` verde
- [ ] Commit `feat(EPIC-00): http client wrapper with idempotency + retry [wave 3]`
- [ ] Contracts registrados
- [ ] Regression S-00.01, S-00.02 passes

---

### S-00.04 — `useRealtimeChannel` primitivo

**Points**: 3 | **Priority**: P0 | **Deps**: S-00.01 | **FR refs**: Spec 09 §6 (completo), §12 ADR-04, ADR-11

#### Contexto

Unique primitive for subscriptions Supabase Realtime (ADR-04, ADR-11). Custom lint will prohibit direct `supabase.channel(...)` outside of `hooks/realtime/`. Cleanup is **mandatory** — channel leak is one of the most common bugs in Realtime and costs a lot in connections. Reports `status` that `<RealtimeHealthProvider>` (future EPIC-01) adds to show `<OfflineBanner>` when 1+ channel is down >30s.

#### Files to create

- `hooks/realtime/useRealtimeChannel.ts` — primitivo
- `hooks/realtime/useRealtimeChannel.test.ts` — Vitest mockando `supabase.channel(...)`

#### Files to modify

- `lib/supabase/browser.ts` — confirm export `createBrowserClient()` (already exists second CLAUDE.md "Important paths")
- `.eslintrc.json` or `eslint.config.mjs` — rule `no-restricted-syntax` prohibiting `CallExpression[callee.property.name='channel']` outside of `hooks/realtime/**` *(stretch; backlog if unfeasible)*

#### Implementation steps (sequential)

1. Create `hooks/realtime/useRealtimeChannel.ts` exporting `useRealtimeChannel(opts)` with signature:
   ```ts
   export type RealtimeStatus = 'connecting' | 'subscribed' | 'channel_error' | 'timed_out' | 'closed';
   export interface UseRealtimeChannelOpts {
     name: string; // channel name (ex: `org-${orgId}-conversations`)
     postgresChanges?: { event: 'INSERT'|'UPDATE'|'DELETE'|'*'; schema?: 'public'; table: string; filter?: string };
     broadcast?: { event: string };
     onChange: (payload: unknown) => void;
     enabled?: boolean; // default true; permite condicional sem mudar ordem de hooks
   }
   export function useRealtimeChannel(opts: UseRealtimeChannelOpts): { status: RealtimeStatus };
   ```
2. Implementation:
   - `useEffect` that creates `supabase.channel(opts.name)`, registers `.on(...)` according to `postgresChanges` or `broadcast`, calls `.subscribe((s) => setStatus(...))`
   - Cleanup: `supabase.removeChannel(channel)` no return from useEffect
   - `enabled: false` → do not subscribe; status is `closed`
3. Lint custom (best-effort): add rule; if this wave is unfeasible, backlog
4. Tests: mock `createBrowserClient` returning object with `.channel().on().subscribe()` spyable; check (a) cleanup calls `removeChannel`, (b) `enabled: false` does not call `subscribe`, (c) status changes correctly

#### Acceptance Criteria

```gherkin
Given um componente monta useRealtimeChannel({ name: 'test', postgresChanges: {...}, onChange })
When o channel.subscribe callback dispara 'SUBSCRIBED'
Then o hook retorna { status: 'subscribed' }
```

```gherkin
Given o componente desmonta
When o useEffect cleanup roda
Then supabase.removeChannel(channel) é chamado exatamente 1x
And o canal não permanece em supabase._channels
```

```gherkin
Given enabled: false
When o componente monta
Then channel não é criado
And status é 'closed'
```

```gherkin
Given subscribe retorna 'CHANNEL_ERROR'
When 30s se passam
Then status permanece 'channel_error'
And consumer pode renderizar banner (responsabilidade do consumer; aqui só expomos status)
```

```gherkin
Given onChange é uma referência que muda em cada render
When o componente re-renderiza N vezes
Then o channel NÃO é re-criado (use ref interno pra evitar dep instável)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Cleanup calls removeChannel | Vitest, inspect spy |
| t2 | unit | enabled:false do not subscribe | ditto |
| t3 | unit | status reflete callback do .subscribe | idem |
| t4 | unit | onChange ref does not cause re-subscribe | re-render N times, assert subscribe called 1x |
| t5 | typecheck | Generics ok | n/a in MVP — payload is unknown |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_hook
    id: "hook.useRealtimeChannel"
    file: "hooks/realtime/useRealtimeChannel.ts"
    signature: "(opts: UseRealtimeChannelOpts) => { status: RealtimeStatus }"
    cleanup: "obrigatório via useEffect return → supabase.removeChannel"
    statuses: ["connecting", "subscribed", "channel_error", "timed_out", "closed"]
    convention: "Lint barra supabase.channel(...) direto fora de hooks/realtime/. Toda subscription usa este primitivo."
```

#### Decisions to record

- **`onChange` via an internal ref** to avoid resubscribing on every render (consumer-side ergonomics)
- **`enabled` flag** follows convention TanStack Query — allows gate without changing hook order
- **Status `connecting` is initial** before the subscribe callback fires

#### Definition of Done

- [ ] ACs passam
- [ ] Coverage ≥80% of the hook
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] Commit `feat(EPIC-00): useRealtimeChannel primitive [wave 4]`
- [ ] Contracts registrados
- [ ] Regression S-00.01..S-00.03 passes

---

### S-00.05 — Toast (sonner) global + ApiErrorToast

**Points**: 3 | **Priority**: P0 | **Deps**: S-00.03 | **FR refs**: Spec 09 §8 (completo), Design System 06 "Toast (Sonner)"

#### Contexto

Sonner is already installed (see Design System 06). This wave (a) guarantees `<Toaster />` assembled globally with canonical configuration (top-right, durations per type according to Design System), (b) creates `components/feedback/ApiErrorToast.tsx` with `showApiError(err)` which maps `error.code` → toast variant + copy PT-BR according to Spec 09 §8.

Every non-optimistic mutation will call `showApiError` in `onError`. Optimistic mutations have custom treatment (see Spec 09 §7).

#### Files to create

- `components/feedback/ApiErrorToast.tsx` — `showApiError(err: unknown)` + `useApiErrorHandler()` hook
- `components/feedback/ApiErrorToast.test.tsx` — Vitest

#### Files to modify

- `app/layout.tsx` — add `<Toaster position="top-right" richColors />` (sonner) below `<Providers>`
- `lib/api/types.ts` — no change (already created in S-00.03)

#### Implementation steps (sequential)

1. Confirmar sonner instalado (`components/ui/sonner.tsx` deve existir per Design System 06)
2. At `app/layout.tsx`, mount `<Toaster position="top-right" richColors duration={4000} />`. Configure `closeButton`. The close keyboard shortcut (Esc) is already native to Radix Dismissable.
3. Create `components/feedback/ApiErrorToast.tsx`:
   - Mapa `COPY: Record<string, { variant: 'error'|'warning'|'info'; msg: string }>` cobrindo ≥10 codes da matriz Spec 09 §8: `body_malformed`, `cursor_malformed`, `auth_required`, `forbidden_role`, `lgpd_anonymization_irreversible`, `tenant_not_found`, `resource_not_found`, `idempotency_conflict`, `conversation_already_claimed`, `validation_error`, `rate_limited`, `internal_error`
   - Function `showApiError(err: unknown)`: if `err instanceof ApiError`, lookup in COPY, fallback `toast.error(err.message, { description: 'ID: ${err.requestId}' })`. If err is not ApiError, `toast.error('Erro inesperado. Tente novamente.')`
   - Hook `useApiErrorHandler(): (err: unknown) => void` returning `showApiError` (signature compatible with `onError` from TanStack Mutation)
3. Tests: render `<Toaster />` in test setup, call `showApiError(new ApiError(401, 'auth_required', ...))`, assert the toast appears with the correct text. Repeat for ≥3 different codes + fallback.

#### Acceptance Criteria

```gherkin
Given <Toaster /> montado em layout raiz
When uma mutation chama showApiError(new ApiError(409, 'conversation_already_claimed', ...))
Then um toast aparece no top-right
And com texto "Outro atendente já assumiu."
And com description contendo "ID: <requestId>"
And cor variant error
```

```gherkin
Given showApiError recebe um Error genérico (não ApiError)
When chamado
Then toast.error é chamado com "Erro inesperado. Tente novamente."
```

```gherkin
Given showApiError recebe ApiError com code não mapeado
When chamado
Then fallback toast.error com err.message + description requestId
```

```gherkin
Given duração default 4s
When toast aparece
Then desaparece após 4000ms (success/info) ou 6000ms (error per Design System 06)
```

```gherkin
Given useApiErrorHandler()
When uso o retorno em useMutation({ onError: useApiErrorHandler() })
Then typecheck passa
And erros de mutation viram toast automaticamente
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Map cobre ≥10 codes | snapshot `Object.keys(COPY).length >= 10` |
| t2 | unit | Mapped ApiError produces the correct toast | RTL + sonner test |
| t3 | unit | Fallback for an unknown ApiError code | same |
| t4 | unit | Fallback for generic error | ditto |
| t5 | ui | Toaster montado em raiz | Playwright: trigger toast via console, locator `[data-sonner-toaster]` |
| t6 | a11y | Toast has role="status" or similar | DOM snapshot |

#### Architecture contracts emitted

```yaml
exposes:
  - type: lib
    id: "lib.toast"
    description: "<Toaster /> sonner montado em app/layout.tsx, top-right"
  - type: lib
    id: "ui.ApiErrorToast"
    file: "components/feedback/ApiErrorToast.tsx"
    api:
      showApiError: "(err: unknown) => void"
      useApiErrorHandler: "() => (err: unknown) => void"
    coverage: "≥10 codes da matriz Spec 09 §8; fallback genérico pra unknown"
```

#### Decisions to record

- **Position top-right** (Design System 06)
- **Duration 4s default, 6s for error** (Design System 06)
- **`richColors`** enabled to use the app's semantic palette via sonner CSS vars

#### Definition of Done

- [ ] ACs passam
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] `pnpm test:unit` verde
- [ ] Commit `feat(EPIC-00): toast global + ApiErrorToast helper [wave 5]`
- [ ] Contracts registrados
- [ ] Regression S-00.01..S-00.04 passes

---

### S-00.06 — `<ThemeToggle>` + atalho `Cmd+Shift+L`

**Points**: 2 | **Priority**: P0 | **Deps**: S-00.02 (icons) | **FR refs**: Design System 06, Spec 09 §13 Tier 0 (`useTheme`)

#### Contexto

Theme provider (next-themes or equivalent) already exists in the project (assumption confirmed in pre-flight). This wave (a) creates `<ThemeToggle>` using Phosphor icons `Sun`/`Moon`/`MonitorPlay`, (b) adds shortcut `Cmd+Shift+L` (Ctrl+Shift+L on non-Mac) that cycles `light → dark → system → light`. `react-hotkeys-hook` (ADR-06) is used for the shortcut.

Pre-flight check: if theme provider DOESN'T exist, this story blocks until someone creates it — don't improvise a new provider here (outside scope).

#### Files to create

- `components/theme/theme-toggle.tsx` — componente cliente
- `components/theme/theme-toggle.test.tsx` — RTL test

#### Files to modify

- `package.json` — add `react-hotkeys-hook` if missing (ADR-06; probably already)
- (no layout changes in this wave — ThemeToggle will be embedded in `<TopBar>` in EPIC-01; here we only create the testable standalone component)

#### Implementation steps (sequential)

1. Pre-flight: confirm `useTheme` (next-themes) available. If not, stop and let Rafael know.
2. `pnpm add react-hotkeys-hook` se ausente
3. Create `components/theme/theme-toggle.tsx`:
   ```tsx
   'use client';
   import { useTheme } from 'next-themes';
   import { useHotkeys } from 'react-hotkeys-hook';
   import { Sun, Moon, MonitorPlay } from '@/lib/ui/icons';
   import { Button } from '@/components/ui/button';
   
   export function ThemeToggle() {
     const { theme, setTheme } = useTheme();
     const cycle = () => setTheme(theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light');
     useHotkeys('mod+shift+l', cycle, { preventDefault: true });
     const Icon = theme === 'dark' ? Moon : theme === 'system' ? MonitorPlay : Sun;
     return (
       <Button variant="ghost" size="icon" onClick={cycle} aria-label={`Tema: ${theme}. Cmd+Shift+L pra alternar.`}>
         <Icon size={16} aria-hidden />
       </Button>
     );
   }
   ```
4. Test: render, click cycles, shortcut triggers cycle (simulate keypress via `userEvent.keyboard('{Meta>}{Shift>}l{/Shift}{/Meta}')`)
5. Documentar em comment: "Atalho `Cmd+Shift+L` (Mac) / `Ctrl+Shift+L` (Linux/Win) — react-hotkeys-hook trata `mod` automaticamente"

#### Acceptance Criteria

```gherkin
Given theme atual é 'light'
When clico no botão
Then theme passa pra 'dark'
And ícone muda pra Moon
And HTML root tem class 'dark'
```

```gherkin
Given theme atual é 'dark'
When pressiono Cmd+Shift+L (Mac) ou Ctrl+Shift+L (outros)
Then theme passa pra 'system'
And ícone muda pra MonitorPlay
```

```gherkin
Given theme atual é 'system'
When clico de novo
Then theme passa pra 'light'
And o ciclo é fechado
```

```gherkin
Given o botão renderiza
When inspeciono aria-label
Then contém "Cmd+Shift+L" (descobribilidade do atalho)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Click cicla theme | RTL + next-themes test wrapper |
| t2 | unit | Shortcut triggers cycle | userEvent.keyboard |
| t3 | ui | HTML class changes in prod | Playwright: navigate to page with toggle, click, assert document.documentElement.className contains 'dark' |
| t4 | a11y | aria-label informa atalho | snapshot |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "ui.ThemeToggle"
    file: "components/theme/theme-toggle.tsx"
    props: "() — sem props; consome useTheme do provider raiz"
    keyboard: "Cmd/Ctrl + Shift + L cicla light → dark → system"
```

#### Decisions to record

- **Cycle is light→dark→system** (not light↔dark binary) — user may prefer to match OS
- **Shortcut `Cmd+Shift+L`** — does not conflict with common shortcuts (Cmd+L is address bar in the browser; +Shift avoids it)

#### Definition of Done

- [ ] ACs passam
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] Commit `feat(EPIC-00): theme toggle component + Cmd+Shift+L [wave 6]`
- [ ] Contracts registrados
- [ ] Regression passes

---

### S-00.07 — Test infra: Playwright + Vitest + smoke + unit

**Points**: 3 | **Priority**: P0 | **Deps**: S-00.01..S-00.06 | **FR refs**: CLAUDE.md "Testes", Definition of Done

#### Contexto

Without a test runner configured, subsequent epics have no way to prove ACs. This wave configures **both**: Playwright for E2E (smoke `/` 200) and Vitest for unit (`cn()` of `lib/utils.ts`). Optional coverage threshold in this wave; configure in EPIC-12.

#### Files to create

- `playwright.config.ts` — config base (baseURL `http://localhost:3001`, projects: `chromium`)
- `tests/e2e/smoke.spec.ts` — smoke `visit /, expect status 200, no console errors`
- `vitest.config.ts` — base config (env: jsdom for hooks; node for pure lib code)
- `tests/setup/vitest.setup.ts` — setup global (jest-dom matchers se usar)
- `lib/utils.test.ts` — unit test `cn()` (cobre 4 casos: strings, conditional, arrays, undefined)

#### Files to modify

- `package.json` — scripts `test:e2e`, `test:unit`, `test:unit:watch`. Devdeps: `@playwright/test`, `vitest`, `@vitest/coverage-v8`, `jsdom`, `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`
- `.gitignore` — `playwright-report/`, `test-results/`, `coverage/`
- `tsconfig.json` — incluir `tests/**/*.ts` no `include`

#### Implementation steps (sequential)

1. `pnpm add -D @playwright/test vitest @vitest/coverage-v8 jsdom @testing-library/react @testing-library/jest-dom @testing-library/user-event`
2. `pnpm exec playwright install chromium` (idempotente)
3. Create `playwright.config.ts`:
   ```ts
   import { defineConfig } from '@playwright/test';
   export default defineConfig({
     testDir: './tests/e2e',
     timeout: 30_000,
     use: { baseURL: 'http://localhost:3001', trace: 'on-first-retry' },
     webServer: { command: 'pnpm dev', url: 'http://localhost:3001', reuseExistingServer: true, timeout: 120_000 },
     projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
   });
   ```
4. Create `tests/e2e/smoke.spec.ts`:
   ```ts
   import { test, expect } from '@playwright/test';
   test('home returns 200 and no console errors', async ({ page }) => {
     const errors: string[] = [];
     page.on('pageerror', (e) => errors.push(e.message));
     page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
     const res = await page.goto('/');
     expect(res?.status()).toBe(200);
     expect(errors).toEqual([]);
   });
   ```
5. Create `vitest.config.ts`:
   ```ts
   import { defineConfig } from 'vitest/config';
   import path from 'node:path';
   export default defineConfig({
     test: {
       environment: 'jsdom',
       setupFiles: ['./tests/setup/vitest.setup.ts'],
       globals: true,
       coverage: { provider: 'v8', reporter: ['text', 'html'] },
     },
     resolve: { alias: { '@': path.resolve(__dirname, '.') } },
   });
   ```
6. Create `tests/setup/vitest.setup.ts` with `import '@testing-library/jest-dom/vitest';`
7. Create `lib/utils.test.ts` covering `cn()` (provided by shadcn in `lib/utils.ts`): ≥4 cases
8. Atualizar `package.json` scripts:
   ```json
   "test:e2e": "playwright test",
   "test:unit": "vitest run",
   "test:unit:watch": "vitest"
   ```
9. Rotate `pnpm test:unit` and `pnpm test:e2e` — both green

#### Acceptance Criteria

```gherkin
Given config Playwright + dev server rodando
When rodo `pnpm test:e2e`
Then smoke test passa
And exit code 0
```

```gherkin
Given config Vitest
When rodo `pnpm test:unit`
Then unit test de cn() passa
And exit code 0
```

```gherkin
Given smoke test
When o servidor responde 500 em /
Then o teste falha com mensagem clara
```

```gherkin
Given um console.error é disparado em /
When o smoke test roda
Then o teste falha (zero tolerância pra console errors em smoke)
```

```gherkin
Given coverage v8 configurado
When rodo `pnpm test:unit -- --coverage`
Then um report HTML é gerado em coverage/
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | below | `pnpm test:e2e` exit 0 | IC step |
| t2 | infra | `pnpm test:unit` exit 0 | CI step |
| t3 | infra | Playwright instala chromium | `pnpm exec playwright install --with-deps chromium` |
| t4 | infra | Vitest resolve alias `@/...` | unit test importa `@/lib/utils` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: infra
    id: "infra.test-runner"
    e2e:
      runner: "Playwright"
      config: "playwright.config.ts"
      script: "pnpm test:e2e"
      baseURL: "http://localhost:3001"
    unit:
      runner: "Vitest"
      config: "vitest.config.ts"
      script: "pnpm test:unit"
      env: "jsdom"
      setup: "tests/setup/vitest.setup.ts"
      alias: "@/* → repo root"
    convention: "E2E em tests/e2e/. Unit colocado próximo do código (foo.ts + foo.test.ts)."
```

#### Decisions to record

- **Co-located unit tests** (`foo.ts` + `foo.test.ts` in the same dir) — facilitates refactoring + visibility. E2E on separate `tests/e2e/`.
- **Smoke test with zero tolerance for console errors** — any warn/error in prod becomes regression
- **`reuseExistingServer: true`** on Playwright — developer does not need manual restart

#### Definition of Done

- [ ] ACs passam
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] `pnpm test:unit` verde
- [ ] `pnpm test:e2e` green
- [ ] Commit `feat(EPIC-00): playwright + vitest infra + smoke + unit [wave 7]`
- [ ] Contracts registrados
- [ ] Regression S-00.01..S-00.06 passa (re-run smoke + cn unit)

---

### S-00.08 — Zod schemas registry + `validateRequest<T>`

**Points**: 2 | **Priority**: P0 | **Deps**: S-00.03 (ApiError) | **FR refs**: Spec 09 §5 (Type Safety Boundary), §12 ADR-03, CLAUDE.md "Validation"

#### Contexto

ADR-03 locked: **Zod on boundary of ALL API route**. This wave establishes the convention:
- 1 file per entity in `lib/schemas/<entity>.ts`
- `lib/schemas/index.ts` re-exporta tudo
- `validateRequest<T>(schema, request)` helper that does `schema.safeParse(await request.json())` and throws `ApiError(422, 'validation_error', { fieldErrors })` on failure — used throughout `route.ts`

Concrete schemes per entity will be added in the following epics (leads, conversations, etc.). Here we only establish the registry + helper + 1 example schema (`pingSchema` for healthcheck) to exercise the infrastructure.

#### Files to create

- `lib/schemas/index.ts` — re-export central
- `lib/schemas/_validate.ts` — `validateRequest<T>(schema, request): Promise<T>` + `validateBody<T>(schema, body)`
- `lib/schemas/_validate.test.ts` — Vitest
- `lib/schemas/health.ts` — schema exemplo (`pingSchema = z.object({ ping: z.literal('pong') })`)

#### Files to modify

- `package.json` — `zod` must already exist (if not, `pnpm add zod`)
- (does not modify existing route.ts — refactoring to use `validateRequest` is the responsibility of the epics that own each route)

#### Implementation steps (sequential)

1. Confirmar `zod` instalado
2. Create `lib/schemas/_validate.ts`:
   ```ts
   import type { ZodSchema, ZodError } from 'zod';
   import { ApiError } from '@/lib/api/types';
   
   function toFieldErrors(err: ZodError): Record<string, string[]> {
     return err.flatten().fieldErrors as Record<string, string[]>;
   }
   
   export async function validateRequest<T>(schema: ZodSchema<T>, request: Request): Promise<T> {
     let body: unknown;
     try { body = await request.json(); } catch {
       throw new ApiError(400, 'body_malformed', undefined, crypto.randomUUID(), 'Body must be valid JSON');
     }
     const parsed = schema.safeParse(body);
     if (!parsed.success) {
       throw new ApiError(422, 'validation_error', { fieldErrors: toFieldErrors(parsed.error) }, crypto.randomUUID(), 'Validation failed');
     }
     return parsed.data;
   }
   
   export function validateBody<T>(schema: ZodSchema<T>, body: unknown): T {
     const parsed = schema.safeParse(body);
     if (!parsed.success) {
       throw new ApiError(422, 'validation_error', { fieldErrors: toFieldErrors(parsed.error) }, crypto.randomUUID(), 'Validation failed');
     }
     return parsed.data;
   }
   ```
3. Create `lib/schemas/health.ts` with `pingSchema`
4. Create `lib/schemas/index.ts` by re-exporting `validateRequest`, `validateBody`, and `pingSchema`. Comment convention:
   ```ts
   /**
    * Schemas registry. Add new entities as `lib/schemas/<entity>.ts` and re-export here.
    * ADR-03: Zod no boundary de TODA API route (Spec 09 §12).
    * Convention:
    *   import { createLeadSchema, validateRequest } from '@/lib/schemas';
    *   const input = await validateRequest(createLeadSchema, req);
    */
   export * from './_validate';
   export * from './health';
   ```
5. Tests: Vitest covering (a) valid body returns parsed, (b) invalid body throws ApiError(422, 'validation_error', { fieldErrors }), (c) non-JSON body throws ApiError(400, 'body_malformed'), (d) request_id present in both errors

#### Acceptance Criteria

```gherkin
Given pingSchema = z.object({ ping: z.literal('pong') })
When request body é { ping: 'pong' }
Then validateRequest retorna { ping: 'pong' }
```

```gherkin
Given request body é { ping: 'wrong' }
When validateRequest é chamado
Then lança ApiError
And status === 422
And code === 'validation_error'
And details.fieldErrors.ping inclui mensagem zod
```

```gherkin
Given request body é a string "not json"
When validateRequest é chamado
Then lança ApiError(400, 'body_malformed', ...)
```

```gherkin
Given lib/schemas/index.ts
When grep por exports
Then validateRequest, validateBody, pingSchema estão listados
```

```gherkin
Given uma futura route handler usa validateRequest
When passa request com body inválido
Then ApiError propaga e (em conjunto com wrapper de error global) vira jsonError(422, 'validation_error', details) — confirmação dessa propagação fica em EPIC-01 ou no primeiro consumidor
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | unit | Valid body returns parsed | Vitest |
| t2 | unit | Invalid body throws ApiError 422 with fieldErrors | Vitest |
| t3 | unit | Non-JSON body throws ApiError 400 body_malformed | Vitest |
| t4 | unit | request_id on all errors | inspects ApiError.requestId |
| t5 | typecheck | Generic infers the schema type | `validateRequest(z.object({a: z.string()}), req)` returns `Promise<{a: string}>` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: lib
    id: "lib.schemas.registry"
    file: "lib/schemas/index.ts"
    convention: "1 arquivo por entidade em lib/schemas/<entity>.ts; re-export central"
  - type: lib
    id: "lib.schemas.validateRequest"
    file: "lib/schemas/_validate.ts"
    api:
      validateRequest: "<T>(schema: ZodSchema<T>, request: Request) => Promise<T>"
      validateBody: "<T>(schema: ZodSchema<T>, body: unknown) => T"
    behavior:
      invalid_json: "throws ApiError(400, 'body_malformed')"
      validation_failure: "throws ApiError(422, 'validation_error', { fieldErrors })"
```

#### Decisions to record

- **`fieldErrors` shape via `error.flatten().fieldErrors`** — canonical format that ApiErrorToast already maps in §8 (`details.fieldErrors`)
- **Schemas co-located at `lib/schemas/<entity>.ts`** (not within each route) — allows reuse between `route.ts`, hooks (TanStack), and forms (`react-hook-form` via ADR-08)
- **`validateRequest` does `await request.json()` internally** — callers don't duplicate parse

#### Definition of Done

- [ ] ACs passam
- [ ] Coverage of `_validate.ts` 100%
- [ ] `pnpm typecheck` zerado
- [ ] `pnpm lint` zerado
- [ ] `pnpm test:unit` verde
- [ ] Commit `feat(EPIC-00): zod schemas registry + validateRequest helper [wave 8]`
- [ ] Contracts registrados
- [ ] Regression S-00.01..S-00.07 passes
- [ ] State file `.epic-executor/EPIC-00-foundation-state.yaml` marca epic como `complete`

---

## 6. Regression Suite Cumulative (expected at the end)

Upon finishing EPIC-00, the regression suite should cover:

| Category | # of tests | Origin |
|---|---|---|
| E2E smoke | 1 | S-00.07 (`/` 200 + zero console errors) |
| Unit — utils | 1 | S-00.07 (`cn()`) |
| Unit — http client | 9 | S-00.03 (idempotency, request-id, retry 429/503, no-retry 500, ApiError, schema parse, timeout, generics) |
| Unit — useRealtimeChannel | 4 | S-00.04 (cleanup, enabled, status, ref-stability) |
| Unit — ApiErrorToast | 6 | S-00.05 (map, fallbacks, hook, render) |
| Unit — ThemeToggle | 4 | S-00.06 (click cycle, hotkey, aria, prod class) |
| Unit — validateRequest | 5 | S-00.08 (valid, invalid, body_malformed, request_id, generics) |
| Unit — icons re-export | 1 | S-00.02 (count + named exports) |
| Unit — query client defaults | 1 | S-00.01 |
| **Total** | **32** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| Theme provider does not yet exist in the repo | High (S-00.06 blocks) | Pre-flight check at S-00.06; halt+escalate to Rafael if absent. Do not improvise new provider |
| `crypto.randomUUID()` not available on old edge runtime | Low | Next 15 + Node 20 covers; if any edge runtime fails, fallback `uuid` package in emergency PR |
| Dev server at :3001 (not :3000 default Next) | Low | Playwright config points to 3001; documented at CLAUDE.md "How to run local" |
| Custom lint (`no-restricted-imports` for phosphor; `no-restricted-syntax` for supabase.channel) may delay wave | Average | Best-effort. If unfeasible, create a follow-up issue; do not block wave |
| Sonner may have an outdated version | Low | Confirm version; upgrade if it breaks API `richColors`/`closeButton` |
| Schemas `_validate.ts` uses `crypto.randomUUID()` in request_id mock — in production request_id real comes from the header injected by the middleware (future EPIC-01) | Low | Accepted for now; refactor in EPIC-01 when middleware injects header `x-request-id` into request |

## 8. New architectural decisions this epic introduces

- **ADR-12 hardened**: `crypto.randomUUID()` (native Node 20+) replaces package `uuid` in `apiClient`. Zero additional dep.
- **Convention schemas**: 1 file per entity in `lib/schemas/<entity>.ts`, re-export in `lib/schemas/index.ts`. Lock for future epics — do not allow inline schemas in route.ts.
- **Convention tests**: co-located unit tests (`foo.ts` + `foo.test.ts`); E2E at `tests/e2e/`. Lock for future epics.
- **Convention icons**: imports only from `@/lib/ui/icons`. Lint slash straight. Lock for future epics.
- **Realtime convention**: subscriptions only via `useRealtimeChannel` on `hooks/realtime/`. Lock for future epics (reinforced ADR-11).

## 9. Attachments

- Specs refs: 09 §4 (HTTP client), §5 (Type Safety), §6 (Realtime), §8 (Error→UI), §12 (ADR-01..12), §13 Tier 0
- Design System refs: 06 (Toast section), 06 (icons usage)
- CLAUDE.md refs: "Critical Conventions", "Testing", "Definition of Done"
- Reconciliation log: n/a (epic 0 introduces conventions, does not reconcile)
- Master Plan refs: §6 "After EPIC-00" (list of expected contracts — this spec implements them all)

---

## ✅ Wave Completion Log

Completed on 2026-04-28 (session 1).

| Wave | Story | Commit |
|------|-------|--------|
| 1 | S-00.01 TanStack Query provider | `9682515` |
| 2 | S-00.02 Phosphor icons (Tray as Inbox) | `4730f6d` + `e5d9be6` |
| 3 | S-00.03 HTTP client wrapper | `fdda8fe` |
| 4 | S-00.04 useRealtimeChannel | `076fe24` |
| 5 | S-00.05 Toast + ApiErrorToast | `567ec67` |
| 6 | S-00.06 ThemeToggle + Cmd+Shift+L | `79703a1` |
| 7 | S-00.07 Playwright + Vitest infra | `7590568` |
| 8 | S-00.08 Schemas registry + validateRequest | `da9db6c` |

22 unit tests + 1 e2e smoke. Pre-existing typecheck errors fixed (`80f3eaf`).
Phosphor v2 does not export `Inbox` → aliased to `Tray` in `lib/ui/icons.ts`.
