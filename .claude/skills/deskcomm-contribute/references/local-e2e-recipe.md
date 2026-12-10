# Run a UI spec locally — the CI recipe, step by step

CI (`.github/workflows/e2e.yml`) starts a local Supabase, applies `baseline.sql` (the same file
`install.sh` applies on a VPS), builds the app in production mode, and runs Playwright specs in
three shards. This page is the same recipe for one person running one spec at a time. No other
repository document described it outside the workflow itself — if this page differs from `e2e.yml`,
the workflow takes precedence.

## Prerequisites

- Docker running (`docker ps` responds);
- Supabase CLI (`supabase --version`; or `npx supabase`, which is slower);
- Node 22 (`.nvmrc`), pnpm 9.15.9 (`packageManager` do `package.json`), `psql`;
- Chromium do Playwright: `pnpm exec playwright install --with-deps chromium`.

Measured on a GitHub runner: ~8–9 minutes for setup and 18–26 minutes per shard. Locally, an
isolated spec usually takes 1–3 minutes after setup.

## 1. A dedicated worktree outside `/tmp`, with real `node_modules`

```bash
git worktree add ../deskcomm-e2e HEAD && cd ../deskcomm-e2e && pnpm install
```

Turbopack rejects a `node_modules` symlink; `/tmp` may be cleaned during the session.

## 2. Local Supabase (the migration chain cannot start from scratch; the baseline can)

```bash
mv supabase/migrations /tmp/migrations-off && mkdir -p supabase/migrations   # a cadeia quebra na 0010; o baseline é a fonte
supabase start
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 <<'SQL'
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists vector with schema public;
create extension if not exists citext with schema public;
create extension if not exists pg_trgm with schema public;
SQL
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -q -f supabase/baseline.sql
docker restart $(docker ps -q --filter name=supabase_realtime)     # a publication nasceu no passo anterior
mv /tmp/migrations-off/* supabase/migrations/ && rmdir /tmp/migrations-off  # devolva: 4 testes de unit reprovam com a pasta vazia
```

`supabase/config.toml` pins the Postgres major version; `baseline.sql` uses privileges requiring
Postgres 15+ — do not change the version.

## 3. Test-suite environment — never use `.env.local` directly

```bash
pnpm e2e:env        # gera .env.e2e apontado para o Supabase LOCAL (recusa qualquer outro host)
pnpm e2e:build      # next build com as NEXT_PUBLIC_* do e2e embutidas no bundle
cp .env.e2e .env.local && pnpm exec tsx scripts/seed-e2e-credentials.ts
```

Why this exists: on 2026-08-06, the suite wrote test organizations and agents **to the production
database** because the app under test loaded the developer's `.env.local`. `playwright.config.ts`
rejects `.env.e2e` unless it points to `localhost`. Seed scripts read `.env.local` from disk —
hence the copy.

Some specs need fixtures they do not seed themselves (CI runs these three):

```bash
pnpm exec tsx scripts/seed-e2e-escalation.ts
pnpm exec tsx --env-file=.env.local scripts/seed-e2e-capabilities-missing.ts
pnpm exec tsx scripts/seed-e2e-followup-agent.ts
```

Other per-spec seeds are in `scripts/seed-e2e-*.ts`; each spec's header states which one it uses.

## 4. Run ONE spec

```bash
pnpm exec playwright test tests/e2e/<sua-spec>.spec.ts --reporter=list
```

`playwright.config.ts` starts the app (`next start`) automatically. If it fails, `--trace on`
records a trace; open it with `pnpm exec playwright show-trace test-results/<pasta>/trace.zip`.

## 5. Write the spec (repository pattern)

- Header explaining the defect or user journey it proves (as in every recent spec in `tests/e2e/`).
- Log in using the helper used by other specs; use a unique suffix for created data; clean up afterward.
- **Assert on the value, not presence**: measure with `getBoundingClientRect`/`getComputedStyle`,
  exact text, or counts — "the element exists" proves nothing.
- Version evidence in `evidence/` (not `.superpowers/`, which git ignores).
- Record the journey in `docs/testing/user-journey-map.md` with its priority (`[P0]` for first impressions).
- Add a new spec to `SPECS_PARTE_N` in `.github/workflows/e2e.yml`, or to `FORA_DO_CI` with a
  written reason if it depends on real WAHA/Resend/Nuvemshop/Redis. The
  `tests/unit/e2e-cobertura-completa.test.ts` test rejects orphaned specs.
- `pnpm typecheck` after writing it (the spec is TypeScript and typecheck covers `tests/`).

## 6. When you cannot run it

Without Docker, time, or a suitable machine: report what you could prove (unit tests + what you
tested manually, step by step, including what you observed) and write in the PR "UI proof not
measured: <reason>." The maintainer handles the proof — that is the agreement in `CONTRIBUTING.md`
and the PR template, not a failure on your part.
