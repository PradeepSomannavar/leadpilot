# W4 and W5 — finishing (parallel) and test reconciliation (parallel)

> **Active instructions:** use [PLAN.md](../PLAN.md) for scope, prerequisites and checks.
> The named sections below supply technical details only. Historical release instructions are inactive.

Start each from the latest `feat/english-code`, after tag `en-w3`. Each ticket owns the files it names; the W4-STR tickets own their scope files.

**Prompt:**
> Do ticket W4-KIT of the LeadPilot English migration. Read `docs/english-migration/AGENT-BRIEF.md` (§4 is lifted for what your ticket names), then `docs/english-migration/tickets/W4-W5-finish.md`, section W4-KIT.

---

## W4-00 — generate the string scopes (one agent, quick)
1. Extend `tools/english-migration/scan.mjs` with a `strings` mode: Portuguese string, template and JSX text literals in `.ts`/`.tsx`. Port the vocabulary rule from `legacy/detector2.ts`.
2. Extend `make-tickets.mjs` with a `strings` mode. It writes `tickets/scope/W4-STR-nn.txt` (about 25 tickets).
3. **Group each source file with the test files that assert its strings,** so a source file and its tests land in the same ticket. A test imports its source, so use the imports.
4. Commit. The owner then starts W4-STR-01…nn.

## W4-STR-nn — leftover Portuguese strings (parallel)
**Scope:** `tickets/scope/W4-STR-nn.txt`.

- **Translate to English, in source and in the tests that assert them:**
  - log messages, error messages
  - internal labels
  - fixture display data
  - prompt text sent to the AI (keep meaning; the agents must still behave the same)
  - email/PDF text not yet English
- **Keep:**
  - DB values and wire names (already renamed in W3)
  - user-input matchers (that's W4-INPUT)
  - `lib/i18n/traducoes/*.json`
- **Check:** typecheck, and vitest on the scope's tests plus `vitest related`.

## W4-INPUT — text matched against what users type
**Files:**
- `lib/opt-out/deteccao.ts` (or its renamed path)
- the ombudsman WhatsApp reply matcher
- `lib/ai/rag/ingest/faq.ts` markers
- team-reply commands RESPONDER/PERGUNTAR
- guardrail regexes (clinical claims, urgency, empty message, uncertainty)
- the keyword lists used for handoff and classification

**Rule:**
- Make English the primary language.
- **Keep the Portuguese patterns alongside** wherever a Brazilian end customer can type them (WhatsApp input), because LeadPilot is sold in Brazil too.
- Add English equivalents to every safety guardrail.
- Add a test per matcher that covers both languages.

## W4-KIT — installer and scripts
**Files:** `hostgator-setup-kit/**`, the root `*.sh`, `scripts/*.sh`.

- **Rename** Portuguese function and variable names inside scripts. Use one map per script and apply with care: bash has no compiler, so `rg` every name.
- **Remove the `_i18n.sh` `t()` translation machinery.** The source text is English now: `t "…"` becomes the plain string, and the `_ES`/`_EN` tables go.
- Script file names were already moved in W3-02. Check that every caller and doc uses the new names.
- **Check:**
  - `bash -n` on every script
  - `pnpm test:shell` on Linux (Docker)
  - a dry install in a container if possible

## W4-BRAND — env, images, package
- Apply `envVars` and `images` from `maps/07-contracts.json`:
  - `lib/env.ts`, `.env.example`
  - compose files, setup kit
  - `.github/workflows/*`
  - `package.json` `name`
  - Docker labels
  - docs
- Keep upstream image names (WAHA, Redis, Caddy, srh) unchanged.
- **Check:** typecheck, unit, `pnpm test:shell`, `docker compose -f docker-compose.prod.yml config` renders.

## W4-RELEASE — changelog and release tooling
- `CHANGELOG.md`: translate the prose, and change the headings (`## [Não lançado]` → `## [Unreleased]`, Portuguese section names → English) **together with** the parsers in `lib/release/*`, `scripts/cortar-release.ts`, `.github/workflows/release.yml` and the `.changes/` fragment schema.
- **Check:** `pnpm release:conferir` (or its renamed script) and the release unit tests pass.

## W4-DOCTRINE — CLAUDE.md, AGENTS.md, skills
- Translate `CLAUDE.md` and `AGENTS.md` to English. Keep every rule; update paths and names to the renamed ones; add the new migration chain from W3-05.
- Rename the skills `.agents/skills/deskcomm-*` → `leadpilot-*` (names and contents), then regenerate the `.claude/skills/` mirror with the repo's script (see `scripts/instalar-guias.sh`).
- **Check:** the unit tests that read these files (`grep -rl "CLAUDE.md\|AGENTS.md\|skills/" tests/unit`).

---

## W5-00 — full run and split (one agent)
1. On `feat/english-code` after W4: run `pnpm test:unit` (on Windows use the chunked runner `tools/english-migration/legacy/rodar.sh`) plus `pnpm test:db`.
2. List the failing files. Split them into `tickets/scope/W5-Tnn.txt` of about 20 files each, keeping files that test the same module together.

## W5-Tnn — reconcile failing tests (parallel)
For each failing test, decide whether the test or the code is wrong.
- If the new English text or name is right, update the test.
- If the test exposes a real bug from the migration (a missed consumer, a renamed key), fix the code, even outside scope. Say so in the PR.
- **Never** weaken or delete an assertion to make it pass.

Done when every file in the scope passes and typecheck is clean.

## W6 — final review (Claude)
1. Full gates: unit, db, e2e, shell, typecheck, lint, build.
2. A fresh install from the baseline, then a Playwright walkthrough of every main screen, with screenshots in `evidence/english-code/`.
3. `scan.mjs` over the whole repo, clean apart from the allowlist.
4. Fix regressions. Merge `feat/english-code` into `main`. Tag `v1.0.0`.
