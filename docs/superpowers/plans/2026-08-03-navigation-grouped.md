# Grouped Navigation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Swap three handwritten navigation lists for a single record, group the sidebar by goal, and stop the organization with a test that fails the CI when a screen without a port appears.

**Architecture:** `lib/navigation/registry.ts` becomes the single source of destinations. Sidebar, hubs (`/app/ai`, `/app/settings`) and the ⌘K palette become pure projections of it. A static test crosses `app/app/**/page.tsx` with the record in both directions.

**Tech Stack:** Next.js 16 App Router · React 19 · TypeScript strict · Tailwind · Phosphor (via `lib/ui/icons`) · Vitest.

**Spec:** `docs/superpowers/specs/2026-08-03-navigation-grouped-design.md`

## Global Constraints

- **No URLs change.** No route files move, no redirects are created (spec §7).
- Icons **always** from `@/lib/ui/icons`, never direct from `@phosphor-icons/react` (ADR-05).
- No new dependency. `cmdk` is out — the palette uses `components/ui/dialog` + `input` which already exist.
- Copy in pt-BR, for SME owners. "ANALYSIS", not "Observability".
- `minRole` of each destination mirrors the actual server-side guard of the page (spec §4.2).
- Zero `console.log` merged. `pnpm typecheck` and `pnpm lint` reset at the end of each task.
- Atomic commits per task.

---

## File Structure

**Create:**

| Archive | Responsibility |
|---|---|
| `lib/navigation/registry.ts` | Types, `NAV_GROUPS`, `NAV_DESTINATIONS`, and pure projections (`canSee`, `sidebarGroups`, `hubSections`, `searchable`) |
| `components/shell/NavHub.tsx` | Renders a sectioned hub from the registry. Consumed by `/app/ai` and `/app/settings` |
| `components/shell/CommandPalette.tsx` | ⌘K palette about `dialog` + `input` |
| `app/app/ai/page.tsx` | AI Hub (the route does not exist today) |
| `tests/unit/navigation-registry.test.ts` | Pure projections |
| `tests/unit/navigation-completeness.test.ts` | **Enforcement**: route↔registration in both directions |

**Modify:**

| Archive | Change |
|---|---|
| `lib/ui/icons.ts` | +5 icons: `Funnel`, `BookOpen`, `Key`, `UserCircle`, `ClockCounterClockwise` |
| `components/shell/Sidebar.tsx` | Derives from the record; 7 `usePermission` and the 7-branch if-chain exit |
| `app/app/settings/page.tsx` | Deriva do registro, seccionado por jornada |
| `components/shell/SearchTrigger.tsx` | `console.info` morto → abre a paleta |
| `app/app/ai/layout.tsx` | Remove `<AiSectionTabs />` |
| `app/app/templates/page.tsx` | Title → "Quick Answers" |
| `docs/doctrine/living-system.md` | Door Line in Living System Checklist |
| `CLAUDE.md` | Same line at DoD |

**Delete:** `app/app/ai/_components/AiSectionTabs.tsx` — the hub replaces it; it was the cause of the 6 invisible screens.

---

### Task 1: O registro

**Files:**
- Create: `lib/navigation/registry.ts`, `tests/unit/navigation-registry.test.ts`
- Modify: `lib/ui/icons.ts`

**Produced interfaces** (the rest of the plan depends on these exact names):

```ts
export type NavGroupId = "atendimento" | "crm" | "ia" | "canais" | "analise" | "organizacao";

export interface NavGroup { id: NavGroupId; label: string; hub?: string }

export interface NavDestination {
  href: string;
  label: string;
  description: string;
  icon: PhosphorIcon;
  group: NavGroupId;
  section?: string;
  minRole?: Role;      // ausente = viewer
  sidebar?: boolean;   // ausente = false
  healthDot?: boolean;
}

export const NAV_GROUPS: NavGroup[];
export const NAV_DESTINATIONS: NavDestination[];

export function canSee(d: NavDestination, isPlatformAdmin: boolean, role: Role | null): boolean;
export function sidebarGroups(isPlatformAdmin: boolean, role: Role | null): Array<{ group: NavGroup; items: NavDestination[] }>;
export function hubSections(group: NavGroupId, isPlatformAdmin: boolean, role: Role | null): Array<{ section: string; items: NavDestination[] }>;
export function searchable(isPlatformAdmin: boolean, role: Role | null): NavDestination[];
```

`canSee` is the only permission logic: `isPlatformAdmin || (role && ROLE_RANK[role] >= ROLE_RANK[d.minRole ?? "viewer"])`. She is the one who dispenses the seven Sidebar hooks.

**Record contents** — groups in the order of spec §5; `sidebar: true` for daily use only:

| group | label | hub |
|---|---|---|
| atendimento | ATENDIMENTO | — |
| crm | CRM | — |
| ia | AI AGENT | `/app/ai` |
| canais | CANAIS | — |
| analyze | ANALYSIS | — |
| organization | ORGANIZATION | `/app/settings` |

Destinations (`minRole` measured in spec §4.2; `S` = `sidebar: true`):

```
atendimento  S /app/inbox              Inbox              viewer   Tray
atendimento  S /app/radar              Radar              viewer   ClockCountdown
atendimento  S /app/templates          Respostas rápidas  viewer   FileText
crm          S /app/kanban             Kanban             viewer   Kanban
crm          S /app/contacts           Contatos           viewer   Users
crm          S /app/settings/tenant/pipelines  Funis      manager  Funnel
ia           S /app/ai/agents          Agentes            manager  Robot      §Montar
ia           S /app/ai/followups       Follow-ups         manager  FlowArrow  §Montar
ia           S /app/ai/routers         Roteadores         manager  Signpost   §Montar
ia             /app/ai/credentials     Credenciais        manager  Key        §Montar
ia             /app/ai/knowledge/sources Conhecimento     manager  BookOpen   §Ensinar
ia             /app/ai/memory          Memória            manager  Brain      §Ensinar
ia             /app/ai/skills          Skills             manager  PuzzlePiece §Ensinar
ia             /app/ai/cases           Casos              agent    ClipboardText §Acompanhar
ia             /app/ai/inbox           Alertas            agent    Flag       §Acompanhar
ia             /app/ai/usage           Uso e orçamento    manager  Gauge      §Acompanhar
canais       S /app/connections        Conexões           admin    PlugsConnected  healthDot
canais       S /app/integrations/nuvemshop  Nuvemshop     admin    Storefront
canais       S /app/webhooks           Webhooks           manager  WebhooksLogo
analise      S /app/metrics            Desempenho         viewer   ChartBar
analise      S /app/ai/evolution       Evolução da IA     manager  ChartLineUp
analise      S /app/audit              Audit Log          manager  ClockCounterClockwise
organizacao  S /app/team               Equipe             viewer   UsersThree   §Sua empresa
organizacao    /app/settings/tenant    Organização        admin    Buildings    §Sua empresa
organizacao    /app/settings/billing   Billing            viewer   Receipt      §Sua empresa
organizacao    /app/settings/profile   Perfil             viewer   UserCircle   §Sua conta
organizacao    /app/settings/security  Segurança          viewer   ShieldCheck  §Sua conta
organizacao    /app/settings/notifications Notificações   viewer   Bell         §Sua conta
organizacao    /app/lgpd/requests      LGPD               admin    ScalesSimple §Dados e acesso
organizacao    /app/settings/api-tokens API Tokens        admin    Lock         §Dados e acesso
```

Sections: AI uses `Montar o agente` / `Ensinar o agente` / `Acompanhar o agente`. Organization uses `Sua conta` / `Sua empresa` / `Dados e acesso`. The Organization hub link (`Configurações`) is injected by the sidebar from `NavGroup.hub`, it is not a duplicate target.

- [ ] **Step 1** — add the 5 icons to `lib/ui/icons.ts`, keeping the file section comments.
- [ ] **Step 2** — write `tests/unit/navigation-registry.test.ts` covering: (a) `canSee` denies manager in destination admin and always accepts platform admin; (b) `sidebarGroups` returns only `sidebar:true`, in the order of `NAV_GROUPS`, and **omits group that was left empty** due to permission; (c) `hubSections("ia", …)` returns the 3 sections in the declared order; (d) duplicate href in the registry is an error.
- [ ] **Step 3** — run: `pnpm vitest run tests/unit/navigation-registry.test.ts`. Expected: **FAIL** (module does not exist).
- [ ] **Step 4** — write `lib/navigation/registry.ts`.
- [ ] **Step 5** — run the same command. Expected: **PASS**.
- [ ] **Step 6** — `pnpm typecheck && pnpm lint`; commit `feat(nav): registro único de navegação`.

---

### Task 2: The test that stops the mess from coming back

**Files:** Create `tests/unit/navigation-completeness.test.ts`

**Consumes:** `NAV_DESTINATIONS` (Task 1).

Testing is the core of the "I don't want to rearrange every time" request. Two senses:

1. **Every route has a port** — scans `app/app/**/page.tsx`, derives the route, ignores dynamic segments (`[id]`) and what is in `NAV_ALLOWLIST`. Fails if there is a route left outside the registry.
2. **Every destination exists** — fails if a `href` in the record does not have a corresponding `page.tsx` (dead link).

**Scope: `app/app/**` only.** The platform admin (`app/admin/`), onboarding (`app/onboarding/`) and public pages have their own navigation and are outside — checked: none of them live under `app/app/`.

`NAV_ALLOWLIST` lives in the test itself, with **one comment per entry** explaining why that route is not a navigation destination. Initial entries, all checked in HEAD:

- `/app` — `app/app/page.tsx` is `redirect("/app/inbox")`
- `/app/settings/tenant/whatsapp` — redirect legado para `/app/connections`
- `/app/team/invite` — sub-flow reached from within Team

Routes with `[` in the path are ignored by rule, not by allowlist.

- [ ] **Step 1** — write the test.
- [ ] **Step 2** — run: `pnpm vitest run tests/unit/navigation-completeness.test.ts`. Expected: **PASS**.
- [ ] **Step 3 — prove that it bites.** Comment a registry entry (e.g.: `/app/ai/usage`), run again. Expected: **FAIL** naming route orphaned. Restore. *A test that never turns red proves nothing* — this step is not optional.
- [ ] **Step 4** — commit `test(nav): CI falha quando nasce tela sem porta`.

---

### Task 3: Sidebar agrupado

**Files:** Modify `components/shell/Sidebar.tsx`; Create `tests/unit/sidebar-groups.test.tsx`

**Consumes:** `sidebarGroups` (Task 1).

Add from the file: `NAV_ITEMS`, the 7 `usePermission`, the 7-branch if-chain (lines 44-50 and 86-94 of the original). Enter: a `useAuth()` and `sidebarGroups(user.is_platform_admin, activeOrg?.role ?? null)`.

Preserve without regression: logo/branding (`branding()`, including `<img>`'s comment on self-hoster), collapsed state, `ConnectionHealthDot` in Connections, `aria-current`, `title` in collapsed mode.

**Collapsed:** the group titles disappear (they become `<hr>` separator), the icons remain — 6 titles at 64px wide would be unreadable.

- [ ] **Step 1** — test: renders titles in the right order; a `agent` does not see the entire CHANNELS group (all destinations are manager+); collapsed does not render any title.
- [ ] **Step 2** — run. Expected: **FAIL**.
- [ ] **Step 3** — rewrite the Sidebar.
- [ ] **Step 4** — run. Expected: **PASS**. `pnpm typecheck && pnpm lint`.
- [ ] **Step 5** — commit `feat(nav): sidebar agrupado por objetivo`.

---

### Task 4: Hubs per journey

**Files:** Create `components/shell/NavHub.tsx`, `app/app/ai/page.tsx`; Modify `app/app/settings/page.tsx`, `app/app/ai/layout.tsx`; Delete `app/app/ai/_components/AiSectionTabs.tsx`

**Consumes:** `hubSections` (Task 1).

`NavHub` receives `{ group, title, subtitle }`, solves the role via `requireAuth`/`resolveActiveOrg` on the server, and renders sections with `<h2>` + card grid (label + description), following the card that `settings/page.tsx` already uses — don't invent a new look.

`app/app/settings/page.tsx` becomes a call from `NavHub group="organizacao"`; the hardcoded `LINKS` and duplicate cards (Connections, Audit Log) disappear.

`app/app/ai/layout.tsx` loses `<AiSectionTabs />`. Confirm that `/app/ai` does not collide with an existing route before creating the page.

- [ ] **Step 1** — test `tests/unit/nav-hub.test.tsx`: AI hub renders the 3 sections in order and does not show destination above the paper.
- [ ] **Step 2** — run. Expected: **FAIL**.
- [ ] **Step 3** — implement `NavHub`, create `/app/ai/page.tsx` (checked: does not exist today, no collision), rewrite `settings/page.tsx`, clean up the layout, delete `AiSectionTabs.tsx`.
- [ ] **Step 4** — run suite + `pnpm typecheck && pnpm lint`. The Task 2 test should remain green (the new hub `/app/ai` must be in the registry as `hub`, not as a destination — adjust allowlist if necessary, **with comment**).
- [ ] **Step 5** — commit `feat(nav): hubs de IA e Organização por jornada`.

---

### Task 5: Live ⌘K

**Files:** Create `components/shell/CommandPalette.tsx`; Modify `components/shell/SearchTrigger.tsx`; Create `tests/unit/command-palette.test.tsx`

**Consumes:** `searchable` (Task 1).

About `components/ui/dialog` + `input`. No `cmdk`. Case/accent-insensitive search in `label + description`; ↑↓ move, Enter navigates (`router.push`), Esc closes. Empty shows the destinations in the Care group as a starting point.

Scope v1: **navigation only** — does not search for contact, conversation or lead.

Accessibility is not optional: `role="dialog"`, focus on input when opening, focus returned to trigger when closing, `aria-activedescendant` on highlighted item.

- [ ] **Step 1** — test: typing "knowledge" finds "Knowledge"; typing "budget" (without accent) finds "Usage and budget"; a `agent` does not see result that requires admin.
- [ ] **Step 2** — run. Expected: **FAIL**.
- [ ] **Step 3** — implement the palette; `SearchTrigger` now opens it (remove `console.info` and `eslint-disable` together).
- [ ] **Step 4** — run. Expected: **PASS**. `pnpm typecheck && pnpm lint`.
- [ ] **Step 5** — commit `feat(nav): ⌘K deixa de ser promessa vazia`.

---

### Task 6: Quick responses + doctrine

**Files:** Modify `app/app/templates/page.tsx`, `docs/doctrine/living-system.md`, `CLAUDE.md`

Title and subtitle of `/app/templates` → "Quick responses" (spec §5.1: releases the name "Templates" for that of Meta, which PR #105 brings). The URL **doesn't** change.

In the Living System Checklist and the DoD, the missing line:

```
[ ] Por qual porta se chega até mim?  (entrada no registro de navegação, ou allowlist justificada)
```

Record in `sistema-vivo.md` that the mechanical enforcement provided in line 111 **was triggered** — with the reason (7 screens reachable only from the inside, 1 orphan) and the artifact (`navegacao-completude.test.ts`), updating the Enforcement table.

- [ ] **Step 1** — apply the three edits.
- [ ] **Step 2** — `pnpm typecheck && pnpm lint`; commit `docs(nav): a doutrina passa a exigir a porta, não só a tela`.

---

### Task 7: Screen test (DoD item 12)

**Files:** Create `tests/e2e/navigation.spec.ts`

`curl` doesn't count — Visual QA doctrine requires proof on the screen, as a layman would.

- [ ] **Step 1** — raise environment: `next build` + `next start` (not `next dev`), bench from `baseline.sql`, seed via `scripts/seed-e2e-credentials.ts`.
- [ ] **Step 2** — E2E spec that logs in and proves, **on the screen**: (a) the 6 group titles appear in order; (b) "Funnels" is reachable **without going through Settings**; (c) “Knowledge” is reachable from the AI hub; (d) ⌘K opens, filters and navigates.
- [ ] **Step 3** — rotate; screenshot of the new sidebar and AI hub at `.superpowers/evidence/`.
- [ ] **Step 4** — run the entire unit suite + `pnpm typecheck` + `pnpm lint`.
- [ ] **Step 5** — commit `test(nav): prova pela tela do sidebar agrupado e dos hubs`.

---

## Order and dependencies

Task 1 unlocks everything. 2→3→4→5 depend solely on it and can be done in written order. 6 is independent. 7 closes, after 3, 4 and 5.

## Definition of Done

The 9 criteria of spec §12, plus: `pnpm test:unit` green, `pnpm typecheck` and `pnpm lint` reset, visual evidence at `.superpowers/evidence/`.

**Do not push.** The repo has a governance hook (`DESKCOMM_GOV_PHASE_MERGE`) and push is Rafael's decision.
