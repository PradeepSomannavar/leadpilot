---
type: harness-audit
project: DeskcommCRM
status: draft
last_updated: 2026-07-29
generated_by: documentation audit (Claude Code) — file, CI and configuration verification
confidence: alta (todos os itens verificados por leitura direta de arquivo/config; nenhum comando executado)
audited_against: origin/main @ 789dfa6 (v1.0.0, 2026-07-29)
---

# Harness audit — DeskcommCRM

> # ⚠️ THIS DOCUMENT IS A PORTRAIT, NOT TODAY'S STATE
>
> **It describes `origin/main` in commit `789dfa6` (v1.0.0, 2026-07-29).** The numbers,
> counts and verdicts below check **against that commit** — not the one in the
> `main` now. Between them there are **1,014 commits and 71 migrations** (measured on 2026-08-14).
>
> **Nothing here is maintained.** It is deliberate, and it is the honest alternative: a never-dated portrait
> lies, while a document updated once lies again the following week — and without
> warning, because the recent update makes the reader trust more.
>
> **Before acting on any line, review.** An audit on 2026-08-14 found
> 20 outdated statements in this file alone — several saying something is missing that already was
> done. The measurement commands for each are in
> [`audits/2026-08-14-afirmacoes-de-estado.md`](audits/2026-08-14-afirmacoes-de-estado.md).
>
> Do you need the status now? Measure at the source. For what this document cites most:
>
> ```bash
> gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
>   --jq '.required_status_checks.contexts'      # os checks obrigatórios
> pnpm typecheck && pnpm lint && pnpm lint:channels && pnpm test:unit && pnpm test:shell
> ```



"Harness" = the infrastructure that allows a human or agent to install, understand,
change and **verify** the project safely. A weak harness does not impede work;
it makes the work unverifiable, and that's where regression comes in without anyone seeing it.

Nothing here has been executed — auditing is read-only by instruction. All items were
verified by reading the file, config and workflow.

---

## Maturity level: **H4 — Ready for agents**

| Level | Verdict | Evidence |
|---|---|---|
| H0 — Undocumented | overcome | 119 docs in `docs/`, 302-line README in 3 languages, PRDs, specs, `CHANGELOG.md` |
| H1 — Documentado | ✅ | `README.md`, `ARCHITECTURE.md`, `VISION.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md` (Keep a Changelog + SemVer) |
| H2 — Reproducible | ✅ | Quickstart in README, `docs/SETUP.md`, `.nvmrc` (22), `packageManager` fixed, `pnpm-lock.yaml`, `docker-compose.yml`, `install.sh` from self-host kit, `baseline.sql` |
| H3 — Verifiable | ✅ | `lint` + `typecheck` + `test:unit` + `build`; CI runs top 3 in PR |
| H4 — Agent Ready | ✅ | `CLAUDE.md` strong doctrinal; `AGENTS.md` **created in this audit**; extensive technical documentation; **and the IC runs the RLS isolation gate** (job `invariants` → `pnpm test:db`) |
| H5 — Advanced automation | ⚠️ **partial** | Reliable CI and isolated environment ✅ (ephemeral Postgres pg15, worktrees, gov-loop with maker≠checker and hash-check). Missing: **1 of the 46 E2E specs outside CI** (45 run via `e2e.yml`, **mandatory since 2026-08-08**; the one outside is `vps-fresh-onboarding`, which is precisely the P0), `format:check` outside CI, and the single local command (`gov:verify`) does not cover `test:db`/`test:e2e`. *(Numbers recounted on 2026-08-14 @ `741c4ec8`; the previous wording — "4 of 32, non-mandatory" — rotted.)* *(Note of 2026-09-19: `vps-fresh-onboarding` is no longer outside — since PR #983 it runs in `SPECS_PARTE_4`. What is outside today: see the note right below "What separates it from H5".)* |

**Why H4 and not H5:** the audit instruction is explicit — do not assign level only
because the files exist, evaluate whether the process is implemented. Here it is: the gate of
multi-tenant isolation runs in CI as a named check, in a parallel job, applying
`baseline.sql` in install **e** update mode against a disposable Postgres. That's the
process working, not the intention.

What separates it from H5 is narrow: **16 of the 19 E2E do not run on CI** (`e2e.yml` covers `smoke`, `auth` and `error-pages` since 2026-07-30) — from the outside they follow
`vps-fresh-onboarding.spec.ts`, which protects the first impression that the doctrine classifies
as the most critical product path. And `pnpm gov:verify`, the single command an agent
naturally uses it as a ready criterion, **does not** include `test:db` nor `test:e2e`: the CI
catches what he misses, but only after the push.

> **Note of 2026-09-19 (PR #983):** the `vps-fresh-onboarding.spec.ts` mentioned above as outside the
> CI started to run on `SPECS_PARTE_4` of `e2e.yml`. In PR that reaches `e2e` (rule in
> `scripts/pr-alcanca-o-e2e.sh`), green now covers the fresh installation journey; in PR
> that skips the parts, still not showing any screen. The paragraph above is a snapshot from before
> and it stays as it is. What is left out today is not read in this document — measure:
>
> ```bash
> git show origin/main:.github/workflows/e2e.yml | \
>   python3 -c "import sys,re; y=sys.stdin.read(); print(sorted({s for _,c in re.findall(r'(FORA_DO_CI):\s*>-\n((?:[ ]{8,}.*\n)+)',y) for s in re.findall(r'[a-z0-9-]+\.spec\.ts',c)}))"
> ```

**What drives this project forward and is unusual in an open-source CRM:** written doctrine and
specific (`CLAUDE.md`), Definition of Done of 13 items, **56 invariant files
bank**, `baseline.sql` install+update gate on a disposable Postgres running on CI,
Visual QA doctrine with cool VPS-style environment, and a QA governance machine
agents (`loop/`) with maker≠checker and hash-check.

---

## The 20 items

Legenda: ✅ existing and functional · ⚠️ existing but incomplete · ❌ not identified · 💡 recommended

| # | Item | Status | Evidence/gap |
|---|---|---|---|
| 1 | Useful README | ✅ | 302 lines: what it is, 5 min quickstart, stack, structure, tests, roadmap, support. Translated (EN/ES). More `CHANGELOG.md` with "⚠️ Requires attention" warning per version, aimed at those running VPS |
| 2 | Installation Instructions | ✅ | README §Quickstart + `docs/SETUP.md` + `docs/deploy-selfhost/` + `docs/deploy-hostgator/` + `install.sh` |
| 3 | Runtime version defined | ✅ | `.nvmrc` = 22, `engines.node >=22`, `packageManager: pnpm@9.15.9`, and the CI uses `setup-node@v7` with Node 22 — aligned |
| 4 | Lockfile | ✅ | `pnpm-lock.yaml`, and both CI jobs use `--frozen-lockfile` |
| 5 | `.env.example` | ⚠️ | There is (+ `.env.hostgator.example`), but **6 vars of `lib/env.ts` are still missing**, including 3 secrets: `IMPERSONATE_COOKIE_SECRET`, `INTERNAL_CRON_SECRET`, `LGPD_SIGNING_KEY` (+ `LGPD_DPO_EMAIL`, `LGPD_EXPORT_EXPIRES_HOURS`, `NUVEMSHOP_ENABLED`) |
| 6 | Development command | ✅ | `pnpm dev`. Note: `docs/testing/` documents that fresh E2E requires `build` + `start`, not `dev` |
| 7 | Build command | ✅ | `pnpm build`; exercised in the `perf.yml` workflow |
| 8 | Lint command | ✅ | `pnpm lint` (eslint), runs on CI |
| 9 | Format command | ✅ | `pnpm format` / `format:check` (Prettier). ⚠️ `format:check` **not on CI** |
| 10 | Type checking | ✅ | `pnpm typecheck` (`tsc --noEmit`, TS 6 strict), runs on CI |
| 11 | Unit tests | ✅ | 221 files `*.test.ts(x)`; `pnpm test:unit` on CI |
| 12 | Integration Tests | ✅ | **56 files** of invariants in `tests/invariants/` + `tests/api/`. Deleted from `test:unit` on purpose (`vitest.config.ts:12`) and run by CI job `invariants` via `pnpm test:db` |
| 13 | E2E Tests | ⚠️ | 20 specs Playwright. **10 run on CI** (`e2e.yml`, not yet mandatory), including P0 `vps-webhook-outbound-ssrf`; P0 `vps-fresh-onboarding` is still out (issue #63) *(Note from 2026-09-19: since PR #983 it runs on `SPECS_PARTE_4` — see the note just below "What separates it from H5".)* |
| 14 | Single check command | ⚠️ | `pnpm gov:verify` = `typecheck && lint && test:unit`. **Omits `test:db` and `test:e2e`** — green locally does not mean verified. The CI covers `test:db`, but only after the push |
| 15 | CI running checks | ✅ | `ci.yml` has 2 jobs: `verify` (typecheck + lint + test:unit) and **`invariants` (`pnpm test:db` — RLS isolation + governance invariants, in a parallel job with a 20min timeout)**. Missing E2E and `format:check`. `perf.yml` does build + bundle size; `publish-image.yml` publishes on GHCR |
| 16 | Protection against secrets | ⚠️ | `.gitignore` covers `.env*` (except for `.example`) and Sentry has `beforeSend` that sanitizes PII. **No** gitleaks/trufflehog on CI, **no** pre-commit hook |
| 17 | Architectural documentation | ✅ | `ARCHITECTURE.md` (1 page) + `docs/specs/` (16 docs with schema and payloads) + `docs/architecture/agent-turn` + `graphify-out/` |
| 18 | Rules for AI agents | ✅ | `CLAUDE.md` doctrinal (non-negotiable conventions, anti-patterns, migration/QA/branch doctrines), `.claude/agents/` with specialized fleet, `loop/` with maker≠checker. **`AGENTS.md` created in this audit** — previously, non-Claude agents entered without context |
| 19 | Task Completion Criteria | ✅ | Definition of Done of 13 items in `CLAUDE.md`; `docs/doctrine/sistema-vivo.md` with the Living System Checklist; PR template with checklist |
| 20 | Reproducible environment | ✅ | `docker-compose.yml` (dev), `.prod.yml`, `Dockerfile` + `Dockerfile.worker`, `baseline.sql` self-healing covering up to migration 0092, `scripts/test-db.sh` with Postgres ephemeral pg15 running on CI. ⚠️ Fresh environment recipe has pitfalls that only exist in doc (`node_modules` real and not symlink, outside of `/tmp`) — reproducible, but with tacit knowledge |

---

## Correction plan, by cost × benefit ratio

Ordered by return. Nothing here was applied — the audit does not change CI, `package.json`
no code.

### ✅ ALREADY DONE — `pnpm test:db` on CI

It was the main finding of the first pass of this audit, and it was **out of date**:
`origin/main` already brings the job `invariants` to `ci.yml` running `pnpm test:db` in parallel to
`verify`, with a 20min timeout and comment explaining the choice of the separate job. Stay
registered as corrected, not pending.

### 1. Add E2E to CI (or a nightly workflow) 🔴 · cost: ~30 lines

Biggest hole remaining. `vps-fresh-onboarding.spec.ts` protects the first impression, which
doctrine classifies as the most critical path of the product, and
`vps-webhook-outbound-ssrf.spec.ts` is the only automated SSRF guard proof. Rotate
in PR it can be slow; a nightly workflow + manual trigger already eliminates silent regression.

> **Note from 2026-09-19:** the two specs that this item mentions entered the mandatory CI, in PR — no
> num nightly: `vps-webhook-outbound-ssrf.spec.ts` entered first (item 13 in the table above), and
> `vps-fresh-onboarding.spec.ts` entered PR #983, `SPECS_PARTE_4`. What's still left out:
> see the note just below "What separates it from H5".

### 2. Rename/strengthen single command 🟠 · cost: 2 lines

Two options: (a) `gov:verify` now includes `test:db` (requires Docker on every machine
dev), or (b) keep `gov:verify` as the fast loop and create `verify:full` =
`gov:verify && test:db`, with `AGENTS.md` and the DoD pointing to `verify:full` as
merge criteria. **I recommend (b)** — preserves fast looping and makes the difference explicit.

### 3. Completar `.env.example` 🟠 · custo: 6 linhas

The 6 missing vars, with commentary on which ones are mandatory. The 3 secrets are the case
grave: whoever installs them doesn't know they need to generate them.

### 4. Add secret scan in CI 🟡 · cost: ~10 lines

`gitleaks` as step. Open-source project with evidence screenshots being committed
there is a real risk of accidental leakage.

### 5. `format:check` no CI 🟡 · custo: 2 linhas

The script exists and is not exercised.

---

## Could not be confirmed

- If `typecheck`/`lint`/`test:unit` **pass today** — the `node_modules` of this checkout is
incomplete (70 packages, without `typescript`) and the audit does not install dependencies. All
status "✅" in items 8, 10, 11 and 12 refers to the *existence and configuration* of the command and
of the CI job, **not** to an observed green run.
- Historical CI success rate — we did not query the GitHub Actions API. We know that the
job `invariants` exists; We don't know if it's happening.
- Test coverage in % — configured in Vitest (`provider: v8`), never collected here.
- If GitHub's branch protection rules require both green checks for merge — it is
remote repository config, invisible at checkout. **This decides whether the RLS gate is
blocking or just informational**, and is the most important open question about the harness.

---

## Method note

The first pass of this audit ran against a local checkout **556 commits ago**
`origin/main`, and therefore reported "RLS gate outside the IC" as the main finding — when
It was already fixed in production. The above numbers and verdicts were all recounted against
`origin/main @ 789dfa6`. Registered here because branch hygiene doctrine
(`CLAUDE.md`) exists exactly to avoid this: **`git fetch` before auditing, not after.**
