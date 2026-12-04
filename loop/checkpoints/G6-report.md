# Checkpoint G6 — External contract MCP + hardening (the final phase of the epic) — 2026-07-18
Status: COMPLETE

> **The `.approved` of this phase is the trigger for the FG phase of Vendaval.** Approve G6
> closes the entire Customer Service Governance epic (G1→G6).

## 1. Delivered at this stage

| Feature | Title | Commit | Verification |
|---|---|---|---|
| G6-00 | Pre-G6: RLS by role in crm_lead_activities/links (INB-10) | f121724 | gov-verifier PASS 2026-07-18 (1st round) |
| G6-05 | Forward-fix: invalid agent-dispatcher status on event_log (INB-13) | 3d68c4d | gov-verifier PASS 2026-07-18 (1st round) |
| G6-06 | RLS from user_organizations: SELECT org-wide for manager+ (INB-14) | ee908ed | gov-verifier PASS 2026-07-18 (1st round) |
| G6-01 | MCP governance tools (assign/tags/queue + handoff v2) | d60c068 | gov-verifier PASS 2026-07-18 (re-verified after external hash false positive) |
| G6-02 | ai_dispatch_mode respected by native dispatcher | 80664d4 | gov-verifier PASS 2026-07-18 (1st round) |
| G6-03 | Reading tools expose governance | ddcc511 | gov-verifier PASS 2026-07-18 (1st round) |
| G6-04 | Governance contract for external agents (spec 14) | f25cd3e | gov-verifier PASS 2026-07-18 (1st round) |

3 correction mini-features (G6-00/05/06 — the INB-10/13/14 that the owner approved),
then the core MCP (G6-01/02/03) and the contract (G6-04).

## 2. Evidence (proof, not assertion) — G6 phase gates

**Gate "MCP governance tools + queue/time aware handoff"** — G6-01: 3 tools
new (crm_assign_conversation with idempotence under RACE proven event=1 and
non-clobber of concurrent transfer; crm_manage_tags conv|contact|lead with
G3-05 standardizer; crm_get_queue_status read-only documented), all in the
catalog.ts (sanity 1:1) + audit on all writing. Handoff v2 uses G5 routing
(optional target, queue+position fallback, structured return). **INB-12 closed**:
the two unified divergent round-robins — `loadEligibleAttendants` extracted,
shared by worker+handoff+queue, a single algorithm.

**Gate "ai_dispatch_mode respected by dispatcher"** — G6-02: audit proved the
flag ABSENT in code (docs/plan only). Implemented in organizations.settings jsonb
(Zod enum native|external, `.catch('native')` double fail-safe). The dispatcher skips
org 'external' BEFORE claim (remain pure — status='pending', consumed_by intact)
→ Gale consumes. skipped_external is the only non-consumer skip. Native unchanged.

**Gate "read tools expose assignee/tags/stage/queue"** — G6-03: as 4 read
tools gain additive fields (assignee_kind, assigned_to_user_name, tags,
queue_position / owner_user_name, stage, tags), shape test proving that
Current consumers don't go bankrupt. queue_position uses the SAME queue ordering as
inbox (G5-03), with tool↔inbox coherence test. LGPD: only id+name, zero email/phone.

**Gate "spec 14 published with file:line refs checked"** — G6-04:
`docs/specs/14-contrato-governanca-agentes-externos.md` (edge-contract style,
header "Verified on 2026-07-18 against gov/G6 @ddcc511"). Document the 8 tools
governance with exact I/O of real schemas, assignee_kind, handoff, visibility_mode
+ what the external agent reads, ai_dispatch_mode, and prohibitions (cross-org,
is_blocked, force_human, bot_silenced_until — 4 distinct mechanisms). Section
"changes required in consumers" = FG-01 input. TWO-DIRECTIONAL COVERAGE
verified (TOOL_CATALOG=16, all 8 governance options in the spec, none omitted);
~20 file:line refs opened and checked 1 by 1.

**Pre-conditions closed (the owner's 3 mini-features):**
- G6-00 (migration 0042): activities/lead links only visible to those who see the lead
  (EXISTS + fn_can_view_lead), FOR ALL of links dropped — precondition of G6-03
  (MCP does not expose invisible lead payload). Write org-scope preserved (a
  polymorphic timeline written by service role/IA didn't break).
- G6-05: dispatcher wrote invalid status to event_log (violated the constraint on
runtime, event stuck in pending). Fixed (processed→done, failed→dead), with
  invariant proving the violation with the old values.
- G6-06 (migration 0044): manager read the entire team again (it was just the team itself)
  line). fn_role_at_least SECURITY DEFINER — no recursion. Write unchanged.

Invariants at the end of the phase: suite unit **282 green**; test:db green (install+update);
new invariants gov-5e (lead children), dispatcher-event-status, gov-1b (team
manager read) + the MCP suites (governance, read-governance). 3 migrations in triple
(0042, 0044) + spec 14.

## 3. Pending issues (auditable copy of the operational inbox)

All **open**, `proposal`/follow-up **non-vetants** — none locked the phase.
Those that phase G6 ADDRESSED (INB-10/12/13/14) are already closed.

- **INB-03 (G2-01)** — onboarding/whatsapp/session POST without role gate. I recommend admin.
- **INB-04 (G2-02)** — race on last admin guard (check-then-write). I recommend constraint.
- **INB-05 (G2-03)** — api_audit_log SELECT follows admin-only. I recommend keeping + correcting the spec note.
- **INB-08 (G3-03)** — lead list view does not exist (kanban is the surface). Product scope.
- **INB-11 (G5-01)** — block attendant_availability duplicated in the baseline (idempotent, innocuous). Dedup in forward-fix.
- **INB-15 (G6-05)** — test:db collides between endpoints (port/name fixed at test-db.sh). Suffix by PID resolves. I recommend it (leave the reliable loop with 2+ terminals).
- **INB-16 (G6-04)** — console.error at messages.ts:110 (anti-pattern 14, pre-existing). Forward-fix TS trivial.

## 4. Risks observed in construction

- **Shared Worktree** (the biggest friction of the phase): Vendaval/webhooks work
  it was in THIS checkout (.claude/worktrees/, app/page.tsx, graphify-out/, AGENTS.md/
  GEMINI.md that regenerate). Caused: vitest repair session (phase G5), 2
  hash-check false positives (G5-03, G6-01), NNNN collisions (I used 0039/0042/0044
  bypassing colleague's 0038/0041/0043), port collision in test:db (INB-15), and a
  hook PreToolUse `graphify` from another terminal that injects every command (ignored
  by doctrine — another orchestrator’s tool). **Mitigated**: Maestro added
  the files regenerable to `.git/info/exclude` (stable hash from then on) and `git
  add` by explicit path protected all commits. **Recommendation: the work of
  other terminals must be OUTSIDE this checkout** (worktrees siblings).
- **INB-15** (test:db collision) deserves the forward-fix for the loop to run reliably with
  the team sharing the machine.
- **Disk hygiene/Docker**: resolved in G5 (prune volume) and maintained (prune no
  teardown). The `Docker.raw` of 51G remains a medium-term risk (owner's decision).

## 5. What the NEXT phase (FG do Vendaval) needs

- **Approval of this checkpoint (`loop/checkpoints/G6.approved`) — which IS the FG trigger.**
- Spec 14 (`docs/specs/14-contrato-governanca-agentes-externos.md`) is the input
  straight from FG-01: section §7 lists what Vendaval does on his side (set
  ai_dispatch_mode='external', consume event_log pending, handoff v2, respect the
  prohibitions).
- Owner decisions in the 7 open INBs — none block the FG, but INB-15 (test:db)
  and INB-16 (console.error) are cheap forward-fixes; INB-04 (last admin's race)
  is the one with the highest robustness value.

## 6. Stage/epic cost

- **Phase G6**: 8 sessions (7 features + checkpoint), 2026-07-18. All with PASS.
1 round of repair (none — all 7 passed 1st; G6-01 had re-check
by false positive of external hash, not by finding). 3 migrations in triple.
- **Integer epic (G1→G6)**: 6 phases, ~30+ features, all by maker≠checker under
hash-check. Proofs of Value: A Cross-Tenant Data Leak Caught and Closed
inside the loop (G3-02); 3 security/bug findings from the loop itself becoming features
  approved by the owner (INB-07→G4-00, INB-10→G6-00, INB-13→G6-05, INB-14→G6-06); the
isolation per entire attendant (G4); complete routing (G5); and the contract
external (G6) that unlocks Gale. Recovery of ~8 wireless infra incidents
losing a commit (disposable sessions, durable state on disk).
