# Checkpoint G1 — Exams & Foundation — 2026-07-16
Status: COMPLETE

## 1. Delivered at this stage
| Feature | Title | Commit | Verification |
|---|---|---|---|
| — | main repair: loop/update-feature.ts typecheck | 3e344b8 | gov-verifier PASS 2026-07-16T18:50-03:00 |
| G1-01 | Consolidated CI Gate (gov:verify + ci.yml) | 98eb5e6 | gov-verifier PASS 2026-07-16T19:01-03:00 |
| G1-02 | Postgres disposable: baseline install+update + isolation 2-tenants | 35899ea | gov-verifier PASS 2026-07-16T19:26-03:00 |
| G1-03 | Governance Invariants Suite (7 Axes) | f7a6b3c | gov-verifier PASS 2026-07-16T19:48-03:00 |
| G1-04 | Gap audit: 04/05 specs vs real code (Appendix B) | cedf0ad | gov-verifier PASS 2026-07-16T20:12-03:00 |
| G1-05 | Target data model + role×resource matrix (spec 13 §3-§4) | 5e77e55 | gov-verifier PASS 2026-07-16T20:24-03:00 |
| G1-06 | HUMAN INPUT: product decisions | 20fe969 | gov-verifier PASS 2026-07-16T20:36-03:00 |

## 2. Evidence (proof, not assertion) — G1 phase gates

- **Consolidated green CI**: `pnpm gov:verify` runs `typecheck && lint && test:unit`
  and returned exit 0 in the check (typecheck zero; lint 0 errors; 12 files /
  94 tests). `.github/workflows/ci.yml` created (pull_request + push main, pnpm 9 +
  node 20, same versions as perf.yml), locally validated syntax — not yet
  ran at GitHub because the loop does not push (waits for turning ritual).
- **Postgres disposable**: `pnpm test:db` up pgvector/pgvector:pg17 ephemeral
  (port 127.0.0.1:54329, --rm, trap EXIT), apply stubs prelude Supabase +
  baseline in install (`ON_ERROR_STOP=1`) and update mode. Checker proved:
  broken baseline → exit 3 with teardown running; SIGINT → without container
  orphan; `docker ps` clean after each run.
- **7-axis invariants**: `pnpm test:invariants` → 8 files / 29 green tests
  (22 current state asserts + 7 ratchets `it.fails` with `GAP(Gx)`). Ratchet
  proven in probe: it.fails on already corrected gap leaves the suite RED.
  2-tenant isolation: 9 tests (0 rows cross-org in conversations/messages/
  contacts/crm_leads under role authenticated + claims; UPDATE cross-org → 0 rows).
- **Audit spec 04/05 vs code**: Appendix B of spec 13 with 20 items
  (9 implemented / 5 partial / 6 missing), every line with file:line evidence
  —verifier opened 20/20 quotes and re-ran the missing greps.
- **Target data model**: spec 13 §3 with draft DDL of the 5 structures
  (conversation_assignment_events, assignee_kind, conversations.tags,
  attendant_availability, settings.routing/visibility_mode), each with block
  DIRC; §4 with matrix 11 resources × 4 roles, 7 cells PENDING G1-06 + 1
  PENDING INB-01. Verifier checked 8/8 baseline.sql:line references.
- **Product decisions (G1-06)**: collected from the owner (via chat to Maestro +
  AskUserQuestion) and transcribed in spec 13 — (a) own_and_unassigned;
  (b) manual+round-robin; (c) reuse role agent; (d) immediate transfer
  audited; (e) manager sees individual metrics; INB-01 supervisor §10
  discarded. Matrix §4 with 0 PENDENTEs (verifier checked fidelity
  cell to cell).

## 3. Pending issues (auditable copy of the operational inbox)

- No open issues. INB-01 and INB-02 were answered by the owner in
  2026-07-16 and are CLOSED (answers applied in spec 13 by G1-06,
  verified by gov-verifier).

## 4. Risks observed in construction

- Main's smoke was red at the loop entrance (update-feature.ts itself
  from setup); fixed as a repair session — but indicates that the setup did not run
o smoke before merging.
- `verification.commit` registered as "self" (the sha of the atomic commit itself is
impossible pre-commit); audit by `git log --grep '<ID>'` — registered convention
at progress.md.
- Appendix B: inaccurate pointer in line supervisor §10 (quotes
conversations/[id]/messages/route.ts:38; the actual POST is app/api/v1/messages/
route.ts) — correct conclusion, correct in 1 line in a future session.
- `create policy` from the baseline appendix (migrations 0014/0017) is not idempotent
("already exists" tolerated in update mode) — possible improvement in the baseline.
- ci.yml will only be truly proven in the first push/PR at GitHub (phase turn).

## 5. What the NEXT phase (G2) needs

1. ~~Owner's responses~~ — DONE (INB-01/02 closed, spec 13 without PENDENTEs).
2. Approval: owner authorized via chat (AskUserQuestion 2026-07-16) the creation of the
G1.approved in his name, with direct merge+push (option A).
3. G2-01 can start from the closed matrix of spec 13 §4.

## 6. Phase cost

- 8 sessions (lines `started` from 2026-07-16 in loop/sessions.log): 1 fix
main + 6 features + 1 checkpoint session. Period: 18:39 → 20:37 (~2h).
- Tokens: no measurement per session; implementers/verifiers totaled ~700k tokens
subagents (estimation of orchestrator telemetry).
