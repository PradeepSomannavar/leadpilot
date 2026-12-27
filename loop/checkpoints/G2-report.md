# Checkpoint G2 — RBAC applied (API + database + UI + e2e) — 2026-07-16
Status: COMPLETE

## 1. Delivered at this stage

| Feature | Title | Commit | Verification |
|---|---|---|---|
| G2-01 | Role×endpoint matrix applied server-side in /api/v1 | 4e90ad4 | gov-verifier PASS 2026-07-16 (2nd round; 1 finding repaired) |
| G2-02 | Post-invite editable member role (API + UI + audit) | b157aee | gov-verifier PASS 2026-07-16 (1st round) |
| G2-03 | RLS by role in configuration tables + green invariants | f3954ab | gov-verifier PASS 2026-07-16 (1st round) |
| G2-04 | Paper E2E (Playwright) | da453e4 | gov-verifier PASS 2026-07-16 (1st round) |

## 2. Evidence (proof, not assertion) — G2 phase gates

**Gate "server-side role×endpoint matrix (not just RLS, not just UI)"** — single helper
`lib/auth/require-role.ts` (getUser + fn_user_role_in_org + fail() 403 default
+ audit `authz.denied`), applied to ~47 routes from /api/v1 as per spec 13 §4.
Mechanical test: `tests/unit/rbac-matrix.test.ts` (12 tests, 403 for role
insufficient + 200 for minimum role per route group) + `lib/auth/require-role.test.ts`
(9 tests). Phase unit suite: **123/123 green**.

**Gate "post-invite editable member role, with audit"** — canonical PATCH
`/api/v1/team/[user_id]` (single logic in `_shared.ts`, `/role` kept as alias),
last admin guard (409, tested live), audit `team.role_changed` with
old/new_role (real line seen in api_audit_log in dev). UI: inline selector on
Team page (admin only, never on the line itself), optimistic with rollback + toast.
Screenshot: `loop/checkpoints/evidence/G2/G2-02-team-role-selector.png`.

**Gate "G1 RBAC invariants all green (test.fails flip)"** — the 2
`it.fails` GAP(G2) of `tests/invariants/gov-1-rbac.test.ts` flipped for testing
normal in G2-03 (commit f3954ab with `DESKCOMM_GOV_INVARIANTS_EDIT=1` citing the
flip) after migration 0030 (complete triple: migrations/ + baseline appendix +
MANIFEST; `check-migration-triple.sh` exit 0; NNNN 0030 unpublished in the 10 branches).
`pnpm test:db`: install (ON_ERROR_STOP=1) + update (re-apply) greens; **35/35
green invariants in the Postgres post-update throwaway**, including the new
`gov-1-rbac-config-write.test.ts` (manager writes config, agent does not; viewer
read-only in conversations; SELECTs preserved byte-identical — read was NOT
narrowed, own scope is G4-01).

**Gate "E2E of roles passes"** — `tests/e2e/rbac-roles.spec.ts`: agent →
api-tokens/billing → 403 rendered; admin enters with **real MFA TOTP login**
(challenge in /login/mfa, code generated from `tests/e2e/utils/totp.ts`, RFC 6238,
zero new dependencies); agent sees inbox and kanban; viewer → POST /api/v1/messages →
403 `forbidden_role`. Verifier run: **12 passed / 1 failed (32.4s)** — the only
red is `error-pages.spec.ts` "/500", **pre-existing** (route app/500 never
existed; comes from EPIC-12, commit 5d0cdb5, ancestor of main; diff independence
tested in 3 axes). Ax (serious/critical) reset to /403, api-tokens, billing,
inbox and kanban, with 1 documented deletion (InboxFilters tablist, violation
pre-existing). Screenshot: `evidence/G2/G2-04-agent-billing-403.png`.

## 3. Pending issues (auditable copy of the operational inbox)

- **INB-03 (open, needs_human, from G2-01)** — non-veterant follow-ups: (1)
  `onboarding/whatsapp/session` POST creates channel_session without role gate (the route
  equivalent channel-sessions requires admin) — gate admin here too? Recommendation:
  yes, for consistency. (2) `leads/bulk action=assign` has an agent floor today; the
  G3-04's batch endpoint ≥manager is born — note for G3-04 not to forget.
- **INB-04 (open, needs_human, from G2-02)** — race on guard from last admin
(check-then-write without lock, pre-existing from EPIC-09): 2 simultaneous PATCHes
they can demote the last 2 admins. (A) close with constraint/trigger
(mini-feature, triple migration) · (B) accept the risk. Recommendation: A.
- **INB-05 (open, proposal, from G2-03)** — spec 13 §4 note 8 provides `api_audit_log`
  SELECT manager+ "applied in G2", but no G2 feature covers it; remains admin-only.
(A) keep admin-only and fix the spec note · (B) new mini-feature.
Recommendation: A.

## 4. Risks observed in construction

- `error-pages.spec.ts` "/500" is chronic red (route never existed) — deserves it
forward-fix out of epic for e2e suite to return to binary.
- Pre-existing ax violation in InboxFilters tablist (aria-controls for
panel not rendered) — deleted in a documented way in the new spec; to correct
  when G4-02 touches the inbox.
- `member.role_changed` is in the audit union without issuer (append-only doctrine;
old history remains valid) — cosmetic, no action.
- `billing/page.tsx`'s admin-only gate did not exist (agent rendered billing);
added in G2-04 as a minimum deviation approved by the verifier — a sign that
other pages may have missing UI gates even with the API closed (the G2-01
closed the server-side; page audit was not acceptance of any feature).
- Last admin's race (INB-04) documented above.

## 5. What the NEXT phase (G3) needs

- Approval of this checkpoint (`loop/checkpoints/G2.approved`).
- Owner's decisions in INB-03/04/05 (none blocks G3-01, but INB-03.2 touches
G3-04 and INB-04 can become a mini-feature of G3).
- No new infrastructure: G3-01 (assignment events) uses the test:db/invariants harness
already operational; product decisions G1-06 (immediate transfer, role reuse
agent) already transcribed in spec 13.

## 6. Phase cost

- 4 loop sessions (started 21:53, 22:32, 22:53, 23:09 — sessions.log), all
closed with PASS on the same night of 2026-07-16 (~1h40 wall time in total).
- 1 repair round (G2-01); zero blocked features; daily ceiling reached
exactly in the last session (12/12).
