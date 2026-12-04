---
title: Technical Spec 09 — Frontend ↔ Backend Integration Contract
parent: 00-prd-master.md
depends_on:
  - 01-spec-platform-base.md
  - 02-spec-customer-360.md
  - 03-spec-whatsapp-waha.md
  - 04-spec-pipeline-attendance.md
  - 05-spec-ai-rag-handoff.md
  - 06-spec-nuvemshop-lgpd.md
  - 07-spec-events-workers.md
version: 0.1
status: under review
date: 2026-04-28
owner: Rafael Melgaço
---

# Spec 09 — Frontend ↔ Backend Integration Contract

> Operational playbook for end-to-end communication between the frontend (Next.js 15 App Router) and the backend (Supabase + API Routes + Workers) of DeskcommCRM. This spec **closes decisions** that were scattered throughout Specs 01–08 and consolidates the contract that every frontend dev must consult **before coding any screen**.

---

## 1. Overview & Objectives

### 1.1 Why does this spec exist

Specs 01–08 cover schema, RLS, events, workers, integrations, and deployment. There is no “how the frontend talks to all of this” in a single document. The result is a dispersed decision: new dev chooses SWR in one place, TanStack in another, calls Supabase directly in the client component, forgets `Idempotency-Key`, sets up WebSocket himself, or writes by hand breaking the chain generated from the schema.

This spec ends that dispersion. Each frontend operation has **a canonical path** documented here. If a pattern isn't here, it doesn't exist — open PR to add it before using it.

### 1.2 Who should read it

- **All frontend dev** before implementing a `screen-inventory` screen.
- **Tech lead / architect** when reviewing PR that touches data layer.
- **Dev backend** when designing new endpoint — to ensure that the contract fits within the hooks of this document.
- **QA** when writing error/recovery scenarios.

### 1.3 Non-negotiable principles

1. **Type-safe end-to-end.** Tipos fluem do schema Postgres → `lib/database.types.ts` → `lib/types/` → Zod schemas → API routes → hooks → componentes. Romper a cadeia exige ADR.
2. **Auth never improvised.** Session cookie `@supabase/ssr` in user flow; Bearer token in server-to-server. There is no third way.
3. **Idempotence by default in mutations.** Every creation via `apiClient.post` injects `Idempotency-Key` automatically. Every critical mutation (send message, claim, move card) uses an idempotency key derived from the payload identity.
4. **Realtime with mandatory cleanup.** All subscriptions go through `useRealtimeChannel`. `useEffect` cleanup is part of the contract — there is no “forgot to close channel”.
5. **Errors mapped to a single playbook.** The matrix in §8 is the truth. An unknown `error.code` in the UI = bug.

---

## 2. Communication Stack — Decision Matrix

This table is the **first thing to consult** when starting a feature.

| Type of operation | Chosen mechanism | Why | Do not use when |
|---|---|---|---|
| Read initial page (RSC) | Server Component + `lib/supabase/server.ts` (`createClient` async) | Streaming SSR, type-safe, RLS applies via cookie, zero JS in first paint | Operation requires interactivity (filters that change URLs are not enough) or high frequency refresh |
| Interactive read (filters, search, on-focus refetch) | TanStack Query (`@tanstack/react-query`) + Supabase browser client | Shared cache between routes, stale-while-revalidate, optimistic, cross invalidations | The page is purely RSC and the state lives in the URL |
| Simple form mutation | Server Action (`'use server'`) | Clean DX, progressive enhancement, integrated `revalidatePath`/`revalidateTag`, no fetch boilerplate | Mutation needs complex optimistic UI, streamed partial return, or runs outside the form flow |
| Mutation with optimistic UI (drag-drop, send message, claim) | TanStack Query `useMutation` + API route `/api/v1/*` via `apiClient` | Fine control of `onMutate`/`onError`/`onSuccess`, explicit rollback, automatic `Idempotency-Key` | The mutation is simple and fits in a form with `useFormState` |
| Server-to-server mutation (external webhooks calling back) | API Route with Bearer auth (`Authorization: Bearer dsk_...`) | Canonical REST standard, integrated audit log, cookieless isolation | Operation initiated by a logged in human |
| Realtime updates (inbox, kanban, channel session, presence) | Supabase Realtime via `useRealtimeChannel` hook | Automatic push with RLS applied to events, scales without its own worker | Local state changes with each keystroke (use `useState`); change has no more than 1 observer |
| File upload (media WhatsApp, policy in PDF) | Direct upload to Supabase Storage with signed URL | Server bypass for large files, without taking up serverless function per minute | Files <100KB: passing directly via Server Action is simpler |

### 2.1 Explicit anti-patterns

- **DO NOT** call `supabase.from('crm_leads').insert(...)` directly in the Client Component for mutations. Always via Server Action or API route. Justification: audit log, idempotence, Zod validation and rate-limit are in one place.
- **DO NOT** consume `@supabase/supabase-js` raw for realtime. I always saw `useRealtimeChannel`. Justification: without a uniform cleanup, the tab accumulates zombie channels after browsing.
- **DO NOT** mix SWR with TanStack Query. Closed decision (ADR-01): TanStack Query is the only cache layer.
- **DO NOT** create `useState` global for data that lives in DB. TanStack Query cache is the source of truth on the client.
- **DO NOT** put Bearer token in query string (`?token=...`). API rejects with `auth_in_query_forbidden` (see Spec 01 §7.5).
- **DO NOT** call `supabase.auth.getSession()` in Server Component. Always use `getUser()` (validates JWT in the backend; see note in `lib/supabase/server.ts`).

---

## 3. Auth Propagation — Complete Flow

### 3.1 Sequence diagram — human user flow

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser
  participant MW as Next middleware
  participant RSC as Server Component
  participant SB as Supabase server client
  participant PG as Postgres + RLS

  B->>MW: GET /app/inbox (cookie sb-access-token)
  MW->>MW: refresh token se expira <60s
  MW-->>B: Set-Cookie (rotacionado, opcional)
  MW->>RSC: NextResponse.next() c/ x-request-id
  RSC->>SB: createClient() (lê cookie do request)
  SB->>SB: getUser() → valida JWT no backend
  SB->>PG: SELECT ... (JWT como auth.jwt())
  PG->>PG: RLS policy: org_id IN (fn_user_orgs(auth.uid()))
  PG-->>SB: rows filtradas por tenant
  SB-->>RSC: data
  RSC-->>B: HTML streamado + RSC payload
```

### 3.2 Middleware — refresh + redirect

```ts
// middleware.ts
import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

const PUBLIC_PATHS = [/^\/$/, /^\/login(\/.*)?$/, /^\/api\/v1\/webhooks\/.*/, /^\/api\/v1\/health$/];

export async function middleware(req: NextRequest) {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  const res = NextResponse.next({ request: { headers: new Headers(req.headers) } });
  res.headers.set('x-request-id', requestId);

  const isPublic = PUBLIC_PATHS.some((re) => re.test(req.nextUrl.pathname));
  if (isPublic) return res;

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (cookies) => cookies.forEach(({ name, value, options }) => res.cookies.set(name, value, options)),
      },
    },
  );

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', req.nextUrl.pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }

  // Super-admin gating
  if (req.nextUrl.pathname.startsWith('/admin')) {
    const { data: isAdmin } = await supabase.rpc('fn_is_platform_admin');
    if (!isAdmin) {
      const url = req.nextUrl.clone();
      url.pathname = '/403';
      return NextResponse.redirect(url);
    }
  }
  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
```

### 3.3 Server client — cookie reading

It already exists in `lib/supabase/server.ts` — use `createClient()` (async) whenever it is inside a Server Component, Route Handler or Server Action. Each call creates a new client scoped to that request — **not cached globally**.

### 3.4 RLS via JWT

The Supabase session cookie loads a JWT with `sub = user_id`. When `lib/supabase/server.ts` queries Postgres, the function `auth.uid()` returns this `sub`. The canonical helpers (`fn_user_orgs`, `fn_is_platform_admin`, see Spec 01 §2.7) use this to crash the tenant.

> **Rule:** the frontend never selects `organization_id` manually in a query. It is resolved by Postgres via RLS. If you are writing `.eq('organization_id', orgId)` in the client, you are duplicating the filter — checking if the policy is not covering it.

### 3.5 Bearer server-to-server

```mermaid
sequenceDiagram
  participant Ext as Sistema externo
  participant API as /api/v1/*
  participant DB as api_tokens
  participant Adm as Supabase admin client

  Ext->>API: GET /api/v1/leads<br/>Authorization: Bearer dsk_<prefixo>_<segredo>
  API->>DB: SELECT org_id, scopes, revoked_at, expires_at<br/>WHERE token_hash = sha256($token)
  DB-->>API: { org_id, scopes }
  API->>API: requestContext.set({ orgId, scopes, requestId })
  API->>Adm: createAdminClient().from('crm_leads')<br/>.select('*').eq('organization_id', orgId)
  Adm-->>API: rows (org-scoped manualmente)
  API-->>Ext: 200 + audit_log row
```

Detalhes: see Spec 01 §4.4 and §7.5. Critical points for the frontend:
- **Frontend never reads Bearer token.** Tokens are server-side only; UI only shows the token once at `<TokenRevealDialog>` (screen 71) when creating.
- Revogar token via `POST /api/v1/api-tokens/:id/revoke` — invalida em <1s (cache de 0 segundos no lookup).

### 3.6 Realtime auth

Supabase Realtime uses the same JWT as the cookie. When `useRealtimeChannel` calls `supabase.channel(...).subscribe()`, JWT goes along via WebSocket; RLS policies apply to `postgres_changes` events, so one tenant never receives payload from another.

> **Patch:** if the JWT times out during a long session (default 1h), the realtime drops silently. The middleware refreshes on HTTP requests, but if the user remains on a still screen, it is necessary to call `supabase.auth.refreshSession()` periodically. The `useAuth` hook (Tier 1) takes care of this with `setInterval(40min)`.

### 3.7 Platform administration and session monitoring

The `/admin` area manages the installation. To open an organization's data, the administrator initiates a `full` or `support_readonly` follow-up on the tenant detail. The backend derives actor and `auth.session_id` from the authenticated session, validates the current authority, target, mode, maximum TTL of one hour, and MFA policy, and then writes `platform_support_sessions`. The browser navigates to the organization's application with a persistent banner and exit action.

On each request, `fn_support_context` reconfirms Auth session, actor, active organization, deadline, authority and effective mode. `full` projects paper `admin`; `support_readonly` projects `viewer` and its restrictive fences even defeat a physical admin membership on the target. The mechanism does not create membership, does not exchange identity and does not confine other sessions or platform rights outside the target.

Expiration or revocation invalidates the opened snapshot and blocks continuation to explicit exit. A downgrade `full → support_readonly` invalidates the admin state and removes writing, but keeps the session active for permitted reading, without requiring a restart. The output depends on session ownership, restores the previous organization, and resets the visual and cache boundary. Operations across application surfaces register real actor and `support_session_id`; this does not promise raw DML auditing. OAuth callbacks use state signed with actor/session and revalidate the fence before the effect. Complete contract: [`docs/support-sessions.md`](../support-sessions.md).

---

## 4. HTTP Client Wrapper — `lib/api/client.ts`

Single wrapper that every frontend REST API call uses. Replaces `fetch` directly.

### 4.1 Tipos

```ts
// lib/api/types.ts
export interface ApiSuccess<T> {
  data: T;
  meta?: {
    cursor?: string | null;
    has_more?: boolean;
    total?: number;
    request_id: string;
  };
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public details: Record<string, unknown> | undefined,
    public requestId: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}
```

### 4.2 Client

```ts
// lib/api/client.ts
import { v4 as uuid } from 'uuid';
import type { ZodSchema } from 'zod';
import { ApiError, type ApiSuccess, type ApiErrorBody } from './types';

const DEFAULT_TIMEOUT_MS = 10_000;
const RETRYABLE = new Set([429, 503]);

interface RequestOptions<T> {
  schema?: ZodSchema<T>;
  idempotencyKey?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body: unknown | undefined,
  opts: RequestOptions<T> = {},
): Promise<T> {
  const { schema, idempotencyKey, timeoutMs = DEFAULT_TIMEOUT_MS, signal, headers = {} } = opts;
  const requestId = uuid();
  const isMutation = method !== 'GET';

  const finalHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Request-Id': requestId,
    ...headers,
  };

  if (isMutation) {
    finalHeaders['Idempotency-Key'] = idempotencyKey ?? uuid();
  }

  const ctrl = new AbortController();
  const timeoutId = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);
  signal?.addEventListener('abort', () => ctrl.abort(signal.reason));

  let attempt = 0;
  const maxAttempts = 3;

  try {
    while (true) {
      attempt++;
      const res = await fetch(path, {
        method,
        headers: finalHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
        credentials: 'same-origin',
      });

      // Retry exponencial pra 429 e 503
      if (RETRYABLE.has(res.status) && attempt < maxAttempts) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const base = 200 * 2 ** (attempt - 1); // 200, 400, 800
        const jitter = Math.random() * 100;
        const delay = retryAfter > 0 ? retryAfter * 1000 : base + jitter;
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }

      const json = (await res.json().catch(() => ({}))) as ApiSuccess<T> | ApiErrorBody;

      if (!res.ok) {
        const err = (json as ApiErrorBody).error;
        throw new ApiError(
          res.status,
          err?.code ?? 'unknown',
          err?.details,
          err?.request_id ?? requestId,
          err?.message ?? `HTTP ${res.status}`,
        );
      }

      const data = (json as ApiSuccess<T>).data;
      if (schema) return schema.parse(data);
      return data;
    }
  } finally {
    clearTimeout(timeoutId);
  }
}

export const apiClient = {
  get:    <T>(path: string, opts?: RequestOptions<T>) => request<T>('GET', path, undefined, opts),
  post:   <T>(path: string, body: unknown, opts?: RequestOptions<T>) => request<T>('POST', path, body, opts),
  patch:  <T>(path: string, body: unknown, opts?: RequestOptions<T>) => request<T>('PATCH', path, body, opts),
  delete: <T>(path: string, opts?: RequestOptions<T>) => request<T>('DELETE', path, undefined, opts),
};
```

### 4.3 Actual usage

```ts
const lead = await apiClient.post<Lead>(
  '/api/v1/leads',
  { pipeline_id: 'uuid', title: 'Novo cliente' },
  {
    schema: leadSchema,                      // valida response runtime
    idempotencyKey: `lead-from-conv-${convId}`, // override pro caso de auto-criação a partir de conversa
  },
);
```

### 4.4 Design notes

- **Cookies go automatically** via `credentials: 'same-origin'` — no need for hook injecting.
- **Retry only for 429 and 503.** 4xx/5xx outside of these two go up as `ApiError` straight. Reason: idempotence is guaranteed server-side; retry of 500 can trigger double side-effect if the transaction has partially passed.
- **Default timeout 10s.** Override for uploads (60s) or cron debugging (30s).
- **Zod optional**, but mandatory at feature boundary P0 (see ADR-03).

---

## 5. Type Safety Boundary

The chain has 6 links. Breaking up anyone requires justification in PR.

### 5.1 Cadeia

1. **DB schema** → migrations SQL (Spec 01 §2, Spec 02 §2, Spec 03 §3, etc).
2. **Generated types** → `lib/database.types.ts` (regenerated via `pnpm gen:types` after each migration; ~2184 lines today).
3. **Domain aliases** → `lib/types/<entity>.ts` with lean aliases.
4. **Zod schemas** → `lib/schemas/<entity>.ts` with 1 schema per entity for the boundary of API routes.
5. **API contracts** → each API route exports `request` and `response` types.
6. **Frontend hooks** → consomem os types via TanStack Query generics.

### 5.2 Exemplo — Lead

```ts
// lib/types/leads.ts
import type { Database } from '@/lib/database.types';
export type Lead = Database['public']['Tables']['crm_leads']['Row'];
export type LeadInsert = Database['public']['Tables']['crm_leads']['Insert'];
export type LeadUpdate = Database['public']['Tables']['crm_leads']['Update'];
export type LeadStatus = Lead['status']; // 'open' | 'won' | 'lost' | 'archived'

// lib/schemas/leads.ts
import { z } from 'zod';
export const createLeadSchema = z.object({
  pipeline_id: z.string().uuid(),
  title: z.string().min(1).max(200),
  contact_id: z.string().uuid().optional(),
  stage_id: z.string().uuid().optional(),
  value_cents: z.number().int().nonnegative().optional(),
  custom_fields: z.record(z.string(), z.unknown()).default({}),
});
export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const moveLeadSchema = z.object({
  stage_id: z.string().uuid(),
  position_in_stage: z.number(),
  expected_updated_at: z.string().datetime(), // optimistic concurrency
});
export type MoveLeadInput = z.infer<typeof moveLeadSchema>;

// app/api/v1/leads/route.ts
import { createLeadSchema } from '@/lib/schemas/leads';
import { jsonOk, jsonError } from '@/lib/api/wrapper';
export async function POST(req: Request) {
  const parsed = createLeadSchema.safeParse(await req.json());
  if (!parsed.success) return jsonError(422, 'validation_error', parsed.error.flatten());
  // ... insert
  return jsonOk(lead);
}

// hooks/data/useCreateLead.ts
import { useMutation } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { type Lead } from '@/lib/types/leads';
import { type CreateLeadInput } from '@/lib/schemas/leads';
import { ApiError } from '@/lib/api/types';

export function useCreateLead() {
  return useMutation<Lead, ApiError, CreateLeadInput>({
    mutationFn: (input) => apiClient.post<Lead>('/api/v1/leads', input),
  });
}
```

### 5.3 Rule of thumb

> A TS file on the frontend that imports from `@supabase/supabase-js` raw without going through `lib/types/` or `lib/schemas/` is a code smell. Code review should stop.

---

## 6. Realtime Channel Registry

Canonical table of **all** Supabase Realtime channels used in the app. Add new channel = add line here.

| Screen | Channel | Observed table/mechanism | Filter | Hook | Cleanup |
|---|---|---|---|---|---|
| `/app/inbox` | `org-{org_id}-conversations` | `conversations` | `org_id=eq.{org_id}` | `useConversationsRealtime(orgId, filter)` | useEffect cleanup → `supabase.removeChannel()` |
| `/app/inbox/[id]` | `conv-{conv_id}-messages` | `messages` | `conversation_id=eq.{conv_id}` | `useMessagesRealtime(convId)` | id changes OR unmount |
| `/app/inbox/[id]` | `conv-{conv_id}-typing` | broadcast | n/a | `useTypingIndicator(convId, userId)` | unmount + clearTimeouts |
| `/app/pipelines/[id]` | `pipeline-{pipeline_id}-leads` | `crm_leads` | `pipeline_id=eq.{pipeline_id}` | `useBoard(pipelineId, filters)` | unmount |
| Authenticated layout | `org-{org_id}-presence` | broadcast/presence | n/a | `usePresence(orgId)` | logout /org switch |
| `/admin/inbox` | `admin-conversations-{platform_admin_id}` | `conversations` (cross-tenant via SECURITY DEFINER view) | n/a | `useAdminInboxRealtime(filters)` | unmount |
| `/app/integrations/whatsapp` | `org-{org_id}-channel-sessions` | `channel_sessions` | `org_id=eq.{org_id}` | `useChannelSessions(orgId)` | unmount |
| `/app/integrations/whatsapp/[id]/qr` | `org-{org_id}-channel-session-qr` | `channel_sessions` | `id=eq.{id}` | `useQRPolling(sessionId)` | qr scanned / unmount |
| `/app/contacts/[id]/timeline` | `contact-{contact_id}-activities` | `crm_lead_activities` | `contact_id=eq.{contact_id}` | `useTimelineRealtime(contactId)` | unmount |
| `/app/integrations/nuvemshop/sync` | `org-{org_id}-sync-progress` | broadcast | n/a | `useSyncProgress(orgId)` | sync completed / unmount |
| `/app/ai/usage` | `org-{org_id}-ai-invocations` | `ai_invocations` | `org_id=eq.{org_id}` | `useAIUsageRealtime(orgId)` | unmount |
| `/admin/dashboard` | `platform-alerts` | broadcast | n/a | `useAdminAlerts()` | unmount |
| `/admin/tenants/[id]/health` | `tenant-{id}-health` | broadcast | n/a | `useTenantHealthRealtime(id)` | unmount |
| `/admin/incidents` | `platform-incidents` | `incidents` | n/a (cross-tenant via fn) | `useIncidentsRealtime()` | unmount |
| `/app/lgpd/requests` | `org-{org_id}-lgpd` | `lgpd_requests` | `org_id=eq.{org_id}` | `useLGPDRequestsRealtime(orgId)` | unmount |
| `/app/contacts/merge-queue` | `org-{org_id}-merge-queue` | `merge_queue` | `org_id=eq.{org_id}` | `useMergeQueueRealtime(orgId)` | unmount |
| `/app/ai/knowledge/sources` | `org-{org_id}-rag-status` | `ai_knowledge_sources` | `org_id=eq.{org_id}` | `useRAGSourcesRealtime(orgId)` | unmount |

### 6.1 Canonical behavior per event

| Event received | Default action |
|---|---|
| `INSERT` | Patch in place via `qc.setQueryData` (prepend or append according to order); avoids refetch |
| `UPDATE` | Match by `id`; replaces row in the cache. If `id` is in `draggingRef` (kanban) or pending optimism, **ignore** |
| `DELETE` | Remove from cache; if the detail screen is open in the deleted row, redirect → list with toast "Item removed" |

For cases where the payload is not enough (aggregated joins): call `qc.invalidateQueries({ queryKey: [...] })` in the callback. This is the fallback, not the default.

### 6.2 Reconnection / dropped channel

`useRealtimeChannel` exposes `status`. Root Provider (`<RealtimeHealthProvider>`) aggregates all channels and renders `<OfflineBanner>` when 1+ channel is at `channel_error` or `timed_out` for >30s.

```tsx
// app/(authenticated)/layout.tsx
<RealtimeHealthProvider>
  {children}
  <OfflineBanner />
</RealtimeHealthProvider>
```

`<OfflineBanner>` (see §8) shows "System unstable. Trying to reconnect...". After successful reconnection, **invalidates all key queries** (`conversations`, `messages`, `board`) to restore state that may have diverged.

### 6.3 Hook primitivo

`useRealtimeChannel` is defined in `Spec 04 §4.1` — full code there. This spec only lists the channels that should call it. **Do not duplicate.**

---

## 7. Optimistic Mutation Patterns

Three canonical patterns. Every optimistic mutation in the app falls into one of these; If it doesn't fall, open ADR.

### 7.1 Pattern A — Send message (optimistic insert with deduplication)

Used in: `useSendMessage`. Spec 04 §7.1 has the complete code. Contract summary:

1. Cliente gera `client_message_id` (UUID v4).
2. `onMutate`: inserts an optimistic row in `qc.setQueryData(['messages', convId], ...)` with `id: 'optimistic-{cmid}'` and `status: 'sending'`.
3. `mutationFn`: `apiClient.post('/api/v1/conversations/:id/messages', { ..., client_message_id }, { idempotencyKey: cmid })`.
4. `onSuccess`: replaces optimistic row with actual response.
5. `onError`: marks status `failed`, shows `toast.error("Falha ao enviar. Toque na bolha pra reenviar.")`.
6. **Realtime INSERT** from `useMessagesRealtime` deduplicates by `client_message_id` — see Spec 04 §4.2.

> **Idempotency-Key = `client_message_id`.** Guarantees that retry after timeout does not duplicate a message in the DB or WhatsApp (server does a lookup at `idempotency_keys` before inserting).

### 7.2 Pattern B — Drag card in kanban (update with OCC)

```ts
// hooks/data/useMoveCard.ts
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import type { Lead } from '@/lib/types/leads';
import type { MoveLeadInput } from '@/lib/schemas/leads';
import { ApiError } from '@/lib/api/types';

interface MoveVars {
  leadId: string;
  toStageId: string;
  toIndex: number;
  expectedUpdatedAt: string;
}

export function useMoveCard(pipelineId: string) {
  const qc = useQueryClient();
  const boardKey = ['board', pipelineId] as const;

  return useMutation<Lead, ApiError, MoveVars, { snapshot: Lead[] | undefined }>({
    mutationFn: ({ leadId, toStageId, toIndex, expectedUpdatedAt }) => {
      const position = computeMidpoint(qc, pipelineId, toStageId, toIndex);
      return apiClient.post<Lead>(
        `/api/v1/leads/${leadId}/move`,
        { stage_id: toStageId, position_in_stage: position, expected_updated_at: expectedUpdatedAt } satisfies MoveLeadInput,
        { idempotencyKey: `move-${leadId}-${expectedUpdatedAt}` },
      );
    },
    onMutate: async (vars) => {
      await qc.cancelQueries({ queryKey: boardKey });
      const snapshot = qc.getQueryData<Lead[]>(boardKey);
      qc.setQueryData<Lead[]>(boardKey, (prev) =>
        (prev ?? []).map((l) =>
          l.id === vars.leadId
            ? { ...l, stage_id: vars.toStageId, position_in_stage: computeMidpoint(qc, pipelineId, vars.toStageId, vars.toIndex) }
            : l,
        ),
      );
      return { snapshot };
    },
    onError: (err, _vars, ctx) => {
      qc.setQueryData(boardKey, ctx?.snapshot);
      if (err instanceof ApiError && err.status === 409) {
        toast.error(`Card movido por outro atendente. Atualizando…`);
        qc.invalidateQueries({ queryKey: boardKey });
      } else {
        toast.error('Falha ao mover. Tente de novo.');
      }
    },
    onSuccess: (server) => {
      qc.setQueryData<Lead[]>(boardKey, (prev) =>
        (prev ?? []).map((l) => (l.id === server.id ? server : l)),
      );
    },
  });
}
```

Pontos:
- **`expected_updated_at`** enables Optimistic Concurrency Control on the server: `UPDATE ... WHERE id=$1 AND updated_at = $expected`. If 0 rows, return 409.
- Realtime UPDATE arrives: `useBoard` ignores if `id` is in `draggingRef` (Spec 04 §4.4) — prevents "jumping" during drag.
- Idempotency-Key = `move-{leadId}-{expectedUpdatedAt}` — exact retry is safe.

### 7.3 Pattern C — Claim conversation (atomic write with race protection)

```ts
// hooks/data/useClaimConversation.ts
export function useClaimConversation(conversationId: string) {
  const qc = useQueryClient();
  return useMutation<Conversation, ApiError, void>({
    mutationFn: () =>
      apiClient.post<Conversation>(
        `/api/v1/conversations/${conversationId}/claim`,
        {},
        { idempotencyKey: `claim-${conversationId}` },
      ),
    onSuccess: (server) => {
      qc.setQueryData(['conversation', conversationId], server);
      toast.success('Você assumiu esta conversa.');
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'conversation_already_claimed') {
        const who = err.details?.assigned_to_name as string | undefined;
        toast.error(`Outro atendente já assumiu${who ? ` (${who})` : ''}.`);
        qc.invalidateQueries({ queryKey: ['conversation', conversationId] });
      } else {
        toast.error('Erro ao assumir. Tente de novo.');
      }
    },
  });
}
```

Server-side is `UPDATE ... WHERE assigned_to_user_id IS NULL` (Spec 04 §9.2). 0 rows → 409 `conversation_already_claimed` with `details.assigned_to_name`. **No optimistic update** because the winner of the race has to come from the server.

---

## 8. Error → UI Playbook

Definitive matrix. Every toast/banner/redirect that renders because of `ApiError` must fall into a line in this table. Add new case → PR here before implementing UI.

| HTTP | error.code | UI behavior | Component | Copy PT-BR |
|---|---|---|---|---|
| 400 | `body_malformed` | Toast destructive | `<ApiErrorToast>` | "Invalid request. Reload the page." |
| 400 | `cursor_malformed` / `cursor_invalid_signature` / `cursor_tenant_mismatch` | Reset pagination + toast warning | `<ApiErrorToast>` | "List updated. Back to the beginning." |
| 401 | `auth_required` / `unauthenticated` | Redirect → `/login?next=...` | Middleware + `<ApiErrorBoundary>` | "Your session has expired. Log in again." |
| 401 | `token_invalid` / `token_revoked` | Redirect → `/login` | Middleware | "Acesso revogado." |
| 401 | `mfa_required` | Redirect → `/login/mfa` | Middleware | "MFA verification required." |
| 401 | `mfa_invalid` | Inline error | `<TOTPInput error>` | "Invalid code. Try again." |
| 403 | `mfa_enrollment_required` | Redirect → `/onboarding/mfa-setup` | Middleware | "Configure MFA para continuar." |
| 403 | `forbidden_role` | Permission-denied page (403) | `<PermissionDenied>` | "You are not allowed this action." |
| 403 | `lgpd_anonymization_irreversible` | Toast destructive + field lock | `toast.error()` | "Anonymization cannot be reversed (LGPD)." |
| 404 | `tenant_not_found` | Redirect → `/app` + toast | `<ApiErrorToast>` | "Workspace not found." |
| 404 | `resource_not_found` | Empty state inline | `<EmptyState variant="not-found">` | "We didn't find what you were looking for." |
| 409 | `idempotency_conflict` | Toast destructive | `<ApiErrorToast>` | "Duplicate operation with different data. Reload." |
| 409 | `tenant_already_exists` | Inline form error | FormField error | "This CNPJ already has a registration." |
| 409 | `conversation_already_claimed` | Toast informative + invalidate | `<ApiErrorToast>` | "Another attendant has already taken over." |
| 409 | `lgpd_in_progress` | Toast warning | `toast.warning()` | "Another request is already in progress. Please wait." |
| 422 | `validation_error` | Inline form errors via `error.details.fieldErrors` | `<FormField error>` | "Verifique os campos destacados." |
| 422 | `lost_reason_required` | Inline form error | FormField error | "Selecione um motivo pra fechar." |
| 422 | `phone_must_be_e164` | Inline form error | FormField error | "Telefone no formato +5511999998888." |
| 429 | `rate_limited` | Toast warning + auto-retry (already in the client) | `toast.warning()` | "Too many requests. Trying again in {retry_after}s..." |
| 500 | `internal_error` ou `unknown` | Error boundary | `<ErrorBoundary>` | "Algo quebrou aqui. Estamos vendo. ID: {requestId}" |
| 503 | any | Toast + offline banner | `<OfflineBanner>` | "System unstable. Trying to reconnect..." |

### 8.1 Toast wrapper

```tsx
// components/feedback/ApiErrorToast.tsx
'use client';
import { toast } from 'sonner';
import { ApiError } from '@/lib/api/types';

const COPY: Record<string, { variant: 'error' | 'warning'; msg: string }> = {
  body_malformed: { variant: 'error', msg: 'Requisição inválida. Recarregue a página.' },
  conversation_already_claimed: { variant: 'error', msg: 'Outro atendente já assumiu.' },
  lgpd_anonymization_irreversible: { variant: 'error', msg: 'Anonimização não pode ser revertida (LGPD).' },
  rate_limited: { variant: 'warning', msg: 'Muitas requisições. Tentando de novo…' },
  // ... resto
};

export function showApiError(err: unknown) {
  if (err instanceof ApiError) {
    const entry = COPY[err.code];
    if (entry) {
      toast[entry.variant](entry.msg, { description: `ID: ${err.requestId}` });
      return;
    }
    toast.error(err.message, { description: `ID: ${err.requestId}` });
    return;
  }
  toast.error('Erro inesperado. Tente novamente.');
}
```

Hook `useApiErrorHandler()` returns `showApiError` already bound; use in `onError` of non-optimistic mutations (optimistic ones already have custom treatment as in §7).

---

## 9. Per-Screen Contract — 25 telas P0 do MVP

Exhaustive table for each P0 screen. Use this as a checklist before coding.

| Rota | Layout | Queries (TanStack/RSC) | Mutations | Subscriptions | Eventos emitidos | Shortcuts |
|---|---|---|---|---|---|---|
| `/login` | public | `auth.signInWithPassword()` (Supabase direto) | n/a | n/a | `auth.login_success` / `auth.login_failed` | Enter submit, Tab navega |
| `/login/mfa` | public | `auth.mfa.challenge()` | `auth.mfa.verify()` | n/a | `auth.mfa_verified` / `auth.mfa_failed` | Enter submit |
| `/login/recovery` | public | n/a | `auth.recovery.consume()` | n/a | `auth.recovery_used` | Enter submit |
| `/onboarding/welcome` | onboarding | RSC: `getUser()`, `getInvite()` | `acceptInvite(token)` (Server Action), `setPassword()` | n/a | `member.invite_accepted` | n/a |
| `/onboarding/mfa-setup` | onboarding | `auth.mfa.enroll()` | `auth.mfa.verify()`, `auth.mfa.persistRecoveryCodes()` | n/a | `auth.mfa_enrolled` | n/a |
| `/onboarding/connect-whatsapp` | onboarding | `useChannelSessions(orgId)` (RSC + hook) | `useCreateSession()` (`POST /api/v1/integrations/whatsapp/sessions`), `useDeleteSession()` | `org-{org_id}-channel-sessions` + `org-{org_id}-channel-session-qr` | `channel_session.created`, `channel_session.status_changed` | n/a |
| `/onboarding/connect-nuvemshop` | onboarding | `useIntegration('nuvemshop')` | `connectNuvemshop()` (Server Action redirect → OAuth) | `org-{org_id}-sync-progress` | `integration.connected`, `nuvemshop.sync_started` | n/a |
| `/onboarding/configure-ai` | onboarding | `useAgent('default')`, `useKnowledgeSources()` | `useUpdateAgent()`, `useUploadPolicy()` | `org-{org_id}-rag-status` | `ai_agents.updated`, `knowledge.indexed` | n/a |
| `/onboarding/done` | onboarding | RSC: `getOnboardingChecklist()` | `acceptTermsOfService()` (Server Action), `dismissBanner('onboarding')` | n/a | `onboarding.completed` | n/a |
| `/app` (router) | authenticated | RSC: `getUser()`, links accepted, `resolveActiveOrg()` and `interface_settings` | `setActiveOrg()` (Server Action + full document navigation) | `org-{org_id}-presence` | n/a (audit `organization.switched`) | `Cmd+K` uses only featured and permitted destinations |
| `/app/inbox` | app | RSC initial 30 conversations + `useConversationsQuery(filter)` | n/a (sub-actions delegate to detail) | `org-{org_id}-conversations` | n/a | `j/k` navigate, `/` search, `?` shortcuts, `Enter` open |
| `/app/inbox/[conversationId]` | app | `useMessagesQuery(convId)`, `useConversation(convId)`, `useContact(contactId)`, `useTimeline(contactId)` | `useSendMessage`, `useResolveConversation`, `useClaimConversation`, `useReassignConversation`, `useUploadMedia` | `conv-{convId}-messages` + `conv-{convId}-typing` + `org-{org_id}-presence` | `message.sent`, `conversation.resolved`, `conversation.assigned`, `conversation.reassigned` | `r` reply, `e` resolve, `a` claim/assume, `Esc` close, `i` toggle nota interna, `Cmd+Enter` enviar, `/` quick reply |
| `/app/pipelines/[pipelineId]` | app | `useBoard(pipelineId, filters)` (initial RSC + realtime patch) | `useMoveCard`, `useUpdateLead`, `useBulkAction`, `useCreateLead` | `pipeline-{pipelineId}-leads` | `lead.stage_changed`, `lead.won`, `lead.lost`, `lead.assigned`, `lead.value_changed` | drag (mouse), `b` toggle bulk-mode, `Esc` exit bulk, `f` focus search |
| `/app/contacts/[contactId]` | app | `useContact(contactId)`, `useTimeline(contactId)`, `useOrders(contactId)`, `useConsent(contactId)` | `useUpdateContact`, `useAnonymizeContact`, `useAddTag`, `useUpdateConsent` | `contact-{contact_id}-activities` (timeline) | `contact.updated`, `contact.anonymized`, `consent.changed` | n/a |
| `/app/integrations/whatsapp` | app | `useChannelSessions(orgId)` | `useCreateSession`, `useDeleteSession`, `useRestartSession` | `org-{org_id}-channel-sessions` | `channel_session.*` | n/a |
| `/app/integrations/whatsapp/[id]/qr` | app | `useChannelSession(id)` | `useDeleteSession` (cancela) | `org-{org_id}-channel-session-qr` | `channel_session.qr_scanned`, `channel_session.connected` | `Esc` cancel |
| `/app/integrations/nuvemshop` | app | `useIntegration('nuvemshop')` | `connectNuvemshop()`, `useDisconnectIntegration`, `useResyncIntegration` | n/a | `integration.connected`, `integration.disconnected`, `nuvemshop.resync_triggered` | n/a |
| `/app/ai/agents/[agentId]` | app | `useAgent(agentId)`, `useGuardrails(agentId)`, `useAgentVersions(agentId)` | `useUpdateAgent` (system_prompt, guardrails), `usePublishAgent`, `useRollbackAgent` | n/a | `ai_agents.updated`, `ai_agents.published`, `ai_agents.rolled_back` | `Cmd+S` save draft |
| `/app/ai/knowledge/sources` | app | `useKnowledgeSources(agentId)` | `useUploadPolicy` (file upload via signed URL), `useReindexSource`, `useDeleteSource` | `org-{org_id}-rag-status` | `knowledge.uploaded`, `knowledge.indexed`, `knowledge.failed` | n/a |
| `/app/lgpd/requests` | app | `useLgpdRequests(filters)` | n/a (read-only listing) | `org-{org_id}-lgpd` | n/a | `j/k` navigate |
| `/app/lgpd/requests/[id]` | app | `useLgpdRequest(id)`, `useDataPreview(id)` | `useApproveExport`, `useApproveRedact`, `useRejectRequest` | `org-{org_id}-lgpd` (filter `id=eq.{id}`) | `lgpd.export_generated`, `lgpd.redact_applied`, `lgpd.request_rejected` | n/a |
| `/app/team` | app | `useTeamMembers()` includes `interface_settings`; invitations carry signed choice | invitation, paper, revocation, resend and `PATCH /api/v1/team/:user_id/interface` | `user_organizations` via authenticated realtime hook | `member.invited`, `member.role_changed`, `member.revoked`; interface: n/a (audit `team.interface_changed`) | n/a |
| `/app/audit` | app | `useAuditLog(filters)` (cursor pagination) | n/a | n/a | n/a | `j/k` navigate rows, `Enter` abrir detalhe |
| `/app/settings/tenant` | app | `useTenant()` | `useUpdateTenant`, `useUpdateBranding` | n/a | `org.updated` | n/a |
| `/admin` | super-admin | RSC: `requirePlatformAdmin()`, alerts and installation status | authorized administrative actions | `presence-platform` + `platform-alerts` | n/a (own audit of the action) | `Cmd+K` search |
| `/admin/dashboard` | super-admin | `useAdminMetrics()`, `useAdminAlerts()` | `useAcknowledgeAlert` | `platform-alerts` | `platform_admin.alert_acknowledged` | n/a |
| `/admin/tenants` | super-admin | `useTenants(filters)` | create, suspend and reactivate organization | n/a | n/a (audited actions) | n/a |
| `/admin/tenants/[id]` | super-admin | current detail and authority | start tracking `full` or `support_readonly`; leaving occurs via the banner in the app | session state is revalidated in the app | n/a (audit with real actor) | n/a |
| `/admin/tenants/[id]/health` | super-admin | `useTenantHealth(id)` | `useToggleTenantSuspend`, `useResetIntegration` | `tenant-{id}-health` | `org.suspended`, `org.reactivated`, `integration.reset` | n/a |
| `/admin/incidents` | super-admin | `useIncidents()` | `useResolveIncident`, `useEscalateIncident` | `platform-incidents` | `incident.resolved`, `incident.escalated` | n/a |

> **Convention:** "Emitted events" = entries in `event_log` (Spec 07) that this screen is responsible for generating via mutation. Events consumed via realtime appear in "Subscriptions".

---

## 10. Storage Upload Flow (media WhatsApp)

### 10.1 Sequence

```mermaid
sequenceDiagram
  participant U as Browser
  participant API as /api/v1/upload/sign
  participant ST as Supabase Storage
  participant MSG as /api/v1/conversations/:id/messages
  participant W as whatsapp-send-worker
  participant WAHA as WAHA

  U->>U: Usuário seleciona arquivo
  U->>API: POST { filename, mime, size, conversation_id }
  API->>API: Valida (size <16MB, mime allowlist)
  API->>ST: createSignedUploadUrl(path)
  API-->>U: { upload_url, storage_path, expires_in: 60s }
  U->>ST: PUT upload_url (binary)
  ST-->>U: 200
  U->>MSG: POST { type: 'image', media_storage_path, client_message_id }
  MSG->>MSG: Insert messages row (status='queued')
  MSG-->>U: 200 { message }
  Note over W: pull-loop FOR UPDATE SKIP LOCKED
  W->>ST: createSignedUrl(storage_path) (download, ttl 5min)
  W->>WAHA: POST /sendImage { url: signed_download_url }
  WAHA-->>W: { external_id }
  W->>W: UPDATE messages SET status='sent', external_id=...
```

### 10.2 Endpoint sign

```ts
// app/api/v1/upload/sign/route.ts
import { z } from 'zod';
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp', 'audio/ogg', 'audio/mpeg', 'video/mp4', 'application/pdf'];
const MAX_BYTES = 16 * 1024 * 1024;

const schema = z.object({
  filename: z.string().min(1).max(255),
  mime: z.string().refine((m) => ALLOWED_MIME.includes(m), 'mime_not_allowed'),
  size: z.number().int().positive().max(MAX_BYTES),
  conversation_id: z.string().uuid(),
});

export async function POST(req: Request) {
  const { orgId, userId } = await requireAuth(req);
  const body = schema.parse(await req.json());

  // Confere acesso à conversa (RLS via server client antes de gerar URL)
  await requireConversationAccess(orgId, userId, body.conversation_id);

  const ext = body.filename.split('.').pop()?.toLowerCase() ?? 'bin';
  const path = `${orgId}/${body.conversation_id}/${crypto.randomUUID()}.${ext}`;

  const admin = createAdminClient();
  const { data, error } = await admin.storage
    .from('media')
    .createSignedUploadUrl(path, { upsert: false });

  if (error) return jsonError(500, 'storage_sign_failed', { detail: error.message });
  return jsonOk({ upload_url: data.signedUrl, storage_path: path, expires_in: 60 });
}
```

### 10.3 Hook

```ts
// hooks/data/useUploadMedia.ts
export function useUploadMedia(conversationId: string) {
  return useMutation({
    mutationFn: async (file: File) => {
      const sign = await apiClient.post<{ upload_url: string; storage_path: string }>(
        '/api/v1/upload/sign',
        { filename: file.name, mime: file.type, size: file.size, conversation_id: conversationId },
      );
      const putRes = await fetch(sign.upload_url, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type },
      });
      if (!putRes.ok) throw new Error('upload_failed');
      return sign.storage_path;
    },
  });
}
```

Composer calls `uploadMedia.mutateAsync(file)` → receives `storage_path` → passes it to `useSendMessage({ type: 'image', media: { storage_path, mime_type } })`.

---

## 11. Server Actions Catalog

Server Actions are restricted to **short mutations with cache revalidation** that do not require optimistic UI. Every action here is atomic and can be triggered from a form or button.

| ServerAction | Signature | Where is it called | revalidate |
|---|---|---|---|
| `setActiveOrg(orgId: string)` | `(orgId: string) => Promise<{ ok: boolean; error?: string }>` | `<OrgSwitcher>` in `/app/*` layout | customer browses the complete document after success |
| `setTheme(theme: 'light' \| 'dark' \| 'system')` | `(theme) => Promise<void>` | `<ThemeToggle>` in settings | cookie set, without revalidate |
| `markNotificationRead(id: string)` | `(id: string) => Promise<void>` | `<NotificationItem>` | `revalidateTag('notifications')` |
| `dismissBanner(bannerKey: string)` | `(bannerKey: string) => Promise<void>` | onboarding/upgrade banners | `revalidatePath('/app', 'layout')` |
| `acceptInvite(token: string)` | `(token: string) => Promise<{ orgId: string }>` | `/onboarding/welcome` form | `redirect('/onboarding/mfa-setup')` |
| `acceptTermsOfService()` | `() => Promise<void>` | `/onboarding/done` | `revalidatePath('/app', 'layout')` |
| `connectNuvemshop()` | `() => Promise<void>` | `<NuvemshopConnectButton>` | `redirect(oauthUrl)` (do not revalidate) |
| `revokeApiToken(id: string)` | `(id: string) => Promise<void>` | `<APITokensList>` | `revalidateTag('api-tokens')` |
| `updateProfile(input: ProfileInput)` | `(input) => Promise<{ ok: boolean }>` | `/app/settings/profile` | `revalidatePath('/app/settings/profile')` |
| `updateNotificationPreferences(input)` | `(input) => Promise<void>` | `/app/settings/notifications` | `revalidateTag('user-prefs')` |
| `regenerateRecoveryCodes()` | `() => Promise<{ codes: string[] }>` | `/app/settings/security/mfa` | `revalidateTag('security')` |
| `revokeSession(sessionId: string)` | `(sessionId) => Promise<void>` | `<ActiveSessionsList>` | `revalidateTag('sessions')` |
| `requestExport()` | `() => Promise<{ requestId: string }>` | `/app/settings/profile` (LGPD) | without revalidate (asynchronous) |

> Every Server Action does **`requireAuth()`** at the top (helper that calls `supabase.auth.getUser()` server-side and plays `redirect('/login')` if absent). Roles checked via `lib/auth/permissions.ts`.

Current contract of `setActiveOrg`:

1. Validates UUID and user with `getUser()` by `loadAuthUser`; Active tracking must be terminated before a normal exchange.
2. Applies the outstanding MFA gate and queries `user_organizations` again, requiring accepted, unrevoked link and active organization. Isolated platform authority does not replace membership.
3. Only then save the cookie `active_org` (`HttpOnly`, `SameSite=Strict`, `Secure` depending on the environment) and audit `organization.switched` with origin and destination.
4. The client keeps an opaque guard over the document and navigates it completely. Failure releases the guard and preserves the previous cookie/context.
5. `AuthProvider` recreates `Providers` and `QueryClient` through the border `(user_id, organization_id, support_session_id, support_mode)`. Old result in flight ends up in the old cache and does not appear in the new context.

---

## 12. Frontend Architecture Decisions Record (ADR)

Closed decisions. Change = new ADR.

- **ADR-01: TanStack Query as single cache layer.** Justification: cross-route cache, devtools, optimistic stable API, granular `setQueryData` support (essential for realtime in-place patches). Discarded alternatives: SWR (more limited cache, without `setQueryData` granular), Apollo (over-engineering, weight, aimed at GraphQL).
- **ADR-02: Server Actions for simple forms; API routes for complex mutations.** Criteria: if the mutation needs optimistic UI, custom retry, explicit idempotency-key or is called from multiple places — go to API route. Otherwise — Server Action.
- **ADR-03: Zod on boundary of ALL API route.** Non-negotiable. Every `route.ts` does `schema.safeParse` in the body. If missing, lint custom (`eslint-plugin-deskcomm`) slashes.
- **ADR-04: Supabase Realtime as the only push mechanism.** Do not use your own WebSocket or custom SSE. Justification: RLS applied to events, managed scale, zero additional cost.
- **ADR-05: Phosphor Icons as single icon pack.** Do not mix with Lucide or Heroicons. Justification: visual consistency, single bundle.
- **ADR-06: Mandatory keyboard shortcuts on operational screens.** Inbox, Kanban, Audit, Admin Inbox — attendant becomes a machine. Map in §9 and `08-accessibility.md`. Tool: `react-hotkeys-hook`.
- **ADR-07: No complex global state management (Zustand/Redux/Jotai).** TanStack Query cache + React Context where unavoidable (theme, active-org, current-user). Justification: each person adds a mental model — keep the surface small.
- **ADR-08: Forms via `react-hook-form` + `@hookform/resolvers/zod`.** Already installed. Single schema shared between form and API route.
- **ADR-09: Mobile super-admin is deliberate read-only.** Screens `/admin/*` in viewport <768px disable mutations and show banner "Sensitive operations on desktop". UX/security decision.
- **ADR-10: Optimistic UI mandatory in high-frequency actions.** Drag, send, claim, internal note. Optional for occasional actions (create pipeline, configure agent).
- **ADR-11: Realtime subscriptions only with `useRealtimeChannel`.** Custom lint prohibits `supabase.channel(...)` directly outside of `hooks/realtime/`.
- **ADR-12: Automatic Idempotency-Key throughout POST/PATCH/DELETE.** Wrapper `apiClient` injects default UUID; override by `client_message_id`, `move-{id}-{ts}`, etc. when it makes sense.

---

## 13. Hooks Implementation Plan

Prioritized list of hooks to create in `hooks/`. Each tier unlocks the next one.

### Tier 0 — Foundation (week 1)

| Hook | Signature | Deps | Cache key | Invalidation |
|---|---|---|---|---|
| `useApiClient` | `() => typeof apiClient` | — | n/a | n/a |
| `useRealtimeChannel` | `(opts) => { status }` | `@/lib/supabase/client` | n/a | n/a |
| `useTheme` | `() => { theme, setTheme }` | cookie + Server Action | n/a | n/a |
| `useToast` | `() => { error, success, warning, info }` | sonner | n/a | n/a |
| `useApiErrorHandler` | `() => (err: unknown) => void` | sonner + ApiError mapa §8 | n/a | n/a |

### Tier 1 — Auth + App shell (semana 1)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useAuth` | `() => { user, signOut, refreshing }` | active frontier context | reset on logout/switch/support |
| `useCurrentUser` | `() => User` (throws if absent) | active frontier context | — |
| `useActiveOrg` | `() => { orgId, name, role, interface_settings }` | active frontier context | new document in `setActiveOrg` |
| `usePermission` | `(action: string) => boolean` | derived from effective role | — |
| `usePresence` | `(orgId) => { online: Set<userId> }` | in-memory broadcast | — |
| `useOrgs` | `() => Org[]` | active frontier context | accept/exchange |

The query keys specific to the following tiers live within a `QueryClient` isolated by user, organization and, when present, session/support mode. `interface_settings` chooses only which authorized destinations are presented: allowlisted catalog ∩ effective role ∩ link selection. Hiding a destination does not grant or revoke access to the URL/API; legacy link uses preset `completa`.

### Tier 2 — Inbox (week 2)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useConversationsQuery` | `(orgId, filter) => Query<Conversation[]>` | `['conversations', orgId, filter]` | realtime patch |
| `useConversationsRealtime` | `(orgId, filter) => { status }` | atua sobre key acima | — |
| `useConversation` | `(id) => Query<Conversation>` | `['conversation', id]` | realtime |
| `useMessagesQuery` | `(convId) => Query<Message[]>` (infinite) | `['messages', convId]` | realtime |
| `useMessagesRealtime` | `(convId) => { status }` | atua sobre key acima | — |
| `useTypingIndicator` | `(convId, userId)` | broadcast | — |
| `useSendMessage` | `(convId) => Mutation<Message>` | optimistic em `['messages', convId]` | realtime dedup via `client_message_id` |
| `useUploadMedia` | `(convId) => Mutation<string>` | — | — |
| `useResolveConversation` | `(convId) => Mutation` | invalida `['conversation', convId]` + lista | — |
| `useClaimConversation` | `(convId) => Mutation` | invalida `['conversation', convId]` em 409 | — |
| `useReassignConversation` | `(convId) => Mutation<{ to_user_id }>` | invalida `['conversation', convId]` | — |

### Tier 3 — Kanban (semana 3)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useBoard` | `(pipelineId, filters) => Query<BoardData>` | `['board', pipelineId, filters]` | realtime patch + drop ignore |
| `useMoveCard` | `(pipelineId) => Mutation<Lead>` | optimistic at `['board', pipelineId]`; rollback on 409 | invalidates in 409 |
| `useUpdateLead` | `(leadId) => Mutation<Lead>` | patch-in-place | — |
| `useBulkAction` | `(pipelineId) => Mutation<{ leadIds, action }>` | invalidates `['board', pipelineId]` | — |
| `useCreateLead` | `(pipelineId) => Mutation<Lead>` | append in-place | — |
| `usePipelineVocabulary` | `(orgId) => Query<Vocabulary>` | `['vocabulary', orgId]` (staleTime: 5min) | in update settings |

### Tier 4 — Customer 360 (week 3)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useContact` | `(id) => Query<Contact>` | `['contact', id]` | realtime via timeline |
| `useTimeline` | `(contactId) => Query<Activity[]>` (infinite) | `['timeline', contactId]` | realtime |
| `useTimelineRealtime` | `(contactId) => { status }` | acts on key above | — |
| `useOrders` | `(contactId) => Query<Order[]>` | `['orders', contactId]` | in webhook nuvemshop |
| `useUpdateContact` | `(id) => Mutation<Contact>` | patch | — |
| `useAnonymizeContact` | `(id) => Mutation` | invalidates everything from the contact | blocks field updates afterwards |
| `useConsent` | `(contactId) => Query<Consent>` | `['consent', contactId]` | in update |

### Tier 5 — Integrations (week 4)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useChannelSessions` | `(orgId) => Query<Session[]>` | `['channel-sessions', orgId]` | realtime |
| `useChannelSession` | `(id) => Query<Session>` | `['channel-session', id]` | realtime |
| `useCreateSession` | `() => Mutation<Session>` | append in-place | — |
| `useDeleteSession` | `(id) => Mutation` | remove in-place | — |
| `useQRPolling` | `(sessionId) => Query<{ qr }>` (refetchInterval 3s, parou em working) | `['qr', sessionId]` | — |
| `useIntegration` | `(provider) => Query<Integration>` | `['integration', provider]` | em connect/disconnect |
| `useResyncIntegration` | `(provider) => Mutation` | broadcast progress | — |
| `useSyncProgress` | `(orgId) => { progress }` | in-memory | — |

### Tier 6 — IA (semana 5)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useAgent` | `(id) => Query<Agent>` | `['agent', id]` | in update |
| `useAgentVersions` | `(id) => Query<Version[]>` | `['agent-versions', id]` | in publish |
| `useUpdateAgent` | `(id) => Mutation` | patch + creates new draft version | — |
| `usePublishAgent` | `(id) => Mutation` | invalidates versions | — |
| `useKnowledgeSources` | `(agentId) => Query<Source[]>` | `['knowledge', agentId]` | realtime |
| `useUploadPolicy` | `(agentId) => Mutation` | append + trigger reindex | — |
| `useReindexSource` | `(sourceId) => Mutation` | broadcast status | — |
| `useAIUsage` | `(orgId, period) => Query<Usage>` | `['ai-usage', orgId, period]` | realtime |

### Tier 7 — Team & Settings (week 5)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useTeamMembers` | `() => Query<Member[]>` (includes `interface_settings`) | `['team']` | mutations + realtime/focus |
| `useInvitations` | `() => Query<Invite[]>` (includes signed interface) | `['invitations']` | in mutations |
| `useInviteMember` | `() => Mutation` | append | — |
| `useUpdateRole` | `(userId) => Mutation` | patch | — |
| `useRevokeMember` | `(userId) => Mutation` | remove | — |
| `useTenant` | `() => Query<Tenant>` | `['tenant']` | in update |
| `useUpdateTenant` | `() => Mutation` | patch | — |

### Tier 8 — LGPD & Audit (week 6)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useLgpdRequests` | `(filters) => Query<Request[]>` | `['lgpd-requests', filters]` | realtime |
| `useLgpdRequest` | `(id) => Query<Request>` | `['lgpd-request', id]` | realtime |
| `useDataPreview` | `(id) => Query<Preview>` | `['lgpd-preview', id]` | — |
| `useApproveExport` | `(id) => Mutation` | patch + invalida | — |
| `useApproveRedact` | `(id) => Mutation` | patch + invalida | — |
| `useAuditLog` | `(filters, opts?: { crossTenant }) => InfiniteQuery` | `['audit', filters]` | — |

### Tier 9 — Super-admin (semana 7)

| Hook | Signature | Cache key | Invalidation |
|---|---|---|---|
| `useAdminInbox` | `(filters) => Query<Conversation[]>` | `['admin-inbox', filters]` | realtime |
| `useAdminMetrics` | `() => Query<Metrics>` | `['admin-metrics']` (staleTime: 30s) | realtime via alerts |
| `useAdminAlerts` | `() => Query<Alert[]>` | `['admin-alerts']` | realtime |
| `useTenants` | `(filters) => Query<Tenant[]>` | `['admin-tenants', filters]` | em mutations |
| `useTenantHealth` | `(id) => Query<Health>` | `['tenant-health', id]` | realtime |
| Monitor organization | authenticated operation on tenant detail; mode `full` or `support_readonly` | new document + context per session | explicit output |
| `useToggleTenantSuspend` | `() => Mutation` | invalida health + tenants | — |
| `useIncidents` | `() => Query<Incident[]>` | `['incidents']` | realtime |
| `useResolveIncident` | `(id) => Mutation` | patch | — |
| `useUsageByTenant` | `(period) => Query<Usage[]>` | `['admin-usage', period]` | — |

---

## 14. Pontos a Revisar nas Specs Anteriores

Detected conflicts or ambiguities that this spec **resolves** but that must be noted in the original Specs:

- **Spec 04 §4.2 — `useChannelSession`** subscribes to channel `org-{org_id}-channel-session` (singular). This spec adopts `org-{org_id}-channel-sessions` (plural, list) and `org-{org_id}-channel-session-qr` (singular for QR detail). Reconcile under review.
- **Spec 01 §7.5** lists `auth_required` but the frontend expects `unauthenticated` in some places — adopt `auth_required` as canonical (already in §8 of this spec) and remove the synonym.
- **Spec 04 §9.2** returns `conversation_already_claimed`; Spec 01 §7.5 does not list the code. Add to canonical error code table in next Spec 01 revision.
- **Spec 02 §2.4** (`crm_leads`) does not require column `updated_at` in the OCC payload; this spec requires `expected_updated_at` in the body of `move`. Confirm the column exists (yes, default migration behavior) and document it in the Spec 02 schema.
- **Spec 06** references `connectNuvemshop()` as a direct redirect to the endpoint OAuth; This spec promotes the Server Action in the Catalog (§11). No real conflict, just standardization.

---

> This document is alive. Every new screen or flow that does not match the patterns here requires PR against this spec **before** going to implementation. No exception.
