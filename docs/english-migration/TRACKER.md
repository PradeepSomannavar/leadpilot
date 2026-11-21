# English migration — tracker

Rules: read `PLAN.md` first. Take the FIRST unchecked task, do only that, run its quick check,
tick it here **in the same commit** as `- [x] Pn.nn … (short-sha of previous commit or "this")`,
commit as `en(Pn.nn): <summary>`. Push every ~5 commits. Phase end = gate + tag `en-phase-N`.
New tasks discovered mid-phase (fix-forward, extra folders) are appended to the current phase.

Branch: `feat/english-code` (from tag `checkpoint/ui-english` = `854d64ba1`).

## Phase 0 — freeze and set up
- [x] P0.1 push `feat/english`, tag `checkpoint/ui-english`
- [x] P0.2 branch `feat/english-code`, add PLAN.md + TRACKER.md + maps/
- [x] P0.3 install ts-morph in work folder; copy reusable tools into `tools/english-migration/`
- [x] P0.4 write `tools/english-migration/rename.ts` (symbol rename + move, dry-run)
- [ ] P0.5 write `tools/english-migration/scan.ts` (Portuguese leftovers report)
- [ ] P0.gate typecheck; tag `en-phase-0`

## Phase 1 — comments and JSDoc
- [ ] P1.00 comment extract/apply tool (TS scanner; line-based for SQL/shell)
- [ ] P1.01 lib/ a–c
- [ ] P1.02 lib/ d–l
- [ ] P1.03 lib/ m–r
- [ ] P1.04 lib/ s–z + root lib/*.ts
- [ ] P1.05 app/api/**
- [ ] P1.06 app/ (rest)
- [ ] P1.07 components/**, hooks/**
- [ ] P1.08 workers/**, scripts/**, root config
- [ ] P1.09 tests/** and *.test.ts(x)
- [ ] P1.10 supabase/baseline.sql comments
- [ ] P1.11 hostgator-setup-kit/** and other *.sh
- [ ] P1.gate typecheck + lint; tag `en-phase-1`

## Phase 2 — test titles
- [ ] P2.00 title codemod
- [ ] P2.01 tests under lib/
- [ ] P2.02 tests under app/ + components/
- [ ] P2.03 tests under tests/
- [ ] P2.04 remaining tests
- [ ] P2.gate typecheck; tag `en-phase-2`

## Phase 3 — files and folders
- [ ] P3.00 build + review `maps/03-paths.json`
- [ ] P3.01… one task per folder move (expand from the map when P3.00 is done)
- [ ] P3.gate typecheck + lint + full unit (background); tag `en-phase-3`

## Phase 4 — TypeScript identifiers
- [ ] P4.00 build + review `maps/04-identifiers.json`
- [ ] P4.01… exported symbols, one task per top-level folder (expand after P4.00)
- [ ] P4.xx local identifiers, one task per folder
- [ ] P4.gate typecheck + lint + full unit (background); tag `en-phase-4`

## Phase 5 — database (fresh English schema)
- [ ] P5.00 build + review `maps/05-db.json`
- [ ] P5.01 new English `supabase/baseline.sql` (clean, installs with ON_ERROR_STOP=1)
- [ ] P5.02 retire `supabase/migrations/`, start new chain
- [ ] P5.03 migration doctrine + collision checker + invariants that read migrations
- [ ] P5.04 regenerate `lib/database.types.ts`
- [ ] P5.05… update queries by area (expand after P5.04)
- [ ] P5.last local DB rebuild + bootstrap-owner + smoke
- [ ] P5.gate typecheck + lint + test:db + full unit; tag `en-phase-5`

## Phase 6 — routes and URLs
- [ ] P6.00 build + review `maps/06-routes.json`
- [ ] P6.01… one task per route group
- [ ] P6.gate typecheck + lint + unit + e2e; tag `en-phase-6`

## Phase 7 — AI and wire contracts
- [ ] P7.01 AI JSON fields + tool argument names
- [ ] P7.02 MCP tool names/params, API error codes, event_log kinds, audit actions
- [ ] P7.03 inbound text matching (opt-out, ombudsman, FAQ, team commands)
- [ ] P7.04 English guardrail patterns
- [ ] P7.gate typecheck + lint + unit + test:db + test:shell; tag `en-phase-7`

## Phase 8 — installer, scripts, env, brand
- [ ] P8.01 script file names + callers
- [ ] P8.02 kit function/variable names
- [ ] P8.03 remove `_i18n.sh` t() machinery
- [ ] P8.04 DESKCOMM_* → LEADPILOT_*, image names, package name, workflows
- [ ] P8.gate typecheck + bash -n + test:shell + unit; tag `en-phase-8`

## Phase 9 — tests backlog and fixtures
- [ ] P9.01… reconcile batches of ~20 (expand from remaining-current.txt + new failures)
- [ ] P9.last English fixtures; drop leftover Portuguese parser aliases
- [ ] P9.gate full unit == Windows-only baseline; tag `en-phase-9`

## Phase 10 — documentation and skills
- [ ] P10.01 README.md, CONTRIBUTING.md
- [ ] P10.02… docs/** one task per subfolder (expand)
- [ ] P10.xx CLAUDE.md, AGENTS.md
- [ ] P10.xx skills deskcomm-* → leadpilot-*
- [ ] P10.xx CHANGELOG headings + lib/release parsers + release workflow
- [ ] P10.gate typecheck + unit + test:shell; tag `en-phase-10`

## Phase 11 — final check and release
- [ ] P11.01 full gate (unit, db, e2e, shell, typecheck, lint, build)
- [ ] P11.02 fresh install + Playwright walkthrough, evidence/english-code/
- [ ] P11.03 scan.ts clean (allowlist only)
- [ ] P11.04 merge to main, tag `v1.0.0`
