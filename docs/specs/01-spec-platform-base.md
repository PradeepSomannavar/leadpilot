---
title: Technical Spec 01 — Base Platform
parent: 01-prd-platform-base.md
version: 0.1
status: v0.1
date: 2026-04-28
owner: Rafael Melgaço
referencia_arquitetural: docs/research/reference-synthesis.md
regras_aplicadas: [T-01, T-02, T-03, T-04, T-05, T-06, T-07, T-08, L-04, L-06, L-07, L-08, L-10, B-04]
---

# Technical Spec 01 — Base Platform

> Foundational Spec of DeskcommCRM. Defines complete SQL schema, RLS policies, auth flows, REST API contracts `/api/v1/`, endpoints LGPD and tenant onboarding. Every subsequent spec (Customer 360, WhatsApp, Pipeline, IA, Nuvemshop) **depends** on this one. Disagreements require explicit ADR.

---

## 1. Overview & Objectives

### 1.1 What this spec delivers

The Base Platform is the layer where **identity, tenancy, authorization, auditing and LGPD** live. It is invisible to the end customer, but governs all product warranties. This spec materializes Sub-PRD 01 into:

1. **Complete SQL Schema** (Postgres 15+ via Supabase) with all foundational tables, indexes, constraints and triggers
2. **Canonical RLS policy templates** that will be reused throughout the subsystem
3. **Fluxos de auth detalhados** (login email+senha, MFA TOTP, Bearer token server-to-server, recovery codes)
4. **Dense RBAC matrix** with permissions by role × resource × action
5. **Canonical list of ~50 audited actions** with naming convention `{entity}.{action}`
6. **REST API contracts `/api/v1/`** — wrappers, HMAC-protected cursor pagination, idempotency, rate limit, error codes
7. **Endpoints LGPD** (`data-request`, `redact`) with SQL cascade and export layout
8. **Administrative creation of organization** with link, invitation and idempotence
9. **Health check + observability hooks**
10. **Validation plan** (minimum E2E testing)
11. **Migration sequence**

### 1.2 Non-objectives

- Domain modeling (contacts, leads, pipelines) — go to Specs 02/04
- Webhooks externos (Nuvemshop, WAHA) — vai pras Specs 03/06
- Full super-admin UI — this spec only defines APIs and the audit contract
- Public self-service signup — outside of MVP

### 1.3 Stack restrictions (legacy)

- **DB**: Supabase Postgres 15+, with extensions `pgcrypto`, `pgjwt`, `uuid-ossp`, `citext`
- **Auth**: Supabase Auth via `@supabase/ssr` (cookie SameSite=Strict, HttpOnly, Secure)
- **Backend**: Next.js 14+ App Router (Route Handlers + Server Actions)
- **Rate limit**: Upstash Redis sliding window with in-memory fallback
- **Observability**: Sentry with a `beforeSend` sanitizer
- **Storage**: Supabase Storage (bucket privado, URLs assinadas)

### 1.4 Trade-offs estruturantes

| Decision | Alternative rejected | Justification |
|---|---|---|
| `platform_admins` as **separate table** | Column `is_platform_admin` in `auth.users` | Auth.users is managed by Supabase; adding columns is fragile between upgrades. Separate table allows rich metadata (granted_by, granted_at, scope), own audit trail and atomic revocation. |
| RLS via helper `fn_user_org_ids()` returning set | Inline subquery in each policy | Helper centralizes the logic; changing tenancy (e.g. roles per pipeline in a future phase) requires editing 1 role instead of 50 policies. `STABLE` enables plan caching. |
| Opaque cursor **HMAC-protected** | Raw base64 cursor (no signature) | Raw cursor is changeable by the client — becomes IDOR vector. HMAC with `CURSOR_SIGNING_KEY` guarantees integrity; server rejects forged cursors in <1ms. |
| `api_audit_log` **append-only** (REVOKE UPDATE/DELETE) | Soft delete with flag `deleted_at` | An audit that can be edited has no legal value. Compliance LGPD/ANPD requires real immutability. DBA with double-confirmation is the only exception (rare: purging of PII collected by bug). |
| API key **NEVER** in query string | Accept as fallback | Query strings leak in logs of Vercel/CloudFlare/proxies. Rejecting with an explicit 400 is safer than accepting silently. |
| Idempotency-Key with **TTL of 24h** | Infinite TTL | Storage grows indefinitely; 24h covers 99% of customer retries; conflict after 24h is semantically a new operation. |
| `tenant_id` in JWT as **user org array** | Single `tenant_id` (last selected) | BPO operator serves N tenants; loading array in JWT avoids roundtrip to resolve permissions. RLS uses `IN` clause naturally. |

---

## 2. Complete SQL Schema (Postgres)

> All tables live in schema `public` unless otherwise noted. Prerequisite extensions: `pgcrypto`, `uuid-ossp`, `citext`. Convention: names in `snake_case`, PKs `id uuid default gen_random_uuid()`, timestamps `created_at` / `updated_at` with default `now()` and touch trigger.

### 2.0 Extensions and utility helpers

```sql
create extension if not exists "pgcrypto";
create extension if not exists "uuid-ossp";
create extension if not exists "citext";

-- Trigger de touch reusável
create or replace function public.fn_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
```

### 2.1 `organizations`

Root Tenant. **No** has its own `organization_id` (it is the entity that defines the tenant).

```sql
create table public.organizations (
  id              uuid primary key default gen_random_uuid(),
  slug            citext not null unique,
  legal_name      text not null,
  display_name    text not null,
  cnpj            text unique, -- nullable pra tenants internos
  status          text not null default 'active'
                  check (status in ('active','suspended','redacted','archived')),
  timezone        text not null default 'America/Sao_Paulo',
  locale          text not null default 'pt-BR',
  -- rate_limit_rps (B-04) e ai_budget_cents saíram na migration 0583: nada as lia.
  -- Teto da API: lib/mcp/rate-limit.ts. Orçamento de IA da org: tabela ai_budgets.
  -- Teto de IA do plano do revendedor: cobranca_planos.teto_ia_usd_cents.
  media_retention_days integer not null default 365, -- B-03
  settings        jsonb not null default '{}'::jsonb,
  -- LGPD/legal
  dpo_email       citext,
  privacy_policy_url text,
  -- Onboarding
  onboarded_at    timestamptz,
  suspended_at    timestamptz,
  redacted_at     timestamptz,
  -- Timestamps
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users(id) on delete set null
);

create trigger trg_organizations_touch
  before update on public.organizations
  for each row execute function public.fn_touch_updated_at();

comment on table public.organizations is 'Tenants do DeskcommCRM. Cada linha = 1 e-commerce cliente.';
comment on column public.organizations.cnpj is 'CNPJ formatado XX.XXX.XXX/XXXX-XX. Único por tenant ativo.';
comment on column public.organizations.status is 'active=operando | suspended=pausado por admin | redacted=LGPD store/redact aplicado | archived=cancelado.';
```

### 2.2 `user_organizations` (user × org × role junction)

Materializes the N:N relationship between users and tenants, loading the role.

```sql
create table public.user_organizations (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  role            text not null
                  check (role in ('viewer','agent','manager','admin')),
  -- Apresentação por vínculo; autorização continua no papel/RLS.
  interface_settings jsonb not null default '{"preset":"completa"}'::jsonb,
  invited_by      uuid references auth.users(id) on delete set null,
  invited_at      timestamptz,
  accepted_at     timestamptz,
  revoked_at      timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (user_id, organization_id)
);

create trigger trg_user_orgs_touch
  before update on public.user_organizations
  for each row execute function public.fn_touch_updated_at();

create index idx_user_orgs_user      on public.user_organizations(user_id) where revoked_at is null;
create index idx_user_orgs_org_role  on public.user_organizations(organization_id, role) where revoked_at is null;

comment on column public.user_organizations.role is '4 roles canônicos: viewer (1) < agent (2) < manager (3) < admin (4). Hierarquia.';
```

`interface_settings` accepts preset `completa` or `simplificada` and can load a non-empty list of `destinos` from the canonical catalog. The default `completa` preserves legacy links. This field controls presentation; every destination remains intersected with RBAC and does not become URL or API authorization.

### 2.3 `platform_admins` (separate table — recorded decision)

> **Trade-off**: I chose **separate table** instead of column `is_platform_admin` in `auth.users` for three reasons: (1) `auth.users` is managed by Supabase and changing its schema is fragile between upgrades; (2) separate table allows rich metadata (granted_by, granted_at, scope, mfa_required); (3) revocation is atomic and audited via `revoked_at`, without changing the user's row.

```sql
create table public.platform_admins (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  granted_by      uuid not null references auth.users(id) on delete restrict,
  granted_at      timestamptz not null default now(),
  scope           text not null default 'full'
                  check (scope in ('full','support_readonly')),
  mfa_required    boolean not null default false,
  reason          text not null, -- justificativa obrigatória
  revoked_at      timestamptz,
  revoked_by      uuid references auth.users(id) on delete set null,
  revoke_reason   text
);

comment on table public.platform_admins is 'Administração transversal da instalação. Acompanhamento de dados tenant usa sessão temporária; modificação da autoridade não é exposta pela API.';
```

> **Existing contract (2026-09):** `platform_admins` defines maximum authority and scope; does not provide permanent operational access to the entire organization. `platform_support_sessions` links target, real actor and `auth.session_id`, chooses `full` or `support_readonly`, limits the time limit to one hour and preserves explicit output. It does not create membership or globally confine the JWT. The MFA registration policy has the default turned off; Those who already have a verified factor continue to be required to prove `aal2` on protected routes. Audit details and limits/OAuth: [`docs/support-sessions.md`](../support-sessions.md).

### 2.4 `api_tokens` (Bearer server-to-server)

API tokens with hash SHA256, visible prefix and jsonb scopes.

```sql
create table public.api_tokens (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by      uuid not null references auth.users(id) on delete restrict,
  name            text not null,
  prefix          text not null, -- ex: 'dsk_a3f9b2c4' (mostrado na UI; primeiros 12 chars)
  token_hash      bytea not null, -- sha256(plaintext) — plaintext NUNCA volta após criação
  scopes          jsonb not null default '[]'::jsonb,
                  -- ex: ["leads:read","leads:write","contacts:read","lgpd:execute"]
  last_used_at    timestamptz,
  last_used_ip    inet,
  expires_at      timestamptz, -- nullable = não expira
  revoked_at      timestamptz,
  revoked_by      uuid references auth.users(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (organization_id, prefix)
);

create trigger trg_api_tokens_touch
  before update on public.api_tokens
  for each row execute function public.fn_touch_updated_at();

create index idx_api_tokens_hash on public.api_tokens(token_hash) where revoked_at is null;
create index idx_api_tokens_org  on public.api_tokens(organization_id) where revoked_at is null;

comment on table public.api_tokens is 'Bearer tokens. Plaintext mostrado UMA vez na criação; depois apenas hash. Prefix visível na UI.';
```

**Formato do plaintext**: `dsk_<8 hex aleatórios>_<segredo base64url de 32 bytes>`. Ex: `dsk_a3f9b2c4_<43 chars>`. The primeiros 12 chars (`dsk_a3f9b2c4`) become `prefix`, which is what the UI shows.

**Por que o prefixo NÃO carrega ambiente**: the scheme with `live`/`test` inside the prefix never reached the code — the issuer and validator are `app/api/v1/settings/api-tokens/route.ts` and `lib/mcp/auth.ts`, and the prefix there is `dsk_` (`CLAUDE.md` records, since 09/17/2026 / PR #1128, that the old prefix never existed in the code). The product also has no token environment: what separates one credential from another is the organization (`organization_id`), and its state lives at `revoked_at`/`expires_at`. The prefix identifies the TYPE of credential, and the first 12 characters remain what the screen displays (issue #1129).

### 2.5 `api_audit_log` (append-only)

```sql
create table public.api_audit_log (
  id                      uuid primary key default gen_random_uuid(),
  organization_id         uuid references public.organizations(id) on delete set null,
  -- Quem
  actor_user_id           uuid references auth.users(id) on delete set null,
  actor_api_token_id      uuid references public.api_tokens(id) on delete set null,
  acting_as_platform_admin boolean not null default false,
  actor_ip                inet,
  actor_user_agent        text,
  -- O quê
  action                  text not null, -- ex: 'lead.created', 'token.revoked'
  resource_type           text,          -- ex: 'lead', 'api_token', 'contact'
  resource_id             uuid,
  -- Contexto
  request_id              text,          -- correlaciona com X-Request-Id
  bypassed_rls            boolean not null default false, -- T-02
  metadata                jsonb not null default '{}'::jsonb,
                          -- diff, params relevantes (sanitizados)
  -- Quando
  created_at              timestamptz not null default now()
);

create index idx_audit_org_time      on public.api_audit_log(organization_id, created_at desc);
create index idx_audit_actor_time    on public.api_audit_log(actor_user_id, created_at desc);
create index idx_audit_action_time   on public.api_audit_log(action, created_at desc);
create index idx_audit_resource      on public.api_audit_log(resource_type, resource_id);
create index idx_audit_request       on public.api_audit_log(request_id);

-- L-10: append-only. Revoga UPDATE/DELETE do role da app.
revoke update, delete on public.api_audit_log from authenticated, anon, service_role;
-- DBA com superuser pode editar manualmente (raro, double-confirmation)

comment on table public.api_audit_log is 'L-10: Append-only. Retenção 5 anos (90d hot + cold storage S3). Logging fire-and-forget.';
```

### 2.6 Indexes essenciais (resumo)

```sql
-- Organizations
create index idx_orgs_status on public.organizations(status) where status = 'active';
create index idx_orgs_slug   on public.organizations(slug);

-- User_organizations já criados em 2.2

-- API tokens já criados em 2.4

-- Audit log já criados em 2.5

-- Recovery codes (ver §4.5)
create index idx_recovery_user on public.user_recovery_codes(user_id) where used_at is null;

-- Idempotency keys (ver §7.3)
create index idx_idem_lookup on public.idempotency_keys(organization_id, key, endpoint);
create index idx_idem_expiry on public.idempotency_keys(expires_at);
```

### 2.7 Enable RLS + canonical helpers

```sql
-- ============================================================
-- Helper 1: orgs do usuário corrente + alvo de suporte ainda válido
-- ============================================================
create or replace function public.fn_user_org_ids()
returns setof uuid
language sql stable
security definer
set search_path = public
as $$
  select organization_id
  from public.user_organizations
  where user_id = auth.uid()
    and revoked_at is null
  union
  select (support->>'organization_id')::uuid
  from (select public.fn_support_context() as support) current_support
  where support->>'status' = 'active';
$$;

-- ============================================================
-- Helper 2: detecta super-admin de plataforma
-- ============================================================
create or replace function public.fn_is_platform_admin()
returns boolean
language sql stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.platform_admins
    where user_id = auth.uid()
      and revoked_at is null
  );
$$;

-- ============================================================
-- Helper 3: role efetivo em uma org (membership ou suporte temporário)
-- ============================================================
create or replace function public.fn_user_role_in_org(p_org uuid)
returns text
language sql stable
security definer
set search_path = public
as $$
  select case
    when support->>'status' = 'active'
      and (support->>'organization_id')::uuid = p_org
      then case when support->>'access_mode' = 'full' then 'admin' else 'viewer' end
    else (
      select role from public.user_organizations
      where user_id = auth.uid()
        and organization_id = p_org
        and revoked_at is null
      limit 1
    )
  end
  from (select public.fn_support_context() as support) current_support;
$$;

-- Suporte não é membership. Cercas restritivas fazem support_readonly prevalecer
-- até sobre vínculo físico admin no alvo. Ler os templates históricos abaixo
-- junto da migration vigente e de docs/support-sessions.md: fn_is_platform_admin()
-- isolada não substitui a fronteira temporária.

-- ============================================================
-- Helper 4: comparador hierárquico de role
-- ============================================================
create or replace function public.fn_role_at_least(p_org uuid, p_min text)
returns boolean
language sql stable
security definer
set search_path = public
as $$
  with levels(role, lvl) as (
    values ('viewer',1),('agent',2),('manager',3),('admin',4)
  )
  select coalesce(
    (select user_lvl.lvl >= min_lvl.lvl
     from levels user_lvl
     join levels min_lvl on min_lvl.role = p_min
     where user_lvl.role = public.fn_user_role_in_org(p_org)),
    false
  );
$$;

-- ============================================================
-- Habilitar RLS nas tabelas tenant-aware desta spec
-- ============================================================
alter table public.organizations         enable row level security;
alter table public.user_organizations    enable row level security;
alter table public.api_tokens            enable row level security;
alter table public.api_audit_log         enable row level security;
alter table public.platform_admins       enable row level security;
```

---

## 3. RLS Policy templates (canonical for reuse)

> These 4 templates cover 95% of cases. Every subsequent spec **must reference them** instead of reinventing them. T-01 is hard constraint: no tenant-aware table merges without 1 of these templates.

### 3.1 Template A — Simple Tenant Isolation (CRUD)

Applied to tables where any member of the tenant can operate (subject to RBAC in the API).

```sql
-- Template A: tenant_isolation_<tabela>_all
create policy "tenant_isolation_<tabela>_all" on public.<tabela>
  for all
  using (
    organization_id in (select public.fn_user_org_ids())
    or public.fn_is_platform_admin()
  )
  with check (
    organization_id in (select public.fn_user_org_ids())
    or public.fn_is_platform_admin()
  );
```

### 3.2 Template B — Read-write split (admin-only writes)

For tables where reading is general but writing requires `manager+`.

```sql
-- SELECT: qualquer membro do tenant
create policy "<tabela>_select" on public.<tabela>
  for select
  using (
    organization_id in (select public.fn_user_org_ids())
    or public.fn_is_platform_admin()
  );

-- INSERT/UPDATE/DELETE: apenas manager+
create policy "<tabela>_write" on public.<tabela>
  for all
  using (
    public.fn_role_at_least(organization_id, 'manager')
    or public.fn_is_platform_admin()
  )
  with check (
    public.fn_role_at_least(organization_id, 'manager')
    or public.fn_is_platform_admin()
  );
```

### 3.3 Template C — Owner-scoped (agent only sees what is its own)

For tables where `agent` should only see rows assigned to you (e.g. leads). Combines with Template A for `manager+`.

```sql
create policy "<tabela>_select_owner_or_manager" on public.<tabela>
  for select
  using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and (
        public.fn_role_at_least(organization_id, 'manager')
        or owner_user_id = auth.uid()
      )
    )
  );
```

### 3.4 Template D — Append-only audit

For `api_audit_log` and similar tables.

```sql
-- SELECT: admin do tenant ou platform admin
create policy "audit_log_select" on public.api_audit_log
  for select
  using (
    public.fn_is_platform_admin()
    or (
      organization_id in (select public.fn_user_org_ids())
      and public.fn_role_at_least(organization_id, 'admin')
    )
  );

-- INSERT: qualquer service_role (handler) — outras roles via SECURITY DEFINER function
create policy "audit_log_insert_service" on public.api_audit_log
  for insert
  with check (true); -- inserção é controlada na camada de aplicação

-- UPDATE/DELETE: nenhuma policy. Permissão revogada explicitamente (§2.5).
```

### 3.5 Policies applied in the tables of this spec

```sql
-- organizations: usuário lê suas orgs; só platform admin cria/edita/deleta
create policy "orgs_select" on public.organizations
  for select using (
    id in (select public.fn_user_org_ids())
    or public.fn_is_platform_admin()
  );

create policy "orgs_write_platform_admin" on public.organizations
  for all using (public.fn_is_platform_admin())
  with check (public.fn_is_platform_admin());

-- user_organizations: usuário lê suas linhas; admin do tenant lê todas; admin escreve
create policy "user_orgs_select" on public.user_organizations
  for select using (
    user_id = auth.uid()
    or public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  );

create policy "user_orgs_write" on public.user_organizations
  for insert with check (
    public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  );

create policy "user_orgs_update" on public.user_organizations
  for update using (
    public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  );

create policy "user_orgs_delete" on public.user_organizations
  for delete using (
    public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  );

-- api_tokens: apenas admin do tenant ou platform admin
create policy "api_tokens_admin_only" on public.api_tokens
  for all using (
    public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  )
  with check (
    public.fn_role_at_least(organization_id, 'admin')
    or public.fn_is_platform_admin()
  );

-- platform_admins: apenas platform admins veem; modificação NÃO via API (T-04)
create policy "platform_admins_self" on public.platform_admins
  for select using (public.fn_is_platform_admin());
-- Nenhuma policy de INSERT/UPDATE/DELETE — bloqueio total via API

-- api_audit_log: usar Template D (já aplicado em §3.4)
```

---

## 4. Detailed Auth Flow

### 4.1 Login with email + password

```
┌──────────┐                ┌──────────────┐               ┌─────────────┐
│ Browser  │                │ Next.js (BFF)│               │  Supabase   │
└────┬─────┘                └──────┬───────┘               └──────┬──────┘
     │ POST /api/v1/auth/login     │                              │
     │ { email, password }         │                              │
     ├────────────────────────────▶│                              │
     │                             │ supabase.auth.               │
     │                             │   signInWithPassword()       │
     │                             ├─────────────────────────────▶│
     │                             │                              │
     │                             │   ◀──── { session, user } ───┤
     │                             │                              │
     │                             │ 1. Verifica `mfa_enrolled`   │
     │                             │ 2. Se admin sem MFA → exige  │
     │                             │    enrollment antes de logar │
     │                             │ 3. Carrega user_orgs +       │
     │                             │    is_platform_admin         │
     │                             │ 4. Emite cookie SameSite=    │
     │                             │    Strict, HttpOnly, Secure  │
     │                             │ 5. Loga `auth.login_success` │
     │                             │                              │
     │ ◀── 200 { user, orgs[] } ───┤                              │
     │     Set-Cookie: sb-access   │                              │
```

**Handler pseudocode (TypeScript)**:

```ts
// app/api/v1/auth/login/route.ts
import { z } from 'zod';
import { createServerClient } from '@/lib/supabase/server';
import { audit } from '@/lib/audit';
import { jsonError, jsonOk } from '@/lib/api/wrapper';

const Body = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(8),
  mfa_code: z.string().regex(/^\d{6}$/).optional(),
});

export async function POST(req: Request) {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return jsonError(422, 'validation_error', parsed.error.flatten());

  const sb = createServerClient();
  const { data, error } = await sb.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    await audit({
      action: 'auth.login_failed',
      metadata: { reason: error.message, email_hash: hashEmail(parsed.data.email) },
      requestId,
    });
    return jsonError(401, 'invalid_credentials', { message: 'Email ou senha incorretos' });
  }

  // Carrega contexto multi-tenant
  const orgs = await loadUserOrgs(data.user.id);
  const isPlatformAdmin = await checkPlatformAdmin(data.user.id);

  // L-04 / RBAC: força MFA pra admin/platform_admin
  const adminOrgs = orgs.filter(o => o.role === 'admin');
  const requiresMfa = adminOrgs.length > 0 || isPlatformAdmin;
  const mfaEnrolled = await isMfaEnrolled(data.user.id);

  if (requiresMfa && !mfaEnrolled) {
    return jsonError(403, 'mfa_enrollment_required', {
      enroll_url: '/api/v1/auth/mfa/enroll',
    });
  }

  if (requiresMfa && mfaEnrolled && !parsed.data.mfa_code) {
    return jsonError(401, 'mfa_required', { challenge: 'totp' });
  }

  if (requiresMfa && parsed.data.mfa_code) {
    const ok = await verifyTotp(data.user.id, parsed.data.mfa_code);
    if (!ok) {
      await audit({
        action: 'auth.mfa_failed',
        actorUserId: data.user.id,
        requestId,
      });
      return jsonError(401, 'mfa_invalid');
    }
  }

  await audit({
    action: 'auth.login_success',
    actorUserId: data.user.id,
    metadata: { is_platform_admin: isPlatformAdmin, orgs_count: orgs.length },
    requestId,
  });

  return jsonOk({
    user: { id: data.user.id, email: data.user.email },
    organizations: orgs,
    is_platform_admin: isPlatformAdmin,
  });
}
```

### 4.2 MFA TOTP enrollment + verify

**Enrollment**:

```
POST /api/v1/auth/mfa/enroll
→ Backend:
  1. supabase.auth.mfa.enroll({ factorType: 'totp' })
  2. Retorna { factor_id, qr_code (data:image/svg), uri (otpauth://...) }
  3. Frontend exibe QR; user escaneia; digita código de 6 dígitos
POST /api/v1/auth/mfa/verify { factor_id, code }
→ Backend:
  1. supabase.auth.mfa.challenge({ factorId })
  2. supabase.auth.mfa.verify({ factorId, challengeId, code })
  3. Se OK: gera 10 recovery codes (§4.5), persiste hashes em user_recovery_codes
  4. Audit `auth.mfa_enrolled`
  5. Retorna { recovery_codes: [...10] } — UMA ÚNICA VEZ
```

**Verify on subsequent login**: already shown in §4.1.

### 4.3 JWT claims structure

Supabase issues a default JWT; we extend it with custom claims via an Auth Hook (`auth.users.raw_app_meta_data`).

```json
{
  "iss": "https://<project>.supabase.co/auth/v1",
  "sub": "9c7f8a1e-3b2d-4a5c-9e7f-1a2b3c4d5e6f",
  "aud": "authenticated",
  "exp": 1745846400,
  "iat": 1745842800,
  "email": "operador@deskcomm.com.br",
  "role": "authenticated",
  "aal": "aal2",
  "amr": [{"method":"password","timestamp":1745842800},{"method":"totp","timestamp":1745842810}],
  "session_id": "abc123",
  "app_metadata": {
    "tenant_ids": [
      "11111111-1111-1111-1111-111111111111",
      "22222222-2222-2222-2222-222222222222"
    ],
    "is_platform_admin": false,
    "default_tenant_id": "11111111-1111-1111-1111-111111111111"
  },
  "user_metadata": {
    "full_name": "Maria Operadora"
  }
}
```

**Auth Hook that injects claims** (Supabase Edge Function or trigger):

```sql
create or replace function public.fn_jwt_custom_claims(uid uuid)
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'tenant_ids', coalesce(
      (select jsonb_agg(organization_id)
       from public.user_organizations
       where user_id = uid and revoked_at is null),
      '[]'::jsonb
    ),
    'is_platform_admin', exists(
      select 1 from public.platform_admins
      where user_id = uid and revoked_at is null
    )
  );
$$;
```

### 4.4 Bearer token (server-to-server)

```
POST /api/v1/auth/tokens (admin-only)
Body: { name, scopes: ["leads:read","leads:write"], expires_at: "2026-12-31T00:00:00Z" }
→ Backend:
  1. Gera plaintext: `dsk_${randomBytes(4).toString("hex")}_${randomBytes(32).toString("base64url")}`
  2. prefix = plaintext.slice(0, 12) // "dsk_a3f9b2c4"
  3. token_hash = sha256(plaintext)
  4. INSERT INTO api_tokens (...)
  5. Audit `token.created`
  6. Retorna { id, prefix, plaintext, expires_at }  ← plaintext só aqui
  7. UI mostra plaintext UMA VEZ com botão copy + warning
```

**Bearer validation on incoming request**:

```ts
// middleware.ts
async function authenticateBearer(req: Request) {
  const auth = req.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const plaintext = auth.slice(7);

  // 1. Rejeita se vier em query string (defense-in-depth)
  if (new URL(req.url).searchParams.get('api_key')) {
    throw new ApiError(400, 'auth_in_query_forbidden');
  }

  // 2. Hash + lookup
  const hash = sha256(plaintext);
  const { data: token } = await admin
    .from('api_tokens')
    .select('id, organization_id, scopes, expires_at, revoked_at')
    .eq('token_hash', hash)
    .is('revoked_at', null)
    .maybeSingle();

  if (!token) throw new ApiError(401, 'token_invalid');
  if (token.expires_at && new Date(token.expires_at) < new Date()) {
    throw new ApiError(401, 'token_expired');
  }

  // 3. Atualiza last_used (fire-and-forget)
  void admin.from('api_tokens').update({
    last_used_at: new Date().toISOString(),
    last_used_ip: getIp(req),
  }).eq('id', token.id);

  return {
    organizationId: token.organization_id,
    scopes: token.scopes as string[],
    tokenId: token.id,
  };
}
```

### 4.5 Recovery codes

Generated upon MFA activation. 10 codes of 8 alphanumeric characters. Each single use.

```sql
create table public.user_recovery_codes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  code_hash   bytea not null, -- sha256
  used_at     timestamptz,
  used_ip     inet,
  created_at  timestamptz not null default now()
);

create unique index idx_recovery_unique on public.user_recovery_codes(user_id, code_hash);
```

**Usage**: `POST /api/v1/auth/recovery { email, code }` → validates hash, marks `used_at`, issues single-sign token + forces TOTP regeneration.

---

## 5. RBAC: permissions matrix

| Resource | Action | viewer | agent | manager | admin | platform_admin |
|---|---|:---:|:---:|:---:|:---:|:---:|
| **organizations** | read (self) | ✅ | ✅ | ✅ | ✅ | ✅ |
| organizations | update | ❌ | ❌ | ❌ | ✅ (settings) | ✅ |
| organizations | delete/archive | ❌ | ❌ | ❌ | ❌ | ✅ |
| **user_organizations** | read | ❌ | ❌ | ✅ (own org) | ✅ | ✅ |
| user_organizations | invite/role change | ❌ | ❌ | ❌ | ✅ | ✅ |
| user_organizations | revoke | ❌ | ❌ | ❌ | ✅ | ✅ |
| **api_tokens** | list | ❌ | ❌ | ❌ | ✅ | ✅ |
| api_tokens | create | ❌ | ❌ | ❌ | ✅ | ✅ |
| api_tokens | revoke | ❌ | ❌ | ❌ | ✅ | ✅ |
| **leads** (Spec 02/04) | read | ✅ (all) | ✅ (own) | ✅ (all) | ✅ | ✅ |
| leads | create | ❌ | ✅ | ✅ | ✅ | ✅ |
| leads | update | ❌ | ✅ (own) | ✅ | ✅ | ✅ |
| leads | delete | ❌ | ❌ | ✅ | ✅ | ✅ |
| leads | reassign | ❌ | ❌ | ✅ | ✅ | ✅ |
| **pipelines** | read | ✅ | ✅ | ✅ | ✅ | ✅ |
| pipelines | create/update | ❌ | ❌ | ✅ | ✅ | ✅ |
| pipelines | delete | ❌ | ❌ | ❌ | ✅ | ✅ |
| **stages** | read | ✅ | ✅ | ✅ | ✅ | ✅ |
| stages | mutate | ❌ | ❌ | ✅ | ✅ | ✅ |
| **contacts** | read | ✅ | ✅ | ✅ | ✅ | ✅ |
| contacts | create/update | ❌ | ✅ | ✅ | ✅ | ✅ |
| contacts | delete | ❌ | ❌ | ✅ | ✅ | ✅ |
| contacts.consent | update | ❌ | ✅ | ✅ | ✅ | ✅ |
| **conversations** | read | ✅ | ✅ (own claim) | ✅ | ✅ | ✅ |
| conversations | claim | ❌ | ✅ | ✅ | ✅ | ✅ |
| conversations | reassign | ❌ | ❌ | ✅ | ✅ | ✅ |
| conversations | observe (read-only) | ✅ | ✅ | ✅ | ✅ | ✅ |
| **messages** | send | ❌ | ✅ (own claim) | ✅ | ✅ | ✅ |
| **audit_log** | read | ❌ | ❌ | ❌ | ✅ | ✅ |
| **lgpd.data_request** | execute | ❌ | ❌ | ❌ | ✅ | ✅ |
| **lgpd.redact** | execute | ❌ | ❌ | ❌ | ✅ | ✅ |
| **webhooks** (Spec 06) | manage | ❌ | ❌ | ❌ | ✅ | ✅ |
| **platform_admins** | read | ❌ | ❌ | ❌ | ❌ | ✅ |
| platform_admins | mutate | ❌ | ❌ | ❌ | ❌ | ❌ (DBA only) |

**Implementation**: middleware `requirePermission(resource, action)` checks role via `fn_user_role_in_org(orgId)` + `fn_is_platform_admin()`. Failed → 403 with `error.code='forbidden_role'`.

---

## 6. Audit log: canonical list of actions

**Convention**: `{entity}.{action}` snake_case. Past or perfect tense (`created`, `revoked`, `failed`). Consistent verbs: `created`, `updated`, `deleted`, `revoked`, `failed`, `success`, `triggered`, `executed`, `received`, `delivered`, `viewed`, `exported`, `assigned`, `unassigned`, `changed`.

### 6.1 Auth (`auth.*`)
- `auth.login_success`
- `auth.login_failed`
- `auth.logout`
- `auth.mfa_enrolled`
- `auth.mfa_failed`
- `auth.mfa_disabled`
- `auth.password_changed`
- `auth.password_reset_requested`
- `auth.password_reset_completed`
- `auth.recovery_code_used`

### 6.2 Tokens (`token.*`)
- `token.created`
- `token.revoked`
- `token.expired`
- `token.used` *(sampling 1/100; full for scope `lgpd:execute`)*

### 6.3 Tenancy (`org.*`, `member.*`, `platform_admin.*`)
- `org.created`
- `org.updated`
- `org.suspended`
- `org.reactivated`
- `org.archived`
- `org.redacted` *(L-01 cascade store/redact)*
- `member.invited`
- `member.accepted`
- `member.role_changed`
- `member.revoked`
- `platform_admin.granted`
- `platform_admin.revoked`

### 6.4 Lead/Pipeline (`lead.*`, `pipeline.*`, `stage.*`)
- `lead.created`
- `lead.updated`
- `lead.deleted`
- `lead.assigned`
- `lead.unassigned`
- `lead.stage_changed`
- `lead.won`
- `lead.lost`
- `lead.reopened`
- `pipeline.created`
- `pipeline.updated`
- `pipeline.deleted`
- `pipeline.duplicated`
- `stage.created`
- `stage.updated`
- `stage.deleted`

### 6.5 Conversation/Message (`conversation.*`, `message.*`)
- `conversation.claimed`
- `conversation.reassigned`
- `conversation.resolved`
- `conversation.reopened`
- `conversation.observed_by_supervisor`
- `message.sent`
- `message.failed`
- `message.received`

### 6.6 Contact + LGPD (`contact.*`, `consent.*`, `lgpd.*`)
- `contact.created`
- `contact.updated`
- `contact.deleted`
- `contact.delete_blocked`
- `contact.blocked`
- `contact.unblocked`
- `consent.granted`
- `consent.revoked`
- `consent.changed`
- `lgpd.data_request_received`
- `lgpd.export_generated`
- `lgpd.export_delivered`
- `lgpd.redact_requested`
- `lgpd.redact_executed`
- `lgpd.redact_failed`

### 6.7 Webhooks/Integrations (`webhook.*`, `integration.*`)
- `webhook.received`
- `webhook.delivery_attempted`
- `webhook.delivery_failed`
- `webhook.subscription_disabled`
- `integration.connected`
- `integration.disconnected`
- `integration.token_refreshed`

### 6.8 System (`system.*`)
- `system.rls_bypassed` *(T-02 — always logged in)*
- `system.rate_limit_exceeded`
- `system.idempotency_conflict`

**Total: ~58 canonical actions**. Versioned list in `lib/audit/actions.ts` as union type TypeScript:

```ts
export type AuditAction =
  | 'auth.login_success' | 'auth.login_failed' | /* ... */
  | 'token.created' | 'token.revoked' | /* ... */;
```

---

## 7. Canonical REST API `/api/v1/`

### 7.1 Success/Error Wrapper (TypeScript)

```ts
// lib/api/types.ts
export type ApiSuccess<T> = {
  data: T;
  meta?: {
    cursor?: string | null;
    has_more?: boolean;
    total?: number;
    request_id: string;
  };
};

export type ApiError = {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
};

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

// lib/api/wrapper.ts
export function jsonOk<T>(data: T, meta?: Partial<ApiSuccess<T>['meta']>) {
  const requestId = getRequestId();
  return Response.json(
    { data, meta: { ...meta, request_id: requestId } },
    {
      headers: {
        'X-Request-Id': requestId,
        'Cache-Control': 'no-store',
      },
    }
  );
}

export function jsonError(
  status: number,
  code: string,
  details?: Record<string, unknown>,
  message?: string
) {
  const requestId = getRequestId();
  return Response.json(
    { error: { code, message: message ?? defaultMessage(code), details, request_id: requestId } },
    { status, headers: { 'X-Request-Id': requestId } }
  );
}
```

### 7.2 Cursor pagination (HMAC-protected)

**Algoritmo**:

```ts
// lib/api/cursor.ts
import { createHmac, timingSafeEqual } from 'crypto';

const KEY = process.env.CURSOR_SIGNING_KEY!; // 32+ bytes random
const SEP = '|';

type CursorPayload = {
  o: string;      // organization_id
  t: string;      // table name
  k: Record<string, string | number>; // key tuple (e.g. { created_at, id })
  d: 'asc' | 'desc';
};

export function encodeCursor(payload: CursorPayload): string {
  const json = JSON.stringify(payload);
  const sig = createHmac('sha256', KEY).update(json).digest('base64url');
  return Buffer.from(json).toString('base64url') + SEP + sig;
}

export function decodeCursor(cursor: string, expectedOrg: string): CursorPayload {
  const [b64, sig] = cursor.split(SEP);
  if (!b64 || !sig) throw new ApiError(400, 'cursor_malformed');

  const json = Buffer.from(b64, 'base64url').toString('utf8');
  const expected = createHmac('sha256', KEY).update(json).digest('base64url');

  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    throw new ApiError(400, 'cursor_invalid_signature');
  }

  const payload = JSON.parse(json) as CursorPayload;
  if (payload.o !== expectedOrg) {
    throw new ApiError(400, 'cursor_tenant_mismatch');
  }
  return payload;
}
```

**Uso em endpoint** (ex: list leads):

```ts
// GET /api/v1/leads?limit=50&cursor=...
const limit = Math.min(Number(searchParams.get('limit') ?? 50), 200);
const cursor = searchParams.get('cursor');
const where: any[] = [['organization_id', '=', orgId]];

if (cursor) {
  const c = decodeCursor(cursor, orgId);
  // keyset: WHERE (created_at, id) < (c.k.created_at, c.k.id)
  where.push(['(created_at, id)', '<', [c.k.created_at, c.k.id]]);
}

const rows = await db.select(...).order('created_at desc, id desc').limit(limit + 1);
const hasMore = rows.length > limit;
const data = rows.slice(0, limit);
const nextCursor = hasMore
  ? encodeCursor({ o: orgId, t: 'leads', k: { created_at: data.at(-1)!.created_at, id: data.at(-1)!.id }, d: 'desc' })
  : null;

return jsonOk(data, { cursor: nextCursor, has_more: hasMore });
```

### 7.3 Idempotency-Key flow

```sql
create table public.idempotency_keys (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  key             text not null,
  endpoint        text not null, -- ex: 'POST /api/v1/leads'
  request_hash    bytea not null, -- sha256 do body normalizado
  status_code     integer,        -- null = RESERVA (efeito em curso)
  response_body   jsonb,          -- null junto com status_code; nunca um só
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default now() + interval '24 hours',
  unique (organization_id, key, endpoint),
  constraint idempotency_keys_recibo_ou_reserva
    check ((status_code is null) = (response_body is null))
);
```

The line has **two states** (migration 0321, issue #778). **Reserve** — `status_code` and
`response_body` null, recorded BEFORE the effect, `expires_at` short (60s); she is the one who does the
second concurrent request collide on single index instead of executing again.
**Receipt** — both filled out, after the effect, on the same line, with `expires_at` of 24h.

**Algoritmo** (implementado em `lib/api/idempotency.ts`, `comIdempotencia`):

1. Reads the key line (`organization_id`, `key`, `endpoint`, `expires_at > now()`).
   - hash diferente → 409 `idempotency_conflict`;
   - same hash and `status_code` null → 409 `idempotency_in_progress` (retainable: the first
execution is still ongoing);
   - same hash and receipt → replay the recorded response, without re-executing.
2. No live line: **reservation** (`insert` with `status_code`/`response_body` null). Who takes
`23505` relay: live line is classified as in step 1; expired line is resumed by
   optimistic `update` (`id` + `expires_at` read as a ticket) — whoever loses the resumption race receives
   `idempotency_in_progress`.
3. Execute the effect. If it **throws**, the reservation expires immediately and the error propagates: a
retry with the same key executes instead of receiving "in progress".
4. Writes the **receipt** on the same line (filtered by `request_hash`), `expires_at` = 24h.
Failure to save the receipt does not become an error: the effect has already happened, and an error would prompt the client to
retry and duplicate it.

`request_hash` is `bytea`: written as the literal `\x<hex>` and normalized on read
(`\x…` from PostgREST, `Buffer` from driver `pg`).

**Cleanup cron**: `DELETE FROM idempotency_keys WHERE expires_at < now()` daily.

### 7.4 Rate limit (Upstash Redis sliding window with fallback)

```ts
// lib/rate-limit.ts
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

let limiter: Ratelimit | null = null;
const inMemoryFallback = new Map<string, { count: number; resetAt: number }>();

if (process.env.UPSTASH_REDIS_REST_URL) {
  limiter = new Ratelimit({
    redis: Redis.fromEnv(),
    limiter: Ratelimit.slidingWindow(100, '1 s'), // B-04: 100 RPS default
    analytics: true,
    prefix: 'deskcomm:rl',
  });
}

export async function checkRateLimit(orgId: string, customRps?: number) {
  const key = `org:${orgId}`;
  if (limiter) {
    const r = await limiter.limit(key);
    return {
      success: r.success,
      remaining: r.remaining,
      reset: r.reset,
      limit: r.limit,
    };
  }

  // Fallback in-memory (dev / Redis offline)
  const now = Date.now();
  const entry = inMemoryFallback.get(key) ?? { count: 0, resetAt: now + 1000 };
  if (now > entry.resetAt) {
    entry.count = 0;
    entry.resetAt = now + 1000;
  }
  entry.count++;
  inMemoryFallback.set(key, entry);
  const limit = customRps ?? 100;
  return {
    success: entry.count <= limit,
    remaining: Math.max(0, limit - entry.count),
    reset: entry.resetAt,
    limit,
  };
}

// Middleware
export async function rateLimitMiddleware(req: Request, orgId: string) {
  const r = await checkRateLimit(orgId);
  const headers = {
    'X-RateLimit-Limit': r.limit.toString(),
    'X-RateLimit-Remaining': r.remaining.toString(),
    'X-RateLimit-Reset': r.reset.toString(),
  };
  if (!r.success) {
    return new Response(
      JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests' } }),
      { status: 429, headers: { ...headers, 'Retry-After': '1' } }
    );
  }
  return null; // continue
}
```

### 7.5 Canonical error codes

| Code | HTTP | When |
|---|:---:|---|
| `validation_error` | 422 | Zod schema failed |
| `body_malformed` | 400 | Invalid JSON |
| `auth_required` | 401 | No cookie/Bearer |
| `auth_in_query_forbidden` | 400 | API key em query string |
| `token_invalid` | 401 | Hash doesn't match |
| `token_expired` | 401 | `expires_at < now()` |
| `token_revoked` | 401 | `revoked_at IS NOT NULL` |
| `mfa_required` | 401 | Admin login without `mfa_code` |
| `mfa_invalid` | 401 | TOTP does not match |
| `mfa_enrollment_required` | 403 | Admin not enrolled in MFA |
| `forbidden_role` | 403 | Role insuficiente |
| `tenant_not_found` | 404 | Org nonexistent or not accessible |
| `resource_not_found` | 404 | UUID not found |
| `idempotency_conflict` | 409 | Mesma key, body diferente |
| `idempotency_in_progress` | 409 | Same key, same body, first execution still in progress — retryable |
| `tenant_already_exists` | 409 | CNPJ duplicado |
| `cursor_malformed` | 400 | Invalid cursor structure |
| `cursor_invalid_signature` | 400 | HMAC does not tamper |
| `cursor_tenant_mismatch` | 400 | Cursor from another tenant |
| `rate_limited` | 429 | Janela excedida |
| `lgpd_anonymization_irreversible` | 403 | Attempt to update an anonymized contact (L-04) |
| `lgpd_in_progress` | 409 | Another redact for the same contact in progress |
| `conversation_already_claimed` | 409 | Conversation already has `assigned_to` when another user tries to claim atomic (AT-02) |
| `pipeline_immutable_use_clone` | 422 | Attempt to move lead to another pipeline (P-01) |
| `lost_reason_required` | 422 | Lead → status `lost` without `lost_reason` (P-03) |
| `lost_reason_invalid` | 422 | `lost_reason` outside the canonical list (P-03) |
| `lead_stage_changed_concurrent` | 409 | `expected_updated_at` doesn't hit — optimistic drag lock (P-08) |
| `stage_pipeline_mismatch` | 422 | The stage informed is not in the target pipeline |
| `pipeline_unchanged` | 422 | pipeline change requested for the pipeline the business is already in — the path is `/move` |
| `lead_not_open` | 422 | Change of pipeline requested for business already closed |
| `stage_destino_terminal` | 422 | The destination stage of the exchange is gain/loss — the clone would be born closed |
| `pipeline_without_initial_stage` | 422 | Destination pipeline without open stage to receive business |
| `pipeline_no_lost_stage` | 422 | Source pipeline without loss step to close the deal (mirror: `pipeline_no_won_stage` on `/win`) |
| `pipeline_not_found` | 404 | Target pipeline does not exist in this organization |
| `phone_must_be_e164` | 422 | Telephone number not in `+\d{8,15}` format |
| `merge_irreversible` | 405 | Attempt to unmerge contacts (Sub-PRD 02 §3.4) |
| `internal_error` | 500 | Catch-all, always logged into Sentry |

> **Canonical note (RECONCILIATION-LOG)**: the only authorized form for "no valid credential" is `auth_required` (401). Synonyms like `unauthenticated` or `not_authenticated` that may appear in previous specs are informal — always use `auth_required`.

### 7.6 Request ID propagation

Every request enters (or wins) `X-Request-Id`:

```ts
// middleware.ts
export function middleware(req: NextRequest) {
  const requestId = req.headers.get('x-request-id') ?? crypto.randomUUID();
  const res = NextResponse.next();
  res.headers.set('x-request-id', requestId);
  // injeta em AsyncLocalStorage pra ficar acessível em handlers/audit
  requestContext.enterWith({ requestId });
  return res;
}
```

Audit log persists `request_id`; customer can quote in support ticket → DBA correlates in <1 minute.

---

## 8. LGPD endpoints

### 8.1 `POST /api/v1/lgpd/data-request`

**Payload**:

```json
{
  "subject": {
    "contact_id": "11111111-...",
    "_or_email": "cliente@example.com",
    "_or_phone": "+5511999999999",
    "_or_cpf": "123.456.789-00"
  },
  "delivery": {
    "method": "email",
    "address": "cliente@example.com"
  },
  "reason": "data_subject_request",
  "external_reference": "nuvemshop_webhook_xyz"
}
```

**Response (synchronous, triggers async worker)**:

```json
{
  "data": {
    "request_id": "req_22222222-...",
    "status": "queued",
    "sla_due_at": "2026-05-05T17:00:00-03:00"
  },
  "meta": { "request_id": "..." }
}
```

**Worker async** (Inngest / pg_boss):

```ts
// workers/lgpd-data-request.ts
export const handler = async (job: { request_id: string }) => {
  const req = await db.from('lgpd_requests').select('*').eq('id', job.request_id).single();

  // 1. Resolve contact
  const contact = await resolveContact(req.subject);

  // 2. Coleta dados de TODAS tabelas tenant-aware (lista canônica abaixo)
  const data = {
    contact: contact,
    conversations: await db.select().from('conversations').eq('contact_id', contact.id),
    messages: await db.select().from('messages').in('conversation_id', conversationIds),
    activities: await db.select().from('crm_lead_activities').filter(...),
    leads: await db.select().from('crm_leads').filter(...),
    orders: await db.select().from('orders').eq('contact_id', contact.id),
    consents: contact.consent,
    audit_log: await db.select().from('api_audit_log').eq('resource_id', contact.id),
  };

  // 3. Gera JSON estruturado
  const json = JSON.stringify(data, null, 2);
  const jsonUrl = await uploadToStorage(`lgpd-exports/${req.id}/data.json`, json);

  // 4. Gera PDF assinado (puppeteer / react-pdf)
  const pdf = await renderLgpdPdf(data);
  const pdfUrl = await uploadToStorage(`lgpd-exports/${req.id}/report.pdf`, pdf);

  // 5. Entrega
  await sendEmailWithSignedUrls(req.delivery.address, [jsonUrl, pdfUrl]);

  // 6. Audit
  await audit({
    action: 'lgpd.export_delivered',
    organizationId: req.organization_id,
    resourceType: 'contact',
    resourceId: contact.id,
    metadata: { request_id: req.id, delivery: req.delivery.method },
  });
};
```

### 8.2 `POST /api/v1/lgpd/redact`

**Payload**:

```json
{
  "subject": { "contact_id": "11111111-..." },
  "mode": "anonymize",
  "reason": "data_subject_request",
  "approved_by": "user_id_admin",
  "external_reference": "nuvemshop_redact_xyz"
}
```

**Cascade SQL** (executed in transaction by the worker):

```sql
-- Nota: roda como service_role com `bypassed_rls=true` no audit
begin;

-- 1. Anonimiza o contact (L-04: irreversível)
update public.contacts
set
  full_name      = 'Cliente Anonimizado #' || substr(id::text, 1, 8),
  email          = null,
  phone_number   = null,
  cpf_encrypted  = null,
  is_anonymized  = true,
  anonymized_at  = now(),
  consent        = '{}'::jsonb,
  metadata       = jsonb_build_object('anonymization_request_id', :req_id)
where id = :contact_id and organization_id = :org_id;

-- 2. Conversations: preserva timeline, mas remove dados pessoais em metadata
update public.conversations
set metadata = metadata - 'contact_full_name' - 'contact_phone'
where contact_id = :contact_id;

-- 3. Messages: remove mídia do storage (em worker separado), limpa campos sensíveis
update public.messages
set
  body_text    = case
                   when type='text' then '[mensagem anonimizada]'
                   else body_text
                 end,
  media_url    = null,
  media_thumb  = null,
  metadata     = metadata - 'sender_name' - 'sender_phone'
where conversation_id in (
  select id from public.conversations where contact_id = :contact_id
);

-- 4. Activities: preserva timestamp/type/lead linkage; limpa metadata sensível
update public.crm_lead_activities
set metadata = metadata - 'contact_full_name' - 'contact_phone' - 'contact_email' - 'cpf'
where lead_id in (
  select id from public.crm_leads where contact_id = :contact_id
);

-- 5. Audit final (NÃO toca em api_audit_log — é append-only)
insert into public.api_audit_log (organization_id, action, resource_type, resource_id, actor_user_id, metadata)
values (:org_id, 'lgpd.redact_executed', 'contact', :contact_id, :approved_by,
        jsonb_build_object(
          'mode','anonymize',
          'cascaded_to', jsonb_build_object(
            'conversations', :conv_count,
            'messages', :msg_count,
            'activities', :act_count
          ),
          'request_id', :req_id
        ));

commit;
```

**Post-transaction worker**:
- Deletes media files from the Storage bucket (loop over old `media_url`)
- Mark request as `done`

### 8.3 Layout do export (JSON + PDF)

**JSON** (canonical structure):

```json
{
  "export_metadata": {
    "request_id": "req_22222222-...",
    "generated_at": "2026-05-02T14:30:00-03:00",
    "data_subject": {
      "contact_id": "11111111-...",
      "matched_by": "email"
    },
    "tenant": {
      "id": "...",
      "legal_name": "Loja Exemplo LTDA",
      "cnpj": "12.345.678/0001-90"
    },
    "scope": [
      "contacts","conversations","messages","activities","leads","orders","consents","audit_log"
    ],
    "lgpd_basis": "Art. 18, II — confirmação de tratamento e acesso aos dados"
  },
  "contact": { /* registro completo */ },
  "consents": [ /* histórico */ ],
  "conversations": [ /* com mensagens nested */ ],
  "leads_and_orders": [ /* ... */ ],
  "audit_log_extract": [ /* eventos onde resource_id == contact_id */ ]
}
```

**PDF** (gerado via `@react-pdf/renderer`):
- Cover: tenant name, CNPJ, DPO email, request_id, date
- Executive summary: count by category
- Sections: personal data, consents, conversation history (summary + 100 most recent messages), requests, audit log
- Signed footer: PDF hash SHA256 + signed public URL (verifiable)

---

## 9. Administrative creation and first access

### 9.1 Port and transaction

The current port is Administration → Manage Organizations. It appears to a person with platform authority `full` even when there is only one organization. The creation request requires authentication, validated payload, settled MFA debt and an idempotent key UUID.

`fn_create_tenant_with_owner` records, in a single transaction, the organization, the `admin` accepted link of the creating actor and a receipt of protected origin. The key is isolated by actor and endpoint, binds the order hash, and expires in 24 hours. Repeating the same request retrieves the same organization and invitation identifier; changing the payload under the same key fails in conflict. Replay does not re-audit creation or claim that a previous email was delivered.

### 9.2 Invitation and acceptance

If the person responsible is different from the creating actor, `issueInvite` issues the invitation only after the commit. The result always shows copyable link and validity, in addition to the actual status of the email attempt. Without `RESEND_API_KEY`, or if the sending fails, the organization remains created and the administrator delivers the link manually; there is no dummy delivery message.

The token signs invitation, organization, role, issuer, instant and `interface_settings`. The acceptance is serialized by `fn_accept_team_invite`: creates or reactivates the link and applies the signed interface; replay of already active link returns `changed=false` before changing role or preference. A revoked bond requires an invitation issued after the revocation. After acceptance, the invited organization becomes active in the cookie.

Organization creation, invitation and exchange do not promise pipeline seeds, OAuth or WhatsApp connection. These streams maintain their own contracts. The exchange interface validates accepted and unrevoked membership, active organization and outstanding MFA, audits source/destination, and uses full document navigation to establish the new cache boundary.

### 9.3 Seed trigger (T-06)

```sql
create or replace function public.fn_seed_default_pipeline_for_org()
returns trigger language plpgsql
security definer
set search_path = public
as $$
declare
  v_pipeline_id uuid;
begin
  insert into public.crm_pipelines (organization_id, name, vocabulary, settings)
  values (new.id, 'Pedidos',
          jsonb_build_object('lead','Cliente','deal','Pedido','won','Pago','lost','Cancelado'),
          '{}'::jsonb)
  returning id into v_pipeline_id;

  insert into public.crm_stages (organization_id, pipeline_id, name, position, is_won, is_lost)
  values
    (new.id, v_pipeline_id, 'Carrinho abandonado', 1, false, false),
    (new.id, v_pipeline_id, 'Aguardando pagamento', 2, false, false),
    (new.id, v_pipeline_id, 'Pago', 3, false, false),
    (new.id, v_pipeline_id, 'Em separação', 4, false, false),
    (new.id, v_pipeline_id, 'Enviado', 5, false, false),
    (new.id, v_pipeline_id, 'Entregue', 6, true, false),
    (new.id, v_pipeline_id, 'Pós-venda', 7, false, false);

  return new;
end $$;

create trigger trg_seed_pipeline_after_org_insert
  after insert on public.organizations
  for each row execute function public.fn_seed_default_pipeline_for_org();
```

> Note: Spec 04 (Pipeline) will go deeper into `crm_pipelines`/`crm_stages`. This spec only guarantees the seed and reference.

---

## 10. Health check `/api/v1/health`

```ts
// app/api/v1/health/route.ts
export async function GET() {
  const checks = await Promise.allSettled([
    pingSupabase(),
    pingRedis(),
    pingWaha(),
  ]);

  const status = checks.every(c => c.status === 'fulfilled' && c.value.ok)
    ? 'ok'
    : 'degraded';

  return Response.json({
    data: {
      status,
      version: process.env.APP_VERSION ?? 'dev',
      timestamp: new Date().toISOString(),
      dependencies: {
        supabase:  detail(checks[0]),
        redis:     detail(checks[1]),
        waha:      detail(checks[2]),
      },
    },
  }, {
    status: status === 'ok' ? 200 : 503,
    headers: { 'Cache-Control': 'no-store' },
  });
}
```

**No auth** (T-03 exception). No RLS dependency. UptimeRobot + Sentry Cron monitor.

---

## 11. Observability hooks

### 11.1 Sentry

```ts
// instrumentation.ts (Next.js)
import * as Sentry from '@sentry/nextjs';

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  tracesSampleRate: 0.1,
  beforeSend(event) {
    // Sanitiza headers/cookies/body
    if (event.request?.headers) {
      delete event.request.headers['authorization'];
      delete event.request.headers['cookie'];
      delete event.request.headers['x-api-key'];
    }
    if (event.request?.data && typeof event.request.data === 'string') {
      event.request.data = event.request.data
        .replace(/"password"\s*:\s*"[^"]+"/g, '"password":"[REDACTED]"')
        .replace(/\d{3}\.?\d{3}\.?\d{3}-?\d{2}/g, '***.***.***-**'); // L-08
    }
    return event;
  },
});
```

### 11.2 Structured logs

```ts
// lib/logger.ts
import pino from 'pino';

export const log = pino({
  level: process.env.LOG_LEVEL ?? 'info',
  base: { service: 'deskcomm-api', env: process.env.NODE_ENV },
  redact: {
    paths: ['*.password','*.token','*.api_key','*.cookie','*.cpf','req.headers.authorization'],
    censor: '[REDACTED]',
  },
});

// Toda log carrega organization_id (T-08)
export function logWithCtx(orgId: string, requestId: string) {
  return log.child({ organization_id: orgId, request_id: requestId });
}
```

### 11.3 Custom metrics

Issued via OpenTelemetry → the installation collector (Grafana Cloud, Sentry or equivalent):

| Metric | Type | Tags |
|---|---|---|
| `api.request.count` | counter | route, status, org_id |
| `api.request.duration_ms` | histogram | route, status, org_id |
| `auth.login.count` | counter | result, mfa, org_id |
| `audit.write.lag_ms` | histogram | action |
| `rls.bypassed.count` | counter | reason, org_id |
| `lgpd.export.duration_s` | histogram | scope_size, org_id |
| `rate_limit.exceeded.count` | counter | org_id |
| `idempotency.replay.count` | counter | endpoint |

---

## 12. Validation plan (minimum E2E testing)

The spec is considered **implemented** when all the tests below pass the CI.

### 12.1 RLS (cross-tenant isolation) tests

```ts
// tests/rls/isolation.test.ts
describe('RLS — Tenant isolation (T-01)', () => {
  let orgA: string, orgB: string, userA: string, userB: string;

  beforeAll(async () => {
    orgA = await createTenant({ slug: 'org-a' });
    orgB = await createTenant({ slug: 'org-b' });
    userA = await createUser({ email: 'a@test.com', orgs: [{ id: orgA, role: 'admin' }] });
    userB = await createUser({ email: 'b@test.com', orgs: [{ id: orgB, role: 'admin' }] });
  });

  it('user A não consegue ler organizations do user B', async () => {
    const sb = clientAs(userA);
    const { data } = await sb.from('organizations').select('*').eq('id', orgB);
    expect(data).toEqual([]);
  });

  it('user A não consegue listar api_tokens do user B', async () => {
    await createToken(orgB, { name: 'B token' });
    const sb = clientAs(userA);
    const { data } = await sb.from('api_tokens').select('*');
    expect(data?.every(t => t.organization_id === orgA)).toBe(true);
  });

  it('user A não consegue ler user_organizations do user B', async () => {
    const sb = clientAs(userA);
    const { data } = await sb.from('user_organizations').select('*').eq('user_id', userB);
    expect(data).toEqual([]);
  });

  it('platform admin lê tudo', async () => {
    const padmin = await createPlatformAdmin();
    const sb = clientAs(padmin);
    const { data } = await sb.from('organizations').select('*');
    expect(data!.length).toBeGreaterThanOrEqual(2);
  });
});
```

### 12.2 Auth flow tests

- Login with valid email+password → 200 + cookie set
- Login with wrong password → 401 `invalid_credentials`
- Admin login without MFA → 403 `mfa_enrollment_required`
- Admin login with MFA rolled up and valid code → 200
- Admin login with MFA + wrong code → 401 `mfa_invalid`
- Recovery code used once → ok; use again → 401
- Bearer token revogado → 401 `token_revoked`
- API key em query string → 400 `auth_in_query_forbidden`

### 12.3 RBAC Tests

- Viewer cria lead → 403 `forbidden_role`
- Agent edits lead that is not yours → 403
- Manager deleta lead → 200 + audit `lead.deleted`
- Admin cria api_token → 200 + audit `token.created`
- Manager attempts to create api_token → 403

### 12.4 Audit log tests

- Every POST/PATCH/DELETE mutation produces 1 entry in ≤500ms p99
- Attempted UPDATE on `api_audit_log` via API → 405
- DELETE attempt → 405
- Audit log filterable by (actor, action, resource, date_range)

### 12.5 Cursor paging tests

- Valid cursor → next page
- Cursor with a modified signature → 400 `cursor_invalid_signature`
- Cursor from another tenant → 400 `cursor_tenant_mismatch`
- Cursor malformado → 400 `cursor_malformed`

### 12.6 Idempotency tests

- POST `/leads` 2x with the same `Idempotency-Key` + same body → 1 lead created, 2 identical responses
- POST 2x with same key + different body → 409 `idempotency_conflict`
- POST after 24h with the same key → 2 leads created (key expired)

### 12.7 Rate limit tests

- 100 RPS in one tenant → everyone passes
- 101st request in the same second → 429 `rate_limited` + `Retry-After`
- Headers `X-RateLimit-*` present in every response

### 12.8 LGPD Tests

- `data-request` enfileira job, gera JSON+PDF em <60s (mock)
- `redact` aplica cascade em `contacts`, `conversations`, `messages`, `activities`
- Attempt to update contact `is_anonymized=true` → 403 `lgpd_anonymization_irreversible`
- Audit records `lgpd.redact_executed` with `cascaded_to.{conversations,messages,activities}`

### 12.9 Onboarding tests

- CLI creates tenant + default pipeline in <5s
- Pipeline has 7 stages in the correct order
- Admin invitation expires in 24h
- CNPJ duplicate → 409 `tenant_already_exists`

### 12.10 Health check

- `/api/v1/health` returns 200 when all dependencies OK
- Returns 503 when a dependency drops (mock)
- Does not require authentication

---

## 13. Migrations sequence

Application order at Supabase. Each migration in a numbered file:

| # | Archive | Content |
|---|---|---|
| 0001 | `0001_extensions.sql` | `pgcrypto`, `uuid-ossp`, `citext` |
| 0002 | `0002_helpers.sql` | `fn_touch_updated_at`, `fn_user_org_ids` (placeholder), `fn_is_platform_admin` (placeholder) |
| 0003 | `0003_organizations.sql` | Tabela `organizations` + indexes + trigger touch |
| 0004 | `0004_user_organizations.sql` | Tabela + indexes + trigger touch |
| 0005 | `0005_platform_admins.sql` | Table + comment T-04 |
| 0006 | `0006_helpers_v2.sql` | Reescreve `fn_user_org_ids`, `fn_is_platform_admin`, adiciona `fn_user_role_in_org`, `fn_role_at_least` |
| 0007 | `0007_api_tokens.sql` | Tabela + indexes |
| 0008 | `0008_api_audit_log.sql` | Tabela + indexes + REVOKE update/delete |
| 0009 | `0009_user_recovery_codes.sql` | Tabela MFA recovery |
| 0010 | `0010_idempotency_keys.sql` | Tabela idempotency |
| 0011 | `0011_lgpd_requests.sql` | data_requests/redacts tracking table |
| 0012 | `0012_enable_rls.sql` | `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` on everything |
| 0013 | `0013_rls_policies_organizations.sql` | §3.5 Policies (orgs) |
| 0014 | `0014_rls_policies_user_orgs.sql` | user_organizations Policies |
| 0015 | `0015_rls_policies_api_tokens.sql` | api_tokens Policies |
| 0016 | `0016_rls_policies_audit_log.sql` | Audit append-only policies |
| 0017 | `0017_rls_policies_platform_admins.sql` | Policy self-only |
| 0018 | `0018_seed_pipeline_trigger.sql` | `fn_seed_default_pipeline_for_org` + trigger (T-06) — **depends on crm_* tables from Spec 02/04 — put behind feature flag if Spec 02 not yet migrated** |
| 0019 | `0019_jwt_custom_claims.sql` | `fn_jwt_custom_claims` + Auth Hook config |

**Post-migration verification**:

```sql
-- 1. Toda tabela tenant-aware tem RLS
select tablename from pg_tables
where schemaname = 'public'
  and tablename in ('organizations','user_organizations','api_tokens','api_audit_log','platform_admins')
  and rowsecurity = false;
-- esperado: 0 linhas

-- 2. api_audit_log NÃO aceita UPDATE/DELETE
select has_table_privilege('authenticated', 'public.api_audit_log', 'UPDATE');
-- esperado: false
select has_table_privilege('authenticated', 'public.api_audit_log', 'DELETE');
-- esperado: false

-- 3. fn_user_org_ids retorna conjunto vazio sem auth.uid()
select count(*) from public.fn_user_org_ids();
-- esperado: 0
```

---

## 14. Appendix A — Environment Variables

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Cron / internal
INTERNAL_SECRET=                # diferente do service_role key

# Redis
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

# Observability
SENTRY_DSN=
LOG_LEVEL=info
APP_VERSION=

# Crypto
CURSOR_SIGNING_KEY=             # 32+ bytes random
CPF_ENCRYPTION_KEY=             # rotação trimestral (L-07)

# Mail (LGPD export delivery)
RESEND_API_KEY=

# Auth
AUTH_COOKIE_DOMAIN=.deskcomm.com
```

## 15. Appendix B — Cross-references

- **PRD-Mestre**: `docs/prd/00-prd-master.md`
- **Sub-PRD 01**: `docs/prd/01-prd-platform-base.md`
- **Reference synthesis**: `docs/research/reference-synthesis.md`
- **Regras aplicadas**: T-01 a T-08, L-04, L-06, L-07, L-08, L-10, B-04 (em `docs/business-rules/00-business-rules-catalog.md`)
- **Dependent Specs** (will consume helpers and templates from here): Spec 02 (Customer 360), Spec 03 (WhatsApp), Spec 04 (Pipeline), Spec 05 (IA), Spec 06 (Nuvemshop)
