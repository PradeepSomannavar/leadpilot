<div align="center">

# LeadPilot CRM

**AI sales CRM for businesses that sell over WhatsApp.**
AI agents answer, qualify and follow up with your customers, while your team sees every conversation and every deal in one place.

[![Next.js 16](https://img.shields.io/badge/Next.js-16-black?logo=next.js)](https://nextjs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript)](https://www.typescriptlang.org)
[![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth%20%2B%20Storage-3ecf8e?logo=supabase)](https://supabase.com)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[Features](#features) · [Local development](#local-development) · [Branding](#branding) · [Deployment](#deployment) · [Docs](#documentation)

</div>

---

## What it is

LeadPilot CRM is a self-hosted sales system with WhatsApp as the main channel. Every client business
gets its own isolated workspace. Inside it, AI agents trained on that business's own knowledge talk to
leads, qualify them, move them through the sales pipeline and hand off to a human when needed.

It is built for local businesses that sell by chat: clinics, real estate agencies, shops, coaching and
course sellers, agencies and service providers.

## Features

- **AI agents that work the CRM.** Per-business knowledge base (RAG), skills the agent runs on its own, memory, sentiment analysis, AI-to-human handoff and per-business AI spending caps.
- **WhatsApp two ways.** Connect a number with a QR code (WAHA, multi-number, with anti-ban throttling and sending windows) or through Meta's official Cloud API with approved templates.
- **Follow-ups that keep leads alive.** Automatic revival of cold conversations, per-stage triggers, and a radar of conversations at risk of going unanswered.
- **Pipeline for any niche.** Rename the vocabulary per pipeline: a lead can be a *Customer*, *Patient* or *Buyer*; "won" can be *Paid*, *Booked* or *Closed*.
- **Team governance.** Four roles (viewer, agent, manager, admin), audited assignment and transfer, round-robin queue and automatic routing.
- **Webhooks and automations.** Capture leads from landing pages, forms, Zapier or n8n, and build WHEN / IF / THEN rules on top of CRM events.
- **Multi-tenant and private by design.** Row-level security on every business table, an append-only audit log, and anonymization tools for data-protection requests.
- **Your brand, from the screen.** Name, colors, logo, icon and custom CSS change from the admin panel, with no rebuild.

## The screens

| Group | Screens |
|---|---|
| **Support** | Inbox (WhatsApp conversations, people and AI side by side) · Radar · Quick replies |
| **CRM** | Kanban · Contacts · Pipelines (stages, vocabulary, loss reasons) |
| **AI Agent** | Agents · Follow-ups · Routers · Providers and Credentials · Knowledge · Memory · Skills · Runs · Usage and budget |
| **Channels** | Connections (QR or Meta official channel) · Webhooks |
| **Analytics** | Performance · AI Evolution · Audit log |
| **Organization** | Team · Support distribution · Security (MFA, sessions) · API tokens · Data protection |

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Next.js 16 App Router + React 19 + strict TypeScript |
| Styling | Tailwind 4 + shadcn/ui |
| Database | Supabase (Postgres with row-level security and `vector` for embeddings) |
| Auth | Supabase Auth via `@supabase/ssr` |
| Realtime and storage | Supabase Realtime and Storage (private bucket, signed URLs) |
| WhatsApp | WAHA (NOWEB engine) and Meta Cloud API |
| Background work | `event_log` table consumed by the worker and scheduler |
| Rate limiting | Redis (sliding window) |
| AI | Vercel AI SDK: Anthropic, OpenAI, OpenRouter, Google |
| Validation | Zod on every external input |

More detail in [`ARCHITECTURE.md`](ARCHITECTURE.md).

---

## Local development

### Requirements

- Node.js 22 and pnpm (`npm install -g pnpm`)
- Docker Desktop
- Git Bash (on Windows) for the shell scripts

### Option A: full stack in Docker (closest to production)

```bash
pnpm install
pnpm local:up    # local Supabase + app + worker + scheduler + WAHA + Redis
```

`pnpm local:up` starts a local Supabase, applies the database schema, writes `.env.local` with the
local credentials, and starts the app containers.
Other commands: `pnpm local:status`, `pnpm local:logs`, `pnpm local:down`.

App: <http://localhost:3000> · Health check: <http://localhost:3000/api/v1/health>

> **After a reboot**, if Docker Desktop shows the Supabase containers stopped, start them from a
> terminal (the Docker Desktop play button cannot start them, because the Supabase CLI created them
> without a compose file):
>
> ```bash
> docker start $(docker ps -aq --filter "name=supabase_")
> ```

### Option B: app in dev mode against your own Supabase project

```bash
pnpm install
cp .env.example .env.local   # point it at your Supabase project

# Schema: apply the baseline, NOT the migrations.
# The migration chain does not build from zero; the real schema lives in baseline.sql.

# On a NEW Supabase project, first enable the extensions the schema uses.
# Without them the baseline stops at `type public.vector does not exist`.
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -c \
  'create extension if not exists vector with schema public;
   create extension if not exists citext with schema public;
   create extension if not exists pg_trgm with schema public;'

psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f supabase/baseline.sql

pnpm dev       # the web app
pnpm worker    # the AI agent worker (separate process)
```

[`docs/SETUP.md`](docs/SETUP.md) covers every integration (Supabase, WAHA, AI providers, Redis, e-mail).

### Environment notes

- `SENTRY_DSN=off` keeps error reports private. Set it to your own Sentry DSN if you use Sentry.
- AI keys (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`) can go in `.env.local`, or each
  business can add its own under **AI › Credentials** in the app.
- `.env.local` is git-ignored. Never commit keys.

---

## Branding

Most branding needs no code at all. Log in as the installation admin and open **`/admin/marca`**:

- system name and brand color (the full light and dark palette is derived from one hex, with contrast checks)
- logo and app icon (PNG or JPG, up to 512 KB)
- custom CSS for fine adjustments, with a separate field for the dark theme

The database settings override the `.env` values. `APP_NAME` and `APP_ACCENT_HEX` in `.env` are the
starting values, and the access e-mails (sign-up and password reset) read `APP_ACCENT_HEX` from `.env`.

Full guide, including per-organization branding and e-mails: [`docs/white-label.md`](docs/white-label.md).

---

## Deployment

Production runs on any Linux VPS with Docker (4 GB RAM or more recommended). The installer kit lives in
[`hostgator-setup-kit/`](hostgator-setup-kit/README.md) and sets up the app, WhatsApp engine, workers
and database on the server.

Two models:

- **Shared:** one installation, and each paying business gets its own organization inside it.
- **Dedicated:** one installation per business, for clients who need their own server.

After any deploy, check that `/` returns **200** and `/app` returns **307** (redirect to login).

---

## Project structure

```
app/                    Next.js App Router
  app/                  authenticated screens (inbox, kanban, contacts, ai, settings…)
  api/v1/               REST API
components/             React components (ui/, inbox/, kanban/, shell/…)
lib/                    domain logic (supabase/, waha/, ai/, agent-engine/, i18n/, branding/…)
workers/                event_log consumers (AI, knowledge, data requests, media)
supabase/               baseline.sql (full schema) and versioned migrations
tests/                  unit, invariants (database), e2e, shell
scripts/                local stack, seeds and maintenance
docs/                   specs, runbooks, setup and white-label guides
hostgator-setup-kit/    VPS install and update scripts
```

## Languages

The interface supports several languages through [`lib/i18n/`](lib/i18n/idiomas.ts). Translations live in
`lib/i18n/translations/` (English is in `en.json`). To add a language, add a new translation file there.

## Tests

```bash
pnpm typecheck   # TypeScript, strict
pnpm lint        # ESLint
pnpm test:unit   # Vitest (whole repo, except tests/invariants)
pnpm test:db     # throwaway Postgres + baseline + row-level-security invariants (needs Docker)
pnpm test:e2e    # Playwright (needs the dev server)
```

Changed the schema, RLS, roles or webhooks? Run `pnpm test:db` too: `test:unit` does not cover the
database invariants.

## Documentation

| Doc | What's in it |
|---|---|
| [`docs/white-label.md`](docs/white-label.md) | Branding and reselling: name, colors, logo, e-mails, one install per client vs shared |
| [`docs/SETUP.md`](docs/SETUP.md) | Development setup for every integration |
| [`hostgator-setup-kit/README.md`](hostgator-setup-kit/README.md) | VPS installation kit |
| [`docs/ATUALIZANDO.md`](docs/ATUALIZANDO.md) | Updating an installation |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | One-page architecture overview |
| [`CLAUDE.md`](CLAUDE.md) | Code conventions: multi-tenancy, RLS, migrations, audit log |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Branch, commit and review flow |
| [`SECURITY.md`](SECURITY.md) | Security policy |

Some internal docs are still in Portuguese.

---

## License and attribution

LeadPilot CRM is based on [DeskcommCRM](https://github.com/melgarafael/DeskcommCRM), released under the
MIT license. The original copyright notice is kept in [`LICENSE`](LICENSE), as the license requires.
The software is provided "as is", without warranty.
