# The CI Complement — What Gates Don't Prove

> This reference is the **heart** of triage: pull on pass 4. It lists, with trigger on diff and
> command, everything that the doctrine requires and that **no CI job fails**. Repeating what the CI already does is
> theater; the work is here.
>
> **Every line in this table is a CI pending task.** When one becomes a real gate, delete it
> from here — the sorting becomes lighter. If this list only grows, pass 11 is not being fulfilled.

Measured on 2026-08-04 against `origin/main` = d37da57. **Check before you trust**: a Definition of
Done has already gone from 13 to 14 items, and the number of e2e specs mentioned in `CLAUDE.md` already differed from the
real workflow.

---

## 1. Triple migration — the #1 violation, and 100% invisible in CI

> **The uniqueness of `NNNN`/timestamp LEFT this line** (issue #285, 2026-09-16). The job `verify`
> runs `pnpm checar:colisao-de-migration` and disapproves the migration that the PR adds with a number or
> timestamp already used in `origin/main`, naming the number **and** the two files (the base and the
> PR). The limits are those of the hook, declared in the script header: rename that only changes the slug
> passes, and the measurement is that of the merge (`HEAD` = merge ref no `pull_request`).
>
> What **remains dangling** here is the other half of the triple — the appendix in `baseline.sql` and the
> line in `MANIFEST.md` —, which no job matches.

**Gatilho:** o diff adiciona `supabase/migrations/*.sql`.

**Check:** the same commit needs to bring all three things — the migration file, an appendix
**idempotent** at `supabase/baseline.sql`, and a line at `supabase/migrations/MANIFEST.md`.

```bash
git diff --name-status origin/main...<pr> | grep -E 'supabase/(migrations|baseline)'
bash loop/hooks/check-migration-triple.sh    # se disponível na árvore
```

**Why CI doesn't catch it:** guard is a git hook activated by `core.hooksPath=loop/hooks`, which is
**local configuration, not versioned**. A fork never executes it, and no `ci.yml` job checks the
appendix in `baseline.sql` nor the line in `MANIFEST.md` — the **number collision**, which was the other
item from this line, became a gate on 2026-09-16 (issue #285, above).

**Why does it matter more than it seems:** the self-host kit applies **only `baseline.sql`**, both in
`install.sh` and `update.sh`. Migration that does not reach the baseline **does not reach those who installed it
on a VPS** — which is the customer who pays. It's not technical debt: it's the change not existing for the customer.

**Attention to the uniqueness of `NNNN`:** the original hook compares against the **local** branches. In screening
from a fork this is the wrong probe — compare against the remote.

**If the migration creates constraint:** the existing data must be corrected **before**, in the same
appendix. Otherwise the `update.sh` of a clone with dirty data breaks.

---

## 2. New tenant-aware table RLS

**Trigger:** the diff has `create table` with column `organization_id`.

**Checagem:** `enable row level security` + policy `tenant_isolation_<tabela>_all` usando
`fn_user_org_ids()` + **the new table added to the `TABLES`** constant of
`tests/invariants/rls-isolation.test.ts`.

**Why the CI doesn't pick up:** the isolation test runs through a **fixed list of 10 tables**. Does not exist
Generic scan like "every table with `organization_id` has `relrowsecurity=true`". New table
without RLS it passes green.

---

## 3. ~~`security definer` exposed to `anon`~~ — NOW A GATE (issue #128, 2026-08-05)

**Left this list.** `tests/invariants/hardening-definer-varredura.test.ts` **scans** all
`security definer` of `public` in the applied baseline and fails any executable by `anon`,
plus any **volatile** executable by `authenticated` for no written reason. Run in the job
`invariants`, which is mandatory.

It is recorded what the scan found when it entered, because it is the size of the hole that the list fixes
out of 6 did not see: **8 of the 25** functions were exposed to `anon` — among them
`fn_publish_ai_agent_version`, which writes and receives the org by argument without checking membership.

**The trap, for anyone writing a new function:** there are TWO sources of `EXECUTE` and each one requires a
`revoke` different. (A) the direct grant to `anon` of `ALTER DEFAULT PRIVILEGES` of the baseline, which
`revoke from public` does not remove; (B) the grant to `PUBLIC` that Postgres gives to every function when creating it,
which `revoke from anon` does not remove. Treat both: `revoke execute on function ... from public, anon`
— and then explicitly re-grant it to those in need.

---

## 4. `console.log` — the DoD that seems automatic and is not

**Trigger:** any `.ts`/`.tsx`.

```bash
git diff origin/main...<pr> -- '*.ts' '*.tsx' | grep -n '^+.*console\.log'
```

**Why the CI doesn't work:** `no-console` is like **`warn`** in `eslint.config.mjs`, and the script is
`eslint .` without `--max-warnings`. It comes out with code 0. It appears required in three places (CONTRIBUTING,
PR template, and the DoD of CLAUDE.md) and no gate disapproves it.

**General class:** applies to **any** eslint rule `warn`. Check out `eslint.config.mjs` first
of assuming that a rule fails.

---

## 5. Env var new

**Gatilho:** o diff toca `lib/env.ts` ou `.env.example`.

**Check:** is the var in **both** files? Is it `required`? If so, a new installation breaks —
Is there a default, or does the schema treat it as optional?

**Why the CI doesn't work:** the CI build and the developer's machine usually already have the var. Who
discovers is the self-hoster, in the first deploy.

---

## 6. Kit self-host — nenhum job o testa

**Gatilho:** `hostgator-setup-kit/**`, `docker-compose*`, `Dockerfile`, `scripts/*.sh`.

**Checagem:**

1. `install.sh` in Postgres disposable (`pgvector/pgvector:pg17`), fresh, with `ON_ERROR_STOP=1`.
2. `update.sh` re-applying to an existing database, **without** the flag — it must be idempotent.
3. **External GET** on the final URL, from outside the container.

**Why the CI doesn't work:** there is no job that installs the kit. And step 3 is what separates "installed" from
"works": see *fails-in-green*, below.

---

## 7. Fail-in-Green — the most expensive class in a self-host product

**Trigger:** PR plays anything that **declares success** — health probe, `healthcheck`,
script end message, connection status on screen.

**Mandatory question:** *which probe declares success, and does it measure the same path as the
user uses?*

**Real case:** an installer ended with `Instalação concluída! Acesse: https://$DOMAIN` on a website
unreachable from outside, because the probe ran **inside** the container. The installation "was" broken.

In a product that the person installs alone, no one is looking: the customer does not discover that it is
broken. This is a blocker, not a note.

---

## 8. Channel Turnstile—The Reconciliation Trap

**Trigger:** the PR moves a file that is in `KNOWN_DEBT` of `scripts/lint-channels.ts`.

**Check:** `pnpm lint:channels`. The turnstile rejects in **three** directions, and the third is the one that catches
who fixes things: dirty new file fails; list file that remains dirty fails; and
**file that was cleaned and not removed from the list also fails**.

In other words: if you clean up a file during reconciliation, **remove it from the list in the same commit**.

---

## 9. `.github/workflows/` vindo de fork

**Gatilho:** o diff toca `.github/workflows/`.

**Check:** reading line by line.

**Calming context:** the triggers are `pull_request` (not `pull_request_target`), and the default
repo is `permissions: read` with `can_approve_pull_request_reviews=false`. Fork code **does not run with
repository secret** — the architecture is already secure. Still, changing workflow
external contributor is a find that deserves attention, and if one day someone proposes `pull_request_target`,
This is blocking with explanation.

---

## 9-bis. ~~The image Docker had no gate~~ — TURNED GATE (PR #233, 2026-08-12)

**Left from this list.** `publish-image.yml` now runs on `pull_request` too: in PR it BUILDS the
image (which is the gate) and does not publish (`push: false`, GHCR login skipped — fork has no writing in
registry).

It is recorded how the hole manifested itself, because the form is instructive: the workflow ran only in
push at `main`, in tag and in release. **No PR could reveal that it broke the image** — and the
artifact that the self-hoster installs was the only one without a gate. A bump from `next` (16.2.12 → 16.3.0) passed
by `verify`, `build-and-size`, `invariants` and `e2e` — which were, at the time, the four obligatory ones; today there are five, with `imagens-ok` — and it took down the build of
Dockerfile at `main`.

The reason was fine: `.dockerignore` leaves `tests/` out of the image, and from next 16.3 the
`next build` typechecks the `*.test.ts` **placed** (those who live in `app/`, `components/`, `lib/`).
Seven of them matter `@/tests/helpers/*`. Inside the image, the modules do not exist.

**Resolved, in a different way than this line predicted** (2026-08-13). Instead of
require `build-and-push` — whose name changes with each image in the matrix —, the facade job was created
`imagens-ok`, which depends on it, fails together, and **is** required check from `main`. In other words: image
quebrada **barra** o merge.

Anyone who checked the literal name `build-and-push` in the protection branch would not find it and
would conclude that the pending issue continues — the statement about the NAME remains true and the statement
about the CONSEQUENCE ("informs but does not prevent") was false. It is the consequence that decides whether a
screener misses a PR that breaks the image. Measure the consequence, not the name:
`gh api repos/melgarafael/DeskcommCRM/branches/main/protection --jq '.required_status_checks.contexts'`.

---

## 10. What HAS a gate — don’t remake it

To avoid spending, go ahead:

| item | gate that already covers |
|---|---|
| new migration with `NNNN`/timestamp already taken in `origin/main` | step `Colisão de número de migration` of job `verify` (`pnpm checar:colisao-de-migration`, issue #285) |
| DoD 14, "new screen has a port" | `pnpm test:unit` → `navegacao-completude.test.ts` |
| provider named outside `lib/channels/` | `pnpm lint:channels` |
| baseline aplica fresh **e** idempotente | `pnpm test:db` (job `invariants-majors`, sob a fachada `invariants`) |
| RLS isolation in the 10 tables listed | `pnpm test:db` |
| tipos, lint, unit, shell, build | job `verify` + `build-and-size` |
| self-host image Docker build | job `build-and-push` (PR #233) — **not yet required** |
| auth email link has just one query | `pnpm test:unit` → `link-de-email-tem-uma-query-so.test.ts` (PR #176) |
| `viewer` blocked on media upload route | `pnpm test:unit` → `rbac-matrix.test.ts` (PR #232) |

---

## 11. What the green of `e2e` does NOT mean

The job `e2e` **is now mandatory** (measured on 2026-08-08:
`gh api .../branches/main/protection --jq '.required_status_checks.contexts'` → `verify,
build-and-size, invariants, e2e`). This paragraph said otherwise until then, and a screening that the
he would measure against the wrong ruler — pass 0 failure mode #1.

But it being mandatory **doesn't** make it proof of journey. He himself prints, in the summary, what is not
cobriu: of the 33 specs, the one that **does not run** is the fresh install on VPS, marked `[P0]` — which is
exactly the product being sold.

Reading `e2e` green as "proven user journey" is false green **declared by the file itself**.
For PR that involves installation or onboarding, the test is pass 5, not the job.

---

## 12. `build` is not a test gate — and is the only one that covers EMIT

**Trigger:** any PR that touches `next.config.ts`, `outputFileTracingIncludes`, `package.json`,
lockfile, or that depends on native binary (`.node`). And **every integration batch**, always.

**Check:** `pnpm build`, using the exit code directly.

**Why the other gates don't work:** `typecheck`, `lint`, `lint:channels`, `test:unit`,
`test:shell` and `test:db` parse or execute **code**. The defect of this class lies at the time of
**emit the artifact** — the `.nft.json`, the standalone, the image. Measured on 09/14/2026: a batch with the
six greens (823 test files, 194 invariant, 1553 bench assertions) broke `build`
in CI with

```
FATAL: An unexpected Turbopack error occurred:
- Is a directory (os error 21)
- Execution of <NftJsonAsset as Asset>::content failed
```

The cause was a glob of `outputFileTracingIncludes` that matched the **platform symbol** that the
pnpm puts it inside `node_modules/.pnpm/<pkg>/node_modules/<escopo>/` next to the actual package. THE
tracer tries to read the symlink as a file to calculate the hash and dies.

**The repair trap**, which applies beyond this case: removing `include` returns the build to green and
**maintains the defect that the PR existed to fix**. Point the glob to the contents of the packets, and
prove both things — that the build passes **and** that the file continues to enter:

```bash
pnpm build && find .next/standalone -name '*.node' -path '*<pacote>*'
```

`imagens-ok` is mandatory in the protection branch and depends on this build, so this line **has**
gate on the IC. What it doesn't have is a gate **before** the CI — and in a batch that costs an entire cycle of
fila.
