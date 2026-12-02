---
title: Technical Spec 11 — Internal MCP Server (Tool Catalog)
parent: docs/research/pre-development/ai-agent-framework-deskcomm-whatsapp/09-handoff.md
depends_on: 01-spec-platform-base.md, 02-spec-customer-360.md, 03-spec-whatsapp-waha.md, 04-spec-pipeline-attendance.md, 10-spec-ai-agents-runtime.md
related: 12-spec-ai-agents-ui.md
version: 0.1
status: draft (pre-implementation)
date: 2026-05-05
owner: Rafael Melgaço
---

# Spec 11 — Internal MCP Server (Tool Catalog)

> Internal server MCP that exposes **existing CRM operations** as consumable tools for agents (Spec 10) and, in the future, for external customers MCP (Cursor, Claude Desktop). This spec describes **only tools that map existing endpoints to `app/api/v1/`** — it does not create new CRUD, just repackages it.

---

## 1. Overview

### 1.1 Purpose

- **For internal agents (Spec 10)**: ToolLoopAgent consumes via `createMCPClient` HTTP/SSE, executes tools in the loop as instructed by the system prompt.
- **For external customers (future)**: retailers can plug Cursor/Claude Desktop into their own CRM via API key. Out of MVP, but the design doesn't close the door.

### 1.2 Stack

- `@modelcontextprotocol/sdk` server (TypeScript)
- Hosted at `app/api/mcp/route.ts` (Next.js Route Handler with Streamable HTTP transport)
- Auth: Bearer token (`dsk_...`) — mesma API key do REST `/api/v1/` (Spec 01 §api-tokens). Tabela `api_tokens` reutilizada
- RLS: tools run via Supabase authenticated client, **same policy** as REST. Zero ad-hoc authorization code within tools

### 1.3 Principles

1. **Each tool = 1 existing REST endpoint**. No tool that does custom SQL query — always via the same REST handler/RPC. Ensures that previously tested rules (audit, rate limit, RLS) apply.
2. **Zod schemas are the contract.** Same schemas used in REST. DRY.
3. **Mutations record audit log identical to REST**. `actor_type='ai_agent'`, `actor_id=run.id` instead of the user.
4. **Idempotence in creations**: MCP external clients can send `Idempotency-Key`; the internal runtime derives the key from `sourceJobId` and the hash of the validated input. The writing uses the handler's shared receipt, without using `claim` as the operation identity.
5. **Handoff is a native tool (not a REST endpoint)** — only exception: `crm_request_human_handoff` is specific to the agent runtime, it does not have a REST mirror.

---

## 2. Transport & Auth

### Internal shift execution

`lib/ai/runtime/tools.ts` assembles the in-process bridge used by customer service and
Operator. Within each assembly, writings that receive `lead_id` and
`crm_manage_tags` with `target_kind='lead'` wait for the handler to complete
for the same organization/business pair, including its activities and
events. The key uses the effective deal after the shift contact translation.
Different readings and businesses continue in parallel. Role, scope, audit
and the `moveLeadHandler` optimistic filter remain native.
When starting a write handler, the bridge revalidates the service boundary
with `guardServiceEffect`, after any queue waiting. The authority that
value when the call arrived is not reused as permission to execute it.

The queue is local to the shift: it does not order external HTTP/MCP requests, shifts
distinct, human actions or tools that solve the business indirectly
by the agenda. It does not replace protection at the bank and does not repeat conflicts. A handler
which settles with failure releases the next call, preserving the refusal and its
audit for the model.
A queue call has a return ceiling equal to the default token window MCP
(`EPHEMERAL_TOKEN_TTL_SEC`, currently 300 seconds), counted from entry into the
queue, including waiting. It is not the remaining term of the credential. When exceeding it,
the model receives `lead_write_outcome_unknown` and `resultado_incerto`, with
guidance not to confirm or repeat the writing and ask for human conference.
The refusal continues in `mcp.tool_called` and in the bridge's structured log.

This ceiling **does not cancel** the handler or release the next one: the key is refused
in the expired assembly. A shared record in process prevents new
assemblies/shifts of starting writing in this organization/business pair until all
expired handlers actually settle; liquidation removes this impediment
automatically. Other businesses, organizations and reading remain free.
An effect that has already started may complete late. The registry does not coordinate processes
distinct or written outside the bridge; a handler that never seats keeps the
impediment until recovery/restart of the process. There is no automatic retry.
Regression: `tests/unit/escritas-do-negocio-no-turno.test.ts` reproduces the collision
with native handlers and in-memory adapter, without external database or model.

### 2.1 Endpoint

```
POST /api/mcp                          (Streamable HTTP / SSE)
GET  /api/mcp                          (SSE stream initiation; AI SDK MCP client default)
```

Transport according to MCP spec 2025-06: Streamable HTTP recommended, legacy SSE fallback.

### 2.2 Auth

```
Authorization: Bearer dsk_xxxxxxxxxxxxxxxxxxxx
```

- Token plain prefix `dsk_`. Validado via SHA256 hash em `api_tokens` (Spec 01).
- Token resolve `organization_id` + `role` + `actor_type` (`user` ou `system`).
- For agents (Spec 10), the runner mints an ephemeral token (TTL 5min) scoped: `actor_type='ai_agent'`, `agent_run_id=run.id`. Does not appear in the UI; It's internal.
- Token scope: tools can check `tok.role >= manager` for sensitive mutations (same rules as REST).

### 2.3 Erros

MCP error codes mapeados:

| HTTP / scenario | MCP error code |
|---|---|
| 401 invalid token | `-32001` Unauthorized |
| 403 insufficient role | `-32002` Forbidden |
| 404 not found | `-32003` Not Found |
| 422 validation | `-32602` Invalid Params |
| 429 rate limit | `-32004` Rate Limited |
| 500 | `-32603` Internal Error |

---

## 3. Tools Catalog (MVP)

Only tools that map existing endpoints to `app/api/v1/`. Checked against `app/api/v1/` on 2026-05-05.

### 3.1 Read tools (always safe)

#### `crm_search_contacts`
**Maps to**: `GET /api/v1/contacts?query=...&limit=...`

```ts
inputSchema: z.object({
  query: z.string().min(1).max(200),
  limit: z.number().int().min(1).max(50).default(10),
  cursor: z.string().optional()
})

outputSchema: z.object({
  contacts: z.array(z.object({
    id: z.string().uuid(),
    name: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    tags: z.array(z.string()),
    created_at: z.string()
  })),
  has_more: z.boolean()
})
```

#### `crm_get_contact`
**Maps to**: `GET /api/v1/contacts/:id`

```ts
inputSchema: z.object({ contact_id: z.string().uuid() })
outputSchema: ContactDetail (full schema)
```

#### `crm_list_conversations`
**Maps to**: `GET /api/v1/conversations?contact_id=...&status=...`

```ts
inputSchema: z.object({
  contact_id: z.string().uuid().optional(),
  status: z.enum(['open', 'pending', 'closed']).optional(),
  limit: z.number().int().min(1).max(50).default(10)
})
```

#### `crm_get_conversation`
**Maps to**: `GET /api/v1/conversations/:id`

```ts
inputSchema: z.object({ conversation_id: z.string().uuid() })
outputSchema: ConversationDetail (with last_message_at, contact, channel_session)
```

#### `crm_get_conversation_history`
**Maps to**: `GET /api/v1/messages?conversation_id=...&limit=...`

```ts
inputSchema: z.object({
  conversation_id: z.string().uuid(),
  limit: z.number().int().min(1).max(100).default(20),
  before: z.string().datetime().optional()
})

outputSchema: z.object({
  messages: z.array(z.object({
    id, role: z.enum(['inbound', 'outbound']),
    body: z.string(),
    sent_by: z.enum(['contact', 'agent_user', 'ai_agent', 'system']),
    sent_at: z.string()
  }))
})
```

> **Important**: agent loads history via this tool, NOT via system prompt parameter. Keeps the system prompt lean and only charges relevant history tokens when necessary.

#### `crm_list_leads`
**Maps to**: `GET /api/v1/leads?contact_id=...&pipeline_id=...&stage_id=...`

```ts
inputSchema: z.object({
  contact_id: z.string().uuid().optional(),
  pipeline_id: z.string().uuid().optional(),
  stage_id: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(10)
})
```

#### `crm_get_lead`
**Maps to**: `GET /api/v1/leads/:id`

#### `crm_list_pipelines`
**Maps to**: `GET /api/v1/pipelines`

```ts
inputSchema: z.object({})  // sem args
outputSchema: z.object({
  pipelines: z.array(z.object({
    id, name, vocabulary: z.record(z.string()),
    stages: z.array(z.object({ id, name, position }))
  }))
})
```

### 3.2 Write tools (mutations, role >= manager)

#### `crm_send_whatsapp_message`
**Maps to**: `POST /api/v1/messages` (outbound sending) — existing handler

```ts
inputSchema: z.object({
  conversation_id: z.string().uuid(),
  body: z.string().min(1).max(4096),
  media_url: z.string().url().optional()
})

outputSchema: z.object({
  message_id: z.string().uuid(),
  status: z.enum(['sending', 'sent', 'failed']),
  external_id: z.string().nullable()
})
```

**Note**: agent does NOT call this tool in the normal flow — the Spec 10 §6 runner already sends the final `result.text` via `sendWAHA`. This tool exists for cases where the agent needs to send **more than one message** (e.g. list of products in separate messages).

#### `crm_create_lead`
**Maps to**: `POST /api/v1/leads`

```ts
inputSchema: z.object({
  pipeline_id: z.string().uuid(),
  stage_id: z.string().uuid(),
  contact_id: z.string().uuid(),
  title: z.string(),
  value_cents: z.number().int().nonnegative().optional(),
  custom_fields: z.record(z.unknown()).optional()
})
```

#### `crm_update_lead`
**Maps to**: `PATCH /api/v1/leads/:id`

```ts
inputSchema: z.object({
  lead_id: z.string().uuid(),
  stage_id: z.string().uuid().optional(),
  title: z.string().optional(),
  value_cents: z.number().int().nonnegative().optional(),
  tags: z.array(z.string()).optional(),
  custom_fields: z.record(z.unknown()).optional()
})
```

#### `crm_move_lead_stage`
**Maps to**: `PATCH /api/v1/leads/:id` (atalho semanticamente claro)

```ts
inputSchema: z.object({
  lead_id: z.string().uuid(),
  to_stage_id: z.string().uuid(),
  reason: z.string().max(500).optional()
})
```

Audit log entry with `change.from_stage_id`, `change.to_stage_id`, `reason`.

### 3.3 Special tool (no REST counterpart)

#### `crm_request_human_handoff`
**No REST mirror** — runtime specific.

```ts
inputSchema: z.object({
  reason: z.string().min(1).max(500),
  urgency: z.enum(['low', 'normal', 'high']).default('normal'),
  suggested_assignee_role: z.enum(['agent', 'manager']).default('agent')
})

outputSchema: z.object({
  handoff_recorded: z.literal(true),
  conversation_id: z.string().uuid(),
  next_action: z.string()  // texto para o agente compor a mensagem final
})
```

**Side effects**:
1. Update `conversations.assigned_user_id` for the available attendant (round-robin between users with role >= `suggested_assignee_role` and `presence='online'`)
2. Insert `crm_lead_activities` with `type='handoff'`, `metadata: { reason, urgency, source: 'ai_agent', run_id }`
3. Insert `event_log` `ai_agent.handoff_triggered`
4. Audit log entry `conversation.handoff` with `actor_type='ai_agent'`
5. **Mark the run with `status='handoff'`** (instead of 'completed') — Spec 10 §6.2 runtime detects and terminates appropriately
6. Response `next_action` is a string suggesting to the agent what to say to the user ("I'll connect you with a human agent now") — agent integrates it into the final response

---

## 4. Tool selection (per agent)

The agent version stores `tool_ids text[]` (Spec 10 §3.2). Validation on publish:

```ts
const VALID_TOOL_IDS = [
  'crm_search_contacts', 'crm_get_contact',
  'crm_list_conversations', 'crm_get_conversation', 'crm_get_conversation_history',
  'crm_list_leads', 'crm_get_lead', 'crm_list_pipelines',
  'crm_send_whatsapp_message', 'crm_create_lead', 'crm_update_lead', 'crm_move_lead_stage',
  'crm_request_human_handoff'
]

validateToolIds(version.tool_ids).forEach(t => {
  if (!VALID_TOOL_IDS.includes(t)) throw new ValidationError(`Unknown tool: ${t}`)
})
```

Endpoint `GET /api/v1/mcp/tools` (admin+) returns the complete catalog with schemas for UI Spec 12 §3 populating the checklist.

In the agents' internal runtime, `ai_agent_versions.followup.callback_enabled=false`
removes `crm_schedule_followup` after selection by `tool_ids`, to
Conversationalist and for the Operator. The filter keeps `crm_list_followups`,
`crm_cancel_followup`, `crm_enroll_followup_flow` e ferramentas de agendamento
of commitment. Generic public surface `/api/mcp` receives no policy
per-agent: it continues to obey the caller's token and permissions.

---

## 5. Implementation (skeleton)

### 5.1 File structure

```
app/api/mcp/
  route.ts                  # MCP server entrypoint (Streamable HTTP)
lib/mcp/
  server.ts                 # createServer com tools registradas
  auth.ts                   # validateBearerToken → { organization_id, role, actor }
  tools/
    index.ts                # exports + VALID_TOOL_IDS array
    contacts.ts             # crm_search_contacts, crm_get_contact
    conversations.ts        # 3 tools
    messages.ts             # crm_send_whatsapp_message
    leads.ts                # 4 tools
    pipelines.ts            # crm_list_pipelines
    handoff.ts              # crm_request_human_handoff
  schemas.ts                # Zod shared schemas (importadas dos handlers REST)
```

### 5.2 Tool wiring exemplo

```ts
// lib/mcp/tools/contacts.ts
import { z } from 'zod'
import type { McpToolHandler } from '../types'
import { listContactsHandler } from '@/app/api/v1/contacts/_handler'  // refactor: extrair handler core

export const crmSearchContacts: McpToolHandler = {
  name: 'crm_search_contacts',
  description: 'Search contacts by name, phone, or email. Returns up to 50 matches.',
  inputSchema: z.object({
    query: z.string().min(1).max(200),
    limit: z.number().int().min(1).max(50).default(10)
  }),
  handler: async (input, ctx) => {
    // ctx.organization_id, ctx.role, ctx.actor injetados pelo server core
    const result = await listContactsHandler({
      organization_id: ctx.organization_id,
      query: input.query,
      limit: input.limit
    })
    return {
      contacts: result.contacts,
      has_more: result.has_more
    }
  }
}
```

**Refactor required**: extract handler core from each Route Handler `app/api/v1/<resource>/route.ts` to `app/api/v1/<resource>/_handler.ts` so that (a) Route Handler calls and (b) MCP tool calls. Maintains centralized audit, RLS, validation. It is already a good practice that was about to be done.

### 5.3 Server core (`lib/mcp/server.ts`)

```ts
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp'
import { allTools } from './tools'

export function createMcpServer() {
  const server = new McpServer({
    name: 'deskcomm-crm',
    version: '0.1.0'
  })

  for (const t of allTools) {
    server.tool(t.name, t.description, t.inputSchema.shape, async (args, extra) => {
      const ctx = await resolveContext(extra)        // organization_id, role, actor from auth
      try {
        const result = await t.handler(args, ctx)
        await auditLog(t.name, args, result, ctx)    // mesmo audit do REST
        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: e.message }] }
      }
    })
  }

  return server
}
```

### 5.4 Route handler

```ts
// app/api/mcp/route.ts
import { createMcpServer } from '@/lib/mcp/server'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: NextRequest) {
  const auth = await validateBearerToken(req.headers.get('authorization'))
  if (!auth) return new Response('Unauthorized', { status: 401 })

  const transport = new StreamableHTTPServerTransport({ /* config */ })
  const server = createMcpServer()
  await server.connect(transport)
  return transport.handleRequest(req, auth)
}

export const GET = POST   // SSE stream initiation
```

---

## 6. Audit log

Each tool call (success or failure) generates an entry in `api_audit_log`:

```sql
insert into api_audit_log (
  organization_id, actor_type, actor_id,
  action, resource_type, resource_id,
  request_payload, response_status,
  duration_ms
) values (
  $org, 'ai_agent', $run_id,
  'mcp.tool_called', 'mcp_tool', $tool_name,
  jsonb_build_object('args', $args, 'result_summary', $summary),
  $status, $duration
)
```

`actor_type='ai_agent'` allows you to filter audit by source (human vs automatic) — useful for LGPD and investigations.

---

## 7. Rate limiting (per token)

- Per token: 60 calls/min (sliding window Upstash)
- Per organization: 600 calls/min agregado
- Per tool: write tools (`*_create*`, `*_update*`, `*_send*`) limited to 30/min per token

Exceeded → MCP error `-32004` Rate Limited. Agent may attempt to continue with remaining tools or abort.

---

## 8. Observability

Additional metric in `ai_agent_runs.tool_calls` jsonb (Spec 10 §3.4):

```jsonb
[
  {
    "step": 1,
    "tool_name": "crm_search_contacts",
    "args": { "query": "joao" },
    "result_summary": "3 contacts matched",
    "started_at": "...",
    "ended_at": "...",
    "duration_ms": 142,
    "tokens_in": 0,
    "error": null
  }
]
```

Sentry breadcrumbs: 1 per tool call, with `tool_name`, `duration_ms`, `error_code` (without complete args to avoid PII leak).

---

## 9. Tests

- Unit by tool: input validation, output shape, RLS scope (org A only sees org A)
- Integration: invalid bearer token → 401; insufficient roll → 403; rate limit → 429
- Concurrent calls: 10 parallel calls same tool, same org → all pass, audit registers 10
- Adversarial: tool tries to access `organization_id` from the body instead of ctx → fail test guarantees use of ctx

---

## 10. Definition of Done

1. `app/api/mcp/route.ts` deployado, GET+POST handlers funcionando
2. 13 registered tools (10 that map REST + 3 utilities: handoff, list_pipelines, get_conversation_history)
3. Endpoint `GET /api/v1/mcp/tools` returning catalog with schemas
4. Refactor: each Route Handler `/api/v1/<resource>/route.ts` has `_handler.ts` extracted
5. Audit log entries `mcp.tool_called` aparecendo
6. Rate limit aplicado (Upstash)
7. Ephemeral mint token for `actor_type='ai_agent'` implemented
8. Bearer plaintext never in log/Sentry (smoke test on CI)
9. Tenant-facing documentation: how to connect Cursor/Claude Desktop to MCP (preview-only, in MVP exposed only internally)
10. Spec 10 client MCP connects successfully and lists tools

---

## 11. Cross-references

- Spec 10 — runtime that consumes this MCP via `createMCPClient`
- Spec 01 — `api_tokens` table reused for bearer auth
- Spec 02/03/04 — REST handlers that tools encapsulate
- Spec 12 — UI shows catalog of tools for tenant to choose per agent
