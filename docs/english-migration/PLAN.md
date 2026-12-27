# LeadPilot — Full English Migration Plan

**Branch:** `en/full-english` (worktree `D:/lp-wt/W3-04-candidate`)  
**Goal:** A working application with DB, API, routes, code, UI, and prompts 100% in English — no Portuguese anywhere, no Brazil-specific features, no legacy compatibility layers.

## Locked-in Decisions

1. **English only:** No Portuguese UI option or i18n PT catalog.
2. **Comments:** Strip non-essential Portuguese comments (`tools/english-migration/strip-comments.mjs`); translate only essential ones.
3. **Brazil-specific features removed:** Asaas, PIX, CPF/CNPJ, BrasilAPI, LGPD-specific flows.
4. **Tests quarantined:** `tsconfig.typecheck.json` and CI exclude unmigrated tests until Phase 6. Do not migrate legacy tests.

## Rules (Every Phase)

1. One branch (`en/full-english`), one worker, sequential commits. Push after each completed step.
2. Every commit passes `NODE_OPTIONS=--max-old-space-size=8192 pnpm typecheck`, `pnpm lint:channels`, and `pnpm lint:role-rank`.
3. Never weaken security: preserve RLS, `requireRole`, tenant filters on service-role queries, and HMAC/secret guards.
4. Change caller and callee together (DB + API + frontend) — no Portuguese↔English boundary mappers.
5. Reuse `docs/english-migration/maps/` and `tools/english-migration/` for mechanical renames.

## Phases

| Phase | Scope | Exit Criterion |
|---|---|---|
| **1. DB finish + first boot** | Repair `supabase/baseline.sql` (mojibake, `fn_agent_legacy_notice`), fix leftover Portuguese DB callers (`lib/ai/budget/check.ts`, `lib/billing/*`, and all hits from untyped DB-string scan against `maps/05-db/`). Boot locally with Supabase + `pnpm dev`. | App boots cleanly on English DB; core flows (login, lead, stage, inbox) work. |
| **2. API contracts English** | Apply `maps/07-contracts.json` (error codes, audit actions, storage keys, MCP params, AI fields, env vars) and translate API request/response JSON keys together with frontend callers. Delete the 18 Portuguese↔English boundary mappers. | Typecheck 0; boot smoke still green. |
| **3. Routes & paths** | Apply `maps/06-routes.json` and remaining 190 Portuguese paths via `move-paths.mjs`; update `fetch` URLs, `lib/navigation/registry.ts`, `lib/auth/public-paths.ts`, crons, Docker/Caddy. | Typecheck 0; no Portuguese route folders. |
| **4. Identifiers** | Rename ~5,000 Portuguese TS identifiers (82 exported first, then `lib/`, `components/`, `app/`) via `rename.mjs` using `maps/terms.json`. | Typecheck 0; scanner reports 0 Portuguese identifiers in app code. |
| **5. Strings, prompts, comments & Brazil removal** | Translate AI prompts, server messages, emails, PDFs, 23 PT `t()` files; simplify to English-only; strip non-essential Portuguese comments; remove Asaas, PIX, CPF/CNPJ, BrasilAPI, LGPD-specific screens/code. | `scan.mjs summary` = 0 in app code. |
| **6. Verify & ship** | `pnpm build`, `pnpm test:db` (RLS invariants), Docker build/boot, write 5–10 new English Playwright smoke tests, clean up quarantined tests, tag rollback on `main`, merge to `main`. | Full working English product on `main`. |
