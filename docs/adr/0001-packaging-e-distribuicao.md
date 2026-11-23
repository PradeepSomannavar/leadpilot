# ADR-0001 — DeskcommCRM Packaging and Distribution

- **Status:** accepted
- **Date:** 2026-08-13
- **Context measured at:** `f9abedd0` (`main`)
- **Resulting doctrine:** [`docs/doctrine/packaging.md`](../doctrine/packaging.md)

> **Numbering note.** This is the first ADR as a standalone file in the repo. There is already a
> sequence `ADR-01`…`ADR-12` **inside** `docs/specs/09-spec-frontend-backend-integration.md`,
> limited to frontend decisions and cited by number in other specs. Files in `docs/adr/` use
> **four digits** (`ADR-0001`) to avoid colliding with that numbering. If the two sequences
> are ever combined, this one will be renumbered.

---

## Context

DeskcommCRM is distributed as self-hosted software: monetization comes from selling a VPS with the
system installed, and the installer's experience **is** the product. This makes the distributed artifact —
image, Compose configuration, and kit — part of the contract, not an infrastructure detail.

An external packaging consultancy concluded that "the packaging architecture does not exist yet."
Repository investigation showed the opposite: it has existed since 2026-07-02, with
258 publishing workflow runs and 4 releases. What was missing was not the pipeline but the
**rule** for what belongs in it, and a check that enforces it.

The external diagnosis also contained material errors, listed in §Corrected Errors, and missed the
most costly defect, which was the actual reason for writing this doctrine.

## Decisions

### D1 — The namespace is `ghcr.io/melgarafael/*`. No migration to an organization.

**Chosen because** this is the namespace CI already publishes to (`IMAGE_NAME: ${{ github.repository }}`),
which Compose already uses and, crucially, which `install.sh` and `update.sh` **write as a
literal string to every customer's `.env`**.

Changing namespaces is not a repository rename: it invalidates `APP_IMAGE` across the fleet. The
`update.sh` already on those VPS disks would keep constructing image references with the old
namespace (the namespace string is in the local script), and none would receive the fix —
the classic problem of updating the updater.

**Measured cost of a future migration:** the namespace is in one constant
(`IMG_NS` in `hostgator-setup-kit/_common.sh`), each service default in `docker-compose.prod.yml`,
`.env.hostgator.example`, and the docs — **plus** the `.env` of every running installation,
which no commit can reach. `tests/unit/namespace-das-imagens.test.ts` checks internal
consistency; in CI, the independent check in
`tests/unit/namespace-das-imagens-runtime-owner.test.ts` compares the owner in `IMG_NS` with
`GITHUB_REPOSITORY_OWNER`, a runner value that does not come from the PR checkout. Since
18/09/2026, the first test defers to the second: it does not enforce the namespace on runs
**within a fork** (owner decision, option (a) — a fork publishing its own images is not our
defect), but still enforces it against upstream. Recheck before citing this paragraph:
`grep -rln "ghcr.io/melgarafael" --exclude-dir=node_modules .`

**We would reconsider if:** the project gained maintainers who need to publish without
personal credentials, or the repository changed owners. In that case, the migration is
**additive**: publish to both namespaces for at least one minor release, have `update.sh`
rewrite `APP_IMAGE` automatically, and keep the old namespace until the fleet has migrated.
Never do an abrupt cutover.

### D2 — Packages and the question each answers

| Package | Question | Status |
|---|---|---|
| `deskcommcrm` | "what does the user install?" | exists since 2026-07-02 |
| `deskcomm-worker` | "what runs 24/7 outside requests?" | **created here** |
| `deskcomm-scheduler` | "what triggers the cron jobs?" | **created here** |

All three meet the criteria for separation: a distinct consumer (its own container), a distinct
execution model (long-running, cron, or request/response), and a build cost currently borne
by the customer. Their release cycles are **coupled** — all three ship together with the same
tag — because they share a repository and database migration. Independent versioning would
create a compatibility matrix nobody needs.

### D3 — Publish `deskcomm-worker`; do not merge it into the app image

The worker runs TypeScript directly through `tsx` (`workers/agent-worker/main.ts`), while the
app image uses `.next/standalone`, which contains neither `tsx` nor the TypeScript source.

**Rejected alternative:** merge both into one image with different `command:` values. This would require
compiling the worker (tsup/esbuild) and embedding the bundle in the standalone build — an actual
code change on a critical path to save one image. **Publishing what already exists is the
smallest change that solves the problem**, and `Dockerfile.worker` stays exactly as it is.

**We would reconsider if:** the worker image size became a real operational problem
(it currently includes devDependencies because `tsx` needs them), or if a second worker were
introduced. A compiled bundle would then be worth the cost.

### D4 — Create `stable`; do not change the meaning of `latest`

In this project, `latest` points to the **tip of `main`**, not the most recent release. The name
sets an expectation that the configuration does not meet, and fresh installations inherited that
mismatch.

The `enable={{is_default_branch}}` rule alone did not enforce even that meaning: it also evaluates
to true on a tag push, so every release moved `latest` and the channel switched between meanings.
The workflow now restricts it to `ref_type == 'branch'`.

**Rejected alternative:** redefine `latest` as the most recent release. That would be more accurate
semantically but **would break production**: installations running the tip of `main` would silently
downgrade on the next `up -d`, running an older app against an already-migrated database. We prefer
an imperfect name to an automatic downgrade.

So `stable` identifies the latest release. Customer installations use neither tag: they use the
version number (invariant 3).

### D5 — `pull_policy` follows tag mutability

Measured: with `always`, if the registry does not respond for that reference, `up -d` fails and
the container **does not start**, even with the image on disk. With `missing`, it starts.

Now that installations start pinned to an immutable tag, `always` no longer protects them and
instead ties the customer's CRM availability to GHCR availability. Pinned installations use
`missing`; moving channels still use `always`.

### D6 — What was deliberately rejected

| Rejected | Why | Reconsider if |
|---|---|---|
| **Republish WAHA / WAHA Plus** | it is licensed; redistributing a third-party binary in our image creates legal liability around the product's most critical dependency | never while the license remains the same |
| **Republish Redis, Caddy, `srh`, `postgres`** | adds no value; a pinned upstream tag is strictly better | one of them is abandoned and we need to maintain a fork |
| **`deskcomm-base`** | a base image does not solve the expensive Next.js build; CI's buildx cache does, and it is already enabled (`cache-from: type=gha`). The only candidate for sharing is `ffmpeg`, which does not justify the indirection | 3+ of our images start sharing the same system dependencies |
| **`deskcomm-migrate` one-shot** | the consultancy proposed it to replace `supabase db push` on the implementer's machine, a workflow that **does not exist** in this project. `install.sh` and `update.sh` already apply `supabase/baseline.sql` through an ephemeral `postgres:17-alpine` container on the VPS, without a CLI or human intervention. This package would solve an already-solved problem | plain psql can no longer apply the baseline |
| **Migrate namespaces** | see D1 | see D1 |
| **Change the meaning of `latest`** | see D4 | never without a major release and a migration path |

## Consequences

**We gain:** the fleet stops running frozen worker code, each installation's version can be
identified and observed, and an update can be reversed by changing one line in `.env`.

**What we do not gain yet:** the image check only blocks merges once `imagens-ok` is required by
branch protection. That cannot happen until this work lands on `main`, or every open PR would be
blocked. Until then, the job runs on PRs and reports results without blocking.

**We pay:** publishing three images instead of one (same CI run, no process overhead) and adding
one rule to the Definition of Done.

**We assume:** version-tag immutability is a **process** guarantee, not a configuration setting —
GHCR does not enforce it. If that becomes a problem, enable protection in the registry rather than
changing the doctrine.

## Errors corrected in the external diagnosis

These errors are recorded because the consultancy did not have access to `.github/workflows/` or
the repository history, and an uncorrected diagnosis becomes a premise for future decisions.

| Claim | What the measurements showed |
|---|---|
| "The repository's `Packages` is empty" | 10 tags are published and public; anonymous `tags/list` responds, and the `latest` manifest returns 200. Likely cause of the error: `gh api users/…/packages` returns **403** without `read:packages` scope — lack of visibility was mistaken for absence |
| "Compose points to `ghcr.io/deskcommcrm/deskcommcrm`" | it points to `ghcr.io/melgarafael/deskcommcrm`. The `deskcommcrm` organization does not exist (404). The string appeared in a `git clone` command in `docs/deploy-selfhost/README.md` — a broken link fixed here |
| "There is no publishing workflow" | it has existed since 2026-07-02; 258 runs, 252 passing |
| "The OCI `LABEL` is missing, so the package is orphaned" | right premise, wrong consequence: `metadata-action` injects the labels on push, and the published image has the correct `image.source`. The package is linked to the repository |
| "Installation takes 4 GB and 4–34 minutes to build" | the app is not built during installation: `install.sh` runs `dc pull`. The 4 GB are for operation. "4–34 min" does not appear in the repository |
| "`update` runs `supabase db push` with the implementer's CLI" | the kit never invokes the Supabase CLI; an ephemeral psql process on the VPS applies the schema |
| "`latest` + `always` changes versions on restart" | measured: `docker compose restart` preserves the container and image ID. The actual trigger is `up -d`, and the repository already documented this failure mode in `_common.sh:294-299` |

**The most costly defect the consultancy missed:** the `worker` service had only `build:`, no
`image:`. It was built on every customer's VPS and **never updated** by `update.sh`, freezing
the AI agent runtime at the code from installation day. This is invariant 1 of the doctrine.
