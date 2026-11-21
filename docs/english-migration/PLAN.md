# LeadPilot: migrate the whole codebase to English (master plan)

## Context
- **What LeadPilot is:** a private fork of the MIT-licensed DeskcommCRM.
  - Repo: `C:\Users\Asus\DeskcommCRM`. Remote `origin` is `PradeepSomannavar/leadpilot` (private).
- **Done so far:** user-facing text is about 85% English.
  - Branch `feat/english`, head `854d64ba1`, 1 commit not yet pushed.
- **Goal:** everything in English, so a team that doesn't read Portuguese can maintain and release it. That covers UI and messages, backend errors, identifiers, function and type names, comments, docs, the database, tests, scripts and installer, and emails and documents.
- **No compatibility to keep:** there are no users and no installs.

**Owner decisions** (2026-11-21/22):
1. Database: full rename, fresh English schema. The 725-file migration chain is retired.
2. Brand: rename `deskcomm`/`DESKCOMM_*` to LeadPilot.
3. Speed over ceremony:
   - Small steps, **one commit per task**.
   - Quick checks per commit; the full test suite only at the end of each phase.
   - Work tracked in a checklist that any AI model (or a person) can resume from.
   - The 169 not-yet-reconciled test files are fixed in Phase 9, not first. Those tests would be rewritten again by the renames, so fixing them now is wasted work.

Scale (measured):

| Area | Count |
|---|---|
| TS/TSX files | 8,762 (4,605 of them tests) |
| Tables in `baseline.sql` | 248 |
| App route files with Portuguese URL segments | about 99 |
| `lib/` folders with Portuguese names | about 45 of 124 |
| Markdown docs | 604 |
| Shell scripts | 146 |

---

## How any model works this plan (put this text at the top of `docs/english-migration/PLAN.md`)

**Files:**
- `docs/english-migration/PLAN.md`: this plan, copied in during task P0.2.
- `docs/english-migration/TRACKER.md`: one checkbox per task, in the format `- [ ] P3.04 rename lib/cobranca → lib/billing`. A done task becomes `- [x] P3.04 … (abc1234)`.
- `docs/english-migration/maps/*.json`: rename maps (Portuguese name → English name), one file per phase. They are the record of what was renamed and the input to the tools.
- Tools: `C:\Users\Asus\leadpilot-english-work\en\` (outside the repo). Migration tools added later go in `tools/english-migration/` inside the repo, so other machines and models have them too.

**Loop for every task:**
1. `git status` must be clean. Open TRACKER.md and take the **first unchecked** task.
2. Do only that task.
3. Run the task's **quick check** (table below).
4. Tick the task in TRACKER.md in the same commit. Commit as `en(P3.04): rename lib/cobranca to lib/billing`.
5. `git push origin feat/english-code` every ~5 commits, and at every phase end.

**If a task breaks something:**
- Undo with `git revert <sha>`. **Never** use `reset --hard` or force-push.
- Fix forward, then re-tick the task.

**At each phase end:**
- Run the phase gate.
- Tag `en-phase-N`. This is the rollback point.
- Push the branch and the tag.

**Hard rules:**
- Push only to `origin`, which is the private repo. Never open PRs against upstream `melgarafael/DeskcommCRM`.
- Never commit `vitest.en-local.config.ts`.
- Never put the owner's email in anything that leaves the machine.
- Keep these words as they are; they are proper nouns or legal IDs: CPF, CNPJ, LGPD, PIX, CEP, Asaas, BrasilAPI, NOWEB, WAHA.
- **Use one English term per Portuguese word.** Use the glossary in `lib/i18n/traducoes/en.json` and `leadpilot-english-work/f3-catalogo.json`. Core terms:

  | Portuguese | English |
  |---|---|
  | funil | pipeline |
  | etapa | stage |
  | negócio | deal |
  | contato | contact |
  | roteador | router |
  | cobrança | billing |
  | ouvidoria | ombudsman |
  | cadência | cadence |
  | demanda | request |
  | atendimento | service |
  | organização | organization |

- Renames go through tools, never by hand-editing references:
  - **TypeScript:** ts-morph, which updates every import and reference for you.
  - **SQL, shell and Markdown:** a map-driven replace script.

**Quick checks (per commit):**

| Kind of task | Quick check (minutes) |
|---|---|
| Comments, docs, test titles | `git diff --check`; spot-read 3 changed files; for TS files: `pnpm typecheck` (incremental is on, so re-runs are fast) |
| TS renames, moves | `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck` + `pnpm vitest related --run <changed files>` (only the tests that import them) |
| SQL / DB | apply `supabase/baseline.sql` to a throwaway Postgres with `ON_ERROR_STOP=1` + typecheck |
| Shell | `bash -n` on changed scripts |
| Routes | typecheck + `rg` that no old path string is left |

**Phase gate (only at phase end):**
- `pnpm typecheck`, then `pnpm lint` (0 errors).
- `pnpm test:unit`, run with `leadpilot-english-work/en/rodar.sh` because the Windows command line is too long otherwise. Compare against the known-failure list: only Windows-only failures from `fail-base2.txt`, plus not-yet-reconciled files until Phase 9.
- From Phase 5 on, also `pnpm test:db`.
- At phases 7, 8 and 10, also `pnpm test:shell` in a Linux container.
- The full unit run takes 70–90 minutes, so run it **in the background** while the next phase starts. Failures get a fix-forward task added to TRACKER.md.

**Running several AI agents at once:**
- Translation batches (comments, docs) can be split across agents. Each one writes its own `trad-NNN.json` file.
- **Applying** the batches and doing renames is serial, on one branch, by one agent.

---

## Phase 0: freeze and set up (about 20 minutes)
- **P0.1:** Push `feat/english`, which includes `854d64ba1`. Tag `checkpoint/ui-english` and push the tag.
- **P0.2:** Create branch `feat/english-code` from that tag. Add these files and commit them:
  - `docs/english-migration/PLAN.md` (this plan)
  - `docs/english-migration/TRACKER.md` (every task below, unchecked)
  - an empty `maps/` folder
- **P0.3:** Install the tools in the work folder, so the repo's `package.json` is untouched: `cd C:\Users\Asus\leadpilot-english-work && npm i ts-morph`. Then copy the reusable tools into `tools/english-migration/`:
  - `fase3.ts`, the AST string extractor and applier
  - `detector2.ts`, which detects Portuguese vocabulary
  - `sh-strings.js`
  - `rodar.sh`
  - `comparar.js`
  - the glossary
- **P0.4:** Write `tools/english-migration/rename.ts`, a ts-morph driver. It reads `maps/<x>.json` and supports three kinds of entry:
  - `{"symbol": {"file", "old", "new"}}`: rename a symbol everywhere.
  - `{"move": {"from", "to"}}`: move a file or folder and rewrite its imports.
  - a dry-run flag that prints the changes without writing.
- **P0.5:** Write `tools/english-migration/scan.ts`. It lists the Portuguese words left in identifiers, file names, comments, SQL names and Markdown, using `detector2` vocabulary rules. Each phase starts by running it to produce that phase's map, and the final check uses it too.
- Gate: typecheck. Tag `en-phase-0`.

## Phase 1: comments and JSDoc (no behavior risk)
- **Tool:** extend the `fase3.ts` approach to comments.
  - Collect comment ranges per file with the TS scanner.
  - Translate in batches of about 120.
  - Write back by text match, not by position (lesson from Phase 3: positions shift as files change).
  - SQL `--` and shell `#` comments: use a line-based variant of `sh-strings.js`.
- **Tasks, one commit each:**

  | Task | Scope |
  |---|---|
  | P1.01 | `lib/` folders a–c |
  | P1.02 | `lib/` folders d–l |
  | P1.03 | `lib/` folders m–r |
  | P1.04 | `lib/` folders s–z, plus root `lib/*.ts` |
  | P1.05 | `app/api/**` |
  | P1.06 | `app/` everything else |
  | P1.07 | `components/**`, `hooks/**` |
  | P1.08 | `workers/**`, `scripts/**`, root config files |
  | P1.09 | `tests/**` and `*.test.ts(x)` comments |
  | P1.10 | `supabase/baseline.sql` comments |
  | P1.11 | `hostgator-setup-kit/**` and other `*.sh` comments |

- **Gate:** typecheck + lint. Unit tests are optional here, because only comments changed. Tag `en-phase-1`.

## Phase 2: test titles and the 169-file backlog prep
- **P2.01–P2.04:** Translate the first argument of `describe`/`it`/`test`/`it.each`. Split it as tests under `lib/`, `app/`+`components/`, `tests/`, and the rest.
  - Use a codemod derived from `codemod-testes.ts`; its title detection already exists and only needs inverting.
  - Fixture strings that a parser must match (Portuguese spreadsheet aliases, legacy inputs) stay as they are for now.
- **Gate:** typecheck. Tag `en-phase-2`.

## Phase 3: files and folders (move first, so later maps use the final paths)
- **P3.00:** Run `scan.ts` to build `maps/03-paths.json`. Review it, then commit it.
- **Collisions:** if the target name already exists, move the folder in as a subfolder rather than merging files. Example: `lib/relatorios` collides with `lib/reports`, so it becomes `lib/reports/builder/`.
- **One commit per folder (or per small group).** Each move goes through `rename.ts --move`. ts-morph rewrites the imports; then also update:
  - `tsconfig` paths
  - `vitest.config.ts`, `vitest.cercas.ts`
  - Docker and compose paths
  - `docs/architecture/*.json`
  - guard tests that list file paths, such as `tests/unit/navegacao-completude.test.ts` and `tests/unit/mapas-de-arquitetura.test.ts`
- **`lib/` folders** (the map in P3.00 is the full list; these are the starting point):

  | Portuguese | English |
  |---|---|
  | agencias | agencies |
  | agendamento-mensagem | scheduled-messages |
  | ajuda | help |
  | atendimento | service |
  | avisos | notices |
  | cadencias | cadences |
  | campanhas | campaigns |
  | carteira | portfolio |
  | catalogo | catalog |
  | cobranca | billing |
  | conversas | conversations |
  | conversoes | conversions |
  | erros | errors |
  | escalacao | escalation |
  | financeiro | finance |
  | grupos | groups |
  | instalacao | installation |
  | mapas | maps |
  | materiais | materials |
  | metas | goals |
  | modulos | modules |
  | operacao | operations |
  | organizacao | organization |
  | ouvidoria | ombudsman |
  | pagamentos | payments |
  | planilha | spreadsheet |
  | plataformas-de-anuncio | ad-platforms |
  | propostas | proposals |
  | recursos-opcionais | optional-features |
  | relatorios | reports/builder |
  | relogio | clock |
  | retencao | retention |
  | revisao-por-km | mileage-review |
  | tabela-de-valores | price-table |
  | tarefas | tasks |
  | telefonia | telephony |
  | tempo | time |
  | texto | text |
  | variaveis | variables |
  | crm-b2b | crm-b2b (no change) |

- **Other folders and file names:**
  - Subfolders and file names inside `lib/` (`lib/ai/**`, `lib/agent-engine/**`, …)
  - `components/`: campanhas, cobranca, funil, modulos, operacao, recursos-opcionais, relatorios, variaveis
  - `hooks/`, `workers/`, `scripts/`, e.g. `bootstrap-owner.ts` keeps its name and `checar-colisao-de-migration.sh` → `check-migration-collision.sh`
  - `tests/`
- **Page folders under `app/` are NOT moved here.** They are URLs and move in Phase 6. Only non-route files under `app/` move here (`_components`, helpers).
- **Gate:** typecheck, lint, full unit run in the background. Tag `en-phase-3`.

## Phase 4: TypeScript identifiers
- **P4.00:** Run `scan.ts --identifiers`. It lists every declaration whose name contains Portuguese vocabulary, with its file and whether it is exported. An AI fills in the English names into `maps/04-identifiers.json`, which is then reviewed.
- **Exclude serialized keys.** These move in phases 5 and 7:
  - database column and table names
  - JSON wire fields
  - env var names
  - `event_log` kinds
  - audit action strings
  - object keys in `JSON.stringify` / Zod schemas that face an API
- **Commits:**
  - **P4.01…:** exported symbols (functions, classes, interfaces, types, React components), applied with `rename.ts`, one commit per top-level folder (`lib/ai`, `lib/agent-engine`, `lib/billing`, …, `components`, `app`, `workers`).
  - **P4.xx (after those):** local variables, parameters and private helpers, one commit per folder.
- **Dynamic references:** after each commit, `rg` the old name to catch string-keyed registries. Fix those in the same commit. Known registries:
  - `lib/mcp/tools/catalogo/` (renamed in Phase 3)
  - handler maps
  - `vitest.cercas.ts`
  - guard tests that grep source for a name
- **Gate:** typecheck, lint, full unit run in the background. Tag `en-phase-4`.

## Phase 5: database, fresh English schema
- **P5.00:** Extract every name from `supabase/baseline.sql` into `maps/05-db.json`, then review it:
  - tables, columns
  - functions/RPCs, triggers, policies, indexes, constraints
  - CHECK values and stored status strings (`pendente`, `não disparada`, `aberta`, …)
- **P5.01:** Build the new `supabase/baseline.sql` by applying the map with a word-boundary SQL renamer, plus a **clean rewrite**: drop the old migration appendices and keep only the final definition of each object (`pg_dump --schema-only` from a DB built from the current baseline is the easiest clean source). Proof: install it with `ON_ERROR_STOP=1` into a throwaway Postgres.
- **P5.02:** Move `supabase/migrations/` to `supabase/legacy-migrations/` (or delete it), and start a new empty chain.
- **P5.03:** Update the migration doctrine and tools:
  - `CLAUDE.md`, `AGENTS.md`, `docs/doctrine/migrations.md`
  - the collision checker
  - `tests/invariants/*` that read migration files
- **P5.04:** Regenerate `lib/database.types.ts` from the new schema.
- **P5.05…:** Update code by area, one commit each: `.from("…")`, `.select("…")` strings and PostgREST embeds, `.rpc("…")`, `.eq("col")` filters, raw SQL, and status literals:
  - `lib/agent-engine`
  - `lib/ai`
  - `lib/billing`
  - … (by area)
  - `workers`
  - `app/api`
  - `scripts/bootstrap-owner.ts`
  - seeds
  - Typecheck catches most of it. For select strings, the generated types plus `rg` of old names catch the rest.
- **P5.last:** Recreate the local DB from the new baseline, run `bootstrap-owner.ts`, then do a smoke test: log in, then create an organization, a contact, a deal and an agent.
- **Gate:** typecheck, lint, `pnpm test:db` (RLS isolation must pass), full unit run. Tag `en-phase-5`.

## Phase 6: routes and URLs
- **P6.00:** Build `maps/06-routes.json` from the folder names under `app/`. Examples:
  - `app/app/`: ajuda→help, analise→analysis, cadencias→cadences, comandas→tabs, faturamento→invoicing, honorarios→fees, integracao-dados→data-integration, ouvidoria→ombudsman, painel→dashboard
  - top-level: acesso-revogado→access-revoked, cobranca→billing, vitrine-agenda→booking
  - `app/admin/**` and `app/api/v1/**` segments
- **One commit per route group.** Each one updates:
  - `git mv` of the folder
  - every `href`/`router.push`/`redirect`/`fetch` string
  - `lib/navigation/catalogo.ts`
  - `lib/auth/public-paths.ts`
  - `proxy.ts`
  - `scripts/dev-crons.ts` and the scheduler's cron list
  - webhook URLs registered with WAHA, Meta, Stripe and Asaas
  - e2e specs
- **Gate:** typecheck, lint, unit, `pnpm test:e2e`. Tag `en-phase-6`.

## Phase 7: AI and wire contracts
Producer and consumer change in the same commit.
- **P7.01:** JSON fields the AI model fills (`respostas`, `campo`, `valor`, `declaracao`, `escolha`, `esperas`, …) and tool argument names (`produto_codigo`, `material_id`, `cliente_pediu`, …). Remove the prompt lines that say "field names stay in Portuguese".
- **P7.02:** MCP tool names and parameters, API error codes, `event_log` kinds and audit action names.
- **P7.03:** Matching on inbound text: make it English. Keep Portuguese only where Brazilian end users could type it. The default is English plus Portuguese for customer-facing WhatsApp input, English-only elsewhere. This covers:
  - opt-out words (`lib/opt-out/deteccao.ts`)
  - ombudsman replies
  - FAQ markers
  - the team commands RESPONDER/PERGUNTAR
- **P7.04:** Add English patterns to the safety guardrails: clinical claims, urgency, "empty message", uncertainty.
- **Gate:** typecheck, lint, unit, test:db. Tag `en-phase-7`.

## Phase 8: installer, scripts, env, brand
- **P8.01:** Rename scripts, for example `comecar.sh`→`start.sh`, `diagnostico.sh`→`diagnose.sh`, `manutencao`→`maintenance`. Update every caller and the docs.
- **P8.02:** Rename functions and variables inside the kit.
- **P8.03:** Remove the `_i18n.sh` `t()` translation-table machinery. The source text is English now, so `t "…"` can become a plain `echo`.
- **P8.04:** Env and brand:
  - `DESKCOMM_*`→`LEADPILOT_*`
  - GHCR image names in the compose files
  - the `package.json` name
  - `.env.example`, `lib/env.ts`
  - the CI workflows
- **Gate:** typecheck, `bash -n` on all scripts, `pnpm test:shell` in a Linux container, unit. Tag `en-phase-8`.

## Phase 9: tests backlog and fixtures
- **P9.01…:** Re-run the files in `leadpilot-english-work/remaining-current.txt` (the 169-file list) plus any new failures. Reconcile in batches of about 20 with `reconciliar.ts`, one commit per batch. Fix the test when the new English text is right; fix the code when the test exposes a real bug. Never weaken an assertion.
- **P9.last:** Translate fixture display data to English. Remove the Portuguese parser aliases left over from Phase 7.
- **Gate:** the full unit run equals the Windows-only baseline. Tag `en-phase-9`.

## Phase 10: documentation and skills
- **P10.01…:**
  - `README.md`, `CONTRIBUTING.md`
  - `docs/**`, one commit per subfolder
  - `CLAUDE.md`, `AGENTS.md`
  - `.agents/skills/**` and `.claude/skills/**`: rename `deskcomm-*` to `leadpilot-*`
  - `CHANGELOG.md`: `[Não lançado]`→`[Unreleased]`, changed together with the `lib/release/*` parsers and the release workflow
- **How:** extract, translate in parallel, apply. Keep code blocks and paths valid.
- **Gate:** typecheck, unit (the docs guard tests), `pnpm test:shell`. Tag `en-phase-10`.

## Phase 11: final check and release
- Run the full gate: `pnpm test:unit`, `pnpm test:db`, `pnpm test:e2e`, `pnpm test:shell` (Linux), typecheck, lint, `pnpm build`.
- Do a fresh local install from the new baseline. Walk every main screen with Playwright: login, onboarding, inbox, kanban, contacts, agents, connections, settings, admin. Save screenshots in `evidence/english-code/`.
- Run `scan.ts` over the whole repo. The only hits should be words on the allowlist.
- Merge `feat/english-code` into `main` (origin, private) and tag `v1.0.0` as the first LeadPilot release. Later releases are tagged from `main`.

---

## Critical files
- **Schema and types:** `supabase/baseline.sql`, `lib/database.types.ts`
- **Navigation and auth:** `lib/navigation/catalogo.ts`, `lib/auth/public-paths.ts`, `proxy.ts`
- **Env and build config:** `lib/env.ts`, `.env.example`, `docker-compose*.yml`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `vitest.cercas.ts`
- **Installer:** `hostgator-setup-kit/*.sh`, `_i18n.sh`
- **Registries and release:** `lib/mcp/tools/catalogo/`, `lib/release/*`, `.github/workflows/*`
- **Doctrine and docs:** `CLAUDE.md`, `AGENTS.md`, `docs/architecture/*.json`
- **Reused tools:** in `C:\Users\Asus\leadpilot-english-work\en\` (`fase3.ts`, `detector2.ts`, `codemod-testes.ts`, `reconciliar.ts`, `sh-strings.js`, `rodar.sh`, `comparar.js`) and the glossary (`lib/i18n/traducoes/en.json`, `f3-catalogo.json`)

## Verification
- **Per commit:** that task's quick check.
- **Per phase:** the phase gate, then a tag so there is a rollback point.
- **End to end** (from Phase 5 on, and at the end):
  - rebuild the DB from the baseline and bootstrap the owner
  - log in through the browser and create a contact, deal and agent
  - send a WhatsApp test message, and see the AI reply and the deal move
- **Final:** the Phase 11 checklist, plus a clean `scan.ts` run.

## Estimated effort
| Phases | Risk | Time |
|---|---|---|
| 0–2 | Low | A few hours |
| 3–4 | Medium (the compiler is the safety net) | About one long session |
| 5–7 | Highest | One phase per session, full gates each |
| 8–11 | Medium | One to two sessions |

Every commit is small and every phase ends with a tag, so work can stop at any point and any model can pick it up from TRACKER.md.
