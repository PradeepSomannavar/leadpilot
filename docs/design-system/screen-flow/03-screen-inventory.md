---
title: Exhaustive Screen Inventory
parent: README.md
fonte: 01-sitemap.md + Sub-PRDs
version: 0.1
date: 2026-04-28
---

# 03 — Screen Inventory

> Exhaustive table of all mapped screens. Each line = a unique screen. Explicit states per screen. Total 95 screens. Key components referenced by Sub-PRDs.

> **This doc is a PLAN, not a map of what exists.** It was written on 2026-04-28 and the
> implementation diverged from it in both directions. What the plan predicted and does not yet exist, and the
> that exists and the plan did not foresee, are measured in **[Reconciliation with disk](#reconciliação-com-o-disco)**,
> at the end of the file. Anyone who wants to know which screens the product HAS today read
> `lib/navigation/registry.ts` — this is the living record, required by screen and monitored by
> `tests/unit/navegacao-completude.test.ts`.

## Convention

- **Standard** states considered for ALL authenticated screens: `default | loading | empty | error | no-permission`. We only list the **additional or notable** ones per screen.
- **Componentes** abreviados; specs completas em `docs/specs/`.
- **RT** = realtime channel.
- **Prio**: P0/P1/P2.

## A. Public + Auth (5 screens)

| # | Path | Persona | Estados | Componentes | RT | Prio | Deps |
|---|---|---|---|---|---|---|---|
| 1 | `/` | all | default, loading | `<MarketingLanding>` | — | P2 | — |
| 2 | `/login` | all | default, error (invalid creds), loading, locked (rate-limit) | `<LoginForm>` | — | P0 | Sub-PRD 01 §3.1 |
| 3 | `/login/mfa` | all | default, error (wrong TOTP), expired-session | `<TOTPInput>`, `<UseRecoveryCodeLink>` | — | P0 | ditto |
| 4 | `/login/recovery` | all | default, error, used-code | `<RecoveryCodeForm>` | — | P1 | ditto |
| 5 | `/logout` | all | redirect | — | — | P0 | — |

## B. Onboarding (8 screens)

| # | Path | Persona | States | Components | RT | Prio |
|---|---|---|---|---|---|---|
| 6 | `/onboarding/welcome` | P3 | default, terms-not-accepted | `<TermsCheckbox>`, `<SetPasswordForm>` | — | P0 |
| 7 | `/onboarding/mfa-setup` | P3 admin, P2 | default, qr-loading, totp-invalid, success | `<TOTPSetup>`, `<RecoveryCodesPanel>` | — | P0 |
| 8 | `/onboarding/connect-whatsapp` | P3 | qr-loading, scan-qr, expired (60s), connected, failed | `<ChannelSessionCard>`, `<QRCodePanel>` | sim | P0 |
| 9 | `/onboarding/connect-nuvemshop` | P3 | default, redirecting, callback-success, callback-error, scopes-missing | `<NuvemshopConnectButton>`, `<SyncProgressBar>` | — | P0 |
| 10 | `/onboarding/configure-ai` | P3 | default, ingestion-pending, ingestion-success, error | `<PromptTemplateSelector>`, `<KnowledgeUploader>` | — | P1 |
| 11 | `/onboarding/invite-team` | P3 | default, sending, sent, partial-failure | `<InviteForm>`, `<InviteList>` | — | P1 |
| 12 | `/onboarding/done` | P3, P4 | default | `<OnboardingDone>`, `<NextStepsChecklist>` | — | P0 |
| 13 | `/onboarding` (router resolve) | todos | redirect-by-state | — | — | P0 |

## C. App tenant — Inbox (2 telas + 1 sub-state)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 14 | `/app/inbox` | P1, P3, P4 | default, empty (1ª conversa), loading, offline (banner), filter-no-results | `<ConversationList>`, `<FilterTabs>`, `<EmptyInbox>` | sim | P0 |
| 15 | `/app/inbox/[conversationId]` | idem | default, loading thread, message-failed, contact-anonymized, blocked-contact, no-permission | `<ChatThread>`, `<ComposerBar>`, `<CRMSidePanel>`, `<HandoffBanner>`, `<SentimentBadge>`, `<MessageBubble[type]>` | sim (thread + presence) | P0 |
| — | (sub-state) Composer | — | composing, sending, send-failed, attachments-uploading, voice-recording (P2) | `<ComposerBar>` | — | P0 |

## D. App tenant — Pipelines (6 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 16 | `/app/pipelines` | P3, P4 (manager+) | default, empty (seeded default pipeline only) | `<PipelineList>` | — | P1 |
| 17 | `/app/pipelines/[pipelineId]` | P1, P3, P4 | default, empty (no leads), loading, drag-conflict, bulk-mode | `<KanbanBoard>`, `<KanbanColumn>`, `<KanbanCard>`, `<BulkActionBar>` | yes | P0 |
| 18 | `/app/pipelines/[pipelineId]/settings` | manager+ | default, edit-vocabulary, save-error | `<PipelineSettingsForm>` | — | P1 |
| 19 | `/app/pipelines/[pipelineId]/stages` | manager+ | default, drag-reorder, has-leads-cannot-delete | `<StagesEditor>` | — | P1 |
| 20 | `/app/pipelines/[pipelineId]/custom-fields` | manager+ | default, schema-conflict, max-fields (30) | `<CustomFieldsEditor>` | — | P1 |
| 21 | `/app/pipelines/new` | manager+ | default, name-conflict | `<NewPipelineWizard>` | — | P1 |

## E. App tenant — Contacts (8 screens)

| # | Path | Persona | States | Components | RT | Prio |
|---|---|---|---|---|---|---|
| 22 | `/app/contacts` | P1, P3, P4 | default, empty, loading, filter-no-results | `<ContactList>`, `<FilterBar>` | — | P1 |
| 23 | `/app/contacts/[id]` | idem | default, loading, anonymized, blocked, merged-tombstone | `<ContactHeader>`, `<Customer360Panel>` | sim | P0 |
| 24 | `/app/contacts/[id]/timeline` | idem | default, empty, loading-more, filter | `<TimelineView>`, `<ActivityCard[type]>` | sim | P0 |
| 25 | `/app/contacts/[id]/orders` | idem | default, empty, error-fetching | `<OrdersTable>` | — | P1 |
| 26 | `/app/contacts/[id]/conversations` | idem | default, empty | `<ConversationsList>` | — | P1 |
| 27 | `/app/contacts/[id]/consent` | manager+ | default, edit-mode, audit-history | `<ConsentMatrix>` | — | P1 |
| 28 | `/app/contacts/merge-queue` | manager+, P2 | default, empty, processing-batch | `<MergeQueueList>` | sim | P1 |
| 29 | `/app/contacts/merge-queue/[mergeId]` | manager+, P2 | default, side-by-side-diff, conflict-resolved, irreversible-confirm | `<MergeDiffView>`, `<MergeConfirmDialog>` | — | P1 |

## F. App tenant — Orders (2 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 30 | `/app/orders` | P1, P3, P4 | default, empty, sync-pending | `<OrdersTable>`, `<NuvemshopBadge>` | — | P1 |
| 31 | `/app/orders/[id]` | idem | default, loading, payload-stale | `<OrderDetail>`, `<OrderTimeline>` | — | P1 |

## G. App tenant — IA (11 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 32 | `/app/ai/agents` | P3 admin | default, empty (1 default), inactive | `<AgentsList>` | — | P1 |
| 33 | `/app/ai/agents/[id]` | P3 admin | default, edit-mode, save-error, diff-vs-prod | `<AgentEditor>`, `<SystemPromptEditor>`, `<GuardrailsEditor>` | — | P1 |
| 34 | `/app/ai/agents/new` | P3 admin | default, validation-error | `<AgentWizard>` | — | P2 |
| 35 | `/app/ai/knowledge` | manager+ | default, source-counts | `<KnowledgeOverview>` | — | P1 |
| 36 | `/app/ai/knowledge/sources` | manager+ | default, indexing, indexing-failed | `<SourcesList>` | yes (status) | P1 |
| 37 | `/app/ai/knowledge/sources/faq` | manager+ | default, edit, version-history | `<FAQEditor>`, `<VersionTimeline>` | — | P1 |
| 38 | `/app/ai/knowledge/sources/policies` | manager+ | default, uploading, parse-failed | `<PolicyUploader>` | — | P1 |
| 39 | `/app/ai/knowledge/sources/catalog` | manager+ | default, sync-paused, sync-active | `<CatalogSyncStatus>` | yes | P1 |
| 40 | `/app/ai/knowledge/sources/conversations` | manager+ | default, opt-in-required, anonymization-pending | `<ConversationsRAGSelector>` | — | P1 |
| 41 | `/app/ai/usage` | P3 admin | default, near-budget (80%), over-budget | `<UsageDashboard>`, `<CostChart>` | yes | P1 |
| 42 | `/app/ai/budget` | P3 admin | default, edit, save-error | `<BudgetForm>` | — | P1 |

## H. App tenant — Integrations (10 screens)

| # | Path | Persona | States | Components | RT | Prio |
|---|---|---|---|---|---|---|
| 43 | `/app/integrations` | P3 admin | default, all-disconnected (warning) | `<IntegrationCards>` | — | P0 |
| 44 | `/app/integrations/whatsapp` | P3 admin | default, no-sessions, all-failed | `<SessionsList>` | sim | P0 |
| 45 | `/app/integrations/whatsapp/[id]` | P3 admin | working, scan-qr, stopped, failed, banned (suspeita) | `<SessionDetail>`, `<SessionMetrics>` | sim | P0 |
| 46 | `/app/integrations/whatsapp/[id]/qr` | P3 admin | qr-loading, scan-qr, expired, connected | `<QRCodePanel>` | sim (polling) | P0 |
| 47 | `/app/integrations/whatsapp/new` | P3 admin | name-input, creating, qr-ready | `<NewSessionWizard>` | — | P0 |
| 48 | `/app/integrations/nuvemshop` | P3 admin | connected, token-expired, no-permission, disconnected | `<NuvemshopStatus>` | — | P0 |
| 49 | `/app/integrations/nuvemshop/connect` | P3 admin | redirecting, callback-success, callback-error | `<OAuthFlow>` | — | P0 |
| 50 | `/app/integrations/nuvemshop/sync` | P3 admin | idle, in-progress (with %), completed, failed | `<SyncProgressPanel>` | yes | P1 |
| 51 | `/app/integrations/nuvemshop/webhooks` | P3 admin | default, dead-letter-items, retry-pending | `<WebhookEventsTable>`, `<DeadLetterList>` | — | P1 |
| 52 | `/app/integrations/nuvemshop/mapping` | P3 admin | default, edit, save-conflict | `<StageMappingEditor>` | — | P1 |

## I. App tenant — Team (3 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 53 | `/app/team` | P3 admin | default, empty (admin only), pending-invites | `<TeamList>`, `<PresenceDot>` | yes | P1 |
| 54 | `/app/team/invite` | P3 admin | default, sending, partial-failure | `<InviteForm>` | — | P1 |
| 55 | `/app/team/[userId]` | P3 admin | default, can-revoke, last-admin-cannot-remove | `<UserDetail>` | — | P2 |

## J. App tenant — Audit (2 screens)

| # | Path | Persona | States | Components | RT | Prio |
|---|---|---|---|---|---|---|
| 56 | `/app/audit` | P3 admin | default, empty, filter-applied, csv-exporting | `<AuditTable>`, `<AuditFilters>` | — | P1 |
| 57 | `/app/audit/[id]` | P3 admin | default, redacted-fields, raw-payload | `<AuditEntryDetail>` | — | P1 |

## K. App tenant — LGPD (5 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 58 | `/app/lgpd` | P3 admin | default, no-pending, alarm-d+5 | `<LGPDOverview>` | — | P0 |
| 59 | `/app/lgpd/requests` | P3 admin | default, empty, filter (status) | `<LGPDRequestList>` | sim | P0 |
| 60 | `/app/lgpd/requests/[id]` | P3 admin | received, processing, completed, failed, expired | `<LGPDRequestDetail>`, `<ExportPreview>`, `<SLATimeline>` | sim | P0 |
| 61 | `/app/lgpd/redact` | P3 admin | default, search-contact, confirm-irreversible, processing | `<RedactWizard>` | — | P0 |
| 62 | `/app/lgpd/consent` | P3 admin | default, audit-trail | `<ConsentDashboard>` | — | P1 |

## L. App tenant — Settings (10 telas)

| # | Path | Persona | Estados | Componentes | RT | Prio |
|---|---|---|---|---|---|---|
| 63 | `/app/settings/profile` | all | default, save-success, save-error | `<ProfileForm>` | — | P0 |
| 64 | `/app/settings/notifications` | all | default, push-permission-denied | `<NotificationsForm>` | — | P1 |
| 65 | `/app/settings/security` | all | default | `<SecurityOverview>` | — | P0 |
| 66 | `/app/settings/security/mfa` | all | enabled, disabled, regenerate-codes | `<MFASettings>` | — | P0 |
| 67 | `/app/settings/security/sessions` | all | default, revoke-confirm | `<ActiveSessionsList>` | — | P1 |
| 68 | `/app/settings/tenant` | P3 admin | default, edit | `<TenantSettingsForm>` | — | P1 |
| 69 | `/app/settings/tenant/vocabulary` | manager+ | default, edit, propagating | `<VocabularyEditor>` | — | P1 |
| 70 | `/app/settings/marca` | P3 admin | default, type-preview, invalid-hex (Save disabled), saved | `app/app/settings/marca/_form.tsx` + `<TiraDeTons>` | — | **delivered** |
| 71 | `/app/settings/api-tokens` | P3 admin | default, create-once-shown, revoke | `<APITokensList>`, `<TokenRevealDialog>` | — | P1 |
| 72 | `/app/settings/billing` | P3 admin | default (Phase 2) | `<BillingDashboard>` | — | P2 |

> **Correction from 2026-08-14 on line 70.** She inventoried `/app/settings/tenant/branding` with
> `<BrandingForm>` and logo upload. **This route never existed**, and anyone looking for it would conclude
> that the screen disappeared. What was delivered in the private label epic are **two** screens, and they
> answer different questions: `/app/settings/marca` (above) is the brand of the **organization** —
> name + color, editable by tenant admin; **`/admin/marca`** is the brand of the **installation**, it is from
> platform admin and therefore belongs to section M, not this one (line **90**).
>
> The debt this note stated — "`/admin/marca` no numbered line because section M says 15
> screens and is 17" — **was paid on 2026-08-14** (`214f47f0`), with the entire inventory being used
> what she asked for. What the past found is in [Reconciliation with the disk](#reconciliação-com-o-disco).

## M. Super-admin (`/admin`) (18 screens)

| # | Path | Persona | States | Components | RT | Prio |
|---|---|---|---|---|---|---|
| 73 | `/admin/dashboard` | P2 | default, alerts-active, all-healthy | `<KPICards>`, `<AlertsBanner>`, `<TopTenantsTable>` | yes | P0 |
| 74 | `/admin/inbox` | P2 | default, cross-tenant-loaded, filter-by-tenant | `<ConversationList cross-tenant>`, `<TenantBadge>` | yes | P0 |
| 75 | `/admin/inbox/[conversationId]` | P2 | default + impersonate-banner | ditto D15 + `<PlatformAdminBanner>` | yes | P0 |
| 76 | `/admin/tenants` | P2 | default, search, filter-status | `<TenantsTable>` | yes | P0 |
| 77 | `/admin/tenants/new` | P2 | default, cnpj-conflict, success | `<NewTenantWizard>` | — | P0 |
| 78 | `/admin/tenants/[id]` | P2 | default | `<TenantOverview>`, `<ImpersonateButton>` | yes | P0 |
| 79 | `/admin/tenants/[id]/health` | P2 | all-healthy, waha-down, cloudshop-token-expired, ai-budget-exhausted, audit-lag | `<HealthGrid>`, `<HealthCard>` | yes | P0 |
| 80 | `/admin/tenants/[id]/team` | P2 | default | `<TeamPresence cross-tenant>` | yes | P1 |
| 81 | `/admin/tenants/[id]/usage` | P2 | default, near-platform-cap | `<TenantUsageDashboard>` | — | P1 |
| 82 | `/admin/audit` | P2 | default, cross-tenant-filter | `<AuditTable cross-tenant>` | — | P0 |
| 83 | `/admin/lgpd/requests` | P2 | default, sla-at-risk (D+5/D+10) | `<LGPDRequestList cross-tenant>` | yes | P0 |
| 84 | `/admin/lgpd/requests/[id]` | P2 | ditto K60 with cross-tenant badge | ditto K60 | yes | P0 |
| 85 | `/admin/incidents` | P2 | default, active-incidents, resolved | `<IncidentsList>` | yes | P1 |
| 86 | `/admin/incidents/[id]` | P2 | default, post-mortem | `<IncidentDetail>` | — | P1 |
| 87 | `/admin/usage` | P2 | default, top-consumers | `<PlatformUsage>` | — | P1 |
| 88 | `/admin/users` | P2 | default, search | `<UsersTable cross-tenant>` | — | P1 |
| 89 | `/admin/platform-admins` | P2 | default (read-only) | `<PlatformAdminsList>` | — | P2 |
| 90 | `/admin/marca` | P2 | default, type-preview, invalid-hex (Save disabled), saved, degrade-registered (`fallback_at`) | `app/admin/(protected)/marca/_form.tsx`, `_estado.tsx` + `<TiraDeTons>` | — | **delivered** |

## N. Global error screens (5 screens)

| # | Path | States | Components | Prio |
|---|---|---|---|---|
| 91 | `/_not-found` | default | `<NotFound>` | P0 |
| 92 | `/_error` (500) | default, with-request-id | `<ServerError>` | P0 |
| 93 | `/403` | default | `<Forbidden>` | P0 |
| 94 | `/503` | default + status page link | `<ServiceDown>` | P1 |
| 95 | `/maintenance` | default | `<Maintenance>` | P2 |

## Summary

Counted, not estimated. The `~` are out: the numbers below are derived from the tables above
by `scripts/inventario-de-telas.ts` and watched by `tests/unit/inventario-de-telas.test.ts`
— moving a table without moving it here fails `verify`.

- **Total unique screens**: 95 (some have relevant sub-states but same route)
- **P0** (week 1–4): 41 screens
- **P1** (week 5–8): 46 screens
- **P2** (Phase 1.5+): 6 screens
- **Delivered** outside the priority scale (marked `**entregue**`): 2 screens
- **Realtime required**: 27 screens
- **Cross-tenant (super-admin)**: 18 screens

## Reconciliation with disk

**Past 2026-08-14, `214f47f0`.** Instrument: `pnpm exec tsx scripts/inventario-de-telas.ts`
(disk routes = `app/**/page.tsx`, with `(grupo)` removed; dynamic segment name
ignored in the comparison, because the plane writes `[conversationId]` where the disk has `[id]`).

The plan has **95** lines; the disk has **92** pages; and the intersection is smaller than both:
**42 lines of the plan were never constructed** and **42 pages exist without a line in the plan**.
This is not a product defect — this is what happens to a 2026-04-28 plan after four
months of construction. It's a defect when no one writes, and that was the state of affairs until this past.

### Planned and not yet built (42 routes)

Catraca: this list **just shrinks**. Route from here that exists on the disk fails
`tests/unit/inventario-de-telas.test.ts` until deleted — that's how the list doesn't turn over
fiction. Adding a new line is legitimate (the plan can grow); leaving the line healed is that
no.

<!-- inventario:nao-construido:inicio -->
- `/onboarding/mfa-setup` (#7)
- `/onboarding/configure-ai` (#10) — step exists as `/onboarding/setup-ai`
- `/app/pipelines` (#16) — the board is `/app/kanban`; pipeline management is `/app/settings/tenant/pipelines`
- `/app/pipelines/[pipelineId]/settings` (#18)
- `/app/pipelines/[pipelineId]/stages` (#19)
- `/app/pipelines/[pipelineId]/custom-fields` (#20)
- `/app/pipelines/new` (#21)
- `/app/contacts/[id]/timeline` (#24)
- `/app/contacts/[id]/orders` (#25)
- `/app/contacts/[id]/conversations` (#26)
- `/app/contacts/[id]/consent` (#27)
- `/app/contacts/merge-queue` (#28)
- `/app/contacts/merge-queue/[mergeId]` (#29)
- `/app/orders` (#30)
- `/app/orders/[id]` (#31)
- `/app/ai/knowledge` (#35) — only the font list exists (`/app/ai/knowledge/sources`)
- `/app/ai/knowledge/sources/faq` (#37)
- `/app/ai/knowledge/sources/policies` (#38)
- `/app/ai/knowledge/sources/catalog` (#39)
- `/app/ai/knowledge/sources/conversations` (#40)
- `/app/ai/budget` (#42)
- `/app/integrations` (#43) — became `/app/connections`, the Connection Center
- `/app/integrations/whatsapp` (#44)
- `/app/integrations/whatsapp/[id]` (#45)
- `/app/integrations/whatsapp/[id]/qr` (#46)
- `/app/integrations/whatsapp/new` (#47)
- `/app/integrations/nuvemshop/connect` (#49)
- `/app/integrations/nuvemshop/sync` (#50)
- `/app/integrations/nuvemshop/webhooks` (#51)
- `/app/integrations/nuvemshop/mapping` (#52)
- `/app/team/[userId]` (#55)
- `/app/audit/[id]` (#57)
- `/app/lgpd` (#58) — only the queue exists (`/app/lgpd/requests`)
- `/app/lgpd/redact` (#61)
- `/app/lgpd/consent` (#62)
- `/app/settings/security/mfa` (#66)
- `/app/settings/security/sessions` (#67)
- `/app/settings/tenant/vocabulary` (#69)
- `/admin/tenants/[id]/team` (#80)
- `/admin/tenants/[id]/usage` (#81)
- `/admin/lgpd/requests` (#83) — only the detail exists (`/admin/lgpd/requests/[id]`), reached from `/admin/lgpd`
- `/maintenance` (#95)
<!-- inventario:nao-construido:fim -->

### Exists, but not like `page.tsx` (3 routes)

Scan false-positive, not due. Scan enumerates `page.tsx`; these three screens
are achievable and have been implemented by another Next mechanism — or none at all.

<!-- inventario:outro-mecanismo:inicio -->
- `/logout` (#5) — **not route**: leaving is Server Action (`app/actions/auth/signOut.ts`) + `redirect`. The plan line provided for a screen that did not need to exist
- `/_not-found` (#91) — `app/not-found.tsx`, App Router convention
- `/_error` (#92) — `app/error.tsx` + `app/global-error.tsx`, App Router convention
<!-- inventario:outro-mecanismo:fim -->

### Built outside this plan (42 pages) — snapshot, NOT gate

**This list is not monitored on purpose, and the reason is the same that caused `action-codes.ts` to be
apagado:** requiring a line in the doc for every new page would create a second list of screens
maintained by hand, parsed by regex, mirroring a disk that changes every week. The record
mandatory by screen already exists and is `lib/navigation/registry.ts` — monitored by
`tests/unit/navegacao-completude.test.ts`, which reproaches a screen that exists but in which only
arrives by typing the URL. Freeze a plane `version: 0.1` as a perpetual mirror of the disk
it would transform a historical artifact into a maintenance surface.

So what follows is **a photo with date**, useful for reading the plan without making mistakes, and which will
grow old. Whoever needs today's truth runs the script.

| Route | What is |
|---|---|
| `/signup` | public registration — the plan provided for invitation only |
| `/login/forgot`, `/login/reset` | password recovery, delivered after plan |
| `/team/accept-invite/[token]` | acceptance of invitation via link |
| `/account-suspended` | organization suspended |
| `/500`, `/admin/forbidden` | error and 403, under own routes instead of those in section N |
| `/design` | vitrine do design system (`app/design/`) |
| `/app` | redirect to `/app/inbox` |
| `/app/kanban` | the pipeline board, instead of `/app/pipelines/[pipelineId]` |
| `/app/connections` | Connection Center, in place of the `/app/integrations/*` family |
| `/app/radar`, `/app/metrics` | visible operation — did not exist in the plan |
| `/app/templates`, `/app/webhooks` | Meta templates and inbound webhooks |
| `/app/ai` | hub da IA |
| `/app/ai/inbox` | Agent center (notices that ask for human) |
| `/app/ai/cases`, `/app/ai/proposals`, `/app/ai/runs`, `/app/ai/evolution` | the sales harness: cases, proposals, executions, evolution |
| `/app/ai/followups`, `/app/ai/followups/[id]`, `/app/ai/followups/enrollments/[id]` | follow-up vivo |
| `/app/ai/routers`, `/app/ai/routers/[id]`, `/app/ai/skills`, `/app/ai/memory` | agent routing, skills and memory |
| `/app/ai/providers`, `/app/ai/credentials` | provedores de LLM e credenciais |
| `/app/settings` | Settings hub |
| `/app/settings/atendimento` | service governance |
| `/app/settings/atualizacao` | self-service update (server owner only) |
| `/app/settings/canal-oficial`, `/app/settings/templates` | redirects to `/app/connections` |
| `/app/settings/tenant/pipelines` | pipeline management |
| `/app/settings/tenant/whatsapp` | legacy redirect to `/app/connections` |
| `/onboarding/setup-ai` | the `configure-ai` of the plan, with another name |
| `/admin` | platform panel input |
| `/admin/lgpd` | LGPD cross-tenant queue, in place of `/admin/lgpd/requests` |
| `/admin/audit/[entryId]` | detalhe de auditoria cross-tenant |
| `/admin/users/[id]` | cross-tenant user detail |
