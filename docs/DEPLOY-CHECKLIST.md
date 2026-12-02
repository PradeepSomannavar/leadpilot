# Deployment checklist

This project already had **two deployment targets with different databases**, and confusing them cost a
incident — that's why the distinction remains written here. Today there is **one** living procedure: the
section A. Section B is registration, and there is no box to check.

| Destination | What is | Database |
|---|---|---|
| **THE. Self-host VPS** | **the product** — what the customer buys and what the doctrine governs | Supabase cloud provisioned by `install.sh` |
| **B. Vercel** | maintainer environment, **frozen on 2026-09-17**: project was unlinked from GitHub and no push publishes new code there | another project Supabase |

> This file was unreviewed from 2026-04-28 to 2026-08-13 — written **two months before the
> Dockerfile exists**. He only covered Vercel and ordered `supabase/migrations/` to be applied, which
> is not the path of any self-hoster (the kit only applies `supabase/baseline.sql`). Who the
> following a VPS deployment did nothing that the product requires.

---

## A. Self-host VPS — version release

The complete procedure is at [`doctrine/packaging.md`](doctrine/packaging.md)
§Release checklist. The verifiable summary:

**Before tagging**

- [ ] `CHANGELOG.md` has the version section, saying what changes **for those who have already installed**
- [ ] No new variables are mandatory without default (`git diff` in `.env.example` and `lib/env.ts`)
- [ ] Schema change came out as **triple**: `supabase/migrations/` + idempotent appendix in
      `supabase/baseline.sql` + line `-- manifest:` in the `.sql` header. **The kit only applies the baseline** — which
      not getting there doesn't reach anyone

      Schema before code, not the other way around: on 2026-08-04 the maintainer environment
      code went up in front of the database and the inbox returned 500 (`42703`). The build passes — who
      discovers is the user, on the screen.
- [ ] `pnpm test:db` green locally (applies the baseline in install **and** update on a clean Postgres)
- [ ] `pnpm test:shell` green (it is the only gate that exercises the kit)
- [ ] Version number was never published: `git tag --list 'vX.Y.Z'` empty **e**
      `ghcr_status deskcommcrm X.Y.Z` → **404**

      Use the `ghcr_status` function of [`doctrine/packaging.md`](doctrine/packaging.md)
      §Release checklist. **Do not use `curl` raw in GHCR**: it responds `401`, and a body of
      error does not contain the version sought — which would make this item approve anything,
      including a version already published.

**Publish**

- [ ] `git tag vX.Y.Z && git push origin vX.Y.Z` from a commit from `main`
- [ ] `gh run list --workflow=publish-image.yml --limit 3` → green
- [ ] The **three** images exist in the version: `deskcommcrm`, `deskcomm-worker`, `deskcomm-scheduler`
- [ ] `gh release create vX.Y.Z` with CHANGELOG notes
- [ ] **After release**, `stable` and `X.Y.Z` are the same digest in the three images.
      In this order, and not before: in v1.3.0 the conference ran before the
      `gh release create`, passed, and `release` himself republished the version in
      top — green at 19:53, divergent at 19:58.

**Try (the item that requires VPS, and is not optional)**

- [ ] Update test on a **real, non-fresh** installation: `update.sh` from
previous version, without editing any file by hand
- [ ] `GET /api/v1/health` responde `version: "X.Y.Z"` depois do update
- [ ] `/` responds **200** (the public home page) and `/app` responds **307** (redirects to login), not 404 — 404 with container
      `healthy` significa labels de roteamento perdidas (ver `runbooks/deploy.md`)
- [ ] Manual smoke through the screen: login with MFA, create lead, receive and send messages on WhatsApp,
      ver a entrada no audit log, abrir o kanban

**Rollback**

- [ ] The previous version is noted (it's a line from `.env`: `APP_IMAGE`)
- [ ] There is a backup of the database prior to the update (`backup.sh` runs alone on `update.sh`)
- [ ] Migration is forward-only with documented hot-fix path

---

## B. Vercel — maintainer environment, frozen on 2026-09-17

> The CRM project at Vercel was unlinked from GitHub: push and PR in this repository do not generate
> more deploy, and what was live no longer receives code. **Nothing below is actionable**: stay
> as a record of what that environment required while receiving code. Living destiny is the
> section A.

- Project envs at Vercel mirror `.env.local`
- `SENTRY_DSN` set; `SENTRY_AUTH_TOKEN` configured for sourcemap upload
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `WAHA_*` (URL, api key in plaintext on the client, hash SHA512 on the server)
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
- `INTERNAL_SECRET` (rotated at least once)
- Migrations applied to that database, because the deploy there never applied any — **no
apply**: the code that would read them no longer advances. The lesson left from this is in section A,
in the triple schema item, and is valid the same on VPS
- RLS checked on tenant-aware tables (smoke cross-tenant)
- Sentry test event captured in production environment
- `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` limpos no commit da release
- LCP/CLS/INP within budget (Vercel Analytics RUM)

---

Reference: [`stories/epics/EPIC-12-hardening.md`](stories/epics/EPIC-12-hardening.md) §S-12.10.
