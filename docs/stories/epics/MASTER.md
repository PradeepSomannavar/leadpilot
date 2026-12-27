---
title: Master Plan — DeskcommCRM MVP-B Implementation
version: 1.0
status: active
date: 2026-04-28
owner: Rafael Melgaço
total_epics: 13
estimated_total_stories: 128
estimated_total_points: 380
estimated_calendar: 8-12 semanas
---

# Master Plan — DeskcommCRM MVP-B Implementation

> **For Rafael (human)**: this is the index of ALL MVP-B epics. To run autonomously: `clear` the chat, open a new one, and send `Execute o EPIC-NN-name conforme docs/stories/epics/EPIC-NN-name.md` invoking the skill `epic-executor`.
>
> **For epic-executor**: this file is the catalog. Each epic has its own `.md` file in `docs/stories/epics/EPIC-NN-name.md`. Read the target epic file before starting Phase 0.

## 1. Execution principles

1. **Execution order respects dependencies** (see graph §3). Do not run EPIC-03 before EPIC-01 — it breaks contracts.
2. **Each epic produces architecture contracts** (in §4 of the epic file) that are available to the next ones.
3. **Each wave (story) passes through the gate**: build → QA → fix → regression → checkpoint.
4. **State file persiste** em `.epic-executor/{epic-id}-state.yaml` — permite resume.
5. **Cumulative regression**: each wave runs tests from ALL previous waves of the epic + smoke tests from previous epics via API.
6. **Mode A (≤15 stories)** within Claude Code — all 13 epics are sized for Mode A.

## 2. Epic catalog

| # | ID | Name | Stories | Points | Priority | Status | Archive |
|---|---|---|---|---|---|---|---|
| 0 | EPIC-00 | Foundation & Tooling | 8 | 21 | P0 | ✅ completed | `EPIC-00-foundation.md` |
| 1 | EPIC-01 | Auth & App Shell | 12 | 38 | P0 | ✅ completed | `EPIC-01-auth-app-shell.md` |
| 2 | EPIC-02 | Tenant Onboarding | 8 | 26 | P0 | ✅ completed (partial: WhatsApp QR build-only) | `EPIC-02-onboarding.md` |
| 3 | EPIC-03 | Inbox + Messaging | 15 | 55 | P0 | ✅ completed (partial: WhatsApp E2E send/receive needs WAHA with session WhatsApp active) | `EPIC-03-inbox-messaging.md` |
| 4 | EPIC-04 | Pipeline Kanban | 10 | 34 | P0 | ✅ completed | `EPIC-04-kanban.md` |
| 5 | EPIC-05 | Customer 360 + Contacts | 9 | 28 | P0 | ✅ completed (partial: merge resolve + CPF encryption deferred) | `EPIC-05-customer-360.md` |
| 6 | EPIC-06 | AI Agent + RAG | 12 | 42 | P0 | pending (Phase 3 gated) | `EPIC-06-ai-rag.md` |
| 7 | EPIC-07 | Nuvemshop Integration | 11 | 36 | P0 | ✅ completed (env-empty-ready) | `EPIC-07-nuvemshop.md` |
| 8 | EPIC-08 | LGPD Compliance | 8 | 26 | P0 | pending (Phase 3 gated) | `EPIC-08-lgpd.md` |
| 9 | EPIC-09 | Team & Permissions | 7 | 19 | P0 | ✅ completed (env-empty-ready) | `EPIC-09-team.md` |
| 10 | EPIC-10 | Audit & Settings | 9 | 26 | P0 | ✅ completed (partial: notification_prefs stubbed; sessions/storage/email change deferred) | `EPIC-10-audit-settings.md` |
| 11 | EPIC-11 | Super-Admin Platform | 14 | 48 | P0 | pending (Phase 3 gated) | `EPIC-11-admin-platform.md` |
| 12 | EPIC-12 | Hardening + E2E + Polish | 10 | 31 | P0 | ✅ completed (partial: Lighthouse CI + bundle-analyzer + /app/* E2E deferred) | `EPIC-12-hardening.md` |
| 13 | EPIC-13 | AI Agents Module (MCP + multi-provider) | 12 | 44 | P0 | pending | `EPIC-13-ai-agents-module.md` |

**Totais**: 13 epics · 133 stories · ~430 points

## 3. Dependency graph

```mermaid
graph TD
  E00[EPIC-00 Foundation]
  E01[EPIC-01 Auth & Shell]
  E02[EPIC-02 Onboarding]
  E03[EPIC-03 Inbox + Messaging]
  E04[EPIC-04 Kanban]
  E05[EPIC-05 Customer 360]
  E06[EPIC-06 AI + RAG]
  E07[EPIC-07 Nuvemshop]
  E08[EPIC-08 LGPD]
  E09[EPIC-09 Team]
  E10[EPIC-10 Audit + Settings]
  E11[EPIC-11 Admin Platform]
  E12[EPIC-12 Hardening]

  E00 --> E01
  E01 --> E02
  E01 --> E03
  E01 --> E04
  E01 --> E05
  E01 --> E09
  E01 --> E10
  E03 --> E06
  E05 --> E07
  E07 --> E08
  E03 --> E11
  E04 --> E11
  E05 --> E11
  E10 --> E11

  E02 --> E12
  E03 --> E12
  E04 --> E12
  E05 --> E12
  E06 --> E12
  E07 --> E12
  E08 --> E12
  E09 --> E12
  E10 --> E12
  E11 --> E12
```

## 4. Recommended order of execution

### Fase A — Foundation (1 epic, sequencial)
1. **EPIC-00** Foundation & Tooling

### Fase B — Auth & Shell (1 epic, sequencial)
2. **EPIC-01** Auth & App Shell

### Phase C — Core Operations (4 epics, can be parallelized in different sessions)
3. **EPIC-02** Onboarding
4. **EPIC-03** Inbox + Messaging *(product heart — priority within the phase)*
5. **EPIC-04** Kanban Pipeline
6. **EPIC-05** Customer 360 + Contacts

### Phase D — Differentiators (3 epics, parallelizable)
7. **EPIC-06** AI + RAG (depends on E03)
8. **EPIC-07** Nuvemshop (depends on E05)
9. **EPIC-09** Team

### Phase E — Compliance (depends on Nuvemshop)
10. **EPIC-08** LGPD Compliance

### Phase F — Operational (parallelizable after Phase C)
11. **EPIC-10** Audit & Settings

### Phase G — Admin Platform (depends on E03, E04, E05, E10)
12. **EPIC-11** Super-Admin Platform

### Phase H — Hardening (final)
13. **EPIC-12** Hardening + E2E + Polish

## 5. How to run (instructions for humans)

### Initial setup (one time)
```bash
# Garantir que dev server tá rodando
pnpm dev   # http://localhost:3001

# Garantir que migrations 0001-0007 foram aplicadas no Supabase
# (já estão — vide supabase/migrations/MANIFEST.md)
```

### For each epic (sequential execution recommended)
```
clear                                            # esvazia chat
/skill epic-executor                             # carrega skill
Execute o EPIC-00 conforme docs/stories/epics/EPIC-00-foundation.md
```

The epic-executor will:
1. Read the epic file
2. Show execution plan (Wave 1, 2, ...)
3. Request confirmation 1× (only human interaction)
4. Run autonomously: build → QA → fix → regression → checkpoint per wave
5. Reportar progresso ao final + commits feitos

### Resume after pause/escalation
```
Resume o EPIC-XX
```

## 6. Architecture Contracts globais (snapshot)

Contracts that become available after each epic. Use this to reason about what is ready.

### After EPIC-00
- `hook.useApiClient` — HTTP wrapper with idempotency-key
- `hook.useRealtimeChannel` — Realtime primitive
- `hook.useTheme` — light/dark/system
- `lib.toast` — sonner wired
- `lib.phosphor` — icons available
- `infra.tanstack-query` — provider configurado
- `infra.test-runner` — Playwright + Vitest

### After EPIC-01
- `hook.useAuth`, `hook.useUser`, `hook.usePermission`
- `api.POST /api/v1/auth/login`, `/logout`, `/mfa/*`, `/recovery`
- `middleware.ts` — protection of authenticated routes
- `app/(app)/layout.tsx` — shell with sidebar + topbar + theme toggle
- `ui.<Sidebar>`, `<TopBar>`, `<UserMenu>`, `<TenantSwitcher>`
- `route./login`, `/login/mfa`, `/login/recovery`
- 401 → redirect global

### After EPIC-02
- `route./onboarding/*` (5 steps)
- `api.POST /api/v1/onboarding/*`
- `tenant.onboarding_state` jsonb populado

### After EPIC-03
- `route./app/inbox`, `/app/inbox/[id]`
- `api.POST /api/v1/conversations/*`, `/messages/*`
- `realtime.inbox-{org_id}`, `messages-{conv_id}`, `typing-{conv_id}`
- `hook.useConversationsRealtime`, `useMessagesRealtime`, `useSendMessage`, `useClaimConversation`
- `ui.<ConversationList>`, `<ChatThread>`, `<MessageBubble>`, `<Composer>`, `<CRMSidePanel>`
- Atalhos: `j/k/r/e/a/?`

### After EPIC-04
- `route./app/pipelines/[id]`
- `api.POST /api/v1/leads/:id/move`, `/win`, `/lose`, `/bulk`
- `realtime.kanban-{pipeline_id}`
- `hook.useBoard`, `useMoveCard`, `useBulkAction`
- `ui.<KanbanBoard>`, `<KanbanCard>`, `<StageColumn>`

### After EPIC-05
- `route./app/contacts`, `/app/contacts/[id]`, `/app/contacts/[id]/timeline`
- `api.POST /api/v1/contacts/*`, `/lgpd/anonymize`
- `hook.useContact`, `useTimeline`, `useAnonymizeContact`
- `ui.<ContactCard>`, `<TimelineView>`, `<MergeQueue>`

### After EPIC-06
- `route./app/ai/agents`, `/app/ai/knowledge`, `/app/ai/usage`
- `api.POST /api/v1/ai/*`, bot workers + sentiment + RAG indexer
- `hook.useAgent`, `useKnowledgeSources`, `useAiUsage`
- `worker.ai-response`, `ai-sentiment`, `rag-indexer`
- `event.ai.responded`, `ai.handoff_triggered`, `ai.sentiment_alert`

### After EPIC-07
- `route./app/integrations/nuvemshop`
- `api.GET/POST /api/v1/integrations/nuvemshop/*` + 8 webhook receivers
- `worker.nuvemshop-sync`, `nuvemshop-webhook-handler`
- Server Action `connectNuvemshop` (R-05)

### After EPIC-08
- `route./app/lgpd/requests`, `/app/lgpd/requests/[id]`
- `api.POST /api/v1/lgpd/data-request`, `/redact`
- `worker.lgpd-export`, `lgpd-redact`
- 3 webhook receivers Nuvemshop LGPD

### After EPIC-09
- `route./app/team`, `/app/team/invite`
- `api.POST /api/v1/team/invite`, `/role`, `/revoke`

### After EPIC-10
- `route./app/audit`, `/app/settings/*`
- `api.GET /api/v1/audit`, `/settings/*`

### After EPIC-11
- `route./admin/*` (14 routes)
- `api.GET/POST /api/v1/admin/*`
- `realtime.admin-inbox-{platform_admin_id}`, `tenant-health-{id}`
- Cross-tenant queries with `fn_is_platform_admin()` bypass

### After EPIC-12
- E2E suite Playwright complete (smoke + golden paths)
- Error boundaries + 404/403/500 pages
- Empty states + loading orchestration
- Performance verified (Core Web Vitals)
- Sentry catching errors in prod
- README + onboarding docs polish

## 7. Snowball bug management

Each wave runs cumulative regression suite. If a wave breaks something from previous waves:
1. Fix loop bound in 3 attempts
2. After 3, escalation halt → Rafael reviews
3. State file `.epic-executor/{epic-id}-state.yaml` allows resume after manual fix

## 8. Attachments

- Canonical template: `docs/stories/epics/TEMPLATE.md`
- Reconciliation log: `docs/specs/RECONCILIATION-LOG.md`
- Spec 09 (integration contract): `docs/specs/09-spec-frontend-backend-integration.md`
- Screen inventory: `docs/design-system/screen-flow/03-screen-inventory.md`
- Design system: `docs/design-system/`
