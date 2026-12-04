---
type: threat-model
project: DeskcommCRM
status: draft
last_updated: 2026-07-29
generated_by: auditoria documental (Claude Code) — leitura de rotas, guards, proxy.ts e lib/env.ts
confidence: medium-high (surface and guards are CONFIRMED by code inspection; exploitability is INFERRED — nothing was tested against a live instance)
audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-27)
---

# Threat model — DeskcommCRM self-host

Complements [`SECURITY.md`](../SECURITY.md), which is *reporting* policy. This document is
the inventory of the **real attack surface**: what is exposed when someone climbs the
DeskcommCRM on a VPS with public IP.

**Deployment model that changes everything:** the product is open-source self-host. The attacker
has the **complete source code** — knows every route, every env var name, every fallback.
Security through obscurity is worth zero here. And the operator is typically an SME without a team
security: an insecure default will not be corrected by it.

**Nothing here has been explored.** No attacks were performed, no instances were touched.
These are code reading conclusions.

---

## 1. Exposed surface without session

`lib/auth/public-paths.ts` defines what passes without auth check in `proxy.ts`
(Next 16 middleware). CONFIRMED:

| Path | Own guard inside the route | Rate limit |
|---|---|---|
| `/`, `/login`, `/signup`, `/auth/confirm` | Supabase Auth | ❌ |
| `/team/accept-invite/:token` | HMAC-SHA256 + `timingSafeEqual` (`lib/auth/invite-token.ts`) | ❌ |
| `/api/v1/health` | none (by design) | ❌ |
| `/api/v1/webhooks/waha/:token` | HMAC-SHA512 + `timingSafeEqual` (`lib/waha/ingest.ts`) | ❌ |
| `/api/v1/webhooks/waha` (global, no token) | internal network only: request with edge proxy mark receives 404 (`chegouPelaBorda`, `lib/http/ip-do-cliente.ts` — header rule, valid on kit proxies: Caddy, Traefik, Nginx Proxy Manager, Cloudflare tunnel); then the same HMAC. With the app port published directly, the layer that counts is the sender's signature (`/admin/sistema`) | ❌ |
| `/api/v1/webhooks/in/:token` | path token + optional signature | ✅ 60/min per token |
| `/api/v1/webhooks/nuvemshop/*` | HMAC | ❌ |
| `/api/v1/webhooks/cobranca/:provedor` | Stripe: `Stripe-Signature` (HMAC with time). Asaas: static token at `asaas-access-token` (sha256 + `timingSafeEqual`); the body is just a pointer and the decision comes from re-reading. Leaked token: the owner generates another one in Admin › Billing › Connection, "Test and connect" again | ✅ 120 refusals/min per IP; Asaas, valid warnings with no company identified (unknown client or failed read) 120/min per provider, global key (above, 200 no write) |
| `/api/v1/cron/*` (9 routes) | `Bearer INTERNAL_CRON_SECRET\|INTERNAL_SECRET`, **fail-closed** | ❌ |
| `/api/mcp` | `Bearer tok_...` validated against `api_tokens` (hash SHA256) | ❌ |
| `/api/v1/mcp-oauth/iniciar/:state` and `/api/v1/mcp-oauth/callback/:servidor` (OAuth by contact, 9095) | o `state` of `mcp_oauth_pedidos`: 256 bits, single use (consumed by conditional UPDATE BEFORE changing the `code`), 10 min, tied to organization, server, contact and conversation; `code` only becomes a token with the encrypted `code_verifier` of that line (PKCE S256). The return address is one per server and must be that of the request; `iss` (RFC 9207), when it comes, must be its sender. None of the URL chooses tenant | ✅ 30/min per IP |
| `/403`, `/404`, `/500`, `/503`, `/admin/forbidden` | — | ❌ |

**Read:** authentication of each surface is well built — HMAC with
`timingSafeEqual` in 6 different modules, crons fail-closed, bearer only via header
(never query string), token plaintext never persisted. The problem **isn't the guard;
is the absence of an attempt limit in front of him.**

### 1.1 The edge proxy is also a surface (and the tunnel an outsourced edge)

In the standard stack, `Caddyfile` responds **403** to `/api/v1/webhooks/waha` — the webhook
global, without token in the URL — before reaching the app. The `docker-compose.traefik.yml`
reproduces this blockage; `docker-compose.npm.yml` leaves the routing to the control panel
NPM, and there the blocking is the responsibility of the operator.

The `docker-compose.cloudflared.yml` (installation behind NAT, `REVERSE_PROXY=cloudflared`)
**there is no way to impose 403 through compose**: routing is managed remotely, in
Cloudflare panel. The one who refuses is the app itself: the global route responds 404 to what
arrives with edge proxy mark, and the tunnel marks with `cf-connecting-ip` (see the
route in the table above). The sender's signature is optional and turned off at the factory
(`/admin/sistema`); a WAF rule in the dashboard is an extra, optional layer.

Other than that, the tunnel **reduces** the classic surface: it does not publish any entrance door
(no 80/443 listening), then port scanning and the `network_mode: host` that this
document assumes as premise do not exist in this mode. The tunnel token is a security credential
output; leaking it allows you to publish routes in the account tunnel, which is why it never appears in
log nor in query string.

---

## 2. Risks in order of exploration

### T1 — Brute force and enumeration at no cost 🔴 CONFIRMED (absence), INFERRED (impact)

> ## ⚠️ ADDRESSED AFTER THIS AUDIT — re-read before acting on T1
>
> This document has been audited against `789dfa6` (2026-07-27), and the front matter says so. O
> body, however, speaks in the **present** — and a reader decides for the body. Measured on 2026-08-14 in
> `main`:
>
> - **`lib/auth/rate-limit.ts` exists** and was written to close exactly this risk: the
>  header mentions the issue #64 and names login, signup, password recovery and invitation acceptance.
> - It is used in the **four** points that the text below says are discovered:
>  `app/actions/auth/signInWithPassword.ts`, `signUp.ts`, `requestPasswordReset.ts` and
>  `app/team/accept-invite/[token]/page.tsx`.
> - Limits in effect (`AUTH_LIMITS`): `login` 5 per identifier / 300 s, `signup` 20 per IP /
>  3600 s, `reset` 30 IP and 3 id / 3600 s, `invite_accept` 60 per IP / 3600 s.
> - **The sub-statement "there is no lockout on account" survives the letter and dies in spirit.**
>  probe that the text uses (`grep lockout|failed_attempts`) returns **zero** — even today. But
>  `rate-limit.ts:158/165` account login failure **by account**, on key
>  `auth:login_fail:id:<hash>`. The probe is blind to the mechanism that exists, and is the most
>  clean this document of why the absence of a probe is not the absence of defense.
>
> **The verdict 🔴 was NOT downgraded here, on purpose.** Downgrading security risk asks
> reauditing with testing against a live instance, which is what `confidence` itself does
> front-matter says there never was. What this note does is correct the **facts** and mark T1
> as a re-audit should be done — not to decide for it.

`checkRateLimit` exists (`lib/ai/dispatcher/rate-limit.ts`) and is called at multiple points
`app/` and `lib/`, the `/api/v1/webhooks/in/:token` webhook between them. Recount, don't quote: `grep -rln 'checkRateLimit(' app lib --include='*.ts' | grep -v '\.test\.'`.

There is **no** attempt limit on:

- **`/login`** — and there is no lockout per account: `grep` by `lockout` / `failed_attempts`
  returns nothing. Weak operator password is attackable at network speed.
- **`/signup`** — mass organization creation; on a multi-tenant self-host this is
  resource exhaustion (and AI quota, if the keys are from the instance).
- **`/team/accept-invite/:token`** — HMAC is strong, but without limit the attacker can
  probe indefinitely and at no cost, and without generating an alert signal.
- **The 9 crons** — the secret is strong and the comparison is in time
  constant, but nothing limits the volume of attempts.
- **`/api/mcp`** — bearer token enumeration.

**Recommended mitigation:** apply `checkRateLimit` by prefix to `proxy.ts` (one pass
covers the entire public surface at once) + limit per identifier on auth routes
(by email at login, not just by IP — rotating IP is trivial). Low cost, the infrastructure already exists.

### T2 — Rate limit in-memory fallback overrides the existing limit 🟠 CONFIRMED

`lib/ai/dispatcher/rate-limit.ts:23` — without `UPSTASH_REDIS_REST_URL`/`_TOKEN` the counter drops
to a `Map` in process memory. Consequences:

- It is the **normal state of a first deployment** (Upstash is an external service; `lib/env.ts:69`
  treats both vars as optional in dev and mandatory only in production).
- Multi-instance or multi-worker ⇒ limit per process, not per tenant.
- The only signal is a `logger.warn` once per process. An SME operator will not see it.

The kit's production stack includes `serverless-redis-http` + Redis local (seen in
`docker-compose.prod.yml`), which resolves — **TO BE CONFIRMED** if `install.sh` guarantees that
These two vars are populated throughout the installation.

### T3 — 89 handlers with service role, without write gate 🟠 CONFIRMED (count)

`createAdminClient` (service role, **bypasses RLS**) is imported on **89 of 169** route
`app/api/**` handlers (of which 166 are under `/api/v1/`). The rule of doctrine —
"filtre `organization_id` manualmente, resolvido de fonte
reliable, never from the body" — is applied by human review. There is no lint rule or test that
fail when a *new* handler forgets the filter.

This is the **worst product failure mode**: cross-tenant leakage. Two real mitigations
exist: the samples I read (`admin/tenants`, `webhooks/in/:token`, `team/:user_id`) follow the
default correctly, and the **56 invariant files in `tests/invariants/` run on CI**
(job `invariants` → `pnpm test:db`), cobrindo isolamento cross-tenant de verdade. O
guardrail exists **and is on** — I downgraded it from 🔴 to 🟠 for that reason.

**Residual gap:** invariants prove that covered paths isolate; do not prevent
a new handler is born without a filter and without a corresponding invariant.

**Recommended mitigation:** ESLint custom rule (or test that scans diff) that fails
when a file imports `lib/supabase/admin` without referencing `organization_id`. Cheap,
deterministic, and transforms discipline into gate.

### T4 — Invitation secret with known fallback 🟠 CONFIRMED in code, mitigated in practice

`lib/auth/invite-token.ts:16`:

```
INVITE_TOKEN_SECRET → INTERNAL_SECRET → "dev-fallback"
```

If the chain reaches `"dev-fallback"`, anyone with the public repo forges a token
valid invitation — payload includes `organization_id` and `role`, i.e.: **admin on any
org**.

**Existing mitigation:** `INTERNAL_SECRET` is `required()` in `lib/env.ts:47`, which in
`NODE_ENV=production` **drops boot** if empty. So in a production instance
that went up, the fallback is unreachable (INFERRED — depends on the self-host running with
`NODE_ENV=production`, which is as expected with `next start`).

**Residual:** (a) in dev the validation is loosened and the var becomes `""` — and the empty string is falsy,
then it falls to `"dev-fallback"`; (b) `invite-token.ts` reads `process.env` **raw**, bypassing
the Zod, then, does not inherit any guarantee; (c) `INVITE_TOKEN_SECRET` does not exist in
`lib/env.ts` nor in `.env.example`, only in epic docs.
It is already tracked by the project as risk **M4** at `docs/testing/user-journey-map.md` —
credit where it is due.

**Recommended mitigation:** eliminate the literal. Fail high (`throw`) when no secret
exists, rather than degrading to a public value.

### T5 — Secrets missing from `.env.example` 🟠 CONFIRMED

`IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET`, `LGPD_SIGNING_KEY` are in
`lib/env.ts` and **not** in the template. The operator does not know that he needs to generate them.

As they are `required()` (mandatory only in production), the most likely effect is boot failure
with clear message — which is safe behavior. The real risk is indirect: installation
frustrated, operator pasting a weak value ("123456") only for the app to go up, or reusing
the same value for all.

### T6 — SSRF in outgoing webhook 🟢 MITIGATED — CONFIRMED

`lib/automation/outbound-url.ts` + `outbound-url.test.ts` + `lib/automation/actions/call-webhook.ts`
implement exit URL guard, and there is dedicated E2E
(`tests/e2e/vps-webhook-outbound-ssrf.spec.ts`). It's the best defense in the repo.

**Caveat:** this E2E **does not run on CI** — and is the only automated guard test.
`outbound-url.test.ts` is unitary and runs, which covers the decision logic; what doesn't run is the
proof that the real egress is barred end to end. A regression in integration passes.

**Second server egress (declarative extensions branch):** `lib/extensions/download.ts`
downloads the package from a catalog source that the installation owner has admitted. Own custody, not the
webhook: only HTTPS, no redirect, no cookie or credentials, DNS resolved once and the address
tied to connection (no rebinding window), special addresses IPv4/IPv6 refused, ceiling
bytes counted in the read body and total time of 15 s. The HTTP exception in loopback
(`EXTENSIONS_LOCAL_CATALOG_ORIGIN`) is only valid with the app also in loopback. To see what runs:
`pnpm exec vitest run lib/extensions/download.test.ts lib/extensions/download-rebinding.test.ts`.
**Same caveat:** the actual HTTPS path (SNI, certificate, tied lookup) is not
exercised by no gate — tests use local HTTP and a lookup double.

### T7 — No secret scan in git history 🟡 CONFIRMED

No gitleaks/trufflehog in CI, no pre-commit hook (`.husky` and `.pre-commit-config.yaml`
absent). `.gitignore` covers `.env*` correctly, and that's the only layer.

Specific aggravating factor of this repo: visual QA doctrine **encourages committing evidence
visual**, and there are **116 PNGs tracked** (85 in `evidence/` counting subfolders, 18 in
`docs/evidence/`, 13 in `loop/checkpoints/evidence/`). Screenshot of authenticated screen may contain telephone number, name of
client or token in URL — and several pieces of evidence are explicitly described in HANDOFFs as
taken from **real account and conversation by WhatsApp**. In a public repo, it is irreversible.

It is not an argument against the doctrine of visual evidence, which is good. It's an argument for a step
of PII review before commit — and `gitleaks` doesn't catch this, because it doesn't read the image.

### T8 — Where the audit is blind ⚪ UNIDENTIFIED

Not evaluated due to lack of execution/instance:

- If RLS policies **really** isolate (the invariants exist to prove it; they haven't been run).
- WAHA container posture — `docker-compose.prod.yml` comments "Core by default, dashboard
off", but port and network exposure were not checked against live instance.
- Caddy Config (`Caddyfile`) — TLS, security headers, HSTS.
- Se `next.config.ts` define CSP / security headers.
- Storage: whether the bucket `whatsapp-media` is actually private and whether the signatures expire
URLs is suitable.
- Storage, and this is MEASURED and DECLARED rather than "not measured": `brand-logos` (migration
  0158) is the **only public bucket** in the repository — all others are born
`public = false` (including `catalog-photos`, from the catalog photos, migration 0390), and
the one who counts is `tests/invariants/marca-logo.test.ts`, who disapproves a second public bucket. The exception exists because the logo is rendered on `<img>` of the screen.
**login**, served to those who do not have a session, and signed URL **wins**: the brand of the installation
it would disappear from the facade alone on the due date. What contains it, and what
  `tests/invariants/marca-logo.test.ts` fails when it no longer holds: an **exclusive** bucket
logo (no conversation, export or knowledge base lives in it, so "public" doesn't
leaks customer history), **zero policy** in `storage.objects` citing the bucket
(`public = true` opens READING via endpoint `/object/public/...`; INSERT and DELETE
continue only at `service_role`), **non-enumerable** path (`<prefixo>/<uuid v4>.<ext>`)
and a ceiling of 512 KB. What goes in is decided by the **bytes** (`lib/branding/logo-arquivo.ts`),
never by `Content-Type` — `allowed_mime_types` of the bucket and `file.type` on the route read the
same string that whoever goes up chooses. **SVG is banned**: this repo does not define CSP (see item
above about `next.config.ts`), and SVG navigated directly from the image address executes script.
What is NOT covered: An uploaded logo is **public forever until changed** — who
mistakenly uploading confidential art needs to be removed from the screen, and the old URL leaves
to exist together with the file (the route deletes the previous one in the exchange).
- Scope of the service role key at Supabase and key rotation.
- Effectiveness of Sentry's `beforeSend` against real PII.

---

## 3. Priority summary

| # | Risco | Sev | Custo do fix |
|---|---|---|---|
| T1 | No rate limit on login/signup/convite/crons/MCP | 🔴 | bass — infra already exists |
| T2 | Rate limit silently degrades for memory | 🟠 | bass |
| T3 | Service role without writing gate for new handler | 🟠 | medium (lint rule) — invariants already cover in CI |
| T4 | `"dev-fallback"` as invitation secret | 🟠 | trivial |
| T5 | 3 secrets outside `.env.example` | 🟠 | trivial |
| T7 | No secret scan in CI + 116 PNGs of evidence without PII review | 🟡 | bass |
| T6 | SSRF Guard exists; the E2E that proves it does not run on the CI | 🟢 | bass |

## 4.5 External database — ready-made recipes (Spec 25, R1)

New surface, all behind session + `requireRole("admin")` + `requireSupportWrite()`:

| Path | Save | Rate limit | What exposes |
|------|-------|------------|-------------|
| `PUT /api/v1/external-db/connections/:id/recipes` | admin + requireSupportWrite | `external-db:write` (30/60s) | record revenue instances (audit: counts only) |
| `POST /api/v1/external-db/connections/:id/recipes/preview` | admin + requireSupportWrite | `external-db:write` (30/60s) | run an instance, returns rows (audit: counts only) |
| `crm_consultar_receita` (tool MCP) | agent, `modulo: "banco_externo"` | shift token ceiling | list/run instances; organization **always from `ctx`** |

Controles: the column `receitas` is OUTSIDE the view `external_db_connections_safe` (only `receitas_count` is exposed); the table prefix is included in the SQL quoted with a backtick (never raw); all value goes through placeholder `?`; validator `validarConsultaDeReceita` is the second lock (SELECT-only, without `;`/`--`/`INTO`/`SLEEP(`/etc.); the execution trace summarizes `linhas` (never the content — D8 scope rule).

The recipe `wordpress-conteudo` (R2) can read, in addition to `posts`/`postmeta`, the **category tables** of WordPress (`terms`, `term_taxonomy`, `term_relationships`) — and only when the administrator has mapped a category. They go through the SAME list of released sources (`tabelaLiberada`/`colunasLiberadas`, in `lib/external-db/fontes.ts`), so the administrator needs to release them like any other table: whoever doesn't release them, receives `fonte_nao_liberada` and the query doesn't run. The content of the terms is provided by a third party (the website author), and it reaches the agent as a category NAME — the same regime as the rest of the recipe: the trail stores counts, never the content.

**Honest conclusion:** this project's *security mechanisms* are above average for
an open-source CRM — HMAC in constant time across the entire edge, fail-closed in crons, hash
bearer, RLS with central helper, SSRF guard tested, LGPD actually implemented,
`beforeSend` sanitizing PII, and **56 isolation invariant files running on CI**.

What's missing is narrow and specific: **attempt limit in front of guards**. There is no
design flaw here; there is a missing layer, and it is the cheapest of all that have been
built.

---

## 4.6 Servers MCP per agent and OAuth per contact (migration 9095)

New surface. Guide: [`integracao/mcp-oauth-por-contato.md`](integracao/mcp-oauth-por-contato.md).

| Surface | Control | Test |
|---|---|---|
| Public routes `iniciar/:state` and `callback` | `state` single use, expires in 10 min, tied to contact and conversation; consumption before exchange; `error=` from AS only after consuming; end page without sensitive data, without script, `no-store` and `no-referrer`; rate limit per IP | `lib/mcp/servidor-externo/do-agente/oauth-por-contato.test.ts` |
| Third-party tokens (`contato_mcp_credenciais`), key and `client_secret` (`ai_agent_mcp_servers`), `code_verifier` (`mcp_oauth_pedidos`) | AES-256-GCM with `AI_CRED_AES_KEY`; server-side only tables (RLS without policy, no GRANT for `anon`/`authenticated`); manual filter by `organization_id` + `servidor_id` + `contact_id` of the shift; token never in log, audit, `event_log` or tool response | `tests/invariants/servidores-mcp-por-agente-server-side.test.ts` + token marker in unit test |
| Output to third party (MCP, discovery, DCR, token, revocation) | the same `fetchDeSaida`: textual proof, DNS without private range, `redirect: "manual"` within the allowlist of discovered hosts; S256 mandatory on registration | ditto |
| Link sent by channel | is the installation short link (does not expose OAuth parameter). **Residual risk accepted:** whoever has the link in the 10 minutes and the third party's login links their OWN account to that contact — the same model as any "sign in" sent by message. The link is for single use and only serves the contact and conversation that generated it | — |
| Delegated writing | off by default; only `oauth_por_contato`, only marked tool Written by admin, only with the shift contact token; goes through `wrapMcpTool` (audit, role, scope) | ditto |

**Not done in this slice (declared):** the callback does not reopen the turn; `state` is stored in
clear as the primary key (the `code_verifier` proves ownership, and is encrypted).

## 4. Questions for the person in charge

1. Does `install.sh` guarantee `UPSTASH_REDIS_REST_URL`/`_TOKEN` populated throughout the installation?
   (decide a severidade de T2)
2. Has any production instance ever run without `INTERNAL_SECRET` defined? (decide whether T4 already
was exposed in the field)
3. Were the 116 PNGs pieces of evidence reviewed for PII before commit? Several are
described as taken from WhatsApp's actual account and conversation.
4. Is there branch protection requiring the two green CI checks in the merge? (not visible
at checkout)
5. Is there any intention to request external pen testing before releasing v1.0.0 more widely?
