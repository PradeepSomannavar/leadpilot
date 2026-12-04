# Checkpoint G3 — Assignment, IA-assignee, lead owner, tags — 2026-07-17
Status: COMPLETE

## 1. Delivered at this stage

| Feature | Title | Commit | Verification |
|---|---|---|---|
| G3-01 | Auditable attribution events (claim/transfer/release) | 84f8d93 | gov-verifier PASS 2026-07-17 (1st round) |
| G3-02 | IA as 1st class assignee (assignee_kind) | c23f71e | gov-verifier PASS 2026-07-17 (after 1 round of repair) |
| G3-03 | Visible and filterable lead owner (kanban + list) | 8dec8e8 | gov-verifier PASS 2026-07-17 (1st round) |
| G3-04 | Bulk lead attribution | ad0255e | gov-verifier PASS 2026-07-17 (1st round) |
| G3-05 | Conversation tags + filters | 141bac4 | gov-verifier PASS 2026-07-17 (1st round) |

## 2. Evidence (proof, not assertion) — G3 phase gates

**Gate "every change of conversation owner (claim/transfer/handoff) generates an auditable event"** —
migration 0031 creates `conversation_assignment_events` (append-only, RLS org, index
per conversation) + `fn_conversation_assign` (SECURITY INVOKER: SELECT FOR UPDATE +
Conditional UPDATE + INSERT of the event in the SAME transaction; `changed_by = auth.uid()`
anti-spoof). claim/release migrated to rpc maintaining the 409 optimistic lock;
new transfer route (immediate, decision G1-06d) + ReassignDialog in inbox.
Flipped 3-axis invariant. Proven by cross-org probes on disposable Postgres
(all denied) + duplicate claim idempotence (409, zero duplicate events).

**Gate "IA is a 1st class assignee — handoff = audited reassignment"** — migration
0032 adds `conversations.assignee_kind ('user'|'ai')` with coherence CHECK
(kind='user' ⇒ owner; kind='ai' ⇒ ownerless) + backfill before the constraint.
`crm_request_human_handoff` writes event `reason='handoff'` (kind ai→user com
eligible / queue not eligible). Deterministic Guard on `ai-response-worker`:
conversation `kind='user'` ⇒ vetoed bot (`skip 'assigned_to_human'`, family
force_human/bot_silenced_until) — the semantics that Vendaval consumes in the FG phase.
Flipped 6-axis invariant. **This feature required 1 round of repair**:
forward-fix INB-06a (membership guard at `fn_conversation_assign`, via helper
`fn_member_role_in_org`) introduced a leak — the SECURITY DEFINER helper was
executable by `anon` (grant inherited from ALTER DEFAULT PRIVILEGES) and enumerated
role from any tenant without authenticating. Closed with `revoke execute from anon`
in the 2 copies + invariant that proves `permission denied` SOB role anon real;
Fresh PASS re-check.

**Gate "kanban/list shows lead owner, filter by owner, mass assignment"** —
G3-03: OwnerBadge (name+avatar, dashed "No responsible" badge, user tokens
design system) + filter by deep-linkable owner in URL + reassign by card
(reuse of useEditLead + /team/assignable + existing board realtime; without
migration). G3-04: bulk assign with gate ≥manager POR-ACTION (authz.denied
automatic, without regressing agent move/tag/delete) + owner member validation
org agent+ (422 `invalid_owner`) + aggregate audit `leads.bulk_assigned` +
toast with count; limit maintained at 50 (AT-06). 154 filter/toast unit + e2e.

**Gate "filter conversation tags"** — migration 0033: `conversations.tags text[]`
+ GIN + canonical vocabulary in `organizations.settings.canonical_conversation_tags`
(org-scoped, DIRC in spec §3.3). PATCH accepts normalized tags (Zod:
lowercase/trim/dedup, ≤20 tags, ≤40 chars) with audit `conversation.tags_changed`;
tag editor in the side panel + filter by tag in inbox. 7-axis invariant
flipped + org-scoped filter invariant (org1=1, org2=1, global≥2 — does not leak).

Screenshots at `loop/checkpoints/evidence/G3/`: G3-01-reassign-dialog,
G3-03-lead-owner, G3-04-bulk-assign(+select), G3-05-conversation-tags.

State of invariants at the end of the phase: **48 green** in disposable Postgres
(install+update of the always green baseline); the `it.fails` GAP(G3) of axes 3, 6
and 7 flipped for normal tests. Suite unit: **154 greens**.

## 3. Pending issues (auditable copy of the operational inbox)

All items below are **open** and are `proposal`/follow-up **non-vetted** —
none blocked the phase. Owner's decision at the checkpoint.

- **INB-03 (G2-01)** — onboarding/whatsapp/session POST without a role gate (I recommend
gate admin for consistency); note for G3-04's bulk-assign (already resolved: ≥manager was born).
- **INB-04 (G2-02)** — race on last admin guard (check-then-write without lock,
pre-existing EPIC-09). I recommend closing with constraint/trigger.
- **INB-05 (G2-03)** — spec §4 note 8 provides api_audit_log SELECT manager+ "in G2",
  mas nenhuma feature cobre; segue admin-only. Recomendo manter admin-only + corrigir a nota.
- **INB-06 (G3-01)** — (a) transfer destination validation was only on the route
(CLOSED in G3-02 by forward-fix INB-06a); (b) dev live bank with drift
(schema_migrations stopped at 0027; migrations 0028-0033 not applied in live —
the loop gate is Postgres disposable, but reconcile the live one before testing
manual). **Operational action by the owner.**
- **INB-07 (G3-02)** — 6 SECURITY DEFINER WRITE pre-existing anon-executables
  (fn_upsert_wa_*, emit_event, fn_log_event, fn_audit_log_row, fn_mark_conversation_message).
Baseline gap, not introduced by the phase. I recommend mini hardening feature
(revoke execute from anon in writing SECURITY DEFINER), prioritizing ingestion of WhatsApp.
- **INB-08 (G3-03)** — lead list view does not exist in the app; part of the acceptance
from G3-03 ("column in list") without target (kanban is the only surface). Product scope.
- **INB-09 (G3-04)** — 2 verifier notes: (1) gated bulk owner validation
by isServiceRoleConfigured() — bypass if service role is missing (prod always has it);
(2) multi-org edge at 1st lead org resolution (does not leak, RLS holds). I recommend
group with INB-07 hardening.

## 4. Risks observed in construction

- **Drift from dev's live bank** (INB-06b): 6 migrations post-0027 (0028-0033) no
applied in the owner's live environment. The loop schema gate is Postgres
disposable (always green), but any manual testing in dev will diverge until reconciled.
- **Surface SECURITY DEFINER × anon** (INB-07): parity Supabase (ALTER
DEFAULT PRIVILEGES ... TO anon) makes EVERY new function born anon-executable. THE
G3-02 closed its; 6 pre-existing writing functions are exposed below. Class
of recurring bug — deserves a dedicated hardening scan.
- **Leads UI limited to kanban** (INB-08): no list/table view; features
that assume "lead list" (filters, columns) have no surface today.
- **Org resolution pattern on the bulk route** (INB-09.2): resolves org from the 1st lead,
not from authz — harmless today (RLS), but fragile if the route grows.
- `member.role_changed` in the emitterless audit union (append-only doctrine,
inheritance from G2-02) — cosmetic.

## 5. What the NEXT phase (G4) needs

- Approval of this checkpoint (`loop/checkpoints/G4… não — loop/checkpoints/G3.approved`).
- Owner decisions in open INBs — none block G4-01, but:
  - INB-06b (live drift) is a prerequisite for ANY manual testing in dev.
  - INB-07/09 (hardening anon + bulk org) are natural candidates for grouping
in a hardening feature — the owner decides whether to join G4 or become a standalone.
- G4 builds on G3: `visibility_mode` (G4-01) uses `assignee_kind`/
`assigned_to_user_id` (G3-01/02) and the test:db/invariantes harness is now operational.
Decision G1-06a (default `own_and_unassigned`) is already in spec §3.5.

## 6. Phase cost

- 5 loop sessions (started 07:05, 07:49, 08:39, 09:03, 09:23 — sessions.log
2026-07-17; G3-01/02 opened at New Year's Eve 22:53/23:09 but
closed today), all with PASS.
- 1 round of repair (G3-02, anon leak — caught and closed within the loop).
- Zero features blocked. 3 migrations in triple (0031, 0032, 0033) — all
green install+update on disposable Postgres.
- 7 open inbox items (all proposal/non-vetants) awaiting decision from the owner.
