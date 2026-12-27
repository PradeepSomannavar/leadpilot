# Checkpoint G5 — Routing (queue, availability, worker, panel) — 2026-07-18
Status: COMPLETE

## 1. Delivered at this stage

| Feature | Title | Commit | Verification |
|---|---|---|---|
| G5-01 | Routing configuration + availability/time per attendant | a777b32 | gov-verifier PASS 2026-07-18 (1st round) |
| G5-02 | Routing worker via event_log | 7cb8686 | gov-verifier PASS 2026-07-18 (1st round, no findings) |
| G5-03 | Queue visible with position + assignment notification | 14b4ebd | gov-verifier PASS 2026-07-18 (re-verified after hash false positive) |
| G5-04 | Attendant management admin panel | 0ae26c0 | gov-verifier PASS 2026-07-18 (1st round, no findings; summarized after auth-error) |

(The level opened with a repair session: `aeb2509 fix(main)` — vitest was sweeping the
nested worktree `.claude/worktrees/` of colleague; excluded. See §4.)

## 2. Evidence (proof, not assertion) — G5 phase gates

**Gate "routing config by org + availability/time by attendant"** —
G5-01 (migration 0039): `attendant_availability` (is_available, capacity,
schedule jsonb tz-aware, last_heartbeat_at) with per-command RLS (SELECT org-wide;
write own-OU-manager; without FOR ALL). `organizations.settings.routing` via Zod
(manual modes|round_robin, manual default; knobs max_retries/backoff_seconds as
config, never hardcoded). Eligibility in pure TS (`isAttendantEligible` =
available ∧ on schedule ∧ below capacity), injectable clock.

**Gate "distribution worker via event_log (trigger never does HTTP)"** — G5-02
(migration 0040): trigger AFTER INSERT emits `conversation.routing_requested` only
when the conversation is born without an owner (WHEN assigned_to_user_id IS NULL AND status IN
open/pending). **Anti-echo BY CONSTRUCTION**: there is no UPDATE trigger, so the
worker's own assign cannot be re-issued — invariant proves count=1 after 2
assignments. Worker consumes with claim (event_log status pending→processing→done/dead),
assign via atomic `fn_conversation_assign(reason='routing')` (reuse G3-01);
optimistic-lock idempotence (replay → 0 rows, do not reassign); not eligible →
config backoff + attempts++; manual → no-op.

**Gate "visible queue with position"** — G5-03: queue ordered by waiting time
(`last_inbound_at ASC`, SINGLE source, tiebreak `id ASC`) with position + "Waiting
there is X"; count = counts.unassigned (same predicate). Order↔position coherence
proven (3 conversations 10/30/2min → oldest = position 1). Notification of
attribution = badge unread + realtime (explicit acceptance fallback — there is no
notification system in the repo; decision in spec §5, without over-engineering). unread
zero in the assignment via tested worker (7→0).

**Gate "operating attendant management admin panel"** — G5-04: tab
"Service" in app/app/team — roster agent+ with **honest status** (isHeartbeatStale:
online-mas-stale >15min shown offline), current load (single source OPEN_LOAD_STATUSES
shared with the worker), inline editable capacity/time (manager+), card
routing mode (manual|round_robin; 'load' disabled "soon" — never
sent to the API) persisting via /settings/routing. Test config→worker (4/4): change
mode/capacity/backoff reflects the worker's behavior. Screenshot in
`evidence/G5/G5-04-attendants.png` (Bruno online-mas-stale displayed offline — showcase
honest status).

Invariants at the end of the phase: **112 green** in disposable Postgres (install+update
always green); gov-4 flip (attendant_availability exists); 2 new invariants
(gov-4b worker, gov-5d queue/unread). Suite unit: **192 greens** (includes
config-worker 4/4, eligibility 13, decides 10).

Screenshots em `evidence/G5/`: G5-03-queue, G5-04-attendants.
(G5-01/02 are schema/worker with no new UI — invariant checked, no screenshot.)

## 3. Pending issues (auditable copy of the operational inbox)

All **open**, `proposal`/follow-up **non-vetants**. Inherited from previous phases
(G2-G4) + those from this phase (G5). Owner's decision at the checkpoint.

- **INB-03 (G2-01)** — onboarding/whatsapp/session POST without a role gate. I recommend admin.
- **INB-04 (G2-02)** — race on last admin guard (check-then-write). I recommend constraint/trigger.
- **INB-05 (G2-03)** — api_audit_log SELECT segue admin-only. Recomendo manter + corrigir a nota da spec.
- **INB-08 (G3-03)** — lead list view does not exist (kanban is the surface). Product scope.
- **INB-10 (G4-03)** — crm_lead_activities/links org-flat (invisible lead timeline leaks via direct query). **Exposure precondition in G6** (MCP must not expose invisible lead payload).
- **INB-11 (G5-01)** — block attendant_availability duplicated in baseline.sql (idempotent, innocuous). Dedup in forward-fix.
- **INB-12 (G5-02)** — dois round-robins divergentes (worker decide.ts vs handoff). Unificar na G6-01.
- **INB-13 (G5-02)** — Pre-existing agent-dispatcher BUG: writes invalid processed/failed status to event_log_status_check → UPDATE violates constraint at runtime. Forward-fix TS (processed→done, failed→dead). **Real runtime bug** — I recommend prioritizing.
- **INB-14 (G5-04)** — RLS of user_organizations limits the manager to only seeing his own line via /team (the Members tab only shows it to the manager). G5-04 got around it with its own endpoint. I recommend RLS org-wide a manager+ (array §4 gives team=org:read a manager).

## 4. Risks observed in construction

- **Colleague's shared Worktree** (the biggest operational risk of the phase): o
  trabalho do Vendaval/webhooks apareceu NESTE checkout (`.claude/worktrees/`,
`app/page.tsx`, `graphify-out/`) instead of isolated. Real consequences: (1) the
vitest scanned 5218 worktree tests (repair session aeb2509 to delete);
  (2) the G5-03 hash check tripped on a FALSE POSITIVE (app/page.tsx changed during
verification — re-verified, §3 applied); (3) NNNN 0038 collided (I used 0039).
Mitigation: `git add` by explicit path protects commits; the Maestro isolated
the worktree. **Recommendation: keep work from other terminals OUTSIDE this
checkout** (worktrees siblings, not nested).
- **Higiene de disco** (resolvido): volumes Docker dangling dos test:db acumulados
they locked the loop 2x (disk 100%). `docker volume prune` recovered 28GB. Standard
  adotado: prune in the teardown of each session that goes up the bench. Recommendation to owner:
Automatic prune on harness teardown.
- **INB-13 (agent-dispatcher runtime bug)**: invalid status on event_log
— The AI dispatcher may be re-processing events. Out of epic, but real.
- **INB-10 (residual RLS)**: G6 precondition (exposure MCP).

## 5. What the NEXT phase (G6) needs

- Approval of this checkpoint (`loop/checkpoints/G5.approved`).
- **INB-10 is a precondition of the G6** (the owner has already agreed): the timeline/links of
lead still org-flat — the G6 (MCP tools + spec 14 pro Vendaval) should NOT expose
invisible lead payload without closing it. Decide before G6-03 (reading tools).
- **INB-12** (unify round-robins) is a natural candidate for G6-01 (crm_request_human_handoff v2).
- G6 is the last phase: MCP governance tools (assign/tags/queue), ai_dispatch_mode,
reading tools exposing assignee/tags/queue, and **spec 14** (the contract that the
Gale's FG phase consumes — G6's `.approved` is its trigger).

## 6. Phase cost

- 6 sessions (1 smoke repair + 4 features + checkpoint), 2026-07-17→18.
- Incidents recovered without loss of state: smoke repair (worktree polluting
  vitest); disco 100% 2x (volume prune, 28GB); hash false-positive G5-03
  (re-verify); implementer morto 2x (G5-03 API timeout, G5-04 auth-error — ambos
summarized from the exact point); Docker stuck (restart). The loop recovered from everyone.
- 2 migrations em tripla (0039 availability, 0040 routing-emit), install+update verdes.
- Zero features blocked. 9 open inbox items (all proposals/non-vets).
