# HANDOFF — VPS user experience QA (open-source)

> ⚠️ **PERMANENT INSTRUCTION:** shift QA work is governed by the doctrine
> "Visual QA with Real Resources" at `CLAUDE.md`. The test only counts on the screen, in
> cool VPS style environment. Update this file with each advancement.

## Objective

Map and stress ALL user actions on a fresh VPS installation —
onboarding, WhatsApp, AI agents, CRM/pipelines, invitations/attendants,
webhooks (receive + automations) — through the frontend, with real resources, correcting
the bugs found in the root cause.

## Assembled environment (reproducible)

- **Bank:** Supabase location **pg15** (`config.toml major_version = 15`) of
  `baseline.sql`; `vector/pg_trgm/citext/uuid-ossp/pgcrypto` extensions before.
  pg15 is the FLOOR we promised to support — it was pg17 while the baseline required
  `GRANT … MAINTAIN`, and #422 took the tokens. The top major (pg17) is covered
  by the job matrix `invariants` (`pnpm test:db` in pg15 and pg17), not by this
  environment.
- **First user:** `scripts/bootstrap-owner.ts` (like `install.sh`):
  `dono@qa.local` / `QaVps!2026#Dono`, org `Loja-QA-VPS` — organization name
  **no space**, because `.env.e2e` is carried by `source` (space becomes
  command) and published verbatim in `$GITHUB_ENV` (quote would become part of the name).
- **Deps:** WAHA Local core (`deskcomm-waha`, :3030), Redis + serverless-redis-http
  (`qa-redis`/`qa-srh`, :8079), cron drain via endpoint.
- **App:** `next build` + `next start` at :3001, `NODE_ENV=production`.
- **VPS realism:** `RESEND_API_KEY` EMPTY on purpose (first deploy not
  has email) — this is where first impression bugs appeared.
- **Worktree:** `~/DeskcommCRM-qa` (branch `qa/vps-experience`), `node_modules`
  REAL (not symlink), OUT of `/tmp` (was cleared mid-session 1x).
- **Local test config (DO NOT commit):** `enable_signup = true` on config.toml
  local releases the password-grant from GoTrue local to the seed; in production login
  from the bootstrapped owner it works normally.

## Current status (2026-07-20)

### Tried journeys

| Journey | Coverage | Proof |
|---|---|---|
| **J1 Onboarding** (owner, fresh) | ✅ 11/11 | `tests/e2e/vps-fresh-onboarding.spec.ts`; screenshots at `.superpowers/evidence/vps-qa/`. Found and fixed 3 bugs (below). Commit `35caf6f`. |
| **J6.8 Outbound Webhook (anti-SSRF)** | ✅ 1/1 | `tests/e2e/vps-webhook-outbound-ssrf.spec.ts`; Real HTTP receiver, zero hits, run fails safely. Commit `<este>`. |
| J5 Invitations/attendants | ✅ isolated green | `invite-lifecycle` (9), `rbac-roles` (4), `inbox-scope`, `queue-assign` — pre-existing, are isolated. |
| J6 Inbound webhooks + tag automation | ✅ isolated green | `webhooks.spec.ts` (full stream). |
| J4 Kanban owner filter | ✅ isolated green | `kanban-owner-filter.spec.ts`. |

### Product bugs fixed (root cause + green retest)

1. **Onboarding — skipping WhatsApp crashed the wizard.** `skipWhatsapp`/`markWhatsappConfigured`
   redirected hardcoded to `connect-nuvemshop`, step HIDDEN when
   `NUVEMSHOP_ENABLED=false` (VPS default). Fix: redirect to router `/onboarding`.
   (`app/actions/onboarding/skipWhatsapp.ts`)
2. **Onboarding — invitation without Resend lied success.** `sendOnboardingInvites`
   redirected in silence; the admin thought he invited it but nothing came of it. Fix:
   returns `undelivered[]` with `accept_url`; UI shows copyable links.
   (`sendOnboardingInvites.ts` + `invite-team/_form.tsx`)
3. **MFA — user lost recovery codes (CRITICAL).** `confirmMfaEnroll` is
   ServerAction; route revalidation dismantled `MfaEnrollGate` as soon as the
   factor turned `verified`, destroying the recovery codes screen before the
   admin save them. Fix: gate wraps the shell and latches the client-side decision.
   (`components/auth/MfaEnrollGate.tsx` + `app/app/layout.tsx`)

### DX bug fixed — and later reverted

- **`config.toml major_version=15` vs baseline pg17** (2026-07). The baseline used `GRANT MAINTAIN`
  (pg17+); contributor running `supabase start` would get pg15 and the baseline would break.
  Fix from then: `major_version = 17` — right for the baseline at that moment.
- **The baseline no longer requires pg17** (#422, 2026-09): the 9 `GRANT … MAINTAIN` that the `pg_dump` of
  a Supabase pg17 issued alone left the file, and the floor returned to pg15 — the same writing
  at the top of this page and what `baseline.sql` actually demands (`security_invoker` in view). Who
  guard both ends (`config.toml` and `scripts/test-db.sh`) is
  `tests/unit/baseline-no-piso-do-postgres.test.ts`; pg17 coverage became a matrix in the job
  `invariants` (#454).

## Pending finds (complete map at `docs/testing/user-journey-map.md`)

- **M2/M10** — `docs/deploy-selfhost/README.md` manual trail does not configure the
  drain cron → automations die silently on a VPS that didn't use the kit.
- **M3** — README self-host points repo/image `deskcommcrm/*`; kit uses `melgarafael/*`.
- **M4** — missing `INVITE_TOKEN_SECRET` → fallback `"dev-fallback"` → forgeable invite.
- **M5** — AI Gateway key missing → bot muted with no feedback in UI.
- **M6** — Knowledge sources: FAQ/policy upload is "Coming soon" stub.
- Rate limit of GoTrue bites under load from many logins (batch suite artifact,
  not product bug — run journeys in smaller batches).

## Next steps (order)

1. **[needs Rafael]** WhatsApp real: scan test number QR → prove
   J2.3/J2.4 (WORKING connection) and J3.4–J3.9 (AI responding to real messages).
2. J4 remaining: create lead via UI, drag-and-drop, win/lose (new specs).
3. J7 exploration: scan all routes as admin and agent, hunt for broken screen.
4. Address M2/M3/M4 (docs + invitation security) if they are in scope.
