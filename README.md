<p align="center">
  <img src="public/leadpilot-logo.jpg" alt="LeadPilot CRM" width="120" style="border-radius: 16px;" />
</p>

<h1 align="center">LeadPilot CRM</h1>

<p align="center">
  <strong>AI-native sales CRM with WhatsApp (WAHA), verified bookings, guardrails, MCP server, and multi-tenant Postgres RLS.</strong>
</p>

<p align="center">
  <a href="https://leadpilot-crm-eight.vercel.app">Website &amp; Architecture</a> ·
  <a href="#quick-start-local-development">Quick Start</a> ·
  <a href="#docker-images">Docker Images</a> ·
  <a href="#verification">Verification</a>
</p>

---

## Overview

**LeadPilot CRM** is a self-hosted, multi-tenant sales operating system built in English with native AI agents, real-time inbox, visual sales pipelines, calendar bookings, follow-up automation, and a full CRM MCP server.

### Core Capabilities

- **WhatsApp & Omnichannel Inbox** — Real-time conversations via WAHA (WhatsApp), media handling, human handoff, and team assignment.
- **Native AI Agents with Guardrails** — Multi-provider LLM support (Google Gemini, Anthropic Claude, OpenAI) via Vercel AI SDK, per-tenant RAG knowledge base, pre-send guardrails, and live prompt testing.
- **CRM Pipelines & Kanban** — Visual deal pipelines, configurable stages, stage-entry notifications, lead scoring, and automated follow-up flows.
- **Verified Calendar & Bookings** — Native availability, appointment scheduling, waitlist offers, and Google Calendar sync.
- **MCP Server** — Full CRM capabilities exposed over Model Context Protocol (`/api/mcp`) with scoped API tokens.
- **Multi-Tenant Security** — Postgres Row-Level Security (RLS) across tenant tables, RBAC (`requireRole`), and audit logging.

---

## Tech Stack

- **Framework:** Next.js 16 (App Router, Turbopack) · React 19 · TypeScript 6 (strict)
- **UI:** Tailwind CSS 4 · shadcn/ui (`new-york`) · Lucide / Phosphor Icons
- **Database & Auth:** Supabase (PostgreSQL + pgvector + Auth + Realtime + Storage)
- **AI:** Vercel AI SDK (`@ai-sdk/google`, `@ai-sdk/anthropic`, `@ai-sdk/openai`)
- **Messaging:** WAHA (`devlikeapro/waha:latest-2026.11.1`, NOWEB engine)
- **Background Workers:** Event-sourced `event_log` & `job_queue` workers + scheduler

---

## Quick Start (Local Development)

### Prerequisites

- Node.js `>= 22` and `pnpm`
- Docker Desktop (for local Supabase and WAHA)
- Supabase CLI

### 1. Install dependencies

```bash
pnpm install
```

### 2. Start local Supabase & apply schema

```bash
supabase start
psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -v ON_ERROR_STOP=1 -f supabase/baseline.sql
```

### 3. Configure environment

Copy `.env.example` to `.env.local` and set your local Supabase URL/keys, `WAHA_BASE_URL`, `WAHA_API_KEY`, and a 32-byte base64 `AI_CRED_AES_KEY`.

### 4. Run the app and agent worker

```bash
# Terminal 1 — Next.js app (http://localhost:3000)
pnpm dev

# Terminal 2 — Background agent & event worker
pnpm worker
```

---

## Docker Images

Pre-built multi-arch (`linux/amd64`, `linux/arm64`) images are published to GitHub Container Registry via [`.github/workflows/publish-image.yml`](.github/workflows/publish-image.yml):

| Service | Image |
| --- | --- |
| App | `ghcr.io/pradeepsomannavar/leadpilot:stable` |
| Worker | `ghcr.io/pradeepsomannavar/leadpilot-worker:stable` |
| Scheduler | `ghcr.io/pradeepsomannavar/leadpilot-scheduler:stable` |
| Voice Agent | `ghcr.io/pradeepsomannavar/leadpilot-voice-agent:stable` |

Deploy with Docker Compose:

```bash
docker compose -f docker-compose.prod.yml --env-file .env up -d
```

---

## Verification

```bash
pnpm typecheck      # Strict TypeScript check
pnpm lint           # ESLint
pnpm lint:channels  # Channel abstraction boundary guard
pnpm lint:role-rank # RBAC guard check
pnpm build          # Production Next.js build
pnpm test:db        # Ephemeral Postgres: baseline install + idempotent update + RLS isolation invariants
```

Playwright smoke suite (against running app):

```bash
pnpm exec playwright test tests/e2e/smoke.spec.ts
```

---

## Repository Structure

| Path | Description |
| --- | --- |
| `app/` | Next.js App Router pages, layouts, Server Actions, and REST/MCP API routes |
| `components/` | Shared React UI components |
| `hooks/` | React Query & Realtime client hooks |
| `lib/` | Agent engine, AI providers, auth/RBAC, channels, CRM, calendar, billing, Supabase clients |
| `workers/` | `event_log` & agent background workers |
| `supabase/` | Versioned migrations and idempotent `baseline.sql` |
| `tests/` | English DB/RLS invariants (`tests/invariants/`) and Playwright smoke suite (`tests/e2e/`) |
