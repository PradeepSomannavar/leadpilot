# agent-engine — Gale port notes → DeskcommCRM (fusion)

> Doctrine of carriage. EVERY file in `lib/agent-engine/` follows these rules. Original source:
> `~/vendaval/daemon/src/` (historical reference; this directory is the canonical one from now on).

## Schema mapping (deterministic — code AND migration follow the SAME rule)

| Gale (old) | DeskcommCRM (canonical) |
|---|---|
| table `tenants` | **DOES NOT EXIST** → `organizations` (real CRM table) |
| coluna `tenant_id` | `organization_id uuid not null references organizations(id) on delete cascade` |
| `tenants.settings` | `organizations.settings` (jsonb, already exists) |
| table `leads` | **DOES NOT EXIST** → `contacts` (real CRM table) |
| coluna `lead_id` | `contact_id uuid not null references contacts(id) on delete cascade` |
| `leads.is_opted_out` (cache) | `contacts.is_blocked` (direct source — same database now) |
| `leads.bot_silenced_until` | `conversations.bot_silenced_until` (already exists) |
| `leads.force_human` (via CRM) | `contacts.force_human` (already exists) |
| LGPD cache (`legal_basis` etc.) | `contacts.consent` jsonb + `contacts.is_anonymized` |
| `leads.crm_conversation_id` | `conversations.id` (lookup by contact/channel) |
| `leads.channel_session_id` | `conversations.channel_session_id` / `channel_sessions.id` |
| table `event_inbox` | **DOES NOT EXIST** → drain reads `event_log` from direct CRM (same database) |
| table `inbox_items` | `agent_inbox_items` (new; `organization_id` nullable = platform) |
| table `org_llm_credentials` | **DOES NOT EXIST** → `ai_provider_credentials` (CRM BYOK) + fallback `ANTHROPIC_API_KEY` |
| other harness tables | keep the name; only the columns above change |

TS identifiers (`leadId`, `tenantId`) may remain in variable names when the
rename is risky, but ALL SQL uses the canonical names. New codes use `contactId`/`organizationId`.

## Hard inherited rules (still apply)
- `organization_id` always from a trusted source (job closure / event line), NEVER from a payload.
- Opt-out (`contacts.is_blocked`) / `force_human` irrevocable; no path sends over.
- Anti-ban (window, throttle+jitter, spinning, warm-up) runs BEFORE any send.
- Sending a message is ALWAYS a tool call and goes through `runBeforeSend` (chain with veto).
- Every model call goes through `edge/llm/run-model-call.ts`; budget checked BEFORE.
- PII outside of logs (`obs/` structured logger).

## Destination repo technical conventions
- Relative imports WITHOUT extension `.ts` (moduleResolution bundler).
- Without `console.log` — use `obs/logger`.
- AI SDK from repo: `ai` ^6 + `@ai-sdk/anthropic` ^3 (NOT Gale v7/v4). Mirror the use of
`generateText`/usage that `lib/ai/runtime/agent.ts` of Deskcomm already does.
- Zod from repo is v3 (`z.object().passthrough()`, `z.string().uuid()`) — NEVER APIs v4
  (`z.looseObject`, `z.uuid()`, `.loose()`, `z.iso.*`).
- DB worker runtime: `pg` Pool via env `SUPABASE_DB_URL` (same pattern as the self-host kit);
the dedicated role is `agent_worker` (login + bypassrls — created outside of migration).
- `lib/agent-engine/` is self-contained (no imports from `@/lib/...` from the app), EXCEPT the border
`crm/` which can import app handlers (e.g. `sendMessageHandler`) and `edge/llm/` which
  reuses `@/lib/crypto/aes_gcm` for BYOK.
- Migrations: `supabase/migrations/<YYYYMMDDHHMMSS>_0050_agent_harness.sql`, idempotente,
without BEGIN/COMMIT, RLS `tenant_isolation_<tabela>_all` via `fn_user_org_ids()` in every table
org-scoped, + appendix at `supabase/baseline.sql` + line at `MANIFEST.md`.

## Out of port (decision recorded)
- Canvas/Gale console: discarded (Deskcomm UI replaces).
- `eval/` and `optimizer/` (GEPA): enter Phase 3 (live flywheel), not physical fusion.
- `ops/backup.ts` and the session restart watchdog: Phase 4 (VPS hardening).
- `edge/crm/mcp-client.ts` transport MCP HTTP: dead — file keeps name but now only
  carrega `CrmEdgeConfig` (admin Supabase client) + `CrmTransportError`.

## Estado aplicado (2026-07-17)
- Migration 0038 ALREADY APPLIED on Supabase hosted (along with 0034–0037 which were
  pendentes) via `supabase db push`. Role `agent_worker` criada no banco; connection string
  em `.env.local` (`SUPABASE_DB_URL`).
