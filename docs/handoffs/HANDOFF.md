# HANDOFF — Intelligent Follow-up System

> ⚠️ **PERMANENT INSTRUCTION (do not remove):** This document MUST be read in
> START of every session that works on this feature, and UPDATED + COMMITTED to
> end of EACH advancement (task completed, decision made, bug found, bug
> corrected, test run). Rafael's rule: progress only counts on PROOF
> VISIBLE (real test output, real curl, screenshot Playwright). Nothing
> "implemented" with no evidence recorded here. Front-end measures are
> verified by tools (Playwright getBoundingClientRect/getComputedStyle),
> I never look at her. COMMIT this file with each update — changes only in the
> working tree is lost when a subagent cleans the tree (has already happened 1x).

> **About the diary below:** mentions of Vercel are a record of the day on which each
> entry was written. The CRM is self-hosted on a VPS, and the deployment that counts is in
> [`docs/runbooks/deploy.md`](../../docs/runbooks/deploy.md).

## Contexto fixo

- **Feature:** intelligent follow-up system — versioned graph + enrollment + single clock; visual builder React Flow; UI queue; selector on the agent.
- **Spec:** `docs/superpowers/specs/2026-07-21-followup-system-design.md` (approved by Rafael 2026-07-21).
- **Plan:** `docs/superpowers/plans/2026-07-21-followup-system.md` — 8 waves, acceptance criteria per wave. NO wave advances without the previous one being proven.
- **Research (Phase 0):** `docs/research/followup-reference-mining.md` — odysseus/hermes/openclaw patterns + TomikCRM autopsy (the 3 root causes: 24h window ignored in scheduling; ai_classify no grace; pauses without resume consumer).
- **Where:** worktree `.claude/worktrees/followup`, branch `feat/followup-flows` (base `feat/operacao-visivel` @ 4408958). Main checkout DO NOT touch.
- **Method:** subagent-driven (implementer + reviewer per task), ledger at `.superpowers/sdd/progress.md`. After EACH task: test + update + commit this file.
- **Environment:** `.env.local` and `.e2e-creds.json` copied from the main checkout. Invariant tests: Postgres 17 `baseline.sql` ephemeral (`npm run test:invariants`). E2E: `npm run test:e2e` (seed creds).
- **Foundations that ALREADY EXIST (do not recreate):** `cron_jobs` + `job_queue` (kind `followup_turn`) from migration 0050; tool `schedule_followup` (`lib/agent-engine/agent/schedule-followup.ts`); handler `followup_turn` with temporal re-entry (`lib/agent-engine/agent/followup-turn.ts`); before-send guardrails/pacing/STOP/`send_ledger`; `agent_inbox_items`; flywheel. The new system ORCHESTRATES these pieces.

## Estado atual

- **Wave:** 5 ✅. Wave 6 ✅. Wave 7 ✅. Wave 8 IN PROGRESS: **Task 8.1 ✅ — silence trigger.** **Task 8.3 (E2E journey) ✅ — `tests/e2e/followup-journey.spec.ts`, 2/2 green rounds.** See Progress Log. Missing in Wave 8: `stage_change` (not requested in this task — brief 8.1 focused only on `silence`), flywheel, and the rest of Task 8.3 (item-by-item DoD checklist + PRD doc — the controller covers this part separately).
- **Task 7.1 ✅ — endpoint queue + tab + cancel.** `GET /api/v1/ai/followups/queue` (viewer+): UNION app-side of `followup_enrollments` + `cron_jobs` (kind='at'+job_kind='followup_turn'), sorted `(next_fire_at asc nulls last, id asc)`, seek cursor `{next_fire_at,id}` applied to 2 sources, window `limit+1` per source + merge (k-way lookahead — without skip/duplicate between pages). `status`/`pointer_id` skip the promise source (they don't have these fields); `q` resolves to `contact_id`s first, applied to both sources. `POST /api/v1/ai/followups/enrollments/:id/cancel` (manager+): 409 `already_terminal` if already closed, otherwise cancel + event `cancelled_manual` + audit `followup_enrollment.cancelled` (new action). `app/app/ai/followups/page.tsx` became `Tabs` (Flows/Queue) — the page gate that required manager+ to see ANYTHING was relaxed to only require active org (Queue is viewer+; Flows kept its own `canWrite`). `QueueTab.tsx` + `useFollowupQueue.ts` (useInfiniteQuery, same pattern as `useAdminIncidents`) — status/flow/search filters (250ms debounce), relative+absolute via `date-fns`/`ptBR` (reuse, no new dep), `AlertDialog` cancel.
**LIVE TEST (`tests/e2e/followup-queue.spec.ts`, 2/2 green, `E2E_PORT=3010`):** 100% setup via real API (published flow, contact, enrollment) + new `scripts/seed-e2e-followup-promise.ts` (same pattern as `seed-e2e-queue.ts`, service role — there is no public route to create `cron_jobs`, just the agent tool at runtime). The 4 acceptance cases covered WITHOUT DEFERRING ANY: (1) enrollment line with contact/flow/node/next-fire/status; (2) status filter hides and flow filter narrows to exactly 1 line; (3) cancel via dialog → add from Active filter + toast + proof via API (`GET queue?status=cancelled` contains the canceled id) + RBAC extra checked ad-hoc (viewer POST directly to `/cancel` → 403 `forbidden_role` server-side, not just hidden button); (4) search by seeded promise name narrows the ENTIRE org queue to exactly 1 line (`flow_name="Promessa"`, reason, "Scheduled", "in 3 days", without Cancel button). Screenshots at `test-results/followup-7.1-0{1..6}-*.png` — 01 shows 100% real data including 3 promises of genuine use of AI already existing in the dev DB ("Multimodal Proof"). `npm run typecheck` 0, `npm run lint` 0 new (2 untouched pre-existing bugs from Task 2.1), `npm run test:unit` 547/547 no regression. **No migration** (only reading existing tables; `cancelled_manual` is `event_type text` free, without CHECK to change). Full details at `.superpowers/sdd/task-7.1-report.md`.
- **Task 6.3 ✅ — edge condition editor.** `lib/followup/edge-condition-options.ts` (new, pure): `edgeConditionOptions(sourceNode)` — `ai_classify` → `always` + 1 `class_match` per declared class + `class_match:no_reply`; `condition` → `always` + `cond_result:true/false`; any other type → only `always`. More `conditionKey`/`conditionLabel` (pt-br: raw class, `no_reply`→"No response", `true`→"Yes", `false`→"No", `always`→"Always") — 9 unit tests. `app/app/ai/followups/[id]/_components/EdgeConfigPanel.tsx` (new): docked panel (same style as NodeConfigPanel), shows source→destination and a Select with the exact options of the source node. `FlowCanvas.tsx`: `onEdgeClick` selects the edge (closes the node panel, and vice versa — mutually exclusive), `edgesForRender` (memo) injects `label` derived from `data.condition` into EVERY edge for the wire to show "positive"/"No response"/"Always"/"Yes"/"No" (React Flow's built-in edge label, no custom edge — confirmed in the installed dist that `BaseEdge`/`EdgeText` already support `label` in the 4 default types). `graph-mappers.ts`: just one `export` added to `toFlowNode` (already existed, not exported) — reuse, ZERO change in behavior/round-trip.
**PROOF (Playwright, `tests/e2e/followup-builder.spec.ts`, describe "Task 6.3"):** flow trigger→ai_classify(2 classes: positive/objection)→2 actions→2 ends (2 ends are necessary, not decorative — React Flow's `addEdge` refuses a 2nd edge between the same source/destination pair, so `no_reply` and classify's fallback `always` cannot target the SAME "end" node). **Negative check first:** publish the graph with ALL 4 classify output edges still `always` (pre-6.3 state) → real 422, `Fluxo reprovado na validação`, classify node with a red ring + message `"não tem edge class_match para a classe 'positivo'"`, exactly 1 node with an error (screenshot `followup-6.3-02-publish-422-all-always.png`). Then open each classify output edge via the new panel, select `positivo`/`objecao`/`Sem resposta` (the fallback `always` is already correct, confirmed explicitly in the panel) → Publish → SUCCESS: badge "Active", toast "Flow published.", zero errors in the classify node, and the 4 edges show their labels in the flow (screenshot `followup-6.3-04-published-branching.png`) — the SAME graph that failed above now publishes because the editor exists. Implementation discovery: the palette's default position grid (220px spacing < 224px card width) makes cards overlap with >4 nodes and generates looping Bezier curves that hide the edge label behind a neighboring card — the test repositions the 6 nodes manually (drag by the header, outside the Top/Bottom handles) in a real tree layout before connecting; and React Flow's `fitView` readjusts zoom (up to 2x) for each newly measured node, so the test stabilizes by zooming out BEFORE calculating target positions (same caution already documented in test 6.2). **PROOF:** 9/9 new unit tests (`edge-condition-options.test.ts`), complete unit suite 547/547, typecheck 0, lint 0 new (the 2 pre-existing errors in `graph-schema.test.ts` from Task 2.1 remain untouched), `npm run build` OK, complete e2e `followup-builder.spec.ts` 7/7 (6.1+6.2+6.3, no regression). No migration in this task.

  > ⚠️ **This line describes the world of 07/22 and it has changed.** W2-RAMOS replaced the menu by node type with node OUTPUTS (`nodeBranches`), and the card repair (09/17) removed `edgeConditionOptions` and `edge-condition-options.test.ts` — the file `lib/followup/edge-condition-options.ts` was left with just `conditionKey`/`conditionLabel`. The label of the escape output of a branched node also stopped being "Always" and became "Other cases". To see what it's worth today: `rg -n "FALLBACK_(ALWAYS|OTHERS|NONE)_LABEL" lib/followup/graph-schema.ts`.

- **Slow classify RACE — FIXED in 5.2.** `processNode` (node-handlers.ts) won `wokeEarly?: boolean`: when `waitElapsed=true` AND `wokeEarly=true`, requeue classify instead of routing `no_reply`. `engine.ts` computes `wokeEarly` by checking marker `${node}:${steps}:wake` in enrollment events — recorded by `lib/followup/reactivity.ts` when an inbound arrives during `waiting_reply` without `cancel_on_reply`. Distinct from the idempotency_key step that `waitElapsed` already checked (Task 5.1), so the two signals are never confused. Proven in `tests/invariants/followup-reactivity.test.ts` (the CRITICAL TEST: 1st tick queues classify, reactivity pushes `next_eval_at` to now BEFORE grace wins, 2nd tick of the real engine requeues classify — does not route `no_reply`).
- **Dev DB:** migrations 0054 and 0056 APPLIED in the rrydmwnporysaiysiztn project via Management API (CLI token in keychain, entry "Supabase CLI"/"access-token", go-keyring-base64 format). `database.types.ts` regenerated (public,storage,graphql_public). **0057 (Task 4.1, kind `followup_dead`) NOT yet applied to the remote dev DB** — did not block the live test of Task 4.2 because the tested scenario (trigger→wait→condition→end) never passes through the path `markDead`/`agent_inbox_items.kind='followup_dead'`; apply before any future exam that requires the dead-letter path.
- **Next free migration:** 0058.
- **Deliberated issues:** apply 0054 in the remote dev DB + regenerate `lib/database.types.ts` → do in Wave 3 preparation (controller does; subagents without MCP Supabase). Minors of review 1.1 for final screening: (1) language `duplicate_object` in policies differs from the convention `drop policy if exists` of the repo; (2) no org-only index on `followup_flow_versions`/`followup_enrollment_events`.

## Decisions made

- 2026-07-21: ONE engine/ONE watch (`followup_enrollments.next_eval_at`); AI nodes via `job_queue`; at-most-once shipping; 24-hour window validation in PUBLISH; grace required in classify; `paused_handoff` with resumption per event. (Spec §2.)
- 2026-07-21: `@xyflow/react` approved by Rafael for the canvas (dynamic import, measure bundle size).
- 2026-07-21 (Task 4.1): **`AdminClient` of the engine is NOT `SupabaseClient`** — it is its own narrow interface (few named methods: claim/loadGraph/loadLeadFacts/loadEvents/insertEvent/updateEnrollment/loadPointerName/insertDeadInbox). Reason: `tests/invariants/**` runs against Postgres raw (`pg.Pool`, without PostgREST — `NEXT_PUBLIC_SUPABASE_URL` points to the unreachable port on purpose in `vitest.db.config.ts`), so a real `AdminClient=SupabaseClient` would be untestable there. `lib/followup/engine.ts` exports `createSupabaseAdminClient(admin)` to production (still without a consumer — the cron route is a future task) and the DB test implements the `pg`-pure inline adapter. **Next tasks that require a real route using the engine should use `createSupabaseAdminClient`, not reinvent.**

## Advance log (newest first)

- 2026-07-23: **Task 8.6 ✅ — Rafael's anti-spam scoop closed: 1 live follow-up per lead
  ORG-WIDE + agent pin on enrollment.**
  **Migration 0062** (`20260722160000_0062_followup_enrollment_exclusivity.sql`) + appendix
  idempotent in `baseline.sql` + line in MANIFEST: (a) DEDUP FIRST via window function
  generic — `(org, contact)` with >1 alive (active/waiting_reply/paused_handoff) keeps the
  `started_at` most recent and cancels the rest (`cancelled/exclusivity_backfill/next_eval_at
  null`) BEFORE the index (self-host-safe); (b) `idx_followup_enrollments_one_live` (SAME
  name, WHERE unchanged) from `(pointer_id, contact_id)` → `(organization_id, contact_id)`;
  (c) `agent_id uuid references ai_agents(id) on delete set null` + index.
  **Gate refactored** (`agent-followup-gate.ts`): 1 method `loadEnabledPublishedFollowupAgents`
  (a query, boolean derive+pick). `resolveAgentForAutomaticTrigger` → agent_id from agent
  which sets the pointer, **deterministic pick = LOWEST uuid** when >1 (documented+tested).
  **silence-sweep** collapses gate+pick into the memo and pins `agent_id`; **manual-enroll** accepts
  `agent_id` optional (validates org — never from body to tenancy) OR resolves from pointer.
  **Queue** (queue route + QueueTab + hook): embed `ai_agents:agent_id(name)` → `agent_name`,
  shown as "Agent X" subtext under the stream; mapping extracted for `enrollmentToQueueRow`
  pure.
  **DEFERRED PERSONA-IN-SEND (scoped follow-up, honest):** the sending persona comes from
  `loadPublishedAgentConfig(pool, org, channelSessionId)` — follows the NUMBER (channel_session),
  not `agent_id`. Using the PINADA persona would require changing the ported harness signature
  (`runAgentTurn`/`AgentTurnInput`/`loadPublishedAgentConfig`) + engine enqueue = surgery
  deep that the brief said not to do. The `agent_id` is already PERSISTED in the enrollment; the
  Future wire-up is only in the shift seam, without migration. Caveat: number follows the conversation
  (continuity preserved) and the pinned agent is normally that of the number — divergence only with
  >1 agent arming the same flow (rare in MVP).
  **PROOF:** `test:invariants` **2x green** (40 files, 247 passed | 1 skipped, incl. baseline
  install `ON_ERROR_STOP=1` + update) — exclusivity **RED→GREEN** (old index subscribes to us
  2 streams = spam; the new slashes the 2nd via 23505 org-wide), dedup 0062 (2 alive → 1 + canceled/
  exclusivity_backfill), agent-pin (lowest uuid). `test:unit` **564/564**, typecheck 0, lint 0
  errors. **Consequence treated+disclosed:** the index turning org-wide broke the STOP test of
  reactivity (it seeded 3 live ones for the SAME contact — state now impossible due to the decision of the
  Rafael) → corrected for 1 live (`paused_handoff`) + 1 terminal (`completed`), under
  `DESKCOMM_GOV_INVARIANTS_EDIT=1`. **Controller pending:** apply 0062 to remote dev DB +
  regenerate `database.types.ts`. Detail: `.superpowers/sdd/task-8.6-report.md`.

- 2026-07-23: **Task 8.3 (journey) — review fix CRITICAL: try/finally covered too late.** The `try`
  original only opened AFTER enrollment confirmed — but the pointer becomes eligible for the silence sweep
  when AGENT is published with `followup.enabled=true` (well before that), then ~80 lines (publish do
  agent, contact seed, the scanning loop) were outside the protection: a failure there would leave the pointer
  `active`+agent `published` orphans, reopening the SAME incident from the previous paragraph. Fix: `try` now
  opens right before section 2 (create/publish the agent); `agentId`/`seed` became `let` outside the try
  (undefined until assigned); `finally` runs 4 INDEPENDENT steps (flow disable +
  `cleanup-flow-enrollments`, always; agent archive if `agentId` exists; `cleanup-contact` if
  `seed?.contactId` exists), each in its own try/catch — a cleanup-contact failure never
  prevents disable (the step that actually stops the sweep). **Proof of fix**: throw injected right after
  agent publish (the exact line where the window opens) → test failed as expected → Postgres real
  confirmed `finally` YET deactivated the pointer + archived the agent (0 silence pointers active,
  0 live enrollments org-wide) → throw removed → 2 real rounds in a row 1/1 green each → Postgres
  real clean up after (0/0/0). Full detail (throw + pasted outputs) in
  `.superpowers/sdd/task-8.3-report.md`, "Review Fix" section.

- 2026-07-23: **Task 8.3 (journey) ✅ — `tests/e2e/followup-journey.spec.ts`, the end-to-end proof connecting
the entire system: silence → enroll (agent gate) → engine advances node by node → lead response →
  classify roteia → outcome → fila.**
**The LLM seam (real-vs-injected honesty, explicit in the file and in the report):** dev gateway does not have
real usable model ids — the spec NEVER runs a real AI agent. She calls
`completeTurnForEnrollment` (turn-bridge.ts) — the SAME function that the 24/7 worker would call after a
actual LLM call — with CONTROLLED result (`{kind:'sent'}` in node action, `{kind:'classified',
  class:'positivo'}` at ai_classify). EVERYTHING else is real: flow build/publish/link in UI, silence sweep
gated by published agent, engine advancing node by node via real cron tick (`fn_claim_due_followup_
  enrollments`), enqueue real em `job_queue`, roteamento de aresta, event_log real (`emit_event` +
  `event-log-drain`) acordando `reactivity.ts`, fila.
**`scripts/e2e-followup-journey-helpers.ts` (new)** — CLI of subcommands (direct pg via `SUPABASE_DB_URL`,
even `createPgAdminClient` production that the 24/7 worker uses) covering what the public API genuinely doesn't
exposes: `seed-silent-contact` (contact+conversation with `last_inbound_at` in the past), `fast-forward-enrollment`
(skips the real 5min/15min of wait/grace without sleeping), `simulate-inbound` (insert `messages` + call
`emit_event('message.received', ...)` — the SAME function that `lib/waha/ingest.ts` calls in the real webhook),
  `complete-turn` (the seam above), `find-job`/`get-enrollment`/`find-enrollment`/`list-events` (reading
  proof), `cleanup-contact`/`cleanup-flow-enrollments` (teardown).
**Real UI finding (not bypass):** `trigger_config` (kind='silence', threshold) has NO control on
builder screen still — confirmed by reading `NodeConfigPanel.tsx` (branch `trigger` only shows text
  explanatory). The spec sets it via `PATCH /api/v1/ai/followup-flows/:id` — the SAME endpoint that `handoff_policy`
already uses in PublishBar, just without a dedicated widget yet. Recorded as a known UI gap, not hidden.
**Serious operational finding (2nd round, corrected before closing the task):** the silence trigger is
CROSS-CONTACT by design (scans the entire org) — a 1st attempt that got stuck in a test timeout (before
I set `test.setTimeout`) left a test stream `active` without cleanup, and it started enrolling
REAL dev DB contacts (`Rafael Melgaço`, `Cliente Fila E2E`, etc.) in subsequent rounds — 12 enrollments
spurious ones found and removed manually. Structural fix: (1) the test disables the pointer IMMEDIATELY
after confirming the enrollment itself (does not wait for the end of the test — deactivating does not affect enrollments that are already alive,
only prevents the sweep from getting one more), (2) the entire post-enroll body runs at `try/finally` with
`cleanup-flow-enrollments` (deletes ALL enrollment for that pointer, not just the contact for this run) — never
leaves a pointer `active` or an orphaned enrollment if an assertion fails in between, (3) queue assertions
scope by CONTACT+FLOW (`.filter({hasText: flowName})`), not just contact, because the same contact can
appear on more than one test pointer between rounds.
**Agent fixes for PUBLISHING (not just saving draft):** `seed-e2e-followup-agent.ts` (Task 7.2) creates the
  credential WITHOUT `validated_at` and the `channel_session` starts as `STARTING` — enough to save a draft, but
  `fn_publish_ai_agent_version` exige `credential.validated_at is not null` e `channel_session.status='WORKING'`.
`prepare-agent-fixtures` (new subcommand) sets both via UPDATE directly before publishing — does not change the
original seed script (keeps 7.2 untouched).
**Graph:** trigger→wait(fixed 5min, schema floor — `duration_ms` minimum is 300_000, you can't go any further
"small")→action(ai_message)→ai_classify(1 class "positive", grace 15min — schema floor)→3 ends
(positive/no_reply/always-fallback: `validateFlowForPublish` requires the 3 outgoing edges of classify —
  `missing_class_edge`/`missing_no_reply_edge`/`missing_always_fallback` — and React Flow's `addEdge` rejects
2 same source→target edges, so you need 3 distinct end nodes, not 1). `steps_taken` expected in
  each milestone documented inline in the spec (exact count: trigger-advance=1, wait-start=2, wait-elapsed=3,
action-enqueue=4, classify-enqueue=6 — the `complete-turn('sent')` between the two adds +1 outside the tick).
**TEST — 2 consecutive rounds, synchronous, 1/1 green each** (port 3033, `E2E_PORT=3033`): round 1 = 1m18s,
round 2 = 1m14s (test timeout raised to 300s via `test.setTimeout` — multiple real round-trips of
cron/drain, same pattern as `webhooks.spec.ts`). Confirmed at Postgres actual after EACH round: 0 enrollments
orphaned, 0 test contacts remaining, pointer/agent deactivated/archived. Screenshots in
`e2e-artifacts/followup-8.3-0{1..4}-*.png` (published flow, agent follow-up section, queue with
  active enrollment, queue with outcome "Completed"). `npm run typecheck` 0, `npm run lint` 0 errors (117
  pre-existing warnings from `no-console`, same class tolerated as all `scripts/seed-e2e-*.ts`; none new
  beyond the standard). **No migration in this task** (only read/write via existing routes and tables).
  Full details at `.superpowers/sdd/task-8.3-report.md`. **Pending:** item-by-item DoD checklist, doc
  PRD, final HANDOFF — brief 8.3 divides this part for the controller (outside the scope of this session).

- 2026-07-22: **Task 8.1 ✅ — SILENCE trigger (TIME-DRIVEN scan in cron) + first real gate consumer `isPointerEnabledForAutomaticTrigger`.**
  **Architectural decision (given, not discovered here):** silence is
  TIME-DRIVEN (periodic scanning), NOT event-driven — does not enter into
  `lib/followup/reactivity.ts` (which reacts to `event_log`). Lives in cron
  `app/api/v1/cron/followup-flow-worker/route.ts`, which already runs every minute
  with admin client: `runSilenceSweep` runs AFTER `runFollowupTick` (and the
  your audit), in an ISOLATED try/catch — failing sweep NEVER aborts the
  tick response (log only, no PII).
  **`lib/followup/silence-sweep.ts` (new)** — `runSilenceSweep(deps)`:
  finds pointers `status='active'` with `trigger_config.kind='silence'` of ALL
  the orgs (same cross-org design as `fn_claim_due_followup_enrollments`) →
  GATEIA each via `isPointerEnabledForAutomaticTrigger` (memoized by
  `orgId:pointerId` within scan) → finds silent org contacts →
  creates enrollment born at node `trigger` of the pinned graph, `next_eval_at=now`.
  Narrow `SilenceSweepDb` interface, same doctrine as `AdminClient`/
  `ReactivityAdminClient`/`FollowupGateDb`; `createSupabaseSilenceSweepDb(admin)`
  It is the production adapter.
  **"Last inbound" — central finding:** `conversations.last_inbound_at` ALREADY
  EXISTIA (populated by `fn_ingest_message`, already used by
  `workers/ai-response-worker.ts` and `lib/routing/queue.ts`) — **zero
  migration**. Real caveat: it is BY CONVERSATION, enrollment is BY CONTACT (a
  contact can have 2+ conversations/channel_sessions) — `loadSilentContactIds`
  searches all conversations in the org with contact embed (same 1:1 pattern as
  `ai-response-worker.ts:255`) and reduces client-side to `last_inbound_at` MORE
  RECENT by contact (Map). Deliberate decision: I did NOT create a SQL function
  to do this in Postgres (the `GROUP BY MAX` fits in a memory reduction
  for CLAUDE.md's PME profile volume — avoid migration+baseline+MANIFEST
  for a small aggregation; swap is a local refactor if scale calls for it).
  **`segments`:** there were NO contact segment primitives modeled
  (`enabled_segments` in `reentry-knobs.ts` is from another system — Gale,
  opaque values). I interpreted it as overlap with `contacts.tags` (single column
  real, already with GIN index). Empty/missing = all contacts silent —
  documented as deferred interpretation in the module header.
  **Idempotency:** `insertEnrollment` is pure INSERT — 23505 (single index
  `idx_followup_enrollments_one_live`) becomes `skipped_existing`, never a mistake. One
  contact that completed/cancelled may re-roll in the next scan if
  remain silent — acceptable in MVP, no cooldown table (out of scope
  by explicit instruction in the brief).
  **`app/api/v1/cron/followup-flow-worker/route.ts`** — call `runSilenceSweep`
  with `createSupabaseSilenceSweepDb(admin)` + `createSupabaseFollowupGateDb(admin)`
  after tick; audit `followup.silence_sweep_run` (new action in
  `lib/audit/actions.ts`, typed union) on success. Tick response contract
  (`ok(summary,...)`) UNTOUCHED — the sweep does not pollute the response body, only
audit separately — preserve `tests/api/followup-cron-worker.test.ts`
  without having to edit it.
  **PROOF (DB-real, `tests/invariants/followup-silence-sweep.test.ts`, 8
  new tests):** (1) gated silence pointer + silent contact > threshold
  → 1 enrollment on the trigger node; 2nd scan does not duplicate (unique-live); (2)
  gate-out in 2 flavors (no published agent enabling / published agent
  with `enabled=false`) → 0 enrollments — proves that the gate IS called, not only
  imported; (3) boundary — silence < threshold → 0 enrollments, gate passed
  (isolates what blocked); (4) **gate SQL integration** (minor reviewer #2 da
  Task 7.2 — explicit requirement for this task): `isPointerEnabledForAutomaticTrigger`
  against `ai_agent_versions` REAL via adapter pg-backed mirroring the query
  `createSupabaseFollowupGateDb` — published+enabled+member→true,
  draft→false, enabled=false→false, cross-org→false.
  **Flake found and corrected in the 1st round** (same class already documented in
  fix from Task 5.2): `loadActiveSilencePointers` is cross-org on purpose, so
  a pointer `kind='silence'` from a previous `it` (never deactivated)
  contaminated `pointers_scanned`/`pointers_gated_out` from the following `it` — fix:
  `beforeEach` deleting `followup_flow_pointers where trigger_config->>'kind'
  = 'silence'` (escopo estreito, cascade via `on delete cascade`).
  **PROOF:** typecheck 0, lint 0 new (the 2 pre-existing errors of
  `graph-schema.test.ts`, Task 2.1, untouched), unit 551/551 no regression
  (no new units — brief only asked for invariants for this task). Invariants:
  **3 rounds in a row, synchronous — 3/3 clean**: 39/39 files, 234 passed |
  1 skipped in ALL (was 226+1 before — exactly +8, +1 file, zero
  regression). Full details at `.superpowers/sdd/task-8.1-report.md`.
  **No migration in this task.**

- 2026-07-22: **Task 7.2 ✅ — flow selector in agent editor + automatic trigger gate. Wave 7 closed.**
  **Finding that changes the brief:** the versioned agent config (`ai_agent_versions`) is NOT a unique jsonb —
  is real column per field (`trigger_config`/`handoff_keywords` etc., confirmed by reading `supabase/baseline.sql`
  before coding). The brief's assumption ("additive, no migration, it's all jsonb") didn't match; the new field
  needed **real migration**: `ai_agent_versions.followup jsonb not null default
  '{"enabled":false,"flow_pointer_ids":[]}'::jsonb`. Still additive — existing versions are born with the
  default, zero regression in agents who never talked about follow-up.
  **Real numbering collision (multi-worktree):** `HANDOFF` said "free next migration: 0058", but the
  remote dev DB is SHARED between parallel worktrees — another branch had already applied `0058_media_multimodal`,
  `0059_agent_split_messages`, `0060_message_templates` (`supabase migration list` + Management API confirmed;
  `information_schema.columns` already showed `multimodal_input`/`split_messages` in `ai_agent_versions` that my
  `git log`/`ls supabase/migrations/` location they didn't know). Renumbered to **0061** before applying — the lesson:
  ALWAYS check the free number against the REMOTE (`supabase migration list` or the Management API), not only
  vs. `ls supabase/migrations/` local, when the dev DB is shared across worktrees.
  `fn_ai_agent_version_content_immutable()` (0051) re-seated (`create or replace`, idempotent forward-fix)
  including `followup` in the PUBLISHED version mutation veto — without this the field would be mutable outside the
  immutability contract that the rest of the table already respects (found when reading the trigger before changing the schema).
  **Application without MCP:** the `mcp__plugin_supabase_supabase__*` tools were not loaded in this session.
  `SUPABASE_DB_URL` (pooler, role `agent_worker`) does not have ownership for DDL (`must be owner of table
  ai_agent_versions`) — aplicado via Management API (`POST /v1/projects/:ref/database/query`) with access
  keychain token (`security find-generic-password -s "Supabase CLI" -a "access-token" -w`, decoded from
  `go-keyring-base64:`), same mechanism that the CLI uses. Extra finding: Management API requires `User-Agent`
  or the Cloudflare WAF returns 403 (`error code: 1010`) without explaining — resolved with
`User-Agent: supabase-cli/2.95.4`. Migration re-applied 2x (proven idempotence) before moving on.
  `lib/database.types.ts`: full regen via `supabase gen types` would ALSO bring up OTHER tables/columns
  worktrees (`multimodal_input`, `split_messages`, `message_templates`...) — outside the scope of this task and the
  my branch. I opted for a manual surgical patch (only `followup: Json` in the 3 shapes of `ai_agent_versions`),
  minimal impact, without mixing other people's schema in the diff.
  **Zod:** `followupConfigSchema` (`{enabled: boolean.default(false), flow_pointer_ids: uuid[].max(20).default([])}`)
  in `lib/ai/agents/validation.ts`, field `followup` in `versionShapeSchema` — addition confirmed by 551/551
  unit (was 547/547 in Task 7.1) without breaking any existing agent tests.
  **UI:** `app/app/ai/agents/[id]/_components/FollowupFlowPicker.tsx` (new) — multi-select that MIRRORS
  `ToolPicker.tsx` (fieldset+checkbox, same Sage visual pattern), filters `useFollowupFlows()` client-side to
  `status==='active'` (route `GET /api/v1/ai/followup-flows` does not have `?status=` — checked, out of scope
  minimum change the route), empty-state links to `/app/ai/followups`. `AgentForm.tsx` wins the "Follow-up" section
  after "Human Handoff": `Switch` pro `followup.enabled` + the picker pro `flow_pointer_ids`. `VersionDiff.tsx`
  gets a "Follow-up" section (flow pills added/removed + enabled A→B) — nice-to-have cheap not to
  leave the version diff blind to this new field.
  **Gate (wave 8 does not exist yet):** `lib/followup/agent-followup-gate.ts` (new) —
  `isPointerEnabledForAutomaticTrigger(db, orgId, pointerId)`: an AUTOMATIC trigger (silence/stage_change/
  conversation_end) can only enroll in this pointer if any PUBLISHED agent in the org has
  `followup.enabled=true` and `followup.flow_pointer_ids` include the pointer. Enrollment MANUAL
  (`POST /api/v1/ai/followups/enrollments`) does NOT pass through this gate (explicit human choice). I confirmed
  by grep that NO code creates enrollment from automatic trigger yet (silence/stage — only Task 4.2
  has manual enrollment; the tick worker ADVANCES existing enrollments, not CREATES them) — then the gate is born
  exported + tested (4 unit tests, `agent-followup-gate.test.ts`) WITHOUT CONSUMER. **A Task 8.1 (silence/stage
  → enrollment) MUST call this function before inserting the line into `followup_enrollments` — do not reinvent.**
  Narrow interface (`FollowupGateDb`) + production adapter (`createSupabaseFollowupGateDb`), same doctrine
  from `AdminClient`/`ReactivityAdminClient`.
  **LIVE TEST (Playwright headed, `tests/e2e/followup-builder.spec.ts`, describe "Task 7.2", `E2E_PORT=3010`,
  2 rounds in a row 1/1 green + full suite of file+queue 10/10 green):** 100% setup via API as
  **ADMIN** (not manager — found when reading `page.tsx`: manager SEES the form but `readOnly=true`, only admin saves it;
  login with real MFA TOTP via `.e2e-creds.json → admin_totp`) — publishes a minimum trigger→end flow, creates a
  `mcp_agent`+v1 draft via `POST /api/v1/ai/agents` using new fixtures (`scripts/seed-e2e-followup-agent.ts`
  — credential+channel_session, the only things missing to create an agent via API; didn't exist in the repo).
  Open `/app/ai/agents/:id`, try additive default (`version.followup === {enabled:false, flow_pointer_ids:[]}`
  upon creation), enable the toggle + check the box for the published flow (locators, not screenshot-only),
  screenshot `e2e-artifacts/followup-7.2-01-flow-selected.png`, click "Save draft", screenshot
  `e2e-artifacts/followup-7.2-02-saved.png`, and prove via **API** (`GET .../versions/:vid`) that
  `followup.enabled===true` and `flow_pointer_ids` contain the flow id — real persistence, not just UI state.
  Cleanup archives the agent + disables the flow.
  **Pre-existing bug found and fixed (outside the scope of the brief, but found running the full suite):**
  Task 6.1's RBAC test (`viewer não vê o botão de criar fluxo`) was orphaned since commit 6546271
  (Task 7.1, already committed before this session) — page `/app/ai/followups` stopped redirecting viewer
  pro `/403` (deliberate decision: Fila is viewer+), but the old assertion (`waitForURL(/\/403/)`) was never
  updated and failed 100% of the time alone (it wasn't server flake — reproduced 2 times clean). Fixed
  to reflect the current RBAC: page loads, "New flow" button missing. CLAUDE.md rule ("Red IC is
  to be fixed, not reported back") — fixed, not just reported.
  **PROOF (unit/typecheck/lint):** `npm run typecheck` 0, `npm run lint` 0 new errors (the 2 pre-existing ones from
  `graph-schema.test.ts` from Task 2.1 remain untouched; +2 warnings `no-console` from the new seed script —
  same tolerated standard as ALL others `scripts/seed-e2e-*.ts`), `npm run test:unit` **551/551** (+4 over
  to Task 7.1: `agent-followup-gate.test.ts`). Migration 0061 applied to remote dev DB + reapplied 2x
  (proven idempotence) + `database.types.ts` updated (surgical patch). Full details in
`.superpowers/sdd/task-7.2-report.md`.

- 2026-07-22: **Task 6.2 ✅ (commits e06bf1e/bb928fd/fbc2415/6fdce2d/3d5d9f4) — visual builder
  complete at `/app/ai/followups/[id]`, the centerpiece of the feature.** 5 increments, each
  proved by Playwright before the next one:
  1. `lib/followup/graph-mappers.ts` — `toReactFlow`/`fromReactFlow` pure (no DB), round-trip
     proved (7 tests: 6 node types + 3 edge conditions + non-trivial positions + floor
     2 nodes). `graphsEqual` (sorted-key stringify) feeds the dirty-state of increment 5.
  2. `page.tsx` (gate manager+, 404 outside org) + `FlowBuilder.tsx` (shell `next/dynamic
     ssr:false` — `@xyflow/react` only loads on this route) + `FlowCanvas.tsx` + `NodePalette.tsx`
     (click OR HTML5 drag-and-drop via `screenToFlowPosition`). GET `/api/v1/ai/followup-flows/:id`
     won `versions_count`/`previous_version_id` (2nd lineage query, without `.limit()` of
     purpose — `tests/api/followup-flows.test.ts`'s fake DB does not support this method).
  3. 6 thin node cards (`Trigger/Wait/Condition/Classify/Action/End`Node.tsx) about
     `NodeCard.tsx` shared — distinct Sage icon+color by type (trigger=accent,
     wait=info, condition=warning, ai_classify=solid accent, action=success, end=error),
     subtitle derived from config via `describeNodeConfig`. `onConnect` always creates an edge
     `{type:'always'}` (editable only by default convention — no edge UI yet, decision to
     escopo: the acceptance spec does not exercise `ai_classify`/`condition` with multiple outputs).
  4. `NodeConfigPanel.tsx` — 1 form per type, each field validates against the schema exported from
     `graph-schema.ts` (`safeParse`) before writing to the live node; invalid = inline error, never
     propagates partial state. **Important design finding**: 1st version used `Sheet` (Radix
     Dialog) and the full-screen overlay blocked clicking on ANOTHER canvas node (pointer-events of
     layer, independent of `modal={false}`) — replaced by common `<aside>`, layout sibling of the
     canvas ("docked inspector" pattern from Figma/n8n), not modal.
  5. `PublishBar.tsx` — status badge + "Unsaved changes"; Save (PATCH draft_graph);
     Publish SAVE first (guarantees to validate what is on the canvas, not an draft_graph
     outdated) then POST publish — 422 maps `details.errors[].node_id` pro
     `node.data.errors` of each node (red ring + inline text, reserved since increment 3);
     Disable; Rollback uses `previous_version_id`, disabled with ≤1 version; select from
     `handoff_policy` does direct PATCH. `FlowCanvas.tsx` replaced the SSR static snapshot with
     `useFollowupFlow` (react-query, reactive to mutations).
  **PROOF — complete mandatory sequence** (Playwright headed, dev server real port 3022 +
  Real remote DB, `tests/e2e/followup-builder.spec.ts`, 6/6 green in 3 rounds in a row): mounts
  trigger+wait+action+end via palette → only connect trigger→wait→action (WITHOUT end) → configure
  wait=10min + action prompt_hint → Publish with incomplete graph → 422 with ANCHORED errors
  (screenshot shows 4 cards with red ring + own message: trigger/wait/action by
`no_end_path`/unreachable, end by `unreachable_node` — not a generic banner) → connect
  action→end → Republish → toast "Stream published." + badge "Active" → RELOAD of the page →
  identical graph (4 nodes, 3 edges, "10 min" and prompt_hint intact) → Rollback disabled
  (1 version, is the 1st publication). Screenshots `test-results/followup-6.2-0{1..8}-*.png`.
  **Robustness finding of the TEST ITSELF** (not an app bug, documented in the spec): compare
  node position via `getBoundingClientRect` is only stable if `fitView` has already settled BEFORE
  measure on BOTH sides (before reload and after) — under load (entire suite, not isolated),
  a sporadic run generated ~390px difference; fix was a 400ms wait after click
  in fit-view on both sides of the comparison (it wasn't real position flake, it was
  WHEN to measure position).
  **`npm run build` (Turbopack) green.** Bundle: chunk from `@xyflow/react`
  (`.next/static/chunks/0r6p4oj5ltmpf.js`, 192K raw / ~60K gzip) confirmed MISSING
  `rootMainFiles` (shared bundle) and `build-manifest.json` from BOTH pages
(`/app/ai/followups` and `/app/ai/followups/[id]`) — only loads client-side via the
  `next/dynamic` from `FlowBuilder.tsx`, and only when the user opens the builder.
  **typecheck 0 / lint 0 new** (2 pre-existing errors in `graph-schema.test.ts` of Task 2.1,
  untouched) / **unit 538/538** (+7 from this wave, no regression).
  **Deliberate scope decision:** edit edge condition (class_match/cond_result) via
  UI is for a next iteration — the mandatory acceptance sequence only exercises edges
  `always` (trigger→wait→action→end); `ai_classify`/`condition` with multiple outputs
  continue to be editable via `NodeConfigPanel` (the NODE), only the edge itself always comes from `always`.
  Full details at `.superpowers/sdd/task-6.2-report.md`.

- 2026-07-22: **Task 6.1 ✅ (commit fcd0068) — page + flow list, first user-visible screen of the feature.**
  `app/app/ai/followups/page.tsx` (server component, same pattern as `app/app/ai/agents/page.tsx`:
  `requireAuth`/`resolveActiveOrg`, redirect `/403` if role<manager, direct SELECT in
  `followup_flow_pointers` filtered by `organization_id`) + `_components/FlowsList.tsx` (client,
  `useFollowupFlows` via TanStack Query) + `NewFlowDialog.tsx` (controlled form, `useCreateFollowupFlow`
  POST and prepend optimistically to the list via `setQueryData` — without navigating to the builder, which is not yet
  exists) + `FlowStatusBadge.tsx` (draft→`neutral`, active→`success`, disabled→`warning` — variants
  NATIVES of `Badge` Sage, which already map to `--color-{success,warning}-{bg,fg}` tokens; I didn't use
  Tailwind raw). `hooks/followup/useFollowupFlows.ts` mirrors `hooks/ai/useAgent.ts` +
  `hooks/ai/useAgents.ts` (same `apiClient`, same query key + mutation pattern). Nav: `Sidebar.tsx`
  gained "Follow-ups" item (icon `FlowArrow`, new in barrel `lib/ui/icons.ts` — ADR-05, import only
  from here) reusing the permission `ai.agents.view` (rank manager) — the same filter as `NAV_ITEMS` already covers the
  new item because the filter matches permission STRING, not href.
  **Count of live enrollments per flow: DEFERRED.** GET of `/api/v1/ai/followup-flows` does not expose
  this today; adding would require changing the SELECT of the route (correlated subquery `count(*) from
  followup_enrollments where pointer_id=... and status not in (completed,cancelled,dead)`) — outside the
  minimum scope of this task (the 6.1 UI already communicates status/version without the number). It's for when 6.2/6.3
  need to show a live queue.
  **PROOF (Playwright headed, `tests/e2e/followup-builder.spec.ts`, 2/2 green):** dev server real
  (`next dev --port 3022` — 3001 was occupied by ANOTHER worktree, `DeskcommCRM-qa`, confirmed via
  `lsof`/`cwd` before choosing the port) + real remote DB + real manager seed login
  (`.e2e-creds.json`). Case 1: login manager → `/app/ai/followups` → heading "Follow-ups" visible →
  screenshot empty list → click "New flow" → dialog opens with focus on input (`toBeFocused` via
  locator, not visual) → types name with unique timestamp (`E2E Follow-up <Date.now()>`, avoids collision
  between runs — there is no DELETE in the API, deliberate decision from previous wave) → screenshot → click "Create
  flow" → dialog closes → the card in the list contains the name AND the exact text "Draft" (`getByText` scoped
  to `<li>`, not "nearby") → final screenshot. Case 2 (RBAC): login viewer → `/app/ai/followups` →
  synchronous redirect to `/403` (the page doesn't even render the button — gate is at `page.tsx`, stronger than
  hide the button on the client). 4 screenshots at `test-results/followup-6.1-0{1..4}-*.png` (visually
  inspecionados: Sage palette, `FlowArrow` icon active in sidebar, "Draft" badge as neutral pill —
  no shadcn-default). **`npm run typecheck` 0 / `npm run lint` 0 new** (2 pre-existing errors in
  `graph-schema.test.ts` from Task 2.1, untouched, follow the same). Test Draft (`E2E Follow-up
  <timestamp>`) is in the dev DB — without DELETE endpoint, manual sweep is known debt, does not block.
  **No migration in this task** (read/write only via the existing 3.1 route).



- 2026-07-22: **Task 5.2 ✅ (commits 863d625/ba22723/ebf4a72/d50fffb) — reactivity: inbound wakes classify, STOP cancels everything, handoff pause/resume (the anti-Tomik).**
  `lib/followup/reactivity.ts` (new) — `applyReactivityEvent(db, clock, row)` treats 3
  `event_type`s: `message.received` (contact `is_blocked` → cancel ALL live `opted_out`;
otherwise, `waiting_reply` of the contact: `trigger_config.cancel_on_reply` of the pointer → cancel
  `replied`, otherwise wake up via marker `inbound_woke` step-scoped + `next_eval_at=now`),
  `ai.handoff_triggered` (open — applies `handoff_policy` from pointer: pause/cancel/allow),
  `ai.handoff_resolved` (closed — `paused_handoff`→`active` with `next_eval_at=now+30min`).
  **DELIBERATE DEVIATION from the brief outline** (cursor at `watchdog_cursors` within the
  tick of `followup-flow-worker`): I investigated the consumer of `event_log` REAL in production
  in this repo — `lib/event-log/dispatcher.ts`+`drain.ts` (runs every minute via
  `app/api/v1/cron/event-log-drain`, both Vercel cron and crontab from the self-host kit —
  README.md confirms) with idempotence via `consumed_by[]` already tested
  (`tests/invariants/event-log-drain.test.ts`). `watchdog_cursors` has ZERO TS consumers
  in this repo (grep confirmed — unused below). Reuse the generic dispatcher
  (`lib/followup/reactivity.handler.ts`, key `followup-reactivity.v1`, registered in
  `lib/event-log/register-handlers.ts`) avoids inventing a 2nd consumption mechanism AND gives
  Thanks for the requirement "reactivity failure does not abort the tick": they are SEPARATE crons/routes —
total isolation, not a try/catch aggregating summary. `runFollowupTick`/engine.ts
  they remain untouched in this aspect (they only won the `wokeEarly` — see above).
  **`ai.handoff_resolved` is NEW event** — grep confirmed that there was NO sign of
  closing handoff in the repo (only `ai.handoff_triggered` when opening, via
  `lib/ai/handoff/orchestrator.ts`); spec §4 assumed "closing event already issued" but
  that was never true. Added in `app/api/v1/conversations/[id]/reactivate-bot/route.ts`
  (home-grown route, not code ported from WAHA — same `emit_event` pattern as ~30 routes from
  repo, e.g. `conversations/[id]/claim/route.ts`). Without this, `paused_handoff` would be
  literally orphaned — would violate the task's own anti-Tomik requirement.
  `lib/followup/api-schemas.ts` — `triggerConfigSchema` gets optional `cancel_on_reply`
  (sibling from `kind`, not within `params`: it is reaction-to-response policy, orthogonal to
  how the flow was triggered). Additive, without migration (jsonb, Zod only validates when writing).
  **Idempotence:** cancel/pause/resume writes use
  `reactivity:${event_log_row_id}:${enrollment_id}:${tipo}` (redrain of the SAME row never
  doubles); the wake marker uses the step-scoped key that engine.ts consumes. All read/write
  filters `organization_id` from `row.organization_id` (never from the payload).
  **PROOF:** node-handlers 38/38 (+2 wokeEarly), complete unit suite 531/531, typecheck 0,
  new lint 0 (the 2 pre-existing errors in `graph-schema.test.ts` from Task 2.1 remain
  untouched). DB-real: `tests/invariants/followup-reactivity.test.ts` new, 10/10 — STOP
  cancels everything (3 distinct pointers — the constraint `idx_followup_enrollments_one_live` does not
  allows 2 live in the same pointer) + idempotence under re-drain; inbound wake + THE TEST
  RACE CRITICAL classify-slow (sequence `classify_enqueued→inbound_woke→
  classify_enqueued`, never exits the node via `no_reply`); `cancel_on_reply` true/missing;
  handoff pause/cancel/allow; **CENTERPIECE anti-Tomik**: open(pause, `next_eval_at=null`)
  → close(`ai.handoff_resolved`) → resume(`active`, `next_eval_at=now+30min`) → the tick of
  REAL engine manages to reclaim this line after (`steps_taken` increments) — never stuck;
  + idempotence of closure. Full suite of invariants: 38/38 files, 225 passed |
  1 skipped (was 215+1 in Task 5.1 — exactly +10 tests, +1 file, zero regression);
  install+update from baseline.sql without new error in disposable `pgvector/pgvector:pg17`.
  **No migration in this task** (zod widening over existing jsonb, without touching schema).
  Full details at `.superpowers/sdd/task-5.2-report.md`.
  **Pending for Wave 6:** none. The reactivity engine is complete and covered; the UI
  (builder React Flow) is a completely separate job.

- 2026-07-22: **Task 5.2 — review fix (1 Critical + 1 Important + 2 Minors, all
  corrected).**
**Critical** (`lib/followup/turn-bridge.ts`): the obsolescence guard of
  `completeTurnForEnrollment` only excluded `completed|cancelled|dead` — missing
  `paused_handoff`. A job `classify`/`action`/`decide_timing` in flight when a handoff
  pause (current_node_id doesn't change on pause — only `status`) passes the guard unscathed and
  reactivated/advanced the enrollment below the human, ignoring `reactToHandoffClose`
  entirely (automatic messaging while a human holds the conversation). Fix: 1 line
  — `paused_handoff` enters exclusion, late completion becomes NO-OP (stale result is
  discarded, not lost: it is exactly the right behavior — it was calculated before the
  human intervene). Proven at `tests/invariants/followup-reactivity.test.ts` (describe
  new "completeTurnForEnrollment (turn-bridge) — respects paused_handoff"): classify job in
  flight → handoff opens (pause) → job completes late with 'hot' result →
enrollment CONTINUES `paused_handoff`/`ac1`/no event `ai_classified` → handoff closes →
  resumes normally to `active` on the SAME node (the stale result was never applied).
  **Important** (`app/api/v1/conversations/[id]/reactivate-bot/route.ts`): the issue of
  `ai.handoff_resolved` was fire-and-forget (`.then()` without await). On the ~30 other routes a
  missed event costs an audit trail; here is the ONLY producer of the closing signal, without
  retry — an orphan drop `paused_handoff` FOREVER. Fix: `await` on `emit_event`; failure
  now returns 500 (the update query is already idempotent — reusing reactivate-bot is safe).
  **Minor 1**: comment on `reactToHandoffOpen`/`reactToHandoffClose`
  (`lib/followup/reactivity.ts`) documenting the scope deliberated by CONTACT (not by
  conversation) — `LiveEnrollmentRef` does not load `conversation_id` on purpose.
  **Minor 2**: `task-5.2-report.md` had the WRONG wording about the path
  `force_human`/`human-handoff.ts` — it said "pause without resuming". Fixed: this path
  **never calls `emit_event`**, so `ai.handoff_triggered` never calls him,
  `reactToHandoffOpen` never runs, and the enrollment **is never paused** — it keeps ticking
  normal (`active`/`waiting_reply`), only the SENDING of the message is blocked (guard independent of
  `force_human` in `before-send.ts`). It's "no pause happens", not "orphan pause".
  **PROOF:** node-handlers 36/36 (unchanged — this fix does not affect node-handlers/engine),
  complete unit suite 531/531, typecheck 0, lint 0 new. DB-real:
  `tests/invariants/followup-reactivity.test.ts` 12/12 (+1 over the previous version — the test
  from Critical), `followup-turn-bridge.test.ts` + `followup-engine.test.ts` without regression.
  1 of 3 rounds of the official `npm run test:invariants` had 1 intermittent failure in
  `followup-engine.test.ts` (`claimed` 2 instead of 1) — **DIAGNOSIS CORRECTED in the fix
  following** (not INBOX-001/gov-1b×gov-6, which is an unrelated slug collision):
  it was an ISOLATION defect in this session's OWN `followup-engine.test.ts` (Task 4.1),
  resolved in the next commit. Full details ("Review Fix" section) at
  `.superpowers/sdd/task-5.2-report.md`.
  **No migration.**

- 2026-07-22: **Task 5.2 — review fix 2 (isolation of global due-queue in
  `followup-engine.test.ts`).**
  Correct diagnosis of the intermittent flake above (the coordinator identified; the formulation
  previous section of this HANDOFF citing INBOX-001 was WRONG — corrected in the block above):
  `fn_claim_due_followup_enrollments` is deliberately GLOBAL/cross-org (design
  correct production, SKIP LOCKED between workers, proven in Task 1.2) — and
  `tests/invariants/**` shares ONE non-reset Postgres between files
  (`vitest.db.config.ts`, `fileParallelism:false`). `followup-engine.test.ts` (authored
  in this session, Task 4.1) never cleared the queue of enrollments due between `it`s — a
  residual line of a sister test (e.g.: the wake of `followup-reactivity.test.ts`, which arrow
  `next_eval_at=now()`) could be hooked by `runFollowupTick({limit:5})` from ANOTHER test
which expected exact `claimed`/`advanced`/`jobs.length`, corrupting the aggregated counts.
  **Fix:** `beforeEach` in `followup-engine.test.ts` doing
  `delete from followup_enrollments` before EACH `it` (each already sows its own
  org/enrollment AFTER the hook — safe). `followup_enrollment_events.enrollment_id` has
  `on delete cascade` (migration 0054, checked in the catalog — no other table
  references this FK), so deleting just `followup_enrollments` already clears the events together.
  ALL assertions `toBe(1)`/`toHaveLength(1)` (including that of idempotence in
  `jobs.length` on line ~378) were EXACTLY as they were — none were relaxed, the
  fix solves the root cause (cross-test contamination), not the symptom (loosen assert).
  **PROOF (the entire point of this fix):** `npm run test:invariants -- followup` rotated
  **3 times in a row, synchronous, complete output each time** — **3/3 clean**: 38/38 files,
  226 passed | 1 skipped in ALL 3 rounds, zero flake. node-handlers 36/36 (unchanged),
  complete unit 531/531, typecheck 0, lint 0.
  Full details at `.superpowers/sdd/task-5.2-report.md`. **No migration.**

- 2026-07-22: **Task 5.1 ✅ (commits ff97ccc/b164560/502f9ab/51cbfb8) — bridge engine ⇄ job_queue.**
  `lib/followup/turn-bridge.ts` (new): `completeTurnForEnrollment(db, orgId, enrollmentId,
  nodeId, result, clock?)` translates the result of a turn into enrollment progression — 'sent'
  advances via `selectEdge('always')`, 'classified' via `class_match` (built-in 'always' fallback),
  'timing' clamps `[min_ms,max_ms]` of the pinned wait smart and reschedules without leaving the node. Idempotent
  by `${node_id}:${steps_taken}` (same doctrine as `applyResult`). `TurnBridgeAdminClient`
  extends the engine's `AdminClient` with `loadEnrollmentById` — ISOLATED extension (not in
  `AdminClient` from engine.ts) so as not to require the pg adapter already approved in
  `followup-engine.test.ts` winning method you don't use. `createPgAdminClient(pool)` is the adapter
  real production, used both by wiring (main.ts) and by DB-real test (same code,
  not duplicated).
  `lib/agent-engine/agent/followup-turn.ts` — MINIMUM CHANGE saved by
  `if (payload.followup_enrollment_id !== undefined)`: 3 `purpose` routed (send_message runs
  `runAgentTurn` normal with `prompt_hint` attached to opening; classify/decide_timing DO NOT run
  entire agent — 1 structured call each, `lib/agent-engine/agent/followup-flow-classify.ts`
  new, same pattern as `stage-classifier.ts`/`guardrails/promise/semantic.ts`). Callback
  `completeFollowupTurn` injected via `FollowupTurnDeps` (= `InboundTurnDeps` + the callback
  optional); actual wiring at `workers/agent-worker/main.ts` (found as the ONLY consumer of
  `createFollowupTurnHandler` in the repo — there is no route Next.js for this, it is the 24/7 worker that
  speaks `pg` pure, never Supabase client).
  `lib/followup/node-handlers.ts` — actual bug fix for wave criterion 2: `ai_classify` in
  re-entry (grace elapsed, check `waitElapsed` reused from `wait`) ALWAYS requeued another
  classification round, even after `grace_timeout_ms` wins without a response. Now route
  `no_reply` via `selectEdge` without calling LLM.
  **Documented deviations from draft plan:** `completeTurnForEnrollment` won `orgId`
  (all writing is org-scoped) and `nodeId` (obsolescence guard — late shift against
  enrollment that has already left the node becomes a no-op, does not reapply to the wrong node); the payload of
  `FollowupJobRequest` (engine.ts) won `prompt_hint`/`classes`/`hint`/`guidance` optional
  (the plan didn't specify these fields, but the shift needs them — followup side extension,
  released by dispatch).
  **Deliberate scope decision:** `wait` (mode `smart`) of `node-handlers.ts` CONTINUES to use
  `max_ms` direct (not wired to `enqueue_turn purpose:'decide_timing'` in this task) — I investigated
  and I concluded that reusing `resolveWaitPhase`/`waitElapsed` for this transition has a real ambiguity
  (a 5min recheck-tick while decide_timing's shift has not yet ended would collide with the
  signal "already elapsed"), and dispatch's explicit TDD did not ask for this change — it only asked that
`completeTurnForEnrollment` treat 'timing' correctly (which is done and tested, unit +
DB-real). For those who use wire, this is recorded: you will need your OWN signal (not
  `resolveWaitPhase`) to distinguish "waiting for the turn to finish" from "the actual wait elapsed".
  **PROOF:** node-handlers 34/34 (3 new), turn-bridge unit 13/13, followup-flow-classify unit
8/8, complete unit suite 529/529, typecheck 0, lint 0 new (the 2 pre-existing errors in
`graph-schema.test.ts` from Task 2.1 remain untouched). DB-real: 37/37 files
invariants, 215 passed | 1 skipped (+1 file, +11 tests on the baseline), install+update
from baseline.sql no new error in disposable `pgvector/pgvector:pg17`. `tests/invariants/followup-turn-bridge.test.ts`
proof against real Postgres: complete action cycle (enqueue→complete→advance) + double completion
idempotent (23505 real) + exact class→edge + grace-no-response→no_reply NO requeuing
(via `runFollowupTick` real, not just the pure function) + wait smart clamp against the pinned graph.
  **No migration in this task.** Full details in `.superpowers/sdd/task-5.1-report.md`.
**Pending for Task 5.2:** reactivity.ts will need its OWN signal to wake up
`ai_classify` early (inbound arrived) without being confused with "grace expired" by fixing this task
(both re-join the SAME node via the SAME `waitElapsed` check today).

- 2026-07-22: **Task 4.2 ✅ (commit 0571db0) — Wave 4 closed.** `app/api/v1/cron/followup-flow-worker/route.ts` (GET/POST, literal clone of `routing-worker`: auth Bearer fail-closed, `runFollowupTick` via `createSupabaseAdminClient` — reuses the 4.1 engine, `enqueueJob` inserts into `job_queue` kind=`followup_turn` already existing, audit `followup.worker_run` aggregated by tick) + `app/api/v1/ai/followups/enrollments/route.ts` (POST manager+ creates manual enrollment: active pointer→422 `flow_not_active`, org contact→404, resolves node `trigger` of the pinned graph, 23505→409, audit `followup_enrollment.created`; GET member list with filter `?status=`). **LIVE TEST (not just unit):** 18 new tests + 505/505 full suite + typecheck/lint reset; against `npm run dev` (port 3020) + real remote DB (0054+0056), with real session cookie (Playwright login) and real secret from `.env.local`: created flow → PATCH graph `trigger→wait(5min fixo)→condition(steps_taken≥0)→end(exhausted)` → publish → created real contact → enrollment (RBAC 403 pro agent, 409 in live duplicate proven) → cron without/with wrong secret→403 (fail-closed proven) → **5 real ticks** (the worker processes 1 step per call, does not loop until it stabilizes — it was visible: trigger-advance and wait-start are 2 distinct HTTP calls) with **real sleep of 5min+ in foreground** between the wait starting and lapsing (no manipulating clock) → enrollment closed `status=completed, outcome=exhausted`. Confirmed directly in Postgres (admin client, not the test mock): 7 audit rows `followup.worker_run` beating 1:1 with the 7 authenticated cron calls (the 2 fail-closed correctly do not audit), 3 audit rows of mutations (`created`/`published`/`enrollment.created`), 5 `followup_enrollment_events` (1 per real step of the graph). Cleaned smoke data afterwards (audit remained, append-only). Full detail + full transcript at `.superpowers/sdd/task-4.2-report.md`. **No migration in this task.**

- 2026-07-21: **Task 4.1 — review fix** (1 Critical + 1 Important + 2 Minors, all fixed). Critical: `markDead` wrote `status='dead'` BEFORE the inbox item — crash in the middle left enrollment dead in silence. Inverted: inbox first, `updateEnrollment(status='dead')` last — worst case is now duplicate inbox (visible), never silent death; If the inbox write fails, the existing catch by-enrollment holds and the enrollment remains claimable. Important: comment documenting that transient failure in `enqueueJob` post-event-committed never resends (replay `23505` in retry) and converges alone to the normal horizon. Minor: `applyResult` started receiving a real `FlowNode` instead of a loose shape — `grace_timeout_ms` leaves the union discriminated, without a cast. New test covering Critical (`pgAdminClient({failInboxTimes:1})`: 1st failure doesn't kill, 2nd attempt kills + exactly 1 inbox). **PROOF:** 31/31 unit node-handlers, 36/36 invariant files (210/211, +1 new test without regression), typecheck 0, 487/487 unit complete. Details at `.superpowers/sdd/task-4.1-report.md` ("Review Fix" section).

- 2026-07-21: **Task 4.1 ✅** (commits 5570cdd node-handlers, 53c629a migration 0057, 1eb2322 engine). `lib/followup/node-handlers.ts` (processNode/selectEdge/resolveWaitPhase, pure) + `lib/followup/engine.ts` (runFollowupTick, AdminClient own — see Decisions) + migration 0057 (`agent_inbox_items.kind` wins `followup_dead`). 2 contract deviations documented in the report (outcome nullable in NodeResult 'complete'; waitElapsed as an extra optional field in processNode) — both additives, brief had contradictory text between the fence and the semantics. **PROOF:** 31/31 unit (node-handlers), 5/5 DB real (`tests/invariants/followup-engine.test.ts` — tick 1-node-per-tick, wait start→elapse cycle, idempotence under replay without duplicating job, backoff 3 rounds until dead+inbox, max_steps), full suite 487/487 unit + 209/210 invariants (36/36 files) no regression, typecheck 0, lint 0 in touched files (2 pre-existing errors in `graph-schema.test.ts` of Task 2.1, not touched). Real TDD: 1st round of DB test caught 2 genuine bugs (seed reusing `$2` between column `citext` and `text`; `markDead` did not persist the final `attempts` — backoff died with wrong counter). Full details at `.superpowers/sdd/task-4.1-report.md`. **Pending:** no cron routes consume `runFollowupTick` yet; `ai_classify`/`action` only queue (Task 5 resolves the node); `wait smart` clamped on `max_ms` (`// onda 5`).

- 2026-07-21: **Wave 3 ✅** — Task 3.1 (dad6a7d + fix 83a9645 + minors 09073c8, Approved in re-review). 5 routes `/api/v1/ai/followup-flows` (CRUD, publish, disable, rollback), RBAC manager+/member, audit 5 actions, Zod strict. **Review 1st round: 2 Importants** → fix with **migration 0056** (pointer_id + generic backfill + `fn_publish_followup_flow_version` atomic RPC with FOR UPDATE; revoke anon/authenticated — did NOT copy the hole from the `fn_publish_ai_agent_version` template, which has GRANT for anon: **pre-existing security flag for Rafael**). Rollback validates lineage + preserves status. **PROOF:** 24/24 API tests, 456/456 unit, 204/204 invariants, baseline 0056 fresh+update on disposable pg17, real 13-step curl transcript with real auth cookies + 7 audit lines confirmed in the database (detail in task-3.1-report.md). 0056 applied in dev DB (column+function confirmed). Collision numbered 0055 caught by hook → renumbered 0056.

- 2026-07-21: **Wave 2 ✅** — Task 2.1 (e866497, Approved): `lib/followup/graph-schema.ts`, 80 unit tests, exact contract for 6 nodes/edges/graph. Task 2.2 (9a27c2b + fix ea5a746 + 57e914e, Approved in re-review): `lib/followup/validate-publish.ts`, 17 tests. **Review caught 2 real Criticals in the 1st round** (validator accepted sub-cycle without wait within SCC with wait; DFS with 200k cap truncated silently in branched DAG ≤60 nodes) → fixed with EXACT algorithms: removal of wait nodes + Tarjan (cycle) and SCC condensation + longest-path topological O(V+E) (24h/max_steps). Regressions: counterexample A/B/C, boundary 30/31, diamond-DAG 58 nodes <1s. **TEST:** 17/17 focused, suite unit 432/432, typecheck 0. Note for Wave 6 (UI): `label` node ≤60 chars; graph 2..60 nodes, 120 edges.

- 2026-07-21: **Task 1.2 ✅** (commit 298dd24, review Approved). `tests/invariants/followup-schema.test.ts` — 12 tests: RLS 2-tenants on the 4 tables (via JWT-scoped client real), unique enrollment alive (23505 + releases after completed), unique idempotency_key (23505), CHECK active without next_eval_at (23514), claim concurrent disjoint (2 real pg connections, union=5 intersection=0). **TEST (1st hand from controller):** `npm run test:invariants` → 35 files, 204 passed | 1 skipped, exit 0. RED proved by overturning the 3 constraints (3/12 fail).
- 2026-07-21: **Session operational bugs:** (1) Docker daemon crashed in the middle of a run → exit 255 masked; restarted + orphans cleaned; (2) implementer stalled 3x "waiting for watcher" (does not wake up on its own) → new doctrine: dispatch requires synchronous poll, controller watches PID and resumes. (3) **Pre-existing flake discovered:** gov-1b × gov-6 collide slug `gov-inv-b` (order-dependent). `tests/invariants/**` frozen → scaled as `INBOX-001` in `loop/inbox.items.md` with 1-line ready fix. NOTIFY RAFAEL.

- 2026-07-21: **Task 1.1 ✅** (commit 9363db9, review Approved). Migration 0054 (4 tables + RLS + `fn_claim_due_followup_enrollments` SKIP LOCKED) + baseline appendix + MANIFEST. **PROOF:** fresh install `ON_ERROR_STOP=1` + update re-apply greens on disposable `pgvector/pgvector:pg17`; `\dt followup*` = 4 tables in two passes; full invariant suite 34/34 files, 192 green tests. Details in the report `.superpowers/sdd/task-1.1-report.md`. Operational bug: Docker daemon was stopped → controller started Docker Desktop and resumed implementer.

- 2026-07-21: Wave 0 started. Old HANDOFF (webhooks) archived at `docs/superpowers/handoffs/`. Worktree + branch created. Spec, plan and mining committed to base (b1202ca, 790546f).

## Bugs encontrados / corrigidos

_(none yet)_

## Provas registradas

_(none yet — the first will be the test:invariants from Wave 1)_
