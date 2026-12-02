# Checkpoint G4 — Scope per attendant (RLS) + metrics + hardening — 2026-07-17
Status: COMPLETE

## 1. Delivered at this stage

| Feature | Title | Commit | Verification |
|---|---|---|---|
| G4-00 | Hardening: Writing SECURITY DEFINER without EXECUTE by anon (INB-07/09) | 0f7505b | gov-verifier PASS 2026-07-17 (re-spawn post-API timeout) |
| G4-01 | visibility_mode: RLS of conversations/messages per attendant | 122f4f6 | gov-verifier PASS 2026-07-17 (1st round) |
| G4-02 | Inbox with scope: my / queue / all | b662993 | gov-verifier PASS 2026-07-17 (1st round) |
| G4-03 | Scope in kanban/leads for agent | bc30259 | gov-verifier PASS 2026-07-17 (1st round) |
| G4-04 | Metrics by person responsible (pipeline + individual performance) | 57c57cc | gov-verifier PASS 2026-07-17 (1st round) |

## 2. Evidence (proof, not assertion) — G4 phase gates

**Gate "visibility_mode by org applied in RLS (conversations/messages are no longer
flat for agent), with 2-tenants + 2-attendants test"** — G4-01 (migration 0035):
`fn_can_view_conversation` (stable security definer, row fields) governs SELECT
of conversations + messages (inheritance via EXISTS in the parent conversation). Only the role agent is
restricted (own + queue at `own_and_unassigned`); viewer/manager/admin org-wide. Default
`own_and_unassigned` (G1-06a). Checked with 7 leak vectors (cross-org,
cross-attendant, queue by mode, msg inherits scope, fn anon denied) — all sealed;
`pg_policy` enumerated: conversations have EXACTLY 1 policy SELECT (visibility-aware),
ZERO FOR ALL. Two root cause findings: (a) `EXISTS` instead of scalar-subquery (which
would return NULL → treated as queue → leak); (b) `fn_conversation_assign` turned
DEFINER because SELECT visibility-aware broke transfer/release in production (the
`UPDATE ... RETURNING` re-applied the policy to the new line, with an owner invisible to the author) —
closed with DEFINER + guard that preserves the INB-06a.

**Gate "Inbox/Kanban respect scope, manager+ sees everything"** — G4-02 (inbox) + G4-03
(leads). G4-02: My/Queue/All views; the "All" tab disappears for the agent when
`visibility_mode != all` (cosmetic — RLS is the real guarantee, proven by gov-5b:
agent account 2 (own+fila) vs manager 3 (total), and forced `?filter=all` does not leak);
counts via `GET /conversations/counts` with user-scoped client (inherits RLS, never
admin); Direct URL out of scope → clear empty state, no stack trace. G4-03
(migration 0036): `fn_can_view_lead` mirrors that of conversations (owner_user_id, even
visibility_mode); `crm_leads` FOR ALL dropped and re-expressed by-command (the same
G4-01 trap); agent writes own (drag-and-drop of own lead + pull from queue
at `own_and_unassigned` they pass; lead from another agent = 0 rows; WITH CHECK blocks create
to another), manager+ org-wide (bulk assign G3-04 intact). The unowned lead mirrors the
conversation queue: own_and_unassigned see+move; own neither sees nor moves (4 numbers proven).

**Gate "metrics with filter by person responsible + individual performance"** — G4-04
(migration 0037): spec §6 with precise definitions written BEFORE the code (won/lost
by owner about `closed_at`; conversations attended by assignee about `assigned_at`;
time until 1st response = 1st HUMAN outbound − 1st inbound, bot excluded via
`sent_by_user_id`). `fn_attendant_metrics` SECURITY INVOKER — RLS 0035/0036 is the gate:
agent only aggregates its own automatically, manager+ org-wide + filter by agent.
2 partial indexes; EXPLAIN under role agent AND manager (not superuser) proves Index Scan
without sequence scan. Exact numbers (gov-8): manager A=[3 won,1 lost,2 conv,90s], B=[1,2,1,30s];
agent A only sees itself; scope-aware pipeline. UI: Performance page (pipeline + table by
attendant + filter), screenshot with real data at `evidence/G4/G4-04-metrics-manager.png`.

**Extra phase gate (approved by owner): hardening INB-07** — G4-00 (migration 0034):
6 SECURITY DEFINER writing (ingestion WhatsApp, events, auditing) were
anon-executables. Discovery: 2 distinct origins — direct grant (revoke from anon) and
inheritance from PUBLIC (revoke from public + re-grant authenticated/service_role). Invariant
proves all 6 → permission denied under the real anon role; service_role/triggers intact.
It also closed the 2 INB-09 notes (bulk assign fail-closed + authz org).

State of invariants at the end of the phase: **96 green** in disposable Postgres
(install+update of the always green baseline); the `it.fails` GAP(G4) of axis 5 flipped; 3
new scope/metric invariants added (gov-5b inbox counts, gov-5c lead scope,
gov-8 metrics) + gov-hardening-anon-definer. Suite unit: **165 greens**.

Screenshots em `loop/checkpoints/evidence/G4/`: G4-02-inbox-scope-{agent,manager},
G4-04-metrics-{manager,agent}. (G4-01/03 are RLS migrations without new UI — without
screenshot by design, checked for invariants; G4-04-agent left on loading for
a lock of Docker on capture, with the own-scope proven by gov-8.)

## 3. Pending issues (auditable copy of the operational inbox)

All **open**, `proposal`/follow-up **non-vetants** — none locked the phase.

- **INB-03 (G2-01)** — onboarding/whatsapp/session POST without a role gate (I recommend
admin for consistency). Note 2 (bulk-assign ≥manager) has already been resolved in G3-04.
- **INB-04 (G2-02)** — race on last admin guard (check-then-write without lock,
pre-existing EPIC-09). I recommend closing with constraint/trigger on the database.
- **INB-05 (G2-03)** — spec §4 nota 8 previa api_audit_log SELECT manager+ "em G2",
  but no feature covered it; remains admin-only. I recommend keeping it admin-only + correcting
the grade (manager already has the G4-04 metrics; raw auditing is a compliance tool).
- **INB-08 (G3-03)** — lead list view does not exist in the app (kanban is the only
surface). Product scope: the owner decides whether to create the leads table.
- **INB-10 (G4-03)** — crm_lead_activities/crm_lead_links seguem FOR ALL org-flat: a
timeline/links of an invisible lead to the agent would be leaked by DIRECT API query/MCP
(UI does not expose today). I recommend extending the own scope to child tables (EXISTS in
parent lead, default messages→conversations) — residual RLS packet candidate.

## 4. Risks observed in construction

- **Residual RLS in child tables** (INB-10): lead activities/links still org-flat —
G5/G6 (MCP tools) should NOT expose these payloads by invisible lead without closing it.
- **Screenshot environment × new migration**: UI features that bring migration do not
get screenshot against remote Supabase (drift). The solution that remained as default:
run a Supabase LOCAL (isolated) with the baseline. Cost: increasing the local stack pressure
the host's Docker (crashed once on G4-04, recovered with restart). **G5-04 also
requires screenshot** — it's up to the owner to decide whether to apply the migrations to the remote dev (for the
flow get cheap) or keep the local path.
- **`enable_seqscan=off` in EXPLAIN** (G4-04): in a tiny seed dataset it is the only way
to prove the applicability of the index; is not a real "big table" EXPLAIN. Acceptable
for the invariant, but the behavior under real volume is only confirmed in production.
- **`member.role_changed`** in issueless audit union (inheritance from G2-02, cosmetic).
- **Incidentes de infra recorrentes** (API timeout do verifier/implementer): o loop
recovered in all (hash-check + re-spawn / resume from exact point). They did not affect the state.

## 5. What the NEXT phase (G5) needs

- Approval of this checkpoint (`loop/checkpoints/G4.approved`).
- Owner decisions on open INBs — none blocks G5-01, but INB-10 (residual RLS)
touch what the G6 (MCP tools) can expose; It's worth deciding before G6.
- G5 builds routing over the scope of G4: `attendant_availability` (G5-01) and the
routing worker (G5-02) use the ready-made assignee/visibility semantics. THE
decision G1-06b (manual modes + round_robin) is already in spec §5.
- G5-04 (admin panel) and G5-03 (visible queue) have UI — plan screenshot path
  (ver Risco acima).

## 6. Phase cost

- 6 loop sessions (5 features + checkpoint), 2026-07-17: started 10:23(turn)→15:00.
All with PASS.
- 1 API timeout incident in verifier (G4-00, fresh re-spawn), 1 in implementer
(G4-02, automatic summary), 1 in the implementer (G4-03, summary of the exact point) — none
committed state (hash-check on all).
- 4 triple migrations (0034 hardening, 0035 conversations, 0036 leads, 0037 metrics),
all green install+update on Postgres disposable.
- 1 Docker incident crashed (G4-04 local screenshot), recovered with restart.
- Zero features blocked. 5 open inbox items (all proposals/non-vets).
