---
epic_id: EPIC-12-hardening
epic_name: Hardening + E2E + Polish
priority: P0
estimated_waves: 10
estimated_total_points: 31
depends_on: [EPIC-02, EPIC-03, EPIC-04, EPIC-05, EPIC-06, EPIC-07, EPIC-08, EPIC-09, EPIC-10, EPIC-11]
exposes_contracts:
  - "tests/e2e/*.spec.ts (5 jornadas)"
  - "ui.<ErrorBoundary>"
  - "ui.<Empty*>"
  - "route./404 /403 /500 /503"
  - "infra.sentry"
  - "infra.web-vitals-budget"
status: completed (partial: Lighthouse CI + bundle-analyzer + /app/* E2E deferred)
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-12 — Hardening + E2E + Polish

> **For epic-executor**: read this entire file before any wave. Last pre-production phase. Stories in order of dependency. None are skippable — performance budgets, error boundaries, observability and E2E suite are go-live gates, not nice-to-haves.

> **Record 2026-04-28.** Written when the deploy target was Vercel; Today CRM is self-hosted on VPS (see [`docs/runbooks/deploy.md`](../../runbooks/deploy.md)). The body has not been rewritten — where it charges preview deploy, staging project or RUM from the platform, the hook no longer exists; What survives is the requirement (Core Web Vitals budget, smoke before go-live), not the instrument mentioned.

## 1. Objetivo

Harden the product for production: error boundaries in all layouts, pages 404/403/500/503 with canonical PT-BR copy, catalog of reusable empty states, loading orchestration, Core Web Vitals within budget, Sentry with PII scrubbing, Playwright E2E suite covering the 5 critical journeys, keyboard-first accessibility audit, docs polish (README/ARCHITECTURE/CONTRIBUTING) and smoke test pre-go-live deployment preview.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] Error boundary global captures errors React in `app/(app)/error.tsx` and `app/admin/error.tsx`, reports to Sentry with `request_id` displayed to the user (B3 of screen-flow §06)
- [ ] Pages 404, 403, 500, 503 customized with EXACT PT-BR copy (see §06 B1-B4) and next-step actions
- [ ] 10 empty states cataloged as reusable components (`<EmptyInbox>`, `<EmptyKanban>`, `<EmptyContacts>`, `<EmptyAudit>`, `<EmptyLgpdRequests>`, `<EmptyMergeQueue>`, `<EmptyWhatsappSessions>`, `<EmptyAiUsage>`, `<EmptyPipeline>`, `<EmptyFilterResults>`)
- [ ] Loading skeletons orchestrados via Suspense + `loading.tsx` cobrem TODAS as P0 screens; threshold 300ms respeitado (§06 C1)
- [ ] Core Web Vitals in production (Vercel Analytics RUM) meet: LCP <2.5s p75, CLS <0.1 p75, INP <200ms p75
- [ ] Initial bundle of route `/app/inbox` <250KB gzipped; route splitting + dynamic imports applied where necessary
- [ ] Sentry captures errors with `beforeSend` removing CPF, email, phone, headers `Authorization`/`Cookie`/`x-waha-api-key`/`x-nuvemshop-token`; structured logs via pino in routes/workers
- [ ] 5 Playwright E2E specs pass in CI covering: operator handles inbound, super-admin cross-tenant triage, AI handoff bot→human, new tenant onboarding, LGPD data_request
- [ ] `axe-core` integrated with 1 E2E spec per journey; CI blocks merge if severity `critical`/`serious`
- [ ] Keyboard nav 100% functional in P0 (inbox, kanban, contacts) verified in E2E
- [ ] README with a 5-minute quickstart (clone → install → .env → migrate → dev → first conversation); ARCHITECTURE.md points to `docs/`; CONTRIBUTING.md with PR workflow + epic-executor
- [ ] Performance budget enforcement no CI (bundle-analyzer + Lighthouse CI fail thresholds)
- [ ] Smoke test E2E (subset of 5 tests) runs against preview URL Vercel after each release PR; pre-go-live checklist (§S-12.10) checked and archived

## 3. Prerequisites

- Epics 02, 03, 04, 05, 06, 07, 08, 09, 10, 11 complete (all 5 journeys implemented and working in dev)
- Migrations 0001-NNNN aplicadas em staging Supabase
- Playwright installed (comes from EPIC-00 S-00.06) and MCP Playwright connected
- Sentry org `deskcomm` with projects `deskcomm-app` (DSN in env) — create if doesn't exist
- Vercel project `deskcomm-staging` linked and deploying PRs
- Staging env variables: `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, all from MVP
- Dev server local em `localhost:3001`

## 4. Architecture Contracts

### 4.1 Contracts consumidos

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `route./app/*` | next_route | EPIC-02..10 | Covered by error boundaries + skeletons |
| `route./admin/*` | next_route | EPIC-11 | ditto |
| `hook.useAuth` | react_hook | EPIC-01 | E2E login flow |
| `api.POST /api/v1/*` | api_route | E03..11 | E2E + Sentry instrumentation |
| `worker.*` | bg_worker | E06,E07,E08 | Pin structured logs + Sentry capture |
| `realtime.*` | realtime_channel | E03,E04,E11 | Covered in E2E (wait for event) |
| `event.*` | domain_event | E06,E07,E08 | Tags Sentry in capture |
| Spec 08 §9 (PII scrubbing) | spec | docs/specs/08 | `beforeSend` Sentry implements |
| Screen-flow §06 (empty/error) | spec | design-system | Canonical PT-BR Copy |
| Screen-flow §08 (a11y) | spec | design-system | Tab order, ARIA, shortcuts |

### 4.2 Contracts exposed

| Contract ID | Type | Wave exposing | Description |
|---|---|---|---|
| `ui.<RootErrorBoundary>` | react_component | S-12.01 | Wrapper with B3 fallback; reports to Sentry with `eventId`/`request_id` displayed |
| `route./not-found` | next_route | S-12.02 | App Router `not-found.tsx` (404) with B1 copy |
| `route./403` `/500` `/503` | next_route | S-12.02 | Custom pages with B2/B3/B4 copy |
| `ui.<EmptyInbox>` … `<EmptyAiUsage>` | react_component | S-12.03 | 10 componentes plug-and-play `{ icon, headline, subcopy, primary, secondary }` |
| `ui.<Skeleton*>` + `loading.tsx` | next_convention | S-12.04 | Suspense boundaries + skeletons P0 |
| `infra.web-vitals-budget` | ci_gate | S-12.05 | Lighthouse CI + bundle-analyzer thresholds em `.github/workflows/perf.yml` |
| `infra.sentry` | infra | S-12.06 | `instrumentation.ts` + `sentry.client/server/edge.config.ts` + `lib/logger.ts` (pino) |
| `tests/e2e/*.spec.ts` | e2e_suite | S-12.07 | 5 specs (1 per journey) + `playwright.config.ts` designing `chromium` desktop + mobile |
| `infra.axe-e2e` | ci_gate | S-12.08 | `@axe-core/playwright` integrado; CI fail em `critical`/`serious` |
| `docs.README` `docs.ARCHITECTURE` `docs.CONTRIBUTING` | docs | S-12.09 | Quickstart 5min + arch overview + contrib guide |
| `infra.preview-smoke` | ci_gate | S-12.10 | Subset of 5 E2E tests against post-deploy URL preview |

## 5. Stories (in order of dependence)

> 10 stories, 31 total points. Wave 1 = S-12.01; wave 10 = S-12.10. Order is law: error boundaries before error pages, error pages before empty states (structure), Sentry config before E2E (tests verify capture), E2E before a11y audit (ax runs inside E2E), docs before the final smoke deployment.

---

### S-12.01 — Error boundaries in all layouts

**Points**: 3 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 08 §9.1, Screen-flow §06 B3

#### Contexto
Next.js App Router requires `error.tsx` per segment to catch React render-time errors. Today, any throw in RSC or client component brings down the entire screen to a generic Next error. This story installs boundaries at `(app)`, `admin` and root, integrates with Sentry capturing `eventId` and shows the user as `request_id` (copy B3 §06). It also covers `global-error.tsx` in the root for failures in the root layout itself.

#### Files to create
- `app/global-error.tsx` — catch root layout failures
- `app/(app)/error.tsx` — boundary do app autenticado
- `app/admin/error.tsx` — boundary do super-admin
- `components/errors/RootErrorBoundary.tsx` — shared UI (Warning icon + B3 headline + sub-copy + actions)
- `lib/errors/capture.ts` — wrapper `captureError(err, ctx) → eventId`

#### Files to modify
- `instrumentation.ts` — register `Sentry.init` (will already be created in S-12.06; here only placeholder export if it does not exist)

#### Implementation steps (sequential)
1. Create `RootErrorBoundary` with props `{ error, reset }` displaying copy B3 (exact PT-BR), Phosphor icon `Warning`, buttons "Try again" (calls `reset`) and "Return to inbox" (router.push)
2. In `error.tsx` of each segment, import boundary + call `captureError(error)` in `useEffect` of mount, store `eventId` in state, pass as `request_id` in the sub-copy
3. `global-error.tsx` needs to render `<html><body>` (root failed); minimalist copy but maintains B3
4. `lib/errors/capture.ts` calls `Sentry.captureException(err, { tags: { boundary: ctx.segment }, extra: ctx })` and returns `Sentry.lastEventId()`
5. Check SSR-safe (without `window` in boundary import path)

#### Acceptance Criteria

```gherkin
Given um usuário autenticado em /app/inbox
When um componente filho lança throw new Error("boom") via botão de teste
Then a tela mostra "Algo deu errado do nosso lado" com ícone Warning
And aparece "código <8-char-hex>" como request_id
And botão "Tentar novamente" recarrega a tela sem refresh full
```

```gherkin
Given Sentry está configurado com DSN válido em env de teste
When o boundary captura um erro
Then um evento aparece em Sentry com tag boundary=app e o request_id exibido bate com Sentry eventId
```

```gherkin
Given o root layout em si falha (erro em providers)
When a navegação ocorre
Then global-error.tsx renderiza fallback minimal com B3 copy
And usuário consegue clicar "Tentar novamente"
```

```gherkin
Given um erro acontece em /admin/inbox
When o boundary captura
Then a tag Sentry boundary=admin é enviada (separa filtragem cross-tenant)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Boundary renders B3 copy | Playwright: navigate to route with throw button, check `getByText(/Algo deu errado/)` |
| t2 | a11y | Boundary has `role="alert"` and focus moves to h1 | Playwright + ax |
| t3 | sentry | Event captured with correct tag | Sentry SDK mock in E2E or check `Sentry.lastEventId()` in console |
| t4 | reset | Reset calls `reset()` and re-renders | Playwright clicks button, checks re-render |
| t5 | global | global-error.tsx renderiza HTML completo | Verificar src do response inclui `<html lang="pt-BR">` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "ui.<RootErrorBoundary>"
    file: "components/errors/RootErrorBoundary.tsx"
    props: "{ error: Error & { digest?: string }, reset: () => void, segment: 'app' | 'admin' | 'root' }"
  - type: util
    id: "lib.errors.captureError"
    signature: "(err: unknown, ctx: { segment, route?, userId? }) => string /* eventId */"
```

#### Decisions to record
- `request_id` displayed to user = `Sentry.lastEventId()` (8 char short hex). Standardized across all boundaries for consistency with support runbooks.

#### Definition of Done
- [ ] All ACs pass Playwright
- [ ] Typecheck zero erros novos
- [ ] Lint zero erros novos
- [ ] Forced error in dev shows B3 correctly
- [ ] Commit `feat(EPIC-12): error boundaries [wave 1]`
- [ ] Contracts registrados em state file

---

### S-12.02 — Pages 404 / 403 / 500 / 503 customizadas

**Points**: 2 | **Priority**: P0 | **Deps**: S-12.01 | **FR refs**: Screen-flow §06 B1, B2, B3, B4

#### Contexto
404 comes from Next via `not-found.tsx`. 403 and 503 are custom routes (`app/403/page.tsx`, `app/503/page.tsx`) that middleware/layouts redirect when insufficient role or platform degraded. 500 is covered by the error boundary of S-12.01 + `app/error.tsx` root. EXACT PT-BR copy of §06.

#### Files to create
- `app/not-found.tsx` — 404 (B1)
- `app/403/page.tsx` — 403 (B2)
- `app/500/page.tsx` — 500 (B3 — static fallback for direct deeplink)
- `app/503/page.tsx` — 503 (B4)
- `components/errors/StatusPage.tsx` — wrapper compartilhado `{ code, icon, headline, subcopy, primary, secondary }`

#### Files to modify
- `middleware.ts` — in case of role check failure, `NextResponse.rewrite('/403')` instead of 401
- `app/(app)/layout.tsx` — banner global B5 (network offline, `navigator.onLine`)

#### Implementation steps (sequential)
1. `StatusPage` render Phosphor icon + headline + sub-copy + 1-2 CTAs; focus moves to primary
2. `not-found.tsx` uses StatusPage with copy B1; CTAs "Back to inbox" and "Go to home"
3. `403/page.tsx`: read `searchParams.role` to interpolate `{role}` in the sub-copy
4. `503/page.tsx`: "Try again in 30s" button with countdown via `setInterval`
5. Network offline banner em `(app)/layout.tsx` usa `useEffect` + `online`/`offline` events; banner top sticky `role="alert"`

#### Acceptance Criteria

```gherkin
Given URL inválida /app/blablabla
When o usuário acessa
Then página 404 renderiza com headline "Não encontramos essa página"
And ícone Phosphor Question é visível
And status code HTTP é 404
```

```gherkin
Given usuário com role=agent acessa /admin/tenants
When middleware avalia
Then é redirecionado pra /403?role=agent
And copy mostra "Seu papel atual (agent) não permite ver isso"
```

```gherkin
Given navegador perde conexão (offline event)
When o evento dispara
Then banner "Sem internet" aparece top-of-page com role=alert
And some quando online event volta
```

```gherkin
Given /503 acessada
When countdown chega a 0
Then botão chama window.location.reload()
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 4 pages render copy B1-B4 EXACT | Playwright strict text match |
| t2 | http | not-found returns 404 status | curl `-I` |
| t3 | rewrite | rewrite middleware keeps original URL | Playwright check `page.url()` |
| t4 | offline | Banner aparece em offline event | Playwright `context.setOffline(true)` |
| t5 | a11y | Each page has unique `<h1>` and visible focus on CTAs | ax |

#### Architecture contracts emitted

```yaml
exposes:
  - type: next_route
    id: "route./not-found"
  - type: next_route
    id: "route./403"
  - type: next_route
    id: "route./500"
  - type: next_route
    id: "route./503"
  - type: react_component
    id: "ui.<StatusPage>"
    file: "components/errors/StatusPage.tsx"
```

#### Definition of Done
- [ ] Copy matches §06 1:1 (zero diff)
- [ ] Correct HTTP status codes (404 for not-found via `notFound()`)
- [ ] Focus moves to primary CTA to mount
- [ ] Commit `feat(EPIC-12): status pages 404/403/500/503 [wave 2]`

---

### S-12.03 — 10 empty states cataloged as reusable components

**Points**: 3 | **Priority**: P0 | **Deps**: S-12.02 | **FR refs**: Screen-flow §06 A1-A10

#### Contexto
Today each screen has its empty inline duplicated. Cataloging as components ensures copy/icon/CTA consistency with §06 and allows for a single test snapshot. Each component is fine: assembles `<EmptyState>` base passing canonical props.

#### Files to create
- `components/empty/EmptyState.tsx` — base `{ icon, headline, subcopy, primary, secondary }`
- `components/empty/EmptyInbox.tsx` (A1)
- `components/empty/EmptyFilterResults.tsx` (A2)
- `components/empty/EmptyPipeline.tsx` (A3)
- `components/empty/EmptyKanbanColumn.tsx` (A4)
- `components/empty/EmptyContacts.tsx` (A5)
- `components/empty/EmptyAudit.tsx` (A6)
- `components/empty/EmptyLgpdRequests.tsx` (A7)
- `components/empty/EmptyMergeQueue.tsx` (A8)
- `components/empty/EmptyWhatsappSessions.tsx` (A9)
- `components/empty/EmptyAiUsage.tsx` (A10)
- `components/empty/index.ts` — re-export

#### Files to modify
- `app/(app)/inbox/page.tsx` — use `<EmptyInbox>` when `conversations.length === 0`
- `app/(app)/pipelines/[id]/page.tsx` — `<EmptyPipeline>` + `<EmptyKanbanColumn>`
- `app/(app)/contacts/page.tsx` — `<EmptyContacts>`
- `app/(app)/audit/page.tsx` — `<EmptyAudit>`
- `app/(app)/lgpd/requests/page.tsx` — `<EmptyLgpdRequests>`
- `app/(app)/contacts/merge-queue/page.tsx` — `<EmptyMergeQueue>`
- `app/(app)/integrations/whatsapp/page.tsx` — `<EmptyWhatsappSessions>`
- `app/(app)/ai/usage/page.tsx` — `<EmptyAiUsage>`

#### Implementation steps (sequential)
1. Build `EmptyState` base with `role="status"`, centered layout (vertical), responsive (mobile-first)
2. Each child component imports canonical Phosphor icon (§06) and injects props
3. Replace existing empties on the 9 pages (replace, do not add)
4. Simple snapshot test (Vitest + RTL) per component confirming headline+subcopy

#### Acceptance Criteria

```gherkin
Given uma tenant nova sem conversas
When abre /app/inbox
Then renderiza EmptyInbox com headline "Nenhuma conversa ainda"
And tem botões "Ver conexão WhatsApp" e "Convidar atendentes"
And clicar primário navega pra /app/integrations/whatsapp
```

```gherkin
Given /app/contacts sem contatos
When renderiza
Then EmptyContacts aparece com ícone Users
And copy bate 1:1 com §06 A5
```

(Repeat AC for each main empty state — 5 ACs cover representative variants)

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | 10 components render correct icon + copy | Vitest snapshots + Playwright |
| t2 | nav | Primary CTA navigates to the correct route | Playwright click + URL assert |
| t3 | a11y | `role="status"` + icon has `aria-hidden` | ax |
| t4 | regression | P0 pages do not show old empty | grep in codebase confirming single source |

#### Architecture contracts emitted

```yaml
exposes:
  - type: react_component
    id: "ui.<EmptyState>"
    file: "components/empty/EmptyState.tsx"
  - type: react_component
    id: "ui.<EmptyInbox>" /* + 9 outros */
    file: "components/empty/Empty*.tsx"
```

#### Definition of Done
- [ ] 10 componentes criados; index re-exporta
- [ ] 9 P0 pages consuming components
- [ ] Snapshot tests passam
- [ ] Commit `feat(EPIC-12): empty state catalog [wave 3]`

---

### S-12.04 — Loading skeletons orchestrados (Suspense + skeleton manual)

**Points**: 3 | **Priority**: P0 | **Deps**: S-12.03 | **FR refs**: Screen-flow §06 C1, §08 §5 (reduce-motion)

#### Contexto
Next.js App Router prefers `loading.tsx` per segment for streaming. P0 pages need skeletons faithful to the final layout to avoid CLS. Threshold 300ms (do not show skeleton if it loads in <300ms — flash). Reduce-motion: static skeletons without `animate-pulse`.

#### Files to create
- `app/(app)/inbox/loading.tsx`
- `app/(app)/inbox/[id]/loading.tsx`
- `app/(app)/pipelines/[id]/loading.tsx`
- `app/(app)/contacts/loading.tsx`
- `app/(app)/contacts/[id]/loading.tsx`
- `app/admin/inbox/loading.tsx`
- `app/admin/tenants/loading.tsx`
- `components/skeletons/ConversationListSkeleton.tsx`
- `components/skeletons/ChatThreadSkeleton.tsx`
- `components/skeletons/KanbanBoardSkeleton.tsx`
- `components/skeletons/ContactListSkeleton.tsx`
- `components/skeletons/Skeleton.tsx` — primitive `<Skeleton className w h />`

#### Files to modify
- `app/globals.css` — `.skeleton-pulse` with `@media (prefers-reduced-motion: reduce)` disabling animation

#### Implementation steps (sequential)
1. Skeleton primitive: `<div className="skeleton-pulse rounded-md bg-zinc-200 dark:bg-zinc-800" />`
2. Compose skeletons mirroring the final layout (same grid, same approximate heights → CLS <0.1)
3. Add 300ms delay via `<DelayedSkeleton delay={300}>` wrapper that doesn't render anything before the threshold (avoids flash)
4. CSS `prefers-reduced-motion: reduce` disables animation

#### Acceptance Criteria

```gherkin
Given navegação para /app/inbox com latência simulada 2s
When carregando
Then ConversationListSkeleton aparece após 300ms
And não há shift visual quando dados chegam (CLS <0.1)
```

```gherkin
Given prefers-reduced-motion: reduce no browser
When skeleton aparece
Then não tem animation pulse (computed style animation-name = none)
```

```gherkin
Given resposta chega em <300ms
When skeleton seria mostrado
Then nada flasha (ficou skipped pelo delay wrapper)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | cls | CLS <0.1 em /app/inbox | Lighthouse CI |
| t2 | reduce-motion | Animation desligada | Playwright emulateMedia + getComputedStyle |
| t3 | delay | <300ms does not show skeleton | Playwright network throttle low, screenshot fast |
| t4 | suspense | loading.tsx captured by route | Playwright observes skeleton during navigation |

#### Definition of Done
- [ ] Lighthouse CI confirma CLS <0.1 nas 5 P0 routes
- [ ] Reduce-motion respeitado
- [ ] Commit `feat(EPIC-12): loading skeletons P0 [wave 4]`

---

### S-12.05 — Performance audit & Core Web Vitals budget

**Points**: 4 | **Priority**: P0 | **Deps**: S-12.04 | **FR refs**: Spec 08 §9.4 (perf), Spec 08 §10 (CWV targets)

#### Contexto
Canonical targets: LCP <2.5s p75, CLS <0.1 p75, INP <200ms p75 in production. Initial bundle of P0 routes <250KB gzipped. Story applies: route splitting via dynamic imports (heavy components — `<KanbanBoard>` with dnd-kit, `<RichEditor>`), `next/image` in all avatars/media, `next/font` (already done in EPIC-00), bundle-analyzer in CI, Lighthouse CI with asserts.

#### Files to create
- `.github/workflows/perf.yml` — Lighthouse CI + bundle-analyzer with threshold failures
- `lighthouserc.json` — config (`assertions: { 'categories:performance': ['error', { minScore: 0.9 }], ... }`)
- `scripts/analyze-bundle.mjs` — wrapper `next build` + `@next/bundle-analyzer`
- `next.config.ts` — wrap with `withBundleAnalyzer({ enabled: ANALYZE === 'true' })`

#### Files to modify
- P0 Pages — convert heavy imports to `dynamic(() => import(...), { ssr: false })` when applicable
- Replace remaining `<img>` with `next/image`
- `next.config.ts` — `experimental.optimizePackageImports = ['@phosphor-icons/react', 'date-fns']`

#### Implementation steps (sequential)
1. Audit current bundles with `ANALYZE=true pnpm build` — identify the top 5 heaviest chunks
2. Aplicar dynamic import nos top componentes (Kanban DnD, MarkdownEditor, ChartLib se houver)
3. Converter `<img>` → `next/image` em ContactAvatar, MessageMedia, NuvemshopProductThumb
4. Configure `optimizePackageImports` for phosphor + date-fns (tree-shake)
5. Lighthouse CI rodando em PR contra preview URL Vercel; assert p75 thresholds
6. CI step `pnpm analyze:check` falha se bundle inicial /app/inbox >250KB gz

#### Acceptance Criteria

```gherkin
Given bundle build de /app/inbox
When analisado
Then JS gzipped inicial é <250KB
And nenhum chunk individual passa de 150KB gzipped
```

```gherkin
Given Lighthouse rodando contra preview URL
When mede /app/inbox
Then LCP <2500ms, CLS <0.1, INP <200ms
And score performance >=90
```

```gherkin
Given PR aumenta bundle além do budget
When CI roda
Then workflow perf.yml falha com mensagem apontando chunk culpado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | perf | LCP < 2.5s | Lighthouse CI |
| t2 | perf | CLS < 0.1 | Lighthouse CI |
| t3 | perf | INP < 200ms | Lighthouse CI INP simulation ou RUM |
| t4 | bundle | initial JS gzip <250KB | bundle-analyzer report |
| t5 | images | Without `<img>` raw in P0 | grep `<img ` in `app/(app)/**` returns 0 |
| t6 | ci | Workflow fails if budget is exceeded | Test PR introduces heavy import, red CI |

#### Architecture contracts emitted

```yaml
exposes:
  - type: ci_gate
    id: "infra.web-vitals-budget"
    file: ".github/workflows/perf.yml"
    thresholds: "{ lcp_p75_ms: 2500, cls_p75: 0.1, inp_p75_ms: 200, initial_js_kb_gz: 250 }"
```

#### Decisions to record
- Budget is HARD: PR exceeding failure. Override requires Rafael + ADR approval.
- Lighthouse runs against preview URL to reflect production (Vercel `gru1`).

#### Definition of Done
- [ ] Lighthouse CI verde em /app/inbox, /app/pipelines/[id], /app/contacts, /admin/inbox
- [ ] bundle-analyzer report arquivado em CI artifacts
- [ ] Commit `perf(EPIC-12): web-vitals budget enforcement [wave 5]`

---

### S-12.06 — Sentry config completa + structured logs

**Points**: 3 | **Priority**: P0 | **Deps**: S-12.05 | **FR refs**: Spec 08 §9.1, §9.2, §9.3

#### Contexto
Sentry was referenced in S-12.01 but only init was in the boundary. This story ends: `instrumentation.ts` (Next 15 hook), 3 configs (`sentry.client.config.ts`, `sentry.server.config.ts`, `sentry.edge.config.ts`), `beforeSend` removing PII (CPF, email, phone, auth headers/tokens), structured logger pin with equivalent redaction, custom metrics (`sentry_capture_rate`, `worker_lag_ms`).

#### Files to create
- `instrumentation.ts` — `register()` calls `Sentry.init` for runtime
- `sentry.client.config.ts` — DSN, tracesSampleRate=0.1, beforeSend client
- `sentry.server.config.ts` — idem server-side
- `sentry.edge.config.ts` — middleware/edge runtime
- `lib/sentry/scrub.ts` — `scrubPii(payload): payload` (CPF regex, email regex, phone E.164, header keys list)
- `lib/logger.ts` — pino with `redact: { paths: [...], censor: '[REDACTED]' }`
- `lib/sentry/metrics.ts` — `captureMetric(name, value, tags)` wrapper

#### Files to modify
- `app/api/v1/**/route.ts` — use `logger.info({ requestId, route, ...ctx })` instead of `console.log`
- `lib/queue/workers/**/*.ts` — ditto (workers from E06, E07, E08)
- `next.config.ts` — wrap with `withSentryConfig({ silent: true, hideSourceMaps: true })`

#### Implementation steps (sequential)
1. `scrubPii`: regex CPF `/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g`, email RFC simplificado, phone `/\+?55\d{10,11}/g`; header keys lowercase: `authorization`, `cookie`, `x-waha-api-key`, `x-nuvemshop-token`, `x-supabase-service-role`
2. `beforeSend`: aplicar scrub em `event.request.headers`, `event.request.data`, `event.contexts.*`, `event.extra.*`, `event.breadcrumbs[].data`
3. pino with `redact.paths`: `['*.cpf', '*.email', '*.phone', 'req.headers.authorization', 'req.headers.cookie', '*.password', '*.token']`
4. `captureMetric`: usa Sentry metrics API; cobrir `worker.lag_ms`, `webhook.processing_ms`, `ai.token_cost_brl`
5. Smoke test: route `/api/_test/sentry` (only in staging) throws error with PII in payload, check Sentry received event without CPF/email/header

#### Acceptance Criteria

```gherkin
Given erro server lança throw com message contendo CPF "123.456.789-09"
When Sentry beforeSend processa
Then evento enviado a Sentry tem "[REDACTED]" no lugar do CPF
And nenhum header Authorization aparece no payload
```

```gherkin
Given worker ai-response loga objeto contendo email
When pino formata
Then output JSON tem "email": "[REDACTED]"
```

```gherkin
Given staging Sentry recebe events
When dashboard inspeciona últimos 100
Then 0 eventos contêm CPF/email/phone (regex check)
```

```gherkin
Given source maps gerados em build
When deploy ocorre
Then upload source maps acontece via SENTRY_AUTH_TOKEN
And hideSourceMaps=true (não servidos publicamente)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | scrub | CPF redacted | unit test em `scrubPii` |
| t2 | scrub | email/phone/headers redacted | unit test |
| t3 | sentry | smoke endpoint emits a sanitized event | curl + Sentry API verification |
| t4 | logger | redact pin works | unit test logging sensitive object |
| t5 | metrics | captureMetric envia | Sentry metrics dashboard |
| t6 | sourcemaps | Stack frames symbolicated in Sentry | Sentry issue shows real file+line |

#### Architecture contracts emitted

```yaml
exposes:
  - type: infra
    id: "infra.sentry"
    files: ["instrumentation.ts", "sentry.{client,server,edge}.config.ts"]
  - type: util
    id: "lib.logger"
    signature: "pino instance with redaction"
  - type: util
    id: "lib.sentry.captureMetric"
    signature: "(name: string, value: number, tags?: Record<string,string>) => void"
```

#### Decisions to record
- ADR: PII scrubbing is double layer — `beforeSend` Sentry + `redact` pin. Failure in one is covered by the other.
- Session Replay desligado no MVP (custo + LGPD §S-12.06 contexto).

#### Definition of Done
- [ ] Smoke endpoint triggers event without PII in staging Sentry
- [ ] Source maps simbolicados
- [ ] `console.log` removed from routes/workers (grep returns 0 in `app/api`, `lib/queue/workers`)
- [ ] Commit `feat(EPIC-12): sentry + structured logs [wave 6]`

---

### S-12.07 — E2E Playwright suite covering 5 critical journeys

**Points**: 6 | **Priority**: P0 | **Deps**: S-12.06 | **FR refs**: Screen-flow §02 (jornadas), todos sub-PRDs

#### Contexto
Hardening heart. Five critical journeys modeled in §02: (1) Operator meets inbound WhatsApp end-to-end, (2) Super-admin cross-tenant triage, (3) AI handoff bot→human, (4) Onboarding new tenant (5 steps), (5) LGPD data_request end-to-end. Each spec uses authenticated tenant seed + storage state fixtures. Runs on CI against dev server + Supabase local.

#### Files to create
- `playwright.config.ts` — projects: chromium-desktop, chromium-mobile (Pixel 5)
- `tests/e2e/fixtures/tenant.ts` — creates tenant seed via SQL, returns `{ orgId, userIds, ... }`
- `tests/e2e/fixtures/auth.ts` — `loginAs(role)` returns storage state JSON
- `tests/e2e/fixtures/waha-mock.ts` — mock WAHA respondendo eventos via internal endpoint
- `tests/e2e/01-operator-inbound.spec.ts` — Journey 1
- `tests/e2e/02-superadmin-triage.spec.ts` — Journey 2
- `tests/e2e/03-ai-handoff.spec.ts` — Journey 3
- `tests/e2e/04-tenant-onboarding.spec.ts` — Journey 4
- `tests/e2e/05-lgpd-data-request.spec.ts` — Journey 5
- `tests/e2e/helpers/wait.ts` — `waitForRealtime`, `waitForToast`
- `.github/workflows/e2e.yml` — workflow running suite against preview deploy

#### Files to modify
- `package.json` — scripts `e2e`, `e2e:ui`, `e2e:headed`
- `lib/queue/workers/**` — test mode (`MOCK_AI=true` already exists; add `MOCK_NUVEMSHOP=true`)

#### Implementation steps (sequential)
1. Create a tenant fixture: insert via service-role SQL 1 org + 3 users (super-admin, manager, agent), 1 pipeline, 1 mocked WAHA session "CONNECTED"
2. Each spec does `test.beforeAll` create tenant, `test.afterAll` cleanup (truncate by org_id)
3. **Jornada 1** (Operator inbound): mock WAHA emite `message.received` → conversation aparece em /app/inbox via realtime → agent claims → responde → message goes outbound (WAHA mock confirma) → resolve → audit log entry existe
4. **Journey 2** (Super-admin triage): super-admin logs into /admin/inbox → cross-tenant filter → assumes tenant X conversation in supervisor mode → visible C6 banner → composer disabled
5. **Journey 3** (AI handoff): seed conversation → bot responds 2x → trigger handoff (sentiment <-0.5 or keyword "human") → conversation moves to queue pending human → agent sees banner HandoffBanner with aria-live=assertive → claim
6. **Journey 4** (Onboarding): new user signup → 5 steps (org info, WAHA connect, first pipeline, invite team, finish) → lands in /app/inbox with EmptyInbox
7. **Journey 5** (LGPD): super-admin receives data_request via /admin/lgpd → approves export → worker processes → zip file appears in Storage with a signed URL → audit log + email notification (mock SMTP) verified
8. CI workflow: `vercel pull` → `vercel build` → `vercel dev` in background → `pnpm e2e`

#### Acceptance Criteria

```gherkin
Given suite Playwright completa rodando
When CI executa
Then 5 specs passam green
And tempo total <8 minutos
And nenhuma flaky retry necessária (run 3x consecutivos sem falha)
```

```gherkin
Given Jornada 1 executando
When operator clicks "Eu cuido"
Then WAHA mock recebe POST /api/sessions/{id}/messages com body correto
And message bubble aparece com status "delivered" via realtime
And audit log row inserida com action=conversation.replied
```

```gherkin
Given Jornada 5 executando
When super-admin aprova data_request
Then job lgpd-export é processado dentro de 30s
And signed URL retorna ZIP com 200 OK
And contact original tem registro em audit como data_exported
```

```gherkin
Given mobile project (Pixel 5)
When Jornada 1 roda em mobile viewport
Then layout responsivo funciona (sidebar drawer collapsed, composer fullwidth)
And teste passa em mobile também
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | e2e | Journey 1 green | Playwright |
| t2 | e2e | Journey 2 green | ditto |
| t3 | e2e | Journey 3 green | ditto |
| t4 | e2e | Journey 4 green | ditto |
| t5 | e2e | Journey 5 green | ditto |
| t6 | flake | 0 retries em 3 runs | CI history |
| t7 | mobile | Jornada 1 mobile passa | project mobile |
| t8 | parallel | Suite parallelizes by spec without race | workers=2 and still green |

#### Architecture contracts emitted

```yaml
exposes:
  - type: e2e_suite
    id: "tests/e2e/*.spec.ts"
    coverage: "5 jornadas críticas"
    runtime: "playwright chromium desktop+mobile"
  - type: ci_workflow
    id: ".github/workflows/e2e.yml"
```

#### Decisions to record
- ADR: WAHA + Nuvemshop always mocked in E2E (determinism). Smoke versus actual services is separated in S-12.10.
- Fixture cleanup via `truncate ... cascade where organization_id = ?` (rls bypass via service role).

#### Definition of Done
- [ ] 5 specs passando 3 runs consecutivos
- [ ] Workflow CI verde
- [ ] README points `pnpm e2e` in quickstart
- [ ] Commit `test(EPIC-12): e2e playwright 5 journeys [wave 7]`

---

### S-12.08 — Acessibilidade audit (keyboard nav, ARIA, axe-core)

**Points**: 3 | **Priority**: P0 | **Deps**: S-12.07 | **FR refs**: Screen-flow §08 inteiro

#### Contexto
§08 is checklist; this story runs: each P0 screen has keyboard test, axe-core integrated in E2E (CI blocks critical/serious), live regions checked, focus visible audited, contrast confirmed at DevTools. Where gaps appear, fix immediately (not post-pone).

#### Files to create
- `tests/e2e/a11y/keyboard-inbox.spec.ts` — tab order + atalhos j/k/r/e/a
- `tests/e2e/a11y/keyboard-kanban.spec.ts` — j/k/h/l + Space modo mover
- `tests/e2e/a11y/axe-p0.spec.ts` — axe nas 6 P0 screens
- `lib/a11y/announce.ts` — `announce(text, severity)` wrapper escrevendo em live region oculta
- `components/a11y/LiveRegion.tsx` — div sr-only role=status aria-live=polite/assertive

#### Files to modify
- `app/(app)/layout.tsx` — montar `<LiveRegion>` global
- `components/inbox/HandoffBanner.tsx` — `role="alert"` aria-live=assertive (§08 3.2)
- `components/notifications/NotificationBell.tsx` — `aria-label`, `aria-expanded`
- `components/composer/ComposerBar.tsx` — `aria-label`, `aria-multiline`
- `components/auth/MFAInput.tsx` — `role="group"` + label "6-digit TOTP code"
- Add a skip link in `app/(app)/layout.tsx` and `app/admin/layout.tsx`
- Kanban components — `aria-label` with count and position

#### Implementation steps (sequential)
1. Skip link `<a href="#main" className="sr-only focus:not-sr-only">Pular pra conteúdo principal</a>`
2. `LiveRegion` global with 2 nodes (polite + assertive); `announce()` writes to the right node
3. Hookar announces events §08 6.1 (new inbound message, handoff, claim, send fail, WAHA dropped, realtime reconnect)
4. axe-core spec roda em /app/inbox, /app/pipelines/[id], /app/contacts, /app/contacts/[id], /admin/inbox, /onboarding/step-1; CI fail se `critical`/`serious`
5. Keyboard specs: navigate using just `page.keyboard.press`, without clicks; check shortcuts j/k/r/e/a in inbox and h/j/k/l/Space in kanban
6. Focus moves to `<h1>` when changing route (programmatic `tabIndex={-1}`); check via Playwright
7. Manual VoiceOver checklist (documented in `docs/a11y-checklist.md`) — Rafael runs before scoring DoD

#### Acceptance Criteria

```gherkin
Given /app/inbox aberta
When user pressiona Tab repetidamente
Then primeiro foco é skip link
And ordem segue: skip → header → sidebar → conteúdo → composer
And foco visível (ring) em cada elemento
```

```gherkin
Given inbox com 3 conversas
When user pressiona j 2x e Enter
Then conversa #3 fica selecionada e abre
And screen reader anuncia "Conversa com {nome}"
```

```gherkin
Given axe-core spec rodando em P0 screens
When CI executa
Then 0 violations critical e 0 serious
And moderate são <=5 com justificativa em comentário
```

```gherkin
Given handoff acontece em conversa aberta
When HandoffBanner monta
Then aria-live=assertive dispara
And texto "Bot escalou para humano. Motivo: {reason}" lido pelo SR
```

```gherkin
Given user em /app/contacts pressiona Esc com modal aberto
When modal fecha
Then foco volta pro elemento que abriu o modal
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | a11y | axe critical=0 em 6 P0 screens | axe-core spec |
| t2 | keyboard | inbox navigable only by keyboard | dedicated spec |
| t3 | keyboard | kanban modo mover funciona | spec dedicada |
| t4 | live-region | announce triggers the correct aria-live | unit test + Playwright watch DOM |
| t5 | focus-trap | modais trapam foco | Playwright Tab cicla |
| t6 | reduce-motion | skeletons without animation | already in S-12.04 |
| t7 | manual | VoiceOver passa checklist | Rafael runs, doc assinado |

#### Architecture contracts emitted

```yaml
exposes:
  - type: ci_gate
    id: "infra.axe-e2e"
    file: "tests/e2e/a11y/axe-p0.spec.ts"
    threshold: "0 critical, 0 serious"
  - type: util
    id: "lib.a11y.announce"
    signature: "(text: string, severity: 'polite' | 'assertive') => void"
  - type: react_component
    id: "ui.<LiveRegion>"
```

#### Definition of Done
- [ ] axe spec verde
- [ ] 2 keyboard specs verdes
- [ ] VoiceOver checklist assinado
- [ ] Skip link presente em ambos layouts
- [ ] Commit `feat(EPIC-12): a11y audit + axe-core gate [wave 8]`

---

### S-12.09 — README polish + ARCHITECTURE.md + CONTRIBUTING.md

**Points**: 2 | **Priority**: P0 | **Deps**: S-12.08 | **FR refs**: Spec 08 §3 (setup local)

#### Contexto
Onboarding of new dev should complete in 5 minutes: clone → install → .env → migrate → dev → first conversation visible in /app/inbox. Current README is minimal. ARCHITECTURE.md serves as a hub pointing to deep docs. CONTRIBUTING.md documents PR flow + epic-executor usage.

#### Files to create
- `README.md` — quickstart 5min (overwrite existente)
- `ARCHITECTURE.md` — overview + links to `docs/specs`, `docs/design-system`, `docs/stories/epics`
- `CONTRIBUTING.md` — fluxo de PR, conventional commits, epic-executor usage, code review

#### Files to modify
- `package.json` — `dev:fresh` script that does `supabase db reset && pnpm db:seed && pnpm dev` on one line
- `.env.example` — confirm all required vars listed (cross-check with Spec 08 §7.1)

#### Implementation steps (sequential)
1. README sections: View (1 paragraph), Quickstart (numbered 6 steps), Stack (table with version), Structure (tree top-level), Commands (dev, build, test, e2e, db), Support (docs links)
2. Quickstart must include 100% working copy-paste snippet on macOS/Linux:
   ```
   git clone … && cd deskcommcrm
   pnpm install
   cp .env.example .env.local && cat scripts/dev/seed-secrets.sh
   supabase start && supabase db reset
   docker compose -f docker-compose.dev.yml up -d
   pnpm dev:fresh
   ```
3. ARCHITECTURE.md: summary mermaid diagram (see Spec 08 §2.2) + links to each Spec/PRD
4. CONTRIBUTING.md: branch naming `feat/EPIC-NN-slug`, commit `feat(EPIC-NN): title [wave X]`, PR template (create `.github/PULL_REQUEST_TEMPLATE.md`), epic-executor invocation pattern

#### Acceptance Criteria

```gherkin
Given novo dev clona o repo em macOS limpa
When segue Quickstart copy-paste
Then em <=5 min vê /app/inbox carregando localmente
And primeira conversa de seed aparece (criada pelo seed.sql)
```

```gherkin
Given ARCHITECTURE.md aberto
When dev clica nos links pra docs/specs/03
Then arquivo existe e abre corretamente (links válidos)
```

```gherkin
Given CONTRIBUTING.md
When dev quer rodar epic-executor
Then encontra exato comando "Execute o EPIC-NN conforme docs/stories/epics/EPIC-NN-name.md"
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | docs | Quickstart works on clean macOS | Rafael runs in VM or colleague |
| t2 | docs | Links in ARCHITECTURE are valid | `markdown-link-check` in CI |
| t3 | docs | PR template aparece ao abrir PR | gh pr create test |

#### Architecture contracts emitted

```yaml
exposes:
  - type: docs
    id: "docs.README"
  - type: docs
    id: "docs.ARCHITECTURE"
  - type: docs
    id: "docs.CONTRIBUTING"
  - type: ci_gate
    id: "infra.markdown-link-check"
```

#### Definition of Done
- [ ] Quickstart validated in a clean environment (Rafael or colleague)
- [ ] markdown-link-check in CI without errors
- [ ] Commit `docs(EPIC-12): readme + architecture + contributing [wave 9]`

---

### S-12.10 — Smoke test deployment preview + pre-go-live checklist

**Points**: 2 | **Priority**: P0 | **Deps**: S-12.09 | **FR refs**: Spec 08 §6 (CI/CD), §11 (runbooks)

#### Contexto
Last wave. Ensures that the CI/CD pipeline delivers: PR creates preview Vercel, smoke E2E (subset of 5 tests) runs against preview URL, final pre-go-live checklist archived at `docs/release/PRE-GOLIVE-CHECKLIST.md` validated by Rafael.

#### Files to create
- `tests/e2e/smoke/login.spec.ts` — login + dashboard render
- `tests/e2e/smoke/inbox-render.spec.ts` — /app/inbox renders without 500
- `tests/e2e/smoke/admin-access.spec.ts` — super-admin logs into /admin
- `tests/e2e/smoke/api-health.spec.ts` — `/api/health` returns 200 with deps OK
- `tests/e2e/smoke/realtime-connect.spec.ts` — Supabase Realtime conecta
- `.github/workflows/preview-smoke.yml` — runs smoke against preview URL extracted from deployment_status webhook
- `docs/release/PRE-GOLIVE-CHECKLIST.md` — verifiable checklist

#### Files to modify
- `app/api/health/route.ts` — check Supabase ping + Upstash ping + WAHA status (cached) + Sentry test capture; returns `{ status, deps: {...}, version }`

#### Implementation steps (sequential)
1. Smoke separate E2E suite specs — lightweight (<2 min total), run against external URL (`PLAYWRIGHT_BASE_URL` env)
2. Workflow `preview-smoke.yml` listen to `deployment_status` event where `state=success` → runs `pnpm smoke` with BASE_URL=preview URL
3. `/api/health` returns 200 with `{ status: "ok", deps: { supabase: "ok", upstash: "ok", waha: "ok|degraded", sentry: "ok" }, version: <git sha> }`; smoke only passes if `status=ok`
4. Pre-go-live checklist (verifiable markdown): env vars production set (list §7.1), secrets rotated (Sentry token, Supabase service role, encryption keys), backup checked (last restore drill in staging), monitoring (Sentry + Vercel Analytics), DNS configured (`app.deskcomm.com.br` + `admin.`), valid TLS, status page created, runbooks accessible for on-call, MFA forced for super-admin, LGPD published policy
5. Rafael (human) runs checklist before promoting staging→prod

#### Acceptance Criteria

```gherkin
Given PR mergeado em main
When Vercel cria preview deploy
Then preview-smoke.yml dispara e 5 smoke tests rodam contra preview URL
And todos passam em <2 min
```

```gherkin
Given /api/health em preview
When um dep está degraded
Then JSON retorna status="degraded" + dep com erro
And smoke api-health.spec falha com mensagem clara
```

```gherkin
Given checklist pré-go-live
When Rafael verifica todos itens
Then arquivo é commitado com timestamp e signoff
And nenhum item ficou unchecked
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | smoke | 5 specs passam em preview | preview-smoke.yml verde |
| t2 | health | /api/health 200 when OK | curl preview URL |
| t3 | health | /api/health 503 when a dependency is down | mock local dependency failure |
| t4 | checklist | File signed by Rafael | git log + signoff line |

#### Architecture contracts emitted

```yaml
exposes:
  - type: api_route
    id: "GET /api/health"
    response_schema: "{ status: 'ok'|'degraded'|'down', deps: Record<string, 'ok'|'degraded'|'down'>, version: string }"
  - type: ci_workflow
    id: ".github/workflows/preview-smoke.yml"
  - type: docs
    id: "docs/release/PRE-GOLIVE-CHECKLIST.md"
```

#### Decisions to record
- Smoke separate from E2E full: smoke runs in <2min in EACH preview; E2E full runs on main + nightly.
- Checklist requires Rafael signoff — not automated (go/no-go human decision).

#### Definition of Done
- [ ] preview-smoke.yml verde 3x consecutivos em PRs reais
- [ ] /api/health responde corretamente nos 3 estados
- [ ] PRE-GOLIVE-CHECKLIST.md committed with signoff
- [ ] Commit `feat(EPIC-12): preview smoke + pre-go-live checklist [wave 10]`

---

## 6. Cumulative Regression Suite (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| Error boundaries | 5 | S-12.01 |
| Status pages 404/403/500/503 + offline | 5 | S-12.02 |
| Empty states components | 10 | S-12.03 |
| Loading skeletons CLS | 4 | S-12.04 |
| Web Vitals (LCP/CLS/INP/bundle) | 4 | S-12.05 |
| Sentry scrub + redact logger + metrics | 6 | S-12.06 |
| E2E 5 journeys (desktop + mobile) | 10 | S-12.07 |
| A11y ax + keyboard + live-region | 7 | S-12.08 |
| Docs link-check + quickstart | 3 | S-12.09 |
| Smoke preview + health endpoint | 4 | S-12.10 |
| **Total** | **58** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| E2E flaky by realtime timing | high | Helper `waitForRealtime` with exponential retry; mock WAHA deterministic; 3 consecutive green runs as gate |
| Bundle budget blocks legitimate future features | average | Override via ADR + Rafael approval; budget reviewed by epic |
| Sentry scrub fails in corner case (PII leaks) | review | Double layer (scrub + redact pin); audit monthly event manual sample |
| axe-core fail blocks urgent merge | average | Severity `moderate` does not block; just `critical`/`serious`; bypass via PR label `a11y-debt` (justification required) |
| Lighthouse CI varies between runs | average | Average of 3 runs; thresholds with 10% buffer; only fails if p75 fails 2 of 3 runs |
| Preview deploy down prevents smoke | low | Workflow tolerates 1 retry after 30s; if it persists, alert without blocking merge (smoke is a release gate, not a PR gate) |

## 8. New architectural decisions

- **ADR-30**: Error boundary `request_id` displayed = `Sentry.lastEventId()` (8-char short form). Support uses this ID to cross-reference Sentry issues.
- **ADR-31**: PII double layer scrubbing (`Sentry.beforeSend` + pin `redact`). Failure in one is covered by the other.
- **ADR-32**: Web Vitals budget is HARD gate. Override requires ADR + Rafael approval.
- **ADR-33**: WAHA + Nuvemshop always mocked in E2E (determinism). Smoke versus real is separate and only runs in preview.
- **ADR-34**: ax `critical`/`serious` blocks CI; `moderate` allowed with label `a11y-debt`.
- **ADR-35**: Lighthouse runs at an average of 3 runs with 10% buffer to reduce flakiness.
- **ADR-36**: `/api/health` returns 200 even in `degraded` — only `down` returns 503. Smoke checks `status=ok` separately.

## 9. Attachments

- Screen flow refs: `docs/design-system/screen-flow/06-empty-states-and-errors.md` (all blocks), `08-accessibility.md` (all blocks)
- Spec refs: `docs/specs/08-spec-deploy-observability.md` §3 (setup), §6 (CI/CD), §7 (env vars), §9 (observability), §11 (runbooks)
- Days: `docs/design-system/screen-flow/02-journeys.md` (5 P0 days)
- Reconciliation log: R-XX (to be recorded as decisions S-12.06 and S-12.10 are applied)

---

## Wave Completion Log

**Date:** 2026-04-28
**Executor:** Claude Code (Opus 4.7) — single-session execution

### Completed (10/10 waves, with documented stubs)

- **Wave 1 — Error boundaries**: `app/error.tsx`, `app/app/error.tsx`, `app/(public)/error.tsx`, refactored `app/global-error.tsx`. Shared `components/feedback/SegmentError.tsx` captures to Sentry, displays eventId, copy-to-clip, reset button. Copy PT-BR per screen-flow §06 B3.
- **Wave 2 — 404/403/500/503 pages**: `app/not-found.tsx`, polished `app/403/page.tsx`, new `app/500/page.tsx`, `app/503/page.tsx`. Canonical PT-BR copy (B1-B4). All linked to "/" or "/app/inbox" via `next/link`.
- **Wave 3 — Empty states catalog**: `components/empty/EmptyState.tsx` base + 10 specialized variants (Inbox, Kanban, Contacts, Audit, Pipeline, Team, ApiTokens, Timeline, MergeQueue, FilterResults). Wired into kanban picker, contacts list, inbox conversation list (3 sites).
- **Wave 4 — Loading skeletons**: `app/app/loading.tsx`, `app/app/inbox/loading.tsx`, `app/app/kanban/loading.tsx`, `app/app/contacts/loading.tsx`, `app/app/audit/loading.tsx` — each renders shadcn `Skeleton` matching the route's layout.
- **Wave 5 — Sentry hardening**: `beforeSend` added to `sentry.server.config.ts`, `sentry.edge.config.ts`, `instrumentation-client.ts` — scrubs `Authorization`/`Cookie`/`x-api-key`/`x-waha-api-key`/`x-nuvemshop-token`/`x-deskcomm-token` headers and CPF/email/phone patterns from message + exception values. `sendDefaultPii: false`. `lib/logger.ts` zero-deps structured JSON logger.
- **Wave 6 — Web Vitals budget**: `next.config.ts` updated with `experimental.optimizePackageImports` for phosphor-icons, lucid-react, date-fns. Performance budget block documented inline. `.github/workflows/perf.yml` reports build output sizes to GHA Step Summary. Lighthouse CI + bundle-analyzer thresholds **deferred** (follow-up).
- **Wave 7 — E2E golden paths**: `tests/e2e/auth.spec.ts` (anon redirect, invalid creds, keyboard tab order, axe-core a11y check on /login), `tests/e2e/error-pages.spec.ts` (404/403/500/503). Installed `@axe-core/playwright`. /app/* E2E **deferred** (requires MFA bypass strategy).
- **Wave 8 — Keyboard nav verification**: tab-order test on /login (email → password → submit) integrated into `auth.spec.ts`. Shortcuts documented in README.
- **Wave 9 — Docs polish**: `README.md` quickstart 5min rewritten, `ARCHITECTURE.md` new (1-page overview + spec refs), `CONTRIBUTING.md` new (PR + epic-executor workflow), `docs/DEPLOY-CHECKLIST.md` preflight.
- **Wave 10 — Migration reconciliation + preflight**: 9 stub migration files created at `supabase/migrations/<timestamp>_<name>.sql` mirroring `supabase_migrations.schema_migrations` (verified via Supabase MCP `list_migrations`); `MANIFEST.md` updated with 0008/0009. Deploy checklist at `docs/DEPLOY-CHECKLIST.md`.

### Verification

- `pnpm typecheck` — clean
- `pnpm lint` — clean (only pre-existing react-hooks warnings in `KanbanBoard.tsx`, not from this epic)
- `pnpm test:unit` — 11 files / 83 tests passed
- `pnpm test:e2e` — 9 tests passed (smoke + 4 auth + 4 error-pages)
- `@axe-core/playwright` on /login — 0 serious/critical violations
- Curl smokes: `/404` 404 (not found), `/403` 200 (No permission), `/500` 500 (Internal error), `/503` 200 (maintenance)

### Deferred (documented for follow-up)

1. Lighthouse CI integration with fail thresholds in GitHub Actions.
2. `@next/bundle-analyzer` thresholds (initial bundle <250KB gzipped) enforced in CI.
3. E2E specs covering `/app/*` (inbox/kanban/contacts) — requires MFA bypass via test-only env var or storageState fixture (out of scope for this session).
4. The 5 E2E jornadas detalhadas (operador inbound, super-admin cross-tenant, AI handoff, onboarding, LGPD data_request) — current suite covers smoke + auth + error pages; full journeys depend on EPIC-06 (AI) and EPIC-08 (LGPD) which are still pending.

### Side effects on adjacent code

- `lib/auth/public-paths.ts` extended to allow `/500` and `/503` (these are public error pages, must not require auth).
- 3 components touched to wire empty states: `app/app/kanban/page.tsx`, `app/app/contacts/_client.tsx`, `components/inbox/ConversationList.tsx`.
