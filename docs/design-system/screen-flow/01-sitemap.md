---
title: Sitemap — Route Map Next.js App Router
parent: README.md
fonte: docs/prd/01..06
version: 0.1
date: 2026-04-28
---

# 01 — Sitemap

> Canonical route tree of DeskcommCRM. Every screen built must appear here. Persona, auth and priority per route; explicit parent layouts. Convention Next.js 14 App Router.

## Reading convention

- `Persona`: P1=Operador BPO, P2=Super-admin, P3=Tenant admin, P4=Atendente tenant
- `Auth`: public / authenticated / MFA-required / super-admin / specific role
- `Layout`: layout pai do App Router
- `Prio`: P0 (semana 1–4), P1 (semana 5–8), P2 (semana 9–12 / Fase 1.5)
- `RT`: requer Realtime?

## 1. Public trunk + auth (`(public)`)

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/` | all | public | `(public)` | P2 | no |
| `/login` | all | public | `(public)` | P0 | no |
| `/login/recovery` | all | public | `(public)` | P1 | no |
| `/login/mfa` | all | partial (pre-MFA) | `(public)` | P0 | no |
| `/logout` | all | authenticated | n/a (action) | P0 | no |

Notas: `/login/mfa` receives user with pre-MFA session; admin/super-admin without TOTP registered is redirected to `/onboarding/mfa-setup` before any other route (Sub-PRD 01 §3.1).

## 2. Onboarding (`(onboarding)`)

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/onboarding` | P3, P4 | authenticated (1st login) | `(onboarding)` | P0 | no |
| `/onboarding/welcome` | P3, P4 | authenticated | `(onboarding)` | P0 | no |
| `/onboarding/mfa-setup` | P3 (admin), P2 | authenticated | `(onboarding)` | P0 | no |
| `/onboarding/connect-whatsapp` | P3 | authenticated (admin+) | `(onboarding)` | P0 | yes (session status) |
| `/onboarding/connect-nuvemshop` | P3 | authenticated (admin+) | `(onboarding)` | P0 | no |
| `/onboarding/configure-ai` | P3 | authenticated (admin+) | `(onboarding)` | P1 | no |
| `/onboarding/invite-team` | P3 | authenticated (admin+) | `(onboarding)` | P1 | no |
| `/onboarding/done` | P3, P4 | authenticated | `(onboarding)` | P0 | no |

## 3. Tenant authenticated app (`/app`)

Parent layout: `/app` (global sidebar, header with current pipeline vocabulary, notification bell, avatar with presence dot).

### 3.1 Inbox (default post-login landing)

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app` (redirect → `/app/inbox`) | P1, P3, P4 | authenticated | `/app` | P0 | — |
| `/app/inbox` | P1, P3, P4 | authenticated | `/app/inbox` (3 col) | P0 | yes |
| `/app/inbox/[conversationId]` | P1, P3, P4 | authenticated (RLS) | `/app/inbox` | P0 | yes |
| `/app/inbox?filter=unread` | ditto | ditto | ditto | P0 | yes |
| `/app/inbox?filter=mine` | ditto | ditto | ditto | P0 | yes |
| `/app/inbox?filter=unassigned` | ditto | ditto | ditto | P0 | yes |
| `/app/inbox?filter=resolved` | ditto | ditto | ditto | P1 | yes |

### 3.2 Pipeline & Kanban

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/pipelines` | P3, P4 (manager+) | authenticated | `/app` | P1 | no |
| `/app/pipelines/[pipelineId]` | P1, P3, P4 | authenticated (RLS) | `/app/pipelines` | P0 | yes |
| `/app/pipelines/[pipelineId]/settings` | P3 (manager+) | authenticated | `/app/pipelines/[id]` | P1 | no |
| `/app/pipelines/[pipelineId]/stages` | P3 (manager+) | authenticated | ditto | P1 | no |
| `/app/pipelines/[pipelineId]/custom-fields` | P3 (manager+) | authenticated | ditto | P1 | no |
| `/app/pipelines/new` | P3 (manager+) | authenticated | `/app/pipelines` | P1 | no |

### 3.3 Contacts

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/contacts` | P1, P3, P4 | authenticated | `/app` | P1 | no |
| `/app/contacts/[contactId]` | P1, P3, P4 | authenticated (RLS) | `/app/contacts/[id]` | P0 | yes (timeline) |
| `/app/contacts/[contactId]/timeline` | ditto | ditto | ditto | P0 | yes |
| `/app/contacts/[contactId]/orders` | ditto | ditto | ditto | P1 | no |
| `/app/contacts/[contactId]/conversations` | ditto | ditto | ditto | P1 | no |
| `/app/contacts/[contactId]/consent` | P3 (manager+) | authenticated | ditto | P1 | no |
| `/app/contacts/merge-queue` | P3 (manager+), P2 | authenticated | `/app/contacts` | P1 | yes |
| `/app/contacts/merge-queue/[mergeId]` | ditto | ditto | ditto | P1 | no |

### 3.4 Orders (aggregate)

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/orders` | P1, P3, P4 | authenticated | `/app` | P1 | no |
| `/app/orders/[orderId]` | ditto | authenticated (RLS) | `/app/orders/[id]` | P1 | no |

### 3.5 IA — agents, knowledge, usage

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/ai` (redirect → `/app/ai/agents`) | P3 (admin) | authenticated | `/app/ai` | P1 | — |
| `/app/ai/agents` | P3 (admin) | authenticated | `/app/ai` | P1 | no |
| `/app/ai/agents/[agentId]` | P3 (admin) | authenticated | `/app/ai/agents` | P1 | no |
| `/app/ai/agents/new` | P3 (admin) | authenticated | `/app/ai/agents` | P2 | no |
| `/app/ai/knowledge` | P3 (manager+) | authenticated | `/app/ai` | P1 | no |
| `/app/ai/knowledge/sources` | P3 (manager+) | authenticated | `/app/ai/knowledge` | P1 | no |
| `/app/ai/knowledge/sources/faq` | ditto | ditto | ditto | P1 | no |
| `/app/ai/knowledge/sources/policies` | ditto | ditto | ditto | P1 | no |
| `/app/ai/knowledge/sources/catalog` | ditto | ditto | ditto | P1 | no |
| `/app/ai/knowledge/sources/conversations` | ditto | ditto | ditto | P1 | no |
| `/app/ai/usage` | P3 (admin) | authenticated | `/app/ai` | P1 | yes (live cost) |
| `/app/ai/budget` | P3 (admin) | authenticated | `/app/ai` | P1 | no |

### 3.6 Integrations

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/integrations` | P3 (admin) | authenticated | `/app` | P0 | no |
| `/app/integrations/whatsapp` | P3 (admin) | authenticated | `/app/integrations` | P0 | yes (sessions) |
| `/app/integrations/whatsapp/[sessionId]` | ditto | ditto | ditto | P0 | yes |
| `/app/integrations/whatsapp/[sessionId]/qr` | ditto | ditto | ditto | P0 | yes (polling) |
| `/app/integrations/whatsapp/new` | ditto | ditto | ditto | P0 | yes |
| `/app/integrations/nuvemshop` | P3 (admin) | authenticated | `/app/integrations` | P0 | no |
| `/app/integrations/nuvemshop/connect` | ditto | ditto | ditto | P0 | no |
| `/app/integrations/nuvemshop/sync` | ditto | ditto | ditto | P1 | yes (progress) |
| `/app/integrations/nuvemshop/webhooks` | ditto | ditto | ditto | P1 | no |
| `/app/integrations/nuvemshop/mapping` | ditto | ditto | ditto | P1 | no |

### 3.7 Team

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/team` | P3 (admin) | authenticated | `/app` | P1 | yes (presence) |
| `/app/team/invite` | P3 (admin) | authenticated | `/app/team` | P1 | no |
| `/app/team/[userId]` | P3 (admin) | authenticated | `/app/team` | P2 | no |

### 3.8 Audit

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/audit` | P3 (admin) | authenticated | `/app` | P1 | no |
| `/app/audit/[entryId]` | P3 (admin) | authenticated | `/app/audit` | P1 | no |

### 3.9 LGPD

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/lgpd` | P3 (admin) | authenticated | `/app` | P0 | no |
| `/app/lgpd/requests` | P3 (admin) | authenticated | `/app/lgpd` | P0 | no |
| `/app/lgpd/requests/[id]` | P3 (admin) | authenticated | `/app/lgpd/requests` | P0 | no |
| `/app/lgpd/redact` | P3 (admin) | authenticated | `/app/lgpd` | P0 | no |
| `/app/lgpd/consent` | P3 (admin) | authenticated | `/app/lgpd` | P1 | no |

### 3.10 Settings

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/app/settings` | P3, P4 | authenticated | `/app/settings` | P0 | no |
| `/app/settings/profile` | all | authenticated | `/app/settings` | P0 | no |
| `/app/settings/notifications` | all | authenticated | `/app/settings` | P1 | no |
| `/app/settings/security` | all | authenticated | `/app/settings` | P0 | no |
| `/app/settings/security/mfa` | all | authenticated+MFA | `/app/settings/security` | P0 | no |
| `/app/settings/security/sessions` | all | authenticated | ditto | P1 | no |
| `/app/settings/tenant` | P3 (admin) | authenticated | `/app/settings` | P1 | no |
| `/app/settings/tenant/vocabulary` | P3 (manager+) | authenticated | ditto | P1 | no |
| `/app/settings/tenant/branding` | P3 (admin) | authenticated | ditto | P2 | no |
| `/app/settings/api-tokens` | P3 (admin) | authenticated | `/app/settings` | P1 | no |
| `/app/settings/billing` | P3 (admin) | authenticated | `/app/settings` | P2 (Phase 2) | no |

## 4. Platform super admin (`/admin`, subdomain `admin.deskcomm.com`)

Parent layout: `/admin` — dedicated sidebar, header with "all tenants" selector + search, cross-tenant bell, "Platform Mode" badge.

| Path | Persona | Auth | Layout | Prio | RT |
|---|---|---|---|---|---|
| `/admin` | P2 | super-admin + MFA | `/admin` | P0 | yes |
| `/admin/dashboard` | P2 | ditto | `/admin` | P0 | yes |
| `/admin/inbox` | P2 | ditto | `/admin/inbox` (3 col cross-tenant) | P0 | yes |
| `/admin/inbox/[conversationId]` | P2 | ditto (RLS bypass with flag) | ditto | P0 | yes |
| `/admin/tenants` | P2 | ditto | `/admin` | P0 | no |
| `/admin/tenants/new` | P2 | ditto | `/admin/tenants` | P0 | no |
| `/admin/tenants/[id]` | P2 | ditto | `/admin/tenants/[id]` | P0 | yes |
| `/admin/tenants/[id]/health` | P2 | ditto | ditto | P0 | yes |
| `/admin/tenants/[id]/team` | P2 | ditto | ditto | P1 | yes |
| `/admin/tenants/[id]/usage` | P2 | ditto | ditto | P1 | no |
| `/admin/tenants/[id]/impersonate` | P2 | ditto (action → redirect /app) | ditto | P0 | no |
| `/admin/audit` | P2 | ditto | `/admin` | P0 | no |
| `/admin/audit/[entryId]` | P2 | ditto | `/admin/audit` | P0 | no |
| `/admin/lgpd` | P2 | ditto | `/admin` | P0 | no |
| `/admin/lgpd/requests` | P2 | ditto | `/admin/lgpd` | P0 | no |
| `/admin/lgpd/requests/[id]` | P2 | ditto | ditto | P0 | no |
| `/admin/incidents` | P2 | ditto | `/admin` | P1 | yes |
| `/admin/incidents/[id]` | P2 | ditto | `/admin/incidents` | P1 | no |
| `/admin/usage` | P2 | ditto | `/admin` | P1 | no |
| `/admin/users` | P2 | ditto | `/admin` | P1 | no |
| `/admin/users/[id]` | P2 | ditto | `/admin/users` | P1 | no |
| `/admin/platform-admins` | P2 | ditto (read-only via UI) | `/admin` | P2 | no |
| `/admin/settings` | P2 | ditto | `/admin` | P2 | no |

## 5. API & webhooks (non-UI)

Listed for routing completeness, but without associated UI.

| Path | Auth | Prio |
|---|---|---|
| `/api/v1/*` | Bearer/cookie | P0 |
| `/api/v1/health` | public | P0 |
| `/api/wa/webhook` or `/api/v1/webhooks/waha/[session]` | HMAC-SHA512 | P0 |
| `/api/v1/webhooks/nuvemshop/order-*` | HMAC | P0 |
| `/api/v1/webhooks/nuvemshop/customer-redact` | HMAC | P0 |
| `/api/v1/webhooks/nuvemshop/customer-data-request` | HMAC | P0 |
| `/api/v1/webhooks/nuvemshop/store-redact` | HMAC | P0 |
| `/api/v1/cron/*` | `INTERNAL_SECRET` header | P0 |

## 6. Global error screens

| Path | When | Prio |
|---|---|---|
| `/_not-found` (404) | invalid route | P0 |
| `/_error` (500) | erro server-side | P0 |
| `/403` (forbidden) | role insuficiente | P0 |
| `/503` (service down) | health-check failing | P1 |
| `/maintenance` | janela manual | P2 |

## 7. Resumo quantitativo

- **Tenant authenticated routes** (`/app/*`): ~52
- **Super-admin routes** (`/admin/*`): ~22
- **Public routes + onboarding**: ~12
- **Global error routes**: 5
- **Estimated total of unique screens**: ~70 (see `03-screen-inventory.md`)
