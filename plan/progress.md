# Progress — gov-loop (DeskcommCRM · Service Governance)

> Logbook append-only. Each section of the loop closes with 3-5 lines here:
> what you did, observed evidence (actual output, not intention), what remained.

## 2026-07-16 — loop setup (human session, outside the loop)

- gov-loop machine installed (ported from gale-loop) on branch `gov/setup`
  from `main`, in isolated worktree — main checkout (chain
  `vendaval/F2-*`) untouched.
- Backlog created: 27 features in 6 phases (G1 tests → G6 external contract),
  derived from 7 axes of real feedbacks from the model system (abstracted, zero PII)
  + recon of real code (baseline.sql, specs 04/05, MCP tools).
- Spec 13 (skeleton) created; Appendices A/B and §3-§5 are delivered by G1-03/04/05.
- Next: owner reviews `gov/setup`, merges into `main`, and loop opens G1
  (`/deskcomm-gov-loop`). G1-06 is human_input — the 5 product decisions.

## 2026-07-16 — loop session 1 (core) — MAIN REPAIR

- Red input smoke: `pnpm typecheck` with 12 TS errors, all in
  `loop/update-feature.ts` (the loop machine itself, from yesterday's setup).
  Session became repair (§1.8): gov-implementer typed the script (interfaces
  Feature/Plan, flag guard, `fail(): never`) without changing CLI behavior;
  zero any/@ts-ignore; erasable annotations (node 22 type-stripping continues running).
- gov-verifier: PASS (hash-check OK). Tasted round-trip of unknown fields
  from features.json in rewriting and validations failing BEFORE writing.
- Deviation recorded in §0.6: entrance floor had 15 untracked from owner
  (screenshots, AGENTS.md etc.) + `.lina/`. Stashed as "orphan
  2026-07-16T18:43:17-0300" — EXCEPT `.lina/` (Lina Space alive state;
  stashar would take down the owner's app). `.lina/` remains untracked on the ground.
- Next session: main green; G1-01 (CI gate) is the lowest priority eligible.

## 2026-07-16 — loop session 2 (core) — G1-01

- G1-01 (CI gate): `gov:verify` in package.json (string `&&`, exit!=0 proven
  with analogous script) + `.github/workflows/ci.yml` new (pull_request without filter
  of branch — on purpose, PRs gov/* need the gate; push only main; pnpm 9+
  node 20 byte-identical to perf.yml). No envs: the 3 commands do not build Next.
- gov-verifier: PASS, hash-check OK (tree intact before/after verification).
- Registered convention: `verification.commit="self"` = the atomic commit itself
  of the session (self-referencing of sha is impossible pre-commit; audit by
  `git log --grep '<ID>'`). update-feature.ts's first recording normalized the
  features.json formatting (single reformat provided in the script header).
- Entrance floor: AGENTS.md/GEMINI.md reappeared (external app regenerates);
  stashed as "orphan 2026-07-16T18:54:42-0300". `.lina/` remains untouched on the ground.
- Next session: G1-02 (Postgres disposable + isolation 2-tenants) is eligible.

## 2026-07-16 — loop session 3 (core) — G1-02

- G1-02 (Postgres disposable + isolation 2-tenants): `pnpm test:db` goes up
  pgvector:pg17 ephemeral (port 127.0.0.1:54329, --rm, trap EXIT), applies prelude
  of stubs Supabase (roles, auth.uid() via request.jwt.claims, storage.*) +
  baseline install (ON_ERROR_STOP=1) + update, and runs 9 RLS tests via
  `docker exec psql` — zero devDependency new.
- gov-verifier: PASS with independent probes (UPDATE cross-org → 0 rows;
  authenticated without claims → nothing leaks; SIGINT → teardown ok). Hash-check OK.
- Session run by watchdog (Maestro): Architect terminal remained Idle after
  G1-01 and A2A Space cooperation is paused — continuity assumed here.
- Note for future phase: create policy from the baseline appendix (0014/0017) is not
  idempotent ("already exists" tolerated in update) — possible improvement, not bug.
- Next session: G1-03 (7-axis invariant suite) or G1-04 (audit
  gap, no deps) — G1-03 has lower priority (30 < 40).

## 2026-07-16 — loop session 4 (core) — G1-03

- G1-03 (7-axis invariants suite): 8 files in tests/invariants/
  (gov-helpers + gov-1..7), 29 tests total — 22 green + 7 turnstiles it.fails
  with GAP(Gx). `pnpm test:invariants` = test-db harness alias.
- Deviation accepted by the verifier: gap-example "role not editable via API" was ALREADY
  closed (EPIC-09 route in app/api/v1/team/[user_id]/role) → became invariant
  green; real G2 RBAC gaps: pipeline write per agent, conversations write
  per viewer. Ratchet proven in probe (valid assert it.fails → RED suite).
- gov-verifier: PASS, hash-check OK. Spec 13 Appendix A completed (20 lines).
- Next session: G1-04 (audit of gap specs 04/05 vs code — no deps).

## 2026-07-16 — loop session 5 (core) — G1-04

- G1-04 (audit specs 04/05 vs code): Appendix B of spec 13 filled in —
  20 items (9 implemented / 5 partial / 6 missing), every line with file:line
  checked by the verifier (20/20). Atomic claim and handoff §7.5 are real;
  ReassignDialog, AttendantStatusToggle and read-only supervisor missing.
- INB-01 open in inbox (proposal): supervisor read-only §10 without feature G* and
  conflicting with matrix spec 13 §4 (manager org:write) — owner's decision.
- Verifier note for future session: line "supervisor §10" cites
  conversations/[id]/messages/route.ts:38 but the actual POST is
  app/api/v1/messages/route.ts — pointer inaccurate, conclusion correct.
- gov-verifier: PASS, hash-check OK (tree + inbox).
- Next session: G1-05 (target data model + role×resource matrix, deps G1-04 ✓).

## 2026-07-16 — loop session 6 (core) — G1-05

- G1-05 (target data model + role×resource matrix): spec 13 §3 with DDL
  draft of the 5 structures (assignment_events, assignee_kind, conversation
  tags, attendant_availability, settings.routing/visibility_mode), each
  with DIRC; §4 with matrix 11 resources × 4 roles.
- 7 cells PENDANT G1-06 + 1 PENDANT INB-01 (manager×conversations write —
  read-only supervisor conflict). No contrived product decisions
  (verifier scanned cell by cell). Refs baseline.sql:line 8/8 exact.
- Verifier note for G1-06: line 191 uses "decision G1-06b" instead of the literal
  "PENDENT G1-06" — include the routing default when closing the pending.
- gov-verifier: PASS, hash-check OK.
- Next: G1-06 is human_input (only pending phase) → next session opens
the inbox item with the 5 questions and issues checkpoint G1 INCOMPLETE (§5).

## 2026-07-16 — loop session 7 (core) — checkpoint G1

- G1-06 is human_input (only phase pending): INB-02 opened in the inbox with the
5 questions (a)-(e), options and loop recommendation in each one.
- Checkpoint G1 emitido: loop/checkpoints/G1-report.md, Status INCOMPLETO —
  bloqueado (aguarda respostas INB-02/INB-01 + G1.approved do dono).
- Loop STOPPED awaiting approval (input guard #2 holds the next
sessions). The next step is up to the owner: reply to inbox and approve/refuse the checkpoint.

## 2026-07-16 — loop session 8 (core) — G1-06 (human_input applied)

- Dono respondeu INB-02 via chat ao Maestro: (a)=B suas+fila, (b)=B
manual+round-robin, (c)=Reuse role agent, (d)=Immediate transfer,
(e)=The manager sees individual metrics. INB-01: discard supervisor §10.
- Decisions transcribed in spec 13 (§3.5 defaults, §4 matrix 0 PENDENTEs, §5
routing; conservative derivations noted: settings/billing manager =
admin-only, default mode=manual). gov-verifier: PASS (cell loyalty to
cell), hash-check OK. INB-01/02 closed.
- Owner authorized (AskUserQuestion): create G1.approved in his name + turnaround
phase by merge+direct push (option A). Executing in sequence.

## 2026-07-16 — G1 phase turn → main (21:52)

- gov/G1 merged into main (--no-ff, 6ddc08f) and pushed to origin (option A,
  confirmed 2x by the owner via AskUserQuestion). Branch gov/G2 created from main.
- Loop continues in phase G2; first eligible: G2-01 (role×endpoint matrix
server-side). GitHub CI now has ci.yml — first real run on push.

## 2026-07-16 — loop session 9 (core) — G2-01 (open G2 phase)

- Virada G1→main executed (merge 6ddc08f + push, owner's option A); gov/G2 created.
- G2-01 (server-side role×endpoint matrix): single helper lib/auth/require-role.ts
  (getUser + fn_user_role_in_org + fail 403 + audit authz.denied), ~47 rotas
gated according to spec 13 §4 matrix; 21 new tests (115 units in total).
- Verifier round 1: FAIL (lgpd/anonymize checked role in hand, no audit).
  Reparo: helper ganhou opt organizationId (role na org do RECURSO, fail-closed);
  rota migrada. Rodada 2: PASS, hash-check OK.
- GAP(G2) invariants from gov-1-rbac NOT flipped (they are from RLS — G2-03 closes);
decision validated by the 2 verifiers.
- INB-03 opened (follow-ups: onboarding/whatsapp/session without a role gate;
note pro bulk-assign ≥manager in G3-04).
- Handoff: next sessions (G2-02+) delegated to the Architect and Executor terminal
(A2A cooperation resumed by the owner); Maestro-DeskcommCRM becomes a watchdog.

## 2026-07-16 — loop session 10 (core) — G2-02

- G2-02 (editable role): single logic in team/[user_id]/_shared.ts; PATCH
  new canonical at [user_id]/route.ts; /role became fine alias (export PATCH
  preserved — gov-1-rbac invariant or check). Audit: team.role_changed
  APPENDED to the union (member.role_changed is left without an issuer, append-only doctrine).
- UI: Select inline by member (admin only, never in own line), optimism
  react-query with rollback + toast; old dialog removed. Screenshot in
  loop/checkpoints/evidence/G2/G2-02-team-role-selector.png.
- vitest.config.ts: esbuild jsx automatic (first .tsx component test).
- gov-verifier: PASS 1st round, hash-check OK. 123 units + 29 green invariants.
  Non-veto note registered: last admin guard is check-then-write without lock
  (pre-existing from EPIC-09, ms race between 2 admins) — candidate for inbox if
  the owner wants to close with constraint/trigger.
- Next session: G2-03 (RLS by role in config tables — triple migration).

## 2026-07-16 — loop session 11 (core) — G2-03

- G2-03 (RLS per role): migration 0030 in triple (migrations/ + appendix
  baseline + MANIFEST; types.ts untouched — policies do not change contracts).
  crm_pipelines/crm_stages: SELECT org-flat + write manager+; conversations:
  SELECT byte-identical to old (read NOT narrowed — own-scope is G4-01)
  + write agent+ (viewer read-only). Old ALL policies dropped (no orphan OR).
- Ratchet flip: 2 it.fails GAP(G2) of gov-1-rbac turned into normal tests
  (single change to the file; commit with DESKCOMM_GOV_INVARIANTS_EDIT=1).
  New invariant gov-1-rbac-config-write.test.ts (positives+negatives).
- Policy audit registered as spec 13 §4.1; Appendix A: 2 GAP G2 → passes.
- gov-verifier: PASS 1st round, hash-check OK. test:db install+update greens,
  35/35 post-update invariants, 123 units.
- INB-05 open (proposal): spec 13 §4 note 8 provides api_audit_log SELECT
  manager+ "applied in G2", but no G2 feature covers it — owner's decision.
- Next session: G2-04 (e2e Playwright of roles) closes phase → checkpoint G2.

## 2026-07-16 — loop session 12 (core) — G2-04 (complete G2 phase)

- G2-04 (e2e of roles): rbac-roles.spec.ts with 4 tests (agent 403 in
  api-tokens/billing; admin logs in MFA TOTP REAL — utils/totp.ts RFC
  6238 no new dependency; agent sees inbox/kanban; viewer 403 forbidden_role
  in the message POST). Extended seed: +viewer +ensureAdminTotp idempotent.
- Deviation approved by verifier: billing/page.tsx gained admin-only gate of 6
  lines (mirror of api-tokens) — page had NO gate and acceptance
  it would be false without it.
- e2e: 12 passed / 1 failed — red is error-pages "/500", PRE-EXISTING
  (route app/500 never existed, comes from EPIC-12; proven independent of diff).
  Forward-fix candidate outside of epic. Ax reset on touched screens (deletion
  only documented: InboxFilters tablist, pre-existing violation).
- gov-verifier: PASS 1st round, hash-check OK. 123 green units.
- Lossless incident logged: implementer consumed orphan stash 18:54
  (AGENTS/GEMINI identical to those on the disc); orphan 18:43 intact.
- G2 PHASE COMPLETE (4/4 passes:true) → G2 checkpoint in sequence, FOR loop.
- Checkpoint G2 issued (loop/checkpoints/G2-report.md, COMPLETE), loop STOPPED
  awaiting owner approval (G2.approved) or refusal (.rejected).

## 2026-07-17 — loop session 13 (core) — G3-01 (open G3 phase)

- G3-01 (assignment events): migration 0031 in triple creates
  conversation_assignment_events (append-only, RLS org) + fn_conversation_assign
(SECURITY INVOKER, FOR UPDATE + conditional UPDATE + INSERT in the same body —
  atomicidade real; changed_by=auth.uid() anti-spoof). claim/release migrados
  to the rpc preserving 409; new transfer (immediate, G1-06d) + ReassignDialog
  (screenshot em evidence/G3/). database.types.ts regenerado DE VERDADE (estava
  defasado desde ~0021; regen trouxe ai_* de carona — typecheck 0).
- Deviation approved by the verifier: GET /api/v1/team/assignable (agent lists
destinations, just user_id/name/role, no PII) — without that there is no dialog.
- Flip: single it.fails GAP(G3) from gov-3-transfer ("table exists") → green.
  +5 invariantes novos (gov-3-assignment-events), +7 unit. 40 invariantes,
  130 unit, tudo verde. gov-verifier: PASS 1ª rodada, hash OK.
- INB-06 open: (a) fn accepts p_to_user_id without validating membership (valid route;
database no — probe H8); (b) dev's live database without 0030 applied
(schema_migrations stopped at 0027; 0031 applied only to the screenshot).
- Next session: G3-02 (assignee_kind) unlocked; G3-03 also eligible — the
  regra manda menor priority ⇒ G3-02 (prio 20).

## 2026-07-17 — loop session 14 (core) — G3-02 (1 round of repair)

- G3-02 (assignee_kind): migration 0032 in triple — column assignee_kind +
Coherence CHECK (form of implication, verbatim of acceptance) + backfill
before the constraint. Handoff writes event reason=handoff (kind ai→user with
eligible / queue not eligible). Deterministic bot veto in ai-response-worker
  (kind='user' ⇒ skip 'assigned_to_human'). Forward-fix INB-06a: guard de
  membership dentro de fn_conversation_assign via helper fn_member_role_in_org.
- FAIL on 1st check: fn_member_role_in_org (SECURITY DEFINER) executable
by anon (grant inherited from ALTER DEFAULT PRIVILEGES from baseline) + branch
auth.uid() null responded to anonymous request → cross-tenant role enumeration
without authenticating. Repair (1 round): revoke execution from anon explicit in 2
copies (migration+baseline) + invariant that proves permission denied SOB role
real anon + service_role still served. FRESH re-check: PASS, hash OK.
- 47 invariants + 135 green units. database.types.ts edited by hand (gen.
container would pollute Functions with extensions).
- INB-07 open: verifier scan found 6 WRITING SECURITY DEFINER
pre-existing anon-executables (fn_upsert_wa_*, emit_event, fn_log_event,
fn_audit_log_row, fn_mark_conversation_message) — baseline gap, not the
G3-02. The caller-scoped RLS helpers (fn_user_*) DO NOT leak (probe: anon → null).
- Next session: G3-03 (kanban lead owner, prio 30) — eligible.

## 2026-07-17 — loop session 15 (core) — G3-03

- G3-03 (owner of the lead on the surface): OwnerBadge new (real name + initials of the
NAME, dashed badge "No responsible"; design tokens, zero hardcode).
Filter by owner migrated to query param (deep-link ?owner=…); reassign by
  card via submenu → useEditLead → PATCH /api/v1/leads/[id]. Reuso: nome do owner
and selector come from useAssignableMembers (/team/assignable from G3-01); realtime is
useRealtimeChannel that the board ALREADY had (nothing new). No migration (owner_user_id
  already existed). 139 units + 1 e2e of the green filter. gov-verifier PASS 1st round, hash OK.
- Recorded finding (not a code gap): There is NO "lead list" view
  separated — the kanban is the only leads surface. Acceptance 2 talks about
  "column in list" but there is no list; attended only by the board due to lack of
  surface (verifier confirmed seeking). If the owner wants the list, it's a new feature.
- Next session: G3-04 (bulk assign, prio 40) unlocked; or G3-05 (tags, prio 50).
  Lowest priority ⇒ G3-04.

## 2026-07-17 — loop session 16 (core) — G3-04

- G3-04 (bulk assign): surgical diff only in the path assign of the /leads/bulk route
  (move/assign/tag/delete already existed). Gate ≥manager PER-ACTION (2nd requireRole
  only if action=assign → automatic authz.denied; move/tag/delete agent
  intact); validation of owner agent+ member of org → 422 invalid_owner
  (new code at errors.ts; same class as INB-06a); aggregate audit
  leads.bulk_assigned (append no union); toast with count. Limit kept in
  50 (AT-06 shared; Maestro approved not to go up). No migration.
- 145 units (6 new) green; gov-verifier PASS 1st round, hash OK.
- INB-09 open (2 non-vetted verifier notes): (1) owner validation
  gated by isServiceRoleConfigured() — if service role is absent, bypass
  conditional; prod always has); (2) multi-org edge: owner validated on active org
  vs org of UPDATE resolved from 1st lead — actor in 2 orgs could cross (not
  leaks, RLS holds; pre-existing route pattern).
- Phase G3: 4/5. Only G3-05 left (conversation tags, prio 50) → closes the phase.

## 2026-07-17 — loop session 17 (core) — G3-05 (COMPLETE G3 phase)

- G3-05 (conversation tags): migration 0033 triple — conversations.tags text[]
  +GIN + idempotent seed of the canonical vocabulary in
  organizations.settings.canonical_conversation_tags (does not overwrite tenant).
  Extended conversation PATCH (patchConversationSchema, status and/or tags) with
  Zod normalizer (trim/lowercase/dedup, ≤20, ≤40) + audit conversation.tags_changed.
  UI: ConversationTagsEditor (chips + canonical suggestions) in side panel + filter
  by tag in inbox. Vocabulary via server route (cookie HttpOnly — browser client
  does not authenticate, same reason as the board). types by hand (precedent G3-02).
- Axis 7 it.fails flip + org-scoped filter invariant (org1=1, org2=1,
  global≥2, does not leak). gov-verifier PASS 1st round, hash OK. 154 units + 48 invariants.
- G3 PHASE COMPLETE (5/5 passes:true) → G3 checkpoint in sequence, STOP loop at gate.
- Checkpoint G3 issued (loop/checkpoints/G3-report.md, COMPLETE 5/5), loop
  STOPPED awaiting owner approval (G3.approved) or refusal (.rejected).
  7 open INB (03-09, all proposal/non-vetato) copied in §3 of the report.

## 2026-07-17 — post-checkpoint G3 (watchdog/Maestro)

- G3 approved by owner via chat; gov/G3 merged into main and pushada (bff9bae);
  gov/G4 created.
- INB-07 approved → feature G4-00 (hardening SECURITY DEFINER anon) created in
  plane with DESKCOMM_GOV_PLAN_EDIT=1 (ca36202); groups INB-09.
- INB-06b executed: dev database (rrydmwnporysaiysiztn) reconciled — history
supabase fixed (16 MCP versions rolled back, 17 locales applied) and migrations
  0030/0032/0033 applied via supabase db push --include-all. 0031 was already there.
- INB-03/04/05/08 follow open (minor decisions by the owner).
- Next: Architect opens G4-00 (prio 5), then G4-01 (visibility_mode RLS).

## 2026-07-17 — loop session 18 (core) — G4-00 (open G4 phase)

- G4-00 (hardening INB-07/09): migration 0034 triple — anon revoke at 6
  SECURITY DEFINER writing. Implementer DISCOVERY: 2 distinct sources of
  anon-EXECUTE — Group A (fn_upsert_wa_contact/conversation, mark_message) grant
  direct → revoke from anon; Group B (emit_event, fn_log_event, fn_audit_log_row)
  inherited via PUBLIC → revoke from public + explicit re-grant to authenticated/
  service_role. gov-hardening-anon-definer invariant (12 probes) tests at 6 →
  permission denied UNDER anon real + service_role positive. types untouched.
- INB-09 closed in the same feature (acceptance 4): note 1 fail-closed
  (owner_validation_unavailable 422 if service role missing); note 2 authz org
  + .eq organization_id in the SELECT of the bulk (no longer org of the 1st lead).
- Infra INCIDENT: gov-verifier died due to API timeout (stream idle) in the middle
  from the 1st verification — tree checked intact by hash (verifier does not have Write),
  re-dispatched FRESH; PASS in the 2nd. Registration in case of appeal.
- 60 invariants + 155 green units. INB-07 and INB-09 closed (status closed).
- Next session: G4-01 (visibility_mode RLS — the HEART of the epic, decision
  G1-06a default own_and_unassigned).

## 2026-07-17 — loop session 19 (core) — G4-01 (the HEART of the epic)

- G4-01 (visibility_mode RLS): migration 0035 triple. fn_can_view_conversation
  (STABLE SECURITY DEFINER, receives row fields — zero subquery per-row; role
  via auth.uid; anon/public revoked). conversations_select role+visibility-aware
  (restricted agent only; viewer/manager/admin org-wide); messages_select inherits via
  EXISTS in the parent conversation. Default own_and_unassigned (G1-06a).
- 2 implementer root cause findings: (1) rejected scalar-subquery from
  assigned_to (under RLS would give NULL→treated as queue→LEAK); used EXISTS.
  (2) fn_conversation_assign became DEFINER: with SELECT visibility-aware, the
  UPDATE...RETURNING in a transfer re-applied the policy to the new line (new
  owner invisible to the author)→RLS violation broke transfer/release IN PRODUCTION.
  Fix: DEFINER + guard re-asserting autz (caller agent+ same-org; INB-06a
  preserved). E: write-policies FOR ALL re-expressed by-command (the USING of
  FOR ALL permissive also governs SELECT via OR — would override visibility).
- Verifier: PASS 1st round, 7 leak vectors proven (cross-org 0,
  cross-attendant 0, queue per mode, manager org-wide, msg inherits scope, fn anon
  denied, legitimate transfer ok). pg_policy enumerated: conversations have
  EXACTLY 1 policy SELECT (visibility-aware), ZERO FOR ALL. Hash OK. 65
  invariants + 155 units. Axis flip 5.
- Verifier note (non-defect): Direct agent UPDATE/DELETE now limited to
  visible rows (Postgres reads the target row under the SELECT policy) — hardening
  coherent; cross-owner via fn DEFINER, ingestion via service_role. Register
  for G4-02/03 (the agent UI/queries need to rely on this).
- Next session: G4-02 (inbox with scope my/queue/all) or G4-03 (scope in
  kanban) — both dep G4-01. Lowest priority ⇒ G4-02 (prior 20).

## 2026-07-17 — loop session 20 (core) — G4-02

- G4-02 (inbox with scope): My/Queue/All tabs already existed — gap was: (A)
hide 'All' for agent when mode≠all (helper visibleInboxTabs; scroll now
in ActiveOrg, visibility_mode exposed by extending AppLayout's org select
— no new query, no migration); (B) counts via GET /conversations/counts
with createClient() USER-SCOPED (inherits RLS, never admin); (C) tab becomes ?filter=
in the URL (deep-link); (D) Direct URL out of scope → useConversation 404 →
"Conversation not found or out of reach", no stack trace.
- Maestro reinforcement proven: hiding tab is cosmetic, RLS is the guarantee —
  gov-5b (NEW invariant) proves agent all=2 (own+queue) < manager all=3 (total);
agent forcing where-id-other=0. The agent<manager difference is anti-admin proof.
- Incident: implementer stopped 1x due to an API timeout (stream idle) midway; the
SendMessage of the reinforcement automatically RESUMED from the point — concluded in the 2nd.
- gov-verifier PASS 1ª rodada, hash OK. 165 unit + 71 invariantes (gov-5b 6/6).
- Next: G4-03 (scope in kanban/leads for agent) — dep G4-01, prio 30.

## 2026-07-17 — loop session 21 (core) — G4-03

- G4-03 (escopo de leads): migration 0036 tripla. fn_can_view_lead espelha
  fn_can_view_conversation (owner_user_id, same visibility_mode). crm_leads:
  org-flat FOR ALL DROPPED, re-expressed per command (the G4-01 trap);
SELECT visibility-aware; own pro agent writing (drag-and-drop of own lead
passes, from another agent = 0 rows, WITH CHECK blocks creating for another),
  manager+ org-wide (bulk assign G3-04 intacto). DIRC RLS-vs-server-side na spec.
- Care of the Maestro (lead without owner) proven — 4 mirror numbers of conversations:
own_and_unassigned see=1/move=1; own see=0/move=0. Board without new code (already
  user-scoped, RLS filtra; contadores coerentes).
- Incident: implementer stopped 1x due to a mid-stream API error; partial work
  intact in the tree (migration+fn done), resumed via SendMessage from the exact point
  — completou DIRC+invariante. gov-verifier PASS 1ª rodada, hash OK. 84 test:db,
  165 unit, gov-5c 13/13.
- Screenshot: verifier judged INAPPLICABLE (diff does not touch UI — zero components/
hook/page; pre-existing board; proof is the test on the disposable Postgres that
2 acceptance requests). Didn't veto it.
- INB-10 aberto: crm_lead_activities/crm_lead_links seguem FOR ALL org-flat —
Invisible lead timeline/links leak by direct query. Pre-existing gap.
- Next: G4-04 (metrics per person responsible) — closes phase G4.

## 2026-07-17 — loop session 22 (core) — G4-04 (COMPLETE G4 phase)

- G4-04 (metrics per person responsible): spec §6 written BEFORE the code (won/lost
by owner about closed_at, conversations by assignee about assigned_at, TTFR =
  1ª outbound de HUMANO menos 1ª inbound). fn_attendant_metrics SECURITY INVOKER
— RLS 0035/0036 is the gate (agent aggregates = only its own, automatic; manager+
org-wide + filter by attendant). Migration 0037 triple: 2 partial indexes.
Route /api/v1/metrics/attendants client USER-SCOPED (admin only resolves name).
New UI: Performance page (pipeline + table per agent + filter) + nav.
- 2 detalhes do Maestro provados: (1) TTFR exclui bot (sent_by_user_id not null;
bot has sent_via='ai'+null) — seed with bot BEFORE human, TTFR ignores;
  (2) EXPLAIN under role agent AND manager (not superuser), Index Scan, without seq scan.
- Exact numbers (gov-8, 12/12): manager A=[3,1,2,90s] B=[1,2,1,30s]; won/conversation
  outside the window doesn't count; agent A own-scope sees own + [] for B; scope-aware pipeline.
- Screenshot via Supabase LOCAL (did not touch remote): G4-04-metrics-manager.png
  primary with real data. infra INCIDENT: supabase local start crashed
  Docker from host; I restarted Docker Desktop (kill -9 + reopen, 2 attempts) and
  dropped supabase local containers — environment recovered, docker run OK,
  test:db ran verifier. -agent.png exited on loading (crashes on capture);
  agent's own-scope proven by gov-8.
- gov-verifier PASS 1st round, hash OK. 96 invariants + 165 units.
- G4 PHASE COMPLETE (5/5) → G4 checkpoint in sequence, STOP loop on gate.
- Checkpoint G4 issued (loop/checkpoints/G4-report.md, COMPLETE 5/5), loop
  STOPPED awaiting owner approval (G4.approved) or refusal (.rejected).
  5 open INB (03/04/05/08/10, proposal/non-vetoants) copied in §3.

## 2026-07-17 — G4 phase change → main (watchdog/Maestro)

- G4 approved by the owner via chat ("resume"); gov/G4 merged into main and pushada
  (59b0d33, includes the 2 commits of webhooks docs from another session of the owner);
  gov/G5 created. INB-03/04/05/08/10 follow open (re-present at checkpoint G5;
  INB-10 is a precondition of G6).
- Next: Architect opens G5-01 (routing config + availability). Ceiling 10/12 today.

## 2026-07-17 — infra incident + checkout crash (watchdog/Maestro)

- 16:55: G5-01 blocked — disk 100% (1.5Gi free) + untracked from Vendaval fusion
  (lib/agent-engine, migration 0038 collision) breaking smoke at checkout.
- Watchdog freed 6.5Gi (npm/uv/puppeteer/pnpm caches) → 8Gi free.
- 17:11: Terminal B created loop/STOP claiming git clean ~17h deleting work
  of the merger. Investigation: gov-loop uses stash (not clean); confirmed job saved
  in the worktree ../DeskcommCRM-vendaval. Main was changed to
  fusion/vendaval by mistake and was reversed by Maestro do Vendaval.
- Coexistence agreement: fusion lives in worktree (branch gale-fusion);
  NNNN 0038-0049 reserved for gov-loop, merger renumbers 0050+.
- 17:5x: main back in gov/G5, clear, typecheck OK. STOP removed by
  watchdog with authorization from the team that created it. Loop resuming at G5-01.

## 2026-07-17 — loop session 12 (core) — SMOKE REPAIR (not G5-01)

- Input with RED smoke, but it was NOT the main: vitest was sweeping the
  nested worktree .claude/worktrees/webhooks/ (Colleague Gale merger) —
  275 test files / 5218 tests instead of our 165. 67 failures were from worktree
  (broken imports, Playwright specs in vitest) + double React (node_modules do
  worktree) breaking our component tests with useContext null.
- REPAIR (§1.8): vitest.config.ts exclude won ".claude/**" and "node_modules"
  became "**/node_modules/**". Suite returned to the correct 165 (22 files).
- NON-code residue: 2 TeamMembersClient interaction tests (G2-02)
  fluctuate in the 5s timeout under machine load at 51 (catastrophic — build/test
  from colleague on worktree). SAME test passes at 2993ms (low load) and fails
5758ms (load 51). Code are (green gov-verifier on G2-02). I will NOT mask the
  timeout — is infra, resolved when the load normalizes.
- G5-01 NOT started: §1.8 (smoke-red session is repair, 1 delivery) +
  test:db (Docker+pgvector) unfeasible to load 51. Loop sleeps (12/12 of the ceiling);
  tomorrow opens G5-01 with the machine cold.

## 2026-07-18 — loop session 13 (core) — G5-01 (open G5 phase)

- G5-01 (availability + routing config): migration 0039 (NOT 0038 — collided
  with colleague's feat/webhooks-automation; I corrected it before coding). attendant_availability
  (is_available, capacity, schedule jsonb tz-aware, last_heartbeat_at) + RLS
  per-command (SELECT org-wide; write own-OU-manager; without FOR ALL). settings.routing
  Zod (mode manual|round_robin default manual; config knobs, not hardcoded).
- Implementer decisions: eligibility in pure TS (lib/routing/eligibility.ts,
  now injected → clock mocked; tz-aware via Intl, without dep); heartbeat = TS cron
  GET /cron/attendant-heartbeat (Bearer, trigger NEVER does HTTP), auto-offline
  15min (HEARTBEAT_TIMEOUT_MINUTES nominated); new route /settings/routing
  (manager+) separated from updateTenant (admin-only) — matrix §4 note 5. UI toggle
  postponed to G5-04 (no .tsx in diff → screenshot not required, verifier confirmed).
- 3 API routes v1 + cron; audit on each mutation (3 actions append-only). Flip
  gov-4 (attendant_availability exists) + shape + RLS write-scope.
- gov-verifier PASS 1st round, hash OK. 178 units + 100 invariants; RLS probes
  cross-attendant (agent writes own=1, other=0, manager=any).
- INB-11 open: block attendant_availability DUPLICATE in baseline.sql (lines
  4936+4999, same SQL, different headers) — harmless (idempotent, install+update
  green) but noise; dedup in a forward-fix.
- Next: G5-02 (routing worker via event_log) — consumes eligibility from here.

## 2026-07-18 — loop session 14 (core) — G5-02

- G5-02 (routing worker): trigger AFTER INSERT (migration 0040) issues
  conversation.routing_requested only when conversation is BORN without an owner (WHEN
  assigned_to_user_id IS NULL AND status IN open/pending) — ZERO trigger
  UPDATE ⇒ worker assign DOES NOT re-issue (physical anti-echo, not convention).
  worker (lib/routing/worker.ts): drain with claim CAS pending→processing→done/
  dead (VALID statuses of event_log_status_check, not the processed/failed ones that
  agent-dispatcher uses it wrong), assigns via fn_conversation_assign(reason=routing)
  atomic; decide.ts is PURE logic (round_robin/manual/backoff/dead).
- Maestro caution proven: anti-echo count=1 after 2 assigns (not 2/3);
  idempotence (2nd assign expected=null → 0 rows, 1 event); not eligible →
  CONFIG backoff (next_attempt_at=now+backoff_seconds, attempts++, dead after
  max_retries); manual → no-op; unreachable load (schema) → defensive branch.
- gov-verifier PASS 1st round NO findings, hash OK. 188 units + 107 invariants
  (gov-4b 7/7). No flip (there were no worker it.fails; gov-4b is addition).
- INB-12 open: 2 divergent round-robins (decide.ts selectRoundRobin vs
  handoff pickRoundRobinAssignee) — duplication debt, extract to common lib.
- INB-13 open: pre-existing agent-dispatcher BUG (lib/ai/dispatcher/index.ts
  :403/456 writes status processed/failed, invalid on event_log_status_check →
  UPDATE violates constraint at runtime). It is NOT from G5-02.
- INFRA MITIGATION: docker prune volume recovered 28.34GB (dangling volumes
of accumulated test:db) — disk 193Mi→15Gi. Running periodic prune prevents the
  constraint that stalled the loop.
- Next: G5-03 (queue visible + notification).

## 2026-07-18 — session 15 (note) — G5-03 hash-check invalidated by concurrent edit
- 1st check of G5-03 gave PASS, but the hash-check FAILED: the tree changed during
the verification. Cause proven NON-verifier: app/page.tsx (editing from OTHER terminal
in the same worktree — refactor landing→redirect) went from M→clear during the window.
HEAD didn't move, my 9 G5-03 files intact. Guard false positive, caused
via shared checkout. §3: I re-check fresh anyway (I don't rationalize guard).

## 2026-07-18 — loop session 15 (core) — G5-03 (closed after re-check)
- G5-03 (visible queue): queue ordered by last_inbound_at ASC (SINGLE source;
tiebreak id ASC) with position (index+1 in the same list) + "Waiting for X" —
the Maestro's care (order↔position coherence) proven: 3 conversations 10/30/2min
→ OLD=pos1. Count = counts.unassigned (same predicate). Notification = badge
  + realtime (acceptance fallback; no new system, decision in spec §5).
No migration. unread in tested worker assignment (stale 7→0).
- Re-check: 1st gave PASS but hash-check tripped due to COMPETITION edition
(app/page.tsx from another terminal, M→cleared during verification; false positive,
my files intact). §3 applied: FRESH verifier → PASS 2nd, STABLE hash
(worktree quiet after Maestro isolates the cause). 188 units + 112 invariants.
- app/page.tsx (refactor landing→redirect from colleague) NOT committed (outside the
scope; git add by explicit path). Next: G5-04 (admin panel) CLOSES the phase.

## 2026-07-18 — loop session 16 (core) — G5-04 (COMPLETE G5 phase)

- G5-04 (attendant panel): "Service" tab in app/app/team (Tabs) — list
  agent+ with HONEST status (isHeartbeatStale: online-but-stale >15min → offline),
current load (OPEN_LOAD_STATUSES moved to eligibility.ts as single source, worker
import → displayed load = router load), capacity/time editable inline
(manager+), routing mode card (manual|round_robin; 'load' disabled
"coming soon" never goes to the API) persisting via PATCH /settings/routing. No migration.
- Root-cause of implementer: RLS of user_organizations limits manager to only see
own line via /team → extended GET /attendants/availability to roster
  auto-suficiente (service role + filtro org manual, anti-pattern 10 satisfeito,
no cross-org leakage). INB-14 records the /team gap.
- Incident: implementer died due to auth-error (Not logged in) in the middle of
  screenshot; /login refeito, resumido do ponto exato → completou screenshot +
  teardown (supabase stop + docker volume prune, vendaval preservado).
- gov-verifier PASS 1st round WITHOUT findings, hash OK (quiet worktree). 192 unit,
config-worker 4/4 (manual mode→does not assign, round_robin→assigns, capacity
reduce→ineligible→requeue, knob backoff not hardcoded). Screenshot with Bruno
  online-mas-stale mostrado offline (vitrine do status honesto).
- app/page.tsx and graphify-out/ (other endpoints) NOT committed (explicit add).
- G5 PHASE COMPLETE (4/4) → G5 checkpoint in sequence, STOP loop at gate.
- Checkpoint G5 emitido (loop/checkpoints/G5-report.md, COMPLETO 4/4), loop
STOPPED awaiting approval from the owner (G5.approved). 9 INB open in §3.
INB-10 is precondition of G6 (the owner has already agreed).

## 2026-07-18 — G5 phase change → main + origin integration (watchdog/Maestro)

- G5 approved by owner; gov/G5 merged into main. Surprise: origin/main was 55
  new commits (PRs #7 redirect, #8 webhooks-automation with migration 0038,
  #9 oss-hygiene). Integration with 5 additive conflicts resolved keep-both
  (schemas, vercel crons, audit unions, stitched database.types, baseline
  0038→0039→0040). typecheck reset, 256 green units (1 webhook flake in the 1st
  round, green in the 2nd). Push d8a7880; gov/G6 created.
- Owner decisions: INB-10 → G6-00 (prio 2, precondition G6-03); INB-13 → G6-05;
  INB-14 → G6-06. G6-03 now depends on G6-00. INBs marked answered.
- G6 = last phase of the epic (7 features: 00/05/06/01/02/03/04).

## 2026-07-18 — loop session 17 (core) — G6-00 (open G6 phase)

- G6-00 (INB-10, precondition of G6-03): migration 0042 triple. SELECT from
  crm_lead_activities/crm_lead_links via EXISTS on parent lead (fn_can_view_lead from
  G4-03 reused, NOT scalar-subquery — lesson G4-01). crm_lead_links FOR ALL
  DROPED and re-expressed by-command (the trap). Write ORG-SCOPE preserved
  byte-identical (Maestro caution: polymorphic timeline written by service
  role/IA/panel cannot break) — positive test service-role-insert=1 +
  agent-insert-own=1.
- NNNN: 0041 already taken by fix/webhooks-secret-encryption (colleague) → used 0042.
- Load unlocked (57→9, owner closed Chrome tabs). Smoke 256/256 (webhooks
  colleague on main now). gov-verifier PASS 1st round NO findings, hash OK.
  gov-5e 8/8 (cross-attendant 0, own 1, manager all, service role writes).
- INB-10 closed. Next: G6-05 (prio 4, invalid forward-fix agent-dispatcher status).

## 2026-07-18 — loop session 18 (core) — G6-05

- G6-05 (INB-13, runtime bug): dispatcher wrote 'processed'/'failed' status
  that violate event_log_status_check (only pending|processing|done|dead) — UPDATE
  it failed at runtime and the event was stuck in pending (latent reprocessing).
  Surgical fix: :403 processed→done, :456 failed→dead + doc-comment. NO migration
  (right constraint, wrong code). Mirrors the G5-02 routing-worker.
- Maestro caution proven: :456 is the ONLY terminal branch (catch from dispatchAgents);
  retry is already a SEPARATE function (requeueEvent :279, pending+backoff) — I DID NOT collapse
  retry in dead. Zero readers downstream of 'processed'/'failed' (all filter 'pending').
- Invariant dispatcher-event-status: proves violation with old values (psql
  real ERROR) + cycle pending→processing→done/dead. gov-verifier PASS 1st round
  NO findings, hash OK. 256 units + 171 test:db.
- Infra (non-code) finding: scripts/test-db.sh uses fixed port/name → rounds
  parallel lines between terminals collide (docker rm crossed kills container in the middle).
  INB candidate: suffix by PID in port/name. INB-13 closed.
- Next: G6-06 (prio 6, RLS from user_organizations SELECT org-wide manager+, INB-14).

## 2026-07-18 — loop session 19 (core) — G6-06 (3 pre-COMPLETE mini-features)

- G6-06 (INB-14): migration 0044 — user_orgs_select 'admin'→'manager' (SELECT only;
  self-read preserved for everyone; write insert/update/delete UNCHANGED in admin).
  Recursion discarded (Maestro caution): fn_role_at_least is STABLE SECURITY
DEFINER, bypasses RLS internally — and policy already called it, living proof.
- gov-1b (new invariant): manager reads all=5, agent=1 (self-read), cross-org=0
(manager A does not read org B — threshold is per-org). team-list-roster: GET /team
  restores the full roster for the manager (was 1). Workaround /attendants G5-04
  (admin client) intact. gov-verifier PASS 1st round WITHOUT findings, hash OK.
  258 unit + 174 test:db. INB-14 fechado.
- test:db used own TEST_DB_PORT (INB-15 workaround — port collision
between terminals; worked).
- 3 PRE-COMPLETE MINI-FEATURES (G6-00/05/06 — INB-10/13/14 closed). Now the
  features MCP core: G6-01 (tools assign/tags/queue + handoff v2 unifica os 2
  round-robins do INB-12) → G6-02 → G6-03 → G6-04 (spec 14) → checkpoint G6 =
FG do Vendaval trigger.
- Next: G6-01 (MCP governance tools).

## 2026-07-18 — loop session 20 (core) — G6-01 (core MCP)

- G6-01 (MCP governance tools): 3 new tools (crm_assign_conversation via
fn_conversation_assign with optimistic-lock p_enforce_expected — idempotence
under RACE proves event=1, not just replay; crm_manage_tags conv|contact|lead
  with G3-05 normalizer; crm_get_queue_status read-only {queue_size,avg_wait,
  online_eligible} documentado) + handoff v2 (roteamento G5, target opcional,
fallback queue+position, structured return assigned_to|queued). All in
catalog.ts (sanity 16 tools 1:1) + audit in all writing. No migration.
- INB-12 CLOSED (unification): pickRoundRobinAssignee removed; loadEligibleAttendants
extracted to eligibles.ts, consumed by worker+handoff+queue — a single algorithm.
- Maestro cautions proven: idempotence under running (not clobbera transfer
competitor → assignment_conflict); force_human/is_blocked not removed (the
old one didn't have them in the assignment path; bot_silenced_until maintained).
- INCIDENT: 2nd hash false positive (AGENTS/GEMINI regenerated during verification).
  Proof: stash both → hash returned to the exact BEFORE value. §3 applied (fresh re-verification,
I didn't rationalize). Maestro RESOLVED at the root: .git/info/exclude for AGENTS/GEMINI/
graphify-out/.lina — git status clean, hash stable going forward.
Re-verify PASS, hash OK against post-exclude baseline. 273 unit + 174 test:db.
- Next: G6-02 (ai_dispatch_mode).

## 2026-07-18 — loop session 21 (core) — G6-02

- G6-02 (ai_dispatch_mode): AUDIT proved flag ABSENT in code (only docs/plan;
gale chain did not bring) → full implementation, no-op. Flag on
  organizations.settings jsonb (new key, Zod enum native|external .catch(native)
fail-safe) — NO schema migration. Dispatcher skips 'external' org BEFORE
claim (continue pure: no claimEvent, no markEventProcessed, no touching
  consumed_by) → event remains pending and intact for Vendaval to pick up. Counter
skipped_external_dispatch (single skipped_* NOT-consumed). Native regression
  unchanged. loadDispatchModes resolves by the event's org (1 batch query, org-scoped).
- gov-verifier PASS 1st round WITHOUT findings, hash OK (Maestro's exclusion held —
git status clean, just my 3 files). 275 units. No migration.
- Hash-check stable (0 false positives — .git/info/exclude resolved the root).
- Next: G6-03 (reading tools expose governance, dep G6-00+G6-01 — both done).

## 2026-07-18 — loop session 22 (core) — G6-03

- G6-03 (reading tools expose governance): the 4 read tools gain fields
  ADITIVOS — conversation: assignee_kind, assigned_to_user_name, tags,
queue_position; lead: owner_user_name, stage {id, name}, tags. Surface only
(RLS already closed G6-00/G4). No migration.
- Conductor Care (coherence queue_position↔inbox) proven: getQueuePositions
NEW (batch, last_inbound_at ASC nulls last + ASC id) = SAME order as G5-03
(verifier checked against commit 14b4ebd, not the assertion). Coherence test:
3 conversations 10/30/2min → tool pos 1/2/3 = inbox. Did NOT reuse getQueuePosition
old (count-based, no tiebreak) that would diverge — right decision.
- LGPD: payload exposes only id+full_name; test asserts email/phone/user_metadata
  AUSENTES. N+1 resolvido (nomes dedupe batch, queue 1 query, stages 1 query).
- Fixtures for 3 states (assigned/queue/AI). gov-verifier PASS 1st round WITHOUT
  findings, hash OK. 282 unit. Adicionei prova-clipboard-token-http.png (externo)
to .git/info/exclude — stable hash.
- PENULTAST of the epic. Next: G6-04 (spec 14 = Gale contract) → checkpoint
G6 = FG TRIGGER. Only 1 left.

## 2026-07-18 — loop session 23 (core) — G6-04 (COMPLETE EPIC)

- G6-04 (spec 14): docs/specs/14-contrato-governanca-agentes-externos.md — o
contract that the FG phase of Vendaval consumes. Edge-contract style, header
"Verified on 2026-07-18 against gov/G6 @ddcc511". §3 the 8 governance tools
with exact I/O from real Zod schemas; §3.7 assignee_kind; §3.4 handoff v2; §4
visibility_mode + what the agent reads; §5 ai_dispatch_mode (external→pending
intact); §6 bans (cross-org, is_blocked, force_human, bot_silenced_until
— 4 distinct mechanisms, correcting the simplification of the briefing); §7 changes
required by consumers (input FG-01); Appendix A refs.
- BIDIRECTIONAL coverage (care of the Maestro) tested: TOOL_CATALOG=16, at 8 o'clock
governance ALL in the spec, none omitted; justified non-governance. ~20
file:line refs open and CORRECT (verifier checked 1 to 1) — sha beats.
- gov-verifier PASS 1st round WITHOUT findings, hash OK. INB-16 opened (console.error
pre-existing at messages.ts:110).
- *** COMPLETE G6 PHASE (7/7) → G6 checkpoint in sequence = FG TRIGGER
Gale. THE SERVICE GOVERNANCE EPIC CLOSES HERE (G1-G6). ***
- Checkpoint G6 emitido (loop/checkpoints/G6-report.md, COMPLETO 7/7), loop
STOPPED awaiting approval from the owner (G6.approved = FG do Vendaval TRIGGER).
7 INB open in §3. GOVERNANCE EPIC (G1-G6) CLOSES on approval.
