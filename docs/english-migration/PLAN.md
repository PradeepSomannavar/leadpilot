# LeadPilot: English migration — master plan (parallel-agent edition)

> **Agents: read [`AGENT-BRIEF.md`](AGENT-BRIEF.md) first, then your ticket.** This file is the map; the brief is the law.
> Ticket board: [`TRACKER.md`](TRACKER.md). Tickets: [`tickets/`](tickets/).

## Goal and context
- **What LeadPilot is:** a private fork of the MIT-licensed DeskcommCRM.
  - Repo: `PradeepSomannavar/leadpilot`.
  - Upstream: `melgarafael/DeskcommCRM`. Never push or open PRs there.
- **Where things stand:** user-facing text is already ~85% English (tag `checkpoint/ui-english`).
- **Goal:** everything in English, so a team that doesn't read Portuguese can maintain it: code comments, identifiers, file and folder names, routes, database, API and AI contracts, tests, scripts, installer, docs.
- **No compatibility to keep:** there are no users and no installs, so database, routes and env names may break.
- **Owner decisions:**
  - Fresh English database schema; the old migration chain is retired.
  - Brand `deskcomm`/`DESKCOMM_*` becomes LeadPilot.
  - Work is done by parallel coding agents in tickets; Claude reviews at the end.

Measured volume (`tools/english-migration/scan.mjs`, 2026-11-22):

| Item | Volume |
|---|---|
| Portuguese comments (after the W0 cleanup) | ~67k unique, 5.2M characters (was ~120k, 19.3M before W0) |
| Local (non-exported) Portuguese identifiers | ~98k |
| Exported Portuguese identifiers | ~13.9k |
| Path segments with Portuguese names | ~385 folders / ~7k path segments |
| Portuguese doc/SQL/shell lines | ~126k |
| Tables in `supabase/baseline.sql` | ~210–248 |

## How the work is split so parallel agents don't collide
1. **File-local work** runs fully in parallel. Each ticket owns an exact file list (`tickets/scope/*.txt`), and no file is in two tickets. This covers comments, test titles, local identifiers and docs.
2. **Cross-cutting renames** (exported names, folders, database, routes, contracts) touch many files at once, so they run in two steps:
   - **Naming tickets** (parallel) only write a JSON rename map in `maps/`. They never touch code, so they can't conflict.
   - **Apply tickets** (serial, one agent at a time) run the map through `tools/english-migration/rename.mjs` and fix what the compiler reports.
3. **Integration:**
   - Every ticket is a branch `en/<TICKET-ID>`, made from the latest `feat/english-code`, with a PR into `feat/english-code`.
   - The owner merges.
   - After each wave, the integrator runs the wave gate and tags `en-wN`.

## Waves (what can run at the same time)

| Wave | Tickets | Parallel? | Starts when |
|---|---|---|---|
| **W0** Comment cleanup ✅ done | Claude, with `strip-comments.mjs`: source comments of 3+ lines shrunk to a ≤2-line summary, test comments of 3+ lines deleted, dead code/banners removed. 20.5M → 5.7M characters | — | done 2026-11-22 (tag `en-w0`) |
| **W1** File-local English | `W1-C01…C24` code (comments, test titles, local identifiers) · `W1-D01…D20` docs · `W1-SH` shell comments · `W1-SQL` baseline.sql comments | **Yes, all 46 at once** | now |
| **W2** Naming maps | `W2-EXP-01…09` exported identifiers · `W2-PATHS` folders/files · `W2-ROUTES` URL segments · `W2-DB-01…05` database · `W2-CONTRACTS` wire names | **Yes, all 18 at once; can run together with W1** | now |
| **W1/W2 gate** | `G1` (integrator) | — | all W1 + W2 merged |
| **W3** Apply renames | `W3-01` exported identifiers → `W3-02` folders/files → `W3-03` new English schema + types → `W3-04a…h` fix code against the new schema (parallel) → `W3-05` DB verification + doctrine → `W3-06` routes → `W3-07` contracts | **Serial**, except W3-04a…h | G1 done |
| **W4** Finishing | `W4-00` generate string scopes → `W4-STR-nn` leftover Portuguese strings (parallel) · `W4-INPUT` inbound text matching + guardrails · `W4-KIT` installer · `W4-BRAND` env/images/package · `W4-RELEASE` changelog + release parsers · `W4-DOCTRINE` CLAUDE.md, AGENTS.md, skills | **Yes** (each owns its files) | W3 done |
| **W5** Test reconciliation | `W5-00` full run + split failures → `W5-T01…` (parallel) | **Yes** | W4 done |
| **W6** Review | Claude: full gates, browser QA, regression fixes, merge to `main`, tag `v1.0.0` | — | W5 done |

Why exported identifiers (W3-01) come before folder moves (W3-02): the W2 maps record the current file paths. Applying them before anything moves keeps every path in the maps valid.

## Gates

**Integrator, at the end of each wave, on `feat/english-code`:**
1. `pnpm install`
2. `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` (must be 0 errors)
3. `pnpm lint` (must be 0 errors)
4. `pnpm test:unit`
   - Compare with the known-failure baseline. Before W5, new failures are expected only where text or names changed.
   - On Windows, run in chunks with `tools/english-migration/legacy/rodar.sh`.
5. From W3-03 on, also `pnpm test:db`.
6. From W4-KIT on, also `pnpm test:shell` (Linux).
7. Tag `en-wN` and push.

**Per ticket:** the checks listed in `AGENT-BRIEF.md` §6. These are fast, scoped checks; the full suite is for wave gates.

## Rollback
- Every ticket is a PR, so a bad one is reverted with `git revert -m 1 <merge-sha>`.
- Wave tags (`en-w1`, …) are restore points.
- Never `reset --hard`, never force-push shared branches.

## Tools (`tools/english-migration/`, own `node_modules`: run `npm install` there once)

| Tool | Use |
|---|---|
| `scan.mjs` | Find Portuguese. Modes: `comments`, `local-identifiers`, `identifiers`, `paths`, `text`. Limit with `--scope <file>` / `--prefix <path>`. Output goes to `tools/english-migration/node_modules/.cache/out/*.json` (kept under node_modules so guard tests that scan the disk ignore it) |
| `rename.mjs` | Apply maps. `moves` (folders/files, rewrites imports and path strings) and `symbols` (TS language-service rename, keeps object keys). `--dry` to preview |
| `make-tickets.mjs` / `make-tracker.mjs` | Regenerate W1 scope files and this board from fresh scans (`CODE_TARGET=450000`) |
| `strip-comments.mjs` / `comment-stats.mjs` | W0 comment cleanup (already applied) and comment statistics. Do not re-run `--write`: guard-dependent files were restored by hand |
| `translate.mjs` | Optional. Bulk translation through the Claude Batch API (needs `ANTHROPIC_API_KEY`). Not required when agents translate themselves |
| `glossary/f3-catalogo.json` | Portuguese→English phrases used in the UI pass, for consistent terms |
| `legacy/` | Tools from the UI pass (chunked vitest runner `rodar.sh`, test reconciler) |
