# Spec — DeskcommCRM as a self-hosted template on HostGator

**Date:** 2026-07-02
**Author:** Maestro (Claude Code session) + multi-agent investigation
**Status:** awaiting review from Rafael
**Objective:** transform DeskcommCRM into a **self-hosting open-source template** whose official deployment route is HostGator's infrastructure (via affiliate links), with (1) technical adaptation of the project, (2) step-by-step tutorial for laypeople and (3) a `.zip` "Setup Kit" that the person plays on their Claude Code and it guides the configuration.

---

## 1. Context and business model

The software is **free**; To run it, the person hires **infra HostGator through the affiliate link**. This ties up the technical decision: the anchor product needs to generate commission **and** run the stack. As the app is Next.js 15 SSR + Docker, of the 12 products HostGator only **VPS** (and Dedicated, as upsell) are available — shared hosting, WordPress, website creator and reseller are PHP/static and **do not run** this CRM.

Honest limit of "100% HostGator": all **compute and WhatsApp** run on VPS; the **bank** is in the Supabase Cloud (free) and the **IA** (Anthropic) is an external service with the person's key — the AI model runs in the Anthropic cloud by nature. "100% HostGator" = entire compute infrastructure at HostGator + free/external managed services for data and AI.

## 2. Stuck decisions

| # | Decision | Choose | Origin |
|---|---------|---------|--------|
| D1 | Where the bank lives | **Hybrid** — compute on VPS, DB on Supabase Free Cloud | Rafael |
| D2 | `.zip` Format | `install.sh` deterministic **+** Claude Code as co-pilot | Rafael |
| D3 | Flow GitHub | Fork + `git clone` + `docker compose up` (CI/CD is advanced optional) | Rafael |
| D4 | Template scope | **Generic** — Nuvemshop behind flag `NUVEMSHOP_ENABLED=false` | Rafael |
| D5 | WhatsApp/WAHA | **WAHA Free Core** as default (validate in code); Plus optional via env | Rafael |
| D6 | Schema baseline | Generate via **access MCP** to the remote project `rrydmwnporysaiysiztn` | Rafael |
| D7 | AI-Per-Event Workers | **Faithful port** — sleepers become roadmap, do not activate in v1 | Rafael |
| D8 | Redis | **Local on the VPS** via `serverless-redis-http` (SRH), no Upstash account | Maestro (non-technical-user-first) |
| D9 | Reverse proxy | **Caddy** (automatic HTTPS Let's Encrypt) | Maestro (minus config) |
| D10 | Scheduler | **Ofelia** batendo nas rotas `/api/v1/cron/*` via `curlimages/curl` na rede interna | Maestro |

## 3. Deployment architecture (VPS topology)

```
Internet ─▶ Caddy (:80/:443, HTTPS auto)
              └─▶ app        Next.js 15 standalone (node server.js :3000)
                    ├─(rede interna)─ waha     WAHA Core (WhatsApp)
                    ├─(rede interna)─ redis    fila + rate-limit (efêmero)
                    ├─(rede interna)─ srh      serverless-redis-http → mantém @upstash/redis via REST
                    └─(rede interna)─ scheduler Ofelia → curl nas 4 rotas /api/v1/cron/*
Serviços externos (chaves no .env): Supabase Cloud (DB/Auth/Realtime/Storage/pgvector) · Anthropic (IA) · Resend (e-mail, opcional)
```

**Only Caddy publishes ports (80/443).** `app`, `waha`, `redis`, `srh` are only on the internal compose network. Checked: the app talks to WAHA by `http://waha:3000` and the webhook WAHA→app by `http://app:3000` — **no public domain or ngrok** (the webhook route resolves the session by `body.session`).

## 4. Onde a HostGator entra (mapa fechado)

| Point | Paper | Product (affiliate link) |
|---|---|---|
| **VPS** (host of 6 containers) | core | commission anchor — VPS with Docker (n8n/OpenClaw/GatorClaw already come with Docker) |
| Dedicated | large tenant / many numbers | upsell |
| Domain + DNS | A-record → VPS IP | domain registration HostGator |
| SSL | HTTPS (Caddy/Let's Encrypt, free) | — |

The remaining 8 products do not run on the stack → they became support/upsell material in the tutorial, not the main path.

## 5. Required code changes (minimal)

They all preserve the current deploy Vercel (additives, behind config/flag):

1. **`next.config.ts`**: add `output: 'standalone'` **and** `images: { unoptimized: true }` (we don't actually use `next/image`; avoid requiring `sharp` at runtime).
2. **`lib/env.ts`** — build phase guard: Zod today does `throw` in the import when `NODE_ENV=production`, which runs **during `next build`** and would require all runtime secrets when building the image (they would be leaked if passed as ARG). Fix: only launch when `process.env.NEXT_PHASE !== 'phase-production-build'`; in the build phase, degrade to `console.warn`. This way the build only needs the `NEXT_PUBLIC_*`.
3. **`lib/env.ts`** — Nuvemshop optional: change the 4 vars `NUVEMSHOP_*` from `required()` to `.optional().default("")` and add `NUVEMSHOP_ENABLED` (enum true/false, default false).
4. **`app/onboarding/page.tsx:17`** — auto-skip: only redirect to `connect-nuvemshop` when `env.NUVEMSHOP_ENABLED`.
5. **Build with turbopack** (`pnpm build`): measured during execution — webpack took **34min** compared to **~4min** for turbopack, unfeasible on a layman's VPS. The Sentry plugin (sourcemap at build-time) is skipped, but the Sentry runtime remains active (DSN hardcoded). Requires `NODE_OPTIONS=--max-old-space-size=4096` (build overflows default 2GB heap) → **VPS ≥4GB RAM or swap**.

No other code changes are required for self-host: middleware, instrumentation, Sentry configs, crons (Bearer `INTERNAL_SECRET`), WAHA client and Redis client **are already portable** (zero SDK usage/APIs Vercel; trivial Redis commands 100% SRH compatible).

## 6. Schema baseline Supabase (blocker #1)

**Problem:** migrations `0001–0009` and `0013` are `SELECT 1;` stubs — the real schema (38 tables, committed via MCP, all with RLS) was applied via MCP and only lives in the remote project. `supabase db push` in a new project **doesn't** recreate the schema and migrations `0010+` (ALTER) fail.

**Solution (D6):** generate a consolidated `supabase/baseline.sql` from the `rrydmwnporysaiysiztn` project, obligatorily including:
- schema `public` (38 tables + RLS + triggers + functions `fn_user_org_ids`/`fn_is_platform_admin`/`emit_event`/`fn_encrypt_oauth`);
- schema `storage`: buckets `ai-policy` and `lgpd-exports` + policies (a dump of just `public` loses them);
- extensions `uuid-ossp`, `pgcrypto`, `vector`;
- `publication supabase_realtime` including **`messages`, `conversations`, `crm_leads`** (today they are missing from the file → inbox/kanban would be without realtime) + the 3 AI;
- **`REPLICA IDENTITY FULL`** in realtime tables (otherwise UPDATE/DELETE comes without payload).

The non-technical user applies the baseline via `psql "$SUPABASE_DB_URL" -f supabase/baseline.sql` (new env var `SUPABASE_DB_URL`, a direct connection string — currently absent from the project). The `db:migrate` stub now points to this flow.

## 7. Supabase Cloud project setup (the layman creates it for free)

Checklist que o `install.sh`/tutorial orquestram:
1. Create free project (sa-east-1 region), save DB password.
2. Copiar do Dashboard: Project URL, anon key, service_role key → `.env`.
3. `SUPABASE_DB_URL` (Settings → Database → connection string).
4. Aplicar `baseline.sql` (§6) + migrations `0010+`.
5. Check extensions and buckets `ai-policy`/`lgpd-exports` (they are born from the baseline; **not** create `whatsapp-media` — it is aspirational/not used in the code).
6. Realtime: confirmar publication (§6).
7. Auth on Dashboard: Site URL = VPS domain; Redirect += `https://<dom>/auth/callback`; sign-off; TOTP on.
8. **Bootstrap from 1st owner** (§9).

## 8. Env vars (consolidado)

**Build-time (baked into the image — changing requires rebuilding):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_ADMIN_URL`.

**Runtime — external (keys pasted by the non-technical user):** `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_DB_URL`, `AI_GATEWAY_API_KEY`/`ANTHROPIC_API_KEY`, `RESEND_API_KEY` (optional).

**Runtime — generated by `install.sh` (`openssl rand`):** `INTERNAL_SECRET`, `INTERNAL_CRON_SECRET`, `CPF_ENCRYPTION_KEY`, `AI_CRED_AES_KEY`, `WAHA_BYO_ENCRYPTION_KEY`, `WAHA_API_KEY`(+hash SHA512), `WAHA_HMAC_SECRET`, `SRH_TOKEN`(=`UPSTASH_REDIS_REST_TOKEN`).

**Runtime — internal (service names docker):** `WAHA_API_BASE_URL=http://waha:3000`, `WAHA_WEBHOOK_BASE_URL=http://app:3000`, `UPSTASH_REDIS_REST_URL=http://srh:80`, `NODE_ENV=production`, `HOSTNAME=0.0.0.0`, `PORT=3000`.

**Off by default:** `NUVEMSHOP_ENABLED=false` + 4 empty `NUVEMSHOP_*`. **Force:** `INTERNAL_AGENT_RUN_STUB=false` (otherwise the bot responds fake).

> Documented caution: `WAHA_WEBHOOK_BASE_URL` is validated at boot but only compose uses it — if it is missing, the app won't even launch. `NEXT_PUBLIC_APP_URL` must be correct **at build** (the dispatcher uses it to call the agent runner).

## 9. Bootstrap from the first owner (there is no signup in the app)

The app only has password login — **there is no registration screen**. `install.sh` runs an idempotent step that, via admin API + `SUPABASE_DB_URL`:
1. creates the user (`auth.admin.createUser`, email_confirm=true) with email/password that the owner enters;
2. creates `organization` + `user_organizations` (admin role) + default pipeline;
3. inserts the line into `platform_admins` (super-admin) — today without seed;
4. instructs the owner to install an authenticator app **before** the 1st login (MFA TOTP is forced to admin); includes emergency `reset-mfa.sh` and `reset-password.sh`.

Base: adapt `scripts/seed-e2e-credentials.ts` (single functional seed) into a clean `bootstrap-owner.ts`. `seed-tenant.ts` is placeholder — do not use.

## 10. Scheduler (Ofelia) — 4 real crons

Container `scheduler` (`mcuadros/ofelia`, `TZ=UTC`) with jobs `run` using `curlimages/curl` on the internal network (`http://app:3000`, header `Authorization: Bearer $INTERNAL_SECRET`):

| Route | Cadence | Note |
|---|---|---|
| `agent-dispatcher` | `@every 30s` | VPS does not have a 1min cap from Vercel; low AI latency |
| `storage-redaction?limit=50` | `@every 5m` | LGPD media drain |
| `lgpd-sla-watcher` | `0 0 12 * * *` | daily 12:00 UTC = 09:00 BRT |
| `kb-conversations-batch` | `0 30 3 * * *` | nocturnal RAG intake |

## 11. Security

- `ufw`: open only **22/80/443**; deny 3000/3030/6379/SRH port.
- **Do not publish** the WAHA port. Pair QR via Caddy proxy at `/waha` behind basic-auth (or SSH tunnel). Dashboard WAHA **never** public.
- `.env` with permission `600`.
- Webhook WAHA internal only (HMAC is not enforced today — placeholder in DB; keeping internal mitigates this).
- Log rotation Docker (`max-size: 10m`, `max-file: 3`) in every service — otherwise the disk will fill up.

## 12. Backup & restore

Supabase free **does not have automatic backup**. Daily `pg_dump "$SUPABASE_DB_URL"` container/cron for VPS disk (+ optional offsite). Volume `waha-data` (`/app/.sessions`) needs to persist and be snapshotted — losing it = re-pairing all numbers. `restore.sh` included.

## 13. Layman flow (end-to-end)

1. Fork the repo template in GitHub.
2. Contrata VPS (link afiliado) → acessa por SSH.
3. Create project Supabase for free; points to the domain A-record → VPS IP; **wait to propagate** (`install.sh` validate with `dig` before uploading the Caddy, otherwise Let's Encrypt fails).
4. Play `.zip` on Claude Code **or** run `install.sh` → clone the fork, generate secrets, validate `.env` complete, apply the baseline, bootstrap the owner, **pull the generic image** and upload `docker compose up -d`.
5. Scan the QR of WhatsApp; paste the keys (Supabase, Anthropic).
6. Login → enrola TOTP → operando.

## 13-bis. GENERIC image + env at runtime (Option B — decided post-measurement)

The Next build takes ~6 minutes on a strong machine and **takes up 2GB of RAM** — the cheap VPS (2GB) wouldn't build. Solution: **a pre-built generic image** (CI → GHCR) that serves any project Supabase; the layman **pulls** (goes up in ~2min, runs in 2GB), don't build it. The `NEXT_PUBLIC_*` are no longer baked:
- **Browser:** `app/public-env-script.tsx` (server, `await headers()` → runtime) injects `window.__PUBLIC_ENV__`; `lib/supabase/browser.ts` reads from there (fallback `process.env` on Vercel/dev).
- **Server:** `lib/env.ts` parses entire `process.env` at runtime → `env.*` already reflects the container. Invitations use `env.NEXT_PUBLIC_APP_URL` (no longer baked access).
- **Build:** `NEXT_PUBLIC_*` become placeholders; no user data in the image.
- **CI:** `.github/workflows/publish-image.yml` builda nos runners do GitHub → `ghcr.io/<repo>:latest`.
- Local build is still possible (advanced): `docker-compose.build.yml` + VPS ≥4GB.

## 14. Update

`update.sh`: `git pull` → migrator (schema **before** app) → **`docker compose pull app && up -d`** (pulls new generic image; volumes persist, session WhatsApp survives). As the image is generic, **changing domain/project Supabase does not require rebuild** — just edit `.env` and restart (the values are runtime).

## 15. The 3 deliverables

**Front A — Technical adaptation** *(prerequisite for others)*
`Dockerfile` multi-stage (node:20-alpine, corepack/pnpm, `build:webpack`, copy `.next/standalone`+`.next/static`+`public`, user non-root, `HOSTNAME=0.0.0.0`) · `docker-compose.prod.yml` (app+waha+redis+srh+scheduler+caddy, healthchecks, `depends_on: service_healthy`, log rotation) · `Caddyfile` (proxy + HTTPS + timeout ≥300s in `/api/internal/agents/run`) · Ofelia config · `.env.hostgator.example` · the 5 code changes (§5) · `baseline.sql` (§6) · **validation WAHA Core** (engine NOWEB vs WEBJS, session limit — see §17).

**Front B — Tutorial for laymen**
`docs/deploy-hostgator/` step-by-step instructions with prints and copyable commands; affiliate links at the right points (VPS, domain); recommended sizing (§17); DNS→SSL order; QR; MFA.

**Frente C — Setup Kit `.zip`**
`hostgator-setup-kit/`: idempotent `install.sh` (clones, generates secrets, validates `.env`, applies the baseline, bootstraps the owner, starts services) · copilot `CLAUDE.md` (guides, collects credentials, resolves errors) · `checklist.md` · `.env.template` · `healthcheck.sh` · `update.sh`/`restore.sh`/`reset-*.sh`.

## 16. Healthcheck & ordering (critical gap)

`/api/v1/health` returns **503** if WAHA or Redis fall. If it is the healthcheck of the container `app` with `Caddy depends_on: app service_healthy`, a failure by WAHA would leave the app "unhealthy" forever → **Caddy never goes up → not even the login screen opens**. Therefore: container healthcheck `app` = cheap TCP probe (`:3000`); `/api/v1/health` is reserved for human monitoring.

## 17. Open risks and validations

- **WAHA Core (D5):** validate in Front A if the engine (compose uses NOWEB, historically Plus) and the limit of 1 Core session meet the single-number template; adjust `WAHA_DEFAULT_ENGINE`/compose. Confirm VPS architecture (image is amd64) and whether the QR pairs.
- **API key ambiguity WAHA:** `client.ts` says hash SHA512 in `X-Api-Key`; `.env.example` says plaintext. Validate against the real image on the 1st deploy (error = 401 on everything).
- **VPS Sizing:** minimum **4 GB RAM / 2 vCPU / 60 GB SSD** (Next build is hungry; 2 GB only with swap or build outside the VPS). Map to plane HostGator in the tutorial.
- **Resend Email:** optional, but invitations fail silently (201 without sending) and there is no password reset via email. Mitigation: Expose invite link in UI when email fails + `reset-password.sh`.

## 18. Out of scope of v1 (roadmap)

- AI-per-event workers (automatic response, sentiment, RAG indexer, budget) — dormant today (missing route `event-log-drain`); document as the next step (D7).
- Real media from WhatsApp (today the front only shows icon; outbound is text-only).
- CI/CD GitHub Actions → VPS via SSH (document as advanced option).
- Multi-number/multi-tenant heavy (requires WAHA Plus).

## 19. Sequenciamento

Front A first (B and C document/wrap what A creates). B and C start with the spec and adjust when A delivers. Maestro coordinates; fronts can run in parallel between team terminals after the spec is approved.
