---
title: 5 Critical Journeys
parent: README.md
fonte: docs/prd/01..06
version: 0.1
date: 2026-04-28
---

# 02 — Critical Journeys

> 5 streams where every minute matters. Each step maps visited screen, action, UI state, involved components. Quote PRDs when referencing capability.

---

## Journey 1 — BPO operator serves end customers via WhatsApp + IA

**Persona.** P1 (Operador BPO).
**Trigger.** Toast + bell badge: new message in a cross-tenant conversation.
**Frequency.** ~50–100 times/day per operator.
**Success.** Customer responded in <5min, conversation marked `resolved`, NPS ≥ 8.

| # | Screen | Action | UI Status | Components | Realtime |
|---|---|---|---|---|---|
| 1 | `/login` | enter email + password | default | `<LoginForm>` | — |
| 2 | `/login/mfa` | enter TOTP 6 digits | default | `<TOTPInput>` | — |
| 3 | `/admin/inbox` (BPO super-admin) | automatic landing | default + loaded list | `<ConversationList cross-tenant>` | yes |
| 4 | `/admin/inbox` | toast "New message from Maria — Loja Acme" | toast appears bottom-right; bell badge `3` | `<ToastViewport>`, `<NotificationBell>` | yes (broadcast) |
| 5 | `/admin/inbox/[conversationId]` | click on toast OR on conversation list | thread loading (skeleton 300ms) | `<ChatThread skeleton>`, `<CRMSidePanel skeleton>` | yes |
| 6 | ditto | thread + side panel moisturize | default | `<ChatThread>`, `<CRMSidePanel>` with `<ContactSection>`, `<DealSection>`, `<TimelineSection>` | yes |
| 7 | ditto | reads last 3 bot responses ("IA" badge) | thread rendered | `<MessageBubble role=ai>` | — |
| 8 | ditto | sees `sentiment_score=0.4` in the header | warning amber visible | `<SentimentBadge>` (Sub-PRD 05 §3.6) | — |
| 9 | ditto | click "I care" | button becomes spinner; then `Você está atendendo` | `<ClaimButton>` (Sub-PRD 04 §3.8) | yes (broadcast claim) |
| 10 | ditto | focused composer; type answer | `status=composing` | `<ComposerBar>`, auto-resize textarea | — |
| 11 | ditto | Cmd+V pastes image from clipboard | preview thumbnail in composer | `<MediaPreview>` | — |
| 12 | ditto | click "Send" (or Cmd+Enter) | bubble appears in <50ms with `status=sending` (light gray) | `useSendMessage` (Sub-PRD 04 §3.7) | — |
| 13 | ditto | acks WAHA arrive | bubble: `sending → sent → delivered → read` (blue double check) | `<MessageStatus>` (Sub-PRD 03 §3.4) | yes |
| 14 | ditto | customer responds ("OK thanks!") | bubble inbound appears + auto-scroll (if at the end) | `<ChatThread>` | yes |
| 15 | ditto | click "Solve" | confirm modal "Resolve now?" | `<ResolveDialog>` | — |
| 16 | ditto | confirm | conversation disappears from the default queue; toast "Resolved" | activity `conversation_status_changed` (Sub-PRD 04 §3.4) | yes |
| 17 | (background) | system triggers automatic NPS message (Sub-PRD master §8.1) | invisible | worker `event_log:conversation.resolved` | — |

**Potential friction points.**
- Toast disappears before operator clicks → notification persistent until explicit dismiss
- 300ms skeleton seems stuck on bad network → progressbar top if >800ms
- Competitor Claim: 409 from colleague → friendly toast "João is already answering" + refetch list
- Auto-scroll stealing context when operator scrolls up → disable if scroll > 200px from the end

**Success metrics.**
- TTI inbox < 1s p95
- Time between clicking on toast and focused composer < 500ms
- Claim → 1st response < 2min (measured)
- Quick reply rate used > 40%

---

## Jornada 2 — BPO super-admin does cross-tenant screening

**Persona.** P2.
**Trigger.** Start of shift OR alert "Tenant X with 12 pending conversations >10min".
**Frequency.** 3–5 times/day.
**Success.** Identify bottleneck and redistribute in <5min.

| # | Screen | Action | UI Status | Components | Realtime |
|---|---|---|---|---|---|
| 1 | `/login` + `/login/mfa` | login | default | ditto J1 | — |
| 2 | `/admin/dashboard` | alternative landing (choose `/admin`) | KPIs loading + alerts banner | `<KPICards>`, `<AlertsBanner>` | yes |
| 3 | ditto | red banner: "Acme Loja • 12 pending >10min" | clickable alert | `<AlertItem severity=critical>` | yes |
| 4 | `/admin/tenants/[acme-id]/health` | click alert | health page with WAHA + IA + Nuvemshop status | `<HealthGrid>` | yes |
| 5 | ditto | identifies: "Attendant João offline 2 hours ago" | highlighted attendants section | `<TeamPresence>` | yes |
| 6 | `/admin/tenants/[acme-id]/team` | click "View team" | list attendants with presence status | `<TeamList>` | yes |
| 7 | ditto | clicks on another attendant "Ana — online" | drawer with button "Reassign 12 pending conversations to Ana" | `<ReassignBatchDrawer>` | — |
| 8 | ditto | confirm | toast progress "Resubscribing 12/12" + optimistic lock | `<ProgressToast>` | yes (each reassign emits event) |
| 9 | `/admin/dashboard` | back | Acme banner disappears; KPI "pending >10min" drops to 0 | ditto | yes |

**Potential friction points.**
- Mass reassign max 50 cards → fallback "see list for individual reassign"
- Audit huge log → query indexed by `tenant_id + action + created_at`
- BPO operator clicks on alert that has already been resolved → status "Resolved by Beatriz 2 minutes ago"

**Metrics.**
- Alert time until reassign completed < 2min
- Banner disappears in <2s after resolution
- Audit log filtered < 2s p95

---

## Journey 3 — Attendant receives AI handoff

**Persona.** P1 or P4.
**Trigger.** AI detects `sentiment_score=0.15` (< threshold 0.3) → `event_log:handoff_triggered` (Sub-PRD 05 §3.7).
**Frequency.** 5–15 times/day.
**Success.** Attendant takes over conversation in <30s without losing context.

| # | Screen | Action | UI Status | Components | Realtime |
|---|---|---|---|---|---|
| 1 | `/app/inbox` | working on another conversation | default | ditto | yes |
| 2 | ditto | push browser + toast amber "Bot climbed • Maria Santos • Sentiment low" | persistent toast + bell+1 | `<HandoffToast>` (actionable) | yes (broadcast `handoff_triggered`) |
| 3 | `/app/inbox/[conversationId]` | click toast | thread loading | skeleton | yes |
| 4 | ditto | thread renders with amber sticky banner top: "Bot climbed — reason: sentiment_score=0.15 • 12s ago" | `<HandoffBanner trigger="low_sentiment">` | `<HandoffBanner>`, `<SentimentTimeline>` | — |
| 5 | ditto | scrolls until handoff starts (autoscroll-to-handoff) | visual divider "↑ bot history / ↓ you assume" | `<HandoffDivider>` | — |
| 6 | ditto | reads last 20 turns + sentiment lateral timeline | sentiment chart visible | `<SentimentChart>` | — |
| 7 | ditto | clicks "I care" (implicit claim) OR is already claimed automatically in handoff | button becomes `Você está atendendo` | `<ClaimButton>` | yes |
| 8 | ditto | type empathetic response | composer | `<ComposerBar>` | — |
| 9 | ditto | send | bubble outbound `status=sending → sent` | ditto J1 | — |
| 10 | (decision) | after 3 changes, the situation calms down | attendant clicks "More → Pass to IA" menu | `<ReactivateBotMenuItem>` | — |
| 11 | ditto | confirm dialog "Reactivate bot?" | dialogue | `<ReactivateBotDialog>` | — |
| 12 | ditto | confirm | green banner "Bot reactivated" 3s; activity `ai_reactivated_by_agent` | `<Toast>` | yes |
| 13 | ditto | (alternative) click "Solve" directly | resolves without reactivating bot | ditto J1 step 15 | yes |

**Friction points.**
- Banner amber blocks scroll → sticky but dismissable after reading
- Attendant reactivates bot by mistake → 5s undo in toast
- Multiple simultaneous handoffs → queue sorted by `sentiment_score asc` in toast stack

**Metrics.**
- Time between handoff_triggered and human claim < 30s p95
- Bot reactivation rate < 20% (normal case: human resolves)

---

## Journey 4 — Tenant admin onboarding (1st login)

**Persona.** P3 (admin).
**Trigger.** Invitation email received after manual tenant creation (Sub-PRD 01 §3.7).
**Frequency.** 1× per tenant.
**Success.** Operational Tenant (WhatsApp WORKING + Nuvemshop connected + AI configured + 1 guest attendant) in <30min.

| # | Screen | Action | UI Status | Components |
|---|---|---|---|---|
| 1 | email | click signed link (TTL 24h) | — | — |
| 2 | `/login/recovery?token=...` or `/onboarding/welcome?token=...` | accept terms + define password | form with password strength indicator | `<SetPasswordForm>`, `<TermsCheckbox>` |
| 3 | `/onboarding/mfa-setup` | scan QR TOTP on Authy/1Password | QR + 6-digit input | `<TOTPSetup>`, `<QRCanvas>` |
| 4 | ditto | confirms TOTP + receives **10 recovery codes** (shown ONCE) | recovery codes + "Download PDF / Copy" button | `<RecoveryCodesPanel>` (Sub-PRD 01 §7) |
| 5 | `/onboarding/welcome` | wizard overview — 5 steps | progress stepper | `<OnboardingStepper steps=5 current=1>` |
| 6 | `/onboarding/connect-whatsapp` | click "Connect number" | session created `STARTING` | `<ChannelSessionCard>` (Sub-PRD 03 §3.1) |
| 7 | ditto | QR appears (refresh 30s) | countdown + QR Image | `<QRCodePanel autoRefresh=30s>` |
| 8 | ditto | scan on cell phone | webhook `session.status=WORKING` arrives | banner "Connected! +5511999..." |
| 9 | `/onboarding/connect-nuvemshop` | click "Connect store" | redirect Nuvemshop OAuth | `<NuvemshopConnectButton>` (Sub-PRD 06 §3.3) |
| 10 | (Nuvemshop) | authorize scopes | redirect callback | — |
| 11 | `/onboarding/connect-nuvemshop?status=success` | callback | banner "Connected • sync started" + progress bar | `<SyncProgressBar>` |
| 12 | `/onboarding/configure-ai` | choose template prompt ("Standard e-commerce service") | radio selection + preview | `<PromptTemplateSelector>` (Sub-PRD 05 §3.1) |
| 13 | ditto | upload PDF "Exchange Policy" | drop zone | `<KnowledgeUploader>` |
| 14 | ditto | save | "Bot ready • 1 source ingested" banner | — |
| 15 | `/onboarding/invite-team` | enter 2 attendant emails + scroll | pendant table | `<InviteForm>`, `<InviteList>` |
| 16 | ditto | sends invitations | toast "2 invitations sent" | — |
| 17 | `/onboarding/done` | summary + CTA "Go to Inbox" | optional confetti + checklist | `<OnboardingDone>` |
| 18 | `/app/inbox` | post-onboarding landing | empty inbox with empty state friendly | `<EmptyState type=first_inbox>` |

**Friction points.**
- User exits in the middle → state saved in `tenant.onboarding_state` jsonb; go back to the step
- QR expires during step 6 → auto-refresh without reload
- Nuvemshop OAuth failure → actionable error + "Retry" button
- Recovery codes not downloaded → only allows you to proceed after "I confirm that I saved" check

**Metrics.**
- Onboarding complete < 30min p95
- Drop-off rate per monitored step
- WhatsApp connected in <2min after scan

---

## Jornada 5 — LGPD `customer/data_request` via webhook Nuvemshop

**Persona.** P3 (admin) executes; P5 (end customer) is the owner.
**Trigger.** End customer requests export on portal Nuvemshop → webhook `customer/data_request` arrives (Sub-PRD 06 §3.9).
**Frequency.** 1–5 per month per tenant.
**Success.** Export delivered to the holder in ≤D+7 with 100% of personal data.

| # | Screen | Action | UI Status | Components |
|---|---|---|---|---|
| 1 | (background) | webhook arrives; Valid HMAC; log raw | invisible | handler `/api/v1/webhooks/nuvemshop/customer-data-request` |
| 2 | (background) | system creates `lgpd_request` in `received` — nothing is assembled or sent to the owner before step 9 | invisible | handler (the worker only runs with approval) |
| 3 | `/app/inbox` (admin) | purple persistent toast "Request LGPD received — D+7" | clickable toast | `<LGPDToast>` |
| 4 | `/app/lgpd/requests` | clicks the toast OR opens through the menu | table with status `received` | `<LGPDRequestList>` |
| 5 | `/app/lgpd/requests/[id]` | click row | detail: holder data + preview of what will be exported | `<LGPDRequestDetail>` |
| 6 | ditto | "What will be included" section: checklist (`contacts`, `conversations`, `messages`, `activities`, `orders`) | preview accordion | `<ExportPreview>` |
| 7 | ditto | "SLA" section: "Received D+0 • alarm on D+5 • deadline D+7" | horizontal timeline | `<SLATimeline>` |
| 8 | ditto | click "Approve export" | confirm dialog with the holder's name and destination email ("Holder: Maria Silva · Sending to: maria@…") | `ApproveButton` |
| 9 | same | confirms | row becomes `processing`; spinner | async worker generates JSON + PDF |
| 10 | ditto | when worker finishes (≤30min): row becomes `completed`; "Signed link valid for 7 days" field | success banner | `<ExportReadyPanel>` |
| 11 | (background) | automatic email to the holder with signed link (TTL 7d) | invisible | — |
| 12 | (audit) | `audit_log:lgpd.export_generated` registers `who, which_contact, items_count, delivered_at` | invisible | Sub-PRD 01 §3.5 |
| 13 | ditto | admin clicks "Resend email to owner" if customer has not received it | toast | `<ResendButton>` |

**Rule (doc 134, option A).** The request that arrives via Nuvemshop **awaits approval**: the personal data only leaves the company after an admin checks, in the confirmation, the name of the holder and the destination email. The webhook only creates the order; approval (`app/api/v1/lgpd/requests/[id]/approve/route.ts`) triggers the export, and the worker ignores events without this mark. The T+7 deadline continues to be charged by `cron/lgpd-sla-watcher` while the order waits.

**Friction points.**
- Admin doesn't see toast (was offline) → email + bell badge persistent until clicked
- Worker failure → row becomes `failed` + operational alarm for super-admin (Sub-PRD 06 §7 N5)
- D+5 no action → notification escalated to super-admin
- Attempt to approve request `expired` (>D+7 without action) → 422 + escalation

**Metrics.**
- SLA D+7 cumprido ≥99%
- Average time admin → approve < 24h
- Re-shipping fee < 5%
